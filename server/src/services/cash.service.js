const mongoose = require('mongoose');
const { CashSession, Sale, LedgerEntry } = require('../models');
const { AppError } = require('../middlewares/error');
const { syncMissingImagesForBranch } = require('./article.service');

// Caja de una sucursal: apertura, cierre y consulta de estado.
// Todas las funciones reciben orgId primero.

// ==========================================
// LECTURA
// ==========================================

/**
 * Devuelve la caja abierta de una sucursal, si hay una.
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @returns {Promise<Object|null>} La sesión de caja abierta, o null.
 */
const getOpenCash = async (orgId, branchId) => {
    return CashSession.findOne({ orgId, branchId, status: 'open' });
};

/**
 * Devuelve el último cierre de caja de una sucursal.
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @returns {Promise<Object|null>} La última sesión cerrada, o null.
 */
const getLastClosedCash = async (orgId, branchId) => {
    return CashSession.findOne({
        orgId,
        branchId,
        status: 'closed'
    }).sort({ closedAt: -1 });
};

/**
 * Devuelve las sesiones de caja (historial), ordenadas por fecha.
 * @param {string} orgId Empresa.
 * @param {string} [branchId] Filtrar por sucursal opcionalmente.
 * @returns {Promise<Array>} Sesiones de caja recientes (límite 50).
 */
const listAllSessions = async (orgId, branchId) => {
    const query = { orgId };
    if (branchId) query.branchId = branchId;
    return CashSession.find(query)
        .sort({ openedAt: -1 })
        .limit(50)
        .populate('branchId', 'name')
        .populate('openedBy', 'name')
        .populate('closedBy', 'name');
};

/**
 * Devuelve los movimientos (LedgerEntries) de una sesión de caja.
 * @param {string} orgId Empresa.
 * @param {string} cashSessionId
 * @returns {Promise<Array>} Movimientos del libro diario.
 */
const getSessionMovements = async (orgId, cashSessionId) => {
    return LedgerEntry.find({ orgId, cashSessionId })
        .sort({ createdAt: -1 })
        .populate('saleId')
        .populate('purchaseId');
};

/**
 * Devuelve las ventas de una sesión de caja.
 * @param {string} orgId Empresa.
 * @param {string} cashSessionId
 * @returns {Promise<Array>} Ventas de la sesión con operario populado.
 */
const getSalesBySession = async (orgId, cashSessionId) => {
    return Sale.find({ orgId, cashSessionId })
        .sort({ createdAt: -1 })
        .populate('operatorId', 'name');
};

// ==========================================
// APERTURA
// ==========================================

/**
 * Abre una caja para el operario en su sucursal activa.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId, userId }.
 * @param {number} [openingAmount=0] Monto inicial en efectivo.
 * @returns {Promise<Object>} La sesión de caja creada.
 * @throws {Error} 409 si ya hay una caja abierta en esa sucursal.
 */
const openCash = async (orgId, operator, openingAmount = 0) => {
    try {
        return await CashSession.create({
            orgId,
            branchId: operator.branchId,
            openedBy: operator.userId,
            openingAmount: Number(openingAmount) || 0
        });
    } catch (error) {
        if (error.code === 11000) {
            throw new AppError(409, 'Ya hay una caja abierta en esta sucursal', 'CASH_ALREADY_OPEN');
        }
        throw error;
    }
};

// ==========================================
// CIERRE
// ==========================================

/**
 * Cierra la caja abierta de la sucursal del operario. El esperado es
 * apertura + ventas en EFECTIVO de la sesión; la diferencia (sobrante o
 * faltante) queda asentada en el libro diario.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId, userId }.
 * @param {Object} data { closingAmount }
 * @returns {Promise<Object>} La sesión de caja cerrada.
 * @throws {Error} 400 si falta el monto contado; 409 si no hay caja abierta.
 */
const closeCash = async (orgId, operator, { closingAmount }) => {
    if (closingAmount === undefined || closingAmount === null) {
        throw new AppError(400, 'Falta el monto contado al cierre (closingAmount)');
    }

    const session = await mongoose.startSession();
    try {
        let caja;
        await session.withTransaction(async () => {
            caja = await CashSession.findOne({
                orgId, branchId: operator.branchId, status: 'open'
            }).session(session);
            if (!caja) throw new AppError(409, 'No hay una caja abierta para cerrar', 'NO_OPEN_CASH');

            // caja.orgId ya es ObjectId: sirve tal cual en el aggregate.
            const [efectivo] = await Sale.aggregate([
                { $match: { orgId: caja.orgId, cashSessionId: caja._id, paymentMethod: 'efectivo' } },
                { $group: { _id: null, total: { $sum: '$total' } } }
            ]).session(session);

            const expected = Math.round((caja.openingAmount + (efectivo?.total || 0)) * 100) / 100;
            const difference = Math.round((Number(closingAmount) - expected) * 100) / 100;

            caja.status = 'closed';
            caja.closedBy = operator.userId;
            caja.closedAt = new Date();
            caja.closingAmount = Number(closingAmount);
            caja.expectedAmount = expected;
            caja.difference = difference;
            await caja.save({ session });

            if (difference !== 0) {
                await LedgerEntry.create([{
                    orgId,
                    branchId: operator.branchId,
                    type: difference > 0 ? 'ingreso' : 'egreso',
                    source: 'cierre_caja',
                    concept: difference > 0
                        ? `Sobrante de caja (cierre ${caja._id.toString().slice(-6)})`
                        : `Faltante de caja (cierre ${caja._id.toString().slice(-6)})`,
                    amount: Math.abs(difference),
                    paymentMethod: 'efectivo',
                    cashSessionId: caja._id
                }], { session });
            }
        });

        // Tarea en background: intentar autocompletar imágenes faltantes con OFF.
        // En los tests no corre: saldría a internet y quedaría viva después de
        // cerrar la base.
        if (process.env.NODE_ENV !== 'test') {
            syncMissingImagesForBranch(orgId, operator.branchId).catch(err => {
                console.error('Error en background task syncMissingImagesForBranch:', err);
            });
        }

        return caja;
    } finally {
        session.endSession();
    }
};

module.exports = { getOpenCash, getLastClosedCash, listAllSessions, getSessionMovements, getSalesBySession, openCash, closeCash };
