// Separación entre empresas: todas comparten una sola base, así que lo único
// que las aísla es el orgId de cada consulta. Cada bloque crea dos empresas
// (A y B) con los mismos códigos, usuario y nombre de sucursal, y verifica que
// A no ve ni toca nada de B.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Article } = require('../src/models');
const articleService = require('../src/services/article.service');
const purchaseService = require('../src/services/purchase.service');
const stockService = require('../src/services/stock.service');
const saleService = require('../src/services/sale.service');
const cashService = require('../src/services/cash.service');
const statsService = require('../src/services/stats.service');
const { operatorLogin } = require('../src/services/auth.service');

const ids = (docs) => docs.map((d) => String(d._id)).sort();
const soloDe = (docs, orgId) => docs.every((d) => String(d.orgId) === String(orgId));

describe('Separación entre empresas', () => {
    let A, B, cajaA, cajaB, ventaA, ventaB;

    before(async () => {
        await conectar();
        await limpiar();
        A = await crearEmpresa('EMPA');
        B = await crearEmpresa('EMPB');
        // Una tercera empresa con un operario que A no tiene (para el login).
        await crearEmpresa('EMPC', { conStock: false, usuario: 'pedro' });

        cajaA = await cashService.openCash(A.orgId, A.operator, 1000);
        cajaB = await cashService.openCash(B.orgId, B.operator, 2000);
        ventaA = await saleService.createSale(A.orgId, A.operator, {
            items: [{ articleId: A.articles.coca._id, quantity: 2 }], paymentMethod: 'efectivo'
        });
        ventaB = await saleService.createSale(B.orgId, B.operator, {
            items: [{ articleId: B.articles.alfajor._id, quantity: 1 }], paymentMethod: 'efectivo'
        });
    });
    after(desconectar);

    it('dos empresas pueden repetir código, código de barras, usuario y sucursal', () => {
        assert.equal(A.articles.coca.code, B.articles.coca.code);
        assert.equal(A.articles.coca.barcode, B.articles.coca.barcode);
        assert.equal(A.user.username, B.user.username);
        assert.equal(A.branch.name, B.branch.name);
    });

    describe('artículos', () => {
        it('el catálogo de A solo trae artículos de A', async () => {
            const { items, total } = await articleService.getAllArticles(A.orgId, A.branch._id, 1, 50);
            assert.equal(total, 3);
            assert.ok(items.every((a) => a.name.endsWith('EMPA')));
        });

        it('el catálogo del punto de venta de A no muestra el stock de una sucursal de B', async () => {
            const items = await articleService.getArticlesForBranch(A.orgId, B.branch._id);
            assert.ok(items.every((a) => a.name.endsWith('EMPA')));
            assert.ok(items.every((a) => a.stock === 0));
        });

        it('A no puede editar ni dar de baja un artículo de B', async () => {
            await assert.rejects(
                articleService.updateArticle(A.orgId, B.articles.coca._id, { salePrice: 1 }),
                { status: 404 }
            );
            await assert.rejects(articleService.deactivateArticle(A.orgId, B.articles.coca._id), { status: 404 });

            const cocaB = await Article.findById(B.articles.coca._id);
            assert.equal(cocaB.salePrice, 1800);
            assert.equal(cocaB.active, true);
        });

        it('A no puede usar una categoría de B', async () => {
            await assert.rejects(
                articleService.createArticle(A.orgId, {
                    code: 'X1', name: 'Prueba', salePrice: 10, categoryId: B.categories.bebidas._id
                }),
                { status: 400 }
            );
        });

        it('el mismo código sí choca dentro de una misma empresa', async () => {
            await assert.rejects(
                articleService.createArticle(A.orgId, { code: 'A001', name: 'Repetido', salePrice: 10 }),
                { status: 400, message: /código/ }
            );
        });
    });

    describe('compras', () => {
        const compraDe = (empresa, datos) => purchaseService.createPurchase(empresa.orgId, 'test', {
            branchId: empresa.branch._id, paymentMethod: 'efectivo',
            items: [{ articleId: empresa.articles.coca._id, quantity: 1, unitCost: 1000 }],
            ...datos
        });

        it('A no puede comprar artículos de B', async () => {
            await assert.rejects(
                compraDe(A, { items: [{ articleId: B.articles.coca._id, quantity: 1, unitCost: 1 }] }),
                { status: 400 }
            );
        });

        it('A no puede usar un proveedor de B', async () => {
            await assert.rejects(compraDe(A, { supplierId: B.supplier._id }), { status: 400 });
        });

        it('A no puede cargar stock en una sucursal de B', async () => {
            await assert.rejects(compraDe(A, { branchId: B.branch._id }), { status: 400, message: /Sucursal/ });
        });

        it('el listado de compras de A solo trae compras de A', async () => {
            const compras = await purchaseService.getAllPurchases(A.orgId);
            assert.equal(compras.length, 1);
            assert.ok(soloDe(compras, A.orgId));
            assert.equal((await purchaseService.getAllPurchases(A.orgId, { branchId: B.branch._id })).length, 0);
        });
    });

    describe('ventas', () => {
        it('cada empresa numera sus ventas desde 1', () => {
            assert.equal(ventaA.number, 1);
            assert.equal(ventaB.number, 1);
        });

        it('un operario de A no puede vender un artículo de B', async () => {
            await assert.rejects(
                saleService.createSale(A.orgId, A.operator, {
                    items: [{ articleId: B.articles.coca._id, quantity: 1 }], paymentMethod: 'efectivo'
                }),
                { status: 400 }
            );
        });

        it('con el orgId de A no se puede vender en la caja abierta de B', async () => {
            await assert.rejects(
                saleService.createSale(A.orgId, B.operator, {
                    items: [{ articleId: A.articles.coca._id, quantity: 1 }], paymentMethod: 'efectivo'
                }),
                { status: 409, code: 'NO_OPEN_CASH' }
            );
        });

        it('A no ve las ventas de B', async () => {
            assert.deepEqual(await saleService.listSalesBySession(A.orgId, B.operator, cajaB._id), []);
            assert.deepEqual(await saleService.getCurrentSessionSales(A.orgId, B.operator), []);
            assert.deepEqual(ids(await saleService.getRecentSales(A.orgId, A.branch._id)), [String(ventaA._id)]);
            assert.deepEqual(await saleService.getRecentSales(A.orgId, B.branch._id), []);
            assert.deepEqual(ids(await saleService.getDailyByBranch(A.orgId, A.branch._id)), [String(ventaA._id)]);
        });
    });

    describe('caja', () => {
        it('A no ve la caja abierta ni el historial de B', async () => {
            assert.equal(await cashService.getOpenCash(A.orgId, B.branch._id), null);
            const sesiones = await cashService.listAllSessions(A.orgId);
            assert.deepEqual(ids(sesiones), [String(cajaA._id)]);
        });

        it('A no ve los movimientos ni las ventas de la caja de B', async () => {
            assert.deepEqual(await cashService.getSessionMovements(A.orgId, cajaB._id), []);
            assert.deepEqual(await cashService.getSalesBySession(A.orgId, cajaB._id), []);
        });

        it('con el orgId de A no se puede cerrar la caja de B', async () => {
            await assert.rejects(
                cashService.closeCash(A.orgId, B.operator, { closingAmount: 0 }),
                { status: 409, code: 'NO_OPEN_CASH' }
            );
            assert.ok(await cashService.getOpenCash(B.orgId, B.branch._id));
        });
    });

    describe('historial de stock', () => {
        const ajusteDeA = (articulo, sucursal) => stockService.setStockManual(A.orgId, {
            branchId: sucursal._id, articleId: articulo._id, quantity: 1, by: 'test'
        });

        it('A no puede ajustar ni dar de baja stock de un artículo de B', async () => {
            await assert.rejects(ajusteDeA(B.articles.coca, A.branch), { status: 404 });
            await assert.rejects(
                stockService.incrementStockManual(A.orgId, {
                    branchId: A.branch._id, articleId: B.articles.coca._id, quantity: -1, by: 'test'
                }),
                { status: 404 }
            );
        });

        it('A no puede ajustar stock en una sucursal de B', async () => {
            await assert.rejects(ajusteDeA(A.articles.coca, B.branch), { status: 400, message: /Sucursal/ });
        });

        it('el historial de A solo trae movimientos de A', async () => {
            const { items, total } = await stockService.getStockMovements(A.orgId, { limit: 200 });
            assert.ok(total > 0);
            assert.ok(soloDe(items, A.orgId));
            assert.ok(items.every((m) => m.article.name.endsWith('EMPA')));
            assert.equal((await stockService.getStockMovements(A.orgId, { branchId: String(B.branch._id) })).total, 0);
            assert.equal((await stockService.getStockMovements(A.orgId, { articleId: String(B.articles.coca._id) })).total, 0);
        });
    });

    describe('ingreso rápido, compras en revisión y stock mínimo', () => {
        let ingresoDeB;
        before(async () => {
            ({ movement: ingresoDeB } = await stockService.quickEntry(B.orgId, {
                branchId: B.branch._id, articleId: B.articles.coca._id, quantity: 2, by: 'test'
            }));
        });

        it('A no puede hacer un ingreso rápido de un artículo de B', async () => {
            await assert.rejects(
                stockService.quickEntry(A.orgId, { branchId: A.branch._id, articleId: B.articles.coca._id, quantity: 1, by: 'test' }),
                { status: 404 }
            );
        });

        it('A no puede vincular a su compra un ingreso rápido de B', async () => {
            await assert.rejects(
                purchaseService.createPurchase(A.orgId, 'test', {
                    branchId: A.branch._id, paymentMethod: 'efectivo',
                    items: [{ articleId: A.articles.coca._id, quantity: 2, unitCost: 1000, quickEntryIds: [ingresoDeB._id] }]
                }),
                { status: 400, message: /inexistente/ }
            );
        });

        it('A no ve ni confirma las compras en revisión de B', async () => {
            const compraDeB = await purchaseService.createPurchase(B.orgId, 'test', {
                branchId: B.branch._id, paymentMethod: 'efectivo', review: { reason: 'Precio dudoso' },
                items: [{ articleId: B.articles.alfajor._id, quantity: 1, unitCost: 1 }]
            });
            assert.equal((await purchaseService.getAllPurchases(A.orgId, { status: 'en_revision' })).length, 0);
            await assert.rejects(
                purchaseService.confirmPurchase(A.orgId, 'test', compraDeB._id, { note: 'intento' }),
                { status: 404 }
            );
        });

        it('A no ve los faltantes de una sucursal de B ni le pone mínimos', async () => {
            await assert.rejects(stockService.getLowStock(A.orgId, B.branch._id), { status: 400 });
            await assert.rejects(
                stockService.setMinStock(A.orgId, { branchId: A.branch._id, articleId: B.articles.coca._id, minStock: 3 }),
                { status: 404 }
            );
        });
    });

    describe('estadísticas', () => {
        it('el resumen de A solo suma movimientos de A', async () => {
            const resumen = await statsService.getSummary(A.orgId);
            assert.equal(resumen.ingresos, 3600);      // 2 Coca de A
            assert.equal(resumen.egresos, 25500);      // la compra inicial de A
            assert.equal(resumen.ventas.cantidadTickets, 1);
            assert.equal(resumen.ventas.costoMercaderia, 2000);
        });

        it('el resumen de A filtrado por una sucursal de B da cero', async () => {
            const resumen = await statsService.getSummary(A.orgId, { branchId: B.branch._id });
            assert.equal(resumen.ingresos, 0);
            assert.equal(resumen.egresos, 0);
        });

        it('los movimientos de A solo traen asientos de A', async () => {
            const movimientos = await statsService.getMovements(A.orgId);
            assert.equal(movimientos.length, 2);       // compra + venta
            assert.ok(soloDe(movimientos, A.orgId));
        });

        it('la analítica de A solo muestra artículos y operarios de A', async () => {
            const analitica = await statsService.getAnalytics(A.orgId);
            assert.deepEqual(analitica.topArticles.map((a) => a.name), ['Coca EMPA']);
            assert.deepEqual(analitica.salesByOperator.map((o) => o.name), ['juan de EMPA']);
            assert.ok(analitica.priceHistory.every((p) => p.name.endsWith('EMPA')));
        });
    });

    describe('login de operarios', () => {
        it('el mismo usuario en dos empresas entra a la empresa del código que escribe', async () => {
            const enA = await operatorLogin({ orgCode: 'EMPA', username: 'juan', password: '1234' });
            const enB = await operatorLogin({ orgCode: 'empb', username: 'juan', password: '1234' });
            assert.equal(jwt.decode(enA.token).orgId, String(A.orgId));
            assert.equal(jwt.decode(enB.token).orgId, String(B.orgId));
            assert.equal(jwt.decode(enA.token).branchId, String(A.branch._id));
        });

        it('un usuario de otra empresa no entra con el código de A', async () => {
            await assert.rejects(
                operatorLogin({ orgCode: 'EMPA', username: 'pedro', password: '1234' }),
                { status: 401 }
            );
        });
    });

    // Sucursales, operarios, categorías, proveedores, notas y accesos (tarjeta 1.3):
    // sus tests de separación entre empresas están en administracion.test.js.
});