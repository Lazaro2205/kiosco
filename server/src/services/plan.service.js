const { Account, Organization, Branch, Article, User } = require('../models');
const { PLANS, PLAN_DEFAULT, RECURSOS } = require('../config/plans');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');

// Plan por dueño y límites del plan gratis (tarjeta 4.3).
//
// - El plan es del DUEÑO (colección accounts). Sin cuenta = plan gratuito.
// - Los límites de una empresa (sucursales, productos, operarios) los define
//   el plan del dueño que la creó (createdBy).
// - El límite de empresas es del propio dueño: cuenta las empresas activas en
//   las que figura como dueño, ya sea porque las creó o porque lo invitaron.
//
// Los límites solo frenan CREAR (o reactivar) cosas nuevas: si un dueño baja
// de plan y ya tenía más, no se le borra nada.
//
// Nota: el chequeo es "contar y después crear", sin transacción. Dos altas
// exactamente simultáneas podrían pasarse por uno; para un límite comercial
// es aceptable.

// ==========================================
// PLAN
// ==========================================

/**
 * Plan del dueño.
 * @param {string} clerkUserId
 * @returns {Promise<string>} Clave del plan ('gratuito', 'esencial', 'plus').
 */
const getOwnerPlan = async (clerkUserId) => {
    const account = await Account.findOne({ clerkUserId }).select('plan').lean();
    return (account && PLANS[account.plan]) ? account.plan : PLAN_DEFAULT;
};

/**
 * Plan que rige en una empresa: el del dueño que la creó.
 * @param {string} orgId
 * @returns {Promise<string>}
 */
const getOrganizationPlan = async (orgId) => {
    requireOrgId(orgId);
    const org = await Organization.findById(orgId).select('createdBy').lean();
    if (!org) throw new AppError(404, 'Empresa no encontrada');
    return getOwnerPlan(org.createdBy);
};

/**
 * Si el plan que rige en la empresa incluye una función (ver `funciones` en
 * config/plans.js), por ejemplo 'avisosStock'.
 * @param {string} orgId
 * @param {string} funcion
 * @returns {Promise<boolean>}
 */
const orgTieneFuncion = async (orgId, funcion) => {
    const plan = await getOrganizationPlan(orgId);
    return Boolean(PLANS[plan]?.funciones?.[funcion]);
};

/**
 * Corta con 403 PLAN_FEATURE si el plan de la empresa no incluye la función.
 * @param {string} orgId
 * @param {string} funcion
 * @param {string} descripcion Qué se intentó usar, para el mensaje.
 * @throws {Error} 403 PLAN_FEATURE.
 */
const assertOrgTieneFuncion = async (orgId, funcion, descripcion) => {
    if (!(await orgTieneFuncion(orgId, funcion))) {
        throw new AppError(403, `${descripcion} es una función de los planes pagos. Pasate a un plan pago para usarla.`, 'PLAN_FEATURE');
    }
};

/**
 * Crea la cuenta del dueño si no existe (plan gratuito) y completa su email.
 * Se llama al entrar (GET /api/organizations/me).
 * @param {string} clerkUserId
 * @param {string} [email]
 */
const ensureAccount = async (clerkUserId, email) => {
    const set = email ? { email: String(email).toLowerCase().trim() } : {};
    await Account.updateOne(
        { clerkUserId },
        { $setOnInsert: { clerkUserId, plan: PLAN_DEFAULT }, ...(email ? { $set: set } : {}) },
        { upsert: true }
    );
};

/**
 * Cambia el plan de un dueño (por ahora a mano, hasta que haya cobro).
 * @param {{ clerkUserId?: string, email?: string }} quien
 * @param {string} plan
 * @returns {Promise<Object>} Cuenta actualizada.
 */
const setOwnerPlan = async ({ clerkUserId, email }, plan) => {
    if (!PLANS[plan]) throw new AppError(400, `Plan inválido. Opciones: ${Object.keys(PLANS).join(', ')}`);
    if (clerkUserId) {
        return Account.findOneAndUpdate(
            { clerkUserId },
            { $set: { plan }, $setOnInsert: { clerkUserId } },
            { upsert: true, returnDocument: 'after' }
        );
    }
    const account = await Account.findOneAndUpdate(
        { email: String(email || '').toLowerCase().trim() },
        { $set: { plan } },
        { returnDocument: 'after' }
    );
    if (!account) throw new AppError(404, 'No hay ningún dueño con ese email (tiene que haber entrado al menos una vez)');
    return account;
};

// ==========================================
// USO Y LÍMITES
// ==========================================

// Cuántos hay hoy de cada recurso.
const CONTADORES = {
    organizations: ({ clerkUserId }) =>
        Organization.countDocuments({ 'owners.clerkUserId': clerkUserId, active: true }),
    branches: ({ orgId }) => Branch.countDocuments({ orgId, active: true }),
    articles: ({ orgId }) => Article.countDocuments({ orgId, active: true }),
    operators: ({ orgId }) => User.countDocuments({ orgId, active: true })
};

const errorLimite = (recurso, plan, limite) => {
    const { singular, plural } = RECURSOS[recurso];
    const err = new AppError(
        403,
        `Tu plan ${PLANS[plan].nombre} permite hasta ${limite} ${limite === 1 ? singular : plural}. ` +
        'Pasate a un plan pago para agregar más.',
        'PLAN_LIMIT'
    );
    err.details = { resource: recurso, plan, limit: limite, upgradeRequired: true };
    return err;
};

/**
 * Verifica que la empresa pueda sumar uno más del recurso según su plan.
 * @param {string} orgId
 * @param {'branches'|'articles'|'operators'} recurso
 * @throws {Error} 403 PLAN_LIMIT si ya llegó al límite.
 */
const assertOrgCanAdd = async (orgId, recurso) => {
    requireOrgId(orgId);
    const plan = await getOrganizationPlan(orgId);
    const limite = PLANS[plan].limites[recurso];
    if (limite === null || limite === undefined) return;
    const actuales = await CONTADORES[recurso]({ orgId });
    if (actuales >= limite) throw errorLimite(recurso, plan, limite);
};

/**
 * ¿Puede el dueño sumar una empresa más (crearla o aceptar una invitación)?
 * @param {string} clerkUserId
 * @returns {Promise<boolean>}
 */
const ownerCanAddOrganization = async (clerkUserId) => {
    const plan = await getOwnerPlan(clerkUserId);
    const limite = PLANS[plan].limites.organizations;
    if (limite === null || limite === undefined) return true;
    return (await CONTADORES.organizations({ clerkUserId })) < limite;
};

/**
 * Igual que ownerCanAddOrganization, pero tira el error con el mensaje.
 * @param {string} clerkUserId
 * @throws {Error} 403 PLAN_LIMIT
 */
const assertOwnerCanAddOrganization = async (clerkUserId) => {
    if (await ownerCanAddOrganization(clerkUserId)) return;
    const plan = await getOwnerPlan(clerkUserId);
    throw errorLimite('organizations', plan, PLANS[plan].limites.organizations);
};

/**
 * Plan y uso de la empresa elegida y del dueño, para mostrar en el panel.
 * @param {string} orgId
 * @param {string} clerkUserId Dueño logueado.
 */
const getPlanUsage = async (orgId, clerkUserId) => {
    requireOrgId(orgId);
    const [planEmpresa, planDueno] = await Promise.all([getOrganizationPlan(orgId), getOwnerPlan(clerkUserId)]);
    const limitesEmpresa = PLANS[planEmpresa].limites;
    const uso = {};
    for (const recurso of ['branches', 'articles', 'operators']) {
        uso[recurso] = { used: await CONTADORES[recurso]({ orgId }), limit: limitesEmpresa[recurso] };
    }
    uso.organizations = {
        used: await CONTADORES.organizations({ clerkUserId }),
        limit: PLANS[planDueno].limites.organizations
    };
    return {
        organizationPlan: { key: planEmpresa, name: PLANS[planEmpresa].nombre },
        ownerPlan: { key: planDueno, name: PLANS[planDueno].nombre },
        usage: uso
    };
};

module.exports = {
    getOwnerPlan,
    getOrganizationPlan,
    orgTieneFuncion,
    assertOrgTieneFuncion,
    ensureAccount,
    setOwnerPlan,
    assertOrgCanAdd,
    ownerCanAddOrganization,
    assertOwnerCanAddOrganization,
    getPlanUsage
};
