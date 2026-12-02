const {
    getAllArticles, getArticlesForBranch, createArticle, updateArticle, deactivateArticle
} = require('../services/article.service');
const { setStockManual, incrementStockManual } = require('../services/stock.service');
const { respondError } = require('../utils/logger');

// Capa HTTP fina: traduce request <-> article.service. Sin lógica de negocio acá.

const getAll = async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 10;
        const result = await getAllArticles(req.orgId, req.query.branchId, page, limit);
        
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
        const { branchId, quantity, increment } = req.body;
        if (!branchId || (quantity === undefined && increment === undefined)) {
            return res.status(400).json({ success: false, message: 'Faltan branchId y quantity (o increment)' });
        }
        // increment: suma unidades de forma atómica (ingreso por escáner).
        // quantity: fija el stock a un valor exacto (ajuste desde Artículos).
        const data = increment !== undefined
            ? await incrementStockManual(req.orgId, branchId, req.params.id, increment)
            : await setStockManual(req.orgId, branchId, req.params.id, quantity);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'articles.setStock' });
    }
};

module.exports = { getAll, getForOperator, create, update, deactivate, setStock };
