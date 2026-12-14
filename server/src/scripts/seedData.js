// Datos demo reutilizables: los usa `npm run seed` (contra la base del .env)
// y el modo memoria de desarrollo (auto-seed al arrancar sin MONGODB_URI).
//
// El stock entra con compras reales (purchase.service): así quedan las
// existencias, el costo promedio ponderado y los egresos en el libro diario,
// igual que cuando el dueño carga una compra desde el panel.
const bcrypt = require('bcrypt');
const models = require('../models');
const { createPurchase } = require('../services/purchase.service');

const { Organization, Account, Branch, User, Category, Supplier, Article } = models;
const DEMO_CODE = 'DEMO01';

/** Fecha a N días de hoy (para los vencimientos de los lotes). */
const enDias = (n) => new Date(Date.now() + n * 24 * 60 * 60 * 1000);

/**
 * Crea la empresa demo completa si no existe.
 * @returns {Promise<boolean>} true si la creó; false si ya existía.
 */
async function seedDemo() {
    const existente = await Organization.findOne({ code: DEMO_CODE });
    if (existente) return false;

    const org = await Organization.create({
        name: 'Kiosco Demo', code: DEMO_CODE,
        // El dueño demo es con el que entra devAuth en desarrollo.
        owners: [{ clerkUserId: 'demo_owner_sin_clerk', email: 'demo@kiosco.local' }],
        createdBy: 'demo_owner_sin_clerk'
    });
    const orgId = org._id;

    // El dueño demo tiene plan Esencial: la demo usa dos sucursales, más de
    // lo que permite el plan gratis (tarjeta 4.3).
    await Account.updateOne(
        { clerkUserId: 'demo_owner_sin_clerk' },
        { $set: { plan: 'esencial', email: 'demo@kiosco.local' } },
        { upsert: true }
    );

    const [centro, norte] = await Branch.create([
        { orgId, name: 'Sucursal Centro', address: 'San Martín 123' },
        { orgId, name: 'Sucursal Norte', address: 'Av. Libertad 456' }
    ]);

    await User.create([
        {
            orgId, username: 'juan', name: 'Juan Pérez',
            passwordHash: await bcrypt.hash('1234', 10),
            branchIds: [centro._id]                        // una sucursal → asignación automática
        },
        {
            orgId, username: 'maria', name: 'María López',
            passwordHash: await bcrypt.hash('1234', 10),
            branchIds: [centro._id, norte._id]             // dos sucursales → elige al loguear
        }
    ]);

    const [bebidas, golosinas, snacks, lacteos] = await Category.create([
        { orgId, name: 'Bebidas' },
        { orgId, name: 'Golosinas' },
        { orgId, name: 'Snacks' },
        { orgId, name: 'Lácteos', requiereVencimiento: true }   // exige lote y vencimiento al comprar
    ]);

    const [mayorista, distribuidora] = await Supplier.create([
        { orgId, name: 'Mayorista El Puente', phone: '353 400-0001' },
        { orgId, name: 'Distribuidora Villa María', phone: '353 400-0002' }
    ]);

    const [coca, alfajor, papas, chicles, yogur] = await Article.create([
        { orgId, code: 'A001', barcode: '7790001000011', name: 'Coca Cola 500ml', categoryId: bebidas._id, salePrice: 1800 },
        { orgId, code: 'A002', barcode: '7790001000028', name: 'Alfajor Guaymallén', categoryId: golosinas._id, salePrice: 800 },
        { orgId, code: 'A003', barcode: '7790001000035', name: 'Papas Lays 85g', categoryId: snacks._id, salePrice: 2500 },
        { orgId, code: 'A004', name: 'Chicles Beldent', categoryId: golosinas._id, salePrice: 900 },   // sin código de barras
        { orgId, code: 'A005', barcode: '7790001000042', name: 'Yogur bebible 1L', categoryId: lacteos._id, salePrice: 2200 }
    ]);

    const creadoPor = 'seed';

    // Centro: compra inicial de todo el surtido.
    await createPurchase(orgId, creadoPor, {
        branchId: centro._id, supplierId: mayorista._id, paymentMethod: 'efectivo',
        notes: 'Stock inicial (datos demo)',
        items: [
            { articleId: coca._id, quantity: 24, unitCost: 1100 },
            { articleId: alfajor._id, quantity: 50, unitCost: 450 },
            { articleId: papas._id, quantity: 30, unitCost: 1600 },
            { articleId: chicles._id, quantity: 40, unitCost: 500 },
            { articleId: yogur._id, quantity: 12, unitCost: 1400, lote: 'L-0001', fechaVencimiento: enDias(20) }
        ]
    });

    // Centro: reposición de Coca a otro costo, para ver el costo promedio
    // ponderado: (24 × 1100 + 12 × 1250) / 36 = 1150.
    await createPurchase(orgId, creadoPor, {
        branchId: centro._id, supplierId: distribuidora._id, paymentMethod: 'transferencia',
        items: [{ articleId: coca._id, quantity: 12, unitCost: 1250 }]
    });

    // Norte: surtido más chico.
    await createPurchase(orgId, creadoPor, {
        branchId: norte._id, supplierId: distribuidora._id, paymentMethod: 'transferencia',
        notes: 'Stock inicial (datos demo)',
        items: [
            { articleId: coca._id, quantity: 12, unitCost: 1150 },
            { articleId: alfajor._id, quantity: 20, unitCost: 460 },
            { articleId: yogur._id, quantity: 6, unitCost: 1450, lote: 'L-0002', fechaVencimiento: enDias(25) }
        ]
    });

    console.log(`🌱 Datos demo: empresa ${DEMO_CODE} — operarios juan/1234 (Centro) y maria/1234 (Centro+Norte)`);
    return true;
}

/**
 * Borra la empresa demo y TODOS sus datos (solo los de esa empresa).
 * Sirve para volver a un estado limpio con `npm run seed:reset`.
 * @returns {Promise<boolean>} true si había empresa demo para borrar.
 */
async function resetDemo() {
    const org = await Organization.findOne({ code: DEMO_CODE });
    if (!org) return false;

    for (const [nombre, Model] of Object.entries(models)) {
        // Organization y Account no tienen orgId (la cuenta es del dueño).
        if (nombre === 'Organization' || nombre === 'Account') continue;
        const { deletedCount } = await Model.deleteMany({ orgId: org._id });
        if (deletedCount) console.log(`🧹 ${nombre}: ${deletedCount} borrados`);
    }
    await Organization.deleteOne({ _id: org._id });
    console.log(`🧹 Empresa ${DEMO_CODE} borrada`);
    return true;
}

module.exports = { seedDemo, resetDemo };
