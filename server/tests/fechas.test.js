// Fechas en hora de Argentina (tarjeta 1.10). No usa base de datos.
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { dayRange, parseDateFilter } = require('../src/utils/dates');

describe('Fechas en hora de Argentina', () => {
    it('el día de una venta a las 23 h de Argentina es ese día, aunque en UTC ya sea el siguiente', () => {
        // 30/11 02:00 UTC = 29/11 23:00 en Argentina
        const { start, end } = dayRange(new Date('2026-11-30T02:00:00Z'));
        assert.equal(start.toISOString(), '2026-11-29T03:00:00.000Z');
        assert.equal(end.toISOString(), '2026-11-30T02:59:59.999Z');
    });

    it('un filtro con solo fecha toma el día completo de Argentina', () => {
        assert.equal(parseDateFilter('2026-11-30', 'from').toISOString(), '2026-11-30T03:00:00.000Z');
        assert.equal(parseDateFilter('2026-11-30', 'to').toISOString(), '2026-12-01T02:59:59.999Z');
    });

    it('un filtro con fecha y hora se usa tal cual', () => {
        assert.equal(parseDateFilter('2026-11-30T15:00:00Z', 'from').toISOString(), '2026-11-30T15:00:00.000Z');
    });

    it('una fecha inválida es un error 400', () => {
        assert.throws(() => parseDateFilter('ayer', 'from'), { status: 400 });
        assert.throws(() => parseDateFilter('2026-13-45', 'to'), { status: 400 });
    });
});
