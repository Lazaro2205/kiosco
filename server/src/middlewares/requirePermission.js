const { Role } = require('../models');
const { isPermission } = require('../config/permissions');

// Protege una ruta con un permiso del catálogo (config/permissions.js):
//
//   router.post('/anular', requirePermission('ventas.anular'), anular);
//
// Va DESPUÉS de la auth (operatorAuth, hybridAuth, ownerAuth...), que es la que
// deja req.owner o req.operator:
//   - dueño (req.owner): pasa siempre, tiene acceso total.
//   - operario: se lee su rol de la base EN CADA request (no del token), así
//     que si el dueño le cambia el rol o los permisos del rol, rige al instante.
//     Sin rol o sin el permiso: 403.
//   - sin ninguno de los dos: 401.
//
// Si el código no está en el catálogo (un error de tipeo, por ejemplo) falla al
// arrancar el server, no recién cuando alguien llama a la ruta.
function requirePermission(code) {
    if (!isPermission(code)) {
        throw new Error(`requirePermission: el permiso "${code}" no existe en el catálogo (config/permissions.js)`);
    }

    return async function (req, res, next) {
        try {
            if (req.owner) return next();

            if (!req.operator || !req.orgId) {
                return res.status(401).json({ success: false, message: 'No autenticado' });
            }

            const sinRol = () => res.status(403).json({
                success: false,
                code: 'NO_ROLE',
                message: 'Tu usuario no tiene un rol asignado. Consultá con el dueño'
            });
            if (!req.operator.roleId) return sinRol();

            // El rol tiene que ser de la empresa del usuario.
            const role = await Role.findOne({ _id: req.operator.roleId, orgId: req.orgId }).select('permissions');
            if (!role) return sinRol();

            if (!role.permissions.includes(code)) {
                return res.status(403).json({
                    success: false,
                    code: 'FORBIDDEN',
                    message: 'No tenés permiso para realizar esta acción',
                    permission: code
                });
            }

            req.permissions = role.permissions;
            next();
        } catch (error) {
            next(error);
        }
    };
}

module.exports = { requirePermission };
