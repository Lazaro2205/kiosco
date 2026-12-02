const { BranchStock } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');

// Lógica de existencias por sucursal y costeo promedio ponderado.
// Se usa desde compras (suma) y ventas (resta); nunca desde los controllers.
// Todas las funciones reciben orgId primero: cada consulta queda limitada
// a la empresa que hace el pedido.

// ==========================================
// COMPRAS (SUMA)
// ==========================================

/**
 * Suma stock por una compra y recalcula el costo promedio ponderado.
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity, unitCost }
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<Object>} El BranchStock actualizado.
 */
const addStockFromPurchase = async (orgId, { branchId, articleId, quantity, unitCost }, session) => {
    const stock = await BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId },
        { $setOnInsert: { quantity: 0, avgCost: 0 } },
        { new: true, upsert: true, session }
    );

    const qtyPrevia = Math.max(stock.quantity, 0); // stock negativo no pondera
    const nuevoAvg = (qtyPrevia * stock.avgCost + quantity * unitCost) / (qtyPrevia + quantity);

    stock.quantity += quantity;
    stock.avgCost = Math.round(nuevoAvg * 100) / 100;
    await stock.save({ session });
    return stock;
};

// ==========================================
// VENTAS (RESTA)
// ==========================================

/**
 * Descuenta stock por una venta. Falla si no hay existencia suficiente.
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity }
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<number>} El costo promedio vigente (para snapshotearlo en la venta).
 * @throws {Error} 409 si no hay stock suficiente.
 */
const removeStockForSale = async (orgId, { branchId, articleId, quantity }, session) => {
    const stock = await BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId, quantity: { $gte: quantity } },
        { $inc: { quantity: -quantity } },
        { new: true, session }
    );
    if (!stock) {
        throw new AppError(409, 'Stock insuficiente para uno de los artículos', 'OUT_OF_STOCK');
    }
    return stock.avgCost;
};

// ==========================================
// AJUSTE MANUAL (ADMIN)
// ==========================================

/**
 * Establece la cantidad de stock de un artículo en una sucursal.
 * Si no existe el registro de BranchStock, lo crea con avgCost 0.
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @param {string} articleId
 * @param {number} quantity Nueva cantidad.
 * @returns {Promise<Object>} El BranchStock actualizado.
 */
const setStockManual = async (orgId, branchId, articleId, quantity) => {
    const stock = await BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId },
        { $set: { quantity: Number(quantity) }, $setOnInsert: { avgCost: 0 } },
        { new: true, upsert: true }
    );
    return stock;
};

/**
 * Suma (o resta) unidades al stock de un artículo en una sucursal, sin compra.
 * Usa $inc: la operación es atómica, así que no pisa ventas que se estén
 * registrando al mismo tiempo en la caja (a diferencia de setStockManual,
 * que fija un valor absoluto).
 * @param {string} orgId Empresa (del token).
 * @param {string} branchId
 * @param {string} articleId
 * @param {number} quantity Unidades a sumar (entero, puede ser negativo).
 * @returns {Promise<Object>} El BranchStock actualizado.
 */
const incrementStockManual = async (orgId, branchId, articleId, quantity) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty === 0) {
        throw new AppError(400, 'La cantidad a sumar debe ser un número entero distinto de cero');
    }
    return BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId },
        { $inc: { quantity: qty }, $setOnInsert: { avgCost: 0 } },
        { new: true, upsert: true }
    );
};

module.exports = { addStockFromPurchase, removeStockForSale, setStockManual, incrementStockManual };
