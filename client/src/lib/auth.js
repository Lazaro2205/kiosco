// Cómo entra el dueño al panel (/admin):
//   - Con VITE_CLERK_PUBLISHABLE_KEY en client/.env → login real con Clerk.
//   - Sin la clave → modo desarrollo: no se pide login y el server entra como
//     el dueño demo (devAuth). Solo anda si el server tampoco tiene
//     CLERK_SECRET_KEY y corre con NODE_ENV=development.
//
// Las dos claves (client y server) van juntas: o están las dos, o ninguna.
export const CLERK_KEY = (import.meta.env.VITE_CLERK_PUBLISHABLE_KEY || '').trim();
export const usaClerk = CLERK_KEY !== '';
