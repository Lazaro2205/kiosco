// Catálogo de permisos, colección de roles y requirePermission (tarjeta 2.1):
// una ruta protegida rechaza a un usuario sin el permiso y deja pasar al dueño.
// Los tests de la ruta pasan por la app real (HTTP) con la base en memoria.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const mongoose = require('mongoose');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Organization, Role, User } = require('../src/models');
const { PERMISSIONS, PERMISSION_CODES, isPermission } = require('../src/config/permissions');
const { requirePermission } = require('../src/middlewares/requirePermission');
const { operatorLogin } = require('../src/services/auth.service');
process.env.NODE_ENV = 'development';
const app = require('../src/app');

const fakeRes = () => ({
    status(c) { this.code = c; return this; },
    json(b) { this.body = b; return this; }
});

describe('Catálogo de permisos', () => {
    it('incluye los permisos que definió el equipo', () => {
        for (const code of [
            'pos.vender', 'caja.operar', 'ventas.anular', 'stock.ver', 'stock.ajustar',
            'stock.ingreso_rapido', 'precios.editar', 'costos.ver', 'compras.crear',
            'reportes.ver', 'usuarios.gestionar', 'roles.gestionar'
        ]) {
            assert.ok(isPermission(code), `falta ${code}`);
        }
    });

    it('cada permiso tiene formato área.acción, etiqueta y grupo, y no hay repetidos', () => {
        for (const p of PERMISSIONS) {
            assert.match(p.code, /^[a-z]+\.[a-z_]+$/);
            assert.ok(p.label && p.group, `${p.code} sin etiqueta o grupo`);
        }
        assert.equal(new Set(PERMISSION_CODES).size, PERMISSION_CODES.length);
    });

    it('un código que no está en el catálogo no es un permiso', () => {
        assert.equal(isPermission('pos.volar'), false);
        assert.equal(isPermission(undefined), false);
    });
});

describe('requirePermission (sin base de datos)', () => {
    it('un código fuera del catálogo falla al definir la ruta, no al usarla', () => {
        assert.throws(() => requirePermission('ventas.anualr'), /no existe en el catálogo/);
    });

    it('sin dueño ni operario responde 401', async () => {
        const res = fakeRes();
        let siguio = false;
        await requirePermission('pos.vender')({}, res, () => { siguio = true; });
        assert.equal(res.code, 401);
        assert.equal(siguio, false);
    });

    it('el dueño pasa siempre, sin consultar roles', async () => {
        let siguio = false;
        await requirePermission('roles.gestionar')({ owner: { clerkUserId: 'x' } }, fakeRes(), () => { siguio = true; });
        assert.equal(siguio, true);
    });

    it('un operario sin rol recibe 403', async () => {
        const res = fakeRes();
        await requirePermission('pos.vender')({ operator: { roleId: null }, orgId: 'x' }, res, () => { });
        assert.equal(res.code, 403);
        assert.equal(res.body.code, 'NO_ROLE');
    });
});

describe('Roles y permisos (con base de datos)', () => {
    let A, B, server, base;

    const pedir = async (ruta, token) => {
        const res = await fetch(base + ruta, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        return { status: res.status, body: await res.json().catch(() => null) };
    };

    // Operario de A con el rol indicado (o sin rol). Devuelve su token y su usuario.
    const operarioCon = async (username, roleId) => {
        const user = await User.create({
            orgId: A.orgId, username, name: `${username} de EMPP`,
            passwordHash: await bcrypt.hash('1234', 4),
            branchIds: [A.branch._id], ...(roleId ? { roleId } : {})
        });
        const { token } = await operatorLogin({ orgCode: 'EMPP', username, password: '1234' });
        return { user, token };
    };

    before(async () => {
        await conectar();
        await limpiar();
        A = await crearEmpresa('EMPP', { conStock: false });
        B = await crearEmpresa('EMPQ', { conStock: false });
        // devAuth (el auth del dueño en desarrollo) entra como este dueño, en la empresa A.
        await Organization.updateOne(
            { _id: A.orgId },
            {
                $addToSet: {
                    owners: {
                        clerkUserId: 'demo_owner_sin_clerk',
                        email: 'demo@kiosco.local'
                    }
                }
            }
        );
        server = app.listen(0);
        base = `http://127.0.0.1:${server.address().port}`;
    });
    after(async () => {
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(resolve));
        await desconectar();
    });

    describe('colección roles', () => {
        it('guarda un rol con sus permisos y sin repetidos', async () => {
            const rol = await Role.create({
                orgId: A.orgId, name: 'Cajero', permissions: ['pos.vender', 'caja.operar', 'pos.vender']
            });
            assert.deepEqual([...rol.permissions], ['pos.vender', 'caja.operar']);
            assert.equal(rol.isDefault, false);
        });

        it('rechaza un permiso que no está en el catálogo', async () => {
            await assert.rejects(
                Role.create({ orgId: A.orgId, name: 'Inventado', permissions: ['pos.volar'] }),
                { name: 'ValidationError' }
            );
        });

        it('el nombre no se repite dentro de una empresa, pero sí entre empresas', async () => {
            await assert.rejects(Role.create({ orgId: A.orgId, name: 'Cajero' }), { code: 11000 });
            const enB = await Role.create({ orgId: B.orgId, name: 'Cajero', permissions: ['pos.vender'] });
            assert.equal(String(enB.orgId), String(B.orgId));
        });
    });

    describe('GET /api/roles/permissions (ruta protegida con roles.gestionar)', () => {
        it('el dueño pasa y recibe el catálogo', async () => {
            const r = await pedir('/api/roles/permissions');
            assert.equal(r.status, 200);
            assert.equal(r.body.data.length, PERMISSIONS.length);
        });

        it('un operario con un rol que tiene el permiso pasa', async () => {
            const rol = await Role.create({ orgId: A.orgId, name: 'Encargado', permissions: ['roles.gestionar'] });
            const { token } = await operarioCon('eva', rol._id);
            assert.equal((await pedir('/api/roles/permissions', token)).status, 200);
        });

        it('un operario con un rol SIN el permiso recibe 403', async () => {
            const rol = await Role.create({ orgId: A.orgId, name: 'Solo vende', permissions: ['pos.vender'] });
            const { token } = await operarioCon('fede', rol._id);
            const r = await pedir('/api/roles/permissions', token);
            assert.equal(r.status, 403);
            assert.equal(r.body.code, 'FORBIDDEN');
            assert.equal(r.body.permission, 'roles.gestionar');
        });

        it('un operario sin rol recibe 403', async () => {
            const { token } = await operarioCon('gabi');
            const r = await pedir('/api/roles/permissions', token);
            assert.equal(r.status, 403);
            assert.equal(r.body.code, 'NO_ROLE');
        });

        it('un rol de OTRA empresa no da permisos', async () => {
            const rolDeB = await Role.create({ orgId: B.orgId, name: 'Jefe de B', permissions: ['roles.gestionar'] });
            const { token } = await operarioCon('hugo', rolDeB._id);
            assert.equal((await pedir('/api/roles/permissions', token)).status, 403);
        });

        it('si el dueño cambia los permisos del rol, rige al instante con el mismo token', async () => {
            const rol = await Role.create({ orgId: A.orgId, name: 'Cambiante', permissions: ['pos.vender'] });
            const { token } = await operarioCon('ines', rol._id);
            assert.equal((await pedir('/api/roles/permissions', token)).status, 403);

            await Role.updateOne({ _id: rol._id }, { $addToSet: { permissions: 'roles.gestionar' } });
            assert.equal((await pedir('/api/roles/permissions', token)).status, 200);

            await Role.updateOne({ _id: rol._id }, { $pull: { permissions: 'roles.gestionar' } });
            assert.equal((await pedir('/api/roles/permissions', token)).status, 403);
        });

        it('un operario desactivado no pasa aunque su rol tenga el permiso', async () => {
            const rol = await Role.create({ orgId: A.orgId, name: 'Jefe', permissions: ['roles.gestionar'] });
            const { user, token } = await operarioCon('julia', rol._id);
            assert.equal((await pedir('/api/roles/permissions', token)).status, 200);
            await User.updateOne({ _id: user._id }, { active: false });
            assert.equal((await pedir('/api/roles/permissions', token)).status, 401);
        });
    });
});
