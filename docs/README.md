# Documentación del proyecto

Índice de la documentación técnica y de las decisiones funcionales de Kiosco / FitoShop.

## Decisiones del producto

Los documentos de `decisiones/` registran acuerdos del equipo y su estado. Algunas decisiones describen el alcance esperado, no necesariamente funcionalidades ya implementadas.

| Documento | Tema |
|---|---|
| [01 · Multiempresa](decisiones/01-multi-empresa.md) | Base compartida, aislamiento por `orgId` y organizaciones. |
| [02 · Alcance y fechas](decisiones/02-alcance-y-fechas.md) | Alcance, fases y planes. |
| [03 · Dueños, roles y empleados](decisiones/03-duenos-roles-y-empleados.md) | Propietarios, permisos, roles y operarios. |
| [04 · Ventas](decisiones/04-ventas.md) | Reglas del punto de venta. |
| [05 · Caja y lector](decisiones/05-caja-y-lector.md) | Operación de caja y lectura de códigos de barras. |
| [06 · Notas de faltantes](decisiones/06-notas-de-faltantes.md) | Comunicación de faltantes por parte de operarios. |
| [07 · Lotes y vencimientos](decisiones/07-lotes-y-vencimientos.md) | Manejo previsto de lotes y fechas de vencimiento. |
| [08 · Facturación ARCA](decisiones/08-facturacion-arca.md) | Alcance y preguntas de facturación electrónica. |
| [09 · Deploy](decisiones/09-deploy.md) | Despliegue y zona horaria. |
| [10 · Stack y tests](decisiones/10-stack-y-tests.md) | Tecnologías y estrategia de pruebas. |
| [11 · Nombre](decisiones/11-nombre.md) | Definición pendiente del nombre del producto. |
| [Investigación ARCA](decisiones/arca-facturacion.md) | Investigación sobre comprobantes y autorización por Web Service. |

## Referencias técnicas

- [Arquitectura backend](arquitectura-backend-referencia.txt): referencia de organización y responsabilidades del servidor.
- [Design system](design-system.md): lineamientos visuales y componentes de interfaz.
- [README principal](../README.md): descripción, instalación, configuración y comandos.
- [Changelog](../CHANGELOG.md): registro de cambios implementados.

> **Importante:** las decisiones documentan acuerdos y objetivos. Para verificar si una función está implementada, contrastar con el código y los tests actuales.
