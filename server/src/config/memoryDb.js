const path = require('path');
const fs = require('fs');
const os = require('os');

// MongoDB en memoria con replica set de un nodo. Lo usan el modo desarrollo
// sin MONGODB_URI (config/db.js) y los tests (test/helpers/db.js).
//
// Replica set y wiredTiger: sin eso Mongo no acepta transacciones, y las
// ventas, compras y cierres de caja corren dentro de una.
//
// Versión: MongoDB 7.0, más cerca del 8.0 de Atlas. Pero 5.0 en adelante no
// arranca en procesadores sin AVX (algunos Celeron, Pentium y Atom): ahí se
// usa 4.4.29, la última que corre sin AVX. Qué pasó en esta máquina se anota
// en un archivo de la caché, así se prueba una sola vez. MONGOMS_VERSION, si
// está definida, manda siempre.

const VERSION_PREFERIDA = '7.0.24';
const VERSION_SIN_AVX = '4.4.29';

// Dónde se anota si esta máquina corre la versión preferida.
const MARCA = path.join(os.homedir(), '.cache', 'mongodb-binaries', 'fitoshop-version.json');

/** Lee la marca de esta máquina, o null si no hay. */
const leerMarca = () => {
    try {
        return JSON.parse(fs.readFileSync(MARCA, 'utf8'));
    } catch {
        return null;
    }
};

/** Anota en la marca si la versión preferida anda en esta máquina. */
const escribirMarca = (anda) => {
    try {
        fs.mkdirSync(path.dirname(MARCA), { recursive: true });
        fs.writeFileSync(MARCA, JSON.stringify({ version: VERSION_PREFERIDA, anda }));
    } catch {
        // Si no se puede escribir, se vuelve a probar la próxima vez.
    }
};

/**
 * La versión de MongoDB a usar: MONGOMS_VERSION si está definida; si no, la
 * preferida, salvo que la marca diga que en esta máquina no arranca.
 * @returns {string}
 */
const mongoVersion = () => {
    if (process.env.MONGOMS_VERSION) return process.env.MONGOMS_VERSION;
    const marca = leerMarca();
    if (marca && marca.version === VERSION_PREFERIDA && marca.anda === false) return VERSION_SIN_AVX;
    return VERSION_PREFERIDA;
};

/**
 * Prueba si una versión de MongoDB arranca en esta máquina (levanta una
 * instancia suelta y la apaga).
 * @param {string} version
 * @returns {Promise<boolean>}
 */
async function arranca(version) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    let instancia;
    try {
        instancia = await MongoMemoryServer.create({ binary: { version } });
        return true;
    } catch {
        return false;
    } finally {
        if (instancia) await instancia.stop().catch(() => {});
    }
}

/**
 * Deja descargado el binario de MongoDB que va a usar esta máquina. Conviene
 * hacerlo una sola vez antes de levantar varias bases a la vez: si varios
 * procesos lo descargan en paralelo, se pisan con el archivo de bloqueo y
 * quedan colgados. La primera vez prueba si la versión preferida arranca; si
 * no (procesador sin AVX), descarga la 4.4 y lo anota.
 * @returns {Promise<{ version: string, ruta: string }>}
 */
async function ensureMongoBinary() {
    const { MongoBinary } = require('mongodb-memory-server');
    if (process.env.MONGOMS_VERSION) {
        const version = process.env.MONGOMS_VERSION;
        return { version, ruta: await MongoBinary.getPath({ version }) };
    }

    const ruta = await MongoBinary.getPath({ version: VERSION_PREFERIDA });
    const marca = leerMarca();
    if (!marca || marca.version !== VERSION_PREFERIDA) {
        escribirMarca(await arranca(VERSION_PREFERIDA));
    }
    const version = mongoVersion();
    if (version === VERSION_PREFERIDA) return { version, ruta };
    return { version, ruta: await MongoBinary.getPath({ version }) };
}

/**
 * Levanta un replica set de MongoDB en memoria. Si la versión preferida no
 * arranca y nadie la probó antes en esta máquina (modo desarrollo, que no
 * pasa por ensureMongoBinary), reintenta con la 4.4. No lo anota: puede haber
 * fallado por otra cosa; lo anota `npm test`, que prueba la versión aparte.
 * @returns {Promise<import('mongodb-memory-server').MongoMemoryReplSet>}
 */
async function startMemoryReplSet() {
    const version = mongoVersion();

    // Workaround para máquinas de dev Linux con MongoDB 4.4: necesita OpenSSL
    // 1.1. Si server/.devlibs existe (con libcrypto/libssl 1.1 extraídas), se
    // la pasamos al mongod hijo.
    const devlibs = path.join(__dirname, '../../.devlibs');
    if (fs.existsSync(devlibs)) {
        process.env.LD_LIBRARY_PATH = devlibs + (process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : '');
    }

    const { MongoMemoryReplSet } = require('mongodb-memory-server');
    const crear = (v) => MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: 'wiredTiger' },
        binary: { version: v }
    });

    try {
        return await crear(version);
    } catch (error) {
        const probada = leerMarca();
        const yaSeSabia = probada && probada.version === VERSION_PREFERIDA;
        if (process.env.MONGOMS_VERSION || version !== VERSION_PREFERIDA || yaSeSabia) throw error;
        console.warn(`⚠️  MongoDB ${VERSION_PREFERIDA} no arrancó (¿procesador sin AVX?): se usa ${VERSION_SIN_AVX}`);
        return crear(VERSION_SIN_AVX);
    }
}

module.exports = { startMemoryReplSet, ensureMongoBinary, mongoVersion, VERSION_PREFERIDA, VERSION_SIN_AVX };
