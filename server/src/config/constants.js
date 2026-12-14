// Métodos de pago aceptados (definidos con el cliente).
const PAYMENT_METHODS = ['efectivo', 'transferencia', 'mercadopago', 'tarjeta'];

// Zona horaria del negocio (decisión 9). Define dónde empieza y termina
// "el día" y "el mes" en reportes y ventas del día, sin importar en qué
// zona horaria corra el server.
const TIMEZONE = 'America/Argentina/Cordoba';

// Tipos de movimiento de stock (tarjetas 3.1 y 3.2). Las tarjetas 3.3 y 4.1
// suman los suyos (anulación, devolución, vencimiento).
const STOCK_MOVEMENT_TYPES = ['compra', 'venta', 'ajuste', 'ingreso_manual', 'baja', 'ingreso_rapido'];

// Estados de una compra (tarjeta 3.2). en_revision = apartada: no suma
// stock, no cambia costos ni registra el pago hasta que alguien la confirma.
const PURCHASE_STATUS = ['confirmada', 'en_revision'];

module.exports = { PAYMENT_METHODS, TIMEZONE, STOCK_MOVEMENT_TYPES, PURCHASE_STATUS };
