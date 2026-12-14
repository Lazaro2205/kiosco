const { Schema, model } = require('mongoose');
const { PLAN_VALUES, PLAN_DEFAULT } = require('../config/plans');

// Cuenta del DUEÑO (tarjeta 4.3): guarda su plan. El plan es por dueño, no
// por empresa: todas sus empresas lo usan (ver config/plans.js). Un dueño sin
// cuenta todavía está en el plan gratuito.
const accountSchema = new Schema({
    clerkUserId: { type: String, required: true, unique: true },
    email: { type: String, lowercase: true, trim: true },
    plan: { type: String, enum: PLAN_VALUES, default: PLAN_DEFAULT }
}, { timestamps: true });

accountSchema.index({ email: 1 });

module.exports = model('Account', accountSchema);
