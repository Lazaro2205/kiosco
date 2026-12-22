const mongoose = require('mongoose');
const { Purchase, Supplier, Article, Category, LedgerEntry, Branch, StockMovement } = require('../models');
const { addStockFromPurchase } = require('./stock.service');
const { parseVencimiento, articulosConLotes } = require('./lot.service');
const { AppError } = require('../middlewares/error');
const { PAYMENT_METHODS, PURCHASE_STATUS } = require('../config/constants');
const { normalizarActor } = require('../utils/actor');

// Compras de mercadería. Las registra el dueño o un operario con acceso a
// Compras. Todas las funciones reciben orgId primero.
//
// Una compra pasa por tres pasos:
//   1. prepararItems: valida artículos, cantidades, costos, vencimiento y
//      los ingresos rápidos que cubre (tarjeta 3.2).
//   2. guardar la compra, confirmada o en revisión.
//   3. aplicarCompra: suma stock, recalcula costos, arma los lotes (tarjeta
//      4.1), resuelve los ingresos rápidos y asienta el egreso. Una compra en revisión se guarda sin este
//      paso, y lo hace recién al confirmarla.

// ==========================================
// PASOS INTERNOS
// ==========================================

/**
 * Valida los ítems de una compra y arma lo que se guarda.
 *
 * Ingresos rápidos (item.quickEntryIds): tienen que ser movimientos
 * "ingreso_rapido" de esta empresa, de la misma sucursal y artículo, con
 * costo pendiente, y no estar ya en otra compra en revisión.
 * @param {string} orgId Empresa.
 * @param {string} branchId Sucursal destino.
 * @param {Array} items Ítems recibidos.
 * @param {import('mongoose').ClientSession} session
 * @param {Object} [opciones]
 * @param {string} [opciones.excluirCompraId] Compra que se está confirmando (sus ingresos rápidos no cuentan como "en otra compra").
 * @returns {Promise<{ purchaseItems: Array, total: number, faltantes: Array }>}
 *          faltantes = ítems cuya factura trae menos unidades que los ingresos rápidos que cubre.
 * @throws {Error} 400 si algún dato es inválido; 409 si un ingreso rápido ya está en otra compra en revisión.
 */
const prepararItems = async (orgId, branchId, items, session, { excluirCompraId } = {}) => {
    if (!Array.isArray(items) || items.length === 0) {
        throw new AppError(400, 'La compra debe incluir al menos un artículo');
    }

    const ids = items.map(i => i.articleId);
    const articulos = await Article.find({ orgId, _id: { $in: ids } }).session(session);
    const porId = new Map(articulos.map(a => [a._id.toString(), a]));

    // Qué categorías de estos artículos exigen vencimiento (tarjeta 4.1: el
    // código de lote es opcional, las boletas no lo traen).
    const categoryIds = [...new Set(articulos.map(a => a.categoryId?.toString()).filter(Boolean))];
    const categories = await Category.find({ orgId, _id: { $in: categoryIds } }).session(session);
    const catReqVto = new Map(categories.map(c => [c._id.toString(), c.requiereVencimiento]));

    // Ingresos rápidos que cubre la compra: todos juntos, para validarlos una vez.
    const todosLosIngresos = items.flatMap(i => (Array.isArray(i.quickEntryIds) ? i.quickEntryIds : []).map(String));
    if (new Set(todosLosIngresos).size !== todosLosIngresos.length) {
        throw new AppError(400, 'Un ingreso rápido aparece dos veces en la compra');
    }
    if (todosLosIngresos.some(id => !mongoose.isValidObjectId(id))) {
        throw new AppError(400, 'Ingreso rápido inválido');
    }
    let ingresos = new Map();
    if (todosLosIngresos.length) {
        const movimientos = await StockMovement.find({
            orgId, _id: { $in: todosLosIngresos }, type: 'ingreso_rapido'
        }).session(session);
        ingresos = new Map(movimientos.map(m => [m._id.toString(), m]));

        const filtroOtras = { orgId, status: 'en_revision', 'items.quickEntryIds': { $in: todosLosIngresos } };
        if (excluirCompraId) filtroOtras._id = { $ne: excluirCompraId };
        if (await Purchase.exists(filtroOtras).session(session)) {
            throw new AppError(409, 'Uno de los ingresos rápidos ya está en otra compra en revisión', 'QUICK_ENTRY_IN_REVIEW');
        }
    }

    const purchaseItems = [];
    const faltantes = [];
    let total = 0;
    for (const item of items) {
        const art = porId.get(String(item.articleId));
        if (!art) throw new AppError(400, 'Artículo inexistente en el catálogo');
        const qty = Number(item.quantity);
        const unitCost = Number(item.unitCost);
        if (!Number.isInteger(qty) || qty <= 0) throw new AppError(400, 'Cantidad inválida');
        if (item.unitCost === '' || item.unitCost === null || !Number.isFinite(unitCost) || unitCost < 0) {
            throw new AppError(400, 'Costo inválido');
        }

        const reqVto = art.categoryId ? catReqVto.get(art.categoryId.toString()) : false;
        if (reqVto && !item.fechaVencimiento) {
            throw new AppError(400, `El artículo ${art.name} requiere especificar la fecha de vencimiento obligatoriamente`);
        }

        const quickEntryIds = (Array.isArray(item.quickEntryIds) ? item.quickEntryIds : []).map(String);
        let quickEntryQty = 0;
        for (const id of quickEntryIds) {
            const mov = ingresos.get(id);
            if (!mov) throw new AppError(400, 'Ingreso rápido inexistente');
            if (!mov.costPending) throw new AppError(400, 'Ese ingreso rápido ya tiene costo: no hace falta vincularlo');
            if (String(mov.branchId) !== String(branchId)) {
                throw new AppError(400, 'El ingreso rápido es de otra sucursal');
            }
            if (String(mov.articleId) !== String(art._id)) {
                throw new AppError(400, `El ingreso rápido no es de ${art.name}`);
            }
            quickEntryQty += mov.quantity;
        }
        if (qty < quickEntryQty) {
            faltantes.push({ name: art.name, quantity: qty, quickEntryQty });
        }

        const purchaseItem = { articleId: art._id, name: art.name, quantity: qty, unitCost };
        if (item.lote && String(item.lote).trim()) purchaseItem.lote = String(item.lote).trim();
        // El vencimiento es el día en hora de Argentina (no UTC).
        if (item.fechaVencimiento) purchaseItem.fechaVencimiento = parseVencimiento(item.fechaVencimiento);
        if (quickEntryIds.length) {
            purchaseItem.quickEntryIds = quickEntryIds;
            purchaseItem.quickEntryQty = quickEntryQty;
        }
        purchaseItems.push(purchaseItem);
        total += unitCost * qty;
    }
    return { purchaseItems, total: Math.round(total * 100) / 100, faltantes };
};

/**
 * Aplica una compra ya guardada: suma stock y recalcula el costo promedio
 * de cada ítem, les pone costo a los ingresos rápidos que cubre y asienta el
 * egreso en el libro diario.
 * @param {string} orgId Empresa.
 * @param {Object} compra Documento Purchase (confirmada).
 * @param {Object} actor Quién la aplica (ver utils/actor.js).
 * @param {import('mongoose').ClientSession} session
 * @throws {Error} 409 si un ingreso rápido se resolvió mientras tanto, o si no alcanza el stock para bajar una diferencia.
 */
const aplicarCompra = async (orgId, compra, actor, session) => {
    // Artículos de rubros con vencimiento: sus unidades van a un lote (4.1).
    const conLotes = await articulosConLotes(orgId, compra.items.map(i => i.articleId), session);
    for (const item of compra.items) {
        const quickEntryIds = item.quickEntryIds || [];
        if (quickEntryIds.length) {
            // Resolver los ingresos rápidos: solo si siguen pendientes (si otro
            // los resolvió mientras tanto, la compra no se aplica).
            const resultado = await StockMovement.updateMany(
                { orgId, _id: { $in: quickEntryIds }, type: 'ingreso_rapido', costPending: true },
                { $set: { costPending: false, unitCost: item.unitCost, purchaseId: compra._id, resolvedAt: new Date() } },
                { session }
            );
            if (resultado.modifiedCount !== quickEntryIds.length) {
                throw new AppError(409, 'Uno de los ingresos rápidos ya fue resuelto por otra compra', 'QUICK_ENTRY_RESOLVED');
            }
        }

        await addStockFromPurchase(orgId, {
            branchId: compra.branchId, articleId: item.articleId,
            quantity: item.quantity, unitCost: item.unitCost,
            linkedQty: item.quickEntryQty || 0,
            purchaseId: compra._id, by: actor,
            lot: conLotes.has(String(item.articleId)) && item.fechaVencimiento
                ? { expiresAt: item.fechaVencimiento, code: item.lote }
                : undefined
        }, session);
    }

    await LedgerEntry.create([{
        orgId, branchId: compra.branchId,
        type: 'egreso', source: 'compra',
        concept: `Compra de mercadería${compra.supplierName ? ` - ${compra.supplierName}` : ''}`,
        amount: compra.total, paymentMethod: compra.paymentMethod, purchaseId: compra._id
    }], { session });
};

/** Texto del motivo automático de revisión. */
const motivoPorFaltantes = (faltantes) => faltantes
    .map(f => `${f.name}: la factura trae ${f.quantity} y los ingresos rápidos suman ${f.quickEntryQty}`)
    .join('; ');

/** Corre una función dentro de una transacción nueva. */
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

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Registra una compra. Si queda confirmada, suma stock en la sucursal
 * destino, recalcula el costo promedio, les pone costo a los ingresos rápidos
 * que cubre y asienta el egreso. Todo dentro de una transacción.
 *
 * Queda EN REVISIÓN, sin aplicar nada, si:
 *   - la factura trae menos unidades que los ingresos rápidos que vincula
 *     (motivo automático), o
 *   - viene `review` (el botón "Poner en revisión"), por ejemplo por un
 *     precio mal facturado.
 * @param {string} orgId Empresa.
 * @param {Object|string} createdBy Quién registra la compra: un actor
 *        { kind, id, name } (ver utils/actor.js) o un texto (ej. 'seed').
 * @param {Object} data { branchId, supplierId, supplierName, notes, items, paymentMethod, review }.
 *        Cada ítem: { articleId, quantity, unitCost, lote, fechaVencimiento, quickEntryIds }.
 *        review: { reason } para apartarla a mano.
 * @returns {Promise<Object>} La compra creada (status 'confirmada' o 'en_revision').
 * @throws {Error} 400 si faltan datos o son inválidos; 409 si un ingreso
 *                 rápido ya está en otra compra en revisión.
 */
const createPurchase = async (orgId, createdBy, { branchId, supplierId, supplierName, notes, items, paymentMethod, review }) => {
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
    const motivoManual = review && String(review.reason || '').trim();
    if (review && !motivoManual) {
        throw new AppError(400, 'Para poner una compra en revisión hay que escribir el motivo');
    }

    return enTransaccion(async (session) => {
        const { purchaseItems, total, faltantes } = await prepararItems(orgId, branchId, items, session);

        const motivos = [motivoManual, faltantes.length ? motivoPorFaltantes(faltantes) : null].filter(Boolean);
        const enRevision = motivos.length > 0;

        const [compra] = await Purchase.create([{
            _id: purchaseId, orgId, branchId, supplierId, supplierName, notes,
            items: purchaseItems, total, paymentMethod, createdBy: actor.id,
            status: enRevision ? 'en_revision' : 'confirmada',
            review: enRevision
                ? { reason: motivos.join('. '), auto: faltantes.length > 0, requestedBy: actor, requestedAt: new Date() }
                : undefined
        }], { session });

        if (!enRevision) await aplicarCompra(orgId, compra, actor, session);
        return compra;
    });
};

// ==========================================
// COMPRAS EN REVISIÓN
// ==========================================

/**
 * Confirma una compra en revisión y recién ahí la aplica (stock, costos,
 * ingresos rápidos y egreso). Se pueden corregir los ítems (cantidades,
 * precios, lotes o qué ingresos rápidos cubre); si no vienen, se usan los que
 * tenía.
 *
 * Si al confirmar la factura sigue trayendo menos unidades que los ingresos
 * rápidos, se acepta, porque una persona lo decidió y dejó la nota: la
 * diferencia se descuenta del stock y queda en el historial.
 * @param {string} orgId Empresa.
 * @param {Object|string} resolvedBy Quién la confirma (ver utils/actor.js).
 * @param {string} purchaseId
 * @param {Object} data { note, items }. note es obligatoria: cómo se resolvió.
 * @returns {Promise<Object>} La compra confirmada.
 * @throws {Error} 400 si falta la nota o los ítems son inválidos; 404 si no
 *                 existe; 409 si no está en revisión o un ingreso rápido ya
 *                 se resolvió.
 */
const confirmPurchase = async (orgId, resolvedBy, purchaseId, { note, items } = {}) => {
    const nota = String(note || '').trim();
    if (!nota) throw new AppError(400, 'Falta la nota: contá cómo se resolvió la revisión');
    if (!mongoose.isValidObjectId(purchaseId)) throw new AppError(404, 'Compra no encontrada');
    const actor = normalizarActor(resolvedBy);

    return enTransaccion(async (session) => {
        const compra = await Purchase.findOne({ orgId, _id: purchaseId }).session(session);
        if (!compra) throw new AppError(404, 'Compra no encontrada');
        if (compra.status !== 'en_revision') {
            throw new AppError(409, 'La compra no está en revisión', 'PURCHASE_NOT_IN_REVIEW');
        }

        // Ítems corregidos, o los que tenía (revalidados: un ingreso rápido
        // pudo resolverse mientras la compra estaba apartada).
        const itemsAUsar = Array.isArray(items) && items.length
            ? items
            : compra.items.map(i => ({
                articleId: i.articleId, quantity: i.quantity, unitCost: i.unitCost,
                lote: i.lote, fechaVencimiento: i.fechaVencimiento, quickEntryIds: i.quickEntryIds
            }));
        const { purchaseItems, total } = await prepararItems(orgId, compra.branchId, itemsAUsar, session, {
            excluirCompraId: compra._id
        });

        compra.items = purchaseItems;
        compra.total = total;
        compra.status = 'confirmada';
        compra.review.resolvedBy = actor;
        compra.review.resolvedAt = new Date();
        compra.review.note = nota;
        await compra.save({ session });

        await aplicarCompra(orgId, compra, actor, session);
        return compra;
    });
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista las últimas compras de la empresa, opcionalmente filtradas por
 * sucursal y estado.
 * @param {string} orgId Empresa.
 * @param {Object} [filter={}]
 * @param {string} [filter.branchId]
 * @param {string} [filter.status] 'confirmada' o 'en_revision'.
 * @returns {Promise<Array>} Últimas 200 compras, ordenadas por fecha descendente.
 * @throws {Error} 400 si el estado es inválido.
 */
const getAllPurchases = async (orgId, { branchId, status } = {}) => {
    const filtro = { orgId };
    if (branchId) filtro.branchId = branchId;
    if (status) {
        if (!PURCHASE_STATUS.includes(status)) throw new AppError(400, 'Estado de compra inválido');
        filtro.status = status;
    }
    return Purchase.find(filtro).sort({ createdAt: -1 }).limit(200);
};

module.exports = { createPurchase, confirmPurchase, getAllPurchases };
