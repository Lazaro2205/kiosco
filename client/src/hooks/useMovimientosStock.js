import { useState, useEffect } from 'react';
import { getStockMovements, getBranches, getArticulos } from '../api';

// Historial de stock, paginado por el server. filtros: { branchId, articleId,
// type, costPending, from, to, page }. Los vacíos no se mandan.
export function useMovimientosStock(filtros) {
    const [movimientos, setMovimientos] = useState([]);
    const [paginacion, setPaginacion] = useState({ total: 0, totalPages: 1 });
    const [sucursales, setSucursales] = useState([]);
    const [articulos, setArticulos] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);

    useEffect(() => {
        Promise.all([getBranches(), getArticulos({ limit: 5000 })])
            .then(([b, a]) => { setSucursales(b.data.data); setArticulos(a.data.data); })
            .catch((e) => setError(e.response?.data?.message || 'Error al cargar los filtros'));
    }, []);

    const clave = JSON.stringify(filtros);
    useEffect(() => {
        // Si los filtros cambian antes de que llegue la respuesta, se descarta.
        let vigente = true;
        const params = Object.fromEntries(Object.entries(JSON.parse(clave)).filter(([, v]) => v));
        setLoading(true);
        setError(null);
        getStockMovements({ ...params, limit: 20 })
            .then(({ data }) => {
                if (!vigente) return;
                setMovimientos(data.data);
                setPaginacion(data.pagination);
            })
            .catch((e) => { if (vigente) setError(e.response?.data?.message || 'Error al cargar el historial'); })
            .finally(() => { if (vigente) setLoading(false); });
        return () => { vigente = false; };
    }, [clave]);

    return { movimientos, paginacion, sucursales, articulos, loading, error };
}
