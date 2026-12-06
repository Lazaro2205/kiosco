const { Schema, model } = require('mongoose');
const { STOCK_MOVEMENT_TYPES } = require('../config/constants');

// Historial de stock (tarjeta 3.1): cada cambio de existencias deja un
// movimiento, guardado en la misma transacción que el cambio. BranchStock
// dice cuánto hay; esta colección dice por qué.
//
// Tipos: compra, venta, ajuste (el dueño fija un valor), ingreso_manual
// (suma sin compra, ej. con el escáner) y baja (resta sin venta).
const stockMovementSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
    type: { type: String, enum: STOCK_MOVEMENT_TYPES, required: true },
    // Cuánto cambió: positivo entra, negativo sale.
    quantity: { type: Number, required: true },
    // Cómo quedó el stock después del movimiento.
    stockAfter: { type: Number, required: true },
    // Costo unitario: el de la compra, o el promedio vigente en ventas,
    // ajustes y bajas (sirve para valuar faltantes y pérdidas).
    unitCost: { type: Number },
    reason: { type: String, trim: true },
    // Quién lo hizo. kind: owner (dueño, id de Clerk), operator (id de
    // User) o sistema (seed, scripts).
    by: {
        kind: { type: String, enum: ['owner', 'operator', 'sistema'], required: true },
        id: { type: String },
        name: { type: String }
    },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase' },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale' }
}, { timestamps: { createdAt: true, updatedAt: false } });

// Historial de un artículo en una sucursal, y de toda la empresa por fecha.
stockMovementSchema.index({ orgId: 1, branchId: 1, articleId: 1, createdAt: -1 });
stockMovementSchema.index({ orgId: 1, createdAt: -1 });

module.exports = model('StockMovement', stockMovementSchema);
