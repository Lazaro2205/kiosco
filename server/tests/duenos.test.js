// Varios dueños por empresa e invitación de co-dueño (tarjeta 1.7).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Organization } = require('../src/models');
const svc = require('../src/services/organization.service');
const { adjuntarOrganizacion, requireOrg } = require('../src/middlewares/ownerAuth');

const fakeRes = () => {
    const res = { statusCode: 200, body: null };
    res.status = (c) => { res.statusCode = c; return res; };
    res.json = (b) => { res.body = b; return res; };
    return res;
};

describe('Varios dueños por empresa', () => {
    let A, B;

    before(async () => {
        await conectar();
        await limpiar();
        A = await crearEmpresa('EMPA', { conStock: false });
        B = await crearEmpresa('EMPB', { conStock: false });
    });
    after(desconectar);

    it('crear una empresa deja al creador como único dueño y como createdBy', async () => {
        const nueva = await svc.bootstrapOrganization({ clerkUserId: 'u_nuevo', email: 'Nuevo@Mail.com' }, { name: 'Kiosco Nuevo' });
        const org = await Organization.findById(nueva.id);
        assert.equal(org.owners.length, 1);
        assert.equal(org.owners[0].clerkUserId, 'u_nuevo');
        assert.equal(org.owners[0].email, 'nuevo@mail.com');
        assert.equal(org.createdBy, 'u_nuevo');
    });

    it('un segundo dueño invitado entra y ve la misma empresa', async () => {
        await svc.inviteOwner(A.orgId, 'owner_EMPA', 'socia@mail.com');

        // Antes de aceptar no tiene empresas.
        const antes = await svc.resolveOrganizationForOwner('u_socia');
        assert.equal(antes.org, null);

        // Entra con Clerk con ese email verificado.
        const { joined: sumadas } = await svc.acceptPendingInvitations('u_socia', ['SOCIA@mail.com']);
        assert.deepEqual(sumadas.map((o) => String(o.id)), [String(A.orgId)]);

        const req = { headers: {} };
        await adjuntarOrganizacion(req, { clerkUserId: 'u_socia' });
        assert.equal(String(req.orgId), String(A.orgId));

        const org = await Organization.findById(A.orgId);
        assert.equal(org.owners.length, 2);
        assert.equal(org.ownerInvitations.length, 0);
    });

    it('una invitación de otro email no se acepta', async () => {
        await svc.inviteOwner(B.orgId, 'owner_EMPB', 'contador@mail.com');
        const { joined: sumadas } = await svc.acceptPendingInvitations('u_intruso', ['otro@mail.com']);
        assert.equal(sumadas.length, 0);
        const org = await Organization.findById(B.orgId);
        assert.ok(!org.owners.some((o) => o.clerkUserId === 'u_intruso'));
        await svc.cancelInvitation(B.orgId, org.ownerInvitations[0]._id);
        assert.equal((await Organization.findById(B.orgId)).ownerInvitations.length, 0);
    });

    it('no se invita dos veces al mismo email ni a alguien que ya es dueño', async () => {
        await svc.inviteOwner(B.orgId, 'owner_EMPB', 'repetido@mail.com');
        await assert.rejects(svc.inviteOwner(B.orgId, 'owner_EMPB', 'Repetido@mail.com'), { status: 409 });
        await assert.rejects(svc.inviteOwner(A.orgId, 'owner_EMPA', 'socia@mail.com'), { status: 409 });
        await assert.rejects(svc.inviteOwner(A.orgId, 'owner_EMPA', 'no-es-email'), { status: 400 });
    });

    it('no se puede quitar al último dueño', async () => {
        await assert.rejects(svc.removeOwner(B.orgId, 'owner_EMPB'), { status: 409, code: 'LAST_OWNER' });
        await assert.rejects(svc.removeOwner(B.orgId, 'u_que_no_es'), { status: 404 });

        // En A hay dos: se puede quitar uno, pero no el que queda.
        await svc.removeOwner(A.orgId, 'u_socia');
        await assert.rejects(svc.removeOwner(A.orgId, 'owner_EMPA'), { status: 409 });
    });

    it('un dueño con varias empresas tiene que elegir, y solo entre las suyas', async () => {
        await svc.bootstrapOrganization({ clerkUserId: 'owner_EMPA' }, { name: 'Segunda de A' });

        const req = { headers: {} };
        await adjuntarOrganizacion(req, { clerkUserId: 'owner_EMPA' });
        assert.equal(req.org, null);
        assert.equal(req.orgs.length, 2);
        const res = fakeRes();
        requireOrg(req, res, () => assert.fail('no debería pasar sin elegir empresa'));
        assert.equal(res.statusCode, 409);
        assert.equal(res.body.code, 'ORG_SELECTION_REQUIRED');

        const elegida = { headers: { 'x-org-id': String(A.orgId) } };
        await adjuntarOrganizacion(elegida, { clerkUserId: 'owner_EMPA' });
        assert.equal(String(elegida.orgId), String(A.orgId));

        // Pedir una empresa ajena no da acceso.
        await assert.rejects(
            adjuntarOrganizacion({ headers: { 'x-org-id': String(B.orgId) } }, { clerkUserId: 'owner_EMPA' }),
            { status: 403 }
        );
    });
});
