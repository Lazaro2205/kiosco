// Tarjeta 3.2: stock mínimo. Se guarda en todos los planes; la marca, el
// filtro, la lista de faltantes y el aviso en la venta son de planes pagos.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock } = require('../src/models');
const { setMinStock, getLowStock } = require('../src/services/stock.service');
const { getAllArticles, getArticlesForBranch } = require('../src/services/article.service');
const { createSale } = require('../src/services/sale.service');
const { openCash } = require('../src/services/cash.service');

describe('Stock mínimo', () => {
    let e;

    const minimo = (articulo, minStock) => setMinStock(e.orgId, { branchId: e.branch._id, articleId: articulo._id, minStock });
    const vender = (articulo, quantity) => createSale(e.orgId, e.operator, {
        items: [{ articleId: articulo._id, quantity }], paymentMethod: 'efectivo'
    });

    before(conectar);
    after(desconectar);

    describe('plan pago', () => {
        beforeEach(async () => {
            await limpiar();
            e = await crearEmpresa('EMPA');   // Coca 10, alfajor 20, yogur 5
            await minimo(e.articles.coca, 10);
            await minimo(e.articles.alfajor, 5);
        });

        it('el catálogo marca lo que está en el mínimo o por debajo', async () => {
            const { items } = await getAllArticles(e.orgId, e.branch._id, 1, 50);
            const porNombre = Object.fromEntries(items.map((a) => [a.name, a]));
            assert.equal(porNombre['Coca EMPA'].lowStock, true);       // 10 <= 10
            assert.equal(porNombre['Coca EMPA'].minStock, 10);
            assert.equal(porNombre['Alfajor EMPA'].lowStock, false);   // 20 > 5
            assert.equal(porNombre['Yogur EMPA'].lowStock, false);     // sin mínimo
            assert.equal(porNombre['Yogur EMPA'].minStock, null);

            const pos = await getArticlesForBranch(e.orgId, e.branch._id);
            assert.equal(pos.find((a) => a.name === 'Coca EMPA').lowStock, true);
        });

        it('filtra el catálogo para ver solo lo que está bajo', async () => {
            const { items, total } = await getAllArticles(e.orgId, e.branch._id, 1, 50, { lowStock: 'true' });
            assert.equal(total, 1);
            assert.deepEqual(items.map((a) => a.name), ['Coca EMPA']);
            await assert.rejects(getAllArticles(e.orgId, undefined, 1, 50, { lowStock: 'true' }), { status: 400 });
        });

        it('la lista de faltantes trae lo que falta, lo que más falta primero', async () => {
            await openCash(e.orgId, e.operator, 0);
            await vender(e.articles.alfajor, 17);        // queda 3 con mínimo 5
            await vender(e.articles.coca, 1);            // queda 9 con mínimo 10
            const faltantes = await getLowStock(e.orgId, e.branch._id);
            assert.deepEqual(
                faltantes.map(({ name, quantity, minStock, missing }) => ({ name, quantity, minStock, missing })),
                [
                    { name: 'Alfajor EMPA', quantity: 3, minStock: 5, missing: 2 },
                    { name: 'Coca EMPA', quantity: 9, minStock: 10, missing: 1 }
                ]
            );
        });

        it('la venta avisa cuando un artículo queda en el mínimo, sin bloquearla', async () => {
            await openCash(e.orgId, e.operator, 0);
            const sinAviso = await vender(e.articles.alfajor, 10);       // queda 10, mínimo 5
            assert.deepEqual(sinAviso.lowStockWarnings, []);
            const conAviso = await vender(e.articles.alfajor, 5);        // queda 5
            assert.equal(conAviso.number, 2);
            assert.equal(conAviso.lowStockWarnings.length, 1);
            assert.equal(conAviso.lowStockWarnings[0].name, 'Alfajor EMPA');
            assert.equal(conAviso.lowStockWarnings[0].quantity, 5);
            assert.equal(conAviso.lowStockWarnings[0].minStock, 5);
        });

        it('valida el mínimo y se puede borrar', async () => {
            for (const valor of [-1, 2.5, 'abc']) {
                await assert.rejects(minimo(e.articles.coca, valor), { status: 400 });
            }
            await minimo(e.articles.coca, null);
            const stock = await BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: e.articles.coca._id });
            assert.equal(stock.minStock, null);
            assert.equal(stock.quantity, 10);
        });
    });

    describe('plan gratuito', () => {
        beforeEach(async () => {
            await limpiar();
            e = await crearEmpresa('GRAT', { plan: 'gratuito' });
            await minimo(e.articles.coca, 10);
        });

        it('el mínimo se guarda igual, pero no se marca ni avisa', async () => {
            const stock = await BranchStock.findOne({ orgId: e.orgId, articleId: e.articles.coca._id });
            assert.equal(stock.minStock, 10);

            const { items } = await getAllArticles(e.orgId, e.branch._id, 1, 50);
            const coca = items.find((a) => a.name === 'Coca GRAT');
            assert.equal(coca.minStock, 10);
            assert.equal(coca.lowStock, undefined);

            await openCash(e.orgId, e.operator, 0);
            const venta = await vender(e.articles.coca, 1);
            assert.deepEqual(venta.lowStockWarnings, []);
        });

        it('el filtro y la lista de faltantes piden pasar a un plan pago', async () => {
            await assert.rejects(
                getAllArticles(e.orgId, e.branch._id, 1, 50, { lowStock: true }),
                { status: 403, code: 'PLAN_FEATURE' }
            );
            await assert.rejects(getLowStock(e.orgId, e.branch._id), { status: 403, code: 'PLAN_FEATURE' });
        });
    });
});
