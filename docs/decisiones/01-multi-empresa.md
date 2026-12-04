# Decisión 1 · Multi-empresa

**Estado:** aprobada por el equipo (los cuatro) el 21/11/2026.
**Tarjetas relacionadas:** 1.1, 1.2, 1.3, 1.4 y 1.5 (ya implementadas).

## Qué se decidió

**Pasar a una sola base de datos con `orgId` en cada documento.** Es lo que recomienda MongoDB cuando la cantidad de empresas crece sin tope y todas guardan los mismos datos, que es nuestro caso.

> Esta decisión ya está implementada. El texto describe la situación de antes del cambio ("hoy" = una base por empresa) y los motivos de la elección.

## La diferencia, en simple

Pensémoslo como cuadernos. Antes cada empresa tenía su propio cuaderno: una base de datos entera para ella, con 12 colecciones (sucursales, artículos, ventas…). La alternativa es un solo cuaderno para todos, donde cada hoja lleva escrito arriba de qué empresa es. Ese dato es el `orgId`.

```
ANTES: una base por empresa              AHORA: una sola base
tenant_empresaA  (12 colecciones)        sales: { orgId: A, number: 1, total: 1800 }
tenant_empresaB  (12 colecciones)                { orgId: B, number: 1, total: 800 }
tenant_empresaC  (12 colecciones)                { orgId: A, number: 2, total: 2500 }
+ una base más por cada empresa nueva    Las otras 11 colecciones: cada documento lleva su orgId
```

En los dos casos, el dueño y los operarios ven solo lo suyo. Lo que cambia es **quién garantiza la separación**: con una base por empresa la garantiza Mongo; con una base compartida, nuestro código, que filtra por `orgId` en cada consulta.

### ¿Se creaba una base por cada cliente?

Sí. Cada empresa que se daba de alta tenía su propia base `tenant_<adminId>`, pagara o usara la versión gratis. Nadie la creaba a mano: el back la armaba solo la primera vez que se usaba esa empresa, porque Mongoose crea las 12 colecciones y sus índices al registrar los modelos. En la base principal solo quedaba la ficha de la empresa (`organizations`), que indicaba qué base le correspondía. El problema es que cada empresa ocupaba una base entera aunque hubiera entrado una sola vez a probar.

## Comparación

| Tema | Una base por empresa | Una base con `orgId` |
| --- | --- | --- |
| Empresas que entran en Atlas gratis | Unas 41. El plan gratis permite 100 bases y 500 colecciones en total, y cada empresa usa 12 | No depende de la cantidad de empresas: siempre son las mismas 13 colecciones |
| Empresas en un plan pago chico (M10) | Unas 119. Cada empresa suma 12 colecciones y 30 índices, y Atlas recomienda no pasar de 5.000 entre colecciones e índices | Igual que arriba |
| Agregar un campo o un índice | Hay que aplicarlo en cada base, una por una | Se aplica una vez |
| Reportes entre empresas (cuántas hay activas, ventas totales del SaaS) | Hay que recorrer todas las bases | Una sola consulta |
| Separación de datos | Física: la garantiza Mongo | Lógica: depende de que cada consulta filtre por `orgId` |
| Backup o restaurar una sola empresa | Fácil: se restaura su base | Más trabajo: hay que exportar filtrando por `orgId` |
| Código | `tenantManager` abre y guarda una conexión por empresa | Un solo juego de modelos y una conexión |

## Por qué nos conviene

1. Es un SaaS con versión gratuita: van a entrar muchas empresas que prueban y no vuelven. Con una base por empresa, cada una ocupa lugar del plan.
2. Todas las empresas guardan exactamente los mismos datos con los mismos modelos. La ventaja principal de una base por empresa, personalizar por cliente, no la usamos.
3. Somos cuatro: cada cambio de modelo se hace una vez y se prueba una vez.
4. Ningún cliente nos exige aislamiento físico por contrato. Si alguno aparece, se le puede dar un cluster aparte.
5. Era el diseño original. El primer commit (5/7/2026) tenía `orgId` con índices en cada modelo, y el 9/7 se pasó a una base por empresa. La descripción del proyecto todavía decía "una sola base".

## El riesgo y cómo lo cubrimos

El riesgo real es **olvidarse el filtro `orgId` en alguna consulta y mostrarle a una empresa datos de otra.** Reglas para evitarlo:

- `orgId` obligatorio en todos los modelos y primero en todos los índices.
- Los índices únicos pasan a ser por empresa: `{ orgId, code }` en artículos, `{ orgId, username }` en operarios, `{ orgId, number }` en ventas.
- El `orgId` sale siempre del token: el middleware de auth lo deja en `req.orgId`. Nunca se toma del body ni de la URL.
- Cada service recibe `orgId` como primer parámetro y lo usa en cada `find`, `create`, `update` y `aggregate`.
- Un test por módulo crea dos empresas y verifica que la A no ve nada de la B.

## Qué había que cambiar

- 12 modelos: agregar `orgId` y rehacer los índices.
- Borrar `config/tenantManager.js`: los modelos se registran una sola vez.
- Middlewares de auth: dejar `req.orgId` en lugar de `req.tenantModels`.
- Los 14 services: filtrar por `orgId`.
- Seed de datos demo.

## Plan personalizado

Se suma un plan personalizado para empresas que necesiten su propio cluster o más capacidad. **No se construye ahora.** Como todo queda filtrado por `orgId`, mover una empresa a otro cluster consiste en copiar sus documentos y guardar en `organizations` a qué cluster apunta. Se implementa cuando aparezca el primer cliente que lo pida.

## Datos existentes (respondido el 24/11/2026)

No hay datos reales. Se arranca de cero con un cluster nuevo. No hace falta crear colecciones a mano: Mongoose las crea solas con sus índices, y el seed carga los datos demo. Las credenciales del equipo anterior se dan de baja (tarea de la Fase 0). Con esto ya no hace falta el script de migración de datos reales.
