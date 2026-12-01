const { TIMEZONE } = require('../config/constants');
const { AppError } = require('../middlewares/error');

// Fechas según la zona horaria del negocio (config/constants.js), no la del
// server. En Mongo las fechas se guardan en UTC: acá se calcula qué instante
// UTC corresponde al inicio y al fin de un día en Argentina.

const SOLO_FECHA = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Diferencia en ms entre la hora local de la zona y UTC en un instante dado
 * (Argentina: -3 h). Se calcula con Intl para no depender del server.
 * @param {Date} date
 * @returns {number}
 */
const offsetMs = (date) => {
    const partes = Object.fromEntries(
        new Intl.DateTimeFormat('en-US', {
            timeZone: TIMEZONE, hourCycle: 'h23',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        }).formatToParts(date).map(p => [p.type, p.value])
    );
    const comoUtc = Date.UTC(partes.year, partes.month - 1, partes.day, partes.hour, partes.minute, partes.second);
    return comoUtc - Math.floor(date.getTime() / 1000) * 1000;
};

/**
 * Inicio y fin del día (en la zona del negocio) que contiene a `date`.
 * @param {Date} [date=new Date()]
 * @returns {{ start: Date, end: Date }} 00:00:00.000 y 23:59:59.999 locales, en UTC.
 */
const dayRange = (date = new Date()) => {
    const local = new Date(date.getTime() + offsetMs(date));
    const y = local.getUTCFullYear(), m = local.getUTCMonth(), d = local.getUTCDate();
    const inicioComoUtc = Date.UTC(y, m, d, 0, 0, 0, 0);
    const start = new Date(inicioComoUtc - offsetMs(new Date(inicioComoUtc)));
    const end = new Date(start.getTime() + 24 * 60 * 60 * 1000 - 1);
    return { start, end };
};

/**
 * Interpreta un filtro de fecha que llega por query (`from` o `to`).
 * - Solo fecha ("2026-11-30"): es un día del negocio. `from` toma su inicio
 *   y `to` su fin, así `to=2026-11-30` incluye las ventas de esa noche.
 * - Fecha con hora (ISO): se usa tal cual.
 * @param {string} value
 * @param {'from'|'to'} edge
 * @returns {Date}
 * @throws {Error} 400 si la fecha es inválida.
 */
const parseDateFilter = (value, edge) => {
    const texto = String(value).trim();
    if (SOLO_FECHA.test(texto)) {
        const mediodia = new Date(`${texto}T12:00:00Z`);
        if (Number.isNaN(mediodia.getTime())) throw new AppError(400, `Fecha inválida: ${texto}`);
        const { start, end } = dayRange(mediodia);
        return edge === 'from' ? start : end;
    }
    const fecha = new Date(texto);
    if (Number.isNaN(fecha.getTime())) throw new AppError(400, `Fecha inválida: ${texto}`);
    return fecha;
};

module.exports = { dayRange, parseDateFilter };
