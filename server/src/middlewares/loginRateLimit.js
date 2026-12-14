// Freno contra adivinar claves en el login de operarios.
//
// Las claves de operario pueden ser cortas (mínimo 4 caracteres), así que
// sin un freno alguien con el código de empresa y un usuario podría probar
// todas las combinaciones. Dos contadores de intentos fallidos (401):
//   - por empresa + usuario + IP: 5 fallos → bloqueado 15 minutos;
//   - por IP: 50 fallos → bloqueada 15 minutos (alguien probando muchos
//     usuarios). Es alto a propósito: un kiosco entero puede salir a internet
//     con la misma IP.
// Un login correcto borra el contador de ese usuario.
//
// Se guarda en memoria: alcanza mientras haya un solo servidor. Si se corre
// en varios, pasar los contadores a algo compartido (Redis o la base).

const VENTANA_MS = 15 * 60 * 1000;
const MAX_POR_USUARIO = 5;
const MAX_POR_IP = 50;

/** clave → { fallos, desde, bloqueadoHasta } */
const contadores = new Map();

const claveUsuario = (req) => [
    'u', req.ip,
    String(req.body?.orgCode || '').trim().toUpperCase(),
    String(req.body?.username || '').trim().toLowerCase()
].join('|');
const claveIp = (req) => `ip|${req.ip}`;

/** Segundos que le faltan a un bloqueo vigente, o 0 si no está bloqueado. */
const segundosBloqueado = (clave, ahora) => {
    const c = contadores.get(clave);
    return c && c.bloqueadoHasta > ahora ? Math.ceil((c.bloqueadoHasta - ahora) / 1000) : 0;
};

/** Suma un fallo y bloquea si se llegó al máximo. Los fallos viejos (fuera de la ventana) no cuentan. */
const sumarFallo = (clave, maximo, ahora) => {
    let c = contadores.get(clave);
    if (!c || ahora - c.desde > VENTANA_MS) c = { fallos: 0, desde: ahora, bloqueadoHasta: 0 };
    c.fallos += 1;
    if (c.fallos >= maximo) {
        c.bloqueadoHasta = ahora + VENTANA_MS;
        c.fallos = 0;
        c.desde = ahora;
    }
    contadores.set(clave, c);
};

/**
 * Middleware para POST /api/auth/operator/login. Responde 429
 * TOO_MANY_ATTEMPTS (con Retry-After) mientras dura un bloqueo.
 */
const loginRateLimit = (req, res, next) => {
    const ahora = Date.now();
    const kUsuario = claveUsuario(req);
    const kIp = claveIp(req);
    const espera = Math.max(segundosBloqueado(kUsuario, ahora), segundosBloqueado(kIp, ahora));
    if (espera > 0) {
        res.set('Retry-After', String(espera));
        return res.status(429).json({
            success: false,
            message: `Demasiados intentos fallidos. Probá de nuevo en ${Math.ceil(espera / 60)} minutos.`,
            code: 'TOO_MANY_ATTEMPTS'
        });
    }

    res.on('finish', () => {
        if (res.statusCode === 401) {
            const momento = Date.now();
            sumarFallo(kUsuario, MAX_POR_USUARIO, momento);
            sumarFallo(kIp, MAX_POR_IP, momento);
        } else if (res.statusCode < 400) {
            contadores.delete(kUsuario);
        }
    });
    next();
};

/** Borra todos los contadores (para los tests). */
loginRateLimit.reset = () => contadores.clear();

// Limpieza cada 15 minutos de los contadores vencidos, para que el Map no
// crezca sin fin. unref: no impide que el proceso termine.
setInterval(() => {
    const ahora = Date.now();
    for (const [clave, c] of contadores) {
        if (c.bloqueadoHasta <= ahora && ahora - c.desde > VENTANA_MS) contadores.delete(clave);
    }
}, VENTANA_MS).unref();

module.exports = { loginRateLimit, MAX_POR_USUARIO, MAX_POR_IP };
