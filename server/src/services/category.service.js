const { Article, Category } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');

// Gestión de categorías de la empresa. La categoría es una entidad propia
// que almacena configuración (como requiereVencimiento). Los artículos la
// referencian por id (`Article.categoryId`), no por nombre.

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista todas las categorías de la empresa, ordenadas por nombre.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @returns {Promise<Array>} Categorías.
 */
const getAllCategories = async (orgId) => {
    requireOrgId(orgId);
    return Category.find({ orgId }).sort({ name: 1 });
};

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Crea una categoría nueva.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} data Datos de la categoría.
 * @returns {Promise<Object>} Categoría creada.
 * @throws {Error} 400 si falta el nombre o ya existe.
 */
const createCategory = async (orgId, { name, requiereVencimiento }) => {
    requireOrgId(orgId);
    if (!name || !name.trim()) {
        throw new AppError(400, 'El nombre de la categoría es obligatorio');
    }
    try {
        return await Category.create({
            orgId,
            name: name.trim(),
            requiereVencimiento: !!requiereVencimiento
        });
    } catch (error) {
        if (error.code === 11000) {
            throw new AppError(400, 'Ya existe una categoría con ese nombre');
        }
        throw error;
    }
};

// ==========================================
// ACTUALIZACIÓN
// ==========================================

/**
 * Actualiza una categoría. Como los artículos la referencian por id, renombrarla
 * no requiere tocar los artículos.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId de la categoría.
 * @param {Object} data Datos a actualizar.
 * @returns {Promise<Object>} Categoría actualizada.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const updateCategory = async (orgId, id, { name, requiereVencimiento }) => {
    requireOrgId(orgId);
    const updates = {};
    if (name !== undefined && name.trim()) updates.name = name.trim();
    if (requiereVencimiento !== undefined) updates.requiereVencimiento = !!requiereVencimiento;

    const updated = await Category.findOneAndUpdate(
        { _id: id, orgId }, updates, { returnDocument: 'after', runValidators: true }
    );
    if (!updated) throw new AppError(404, 'Categoría no encontrada');
    return updated;
};

// ==========================================
// BAJA (soft-delete)
// ==========================================

/**
 * Da de baja una categoría: pone active = false para que no aparezca
 * como opción en la carga/compra de productos, pero los artículos que
 * ya la tenían asignada la conservan.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId de la categoría.
 * @param {boolean} active Nuevo estado (true = reactivar, false = baja).
 * @returns {Promise<Object>} Categoría actualizada.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const toggleCategoryActive = async (orgId, id, active) => {
    requireOrgId(orgId);
    const cat = await Category.findOneAndUpdate(
        { _id: id, orgId },
        { active: !!active },
        { returnDocument: 'after' }
    );
    if (!cat) throw new AppError(404, 'Categoría no encontrada');
    return cat;
};

// ==========================================
// ELIMINACIÓN
// ==========================================

/**
 * Elimina una categoría y quita la referencia de los artículos de la empresa
 * que la tenían.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {string} id ObjectId de la categoría.
 * @throws {Error} 404 si no existe (o si es de otra empresa).
 */
const deleteCategory = async (orgId, id) => {
    requireOrgId(orgId);
    const cat = await Category.findOne({ _id: id, orgId });
    if (!cat) throw new AppError(404, 'Categoría no encontrada');

    // Quitar la categoría de los artículos de esta empresa que la usan
    await Article.updateMany(
        { orgId, categoryId: cat._id },
        { $unset: { categoryId: '' } }
    );

    await Category.deleteOne({ _id: cat._id, orgId });
};

module.exports = { getAllCategories, createCategory, updateCategory, toggleCategoryActive, deleteCategory };
