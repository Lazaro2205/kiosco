const mongoose = require('mongoose');
const { BranchStock, StockMovement, Article, Branch, CashSession } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');
const { normalizarActor } = require('../utils/actor');
const { parseDateFilter } = require('../utils/dates');
const { STOCK_MOVEMENT_TYPES } = require('../config/constants');
const { orgTieneFuncion, assertOrgTieneFuncion } = require('./plan.service');

// Lógica de existencias por sucursal, costeo promedio ponderado e historial.
// Compras y ventas llaman a estas funciones dentro de su transacción; los
// ajustes manuales abren la suya. Cada cambio de stock deja un movimiento en
// la misma transacción (tarjeta 3.1): o se guardan los dos, o ninguno.
// Todas las funciones reciben orgId primero.
//
// Costo pendiente (tarjeta 3.2): las unidades de un ingreso rápido sin costo
// suman a quantity y a pendingCostQty. No entran en el costo promedio hasta
// que una compra las vincula y les pone costo.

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
 * @param {Object} data { branchId, articleId, quantity, unitCost, purchaseId, by, linkedQty }
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 409 si hay que bajar la diferencia y no alcanza el stock.
 */
const addStockFromPurchase = async (orgId, { branchId, articleId, quantity, unitCost, purchaseId, by, linkedQty = 0 }, session) => {
    const stock = await stockDeSucursal(orgId, branchId, articleId, session);

    const cambio = quantity - linkedQty;
    if (stock.quantity + cambio < 0) {
        throw new AppError(409, 'No hay stock suficiente para descontar la diferencia con los ingresos rápidos', 'OUT_OF_STOCK');
    }
    stock.avgCost = nuevoCostoPromedio(stock, quantity, unitCost);
    stock.quantity += cambio;
    stock.pendingCostQty = Math.max((stock.pendingCostQty || 0) - linkedQty, 0);
    acotarPendientes(stock);
    await stock.save({ session });

    await registrarMovimiento(orgId, {
        branchId, articleId, type: 'compra', quantity: cambio,
        stockAfter: stock.quantity, unitCost, purchaseId, by,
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
 * @returns {Promise<{ costAtSale: number, costPending: boolean }>} El costo
 *          promedio vigente (para guardarlo en la venta) y si había unidades
 *          con costo pendiente (entonces ese costo es provisorio).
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

    await registrarMovimiento(orgId, {
        branchId, articleId, type: 'venta', quantity: -quantity,
        stockAfter: stock.quantity, unitCost: stock.avgCost, saleId, by,
        costPending: costPending || undefined
    }, session);
    return { costAtSale: stock.avgCost, costPending };
};

/**
 * Vuelve al stock unidades de una venta anulada o devuelta (tarjeta 3.3) y
 * deja el movimiento "anulacion" o "devolucion". Las unidades vuelven con el
 * costo con que se vendieron (costAtSale), así el costo promedio queda como
 * estaba si no hubo compras en el medio. Si ese costo era provisorio
 * (costPending, tarjeta 3.2) no se usa: el promedio no se toca.
 * @param {string} orgId Empresa.
 * @param {Object} data { branchId, articleId, quantity, unitCost, costPending,
 *   type, saleId, saleReturnId, reason, by }. type: 'anulacion' o 'devolucion'.
 * @param {import('mongoose').ClientSession} session Sesión de la transacción.
 * @returns {Promise<Object>} El BranchStock actualizado.
 */
const returnStockFromSale = async (orgId, { branchId, articleId, quantity, unitCost, costPending, type, saleId, saleReturnId, reason, by }, session) => {
    const stock = await stockDeSucursal(orgId, branchId, articleId, session);
    if (!costPending) stock.avgCost = nuevoCostoPromedio(stock, quantity, unitCost);
    stock.quantity += quantity;
    await stock.save({ session });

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
 * @returns {Promise<Object>} El BranchStock actualizado.
 * @throws {Error} 400 si la cantidad, el costo o la sucursal son inválidos;
 *                 404 si el artículo no es de la empresa; 409 si la baja supera el stock.
 */
const incrementStockManual = async (orgId, { branchId, articleId, quantity, unitCost, reason, by }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty === 0) {
        throw new AppError(400, 'La cantidad a sumar debe ser un número entero distinto de cero');
    }
    const costo = qty > 0
        ? leerCosto(unitCost, { obligatorio: true, mensajeFalta: 'Falta el costo por unidad (unitCost) de lo que se ingresa' })
        : undefined;
    await validarArticuloYSucursal(orgId, articleId, branchId);

    return enTransaccion(async (session) => {
        let stock;
        if (qty > 0) {
            stock = await stockDeSucursal(orgId, branchId, articleId, session);
            stock.avgCost = nuevoCostoPromedio(stock, qty, costo);
            stock.quantity += qty;
            await stock.save({ session });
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
        }

        const esBaja = qty < 0;
        await registrarMovimiento(orgId, {
            branchId, articleId,
            type: esBaja ? 'baja' : 'ingreso_manual',
            quantity: qty, stockAfter: stock.quantity,
            unitCost: esBaja ? stock.avgCost : costo,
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
 * @returns {Promise<{ stock: Object, movement: Object }>}
 * @throws {Error} 400 si la cantidad o el costo son inválidos; 404 si el artículo no es de la empresa o está dado de baja.
 */
const quickEntry = async (orgId, { branchId, articleId, quantity, unitCost, reason, by }) => {
    requireOrgId(orgId);
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty <= 0) {
        throw new AppError(400, 'La cantidad debe ser un número entero mayor que 0');
    }
    const costo = leerCosto(unitCost, { obligatorio: false });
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

        const movement = await registrarMovimiento(orgId, {
            branchId, articleId, type: 'ingreso_rapido', quantity: qty,
            stockAfter: stock.quantity, unitCost: costo,
            costPending: costo === undefined,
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

module.exports = {
    addStockFromPurchase, removeStockForSale, returnStockFromSale, setStockManual, incrementStockManual, quickEntry,
    getStockMovements, setMinStock, lowStockArticleIds, getLowStock, lowStockWarnings
};
