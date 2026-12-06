const mongoose = require('mongoose');
const { BranchStock, StockMovement, Article, Branch } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');
const { normalizarActor } = require('../utils/actor');
const { parseDateFilter } = require('../utils/dates');
const { STOCK_MOVEMENT_TYPES } = require('../config/constants');

// Lógica de existencias por sucursal, costeo promedio ponderado e historial.
// Compras y ventas llaman a estas funciones dentro de su transacción; los
// ajustes manuales abren la suya. Cada cambio de stock deja un movimiento en
// la misma transacción (tarjeta 3.1): o se guardan los dos, o ninguno.
// Todas las funciones reciben orgId primero.

/**
 * Guarda un movimiento de stock.
 * @param {string} orgId Empresa.
 * @param {Object} datos Campos del movimiento (ver models/stockMovement.js).
 * @param {import('mongoose').ClientSession} session
 */
const registrarMovimiento = (orgId, datos, session) =>
    StockMovement.create([{ orgId, ...datos, by: normalizarActor(datos.by) }], { session });

// ==========================================
// COMPRAS (SUMA)
// ==========================================

/**
 * Suma stock por una compra, recalcula el costo promedio ponderado y deja
 * el movimiento "compra".
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity, unitCost, purchaseId, by }
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<Object>} El BranchStock actualizado.
 */
const addStockFromPurchase = async (orgId, { branchId, articleId, quantity, unitCost, purchaseId, by }, session) => {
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

    await registrarMovimiento(orgId, {
        branchId, articleId, type: 'compra', quantity,
        stockAfter: stock.quantity, unitCost, purchaseId, by
    }, session);
    return stock;
};

// ==========================================
// VENTAS (RESTA)
// ==========================================

/**
 * Descuenta stock por una venta y deja el movimiento "venta". Falla si no
 * hay existencia suficiente.
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity, saleId, by }
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<number>} El costo promedio vigente (para snapshotearlo en la venta).
 * @throws {Error} 409 si no hay stock suficiente.
 */
const removeStockForSale = async (orgId, { branchId, articleId, quantity, saleId, by }, session) => {
    const stock = await BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId, quantity: { $gte: quantity } },
        { $inc: { quantity: -quantity } },
        { new: true, session }
    );
    if (!stock) {
        throw new AppError(409, 'Stock insuficiente para uno de los artículos', 'OUT_OF_STOCK');
    }

    await registrarMovimiento(orgId, {
        branchId, articleId, type: 'venta', quantity: -quantity,
        stockAfter: stock.quantity, unitCost: stock.avgCost, saleId, by
    }, session);
    return stock.avgCost;
};

// ==========================================
// AJUSTES MANUALES (DUEÑO)
// ==========================================

/**
 * Corre una función dentro de una transacción nueva.
 * @template T
 * @param {(session: import('mongoose').ClientSession) => Promise<T>} fn
 * @returns {Promise<T>}
 */
const enTransaccion = async (fn) => {
    const session = await mongoose.startSession();
    try {
        let resultado;
        await session.withTransaction(async () => { resultado = await fn(session); });
        return resultado;
    } finally {
        session.endSession();
    }
};

/**
 * Verifica que el artículo y la sucursal sean de la empresa. Sin esto, un
 * ajuste podría crear stock de un artículo o una sucursal ajena.
 * @throws {Error} 404 si el artículo no es de la empresa; 400 si la sucursal no lo es.
 */
const validarArticuloYSucursal = async (orgId, articleId, branchId) => {
    if (!branchId) throw new AppError(400, 'Falta la sucursal (branchId)');
    if (!mongoose.isValidObjectId(articleId)) throw new AppError(404, 'Artículo no encontrado');
    if (!mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Sucursal inexistente');
    const [articulo, sucursal] = await Promise.all([
        Article.exists({ orgId, _id: articleId }),
        Branch.exists({ orgId, _id: branchId })
    ]);
    if (!articulo) throw new AppError(404, 'Artículo no encontrado');
    if (!sucursal) throw new AppError(400, 'Sucursal inexistente');
};

/** Motivo limpio, o el texto por defecto si no vino. */
const motivoOPorDefecto = (reason, porDefecto) => {
    const limpio = reason && String(reason).trim();
    return limpio || porDefecto;
};

/**
 * Fija la cantidad de stock de un artículo en una sucursal (ej. después de
 * contar la góndola) y deja un movimiento "ajuste" con la diferencia exacta
 * entre lo que había y el valor nuevo. Si la cantidad no cambia, no deja
 * movimiento.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.branchId
 * @param {string} data.articleId
 * @param {number} data.quantity Cantidad nueva (entero, 0 o más).
 * @param {string} [data.reason] Motivo. Si falta, queda "Ajuste manual (sin motivo)".
 * @param {Object|string} [data.by] Quién lo hizo (ver utils/actor.js).
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 400 si la cantidad o la sucursal son inválidas; 404 si el artículo no es de la empresa.
 */
const setStockManual = async (orgId, { branchId, articleId, quantity, reason, by }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (quantity === null || quantity === '' || !Number.isInteger(qty) || qty < 0) {
        throw new AppError(400, 'La cantidad debe ser un número entero de 0 o más');
    }
    await validarArticuloYSucursal(orgId, articleId, branchId);

    return enTransaccion(async (session) => {
        // new: false devuelve lo que había antes: así la diferencia es exacta
        // aunque haya ventas registrándose al mismo tiempo.
        const anterior = await BranchStock.findOneAndUpdate(
            { orgId, branchId, articleId },
            { $set: { quantity: qty }, $setOnInsert: { avgCost: 0 } },
            { new: false, upsert: true, session }
        );
        const diferencia = qty - (anterior ? anterior.quantity : 0);
        const stock = await BranchStock.findOne({ orgId, branchId, articleId }).session(session);

        if (diferencia !== 0) {
            await registrarMovimiento(orgId, {
                branchId, articleId, type: 'ajuste', quantity: diferencia,
                stockAfter: qty, unitCost: stock.avgCost,
                reason: motivoOPorDefecto(reason, 'Ajuste manual (sin motivo)'), by
            }, session);
        }
        return stock;
    });
};

/**
 * Suma o resta unidades al stock sin compra ni venta, y deja el movimiento:
 * "ingreso_manual" si suma (ej. con el escáner) o "baja" si resta (rotura,
 * pérdida). Usa $inc: es atómico, así que no pisa ventas que se estén
 * registrando al mismo tiempo en la caja. Una baja no puede dejar el stock
 * en negativo.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.branchId
 * @param {string} data.articleId
 * @param {number} data.quantity Unidades a sumar (entero distinto de cero, negativo para una baja).
 * @param {string} [data.reason] Motivo. En una baja, si falta, queda "Baja manual (sin motivo)".
 * @param {Object|string} [data.by] Quién lo hizo (ver utils/actor.js).
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 400 si la cantidad o la sucursal son inválidas; 404 si el
 *                 artículo no es de la empresa; 409 si la baja supera el stock.
 */
const incrementStockManual = async (orgId, { branchId, articleId, quantity, reason, by }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty === 0) {
        throw new AppError(400, 'La cantidad a sumar debe ser un número entero distinto de cero');
    }
    await validarArticuloYSucursal(orgId, articleId, branchId);

    return enTransaccion(async (session) => {
        let stock;
        if (qty > 0) {
            stock = await BranchStock.findOneAndUpdate(
                { orgId, branchId, articleId },
                { $inc: { quantity: qty }, $setOnInsert: { avgCost: 0 } },
                { new: true, upsert: true, session }
            );
        } else {
            stock = await BranchStock.findOneAndUpdate(
                { orgId, branchId, articleId, quantity: { $gte: -qty } },
                { $inc: { quantity: qty } },
                { new: true, session }
            );
            if (!stock) {
                throw new AppError(409, 'No hay stock suficiente para dar de baja esa cantidad', 'OUT_OF_STOCK');
            }
        }

        const esBaja = qty < 0;
        await registrarMovimiento(orgId, {
            branchId, articleId,
            type: esBaja ? 'baja' : 'ingreso_manual',
            quantity: qty, stockAfter: stock.quantity, unitCost: stock.avgCost,
            reason: esBaja ? motivoOPorDefecto(reason, 'Baja manual (sin motivo)') : motivoOPorDefecto(reason, undefined),
            by
        }, session);
        return stock;
    });
};

// ==========================================
// HISTORIAL (LECTURA)
// ==========================================

/**
 * Lista el historial de movimientos de stock de la empresa, del más nuevo
 * al más viejo.
 * @param {string} orgId Empresa.
 * @param {Object} [filtros={}]
 * @param {string} [filtros.branchId]
 * @param {string} [filtros.articleId]
 * @param {string} [filtros.type] Uno de STOCK_MOVEMENT_TYPES.
 * @param {string} [filtros.from] Fecha desde (solo fecha = día completo de Argentina).
 * @param {string} [filtros.to] Fecha hasta.
 * @param {number} [filtros.page=1]
 * @param {number} [filtros.limit=50] Máximo 200.
 * @returns {Promise<{ items: Array, total: number, page: number, limit: number, totalPages: number }>}
 * @throws {Error} 400 si algún filtro es inválido.
 */
const getStockMovements = async (orgId, { branchId, articleId, type, from, to, page = 1, limit = 50 } = {}) => {
    requireOrgId(orgId);
    const filtro = { orgId };
    if (branchId) {
        if (!mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Sucursal inválida');
        filtro.branchId = branchId;
    }
    if (articleId) {
        if (!mongoose.isValidObjectId(articleId)) throw new AppError(400, 'Artículo inválido');
        filtro.articleId = articleId;
    }
    if (type) {
        if (!STOCK_MOVEMENT_TYPES.includes(type)) throw new AppError(400, 'Tipo de movimiento inválido');
        filtro.type = type;
    }
    if (from || to) {
        filtro.createdAt = {};
        if (from) filtro.createdAt.$gte = parseDateFilter(from, 'from');
        if (to) filtro.createdAt.$lte = parseDateFilter(to, 'to');
    }

    const pagina = Math.max(parseInt(page, 10) || 1, 1);
    const porPagina = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);

    const [items, total] = await Promise.all([
        StockMovement.find(filtro)
            .sort({ createdAt: -1, _id: -1 })
            .skip((pagina - 1) * porPagina)
            .limit(porPagina)
            .populate('articleId', 'code name')
            .populate('branchId', 'name')
            .lean(),
        StockMovement.countDocuments(filtro)
    ]);

    return {
        items: items.map(({ articleId: articulo, branchId: sucursal, ...mov }) => ({
            ...mov,
            article: articulo,
            branch: sucursal
        })),
        total,
        page: pagina,
        limit: porPagina,
        totalPages: Math.ceil(total / porPagina)
    };
};

module.exports = {
    addStockFromPurchase, removeStockForSale, setStockManual, incrementStockManual, getStockMovements
};
