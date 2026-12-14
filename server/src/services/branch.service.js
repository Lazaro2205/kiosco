const { Branch, User } = require('../models');
const { AppError } = require('../middlewares/error');
const { assertOrgCanAdd } = require('./plan.service');
const { requireOrgId } = require('../utils/orgScope');

// Gestión de sucursales de la empresa. Todas las funciones reciben `orgId`
// como primer parámetro y lo aplican en cada consulta.

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista las sucursales activas de la empresa, ordenadas por nombre.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @returns {Promise<Array>} Sucursales activas.
 */
const getAllBranches = async (orgId) => {
    requireOrgId(orgId);
    return Branch.find({ orgId, active: true }).sort({ name: 1 });
};

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Crea una sucursal nueva.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} data Datos de la sucursal: { name, address, phone }.
 * @returns {Promise<Object>} Sucursal creada.
 * @throws {Error} 400 si falta el nombre; 403 PLAN_LIMIT si el plan no permite más.
 */
const createBranch = async (orgId, { name, address, phone }) => {
    requireOrgId(orgId);
    if (!name || !name.trim()) {
        throw new AppError(400, 'El nombre de la sucursal es obligatorio');
    }
    await assertOrgCanAdd(orgId, 'branches');   // plan gratis: 1 sucursal (tarjeta 4.3)
    return Branch.create({ orgId, name: name.trim(), address, phone });
};

// ==========================================
// ACTUALIZACIÓN
// ==========================================

/**
 * Actualiza los datos de una sucursal existente.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId de la sucursal.
 * @param {Object} data Datos a actualizar: { name, address, phone }.
 * @returns {Promise<Object>} Sucursal actualizada.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const updateBranch = async (orgId, id, { name, address, phone }) => {
    requireOrgId(orgId);
    const branch = await Branch.findOneAndUpdate(
        { _id: id, orgId },
        { name, address, phone },
        { returnDocument: 'after', runValidators: true }
    );
    if (!branch) throw new AppError(404, 'Sucursal no encontrada');
    return branch;
};

// ==========================================
// BAJA
// ==========================================

/**
 * Da de baja lógica una sucursal: deja de operar pero su historial queda.
 * Se desasigna de los operarios de la empresa para que no aparezca al loguear.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId de la sucursal.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const deactivateBranch = async (orgId, id) => {
    requireOrgId(orgId);
    const branch = await Branch.findOneAndUpdate(
        { _id: id, orgId },
        { active: false },
        { returnDocument: 'after' }
    );
    if (!branch) throw new AppError(404, 'Sucursal no encontrada');
    // La desasignamos de los operarios de esta empresa para que no aparezca al loguear.
    await User.updateMany({ orgId, branchIds: branch._id }, { $pull: { branchIds: branch._id } });
};

module.exports = { getAllBranches, createBranch, updateBranch, deactivateBranch };
