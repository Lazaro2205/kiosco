const {
    getAllArticles, getArticlesForBranch, createArticle, updateArticle, deactivateArticle
} = require('../services/article.service');
const {
    setStockManual, incrementStockManual, getStockMovements, setMinStock, getLowStock, quickEntry,
    expireLot, getExpiring
} = require('../services/stock.service');
const { getLots } = require('../services/lot.service');
const { respondError } = require('../utils/logger');
const { actorDesdeRequest } = require('../utils/actor');

// Capa HTTP fina: traduce request <-> article.service. Sin lógica de negocio acá.

const getAll = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const result = await getAllArticles(req.orgId, req.query.branchId, page, limit, {
            lowStock: req.query.lowStock
        });
        
        // Devolvemos los artículos en 'data' para no romper temporalmente
        // el frontend actual, e incluimos la metadata de paginación extra.
        res.json({ 
            success: true, 
            data: result.items, 
            pagination: { 
                page, 
                limit, 
                total: result.total, 
                totalPages: result.totalPages 
            } 
        });
    } catch (error) {
        respondError(res, error, { context: 'articles.getAll' });
    }
};

// Catálogo con existencias de la sucursal del operario (grilla del punto de
// venta). No expone avgCost: el operario no debe ver el costo/margen.
const getForOperator = async (req, res) => {
    try {
        const data = await getArticlesForBranch(req.orgId, req.operator.branchId);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.getForOperator' });
    }
};

const create = async (req, res) => {
    try {
        const data = await createArticle(req.orgId, req.body);
        res.status(201).json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.create', inputs: req.body });
    }
};

const update = async (req, res) => {
    try {
        const data = await updateArticle(req.orgId, req.params.id, req.body);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.update', inputs: req.body });
    }
};

const deactivate = async (req, res) => {
    try {
        await deactivateArticle(req.orgId, req.params.id);
        res.json({ success: true, message: 'Artículo dado de baja' });
    } catch (error) {
        respondError(res, error, { context: 'articles.deactivate' });
    }
};

const setStock = async (req, res) => {
    try {
        const { branchId, quantity, increment, unitCost, reason, minStock, expiresAt, lotCode, lotId } = req.body;
        if (!branchId || (quantity === undefined && increment === undefined && minStock === undefined)) {
            return res.status(400).json({ success: false, message: 'Faltan branchId y quantity, increment o minStock' });
        }
        // increment: suma (con unitCost obligatorio) o resta unidades
        // (ingreso por escáner, baja). quantity: fija el stock a un valor
        // exacto (ajuste desde Artículos). Los dos dejan un movimiento en el
        // historial con el motivo (reason) y quién lo hizo.
        // minStock: guarda el stock mínimo (tarjeta 3.2); puede venir solo o
        // junto con lo anterior.
        const datos = { branchId, articleId: req.params.id, reason, by: actorDesdeRequest(req) };
        let data;
        if (increment !== undefined) {
            // Lotes (tarjeta 4.1): al sumar, expiresAt y lotCode lo ponen en un
            // lote; al restar, lotId elige de qué lote sale.
            data = await incrementStockManual(req.orgId, { ...datos, quantity: increment, unitCost, expiresAt, lotCode, lotId });
        } else if (quantity !== undefined) {
            data = await setStockManual(req.orgId, { ...datos, quantity });
        }
        if (minStock !== undefined) {
            data = await setMinStock(req.orgId, { branchId, articleId: req.params.id, minStock });
        }
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.setStock' });
    }
};

// Historial de stock (tarjeta 3.1). Filtros: ?branchId&articleId&type&from&to&page&limit
const getMovements = async (req, res) => {
    try {
        const { items, total, page, limit, totalPages } = await getStockMovements(req.orgId, req.query);
        res.json({ success: true, data: items, pagination: { page, limit, total, totalPages } });
    } catch (error) {
        respondError(res, error, { context: 'articles.getMovements' });
    }
};

// Lista de faltantes de una sucursal (tarjeta 3.2, planes pagos). ?branchId
const getLowStockList = async (req, res) => {
    try {
        const data = await getLowStock(req.orgId, req.query.branchId);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.getLowStock' });
    }
};

// Ingreso rápido desde la caja (tarjeta 3.2): el operario carga mercadería
// que llegó sin estar en el sistema. La sucursal sale del token, nunca del body.
// Body: { articleId, quantity, unitCost?, reason? }
const quickEntryOperator = async (req, res) => {
    try {
        const { articleId, quantity, unitCost, reason, expiresAt, lotCode } = req.body;
        const data = await quickEntry(req.orgId, {
            branchId: req.operator.branchId, articleId, quantity, unitCost, reason, expiresAt, lotCode,
            by: actorDesdeRequest(req)
        });
        res.status(201).json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'pos.quickEntry', inputs: req.body });
    }
};

// ==========================================
// LOTES Y VENCIMIENTOS (tarjeta 4.1)
// ==========================================

// Lotes con unidades de una sucursal (?branchId, obligatorio) o de un
// artículo (?articleId), con el stock sin lote de cada artículo.
const getLotsList = async (req, res) => {
    try {
        const data = await getLots(req.orgId, { branchId: req.query.branchId, articleId: req.query.articleId });
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.getLots' });
    }
};

// Lo que vence en los próximos días y lo ya vencido (planes pagos).
// ?branchId (opcional) &days (si falta, los de la empresa).
const getExpiringList = async (req, res) => {
    try {
        const data = await getExpiring(req.orgId, { branchId: req.query.branchId, days: req.query.days });
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.getExpiring' });
    }
};

// Baja por vencimiento de un lote. Body: { quantity?, reason? }.
const expire = async (req, res) => {
    try {
        const { quantity, reason } = req.body || {};
        const data = await expireLot(req.orgId, {
            lotId: req.params.lotId, quantity, reason, by: actorDesdeRequest(req)
        });
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.expireLot', inputs: req.body });
    }
};

// Lo mismo desde la caja: solo lotes de la sucursal del operario.
const getLotsOperator = async (req, res) => {
    try {
        const data = await getLots(req.orgId, { branchId: req.operator.branchId, articleId: req.query.articleId });
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'pos.getLots' });
    }
};

const expireOperator = async (req, res) => {
    try {
        const { quantity, reason } = req.body || {};
        const data = await expireLot(req.orgId, {
            lotId: req.params.lotId, quantity, reason,
            branchId: req.operator.branchId, by: actorDesdeRequest(req)
        });
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'pos.expireLot', inputs: req.body });
    }
};

module.exports = {
    getAll, getForOperator, create, update, deactivate, setStock, getMovements,
    getLowStockList, quickEntryOperator,
    getLotsList, getExpiringList, expire, getLotsOperator, expireOperator
};
