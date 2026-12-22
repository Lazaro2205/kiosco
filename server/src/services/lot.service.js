const mongoose = require('mongoose');
const { StockLot, Article, Category, BranchStock } = require('../models');
const { AppError } = require('../middlewares/error');
const { dayRange } = require('../utils/dates');

// Lotes y vencimientos (tarjeta 4.1). Las funciones de stock.service.js las
// llaman dentro de su transacción, cada vez que el stock cambia:
//
//   - Al entrar mercadería con fecha (compra, ingreso rápido, ingreso
//     manual) de un artículo de un rubro con requiereVencimiento, se suma a
//     su lote (sumarALote).
//   - Al salir (venta, baja, ajuste para abajo) se descuenta en este orden:
//     primero el stock sin lote, después los lotes del que vence antes al que
//     vence después, y los ya vencidos al final (consumirDeLotes).
//   - Al volver (anulación, devolución) vuelve al lote del que salió
//     (devolverALotes).
//
// Regla que nunca se rompe: los lotes de un artículo en una sucursal suman
// como mucho el stock total (BranchStock.quantity). Lo que falta es "stock
// sin lote".

const SOLO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Convierte la fecha de vencimiento que llega del front en el inicio de ese
 * día en hora de Argentina. "2026-12-20" vence el 20 en Argentina, no el 19
 * a las 21 h (lo que daría new Date("2026-12-20") en UTC).
 * @param {string|Date} valor Fecha ("2026-12-20") o fecha con hora.
 * @returns {Date}
 * @throws {Error} 400 si la fecha es inválida.
 */
const parseVencimiento = (valor) => {
    const texto = valor instanceof Date ? valor.toISOString() : String(valor).trim();
    const base = SOLO_FECHA.test(texto) ? new Date(`${texto}T12:00:00Z`) : new Date(texto);
    if (Number.isNaN(base.getTime())) throw new AppError(400, `Fecha de vencimiento inválida: ${texto}`);
    return dayRange(base).start;
};

/** Código de lote limpio, o null si no vino (es opcional). */
const limpiarCodigo = (code) => {
    const limpio = code === undefined || code === null ? '' : String(code).trim();
    return limpio || null;
};

/** Inicio del día de hoy en Argentina: un lote con expiresAt anterior está vencido. */
const hoy = () => dayRange().start;

/**
 * Qué artículos de la lista usan lotes: los de rubros con requiereVencimiento.
 * @param {string} orgId
 * @param {Array<string>} articleIds
 * @param {import('mongoose').ClientSession} [session]
 * @returns {Promise<Set<string>>} Ids (como texto) de los que usan lotes.
 */
const articulosConLotes = async (orgId, articleIds, session) => {
    const articulos = await Article.find({ orgId, _id: { $in: articleIds } })
        .select('categoryId').session(session || null).lean();
    const categoryIds = [...new Set(articulos.map(a => a.categoryId && String(a.categoryId)).filter(Boolean))];
    if (categoryIds.length === 0) return new Set();
    const conVencimiento = await Category.find({ orgId, _id: { $in: categoryIds }, requiereVencimiento: true })
        .select('_id').session(session || null).lean();
    const cats = new Set(conVencimiento.map(c => String(c._id)));
    return new Set(articulos.filter(a => a.categoryId && cats.has(String(a.categoryId))).map(a => String(a._id)));
};

/** Si un artículo usa lotes. */
const usaLotes = async (orgId, articleId, session) =>
    (await articulosConLotes(orgId, [articleId], session)).has(String(articleId));

/** Unidades en lotes de un artículo en una sucursal. */
const sumaDeLotes = async (orgId, branchId, articleId, session) => {
    const [r] = await StockLot.aggregate([
        { $match: { orgId: new mongoose.Types.ObjectId(String(orgId)), branchId: new mongoose.Types.ObjectId(String(branchId)), articleId: new mongoose.Types.ObjectId(String(articleId)) } },
        { $group: { _id: null, total: { $sum: '$quantity' } } }
    ]).session(session || null);
    return r ? r.total : 0;
};

/**
 * Suma unidades a un lote (lo crea si no existe). Nunca deja que los lotes
 * superen el stock total: si no hay lugar, suma lo que entra. Eso pasa, por
 * ejemplo, cuando una compra cubre un ingreso rápido sin fecha que ya se
 * vendió en parte: solo las unidades que quedan pasan al lote.
 * Se llama DESPUÉS de actualizar BranchStock.
 * @param {string} orgId
 * @param {Object} data { branchId, articleId, expiresAt (Date ya normalizada),
 *   code, quantity, unitCost, purchaseId, stockTotal (BranchStock.quantity actual) }
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<{ lot: Object|null, added: number }>}
 */
const sumarALote = async (orgId, { branchId, articleId, expiresAt, code, quantity, unitCost, purchaseId, stockTotal }, session) => {
    const lugar = stockTotal - await sumaDeLotes(orgId, branchId, articleId, session);
    const suma = Math.min(quantity, Math.max(lugar, 0));
    if (suma <= 0) return { lot: null, added: 0 };

    const set = {};
    if (unitCost !== undefined) set.unitCost = unitCost;
    if (purchaseId) set.purchaseId = purchaseId;
    const lot = await StockLot.findOneAndUpdate(
        { orgId, branchId, articleId, expiresAt, code: limpiarCodigo(code) },
        { $inc: { quantity: suma }, ...(Object.keys(set).length ? { $set: set } : {}) },
        { upsert: true, returnDocument: 'after', session }
    );
    return { lot, added: suma };
};

/**
 * Descuenta unidades de los lotes de un artículo cuando el stock baja.
 * Orden: primero el stock sin lote, después los lotes sin vencer del que
 * vence antes al que vence después, y los vencidos al final. Con `lotId`,
 * descuenta solo de ese lote.
 * @param {string} orgId
 * @param {Object} data { branchId, articleId, quantity, stockAntes (total
 *   antes de bajar), lotId? }
 * @param {import('mongoose').ClientSession} session
 * @returns {Promise<Array<{ lotId, expiresAt, code, quantity, expired }>>}
 *   De qué lotes salió. Lo que salió del stock sin lote no figura.
 * @throws {Error} 404 si lotId no es un lote de ese artículo y sucursal; 409
 *   si el lote no tiene esas unidades.
 */
const consumirDeLotes = async (orgId, { branchId, articleId, quantity, stockAntes, lotId }, session) => {
    if (lotId) {
        if (!mongoose.isValidObjectId(lotId)) throw new AppError(404, 'Lote no encontrado', 'LOT_NOT_FOUND');
        const lote = await StockLot.findOne({ _id: lotId, orgId, branchId, articleId }).session(session);
        if (!lote) throw new AppError(404, 'Lote no encontrado', 'LOT_NOT_FOUND');
        if (lote.quantity < quantity) {
            throw new AppError(409, `El lote tiene ${lote.quantity} unidades y se pidieron ${quantity}`, 'LOT_INSUFFICIENT',
                { lotId: String(lote._id), available: lote.quantity, requested: quantity });
        }
        lote.quantity -= quantity;
        await lote.save({ session });
        return [{ lotId: lote._id, expiresAt: lote.expiresAt, code: lote.code, quantity, expired: lote.expiresAt < hoy() }];
    }

    const lotes = await StockLot.find({ orgId, branchId, articleId, quantity: { $gt: 0 } })
        .sort({ expiresAt: 1, createdAt: 1 }).session(session);
    if (lotes.length === 0) return [];

    const enLotes = lotes.reduce((t, l) => t + l.quantity, 0);
    const sinLote = Math.max(stockAntes - enLotes, 0);
    let resta = quantity - Math.min(sinLote, quantity);

    const limite = hoy();
    const ordenados = [...lotes.filter(l => l.expiresAt >= limite), ...lotes.filter(l => l.expiresAt < limite)];
    const salidas = [];
    for (const lote of ordenados) {
        if (resta <= 0) break;
        const toma = Math.min(lote.quantity, resta);
        lote.quantity -= toma;
        await lote.save({ session });
        salidas.push({ lotId: lote._id, expiresAt: lote.expiresAt, code: lote.code, quantity: toma, expired: lote.expiresAt < limite });
        resta -= toma;
    }
    return salidas;
};

/**
 * Devuelve unidades a los lotes de los que salieron (anulación, devolución).
 * Se llama DESPUÉS de subir BranchStock.
 * @param {string} orgId
 * @param {Array<{ lotId, quantity }>} entradas
 * @param {import('mongoose').ClientSession} session
 */
const devolverALotes = async (orgId, entradas, session) => {
    for (const { lotId, quantity } of entradas) {
        if (quantity > 0) {
            await StockLot.updateOne({ _id: lotId, orgId }, { $inc: { quantity } }, { session });
        }
    }
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lotes con unidades de un artículo (o de todos) en una sucursal, con el
 * stock sin lote de cada artículo.
 * @param {string} orgId
 * @param {Object} filtros { branchId (obligatorio), articleId? }
 * @returns {Promise<Array<{ articleId, stock, sinLote, lots: Array }>>}
 */
const getLots = async (orgId, { branchId, articleId } = {}) => {
    if (!branchId || !mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Falta la sucursal (branchId)');
    if (articleId !== undefined && !mongoose.isValidObjectId(articleId)) throw new AppError(404, 'Artículo no encontrado');
    const filtro = { orgId, branchId, quantity: { $gt: 0 } };
    if (articleId) filtro.articleId = articleId;
    const lotes = await StockLot.find(filtro).sort({ expiresAt: 1 }).lean();

    const porArticulo = new Map();
    for (const l of lotes) {
        const k = String(l.articleId);
        if (!porArticulo.has(k)) porArticulo.set(k, []);
        porArticulo.get(k).push(l);
    }
    if (articleId && !porArticulo.has(String(articleId))) porArticulo.set(String(articleId), []);

    const stocks = await BranchStock.find({ orgId, branchId, articleId: { $in: [...porArticulo.keys()] } }).lean();
    const stockDe = new Map(stocks.map(s => [String(s.articleId), s.quantity]));
    const limite = hoy();
    return [...porArticulo.entries()].map(([id, lots]) => {
        const stock = stockDe.get(id) || 0;
        const enLotes = lots.reduce((t, l) => t + l.quantity, 0);
        return {
            articleId: id, stock, sinLote: Math.max(stock - enLotes, 0),
            lots: lots.map(l => ({ ...l, expired: l.expiresAt < limite }))
        };
    });
};

/**
 * Lotes con unidades que vencen hasta dentro de `days` días (incluye los ya
 * vencidos), del que vence antes al que vence después. Sin branchId, de
 * todas las sucursales de la empresa.
 * @param {string} orgId
 * @param {Object} filtros { branchId?, days }
 * @returns {Promise<Array>} Lotes con article { _id, code, name }, branch { _id, name },
 *   daysLeft (negativo = vencido hace tantos días) y expired.
 */
const getExpiringLots = async (orgId, { branchId, days }) => {
    const filtro = { orgId, quantity: { $gt: 0 } };
    if (branchId !== undefined) {
        if (!mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Sucursal inexistente');
        filtro.branchId = branchId;
    }
    const inicioHoy = hoy();
    const DIA = 24 * 60 * 60 * 1000;
    filtro.expiresAt = { $lte: new Date(inicioHoy.getTime() + days * DIA) };
    const lotes = await StockLot.find(filtro).sort({ expiresAt: 1 })
        .populate('articleId', 'code name').populate('branchId', 'name').lean();
    return lotes.map(({ articleId, branchId: branch, ...l }) => ({
        ...l, article: articleId, branch,
        daysLeft: Math.round((l.expiresAt - inicioHoy) / DIA),
        expired: l.expiresAt < inicioHoy
    }));
};

module.exports = {
    parseVencimiento, limpiarCodigo, articulosConLotes, usaLotes, sumaDeLotes,
    sumarALote, consumirDeLotes, devolverALotes, getLots, getExpiringLots
};
