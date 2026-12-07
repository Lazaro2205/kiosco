# Decisión 10 · Stack y tests

**Estado:** aprobada el 21/11/2026.
**Tarjetas relacionadas:** 1.5 (tests).

## Qué se decidió

Se sigue con **JavaScript**. Los tests vienen más adelante.

## Propuesta de tests

Arrancar los tests con la migración a `orgId`, al menos para venta, compra, caja y la separación entre empresas. Ese cambio toca todos los services, y sin tests es fácil romper algo sin notarlo. `mongodb-memory-server` ya estaba instalado.

## Actualización

Los tests se armaron en la tarjeta 1.5, con `node:test` y `mongodb-memory-server`. Corren con `npm test` (o `pnpm test` desde `server/`) sobre una base en memoria, sin tocar Atlas, e incluyen un test de separación entre dos empresas por módulo.
