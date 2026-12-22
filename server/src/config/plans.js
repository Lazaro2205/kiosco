// Planes (decididos el 24/11/2026, tarjeta 4.3). El plan es POR DUEÑO: todas
// las empresas de ese dueño usan su plan. Si una empresa tiene varios dueños
// con planes distintos, rige el plan del dueño que la creó (createdBy).
//
// Los precios están a revisar y el cobro llega después de la v1: por ahora el
// plan se cambia a mano (npm run plan -w server -- <email|clerkUserId> <plan>).
// `null` = sin límite.
const PLANS = {
    gratuito: {
        nombre: 'Gratuito',
        precio: 0,
        limites: {
            organizations: 1,   // empresas en las que puede ser dueño
            branches: 1,        // sucursales activas por empresa
            articles: 25,       // productos activos por empresa
            operators: 2        // operarios activos por empresa (confirmado 09/12/2026)
        },
        // Funciones que el plan incluye o no (además de los límites).
        funciones: {
            avisosStock: false,        // stock mínimo: marca, filtro, faltantes y aviso (tarjeta 3.2)
            avisosVencimiento: false   // lista de lo que vence y aviso en la venta (tarjeta 4.1)
        }
    },
    esencial: {
        nombre: 'Esencial',
        precio: 19999,
        limites: { organizations: null, branches: null, articles: null, operators: null },
        funciones: { avisosStock: true, avisosVencimiento: true }
    },
    plus: {
        nombre: 'Plus',
        precio: 29999,
        limites: { organizations: null, branches: null, articles: null, operators: null },
        funciones: { avisosStock: true, avisosVencimiento: true }
    }
};

const PLAN_DEFAULT = 'gratuito';
const PLAN_VALUES = Object.keys(PLANS);

// Textos para el mensaje de límite alcanzado.
const RECURSOS = {
    organizations: { singular: 'empresa', plural: 'empresas' },
    branches: { singular: 'sucursal', plural: 'sucursales' },
    articles: { singular: 'producto', plural: 'productos' },
    operators: { singular: 'operario', plural: 'operarios' }
};

module.exports = { PLANS, PLAN_DEFAULT, PLAN_VALUES, RECURSOS };
