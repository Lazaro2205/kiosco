const { Schema, model } = require('mongoose');
const { PAYMENT_METHODS } = require('../config/constants');

// Devolución de una venta (tarjeta 3.3): el cliente vuelve después y devuelve
// todo o parte de lo que compró. Es un documento propio, numerado por empresa
// como las ventas: cuando exista la facturación, de acá sale la nota de
// crédito.
//
// Cada ítem dice si volvió al stock (restocked) o si vino dañado. Lo dañado
// no vuelve al stock y queda registrado acá como pérdida al costo de la venta
// (costAtSale * quantity).
const saleReturnItemSchema = new Schema({
    articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
    code: String,
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },   // el de la venta
    costAtSale: { type: Number, default: 0 },              // el de la venta
    restocked: { type: Boolean, required: true }
}, { _id: false });

const saleReturnSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale', required: true },
    saleNumber: { type: Number, required: true },
    number: { type: Number, required: true },        // correlativo por empresa
    items: { type: [saleReturnItemSchema], required: true },
    total: { type: Number, required: true, min: 0 }, // lo que se le devolvió al cliente
    // Medio con el que se devolvió la plata. Por defecto el de la venta.
    refundMethod: { type: String, enum: PAYMENT_METHODS, required: true },
    reason: { type: String, trim: true },
    // Caja abierta de la sucursal al momento de la devolución. Obligatoria si
    // se devolvió en efectivo: ese efectivo sale de esta caja y su cierre lo
    // descuenta del esperado.
    cashSessionId: { type: Schema.Types.ObjectId, ref: 'CashSession' },
    by: {
        kind: { type: String, enum: ['owner', 'operator', 'sistema'], required: true },
        id: { type: String },
        name: { type: String }
    },
    fiscal: {
        receiptType: { type: String, default: 'X' },  // X = comprobante interno
        pointOfSale: { type: Number },
        cae: { type: String },
        caeExpiry: { type: Date }
    }
}, { timestamps: true });

saleReturnSchema.index({ orgId: 1, saleId: 1 });
saleReturnSchema.index({ orgId: 1, branchId: 1, cashSessionId: 1 });
saleReturnSchema.index({ orgId: 1, createdAt: -1 });
saleReturnSchema.index({ orgId: 1, number: 1 }, { unique: true });

module.exports = model('SaleReturn', saleReturnSchema);
