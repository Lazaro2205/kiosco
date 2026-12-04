# Decisión 8 · Facturación ARCA

**Estado:** aprobada, falta investigar.
**Tarjetas relacionadas:** 2.7 (investigación de ARCA).

## Qué se decidió

La facturación **entra en el alcance**, con una amplia variedad de comprobantes según lo que necesite cada dueño.

Es el módulo más grande y con más riesgo, porque depende de los servicios de ARCA y de la situación fiscal de cada dueño.

## Qué hay que investigar antes de programarlo

- Qué comprobantes emite cada tipo de contribuyente (monotributista, responsable inscripto) y a quién (consumidor final, otra empresa).
- Cómo se autoriza un comprobante por web service: certificado digital de cada empresa, punto de venta habilitado y CAE. Cómo es el entorno de pruebas, y cómo se facturan dos negocios con el mismo CUIT (por ejemplo, si alcanza con puntos de venta distintos).
- Cómo se emiten las notas de crédito para anulaciones y devoluciones.
- Si algún tipo de comercio está obligado a usar controlador fiscal en lugar de factura electrónica.

## Lo que ya hay

`Sale.fiscal` guarda tipo de comprobante, punto de venta, CAE, su vencimiento y los datos del cliente. Hoy el ticket es un comprobante interno tipo X.

## Recomendación

La facturación llega **después de la v1**, que no la incluye, salvo que un kiosco piloto la necesite para empezar a usar el sistema. La investigación puede arrancar en paralelo desde la Fase 2. La idea de la "API de cálculo de IVA" de las anotaciones del equipo entra en esta investigación.

## Pregunta abierta

¿Cómo se separan dos negocios con el mismo CUIT? (Decisiones 3 y 8.)
