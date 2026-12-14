// Administración de la empresa (tarjeta 1.3): usuarios, accesos, sucursales,
// categorías, proveedores y notas. Todas las empresas comparten una sola base,
// así que lo único que las aísla es el orgId de cada consulta. Cada bloque usa
// dos empresas (A y B) con los mismos nombres, usuario y sucursal, y verifica
// que A no ve ni toca nada de B, y que sin orgId el service no consulta nada.
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');

const { conectar, limpiar, desconectar } = require('./helpers/db');
const { crearEmpresa } = require('./helpers/empresa');
const { Article, Branch, Category, LedgerEntry, Note, Supplier, User } = require('../src/models');
const { ACCESS_CODE_VALUES } = require('../src/config/accessCodes');
const userService = require('../src/services/user.service');
const accessService = require('../src/services/access.service');
const branchService = require('../src/services/branch.service');
const categoryService = require('../src/services/category.service');
const supplierService = require('../src/services/supplier.service');
const noteService = require('../src/services/note.service');

const ids = (docs) => docs.map((d) => String(d._id));

describe('Administración de la empresa (separación por orgId)', () => {
    let A, B;
    const codigo = ACCESS_CODE_VALUES[0];

    before(async () => {
        await conectar();
        await limpiar();
        A = await crearEmpresa('EMPA', { conStock: false });
        B = await crearEmpresa('EMPB', { conStock: false });
    });
    after(desconectar);

    describe('usuarios', () => {
        it('el listado de A solo trae operarios de A, sin el hash de clave', async () => {
            const lista = await userService.getAllUsers(A.orgId);
            assert.ok(ids(lista).includes(String(A.user._id)));
            assert.ok(!ids(lista).includes(String(B.user._id)));
            assert.ok(lista.every((u) => String(u.orgId) === String(A.orgId)));
            assert.ok(lista.every((u) => u.passwordHash === undefined));
        });

        it('dos empresas pueden tener el mismo usuario, pero no dentro de la misma', async () => {
            // "juan" ya existe en A y en B (lo crea crearEmpresa).
            await assert.rejects(
                userService.createUser(A.orgId, { username: 'juan', password: '1234', name: 'Otro Juan' }),
                { code: 11000 }
            );
            const enA = await userService.createUser(A.orgId, { username: 'pedro', password: '1234', name: 'Pedro A' });
            const enB = await userService.createUser(B.orgId, { username: 'pedro', password: '1234', name: 'Pedro B' });
            assert.equal(String(enA.orgId), String(A.orgId));
            assert.equal(String(enB.orgId), String(B.orgId));
            assert.equal(enA.passwordHash, undefined);
        });

        it('A no puede asignarle a un operario una sucursal de B', async () => {
            const ana = await userService.createUser(A.orgId, {
                username: 'ana', password: '1234', name: 'Ana A', branchIds: [B.branch._id]
            });
            assert.equal(ana.branchIds.length, 0);

            const editada = await userService.updateUser(A.orgId, ana._id, {
                branchIds: [B.branch._id, A.branch._id]
            });
            assert.deepEqual(editada.branchIds.map(String), [String(A.branch._id)]);
        });

        it('A no puede editar ni resetear la clave de un operario de B', async () => {
            await assert.rejects(
                userService.updateUser(A.orgId, B.user._id, { name: 'Hackeado', newPassword: 'nueva-clave' }),
                { status: 404 }
            );
            const juanB = await User.findById(B.user._id);
            assert.equal(juanB.name, 'juan de EMPB');
            assert.equal(juanB.passwordHash, B.user.passwordHash);
        });
    });

    describe('accesos', () => {
        it('el listado de A solo trae operarios de A', async () => {
            const lista = await accessService.getOperatorsWithAccess(A.orgId);
            assert.ok(ids(lista).includes(String(A.user._id)));
            assert.ok(!ids(lista).includes(String(B.user._id)));
        });

        it('A puede habilitar y quitar un acceso a su operario', async () => {
            const con = await accessService.setOperatorAccess(A.orgId, A.user._id, codigo, true);
            assert.ok(con.permissions.includes(codigo));
            const sin = await accessService.setOperatorAccess(A.orgId, A.user._id, codigo, false);
            assert.ok(!sin.permissions.includes(codigo));
        });

        it('A no puede cambiar los accesos de un operario de B', async () => {
            await assert.rejects(
                accessService.setOperatorAccess(A.orgId, B.user._id, codigo, true),
                { status: 404 }
            );
            const juanB = await User.findById(B.user._id);
            assert.equal(juanB.permissions.length, 0);
        });

        it('un código de acceso inexistente da 400', async () => {
            await assert.rejects(
                accessService.setOperatorAccess(A.orgId, A.user._id, 'no-existe', true),
                { status: 400 }
            );
        });
    });

    describe('sucursales', () => {
        it('el listado de A solo trae sucursales de A', async () => {
            const lista = await branchService.getAllBranches(A.orgId);
            assert.ok(ids(lista).includes(String(A.branch._id)));
            assert.ok(!ids(lista).includes(String(B.branch._id)));
        });

        it('dos empresas pueden repetir nombre de sucursal, pero no dentro de la misma', async () => {
            // "Sucursal Centro" ya existe en A y en B.
            await assert.rejects(branchService.createBranch(A.orgId, { name: 'Sucursal Centro' }), { code: 11000 });
            const enA = await branchService.createBranch(A.orgId, { name: 'Sucursal Norte' });
            const enB = await branchService.createBranch(B.orgId, { name: 'Sucursal Norte' });
            assert.equal(String(enA.orgId), String(A.orgId));
            assert.equal(String(enB.orgId), String(B.orgId));
        });

        it('A no puede editar ni dar de baja una sucursal de B', async () => {
            await assert.rejects(branchService.updateBranch(A.orgId, B.branch._id, { name: 'Robada' }), { status: 404 });
            await assert.rejects(branchService.deactivateBranch(A.orgId, B.branch._id), { status: 404 });

            const sucursalB = await Branch.findById(B.branch._id);
            assert.equal(sucursalB.name, 'Sucursal Centro');
            assert.equal(sucursalB.active, true);
            const juanB = await User.findById(B.user._id);
            assert.deepEqual(juanB.branchIds.map(String), [String(B.branch._id)]);
        });

        it('dar de baja una sucursal solo la desasigna de los operarios de su empresa', async () => {
            const C = await crearEmpresa('EMPC', { conStock: false });
            await branchService.deactivateBranch(C.orgId, C.branch._id);

            const juanC = await User.findById(C.user._id);
            assert.equal(juanC.branchIds.length, 0);
            assert.equal((await Branch.findById(C.branch._id)).active, false);

            // Los operarios de A y B siguen con su sucursal.
            assert.deepEqual((await User.findById(A.user._id)).branchIds.map(String), [String(A.branch._id)]);
            assert.deepEqual((await User.findById(B.user._id)).branchIds.map(String), [String(B.branch._id)]);
        });
    });

    describe('categorías', () => {
        it('el listado de A solo trae categorías de A', async () => {
            const lista = await categoryService.getAllCategories(A.orgId);
            assert.ok(ids(lista).includes(String(A.categories.bebidas._id)));
            assert.ok(!ids(lista).includes(String(B.categories.bebidas._id)));
            assert.ok(lista.every((c) => String(c.orgId) === String(A.orgId)));
        });

        it('dos empresas pueden repetir nombre de categoría, pero no dentro de la misma', async () => {
            // "Bebidas" ya existe en A y en B.
            await assert.rejects(categoryService.createCategory(A.orgId, { name: 'Bebidas' }), { status: 400 });
            const enB = await categoryService.createCategory(B.orgId, { name: 'Snacks' });
            const enA = await categoryService.createCategory(A.orgId, { name: 'Snacks' });
            assert.equal(String(enA.orgId), String(A.orgId));
            assert.equal(String(enB.orgId), String(B.orgId));
        });

        it('A no puede editar, dar de baja ni borrar una categoría de B', async () => {
            await assert.rejects(categoryService.updateCategory(A.orgId, B.categories.bebidas._id, { name: 'Robada' }), { status: 404 });
            await assert.rejects(categoryService.toggleCategoryActive(A.orgId, B.categories.bebidas._id, false), { status: 404 });
            await assert.rejects(categoryService.deleteCategory(A.orgId, B.categories.bebidas._id), { status: 404 });

            const bebidasB = await Category.findById(B.categories.bebidas._id);
            assert.equal(bebidasB.name, 'Bebidas');
            assert.equal(bebidasB.active, true);
            // Y el artículo de B sigue apuntando a su categoría.
            const cocaB = await Article.findById(B.articles.coca._id);
            assert.equal(String(cocaB.categoryId), String(B.categories.bebidas._id));
        });

        it('renombrar una categoría no toca los artículos (la referencian por id)', async () => {
            const vieja = await categoryService.createCategory(A.orgId, { name: 'Vieja' });
            await Article.updateOne({ _id: A.articles.alfajor._id }, { categoryId: vieja._id });

            const nueva = await categoryService.updateCategory(A.orgId, vieja._id, { name: 'Nueva' });
            assert.equal(nueva.name, 'Nueva');
            const alfajor = await Article.findById(A.articles.alfajor._id);
            assert.equal(String(alfajor.categoryId), String(vieja._id));
        });

        it('borrar una categoría de A solo desasigna los artículos de A', async () => {
            const efimeraA = await categoryService.createCategory(A.orgId, { name: 'Efímera' });
            const efimeraB = await categoryService.createCategory(B.orgId, { name: 'Efímera' });
            await Article.updateOne({ _id: A.articles.alfajor._id }, { categoryId: efimeraA._id });
            await Article.updateOne({ _id: B.articles.alfajor._id }, { categoryId: efimeraB._id });

            await categoryService.deleteCategory(A.orgId, efimeraA._id);

            assert.equal(await Category.findById(efimeraA._id), null);
            assert.ok(!(await Article.findById(A.articles.alfajor._id)).categoryId);
            // B conserva su categoría y su artículo asignado.
            assert.ok(await Category.findById(efimeraB._id));
            const alfajorB = await Article.findById(B.articles.alfajor._id);
            assert.equal(String(alfajorB.categoryId), String(efimeraB._id));
        });
    });

    describe('proveedores', () => {
        it('el listado de A solo trae proveedores de A', async () => {
            const lista = await supplierService.getAllSuppliers(A.orgId);
            assert.ok(ids(lista).includes(String(A.supplier._id)));
            assert.ok(!ids(lista).includes(String(B.supplier._id)));
        });

        it('dos empresas pueden repetir nombre de proveedor, pero no dentro de la misma', async () => {
            await assert.rejects(
                supplierService.createSupplier(A.orgId, { name: 'Proveedor EMPA' }),
                { status: 400, message: /Ya existe/ }
            );
            // El nombre de un proveedor de B es libre en A.
            const enA = await supplierService.createSupplier(A.orgId, { name: 'Proveedor EMPB' });
            assert.equal(String(enA.orgId), String(A.orgId));
        });

        it('A no puede editar ni dar de baja un proveedor de B', async () => {
            await assert.rejects(supplierService.updateSupplier(A.orgId, B.supplier._id, { name: 'Robado' }), { status: 404 });
            await assert.rejects(supplierService.deactivateSupplier(A.orgId, B.supplier._id), { status: 404 });

            const proveedorB = await Supplier.findById(B.supplier._id);
            assert.equal(proveedorB.name, 'Proveedor EMPB');
            assert.equal(proveedorB.active, true);
        });
    });

    describe('notas', () => {
        let notaA, notaB;

        before(async () => {
            notaA = await noteService.createNote(A.orgId, A.operator, {
                type: 'compra', title: 'Faltan alfajores', description: 'Se acabaron',
                supplierId: A.supplier._id,
                items: [{ articleId: A.articles.alfajor._id, name: 'Alfajor', quantity: 2, unitCost: 400 }]
            });
            notaB = await noteService.createNote(B.orgId, B.operator, {
                type: 'reporte', title: 'Heladera rota', description: 'No enfría'
            });
        });

        it('la nota queda en la empresa del operario, pendiente y con su total', () => {
            assert.equal(String(notaA.orgId), String(A.orgId));
            assert.equal(notaA.status, 'pendiente');
            assert.equal(notaA.total, 800);
            assert.equal(notaA.supplierName, 'Proveedor EMPA');
        });

        it('A no puede usar un proveedor de B en una nota', async () => {
            await assert.rejects(
                noteService.createNote(A.orgId, A.operator, {
                    type: 'compra', title: 'X', description: 'Y', supplierId: B.supplier._id
                }),
                { status: 400, message: /Proveedor/ }
            );
        });

        it('el listado de A solo trae notas de A', async () => {
            const lista = await noteService.getAllNotes(A.orgId);
            assert.ok(ids(lista).includes(String(notaA._id)));
            assert.ok(!ids(lista).includes(String(notaB._id)));
            assert.equal((await noteService.getAllNotes(A.orgId, { branchId: B.branch._id })).length, 0);
        });

        it('las notas del operario de A no incluyen las de B', async () => {
            const mias = await noteService.getNotesByOperator(A.orgId, A.operator);
            assert.deepEqual(ids(mias), [String(notaA._id)]);
            // Aunque se le pase un operario de B, con el orgId de A no aparece nada.
            assert.equal((await noteService.getNotesByOperator(A.orgId, B.operator)).length, 0);
        });

        it('A no puede cambiar el estado de una nota de B', async () => {
            await assert.rejects(
                noteService.updateNoteStatus(A.orgId, {}, notaB._id, { status: 'aprobada', ownerComment: 'ok' }),
                { status: 404 }
            );
            const sinTocar = await Note.findById(notaB._id);
            assert.equal(sinTocar.status, 'pendiente');
        });

        it('A puede aprobar una nota propia', async () => {
            const aprobada = await noteService.updateNoteStatus(A.orgId, {}, notaA._id, {
                status: 'aprobada', ownerComment: 'Comprar mañana'
            });
            assert.equal(aprobada.status, 'aprobada');
            assert.equal(aprobada.ownerComment, 'Comprar mañana');
        });

        // Antes de la 3.3 el libro diario no aceptaba el origen 'nota' y cerrar
        // una nota de compra fallaba con un error de validación.
        it('cerrar una nota de compra la asienta como egreso en el libro diario', async () => {
            const cerrada = await noteService.updateNoteStatus(A.orgId, {}, notaA._id, { status: 'cerrada' });
            assert.equal(cerrada.status, 'cerrada');
            const asiento = await LedgerEntry.findById(cerrada.ledgerEntryId);
            assert.equal(asiento.source, 'nota');
            assert.equal(asiento.type, 'egreso');
            assert.equal(asiento.amount, 800);
            assert.equal(String(asiento.orgId), String(A.orgId));
        });
    });

    describe('sin orgId', () => {
        // Cada service tiene que cortar ANTES de consultar la base: una
        // consulta sin filtro de empresa nunca puede llegar a Mongo.
        const id = () => A.user._id;
        const casos = {
            'getAllUsers': () => userService.getAllUsers(),
            'createUser': () => userService.createUser(undefined, { username: 'x', password: '1234', name: 'X' }),
            'updateUser': () => userService.updateUser(undefined, id(), { name: 'X' }),
            'getOperatorsWithAccess': () => accessService.getOperatorsWithAccess(),
            'setOperatorAccess': () => accessService.setOperatorAccess(undefined, id(), codigo, true),
            'getAllBranches': () => branchService.getAllBranches(),
            'createBranch': () => branchService.createBranch(undefined, { name: 'X' }),
            'updateBranch': () => branchService.updateBranch(undefined, id(), { name: 'X' }),
            'deactivateBranch': () => branchService.deactivateBranch(undefined, id()),
            'getAllCategories': () => categoryService.getAllCategories(),
            'createCategory': () => categoryService.createCategory(undefined, { name: 'X' }),
            'updateCategory': () => categoryService.updateCategory(undefined, id(), { name: 'X' }),
            'toggleCategoryActive': () => categoryService.toggleCategoryActive(undefined, id(), false),
            'deleteCategory': () => categoryService.deleteCategory(undefined, id()),
            'getAllSuppliers': () => supplierService.getAllSuppliers(),
            'createSupplier': () => supplierService.createSupplier(undefined, { name: 'X' }),
            'updateSupplier': () => supplierService.updateSupplier(undefined, id(), { name: 'X' }),
            'deactivateSupplier': () => supplierService.deactivateSupplier(undefined, id()),
            'createNote': () => noteService.createNote(undefined, A.operator, { type: 'otro', title: 'X', description: 'Y' }),
            'getAllNotes': () => noteService.getAllNotes(),
            'getNotesByOperator': () => noteService.getNotesByOperator(undefined, A.operator),
            'updateNoteStatus': () => noteService.updateNoteStatus(undefined, {}, id(), { status: 'aprobada' })
        };

        for (const [nombre, llamar] of Object.entries(casos)) {
            it(`${nombre} falla si se lo llama sin orgId`, async () => {
                await assert.rejects(llamar(), /orgId es obligatorio/);
            });
        }
    });
});
