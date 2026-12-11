const express = require('express');
const { operatorLogin } = require('../controllers/auth.controller');
const { loginRateLimit } = require('../middlewares/loginRateLimit');

const router = express.Router();

// Ruta pública (no requiere auth): login de operarios. Con freno contra
// adivinar claves (ver middlewares/loginRateLimit.js).
router.post('/operator/login', loginRateLimit, operatorLogin);

module.exports = router;
