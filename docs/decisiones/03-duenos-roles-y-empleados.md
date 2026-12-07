# Decisión 3 · Dueños, roles y empleados

**Estado:** aprobada con cambios el 21/11/2026. Ajustada con los planes el 24/11/2026.
**Tarjetas relacionadas:** 1.6, 1.7, 1.8 (dueños y Clerk) y 2.1 a 2.6 (roles, usuarios e invitaciones).

## Qué definió el equipo

- Una empresa puede tener uno o más dueños, todos con acceso total.
- El plan gratis tiene una empresa y una sucursal. Con Esencial o Plus, el dueño tiene sucursales ilimitadas y puede sumar otras empresas.
- El dueño crea roles con sus permisos. El empleado se crea una cuenta y el dueño le asigna un rol.

**Cambios aprobados:** cada empleado pertenece a **una sola sucursal**, y los planes pagos dan sucursales ilimitadas y permiten sumar otra empresa a la cuenta, con otro CUIT o con el mismo si la ley lo permite.

## ¿Más sucursales crean más colecciones?

No. Con una sola base, las colecciones son siempre las mismas: una sucursal nueva es un documento más en `branches`. Lo que crece es la cantidad de documentos:

- `branchStock` tiene una fila por artículo y sucursal: 2.000 artículos en 5 sucursales son 10.000 documentos, que para Mongo es poco.
- `sales`, `cashSessions` y `ledgerEntries` crecen con las ventas, no con las sucursales.

El rendimiento se mantiene porque cada consulta filtra por `orgId` y `branchId` con índices compuestos.

El límite que sí vamos a tocar es el del **plan gratis de Atlas**: 0,5 GB entre datos e índices y 100 operaciones por segundo. Cuenta aproximada: si una venta ocupa alrededor de 1 KB, un kiosco con 300 ventas por día suma unos 9 MB por mes. Con algunos kioscos reales el plan gratis queda chico en meses: alcanza para desarrollar, pero producción necesita un plan pago.

## Dueños

- `organizations` guarda una lista `owners` con el id de Clerk y el email de cada dueño. Un mismo dueño puede estar en varias empresas: el plan gratis lo limita a una, y con un plan pago puede sumar más.
- Un dueño invita a otro por email. Cuando esa persona entra por primera vez con Clerk usando ese email, queda agregada.
- No se puede quitar al último dueño.
- Clerk queda solo para el login del dueño: dueños y roles viven en nuestra base. No se recomienda usar la función Organizations de Clerk: según su página de precios, los roles personalizados requieren un add-on pago.

Para el dueño con varias empresas: al entrar elige con cuál trabajar, con un selector parecido al de sucursal de los operarios. Cada empresa sigue separada por su `orgId`, y el sistema verifica el plan antes de dejarle crear una segunda empresa. Cómo se separan dos negocios con el mismo CUIT se revisa en la investigación de facturación (decisión 8).

> **Decisión del equipo:** el plan es por dueño. El plan gratis tiene una sola sucursal; Esencial y Plus dan sucursales ilimitadas y permiten sumar otra empresa a la misma cuenta. Cómo se separan dos negocios con el mismo CUIT se revisa en la investigación de facturación.

## Roles

Antes cada operario tenía una lista `permissions`; el cambio es mover esa lista del usuario a un rol. Cuatro ajustes:

1. **Los permisos son una lista fija definida en el código, y los roles son combinaciones de esa lista.** El dueño elige de un catálogo y no inventa permisos, porque cada uno tiene que estar controlado en el back. Ejemplos: `pos.vender`, `caja.operar`, `ventas.anular`, `stock.ver`, `stock.ajustar`, `precios.editar`, `costos.ver`, `compras.crear`, `reportes.ver`, `usuarios.gestionar`, `roles.gestionar`.
2. **El rol sirve en cualquier sucursal, pero cada empleado pertenece a una sola (cambio del equipo).** El usuario guarda una sola sucursal en vez de una lista. Si alguien cubre otra sucursal, el dueño se la cambia.
3. **Roles de fábrica.** Al crear la empresa se generan "Cajero" y "Encargado", que el dueño puede editar. Así no arranca de cero.
4. **Topes contra la escalada de permisos:** nadie puede editar su propio rol ni dar permisos que no tiene, y un rol en uso no se puede borrar.

Las limitaciones numéricas, como un descuento máximo, se agregan como campos del rol cuando exista esa función.

## Alta de empleados

Si el empleado crea su cuenta suelto, el sistema no sabe a qué empresa pertenece y cualquiera podría registrarse. Se resuelve con un **código de invitación**:

1. El dueño genera una invitación: un código válido por 48 h.
2. El empleado entra a la pantalla de registro con el código de empresa y el de invitación, y elige usuario y clave.
3. La cuenta queda pendiente hasta que el dueño le asigna rol y sucursal.

También queda la opción de que el dueño cree el usuario directamente con una clave temporal, que el empleado cambia en el primer ingreso. Los empleados siguen entrando sin Clerk, con código de empresa, usuario y clave: no necesitan email y funciona en la PC compartida del mostrador.

## Modelo de datos

| Colección | Qué cambia |
| --- | --- |
| `accounts` (nueva) | Una por dueño: `clerkUserId`, `email` y `plan`. Guarda el plan, que es por dueño |
| `organizations` | `owners: [{ clerkUserId, email }]` reemplaza a `ownerClerkId` y `adminId` |
| `roles` (nueva) | `orgId`, `name`, `permissions: [string]`, `isDefault` |
| `users` | `roleId` reemplaza a `permissions`; `branchId` (una sola sucursal) reemplaza a `branchIds`; `sectorId` opcional (decisión 6); `status` (pendiente, activo o inactivo) |
| `invitations` (nueva) | `orgId`, `code`, `expiresAt`, `usedBy`, `createdBy` |

En el back alcanza con un middleware, `requirePermission('ventas.anular')`, que lee el rol del usuario y siempre deja pasar a los dueños.
