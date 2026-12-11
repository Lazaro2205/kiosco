// Freno contra adivinar claves en el login de operarios (por HTTP).
const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const app = require('../src/app');
const { loginRateLimit, MAX_POR_USUARIO } = require('../src/middlewares/loginRateLimit');

describe('Freno del login de operarios', () => {
    let servidor, url;

    const login = async (username, password, orgCode = 'EMPA') => {
        const res = await fetch(`${url}/api/auth/operator/login`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ orgCode, username, password })
        });
        return { status: res.status, body: await res.json(), retryAfter: res.headers.get('retry-after') };
    };

    before(async () => {
        await conectar();
        servidor = app.listen(0);
        await new Promise((r) => servidor.once('listening', r));
        url = `http://127.0.0.1:${servidor.address().port}`;
    });
    after(async () => {
        servidor.close();
        await desconectar();
    });
    beforeEach(async () => {
        await limpiar();
        loginRateLimit.reset();
        await crearEmpresa('EMPA', { conStock: false });                     // juan / 1234
        await crearEmpresa('EMPB', { conStock: false, usuario: 'pedro' });   // pedro / 1234
    });

    it(`después de ${MAX_POR_USUARIO} claves mal, bloquea a ese usuario aunque la clave sea correcta`, async () => {
        for (let i = 0; i < MAX_POR_USUARIO; i++) {
            assert.equal((await login('juan', 'mal')).status, 401);
        }
        const bloqueado = await login('juan', '1234');
        assert.equal(bloqueado.status, 429);
        assert.equal(bloqueado.body.code, 'TOO_MANY_ATTEMPTS');
        assert.ok(Number(bloqueado.retryAfter) > 0);
    });

    it('el bloqueo es de ese usuario: otro usuario entra igual', async () => {
        for (let i = 0; i < MAX_POR_USUARIO; i++) await login('juan', 'mal');
        assert.equal((await login('pedro', '1234', 'EMPB')).status, 200);
    });

    it('un login correcto reinicia la cuenta de fallos', async () => {
        for (let i = 0; i < MAX_POR_USUARIO - 1; i++) await login('juan', 'mal');
        assert.equal((await login('juan', '1234')).status, 200);
        for (let i = 0; i < MAX_POR_USUARIO - 1; i++) await login('juan', 'mal');
        assert.equal((await login('juan', '1234')).status, 200);
    });

    it('los datos incompletos (400) no cuentan como intento fallido', async () => {
        for (let i = 0; i < MAX_POR_USUARIO + 2; i++) {
            assert.equal((await login('juan', '')).status, 400);
        }
        assert.equal((await login('juan', '1234')).status, 200);
    });
});
