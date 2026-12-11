// Error de negocio con código HTTP: los services lanzan esto y el handler
// central lo traduce. Cualquier otro error es un 500 sin detalles internos.
// details (opcional): datos extra para que el front actúe (ej. qué artículo
// falta en un error de stock, tarjeta 3.2).
class AppError extends Error {
    constructor(status, message, code, details) {
        super(message);
        this.status = status;
        this.code = code;
        if (details) this.details = details;
    }
}

// Traduce cualquier error al { status, message, code, details } que ve el cliente. Lo
// usan el handler central y respondError (utils/logger.js), así los dos
// clasifican igual:
//   - AppError         -> su status, mensaje y details (error de negocio).
//   - CastError        -> 400: Mongoose no pudo convertir un valor (por
//                         ejemplo un id mal formado en la URL) al tipo del
//                         campo. Es un dato inválido del cliente, no un fallo
//                         del servidor. El mensaje no expone el modelo ni el
//                         valor recibido.
//   - clave duplicada de Mongo (11000) -> 409.
//   - cualquier otro error -> 500 sin detalles internos.
function classifyError(error) {
    if (error instanceof AppError) {
        return { status: error.status, message: error.message, code: error.code, details: error.details };
    }
    if (error && error.name === 'CastError') {
        return {
            status: 400,
            message: error.kind === 'ObjectId' ? 'Identificador inválido' : 'Valor inválido'
        };
    }
    if (error && error.code === 11000) {
        return { status: 409, message: 'Ya existe un registro con esos datos' };
    }
    return { status: 500, message: 'Error interno del servidor' };
}

function notFound(req, res) {
    res.status(404).json({ success: false, message: 'Ruta no encontrada' });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
    const { status, message, code, details } = classifyError(err);
    if (status >= 500) console.error('❌ Error no manejado:', err);
    const body = { success: false, message, code };
    if (details) body.details = details;
    res.status(status).json(body);
}

module.exports = { AppError, classifyError, notFound, errorHandler };
