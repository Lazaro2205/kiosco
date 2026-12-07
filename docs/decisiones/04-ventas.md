# Decisión 4 · Ventas

**Estado:** aprobada el 21/11/2026.
**Tarjetas relacionadas:** 3.2 (ingreso rápido y aviso de stock mínimo), dentro de la Fase 3.

## Qué se decidió

Habrá **anulaciones, devoluciones, descuentos y pago mixto**. **No se vende sin stock.** Si llega mercadería que todavía no se cargó y alguien la quiere comprar, el sistema avisa para que se cargue primero y después se venda. Así queda constancia de que ese stock entró.

## Cómo implementarlo (propuesta)

- **Sin stock:** el POS bloquea el artículo si el stock es 0 o menor a la cantidad pedida y muestra "sin stock registrado". Desde ese aviso, alguien con el permiso `stock.ingreso_rapido` carga la cantidad que llegó. Queda un movimiento de stock "ingreso rápido" con usuario, fecha y sucursal, y después se vende normalmente.
- **Costo del ingreso rápido:** se carga sin costo y queda marcado como **"costo pendiente"** hasta que el dueño lo vincula con la compra real. Si no, el costo promedio se rompe y el margen de esas ventas sale mal.
- **Stock mínimo:** cada artículo tiene un mínimo por sucursal, y el sistema avisa cuando el stock baja de ese número. Es solo un aviso y no bloquea la venta (confirmado por el equipo).
- **Anulación:** corrige una venta del turno cargada por error. Devuelve el stock, revierte el asiento y la caja, y requiere el permiso `ventas.anular` y un motivo. La venta no se borra: queda marcada como anulada.
- **Devolución:** el cliente devuelve todo o parte después de la venta. El stock vuelve (o se registra como pérdida si el producto vino dañado) y sale el dinero de la caja. Cuando exista la facturación, anulación y devolución van a generar una nota de crédito.
- **Descuentos:** por ítem o sobre el total, en porcentaje o en monto. El tope de descuento puede ser una limitación del rol (decisión 3).
- **Pago mixto:** la venta pasa de un `paymentMethod` a una lista `payments: [{ method, amount }]`. La caja suma solo la parte en efectivo.

## Fase

Fase 3 (Operación diaria).
