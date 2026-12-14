const { Schema, model } = require('mongoose');

// Libro diario: cada movimiento de dinero deja un asiento con trazabilidad
// hacia su origen (venta, compra, cierre de caja, nota, anulación, devolución
// o manual). Es la base del módulo de contabilización/estadísticas.
//
// Los asientos no se borran. Al anular una venta (tarjeta 3.3) su ingreso
// queda marcado con voided y se agrega un egreso inverso (source 'anulacion'):
// el libro muestra los dos, y las estadísticas ignoran a ambos.
const ledgerEntrySchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch' },
    type: { type: String, enum: ['ingreso', 'egreso'], required: true },
    source: { type: String, enum: ['venta', 'compra', 'cierre_caja', 'nota', 'anulacion', 'devolucion', 'manual'], required: true },
    concept: { type: String, required: true },
    amount: { type: Number, required: true, min: 0 },
    paymentMethod: { type: String },
    saleId: { type: Schema.Types.ObjectId, ref: 'Sale' },
    saleReturnId: { type: Schema.Types.ObjectId, ref: 'SaleReturn' },
    // true en el ingreso de una venta anulada (tarjeta 3.3).
    voided: { type: Boolean },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase' },
    cashSessionId: { type: Schema.Types.ObjectId, ref: 'CashSession' }
}, { timestamps: true });

ledgerEntrySchema.index({ orgId: 1, createdAt: -1 });
ledgerEntrySchema.index({ orgId: 1, branchId: 1, createdAt: -1 });
ledgerEntrySchema.index({ orgId: 1, cashSessionId: 1 });

module.exports = model('LedgerEntry', ledgerEntrySchema);
