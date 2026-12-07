# Decisión 6 · Notas de faltantes por sector

**Estado:** aprobada el 21/11/2026.
**Tarjetas relacionadas:** 2.3 (sectores y usuarios) y 3.8 (notas de faltantes).

## Qué se decidió

La "nota de compra" pasa a ser **un aviso de un empleado al dueño sobre lo que falta en el stock de su sector**. El dueño decide qué comprar. Los sectores los define el dueño y los asigna a cada usuario.

## Cómo implementarlo (propuesta)

- Colección nueva `sectors` (`orgId`, `branchId`, `name`), por ejemplo: bebidas, golosinas, heladera, depósito. Cada usuario tiene un `sectorId` opcional.
- La nota pasa a ser un **pedido de faltantes**: sector, artículos con cantidad sugerida y comentario. No lleva costos ni pago y **no genera asiento contable**, así que el error de cerrar una nota de compra (da 500 porque el asiento usa un origen que el libro diario no acepta) desaparece.
- Estados: pendiente, vista, comprada, descartada.
- Opcional: en la vista del dueño, un botón "armar compra" precarga una compra con los faltantes que elija. La compra la confirma el dueño.
- Las notas de mantenimiento y los reportes siguen igual.

## Fase

Fase 3 (Operación diaria); los sectores se crean en la Fase 2.
