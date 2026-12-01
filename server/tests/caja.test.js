const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Branch, LedgerEntry } = require('../src/models');
const { openCash, closeCash, getOpenCash, getLastClosedCash } = require('../src/services/cash.service');
const { createSale } = require('../src/services/sale.service');

describe('Caja', () => {
    let e;

    const vender = (articulo, quantity, paymentMethod) =>
        createSale(e.orgId, e.operator, { items: [{ articleId: articulo._id, quantity }], paymentMethod });
    const asientosDeCierre = () => LedgerEntry.find({ orgId: e.orgId, source: 'cierre_caja' });

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA');
    });

    it('abre la caja con el monto inicial', async () => {
        const caja = await openCash(e.orgId, e.operator, 5000);
        assert.equal(caja.status, 'open');
        assert.equal(caja.openingAmount, 5000);
        assert.equal(String((await getOpenCash(e.orgId, e.branch._id))._id), String(caja._id));
    });

    it('no deja abrir dos cajas en la misma sucursal', async () => {
        await openCash(e.orgId, e.operator, 0);
        await assert.rejects(openCash(e.orgId, e.operator, 0), { status: 409, code: 'CASH_ALREADY_OPEN' });
    });

    it('otra sucursal de la misma empresa sí puede abrir la suya', async () => {
        await openCash(e.orgId, e.operator, 0);
        const norte = await Branch.create({ orgId: e.orgId, name: 'Sucursal Norte' });
        const caja = await openCash(e.orgId, { branchId: norte._id, userId: e.user._id }, 0);
        assert.equal(caja.status, 'open');
    });

    it('al cerrar espera apertura + ventas en efectivo (no las de otros medios)', async () => {
        await openCash(e.orgId, e.operator, 5000);
        await vender(e.articles.coca, 2, 'efectivo');          // 3600
        await vender(e.articles.alfajor, 1, 'transferencia');  // 800, no entra al cajón

        const caja = await closeCash(e.orgId, e.operator, { closingAmount: 8600 });
        assert.equal(caja.status, 'closed');
        assert.equal(caja.expectedAmount, 8600);
        assert.equal(caja.difference, 0);
        assert.equal((await asientosDeCierre()).length, 0);
    });

    it('si falta plata asienta el faltante como egreso', async () => {
        const abierta = await openCash(e.orgId, e.operator, 1000);
        await vender(e.articles.coca, 1, 'efectivo');          // esperado 2800

        const caja = await closeCash(e.orgId, e.operator, { closingAmount: 2500 });
        assert.equal(caja.difference, -300);
        const [asiento] = await asientosDeCierre();
        assert.equal(asiento.type, 'egreso');
        assert.equal(asiento.amount, 300);
        assert.equal(String(asiento.cashSessionId), String(abierta._id));
    });

    it('si sobra plata asienta el sobrante como ingreso', async () => {
        await openCash(e.orgId, e.operator, 1000);
        const caja = await closeCash(e.orgId, e.operator, { closingAmount: 1150 });
        assert.equal(caja.difference, 150);
        const [asiento] = await asientosDeCierre();
        assert.equal(asiento.type, 'ingreso');
        assert.equal(asiento.amount, 150);
    });

    it('no cierra si no hay caja abierta o si falta el monto contado', async () => {
        await assert.rejects(closeCash(e.orgId, e.operator, { closingAmount: 0 }), { status: 409, code: 'NO_OPEN_CASH' });
        await openCash(e.orgId, e.operator, 0);
        await assert.rejects(closeCash(e.orgId, e.operator, {}), { status: 400 });
    });

    it('después de cerrar se puede abrir una caja nueva', async () => {
        await openCash(e.orgId, e.operator, 0);
        const cerrada = await closeCash(e.orgId, e.operator, { closingAmount: 0 });
        const nueva = await openCash(e.orgId, e.operator, 0);
        assert.notEqual(String(nueva._id), String(cerrada._id));
        assert.equal(String((await getLastClosedCash(e.orgId, e.branch._id))._id), String(cerrada._id));
    });
});
