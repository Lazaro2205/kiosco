// Base de datos para los tests: un MongoDB en memoria por archivo de test.
// Nunca toca Atlas ni el .env.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'secreto-solo-para-tests';

const mongoose = require('mongoose');
const models = require('../../src/models');
const { startMemoryReplSet } = require('../../src/config/memoryDb');

let replSet;

/**
 * Levanta la base en memoria, conecta Mongoose y crea todas las colecciones
 * con sus índices. Los índices tienen que existir antes del primer test: si
 * se crearan en segundo plano, un duplicado podría pasar sin error.
 */
async function conectar() {
    replSet = await startMemoryReplSet();
    await mongoose.connect(replSet.getUri(), { dbName: 'kiosko_test' });
    await Promise.all(Object.values(models).map((m) => m.init()));
}

/** Borra los datos de todas las colecciones (los índices quedan). */
async function limpiar() {
    await Promise.all(Object.values(models).map((m) => m.deleteMany({})));
}

/** Cierra la conexión y apaga la base en memoria. */
async function desconectar() {
    await mongoose.disconnect();
    if (replSet) await replSet.stop();
}

module.exports = { conectar, limpiar, desconectar };
