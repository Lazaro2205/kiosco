const { LedgerEntry, Note, Supplier } = require('../models');
const { AppError } = require('../middlewares/error');
const { requireOrgId } = require('../utils/orgScope');

// Las notas las crea un OPERARIO (decisión 6: el empleado le avisa al dueño).
// La nota guarda su sucursal y su autor, y el dueño no tiene ninguno de los
// dos: sin esta guarda, un POST /api/notes del dueño rompía con un 500.
const exigirOperario = (operator) => {
    if (!operator || !operator.userId || !operator.branchId) {
        throw new AppError(403, 'Las notas las crean los operarios; el dueño las recibe y gestiona desde el panel');
    }
};

const VALID_TYPES = ['compra', 'mantenimiento', 'reporte', 'otro'];
const VALID_STATUS = ['pendiente', 'revision', 'aprobada', 'cerrada', 'rechazada'];

// Notas que los operarios envían al propietario (compras a rendir, reportes,
// mantenimiento, etc.) para que las revise y las cierre.

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Crea una nota nueva enviada por un operario.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} operator Operario autenticado (req.operator): { branchId, userId }.
 * @param {Object} payload Datos de la nota: { type, title, description, supplierId, paymentMethod, items }.
 * @returns {Promise<Object>} Nota creada.
 * @throws {Error} 400 si el tipo es inválido, falta título/descripción, o el proveedor no existe.
 */
const createNote = async (orgId, operator, payload) => {
    requireOrgId(orgId);
    exigirOperario(operator);
    const { type, title, description, supplierId, paymentMethod, items = [] } = payload || {};
    let { supplierName } = payload || {};

    if (!VALID_TYPES.includes(type)) {
        throw new AppError(400, 'Tipo de nota inválido');
    }
    if (!title?.trim()) {
        throw new AppError(400, 'La nota requiere un título');
    }
    if (!description?.trim()) {
        throw new AppError(400, 'La nota requiere una descripción');
    }

    // Si viene supplierId, el nombre se toma del proveedor registrado.
    if (supplierId) {
        const proveedor = await Supplier.findOne({ _id: supplierId, orgId });
        if (!proveedor) throw new AppError(400, 'Proveedor inexistente');
        supplierName = proveedor.name;
    }

    const normalizedItems = Array.isArray(items)
        ? items.map((item) => ({
            articleId: item.articleId,
            name: item.name || '',
            quantity: Number(item.quantity || 0),
            unitCost: Number(item.unitCost || 0)
        }))
        : [];

    const total = normalizedItems.reduce(
        (acc, item) => acc + (Number(item.unitCost || 0) * Number(item.quantity || 0)), 0
    );

    return Note.create({
        orgId,
        branchId: operator.branchId,
        createdBy: operator.userId,
        type,
        title: title.trim(),
        description: description.trim(),
        supplierId,
        supplierName: supplierName?.trim(),
        paymentMethod,
        items: normalizedItems,
        total: Math.round(total * 100) / 100,
        status: 'pendiente'
    });
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista las notas de la empresa (vista del propietario), opcionalmente filtradas por sucursal.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} [filter={}]
 * @param {string} [filter.branchId]
 * @returns {Promise<Array>} Notas ordenadas por fecha descendente.
 */
const getAllNotes = async (orgId, { branchId } = {}) => {
    requireOrgId(orgId);
    const filtro = { orgId };
    if (branchId) filtro.branchId = branchId;
    return Note.find(filtro).sort({ createdAt: -1 }).populate('createdBy', 'name username');
};

/**
 * Lista las notas creadas por el operario autenticado.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} operator Operario autenticado: { branchId, userId }.
 * @returns {Promise<Array>} Notas del operario, ordenadas por fecha descendente.
 */
const getNotesByOperator = async (orgId, operator) => {
    requireOrgId(orgId);
    exigirOperario(operator);
    return Note.find({ orgId, branchId: operator.branchId, createdBy: operator.userId })
        .sort({ createdAt: -1 })
        .populate('createdBy', 'name username');
};

// ==========================================
// ACTUALIZACIÓN DE ESTADO
// ==========================================

/**
 * El propietario cambia el estado de una nota. Si la cierra y es una nota
 * de compra, asienta el egreso correspondiente en el libro diario.
 * @param {string|ObjectId} orgId Empresa (del token).
 * @param {Object} owner Propietario autenticado (no usado en la lógica, reservado para auditoría futura).
 * @param {string} id ObjectId de la nota.
 * @param {Object} data { status, ownerComment }
 * @returns {Promise<Object>} Nota actualizada.
 * @throws {Error} 400 si el estado es inválido; 404 si la nota no existe
 *                 (o si es de otra empresa).
 */
const updateNoteStatus = async (orgId, owner, id, { status, ownerComment }) => {
    requireOrgId(orgId);
    if (!VALID_STATUS.includes(status)) {
        throw new AppError(400, 'Estado inválido');
    }

    const note = await Note.findOne({ _id: id, orgId });
    if (!note) throw new AppError(404, 'Nota no encontrada');

    note.status = status;
    if (ownerComment !== undefined) note.ownerComment = ownerComment;

    if (status === 'cerrada' && note.type === 'compra' && !note.ledgerEntryId) {
        const entry = await LedgerEntry.create({
            orgId,
            branchId: note.branchId,
            type: 'egreso',
            source: 'nota',
            concept: `Nota de compra ${note.title}`,
            amount: note.total,
            paymentMethod: note.paymentMethod || 'efectivo',
            purchaseId: null,
            cashSessionId: null
        });
        note.ledgerEntryId = entry._id;
        note.settledAt = new Date();
    }

    await note.save();
    return note;
};

module.exports = { createNote, getAllNotes, getNotesByOperator, updateNoteStatus };
