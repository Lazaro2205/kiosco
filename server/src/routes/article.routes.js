const express = require('express');
const {
    getAll, create, update, deactivate, setStock, getMovements, getLowStockList,
    getLotsList, getExpiringList, expire
} = require('../controllers/article.controller');

const router = express.Router();

// La autenticación (ownerAuth + requireOrg) se aplica al montar este router
// en app.js, porque es la misma para todo el módulo.

// Catálogo del propietario. ?branchId=... agrega existencias de esa sucursal.
router.get('/', getAll);
// Historial de movimientos de stock (tarjeta 3.1).
// Filtros: ?branchId&articleId&type&from&to&page&limit
router.get('/stock-movements', getMovements);
// Lista de faltantes de una sucursal (tarjeta 3.2, planes pagos). ?branchId
router.get('/low-stock', getLowStockList);
// Lotes y vencimientos (tarjeta 4.1). Lotes de una sucursal: ?branchId&articleId.
router.get('/lots', getLotsList);
// Lo que vence pronto y lo vencido (planes pagos): ?branchId&days.
router.get('/expiring', getExpiringList);
// Baja por vencimiento de un lote: { quantity?, reason? }.
router.post('/lots/:lotId/expire', expire);
router.post('/', create);
router.put('/:id', update);
// Ajuste manual: { branchId, quantity } fija el valor; { branchId, increment,
// unitCost } suma (el costo es obligatorio al sumar) o resta; { branchId,
// minStock } guarda el stock mínimo. Opcional: reason (motivo, queda en el
// historial). Lotes (4.1): al sumar, expiresAt y lotCode; al restar, lotId.
router.patch('/:id/stock', setStock);
router.delete('/:id', deactivate);

module.exports = router;
