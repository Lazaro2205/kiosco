const { Schema, model } = require('mongoose');
const { PAYMENT_METHODS, SALE_STATUS } = require('../config/constants');

// Venta registrada por un operario dentro de una caja abierta.
// Cada ítem guarda costAtSale (costo promedio al momento de vender): eso
// permite calcular el margen real con costeo promedio ponderado aunque el
// costo cambie después. Los ítems de artículos con lotes guardan de qué
// lotes salieron (tarjeta 4.1). El bloque fiscal deja el modelo listo para AFIP/ARCA
// sin migraciones: hoy los comprobantes son internos (tipo 'X').
const saleItemSchema = new Schema({
    articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
    code: String,
    name: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true, min: 0 },
    costAtSale: { type: Number, default: 0 },
    // true si al vender había unidades de un ingreso rápido sin costo
    // (tarjeta 3.2): costAtSale es provisorio y la ganancia también.
    costPending: { type: Boolean, default: false },
    // Devoluciones (tarjeta 3.3): cuántas unidades de esta línea ya se
    // devolvieron, y de esas cuántas vinieron dañadas (no volvieron al stock).
    // Nunca pueden superar quantity.
    returnedQty: { type: Number, default: 0, min: 0 },
    returnedDamagedQty: { type: Number, default: 0, min: 0 },
    // Lotes (tarjeta 4.1): de qué lotes salieron las unidades, para que una
    // anulación o devolución vuelva al mismo lote. Lo que no figura salió del
    // stock sin lote. returnedQty cuenta lo ya devuelto de cada lote.
    lots: {
        type: [{
            lotId: { type: Schema.Types.ObjectId, ref: 'StockLot', required: true },
            expiresAt: { type: Date },
            quantity: { type: Number, required: true, min: 0 },
            returnedQty: { type: Number, default: 0, min: 0 }
        }],
        default: undefined
    },
    // true si alguna unidad salió de un lote ya vencido: la góndola no
    // coincide con el sistema (tarjeta 4.1). No bloquea la venta.
    expiredLot: { type: Boolean }
}, { _id: false });

// Quién anuló la venta, cuándo y por qué (tarjeta 3.3).
const voidSchema = new Schema({
    at: { type: Date, required: true },
    by: {
        kind: { type: String, enum: ['owner', 'operator', 'sistema'], required: true },
        id: { type: String },
        name: { type: String }
    },
    reason: { type: String, required: true, trim: true }
}, { _id: false });

const saleSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    cashSessionId: { type: Schema.Types.ObjectId, ref: 'CashSession', required: true },
    operatorId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    number: { type: Number, required: true },        // correlativo por empresa
    items: { type: [saleItemSchema], required: true },
    total: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String, enum: PAYMENT_METHODS, required: true },
    // completada o anulada (tarjeta 3.3). Las ventas anteriores a la 3.3 no
    // tienen el campo: por eso los filtros usan status: { $ne: 'anulada' }.
    status: { type: String, enum: SALE_STATUS, default: 'completada' },
    voided: { type: voidSchema },
    fiscal: {
        receiptType: { type: String, default: 'X' },  // X = comprobante interno
        pointOfSale: { type: Number },
        cae: { type: String },
        caeExpiry: { type: Date },
        customerName: { type: String },
        customerTaxId: { type: String }
    }
}, { timestamps: true });

saleSchema.index({ orgId: 1, createdAt: -1 });
saleSchema.index({ orgId: 1, branchId: 1, cashSessionId: 1 });
// El número correlativo de venta no se repite dentro de una empresa.
saleSchema.index({ orgId: 1, number: 1 }, { unique: true });

module.exports = model('Sale', saleSchema);
