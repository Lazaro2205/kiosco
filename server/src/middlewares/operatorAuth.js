const jwt = require('jsonwebtoken');
const models = require('../models');
const { User } = models;

// Auth del OPERARIO: JWT propio emitido en /api/auth/operator/login.
// El token ya trae la sucursal activa elegida al loguear.
//
// Además de validar la firma, se consulta al usuario en la base en CADA
// request: el token dura 12 h y, sin esta consulta, un operario que el dueño
// desactiva (o borra) seguiría pudiendo vender hasta que el token expire.
// La respuesta es 401 (no 403) porque la sesión dejó de valer: el front,
// ante un 401, borra el token y manda al login.
async function operatorAuth(req, res, next) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return res.status(401).json({ success: false, message: 'Token no proporcionado' });
    }

    let payload;
    try {
        payload = jwt.verify(authHeader.split(' ')[1], process.env.JWT_SECRET);
        if (payload.kind !== 'operator') throw new Error('tipo de token inválido');
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Token inválido o expirado' });
    }
    if (!payload.orgId) {
        return res.status(401).json({ success: false, message: 'Token inválido: falta orgId' });
    }

    let user;
    try {
        // Filtra por empresa además de por id: el usuario tiene que ser de la
        // empresa que dice el token.
        user = await User.findOne({ _id: payload.sub, orgId: payload.orgId }).select('active roleId');
    } catch (error) {
        // Un fallo de la base no es un token inválido: lo atiende el handler central.
        return next(error);
    }
    if (!user) {
        return res.status(401).json({ success: false, message: 'Sesión inválida: el usuario ya no existe' });
    }
    if (!user.active) {
        return res.status(401).json({ success: false, message: 'Tu usuario está desactivado. Consultá con el dueño' });
    }

    req.operator = {
        userId: payload.sub,
        orgId: payload.orgId,
        branchId: payload.branchId,
        username: payload.username,
        name: payload.name,
        // Rol actual del usuario (leído de la base, no del token): lo usa requirePermission.
        roleId: user.roleId || null
    };
    req.orgId = req.operator.orgId;
    // req.tenantModels queda como puente hasta que organization.controller deje
    // de usarlo: ahora son los modelos compartidos.
    req.tenantModels = models;

    next();
}

module.exports = { operatorAuth };
