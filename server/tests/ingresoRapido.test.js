// Tarjeta 3.2: venta sin stock, ingreso rápido con costo pendiente y
// compras que lo vinculan (con revisión cuando la factura no coincide).
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock, StockMovement, Purchase, LedgerEntry, User, Branch } = require('../src/models');
const { quickEntry, getStockMovements } = require('../src/services/stock.service');
const { createPurchase, confirmPurchase, getAllPurchases } = require('../src/services/purchase.service');
const { createSale } = require('../src/services/sale.service');
const { openCash, closeCash } = require('../src/services/cash.service');
const { deactivateArticle } = require('../src/services/article.service');

const DUENO = { kind: 'owner', id: 'owner_EMPA', name: 'owner_empa@test.local' };

describe('Ingreso rápido y compras en revisión', () => {
    let e, operario;

    const stockDe = (articulo) =>
        BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });
    const ingresar = (articulo, extra = {}) => quickEntry(e.orgId, {
        branchId: e.branch._id, articleId: articulo._id, by: operario, ...extra
    });
    const comprar = (items, extra = {}) => createPurchase(e.orgId, DUENO, {
        branchId: e.branch._id, paymentMethod: 'efectivo', items, ...extra
    });
    const vender = (articulo, quantity) => createSale(e.orgId, { ...e.operator, name: 'Juan' }, {
        items: [{ articleId: articulo._id, quantity }], paymentMethod: 'efectivo'
    });
    const egresosDeCompra = () => LedgerEntry.find({ orgId: e.orgId, source: 'compra' }).sort({ createdAt: 1, _id: 1 });

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA');   // 10 Coca a $1000, 20 alfajores a $400, 5 yogures a $1500
        operario = { kind: 'operator', id: String(e.user._id), name: 'Juan' };
    });

    describe('venta sin stock', () => {
        it('el error dice qué artículo falta, cuántos quedan y si el operario puede hacer un ingreso rápido', async () => {
            await openCash(e.orgId, e.operator, 0);
            const error = await vender(e.articles.coca, 12).catch((err) => err);
            assert.equal(error.status, 409);
            assert.equal(error.code, 'OUT_OF_STOCK');
            assert.match(error.message, /Coca EMPA: quedan 10 y se pidieron 12/);
            assert.deepEqual(
                { ...error.details },
                { articleId: String(e.articles.coca._id), name: 'Coca EMPA', available: 10, requested: 12, canQuickEntry: false }
            );

            await User.updateOne({ _id: e.user._id }, { $set: { permissions: ['stock_ingreso_rapido'] } });
            const otraVez = await vender(e.articles.coca, 12).catch((err) => err);
            assert.equal(otraVez.details.canQuickEntry, true);
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
        });
    });

    describe('ingreso rápido', () => {
        it('sin costo: suma stock, deja las unidades con costo pendiente y no toca el costo promedio', async () => {
            const caja = await openCash(e.orgId, e.operator, 0);
            const { stock, movement } = await ingresar(e.articles.coca, { quantity: 5, reason: 'Llegó el camión' });

            assert.equal(stock.quantity, 15);
            assert.equal(stock.pendingCostQty, 5);
            assert.equal(stock.avgCost, 1000);
            assert.equal(movement.type, 'ingreso_rapido');
            assert.equal(movement.quantity, 5);
            assert.equal(movement.stockAfter, 15);
            assert.equal(movement.costPending, true);
            assert.equal(movement.unitCost, undefined);
            assert.equal(movement.reason, 'Llegó el camión');
            assert.equal(String(movement.cashSessionId), String(caja._id));
            assert.deepEqual({ kind: movement.by.kind, id: movement.by.id }, { kind: 'operator', id: String(e.user._id) });
        });

        it('con la caja cerrada también se puede, sin turno asociado', async () => {
            const { movement } = await ingresar(e.articles.coca, { quantity: 2 });
            assert.equal(movement.cashSessionId, undefined);
            await openCash(e.orgId, e.operator, 0);
            await closeCash(e.orgId, e.operator, { closingAmount: 0 });
            const despues = await ingresar(e.articles.coca, { quantity: 1 });
            assert.equal(despues.movement.cashSessionId, undefined);
        });

        it('con costo: queda resuelto y recalcula el costo promedio como una compra', async () => {
            const { stock, movement } = await ingresar(e.articles.coca, { quantity: 10, unitCost: 1200 });
            assert.equal(stock.pendingCostQty, 0);
            assert.equal(stock.avgCost, 1100);
            assert.equal(movement.costPending, false);
            assert.equal(movement.unitCost, 1200);
        });

        it('rechaza cantidades o costos inválidos y artículos dados de baja', async () => {
            for (const datos of [{ quantity: 0 }, { quantity: 1.5 }, { quantity: -2 }, { quantity: 1, unitCost: -1 }, { quantity: 1, unitCost: 'x' }]) {
                await assert.rejects(ingresar(e.articles.coca, datos), { status: 400 });
            }
            await deactivateArticle(e.orgId, e.articles.coca._id);
            await assert.rejects(ingresar(e.articles.coca, { quantity: 1 }), { status: 404 });
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, type: 'ingreso_rapido' }), 0);
        });

        it('una venta con unidades de costo pendiente queda marcada; sin pendientes, no', async () => {
            await openCash(e.orgId, e.operator, 0);
            const normal = await vender(e.articles.alfajor, 1);
            assert.equal(normal.items[0].costPending, false);

            await ingresar(e.articles.coca, { quantity: 5 });
            const marcada = await vender(e.articles.coca, 2);
            assert.equal(marcada.items[0].costPending, true);
            assert.equal(marcada.items[0].costAtSale, 1000);
        });

        it('el dueño ve los ingresos rápidos que esperan costo', async () => {
            await ingresar(e.articles.coca, { quantity: 5 });
            await ingresar(e.articles.alfajor, { quantity: 3, unitCost: 400 });
            const { items } = await getStockMovements(e.orgId, { costPending: 'true' });
            assert.equal(items.length, 1);
            assert.equal(items[0].article.name, 'Coca EMPA');
        });
    });

    describe('compra que cubre ingresos rápidos', () => {
        let ingreso;
        beforeEach(async () => {
            ({ movement: ingreso } = await ingresar(e.articles.coca, { quantity: 5 }));   // stock 15, 5 pendientes
        });

        it('misma cantidad: no se suman de nuevo, solo reciben costo', async () => {
            const compra = await comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1300, quickEntryIds: [ingreso._id] }]);

            assert.equal(compra.status, 'confirmada');
            const stock = await stockDe(e.articles.coca);
            assert.equal(stock.quantity, 15);
            assert.equal(stock.pendingCostQty, 0);
            assert.equal(stock.avgCost, 1100);           // 10 a $1000 + 5 a $1300

            const resuelto = await StockMovement.findById(ingreso._id);
            assert.equal(resuelto.costPending, false);
            assert.equal(resuelto.unitCost, 1300);
            assert.equal(String(resuelto.purchaseId), String(compra._id));
            assert.ok(resuelto.resolvedAt);

            const [movCompra] = await StockMovement.find({ orgId: e.orgId, purchaseId: compra._id, type: 'compra' });
            assert.equal(movCompra.quantity, 0);
            assert.match(movCompra.reason, /ingresos rápidos por 5/);
            assert.equal((await egresosDeCompra()).at(-1).amount, 6500);
        });

        it('la factura trae más: suma solo la diferencia', async () => {
            await comprar([{ articleId: e.articles.coca._id, quantity: 8, unitCost: 1000, quickEntryIds: [ingreso._id] }]);
            const stock = await stockDe(e.articles.coca);
            assert.equal(stock.quantity, 18);
            assert.equal(stock.pendingCostQty, 0);
        });

        it('la factura trae menos: la compra queda en revisión sin aplicar nada', async () => {
            const egresosAntes = (await egresosDeCompra()).length;
            const compra = await comprar([{ articleId: e.articles.coca._id, quantity: 3, unitCost: 1000, quickEntryIds: [ingreso._id] }]);

            assert.equal(compra.status, 'en_revision');
            assert.equal(compra.review.auto, true);
            assert.match(compra.review.reason, /Coca EMPA: la factura trae 3 y los ingresos rápidos suman 5/);
            assert.equal(compra.review.requestedBy.kind, 'owner');

            const stock = await stockDe(e.articles.coca);
            assert.equal(stock.quantity, 15);
            assert.equal(stock.pendingCostQty, 5);
            assert.equal((await StockMovement.findById(ingreso._id)).costPending, true);
            assert.equal((await egresosDeCompra()).length, egresosAntes);
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, purchaseId: compra._id }), 0);
        });

        it('un ingreso rápido apartado en una compra en revisión no se puede usar en otra', async () => {
            await comprar([{ articleId: e.articles.coca._id, quantity: 3, unitCost: 1000, quickEntryIds: [ingreso._id] }]);
            await assert.rejects(
                comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, quickEntryIds: [ingreso._id] }]),
                { status: 409, code: 'QUICK_ENTRY_IN_REVIEW' }
            );
        });

        it('rechaza ingresos rápidos de otro artículo, de otra sucursal, ya resueltos o repetidos', async () => {
            await assert.rejects(
                comprar([{ articleId: e.articles.alfajor._id, quantity: 5, unitCost: 400, quickEntryIds: [ingreso._id] }]),
                { status: 400, message: /no es de Alfajor/ }
            );
            const norte = await Branch.create({ orgId: e.orgId, name: 'Sucursal Norte' });
            await assert.rejects(
                createPurchase(e.orgId, DUENO, {
                    branchId: norte._id, paymentMethod: 'efectivo',
                    items: [{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, quickEntryIds: [ingreso._id] }]
                }),
                { status: 400, message: /otra sucursal/ }
            );
            await assert.rejects(
                comprar([
                    { articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, quickEntryIds: [ingreso._id] },
                    { articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, quickEntryIds: [ingreso._id] }
                ]),
                { status: 400, message: /dos veces/ }
            );
            await comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, quickEntryIds: [ingreso._id] }]);
            await assert.rejects(
                comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, quickEntryIds: [ingreso._id] }]),
                { status: 400, message: /ya tiene costo/ }
            );
        });

        it('la suma de los movimientos sigue dando el stock', async () => {
            await comprar([{ articleId: e.articles.coca._id, quantity: 7, unitCost: 1000, quickEntryIds: [ingreso._id] }]);
            const movs = await StockMovement.find({ orgId: e.orgId, articleId: e.articles.coca._id });
            const suma = movs.reduce((total, m) => total + m.quantity, 0);
            assert.equal(suma, (await stockDe(e.articles.coca)).quantity);
            assert.equal(suma, 17);
        });
    });

    describe('compras en revisión', () => {
        it('se puede apartar a mano con un motivo, y no aplica nada', async () => {
            const compra = await comprar(
                [{ articleId: e.articles.alfajor._id, quantity: 10, unitCost: 450 }],
                { review: { reason: 'El precio no coincide con la lista del mayorista' } }
            );
            assert.equal(compra.status, 'en_revision');
            assert.equal(compra.review.auto, false);
            assert.equal(compra.review.reason, 'El precio no coincide con la lista del mayorista');
            assert.equal((await stockDe(e.articles.alfajor)).quantity, 20);

            await assert.rejects(
                comprar([{ articleId: e.articles.alfajor._id, quantity: 1, unitCost: 1 }], { review: { reason: '  ' } }),
                { status: 400, message: /motivo/ }
            );
        });

        it('se lista aparte y se confirma con una nota, aplicando todo recién ahí', async () => {
            const compra = await comprar(
                [{ articleId: e.articles.alfajor._id, quantity: 10, unitCost: 450 }],
                { review: { reason: 'Precio dudoso' } }
            );
            assert.deepEqual((await getAllPurchases(e.orgId, { status: 'en_revision' })).map((c) => String(c._id)), [String(compra._id)]);

            await assert.rejects(confirmPurchase(e.orgId, DUENO, compra._id, {}), { status: 400, message: /nota/ });

            const confirmada = await confirmPurchase(e.orgId, DUENO, compra._id, {
                note: 'El mayorista confirmó $420',
                items: [{ articleId: e.articles.alfajor._id, quantity: 10, unitCost: 420 }]
            });
            assert.equal(confirmada.status, 'confirmada');
            assert.equal(confirmada.total, 4200);
            assert.equal(confirmada.review.note, 'El mayorista confirmó $420');
            assert.equal(confirmada.review.resolvedBy.kind, 'owner');
            assert.ok(confirmada.review.resolvedAt);

            const stock = await stockDe(e.articles.alfajor);
            assert.equal(stock.quantity, 30);
            assert.equal(stock.avgCost, 406.67);         // 20 a $400 + 10 a $420
            assert.equal((await egresosDeCompra()).at(-1).amount, 4200);
            assert.equal((await getAllPurchases(e.orgId, { status: 'en_revision' })).length, 0);

            await assert.rejects(
                confirmPurchase(e.orgId, DUENO, compra._id, { note: 'otra vez' }),
                { status: 409, code: 'PURCHASE_NOT_IN_REVIEW' }
            );
        });

        it('al confirmar se puede aceptar que la factura traiga menos: la diferencia sale del stock', async () => {
            const { movement: ingreso } = await ingresar(e.articles.coca, { quantity: 5 });   // stock 15
            const compra = await comprar([{ articleId: e.articles.coca._id, quantity: 3, unitCost: 1000, quickEntryIds: [ingreso._id] }]);

            await confirmPurchase(e.orgId, operario, compra._id, { note: 'El cajero contó mal: eran 3' });
            const stock = await stockDe(e.articles.coca);
            assert.equal(stock.quantity, 13);
            assert.equal(stock.pendingCostQty, 0);
            const [mov] = await StockMovement.find({ orgId: e.orgId, purchaseId: compra._id, type: 'compra' });
            assert.equal(mov.quantity, -2);
        });

        it('valida el estado al listar y la compra al confirmar', async () => {
            await assert.rejects(getAllPurchases(e.orgId, { status: 'cualquiera' }), { status: 400 });
            await assert.rejects(confirmPurchase(e.orgId, DUENO, 'no-es-un-id', { note: 'x' }), { status: 404 });
            const confirmada = await comprar([{ articleId: e.articles.coca._id, quantity: 1, unitCost: 1000 }]);
            await assert.rejects(confirmPurchase(e.orgId, DUENO, confirmada._id, { note: 'x' }), { status: 409 });
        });
    });

    it('una compra normal sigue igual: confirmada y aplicada', async () => {
        const compra = await comprar([{ articleId: e.articles.coca._id, quantity: 2, unitCost: 1000 }]);
        assert.equal(compra.status, 'confirmada');
        assert.equal(compra.review?.reason, undefined);
        assert.equal((await stockDe(e.articles.coca)).quantity, 12);
        assert.equal(await Purchase.countDocuments({ orgId: e.orgId, status: 'confirmada' }), 2);
    });
});
