const mongoose = require('mongoose');
const { Purchase, Supplier, Article, Category, LedgerEntry, Branch } = require('../models');
const { addStockFromPurchase } = require('./stock.service');
const { AppError } = require('../middlewares/error');
const { PAYMENT_METHODS } = require('../config/constants');
const { normalizarActor } = require('../utils/actor');

// Compras de mercadería que registra el propietario.
// Todas las funciones reciben orgId primero.

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Registra una compra: suma stock en la sucursal destino, recalcula el
 * costo promedio ponderado de cada artículo y asienta el egreso en el
 * libro diario. Todo dentro de una transacción (o entra todo, o nada).
 * @param {string} orgId Empresa.
 * @param {Object|string} createdBy Quién registra la compra: un actor
 *        { kind, id, name } (ver utils/actor.js) o un texto (ej. 'seed').
 * @param {Object} data Datos de la compra: { branchId, supplierId, supplierName, notes, items, paymentMethod }.
 * @returns {Promise<Object>} La compra creada.
 * @throws {Error} 400 si faltan datos, el método de pago es inválido, la
 *                 sucursal o el proveedor no son de la empresa, o algún
 *                 artículo/cantidad/costo es inválido.
 */
const createPurchase = async (orgId, createdBy, { branchId, supplierId, supplierName, notes, items, paymentMethod }) => {
    if (!PAYMENT_METHODS.includes(paymentMethod)) {
        throw new AppError(400, 'Método de pago inválido');
    }
    if (!branchId) throw new AppError(400, 'Falta la sucursal destino (branchId)');
    if (!Array.isArray(items) || items.length === 0) {
        throw new AppError(400, 'La compra debe incluir al menos un artículo');
    }

    // La sucursal destino tiene que ser de esta empresa: si no, el stock
    // quedaría apuntando a una sucursal ajena.
    const sucursal = await Branch.exists({ orgId, _id: branchId });
    if (!sucursal) throw new AppError(400, 'Sucursal inexistente');

    // Si viene supplierId, el nombre se toma del proveedor registrado
    // (y tiene que ser un proveedor de esta empresa).
    if (supplierId) {
        const proveedor = await Supplier.findOne({ orgId, _id: supplierId });
        if (!proveedor) throw new AppError(400, 'Proveedor inexistente');
        supplierName = proveedor.name;
    }

    const actor = normalizarActor(createdBy);
    // El id de la compra se genera antes, para que cada movimiento de stock
    // la referencie.
    const purchaseId = new mongoose.Types.ObjectId();

    const session = await mongoose.startSession();
    try {
        let compra;
        await session.withTransaction(async () => {
            const ids = items.map(i => i.articleId);
            const articulos = await Article.find({ orgId, _id: { $in: ids } }).session(session);
            const porId = new Map(articulos.map(a => [a._id.toString(), a]));

            // Qué categorías de estos artículos exigen lote y vencimiento.
            const categoryIds = [...new Set(articulos.map(a => a.categoryId?.toString()).filter(Boolean))];
            const categories = await Category.find({ orgId, _id: { $in: categoryIds } }).session(session);
            const catReqVto = new Map(categories.map(c => [c._id.toString(), c.requiereVencimiento]));

            const purchaseItems = [];
            let total = 0;
            for (const item of items) {
                const art = porId.get(String(item.articleId));
                if (!art) throw new AppError(400, 'Artículo inexistente en el catálogo');
                const qty = Number(item.quantity);
                const unitCost = Number(item.unitCost);
                if (!Number.isInteger(qty) || qty <= 0) throw new AppError(400, 'Cantidad inválida');
                if (!Number.isFinite(unitCost) || unitCost < 0) throw new AppError(400, 'Costo inválido');

                await addStockFromPurchase(orgId, {
                    branchId, articleId: art._id, quantity: qty, unitCost, purchaseId, by: actor
                }, session);

                const reqVto = art.categoryId ? catReqVto.get(art.categoryId.toString()) : false;
                if (reqVto) {
                    if (!item.lote || !String(item.lote).trim()) {
                        throw new AppError(400, `El artículo ${art.name} requiere especificar el lote obligatoriamente`);
                    }
                    if (!item.fechaVencimiento) {
                        throw new AppError(400, `El artículo ${art.name} requiere especificar la fecha de vencimiento obligatoriamente`);
                    }
                }

                const purchaseItem = { articleId: art._id, name: art.name, quantity: qty, unitCost };
                if (item.lote) purchaseItem.lote = String(item.lote).trim();
                if (item.fechaVencimiento) purchaseItem.fechaVencimiento = new Date(item.fechaVencimiento);
                purchaseItems.push(purchaseItem);
                total += unitCost * qty;
            }
            total = Math.round(total * 100) / 100;

            [compra] = await Purchase.create([{
                _id: purchaseId, orgId, branchId, supplierId, supplierName, notes,
                items: purchaseItems, total, paymentMethod, createdBy: actor.id
            }], { session });

            await LedgerEntry.create([{
                orgId, branchId,
                type: 'egreso', source: 'compra',
                concept: `Compra de mercadería${supplierName ? ` - ${supplierName}` : ''}`,
                amount: total, paymentMethod, purchaseId: compra._id
            }], { session });
        });
        return compra;
    } finally {
        session.endSession();
    }
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista las últimas compras de la empresa, opcionalmente filtradas por sucursal.
 * @param {string} orgId Empresa.
 * @param {Object} [filter={}]
 * @param {string} [filter.branchId]
 * @returns {Promise<Array>} Últimas 200 compras, ordenadas por fecha descendente.
 */
const getAllPurchases = async (orgId, { branchId } = {}) => {
    const filtro = { orgId };
    if (branchId) filtro.branchId = branchId;
    return Purchase.find(filtro).sort({ createdAt: -1 }).limit(200);
};

module.exports = { createPurchase, getAllPurchases };
