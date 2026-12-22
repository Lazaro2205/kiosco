// Lotes y vencimientos (tarjeta 4.1):
//   - la compra arma los lotes (vencimiento obligatorio, código opcional);
//   - los lotes nunca suman más que el stock: la diferencia es "sin lote";
//   - la venta descuenta primero lo sin lote, después del que vence antes,
//     los vencidos al final, y anota de qué lotes salió;
//   - anulación y devolución vuelven al mismo lote;
//   - ingreso rápido, ingreso manual, ajustes y bajas mueven los lotes;
//   - baja por vencimiento, lista de lo que vence (planes pagos) y días de aviso.
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { BranchStock, StockLot, StockMovement, Sale, Branch, User, Account } = require('../src/models');
const {
    quickEntry, setStockManual, incrementStockManual, expireLot, getExpiring
} = require('../src/services/stock.service');
const { getLots } = require('../src/services/lot.service');
const { createPurchase, confirmPurchase } = require('../src/services/purchase.service');
const { createSale, voidSale, createSaleReturn } = require('../src/services/sale.service');
const { openCash } = require('../src/services/cash.service');
const { updateSettings, getSettings } = require('../src/services/organization.service');
const { operatorLogin } = require('../src/services/auth.service');
const app = require('../src/app');

const DUENO = { kind: 'owner', id: 'owner_EMPA', name: 'owner_empa@test.local' };

/** Fecha "AAAA-MM-DD" de dentro de n días, en hora de Argentina. */
const enDias = (n) => new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(new Date(Date.now() + n * 24 * 60 * 60 * 1000));

describe('Lotes y vencimientos', () => {
    let e;

    const yogur = () => e.articles.yogur;
    const stockDe = (articulo) =>
        BranchStock.findOne({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });
    const lotesDe = (articulo) =>
        StockLot.find({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id }).sort({ expiresAt: 1 });
    const cantidades = async (articulo) => (await lotesDe(articulo)).map((l) => l.quantity);
    const comprar = (items, extra = {}) => createPurchase(e.orgId, DUENO, {
        branchId: e.branch._id, paymentMethod: 'efectivo', items, ...extra
    });
    const comprarYogur = (quantity, fechaVencimiento, extra = {}) =>
        comprar([{ articleId: yogur()._id, quantity, unitCost: 1500, fechaVencimiento, ...extra }]);
    const vender = (articulo, quantity) => createSale(e.orgId, { ...e.operator, name: 'Juan' }, {
        items: [{ articleId: articulo._id, quantity }], paymentMethod: 'efectivo'
    });
    /** Deja stock sin lote del yogur (como si hubiera estado antes de la 4.1). */
    const sinLote = (n) => incrementStockManual(e.orgId, {
        branchId: e.branch._id, articleId: yogur()._id, quantity: n, unitCost: 1500, by: DUENO
    });
    /** La regla de oro: los lotes nunca suman más que el stock. */
    const chequearRegla = async (articulo) => {
        const stock = await stockDe(articulo);
        const enLotes = (await cantidades(articulo)).reduce((t, q) => t + q, 0);
        assert.ok(enLotes <= stock.quantity, `los lotes suman ${enLotes} y el stock es ${stock.quantity}`);
        const movs = await StockMovement.find({ orgId: e.orgId, branchId: e.branch._id, articleId: articulo._id });
        assert.equal(movs.reduce((t, m) => t + m.quantity, 0), stock.quantity, 'los movimientos tienen que dar el stock');
    };

    before(conectar);
    after(desconectar);
    beforeEach(async () => {
        await limpiar();
        e = await crearEmpresa('EMPA', { conStock: false });
        await openCash(e.orgId, e.operator, 0);
    });

    describe('compra', () => {
        it('crea un lote por vencimiento y código; el movimiento lo referencia', async () => {
            const compra = await comprarYogur(6, '2030-06-15', { lote: 'L-1' });
            const [lote] = await lotesDe(yogur());
            assert.equal(lote.quantity, 6);
            assert.equal(lote.code, 'L-1');
            assert.equal(lote.unitCost, 1500);
            assert.equal(String(lote.purchaseId), String(compra._id));
            // Vence el 15 en Argentina: 00:00 de Argentina = 03:00 UTC.
            assert.equal(lote.expiresAt.toISOString(), '2030-06-15T03:00:00.000Z');
            const mov = await StockMovement.findOne({ orgId: e.orgId, type: 'compra' });
            assert.equal(String(mov.lotId), String(lote._id));
        });

        it('mismo vencimiento y código suma al lote; otro vencimiento u otro código, lote nuevo', async () => {
            await comprarYogur(6, '2030-06-15', { lote: 'L-1' });
            await comprarYogur(4, '2030-06-15', { lote: 'L-1' });
            await comprarYogur(3, '2030-06-15');            // sin código
            await comprarYogur(2, '2030-07-01', { lote: 'L-1' });
            const lotes = (await lotesDe(yogur())).map((l) => [l.expiresAt.toISOString().slice(0, 10), l.code, l.quantity]);
            lotes.sort((a, b) => a[0].localeCompare(b[0]) || String(a[1]).localeCompare(String(b[1])));
            assert.deepEqual(lotes, [
                ['2030-06-15', 'L-1', 10],
                ['2030-06-15', null, 3],
                ['2030-07-01', 'L-1', 2]
            ]);
            await chequearRegla(yogur());
        });

        it('en un rubro sin vencimiento no crea lotes aunque venga la fecha', async () => {
            await comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000, fechaVencimiento: '2030-06-15' }]);
            assert.equal(await StockLot.countDocuments({ orgId: e.orgId }), 0);
        });

        it('una compra en revisión crea el lote recién al confirmarse', async () => {
            // review va en la compra, no en el renglón.
            const compra = await comprar(
                [{ articleId: yogur()._id, quantity: 6, unitCost: 1500, fechaVencimiento: '2030-06-15' }],
                { review: { reason: 'Precio dudoso' } }
            );
            assert.equal(compra.status, 'en_revision');
            assert.equal(await StockLot.countDocuments({ orgId: e.orgId }), 0);
            await confirmPurchase(e.orgId, DUENO, compra._id, { note: 'Precio confirmado' });
            assert.deepEqual(await cantidades(yogur()), [6]);
            await chequearRegla(yogur());
        });
    });

    describe('venta', () => {
        it('descuenta primero lo sin lote y después del que vence antes, y lo anota en la venta', async () => {
            await sinLote(2);
            await comprarYogur(4, enDias(20), { lote: 'B' });
            await comprarYogur(4, enDias(5), { lote: 'A' });

            const venta = await vender(yogur(), 5);
            const [item] = venta.items;
            assert.equal(item.lots.length, 1);
            assert.equal(item.lots[0].quantity, 3);
            const [loteA, loteB] = await lotesDe(yogur());
            assert.equal(String(item.lots[0].lotId), String(loteA._id));
            assert.equal(loteA.quantity, 1);
            assert.equal(loteB.quantity, 4);
            assert.equal(item.expiredLot, undefined);
            assert.deepEqual(venta.expiredLotWarnings, []);
            await chequearRegla(yogur());
        });

        it('los lotes vencidos van al final; si se tocan, la venta queda marcada y avisa', async () => {
            await comprarYogur(2, enDias(-1), { lote: 'VIEJO' });
            await comprarYogur(3, enDias(10), { lote: 'NUEVO' });

            const venta = await vender(yogur(), 4);
            const [item] = venta.items;
            assert.equal(item.expiredLot, true);
            // Primero los 3 sin vencer, después 1 del vencido.
            assert.deepEqual(item.lots.map((l) => l.quantity), [3, 1]);
            assert.deepEqual(venta.expiredLotWarnings.map((w) => [w.name, w.quantity]), [['Yogur EMPA', 1]]);
            assert.deepEqual(await cantidades(yogur()), [1, 0]);
            const guardada = await Sale.findById(venta._id);
            assert.equal(guardada.items[0].expiredLot, true);
        });

        it('en el plan gratis la venta queda marcada pero no avisa', async () => {
            await Account.updateOne({ clerkUserId: 'owner_EMPA' }, { plan: 'gratuito' });
            await comprarYogur(2, enDias(-1));
            const venta = await vender(yogur(), 1);
            assert.equal(venta.items[0].expiredLot, true);
            assert.deepEqual(venta.expiredLotWarnings, []);
        });

        it('un artículo sin lotes vende igual que antes', async () => {
            await comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000 }]);
            const venta = await vender(e.articles.coca, 2);
            assert.equal(venta.items[0].lots, undefined);
            assert.equal(venta.items[0].expiredLot, undefined);
        });
    });

    describe('anulación y devolución', () => {
        it('la anulación devuelve cada unidad a su lote', async () => {
            await sinLote(2);
            await comprarYogur(4, enDias(5), { lote: 'A' });
            await comprarYogur(4, enDias(20), { lote: 'B' });
            const venta = await vender(yogur(), 7);          // 2 sin lote + 4 de A + 1 de B
            assert.deepEqual(await cantidades(yogur()), [0, 3]);

            await voidSale(e.orgId, { ...e.operator, name: 'Juan' }, venta._id, { reason: 'Error de carga' });
            assert.deepEqual(await cantidades(yogur()), [4, 4]);
            assert.equal((await stockDe(yogur())).quantity, 10);
            await chequearRegla(yogur());
        });

        it('la devolución vuelve primero al último lote del que salió, y lo que sobra queda sin lote', async () => {
            await sinLote(2);
            await comprarYogur(4, enDias(5), { lote: 'A' });
            const venta = await vender(yogur(), 5);          // 2 sin lote + 3 de A
            assert.deepEqual(await cantidades(yogur()), [1]);

            const op = { ...e.operator, name: 'Juan' };
            await createSaleReturn(e.orgId, op, venta._id, { items: [{ articleId: yogur()._id, quantity: 2 }] });
            assert.deepEqual(await cantidades(yogur()), [3]);  // las 2 volvieron al lote A

            await createSaleReturn(e.orgId, op, venta._id, { items: [{ articleId: yogur()._id, quantity: 3 }] });
            // 1 más al lote A (de A salieron 3) y 2 sin lote.
            assert.deepEqual(await cantidades(yogur()), [4]);
            assert.equal((await stockDe(yogur())).quantity, 6);
            const guardada = await Sale.findById(venta._id);
            assert.equal(guardada.items[0].lots[0].returnedQty, 3);
            await chequearRegla(yogur());
        });

        it('lo dañado no vuelve al lote, pero cuenta como devuelto de ese lote', async () => {
            await comprarYogur(4, enDias(5), { lote: 'A' });
            const venta = await vender(yogur(), 3);
            const op = { ...e.operator, name: 'Juan' };
            await createSaleReturn(e.orgId, op, venta._id, { items: [{ articleId: yogur()._id, quantity: 2, damaged: true }] });
            assert.deepEqual(await cantidades(yogur()), [1]);
            await createSaleReturn(e.orgId, op, venta._id, { items: [{ articleId: yogur()._id, quantity: 1 }] });
            assert.deepEqual(await cantidades(yogur()), [2]);
            const guardada = await Sale.findById(venta._id);
            assert.equal(guardada.items[0].lots[0].returnedQty, 3);
            await chequearRegla(yogur());
        });
    });

    describe('ingresos, ajustes y bajas', () => {
        it('ingreso rápido con fecha va a su lote; sin fecha queda sin lote', async () => {
            const op = { kind: 'operator', id: String(e.user._id), name: 'Juan' };
            await quickEntry(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 3, expiresAt: enDias(8), lotCode: 'QE', by: op });
            await quickEntry(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 2, by: op });
            const [{ stock, sinLote: libre, lots }] = await getLots(e.orgId, { branchId: e.branch._id, articleId: yogur()._id });
            assert.equal(stock, 5);
            assert.equal(libre, 2);
            assert.deepEqual(lots.map((l) => [l.code, l.quantity]), [['QE', 3]]);
            await assert.rejects(
                quickEntry(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 1, expiresAt: 'mañana', by: op }),
                { status: 400 }
            );
        });

        it('la compra que cubre un ingreso rápido sin fecha pone en su lote solo lo que queda', async () => {
            const op = { kind: 'operator', id: String(e.user._id), name: 'Juan' };
            const { movement } = await quickEntry(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 6, by: op });
            await vender(yogur(), 4);                         // salen de lo sin lote
            await comprar([{
                articleId: yogur()._id, quantity: 6, unitCost: 1500,
                fechaVencimiento: enDias(15), quickEntryIds: [movement._id]
            }]);
            assert.equal((await stockDe(yogur())).quantity, 2);
            assert.deepEqual(await cantidades(yogur()), [2]);
            await chequearRegla(yogur());
        });

        it('ingreso manual con fecha va a su lote', async () => {
            await incrementStockManual(e.orgId, {
                branchId: e.branch._id, articleId: yogur()._id, quantity: 4, unitCost: 1500,
                expiresAt: enDias(9), lotCode: 'M-1', by: DUENO
            });
            assert.deepEqual((await lotesDe(yogur())).map((l) => [l.code, l.quantity]), [['M-1', 4]]);
        });

        it('un ajuste para abajo descuenta en el orden de la venta; para arriba queda sin lote', async () => {
            await sinLote(2);
            await comprarYogur(4, enDias(5), { lote: 'A' });
            await comprarYogur(4, enDias(20), { lote: 'B' });
            await setStockManual(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 5, reason: 'Conteo', by: DUENO });
            assert.deepEqual(await cantidades(yogur()), [1, 4]);
            await setStockManual(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 8, reason: 'Conteo', by: DUENO });
            assert.deepEqual(await cantidades(yogur()), [1, 4]);
            const [{ sinLote: libre }] = await getLots(e.orgId, { branchId: e.branch._id, articleId: yogur()._id });
            assert.equal(libre, 3);
            await chequearRegla(yogur());
        });

        it('una baja puede elegir el lote; si no alcanza o el lote es de otro artículo, no baja nada', async () => {
            await comprarYogur(4, enDias(5), { lote: 'A' });
            await comprarYogur(4, enDias(20), { lote: 'B' });
            const [, loteB] = await lotesDe(yogur());
            const baja = (extra) => incrementStockManual(e.orgId, {
                branchId: e.branch._id, articleId: yogur()._id, quantity: -1, reason: 'Roto', by: DUENO, ...extra
            });
            await baja({ lotId: loteB._id });
            assert.deepEqual(await cantidades(yogur()), [4, 3]);
            const mov = await StockMovement.findOne({ orgId: e.orgId, type: 'baja' });
            assert.equal(String(mov.lotId), String(loteB._id));

            await assert.rejects(baja({ lotId: loteB._id, quantity: -5 }), { status: 409, code: 'LOT_INSUFFICIENT' });
            await comprar([{ articleId: e.articles.coca._id, quantity: 5, unitCost: 1000 }]);
            await assert.rejects(
                incrementStockManual(e.orgId, { branchId: e.branch._id, articleId: e.articles.coca._id, quantity: -1, lotId: loteB._id, by: DUENO }),
                { status: 404, code: 'LOT_NOT_FOUND' }
            );
            assert.equal((await stockDe(yogur())).quantity, 7);
            assert.equal((await stockDe(e.articles.coca)).quantity, 5);
            await chequearRegla(yogur());
        });
    });

    describe('baja por vencimiento', () => {
        it('da de baja todo el lote como pérdida al costo promedio', async () => {
            await comprarYogur(3, enDias(-2), { lote: 'V' });
            await comprarYogur(5, enDias(30), { lote: 'N' });
            const [vencido] = await lotesDe(yogur());
            const { lot, stock, movement } = await expireLot(e.orgId, { lotId: vencido._id, by: DUENO });
            assert.equal(lot.quantity, 0);
            assert.equal(stock.quantity, 5);
            assert.equal(movement.type, 'vencimiento');
            assert.equal(movement.quantity, -3);
            assert.equal(movement.unitCost, 1500);
            assert.equal(String(movement.lotId), String(vencido._id));
            assert.match(movement.reason, /^Vencido el \d{2}\/\d{2}\/\d{4}$/);
            await chequearRegla(yogur());
        });

        it('se puede dar de baja una parte, con motivo; no más de lo que tiene', async () => {
            await comprarYogur(4, enDias(1), { lote: 'A' });
            const [lote] = await lotesDe(yogur());
            const r = await expireLot(e.orgId, { lotId: lote._id, quantity: 1, reason: 'Envase hinchado', by: DUENO });
            assert.equal(r.lot.quantity, 3);
            assert.equal(r.movement.reason, 'Envase hinchado');
            await assert.rejects(expireLot(e.orgId, { lotId: lote._id, quantity: 4, by: DUENO }), { status: 409 });
            await assert.rejects(expireLot(e.orgId, { lotId: lote._id, quantity: 0, by: DUENO }), { status: 400 });
            await assert.rejects(expireLot(e.orgId, { lotId: 'no-es-un-id', by: DUENO }), { status: 404 });
            assert.equal((await stockDe(yogur())).quantity, 3);
        });

        it('otra empresa u otra sucursal no pueden tocar el lote', async () => {
            await comprarYogur(4, enDias(1), { lote: 'A' });
            const [lote] = await lotesDe(yogur());
            const B = await crearEmpresa('EMPB', { usuario: 'pedro', conStock: false });
            await assert.rejects(expireLot(B.orgId, { lotId: lote._id, by: DUENO }), { status: 404 });
            const otra = await Branch.create({ orgId: e.orgId, name: 'Sucursal Norte' });
            await assert.rejects(expireLot(e.orgId, { lotId: lote._id, branchId: otra._id, by: DUENO }), { status: 404 });
            assert.deepEqual(await getLots(B.orgId, { branchId: e.branch._id }), []);
            assert.deepEqual(await cantidades(yogur()), [4]);
        });
    });

    describe('lista de lo que vence y días de aviso', () => {
        it('trae lo que vence dentro de los días de la empresa y lo vencido, ordenado', async () => {
            await comprarYogur(1, enDias(-3), { lote: 'VENCIDO' });
            await comprarYogur(2, enDias(0), { lote: 'HOY' });
            await comprarYogur(3, enDias(7), { lote: 'SEMANA' });
            await comprarYogur(4, enDias(8), { lote: 'LEJOS' });

            const r = await getExpiring(e.orgId, { branchId: String(e.branch._id) });
            assert.equal(r.days, 7);
            assert.deepEqual(r.lots.map((l) => [l.code, l.daysLeft, l.expired]), [
                ['VENCIDO', -3, true], ['HOY', 0, false], ['SEMANA', 7, false]
            ]);
            assert.equal(r.lots[0].article.name, 'Yogur EMPA');
            assert.equal(r.lots[0].branch.name, 'Sucursal Centro');

            await updateSettings(e.orgId, { diasAvisoVencimiento: 30 });
            assert.equal((await getExpiring(e.orgId, {})).lots.length, 4);
            assert.equal((await getExpiring(e.orgId, { days: '0' })).lots.length, 2);
        });

        it('no lista lotes vacíos', async () => {
            await comprarYogur(2, enDias(1), { lote: 'A' });
            await vender(yogur(), 2);
            assert.deepEqual((await getExpiring(e.orgId, {})).lots, []);
        });

        it('es de planes pagos y valida días y sucursal', async () => {
            await assert.rejects(getExpiring(e.orgId, { days: 'x' }), { status: 400 });
            await assert.rejects(getExpiring(e.orgId, { branchId: 'no-es-un-id' }), { status: 400 });
            const B = await crearEmpresa('EMPB', { usuario: 'pedro', conStock: false });
            await assert.rejects(getExpiring(e.orgId, { branchId: String(B.branch._id) }), { status: 400 });
            await Account.updateOne({ clerkUserId: 'owner_EMPA' }, { plan: 'gratuito' });
            await assert.rejects(getExpiring(e.orgId, {}), { status: 403, code: 'PLAN_FEATURE' });
        });

        it('los días de aviso son 7 por defecto, se cambian y se validan', async () => {
            assert.deepEqual(await getSettings(e.orgId), { diasAvisoVencimiento: 7 });
            assert.deepEqual(await updateSettings(e.orgId, { diasAvisoVencimiento: '15' }), { diasAvisoVencimiento: 15 });
            for (const malo of [-1, 366, 1.5, 'x', null]) {
                await assert.rejects(updateSettings(e.orgId, { diasAvisoVencimiento: malo }), { status: 400 }, String(malo));
            }
            assert.deepEqual(await updateSettings(e.orgId, {}), { diasAvisoVencimiento: 15 });
        });
    });

    describe('la regla se mantiene en una secuencia mezclada', () => {
        it('compras, ventas, anulación, devolución, ajustes y bajas', async () => {
            const op = { ...e.operator, name: 'Juan' };
            await sinLote(3);
            await comprarYogur(5, enDias(4), { lote: 'A' });
            await comprarYogur(5, enDias(12), { lote: 'B' });
            const v1 = await vender(yogur(), 6);
            const v2 = await vender(yogur(), 3);
            await voidSale(e.orgId, op, v2._id, { reason: 'Error' });
            await createSaleReturn(e.orgId, op, v1._id, { items: [{ articleId: yogur()._id, quantity: 2 }] });
            await setStockManual(e.orgId, { branchId: e.branch._id, articleId: yogur()._id, quantity: 6, by: DUENO });
            const [loteA] = await lotesDe(yogur());
            if (loteA.quantity > 0) await expireLot(e.orgId, { lotId: loteA._id, quantity: 1, by: DUENO });
            await vender(yogur(), 2);
            await chequearRegla(yogur());
        });
    });

    describe('por HTTP, con el acceso provisorio', () => {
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

        it('ver lotes y dar de baja lo vencido desde la caja pide stock_vencimientos', async () => {
            await comprarYogur(3, enDias(-1), { lote: 'V' });
            const [lote] = await lotesDe(yogur());
            const sinNada = await tokenDe('sinnada', []);
            const conAcceso = await tokenDe('vence', ['stock_vencimientos']);

            assert.equal((await pedir('GET', '/api/pos/stock/lots', { token: sinNada })).status, 403);
            assert.equal((await pedir('POST', `/api/pos/stock/lots/${lote._id}/expire`, { token: sinNada, body: {} })).status, 403);

            const lista = await pedir('GET', `/api/pos/stock/lots?articleId=${yogur()._id}`, { token: conAcceso });
            assert.equal(lista.status, 200);
            assert.equal(lista.body.data[0].lots[0].code, 'V');
            assert.equal(lista.body.data[0].lots[0].expired, true);

            const baja = await pedir('POST', `/api/pos/stock/lots/${lote._id}/expire`, { token: conAcceso, body: { quantity: 2 } });
            assert.equal(baja.status, 200);
            assert.equal(baja.body.data.lot.quantity, 1);
            const mov = await StockMovement.findOne({ orgId: e.orgId, type: 'vencimiento' });
            assert.equal(mov.by.kind, 'operator');

            const demas = await pedir('POST', `/api/pos/stock/lots/${lote._id}/expire`, { token: conAcceso, body: { quantity: 5 } });
            assert.equal(demas.status, 409);
            assert.equal(demas.body.code, 'LOT_INSUFFICIENT');
        });
    });
});
