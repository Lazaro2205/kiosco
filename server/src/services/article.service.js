const { Article, BranchStock, Category } = require('../models');
const { AppError } = require('../middlewares/error');
const { assertOrgCanAdd, orgTieneFuncion, assertOrgTieneFuncion } = require('./plan.service');
const { lowStockArticleIds } = require('./stock.service');

// Catálogo de artículos de una empresa. Las existencias viven en BranchStock
// (son por sucursal), por eso getAllArticles les hace un overlay opcional.
// Todas las funciones reciben orgId primero.
//
// Categoría: en la base se guarda categoryId (referencia a Category). Para no
// romper el front, la API sigue aceptando el nombre (`category`) al crear o
// editar, y devuelve el nombre en `category` junto con `categoryId`.

// ==========================================
// CATEGORÍAS (helpers internos)
// ==========================================

/**
 * Obtiene el id de la categoría pedida. Acepta categoryId o el nombre; si
 * viene el nombre y la categoría no existe en la empresa, la crea.
 * @param {string} orgId Empresa.
 * @param {Object} data { categoryId, category }
 * @returns {Promise<import('mongoose').Types.ObjectId|null>} El id, o null si va sin categoría.
 * @throws {Error} 400 si el categoryId no es de esta empresa.
 */
const resolveCategoryId = async (orgId, { categoryId, category }) => {
    if (categoryId) {
        const existente = await Category.findOne({ orgId, _id: categoryId }).select('_id');
        if (!existente) throw new AppError(400, 'Categoría inexistente');
        return existente._id;
    }

    const nombre = category && String(category).trim();
    if (!nombre) return null;

    const filtro = { orgId, name: nombre };
    try {
        const cat = await Category.findOneAndUpdate(
            filtro,
            { $setOnInsert: { orgId, name: nombre, requiereVencimiento: false } },
            { returnDocument: 'after', upsert: true }
        );
        return cat._id;
    } catch (error) {
        // Dos pedidos simultáneos con el mismo nombre: el segundo choca con el
        // índice único y alcanza con leer la que creó el primero.
        if (error.code === 11000) return (await Category.findOne(filtro).select('_id'))._id;
        throw error;
    }
};

/**
 * Agrega a cada artículo el nombre de su categoría en `category`.
 * @param {string} orgId Empresa.
 * @param {Array<Object>} articles Artículos como objetos planos.
 * @returns {Promise<Array<Object>>} Los mismos artículos, con `category`.
 */
const withCategoryNames = async (orgId, articles) => {
    const ids = [...new Set(articles.map(a => a.categoryId?.toString()).filter(Boolean))];
    const categorias = ids.length
        ? await Category.find({ orgId, _id: { $in: ids } }).select('name').lean()
        : [];
    const nombres = new Map(categorias.map(c => [c._id.toString(), c.name]));
    for (const a of articles) a.category = a.categoryId ? nombres.get(a.categoryId.toString()) || '' : '';
    return articles;
};

/**
 * Traduce los errores de índice único de Article a mensajes para el usuario.
 * @param {Error} error
 * @throws {Error} 400 si es un código o código de barras repetido; si no, el mismo error.
 */
const throwDuplicateError = (error) => {
    if (error.code === 11000) {
        if (error.keyPattern?.barcode || error.message?.includes('barcode')) {
            throw new AppError(400, 'Ya existe un artículo con ese código de barras');
        }
        if (error.keyPattern?.code || error.message?.includes('code')) {
            throw new AppError(400, 'Ya existe un artículo con ese código');
        }
    }
    throw error;
};

// ==========================================
// LECTURA
// ==========================================

/**
 * Lista los artículos activos. Si se pasa branchId, agrega existencias de
 * esa sucursal a cada artículo: stock, costo promedio, unidades con costo
 * pendiente, stock mínimo y, en planes pagos, la marca lowStock.
 * @param {string} orgId Empresa.
 * @param {string} [branchId] Sucursal para la que se quiere ver el stock.
 * @param {number} [page=1] Página a obtener.
 * @param {number} [limit=10] Cantidad de artículos por página.
 * @param {Object} [opciones]
 * @param {boolean|string} [opciones.lowStock] true = solo los que están en su mínimo o por debajo (planes pagos, necesita branchId).
 * @returns {Promise<Object>} { items, total, totalPages }
 * @throws {Error} 400 si se filtra por bajo stock sin sucursal; 403 PLAN_FEATURE en el plan gratuito.
 */
const getAllArticles = async (orgId, branchId, page = 1, limit = 10, { lowStock } = {}) => {
    const skip = (page - 1) * limit;
    const filtro = { orgId, active: true };

    // Filtro "solo bajo stock" (tarjeta 3.2): función de planes pagos.
    if (lowStock === true || lowStock === 'true') {
        if (!branchId) throw new AppError(400, 'El filtro de bajo stock necesita la sucursal (branchId)');
        await assertOrgTieneFuncion(orgId, 'avisosStock', 'El filtro de bajo stock');
        filtro._id = { $in: await lowStockArticleIds(orgId, branchId) };
    }
    const avisos = branchId ? await orgTieneFuncion(orgId, 'avisosStock') : false;

    const [articles, total] = await Promise.all([
        Article.find(filtro).sort({ name: 1 }).skip(skip).limit(limit).lean(),
        Article.countDocuments(filtro)
    ]);

    if (branchId && articles.length > 0) {
        const articleIds = articles.map(a => a._id);
        const stocks = await BranchStock.find({ orgId, branchId, articleId: { $in: articleIds } }).lean();
        const porArticulo = new Map(stocks.map(s => [s.articleId.toString(), s]));
        for (const a of articles) {
            const s = porArticulo.get(a._id.toString());
            a.stock = s?.quantity ?? 0;
            a.avgCost = s?.avgCost ?? 0;
            a.pendingCostQty = s?.pendingCostQty ?? 0;
            a.minStock = s?.minStock ?? null;
            if (avisos) a.lowStock = a.minStock !== null && a.stock <= a.minStock;
        }
    }

    return {
        items: await withCategoryNames(orgId, articles),
        total,
        totalPages: Math.ceil(total / limit)
    };
};

/**
 * Catálogo con existencias de una sucursal, para la grilla del punto de
 * venta del operario. A diferencia de getAllArticles, NUNCA expone el costo
 * promedio: el operario no debe ver el margen del negocio.
 * @param {string} orgId Empresa.
 * @param {string} branchId Sucursal activa del operario.
 * @returns {Promise<Array>} Artículos activos con stock de esa sucursal.
 */
const getArticlesForBranch = async (orgId, branchId) => {
    const [articles, stocks, avisos] = await Promise.all([
        Article.find({ orgId, active: true }).sort({ name: 1 }).lean(),
        BranchStock.find({ orgId, branchId }).lean(),
        orgTieneFuncion(orgId, 'avisosStock')
    ]);
    const porArticulo = new Map(stocks.map(s => [s.articleId.toString(), s]));
    for (const a of articles) {
        const s = porArticulo.get(a._id.toString());
        a.stock = s?.quantity ?? 0;
        // Marca de bajo stock (tarjeta 3.2): solo planes pagos.
        if (avisos) a.lowStock = s?.minStock != null && a.stock <= s.minStock;
    }
    return withCategoryNames(orgId, articles);
};

// ==========================================
// CREACIÓN
// ==========================================

/**
 * Crea un artículo nuevo en el catálogo.
 * @param {string} orgId Empresa.
 * @param {Object} data Datos del artículo: { code, barcode, name, description,
 *   categoryId o category (nombre), unit, salePrice, imageUrl }.
 * @returns {Promise<Object>} Artículo creado, con el nombre de su categoría.
 * @throws {Error} 400 si faltan datos obligatorios, el precio es inválido o
 *                 el código / código de barras ya existe en la empresa.
 */
const createArticle = async (orgId, { code, barcode, name, description, categoryId, category, unit, salePrice, imageUrl, image_url, image }) => {
    if (!code || !name || salePrice === undefined) {
        throw new AppError(400, 'Faltan código, nombre o precio de venta');
    }
    if (!Number.isFinite(Number(salePrice)) || Number(salePrice) < 0) {
        throw new AppError(400, 'Precio de venta inválido');
    }

    await assertOrgCanAdd(orgId, 'articles');   // plan gratis: 25 productos (tarjeta 4.3)

    const cleanBarcode = barcode && String(barcode).trim() ? String(barcode).trim() : undefined;
    // El índice único de barcode ya frena duplicados, pero acá se valida antes
    // para decir con qué artículo choca: dos artículos con el mismo código de
    // barras harían que el lector agregue uno u otro al azar.
    if (cleanBarcode) {
        const existente = await Article.findOne({ orgId, barcode: cleanBarcode, active: true }).select('name').lean();
        if (existente) {
            throw new AppError(400, `Ya existe un artículo con ese código de barras (${existente.name})`);
        }
    }
    const catId = await resolveCategoryId(orgId, { categoryId, category });

    try {
        const article = await Article.create({
            orgId,
            code: String(code).trim(),
            barcode: cleanBarcode,
            name: String(name).trim(),
            description,
            categoryId: catId || undefined,
            unit,
            salePrice: Number(salePrice),
            imageUrl: imageUrl || image_url || image
        });
        const [conNombre] = await withCategoryNames(orgId, [article.toObject()]);
        return conNombre;
    } catch (error) {
        throwDuplicateError(error);
    }
};

// ==========================================
// ACTUALIZACIÓN
// ==========================================

/**
 * Actualiza los datos de un artículo existente de la empresa.
 * La categoría solo cambia si el pedido trae `categoryId` o `category`;
 * vacía deja el artículo sin categoría.
 * @param {string} orgId Empresa.
 * @param {string} id ObjectId del artículo.
 * @param {Object} data Datos a actualizar.
 * @returns {Promise<Object>} Artículo actualizado, con el nombre de su categoría.
 * @throws {Error} 404 si no existe en la empresa; 400 si el código o el
 *                 código de barras ya existe.
 */
const updateArticle = async (orgId, id, data) => {
    const { code, barcode, name, description, unit, salePrice, imageUrl, image_url, image, active } = data;
    // Reactivar un artículo cuenta como sumar uno (límite del plan, tarjeta 4.3).
    if (active === true && await Article.exists({ _id: id, orgId, active: false })) {
        await assertOrgCanAdd(orgId, 'articles');
    }
    const cleanBarcode = barcode && String(barcode).trim() ? String(barcode).trim() : undefined;

    const set = {
        code: code ? String(code).trim() : undefined,
        barcode: cleanBarcode,
        name: name ? String(name).trim() : undefined,
        description,
        unit,
        salePrice: salePrice !== undefined ? Number(salePrice) : undefined,
        imageUrl: imageUrl || image_url || image,
        active
    };
    const unset = {};
    if (cleanBarcode === undefined) unset.barcode = 1;

    const tocaCategoria = 'categoryId' in data || 'category' in data;
    if (tocaCategoria) {
        const catId = await resolveCategoryId(orgId, data);
        if (catId) set.categoryId = catId;
        else unset.categoryId = 1;
    }

    const updateDoc = { $set: set };
    if (Object.keys(unset).length) updateDoc.$unset = unset;

    try {
        const article = await Article.findOneAndUpdate(
            { orgId, _id: id },
            updateDoc,
            { returnDocument: 'after', runValidators: true }
        );
        if (!article) throw new AppError(404, 'Artículo no encontrado');
        const [conNombre] = await withCategoryNames(orgId, [article.toObject()]);
        return conNombre;
    } catch (error) {
        throwDuplicateError(error);
    }
};

// ==========================================
// BAJA
// ==========================================

/**
 * Da de baja lógica un artículo: sale del catálogo pero las ventas
 * históricas quedan intactas.
 * @param {string} orgId Empresa.
 * @param {string} id ObjectId del artículo.
 * @throws {Error} 404 si no existe en la empresa.
 */
const deactivateArticle = async (orgId, id) => {
    const article = await Article.findOneAndUpdate(
        { orgId, _id: id },
        { active: false },
        { returnDocument: 'after' }
    );
    if (!article) throw new AppError(404, 'Artículo no encontrado');
};

// ==========================================
// BACKGROUND TASKS
// ==========================================

/**
 * Busca artículos activos de la sucursal que tengan código de barras pero sin imagen.
 * Consulta OpenFoodFacts y autocompleta la imagen si la encuentra.
 * Diseñado para correr en background sin bloquear la ejecución.
 * @param {string} orgId Empresa.
 * @param {string} branchId Sucursal de donde sacar los artículos.
 */
const syncMissingImagesForBranch = async (orgId, branchId) => {
    try {
        const branchStocks = await BranchStock.find({ orgId, branchId }).select('articleId').lean();
        const articleIds = branchStocks.map(s => s.articleId);

        if (articleIds.length === 0) return;

        const articles = await Article.find({
            orgId,
            _id: { $in: articleIds },
            active: true,
            $or: [
                { imageUrl: { $exists: false } },
                { imageUrl: '' },
                { imageUrl: null }
            ]
        });

        for (const article of articles) {
            let rawCode = '';
            try {
                // El código de barras a veces lo cargan en `code` si lo crean rápido en la compra,
                // y los scanners a veces agregan texto basura como "(EAN / EAN-13)".
                rawCode = article.barcode || article.code || '';
                const cleanCode = rawCode.replace(/\D/g, '');

                if (cleanCode.length < 8) continue; // No parece un código de barras válido

                const response = await fetch(`https://world.openfoodfacts.org/api/v0/product/${cleanCode}.json`);
                if (!response.ok) continue;
                const data = await response.json();

                if (data.status === 1 && data.product) {
                    const imgUrl = data.product.image_url || data.product.image_front_url;
                    if (imgUrl) {
                        article.imageUrl = imgUrl;
                        await article.save();
                        console.log(`✅ [OFF Sync] Imagen descargada para "${article.name}" (${cleanCode})`);
                    }
                }
            } catch (err) {
                console.error(`❌ [OFF Sync] Error buscando imagen para código ${rawCode}:`, err.message);
            }
        }
    } catch (err) {
        console.error('Error en syncMissingImagesForBranch:', err);
    }
};

module.exports = { getAllArticles, getArticlesForBranch, createArticle, updateArticle, deactivateArticle, syncMissingImagesForBranch };
