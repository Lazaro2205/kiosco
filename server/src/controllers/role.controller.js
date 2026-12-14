const { PERMISSIONS } = require('../config/permissions');

// Catálogo de permisos disponibles, para armar un rol en el panel.
// Es igual para todas las empresas (vive en el código), por eso no consulta la base.
const getPermissions = (req, res) => {
    res.json({ success: true, data: PERMISSIONS });
};

module.exports = { getPermissions };
