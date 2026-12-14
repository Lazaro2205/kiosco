const { Schema, model } = require('mongoose');

// Existencia y costo de un artículo en una sucursal.
// avgCost es el costo promedio ponderado: cada compra lo recalcula como
// (qty_con_costo * avgCost + qty_compra * costo_compra) / (qty_con_costo + qty_compra)
// donde qty_con_costo = quantity - pendingCostQty (tarjeta 3.2).
const branchStockSchema = new Schema({
    orgId: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    branchId: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    articleId: { type: Schema.Types.ObjectId, ref: 'Article', required: true },
    quantity: { type: Number, default: 0 },
    avgCost: { type: Number, default: 0 },
    // Unidades que entraron por un ingreso rápido sin costo (tarjeta 3.2).
    // Cuentan en quantity pero no en el costo promedio hasta que una compra
    // las vincula y les pone costo.
    pendingCostQty: { type: Number, default: 0, min: 0 },
    // Stock mínimo (tarjeta 3.2): solo un aviso, nunca bloquea la venta.
    // null = sin mínimo. Se guarda en todos los planes; el aviso es de planes pagos.
    minStock: { type: Number, default: null, min: 0 }
}, { timestamps: true });

branchStockSchema.index({ orgId: 1, branchId: 1, articleId: 1 }, { unique: true });

module.exports = model('BranchStock', branchStockSchema);
