// Elige qué auth del PROPIETARIO se monta (tarjeta 1.6):
//
//   - devAuth (bypass, entra como el dueño demo): SOLO si NODE_ENV=development
//     y no hay CLERK_SECRET_KEY. Sirve para trabajar en local mientras el
//     front no tiene Clerk (tarjeta 1.8).
//   - ownerAuth (Clerk): en cualquier otro caso. Sin un token de Clerk válido
//     la API del dueño responde 401.
//
// Es el único lugar donde se decide: app.js y hybridAuth importan de acá.
const clerk = require('./ownerAuth');
const dev = require('./devAuth');

const usaDevAuth = () =>
    process.env.NODE_ENV === 'development' && !process.env.CLERK_SECRET_KEY;

// Se resuelve en cada request (y no al cargar el módulo) para que el modo
// siga siempre las variables de entorno vigentes, por ejemplo en los tests.
const ownerAuth = (req, res, next) =>
    (usaDevAuth() ? dev.ownerAuth : clerk.ownerAuth)(req, res, next);

/** Texto para el log de arranque. */
const describirModo = () => (usaDevAuth()
    ? 'devAuth (desarrollo, sin Clerk: entra como el dueño demo)'
    : 'Clerk (ownerAuth)');

module.exports = { ownerAuth, requireOrg: clerk.requireOrg, usaDevAuth, describirModo };
