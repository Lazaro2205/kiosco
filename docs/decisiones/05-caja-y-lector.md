# Decisión 5 · Caja y lector de código de barras

**Estado:** aprobada el 21/11/2026.
**Tarjetas relacionadas:** 1.9 (lector de código de barras en el POS), y la Fase 3 para caja.

## Qué se decidió

Habrá **retiros e ingresos manuales de efectivo** al abrir la caja del día o del turno. Las ventas se cargan escaneando el código de barras, y así el precio y la ganancia salen solos. Lo mismo vale para cargar stock. Los **pagos a proveedores en efectivo salen de la caja de la sucursal**, tanto de la física como de la digital.

## Cómo implementarlo (propuesta)

- **Movimientos manuales en cualquier momento del turno, no solo al abrir.** En la práctica el dueño retira efectivo a la tarde o se le paga al repartidor al mediodía. Cada movimiento guarda tipo, monto, motivo y usuario.
- **El esperado al cierre** pasa a ser: apertura + ventas en efectivo + ingresos − retiros − pagos a proveedores. (Antes era apertura + ventas en efectivo.)
- **Lector de código de barras:** la mayoría de los lectores USB funcionan como un teclado: escriben el código y aprietan Enter. El POS usaba el código de barras para filtrar la lista, pero no agregaba el producto solo al carrito. Hay que dejar un campo con el foco siempre puesto: al recibir Enter con un código exacto, suma una unidad al carrito. Compras necesita el mismo mecanismo.
- **La ganancia por venta ya se calcula sola:** cada venta guarda el costo promedio del momento (`costAtSale`).
- **Pagar al proveedor escaneando su factura:** se puede en parte. Las facturas electrónicas llevan un QR obligatorio (RG 4892/2020) con fecha, CUIT del emisor, punto de venta, tipo y número de comprobante e importe total. Con eso se puede precargar el proveedor, el número y el monto del pago, y el operario confirma. Hay dos límites: el lector tiene que ser 2D, porque los láser comunes no leen QR, y los remitos o boletas que no son factura electrónica se cargan a mano.

## Fase

Fase 3 (Operación diaria). El escaneo del QR de facturas de proveedores queda para después de la v1.
