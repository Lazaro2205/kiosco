const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env') });

const { connectDB } = require('./config/db');
const app = require('./app');
const { usaDevAuth, describirModo } = require('./middlewares/auth');

const PORT = process.env.PORT || 4000;

// Fuera de desarrollo el panel del dueño solo funciona con Clerk: sin la
// clave, mejor no arrancar que levantar una API del dueño que responde 503.
if (!usaDevAuth() && !process.env.CLERK_SECRET_KEY && process.env.NODE_ENV === 'production') {
    console.error('❌ ERROR CRÍTICO: falta CLERK_SECRET_KEY en producción');
    process.exit(1);
}
// Sin JWT_SECRET no se pueden firmar ni verificar los tokens de operario.
if (!process.env.JWT_SECRET) {
    if (process.env.NODE_ENV === 'production') {
        console.error('❌ ERROR CRÍTICO: falta JWT_SECRET en producción');
        process.exit(1);
    }
    console.warn('⚠️  Falta JWT_SECRET en el .env: el login de operarios no va a funcionar');
}
// Sin CORS_ORIGIN la API acepta pedidos desde cualquier sitio.
if (process.env.NODE_ENV === 'production' && !process.env.CORS_ORIGIN) {
    console.warn('⚠️  Falta CORS_ORIGIN en producción: la API acepta pedidos desde cualquier origen');
}
console.log(`🔐 Auth del dueño: ${describirModo()}`);

connectDB()
    .then(() => {
        app.listen(PORT, () => console.log(`🚀 FitoShop API corriendo en el puerto ${PORT}`));
    })
    .catch((err) => {
        console.error('❌ No se pudo conectar a la base de datos:', err.message);
        process.exit(1);
    });
