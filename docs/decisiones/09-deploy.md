# Decisión 9 · Deploy y zona horaria

**Estado:** el deploy está **pendiente**; la zona horaria está **decidida** (21/11/2026).
**Tarjetas relacionadas:** 1.10 (zona horaria `America/Argentina/Cordoba`).

## Deploy

Falta definir dónde se hostea. No frena el arranque: se puede responder mientras se trabaja en las fases 0 y 1. Producción necesita un plan pago de Atlas (ver decisión 3).

## Zona horaria

La zona horaria del negocio es `America/Argentina/Cordoba` (UTC−3). Todos los cálculos de "día" (ventas del día, cierres, reportes por mes) usan esa zona, sin importar en qué zona corra el servidor. Las fechas se guardan en UTC y se convierten con `utils/dates.js`; la zona está en `config/constants.js`.
