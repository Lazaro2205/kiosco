const { Schema, model } = require('mongoose');

// Lote de un artículo en una sucursal (tarjeta 4.1): unidades con una misma
// fecha de vencimiento. Solo se crean para artículos de rubros marcados con
// requiereVencimiento.
//
// BranchStock sigue siendo el stock total. Los lotes de un artículo en una
// sucursal nunca suman más que ese total: la diferencia es "stock sin lote"
// (lo que había antes de la 4.1, ingresos rápidos sin fecha, ajustes).
//
// Un lote se identifica por artículo, sucursal, vencimiento y código (el
// código es opcional: las boletas no lo traen). Un lote que queda en 0 no se
// borra: una anulación o devolución puede devolverle unidades.
const stockLotSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
    // Día de vencimiento: 00:00 de ese día en hora de Argentina, guardado en UTC.
    expiresAt: { type: Date, required: true },
    code: { type: String, trim: true, default: null },
    quantity: { type: Number, required: true, min: 0, default: 0 },
    // Costo de la compra o del ingreso que lo creó. Informativo: el costo de
    // la mercadería sigue siendo el promedio ponderado de BranchStock.
    unitCost: { type: Number },
    purchaseId: { type: Schema.Types.ObjectId, ref: 'Purchase' }
}, { timestamps: true });

stockLotSchema.index(
    { orgId: 1, branchId: 1, articleId: 1, expiresAt: 1, code: 1 },
    { unique: true }
);
// Lo que vence pronto en una sucursal.
stockLotSchema.index({ orgId: 1, branchId: 1, expiresAt: 1 });

module.exports = model('StockLot', stockLotSchema);
