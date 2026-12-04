# Decisión 7 · Lotes, vencimientos y sectores de stock

**Estado:** aprobada el 21/11/2026.

## Qué se decidió

Se vende primero lo que vence antes, de forma automática si se puede, y habrá stock real por lote o por sector si el local lo necesita.

## Qué es el stock por lote

Antes el sistema sabía "hay 50 yogures en Centro". Con stock por lote sabe "hay 20 del lote L1, que vence el 2/12, y 30 del lote L2, que vence el 15/12". Cada compra crea un lote con su cantidad y fecha de vencimiento, y cada venta descuenta del lote que vence primero. Con eso se puede avisar "vencen 20 yogures en 3 días" y registrar el retiro de lo vencido como pérdida.

## Hasta dónde se automatiza

El código de barras común identifica el producto, no el lote. Por eso el sistema no sabe qué yogur agarró el cliente: supone que se vendió el que vence primero. Si en la góndola están mal acomodados, el stock por lote del sistema se separa del real, y se corrige con un ajuste al retirar los vencidos. El sistema puede descontar automáticamente lo que vence antes, pero **eso sigue siendo una suposición** que depende de cómo se acomoda la mercadería.

## Cómo implementarlo (propuesta)

- Lotes solo para las categorías marcadas con `requiereVencimiento`, que ya existe. El resto de los artículos sigue con stock total.
- Colección nueva `stockLots` (`orgId`, `branchId`, `articleId`, lote, vencimiento, cantidad). El stock total del artículo es la suma de sus lotes.
- Alerta configurable (por ejemplo, 7 días antes) y un reporte de productos por vencer.
- Movimiento "baja por vencimiento", que descuenta del lote y registra la pérdida al costo.

## Sectores de stock

Para la v1 se usa el sector **solo como etiqueta**, para saber dónde está el producto, sin dividir cantidades por sector. Dividirlas obliga a registrar cada traslado del depósito a la góndola, y en un kiosco nadie lo va a hacer. Si un local lo necesita, se agrega después.

## Fase

Fase 4 (Cerrar la v1). Hoy lote y vencimiento en compras son solo informativos.
