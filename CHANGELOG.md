# Changelog

Registro de los cambios del proyecto. Quien mergea un PR actualiza este archivo y la documentación que corresponda. Cada entrada indica entre paréntesis la tarjeta del tablero. El formato sigue [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/).

## [Sin publicar]

### Agregado

- Lotes y vencimientos (4.1): colección nueva `stocklots`, solo para artículos de rubros con `requiereVencimiento`. Los lotes nunca suman más que el stock; la diferencia es stock sin lote. La compra crea o suma a un lote por renglón (al confirmarse, si estaba en revisión). La venta descuenta primero lo sin lote, después del lote que vence antes y los vencidos al final, y guarda en cada ítem de qué lotes salió (`items.lots`); si toca un lote vencido marca `expiredLot` y la respuesta trae `expiredLotWarnings` (planes pagos). Anulación y devolución vuelven al mismo lote. Ingreso rápido e ingreso manual aceptan `expiresAt` y `lotCode`; una baja acepta `lotId`.
- Baja por vencimiento (4.1): `POST /api/articles/lots/:lotId/expire` y, desde la caja, `POST /api/pos/stock/lots/:lotId/expire` (acceso provisorio `stock_vencimientos`), con `{ quantity?, reason? }`. Deja el movimiento `vencimiento` con la pérdida al costo promedio.
- Lotes de una sucursal: `GET /api/articles/lots?branchId&articleId` y `GET /api/pos/stock/lots?articleId`, con el stock sin lote de cada artículo (4.1).
- Lo que vence pronto y lo vencido: `GET /api/articles/expiring?branchId&days`, solo planes pagos (`funciones.avisosVencimiento`). Sin `days` usa los de la empresa: `GET` y `PATCH /api/organizations/settings` con `{ diasAvisoVencimiento }`, 7 por defecto (4.1).
- Anulación de ventas: `POST /api/pos/sales/:id/void` con `{ reason }` (obligatorio). Solo mientras la caja de la venta sigue abierta; después corresponde una devolución. La venta queda `status: 'anulada'` con quién, cuándo y el motivo (`voided`); vuelve el stock con movimientos `anulacion`; el ingreso del libro diario queda marcado `voided` y se agrega un egreso inverso (`source: 'anulacion'`). Exige el acceso provisorio `ventas_anular` (3.3).
- Devoluciones: `POST /api/pos/sales/:id/returns` con `{ items: [{ articleId, quantity, damaged }], refundMethod, reason }`. Colección nueva `salereturns`, numerada por empresa como las ventas. Nunca más de lo vendido, sumando lo ya devuelto (400 `RETURN_EXCEEDS_SALE`). Lo sano vuelve al stock (movimiento `devolucion`); lo dañado no, y queda como pérdida al costo. El reembolso sale por defecto con el medio de la venta; en efectivo exige caja abierta y sale de esa caja. Deja un egreso `source: 'devolucion'`. Exige el acceso provisorio `ventas_devolver` (3.3).
- `GET /api/pos/sales/number/:number`: una venta de la sucursal por su número, con sus devoluciones (3.3).
- Autenticación de propietarios con Clerk en el backend (`ownerAuth`), con `devAuth` limitado al entorno `development` cuando no hay `CLERK_SECRET_KEY`. Los operarios mantienen su autenticación independiente mediante JWT.
- Gestión de co-propietarios por organización: invitaciones por email, aceptación al iniciar sesión con Clerk y email verificado, cancelación de invitaciones y salida/eliminación de propietarios.
- Selección de organización activa para propietarios que pertenecen a más de una empresa; el backend valida que `X-Org-Id` corresponda a una organización propia.
- Cuentas y planes por propietario (`gratuito`, `esencial`, `plus`), con límites de organizaciones, sucursales, artículos y operarios; el plan se puede modificar manualmente mediante `npm run plan -w server -- <email|clerkUserId> <plan>`.
- Pantalla de ingreso por escáner en el panel de administración (`/admin/escaner`) y utilidades para capturar y normalizar códigos de barras, incluyendo equivalencias por ceros iniciales.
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
- Catálogo de permisos fijos en el código (`config/permissions.js`), colección `roles` (`orgId`, `name`, `permissions`, `isDefault`, con nombre único por empresa) y middleware `requirePermission('<permiso>')`: el dueño pasa siempre; el operario necesita un rol con ese permiso, que se lee de la base en cada request. `GET /api/roles/permissions` devuelve el catálogo y exige `roles.gestionar` (2.1).
- Campo opcional `roleId` en los usuarios, para asignarles un rol (2.1).

### Cambiado

- Compras: el código de lote pasa a ser opcional (las boletas no lo traen); la fecha de vencimiento sigue siendo obligatoria en los rubros que la exigen y se guarda como el día en hora de Argentina (4.1).
- Los tests y el modo desarrollo sin Atlas usan MongoDB 7.0 en memoria en vez de 4.4. La primera vez, `npm test` prueba si 7.0 arranca en la máquina; si no (procesador sin AVX), usa 4.4 y lo anota. `MONGOMS_VERSION` sigue mandando.
- Mongoose 8 → 9.13.5 (driver de MongoDB 7.9): cierra las 2 vulnerabilidades críticas que quedaban en producción. Requiere Node.js 20.19 o superior. `findOneAndUpdate` usa `returnDocument` en vez de la opción `new`, que Mongoose 9 da por vieja.
- El cierre de caja espera apertura + ventas en efectivo sin las anuladas − devoluciones en efectivo de esa caja (3.3).
- Las estadísticas no cuentan las ventas anuladas (ni ingreso, ni ticket, ni costo) ni su egreso inverso. El margen descuenta lo devuelto y suma como costo lo que volvió dañado; el resumen trae `devuelto` y `perdidaDanados` (3.3).
- El README se actualiza para describir la estructura y el comportamiento presentes en el repositorio: autenticación dual, organizaciones, planes, escáner, comandos, configuración y funcionalidades pendientes.
- Se incorpora `docs/README.md` como índice de las decisiones y referencias técnicas; el enlace de documentación del README principal apunta ahora a un archivo existente.
- El ingreso manual de stock con `increment` positivo exige `unitCost` y recalcula el costo promedio (3.2).
- El error de venta sin stock dice qué artículo falta, cuántos quedan y si el operario puede hacer un ingreso rápido (`details`). Los ítems vendidos mientras había unidades con costo pendiente quedan con `costPending: true` (3.2).
- El ajuste manual de stock (`PATCH /api/articles/:id/stock`) acepta un `reason` (motivo). Si falta en un ajuste o una baja, queda "sin motivo" en el historial. Un `increment` negativo es una baja y no puede dejar el stock en negativo (3.1).
- Todos los modelos tienen `orgId` obligatorio y sus índices únicos incluyen la empresa: dos empresas pueden repetir código de artículo, código de barras, usuario o nombre de sucursal. La categoría de un artículo se guarda por id (1.1).
- Todos los services reciben `orgId` como primer parámetro y lo usan en cada consulta; los controllers lo toman de `req.orgId`, que sale del token (1.2 y 1.3).
- El día y el mes de los reportes y de "ventas del día" se calculan en la zona horaria `America/Argentina/Cordoba`, sin depender de la del servidor (1.10).

### Corregido

- Cerrar una nota de compra fallaba: el libro diario no aceptaba el origen `nota` (3.3).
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
