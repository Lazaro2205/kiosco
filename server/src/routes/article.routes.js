const express = require('express');
const { getAll, create, update, deactivate, setStock, getMovements } = require('../controllers/article.controller');

const router = express.Router();

// La autenticación (ownerAuth + requireOrg) se aplica al montar este router
// en app.js, porque es la misma para todo el módulo.

// Catálogo del propietario. ?branchId=... agrega existencias de esa sucursal.
router.get('/', getAll);
// Historial de movimientos de stock (tarjeta 3.1).
// Filtros: ?branchId&articleId&type&from&to&page&limit
router.get('/stock-movements', getMovements);
router.post('/', create);
router.put('/:id', update);
// Ajuste manual: { branchId, quantity } fija el valor, { branchId, increment }
// suma o resta. Opcional: reason (motivo, queda en el historial).
router.patch('/:id/stock', setStock);
router.delete('/:id', deactivate);

module.exports = router;
