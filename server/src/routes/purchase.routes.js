const express = require('express');
const { getAll, create, confirm } = require('../controllers/purchase.controller');

const router = express.Router();

// La autenticación (ownerAuth + requireOrg) se aplica al montar este router
// en app.js, porque es la misma para todo el módulo.
// ?branchId&status (status=en_revision para las compras apartadas, tarjeta 3.2)
router.get('/', getAll);
// Body: { branchId, items, paymentMethod, supplierId?, review?: { reason } }.
// Cada ítem puede traer quickEntryIds: los ingresos rápidos que cubre.
router.post('/', create);
// Confirma una compra en revisión: { note, items? }
router.post('/:id/confirm', confirm);

module.exports = router;
