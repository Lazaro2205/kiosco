const mongoose = require('mongoose');
const { BranchStock, StockMovement, StockLot, Article, Branch, CashSession } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');
const { normalizarActor } = require('../utils/actor');
const { parseDateFilter, dayRange } = require('../utils/dates');
const { STOCK_MOVEMENT_TYPES, TIMEZONE } = require('../config/constants');
const { orgTieneFuncion, assertOrgTieneFuncion } = require('./plan.service');
const lots = require('./lot.service');
const { getSettings } = require('./organization.service');

// Lógica de existencias por sucursal, costeo promedio ponderado e historial.
// Compras y ventas llaman a estas funciones dentro de su transacción; los
// ajustes manuales abren la suya. Cada cambio de stock deja un movimiento en
// la misma transacción (tarjeta 3.1): o se guardan los dos, o ninguno.
// Todas las funciones reciben orgId primero.
//
// Costo pendiente (tarjeta 3.2): las unidades de un ingreso rápido sin costo
// suman a quantity y a pendingCostQty. No entran en el costo promedio hasta
// que una compra las vincula y les pone costo.
//
// Lotes (tarjeta 4.1): cada función que cambia el stock mueve también los
// lotes del artículo, si los tiene (ver lot.service.js).

/**
 * Guarda un movimiento de stock.
 * @param {string} orgId Empresa.
 * @param {Object} datos Campos del movimiento (ver models/stockMovement.js).
 * @param {import('mongoose').ClientSession} session
 */
const registrarMovimiento = async (orgId, datos, session) => {
    const [movimiento] = await StockMovement.create([{ orgId, ...datos, by: normalizarActor(datos.by) }], { session });
    return movimiento;
};

/**
 * Costo promedio ponderado después de sumar unidades con costo. Las unidades
 * con costo pendiente no ponderan.
 * @param {Object} stock BranchStock antes de sumar.
 * @param {number} cantidad Unidades con costo que entran.
 * @param {number} costo Costo por unidad.
 * @returns {number} Costo promedio nuevo, redondeado a centavos.
 */
const nuevoCostoPromedio = (stock, cantidad, costo) => {
    const conCosto = Math.max(stock.quantity - (stock.pendingCostQty || 0), 0);
    if (conCosto + cantidad <= 0) return stock.avgCost;
    const promedio = (conCosto * stock.avgCost + cantidad * costo) / (conCosto + cantidad);
    return Math.round(promedio * 100) / 100;
};

/** Las unidades con costo pendiente nunca pueden ser más que el stock. */
const acotarPendientes = (stock) => {
    if ((stock.pendingCostQty || 0) > stock.quantity) stock.pendingCostQty = Math.max(stock.quantity, 0);
};

/** Busca (o crea en 0) el stock de un artículo en una sucursal. */
const stockDeSucursal = (orgId, branchId, articleId, session) => BranchStock.findOneAndUpdate(
    { orgId, branchId, articleId },
    { $setOnInsert: { quantity: 0, avgCost: 0, pendingCostQty: 0 } },
    { returnDocument: 'after', upsert: true, session }
);

// ==========================================
// COMPRAS (SUMA)
// ==========================================

/**
 * Suma stock por una compra, recalcula el costo promedio ponderado y deja
 * el movimiento "compra".
 *
 * Si la compra cubre ingresos rápidos (linkedQty), esas unidades ya están en
 * el stock: no se suman de nuevo, solo reciben el costo. El stock cambia en
 * quantity - linkedQty (si la factura trae menos de lo que se ingresó rápido,
 * baja la diferencia: solo pasa al confirmar una compra en revisión).
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity, unitCost, purchaseId, by,
 *   linkedQty, lot }. lot = { expiresAt (Date normalizada), code } si el
 *   artículo usa lotes (tarjeta 4.1).
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 409 si hay que bajar la diferencia y no alcanza el stock.
 */
const addStockFromPurchase = async (orgId, { branchId, articleId, quantity, unitCost, purchaseId, by, linkedQty = 0, lot }, session) => {
    const stock = await stockDeSucursal(orgId, branchId, articleId, session);

    const cambio = quantity - linkedQty;
    if (stock.quantity + cambio < 0) {
        throw new AppError(409, 'No hay stock suficiente para descontar la diferencia con los ingresos rápidos', 'OUT_OF_STOCK');
    }
    const stockAntes = stock.quantity;
    stock.avgCost = nuevoCostoPromedio(stock, quantity, unitCost);
    stock.quantity += cambio;
    stock.pendingCostQty = Math.max((stock.pendingCostQty || 0) - linkedQty, 0);
    acotarPendientes(stock);
    await stock.save({ session });

    // Lotes (tarjeta 4.1). Si baja una diferencia, sale como cualquier baja.
    // Las unidades de la factura van a su lote; las de ingresos rápidos que
    // ya tenían lote no se cuentan dos veces (sumarALote no pasa del total).
    if (cambio < 0) {
        await lots.consumirDeLotes(orgId, { branchId, articleId, quantity: -cambio, stockAntes }, session);
    }
    let lote = null;
    if (lot) {
        ({ lot: lote } = await lots.sumarALote(orgId, {
            branchId, articleId, expiresAt: lot.expiresAt, code: lot.code,
            quantity, unitCost, purchaseId, stockTotal: stock.quantity
        }, session));
    }

    await registrarMovimiento(orgId, {
        branchId, articleId, type: 'compra', quantity: cambio,
        stockAfter: stock.quantity, unitCost, purchaseId, by,
        lotId: lote ? lote._id : undefined,
        reason: linkedQty ? `Cubre ingresos rápidos por ${linkedQty} unidades` : undefined
    }, session);
    return stock;
};

// ==========================================
// VENTAS (RESTA)
// ==========================================

/**
 * Descuenta stock por una venta y deja el movimiento "venta". Falla si no
 * hay existencia suficiente.
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, articleName, quantity, saleId, by }
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<{ costAtSale: number, costPending: boolean, lots: Array, expiredLot: boolean }>}
 *          El costo promedio vigente (para guardarlo en la venta), si había
 *          unidades con costo pendiente (entonces ese costo es provisorio), de
 *          qué lotes salió (tarjeta 4.1) y si alguno ya estaba vencido.
 * @throws {Error} 409 OUT_OF_STOCK con details { articleId, name, available, requested }.
 */
const removeStockForSale = async (orgId, { branchId, articleId, articleName, quantity, saleId, by }, session) => {
    const stock = await BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId, quantity: { $gte: quantity } },
        { $inc: { quantity: -quantity } },
        { returnDocument: 'after', session }
    );
    if (!stock) {
        const actual = await BranchStock.findOne({ orgId, branchId, articleId }).session(session).lean();
        const disponible = Math.max(actual ? actual.quantity : 0, 0);
        throw new AppError(
            409,
            `Stock insuficiente de ${articleName || 'un artículo'}: quedan ${disponible} y se pidieron ${quantity}`,
            'OUT_OF_STOCK',
            { articleId: String(articleId), name: articleName, available: disponible, requested: quantity }
        );
    }

    const costPending = (stock.pendingCostQty || 0) > 0;
    if (stock.pendingCostQty > stock.quantity) {
        acotarPendientes(stock);
        await stock.save({ session });
    }

    const salidas = await lots.consumirDeLotes(orgId, {
        branchId, articleId, quantity, stockAntes: stock.quantity + quantity
    }, session);

    await registrarMovimiento(orgId, {
        branchId, articleId, type: 'venta', quantity: -quantity,
        stockAfter: stock.quantity, unitCost: stock.avgCost, saleId, by,
        costPending: costPending || undefined
    }, session);
    return {
        costAtSale: stock.avgCost, costPending,
        lots: salidas.map(({ lotId, expiresAt, quantity: q }) => ({ lotId, expiresAt, quantity: q })),
        expiredLot: salidas.some(sl => sl.expired)
    };
};

/**
 * Vuelve al stock unidades de una venta anulada o devuelta (tarjeta 3.3) y
 * deja el movimiento "anulacion" o "devolucion". Las unidades vuelven con el
 * costo con que se vendieron (costAtSale), así el costo promedio queda como
 * estaba si no hubo compras en el medio. Si ese costo era provisorio
 * (costPending, tarjeta 3.2) no se usa: el promedio no se toca.
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity, unitCost, costPending,
 *   type, saleId, saleReturnId, reason, by, lots }. type: 'anulacion' o
 *   'devolucion'. lots = [{ lotId, quantity }]: a qué lotes vuelven (tarjeta
 *   4.1); lo que no figura vuelve como stock sin lote.
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<Object>} El BranchStock actualizado.
 */
const returnStockFromSale = async (orgId, { branchId, articleId, quantity, unitCost, costPending, type, saleId, saleReturnId, reason, by, lots: aLotes = [] }, session) => {
    const stock = await stockDeSucursal(orgId, branchId, articleId, session);
    if (!costPending) stock.avgCost = nuevoCostoPromedio(stock, quantity, unitCost);
    stock.quantity += quantity;
    await stock.save({ session });
    await lots.devolverALotes(orgId, aLotes, session);

    await registrarMovimiento(orgId, {
        branchId, articleId, type, quantity,
        stockAfter: stock.quantity, unitCost, saleId, saleReturnId, reason, by
    }, session);
    return stock;
};

// ==========================================
// AJUSTES MANUALES (DUEÑO)
// ==========================================

/**
 * Corre una función dentro de una transacción nueva.
 * @template T
 * @param {(session: import('mongoose').ClientSession) => Promise<T>} fn
 * @returns {Promise<T>}
 */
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

/**
 * Verifica que el artículo y la sucursal sean de la empresa. Sin esto, un
 * ajuste podría crear stock de un artículo o una sucursal ajena.
 * @throws {Error} 404 si el artículo no es de la empresa; 400 si la sucursal no lo es.
 */
const validarArticuloYSucursal = async (orgId, articleId, branchId, { soloActivos = false } = {}) => {
    if (!branchId) throw new AppError(400, 'Falta la sucursal (branchId)');
    if (!mongoose.isValidObjectId(articleId)) throw new AppError(404, 'Artículo no encontrado');
    if (!mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Sucursal inexistente');
    const filtroArticulo = { orgId, _id: articleId };
    if (soloActivos) filtroArticulo.active = true;
    const [articulo, sucursal] = await Promise.all([
        Article.exists(filtroArticulo),
        Branch.exists({ orgId, _id: branchId })
    ]);
    if (!articulo) throw new AppError(404, 'Artículo no encontrado');
    if (!sucursal) throw new AppError(400, 'Sucursal inexistente');
};

/**
 * Valida un costo por unidad: número de 0 o más.
 * @returns {number|undefined} El costo, o undefined si no vino.
 * @throws {Error} 400 si vino y es inválido, o si es obligatorio y falta.
 */
const leerCosto = (unitCost, { obligatorio, mensajeFalta }) => {
    const falta = unitCost === undefined || unitCost === null || unitCost === '';
    if (falta) {
        if (obligatorio) throw new AppError(400, mensajeFalta);
        return undefined;
    }
    const costo = Number(unitCost);
    if (!Number.isFinite(costo) || costo < 0) throw new AppError(400, 'El costo por unidad debe ser un número de 0 o más');
    return costo;
};

/** Si un campo opcional vino con algo. */
const tieneValor = (v) => v !== undefined && v !== null && String(v).trim() !== '';

/** Motivo limpio, o el texto por defecto si no vino. */
const motivoOPorDefecto = (reason, porDefecto) => {
    const limpio = reason && String(reason).trim();
    return limpio || porDefecto;
};

/**
 * Fija la cantidad de stock de un artículo en una sucursal (ej. después de
 * contar la góndola) y deja un movimiento "ajuste" con la diferencia exacta
 * entre lo que había y el valor nuevo. Si la cantidad no cambia, no deja
 * movimiento.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.branchId
 * @param {string} data.articleId
 * @param {number} data.quantity Cantidad nueva (entero, 0 o más).
 * @param {string} [data.reason] Motivo. Si falta, queda "Ajuste manual (sin motivo)".
 * @param {Object|string} [data.by] Quién lo hizo (ver utils/actor.js).
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 400 si la cantidad o la sucursal son inválidas; 404 si el artículo no es de la empresa.
 */
const setStockManual = async (orgId, { branchId, articleId, quantity, reason, by }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (quantity === null || quantity === '' || !Number.isInteger(qty) || qty < 0) {
        throw new AppError(400, 'La cantidad debe ser un número entero de 0 o más');
    }
    await validarArticuloYSucursal(orgId, articleId, branchId);

    return enTransaccion(async (session) => {
        // returnDocument: 'before' devuelve lo que había antes: así la diferencia es exacta
        // aunque haya ventas registrándose al mismo tiempo.
        const anterior = await BranchStock.findOneAndUpdate(
            { orgId, branchId, articleId },
            { $set: { quantity: qty }, $setOnInsert: { avgCost: 0 } },
            { returnDocument: 'before', upsert: true, session }
        );
        const diferencia = qty - (anterior ? anterior.quantity : 0);
        const stock = await BranchStock.findOne({ orgId, branchId, articleId }).session(session);
        if ((stock.pendingCostQty || 0) > stock.quantity) {
            acotarPendientes(stock);
            await stock.save({ session });
        }
        // Si baja, los lotes bajan en el orden de siempre; si sube, lo nuevo
        // queda sin lote (tarjeta 4.1).
        if (diferencia < 0) {
            await lots.consumirDeLotes(orgId, {
                branchId, articleId, quantity: -diferencia, stockAntes: anterior.quantity
            }, session);
        }

        if (diferencia !== 0) {
            await registrarMovimiento(orgId, {
                branchId, articleId, type: 'ajuste', quantity: diferencia,
                stockAfter: qty, unitCost: stock.avgCost,
                reason: motivoOPorDefecto(reason, 'Ajuste manual (sin motivo)'), by
            }, session);
        }
        return stock;
    });
};

/**
 * Suma o resta unidades al stock sin compra ni venta, y deja el movimiento:
 * "ingreso_manual" si suma (ej. con el escáner) o "baja" si resta (rotura,
 * pérdida). Una baja no puede dejar el stock en negativo.
 *
 * Al sumar, el costo por unidad es obligatorio (decidido el 09/12/2026):
 * funciona como una compra chica y recalcula el costo promedio, así ninguna
 * unidad entra sin costo. Para cargar sin costo está el ingreso rápido.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.branchId
 * @param {string} data.articleId
 * @param {number} data.quantity Unidades a sumar (entero distinto de cero, negativo para una baja).
 * @param {number} [data.unitCost] Costo por unidad. Obligatorio al sumar.
 * @param {string} [data.reason] Motivo. En una baja, si falta, queda "Baja manual (sin motivo)".
 * @param {Object|string} [data.by] Quién lo hizo (ver utils/actor.js).
 * @param {string} [data.expiresAt] Al sumar: vencimiento, para que entre a un lote (tarjeta 4.1).
 * @param {string} [data.lotCode] Al sumar: código de lote (opcional).
 * @param {string} [data.lotId] En una baja: lote del que sale (si no, el orden de siempre).
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 400 si la cantidad, el costo o la sucursal son inválidos;
 *                 404 si el artículo no es de la empresa; 409 si la baja supera el stock o el lote.
 */
const incrementStockManual = async (orgId, { branchId, articleId, quantity, unitCost, reason, by, expiresAt, lotCode, lotId }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty === 0) {
        throw new AppError(400, 'La cantidad a sumar debe ser un número entero distinto de cero');
    }
    const costo = qty > 0
        ? leerCosto(unitCost, { obligatorio: true, mensajeFalta: 'Falta el costo por unidad (unitCost) de lo que se ingresa' })
        : undefined;
    const vence = qty > 0 && tieneValor(expiresAt) ? lots.parseVencimiento(expiresAt) : undefined;
    await validarArticuloYSucursal(orgId, articleId, branchId);

    return enTransaccion(async (session) => {
        let stock;
        let lote = null;
        if (qty > 0) {
            stock = await stockDeSucursal(orgId, branchId, articleId, session);
            stock.avgCost = nuevoCostoPromedio(stock, qty, costo);
            stock.quantity += qty;
            await stock.save({ session });
            // Con fecha y en un rubro con vencimiento, entra a su lote (4.1).
            if (vence && await lots.usaLotes(orgId, articleId, session)) {
                ({ lot: lote } = await lots.sumarALote(orgId, {
                    branchId, articleId, expiresAt: vence, code: lotCode,
                    quantity: qty, unitCost: costo, stockTotal: stock.quantity
                }, session));
            }
        } else {
            stock = await BranchStock.findOneAndUpdate(
                { orgId, branchId, articleId, quantity: { $gte: -qty } },
                { $inc: { quantity: qty } },
                { returnDocument: 'after', session }
            );
            if (!stock) {
                throw new AppError(409, 'No hay stock suficiente para dar de baja esa cantidad', 'OUT_OF_STOCK');
            }
            if ((stock.pendingCostQty || 0) > stock.quantity) {
                acotarPendientes(stock);
                await stock.save({ session });
            }
            // Baja de un lote elegido, o en el orden de siempre (4.1).
            const salidas = await lots.consumirDeLotes(orgId, {
                branchId, articleId, quantity: -qty, stockAntes: stock.quantity - qty, lotId
            }, session);
            if (lotId && salidas.length) lote = { _id: salidas[0].lotId };
        }

        const esBaja = qty < 0;
        await registrarMovimiento(orgId, {
            branchId, articleId,
            type: esBaja ? 'baja' : 'ingreso_manual',
            quantity: qty, stockAfter: stock.quantity,
            unitCost: esBaja ? stock.avgCost : costo,
            lotId: lote ? lote._id : undefined,
            reason: esBaja ? motivoOPorDefecto(reason, 'Baja manual (sin motivo)') : motivoOPorDefecto(reason, undefined),
            by
        }, session);
        return stock;
    });
};

// ==========================================
// INGRESO RÁPIDO (OPERARIO, DESDE LA CAJA)
// ==========================================

/**
 * Carga mercadería que llegó y no estaba en el sistema, para poder venderla
 * en el momento (tarjeta 3.2). Suma stock en la sucursal y deja un movimiento
 * "ingreso_rapido".
 *
 * El costo es opcional. Si viene, recalcula el costo promedio como una compra.
 * Si no viene, las unidades quedan con costo pendiente hasta que una compra
 * las vincula (ver purchase.service.js). Si hay una caja abierta en la
 * sucursal, el movimiento queda ligado a ese turno; si no, se registra igual.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.branchId Sucursal del operario.
 * @param {string} data.articleId
 * @param {number} data.quantity Unidades que entran (entero, más de 0).
 * @param {number} [data.unitCost] Costo por unidad, si se sabe.
 * @param {string} [data.reason] Motivo o comentario.
 * @param {Object|string} [data.by] Quién lo hizo (ver utils/actor.js).
 * @param {string} [data.expiresAt] Vencimiento: en rubros con vencimiento, la
 *   unidades entran a ese lote (tarjeta 4.1). Sin fecha quedan sin lote.
 * @param {string} [data.lotCode] Código de lote (opcional).
 * @returns {Promise<{ stock: Object, movement: Object }>}
 * @throws {Error} 400 si la cantidad o el costo son inválidos; 404 si el artículo no es de la empresa o está dado de baja.
 */
const quickEntry = async (orgId, { branchId, articleId, quantity, unitCost, reason, by, expiresAt, lotCode }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
        throw new AppError(400, 'La cantidad debe ser un número entero mayor que 0');
    }
    const costo = leerCosto(unitCost, { obligatorio: false });
    const vence = tieneValor(expiresAt) ? lots.parseVencimiento(expiresAt) : undefined;
    await validarArticuloYSucursal(orgId, articleId, branchId, { soloActivos: true });

    return enTransaccion(async (session) => {
        const caja = await CashSession.findOne({ orgId, branchId, status: 'open' }).session(session);
        const stock = await stockDeSucursal(orgId, branchId, articleId, session);
        if (costo !== undefined) {
            stock.avgCost = nuevoCostoPromedio(stock, qty, costo);
        } else {
            stock.pendingCostQty = (stock.pendingCostQty || 0) + qty;
        }
        stock.quantity += qty;
        await stock.save({ session });

        // Con fecha y en un rubro con vencimiento, entra a su lote; sin fecha
        // queda como stock sin lote hasta que llegue la compra (tarjeta 4.1).
        let lote = null;
        if (vence && await lots.usaLotes(orgId, articleId, session)) {
            ({ lot: lote } = await lots.sumarALote(orgId, {
                branchId, articleId, expiresAt: vence, code: lotCode,
                quantity: qty, unitCost: costo, stockTotal: stock.quantity
            }, session));
        }

        const movement = await registrarMovimiento(orgId, {
            branchId, articleId, type: 'ingreso_rapido', quantity: qty,
            stockAfter: stock.quantity, unitCost: costo,
            costPending: costo === undefined,
            lotId: lote ? lote._id : undefined,
            reason: motivoOPorDefecto(reason, undefined),
            cashSessionId: caja ? caja._id : undefined,
            by
        }, session);
        return { stock, movement };
    });
};

// ==========================================
// HISTORIAL (LECTURA)
// ==========================================

/**
 * Lista el historial de movimientos de stock de la empresa, del más nuevo
 * al más viejo.
 * @param {string} orgId Empresa.
 * @param {Object} [filtros={}]
 * @param {string} [filtros.branchId]
 * @param {string} [filtros.articleId]
 * @param {string} [filtros.type] Uno de STOCK_MOVEMENT_TYPES.
 * @param {string|boolean} [filtros.costPending] 'true' = solo ingresos rápidos sin costo todavía.
 * @param {string} [filtros.from] Fecha desde (solo fecha = día completo de Argentina).
 * @param {string} [filtros.to] Fecha hasta.
 * @param {number} [filtros.page=1]
 * @param {number} [filtros.limit=50] Máximo 200.
 * @returns {Promise<{ items: Array, total: number, page: number, limit: number, totalPages: number }>}
 * @throws {Error} 400 si algún filtro es inválido.
 */
const getStockMovements = async (orgId, { branchId, articleId, type, costPending, from, to, page = 1, limit = 50 } = {}) => {
    requireOrgId(orgId);
    const filtro = { orgId };
    if (branchId) {
        if (!mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Sucursal inválida');
        filtro.branchId = branchId;
    }
    if (articleId) {
        if (!mongoose.isValidObjectId(articleId)) throw new AppError(400, 'Artículo inválido');
        filtro.articleId = articleId;
    }
    if (type) {
        if (!STOCK_MOVEMENT_TYPES.includes(type)) throw new AppError(400, 'Tipo de movimiento inválido');
        filtro.type = type;
    }
    if (costPending === true || costPending === 'true') filtro.costPending = true;
    if (from || to) {
        filtro.createdAt = {};
        if (from) filtro.createdAt.$gte = parseDateFilter(from, 'from');
        if (to) filtro.createdAt.$lte = parseDateFilter(to, 'to');
    }

    const pagina = Math.max(parseInt(page, 10) || 1, 1);
    const porPagina = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);

    const [items, total] = await Promise.all([
        StockMovement.find(filtro)
            .sort({ createdAt: -1, _id: -1 })
            .skip((pagina - 1) * porPagina)
            .limit(porPagina)
            .populate('articleId', 'code name')
            .populate('branchId', 'name')
            .lean(),
        StockMovement.countDocuments(filtro)
    ]);

    return {
        items: items.map(({ articleId: articulo, branchId: sucursal, ...mov }) => ({
            ...mov,
            article: articulo,
            branch: sucursal
        })),
        total,
        page: pagina,
        limit: porPagina,
        totalPages: Math.ceil(total / porPagina)
    };
};

// ==========================================
// STOCK MÍNIMO (tarjeta 3.2)
// ==========================================
// El mínimo se guarda en todos los planes. Lo que muestra (marca de "bajo
// stock", filtro, lista de faltantes y aviso en la venta) es de los planes
// pagos: función 'avisosStock' en config/plans.js.

/** Filtro de Mongo para "stock en el mínimo o por debajo". */
const FILTRO_BAJO_STOCK = { minStock: { $ne: null }, $expr: { $lte: ['$quantity', '$minStock'] } };

/**
 * Guarda el stock mínimo de un artículo en una sucursal. No cambia el stock
 * ni deja movimiento.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.branchId
 * @param {string} data.articleId
 * @param {number|null} data.minStock Entero de 0 o más; null o '' lo borra.
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 400 si el mínimo o la sucursal son inválidos; 404 si el artículo no es de la empresa.
 */
const setMinStock = async (orgId, { branchId, articleId, minStock }) => {
    requireOrgId(orgId);
    let minimo = null;
    if (minStock !== null && minStock !== '') {
        minimo = Number(minStock);
        if (!Number.isInteger(minimo) || minimo < 0) {
            throw new AppError(400, 'El stock mínimo debe ser un número entero de 0 o más');
        }
    }
    await validarArticuloYSucursal(orgId, articleId, branchId);
    return BranchStock.findOneAndUpdate(
        { orgId, branchId, articleId },
        { $set: { minStock: minimo }, $setOnInsert: { quantity: 0, avgCost: 0, pendingCostQty: 0 } },
        { returnDocument: 'after', upsert: true }
    );
};

/**
 * Ids de los artículos de una sucursal que están en el mínimo o por debajo.
 * No chequea el plan: lo hace quien la llama.
 * @returns {Promise<Array>} ObjectIds de artículos.
 */
const lowStockArticleIds = async (orgId, branchId) => {
    const stocks = await BranchStock.find({ orgId, branchId, ...FILTRO_BAJO_STOCK }).select('articleId').lean();
    return stocks.map((s) => s.articleId);
};

/**
 * Lista de faltantes de una sucursal: artículos activos en el mínimo o por
 * debajo, los que más faltan primero. Solo planes pagos.
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @returns {Promise<Array<{ articleId, code, name, quantity, minStock, missing }>>}
 * @throws {Error} 400 si falta o es ajena la sucursal; 403 PLAN_FEATURE en el plan gratuito.
 */
const getLowStock = async (orgId, branchId) => {
    requireOrgId(orgId);
    if (!branchId || !mongoose.isValidObjectId(branchId)) throw new AppError(400, 'Falta la sucursal (branchId)');
    if (!(await Branch.exists({ orgId, _id: branchId }))) throw new AppError(400, 'Sucursal inexistente');
    await assertOrgTieneFuncion(orgId, 'avisosStock', 'La lista de faltantes');

    const stocks = await BranchStock.find({ orgId, branchId, ...FILTRO_BAJO_STOCK })
        .populate('articleId', 'code name active')
        .lean();
    return stocks
        .filter((s) => s.articleId && s.articleId.active)
        .map((s) => ({
            articleId: s.articleId._id,
            code: s.articleId.code,
            name: s.articleId.name,
            quantity: s.quantity,
            minStock: s.minStock,
            missing: s.minStock - s.quantity
        }))
        .sort((a, b) => b.missing - a.missing || a.name.localeCompare(b.name));
};

/**
 * Avisos de bajo stock para un grupo de artículos (ej. los de una venta).
 * En el plan gratuito devuelve una lista vacía.
 * @param {string} orgId Empresa.
 * @param {string} branchId
 * @param {Array} articleIds
 * @returns {Promise<Array<{ articleId, name, quantity, minStock }>>}
 */
const lowStockWarnings = async (orgId, branchId, articleIds) => {
    if (!articleIds.length || !(await orgTieneFuncion(orgId, 'avisosStock'))) return [];
    const stocks = await BranchStock.find({ orgId, branchId, articleId: { $in: articleIds }, ...FILTRO_BAJO_STOCK })
        .populate('articleId', 'name')
        .lean();
    return stocks.map((s) => ({
        articleId: s.articleId?._id ?? s.articleId,
        name: s.articleId?.name,
        quantity: s.quantity,
        minStock: s.minStock
    }));
};

// ==========================================
// VENCIMIENTOS (tarjeta 4.1)
// ==========================================

/** Fecha como dd/mm/aaaa en hora de Argentina, para los motivos. */
const fechaCorta = (fecha) => new Intl.DateTimeFormat('es-AR', {
    timeZone: TIMEZONE, day: '2-digit', month: '2-digit', year: 'numeric'
}).format(fecha);

/**
 * Da de baja unidades de un lote por vencimiento: baja el stock y el lote, y
 * deja el movimiento "vencimiento" con el costo promedio vigente (la
 * pérdida). Se puede usar antes de que venza, por ejemplo si se retira de la
 * góndola el día anterior.
 * @param {string} orgId Empresa.
 * @param {Object} data
 * @param {string} data.lotId
 * @param {number} [data.quantity] Unidades a dar de baja. Sin cantidad, todo lo que queda en el lote.
 * @param {string} [data.branchId] Si viene (operario), el lote tiene que ser de esa sucursal.
 * @param {string} [data.reason] Motivo. Si falta: "Vencido el dd/mm/aaaa".
 * @param {Object|string} [data.by] Quién lo hizo (ver utils/actor.js).
 * @returns {Promise<{ lot: Object, stock: Object, movement: Object }>}
 * @throws {Error} 400 si la cantidad es inválida; 404 si el lote no es de la
 *   empresa (o de la sucursal); 409 si el lote no tiene esas unidades.
 */
const expireLot = async (orgId, { lotId, quantity, branchId, reason, by }) => {
    requireOrgId(orgId);
    if (!mongoose.isValidObjectId(lotId)) throw new AppError(404, 'Lote no encontrado', 'LOT_NOT_FOUND');
    if (tieneValor(quantity)) {
        const q = Number(quantity);
        if (!Number.isInteger(q) || q <= 0) throw new AppError(400, 'La cantidad debe ser un número entero mayor que 0');
    }

    return enTransaccion(async (session) => {
        const filtro = { _id: lotId, orgId };
        if (branchId) filtro.branchId = branchId;
        const lote = await StockLot.findOne(filtro).session(session);
        if (!lote) throw new AppError(404, 'Lote no encontrado', 'LOT_NOT_FOUND');
        const qty = tieneValor(quantity) ? Number(quantity) : lote.quantity;
        if (qty <= 0) throw new AppError(409, 'El lote no tiene unidades', 'LOT_INSUFFICIENT');
        if (qty > lote.quantity) {
            throw new AppError(409, `El lote tiene ${lote.quantity} unidades y se pidieron ${qty}`, 'LOT_INSUFFICIENT',
                { lotId: String(lote._id), available: lote.quantity, requested: qty });
        }

        const stock = await BranchStock.findOneAndUpdate(
            { orgId, branchId: lote.branchId, articleId: lote.articleId, quantity: { $gte: qty } },
            { $inc: { quantity: -qty } },
            { returnDocument: 'after', session }
        );
        if (!stock) throw new AppError(409, 'No hay stock suficiente para dar de baja esa cantidad', 'OUT_OF_STOCK');
        if ((stock.pendingCostQty || 0) > stock.quantity) {
            acotarPendientes(stock);
            await stock.save({ session });
        }
        await lots.consumirDeLotes(orgId, {
            branchId: lote.branchId, articleId: lote.articleId, quantity: qty,
            stockAntes: stock.quantity + qty, lotId: lote._id
        }, session);

        const movement = await registrarMovimiento(orgId, {
            branchId: lote.branchId, articleId: lote.articleId, type: 'vencimiento',
            quantity: -qty, stockAfter: stock.quantity, unitCost: stock.avgCost,
            lotId: lote._id,
            reason: motivoOPorDefecto(reason, `Vencido el ${fechaCorta(lote.expiresAt)}`),
            by
        }, session);
        const actualizado = await StockLot.findById(lote._id).session(session).lean();
        return { lot: actualizado, stock, movement };
    });
};

/**
 * Lo que vence en los próximos días y lo ya vencido (planes pagos).
 * @param {string} orgId Empresa.
 * @param {Object} filtros
 * @param {string} [filtros.branchId] Sin sucursal: todas las de la empresa.
 * @param {number|string} [filtros.days] Días hacia adelante. Si falta, los de la empresa.
 * @returns {Promise<{ days: number, lots: Array }>}
 * @throws {Error} 400 si los días o la sucursal son inválidos; 403 PLAN_FEATURE en el plan gratis.
 */
const getExpiring = async (orgId, { branchId, days } = {}) => {
    requireOrgId(orgId);
    let dias;
    if (tieneValor(days)) {
        dias = Number(days);
        if (!Number.isInteger(dias) || dias < 0 || dias > 365) throw new AppError(400, 'Los días deben ser un número entero entre 0 y 365');
    }
    if (tieneValor(branchId) && !(mongoose.isValidObjectId(branchId) && await Branch.exists({ orgId, _id: branchId }))) {
        throw new AppError(400, 'Sucursal inexistente');
    }
    await assertOrgTieneFuncion(orgId, 'avisosVencimiento', 'La lista de vencimientos');
    if (dias === undefined) ({ diasAvisoVencimiento: dias } = await getSettings(orgId));
    const lotes = await lots.getExpiringLots(orgId, { branchId: tieneValor(branchId) ? branchId : undefined, days: dias });
    return { days: dias, lots: lotes };
};

/**
 * Aviso para la venta (planes pagos): ítems que salieron de un lote vencido.
 * No bloquea la venta: avisa que la góndola no coincide con el sistema.
 * @param {string} orgId
 * @param {Array} items Ítems de la venta (con expiredLot y lots).
 * @returns {Promise<Array<{ articleId, name, quantity }>>}
 */
const expiredLotWarnings = async (orgId, items) => {
    const vencidos = items.filter((i) => i.expiredLot);
    if (!vencidos.length || !(await orgTieneFuncion(orgId, 'avisosVencimiento'))) return [];
    const hoy = dayRange().start;   // vencido = vencía antes de hoy
    return vencidos.map((i) => ({
        articleId: i.articleId,
        name: i.name,
        quantity: (i.lots || []).filter((l) => l.expiresAt < hoy).reduce((t, l) => t + l.quantity, 0)
    }));
};

module.exports = {
    addStockFromPurchase, removeStockForSale, returnStockFromSale, setStockManual, incrementStockManual, quickEntry,
    getStockMovements, setMinStock, lowStockArticleIds, getLowStock, lowStockWarnings,
    expireLot, getExpiring, expiredLotWarnings
};
