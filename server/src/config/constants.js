// Métodos de pago aceptados (definidos con el cliente).
const PAYMENT_METHODS = ['efectivo', 'transferencia', 'mercadopago', 'tarjeta'];

// Zona horaria del negocio (decisión 9). Define dónde empieza y termina
// "el día" y "el mes" en reportes y ventas del día, sin importar en qué
// zona horaria corra el server.
const TIMEZONE = 'America/Argentina/Cordoba';

// Tipos de movimiento de stock (tarjeta 3.1). Las tarjetas 3.2, 3.3 y 4.1
// suman los suyos (ingreso rápido, anulación, devolución, vencimiento).
const STOCK_MOVEMENT_TYPES = ['compra', 'venta', 'ajuste', 'ingreso_manual', 'baja'];

module.exports = { PAYMENT_METHODS, TIMEZONE, STOCK_MOVEMENT_TYPES };
