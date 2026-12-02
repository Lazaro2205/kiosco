// Búsqueda de artículos por código leído con el lector (o tipeado).
// Orden de prioridad:
//   1. código de barras exacto
//   2. código interno exacto (sin importar mayúsculas)
//   3. mismo código de barras ignorando ceros a la izquierda y símbolos
//      (un UPC de 12 dígitos y su EAN-13 con un 0 adelante son el mismo producto)

export const normalizarCodigo = (codigo) => String(codigo ?? '').trim();

const soloDigitos = (codigo) => String(codigo ?? '').replace(/\D/g, '').replace(/^0+/, '');

export function buscarPorCodigo(articulos, codigo) {
    const c = normalizarCodigo(codigo);
    if (!c || !Array.isArray(articulos)) return null;

    const porBarras = articulos.find((a) => a.barcode && String(a.barcode).trim() === c);
    if (porBarras) return porBarras;

    const minus = c.toLowerCase();
    const porCodigo = articulos.find((a) => a.code && String(a.code).trim().toLowerCase() === minus);
    if (porCodigo) return porCodigo;

    const digitos = soloDigitos(c);
    if (digitos.length >= 6) {
        return articulos.find((a) => a.barcode && soloDigitos(a.barcode) === digitos) || null;
    }
    return null;
}
