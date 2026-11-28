const mongoose = require('mongoose');

/**
 * Convierte un id (string u ObjectId) a ObjectId.
 * Hace falta en los aggregate: ahí Mongoose no convierte los tipos solo, y un
 * orgId que llega como string del token no matchearía con el ObjectId guardado.
 * @param {string|import('mongoose').Types.ObjectId} value
 * @returns {import('mongoose').Types.ObjectId}
 */
const oid = (value) => new mongoose.Types.ObjectId(String(value));

module.exports = { oid };
