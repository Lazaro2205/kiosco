import { useState } from 'react';
import { ingresoRapido } from '../../../../api';
import { Button } from '../../../../components/ui/Button';

// Carga mercadería que llegó y todavía no está en el sistema, para poder
// venderla en el momento. Sin costo, queda pendiente hasta que el dueño
// registre la compra.
export function ModalIngresoRapido({ articulos, articleId: inicial = '', onListo, onClose }) {
    const [form, setForm] = useState({ articleId: inicial, quantity: '', unitCost: '', reason: '' });
    const [ocupado, setOcupado] = useState(false);
    const [error, setError] = useState(null);

    const set = (campo) => (e) => setForm((f) => ({ ...f, [campo]: e.target.value }));

    const guardar = async (e) => {
        e.preventDefault();
        setOcupado(true);
        setError(null);
        try {
            const cantidad = Number(form.quantity);
            await ingresoRapido({
                articleId: form.articleId,
                quantity: cantidad,
                unitCost: form.unitCost === '' ? undefined : Number(form.unitCost),
                reason: form.reason.trim() || undefined
            });
            onListo(articulos.find((a) => a._id === form.articleId), cantidad);
        } catch (err) {
            // Sin respuesta no se sabe si se cargó: repetirlo duplicaría el stock.
            setError(err.response
                ? err.response.data?.message || 'No se pudo cargar la mercadería'
                : 'Se cortó la conexión. Cerrá esta ventana y fijate si el stock cambió antes de cargarlo otra vez.');
            setOcupado(false);
        }
    };

    return (
        <div className="pos-modal-overlay" onClick={() => { if (!ocupado) onClose(); }}>
            <form className="pos-modal" onClick={(e) => e.stopPropagation()} onSubmit={guardar}>
                <h3>📦 Ingreso rápido</h3>
                <p className="pos-modal-desc">Para mercadería que llegó y todavía no está cargada.</p>
                <div className="pos-note-form-grid">
                    <select aria-label="Artículo" required value={form.articleId} onChange={set('articleId')}>
                        <option value="">Artículo…</option>
                        {articulos.map((a) => <option key={a._id} value={a._id}>{a.name} (stock {a.stock})</option>)}
                    </select>
                    <input type="number" min="1" step="1" required autoFocus placeholder="Unidades que llegaron" value={form.quantity} onChange={set('quantity')} />
                    <input type="number" min="0" step="0.01" placeholder="Costo por unidad (si lo sabés)" value={form.unitCost} onChange={set('unitCost')} />
                    <input placeholder="Comentario (opcional)" value={form.reason} onChange={set('reason')} />
                </div>
                {error && <p className="pos-aviso">{error}</p>}
                <Button type="submit" variant="success" disabled={ocupado}>{ocupado ? 'Cargando…' : 'Cargar al stock'}</Button>
                <Button type="button" variant="link" disabled={ocupado} onClick={onClose}>Cancelar</Button>
            </form>
        </div>
    );
}
