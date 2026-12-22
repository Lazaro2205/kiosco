// Códigos de acceso a los módulos del panel de administración. Cada uno
// representa un punto de menú/grupo de endpoints que el propietario puede
// habilitar o deshabilitar por operario (ver access.service.js). El
// propietario siempre tiene acceso a todo; esta lista es la que se le
// muestra para armar el array de permisos de cada operario.
const ACCESS_CODES = [
    { code: 'articles', label: 'Artículos' },
    { code: 'branches', label: 'Sucursales' },
    { code: 'suppliers', label: 'Proveedores' },
    { code: 'purchases', label: 'Compras' },
    { code: 'notes', label: 'Notas' },
    { code: 'stats', label: 'Estadísticas' },
    { code: 'users', label: 'Operarios' },
    { code: 'access', label: 'Gestión de accesos' },
    // PROVISORIO (tarjeta 3.2): ingreso rápido de mercadería desde la caja.
    // Cuando exista el catálogo de permisos (tarjeta 2.1 de Tobi) pasa a ser
    // el permiso stock.ingreso_rapido.
    { code: 'stock_ingreso_rapido', label: 'Ingreso rápido de stock' },
    // PROVISORIOS (tarjeta 3.3): separados porque un dueño puede querer que
    // el cajero corrija sus errores pero no que devuelva plata. Pasan a ser
    // los permisos ventas.anular y ventas.devolver en la 2.1.
    { code: 'ventas_anular', label: 'Anular ventas del turno' },
    { code: 'ventas_devolver', label: 'Devoluciones de ventas' },
    // PROVISORIO (tarjeta 4.1): dar de baja lo vencido desde la caja. Pasa a
    // ser el permiso stock.vencimientos de la 2.1.
    { code: 'stock_vencimientos', label: 'Baja de mercadería vencida' }
];

const ACCESS_CODE_VALUES = ACCESS_CODES.map(a => a.code);

module.exports = { ACCESS_CODES, ACCESS_CODE_VALUES };
