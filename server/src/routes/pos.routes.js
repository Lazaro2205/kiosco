const express = require('express');
const { getForOperator, quickEntryOperator, getLotsOperator, expireOperator } = require('../controllers/article.controller');
const { checkAccess } = require('../middlewares/checkAccess');
const { getOpen, open, close, getLastClosed } = require('../controllers/cash.controller');
const {
    create: createSale, getCurrentSession, getRecent, voidOne: voidSale, createReturn, getByNumber
} = require('../controllers/sale.controller');
const { getAll: getSuppliers } = require('../controllers/supplier.controller');
const { create: createNote, getMine: getMyNotes } = require('../controllers/note.controller');

const router = express.Router();

// Fachada de rutas para el OPERARIO (req.operator: su organización y su
// sucursal activa ya vienen en el token). No es un recurso propio: cada
// handler vive en el controller de su dominio (article/cash/sale/supplier/note);
// acá solo se exponen bajo el prefijo /api/pos.

// Catálogo con existencias de MI sucursal (para la grilla del punto de venta).
router.get('/articles', getForOperator);

// Estado y operación de la caja de mi sucursal. En las rutas que todavía traen
// :branchId, el valor de la URL se ignora: se usa la sucursal del token.
router.get('/cash', getOpen);
router.post('/cash/open', open);
router.post('/cash/close', close);
router.get('/cash/last-session/:branchId', getLastClosed);

// Ingreso rápido de mercadería que llegó sin cargar (tarjeta 3.2). Exige el
// acceso PROVISORIO stock_ingreso_rapido (pasa a permiso de rol en la 2.1).
router.post('/stock/quick-entry', checkAccess('stock_ingreso_rapido'), quickEntryOperator);

// Lotes y baja de lo vencido desde la caja (tarjeta 4.1). Solo lotes de la
// sucursal del operario. Acceso PROVISORIO stock_vencimientos (pasa a ser
// stock.vencimientos en la 2.1).
router.get('/stock/lots', checkAccess('stock_vencimientos'), getLotsOperator);
router.post('/stock/lots/:lotId/expire', checkAccess('stock_vencimientos'), expireOperator);

// Proveedores activos: el operario los necesita para las notas de compra.
router.get('/suppliers', getSuppliers);

// Notas que el operario envía al propietario.
router.post('/notes', createNote);
router.get('/notes/mine', getMyNotes);

// Ventas: registrar, ver el turno actual, ver recientes de una sucursal.
router.post('/sales', createSale);
router.get('/sales', getCurrentSession);
router.get('/sales/recent/:branchId', getRecent);

// Anulación y devolución (tarjeta 3.3). Exigen los accesos PROVISORIOS
// ventas_anular y ventas_devolver (pasan a permisos de rol en la 2.1).
// Buscar una venta por número no pide acceso extra: el operario ya ve las
// ventas de su sucursal, y solo trae las de su sucursal.
router.get('/sales/number/:number', getByNumber);
router.post('/sales/:id/void', checkAccess('ventas_anular'), voidSale);
router.post('/sales/:id/returns', checkAccess('ventas_devolver'), createReturn);

module.exports = router;
