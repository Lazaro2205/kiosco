// Anulación y devolución de ventas (tarjeta 3.3):
//   - anular: solo con la caja de la venta abierta, con motivo; vuelve el
//     stock, el ingreso queda marcado y se agrega un egreso inverso;
//   - devolver: todo o parte, nunca más de lo vendido, sano vuelve al stock y
//     dañado no; sale plata con el medio de reembolso;
//   - el cierre de caja y las estadísticas descuentan las dos cosas;
//   - los accesos provisorios ventas_anular y ventas_devolver, por HTTP.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock, Branch, Sale, SaleReturn, LedgerEntry, StockMovement, User } = require('../src/models');
const { createSale, voidSale, createSaleReturn, getSaleByNumber } = require('../src/services/sale.service');
const { openCash, closeCash } = require('../src/services/cash.service');
const { createPurchase } = require('../src/services/purchase.service');
const { getSummary, getAnalytics } = require('../src/services/stats.service');
const { operatorLogin } = require('../src/services/auth.service');
const app = require('../src/app');

describe('Anulación y devolución de ventas', () => {
    let e;

    const stockDe = (articulo) =>
        BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });
    const vender = (items, paymentMethod = 'efectivo') =>
        createSale(e.orgId, e.operator, { items, paymentMethod });
    const coca = (quantity, extra = {}) => ({ articleId: e.articles.coca._id, quantity, ...extra });
    const alfajor = (quantity, extra = {}) => ({ articleId: e.articles.alfajor._id, quantity, ...extra });

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA');
    });

    describe('anulación', () => {
        let caja;
        beforeEach(async () => {
            caja = await openCash(e.orgId, e.operator, 0);
        });

        it('pide motivo', async () => {
            const venta = await vender([coca(1)]);
            for (const reason of [undefined, '', '   ']) {
                await assert.rejects(voidSale(e.orgId, e.operator, venta._id, { reason }), { status: 400 });
            }
            assert.equal((await Sale.findById(venta._id)).status, 'completada');
        });

        it('marca la venta, vuelve el stock y deja el movimiento', async () => {
            const venta = await vender([coca(2), alfajor(3)]);
            const anulada = await voidSale(e.orgId, e.operator, venta._id, { reason: 'Cobré dos veces' });

            assert.equal(anulada.status, 'anulada');
            assert.equal(anulada.voided.reason, 'Cobré dos veces');
            assert.equal(anulada.voided.by.kind, 'operator');
            assert.equal(anulada.voided.by.id, String(e.user._id));
            assert.ok(anulada.voided.at instanceof Date);

            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
            assert.equal((await stockDe(e.articles.alfajor)).quantity, 20);
            // El costo promedio queda como estaba.
            assert.equal((await stockDe(e.articles.coca)).avgCost, 1000);

            const movs = await StockMovement.find({ orgId: e.orgId, type: 'anulacion' }).sort({ quantity: 1 });
            assert.equal(movs.length, 2);
            assert.deepEqual(movs.map((m) => m.quantity), [2, 3]);
            assert.ok(movs.every((m) => String(m.saleId) === String(venta._id)));
            assert.equal(movs[0].reason, 'Cobré dos veces');
        });

        it('no borra el ingreso: lo marca y agrega un egreso inverso en la misma caja', async () => {
            const venta = await vender([coca(1)], 'mercadopago');
            await voidSale(e.orgId, e.operator, venta._id, { reason: 'Error' });

            const asientos = await LedgerEntry.find({ orgId: e.orgId, saleId: venta._id }).sort({ createdAt: 1 });
            assert.equal(asientos.length, 2);
            const [ingreso, inverso] = asientos;
            assert.equal(ingreso.source, 'venta');
            assert.equal(ingreso.voided, true);
            assert.equal(inverso.source, 'anulacion');
            assert.equal(inverso.type, 'egreso');
            assert.equal(inverso.amount, 1800);
            assert.equal(inverso.paymentMethod, 'mercadopago');
            assert.equal(String(inverso.cashSessionId), String(caja._id));
        });

        it('no se anula dos veces', async () => {
            const venta = await vender([coca(1)]);
            await voidSale(e.orgId, e.operator, venta._id, { reason: 'Error' });
            await assert.rejects(
                voidSale(e.orgId, e.operator, venta._id, { reason: 'Otra vez' }),
                { status: 409, code: 'SALE_ALREADY_VOIDED' }
            );
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
            assert.equal(await LedgerEntry.countDocuments({ orgId: e.orgId, source: 'anulacion' }), 1);
        });

        it('con la caja de la venta cerrada no se anula: es una devolución', async () => {
            const venta = await vender([coca(1)]);
            await closeCash(e.orgId, e.operator, { closingAmount: 1800 });
            await openCash(e.orgId, e.operator, 0);   // otro turno
            await assert.rejects(
                voidSale(e.orgId, e.operator, venta._id, { reason: 'Error' }),
                { status: 409, code: 'CASH_CLOSED' }
            );
            assert.equal((await Sale.findById(venta._id)).status, 'completada');
            assert.equal((await stockDe(e.articles.coca)).quantity, 9);
        });

        it('una venta con devoluciones no se anula', async () => {
            const venta = await vender([coca(2)]);
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] });
            await assert.rejects(
                voidSale(e.orgId, e.operator, venta._id, { reason: 'Error' }),
                { status: 409, code: 'SALE_HAS_RETURNS' }
            );
        });

        it('solo ventas de la sucursal del operario (y nunca de otra empresa)', async () => {
            const venta = await vender([coca(1)]);
            const otraSucursal = await Branch.create({ orgId: e.orgId, name: 'Sucursal Norte' });
            const operarioNorte = { branchId: otraSucursal._id, userId: e.user._id };
            await assert.rejects(voidSale(e.orgId, operarioNorte, venta._id, { reason: 'x' }), { status: 404 });

            const B = await crearEmpresa('EMPB', { usuario: 'pedro' });
            await assert.rejects(voidSale(B.orgId, B.operator, venta._id, { reason: 'x' }), { status: 404 });
            // Un id que no es un ObjectId tampoco rompe: 404.
            await assert.rejects(voidSale(e.orgId, e.operator, 'no-es-un-id', { reason: 'x' }), { status: 404 });
            assert.equal((await Sale.findById(venta._id)).status, 'completada');
        });

        it('el cierre de caja no cuenta la venta anulada', async () => {
            const v1 = await vender([coca(1)]);
            await vender([alfajor(1)]);
            await voidSale(e.orgId, e.operator, v1._id, { reason: 'Error' });
            const cerrada = await closeCash(e.orgId, e.operator, { closingAmount: 800 });
            assert.equal(cerrada.expectedAmount, 800);
            assert.equal(cerrada.difference, 0);
        });
    });

    describe('devolución', () => {
        let caja;
        beforeEach(async () => {
            caja = await openCash(e.orgId, e.operator, 0);
        });

        it('devuelve una parte: vuelve el stock y sale la plata', async () => {
            const venta = await vender([coca(3), alfajor(2)]);
            const dev = await createSaleReturn(e.orgId, e.operator, venta._id, {
                items: [coca(2)], reason: 'No le gustó'
            });

            assert.equal(dev.number, 1);
            assert.equal(dev.saleNumber, venta.number);
            assert.equal(dev.total, 3600);
            assert.equal(dev.refundMethod, 'efectivo');
            assert.equal(String(dev.cashSessionId), String(caja._id));
            assert.deepEqual(dev.items.map((i) => [i.quantity, i.unitPrice, i.restocked]), [[2, 1800, true]]);

            assert.equal((await stockDe(e.articles.coca)).quantity, 9);
            const mov = await StockMovement.findOne({ orgId: e.orgId, type: 'devolucion' });
            assert.equal(mov.quantity, 2);
            assert.equal(String(mov.saleReturnId), String(dev._id));
            assert.equal(String(mov.saleId), String(venta._id));

            const asiento = await LedgerEntry.findOne({ orgId: e.orgId, source: 'devolucion' });
            assert.equal(asiento.type, 'egreso');
            assert.equal(asiento.amount, 3600);
            assert.equal(asiento.paymentMethod, 'efectivo');
            assert.equal(String(asiento.saleReturnId), String(dev._id));
            assert.equal(String(asiento.cashSessionId), String(caja._id));

            const guardada = await Sale.findById(venta._id);
            assert.equal(guardada.status, 'completada');
            assert.deepEqual(guardada.items.map((i) => i.returnedQty), [2, 0]);
        });

        it('nunca más de lo vendido, sumando lo que ya se devolvió', async () => {
            const venta = await vender([coca(2)]);
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] });
            await assert.rejects(
                createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(2)] }),
                (err) => {
                    assert.equal(err.status, 400);
                    assert.equal(err.code, 'RETURN_EXCEEDS_SALE');
                    assert.equal(err.details.available, 1);
                    assert.equal(err.details.requested, 2);
                    return true;
                }
            );
            // Sano y dañado del mismo artículo se suman para el tope.
            await assert.rejects(
                createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1), coca(1, { damaged: true })] }),
                { status: 400, code: 'RETURN_EXCEEDS_SALE' }
            );
            // El rechazo no deja nada a medias.
            assert.equal(await SaleReturn.countDocuments({ orgId: e.orgId }), 1);
            assert.equal((await stockDe(e.articles.coca)).quantity, 9);
            assert.equal((await Sale.findById(venta._id)).items[0].returnedQty, 1);

            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] });
            assert.equal((await Sale.findById(venta._id)).items[0].returnedQty, 2);
        });

        it('lo dañado no vuelve al stock y queda como pérdida al costo', async () => {
            const venta = await vender([coca(2)]);
            const dev = await createSaleReturn(e.orgId, e.operator, venta._id, {
                items: [coca(1, { damaged: true }), coca(1)]
            });

            assert.equal(dev.total, 3600);   // al cliente se le devuelve todo
            const danado = dev.items.find((i) => !i.restocked);
            assert.equal(danado.quantity, 1);
            assert.equal(danado.costAtSale, 1000);
            assert.equal((await stockDe(e.articles.coca)).quantity, 9);   // volvió solo el sano
            assert.equal(await StockMovement.countDocuments({ orgId: e.orgId, type: 'devolucion' }), 1);

            const item = (await Sale.findById(venta._id)).items[0];
            assert.equal(item.returnedQty, 2);
            assert.equal(item.returnedDamagedQty, 1);
        });

        it('reembolsa por defecto con el medio de la venta, y se puede cambiar', async () => {
            const venta = await vender([coca(2)], 'tarjeta');
            const d1 = await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] });
            assert.equal(d1.refundMethod, 'tarjeta');
            const d2 = await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)], refundMethod: 'efectivo' });
            assert.equal(d2.refundMethod, 'efectivo');
            assert.equal(d2.number, 2);

            const otra = await vender([coca(1)]);
            await assert.rejects(
                createSaleReturn(e.orgId, e.operator, otra._id, { items: [coca(1)], refundMethod: 'cheque' }),
                { status: 400 }
            );
        });

        it('en efectivo necesita caja abierta; por otro medio no', async () => {
            const venta = await vender([coca(2)]);
            await closeCash(e.orgId, e.operator, { closingAmount: 3600 });

            await assert.rejects(
                createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] }),
                { status: 409, code: 'NO_OPEN_CASH' }
            );
            const dev = await createSaleReturn(e.orgId, e.operator, venta._id, {
                items: [coca(1)], refundMethod: 'transferencia'
            });
            assert.equal(dev.cashSessionId, undefined);
            const asiento = await LedgerEntry.findOne({ orgId: e.orgId, source: 'devolucion' });
            assert.equal(asiento.cashSessionId, undefined);
        });

        it('una venta anulada no se devuelve', async () => {
            const venta = await vender([coca(1)]);
            await voidSale(e.orgId, e.operator, venta._id, { reason: 'Error' });
            await assert.rejects(
                createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] }),
                { status: 409, code: 'SALE_VOIDED' }
            );
        });

        it('valida los ítems', async () => {
            const venta = await vender([coca(1)]);
            const casos = [
                {},
                { items: [] },
                { items: [alfajor(1)] },                    // no está en la venta
                { items: [coca(0)] },
                { items: [coca(1.5)] },
                { items: [{ articleId: 'no-es-un-id', quantity: 1 }] }
            ];
            for (const datos of casos) {
                await assert.rejects(createSaleReturn(e.orgId, e.operator, venta._id, datos), { status: 400 }, JSON.stringify(datos));
            }
            assert.equal(await SaleReturn.countDocuments({ orgId: e.orgId }), 0);
        });

        it('reparte entre las líneas si el artículo se vendió en dos', async () => {
            const venta = await vender([coca(1), coca(2)]);
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(2)] });
            const items = (await Sale.findById(venta._id)).items;
            assert.deepEqual(items.map((i) => i.returnedQty), [1, 1]);
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] });
            assert.deepEqual((await Sale.findById(venta._id)).items.map((i) => i.returnedQty), [1, 2]);
            assert.equal((await stockDe(e.articles.coca)).quantity, 10);
        });

        it('vuelve al costo de la venta: el promedio se mueve como corresponde', async () => {
            const venta = await vender([coca(4)]);              // 6 quedan a $1000
            await createPurchase(e.orgId, 'test', {
                branchId: e.branch._id, supplierId: e.supplier._id, paymentMethod: 'efectivo',
                items: [{ articleId: e.articles.coca._id, quantity: 6, unitCost: 1400 }]
            });                                                  // 12 a $1200
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(4)] });
            const stock = await stockDe(e.articles.coca);
            assert.equal(stock.quantity, 16);
            assert.equal(stock.avgCost, 1150);                   // (12*1200 + 4*1000) / 16
        });

        it('solo ventas de la sucursal del operario (y nunca de otra empresa)', async () => {
            const venta = await vender([coca(1)]);
            const B = await crearEmpresa('EMPB', { usuario: 'pedro' });
            await openCash(B.orgId, B.operator, 0);
            await assert.rejects(
                createSaleReturn(B.orgId, B.operator, venta._id, { items: [coca(1)] }),
                { status: 404 }
            );
            await assert.rejects(getSaleByNumber(B.orgId, B.operator, venta.number), { status: 404 });
            assert.equal(await SaleReturn.countDocuments({}), 0);
        });

        it('se busca por número, con sus devoluciones', async () => {
            const venta = await vender([coca(2)]);
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)] });
            const { sale, returns } = await getSaleByNumber(e.orgId, e.operator, String(venta.number));
            assert.equal(String(sale._id), String(venta._id));
            assert.equal(returns.length, 1);
            await assert.rejects(getSaleByNumber(e.orgId, e.operator, 'abc'), { status: 400 });
            await assert.rejects(getSaleByNumber(e.orgId, e.operator, 999), { status: 404 });
        });

        it('el cierre descuenta las devoluciones en efectivo de la caja donde se hicieron', async () => {
            const venta = await vender([coca(2)], 'tarjeta');
            const v2 = await vender([alfajor(1)]);              // $800 en efectivo
            await createSaleReturn(e.orgId, e.operator, venta._id, { items: [coca(1)], refundMethod: 'efectivo' });
            await createSaleReturn(e.orgId, e.operator, v2._id, { items: [alfajor(1)], refundMethod: 'mercadopago' });
            const cerrada = await closeCash(e.orgId, e.operator, { closingAmount: -1000 });
            // 0 de apertura + 800 de ventas en efectivo − 1800 devueltos en efectivo.
            assert.equal(cerrada.expectedAmount, -1000);
            assert.equal(cerrada.difference, 0);
        });
    });

    describe('estadísticas', () => {
        beforeEach(async () => {
            await openCash(e.orgId, e.operator, 0);
        });

        it('la venta anulada no cuenta: ni ingreso, ni ticket, ni costo', async () => {
            const antes = await getSummary(e.orgId);
            const v1 = await vender([coca(1)]);
            await vender([alfajor(2)]);
            await voidSale(e.orgId, e.operator, v1._id, { reason: 'Error' });

            const r = await getSummary(e.orgId);
            assert.equal(r.ingresos, antes.ingresos + 1600);
            assert.equal(r.egresos, antes.egresos);
            assert.equal(r.ventas.facturado, 1600);
            assert.equal(r.ventas.costoMercaderia, 800);
            assert.equal(r.ventas.cantidadTickets, 1);
            assert.equal(r.ventas.unidades, 2);

            const a = await getAnalytics(e.orgId);
            assert.deepEqual(a.topArticles.map((t) => t.name), [`Alfajor EMPA`]);
            assert.ok(!a.expenseBreakdown.some((x) => x.source === 'anulacion'));
        });

        it('descuenta lo devuelto y cuenta lo dañado como pérdida', async () => {
            const antes = await getSummary(e.orgId);
            const venta = await vender([coca(3)]);               // $5400, costo $3000
            await createSaleReturn(e.orgId, e.operator, venta._id, {
                items: [coca(1), coca(1, { damaged: true })]
            });

            const r = await getSummary(e.orgId);
            assert.equal(r.ventas.facturado, 1800);              // se quedó con 1
            assert.equal(r.ventas.unidades, 1);
            assert.equal(r.ventas.devuelto, 3600);
            assert.equal(r.ventas.perdidaDanados, 1000);
            assert.equal(r.ventas.costoMercaderia, 2000);        // el que se llevó + el dañado
            assert.equal(r.ventas.margenBruto, -200);
            assert.equal(r.ventas.cantidadTickets, 1);
            // La plata devuelta es un egreso.
            assert.equal(r.egresos, antes.egresos + 3600);
            assert.equal(r.ingresos, antes.ingresos + 5400);
        });
    });

    describe('por HTTP, con los accesos provisorios', () => {
        let server, base;

        const pedir = async (metodo, ruta, { token, body } = {}) => {
            const res = await fetch(base + ruta, {
                method: metodo,
                headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
                body: body ? JSON.stringify(body) : undefined
            });
            return { status: res.status, body: await res.json().catch(() => null) };
        };
        const tokenDe = async (username, permissions) => {
            await User.create({
                orgId: e.orgId, username, name: username, permissions,
                passwordHash: await bcrypt.hash('1234', 4), branchIds: [e.branch._id]
            });
            return (await operatorLogin({ orgCode: 'EMPA', username, password: '1234' })).token;
        };

        before(() => {
            server = app.listen(0);
            base = `http://127.0.0.1:${server.address().port}`;
        });
        after(async () => {
            server.closeAllConnections?.();
            await new Promise((resolve) => server.close(resolve));
        });

        it('anular pide ventas_anular y devolver pide ventas_devolver', async () => {
            await openCash(e.orgId, e.operator, 0);
            const venta = await vender([coca(2)]);
            const sinNada = await tokenDe('sinnada', []);
            const anula = await tokenDe('anula', ['ventas_anular']);
            const devuelve = await tokenDe('devuelve', ['ventas_devolver']);
            const devolucion = { items: [{ articleId: String(e.articles.coca._id), quantity: 1 }] };

            // Buscar el ticket por número no pide acceso extra.
            const buscada = await pedir('GET', `/api/pos/sales/number/${venta.number}`, { token: sinNada });
            assert.equal(buscada.status, 200);
            assert.equal(buscada.body.data.sale.number, venta.number);

            assert.equal((await pedir('POST', `/api/pos/sales/${venta._id}/returns`, { token: sinNada, body: devolucion })).status, 403);
            assert.equal((await pedir('POST', `/api/pos/sales/${venta._id}/returns`, { token: anula, body: devolucion })).status, 403);
            const dev = await pedir('POST', `/api/pos/sales/${venta._id}/returns`, { token: devuelve, body: devolucion });
            assert.equal(dev.status, 201);
            assert.equal(dev.body.data.total, 1800);

            const otra = await vender([alfajor(1)]);
            assert.equal((await pedir('POST', `/api/pos/sales/${otra._id}/void`, { token: devuelve, body: { reason: 'x' } })).status, 403);
            const sinMotivo = await pedir('POST', `/api/pos/sales/${otra._id}/void`, { token: anula, body: {} });
            assert.equal(sinMotivo.status, 400);
            const ok = await pedir('POST', `/api/pos/sales/${otra._id}/void`, { token: anula, body: { reason: 'Error de carga' } });
            assert.equal(ok.status, 200);
            assert.equal(ok.body.data.status, 'anulada');

            // Los errores con código llegan al front con su código.
            const otraVez = await pedir('POST', `/api/pos/sales/${otra._id}/void`, { token: anula, body: { reason: 'x' } });
            assert.equal(otraVez.status, 409);
            assert.equal(otraVez.body.code, 'SALE_ALREADY_VOIDED');
            const demasiado = await pedir('POST', `/api/pos/sales/${venta._id}/returns`, {
                token: devuelve, body: { items: [{ articleId: String(e.articles.coca._id), quantity: 5 }] }
            });
            assert.equal(demasiado.status, 400);
            assert.equal(demasiado.body.code, 'RETURN_EXCEEDS_SALE');
            assert.equal(demasiado.body.details.available, 1);
        });
    });
});
