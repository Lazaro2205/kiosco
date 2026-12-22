const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock, Purchase, LedgerEntry } = require('../src/models');
const { createPurchase, getAllPurchases } = require('../src/services/purchase.service');

const stockDe = (e, articulo) =>
    BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });

describe('Compras', () => {
    let e;

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA', { conStock: false });
    });

    it('suma stock y recalcula el costo promedio ponderado', async () => {
        const comprar = (unitCost) => createPurchase(e.orgId, 'test', {
            branchId: e.branch._id, paymentMethod: 'efectivo',
            items: [{ articleId: e.articles.coca._id, quantity: 10, unitCost }]
        });

        await comprar(1000);
        let stock = await stockDe(e, e.articles.coca);
        assert.equal(stock.quantity, 10);
        assert.equal(stock.avgCost, 1000);

        // 10 a $1000 + 10 a $1300 → 20 a $1150
        await comprar(1300);
        stock = await stockDe(e, e.articles.coca);
        assert.equal(stock.quantity, 20);
        assert.equal(stock.avgCost, 1150);
    });

    it('asienta el egreso en el libro diario con el total de la compra', async () => {
        const compra = await createPurchase(e.orgId, 'test', {
            branchId: e.branch._id, paymentMethod: 'transferencia',
            items: [
                { articleId: e.articles.coca._id, quantity: 10, unitCost: 1000 },
                { articleId: e.articles.alfajor._id, quantity: 5, unitCost: 400 }
            ]
        });

        assert.equal(compra.total, 12000);
        const asientos = await LedgerEntry.find({ orgId: e.orgId });
        assert.equal(asientos.length, 1);
        assert.equal(asientos[0].type, 'egreso');
        assert.equal(asientos[0].source, 'compra');
        assert.equal(asientos[0].amount, 12000);
        assert.equal(asientos[0].paymentMethod, 'transferencia');
        assert.equal(String(asientos[0].purchaseId), String(compra._id));
    });

    it('toma el nombre del proveedor registrado', async () => {
        const compra = await createPurchase(e.orgId, 'test', {
            branchId: e.branch._id, paymentMethod: 'efectivo',
            supplierId: e.supplier._id, supplierName: 'Nombre que manda el cliente',
            items: [{ articleId: e.articles.coca._id, quantity: 1, unitCost: 1000 }]
        });
        assert.equal(compra.supplierName, 'Proveedor EMPA');
    });

    it('guarda lote y vencimiento en artículos de categorías que los exigen', async () => {
        const compra = await createPurchase(e.orgId, 'test', {
            branchId: e.branch._id, paymentMethod: 'efectivo',
            items: [{
                articleId: e.articles.yogur._id, quantity: 6, unitCost: 1500,
                lote: '  L-77 ', fechaVencimiento: '2030-06-15'
            }]
        });
        assert.equal(compra.items[0].lote, 'L-77');
        assert.equal(compra.items[0].fechaVencimiento.toISOString().slice(0, 10), '2030-06-15');
    });

    it('si falta el vencimiento no guarda nada de la compra (ni el stock de los otros artículos)', async () => {
        await assert.rejects(
            createPurchase(e.orgId, 'test', {
                branchId: e.branch._id, paymentMethod: 'efectivo',
                items: [
                    { articleId: e.articles.coca._id, quantity: 10, unitCost: 1000 },
                    { articleId: e.articles.yogur._id, quantity: 6, unitCost: 1500, lote: 'L-1' }
                ]
            }),
            { status: 400, message: /vencimiento/ }
        );

        // La Coca vino antes que el yogur: la transacción la tiene que deshacer.
        assert.equal(await stockDe(e, e.articles.coca), null);
        assert.equal(await Purchase.countDocuments({ orgId: e.orgId }), 0);
        assert.equal(await LedgerEntry.countDocuments({ orgId: e.orgId }), 0);
    });

    it('el código de lote es opcional: las boletas no lo traen (tarjeta 4.1)', async () => {
        const compra = await createPurchase(e.orgId, 'test', {
            branchId: e.branch._id, paymentMethod: 'efectivo',
            items: [{ articleId: e.articles.yogur._id, quantity: 6, unitCost: 1500, lote: '   ', fechaVencimiento: '2030-06-15' }]
        });
        assert.equal(compra.items[0].lote, undefined);
        assert.equal(compra.status, 'confirmada');
    });

    it('valida método de pago, sucursal, ítems, cantidad y costo', async () => {
        const base = {
            branchId: e.branch._id, paymentMethod: 'efectivo',
            items: [{ articleId: e.articles.coca._id, quantity: 1, unitCost: 1000 }]
        };
        const conItem = (item) => ({ ...base, items: [{ ...base.items[0], ...item }] });

        const casos = [
            { ...base, paymentMethod: 'cheque' },
            { ...base, branchId: undefined },
            { ...base, items: [] },
            conItem({ quantity: 0 }),
            conItem({ quantity: 1.5 }),
            conItem({ unitCost: -1 }),
            conItem({ unitCost: 'abc' })
        ];
        for (const datos of casos) {
            await assert.rejects(createPurchase(e.orgId, 'test', datos), { status: 400 });
        }
        assert.equal(await Purchase.countDocuments({}), 0);
    });

    it('lista las compras de la empresa, filtrando por sucursal si se pide', async () => {
        await createPurchase(e.orgId, 'test', {
            branchId: e.branch._id, paymentMethod: 'efectivo',
            items: [{ articleId: e.articles.coca._id, quantity: 1, unitCost: 1000 }]
        });
        assert.equal((await getAllPurchases(e.orgId)).length, 1);
        assert.equal((await getAllPurchases(e.orgId, { branchId: e.branch._id })).length, 1);
    });
});
