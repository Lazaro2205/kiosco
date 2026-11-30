const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock, Sale, LedgerEntry } = require('../src/models');
const { createSale, getCurrentSessionSales } = require('../src/services/sale.service');
const { openCash } = require('../src/services/cash.service');
const { deactivateArticle } = require('../src/services/article.service');

describe('Ventas', () => {
    let e;

    const stockDe = (articulo) =>
        BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });
    const vender = (items, paymentMethod = 'efectivo') =>
        createSale(e.orgId, e.operator, { items, paymentMethod });

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA');
    });

    it('sin caja abierta no vende', async () => {
        await assert.rejects(
            vender([{ articleId: e.articles.coca._id, quantity: 1 }]),
            { status: 409, code: 'NO_OPEN_CASH' }
        );
        assert.equal((await stockDe(e.articles.coca)).quantity, 10);
    });

    describe('con la caja abierta', () => {
        let caja;
        beforeEach(async () => {
            caja = await openCash(e.orgId, e.operator, 0);
        });

        it('cobra el precio del catálogo, no el que manda el cliente', async () => {
            const venta = await vender([{ articleId: e.articles.coca._id, quantity: 2, unitPrice: 1 }]);
            assert.equal(venta.items[0].unitPrice, 1800);
            assert.equal(venta.total, 3600);
        });

        it('descuenta stock y guarda el costo promedio del momento', async () => {
            const venta = await vender([
                { articleId: e.articles.coca._id, quantity: 2 },
                { articleId: e.articles.alfajor._id, quantity: 3 }
            ]);
            assert.equal((await stockDe(e.articles.coca)).quantity, 8);
            assert.equal((await stockDe(e.articles.alfajor)).quantity, 17);
            assert.equal(venta.items[0].costAtSale, 1000);
            assert.equal(venta.items[1].costAtSale, 400);
            assert.equal(venta.total, 2 * 1800 + 3 * 800);
        });

        it('asienta el ingreso en el libro diario, ligado a su caja', async () => {
            const venta = await vender([{ articleId: e.articles.coca._id, quantity: 1 }], 'mercadopago');
            const asiento = await LedgerEntry.findOne({ orgId: e.orgId, source: 'venta' });
            assert.equal(asiento.type, 'ingreso');
            assert.equal(asiento.amount, 1800);
            assert.equal(asiento.paymentMethod, 'mercadopago');
            assert.equal(String(asiento.saleId), String(venta._id));
            assert.equal(String(asiento.cashSessionId), String(caja._id));
            assert.equal(String(venta.cashSessionId), String(caja._id));
        });

        it('numera las ventas de forma correlativa', async () => {
            const v1 = await vender([{ articleId: e.articles.coca._id, quantity: 1 }]);
            const v2 = await vender([{ articleId: e.articles.coca._id, quantity: 1 }]);
            assert.equal(v1.number, 1);
            assert.equal(v2.number, 2);
        });

        it('si un artículo no tiene stock no vende nada (ni los otros)', async () => {
            await assert.rejects(
                vender([
                    { articleId: e.articles.coca._id, quantity: 2 },
                    { articleId: e.articles.alfajor._id, quantity: 999 }
                ]),
                { status: 409, code: 'OUT_OF_STOCK' }
            );
            // La Coca se descontó antes del alfajor: la transacción la tiene que devolver.
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
            assert.equal(await Sale.countDocuments({}), 0);
            assert.equal(await LedgerEntry.countDocuments({ source: 'venta' }), 0);

            // Y el número que no se usó no se pierde.
            const venta = await vender([{ articleId: e.articles.coca._id, quantity: 1 }]);
            assert.equal(venta.number, 1);
        });

        it('no vende artículos dados de baja', async () => {
            await deactivateArticle(e.orgId, e.articles.coca._id);
            await assert.rejects(
                vender([{ articleId: e.articles.coca._id, quantity: 1 }]),
                { status: 400 }
            );
        });

        it('valida método de pago, ítems y cantidad', async () => {
            const item = { articleId: e.articles.coca._id, quantity: 1 };
            await assert.rejects(vender([item], 'cheque'), { status: 400 });
            await assert.rejects(vender([]), { status: 400 });
            await assert.rejects(vender([{ ...item, quantity: 0 }]), { status: 400 });
            await assert.rejects(vender([{ ...item, quantity: 1.5 }]), { status: 400 });
            assert.equal(await Sale.countDocuments({}), 0);
        });

        it('lista las ventas del turno actual', async () => {
            await vender([{ articleId: e.articles.coca._id, quantity: 1 }]);
            await vender([{ articleId: e.articles.alfajor._id, quantity: 1 }]);
            const ventas = await getCurrentSessionSales(e.orgId, e.operator);
            assert.equal(ventas.length, 2);
        });
    });
});
