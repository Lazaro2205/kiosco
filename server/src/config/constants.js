// Métodos de pago aceptados (definidos con el cliente).
const PAYMENT_METHODS = ['efectivo', 'transferencia', 'mercadopago', 'tarjeta'];

// Zona horaria del negocio (decisión 9). Define dónde empieza y termina
// "el día" y "el mes" en reportes y ventas del día, sin importar en qué
// zona horaria corra el server.
const TIMEZONE = 'America/Argentina/Cordoba';

// Tipos de movimiento de stock (tarjetas 3.1, 3.2, 3.3 y 4.1).
// anulacion: vuelve el stock de una venta anulada. devolucion: vuelve el
// stock de lo que el cliente devolvió en buen estado. vencimiento: baja de
// unidades vencidas de un lote, como pérdida al costo.
const STOCK_MOVEMENT_TYPES = ['compra', 'venta', 'ajuste', 'ingreso_manual', 'baja', 'ingreso_rapido', 'anulacion', 'devolucion', 'vencimiento'];

// Estados de una venta (tarjeta 3.3). anulada = corregida por error en el
// mismo turno: queda guardada pero no cuenta en el cierre ni en estadísticas.
const SALE_STATUS = ['completada', 'anulada'];

// Estados de una compra (tarjeta 3.2). en_revision = apartada: no suma
// stock, no cambia costos ni registra el pago hasta que alguien la confirma.
const PURCHASE_STATUS = ['confirmada', 'en_revision'];

module.exports = { PAYMENT_METHODS, TIMEZONE, STOCK_MOVEMENT_TYPES, PURCHASE_STATUS, SALE_STATUS };
