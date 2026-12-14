# Changelog

Registro de los cambios del proyecto. Quien mergea un PR actualiza este archivo y la documentación que corresponda. Cada entrada indica entre paréntesis la tarjeta del tablero. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [Sin publicar]

### Agregado

- Una sola base de datos para todas las empresas, aisladas por `orgId` (decisión 1). `utils/orgScope.js` corta con error si un service se llama sin `orgId` (1.3).
- Tests con `node:test` y `mongodb-memory-server`, que corren con `npm test` sin tocar Atlas: reglas de venta, caja y compra, fechas en hora de Argentina, y separación entre dos empresas por módulo, incluidos usuarios, accesos, sucursales, categorías, proveedores y notas (1.3 y 1.5).
- `config/memoryDb.js`: MongoDB en memoria con replica set, para desarrollar sin Atlas y para los tests (1.5).
- Seed demo completo de la empresa `DEMO01`, con compras reales, y `npm run seed:reset`, que la borra con todos sus datos y la vuelve a crear sin tocar otras empresas (1.4).
- `utils/dates.js`, con los límites del día en la zona horaria `America/Argentina/Cordoba`, y `utils/ids.js`, para convertir ids en los `aggregate` (1.10 y 1.2).
- `server/.env.example` y `client/.env.example` sin valores reales, y un README con la puesta en marcha paso a paso, la tabla de variables, los scripts, los problemas comunes, los planes y la hoja de ruta (0.4).
- `docs/decisiones/`: un archivo por cada una de las 11 decisiones del equipo (0.5).
- Este `CHANGELOG.md` (0.5).
- Catálogo de permisos fijos en el código (`config/permissions.js`), colección `roles` (`orgId`, `name`, `permissions`, `isDefault`, con nombre único por empresa) y middleware `requirePermission('<permiso>')`: el dueño pasa siempre; el operario necesita un rol con ese permiso, que se lee de la base en cada request. `GET /api/roles/permissions` devuelve el catálogo y exige `roles.gestionar` (2.1).
- Campo opcional `roleId` en los usuarios, para asignarles un rol (2.1).

### Cambiado

- Todos los modelos tienen `orgId` obligatorio y sus índices únicos incluyen la empresa: dos empresas pueden repetir código de artículo, código de barras, usuario o nombre de sucursal. La categoría de un artículo se guarda por id (1.1).
- Todos los services reciben `orgId` como primer parámetro y lo usan en cada consulta; los controllers lo toman de `req.orgId`, que sale del token (1.2 y 1.3).
- El día y el mes de los reportes y de "ventas del día" se calculan en la zona horaria `America/Argentina/Cordoba`, sin depender de la del servidor (1.10).

### Corregido

- El asiento de una venta queda ligado a su caja, así que los movimientos de caja muestran sus ventas (1.10).
- Aislamiento entre empresas en usuarios, accesos, sucursales, categorías, proveedores y notas (1.3):
  - un dueño no puede cambiar los permisos de un operario de otra empresa ni asignarle sucursales de otra;
  - renombrar o borrar una categoría ya no toca los artículos de otras empresas;
  - dar de baja una sucursal solo desasigna a los operarios de la misma empresa;
  - las notas, su proveedor y su asiento contable se buscan solo dentro de la empresa.
- Los tests descargan el binario de MongoDB una sola vez antes de arrancar, para que no se pisen entre sí (1.5).
- Un operario desactivado o borrado ya no puede seguir operando con un token vigente: `operatorAuth` consulta al usuario en cada request y responde 401 (1.11).
- Un id mal formado da 400 con el mensaje "Identificador inválido" en lugar de 500. `respondError` y el handler central clasifican los errores con la misma función, `classifyError` (1.11).
- Las rutas de `/api/pos` usan siempre la sucursal del token: el `:branchId` de la URL en `cash/last-session` y `sales/recent` se ignora, así un operario no puede mirar la caja ni las ventas de otra sucursal (1.11).
- `POST /api/notes` y `GET /api/notes/mine` hechos por el dueño responden 403 en vez de 500: las notas las crean los operarios (1.11).
- `checkAccess` busca al operario dentro de su empresa (1.11).

### Eliminado

- `config/tenantManager.js` y el modelo de una base por empresa (1.1).
- `server/fix_admin.js`, `files_list.txt` y `docs/estructura_proyecto.md`: archivos viejos que ya no hacían falta (0.5).
