const jwt = require('jsonwebtoken');
const { operatorAuth } = require('./operatorAuth');
const { ownerAuth, requireOrg } = require('./auth');

// Auth combinada para rutas de "administración" a las que puede entrar tanto
// el propietario (acceso total) como un operario con permiso concedido
// (ver checkAccess.js).
//
// El token de operario es un JWT propio con { kind: 'operator', ... }; el
// del propietario es la sesión de Clerk (o devAuth en desarrollo, ver
// middlewares/auth.js). Se decide según esa marca cuál auth aplicar. Decodificar
// sin verificar acá es seguro: operatorAuth verifica la firma, y un token que no
// dice ser de operario pasa por ownerAuth, que lo verifica con Clerk.
const hybridAuth = (req, res, next) => {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        const payload = jwt.decode(authHeader.split(' ')[1]);
        if (payload && payload.kind === 'operator') {
            return operatorAuth(req, res, next);
        }
    }
    return ownerAuth(req, res, (err) => {
        if (err) return next(err);
        requireOrg(req, res, next);
    });
};

module.exports = { hybridAuth };
