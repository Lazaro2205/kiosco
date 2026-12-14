const { verifyToken } = require('@clerk/backend');
const models = require('../models');
const { AppError } = require('./error');

// Auth del PROPIETARIO (tarjeta 1.6): verifica el token de sesión de Clerk y
// deja resuelto quién es el dueño y con qué empresa trabaja:
//   req.owner  = { clerkUserId }
//   req.org    = empresa con la que trabaja (o null si no tiene o no eligió)
//   req.orgs   = todas las empresas activas en las que es dueño
//   req.orgId  = req.org._id. Sale SIEMPRE de la sesión, nunca del body ni de
//                la URL: es lo que usan todos los services para filtrar.
//
// Sin token, con un token inválido o vencido responde 401. Un error de la
// base no es culpa del token, así que se deja pasar al errorHandler (500).

// Orígenes del front desde los que se aceptan sesiones (claim `azp` del token
// de Clerk). Se reusan los de CORS: si CORS_ORIGIN está vacío no se valida.
const authorizedParties = () =>
    (process.env.CORS_ORIGIN || '').split(',').map((o) => o.trim()).filter(Boolean);

/**
 * Lee el Bearer token del header Authorization.
 * @param {import('express').Request} req
 * @returns {string|null}
 */
const leerBearer = (req) => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    return authHeader.slice('Bearer '.length).trim() || null;
};

/**
 * Adjunta al request el dueño y la empresa con la que trabaja. Compartido
 * entre ownerAuth (Clerk) y devAuth (desarrollo) para que los dos dejen el
 * request exactamente igual.
 *
 * Un dueño puede tener varias empresas (tarjeta 1.7): elige con cuál trabajar
 * mandando el header X-Org-Id. Si tiene una sola no hace falta. El header solo
 * elige entre SUS empresas; si pide otra, 403.
 *
 * Deja: req.owner, req.org (o null), req.orgs (todas las del dueño),
 * req.orgId y req.orgSelectionRequired.
 * @param {import('express').Request} req
 * @param {{ clerkUserId: string, devEmails?: string[] }} owner
 */
const adjuntarOrganizacion = async (req, owner) => {
    // require diferido: el service importa middlewares/error y este módulo lo
    // cargan los middlewares al arrancar.
    const { resolveOrganizationForOwner } = require('../services/organization.service');
    req.owner = owner;
    const pedida = req.headers && req.headers['x-org-id'];
    const { org, orgs, needsSelection } = await resolveOrganizationForOwner(owner.clerkUserId, pedida);
    req.org = org;
    req.orgs = orgs;
    req.orgSelectionRequired = needsSelection;
    req.orgId = org ? org._id : undefined;
    // req.tenantModels queda como puente: son los modelos compartidos (una
    // sola base filtrada por orgId).
    req.tenantModels = org ? models : undefined;
};

/**
 * Corre adjuntarOrganizacion y traduce sus errores: un AppError (empresa
 * ajena) se responde con su status; cualquier otro va al errorHandler.
 */
const adjuntarYSeguir = async (req, res, next, owner) => {
    try {
        await adjuntarOrganizacion(req, owner);
    } catch (error) {
        if (error instanceof AppError) {
            return res.status(error.status).json({ success: false, message: error.message, code: error.code });
        }
        return next(error);
    }
    next();
};

const ownerAuth = async (req, res, next) => {
    if (!process.env.CLERK_SECRET_KEY) {
        return res.status(503).json({
            success: false,
            code: 'CLERK_NOT_CONFIGURED',
            message: 'Clerk no está configurado en el servidor (falta CLERK_SECRET_KEY)'
        });
    }

    const token = leerBearer(req);
    if (!token) {
        return res.status(401).json({ success: false, message: 'Token no proporcionado' });
    }

    let payload;
    try {
        const parties = authorizedParties();
        payload = await verifyToken(token, {
            secretKey: process.env.CLERK_SECRET_KEY,
            ...(parties.length ? { authorizedParties: parties } : {})
        });
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Sesión inválida o expirada' });
    }

    if (!payload || !payload.sub) {
        return res.status(401).json({ success: false, message: 'Sesión inválida o expirada' });
    }

    return adjuntarYSeguir(req, res, next, { clerkUserId: payload.sub });
};

// Exige que el propietario tenga una empresa elegida: si tiene varias y no
// mandó X-Org-Id, 409 ORG_SELECTION_REQUIRED con la lista para el selector;
// si no tiene ninguna, 409 ORG_REQUIRED (tiene que crearla).
const requireOrg = (req, res, next) => {
    if (req.orgSelectionRequired) {
        return res.status(409).json({
            success: false,
            code: 'ORG_SELECTION_REQUIRED',
            message: 'Elegí con qué empresa querés trabajar',
            orgs: (req.orgs || []).map((o) => ({ id: o._id, name: o.name, code: o.code }))
        });
    }
    if (!req.org || !req.orgId) {
        return res.status(409).json({
            success: false,
            code: 'ORG_REQUIRED',
            message: 'Primero debes crear tu organización'
        });
    }
    next();
};

module.exports = { ownerAuth, requireOrg, adjuntarOrganizacion, adjuntarYSeguir, leerBearer };
