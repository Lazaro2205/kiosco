import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useOperatorStore } from '../../../store/operatorStore';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { buscarPorCodigo } from '../../../lib/barcode';
import {
    getPosArticulos, getPosCaja, getPosVentas, getPosSuppliers,
    getPosUltimoCierre, getPosVentasRecientes,
    abrirCaja, cerrarCaja, registrarVenta, createPosNote, MODULOS_PANEL
} from '../../../api';
import { fmt } from '../../../lib/format';
import { Button } from '../../../components/ui/Button';
import { ModalMonto } from './components/ModalMonto';
import { ModalIngresoRapido } from './components/ModalIngresoRapido';
import '../../../styles/pos.css';

const METODOS = [
    { id: 'efectivo', label: 'Efectivo' },
    { id: 'transferencia', label: 'Transferencia' },
    { id: 'mercadopago', label: 'Mercado Pago' },
    { id: 'tarjeta', label: 'Tarjeta' }
];

export default function CajaPage() {
    const navigate = useNavigate();
    const { operator, logout } = useOperatorStore();
    const branchId = operator?.branchId || operator?.branch?.id;

    const [articulos, setArticulos] = useState([]);
    const [caja, setCaja] = useState(null);
    const [ventasTurno, setVentasTurno] = useState([]);
    const [busqueda, setBusqueda] = useState('');
    const [carrito, setCarrito] = useState([]);
    const [modal, setModal] = useState(null);           // 'abrir' | 'cerrar' | 'cobrar' | null
    const [ultimaVenta, setUltimaVenta] = useState(null);
    const [ocupado, setOcupado] = useState(false);
    const [ultimoCierre, setUltimoCierre] = useState(null);
    const [historialVentas, setHistorialVentas] = useState([]);
    const [showHistorial, setShowHistorial] = useState(false);
    const [ventaSeleccionada, setVentaSeleccionada] = useState(null);
    const [showNotas, setShowNotas] = useState(false);
    const [proveedores, setProveedores] = useState([]);
    const [noteForm, setNoteForm] = useState({
        type: 'reporte',
        title: '',
        description: '',
        supplierId: '',
        paymentMethod: 'efectivo',
        items: []
    });
    const [noteItems, setNoteItems] = useState([]);
    const [noteTemp, setNoteTemp] = useState({ articleId: '', quantity: '', unitCost: '' });
    const [noteBusy, setNoteBusy] = useState(false);
    const [aviso, setAviso] = useState(null);           // { tipo: 'ok' | 'error', texto }
    const [errorCobro, setErrorCobro] = useState(null);
    const [ingreso, setIngreso] = useState(null);       // ingreso rápido: { articleId } | null
    const puedeIngresar = !!operator?.permissions?.includes('stock_ingreso_rapido');

    // Refs con el valor "al instante" del carrito y del catálogo: los escaneos
    // pueden llegar más rápido de lo que React vuelve a dibujar la pantalla.
    const carritoRef = useRef([]);
    const articulosRef = useRef([]);
    const cobrandoRef = useRef(false);   // traba contra doble cobro (doble clic / doble Enter)
    const buscadorRef = useRef(null);
    const avisoTimer = useRef(null);

    const setCarritoSync = useCallback((next) => {
        carritoRef.current = next;
        setCarrito(next);
    }, []);

    const mostrarAviso = useCallback((tipo, texto) => {
        clearTimeout(avisoTimer.current);
        setAviso({ tipo, texto });
        avisoTimer.current = setTimeout(() => setAviso(null), tipo === 'error' ? 4000 : 2000);
    }, []);
    useEffect(() => () => clearTimeout(avisoTimer.current), []);

    const enfocarBuscador = () => setTimeout(() => buscadorRef.current?.focus(), 0);

    // Con el catálogo recién traído del servidor, corrige el carrito: precios
    // actualizados, cantidades que ya no alcanzan y productos sin stock (por
    // ejemplo, porque se vendieron en otra caja o el dueño cambió algo).
    const reconciliarCarrito = useCallback((arts) => {
        const porId = new Map(arts.map((a) => [a._id, a]));
        const cambios = [];
        const next = [];
        for (const item of carritoRef.current) {
            const art = porId.get(item.articleId);
            if (!art || art.stock <= 0) {
                cambios.push(`${item.name} se quitó (sin stock)`);
                continue;
            }
            const quantity = Math.min(item.quantity, art.stock);
            if (quantity < item.quantity) cambios.push(`${item.name}: quedan ${art.stock}`);
            next.push({ ...item, quantity, stock: art.stock, unitPrice: art.salePrice });
        }
        const igual = next.length === carritoRef.current.length && next.every((n, i) => {
            const v = carritoRef.current[i];
            return n.quantity === v.quantity && n.stock === v.stock && n.unitPrice === v.unitPrice;
        });
        if (!igual) setCarritoSync(next);
        if (cambios.length > 0) mostrarAviso('error', cambios.join(' · '));
    }, [setCarritoSync, mostrarAviso]);

    const recargarArticulos = useCallback(async () => {
        try {
            const res = await getPosArticulos();
            const arts = res.data.data;
            articulosRef.current = arts;
            setArticulos(arts);
            reconciliarCarrito(arts);
            return arts;
        } catch (e) {
            console.error(e);
            return articulosRef.current;
        }
    }, [reconciliarCarrito]);

    const cargar = useCallback(async () => {
        try {
            const [arts, cajaRes, ventas, provs] = await Promise.all([
                getPosArticulos(),
                getPosCaja(),
                getPosVentas(),
                getPosSuppliers()
            ]);
            articulosRef.current = arts.data.data;
            setArticulos(arts.data.data);
            reconciliarCarrito(arts.data.data);
            setCaja(cajaRes.data.data);
            setVentasTurno(ventas.data.data);
            setProveedores(provs.data.data);
        } catch (e) { console.error(e); }
    }, [reconciliarCarrito]);

    const cargarUltimoCierre = useCallback(async () => {
        try {
            if (!branchId) return;
            const res = await getPosUltimoCierre(branchId);
            setUltimoCierre(res.data.data);
        } catch (e) { console.error('Error al cargar último cierre:', e); }
    }, [branchId]);

    const cargarHistorialVentas = useCallback(async () => {
        try {
            if (!branchId) return;
            const res = await getPosVentasRecientes(branchId);
            setHistorialVentas(res.data.data);
            setShowHistorial(true);
        } catch (e) { console.error('Error al cargar historial:', e); }
    }, [branchId]);

    const imprimirTicket = (venta) => {
        const contenido = `
            <html>
                <head>
                    <title>Ticket ${venta.number}</title>
                    <style>
                        body { font-family: Arial, sans-serif; padding: 20px; color: #111827; }
                        h2 { margin-bottom: 10px; }
                        .item { display: flex; justify-content: space-between; margin: 6px 0; }
                        .total { margin-top: 12px; padding-top: 8px; border-top: 1px dashed #94a3b8; display: flex; justify-content: space-between; font-weight: 700; }
                    </style>
                </head>
                <body>
                    <h2>FitoShop - Ticket #${venta.number}</h2>
                    <div>${new Date(venta.createdAt).toLocaleString('es-AR')}</div>
                    <div>Pago: ${venta.paymentMethod}</div>
                    ${venta.items.map((item) => `<div class="item"><span>${item.quantity}× ${item.name}</span><span>${fmt(item.unitPrice * item.quantity)}</span></div>`).join('')}
                    <div class="total"><span>Total</span><span>${fmt(venta.total)}</span></div>
                </body>
            </html>
        `;

        const printWindow = window.open('', '_blank', 'width=420,height=600');
        if (!printWindow) {
            alert('Tu navegador bloqueó la ventana de impresión. Permití pop-ups para imprimir el ticket.');
            return;
        }
        printWindow.document.write(contenido);
        printWindow.document.close();
        printWindow.focus();
        printWindow.print();
    };

    useEffect(() => { cargar(); }, [cargar]);

    // Suma una unidad al carrito. Devuelve true si se pudo.
    const agregar = (art) => {
        if (!art) return false;
        if (art.stock <= 0) {
            mostrarAviso('error', `${art.name}: sin stock`);
            return false;
        }
        const actual = carritoRef.current;
        const item = actual.find((i) => i.articleId === art._id);
        if (item && item.quantity >= art.stock) {
            mostrarAviso('error', `${art.name}: no hay más stock (máximo ${art.stock})`);
            return false;
        }
        const next = item
            ? actual.map((i) => i.articleId === art._id ? { ...i, quantity: i.quantity + 1, stock: art.stock } : i)
            : [...actual, { articleId: art._id, name: art.name, unitPrice: art.salePrice, quantity: 1, stock: art.stock, imageUrl: art.imageUrl || art.image_url || art.image }];
        setCarritoSync(next);
        return true;
    };
    const cambiarCantidad = (articleId, delta) => {
        const next = carritoRef.current
            .map((i) => {
                if (i.articleId !== articleId) return i;
                const quantity = Math.min(i.quantity + delta, i.stock);
                return { ...i, quantity };
            })
            .filter((i) => i.quantity > 0);
        setCarritoSync(next);
    };
    const quitar = (articleId) => setCarritoSync(carritoRef.current.filter((i) => i.articleId !== articleId));
    const total = useMemo(() => carrito.reduce((a, i) => a + i.unitPrice * i.quantity, 0), [carrito]);

    // ¿Hay alguna ventana abierta encima de la caja?
    const hayVentana = !!(modal || ingreso || showNotas || showHistorial || ventaSeleccionada);

    // Agrega por código (lector o Enter en el buscador). Si el producto no
    // aparece o parece no tener stock, primero vuelve a pedir el catálogo: puede
    // que el dueño lo haya cargado o le haya sumado stock hace un momento.
    const agregarPorCodigo = async (codigo) => {
        let art = buscarPorCodigo(articulosRef.current, codigo);
        const enCarrito = art ? (carritoRef.current.find((i) => i.articleId === art._id)?.quantity || 0) : 0;
        if (!art || art.stock <= enCarrito) {
            const frescos = await recargarArticulos();
            art = buscarPorCodigo(frescos, codigo);
        }
        if (!art) {
            mostrarAviso('error', `El código ${codigo} no está cargado. Pedile al encargado que lo dé de alta.`);
            return false;
        }
        if (art.stock <= 0 && puedeIngresar) {
            mostrarAviso('error', `${art.name}: sin stock`);
            setIngreso({ articleId: art._id });
            return false;
        }
        const ok = agregar(art);
        if (ok) mostrarAviso('ok', `+1 ${art.name}`);
        return ok;
    };

    const handleScan = (codigo) => {
        // Con una ventana abierta (cobro, caja, notas…) el escaneo NO hace nada:
        // así nunca dispara un botón ni cambia el carrito mientras se cobra.
        if (hayVentana || cobrandoRef.current) {
            mostrarAviso('error', 'Cerrá la ventana abierta antes de escanear');
            return;
        }
        // Escanear con el ticket de la venta anterior en pantalla arranca la próxima venta.
        if (ultimaVenta) setUltimaVenta(null);
        setBusqueda('');
        agregarPorCodigo(codigo);
        enfocarBuscador();
    };
    useBarcodeScanner(handleScan);

    // Enter en el buscador (código tipeado a mano): si coincide un código, o
    // queda un solo producto filtrado, se agrega.
    const onBuscadorKeyDown = async (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const texto = busqueda.trim();
        if (!texto) return;
        if (buscarPorCodigo(articulosRef.current, texto)) {
            if (await agregarPorCodigo(texto)) setBusqueda('');
            return;
        }
        if (filtrados.length === 1) {
            if (agregar(filtrados[0])) {
                mostrarAviso('ok', `+1 ${filtrados[0].name}`);
                setBusqueda('');
            }
            return;
        }
        mostrarAviso('error', filtrados.length === 0 ? 'No hay productos con ese texto' : 'Hay varios productos: tocá el que corresponde');
    };

    // Atajos: F2 abre el cobro, Esc cierra la ventana de cobro.
    useEffect(() => {
        const onKey = (e) => {
            if (e.key === 'F2' && !hayVentana && caja && carritoRef.current.length > 0) {
                e.preventDefault();
                setErrorCobro(null);
                setModal('cobrar');
            } else if (e.key === 'Escape' && modal === 'cobrar' && !cobrandoRef.current) {
                setModal(null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [hayVentana, caja, modal]);

    // Al cerrarse cualquier ventana, el cursor vuelve al buscador.
    useEffect(() => {
        if (!hayVentana && !ultimaVenta) enfocarBuscador();
    }, [hayVentana, ultimaVenta]);

    const handleAbrirCaja = async (monto) => {
        setOcupado(true);
        try {
            await abrirCaja(monto);
            setModal(null);
            cargar();
        } catch (e) { alert(e.response?.data?.message || 'Error al abrir la caja'); }
        finally { setOcupado(false); }
    };

    const abrirModalApertura = async () => {
        await cargarUltimoCierre();
        setModal('abrir');
    };

    const handleCerrarCaja = async (contado) => {
        setOcupado(true);
        try {
            const { data } = await cerrarCaja(contado);
            const c = data.data;
            setModal(null);
            setCarritoSync([]);
            alert(`Caja cerrada.\nEsperado: ${fmt(c.expectedAmount)}\nContado: ${fmt(c.closingAmount)}\nDiferencia: ${fmt(c.difference)}`);
            cargar();
        } catch (e) { alert(e.response?.data?.message || 'Error al cerrar la caja'); }
        finally { setOcupado(false); }
    };

    const abrirCobro = () => {
        setErrorCobro(null);
        setModal('cobrar');
    };

    const cobrar = async (paymentMethod) => {
        // La traba es un ref (no el estado "ocupado"): el estado tarda un
        // render en cambiar y dos clics seguidos podían registrar dos ventas.
        if (cobrandoRef.current) return;
        const items = carritoRef.current;
        if (items.length === 0) return;

        cobrandoRef.current = true;
        setOcupado(true);
        setErrorCobro(null);
        try {
            const { data } = await registrarVenta(
                paymentMethod,
                items.map((i) => ({ articleId: i.articleId, quantity: i.quantity }))
            );
            setCarritoSync([]);
            setModal(null);
            setUltimaVenta(data.data);
            cargar();
        } catch (e) {
            const res = e.response?.data;
            if (!e.response) {
                // Sin respuesta del servidor no sabemos si la venta se grabó:
                // NO se reintenta sola, para no cobrar dos veces.
                setErrorCobro('Se cortó la conexión. Revisá en "Historial" si la venta se registró antes de volver a cobrar.');
            } else if (res?.code === 'OUT_OF_STOCK') {
                setErrorCobro(`${res.message}. Se actualizó el carrito: revisalo y volvé a cobrar.`);
                setModal(null);
                recargarArticulos();
                if (res.details?.canQuickEntry) setIngreso({ articleId: res.details.articleId });
            } else if (res?.code === 'NO_OPEN_CASH') {
                setErrorCobro('La caja está cerrada. Abrila para poder vender.');
                cargar();
            } else {
                setErrorCobro(res?.message || 'Error al registrar la venta');
            }
        } finally {
            cobrandoRef.current = false;
            setOcupado(false);
        }
    };

    const filtrados = articulos.filter((a) =>
        a.name.toLowerCase().includes(busqueda.toLowerCase()) ||
        a.code?.toLowerCase().includes(busqueda.toLowerCase()) ||
        a.barcode?.includes(busqueda)
    );

    const totalTurno = ventasTurno.reduce((a, v) => a + v.total, 0);
    const noteTotal = noteItems.reduce((sum, item) => sum + Number(item.quantity || 0) * Number(item.unitCost || 0), 0);

    const addNoteItem = () => {
        const art = articulos.find((a) => a._id === noteTemp.articleId);
        if (!art || !noteTemp.quantity || noteTemp.unitCost === '') return;
        setNoteItems((prev) => [
            ...prev,
            { articleId: art._id, name: art.name, quantity: Number(noteTemp.quantity), unitCost: Number(noteTemp.unitCost) }
        ]);
        setNoteTemp({ articleId: '', quantity: '', unitCost: '' });
    };

    const submitNote = async () => {
        if (!noteForm.title.trim() || !noteForm.description.trim()) {
            alert('Completá título y descripción');
            return;
        }
        if (noteForm.type === 'compra' && noteItems.length === 0) {
            alert('La compra requiere al menos un artículo');
            return;
        }
        if (noteForm.type === 'compra' && !noteForm.supplierId) {
            alert('Seleccioná un proveedor');
            return;
        }
        setNoteBusy(true);
        try {
            await createPosNote({
                ...noteForm,
                supplierId: noteForm.supplierId || undefined,
                items: noteItems,
                title: noteForm.title.trim(),
                description: noteForm.description.trim()
            });
            setShowNotas(false);
            setNoteForm({ type: 'reporte', title: '', description: '', supplierId: '', paymentMethod: 'efectivo', items: [] });
            setNoteItems([]);
            setNoteTemp({ articleId: '', quantity: '', unitCost: '' });
            alert('Nota enviada al administrador');
        } catch (error) {
            alert(error.response?.data?.message || 'No se pudo enviar la nota');
        } finally {
            setNoteBusy(false);
        }
    };

    return (
        <div className="pos-wrapper">
            <header className="pos-header">
                <div className="pos-header-left">
                    <span className="pos-logo">FS</span>
                    <div>
                        <h1>{operator?.orgName || 'FitoShop'}</h1>
                        <span className="pos-sub">{operator?.branch?.name} · {operator?.name}</span>
                    </div>
                    <input
                        ref={buscadorRef}
                        className="pos-search"
                        placeholder="Escaneá o buscá por nombre / código…"
                        autoComplete="off"
                        value={busqueda}
                        onChange={(e) => setBusqueda(e.target.value)}
                        onKeyDown={onBuscadorKeyDown}
                    />
                </div>
                <div className="pos-header-right">
                    <Button variant="outline" onClick={cargarHistorialVentas}>📊 Historial</Button>
                    <Button variant="outline" onClick={() => setShowNotas(true)}>📝 Notas</Button>
                    {puedeIngresar && (
                        <Button variant="outline" onClick={() => setIngreso({ articleId: '' })}>📦 Ingreso rápido</Button>
                    )}
                    {operator?.permissions?.some((p) => MODULOS_PANEL.includes(p)) && (
                        <Button variant="outline" onClick={() => navigate('/panel')}>🔐 Panel</Button>
                    )}
                    <Button variant="outline" onClick={() => caja ? setModal('cerrar') : abrirModalApertura()}>
                        {caja ? 'Cerrar Caja' : 'Abrir Caja'}
                    </Button>
                    <div className={`pos-caja-chip ${caja ? 'abierta' : ''}`}>
                        <span>{caja ? 'Caja abierta' : 'Caja cerrada'}</span>
                        <strong>{fmt(totalTurno)}</strong>
                    </div>
                    <Button variant="outline" onClick={() => { logout(); navigate('/login'); }}>Salir</Button>
                </div>
            </header>

            <main className="pos-main">
                <section className="pos-products">
                    {filtrados.map((a) => (
                        <button
                            key={a._id}
                            className="pos-card"
                            disabled={a.stock <= 0 && !puedeIngresar}
                            onClick={() => a.stock <= 0 ? setIngreso({ articleId: a._id }) : agregar(a)}
                        >
                            {(a.imageUrl || a.image_url || a.image) && (a.imageUrl || a.image_url || a.image).trim() && (
                                <img src={a.imageUrl || a.image_url || a.image} alt={a.name} className="pos-card-img" referrerPolicy="no-referrer" onError={(e) => { e.target.style.display = 'none'; }} />
                            )}
                            <div className="pos-card-content">
                                {a.code && <span className="pos-card-code">#{a.code}</span>}
                                <span className="pos-card-name">{a.name}</span>
                                <span className="pos-card-price">{fmt(a.salePrice)}</span>
                                <span className={`pos-card-stock ${a.stock <= 0 ? 'agotado' : ''}`}>
                                    {a.stock <= 0
                                        ? `Agotado${puedeIngresar ? ' · tocá para cargar' : ''}`
                                        : `Stock: ${a.stock}${a.lowStock ? ' · queda poco' : ''}`}
                                </span>
                            </div>
                        </button>
                    ))}
                    {filtrados.length === 0 && (
                        <p className="pos-empty">No hay artículos que coincidan con la búsqueda.</p>
                    )}
                </section>

                <aside className="pos-cart">
                    <h2>Carrito</h2>
                    <div className={`pos-scan-aviso ${aviso ? aviso.tipo : ''}`} role="status" aria-live="polite">
                        {aviso ? aviso.texto : 'Listo para escanear'}
                    </div>
                    <div className="pos-cart-items">
                        {carrito.length === 0 && <p className="pos-empty">El carrito está vacío</p>}
                        {carrito.map((i) => (
                            <div key={i.articleId} className="pos-cart-item">
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                    {i.imageUrl && (
                                        <img src={i.imageUrl} alt={i.name} referrerPolicy="no-referrer" style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 4 }} onError={(e) => { e.target.style.display = 'none'; }} />
                                    )}
                                    <div>
                                        <p>{i.name}</p>
                                        <span>{i.quantity} × {fmt(i.unitPrice)}</span>
                                    </div>
                                </div>
                                <div className="pos-cart-item-right">
                                    <div className="pos-qty">
                                        <button type="button" aria-label="Restar uno" onClick={() => cambiarCantidad(i.articleId, -1)}>−</button>
                                        <span>{i.quantity}</span>
                                        <button type="button" aria-label="Sumar uno" disabled={i.quantity >= i.stock} onClick={() => cambiarCantidad(i.articleId, 1)}>+</button>
                                    </div>
                                    <strong>{fmt(i.quantity * i.unitPrice)}</strong>
                                    <button type="button" aria-label="Quitar" onClick={() => quitar(i.articleId)}>✕</button>
                                </div>
                            </div>
                        ))}
                    </div>

                    <div className="pos-total">
                        <span>Total</span>
                        <strong>{fmt(total)}</strong>
                    </div>

                    <Button
                        variant="success"
                        disabled={carrito.length === 0 || !caja || ocupado}
                        onClick={abrirCobro}
                    >
                        COBRAR <span className="pos-atajo">F2</span>
                    </Button>
                    {errorCobro && modal !== 'cobrar' && <p className="pos-aviso">{errorCobro}</p>}
                    {!caja && <p className="pos-aviso">⚠️ Abrí la caja para poder vender</p>}
                </aside>
            </main>

            {modal === 'abrir' && (
                <ModalMonto
                    titulo="Abrir caja"
                    descripcion="Monto inicial en efectivo"
                    accion="Abrir"
                    ocupado={ocupado}
                    ultimoCierre={ultimoCierre}
                    onConfirm={handleAbrirCaja}
                    onClose={() => setModal(null)}
                />
            )}
            {modal === 'cerrar' && (
                <ModalMonto
                    titulo="Cerrar caja"
                    descripcion="¿Cuánto efectivo contaste en la caja?"
                    accion="Cerrar caja"
                    ocupado={ocupado}
                    onConfirm={handleCerrarCaja}
                    onClose={() => setModal(null)}
                />
            )}

            {ingreso && (
                <ModalIngresoRapido
                    articulos={articulos}
                    articleId={ingreso.articleId}
                    onClose={() => setIngreso(null)}
                    onListo={(art, cantidad) => {
                        setIngreso(null);
                        setErrorCobro(null);
                        mostrarAviso('ok', `${art.name}: +${cantidad} al stock`);
                        recargarArticulos();
                    }}
                />
            )}

            {modal === 'cobrar' && (
                <div className="pos-modal-overlay" onClick={() => { if (!ocupado) setModal(null); }}>
                    <div className="pos-modal" onClick={(e) => e.stopPropagation()}>
                        <h3>Cobrar {fmt(total)}</h3>
                        <p className="pos-modal-desc">{ocupado ? 'Registrando la venta…' : 'Elegí el método de pago'}</p>
                        <div className="pos-metodos">
                            {METODOS.map((m) => (
                                <button key={m.id} type="button" disabled={ocupado} onClick={() => cobrar(m.id)}>
                                    {m.label}
                                </button>
                            ))}
                        </div>
                        {errorCobro && <p className="pos-aviso">{errorCobro}</p>}
                        <Button variant="link" disabled={ocupado} onClick={() => setModal(null)}>Cancelar (Esc)</Button>
                    </div>
                </div>
            )}

            {ultimaVenta && (
                <div className="pos-modal-overlay" onClick={() => setUltimaVenta(null)}>
                    <div className="pos-modal pos-ticket" onClick={(e) => e.stopPropagation()}>
                        <h3>✅ Venta #{ultimaVenta.number}</h3>
                        <div className="pos-ticket-items">
                            {ultimaVenta.items.map((i, idx) => (
                                <div key={idx}>
                                    <span>{i.quantity}× {i.name}</span>
                                    <span>{fmt(i.unitPrice * i.quantity)}</span>
                                </div>
                            ))}
                        </div>
                        <div className="pos-ticket-total">
                            <span>Total ({ultimaVenta.paymentMethod})</span>
                            <strong>{fmt(ultimaVenta.total)}</strong>
                        </div>
                        {ultimaVenta.lowStockWarnings?.length > 0 && (
                            <p className="pos-aviso">
                                Queda poco stock: {ultimaVenta.lowStockWarnings.map((w) => `${w.name} (${w.quantity})`).join(', ')}
                            </p>
                        )}
                        <div className="pos-modal-actions">
                            <Button variant="success" onClick={() => imprimirTicket(ultimaVenta)}>🖨 Imprimir ticket</Button>
                            <Button variant="link" onClick={() => setUltimaVenta(null)}>Nueva venta (o escaneá el próximo producto)</Button>
                        </div>
                    </div>
                </div>
            )}

            {ventaSeleccionada && (
                <div className="pos-modal-overlay" onClick={() => setVentaSeleccionada(null)}>
                    <div className="pos-modal pos-ticket" onClick={(e) => e.stopPropagation()}>
                        <h3>🧾 Detalle de venta #{ventaSeleccionada.number}</h3>
                        <p className="pos-modal-desc">{new Date(ventaSeleccionada.createdAt).toLocaleString('es-AR')}</p>
                        <div className="pos-ticket-items">
                            {ventaSeleccionada.items.map((item, idx) => (
                                <div key={idx}>
                                    <span>{item.quantity}× {item.name}</span>
                                    <span>{fmt(item.unitPrice * item.quantity)}</span>
                                </div>
                            ))}
                        </div>
                        <div className="pos-ticket-total">
                            <span>Pago: {ventaSeleccionada.paymentMethod}</span>
                            <strong>{fmt(ventaSeleccionada.total)}</strong>
                        </div>
                        <div className="pos-modal-actions">
                            <Button variant="success" onClick={() => imprimirTicket(ventaSeleccionada)}>🖨 Imprimir ticket</Button>
                            <Button variant="link" onClick={() => setVentaSeleccionada(null)}>Cerrar</Button>
                        </div>
                    </div>
                </div>
            )}

            {showHistorial && (
                <div className="pos-modal-overlay" onClick={() => setShowHistorial(false)}>
                    <div className="pos-modal pos-historial" onClick={(e) => e.stopPropagation()}>
                        <h3>📊 Últimas 30 Ventas</h3>
                        <div className="pos-historial-list">
                            {historialVentas.length === 0 ? (
                                <p className="pos-empty">No hay ventas registradas</p>
                            ) : (
                                historialVentas.map((venta, idx) => (
                                    <div key={idx} className="pos-historial-item">
                                        <div className="pos-historial-header">
                                            <span className="pos-historial-number">Venta #{venta.number}</span>
                                            <span className="pos-historial-date">
                                                {new Date(venta.createdAt).toLocaleString('es-AR')}
                                            </span>
                                        </div>
                                        <div className="pos-historial-items">
                                            {venta.items.map((item, i) => (
                                                <span key={i} className="pos-historial-item-detail">
                                                    {item.quantity}× {item.name}
                                                </span>
                                            ))}
                                        </div>
                                        <div className="pos-historial-footer">
                                            <span className="pos-historial-method">{venta.paymentMethod}</span>
                                            <span className="pos-historial-total">{fmt(venta.total)}</span>
                                        </div>
                                        <div className="pos-historial-actions">
                                            <Button variant="outline" onClick={() => setVentaSeleccionada(venta)}>Detalle</Button>
                                            <Button variant="outline" onClick={() => imprimirTicket(venta)}>🖨 Ticket</Button>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                        <Button variant="link" onClick={() => setShowHistorial(false)}>Cerrar</Button>
                    </div>
                </div>
            )}

            {showNotas && (
                <div className="pos-modal-overlay" onClick={() => setShowNotas(false)}>
                    <div className="pos-modal pos-notes" onClick={(e) => e.stopPropagation()}>
                        <h3>📝 Nueva nota</h3>
                        <div className="pos-note-form-grid">
                            <select value={noteForm.type} onChange={(e) => setNoteForm({ ...noteForm, type: e.target.value })}>
                                <option value="compra">Compra</option>
                                <option value="mantenimiento">Mantenimiento</option>
                                <option value="reporte">Reporte</option>
                                <option value="otro">Otro</option>
                            </select>
                            <input placeholder="Título" value={noteForm.title} onChange={(e) => setNoteForm({ ...noteForm, title: e.target.value })} />
                            <textarea placeholder="Descripción" rows="3" value={noteForm.description} onChange={(e) => setNoteForm({ ...noteForm, description: e.target.value })} />
                            {noteForm.type === 'compra' && (
                                <>
                                    <select value={noteForm.supplierId} onChange={(e) => setNoteForm({ ...noteForm, supplierId: e.target.value })}>
                                        <option value="">Proveedor…</option>
                                        {proveedores.map((p) => <option key={p._id} value={p._id}>{p.name}</option>)}
                                    </select>
                                    <select value={noteForm.paymentMethod} onChange={(e) => setNoteForm({ ...noteForm, paymentMethod: e.target.value })}>
                                        {METODOS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
                                    </select>
                                    <div className="pos-note-items-row">
                                        <select value={noteTemp.articleId} onChange={(e) => setNoteTemp({ ...noteTemp, articleId: e.target.value })}>
                                            <option value="">Artículo…</option>
                                            {articulos.map((a) => <option key={a._id} value={a._id}>{a.name}</option>)}
                                        </select>
                                        <input type="number" min="1" placeholder="Cant." value={noteTemp.quantity} onChange={(e) => setNoteTemp({ ...noteTemp, quantity: e.target.value })} />
                                        <input type="number" min="0" step="0.01" placeholder="Costo" value={noteTemp.unitCost} onChange={(e) => setNoteTemp({ ...noteTemp, unitCost: e.target.value })} />
                                        <Button variant="outline" type="button" onClick={addNoteItem}>+ Ítem</Button>
                                    </div>
                                    {noteItems.length > 0 && (
                                        <div className="pos-note-items-list">
                                            {noteItems.map((item, idx) => (
                                                <div key={`${item.articleId}-${idx}`} className="pos-note-item-row">
                                                    <span>{item.name}</span>
                                                    <span>{item.quantity} × {fmt(item.unitCost)}</span>
                                                </div>
                                            ))}
                                            <strong>Total: {fmt(noteTotal)}</strong>
                                        </div>
                                    )}
                                </>
                            )}
                        </div>
                        <div className="pos-modal-actions">
                            <Button variant="success" disabled={noteBusy} onClick={submitNote}>{noteBusy ? 'Enviando…' : 'Enviar nota'}</Button>
                            <Button variant="link" onClick={() => setShowNotas(false)}>Cancelar</Button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
