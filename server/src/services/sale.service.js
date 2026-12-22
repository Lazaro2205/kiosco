const mongoose = require('mongoose');
const { Sale, SaleReturn, CashSession, Article, Counter, LedgerEntry, User } = require('../models');
const { removeStockForSale, returnStockFromSale, lowStockWarnings, expiredLotWarnings } = require('./stock.service');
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
 * @returns {Promise<Object>} La venta creada, con lowStockWarnings (los
 *          artículos vendidos que quedaron en su stock mínimo o por debajo) y
 *          expiredLotWarnings (los que salieron de un lote ya vencido, tarjeta
 *          4.1). Solo planes pagos; si no, listas vacías.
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

                const { costAtSale, costPending, lots, expiredLot } = await removeStockForSale(orgId, {
                    branchId: operator.branchId,
                    articleId: art._id, articleName: art.name, quantity: qty, saleId, by: actor
                }, session);

                const saleItem = {
                    articleId: art._id, code: art.code, name: art.name,
                    quantity: qty, unitPrice: art.salePrice, costAtSale, costPending
                };
                if (lots.length) saleItem.lots = lots;
                if (expiredLot) saleItem.expiredLot = true;
                saleItems.push(saleItem);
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

    // Avisos (planes pagos): no bloquean, solo informan. Stock mínimo
    // (tarjeta 3.2) y unidades que salieron de un lote vencido (tarjeta 4.1).
    const avisos = await lowStockWarnings(orgId, operator.branchId, venta.items.map((i) => i.articleId));
    const vencidos = await expiredLotWarnings(orgId, venta.items);
    return Object.assign(venta.toObject(), { lowStockWarnings: avisos, expiredLotWarnings: vencidos });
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
// ANULACIÓN Y DEVOLUCIÓN (tarjeta 3.3)
// ==========================================

/** Redondea a centavos. */
const centavos = (n) => Math.round(n * 100) / 100;

/** El actor de una operación hecha por un operario. */
const actorOperario = (operator) => ({ kind: 'operator', id: String(operator.userId), name: operator.name });

/**
 * Busca una venta de la sucursal del operario dentro de una transacción.
 * @throws {Error} 404 si no existe, es de otra empresa o de otra sucursal.
 */
const ventaDeLaSucursal = async (orgId, operator, saleId, session) => {
    if (!mongoose.isValidObjectId(saleId)) throw new AppError(404, 'Venta no encontrada', 'SALE_NOT_FOUND');
    const venta = await Sale.findOne({ _id: saleId, orgId, branchId: operator.branchId }).session(session);
    if (!venta) throw new AppError(404, 'Venta no encontrada', 'SALE_NOT_FOUND');
    return venta;
};

/** Si alguna línea de la venta ya tiene unidades devueltas. */
const tieneDevoluciones = (venta) => venta.items.some((i) => (i.returnedQty || 0) > 0);

/**
 * Anula una venta cargada por error, en el mismo turno. La venta no se borra:
 * queda con status 'anulada' y quién, cuándo y por qué. En la misma
 * transacción vuelve el stock (movimiento 'anulacion'), el ingreso del libro
 * diario queda marcado como voided y se agrega un egreso inverso por el mismo
 * monto. El cierre de caja y las estadísticas dejan de contarla.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId, userId, name }.
 * @param {string} saleId Venta a anular (de la sucursal del operario).
 * @param {Object} data { reason } (obligatorio).
 * @returns {Promise<Object>} La venta anulada.
 * @throws {Error} 400 sin motivo; 404 si la venta no es de esta sucursal;
 *   409 SALE_ALREADY_VOIDED, SALE_HAS_RETURNS o CASH_CLOSED (la caja de la
 *   venta ya se cerró: corresponde una devolución).
 */
const voidSale = async (orgId, operator, saleId, { reason } = {}) => {
    const motivo = reason && String(reason).trim();
    if (!motivo) throw new AppError(400, 'El motivo de la anulación es obligatorio');

    const actor = actorOperario(operator);
    let venta;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            venta = await ventaDeLaSucursal(orgId, operator, saleId, session);
            if (venta.status === 'anulada') {
                throw new AppError(409, 'La venta ya está anulada', 'SALE_ALREADY_VOIDED');
            }
            if (tieneDevoluciones(venta)) {
                throw new AppError(409, 'La venta tiene devoluciones: no se puede anular', 'SALE_HAS_RETURNS');
            }
            const caja = await CashSession.findOne({
                orgId, _id: venta.cashSessionId, status: 'open'
            }).session(session);
            if (!caja) {
                throw new AppError(409, 'La caja de esta venta ya se cerró: hacé una devolución', 'CASH_CLOSED');
            }

            venta.status = 'anulada';
            venta.voided = { at: new Date(), by: actor, reason: motivo };
            await venta.save({ session });

            for (const item of venta.items) {
                await returnStockFromSale(orgId, {
                    branchId: venta.branchId, articleId: item.articleId, quantity: item.quantity,
                    unitCost: item.costAtSale, costPending: item.costPending,
                    type: 'anulacion', saleId: venta._id, reason: motivo, by: actor,
                    // Cada unidad vuelve al lote del que salió (tarjeta 4.1).
                    lots: (item.lots || []).map((l) => ({ lotId: l.lotId, quantity: l.quantity }))
                }, session);
            }

            // El asiento original no se borra: se marca y se agrega el inverso.
            await LedgerEntry.updateMany(
                { orgId, saleId: venta._id, source: 'venta' },
                { $set: { voided: true } },
                { session }
            );
            await LedgerEntry.create([{
                orgId, branchId: venta.branchId, cashSessionId: venta.cashSessionId,
                type: 'egreso', source: 'anulacion',
                concept: `Anulación de venta #${venta.number}: ${motivo}`,
                amount: venta.total, paymentMethod: venta.paymentMethod, saleId: venta._id
            }], { session });
        });
    } finally {
        session.endSession();
    }
    return venta;
};

/**
 * Lotes (tarjeta 4.1): a qué lotes vuelven las unidades devueltas de una
 * línea. La venta sacó primero del stock sin lote y después de los lotes, así
 * que la devolución recorre al revés: primero el último lote del que salió.
 * Lo que no alcanza a cubrir ningún lote vuelve como stock sin lote. Marca lo
 * devuelto de cada lote, también si vino dañado (esas unidades no vuelven al
 * lote, pero ya no se pueden devolver de nuevo).
 * @param {Object} linea Ítem de la venta (se modifica).
 * @param {number} cantidad Unidades devueltas de esa línea.
 * @returns {Array<{ lotId, quantity }>}
 */
const tomarDeLotesDeLinea = (linea, cantidad) => {
    const salida = [];
    let resta = cantidad;
    for (const lote of [...(linea.lots || [])].reverse()) {
        if (resta <= 0) break;
        const libre = lote.quantity - (lote.returnedQty || 0);
        const toma = Math.min(libre, resta);
        if (toma > 0) {
            lote.returnedQty = (lote.returnedQty || 0) + toma;
            salida.push({ lotId: lote.lotId, quantity: toma });
            resta -= toma;
        }
    }
    return salida;
};

/**
 * Reparte las unidades pedidas de un artículo entre las líneas de la venta
 * que lo tienen (una venta puede tener el mismo artículo en dos líneas).
 * @returns {Array<{ linea: Object, cantidad: number }>}
 * @throws {Error} 400 si se pide más de lo que queda por devolver.
 */
const repartirEnLineas = (venta, articleId, cantidad) => {
    const lineas = venta.items.filter((i) => String(i.articleId) === String(articleId));
    if (lineas.length === 0) throw new AppError(400, 'Ese artículo no está en la venta');

    const disponible = lineas.reduce((t, l) => t + l.quantity - (l.returnedQty || 0), 0);
    if (cantidad > disponible) {
        throw new AppError(
            400,
            `De ${lineas[0].name} se pueden devolver ${disponible} y se pidieron ${cantidad}`,
            'RETURN_EXCEEDS_SALE',
            { articleId: String(articleId), name: lineas[0].name, available: disponible, requested: cantidad }
        );
    }

    const partes = [];
    let resta = cantidad;
    for (const linea of lineas) {
        const libre = linea.quantity - (linea.returnedQty || 0);
        const toma = Math.min(libre, resta);
        if (toma > 0) partes.push({ linea, cantidad: toma });
        resta -= toma;
        if (resta === 0) break;
    }
    return partes;
};

/**
 * Registra la devolución de todo o parte de una venta (el cliente vuelve
 * después). Por cada artículo se indica si vuelve al stock (movimiento
 * 'devolucion') o si vino dañado (damaged: true): entonces no vuelve y queda
 * en la devolución como pérdida al costo. Sale plata: un egreso en el libro
 * diario con el medio de reembolso. Si es en efectivo sale de la caja abierta
 * de la sucursal, y su cierre lo descuenta.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId, userId, name }.
 * @param {string} saleId Venta (de la sucursal del operario).
 * @param {Object} data { items: [{ articleId, quantity, damaged }],
 *   refundMethod (por defecto el de la venta), reason (opcional) }.
 * @returns {Promise<Object>} La devolución creada.
 * @throws {Error} 400 datos inválidos o RETURN_EXCEEDS_SALE; 404 si la venta
 *   no es de esta sucursal; 409 SALE_VOIDED, o NO_OPEN_CASH si se devuelve
 *   en efectivo sin caja abierta.
 */
const createSaleReturn = async (orgId, operator, saleId, { items, refundMethod, reason } = {}) => {
    if (!Array.isArray(items) || items.length === 0) {
        throw new AppError(400, 'La devolución debe incluir al menos un artículo');
    }
    if (refundMethod !== undefined && !PAYMENT_METHODS.includes(refundMethod)) {
        throw new AppError(400, 'Medio de reembolso inválido');
    }
    // Se juntan los pedidos por artículo y estado (sano o dañado).
    const pedidos = new Map();
    for (const item of items) {
        const qty = Number(item && item.quantity);
        if (!Number.isInteger(qty) || qty <= 0) throw new AppError(400, 'Cantidad inválida');
        if (!item.articleId || !mongoose.isValidObjectId(item.articleId)) throw new AppError(400, 'Ese artículo no está en la venta');
        const damaged = item.damaged === true;
        const clave = `${item.articleId}|${damaged}`;
        const previo = pedidos.get(clave);
        pedidos.set(clave, { articleId: String(item.articleId), damaged, quantity: (previo ? previo.quantity : 0) + qty });
    }

    const actor = actorOperario(operator);
    const motivo = reason && String(reason).trim() ? String(reason).trim() : undefined;
    const returnId = new mongoose.Types.ObjectId();

    let devolucion;
    const session = await mongoose.startSession();
    try {
        await session.withTransaction(async () => {
            const venta = await ventaDeLaSucursal(orgId, operator, saleId, session);
            if (venta.status === 'anulada') {
                throw new AppError(409, 'La venta está anulada: no se puede devolver', 'SALE_VOIDED');
            }

            const medio = refundMethod || venta.paymentMethod;
            const caja = await CashSession.findOne({
                orgId, branchId: operator.branchId, status: 'open'
            }).session(session);
            if (medio === 'efectivo' && !caja) {
                throw new AppError(409, 'Para devolver en efectivo tiene que haber una caja abierta', 'NO_OPEN_CASH');
            }

            // Las cantidades se validan por artículo sumando sano y dañado.
            const porArticulo = new Map();
            for (const p of pedidos.values()) {
                porArticulo.set(p.articleId, (porArticulo.get(p.articleId) || 0) + p.quantity);
            }
            for (const [articleId, cantidad] of porArticulo) {
                repartirEnLineas(venta, articleId, cantidad);
            }

            const itemsDevolucion = [];
            let total = 0;
            for (const p of pedidos.values()) {
                for (const { linea, cantidad } of repartirEnLineas(venta, p.articleId, p.quantity)) {
                    const aLotes = tomarDeLotesDeLinea(linea, cantidad);
                    linea.returnedQty = (linea.returnedQty || 0) + cantidad;
                    if (p.damaged) linea.returnedDamagedQty = (linea.returnedDamagedQty || 0) + cantidad;
                    itemsDevolucion.push({
                        articleId: linea.articleId, code: linea.code, name: linea.name,
                        quantity: cantidad, unitPrice: linea.unitPrice, costAtSale: linea.costAtSale,
                        restocked: !p.damaged
                    });
                    total += linea.unitPrice * cantidad;

                    if (!p.damaged) {
                        await returnStockFromSale(orgId, {
                            branchId: venta.branchId, articleId: linea.articleId, quantity: cantidad,
                            unitCost: linea.costAtSale, costPending: linea.costPending,
                            type: 'devolucion', saleId: venta._id, saleReturnId: returnId,
                            reason: motivo, by: actor, lots: aLotes
                        }, session);
                    }
                }
            }
            total = centavos(total);
            await venta.save({ session });

            const number = await Counter.next(orgId, 'sale_return', session);
            [devolucion] = await SaleReturn.create([{
                _id: returnId, orgId, branchId: venta.branchId,
                saleId: venta._id, saleNumber: venta.number, number,
                items: itemsDevolucion, total, refundMethod: medio, reason: motivo,
                cashSessionId: caja ? caja._id : undefined, by: actor
            }], { session });

            await LedgerEntry.create([{
                orgId, branchId: venta.branchId, cashSessionId: caja ? caja._id : undefined,
                type: 'egreso', source: 'devolucion',
                concept: `Devolución #${number} de la venta #${venta.number}`,
                amount: total, paymentMethod: medio, saleId: venta._id, saleReturnId: returnId
            }], { session });
        });
    } finally {
        session.endSession();
    }
    return devolucion;
};

/**
 * Busca una venta de la sucursal del operario por su número, con sus
 * devoluciones. Es lo que usa la caja para encontrar el ticket que trae el
 * cliente.
 * @param {string} orgId Empresa.
 * @param {Object} operator Operario autenticado: { branchId }.
 * @param {number|string} number Número de la venta.
 * @returns {Promise<Object>} { sale, returns }.
 * @throws {Error} 400 si el número no es válido; 404 si no existe en esta sucursal.
 */
const getSaleByNumber = async (orgId, operator, number) => {
    const n = Number(number);
    if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'Número de venta inválido');
    const sale = await Sale.findOne({ orgId, branchId: operator.branchId, number: n }).lean();
    if (!sale) throw new AppError(404, 'Venta no encontrada', 'SALE_NOT_FOUND');
    const returns = await SaleReturn.find({ orgId, saleId: sale._id }).sort({ createdAt: 1 }).lean();
    return { sale, returns };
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

module.exports = {
    createSale, voidSale, createSaleReturn, getSaleByNumber,
    listSalesBySession, getCurrentSessionSales, getRecentSales, getDailyByBranch
};
