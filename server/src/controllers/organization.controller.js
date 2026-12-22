const {
    getMyOrganization, bootstrapOrganization, listOwners, inviteOwner,
    cancelInvitation, removeOwner, acceptPendingInvitations, fillOwnerEmail,
    findOrganizationsOfOwner, getSettings, updateSettings
} = require('../services/organization.service');
const { getVerifiedEmails } = require('../services/clerkUser.service');
const { ensureAccount, getPlanUsage } = require('../services/plan.service');
const { respondError } = require('../utils/logger');

// Capa HTTP fina: traduce request <-> organization.service. Sin lógica de negocio acá.
// Nota: GET /me responde con la clave "org" (no "data"), igual que antes de la
// reestructuración, porque el cliente ya consume ese contrato.

/** Emails verificados del dueño logueado (en devAuth vienen simulados). */
const emailsDelDueno = async (owner) => {
    if (owner.devEmails) return owner.devEmails;
    try {
        return await getVerifiedEmails(owner.clerkUserId);
    } catch (error) {
        // Si Clerk no responde, el dueño igual entra: solo se posterga
        // aceptar invitaciones hasta la próxima vez.
        console.warn('⚠️  No se pudieron leer los emails del dueño en Clerk:', error.message);
        return [];
    }
};

// Al entrar: acepta invitaciones pendientes y devuelve la empresa elegida
// más la lista de empresas del dueño (para el selector).
const getMine = async (req, res) => {
    try {
        const emails = await emailsDelDueno(req.owner);
        await ensureAccount(req.owner.clerkUserId, emails[0]);
        const { joined: nuevas, blocked } = await acceptPendingInvitations(req.owner.clerkUserId, emails);
        await fillOwnerEmail(req.owner.clerkUserId, emails[0]);

        let { org, orgs } = req;
        if (nuevas.length) {
            // Se sumó a empresas nuevas: recalcular la lista (y la empresa
            // elegida si antes no tenía ninguna).
            orgs = await findOrganizationsOfOwner(req.owner.clerkUserId);
            if (!org && !req.headers['x-org-id'] && orgs.length === 1) org = orgs[0];
        }
        const data = await getMyOrganization(org, orgs);
        res.json({
            success: true,
            org: data.org,
            orgs: data.orgs,
            needsSelection: !data.org && data.orgs.length > 1,
            joined: nuevas,
            // Invitaciones que no se aceptaron porque su plan no permite más
            // empresas (tarjeta 4.3): el front le ofrece pasarse a un plan pago.
            blockedInvitations: blocked
        });
    } catch (error) {
        respondError(res, error, { context: 'organizations.getMine' });
    }
};

const bootstrap = async (req, res) => {
    try {
        const emails = await emailsDelDueno(req.owner);
        const org = await bootstrapOrganization(
            { clerkUserId: req.owner.clerkUserId, email: emails[0] },
            req.body
        );
        res.status(201).json({ success: true, org });
    } catch (error) {
        respondError(res, error, { context: 'organizations.bootstrap', inputs: req.body });
    }
};

// Plan y uso (empresa elegida y dueño), para el panel (tarjeta 4.3).
const getPlan = async (req, res) => {
    try {
        const data = await getPlanUsage(req.orgId, req.owner.clerkUserId);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'organizations.getPlan' });
    }
};

const getOwners = async (req, res) => {
    try {
        const data = await listOwners(req.orgId);
        res.json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'organizations.getOwners' });
    }
};

const invite = async (req, res) => {
    try {
        const data = await inviteOwner(req.orgId, req.owner.clerkUserId, req.body && req.body.email);
        res.status(201).json({ success: true, data });
    } catch (error) {
        respondError(res, error, { context: 'organizations.invite', inputs: req.body });
    }
};

const cancelInvite = async (req, res) => {
    try {
        await cancelInvitation(req.orgId, req.params.id);
        res.json({ success: true });
    } catch (error) {
        respondError(res, error, { context: 'organizations.cancelInvite' });
    }
};

const removeOwnerHandler = async (req, res) => {
    try {
        await removeOwner(req.orgId, req.params.clerkUserId);
        res.json({ success: true });
    } catch (error) {
        respondError(res, error, { context: 'organizations.removeOwner' });
    }
};

// Ajustes de la empresa elegida (por ahora, los días de aviso de vencimiento, tarjeta 4.1).
const getSettingsHandler = async (req, res) => {
    try {
        res.json({ success: true, data: await getSettings(req.orgId) });
    } catch (error) {
        respondError(res, error, { context: 'organizations.getSettings' });
    }
};

const updateSettingsHandler = async (req, res) => {
    try {
        res.json({ success: true, data: await updateSettings(req.orgId, req.body) });
    } catch (error) {
        respondError(res, error, { context: 'organizations.updateSettings', inputs: req.body });
    }
};

module.exports = {
    getMine, bootstrap, getPlan, getOwners, invite, cancelInvite, removeOwner: removeOwnerHandler,
    getSettings: getSettingsHandler, updateSettings: updateSettingsHandler
};
