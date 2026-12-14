// Quién hizo una operación, para dejarlo en el historial de stock.
// Formato: { kind: 'owner' | 'operator' | 'sistema', id, name }.

/**
 * Arma el actor a partir del request autenticado (dueño u operario).
 * @param {import('express').Request} req
 * @returns {{ kind: string, id: string, name?: string }}
 */
const actorDesdeRequest = (req) => {
    if (req.owner) {
        const dueno = req.org?.owners?.find((o) => o.clerkUserId === req.owner.clerkUserId);
        return { kind: 'owner', id: req.owner.clerkUserId, name: dueno?.email };
    }
    if (req.operator) {
        return { kind: 'operator', id: String(req.operator.userId), name: req.operator.name };
    }
    return { kind: 'sistema', id: 'desconocido' };
};

/**
 * Acepta un actor completo o un texto suelto (ej. 'seed' en el seed y los
 * tests), y devuelve siempre un actor.
 * @param {Object|string} [actor]
 * @returns {{ kind: string, id: string, name?: string }}
 */
const normalizarActor = (actor) => {
    if (actor && typeof actor === 'object') return actor;
    return { kind: 'sistema', id: actor ? String(actor) : 'desconocido' };
};

module.exports = { actorDesdeRequest, normalizarActor };
