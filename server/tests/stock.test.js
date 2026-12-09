// Historial de stock (tarjeta 3.1): cada cambio de stock deja un movimiento.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock, StockMovement } = require('../src/models');
const {
    setStockManual, incrementStockManual, getStockMovements
} = require('../src/services/stock.service');
const { createPurchase } = require('../src/services/purchase.service');
const { createSale } = require('../src/services/sale.service');
const { openCash } = require('../src/services/cash.service');

const DUENO = { kind: 'owner', id: 'owner_EMPA', name: 'owner_empa@test.local' };

describe('Historial de stock', () => {
    let e;

    const stockDe = (articulo) =>
        BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });
    const movimientosDe = (articulo, filtro = {}) =>
        StockMovement.find({ orgId: e.orgId, articleId: articulo._id, ...filtro }).sort({ createdAt: 1, _id: 1 });
    const datos = (articulo, extra) => ({ branchId: e.branch._id, articleId: articulo._id, by: DUENO, ...extra });

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA');   // compra inicial: 10 Coca a $1000, 20 alfajores, 5 yogures
    });

    describe('compras y ventas', () => {
        it('cada ítem de una compra deja un movimiento "compra" con su costo y la compra', async () => {
            const compra = await createPurchase(e.orgId, DUENO, {
                branchId: e.branch._id, paymentMethod: 'efectivo',
                items: [{ articleId: e.articles.coca._id, quantity: 6, unitCost: 1300 }]
            });

            const movs = await movimientosDe(e.articles.coca, { type: 'compra' });
            assert.equal(movs.length, 2);                 // la inicial y esta
            const ultimo = movs[1];
            assert.equal(ultimo.quantity, 6);
            assert.equal(ultimo.stockAfter, 16);
            assert.equal(ultimo.unitCost, 1300);
            assert.equal(String(ultimo.purchaseId), String(compra._id));
            assert.equal(String(ultimo.branchId), String(e.branch._id));
            assert.equal(ultimo.by.kind, 'owner');
            assert.equal(ultimo.by.id, 'owner_EMPA');
            assert.equal(compra.createdBy, 'owner_EMPA');
        });

        it('una compra cargada desde el seed o un script queda como "sistema"', async () => {
            const [mov] = await movimientosDe(e.articles.coca, { type: 'compra' });
            assert.deepEqual({ kind: mov.by.kind, id: mov.by.id }, { kind: 'sistema', id: 'test' });
        });

        it('cada ítem de una venta deja un movimiento "venta" negativo, con el operario y la venta', async () => {
            await openCash(e.orgId, e.operator, 0);
            const venta = await createSale(e.orgId, { ...e.operator, name: 'Juan' }, {
                items: [
                    { articleId: e.articles.coca._id, quantity: 2 },
                    { articleId: e.articles.alfajor._id, quantity: 3 }
                ],
                paymentMethod: 'efectivo'
            });

            const [coca] = await movimientosDe(e.articles.coca, { type: 'venta' });
            assert.equal(coca.quantity, -2);
            assert.equal(coca.stockAfter, 8);
            assert.equal(coca.unitCost, 1000);
            assert.equal(String(coca.saleId), String(venta._id));
            assert.deepEqual(
                { kind: coca.by.kind, id: coca.by.id, name: coca.by.name },
                { kind: 'operator', id: String(e.user._id), name: 'Juan' }
            );
            const [alfajor] = await movimientosDe(e.articles.alfajor, { type: 'venta' });
            assert.equal(alfajor.quantity, -3);
        });

        it('si la venta falla por falta de stock no queda ningún movimiento', async () => {
            await openCash(e.orgId, e.operator, 0);
            await assert.rejects(
                createSale(e.orgId, e.operator, {
                    items: [
                        { articleId: e.articles.coca._id, quantity: 2 },
                        { articleId: e.articles.alfajor._id, quantity: 999 }
                    ],
                    paymentMethod: 'efectivo'
                }),
                { status: 409 }
            );
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, type: 'venta' }), 0);
        });

        it('si la compra falla (falta el lote) no queda ningún movimiento', async () => {
            const antes = await StockMovement.countDocuments({ orgId: e.orgId });
            await assert.rejects(
                createPurchase(e.orgId, DUENO, {
                    branchId: e.branch._id, paymentMethod: 'efectivo',
                    items: [
                        { articleId: e.articles.coca._id, quantity: 1, unitCost: 1000 },
                        { articleId: e.articles.yogur._id, quantity: 1, unitCost: 1500, fechaVencimiento: '2030-01-01' }
                    ]
                }),
                { status: 400 }
            );
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId }), antes);
        });
    });

    describe('ajuste (fijar un valor)', () => {
        it('deja un movimiento "ajuste" con la diferencia exacta y el motivo', async () => {
            const stock = await setStockManual(e.orgId, datos(e.articles.coca, { quantity: 7, reason: '  Conteo: 3 rotas ' }));
            assert.equal(stock.quantity, 7);

            const [mov] = await movimientosDe(e.articles.coca, { type: 'ajuste' });
            assert.equal(mov.quantity, -3);
            assert.equal(mov.stockAfter, 7);
            assert.equal(mov.unitCost, 1000);
            assert.equal(mov.reason, 'Conteo: 3 rotas');
            assert.equal(mov.by.kind, 'owner');
        });

        it('sin motivo queda "Ajuste manual (sin motivo)"', async () => {
            await setStockManual(e.orgId, datos(e.articles.coca, { quantity: 12 }));
            const [mov] = await movimientosDe(e.articles.coca, { type: 'ajuste' });
            assert.equal(mov.quantity, 2);
            assert.equal(mov.reason, 'Ajuste manual (sin motivo)');
        });

        it('en un artículo sin stock en la sucursal lo crea y registra la diferencia desde 0', async () => {
            const sinStock = await crearEmpresa('EMPZ', { conStock: false });
            e = sinStock;
            await setStockManual(e.orgId, datos(e.articles.coca, { quantity: 4 }));
            const [mov] = await movimientosDe(e.articles.coca);
            assert.equal(mov.quantity, 4);
            assert.equal(mov.stockAfter, 4);
        });

        it('si la cantidad no cambia no deja movimiento', async () => {
            await setStockManual(e.orgId, datos(e.articles.coca, { quantity: 10 }));
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, type: 'ajuste' }), 0);
        });

        it('rechaza cantidades inválidas sin tocar el stock', async () => {
            for (const quantity of [-1, 1.5, 'abc', '', null, undefined]) {
                await assert.rejects(setStockManual(e.orgId, datos(e.articles.coca, { quantity })), { status: 400 });
            }
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, type: 'ajuste' }), 0);
        });
    });

    describe('ingreso manual y baja (sumar o restar)', () => {
        it('sumar deja un "ingreso_manual" con su costo, y recalcula el costo promedio', async () => {
            // 10 Coca a $1000 + 5 a $1300 → 15 a $1100
            const stock = await incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: 5, unitCost: 1300 }));
            assert.equal(stock.quantity, 15);
            assert.equal(stock.avgCost, 1100);
            const [mov] = await movimientosDe(e.articles.coca, { type: 'ingreso_manual' });
            assert.equal(mov.quantity, 5);
            assert.equal(mov.stockAfter, 15);
            assert.equal(mov.unitCost, 1300);
            assert.equal(mov.reason, undefined);
        });

        it('sumar sin costo por unidad se rechaza (decidido el 09/12)', async () => {
            for (const unitCost of [undefined, '', null, -5, 'abc']) {
                await assert.rejects(
                    incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: 5, unitCost })),
                    { status: 400 }
                );
            }
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
        });

        it('restar deja una "baja" con su costo, y sin motivo queda "Baja manual (sin motivo)"', async () => {
            await incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: -2 }));
            const [mov] = await movimientosDe(e.articles.coca, { type: 'baja' });
            assert.equal(mov.quantity, -2);
            assert.equal(mov.stockAfter, 8);
            assert.equal(mov.unitCost, 1000);
            assert.equal(mov.reason, 'Baja manual (sin motivo)');
        });

        it('una baja no puede dejar el stock en negativo', async () => {
            await assert.rejects(
                incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: -11, reason: 'Rotura' })),
                { status: 409, code: 'OUT_OF_STOCK' }
            );
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, type: 'baja' }), 0);
        });

        it('rechaza cero o cantidades no enteras', async () => {
            for (const quantity of [0, 2.5, 'abc']) {
                await assert.rejects(incrementStockManual(e.orgId, datos(e.articles.coca, { quantity })), { status: 400 });
            }
        });
    });

    describe('cada cambio de stock deja un movimiento', () => {
        it('la suma de los movimientos de un artículo da su stock actual', async () => {
            await openCash(e.orgId, e.operator, 0);
            await createSale(e.orgId, e.operator, {
                items: [{ articleId: e.articles.coca._id, quantity: 3 }], paymentMethod: 'efectivo'
            });
            await incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: 4, unitCost: 1000 }));
            await incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: -1, reason: 'Rota' }));
            await setStockManual(e.orgId, datos(e.articles.coca, { quantity: 20, reason: 'Conteo' }));
            await createPurchase(e.orgId, DUENO, {
                branchId: e.branch._id, paymentMethod: 'efectivo',
                items: [{ articleId: e.articles.coca._id, quantity: 6, unitCost: 900 }]
            });

            const movs = await movimientosDe(e.articles.coca);
            const suma = movs.reduce((total, m) => total + m.quantity, 0);
            assert.equal(suma, (await stockDe(e.articles.coca)).quantity);
            assert.equal(suma, 26);
            assert.equal(movs.at(-1).stockAfter, 26);
            assert.deepEqual(movs.map((m) => m.type), ['compra', 'venta', 'ingreso_manual', 'baja', 'ajuste', 'compra']);
        });
    });

    describe('consulta del historial', () => {
        beforeEach(async () => {
            await incrementStockManual(e.orgId, datos(e.articles.coca, { quantity: 1, unitCost: 1000 }));
            await incrementStockManual(e.orgId, datos(e.articles.alfajor, { quantity: -1, reason: 'Vencido' }));
        });

        it('trae lo más nuevo primero, con el artículo y la sucursal', async () => {
            const { items, total } = await getStockMovements(e.orgId);
            assert.equal(total, 5);                      // 3 de la compra inicial + 2
            assert.equal(items[0].type, 'baja');
            assert.equal(items[0].article.name, 'Alfajor EMPA');
            assert.equal(items[0].branch.name, 'Sucursal Centro');
        });

        it('filtra por artículo, tipo y sucursal', async () => {
            const porArticulo = await getStockMovements(e.orgId, { articleId: String(e.articles.coca._id) });
            assert.deepEqual(porArticulo.items.map((m) => m.type), ['ingreso_manual', 'compra']);

            const bajas = await getStockMovements(e.orgId, { type: 'baja' });
            assert.equal(bajas.total, 1);
            assert.equal(bajas.items[0].reason, 'Vencido');

            const porSucursal = await getStockMovements(e.orgId, { branchId: String(e.branch._id) });
            assert.equal(porSucursal.total, 5);
        });

        it('filtra por fechas en hora de Argentina', async () => {
            assert.equal((await getStockMovements(e.orgId, { from: '2000-01-01', to: '2000-01-31' })).total, 0);
            assert.equal((await getStockMovements(e.orgId, { from: '2000-01-01' })).total, 5);
        });

        it('pagina', async () => {
            const pagina2 = await getStockMovements(e.orgId, { page: 2, limit: 2 });
            assert.equal(pagina2.items.length, 2);
            assert.equal(pagina2.totalPages, 3);
        });

        it('rechaza filtros inválidos', async () => {
            await assert.rejects(getStockMovements(e.orgId, { type: 'robo' }), { status: 400 });
            await assert.rejects(getStockMovements(e.orgId, { articleId: 'no-es-un-id' }), { status: 400 });
            await assert.rejects(getStockMovements(e.orgId, { from: 'ayer' }), { status: 400 });
        });
    });
});
