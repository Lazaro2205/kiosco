// Métodos de pago aceptados (definidos con el cliente).
const PAYMENT_METHODS = ['efectivo', 'transferencia', 'mercadopago', 'tarjeta'];

// Zona horaria del negocio (decisión 9). Define dónde empieza y termina
// "el día" y "el mes" en reportes y ventas del día, sin importar en qué
// zona horaria corra el server.
const TIMEZONE = 'America/Argentina/Cordoba';

module.exports = { PAYMENT_METHODS, TIMEZONE };
