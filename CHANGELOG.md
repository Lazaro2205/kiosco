# Changelog

Registro de los cambios del proyecto. Quien mergea un PR actualiza este archivo y la documentación que corresponda. Cada entrada indica entre paréntesis la tarjeta del tablero. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [Sin publicar]

### Agregado

- Compras con lector de código de barras: escanear un artículo lo suma a la compra, y repetirlo suma otra unidad. Cantidad, costo, lote y vencimiento se completan en la lista. Un código desconocido abre el alta del producto, que ahora pide el precio de venta (3.7).
- Pantallas del front para lo que ya estaba en el back:
  - Ingreso rápido en la caja, con aviso al quedarse sin stock y de poco stock en el ticket (3.2).
  - Stock mínimo y filtro "Bajo stock" en Artículos (3.2).
  - Compras: vincular ingresos rápidos sin costo, poner en revisión y confirmar (3.2).
  - Movimientos de stock, en `/admin/movimientos` (3.1).
  - Mi empresa, en `/admin/empresa`: plan y uso, dueños e invitaciones (1.7 y 4.3).
- Login del dueño con Clerk en el front: `/admin/ingresar`, `/admin/registro` y cierre de sesión. Sin `VITE_CLERK_PUBLISHABLE_KEY` sigue el modo desarrollo (1.8).
- Selector de empresa para el dueño que tiene varias; el front manda la elegida en `X-Org-Id` (1.8).
- Freno contra intentos repetidos en el login de operarios: 5 claves mal del mismo usuario lo bloquean 15 minutos (429 `TOO_MANY_ATTEMPTS`); 50 fallos desde una IP la bloquean 15 minutos. Variable nueva `TRUST_PROXY` para cuando el server corre detrás de un proxy.
- El server no arranca en producción sin `JWT_SECRET`, y avisa si falta `CORS_ORIGIN`.
- Dependencias actualizadas con `npm audit fix` (sin saltos de versión mayor): de 13 vulnerabilidades quedan 2, que piden pasar a Mongoose 9.
- Ingreso rápido desde la caja: `POST /api/pos/stock/quick-entry` carga mercadería que llegó sin estar en el sistema. El costo es opcional; sin costo, las unidades quedan con costo pendiente y no entran en el costo promedio. Con la caja abierta queda ligado al turno. Exige el acceso provisorio `stock_ingreso_rapido` (3.2).
- Compras que cubren ingresos rápidos (`quickEntryIds` en cada ítem): esas unidades no se vuelven a sumar, solo reciben el costo (3.2).
- Compras en revisión: una compra queda apartada, sin tocar stock, costos ni contabilidad, si trae menos unidades que los ingresos rápidos que cubre o si se la marca a mano (`review: { reason }`). Se listan con `GET /api/purchases?status=en_revision` y se confirman con `POST /api/purchases/:id/confirm` y una nota (3.2).
- Stock mínimo por artículo y sucursal (`minStock` en `PATCH /api/articles/:id/stock`). En planes pagos: marca `lowStock` en el catálogo, filtro `?lowStock=true`, lista de faltantes en `GET /api/articles/low-stock` y aviso `lowStockWarnings` en la venta. Nunca bloquea la venta (3.2).
- Historial de stock: colección `stockmovements`. Cada cambio de existencias deja un movimiento en la misma transacción (compra, venta, ajuste, ingreso manual o baja), con cantidad, stock resultante, costo, motivo, quién lo hizo y la compra o venta de origen. Se consulta con `GET /api/articles/stock-movements`, con filtros por sucursal, artículo, tipo y fechas (3.1).
- Una sola base de datos para todas las empresas, aisladas por `orgId` (decisión 1). `utils/orgScope.js` corta con error si un service se llama sin `orgId` (1.3).
- Tests con `node:test` y `mongodb-memory-server`, que corren con `npm test` sin tocar Atlas: reglas de venta, caja y compra, fechas en hora de Argentina, y separación entre dos empresas por módulo, incluidos usuarios, accesos, sucursales, categorías, proveedores y notas (1.3 y 1.5).
- `config/memoryDb.js`: MongoDB en memoria con replica set, para desarrollar sin Atlas y para los tests (1.5).
- Seed demo completo de la empresa `DEMO01`, con compras reales, y `npm run seed:reset`, que la borra con todos sus datos y la vuelve a crear sin tocar otras empresas (1.4).
- `utils/dates.js`, con los límites del día en la zona horaria `America/Argentina/Cordoba`, y `utils/ids.js`, para convertir ids en los `aggregate` (1.10 y 1.2).
- `server/.env.example` y `client/.env.example` sin valores reales, y un README con la puesta en marcha paso a paso, la tabla de variables, los scripts, los problemas comunes, los planes y la hoja de ruta (0.4).
- `docs/decisiones/`: un archivo por cada una de las 11 decisiones del equipo (0.5).
- Este `CHANGELOG.md` (0.5).

### Cambiado

- El ingreso manual de stock con `increment` positivo exige `unitCost` y recalcula el costo promedio (3.2).
- El error de venta sin stock dice qué artículo falta, cuántos quedan y si el operario puede hacer un ingreso rápido (`details`). Los ítems vendidos mientras había unidades con costo pendiente quedan con `costPending: true` (3.2).
- El ajuste manual de stock (`PATCH /api/articles/:id/stock`) acepta un `reason` (motivo). Si falta en un ajuste o una baja, queda "sin motivo" en el historial. Un `increment` negativo es una baja y no puede dejar el stock en negativo (3.1).
- Todos los modelos tienen `orgId` obligatorio y sus índices únicos incluyen la empresa: dos empresas pueden repetir código de artículo, código de barras, usuario o nombre de sucursal. La categoría de un artículo se guarda por id (1.1).
- Todos los services reciben `orgId` como primer parámetro y lo usan en cada consulta; los controllers lo toman de `req.orgId`, que sale del token (1.2 y 1.3).
- El día y el mes de los reportes y de "ventas del día" se calculan en la zona horaria `America/Argentina/Cordoba`, sin depender de la del servidor (1.10).

### Corregido

- Escanear con el cursor en una fecha ya no la cambia (3.7).
- Adaptación del front al back nuevo (1.8):
  - un error del server al entrar a `/admin` ya no muestra el alta de empresa;
  - los errores al cargar datos muestran el mensaje del server;
  - el ingreso por escáner pide el costo por unidad, que ahora es obligatorio;
  - renombrar una categoría vuelve a funcionar;
  - las notas de la caja y las compras sin proveedor ya no dan error 500;
  - el panel del operario no muestra "Ingreso rápido de stock" como si fuera una pantalla.
- El front no compilaba en Linux (deploy, CI): `sidebar`, `alert-dialog` y `dialog` importaban `button`, `input` y `skeleton` en minúscula, pero los archivos son `Button.jsx`, `Input.jsx` y `Skeleton.jsx`. Windows no distingue mayúsculas y por eso no se notaba.
- El ajuste manual de stock ya no pisa la cantidad sin registro, valida que la cantidad sea un entero válido y que el artículo y la sucursal sean de la empresa (3.1).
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
