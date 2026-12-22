const express = require('express');
const { requireOrg } = require('../middlewares/auth');
const {
    getMine, bootstrap, getPlan, getOwners, invite, cancelInvite, removeOwner,
    getSettings, updateSettings
} = require('../controllers/organization.controller');

const router = express.Router();

// La autenticación (ownerAuth) se aplica al montar este router en app.js:
// todo esto es solo para dueños (los operarios no entran).

// Al entrar: acepta invitaciones de co-dueño y devuelve la empresa elegida
// y la lista de empresas del dueño.
router.get('/me', getMine);
// Crea una empresa nueva con el dueño logueado como único dueño.
router.post('/bootstrap', bootstrap);

// Plan de la empresa elegida y del dueño, con lo que usa de cada límite (tarjeta 4.3).
router.get('/plan', requireOrg, getPlan);

// Dueños de la empresa elegida (tarjeta 1.7).
router.get('/owners', requireOrg, getOwners);
router.post('/owners/invitations', requireOrg, invite);                // body { email }
router.delete('/owners/invitations/:id', requireOrg, cancelInvite);
router.delete('/owners/:clerkUserId', requireOrg, removeOwner);       // también para salir uno mismo

// Ajustes de la empresa elegida (tarjeta 4.1): { diasAvisoVencimiento }.
router.get('/settings', requireOrg, getSettings);
router.patch('/settings', requireOrg, updateSettings);

module.exports = router;
