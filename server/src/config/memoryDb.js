const path = require('path');
const fs = require('fs');

// MongoDB en memoria con replica set de un nodo. Lo usan el modo desarrollo
// sin MONGODB_URI (config/db.js) y los tests (test/helpers/db.js).
//
// Replica set y wiredTiger: sin eso Mongo no acepta transacciones, y las
// ventas, compras y cierres de caja corren dentro de una.

/**
 * Levanta un replica set de MongoDB en memoria.
 * La versión sale de MONGOMS_VERSION si está definida; si no, 4.4.29, el
 * último binario que corre en CPUs sin AVX (5.0+ lo exige).
 * @returns {Promise<import('mongodb-memory-server').MongoMemoryReplSet>}
 */
async function startMemoryReplSet() {
    // Workaround para máquinas de dev Linux con MongoDB 4.4: necesita OpenSSL
    // 1.1. Si server/.devlibs existe (con libcrypto/libssl 1.1 extraídas), se
    // la pasamos al mongod hijo.
    const devlibs = path.join(__dirname, '../../.devlibs');
    if (fs.existsSync(devlibs)) {
        process.env.LD_LIBRARY_PATH = devlibs + (process.env.LD_LIBRARY_PATH ? `:${process.env.LD_LIBRARY_PATH}` : '');
    }

    const { MongoMemoryReplSet } = require('mongodb-memory-server');
    return MongoMemoryReplSet.create({
        replSet: { count: 1, storageEngine: 'wiredTiger' },
        binary: { version: process.env.MONGOMS_VERSION || '4.4.29' }
    });
}

module.exports = { startMemoryReplSet };
