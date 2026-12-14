const { createClerkClient } = require('@clerk/backend');

// Datos del usuario de Clerk que no vienen en el token de sesión. Por ahora
// solo el email verificado, que hace falta para aceptar invitaciones de
// co-dueño (tarjeta 1.7).
//
// Se puede reemplazar en los tests con setEmailResolver, para no llamar a
// la API de Clerk.

let clerkClient = null;
const getClient = () => {
    if (!clerkClient) clerkClient = createClerkClient({ secretKey: process.env.CLERK_SECRET_KEY });
    return clerkClient;
};

/**
 * Busca en Clerk los emails VERIFICADOS del usuario. Una invitación solo se
 * acepta con un email verificado: si no, cualquiera podría registrarse con
 * el email de otro y quedarse con su invitación.
 * @param {string} clerkUserId
 * @returns {Promise<string[]>} Emails verificados, en minúscula (el principal primero).
 */
const emailsDesdeClerk = async (clerkUserId) => {
    if (!process.env.CLERK_SECRET_KEY) return [];
    const user = await getClient().users.getUser(clerkUserId);
    const verificados = (user.emailAddresses || [])
        .filter((e) => e.verification && e.verification.status === 'verified')
        .sort((a, b) => (a.id === user.primaryEmailAddressId ? -1 : b.id === user.primaryEmailAddressId ? 1 : 0))
        .map((e) => String(e.emailAddress).toLowerCase().trim());
    return verificados;
};

let resolver = emailsDesdeClerk;

/**
 * @param {string} clerkUserId
 * @returns {Promise<string[]>}
 */
const getVerifiedEmails = (clerkUserId) => resolver(clerkUserId);

/** Solo para tests (y devAuth): reemplaza cómo se obtienen los emails. */
const setEmailResolver = (fn) => { resolver = fn || emailsDesdeClerk; };

module.exports = { getVerifiedEmails, setEmailResolver };
