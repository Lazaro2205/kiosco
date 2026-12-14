// Corre antes de `npm test` (script pretest): deja descargado el binario de
// MongoDB para que los archivos de test, que arrancan en paralelo, no
// intenten descargarlo todos a la vez. Si ya está en la caché, no hace nada.
// La primera vez también prueba si MongoDB 7.0 arranca en esta máquina; si no
// (procesador sin AVX), usa la 4.4 (ver src/config/memoryDb.js).
const { ensureMongoBinary } = require('../../src/config/memoryDb');

console.log('Preparando MongoDB para los tests (la primera vez lo descarga, puede tardar unos minutos)...');
ensureMongoBinary()
    .then(({ version, ruta }) => console.log(`MongoDB ${version} listo: ${ruta}`))
    .catch((error) => {
        console.error('No se pudo preparar MongoDB para los tests:', error.message);
        process.exit(1);
    });
