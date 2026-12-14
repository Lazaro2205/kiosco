const { Schema, model } = require('mongoose');
const { PERMISSION_CODES, isPermission } = require('../config/permissions');

// Rol de una empresa: un nombre y un conjunto de permisos del catálogo
// (config/permissions.js). Cada usuario apunta a un rol con roleId, así que
// cambiar los permisos de un rol cambia los de todos sus usuarios al instante.
// isDefault marca los roles de fábrica ("Cajero" y "Encargado", tarjeta 2.2).
const roleSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true },
    permissions: {
        type: [String],
        default: [],
        // Sin repetidos: ['pos.vender', 'pos.vender'] se guarda una sola vez.
        set: (lista) => (Array.isArray(lista) ? [...new Set(lista)] : lista),
        validate: {
            validator: (lista) => lista.every(isPermission),
            message: () => `Hay permisos que no existen en el catálogo (válidos: ${PERMISSION_CODES.join(', ')})`
        }
    },
    isDefault: { type: Boolean, default: false }
}, { timestamps: true });

// El nombre del rol no se repite dentro de una empresa: dos empresas pueden
// tener cada una su rol "Cajero".
roleSchema.index({ orgId: 1, name: 1 }, { unique: true });

module.exports = model('Role', roleSchema);
