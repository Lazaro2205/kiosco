const mongoose = require('mongoose');
const { Sale, CashSession, Article, Counter, LedgerEntry, User } = require('../models');
const { removeStockForSale, lowStockWarnings } = require('./stock.service');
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
 * @returns {Promise<Object>} La venta creada, con lowStockWarnings: los
 *          artículos vendidos que quedaron en su stock mínimo o por debajo
 *          (solo planes pagos; si no, lista vacía).
 * @throws {Error} 409 OUT_OF_STOCK con details { articleId, name, available,
 *          requested, canQuickEntry } si falta stock de algún artículo.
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

    let venta;
    const session = await mongoose.startSession();
    try {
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

                const { costAtSale, costPending } = await removeStockForSale(orgId, {
                    branchId: operator.branchId,
                    articleId: art._id, articleName: art.name, quantity: qty, saleId, by: actor
                }, session);

                saleItems.push({
                    articleId: art._id, code: art.code, name: art.name,
                    quantity: qty, unitPrice: art.salePrice, costAtSale, costPending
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
    } catch (error) {
        // Sin stock: el front necesita saber si este operario puede resolverlo
        // con un ingreso rápido ahí mismo (tarjeta 3.2).
        if (error.code === 'OUT_OF_STOCK' && error.details) {
            error.details.canQuickEntry = await puedeIngresoRapido(orgId, operator.userId);
        }
        throw error;
    } finally {
        session.endSession();
    }

    // Aviso de stock mínimo (planes pagos): no bloquea, solo informa.
    const avisos = await lowStockWarnings(orgId, operator.branchId, venta.items.map((i) => i.articleId));
    return Object.assign(venta.toObject(), { lowStockWarnings: avisos });
};

/**
 * Si el operario tiene el acceso provisorio de ingreso rápido (tarjeta 3.2).
 * @returns {Promise<boolean>}
 */
const puedeIngresoRapido = async (orgId, userId) => {
    const user = await User.findOne({ orgId, _id: userId, active: true }).select('permissions').lean();
    return Boolean(user && user.permissions && user.permissions.includes('stock_ingreso_rapido'));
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
