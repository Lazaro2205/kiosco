const mongoose = require('mongoose');
const { Sale, CashSession, Article, Counter, LedgerEntry } = require('../models');
const { removeStockForSale } = require('./stock.service');
const { getOpenCash } = require('./cash.service');
const { AppError } = require('../middlewares/error');
const { PAYMENT_METHODS } = require('../config/constants');
const { dayRange } = require('../utils/dates');

// Ventas registradas por un operario dentro de una caja abierta.
// Todas las funciones reciben orgId primero.

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Registra una venta completa en una transacción: valida caja abierta →
 * precios reales del catálogo → descuenta stock (snapshot del costo
 * promedio) → numera → asienta el ingreso en el libro diario.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId, userId }.
 * @param {Object} data Datos de la venta: { items, paymentMethod }.
 * @returns {Promise<Object>} La venta creada.
 * @throws {Error} 400 si el método de pago o los ítems son inválidos;
 *                 409 si no hay caja abierta o falta stock.
 */
const createSale = async (orgId, operator, { items, paymentMethod }) => {
    if (!PAYMENT_METHODS.includes(paymentMethod)) {
        throw new AppError(400, 'Método de pago inválido');
    }
    if (!Array.isArray(items) || items.length === 0) {
        throw new AppError(400, 'La venta debe incluir al menos un artículo');
    }

    // El id de la venta se genera antes, para que cada movimiento de stock la
    // referencie.
    const saleId = new mongoose.Types.ObjectId();
    const actor = { kind: 'operator', id: String(operator.userId), name: operator.name };

    const session = await mongoose.startSession();
    try {
        let venta;
        await session.withTransaction(async () => {
            const caja = await CashSession.findOne({
                orgId, branchId: operator.branchId, status: 'open'
            }).session(session);
            if (!caja) throw new AppError(409, 'No hay una caja abierta en esta sucursal', 'NO_OPEN_CASH');

            // Los precios salen SIEMPRE del catálogo, nunca del cliente. Filtrar
            // por orgId además impide vender artículos de otra empresa.
            const ids = items.map(i => i.articleId);
            const articulos = await Article.find({
                orgId, _id: { $in: ids }, active: true
            }).session(session);
            const porId = new Map(articulos.map(a => [a._id.toString(), a]));

            const saleItems = [];
            let total = 0;
            for (const item of items) {
                const art = porId.get(String(item.articleId));
                if (!art) throw new AppError(400, 'Artículo inexistente en el catálogo');
                const qty = Number(item.quantity);
                if (!Number.isInteger(qty) || qty <= 0) throw new AppError(400, 'Cantidad inválida');

                const costAtSale = await removeStockForSale(orgId, {
                    branchId: operator.branchId,
                    articleId: art._id, quantity: qty, saleId, by: actor
                }, session);

                saleItems.push({
                    articleId: art._id, code: art.code, name: art.name,
                    quantity: qty, unitPrice: art.salePrice, costAtSale
                });
                total += art.salePrice * qty;
            }
            total = Math.round(total * 100) / 100;

            const number = await Counter.next(orgId, 'sale', session);

            [venta] = await Sale.create([{
                _id: saleId, orgId, branchId: operator.branchId,
                cashSessionId: caja._id, operatorId: operator.userId,
                number, items: saleItems, total, paymentMethod
            }], { session });

            // cashSessionId: así la venta aparece en los movimientos de su caja.
            await LedgerEntry.create([{
                orgId, branchId: operator.branchId, cashSessionId: caja._id,
                type: 'ingreso', source: 'venta',
                concept: `Venta #${number}`,
                amount: total, paymentMethod, saleId: venta._id
            }], { session });
        });
        return venta;
    } finally {
        session.endSession();
    }
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista las ventas de una sesión de caja puntual.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId }.
 * @param {string} cashSessionId
 * @returns {Promise<Array>} Ventas de la sesión, ordenadas por fecha descendente.
 */
const listSalesBySession = async (orgId, operator, cashSessionId) => {
    return Sale.find({
        orgId, branchId: operator.branchId, cashSessionId
    }).sort({ createdAt: -1 });
};

/**
 * Lista las ventas de la caja actualmente abierta en la sucursal del
 * operario. Si no hay caja abierta, devuelve una lista vacía (no es un error).
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId }.
 * @returns {Promise<Array>} Ventas del turno actual, o [] si no hay caja abierta.
 */
const getCurrentSessionSales = async (orgId, operator) => {
    const caja = await getOpenCash(orgId, operator.branchId);
    if (!caja) return [];
    return listSalesBySession(orgId, operator, caja._id);
};

/**
 * Lista las ventas recientes de una sucursal (para reportes/estadísticas).
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @param {number} [limit=30]
 * @returns {Promise<Array>} Ventas recientes, con el nombre del operario populado.
 */
const getRecentSales = async (orgId, branchId, limit = 30) => {
    return Sale.find({ orgId, branchId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('operatorId', 'name');
};

/**
 * Ventas del día de una sucursal. "Hoy" es el día en la zona horaria del
 * negocio (Argentina), no el del server: así funciona igual si el server
 * corre en UTC.
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @returns {Promise<Array>} Ventas de hoy, con el nombre del operario populado.
 */
const getDailyByBranch = async (orgId, branchId) => {
    const { start, end } = dayRange();

    return Sale.find({
        orgId,
        branchId,
        createdAt: { $gte: start, $lte: end }
    }).sort({ createdAt: -1 }).populate('operatorId', 'name');
};

module.exports = { createSale, listSalesBySession, getCurrentSessionSales, getRecentSales, getDailyByBranch };
