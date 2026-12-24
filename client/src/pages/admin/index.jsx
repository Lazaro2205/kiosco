import { useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import {
    LayoutDashboard,
    ShoppingCart,
    Wallet,
    BarChart3,
    StickyNote,
    Package,
    Truck,
    Banknote,
    Building2,
    Users,
    ShieldCheck,
    Barcode,
    History,
    Store,
} from 'lucide-react';
import { usaClerk } from '../../lib/auth';
import { useOrganizacion } from '../../hooks/useOrganizacion';
import { Sidebar } from '../../components/layout/Sidebar';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Label } from '../../components/ui/Label';

import { ClerkArea, UsuarioClerk } from './components/ClerkArea';
import { ElegirEmpresa } from './components/ElegirEmpresa';
import { PantallaCentrada } from './components/PantallaCentrada';
import { ResumenPage } from './resumen';
import { LocalesPage } from './locales';
import { EmpleadosPage } from './empleados';
import { ProductosPage } from './productos';
import { ComprasPage } from './compras';
import { VentasPage } from './ventas';
import { FinanzasPage } from './finanzas';
import { EstadisticasPage } from './estadisticas';
import { ReportesPage } from './reportes';
import { HistorialCajaPage } from './historial-caja';
import { AccesosPage } from './accesos';
import { EscanerPage } from './escaner';
import { MovimientosPage } from './movimientos';
import { EmpresaPage } from './empresa';

const NAV_ITEMS = [
    { href: '/admin', end: true, label: 'Resumen', icon: LayoutDashboard },
    { href: '/admin/venta',        label: 'Punto de Venta', icon: ShoppingCart },
    { href: '/admin/contabilidad', label: 'Contabilidad', icon: Wallet },
    { href: '/admin/estadisticas', label: 'Estadísticas', icon: BarChart3 },
    { href: '/admin/notas',        label: 'Notas', icon: StickyNote },
    { href: '/admin/articulos',    label: 'Artículos', icon: Package },
    { href: '/admin/escaner',      label: 'Ingreso por escáner', icon: Barcode },
    { href: '/admin/movimientos',  label: 'Movimientos de stock', icon: History },
    { href: '/admin/compras',      label: 'Compras', icon: Truck },
    { href: '/admin/cajas',        label: 'Cajas', icon: Banknote },
    { href: '/admin/sucursales',   label: 'Sucursales', icon: Building2 },
    { href: '/admin/operarios',    label: 'Operarios', icon: Users },
    { href: '/admin/accesos',      label: 'Accesos', icon: ShieldCheck },
    { href: '/admin/empresa',      label: 'Mi empresa', icon: Store },
];

export default function AdminArea() {
    if (!usaClerk) return <PanelDueno usuario={<UsuarioDev />} />;
    return (
        <ClerkArea>
            <PanelDueno usuario={<UsuarioClerk />} />
        </ClerkArea>
    );
}

const UsuarioDev = () => (
    <>
        <div className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-primary-foreground">AD</div>
        <div className="truncate text-sm font-semibold group-data-[collapsible=icon]:hidden">Admin (Modo Dev)</div>
    </>
);

function PanelDueno({ usuario }) {
    const { estado, org, orgs, bloqueadas, error, refresh, crear, elegir } = useOrganizacion();

    if (estado === 'cargando') return <PantallaCentrada>Cargando…</PantallaCentrada>;
    if (estado === 'error') {
        return (
            <PantallaCentrada pie={usuario}>
                <p className="m-0 text-destructive">{error.message}</p>
                {!usaClerk && error.status === 401 && (
                    <p className="m-0 text-sm">
                        El server pide login con Clerk. Completá VITE_CLERK_PUBLISHABLE_KEY en client/.env y reiniciá el front.
                    </p>
                )}
                <Button onClick={refresh}>Reintentar</Button>
            </PantallaCentrada>
        );
    }
    if (estado === 'elegir') return <ElegirEmpresa empresas={orgs} onElegir={elegir} pie={usuario} />;
    if (estado === 'sin-empresa') return <Onboarding onCrear={crear} pie={usuario} />;

    return (
        <Sidebar
            brand={
                <>
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary font-heading text-sm font-extrabold text-primary-foreground">FS</span>
                    <div className="flex flex-col overflow-hidden group-data-[collapsible=icon]:hidden">
                        <span className="truncate text-sm leading-tight font-semibold">{org.name}</span>
                        <span className="truncate text-xs text-muted-foreground">Cód: {org.code}</span>
                    </div>
                </>
            }
            items={NAV_ITEMS}
            footer={
                <div className="flex flex-col gap-2">
                    {orgs.length > 1 && (
                        <Button variant="outline" size="sm" className="group-data-[collapsible=icon]:hidden" onClick={() => elegir(null)}>
                            Cambiar de empresa
                        </Button>
                    )}
                    <div className="flex items-center gap-3 rounded-lg border border-sidebar-border bg-sidebar-accent/60 p-2 group-data-[collapsible=icon]:justify-center">
                        {usuario}
                    </div>
                </div>
            }
        >
            {bloqueadas.length > 0 && (
                <p className="mt-0 mb-4 rounded-md border border-border bg-muted/50 px-4 py-3 text-sm">
                    Te invitaron como dueño de {bloqueadas.map((e) => e.name).join(', ')}, pero tu plan no permite sumar más empresas.
                </p>
            )}
            <Routes>
                <Route index element={<ResumenPage />} />
                <Route path="venta" element={<VentasPage />} />
                <Route path="contabilidad" element={<FinanzasPage />} />
                <Route path="estadisticas" element={<EstadisticasPage />} />
                <Route path="notas" element={<ReportesPage />} />
                <Route path="sucursales" element={<LocalesPage />} />
                <Route path="operarios" element={<EmpleadosPage />} />
                <Route path="accesos" element={<AccesosPage />} />
                <Route path="articulos" element={<ProductosPage />} />
                <Route path="escaner" element={<EscanerPage />} />
                <Route path="movimientos" element={<MovimientosPage />} />
                <Route path="empresa" element={<EmpresaPage org={org} onCambio={refresh} />} />
                <Route path="compras" element={<ComprasPage />} />
                <Route path="cajas" element={<HistorialCajaPage />} />
                <Route path="*" element={<Navigate to="/admin" replace />} />
            </Routes>
        </Sidebar>
    );
}

function Onboarding({ onCrear, pie }) {
    const [name, setName] = useState('');
    const [taxId, setTaxId] = useState('');
    const [error, setError] = useState(null);
    const [ocupado, setOcupado] = useState(false);

    const crear = async (e) => {
        e.preventDefault();
        setOcupado(true);
        setError(null);
        try {
            await onCrear(name, taxId);
        } catch (err) {
            setError(err.response?.data?.message || 'Error al crear la organización');
        } finally { setOcupado(false); }
    };

    return (
        <PantallaCentrada pie={pie}>
            <form onSubmit={crear} className="w-full max-w-[440px] text-left text-foreground rounded-2xl border border-border bg-card px-8 py-9 shadow-[0_10px_40px_rgba(24,24,27,0.08)]">
                <div className="mb-6 text-center">
                    <h1 className="mt-0 mb-2 font-heading text-xl">¡Bienvenido a FitoShop! 👋</h1>
                    <p className="m-0 text-sm text-muted-foreground">
                        Creá tu empresa para empezar. Después vas a poder cargar sucursales, operarios y artículos.
                    </p>
                </div>

                <div className="flex flex-col gap-3.5">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="orgName">Nombre de la empresa *</Label>
                        <Input id="orgName" value={name} onChange={(e) => setName(e.target.value)} required placeholder="Ej: Kiosco San Martín" />
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="orgTaxId">CUIT (opcional)</Label>
                        <Input id="orgTaxId" value={taxId} onChange={(e) => setTaxId(e.target.value)} placeholder="20-12345678-9" />
                    </div>
                    {error && <p className="m-0 text-center text-sm text-destructive">{error}</p>}
                    <Button type="submit" disabled={ocupado} className="mt-1.5 w-full">
                        {ocupado ? 'Creando…' : 'Crear mi empresa'}
                    </Button>
                </div>
            </form>
        </PantallaCentrada>
    );
}
