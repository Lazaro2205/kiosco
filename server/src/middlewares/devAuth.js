const { adjuntarYSeguir, requireOrg } = require('./ownerAuth');

// Auth DEV del PROPIETARIO: bypass de Clerk para trabajar en local sin la app
// de Clerk. Por defecto entra como el dueño de la empresa demo (seedData.js).
//
// Para probar varios dueños en local (tarjeta 1.7) se puede simular otro
// dueño con el header X-Dev-Owner-Email: entra como un usuario distinto con
// ese email ya "verificado", así puede aceptar una invitación de co-dueño.
//
// Solo se monta con NODE_ENV=development y sin CLERK_SECRET_KEY (ver
// middlewares/auth.js). Por las dudas, si alguna vez llega a ejecutarse fuera
// de desarrollo se niega: nunca puede dejar entrar a nadie en producción.
const DEMO_OWNER_CLERK_ID = 'demo_owner_sin_clerk';
const DEMO_OWNER_EMAIL = 'demo@kiosco.local';

const ownerAuth = (req, res, next) => {
    if (process.env.NODE_ENV !== 'development') {
        return res.status(401).json({ success: false, message: 'No autenticado' });
    }
    const simulado = String((req.headers && req.headers['x-dev-owner-email']) || '').toLowerCase().trim();
    const owner = simulado
        ? { clerkUserId: `dev_${simulado}`, devEmails: [simulado] }
        : { clerkUserId: DEMO_OWNER_CLERK_ID, devEmails: [DEMO_OWNER_EMAIL] };
    return adjuntarYSeguir(req, res, next, owner);
};

module.exports = { ownerAuth, requireOrg, DEMO_OWNER_CLERK_ID, DEMO_OWNER_EMAIL };
