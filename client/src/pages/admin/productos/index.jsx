import { useState, useMemo } from 'react';
import { Search, Tags, Plus, ChevronLeft, ChevronRight } from 'lucide-react';
import { fmt } from '../../../lib/format';
import { useArticulos } from '../../../hooks/useArticulos';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Badge } from '../../../components/ui/Badge';
import { Card } from '../../../components/ui/Card';
import { Table, TableHeader, TableBody, TableRow, Th, Td } from '../../../components/ui/Table';
import { EmptyState } from '../../../components/ui/EmptyState';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../../components/ui/Select';
import { CategoriasModal } from './components/CategoriasModal';
import { ProductoModal } from './components/ProductoModal';

const TODAS_CATS = '__todas__';
const SIN_CATEGORIA = '__sin_categoria__';
const ITEMS_PER_PAGE = 10;

export const ProductosPage = () => {
    const [branchId, setBranchId] = useState('');
    const { articulos, sucursales, categorias: categoriasData, loading, error, refresh, crear, editar, darDeBaja, actualizarStock, actualizarMinimo, crearCategoria, editarCategoria, toggleCategoria } = useArticulos(branchId);

    const [form, setForm] = useState({ code: '', barcode: '', name: '', category: '', salePrice: '', imageUrl: '' });
    const [editando, setEditando] = useState(null);
    const [buscandoOFF, setBuscandoOFF] = useState(false);
    const [editingStock, setEditingStock] = useState({});
    const [editingMin, setEditingMin] = useState({});
    const [soloBajo, setSoloBajo] = useState(false);
    const [showCatModal, setShowCatModal] = useState(false);
    const [showProdModal, setShowProdModal] = useState(false);
    const [filtroCategoria, setFiltroCategoria] = useState('');
    const [busqueda, setBusqueda] = useState('');
    const [paginaActual, setPaginaActual] = useState(1);

    // Categorías activas para los selects (alta/edición de artículos)
    const categoriasActivas = useMemo(() => {
        return (categoriasData || []).filter((c) => c.active !== false).map((c) => c.name).sort((a, b) => a.localeCompare(b, 'es'));
    }, [categoriasData]);

    // Todas las categorías con nombre (para filtros del listado, incluye inactivas)
    const categorias = useMemo(() => {
        const set = new Set();
        articulos.forEach((a) => { if (a.category) set.add(a.category); });
        // Agregar también las de categoriasData para que aparezcan en el filtro
        (categoriasData || []).forEach((c) => set.add(c.name));
        return [...set].sort((a, b) => a.localeCompare(b, 'es'));
    }, [articulos, categoriasData]);

    // lowStock solo viene con una sucursal elegida y en los planes pagos.
    const hayAvisos = articulos.some((a) => 'lowStock' in a);
    const cantidadBajo = articulos.filter((a) => a.lowStock).length;

    const articulosFiltrados = useMemo(() => {
        let list = articulos;
        if (soloBajo && hayAvisos) list = list.filter((a) => a.lowStock);
        if (filtroCategoria) list = list.filter((a) => a.category === filtroCategoria);
        if (busqueda.trim()) {
            const q = busqueda.toLowerCase();
            list = list.filter((a) =>
                a.name?.toLowerCase().includes(q) || a.code?.toLowerCase().includes(q) || a.barcode?.toLowerCase().includes(q)
            );
        }
        return list;
    }, [articulos, filtroCategoria, busqueda, soloBajo, hayAvisos]);

    const totalPaginas = Math.ceil(articulosFiltrados.length / ITEMS_PER_PAGE) || 1;
    const inicio = (paginaActual - 1) * ITEMS_PER_PAGE;
    const articulosPaginados = articulosFiltrados.slice(inicio, inicio + ITEMS_PER_PAGE);

    const obtenerPaginas = () => {
        if (totalPaginas <= 5) {
            return Array.from({ length: totalPaginas }, (_, i) => i + 1);
        }
        const start = Math.max(1, Math.min(paginaActual - 2, totalPaginas - 4));
        return Array.from({ length: 5 }, (_, i) => start + i);
    };

    const handleBusqueda = (val) => {
        setBusqueda(val);
        setPaginaActual(1);
    };

    const handleFiltroCategoria = (val) => {
        setFiltroCategoria(val === TODAS_CATS ? '' : val);
        setPaginaActual(1);
    };

    const handleBranchChange = (val) => {
        setBranchId(val === TODAS_CATS ? '' : val);
        setEditingStock({});
        setEditingMin({});
        setPaginaActual(1);
    };

    const buscarEnOFF = async (barcode) => {
        if (!barcode || barcode.length < 8) return;
        setBuscandoOFF(true);
        try {
            const res = await fetch(`https://world.openfoodfacts.org/api/v0/product/${barcode}.json`);
            const data = await res.json();
            if (data.status === 1 && data.product) {
                const p = data.product;
                setForm((prev) => ({
                    ...prev,
                    name: prev.name || p.product_name_es || p.product_name || '',
                    category: prev.category || (p.categories ? p.categories.split(',')[0].trim() : ''),
                    imageUrl: prev.imageUrl || p.image_url || p.image_front_url || ''
                }));
            }
        } catch (err) { console.error('Error fetching from OFF:', err); }
        finally { setBuscandoOFF(false); }
    };

    const abrirNuevo = () => {
        setEditando(null);
        setForm({ code: '', barcode: '', name: '', category: '', salePrice: '', imageUrl: '' });
        setShowProdModal(true);
    };

    const abrirEdicion = (a) => {
        setEditando(a._id);
        setForm({
            code: a.code,
            barcode: a.barcode || '',
            name: a.name,
            category: a.category || '',
            salePrice: a.salePrice,
            imageUrl: imgUrl(a)
        });
        setShowProdModal(true);
    };

    const cerrarProdModal = () => {
        setShowProdModal(false);
        setEditando(null);
        setForm({ code: '', barcode: '', name: '', category: '', salePrice: '', imageUrl: '' });
    };

    const guardar = async (e) => {
        e.preventDefault();
        try {
            const payload = { ...form, salePrice: Number(form.salePrice) };
            if (editando) await editar(editando, payload);
            else await crear(payload);
            cerrarProdModal();
        } catch (err) { alert(err.response?.data?.message || 'Error al guardar el artículo'); }
    };

    const confirmarBaja = async (a) => {
        if (!window.confirm(`¿Dar de baja "${a.name}"?`)) return;
        await darDeBaja(a._id);
    };

    const guardarStock = async (articleId) => {
        const qty = editingStock[articleId];
        if (qty === undefined || qty === '') return;
        try {
            await actualizarStock(articleId, Number(qty));
            setEditingStock((prev) => { const n = { ...prev }; delete n[articleId]; return n; });
        } catch (err) { alert(err.response?.data?.message || 'Error al actualizar stock'); }
    };

    const guardarMinimo = async (articleId) => {
        const min = editingMin[articleId];
        if (min === undefined) return;
        try {
            await actualizarMinimo(articleId, min === '' ? '' : Number(min));
            setEditingMin((prev) => { const n = { ...prev }; delete n[articleId]; return n; });
        } catch (err) { alert(err.response?.data?.message || 'Error al guardar el stock mínimo'); }
    };

    const imgUrl = (a) => a.imageUrl || a.image_url || a.image || '';

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <h2 className="m-0 text-2xl font-semibold text-foreground">Productos</h2>
                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="flex min-w-[180px] items-center gap-1.5 rounded-md border border-input bg-card px-3 py-2 text-muted-foreground focus-within:border-primary focus-within:text-foreground">
                        <Search size={15} />
                        <input
                            placeholder="Buscar producto…"
                            value={busqueda}
                            onChange={(e) => handleBusqueda(e.target.value)}
                            className="w-full border-none bg-transparent text-sm text-foreground outline-none"
                        />
                    </div>
                    <Select value={filtroCategoria || TODAS_CATS} onValueChange={handleFiltroCategoria}>
                        <SelectTrigger><SelectValue placeholder="Todas las categorías" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value={TODAS_CATS}>Todas las categorías</SelectItem>
                            {categorias.map((c) => <SelectItem key={c} value={c}>{c}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    <Select value={branchId || TODAS_CATS} onValueChange={handleBranchChange}>
                        <SelectTrigger><SelectValue placeholder="Stock de… (local)" /></SelectTrigger>
                        <SelectContent>
                            <SelectItem value={TODAS_CATS}>Stock de… (local)</SelectItem>
                            {sucursales.map((b) => <SelectItem key={b._id} value={b._id}>{b.name}</SelectItem>)}
                        </SelectContent>
                    </Select>
                    {hayAvisos && (
                        <Button
                            type="button"
                            variant={soloBajo ? 'default' : 'outline'}
                            aria-pressed={soloBajo}
                            onClick={() => { setSoloBajo(!soloBajo); setPaginaActual(1); }}
                        >
                            Bajo stock ({cantidadBajo})
                        </Button>
                    )}
                    <Button type="button" variant="outline" onClick={() => setShowCatModal(true)}>
                        <Tags size={16} />
                        Categorías
                    </Button>
                    <Button type="button" onClick={abrirNuevo}>
                        <Plus size={16} />
                        Agregar
                    </Button>
                </div>
            </div>

            <Card className="overflow-hidden p-0">
                {articulosFiltrados.length === 0 ? (
                    <EmptyState message={articulos.length === 0 ? 'Catálogo vacío.' : 'Sin resultados para el filtro.'} />
                ) : (
                    <>
                        <Table compact>
                            <TableHeader>
                                <TableRow>
                                    <Th>Nombre</Th><Th>Categoría</Th>
                                    <Th className="text-right">Precio</Th>
                                    <Th>Código</Th><Th>Barras</Th>
                                    {branchId && <Th className="text-right">Stock</Th>}
                                    {branchId && <Th className="text-right">Mínimo</Th>}
                                    {branchId && <Th className="text-right">Costo prom.</Th>}
                                    <Th className="text-right">Acciones</Th>
                                </TableRow>
                            </TableHeader>
                            <TableBody>
                                {articulosPaginados.map((a) => (
                                    <TableRow key={a._id}>
                                        <Td>
                                            <strong>{a.name}</strong>
                                            {a.lowStock && <Badge variant="warning" className="ml-2">Bajo stock</Badge>}
                                        </Td>
                                        <Td>
                                            {a.category
                                                ? <span className="inline-block rounded-full bg-primary/10 px-2 py-0.5 text-sm font-semibold whitespace-nowrap text-primary">{a.category}</span>
                                                : <span className="text-muted-foreground">—</span>}
                                        </Td>
                                        <Td className="text-right">{fmt(a.salePrice)}</Td>
                                        <Td className="font-mono text-sm">{a.code}</Td>
                                        <Td className="font-mono text-sm">{a.barcode || '—'}</Td>
                                        {branchId && (
                                            <Td className="text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <Input
                                                        type="number" min="0" className="h-7 w-16 px-1.5 text-right"
                                                        value={editingStock[a._id] !== undefined ? editingStock[a._id] : (a.stock ?? '')}
                                                        onChange={(e) => setEditingStock((prev) => ({ ...prev, [a._id]: e.target.value }))}
                                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); guardarStock(a._id); } }}
                                                    />
                                                    {editingStock[a._id] !== undefined && String(editingStock[a._id]) !== String(a.stock) && (
                                                        <Button variant="outline" size="sm" onClick={() => guardarStock(a._id)} title="Guardar stock">✓</Button>
                                                    )}
                                                </div>
                                            </Td>
                                        )}
                                        {branchId && (
                                            <Td className="text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <Input
                                                        type="number" min="0" className="h-7 w-16 px-1.5 text-right" placeholder="—"
                                                        aria-label={`Stock mínimo de ${a.name}`}
                                                        value={editingMin[a._id] ?? a.minStock ?? ''}
                                                        onChange={(e) => setEditingMin((prev) => ({ ...prev, [a._id]: e.target.value }))}
                                                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); guardarMinimo(a._id); } }}
                                                    />
                                                    {editingMin[a._id] !== undefined && editingMin[a._id] !== String(a.minStock ?? '') && (
                                                        <Button variant="outline" size="sm" onClick={() => guardarMinimo(a._id)} title="Guardar mínimo">✓</Button>
                                                    )}
                                                </div>
                                            </Td>
                                        )}
                                        {branchId && (
                                            <Td className="text-right">
                                                {fmt(a.avgCost)}
                                                {a.pendingCostQty > 0 && <div className="text-xs text-muted-foreground">{a.pendingCostQty} u. sin costo</div>}
                                            </Td>
                                        )}
                                        <Td className="text-right whitespace-nowrap">
                                            <div className="flex justify-end gap-1.5">
                                                <Button
                                                    variant="outline"
                                                    size="sm"
                                                    onClick={() => abrirEdicion(a)}
                                                >
                                                    Editar
                                                </Button>
                                                <Button variant="destructive" size="sm" onClick={() => confirmarBaja(a)}>Baja</Button>
                                            </div>
                                        </Td>
                                    </TableRow>
                                ))}
                            </TableBody>
                        </Table>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2 text-xs text-muted-foreground">
                            <span>
                                Mostrando {articulosFiltrados.length > 0 ? inicio + 1 : 0} a {Math.min(inicio + ITEMS_PER_PAGE, articulosFiltrados.length)} de {articulosFiltrados.length} productos
                            </span>

                            {totalPaginas > 1 && (
                                <div className="flex items-center gap-1">
                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={paginaActual === 1}
                                        onClick={() => setPaginaActual((prev) => Math.max(prev - 1, 1))}
                                        className="h-7 px-2 text-xs"
                                        title="Página anterior"
                                    >
                                        <ChevronLeft size={14} />
                                    </Button>

                                    {obtenerPaginas().map((num) => (
                                        <Button
                                            key={num}
                                            variant={paginaActual === num ? 'default' : 'outline'}
                                            size="sm"
                                            onClick={() => setPaginaActual(num)}
                                            className="h-7 w-7 p-0 text-xs"
                                        >
                                            {num}
                                        </Button>
                                    ))}

                                    <Button
                                        variant="outline"
                                        size="sm"
                                        disabled={paginaActual >= totalPaginas}
                                        onClick={() => setPaginaActual((prev) => Math.min(prev + 1, totalPaginas))}
                                        className="h-7 px-2 text-xs"
                                        title="Página siguiente"
                                    >
                                        <ChevronRight size={14} />
                                    </Button>
                                </div>
                            )}
                        </div>
                    </>
                )}
            </Card>

            <ProductoModal
                open={showProdModal}
                onClose={cerrarProdModal}
                form={form}
                setForm={setForm}
                editando={editando}
                guardar={guardar}
                buscandoOFF={buscandoOFF}
                buscarEnOFF={buscarEnOFF}
                categoriasActivas={categoriasActivas}
                SIN_CATEGORIA={SIN_CATEGORIA}
            />

            {showCatModal && (
                <CategoriasModal
                    articulos={articulos}
                    categorias={categoriasData || []}
                    onClose={() => setShowCatModal(false)}
                    onCategoryRenamed={(oldName, newName) => {
                        // Los artículos guardan la categoría por id: alcanza con renombrarla.
                        const cat = categoriasData.find((c) => c.name === oldName);
                        editarCategoria(cat._id, { name: newName })
                            .then(() => setFiltroCategoria((f) => (f === oldName ? newName : f)))
                            .catch((err) => alert(err.response?.data?.message || 'Error al renombrar la categoría'));
                    }}
                    onToggleActive={async (catId, active) => {
                        await toggleCategoria(catId, active);
                    }}
                    onCreateCategory={crearCategoria}
                />
            )}
        </div>
    );
};
