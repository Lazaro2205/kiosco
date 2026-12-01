// Guarda de multi-empresa: todos los services reciben `orgId` como primer
// parámetro (sale del token vía req.orgId, nunca del body ni de la URL).
// Si llega vacío es un bug de quien llama, no un error del usuario: se corta
// acá con un 500 antes de ejecutar cualquier consulta, para que una consulta
// sin filtro de empresa nunca llegue a la base.
const requireOrgId = (orgId) => {
    if (!orgId) {
        throw new Error('orgId es obligatorio: el service se llamó sin empresa');
    }
    return orgId;
};

module.exports = { requireOrgId };
