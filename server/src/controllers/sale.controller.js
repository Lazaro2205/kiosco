const {
    createSale, voidSale, createSaleReturn, getSaleByNumber, getCurrentSessionSales, getDailyByBranch
} = require('../services/sale.service');
const { respondError } = require('../utils/logger');

// Capa HTTP fina: traduce request <-> sale.service. Sin lógica de negocio acá.
// Todos los endpoints operan con el contexto del OPERARIO (req.operator).

const create = async (req, res) => {
    try {
        const data = await createSale(req.orgId, req.operator, req.body);
        res.status(201).json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'sales.create', inputs: req.body });
    }
};

// Ventas de la caja actualmente abierta (para el resumen del turno).
const getCurrentSession = async (req, res) => {
    try {
        const data = await getCurrentSessionSales(req.orgId, req.operator);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'sales.getCurrentSession' });
    }
};

// Ventas del día de MI sucursal. La sucursal sale siempre del token: el
// :branchId de la URL se ignora (ver cash.controller.getLastClosed).
const getRecent = async (req, res) => {
    try {
        const data = await getDailyByBranch(req.orgId, req.operator.branchId);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'sales.getRecent' });
    }
};

// Anular una venta del turno (tarjeta 3.3). Body: { reason }.
const voidOne = async (req, res) => {
    try {
        const data = await voidSale(req.orgId, req.operator, req.params.id, req.body);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'sales.void', inputs: req.body });
    }
};

// Devolución de una venta (tarjeta 3.3). Body: { items: [{ articleId,
// quantity, damaged }], refundMethod, reason }.
const createReturn = async (req, res) => {
    try {
        const data = await createSaleReturn(req.orgId, req.operator, req.params.id, req.body);
        res.status(201).json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'sales.createReturn', inputs: req.body });
    }
};

// Una venta de MI sucursal por su número, con sus devoluciones (para buscar
// el ticket que trae el cliente).
const getByNumber = async (req, res) => {
    try {
        const data = await getSaleByNumber(req.orgId, req.operator, req.params.number);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'sales.getByNumber' });
    }
};

module.exports = { create, getCurrentSession, getRecent, voidOne, createReturn, getByNumber };
