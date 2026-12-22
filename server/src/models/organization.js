const { Schema, model } = require('mongoose');

// Empresa/organización. Puede tener VARIOS dueños (tarjeta 1.7), todos con
// acceso total: `owners` reemplaza a los viejos ownerClerkId y adminId.
// Cada dueño se identifica por su usuario de Clerk. Un dueño puede estar en
// varias empresas (el plan gratis lo limita a una: tarjeta 4.3).
//
// `ownerInvitations` son los emails invitados como co-dueños que todavía no
// entraron. Al entrar con Clerk con ese email (y verificado), pasan a `owners`.
//
// `code` es el código corto que los operarios usan para loguearse
// (identifica la org sin exponer IDs internos).
const ownerSchema = new Schema({
    clerkUserId: { type: String, required: true },
    email: { type: String, lowercase: true, trim: true },
    addedAt: { type: Date, default: Date.now }
}, { _id: false });

const ownerInvitationSchema = new Schema({
    email: { type: String, required: true, lowercase: true, trim: true },
    invitedBy: { type: String, required: true },   // clerkUserId de quien invitó
    createdAt: { type: Date, default: Date.now }
});

const organizationSchema = new Schema({
    name: { type: String, required: true },
    code: { type: String, required: true, unique: true, uppercase: true },
    owners: {
        type: [ownerSchema],
        validate: {
            validator: (owners) => Array.isArray(owners) && owners.length > 0,
            message: 'La empresa tiene que tener al menos un dueño'
        }
    },
    // Dueño que creó la empresa: es el que define el plan si sus dueños
    // tienen planes distintos (tarjeta 4.3).
    createdBy: { type: String, required: true },
    ownerInvitations: { type: [ownerInvitationSchema], default: [] },
    taxId: { type: String, trim: true },          // CUIT (AFIP-ready)
    ivaCondition: { type: String, trim: true },   // ej: "Responsable Monotributo"
    // Ajustes que elige el dueño. diasAvisoVencimiento: con cuántos días de
    // anticipación avisa lo que vence (tarjeta 4.1; 7 si no eligió).
    settings: {
        diasAvisoVencimiento: { type: Number, min: 0, max: 365 }
    },
    active: { type: Boolean, default: true }
}, { timestamps: true });

// Buscar las empresas de un dueño (en cada request) y las invitaciones
// pendientes de un email (al entrar).
organizationSchema.index({ 'owners.clerkUserId': 1 });
organizationSchema.index({ 'ownerInvitations.email': 1 });

module.exports = model('Organization', organizationSchema);
