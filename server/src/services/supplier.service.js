const { Supplier } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');

// Gestión de proveedores de la empresa. Todas las funciones reciben `orgId`
// como primer parámetro y lo aplican en cada consulta.

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista los proveedores activos de la empresa, ordenados por nombre.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @returns {Promise<Array>} Proveedores activos.
 */
const getAllSuppliers = async (orgId) => {
    requireOrgId(orgId);
    return Supplier.find({ orgId, active: true }).sort({ name: 1 });
};

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Crea un proveedor nuevo.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} data Datos del proveedor.
 * @returns {Promise<Object>} Proveedor creado.
 * @throws {Error} 400 si falta el nombre o ya existe un proveedor con ese nombre.
 */
const createSupplier = async (orgId, { name, contactName, phone, email, address, cuit, notes }) => {
    requireOrgId(orgId);
    if (!name || !name.trim()) {
        throw new AppError(400, 'El nombre del proveedor es obligatorio');
    }
    try {
        return await Supplier.create({
            orgId, name: name.trim(), contactName, phone, email, address, cuit, notes
        });
    } catch (error) {
        // Este 400 con mensaje propio es distinto al 409 genérico de
        // duplicados: al crear, un nombre repetido es un error de validación
        // esperable en el formulario (no un conflicto de concurrencia).
        if (error.code === 11000) {
            throw new AppError(400, 'Ya existe un proveedor con ese nombre');
        }
        throw error;
    }
};

// ==========================================
// ACTUALIZACIÓN
// ==========================================

/**
 * Actualiza los datos de un proveedor existente.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId del proveedor.
 * @param {Object} data Datos a actualizar.
 * @returns {Promise<Object>} Proveedor actualizado.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const updateSupplier = async (orgId, id, { name, contactName, phone, email, address, cuit, notes }) => {
    requireOrgId(orgId);
    const supplier = await Supplier.findOneAndUpdate(
        { _id: id, orgId },
        { name, contactName, phone, email, address, cuit, notes },
        { returnDocument: 'after', runValidators: true }
    );
    if (!supplier) throw new AppError(404, 'Proveedor no encontrado');
    return supplier;
};

// ==========================================
// BAJA
// ==========================================

/**
 * Da de baja lógica un proveedor: deja de aparecer al cargar compras pero
 * su historial queda.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId del proveedor.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const deactivateSupplier = async (orgId, id) => {
    requireOrgId(orgId);
    const supplier = await Supplier.findOneAndUpdate(
        { _id: id, orgId },
        { active: false },
        { returnDocument: 'after' }
    );
    if (!supplier) throw new AppError(404, 'Proveedor no encontrado');
};

module.exports = { getAllSuppliers, createSupplier, updateSupplier, deactivateSupplier };
