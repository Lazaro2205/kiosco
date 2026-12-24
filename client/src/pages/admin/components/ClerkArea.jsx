import { Link, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import {
    ClerkFailed, ClerkLoading, ClerkProvider, SignedIn, SignedOut,
    SignIn, SignUp, UserButton, useUser
} from '@clerk/clerk-react';
import { esUY } from '@clerk/localizations/es-UY';
import { CLERK_KEY } from '../../../lib/auth';
import { PantallaCentrada } from './PantallaCentrada';

// Todo lo de Clerk en el front vive en este archivo. Se monta solo en /admin:
// el punto de venta y el login de operarios no lo cargan.

const INGRESAR = '/admin/ingresar';
const REGISTRO = '/admin/registro';

// Muestra a sus hijos solo si hay un dueño logueado. Si no, manda al login.
export function ClerkArea({ children }) {
    const navigate = useNavigate();

    return (
        <ClerkProvider
            publishableKey={CLERK_KEY}
            localization={esUY}
            routerPush={(to) => navigate(to)}
            routerReplace={(to) => navigate(to, { replace: true })}
            signInUrl={INGRESAR}
            signUpUrl={REGISTRO}
            signInFallbackRedirectUrl="/admin"
            signUpFallbackRedirectUrl="/admin"
            afterSignOutUrl={INGRESAR}
        >
            <ClerkLoading>
                <PantallaCentrada>Cargando…</PantallaCentrada>
            </ClerkLoading>
            <ClerkFailed>
                <PantallaCentrada>
                    No se pudo cargar el inicio de sesión. Revisá tu conexión y recargá la página.
                </PantallaCentrada>
            </ClerkFailed>
            <SignedIn>{children}</SignedIn>
            <SignedOut>
                <Routes>
                    <Route path="ingresar/*" element={
                        <PantallaCentrada pie={<LinkEmpleados />}>
                            <SignIn routing="path" path={INGRESAR} />
                        </PantallaCentrada>
                    } />
                    <Route path="registro/*" element={
                        <PantallaCentrada pie={<LinkEmpleados />}>
                            <SignUp routing="path" path={REGISTRO} />
                        </PantallaCentrada>
                    } />
                    <Route path="*" element={<Navigate to={INGRESAR} replace />} />
                </Routes>
            </SignedOut>
        </ClerkProvider>
    );
}

const LinkEmpleados = () => (
    <>¿Sos empleado? <Link to="/login" className="text-primary">Entrá con tu código de empresa</Link></>
);

// Avatar + email del dueño logueado. El menú del avatar trae "Cerrar sesión".
export function UsuarioClerk() {
    const { user } = useUser();
    return (
        <>
            <UserButton />
            <div className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">
                {user?.fullName || user?.primaryEmailAddress?.emailAddress}
            </div>
        </>
    );
}
