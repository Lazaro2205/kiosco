const mongoose = require('mongoose');

// Conexión a MongoDB. Prioridad:
//   1. MONGODB_URI (Atlas) — obligatoria en producción.
//   2. Sin URI en desarrollo: base en memoria (mongodb-memory-server) con
//      replica set, para poder desarrollar y probar transacciones sin Atlas.
async function connectDB() {
    const uri = process.env.MONGODB_URI;

    if (uri) {
        await mongoose.connect(uri);
        console.log('✅ Conectado a MongoDB (Atlas)');
        return;
    }

    if (process.env.NODE_ENV === 'production') {
        console.error('❌ ERROR CRÍTICO: falta MONGODB_URI en producción');
        process.exit(1);
    }

    console.warn('⚠️  Sin MONGODB_URI: levantando MongoDB EN MEMORIA (solo desarrollo, los datos se pierden al apagar)');

    const { startMemoryReplSet } = require('./memoryDb');
    const replSet = await startMemoryReplSet();
    await mongoose.connect(replSet.getUri());
    console.log('✅ Conectado a MongoDB en memoria');

    // En memoria arrancamos siempre con los datos demo para poder trabajar
    const { seedDemo } = require('../scripts/seedData');
    await seedDemo();
}

module.exports = { connectDB };
