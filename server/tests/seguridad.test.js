// Seguridad del operario y errores de ids (tarjeta 1.11):
//   - un operario desactivado (o borrado) no puede seguir operando con su token;
//   - un id mal formado da 400 (no 500) y uno válido que no existe sigue dando 404;
//   - las rutas de /api/pos usan la sucursal del token, no la de la URL;
//   - solo los operarios crean notas: el dueño recibe un 403, no un 500.
// Estos tests pasan por las rutas reales (HTTP contra la app), con la base en memoria.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Branch, Organization, User } = require('../src/models');
const { operatorLogin } = require('../src/services/auth.service');
const { openCash, closeCash } = require('../src/services/cash.service');
const { respondError } = require('../src/utils/logger');
const { errorHandler } = require('../src/middlewares/error');
const app = require('../src/app');
const { DEMO_OWNER_CLERK_ID } = require('../src/middlewares/devAuth');

// Los pedidos sin token de operario entran como dueño con devAuth, que desde
// la tarjeta 1.6 solo se usa con NODE_ENV=development y sin CLERK_SECRET_KEY.
// Los bloques que lo necesitan lo activan con este before/after.
const ENV_ORIGINAL = { NODE_ENV: process.env.NODE_ENV, CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY };
const comoDuenoDemo = () => {
    process.env.NODE_ENV = 'development';
    delete process.env.CLERK_SECRET_KEY;
};
const restaurarEntorno = () => {
    process.env.NODE_ENV = ENV_ORIGINAL.NODE_ENV;
    if (ENV_ORIGINAL.CLERK_SECRET_KEY === undefined) delete process.env.CLERK_SECRET_KEY;
    else process.env.CLERK_SECRET_KEY = ENV_ORIGINAL.CLERK_SECRET_KEY;
};

describe('Seguridad del operario y errores de ids', () => {
    let A, server, base, tokenJuan;

    // Hace un request a la app y devuelve { status, body }.
    const pedir = async (metodo, ruta, { token, body } = {}) => {
        const res = await fetch(base + ruta, {
            method: metodo,
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { Authorization: `Bearer ${token}` } : {})
            },
            body: body ? JSON.stringify(body) : undefined
        });
        return { status: res.status, body: await res.json().catch(() => null) };
    };

    // Crea un operario de la empresa A y devuelve su token de login.
    const crearOperario = async (username, extra = {}) => {
        const user = await User.create({
            orgId: A.orgId, username, name: `${username} de EMPS`,
            passwordHash: await bcrypt.hash('1234', 4),
            branchIds: [A.branch._id], ...extra
        });
        const { token } = await operatorLogin({ orgCode: 'EMPS', username, password: '1234' });
        return { user, token };
    };

    before(async () => {
        await conectar();
        await limpiar();
        A = await crearEmpresa('EMPS', { conStock: false });
        // devAuth (el auth del dueño en desarrollo) entra como este dueño
        // (desde la 1.7 los dueños van en la lista owners).
        await Organization.updateOne(
            { _id: A.orgId },
            { owners: [{ clerkUserId: DEMO_OWNER_CLERK_ID }], createdBy: DEMO_OWNER_CLERK_ID }
        );
        server = app.listen(0);
        base = `http://127.0.0.1:${server.address().port}`;
        ({ token: tokenJuan } = await operatorLogin({ orgCode: 'EMPS', username: 'juan', password: '1234' }));
    });
    after(async () => {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await desconectar();
    });

    describe('operario desactivado', () => {
        it('un operario activo opera con su token', async () => {
            const r = await pedir('GET', '/api/pos/articles', { token: tokenJuan });
            assert.equal(r.status, 200);
        });

        it('un operario desactivado no puede vender ni operar la caja, aunque su token no haya vencido', async () => {
            const { user, token } = await crearOperario('ana');
            assert.equal((await pedir('GET', '/api/pos/cash', { token })).status, 200);

            await User.updateOne({ _id: user._id }, { active: false });

            const venta = await pedir('POST', '/api/pos/sales', {
                token, body: { items: [{ articleId: A.articles.coca._id, quantity: 1 }], paymentMethod: 'efectivo' }
            });
            assert.equal(venta.status, 401);
            assert.match(venta.body.message, /desactivado/);
            assert.equal((await pedir('GET', '/api/pos/cash', { token })).status, 401);
            assert.equal((await pedir('POST', '/api/pos/cash/open', { token, body: { openingAmount: 100 } })).status, 401);
        });

        it('también queda afuera de las rutas de administración (hybridAuth)', async () => {
            const { user, token } = await crearOperario('beto', { permissions: ['notes'] });
            assert.equal((await pedir('GET', '/api/notes', { token })).status, 200);
            await User.updateOne({ _id: user._id }, { active: false });
            assert.equal((await pedir('GET', '/api/notes', { token })).status, 401);
        });

        it('al volver a activarlo, el mismo token vuelve a andar', async () => {
            const { user, token } = await crearOperario('carla');
            await User.updateOne({ _id: user._id }, { active: false });
            assert.equal((await pedir('GET', '/api/pos/cash', { token })).status, 401);
            await User.updateOne({ _id: user._id }, { active: true });
            assert.equal((await pedir('GET', '/api/pos/cash', { token })).status, 200);
        });

        it('un operario borrado tampoco entra', async () => {
            const { user, token } = await crearOperario('dani');
            await User.deleteOne({ _id: user._id });
            const r = await pedir('GET', '/api/pos/cash', { token });
            assert.equal(r.status, 401);
            assert.match(r.body.message, /ya no existe/);
        });

        it('un token inválido o ausente sigue dando 401', async () => {
            assert.equal((await pedir('GET', '/api/pos/cash')).status, 401);
            assert.equal((await pedir('GET', '/api/pos/cash', { token: 'esto.no.es.un.jwt' })).status, 401);
        });
    });

    describe('ids mal formados', () => {
        before(comoDuenoDemo);
        after(restaurarEntorno);

        it('un id mal formado en la URL da 400, no 500', async () => {
            const r = await pedir('PUT', '/api/branches/abc', { body: { name: 'X' } });
            assert.equal(r.status, 400);
            assert.equal(r.body.success, false);
            assert.equal(r.body.message, 'Identificador inválido');
        });

        it('un id válido que no existe sigue dando 404', async () => {
            const r = await pedir('PUT', `/api/branches/${new mongoose.Types.ObjectId()}`, { body: { name: 'X' } });
            assert.equal(r.status, 404);
        });

        it('respondError y el handler central traducen CastError igual', async () => {
            const error = await User.findById('abc').catch((e) => e);
            assert.equal(error.name, 'CastError');

            const fakeRes = () => ({
                status(c) { this.code = c; return this; },
                json(b) { this.body = b; return this; }
            });
            const a = fakeRes();
            const silencio = console.error;
            console.error = () => {};
            try {
                respondError(a, error, { context: 'test' });
                const b = fakeRes();
                errorHandler(error, {}, b, () => {});
                assert.equal(a.code, 400);
                assert.equal(b.code, 400);
                assert.deepEqual(a.body, { success: false, message: 'Identificador inválido' });
            } finally {
                console.error = silencio;
            }
        });
    });

    describe('/api/pos usa la sucursal del token', () => {
        it('cambiar el :branchId de la URL no deja ver la caja de otra sucursal', async () => {
            const norte = await Branch.create({ orgId: A.orgId, name: 'Sucursal Norte' });
            const maria = await User.create({
                orgId: A.orgId, username: 'maria', name: 'maria de EMPS',
                passwordHash: await bcrypt.hash('1234', 4), branchIds: [norte._id]
            });
            const operarioNorte = { userId: maria._id, branchId: norte._id };
            await openCash(A.orgId, operarioNorte, 100);
            await closeCash(A.orgId, operarioNorte, { closingAmount: 100 });

            // Juan es de Centro, que no tiene cierres: no ve el de Norte aunque lo pida por URL.
            const espiando = await pedir('GET', `/api/pos/cash/last-session/${norte._id}`, { token: tokenJuan });
            assert.equal(espiando.status, 200);
            assert.deepEqual(espiando.body.data, {});

            // María sí ve el cierre de su sucursal, aunque la URL diga Centro.
            const { token: tokenMaria } = await operatorLogin({ orgCode: 'EMPS', username: 'maria', password: '1234' });
            const propio = await pedir('GET', `/api/pos/cash/last-session/${A.branch._id}`, { token: tokenMaria });
            assert.equal(String(propio.body.data.branchId), String(norte._id));

            // Y las ventas recientes siguen la misma regla (la de Centro, sin ventas, para Juan).
            const ventas = await pedir('GET', `/api/pos/sales/recent/${norte._id}`, { token: tokenJuan });
            assert.equal(ventas.status, 200);
        });
    });

    describe('quién crea notas', () => {
        before(comoDuenoDemo);
        after(restaurarEntorno);

        const nota = { type: 'otro', title: 'Falta hielo', description: 'Se acabó el hielo' };

        it('un operario crea una nota por /api/pos/notes', async () => {
            const r = await pedir('POST', '/api/pos/notes', { token: tokenJuan, body: nota });
            assert.equal(r.status, 201);
            assert.equal(r.body.data.title, 'Falta hielo');
        });

        it('un operario con acceso a notas la crea por /api/notes', async () => {
            const { token } = await crearOperario('nora', { permissions: ['notes'] });
            const r = await pedir('POST', '/api/notes', { token, body: nota });
            assert.equal(r.status, 201);
        });

        it('el dueño no crea notas: recibe un 403 claro, no un 500', async () => {
            const r = await pedir('POST', '/api/notes', { body: nota });
            assert.equal(r.status, 403);
            assert.match(r.body.message, /operarios/);
        });

        it('el dueño tampoco tiene "mis notas": 403, no 500', async () => {
            const r = await pedir('GET', '/api/notes/mine');
            assert.equal(r.status, 403);
        });

        it('el dueño sí ve todas las notas', async () => {
            const r = await pedir('GET', '/api/notes');
            assert.equal(r.status, 200);
            assert.ok(r.body.data.length >= 1);
        });
    });
});
