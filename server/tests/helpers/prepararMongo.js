// Corre antes de `npm test` (script pretest): deja descargado el binario de
// MongoDB para que los archivos de test, que arrancan en paralelo, no
// intenten descargarlo todos a la vez. Si ya está en la caché, no hace nada.
const { ensureMongoBinary, MONGO_VERSION } = require('../../src/config/memoryDb');

console.log(`Preparando MongoDB ${MONGO_VERSION} para los tests (la primera vez lo descarga, puede tardar unos minutos)...`);
ensureMongoBinary()
    .then((ruta) => console.log(`MongoDB listo: ${ruta}`))
    .catch((error) => {
        console.error('No se pudo preparar MongoDB para los tests:', error.message);
        process.exit(1);
    });
