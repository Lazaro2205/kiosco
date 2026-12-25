import { useState, useRef, useEffect } from 'react';
import { fmt } from '../../../lib/format';
import { getStockMovements } from '../../../api';
import { useCompras } from '../../../hooks/useCompras';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { buscarPorCodigo, normalizarCodigo } from '../../../lib/barcode';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { Card } from '../../../components/ui/Card';
import { Table, TableHeader, TableBody, TableRow, Th, Td } from '../../../components/ui/Table';
import { EmptyState } from '../../../components/ui/EmptyState';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../../components/ui/Select';

const METODOS = ['efectivo', 'transferencia', 'mercadopago', 'tarjeta'];
const NUEVO_PROVEEDOR = '__nuevo__';
const ARTICULO_VACIO = { code: '', barcode: '', name: '', category: '', salePrice: '' };

// Compras. Escanear (o buscar) un artículo lo suma a la compra con 1 unidad, y
// repetirlo suma otra. La cantidad y el costo se completan en la misma lista.

export const ComprasPage = () => {
    const { compras, articulos, sucursales, proveedores, categorias, loading, error, recargarArticulos, registrarCompra, confirmarCompra, crearProveedor, crearArticulo } = useCompras();

    const [cab, setCab] = useState({ branchId: '', supplierId: '', paymentMethod: 'transferencia', notes: '' });
    // Ítem: { id, articleId, name, quantity, unitCost, lote, fechaVencimiento, quickEntryIds }
    const [items, setItems] = useState([]);
    const proximoId = useRef(1);
    const [ocupado, setOcupado] = useState(false);

    // Ingresos rápidos sin costo de la sucursal elegida.
    const [ingresos, setIngresos] = useState([]);

    const [nuevoProv, setNuevoProv] = useState(null);

    const [busqueda, setBusqueda] = useState('');
    const [aviso, setAviso] = useState(null);                 // { tipo: 'ok' | 'error', texto }
    const [nuevoArticulo, setNuevoArticulo] = useState(null); // null = formulario cerrado
    const [creandoArticulo, setCreandoArticulo] = useState(false);
    const [dropdownAbierto, setDropdownAbierto] = useState(false);
    const dropdownRef = useRef(null);
    const lectorRef = useRef(null);
    const enfocarLector = () => lectorRef.current?.focus();

    useEffect(() => { setIngresos([]); }, [cab.branchId]);

    // Se vuelven a pedir cuando cambian las compras: una compra los resuelve.
    useEffect(() => {
        let vigente = true;
        if (cab.branchId) {
            getStockMovements({ branchId: cab.branchId, type: 'ingreso_rapido', costPending: true, limit: 200 })
                .then(({ data }) => { if (vigente) setIngresos(data.data); })
                .catch(console.error);
        }
        return () => { vigente = false; };
    }, [cab.branchId, compras]);

    // Ingresos rápidos que se le pueden vincular a un ítem: los de su artículo
    // que no estén en otro ítem ni en otra compra en revisión.
    const enRevision = new Set(
        compras.filter((c) => c.status === 'en_revision').flatMap((c) => c.items.flatMap((i) => i.quickEntryIds || []))
    );
    const ingresosDe = (item) => ingresos.filter((m) =>
        m.article?._id === item.articleId && !enRevision.has(m._id)
        && !items.some((i) => i.id !== item.id && i.quickEntryIds.includes(m._id))
    );
    const elegidosDe = (item) => ingresosDe(item).filter((m) => item.quickEntryIds.includes(m._id));
    // Los ingresos rápidos son de una sucursal: con alguno en la compra, no se cambia.
    const sucursalFija = items.some((i) => elegidosDe(i).length > 0);

    // Cerrar dropdown al hacer click fuera
    useEffect(() => {
        const handler = (e) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
                setDropdownAbierto(false);
            }
        };
        document.addEventListener('mousedown', handler);
        return () => document.removeEventListener('mousedown', handler);
    }, []);

    const articulosFiltrados = articulos.filter((a) => {
        if (!busqueda.trim()) return true;
        const q = busqueda.toLowerCase();
        return a.name.toLowerCase().includes(q) || a.code?.toLowerCase().includes(q) || a.barcode?.includes(q);
    });

    const requiereVto = (articleId) => {
        const categoria = articulos.find((a) => a._id === articleId)?.category;
        return !!categorias.find((c) => c.name === categoria)?.requiereVencimiento;
    };

    const itemNuevo = (art) => ({
        id: proximoId.current++, articleId: art._id, name: art.name,
        quantity: '1', unitCost: '', lote: '', fechaVencimiento: '', quickEntryIds: []
    });

    // Suma el artículo a la compra; si ya está, una unidad más.
    const sumarArticulo = (art) => {
        const nuevo = itemNuevo(art);
        setItems((prev) => {
            const idx = prev.findLastIndex((i) => i.articleId === art._id);
            if (idx === -1) return [...prev, nuevo];
            return prev.map((i, x) => x === idx ? { ...i, quantity: String((parseInt(i.quantity, 10) || 0) + 1) } : i);
        });
        setBusqueda('');
        setDropdownAbierto(false);
        setAviso({ tipo: 'ok', texto: `+1 ${art.name}` });
        enfocarLector();
    };

    const cambiarItem = (id, cambios) => setItems((prev) => prev.map((i) => i.id === id ? { ...i, ...cambios } : i));

    const abrirNuevo = (codigo = '') => {
        setNuevoArticulo({ ...ARTICULO_VACIO, code: codigo, barcode: codigo });
        setBusqueda('');
        setDropdownAbierto(false);
    };

    const procesarCodigo = async (raw) => {
        const codigo = normalizarCodigo(raw);
        if (!codigo || ocupado || creandoArticulo) return;
        if (nuevoArticulo?.name.trim()) {
            setAviso({ tipo: 'error', texto: 'Primero terminá de crear el producto nuevo, o tocá Cancelar' });
            return;
        }
        setBusqueda('');
        let art = buscarPorCodigo(articulos, codigo);
        if (!art) {
            try {
                art = buscarPorCodigo(await recargarArticulos(), codigo);
            } catch {
                setAviso({ tipo: 'error', texto: 'No se pudo buscar el código. Revisá la conexión y escanealo de nuevo.' });
                return;
            }
        }
        if (art) {
            setNuevoArticulo(null);
            sumarArticulo(art);
        } else {
            abrirNuevo(codigo);
            setAviso({ tipo: 'error', texto: `El código ${codigo} no está cargado: completá los datos para crearlo` });
        }
    };
    useBarcodeScanner(procesarCodigo);

    // Enter en el buscador: código escrito a mano, o el único resultado.
    const onLectorKeyDown = (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const texto = busqueda.trim();
        if (!texto) return;
        const art = buscarPorCodigo(articulos, texto) || (articulosFiltrados.length === 1 ? articulosFiltrados[0] : null);
        if (art) sumarArticulo(art);
        else setAviso({
            tipo: 'error',
            texto: articulosFiltrados.length ? 'Hay varios productos: elegí uno de la lista' : 'No hay productos con ese texto o código'
        });
    };

    const crearNuevoArticulo = async () => {
        if (!nuevoArticulo.code.trim()) return alert('El código es obligatorio');
        if (!nuevoArticulo.name.trim()) return alert('El nombre es obligatorio');
        if (!(Number(nuevoArticulo.salePrice) > 0)) return alert('Poné el precio de venta');
        setCreandoArticulo(true);
        try {
            const art = await crearArticulo({
                code: nuevoArticulo.code.trim(),
                barcode: nuevoArticulo.barcode.trim() || undefined,
                name: nuevoArticulo.name.trim(),
                category: nuevoArticulo.category || '',
                salePrice: Number(nuevoArticulo.salePrice)
            });
            setNuevoArticulo(null);
            sumarArticulo(art);
        } catch (err) {
            alert(err.response?.data?.message || 'Error al crear el artículo');
        } finally {
            setCreandoArticulo(false);
        }
    };

    const total = items.reduce((a, i) => a + Number(i.quantity) * Number(i.unitCost), 0);

    // Primer dato que falta o está mal en la lista, o null si está todo.
    const problemaEnItems = () => {
        for (const i of items) {
            if (!(Number.isInteger(Number(i.quantity)) && Number(i.quantity) > 0)) return `Revisá la cantidad de ${i.name}`;
            if (i.unitCost === '' || !(Number(i.unitCost) >= 0)) return `Falta el costo de ${i.name}`;
            if (requiereVto(i.articleId) && (!i.lote.trim() || !i.fechaVencimiento)) {
                return `${i.name} necesita lote y fecha de vencimiento`;
            }
        }
        return null;
    };

    const guardarProveedor = async () => {
        if (!nuevoProv?.name?.trim()) return alert('El nombre del proveedor es obligatorio');
        try {
            const prov = await crearProveedor(nuevoProv);
            setCab((prev) => ({ ...prev, supplierId: prov._id }));
            setNuevoProv(null);
        } catch (err) { alert(err.response?.data?.message || 'Error al crear el proveedor'); }
    };

    // motivo: si viene, la compra queda en revisión en vez de aplicarse.
    const registrar = async (motivo) => {
        if (!cab.branchId) return alert('Elegí la sucursal destino');
        if (items.length === 0) return alert('Agregá al menos un artículo');
        const problema = problemaEnItems();
        if (problema) return alert(problema);
        setOcupado(true);
        try {
            const compra = await registrarCompra({
                ...cab,
                supplierId: cab.supplierId || undefined,
                items: items.map((i) => {
                    const cubre = elegidosDe(i).map((m) => m._id);
                    return {
                        articleId: i.articleId,
                        quantity: Number(i.quantity),
                        unitCost: Number(i.unitCost),
                        lote: i.lote.trim() || undefined,
                        fechaVencimiento: i.fechaVencimiento || undefined,
                        quickEntryIds: cubre.length ? cubre : undefined
                    };
                }),
                review: motivo ? { reason: motivo } : undefined
            });
            setItems([]);
            setAviso(null);
            setCab({ branchId: '', supplierId: '', paymentMethod: 'transferencia', notes: '' });
            alert(compra.status === 'en_revision'
                ? `La compra quedó en revisión y todavía no cambió el stock.\nMotivo: ${compra.review?.reason}`
                : 'Compra registrada: stock y costos promedio actualizados.');
        } catch (err) { alert(err.response?.data?.message || 'Error al registrar la compra'); }
        finally { setOcupado(false); }
    };

    const ponerEnRevision = () => {
        const motivo = window.prompt('¿Por qué queda en revisión?');
        if (motivo?.trim()) registrar(motivo.trim());
    };

    const confirmar = async (compra) => {
        const nota = window.prompt('¿Cómo se resolvió? Al confirmar se suma el stock y se registra el gasto.');
        if (!nota?.trim()) return;
        setOcupado(true);
        try { await confirmarCompra(compra._id, nota.trim()); }
        catch (err) { alert(err.response?.data?.message || 'Error al confirmar la compra'); }
        finally { setOcupado(false); }
    };

    if (error && !articulos.length) return <p className="text-destructive">{error}</p>;
    if (loading && !articulos.length) return <div className="text-muted-foreground">Cargando compras…</div>;

    return (
        <div>
            <h2 className="m-0 mb-4 text-2xl font-semibold text-foreground">Compras</h2>

            <Card className="mb-6">
                <h3 className="m-0 mb-3 text-base font-semibold text-foreground">Nueva compra</h3>
                <div className="mb-2.5 flex flex-wrap gap-2.5">
                    <Select value={cab.branchId} disabled={sucursalFija} onValueChange={(v) => setCab({ ...cab, branchId: v })}>
                        <SelectTrigger><SelectValue placeholder="Sucursal destino *" /></SelectTrigger>
                        <SelectContent onCloseAutoFocus={(e) => { e.preventDefault(); enfocarLector(); }}>
                            {sucursales.map((b) => <SelectItem key={b._id} value={b._id}>{b.name}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    <Select
                        value={cab.supplierId}
                        onValueChange={(v) => v === NUEVO_PROVEEDOR ? setNuevoProv({ name: '', phone: '', cuit: '' }) : setCab({ ...cab, supplierId: v })}
                    >
                        <SelectTrigger><SelectValue placeholder="Proveedor…" /></SelectTrigger>
                        <SelectContent>
                            {proveedores.map((p) => <SelectItem key={p._id} value={p._id}>{p.name}</SelectItem>)}
                            <SelectItem value={NUEVO_PROVEEDOR}>+ Nuevo proveedor</SelectItem>
                        </SelectContent>
                    </Select>
                    <Select value={cab.paymentMethod} onValueChange={(v) => setCab({ ...cab, paymentMethod: v })}>
                        <SelectTrigger><SelectValue /></SelectTrigger>
                        <SelectContent>
                            {METODOS.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    <Input placeholder="Notas (factura, remito…)" value={cab.notes} onChange={(e) => setCab({ ...cab, notes: e.target.value })} className="max-w-56" />
                </div>

                {nuevoProv && (
                    <div className="mb-2.5 flex flex-wrap gap-2.5">
                        <Input placeholder="Nombre del proveedor *" value={nuevoProv.name} onChange={(e) => setNuevoProv({ ...nuevoProv, name: e.target.value })} className="max-w-56" />
                        <Input placeholder="Teléfono" value={nuevoProv.phone} onChange={(e) => setNuevoProv({ ...nuevoProv, phone: e.target.value })} className="max-w-44" />
                        <Input placeholder="CUIT" value={nuevoProv.cuit} onChange={(e) => setNuevoProv({ ...nuevoProv, cuit: e.target.value })} className="max-w-44" />
                        <Button type="button" onClick={guardarProveedor}>Guardar proveedor</Button>
                        <Button variant="outline" type="button" onClick={() => setNuevoProv(null)}>Cancelar</Button>
                    </div>
                )}

                {/* ── Lector y buscador ── */}
                <div className="mb-2.5 flex flex-wrap items-center gap-2.5">
                    <div className="relative w-full max-w-md" ref={dropdownRef}>
                        <Input
                            ref={lectorRef}
                            autoFocus
                            aria-label="Escanear o buscar producto"
                            placeholder="Escaneá el código o buscá por nombre…"
                            value={busqueda}
                            onChange={(e) => { setBusqueda(e.target.value); setDropdownAbierto(true); }}
                            onKeyDown={onLectorKeyDown}
                        />
                        {dropdownAbierto && busqueda.trim() && (
                            <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-48 overflow-y-auto rounded-md border bg-popover shadow-md">
                                {articulosFiltrados.length === 0 ? (
                                    <div className="px-3 py-2 text-sm text-muted-foreground">Sin resultados</div>
                                ) : (
                                    articulosFiltrados.map((a) => (
                                        <button
                                            key={a._id}
                                            type="button"
                                            className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground"
                                            onClick={() => sumarArticulo(a)}
                                        >
                                            <span className="font-mono text-xs text-muted-foreground">{a.code}</span>
                                            <span>{a.name}</span>
                                        </button>
                                    ))
                                )}
                            </div>
                        )}
                    </div>
                    {!nuevoArticulo && (
                        <Button variant="outline" type="button" onClick={() => abrirNuevo()}>➕ Nuevo producto</Button>
                    )}
                </div>
                {aviso && (
                    <p role="status" className={`m-0 mb-2.5 text-sm font-medium ${aviso.tipo === 'ok' ? 'text-success' : 'text-destructive'}`}>{aviso.texto}</p>
                )}

                {nuevoArticulo && (
                    <div className="mb-3 flex flex-wrap items-center gap-2.5 rounded-md border border-dashed p-3">
                        <Input placeholder="Código *" value={nuevoArticulo.code} onChange={(e) => setNuevoArticulo({ ...nuevoArticulo, code: e.target.value })} className="max-w-40" />
                        <Input placeholder="Código de barras" value={nuevoArticulo.barcode} onChange={(e) => setNuevoArticulo({ ...nuevoArticulo, barcode: e.target.value })} className="max-w-44" />
                        <Input placeholder="Nombre *" value={nuevoArticulo.name} onChange={(e) => setNuevoArticulo({ ...nuevoArticulo, name: e.target.value })} className="max-w-56" />
                        <Input placeholder="Precio de venta *" type="number" min="0" step="0.01" value={nuevoArticulo.salePrice} onChange={(e) => setNuevoArticulo({ ...nuevoArticulo, salePrice: e.target.value })} className="max-w-40" />
                        <Select value={nuevoArticulo.category} onValueChange={(v) => setNuevoArticulo({ ...nuevoArticulo, category: v })}>
                            <SelectTrigger><SelectValue placeholder="Categoría…" /></SelectTrigger>
                            <SelectContent>
                                {categorias.filter((c) => c.active !== false).map((c) => (
                                    <SelectItem key={c._id} value={c.name}>{c.name}</SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                        <Button type="button" disabled={creandoArticulo} onClick={crearNuevoArticulo}>
                            {creandoArticulo ? 'Creando…' : 'Crear y agregar'}
                        </Button>
                        <Button variant="outline" type="button" disabled={creandoArticulo} onClick={() => { setNuevoArticulo(null); setAviso(null); enfocarLector(); }}>Cancelar</Button>
                    </div>
                )}

                {items.length > 0 && (
                    <>
                        <Table compact className="mb-3">
                            <TableHeader>
                                <TableRow>
                                    <Th>Artículo</Th>
                                    <Th>Lote y vencimiento</Th>
                                    <Th className="text-right">Cant.</Th>
                                    <Th className="text-right">Costo unit.</Th>
                                    <Th className="text-right">Subtotal</Th>
                                    <Th></Th>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {items.map((i) => {
                                    const conVto = requiereVto(i.articleId);
                                    const disponibles = ingresosDe(i);
                                    const cubre = elegidosDe(i).reduce((t, m) => t + m.quantity, 0);
                                    return (
                                        <TableRow key={i.id}>
                                            <Td>
                                                <strong>{i.name}</strong>
                                                {disponibles.length > 0 && (
                                                    <div className="mt-1 text-xs text-muted-foreground">
                                                        Ya cargado desde la caja sin costo. Marcá lo que viene en esta compra para no sumarlo dos veces:
                                                        {disponibles.map((m) => (
                                                            <label key={m._id} className="flex cursor-pointer items-center gap-2 py-0.5 text-foreground">
                                                                <input
                                                                    type="checkbox"
                                                                    checked={i.quickEntryIds.includes(m._id)}
                                                                    onChange={(e) => cambiarItem(i.id, {
                                                                        quickEntryIds: e.target.checked
                                                                            ? [...i.quickEntryIds, m._id]
                                                                            : i.quickEntryIds.filter((id) => id !== m._id)
                                                                    })}
                                                                />
                                                                {m.quantity} u. · {new Date(m.createdAt).toLocaleDateString('es-AR')} · {m.by?.name || 'Operario'}{m.reason ? ` · ${m.reason}` : ''}
                                                            </label>
                                                        ))}
                                                        {Number(i.quantity) < cubre && 'La compra trae menos de lo ya cargado: va a quedar en revisión.'}
                                                    </div>
                                                )}
                                            </Td>
                                            <Td>
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                    <Input aria-label={`Lote de ${i.name}`} placeholder={conVto ? 'Lote *' : 'Lote'} className="h-8 w-24" value={i.lote} onChange={(e) => cambiarItem(i.id, { lote: e.target.value })} />
                                                    <Input aria-label={`Vencimiento de ${i.name}`} type="date" className="h-8 w-36" value={i.fechaVencimiento} onChange={(e) => cambiarItem(i.id, { fechaVencimiento: e.target.value })} />
                                                    {conVto && (
                                                        <Button
                                                            variant="outline" size="sm" type="button"
                                                            onClick={() => setItems((prev) => [...prev, itemNuevo({ _id: i.articleId, name: i.name })])}
                                                        >
                                                            + Otro lote
                                                        </Button>
                                                    )}
                                                </div>
                                            </Td>
                                            <Td className="text-right">
                                                <Input aria-label={`Cantidad de ${i.name}`} type="number" min="1" className="ml-auto h-8 w-20 text-right" value={i.quantity} onChange={(e) => cambiarItem(i.id, { quantity: e.target.value })} />
                                            </Td>
                                            <Td className="text-right">
                                                <Input
                                                    aria-label={`Costo de ${i.name}`} placeholder="Costo *" type="number" min="0" step="0.01" className="ml-auto h-8 w-28 text-right"
                                                    value={i.unitCost}
                                                    onChange={(e) => cambiarItem(i.id, { unitCost: e.target.value })}
                                                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); enfocarLector(); } }}
                                                />
                                            </Td>
                                            <Td className="text-right">{fmt(Number(i.quantity) * Number(i.unitCost))}</Td>
                                            <Td className="text-right"><Button variant="destructive" size="sm" title={`Quitar ${i.name}`} onClick={() => setItems((prev) => prev.filter((x) => x.id !== i.id))}>✕</Button></Td>
                                        </TableRow>
                                    );
                                })}
                            </TableBody>
                        </Table>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <strong>Total: {fmt(total)}</strong>
                            <div className="flex gap-2">
                                <Button variant="outline" disabled={ocupado} onClick={ponerEnRevision}>Poner en revisión</Button>
                                <Button disabled={ocupado} onClick={() => registrar()}>
                                    {ocupado ? 'Registrando…' : 'Registrar compra'}
                                </Button>
                            </div>
                        </div>
                    </>
                )}
            </Card>

            <h3 className="m-0 mb-3 text-base font-semibold text-foreground">Historial</h3>
            <Card className="overflow-hidden p-0">
                {compras.length === 0 ? (
                    <EmptyState message="Sin compras registradas." />
                ) : (
                    <Table>
                        <TableHeader>
                            <TableRow><Th>Fecha</Th><Th>Proveedor</Th><Th>Ítems</Th><Th>Método</Th><Th>Estado</Th><Th className="text-right">Total</Th></TableRow>
                        </TableHeader>
                        <TableBody>
                            {compras.map((c) => (
                                <TableRow key={c._id}>
                                    <Td>{new Date(c.createdAt).toLocaleDateString('es-AR')}</Td>
                                    <Td>{c.supplierName || '—'}</Td>
                                    <Td>{c.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</Td>
                                    <Td>{c.paymentMethod}</Td>
                                    <Td>
                                        {c.status === 'en_revision' ? (
                                            <div className="flex flex-col items-start gap-1">
                                                <Badge variant="warning">En revisión</Badge>
                                                <span className="text-xs text-muted-foreground">{c.review?.reason}</span>
                                                <Button variant="outline" size="sm" disabled={ocupado} onClick={() => confirmar(c)}>Confirmar</Button>
                                            </div>
                                        ) : <Badge variant="success">Confirmada</Badge>}
                                    </Td>
                                    <Td className="text-right"><strong>{fmt(c.total)}</strong></Td>
                                </TableRow>
                            ))}
                        </TableBody>
                    </Table>
                )}
            </Card>
        </div>
    );
};
