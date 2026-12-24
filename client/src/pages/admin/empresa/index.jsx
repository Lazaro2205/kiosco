import { useState } from 'react';
import { useEmpresa } from '../../../hooks/useEmpresa';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Input } from '../../../components/ui/Input';

const RECURSOS = [
    ['branches', 'Sucursales'],
    ['articles', 'Productos'],
    ['operators', 'Operarios activos'],
    ['organizations', 'Empresas']
];

// Plan y dueños de la empresa. onCambio: vuelve a pedir la empresa al server
// (si el dueño se quitó a sí mismo, ya no puede seguir en este panel).
export function EmpresaPage({ org, onCambio }) {
    const { plan, duenos, invitaciones, error, invitar, cancelarInvitacion, quitarDueno } = useEmpresa();
    const [email, setEmail] = useState('');
    const [ocupado, setOcupado] = useState(false);

    const intentar = async (accion) => {
        setOcupado(true);
        try { await accion(); }
        catch (err) { alert(err.response?.data?.message || 'No se pudo guardar el cambio'); }
        finally { setOcupado(false); }
    };

    const enviarInvitacion = (e) => {
        e.preventDefault();
        intentar(async () => { await invitar(email); setEmail(''); });
    };

    const confirmarQuitar = (d) => {
        if (!window.confirm(`¿Quitar a ${d.email || 'este dueño'} de la empresa? Pierde el acceso al panel. Si sos vos, vas a salir ahora.`)) return;
        intentar(async () => { await quitarDueno(d.clerkUserId); await onCambio(); });
    };

    return (
        <div className="flex max-w-3xl flex-col gap-5">
            <div>
                <h2 className="m-0 text-2xl font-semibold text-foreground">Mi empresa</h2>
                <p className="m-0 mt-1 text-sm text-muted-foreground">{org.name} · código {org.code}</p>
            </div>

            {error && <p className="m-0 text-destructive">{error}</p>}

            {plan && (
                <Card className="gap-3">
                    <h3 className="m-0 flex items-center gap-2 text-base font-semibold">
                        Plan <Badge>{plan.organizationPlan.name}</Badge>
                    </h3>
                    <div className="grid gap-3 sm:grid-cols-4">
                        {RECURSOS.map(([clave, label]) => {
                            const { used, limit } = plan.usage[clave];
                            return (
                                <div key={clave} className="rounded-md border border-border p-3">
                                    <span className="text-xs text-muted-foreground">{label}</span>
                                    <div className={`text-lg font-bold ${limit !== null && used >= limit ? 'text-destructive' : ''}`}>
                                        {used} <span className="text-sm font-normal text-muted-foreground">{limit === null ? 'sin límite' : `de ${limit}`}</span>
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                </Card>
            )}

            <Card className="gap-3">
                <h3 className="m-0 text-base font-semibold">Dueños</h3>
                <p className="m-0 text-sm text-muted-foreground">Todos los dueños tienen acceso total a la empresa.</p>
                <ul className="m-0 flex list-none flex-col p-0">
                    {duenos.map((d) => (
                        <li key={d.clerkUserId} className="flex items-center justify-between gap-3 border-b py-2 text-sm last:border-b-0">
                            <span className="truncate">{d.email || 'Sin email'}</span>
                            {duenos.length > 1 && (
                                <Button variant="outline" size="sm" disabled={ocupado} onClick={() => confirmarQuitar(d)}>Quitar</Button>
                            )}
                        </li>
                    ))}
                    {invitaciones.map((i) => (
                        <li key={i.id} className="flex items-center justify-between gap-3 border-b py-2 text-sm last:border-b-0">
                            <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate">{i.email}</span> <Badge variant="warning">Pendiente</Badge>
                            </span>
                            <Button variant="outline" size="sm" disabled={ocupado} onClick={() => intentar(() => cancelarInvitacion(i.id))}>Cancelar invitación</Button>
                        </li>
                    ))}
                </ul>
                <form onSubmit={enviarInvitacion} className="flex flex-wrap gap-2.5">
                    <Input type="email" required aria-label="Email del nuevo dueño" placeholder="Email del nuevo dueño" className="max-w-72" value={email} onChange={(e) => setEmail(e.target.value)} />
                    <Button type="submit" disabled={ocupado}>Invitar</Button>
                </form>
                <p className="m-0 text-xs text-muted-foreground">
                    El sistema no manda ningún mail: avisale vos que entre al panel con ese mismo email y queda sumado solo.
                </p>
            </Card>
        </div>
    );
}
