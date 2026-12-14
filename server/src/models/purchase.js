const { Schema, model } = require('mongoose');
const { PAYMENT_METHODS, PURCHASE_STATUS } = require('../config/constants');

// Compra de mercadería (la registra el propietario). Suma stock a la sucursal
// destino y recalcula el costo promedio ponderado de cada artículo.
const purchaseItemSchema = new Schema({
    articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
    name: String,
    quantity: { type: Number, required: true, min: 1 },
    unitCost: { type: Number, required: true, min: 0 },
    lote: { type: String, trim: true },
    fechaVencimiento: { type: Date },
    // Ingresos rápidos que esta compra cubre (tarjeta 3.2): sus unidades ya
    // están en el stock, así que la compra solo les pone costo y suma la
    // diferencia. quickEntryQty = cuántas unidades suman esos ingresos.
    quickEntryIds: [{ type: Schema.Types.ObjectId, ref: 'StockMovement' }],
    quickEntryQty: { type: Number, default: 0 }
}, { _id: false });

// Quién hace algo y cuándo (mismo formato que el historial de stock).
const actorSchema = new Schema({
    kind: { type: String, enum: ['owner', 'operator', 'sistema'] },
    id: String,
    name: String
}, { _id: false });

const purchaseSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    supplierId: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    // Copia desnormalizada del nombre: el historial no se rompe si el
    // proveedor se edita o se da de baja.
    supplierName: { type: String, trim: true },
    notes: { type: String, trim: true },
    items: { type: [purchaseItemSchema], required: true },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true },
    createdBy: { type: String },  // identificador de quien la registró
    // Compras en revisión (tarjeta 3.2). Una compra en revisión no tocó
    // stock, costos ni contabilidad: se aplica recién al confirmarla.
    status: { type: String, enum: PURCHASE_STATUS, default: 'confirmada' },
    review: {
        reason: { type: String, trim: true },  // por qué quedó apartada
        auto: { type: Boolean },               // true = la apartó el sistema
        requestedBy: actorSchema,
        requestedAt: Date,
        resolvedBy: actorSchema,
        resolvedAt: Date,
        note: { type: String, trim: true }     // cómo se resolvió
    }
}, { timestamps: true });

purchaseSchema.index({ orgId: 1, createdAt: -1 });
purchaseSchema.index({ orgId: 1, branchId: 1, createdAt: -1 });
purchaseSchema.index({ orgId: 1, status: 1, createdAt: -1 });

module.exports = model('Purchase', purchaseSchema);
