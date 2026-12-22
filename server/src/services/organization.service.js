const crypto = require('crypto');
const mongoose = require('mongoose');
const { Organization, Branch } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');
const { assertOwnerCanAddOrganization, ownerCanAddOrganization } = require('./plan.service');

// Código corto y legible para que los operarios identifiquen la empresa al loguear.
const generarCodigo = () => crypto.randomBytes(3).toString('hex').toUpperCase(); // ej: "A3F9C1"

// Email razonable: algo@algo.algo, sin espacios. La verificación real la hace
// Clerk: la invitación solo se acepta con un email verificado.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const normalizarEmail = (email) => String(email || '').toLowerCase().trim();

// Gestión de las empresas y sus dueños. Organization es el único modelo que
// no se filtra por orgId: ES la empresa. Lo que se filtra es por dueño
// (owners.clerkUserId), que sale siempre de la sesión de Clerk.

// ==========================================
// EMPRESAS DEL DUEÑO
// ==========================================

/**
 * Empresas activas en las que el usuario es dueño.
 * @param {string} clerkUserId
 * @returns {Promise<Object[]>} Documentos de Organization.
 */
const findOrganizationsOfOwner = (clerkUserId) =>
    Organization.find({ 'owners.clerkUserId': clerkUserId, active: true }).sort({ createdAt: 1 });

/**
 * Decide con qué empresa trabaja el dueño en este request.
 *   - Si mandó una empresa (header X-Org-Id), tiene que ser una de las suyas.
 *   - Si no mandó ninguna y tiene una sola, se usa esa.
 *   - Si tiene varias y no eligió, no hay empresa: el front muestra el
 *     selector (tarjeta 1.8b) con la lista `orgs`.
 * El header solo ELIGE entre las empresas del dueño: nunca da acceso a una
 * empresa de la que no es dueño.
 *
 * @param {string} clerkUserId
 * @param {string} [requestedOrgId] Empresa pedida por el front.
 * @returns {Promise<{ org: Object|null, orgs: Object[], needsSelection: boolean }>}
 * @throws {Error} 403 si pidió una empresa que no es suya.
 */
const resolveOrganizationForOwner = async (clerkUserId, requestedOrgId) => {
    const orgs = await findOrganizationsOfOwner(clerkUserId);

    if (requestedOrgId) {
        const org = orgs.find((o) => String(o._id) === String(requestedOrgId));
        if (!org) throw new AppError(403, 'No sos dueño de esa empresa', 'ORG_FORBIDDEN');
        return { org, orgs, needsSelection: false };
    }
    if (orgs.length === 1) return { org: orgs[0], orgs, needsSelection: false };
    return { org: null, orgs, needsSelection: orgs.length > 1 };
};

/** Datos públicos para listar empresas (selector del front). */
const resumenEmpresa = (org) => ({ id: org._id, name: org.name, code: org.code });

// ==========================================
// LECTURA
// ==========================================

/**
 * Estado de la empresa con la que trabaja el dueño, más todas sus empresas
 * (para el selector).
 * @param {Object|null} org Empresa elegida (ya resuelta por el middleware).
 * @param {Object[]} orgs Todas las empresas del dueño.
 * @returns {Promise<{ org: Object|null, orgs: Object[] }>}
 */
const getMyOrganization = async (org, orgs = []) => {
    const lista = orgs.map(resumenEmpresa);
    if (!org) return { org: null, orgs: lista };
    const branchCount = await Branch.countDocuments({ orgId: org._id, active: true });
    return {
        org: {
            id: org._id, name: org.name, code: org.code,
            taxId: org.taxId, branchCount, ownerCount: org.owners.length
        },
        orgs: lista
    };
};

// ==========================================
// ONBOARDING
// ==========================================

/**
 * Crea una empresa nueva con el usuario como único dueño. Un dueño puede
 * crear varias (los límites por plan se aplican en la tarjeta 4.3).
 * Reintenta si el código corto generado colisiona con uno existente.
 * @param {{ clerkUserId: string, email?: string }} owner Dueño que la crea.
 * @param {Object} data Datos de la empresa: { name, taxId }.
 * @returns {Promise<Object>} Organización creada (id, name, code).
 * @throws {Error} 400 si falta el nombre de la empresa; 403 PLAN_LIMIT si su
 *                 plan no le permite más empresas.
 */
const bootstrapOrganization = async (owner, { name, taxId } = {}) => {
    if (!name || !String(name).trim()) {
        throw new AppError(400, 'El nombre de la empresa es obligatorio');
    }
    // Plan gratis: una sola empresa (tarjeta 4.3).
    await assertOwnerCanAddOrganization(owner.clerkUserId);

    let org;
    for (let intento = 0; intento < 3; intento++) {
        try {
            org = await Organization.create({
                name: String(name).trim(), taxId,
                code: generarCodigo(),
                owners: [{ clerkUserId: owner.clerkUserId, email: owner.email || undefined }],
                createdBy: owner.clerkUserId
            });
            break;
        } catch (e) {
            if (e.code === 11000 && e.keyPattern?.code && intento < 2) continue;
            throw e;
        }
    }
    return resumenEmpresa(org);
};

// ==========================================
// DUEÑOS E INVITACIONES
// ==========================================

/**
 * Dueños e invitaciones pendientes de una empresa.
 * @param {string} orgId
 * @returns {Promise<{ owners: Object[], invitations: Object[] }>}
 */
const listOwners = async (orgId) => {
    requireOrgId(orgId);
    const org = await Organization.findOne({ _id: orgId, active: true }).select('owners ownerInvitations');
    if (!org) throw new AppError(404, 'Empresa no encontrada');
    return {
        owners: org.owners.map((o) => ({ clerkUserId: o.clerkUserId, email: o.email, addedAt: o.addedAt })),
        invitations: org.ownerInvitations.map((i) => ({
            id: i._id, email: i.email, invitedBy: i.invitedBy, createdAt: i.createdAt
        }))
    };
};

/**
 * Invita a otro dueño por email. Cuando esa persona entre con Clerk con ese
 * email (verificado), queda como dueño (ver acceptPendingInvitations).
 * @param {string} orgId
 * @param {string} invitedBy clerkUserId de quien invita (dueño de la empresa).
 * @param {string} email
 * @returns {Promise<Object>} La invitación creada.
 * @throws {Error} 400 email inválido; 409 ya es dueño o ya está invitado.
 */
const inviteOwner = async (orgId, invitedBy, email) => {
    requireOrgId(orgId);
    const mail = normalizarEmail(email);
    if (!EMAIL_RE.test(mail)) throw new AppError(400, 'El email no es válido');

    const org = await Organization.findOne({ _id: orgId, active: true }).select('owners ownerInvitations');
    if (!org) throw new AppError(404, 'Empresa no encontrada');
    if (org.owners.some((o) => o.email === mail)) {
        throw new AppError(409, 'Esa persona ya es dueña de la empresa', 'ALREADY_OWNER');
    }

    // Condición en el update para que dos invitaciones simultáneas al mismo
    // email no queden duplicadas.
    const invitationId = new mongoose.Types.ObjectId();
    const { modifiedCount } = await Organization.updateOne(
        { _id: orgId, active: true, 'ownerInvitations.email': { $ne: mail } },
        { $push: { ownerInvitations: { _id: invitationId, email: mail, invitedBy } } }
    );
    if (!modifiedCount) {
        throw new AppError(409, 'Ese email ya tiene una invitación pendiente', 'ALREADY_INVITED');
    }
    return { id: invitationId, email: mail, invitedBy };
};

/**
 * Cancela una invitación pendiente.
 * @param {string} orgId
 * @param {string} invitationId
 * @throws {Error} 404 si no existe.
 */
const cancelInvitation = async (orgId, invitationId) => {
    requireOrgId(orgId);
    if (!mongoose.isValidObjectId(invitationId)) throw new AppError(404, 'Invitación no encontrada');
    const { modifiedCount } = await Organization.updateOne(
        { _id: orgId, 'ownerInvitations._id': invitationId },
        { $pull: { ownerInvitations: { _id: invitationId } } }
    );
    if (!modifiedCount) throw new AppError(404, 'Invitación no encontrada');
};

/**
 * Quita a un dueño de la empresa (también sirve para salir uno mismo).
 * Nunca se puede quitar al último: la condición `owners.1` (que haya al menos
 * dos) va en el mismo update, así dos bajas simultáneas no dejan la empresa
 * sin dueños.
 * @param {string} orgId
 * @param {string} clerkUserId Dueño a quitar.
 * @throws {Error} 404 si no es dueño; 409 si es el último.
 */
const removeOwner = async (orgId, clerkUserId) => {
    requireOrgId(orgId);
    const { modifiedCount } = await Organization.updateOne(
        { _id: orgId, 'owners.clerkUserId': clerkUserId, 'owners.1': { $exists: true } },
        { $pull: { owners: { clerkUserId } } }
    );
    if (modifiedCount) return;

    const esDueno = await Organization.exists({ _id: orgId, 'owners.clerkUserId': clerkUserId });
    if (!esDueno) throw new AppError(404, 'Ese usuario no es dueño de la empresa');
    throw new AppError(409, 'No se puede quitar al último dueño de la empresa', 'LAST_OWNER');
};

/**
 * Acepta las invitaciones pendientes de los emails verificados del usuario:
 * en cada empresa que lo invitó pasa a ser dueño y la invitación se borra.
 * Se llama al entrar (GET /api/organizations/me).
 * @param {string} clerkUserId
 * @param {string[]} emails Emails VERIFICADOS del usuario en Clerk.
 * @returns {Promise<{ joined: Object[], blocked: Object[] }>} Empresas a las que
 *   se sumó, y las que quedaron pendientes porque su plan no permite más.
 */
const acceptPendingInvitations = async (clerkUserId, emails = []) => {
    const mails = [...new Set(emails.map(normalizarEmail).filter(Boolean))];
    if (!mails.length) return { joined: [], blocked: [] };

    const invitadas = await Organization.find({ active: true, 'ownerInvitations.email': { $in: mails } });
    const sumadas = [];
    const bloqueadas = [];

    for (const org of invitadas) {
        const email = org.ownerInvitations.find((i) => mails.includes(i.email)).email;
        const yaEsDueno = org.owners.some((o) => o.clerkUserId === clerkUserId);
        // Plan gratis: una sola empresa (tarjeta 4.3). La invitación queda
        // pendiente hasta que se pase a un plan pago (o deje su otra empresa).
        if (!yaEsDueno && !(await ownerCanAddOrganization(clerkUserId))) {
            bloqueadas.push(resumenEmpresa(org));
            continue;
        }
        // Si ya era dueño, solo se limpia la invitación.
        const { modifiedCount } = await Organization.updateOne(
            { _id: org._id, 'ownerInvitations.email': email, 'owners.clerkUserId': { $ne: clerkUserId } },
            {
                $push: { owners: { clerkUserId, email } },
                $pull: { ownerInvitations: { email: { $in: mails } } }
            }
        );
        if (modifiedCount) {
            sumadas.push(resumenEmpresa(org));
        } else {
            await Organization.updateOne({ _id: org._id }, { $pull: { ownerInvitations: { email: { $in: mails } } } });
        }
    }
    return { joined: sumadas, blocked: bloqueadas };
};

/**
 * Completa el email guardado del dueño si todavía no lo tenía (por ejemplo,
 * si Clerk no respondió cuando creó la empresa). Sirve para mostrar la lista de
 * dueños y para no invitar a alguien que ya es dueño.
 * @param {string} clerkUserId
 * @param {string} [email]
 */
const fillOwnerEmail = async (clerkUserId, email) => {
    const mail = normalizarEmail(email);
    if (!mail) return;
    await Organization.updateMany(
        { owners: { $elemMatch: { clerkUserId, email: { $in: [null, ''] } } } },
        { $set: { 'owners.$[o].email': mail } },
        { arrayFilters: [{ 'o.clerkUserId': clerkUserId }] }
    );
};

// ==========================================
// AJUSTES DE LA EMPRESA
// ==========================================

/** Días de aviso de vencimiento si la empresa no eligió otros (tarjeta 4.1). */
const DIAS_AVISO_DEFAULT = 7;

/**
 * Ajustes de la empresa, con los valores por defecto completos.
 * @param {string} orgId
 * @returns {Promise<{ diasAvisoVencimiento: number }>}
 */
const getSettings = async (orgId) => {
    requireOrgId(orgId);
    const org = await Organization.findById(orgId).select('settings').lean();
    if (!org) throw new AppError(404, 'Empresa no encontrada');
    const s = org.settings || {};
    return {
        diasAvisoVencimiento: Number.isInteger(s.diasAvisoVencimiento) ? s.diasAvisoVencimiento : DIAS_AVISO_DEFAULT
    };
};

/**
 * Cambia ajustes de la empresa. Solo los que vienen.
 * @param {string} orgId
 * @param {Object} data { diasAvisoVencimiento? (entero de 0 a 365) }
 * @returns {Promise<Object>} Los ajustes como quedaron.
 * @throws {Error} 400 si un valor es inválido.
 */
const updateSettings = async (orgId, { diasAvisoVencimiento } = {}) => {
    requireOrgId(orgId);
    const set = {};
    if (diasAvisoVencimiento !== undefined) {
        const dias = Number(diasAvisoVencimiento);
        if (diasAvisoVencimiento === null || diasAvisoVencimiento === '' || !Number.isInteger(dias) || dias < 0 || dias > 365) {
            throw new AppError(400, 'Los días de aviso deben ser un número entero entre 0 y 365');
        }
        set['settings.diasAvisoVencimiento'] = dias;
    }
    if (Object.keys(set).length) await Organization.updateOne({ _id: orgId }, { $set: set });
    return getSettings(orgId);
};

module.exports = {
    findOrganizationsOfOwner,
    resolveOrganizationForOwner,
    getMyOrganization,
    bootstrapOrganization,
    listOwners,
    inviteOwner,
    cancelInvitation,
    removeOwner,
    acceptPendingInvitations,
    fillOwnerEmail,
    getSettings,
    updateSettings
};
