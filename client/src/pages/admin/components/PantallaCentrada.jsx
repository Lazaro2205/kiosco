// Fondo y centrado de las pantallas previas al panel (login, elegir empresa,
// crear empresa, errores). pie: texto o links chicos debajo del contenido.
export function PantallaCentrada({ children, pie }) {
    return (
        <div className="flex min-h-screen flex-col items-center justify-center gap-5 bg-[linear-gradient(135deg,#eef2ff_0%,var(--background)_100%)] p-5 text-center text-muted-foreground">
            {children}
            {pie && <div className="flex items-center gap-2 text-[13px]">{pie}</div>}
        </div>
    );
}
