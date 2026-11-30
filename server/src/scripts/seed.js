// Corre el seed demo contra la BD configurada en .env (Atlas):
//   npm run seed         → crea la empresa DEMO01 si no existe
//   npm run seed:reset   → borra DEMO01 con todos sus datos y la vuelve a crear
// El reset solo toca los documentos de DEMO01: las demás empresas no se tocan.
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../../.env') });

const mongoose = require('mongoose');
const { connectDB } = require('../config/db');
const { seedDemo, resetDemo } = require('./seedData');

const reset = process.argv.includes('--reset');

connectDB()
    .then(async () => {
        if (reset) await resetDemo();
        const creado = await seedDemo();
        if (!creado) console.log('⚠️  La organización DEMO01 ya existe. Para empezar de cero: npm run seed:reset');
    })
    .catch(e => { console.error('❌ Error en seed:', e); process.exitCode = 1; })
    .finally(() => mongoose.connection.close());
