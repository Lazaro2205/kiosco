// Auth del dueño (tarjeta 1.6): qué auth se monta según el entorno, que sin
// un token de Clerk válido la API del dueño responda 401, y que req.orgId
// salga de la sesión y no del request.
const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Organization, User } = require('../src/models');
const auth = require('../src/middlewares/auth');
const { hybridAuth } = require('../src/middlewares/hybridAuth');
const { checkAccess } = require('../src/middlewares/checkAccess');
const { DEMO_OWNER_CLERK_ID } = require('../src/middlewares/devAuth');

// Response falsa: guarda el status y el JSON que manda el middleware.
const fakeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (body) => { res.body = body; return res; };
    return res;
};

/**
 * Corre un middleware y devuelve { res, nextCalled, nextError }.
 * Espera a que llame a next o responda.
 */
const correr = (mw, req) => new Promise((resolve) => {
    const res = fakeRes();
    const terminar = (extra) => resolve({ res, ...extra });
    res.json = (body) => { res.body = body; terminar({ nextCalled: false }); return res; };
    mw(req, res, (err) => terminar({ nextCalled: true, nextError: err }));
});

const ENV_ORIGINAL = { NODE_ENV: process.env.NODE_ENV, CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY };

describe('Auth del dueño (ownerAuth / devAuth)', () => {
    let A;

    before(async () => {
        await conectar();
        await limpiar();
        A = await crearEmpresa('EMPA', { conStock: false });
        await Organization.create({
            name: 'Kiosco Demo', code: 'DEMO01',
            owners: [{ clerkUserId: DEMO_OWNER_CLERK_ID }], createdBy: DEMO_OWNER_CLERK_ID
        });
    });
    after(desconectar);
    afterEach(() => {
        process.env.NODE_ENV = ENV_ORIGINAL.NODE_ENV;
        if (ENV_ORIGINAL.CLERK_SECRET_KEY === undefined) delete process.env.CLERK_SECRET_KEY;
        else process.env.CLERK_SECRET_KEY = ENV_ORIGINAL.CLERK_SECRET_KEY;
    });

    describe('qué auth se monta', () => {
        it('devAuth solo con NODE_ENV=development y sin CLERK_SECRET_KEY', () => {
            process.env.NODE_ENV = 'development';
            delete process.env.CLERK_SECRET_KEY;
            assert.equal(auth.usaDevAuth(), true);

            process.env.CLERK_SECRET_KEY = 'sk_test_x';
            assert.equal(auth.usaDevAuth(), false);

            delete process.env.CLERK_SECRET_KEY;
            for (const env of ['production', 'test', '']) {
                process.env.NODE_ENV = env;
                assert.equal(auth.usaDevAuth(), false, `NODE_ENV=${env}`);
            }
        });
    });

    describe('con Clerk', () => {
        it('sin CLERK_SECRET_KEY fuera de desarrollo responde 503 y no deja pasar', async () => {
            process.env.NODE_ENV = 'production';
            delete process.env.CLERK_SECRET_KEY;
            const { res, nextCalled } = await correr(auth.ownerAuth, { headers: {} });
            assert.equal(nextCalled, false);
            assert.equal(res.statusCode, 503);
        });

        it('sin token responde 401', async () => {
            process.env.NODE_ENV = 'production';
            process.env.CLERK_SECRET_KEY = 'sk_test_clave_falsa';
            const { res, nextCalled } = await correr(auth.ownerAuth, { headers: {} });
            assert.equal(nextCalled, false);
            assert.equal(res.statusCode, 401);
        });

        it('con un token inválido responde 401', async () => {
            process.env.NODE_ENV = 'production';
            process.env.CLERK_SECRET_KEY = 'sk_test_clave_falsa';
            const { res, nextCalled } = await correr(auth.ownerAuth, {
                headers: { authorization: 'Bearer esto.no.es-un-token' }
            });
            assert.equal(nextCalled, false);
            assert.equal(res.statusCode, 401);
        });

        it('hybridAuth sin token de operario ni de Clerk responde 401', async () => {
            process.env.NODE_ENV = 'production';
            process.env.CLERK_SECRET_KEY = 'sk_test_clave_falsa';
            const { res, nextCalled } = await correr(hybridAuth, { headers: {} });
            assert.equal(nextCalled, false);
            assert.equal(res.statusCode, 401);
        });
    });

    describe('devAuth', () => {
        it('en desarrollo entra como el dueño demo y pone req.orgId de su empresa', async () => {
            process.env.NODE_ENV = 'development';
            delete process.env.CLERK_SECRET_KEY;
            // Un orgId en el body o la query no tiene que pesar nada.
            const req = { headers: {}, body: { orgId: String(A.orgId) }, query: { orgId: String(A.orgId) } };
            const { nextCalled, nextError } = await correr(auth.ownerAuth, req);
            assert.equal(nextCalled, true);
            assert.equal(nextError, undefined);
            const demo = await Organization.findOne({ code: 'DEMO01' });
            assert.equal(String(req.orgId), String(demo._id));
            assert.equal(req.owner.clerkUserId, DEMO_OWNER_CLERK_ID);
        });

        it('fuera de desarrollo se niega aunque lo llamen directo', async () => {
            process.env.NODE_ENV = 'production';
            const devAuth = require('../src/middlewares/devAuth');
            const req = { headers: {} };
            const { res, nextCalled } = await correr(devAuth.ownerAuth, req);
            assert.equal(nextCalled, false);
            assert.equal(res.statusCode, 401);
            assert.equal(req.orgId, undefined);
        });
    });

    describe('checkAccess', () => {
        it('un operario solo pasa con el permiso y dentro de su empresa', async () => {
            const B = await crearEmpresa('EMPB', { conStock: false });
            await User.updateOne({ _id: A.user._id }, { $set: { permissions: ['articles'] } });

            const permitido = await correr(checkAccess('articles'), {
                operator: { userId: A.user._id }, orgId: A.orgId
            });
            assert.equal(permitido.nextCalled, true);

            const sinPermiso = await correr(checkAccess('users'), {
                operator: { userId: A.user._id }, orgId: A.orgId
            });
            assert.equal(sinPermiso.res.statusCode, 403);

            // Mismo usuario pero con el orgId de otra empresa: no se encuentra.
            const otraEmpresa = await correr(checkAccess('articles'), {
                operator: { userId: A.user._id }, orgId: B.orgId
            });
            assert.equal(otraEmpresa.res.statusCode, 403);
        });
    });
});
