const express = require('express');
const { requirePermission } = require('../middlewares/requirePermission');
const { getPermissions } = require('../controllers/role.controller');

const router = express.Router();

// Se monta en app.js con hybridAuth: entran el dueño y los operarios.
// Cada ruta declara el permiso que exige.
router.get('/permissions', requirePermission('roles.gestionar'), getPermissions);

module.exports = router;
