const bcrypt = require('bcrypt');
const { Branch, User } = require('../models');
const { AppError } = require('../middlewares/error');
const { assertOrgCanAdd } = require('./plan.service');
const { requireOrgId } = require('../utils/orgScope');

const MIN_PASSWORD_LENGTH = 4;

// Gestión de operarios (usuarios) de la empresa. Todas las funciones reciben
// `orgId` como primer parámetro y lo aplican en cada consulta.

// Valida que todas las sucursales a asignar existan Y sean de esta empresa:
// sin el filtro por orgId, un dueño podría asignar sucursales de otra empresa.
const validarBranches = async (orgId, branchIds = []) => {
    if (!branchIds.length) return [];
    const propias = await Branch.find({ orgId, _id: { $in: branchIds }, active: true }).select('_id');
    return propias.map(b => b._id);
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista todos los operarios de la empresa, sin exponer el hash de contraseña.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @returns {Promise<Array>} Operarios con sus sucursales populadas.
 */
const getAllUsers = async (orgId) => {
    requireOrgId(orgId);
    return User.find({ orgId })
        .select('-passwordHash')
        .populate('branchIds', 'name')
        .sort({ name: 1 });
};

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Crea un operario nuevo con usuario, clave y sucursales asignadas.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} data Datos: { username, password, name, branchIds }.
 * @returns {Promise<Object>} Operario creado, sin el hash de contraseña.
 * @throws {Error} 400 si faltan datos o la contraseña es muy corta.
 */
const createUser = async (orgId, { username, password, name, branchIds }) => {
    requireOrgId(orgId);
    if (!username || !password || !name) {
        throw new AppError(400, 'Faltan usuario, contraseña o nombre');
    }
    if (String(password).length < MIN_PASSWORD_LENGTH) {
        throw new AppError(400, 'La contraseña debe tener al menos 4 caracteres');
    }
    await assertOrgCanAdd(orgId, 'operators');   // plan gratis: 2 operarios (tarjeta 4.3)

    const user = await User.create({
        orgId,
        username: String(username).toLowerCase().trim(),
        passwordHash: await bcrypt.hash(String(password), 10),
        name: name.trim(),
        branchIds: await validarBranches(orgId, branchIds)
    });

    const { passwordHash, ...safe } = user.toObject();
    return safe;
};

// ==========================================
// ACTUALIZACIÓN
// ==========================================

/**
 * Edita un operario: nombre, sucursales, estado y (opcional) resetea la clave.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId del operario.
 * @param {Object} data Datos: { name, branchIds, active, newPassword }.
 * @returns {Promise<Object>} Operario actualizado, sin el hash de contraseña.
 * @throws {Error} 400 si la nueva contraseña es muy corta; 404 si no existe
 *                 (o si es de otra empresa).
 */
const updateUser = async (orgId, id, { name, branchIds, active, newPassword }) => {
    requireOrgId(orgId);
    const update = {};
    if (name !== undefined) update.name = name;
    if (active !== undefined) update.active = active;
    // Reactivar un operario cuenta como sumar uno (límite del plan, tarjeta 4.3).
    if (active === true && await User.exists({ _id: id, orgId, active: false })) {
        await assertOrgCanAdd(orgId, 'operators');
    }
    if (branchIds !== undefined) update.branchIds = await validarBranches(orgId, branchIds);
    if (newPassword) {
        if (String(newPassword).length < MIN_PASSWORD_LENGTH) {
            throw new AppError(400, 'La contraseña debe tener al menos 4 caracteres');
        }
        update.passwordHash = await bcrypt.hash(String(newPassword), 10);
    }

    const user = await User.findOneAndUpdate(
        { _id: id, orgId },
        update,
        { returnDocument: 'after', runValidators: true }
    ).select('-passwordHash');

    if (!user) throw new AppError(404, 'Operario no encontrado');
    return user;
};

module.exports = { getAllUsers, createUser, updateUser };
