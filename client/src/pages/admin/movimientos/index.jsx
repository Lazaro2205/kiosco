import { useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { fmt } from '../../../lib/format';
import { useMovimientosStock } from '../../../hooks/useMovimientosStock';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Input } from '../../../components/ui/Input';
import { Label } from '../../../components/ui/Label';
import { Table, TableHeader, TableBody, TableRow, Th, Td } from '../../../components/ui/Table';
import { EmptyState } from '../../../components/ui/EmptyState';

// Tipos que acepta el server (STOCK_MOVEMENT_TYPES en config/constants.js).
const TIPOS = {
    compra: 'Compra',
    venta: 'Venta',
    ajuste: 'Ajuste',
    ingreso_manual: 'Ingreso manual',
    ingreso_rapido: 'Ingreso rápido',
    baja: 'Baja'
};

const SIN_FILTROS = { branchId: '', articleId: '', type: '', from: '', to: '', costPending: false, page: 1 };

const selectClass = 'h-9 w-full rounded-md border border-input bg-card px-3 text-sm outline-none focus-visible:border-foreground/40';

const quien = (by) => by?.name || { owner: 'Dueño', operator: 'Operario', sistema: 'Sistema' }[by?.kind] || '—';

export function MovimientosPage() {
    const [filtros, setFiltros] = useState(SIN_FILTROS);
    const { movimientos, paginacion, sucursales, articulos, loading, error } = useMovimientosStock(filtros);

    // Cualquier cambio de filtro vuelve a la primera página.
    const filtrar = (campo, valor) => setFiltros((f) => ({ ...f, [campo]: valor, page: 1 }));
    const irA = (page) => setFiltros((f) => ({ ...f, page }));

    return (
        <div className="flex flex-col gap-4">
            <div>
                <h2 className="m-0 text-2xl font-semibold text-foreground">Movimientos de stock</h2>
                <p className="m-0 mt-1 text-sm text-muted-foreground">Qué entró y qué salió, quién lo hizo y cómo quedó el stock.</p>
            </div>

            <Card className="grid gap-3 sm:grid-cols-3 lg:grid-cols-5">
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mov-suc">Sucursal</Label>
                    <select id="mov-suc" className={selectClass} value={filtros.branchId} onChange={(e) => filtrar('branchId', e.target.value)}>
                        <option value="">Todas</option>
                        {sucursales.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                    </select>
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mov-art">Artículo</Label>
                    <select id="mov-art" className={selectClass} value={filtros.articleId} onChange={(e) => filtrar('articleId', e.target.value)}>
                        <option value="">Todos</option>
                        {articulos.map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}
                    </select>
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mov-tipo">Tipo</Label>
                    <select id="mov-tipo" className={selectClass} value={filtros.type} onChange={(e) => filtrar('type', e.target.value)}>
                        <option value="">Todos</option>
                        {Object.entries(TIPOS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select>
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mov-desde">Desde</Label>
                    <Input id="mov-desde" type="date" value={filtros.from} onChange={(e) => filtrar('from', e.target.value)} />
                </div>
                <div className="flex flex-col gap-1.5">
                    <Label htmlFor="mov-hasta">Hasta</Label>
                    <Input id="mov-hasta" type="date" value={filtros.to} onChange={(e) => filtrar('to', e.target.value)} />
                </div>
                <label className="flex cursor-pointer items-center gap-2 text-sm sm:col-span-2 lg:col-span-4">
                    <input type="checkbox" checked={filtros.costPending} onChange={(e) => filtrar('costPending', e.target.checked)} />
                    Solo ingresos rápidos que todavía no tienen costo
                </label>
                <Button variant="outline" size="sm" onClick={() => setFiltros(SIN_FILTROS)}>Limpiar filtros</Button>
            </Card>

            <Card className="overflow-hidden p-0">
                {error ? (
                    <p className="p-5 text-destructive">{error}</p>
                ) : movimientos.length === 0 ? (
                    <EmptyState message={loading ? 'Cargando…' : 'No hay movimientos con esos filtros.'} />
                ) : (
                    <>
                        <Table compact className={loading ? 'opacity-60' : ''}>
                            <TableHeader>
                                <TableRow>
                                    <Th>Fecha</Th><Th>Artículo</Th><Th>Sucursal</Th><Th>Tipo</Th>
                                    <Th className="text-right">Cambio</Th><Th className="text-right">Quedó</Th>
                                    <Th className="text-right">Costo unit.</Th><Th>Quién</Th><Th>Motivo</Th>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {movimientos.map((m) => (
                                    <TableRow key={m._id}>
                                        <Td className="whitespace-nowrap">{new Date(m.createdAt).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}</Td>
                                        <Td><strong>{m.article?.name || '—'}</strong></Td>
                                        <Td>{m.branch?.name || '—'}</Td>
                                        <Td><Badge variant="secondary">{TIPOS[m.type] || m.type}</Badge></Td>
                                        <Td className={`text-right font-bold ${m.quantity > 0 ? 'text-success' : m.quantity < 0 ? 'text-destructive' : ''}`}>
                                            {m.quantity > 0 ? `+${m.quantity}` : m.quantity}
                                        </Td>
                                        <Td className="text-right">{m.stockAfter}</Td>
                                        <Td className="text-right">
                                            {m.type === 'ingreso_rapido' && m.costPending
                                                ? <Badge variant="warning">Sin costo</Badge>
                                                : m.unitCost == null ? '—' : fmt(m.unitCost)}
                                        </Td>
                                        <Td>{quien(m.by)}</Td>
                                        <Td className="text-muted-foreground">{m.reason || '—'}</Td>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>
                        <div className="flex items-center justify-between gap-3 border-t border-border px-4 py-2 text-xs text-muted-foreground">
                            <span>{paginacion.total} movimientos · página {filtros.page} de {paginacion.totalPages || 1}</span>
                            <div className="flex gap-1">
                                <Button variant="outline" size="sm" title="Página anterior" disabled={loading || filtros.page <= 1} onClick={() => irA(filtros.page - 1)}><ChevronLeft size={14} /></Button>
                                <Button variant="outline" size="sm" title="Página siguiente" disabled={loading || filtros.page >= paginacion.totalPages} onClick={() => irA(filtros.page + 1)}><ChevronRight size={14} /></Button>
                            </div>
                        </div>
                    </>
                )}
            </Card>
        </div>
    );
}
