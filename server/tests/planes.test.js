// Plan por dueño y límites del plan gratis (tarjeta 4.3).
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Account, Article, Organization } = require('../src/models');
const planSvc = require('../src/services/plan.service');
const orgSvc = require('../src/services/organization.service');
const branchSvc = require('../src/services/branch.service');
const userSvc = require('../src/services/user.service');
const articleSvc = require('../src/services/article.service');

const LIMITE = { status: 403, code: 'PLAN_LIMIT' };

describe('Plan por dueño y límites del plan gratis', () => {
    let G, P;   // G: dueño con plan gratis; P: dueño con plan pago

    before(async () => {
        await conectar();
        await limpiar();
        // crearEmpresa deja 1 sucursal, 1 operario y 3 artículos.
        G = await crearEmpresa('GRAT', { conStock: false, plan: 'gratuito' });
        P = await crearEmpresa('PAGO', { conStock: false, plan: 'esencial' });
    });
    after(desconectar);

    it('un dueño sin cuenta está en el plan gratuito', async () => {
        assert.equal(await planSvc.getOwnerPlan('nadie'), 'gratuito');
    });

    it('plan gratis: una sola sucursal', async () => {
        await assert.rejects(branchSvc.createBranch(G.orgId, { name: 'Norte' }), LIMITE);
        await branchSvc.createBranch(P.orgId, { name: 'Norte' });
    });

    it('plan gratis: hasta 2 operarios, y reactivar también cuenta', async () => {
        const segundo = await userSvc.createUser(G.orgId, { username: 'ana', password: '1234', name: 'Ana' });
        await assert.rejects(
            userSvc.createUser(G.orgId, { username: 'pepe', password: '1234', name: 'Pepe' }), LIMITE
        );
        // Dar de baja uno libera el lugar; reactivarlo con otro ocupado no.
        await userSvc.updateUser(G.orgId, segundo._id, { active: false });
        const tercero = await userSvc.createUser(G.orgId, { username: 'pepe', password: '1234', name: 'Pepe' });
        await assert.rejects(userSvc.updateUser(G.orgId, segundo._id, { active: true }), LIMITE);
        assert.ok(tercero);
    });

    it('plan gratis: hasta 25 productos y el error pide pasarse a un plan pago', async () => {
        for (let i = 4; i <= 25; i++) {
            await articleSvc.createArticle(G.orgId, { code: `G${i}`, name: `Producto ${i}`, salePrice: 100 });
        }
        assert.equal(await Article.countDocuments({ orgId: G.orgId, active: true }), 25);
        const error = await articleSvc.createArticle(G.orgId, { code: 'G26', name: 'Uno más', salePrice: 100 })
            .then(() => null, (e) => e);
        assert.equal(error.code, 'PLAN_LIMIT');
        assert.equal(error.details.limit, 25);
        assert.equal(error.details.upgradeRequired, true);
        assert.match(error.message, /plan pago/);
    });

    it('plan gratis: una sola empresa (crear o aceptar una invitación)', async () => {
        await assert.rejects(orgSvc.bootstrapOrganization({ clerkUserId: 'owner_GRAT' }, { name: 'Otra' }), LIMITE);

        await Account.updateOne({ clerkUserId: 'owner_PAGO' }, { $set: { email: 'pago@mail.com' } });
        await orgSvc.inviteOwner(P.orgId, 'owner_PAGO', 'gratis@mail.com');
        const r = await orgSvc.acceptPendingInvitations('owner_GRAT', ['gratis@mail.com']);
        assert.equal(r.joined.length, 0);
        assert.deepEqual(r.blocked.map((o) => String(o.id)), [String(P.orgId)]);
        // La invitación sigue pendiente para cuando se pase a un plan pago.
        assert.equal((await Organization.findById(P.orgId)).ownerInvitations.length, 1);

        await planSvc.setOwnerPlan({ clerkUserId: 'owner_GRAT' }, 'esencial');
        const r2 = await orgSvc.acceptPendingInvitations('owner_GRAT', ['gratis@mail.com']);
        assert.equal(r2.joined.length, 1);
    });

    it('en una empresa con varios dueños rige el plan del que la creó', async () => {
        // owner_GRAT ahora es co-dueño de PAGO (paso anterior). Si baja a
        // gratis, PAGO sigue con el plan de su creador (Esencial).
        await planSvc.setOwnerPlan({ clerkUserId: 'owner_GRAT' }, 'gratuito');
        assert.equal(await planSvc.getOrganizationPlan(P.orgId), 'esencial');
        await branchSvc.createBranch(P.orgId, { name: 'Sur' });

        const uso = await planSvc.getPlanUsage(P.orgId, 'owner_GRAT');
        assert.equal(uso.organizationPlan.key, 'esencial');
        assert.equal(uso.ownerPlan.key, 'gratuito');
        assert.equal(uso.usage.branches.limit, null);
        assert.equal(uso.usage.organizations.used, 2);
    });
});
