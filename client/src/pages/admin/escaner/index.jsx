import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Barcode } from 'lucide-react';
import { fmt } from '../../../lib/format';
import { useArticulos } from '../../../hooks/useArticulos';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { buscarPorCodigo, normalizarCodigo } from '../../../lib/barcode';
import { createArticulo, updateArticulo, createCompra, sumarStock } from '../../../api';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Label } from '../../../components/ui/Label';
import { Card } from '../../../components/ui/Card';

// Ingreso de mercadería con lector de código de barras.
//
// Flujo: se escanea un producto →
//   - si ya existe: se suman unidades al stock de la sucursal (y opcionalmente
//     se actualiza el precio de venta);
//   - si no existe: se da de alta en el momento (con nombre/foto sugeridos por
//     OpenFoodFacts) y se carga su stock inicial.
// Escanear varias veces el MISMO producto suma 1 a la cantidad (sirve para
// pasar cada unidad por el lector).
//
// Stock: el costo unitario es obligatorio para sumar unidades (lo exige el
// server, así todo el stock tiene costo). Si se registra como COMPRA, además
// descuenta la plata en contabilidad; si no, solo suma stock y actualiza el
// costo promedio. En ambos casos la suma es segura aunque la caja esté
// vendiendo al mismo tiempo.

const METODOS = [
    { id: 'efectivo', label: 'Efectivo' },
    { id: 'transferencia', label: 'Transferencia' },
    { id: 'mercadopago', label: 'Mercado Pago' },
    { id: 'tarjeta', label: 'Tarjeta' }
];

const FORM_VACIO = {
    code: '', name: '', category: '', imageUrl: '',
    precio: '', cantidad: '1', costo: '', compra: true, pago: 'efectivo', lote: '', vencimiento: ''
};

const selectClass = 'h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-foreground/40';

export function EscanerPage() {
    const [branchId, setBranchId] = useState('');
    const { articulos, sucursales, categorias, loading, refresh } = useArticulos(branchId);

    const [codigoInput, setCodigoInput] = useState('');
    const [actual, setActual] = useState(null);   // { tipo: 'existente' | 'nuevo', codigo, articulo? }
    const [form, setForm] = useState(FORM_VACIO);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState(null);
    const [buscandoOFF, setBuscandoOFF] = useState(false);
    const [historial, setHistorial] = useState([]);

    const inputRef = useRef(null);
    const guardandoRef = useRef(false);
    const codigoActualRef = useRef(null);

    // Por defecto, la primera sucursal.
    useEffect(() => {
        if (!branchId && sucursales.length > 0) setBranchId(sucursales[0]._id);
    }, [sucursales, branchId]);

    const enfocarLector = () => setTimeout(() => inputRef.current?.focus(), 0);
    useEffect(() => { enfocarLector(); }, []);

    const categoriasActivas = useMemo(
        () => (categorias || []).filter((c) => c.active !== false),
        [categorias]
    );

    const set = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }));

    // Sugerencias de OpenFoodFacts para productos nuevos. Si mientras tanto se
    // escaneó otro código, la respuesta vieja se descarta.
    const buscarEnOFF = useCallback(async (codigo) => {
        const digitos = codigo.replace(/\D/g, '');
        if (digitos.length < 8) return;
        setBuscandoOFF(true);
        try {
            const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${digitos}.json`);
            const data = await res.json();
            if (codigoActualRef.current !== codigo) return;
            if (data.status === 1 && data.product) {
                const p = data.product;
                setForm((prev) => ({
                    ...prev,
                    name: prev.name || p.product_name_es || p.product_name || '',
                    imageUrl: prev.imageUrl || p.image_url || p.image_front_url || ''
                }));
            }
        } catch (err) {
            console.error('Error consultando OpenFoodFacts:', err);
        } finally {
            if (codigoActualRef.current === codigo) setBuscandoOFF(false);
        }
    }, []);

    const procesarCodigo = (raw) => {
        const codigo = normalizarCodigo(raw);
        setCodigoInput('');
        if (!codigo || guardandoRef.current) return;
        setError(null);

        // Mismo producto otra vez → una unidad más.
        if (actual && actual.codigo === codigo) {
            setForm((f) => ({ ...f, cantidad: String((parseInt(f.cantidad, 10) || 0) + 1) }));
            enfocarLector();
            return;
        }

        codigoActualRef.current = codigo;
        setBuscandoOFF(false);
        const art = buscarPorCodigo(articulos, codigo);
        if (art) {
            setActual({ tipo: 'existente', codigo, articulo: art });
            setForm({ ...FORM_VACIO, precio: String(art.salePrice ?? '') });
        } else {
            setActual({ tipo: 'nuevo', codigo });
            setForm({ ...FORM_VACIO, code: codigo });
            buscarEnOFF(codigo);
        }
        enfocarLector();
    };

    useBarcodeScanner(procesarCodigo, { enabled: !loading });

    const cancelar = () => {
        codigoActualRef.current = null;
        setActual(null);
        setForm(FORM_VACIO);
        setError(null);
        enfocarLector();
    };

    const categoriaDelProducto = actual?.tipo === 'existente' ? actual.articulo.category : form.category;
    const requiereVencimiento = !!categoriasActivas.find((c) => c.name === categoriaDelProducto)?.requiereVencimiento;
    const sumaUnidades = Number(form.cantidad) > 0;
    const registraCompra = sumaUnidades && form.compra;

    const guardar = async (e) => {
        e?.preventDefault();
        if (!actual || guardandoRef.current) return;
        setError(null);

        if (!branchId) return setError('Elegí la sucursal donde entra la mercadería');

        const cantidad = Number(form.cantidad || 0);
        const precio = Number(form.precio);
        const costo = Number(form.costo);

        if (!Number.isInteger(cantidad) || cantidad < 0) return setError('La cantidad tiene que ser un número entero');
        if (form.precio === '' || !Number.isFinite(precio) || precio < 0) return setError('Poné un precio de venta válido');
        if (cantidad > 0 && form.costo === '') return setError('Poné el costo unitario de lo que ingresa');
        if (!Number.isFinite(costo) || costo < 0) return setError('El costo unitario no es válido');
        if (actual.tipo === 'nuevo' && !form.name.trim()) return setError('Falta el nombre del producto');
        if (actual.tipo === 'existente' && cantidad === 0 && precio === Number(actual.articulo.salePrice)) {
            return setError('No hay nada para guardar: sumá unidades o cambiá el precio');
        }
        if (registraCompra && requiereVencimiento && (!form.lote.trim() || !form.vencimiento)) {
            return setError('Esta categoría pide lote y fecha de vencimiento');
        }

        guardandoRef.current = true;
        setGuardando(true);
        let articulo = actual.articulo;
        let creado = false;
        try {
            if (actual.tipo === 'nuevo') {
                const { data } = await createArticulo({
                    code: form.code.trim() || actual.codigo,
                    barcode: actual.codigo,
                    name: form.name.trim(),
                    category: form.category,
                    salePrice: precio,
                    imageUrl: form.imageUrl || undefined
                });
                articulo = data.data;
                creado = true;
            } else if (precio !== Number(articulo.salePrice)) {
                // Se mandan todos los campos: el servidor borra los que no lleguen
                // (por ejemplo, el código de barras).
                await updateArticulo(articulo._id, {
                    code: articulo.code,
                    barcode: articulo.barcode,
                    name: articulo.name,
                    description: articulo.description,
                    category: articulo.category,
                    unit: articulo.unit,
                    imageUrl: articulo.imageUrl,
                    salePrice: precio
                });
            }

            if (cantidad > 0) {
                if (registraCompra) {
                    const item = { articleId: articulo._id, quantity: cantidad, unitCost: costo };
                    if (form.lote.trim()) item.lote = form.lote.trim();
                    if (form.vencimiento) item.fechaVencimiento = form.vencimiento;
                    await createCompra({
                        branchId,
                        supplierName: 'Ingreso por escáner',
                        paymentMethod: form.pago,
                        items: [item]
                    });
                } else {
                    await sumarStock(articulo._id, branchId, cantidad, costo);
                }
            }

            setHistorial((h) => [{
                id: `${articulo._id}-${Date.now()}`,
                nombre: articulo.name,
                cantidad,
                nuevo: creado,
                compra: registraCompra,
                hora: new Date().toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })
            }, ...h].slice(0, 15));

            codigoActualRef.current = null;
            setActual(null);
            setForm(FORM_VACIO);
            await refresh();
        } catch (err) {
            const msg = err.response?.data?.message || 'No se pudo guardar';
            // Si el producto se creó pero falló el stock, que no se vuelva a crear.
            if (creado) {
                setActual({ tipo: 'existente', codigo: actual.codigo, articulo: { ...articulo, stock: 0 } });
                setError(`El producto se creó, pero no se pudo cargar el stock: ${msg}. Revisá y guardá de nuevo.`);
                refresh();
            } else {
                setError(msg);
            }
        } finally {
            guardandoRef.current = false;
            setGuardando(false);
            enfocarLector();
        }
    };

    const sucursalActual = sucursales.find((s) => s._id === branchId);
    const stockActual = actual?.tipo === 'existente'
        ? (articulos.find((a) => a._id === actual.articulo._id)?.stock ?? actual.articulo.stock ?? 0)
        : 0;

    return (
        <div className="mx-auto flex max-w-3xl flex-col gap-5">
            <div>
                <h2 className="m-0 text-2xl font-semibold text-foreground">Ingreso por escáner</h2>
                <p className="m-0 mt-1 text-sm text-muted-foreground">
                    Pasá los productos por el lector. Si ya existen, se suma stock; si son nuevos, los das de alta en el momento.
                </p>
            </div>

            <Card className="gap-4">
                <div className="grid gap-4 sm:grid-cols-[1fr_2fr]">
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="esc-sucursal">Sucursal</Label>
                        <select
                            id="esc-sucursal"
                            className={selectClass}
                            value={branchId}
                            onChange={(e) => { setBranchId(e.target.value); cancelar(); }}
                        >
                            {sucursales.length === 0 && <option value="">Sin sucursales</option>}
                            {sucursales.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}
                        </select>
                    </div>
                    <div className="flex flex-col gap-1.5">
                        <Label htmlFor="esc-codigo">Código</Label>
                        <form
                            className="flex gap-2"
                            onSubmit={(e) => { e.preventDefault(); procesarCodigo(codigoInput); }}
                        >
                            <div className="relative flex-1">
                                <Barcode className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
                                <Input
                                    id="esc-codigo"
                                    ref={inputRef}
                                    className="pl-9"
                                    autoComplete="off"
                                    placeholder={loading ? 'Cargando catálogo…' : 'Escaneá o escribí el código y Enter'}
                                    value={codigoInput}
                                    onChange={(e) => setCodigoInput(e.target.value)}
                                />
                            </div>
                            <Button type="submit" variant="outline" disabled={!codigoInput.trim()}>Buscar</Button>
                        </form>
                    </div>
                </div>
            </Card>

            {actual && (
                <Card className="gap-4">
                    <form onSubmit={guardar} className="flex flex-col gap-4">
                        <div className="flex items-start gap-4">
                            {(actual.tipo === 'existente' ? actual.articulo.imageUrl : form.imageUrl) && (
                                <img
                                    src={actual.tipo === 'existente' ? actual.articulo.imageUrl : form.imageUrl}
                                    alt=""
                                    referrerPolicy="no-referrer"
                                    className="size-16 shrink-0 rounded-md border object-cover"
                                    onError={(e) => { e.target.style.display = 'none'; }}
                                />
                            )}
                            <div className="min-w-0 flex-1">
                                <span className={`inline-block rounded px-2 py-0.5 text-xs font-semibold ${actual.tipo === 'nuevo' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'}`}>
                                    {actual.tipo === 'nuevo' ? 'Producto nuevo' : 'Ya está en el catálogo'}
                                </span>
                                <h3 className="m-0 mt-1.5 truncate text-lg font-semibold">
                                    {actual.tipo === 'existente' ? actual.articulo.name : (form.name || 'Sin nombre todavía')}
                                </h3>
                                <p className="m-0 font-mono text-xs text-muted-foreground">{actual.codigo}</p>
                                {actual.tipo === 'existente' && (
                                    <p className="m-0 mt-1 text-sm text-muted-foreground">
                                        Stock en {sucursalActual?.name || 'la sucursal'}: <strong className="text-foreground">{stockActual}</strong>
                                    </p>
                                )}
                                {buscandoOFF && <p className="m-0 mt-1 text-xs text-muted-foreground">Buscando datos en OpenFoodFacts…</p>}
                            </div>
                        </div>

                        {actual.tipo === 'nuevo' && (
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="flex flex-col gap-1.5 sm:col-span-2">
                                    <Label htmlFor="esc-nombre">Nombre *</Label>
                                    <Input id="esc-nombre" value={form.name} onChange={set('name')} placeholder="Ej: Coca Cola 500ml" />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <Label htmlFor="esc-code">Código interno</Label>
                                    <Input id="esc-code" value={form.code} onChange={set('code')} />
                                </div>
                                <div className="flex flex-col gap-1.5">
                                    <Label htmlFor="esc-cat">Categoría</Label>
                                    <select id="esc-cat" className={selectClass} value={form.category} onChange={set('category')}>
                                        <option value="">Sin categoría</option>
                                        {categoriasActivas.map((c) => <option key={c._id || c.name} value={c.name}>{c.name}</option>)}
                                    </select>
                                </div>
                            </div>
                        )}

                        <div className="grid gap-3 sm:grid-cols-3">
                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="esc-cant">{actual.tipo === 'nuevo' ? 'Stock inicial' : 'Unidades a sumar'}</Label>
                                <Input id="esc-cant" type="number" min="0" step="1" value={form.cantidad} onChange={set('cantidad')} />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="esc-precio">Precio de venta *</Label>
                                <Input id="esc-precio" type="number" min="0" step="0.01" value={form.precio} onChange={set('precio')} />
                            </div>
                            <div className="flex flex-col gap-1.5">
                                <Label htmlFor="esc-costo">Costo unitario{sumaUnidades ? ' *' : ''}</Label>
                                <Input
                                    id="esc-costo"
                                    type="number" min="0" step="0.01"
                                    placeholder={actual.articulo?.avgCost ? `Último: ${fmt(actual.articulo.avgCost)}` : 'Sin costo'}
                                    value={form.costo}
                                    onChange={set('costo')}
                                />
                            </div>
                        </div>

                        {sumaUnidades && (
                            <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <input
                                    type="checkbox"
                                    checked={form.compra}
                                    onChange={(e) => setForm((f) => ({ ...f, compra: e.target.checked }))}
                                />
                                Registrar como compra
                            </label>
                        )}
                        {registraCompra && (
                            <div className="grid gap-3 rounded-md border border-dashed p-3 sm:grid-cols-3">
                                <p className="m-0 text-xs text-muted-foreground sm:col-span-3">
                                    Se va a registrar como <strong>compra</strong> por {fmt(Number(form.costo || 0) * Number(form.cantidad || 0))} (sale de contabilidad).
                                </p>
                                <div className="flex flex-col gap-1.5">
                                    <Label htmlFor="esc-pago">Pagado con</Label>
                                    <select id="esc-pago" className={selectClass} value={form.pago} onChange={set('pago')}>
                                        {METODOS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                                    </select>
                                </div>
                                {requiereVencimiento && (
                                    <>
                                        <div className="flex flex-col gap-1.5">
                                            <Label htmlFor="esc-lote">Lote *</Label>
                                            <Input id="esc-lote" value={form.lote} onChange={set('lote')} />
                                        </div>
                                        <div className="flex flex-col gap-1.5">
                                            <Label htmlFor="esc-vto">Vencimiento *</Label>
                                            <Input id="esc-vto" type="date" value={form.vencimiento} onChange={set('vencimiento')} />
                                        </div>
                                    </>
                                )}
                            </div>
                        )}
                        {sumaUnidades && !registraCompra && (
                            <p className="m-0 text-xs text-muted-foreground">
                                Solo se suma al stock con ese costo, no se registra el gasto en contabilidad.
                            </p>
                        )}

                        {error && <p className="m-0 text-sm font-medium text-destructive">{error}</p>}

                        <div className="flex flex-wrap items-center gap-2">
                            <Button type="submit" disabled={guardando}>
                                {guardando ? 'Guardando…' : actual.tipo === 'nuevo' ? 'Crear y cargar stock' : 'Guardar'}
                            </Button>
                            <Button type="button" variant="outline" onClick={cancelar} disabled={guardando}>Cancelar</Button>
                            <span className="text-xs text-muted-foreground">Escanear el mismo producto otra vez suma 1 unidad.</span>
                        </div>
                    </form>
                </Card>
            )}

            {!actual && error && <p className="m-0 text-sm font-medium text-destructive">{error}</p>}

            {historial.length > 0 && (
                <Card className="gap-2">
                    <h3 className="m-0 text-sm font-semibold text-muted-foreground">Ingresos de esta sesión</h3>
                    <ul className="m-0 flex list-none flex-col gap-1 p-0">
                        {historial.map((h) => (
                            <li key={h.id} className="flex items-center justify-between gap-3 border-b py-1.5 text-sm last:border-b-0">
                                <span className="truncate">
                                    {h.nuevo && <span className="mr-1.5 rounded bg-amber-100 px-1.5 text-xs text-amber-800">nuevo</span>}
                                    {h.nombre}
                                </span>
                                <span className="shrink-0 text-muted-foreground">
                                    {h.cantidad > 0 ? `+${h.cantidad} u.` : 'precio actualizado'}{h.compra ? ' · compra' : ''} · {h.hora}
                                </span>
                            </li>
                        ))}
                    </ul>
                </Card>
            )}
        </div>
    );
}
