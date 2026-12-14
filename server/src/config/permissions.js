// Catálogo de PERMISOS del sistema (decisión 3). Es una lista fija, definida
// en el código: el dueño arma sus roles eligiendo de este catálogo y no puede
// inventar permisos, porque cada uno tiene que estar controlado en el back
// con requirePermission('<código>') (middlewares/requirePermission.js).
//
// Formato del código: '<área>.<acción>', en minúsculas.
//
// Reemplaza de a poco a los "accesos" por operario (config/accessCodes.js):
//   articles  -> articulos.gestionar     branches -> sucursales.gestionar
//   suppliers -> proveedores.gestionar   purchases -> compras.crear
//   notes     -> notas.gestionar         stats    -> reportes.ver
//   users     -> usuarios.gestionar      access   -> roles.gestionar
// Los permisos de punto de venta y caja (pos.vender, caja.operar) hoy son
// implícitos para todo operario; con los roles pasan a ser explícitos.
const PERMISSIONS = [
    // Punto de venta
    { code: 'pos.vender', label: 'Vender en el punto de venta', group: 'Punto de venta' },

    // Caja
    { code: 'caja.operar', label: 'Abrir y cerrar la caja y registrar movimientos', group: 'Caja' },

    // Ventas
    { code: 'ventas.anular', label: 'Anular ventas', group: 'Ventas' },

    // Stock
    { code: 'stock.ver', label: 'Ver el stock', group: 'Stock' },
    { code: 'stock.ajustar', label: 'Ajustar el stock', group: 'Stock' },
    { code: 'stock.ingreso_rapido', label: 'Hacer un ingreso rápido de mercadería', group: 'Stock' },

    // Precios y costos
    { code: 'precios.editar', label: 'Editar los precios de venta', group: 'Precios y costos' },
    { code: 'costos.ver', label: 'Ver los costos y los márgenes', group: 'Precios y costos' },

    // Compras
    { code: 'compras.crear', label: 'Registrar compras', group: 'Compras' },

    // Reportes
    { code: 'reportes.ver', label: 'Ver reportes y estadísticas', group: 'Reportes' },

    // Administración
    { code: 'articulos.gestionar', label: 'Gestionar artículos y categorías', group: 'Administración' },
    { code: 'sucursales.gestionar', label: 'Gestionar sucursales', group: 'Administración' },
    { code: 'proveedores.gestionar', label: 'Gestionar proveedores', group: 'Administración' },
    { code: 'notas.gestionar', label: 'Ver y resolver las notas de los operarios', group: 'Administración' },
    { code: 'usuarios.gestionar', label: 'Gestionar usuarios', group: 'Administración' },
    { code: 'roles.gestionar', label: 'Gestionar roles y permisos', group: 'Administración' }
];

const PERMISSION_CODES = PERMISSIONS.map((p) => p.code);

// true si el código existe en el catálogo.
const isPermission = (code) => PERMISSION_CODES.includes(code);

module.exports = { PERMISSIONS, PERMISSION_CODES, isPermission };
