// Arma una empresa de prueba completa. Dos empresas creadas con esta función
// comparten a propósito el código de artículo, el código de barras, el nombre
// de sucursal y el usuario: así los tests de separación prueban que lo único
// que las distingue es el orgId.
const bcrypt = require('bcrypt');
const { Organization, Account, Branch, User, Category, Supplier, Article } = require('../../src/models');
const { createPurchase } = require('../../src/services/purchase.service');

/**
 * Crea una empresa con una sucursal, un operario, categorías, un proveedor y
 * tres artículos. Con `conStock` carga stock con una compra real.
 *
 * Stock inicial (si conStock): 10 Coca a $1000, 20 alfajores a $400 y 5
 * yogures a $1500 (lote L-1). Total de la compra: $25.500.
 * Precios de venta: Coca $1800, alfajor $800, yogur $2200.
 *
 * @param {string} code Código de la empresa (ej: 'EMPA').
 * @param {Object} [opciones]
 * @param {boolean} [opciones.conStock=true]
 * @param {string} [opciones.usuario='juan']
 * @param {string} [opciones.plan='esencial'] Plan del dueño. Por defecto uno
 *   pago, para que los límites del plan gratis (tarjeta 4.3) no interfieran
 *   con los demás tests.
 */
async function crearEmpresa(code, { conStock = true, usuario = 'juan', plan = 'esencial' } = {}) {
    await Account.create({ clerkUserId: `owner_${code}`, plan });
    const org = await Organization.create({
        name: `Empresa ${code}`, code,
        owners: [{ clerkUserId: `owner_${code}`, email: `owner_${code.toLowerCase()}@test.local` }],
        createdBy: `owner_${code}`
    });
    const orgId = org._id;

    const branch = await Branch.create({ orgId, name: 'Sucursal Centro' });

    const user = await User.create({
        orgId, username: usuario, name: `${usuario} de ${code}`,
        // Costo 4: el mínimo de bcrypt, para que los tests no tarden.
        passwordHash: await bcrypt.hash('1234', 4),
        branchIds: [branch._id]
    });

    const [bebidas, lacteos] = await Category.create([
        { orgId, name: 'Bebidas' },
        { orgId, name: 'Lácteos', requiereVencimiento: true }
    ]);

    const supplier = await Supplier.create({ orgId, name: `Proveedor ${code}` });

    const [coca, alfajor, yogur] = await Article.create([
        { orgId, code: 'A001', barcode: '7790001000011', name: `Coca ${code}`, categoryId: bebidas._id, salePrice: 1800 },
        { orgId, code: 'A002', name: `Alfajor ${code}`, salePrice: 800 },
        { orgId, code: 'A003', barcode: '7790001000042', name: `Yogur ${code}`, categoryId: lacteos._id, salePrice: 2200 }
    ]);

    if (conStock) {
        await createPurchase(orgId, 'test', {
            branchId: branch._id, supplierId: supplier._id, paymentMethod: 'efectivo',
            items: [
                { articleId: coca._id, quantity: 10, unitCost: 1000 },
                { articleId: alfajor._id, quantity: 20, unitCost: 400 },
                { articleId: yogur._id, quantity: 5, unitCost: 1500, lote: 'L-1', fechaVencimiento: '2030-01-01' }
            ]
        });
    }

    return {
        org, orgId, branch, user, supplier,
        categories: { bebidas, lacteos },
        articles: { coca, alfajor, yogur },
        // Lo que el middleware de operario deja en req.operator.
        operator: { branchId: branch._id, userId: user._id }
    };
}

module.exports = { crearEmpresa };
