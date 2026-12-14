const { Sale, Purchase, LedgerEntry, Article, User } = require('../models');
const { oid } = require('../utils/ids');
const { parseDateFilter } = require('../utils/dates');
const { TIMEZONE } = require('../config/constants');

// Reportes y estadísticas del dashboard del propietario. Todo de solo lectura:
// agrega sobre Sale, Purchase y LedgerEntry, nunca escribe.
//
// Anulaciones y devoluciones (tarjeta 3.3): las ventas anuladas no cuentan
// (ni ingreso, ni ticket, ni costo), y en el libro diario se ignoran el
// ingreso marcado como voided y su egreso inverso. Las devoluciones sí son
// plata que salió: quedan como egreso, y en el margen se descuentan las
// unidades devueltas.
// Todas las funciones reciben orgId primero. En los aggregate el orgId se
// convierte a ObjectId con oid(): ahí Mongoose no convierte los tipos solo.

// Ventas que cuentan: todas menos las anuladas.
const soloVigentes = (match) => ({ ...match, status: { $ne: 'anulada' } });
// Asientos que cuentan: sin el ingreso de una venta anulada ni su inverso.
const sinAnulaciones = (match) => ({ ...match, voided: { $ne: true }, source: { $ne: 'anulacion' } });
// Unidades de una línea que el cliente se quedó (vendidas − devueltas).
const UNIDADES_NETAS = { $subtract: ['$items.quantity', { $ifNull: ['$items.returnedQty', 0] }] };
const UNIDADES_DANADAS = { $ifNull: ['$items.returnedDamagedQty', 0] };

// ==========================================
// RESUMEN
// ==========================================

/**
 * Resumen para el dashboard: ingresos/egresos del libro diario + margen
 * bruto real de ventas (precio - costo promedio al momento de vender), sin
 * ventas anuladas y descontando lo devuelto.
 * @param {string} orgId Empresa.
 * @param {Object} [filter={}] Filtros: { branchId, from, to }. from/to aceptan
 *   una fecha ("2026-11-30", un día en Argentina) o fecha y hora ISO.
 * @returns {Promise<Object>} { ingresos, egresos, saldoNeto, ventas }. ventas
 *   trae facturado, costoMercaderia, margenBruto, unidades, cantidadTickets,
 *   devuelto (monto de las devoluciones) y perdidaDanados (costo de lo que
 *   volvió dañado, ya incluido en costoMercaderia).
 */
const getSummary = async (orgId, { branchId, from, to } = {}) => {
    const match = { orgId: oid(orgId) };
    if (branchId) match.branchId = oid(branchId);
    if (from || to) {
        match.createdAt = {};
        if (from) match.createdAt.$gte = parseDateFilter(from, 'from');
        if (to) match.createdAt.$lte = parseDateFilter(to, 'to');
    }

    const porTipo = await LedgerEntry.aggregate([
        { $match: sinAnulaciones(match) },
        { $group: { _id: '$type', total: { $sum: '$amount' } } }
    ]);
    const ingresos = porTipo.find(r => r._id === 'ingreso')?.total || 0;
    const egresos = porTipo.find(r => r._id === 'egreso')?.total || 0;

    // Lo devuelto no se facturó; si volvió al stock tampoco es costo. Lo que
    // volvió dañado sí: es mercadería perdida, al costo de la venta.
    const [margen] = await Sale.aggregate([
        { $match: soloVigentes(match) },
        { $unwind: '$items' },
        {
            $group: {
                _id: null,
                ventas: { $sum: { $multiply: ['$items.unitPrice', UNIDADES_NETAS] } },
                costo: { $sum: { $multiply: ['$items.costAtSale', { $add: [UNIDADES_NETAS, UNIDADES_DANADAS] }] } },
                devuelto: { $sum: { $multiply: ['$items.unitPrice', { $ifNull: ['$items.returnedQty', 0] }] } },
                perdidaDanados: { $sum: { $multiply: ['$items.costAtSale', UNIDADES_DANADAS] } },
                unidades: { $sum: UNIDADES_NETAS },
                tickets: { $addToSet: '$_id' }
            }
        }
    ]);

    return {
        ingresos, egresos,
        saldoNeto: Math.round((ingresos - egresos) * 100) / 100,
        ventas: {
            facturado: margen?.ventas || 0,
            costoMercaderia: Math.round((margen?.costo || 0) * 100) / 100,
            margenBruto: Math.round(((margen?.ventas || 0) - (margen?.costo || 0)) * 100) / 100,
            unidades: margen?.unidades || 0,
            cantidadTickets: margen?.tickets?.length || 0,
            devuelto: Math.round((margen?.devuelto || 0) * 100) / 100,
            perdidaDanados: Math.round((margen?.perdidaDanados || 0) * 100) / 100
        }
    };
};

// ==========================================
// ANALÍTICA
// ==========================================

/**
 * Análisis completo para el panel de estadísticas: top artículos,
 * histórico de precios de compra/venta, ventas por operario, balance
 * mensual y desglose de egresos.
 * @param {string} orgId Empresa.
 * @param {Object} [filter={}] Filtros: { branchId, from, to }. from/to aceptan
 *   una fecha ("2026-11-30", un día en Argentina) o fecha y hora ISO.
 * @returns {Promise<Object>} { topArticles, priceHistory, salesByOperator,
 *   monthlyBalance, monthlySummary, expenseBreakdown }.
 */
const getAnalytics = async (orgId, { branchId, from, to } = {}) => {
    const match = { orgId: oid(orgId) };
    if (branchId) match.branchId = oid(branchId);
    if (from || to) {
        match.createdAt = {};
        if (from) match.createdAt.$gte = parseDateFilter(from, 'from');
        if (to) match.createdAt.$lte = parseDateFilter(to, 'to');
    }

    const [topArticles, purchaseHistory, saleHistory, operatorSales, monthlyBalance, expenseBreakdown, articleCatalog] = await Promise.all([
        Sale.aggregate([
            { $match: soloVigentes(match) },
            { $unwind: '$items' },
            {
                $group: {
                    _id: '$items.articleId',
                    name: { $first: '$items.name' },
                    soldUnits: { $sum: UNIDADES_NETAS },
                    revenue: { $sum: { $multiply: ['$items.unitPrice', UNIDADES_NETAS] } },
                    avgSalePrice: { $avg: '$items.unitPrice' }
                }
            },
            { $sort: { soldUnits: -1, revenue: -1 } },
            { $limit: 8 }
        ]),
        Purchase.aggregate([
            { $match: match },
            { $unwind: '$items' },
            {
                $group: {
                    _id: '$items.articleId',
                    name: { $first: '$items.name' },
                    avgCost: { $avg: '$items.unitCost' },
                    purchases: { $sum: 1 },
                    suppliers: { $addToSet: '$supplierName' },
                    latestPurchase: { $max: '$createdAt' }
                }
            },
            { $sort: { avgCost: -1 } }
        ]),
        Sale.aggregate([
            { $match: soloVigentes(match) },
            { $unwind: '$items' },
            {
                $group: {
                    _id: '$items.articleId',
                    name: { $first: '$items.name' },
                    avgSoldPrice: { $avg: '$items.unitPrice' },
                    unitsSold: { $sum: UNIDADES_NETAS },
                    soldTickets: { $sum: 1 }
                }
            },
            { $sort: { unitsSold: -1 } }
        ]),
        Sale.aggregate([
            { $match: soloVigentes(match) },
            {
                $group: {
                    _id: '$operatorId',
                    soldTickets: { $sum: 1 },
                    totalSales: { $sum: '$total' }
                }
            },
            { $sort: { totalSales: -1 } }
        ]),
        LedgerEntry.aggregate([
            { $match: sinAnulaciones(match) },
            {
                $group: {
                    _id: {
                        // Mes en la zona del negocio: una venta del 30/11 a las 22 h es de noviembre.
                        month: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: TIMEZONE } }
                    },
                    ingresos: {
                        $sum: { $cond: [{ $eq: ['$type', 'ingreso'] }, '$amount', 0] }
                    },
                    egresos: {
                        $sum: { $cond: [{ $eq: ['$type', 'egreso'] }, '$amount', 0] }
                    }
                }
            },
            { $sort: { '_id.month': 1 } }
        ]),
        LedgerEntry.aggregate([
            { $match: { ...sinAnulaciones(match), type: 'egreso' } },
            {
                $group: {
                    _id: '$concept',
                    total: { $sum: '$amount' },
                    source: { $first: '$source' }
                }
            },
            { $sort: { total: -1 } },
            { $limit: 8 }
        ]),
        Article.find({ orgId, active: true }).select('_id name salePrice').lean()
    ]);

    const articleMap = new Map(articleCatalog.map((article) => [article._id.toString(), article]));
    const purchaseMap = new Map(purchaseHistory.map((entry) => [entry._id.toString(), entry]));
    const saleMap = new Map(saleHistory.map((entry) => [entry._id.toString(), entry]));

    const allArticleIds = Array.from(new Set([
        ...topArticles.map((item) => item._id.toString()),
        ...purchaseHistory.map((item) => item._id.toString()),
        ...saleHistory.map((item) => item._id.toString())
    ]));

    const priceHistory = allArticleIds.map((articleId) => {
        const article = articleMap.get(articleId);
        const purchaseEntry = purchaseMap.get(articleId);
        const saleEntry = saleMap.get(articleId);
        const avgPurchase = Number(purchaseEntry?.avgCost || 0);
        const avgSale = Number(saleEntry?.avgSoldPrice || 0);
        const currentSalePrice = Number(article?.salePrice || 0);
        const spreadHistorical = Math.round((avgSale - avgPurchase) * 100) / 100;
        const spreadCurrent = Math.round((currentSalePrice - avgPurchase) * 100) / 100;

        return {
            articleId,
            name: purchaseEntry?.name || saleEntry?.name || article?.name || 'Artículo sin nombre',
            currentSalePrice,
            avgPurchasePrice: Math.round(avgPurchase * 100) / 100,
            avgSalePrice: Math.round(avgSale * 100) / 100,
            historicalDifference: spreadHistorical,
            currentDifference: spreadCurrent,
            suppliers: (purchaseEntry?.suppliers || []).filter(Boolean).sort(),
            latestPurchase: purchaseEntry?.latestPurchase || null,
            unitsSold: Number(saleEntry?.unitsSold || 0),
            soldTickets: Number(saleEntry?.soldTickets || 0)
        };
    }).filter((item) => item.avgPurchasePrice > 0 || item.avgSalePrice > 0 || item.currentSalePrice > 0)
      .sort((a, b) => (b.unitsSold || 0) - (a.unitsSold || 0) || (b.currentDifference || 0) - (a.currentDifference || 0));

    const operatorNames = await User.find({ orgId }).select('_id name').lean();
    const operatorMap = new Map(operatorNames.map((operator) => [operator._id.toString(), operator.name]));

    const salesByOperator = operatorSales
        .map((entry) => ({
            operatorId: entry._id.toString(),
            name: operatorMap.get(entry._id.toString()) || 'Operario sin nombre',
            soldTickets: entry.soldTickets,
            totalSales: Math.round((entry.totalSales || 0) * 100) / 100
        }))
        .sort((a, b) => b.totalSales - a.totalSales);

    const monthly = monthlyBalance.map((entry) => {
        const ingresos = Math.round((entry.ingresos || 0) * 100) / 100;
        const egresos = Math.round((entry.egresos || 0) * 100) / 100;
        const balance = Math.round((ingresos - egresos) * 100) / 100;
        return {
            month: entry._id.month,
            ingresos,
            egresos,
            balance,
            ganancia: balance > 0 ? balance : 0,
            perdida: balance < 0 ? Math.abs(balance) : 0
        };
    });

    const ganancias = monthly.reduce((sum, item) => sum + item.ganancia, 0);
    const perdidas = monthly.reduce((sum, item) => sum + item.perdida, 0);

    return {
        topArticles: topArticles.map((item) => ({
            articleId: item._id.toString(),
            name: item.name,
            soldUnits: item.soldUnits,
            revenue: Math.round((item.revenue || 0) * 100) / 100,
            avgSalePrice: Math.round((item.avgSalePrice || 0) * 100) / 100
        })),
        priceHistory: priceHistory.slice(0, 10),
        salesByOperator,
        monthlyBalance: monthly,
        monthlySummary: {
            ganancias: Math.round(ganancias * 100) / 100,
            perdidas: Math.round(perdidas * 100) / 100,
            balance: Math.round((ganancias - perdidas) * 100) / 100
        },
        expenseBreakdown: expenseBreakdown.map((entry) => ({
            concept: entry._id,
            source: entry.source,
            total: Math.round((entry.total || 0) * 100) / 100
        }))
    };
};

// ==========================================
// MOVIMIENTOS
// ==========================================

/**
 * Libro diario: últimos movimientos de ingresos/egresos.
 * @param {string} orgId Empresa.
 * @param {Object} [filter={}] Filtros: { branchId, limit }.
 * @returns {Promise<Array>} Movimientos ordenados por fecha descendente.
 */
const getMovements = async (orgId, { branchId, limit = 50 } = {}) => {
    const filtro = { orgId };
    if (branchId) filtro.branchId = branchId;
    return LedgerEntry.find(filtro).sort({ createdAt: -1 }).limit(Number(limit));
};

module.exports = { getSummary, getAnalytics, getMovements };
