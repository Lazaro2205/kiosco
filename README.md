# FitoShop

Sistema web de gestión para kioscos y comercios. Reúne la administración del negocio y la operación diaria en un mismo producto: artículos, sucursales, operarios, compras, stock, caja, ventas y reportes.

> **Estado del proyecto:** en desarrollo. El nombre comercial todavía no está definido; en el código y la documentación se usa FitoShop de manera provisoria. El despliegue y la facturación electrónica todavía están pendientes.

## Funcionalidades implementadas

### Administración del negocio

- Alta inicial de una organización y administración de sus sucursales.
- Catálogo de artículos y categorías, con código interno, código de barras y precio de venta.
- Gestión de operarios, proveedores y accesos.
- Compras a proveedores, con actualización del stock y cálculo del costo promedio ponderado.
- Panel con resumen, ventas, contabilidad, estadísticas, reportes e historial de cajas.
- Notas enviadas por los operarios y seguimiento de su estado.
- Ingreso de mercadería mediante lector de códigos de barras desde la sección de escáner.

### Punto de venta y operación

- Inicio de sesión de operarios con código de empresa, usuario y contraseña.
- Selección de sucursal al ingresar cuando el operario tiene más de una asignada.
- Apertura y cierre de caja, consulta del turno y registro de ventas.
- Validación de stock antes de vender; el servidor calcula los precios y no confía en los importes enviados por el cliente.
- Ingreso rápido de mercadería que llegó y todavía no estaba cargada en el sistema. Puede quedar con costo pendiente hasta asociarla a una compra.
- Anulación de una venta cargada por error en el mismo turno (con motivo, sin borrarla) y devolución total o parcial, con lo dañado registrado como pérdida (backend; las pantallas están pendientes).
- Historial de movimientos de stock para compras, ventas, anulaciones, devoluciones, ajustes, ingresos y bajas.
- Stock mínimo con indicadores y listado de faltantes sujeto al plan.
- Lotes y vencimientos en los rubros marcados con vencimiento: la compra arma los lotes (vencimiento obligatorio, código opcional), la venta descuenta primero lo que vence antes, la anulación y la devolución vuelven al mismo lote, baja por vencimiento como pérdida y lista de lo que vence en los próximos días (backend; las pantallas están pendientes).

### Empresas, propietarios y permisos

- Arquitectura multiempresa: las organizaciones comparten una base de datos y sus documentos se aíslan mediante `orgId`.
- Un propietario puede participar en más de una organización y elegir con cuál trabajar.
- Una organización puede tener varios propietarios; las invitaciones se aceptan con una cuenta de Clerk cuyo email esté verificado.
- Clerk se utiliza para autenticar propietarios. En desarrollo local, si `NODE_ENV=development` y no se configura `CLERK_SECRET_KEY`, se habilita `devAuth` para entrar con la organización demo.
- Los operarios usan autenticación propia mediante JWT, independiente de Clerk.
- Hay un catálogo fijo de permisos y middleware de autorización por rol en el backend. La gestión integral de roles todavía no está expuesta como módulo completo de la interfaz/API; también permanece el mecanismo de accesos anterior en algunas rutas, como transición.
- Existen planes Gratuito, Esencial y Plus con límites y funciones definidos en el backend. La gestión de suscripciones y los cobros todavía no están integrados; el cambio de plan se realiza manualmente.

## Tecnologías

| Área | Tecnologías |
|---|---|
| Frontend | React 19, Vite, JavaScript, Tailwind CSS v4, Radix UI / componentes de interfaz, React Router, Zustand, Axios |
| Backend | Node.js 20.19+, Express 5, JavaScript (CommonJS), Mongoose 9 |
| Base de datos | MongoDB Atlas; MongoDB en memoria para desarrollo y tests |
| Autenticación | Clerk para propietarios; JWT propio para operarios; bcrypt para contraseñas |
| Tests | `node:test`, `mongodb-memory-server` |

El repositorio está organizado como un workspace de npm con dos paquetes: `client` y `server`.

## Arquitectura y estructura

El backend sigue una separación por capas: **routes → controllers → services → models**. Las rutas aplican autenticación y controles de acceso; los controllers reciben las solicitudes y delegan la lógica de negocio a los services.

```text
kiosco/
├── client/
│   └── src/
│       ├── api/                 Clientes Axios para propietario y operario
│       ├── components/          Componentes compartidos y de interfaz
│       ├── hooks/               Hooks para consumir los módulos de la API
│       ├── lib/                 Utilidades y lectura/búsqueda por código de barras
│       ├── pages/
│       │   ├── admin/           Panel de administración
│       │   ├── auth/            Acceso de operarios
│       │   ├── landing/         Página pública
│       │   └── operario/        Punto de venta y panel del operario
│       ├── routes/              Enrutamiento y protección de rutas
│       ├── store/               Estado de sesión del operario (Zustand)
│       └── styles/              Estilos globales y por módulo
├── server/
│   ├── src/
│   │   ├── config/              Conexión, permisos, planes y base en memoria
│   │   ├── controllers/         Controladores HTTP
│   │   ├── middlewares/         Autenticación, autorización y manejo de errores
│   │   ├── models/              Modelos Mongoose
│   │   ├── routes/              Rutas de la API
│   │   ├── scripts/             Seeds y utilidades administrativas
│   │   ├── services/            Lógica de negocio
│   │   └── utils/                Funciones compartidas
│   └── tests/                   Pruebas automatizadas
├── docs/
│   ├── decisiones/              Decisiones funcionales y técnicas
│   ├── arquitectura-backend-referencia.txt
│   └── design-system.md
├── CHANGELOG.md
├── package.json
└── package-lock.json
```

## Requisitos

- Git.
- Node.js **20.19 o superior** y npm (lo pide Mongoose 9).
- Para persistir datos: una instancia de MongoDB, por ejemplo MongoDB Atlas. En desarrollo se puede iniciar una base MongoDB en memoria sin configurar Atlas.

## Puesta en marcha

Los comandos siguientes se ejecutan desde la raíz del repositorio.

### 1. Clonar e instalar dependencias

```bash
git clone https://github.com/Lazaro2205/kiosco.git
cd kiosco
npm install
```

`npm install` instala las dependencias de los workspaces `client` y `server`.

### 2. Configurar el backend

Crear `server/.env`:

```dotenv
NODE_ENV=development
PORT=4000
JWT_SECRET=REEMPLAZAR_POR_UN_SECRETO_ALEATORIO
MONGODB_URI=
CORS_ORIGIN=http://localhost:5174
# CLERK_SECRET_KEY=sk_test_...
# TRUST_PROXY=1
```

Generá un secreto para `JWT_SECRET` con:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

`JWT_SECRET` firma los tokens de sesión de los operarios. No reutilices el ejemplo ni compartas el valor real.

- Si `MONGODB_URI` queda vacía en desarrollo, se inicia MongoDB en memoria y se cargan datos demo automáticamente. Los datos se pierden al apagar el servidor.
- Si se configura `MONGODB_URI`, el backend se conecta a esa instancia de MongoDB.
- `CLERK_SECRET_KEY` permite validar las sesiones de los propietarios con Clerk. Si no está definida, `devAuth` se usa únicamente cuando `NODE_ENV=development`.
- `CORS_ORIGIN` admite uno o varios orígenes separados por coma.
- `TRUST_PROXY` debe configurarse si la API está detrás de un proxy y necesita identificar la IP real para el control de intentos de login.

### 3. Configurar el frontend

Crear `client/.env`:

```dotenv
VITE_API_URL=http://localhost:4000
```

El frontend usa `VITE_API_URL` para comunicarse con el backend. Si se cambia el puerto o la dirección de la API, actualizar este valor.

Los archivos `.env` contienen configuración local y secretos: no deben subirse al repositorio. Los valores de producción deben configurarse en el entorno de despliegue.

### 4. Iniciar la aplicación

Abrí dos terminales en la raíz del proyecto.

Terminal 1 — backend:

```bash
npm run dev:server
```

Terminal 2 — frontend:

```bash
npm run dev:client
```

Direcciones locales por defecto:

- Frontend: http://localhost:5174
- API: http://localhost:4000
- Estado de la API: http://localhost:4000/api/health

El endpoint de salud devuelve el estado de la conexión con la base de datos.

## Datos de demostración

Cuando se inicia el backend sin `MONGODB_URI`, la base en memoria se carga automáticamente con la organización `DEMO01`.

| Campo | Operario Juan | Operaria María |
|---|---|---|
| Código de empresa | `DEMO01` | `DEMO01` |
| Usuario | `juan` | `maria` |
| Contraseña | `1234` | `1234` |
| Sucursales asignadas | Centro | Centro y Norte |

Juan ingresa directamente a su única sucursal. María debe elegir la sucursal en la que va a operar.

> Son credenciales de demostración para desarrollo local. No las uses en producción ni cargues datos reales en una base compartida.

### Usar MongoDB Atlas

1. Crear un cluster y un usuario de base de datos en MongoDB Atlas.
2. Configurar el acceso de red para el entorno desde el que se ejecutará la aplicación.
3. Obtener la URI de conexión y colocarla en `server/.env` como `MONGODB_URI`.
4. Ejecutar el seed de demostración si se necesita la organización `DEMO01`:

```bash
npm run seed
```

El seed no vuelve a crear la organización si ya existe. Para eliminar y recrear únicamente los datos de `DEMO01`:

```bash
npm run seed:reset
```

**Atención:** `seed:reset` borra los documentos asociados a la organización demo. No lo ejecutes sobre una base compartida sin verificar antes a qué base apunta `MONGODB_URI`.

## Comandos disponibles

| Comando | Descripción |
|---|---|
| `npm run dev:server` | Inicia el backend en modo desarrollo (`node --watch`). |
| `npm run dev:client` | Inicia Vite para el frontend. |
| `npm run build` | Genera el build de producción del frontend. |
| `npm run seed` | Crea los datos demo en la base configurada. |
| `npm run seed:reset` | Borra y vuelve a crear la organización demo. |
| `npm test` | Ejecuta los tests del backend. |
| `npm run plan -w server -- <email|clerkUserId> <plan>` | Cambia manualmente el plan de una cuenta. |

Planes admitidos por el comando: `gratuito`, `esencial` y `plus`.

Los tests usan `mongodb-memory-server`; no necesitan apuntar a Atlas. La primera ejecución descarga el binario de MongoDB 7.0 y prueba si arranca en la máquina; en procesadores sin AVX (algunos Celeron, Pentium y Atom), donde no arranca, usa MongoDB 4.4 y lo anota en `~/.cache/mongodb-binaries/fitoshop-version.json` (borrar ese archivo para que lo vuelva a probar). En Linux, MongoDB 4.4 puede requerir bibliotecas OpenSSL 1.1; el módulo `server/src/config/memoryDb.js` contempla bibliotecas locales en `server/.devlibs` y permite forzar una versión mediante `MONGOMS_VERSION`.

## Autenticación y aislamiento de datos

### Propietarios

- En modo Clerk, el backend valida el Bearer token con `CLERK_SECRET_KEY`. El cliente `apiOwner` obtiene el token desde `window.Clerk.session`; la carga y configuración del SDK de Clerk en el entorno de la aplicación deben estar disponibles para ese flujo.
- En desarrollo, `devAuth` reemplaza temporalmente esa validación si `NODE_ENV=development` y no existe `CLERK_SECRET_KEY`; usa el propietario de la organización demo.
- La organización activa se resuelve desde la identidad del propietario. Si tiene varias, puede seleccionar una mediante `X-Org-Id`, pero solo entre las organizaciones a las que pertenece.

### Operarios

- Ingresan con código de organización, usuario y contraseña.
- El backend verifica la contraseña con bcrypt y emite un JWT firmado con `JWT_SECRET`.
- El token determina la sucursal desde la que opera el usuario; las rutas del POS no deben confiar en un `branchId` enviado por el cliente para cambiar de sucursal.
- El login tiene un límite de intentos para reducir ataques de fuerza bruta.

### Multiempresa

La aplicación utiliza una base compartida. Los documentos de negocio incluyen `orgId` y los services reciben ese identificador para limitar las consultas a la organización autenticada. El `orgId` se obtiene de la sesión resuelta por el backend, no debe aceptarse como dato confiable desde el body del cliente.

## API: principales recursos

Todas las rutas están bajo `/api`. La autenticación indicada es la que aplica el backend al montar cada grupo.

| Recurso | Prefijo | Uso principal |
|---|---|---|
| Salud | `GET /api/health` | Estado de la API y conexión a MongoDB. |
| Login de operarios | `/api/auth` | `POST /operator/login`. |
| Organizaciones | `/api/organizations` | Organización activa, onboarding, plan y gestión de co-propietarios e invitaciones. |
| Sucursales | `/api/branches` | Alta, consulta, edición y baja lógica. |
| Usuarios | `/api/users` | Gestión de operarios. |
| Artículos | `/api/articles` | Catálogo, stock, movimientos y faltantes. |
| Categorías | `/api/categories` | Categorías y configuración de vencimiento. |
| Proveedores | `/api/suppliers` | Gestión de proveedores. |
| Compras | `/api/purchases` | Compras, revisión y confirmación. |
| Punto de venta | `/api/pos` | Catálogo de la sucursal, caja, ventas, anulación y devolución de ventas, notas e ingreso rápido. |
| Estadísticas | `/api/stats` | Resumen, movimientos, analíticas e historial de caja. |
| Notas | `/api/notes` | Consulta y gestión de notas de operarios. |
| Accesos | `/api/access` | Catálogo y asignación de accesos heredados. |
| Roles | `/api/roles` | Catálogo de permisos disponible para roles. |

Los permisos se controlan en el backend. Consultá los archivos de rutas y `server/src/config/permissions.js` para conocer los métodos y permisos de cada endpoint.

## Planes y funcionalidades comerciales

El backend define tres planes. Los límites del plan Gratuito actualmente son una organización por propietario, una sucursal, 25 artículos y 2 operarios activos por organización. Esencial y Plus no tienen esos límites en la configuración actual. Los avisos de stock mínimo están habilitados en los planes pagos.

Los precios definidos en el código son valores internos sujetos a revisión. No hay integración de cobro o renovación automática implementada; el plan se cambia manualmente con el comando `npm run plan`.

## Funcionalidades todavía pendientes o en evolución

Según el código y las decisiones documentadas del repositorio:

- Integración de facturación electrónica con ARCA: investigada/documentada, pero no implementada como flujo de emisión. Los tickets actuales son internos.
- Suscripciones y cobro automático de los planes.
- Definición y configuración del despliegue de producción.
- Unificación del nombre definitivo del producto.

La landing contiene textos comerciales que pueden no coincidir todavía con las funcionalidades operativas del backend. Para conocer el comportamiento implementado, tomar como referencia las rutas, services, tests y decisiones técnicas.

## Tests

Los tests del backend están en `server/tests/` y usan `node:test` junto con MongoDB en memoria. Cubren, entre otros aspectos:

- ventas, caja y compras;
- aislamiento entre organizaciones;
- autenticación, permisos y seguridad de operarios;
- propietarios, invitaciones y selección de organización;
- ingreso rápido, movimientos y stock mínimo;
- anulación y devolución de ventas;
- límites de planes y manejo de fechas en `America/Argentina/Cordoba`.

Ejecutar desde la raíz:

```bash
npm test
```

## Documentación del proyecto

- [`docs/README.md`](docs/README.md): índice de documentación.
- [`docs/decisiones/`](docs/decisiones/): decisiones funcionales y técnicas del equipo.
- [`docs/arquitectura-backend-referencia.txt`](docs/arquitectura-backend-referencia.txt): referencia de arquitectura del backend.
- [`docs/design-system.md`](docs/design-system.md): lineamientos visuales.
- [`CHANGELOG.md`](CHANGELOG.md): cambios registrados del proyecto.

## Seguridad

- No compartas ni versionés archivos `.env`, tokens, claves privadas, certificados ni credenciales.
- No uses las credenciales demo fuera de un entorno local controlado.
- En producción configurá `NODE_ENV=production`, `MONGODB_URI`, `JWT_SECRET`, `CLERK_SECRET_KEY` y `CORS_ORIGIN` con valores propios y seguros.
- No configures `CORS_ORIGIN` vacío en producción: en ese caso Express acepta solicitudes desde cualquier origen.
- El backend se niega a iniciar en producción si faltan `MONGODB_URI`, `JWT_SECRET` o `CLERK_SECRET_KEY` (según el modo de autenticación configurado).
