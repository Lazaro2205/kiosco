import { useState, useEffect, useCallback } from 'react';
import { getOrganizacion, bootstrapOrganizacion, setEmpresaElegida } from '../api';

// Empresa con la que trabaja el dueño. `estado` dice qué pantalla mostrar:
//   'cargando'    → todavía no respondió el server
//   'lista'       → hay empresa (org): mostrar el panel
//   'elegir'      → tiene varias (orgs) y falta elegir una
//   'sin-empresa' → primer ingreso: hay que crearla
//   'error'       → falló el pedido (error: { status, message })
export function useOrganizacion() {
    const [estado, setEstado] = useState('cargando');
    const [org, setOrg] = useState(null);
    const [orgs, setOrgs] = useState([]);
    const [bloqueadas, setBloqueadas] = useState([]);
    const [error, setError] = useState(null);

    const refresh = useCallback(async () => {
        setEstado('cargando');
        setError(null);
        try {
            let res;
            try {
                res = await getOrganizacion();
            } catch (e) {
                // La empresa guardada en este navegador ya no es de este dueño
                // (entró con otra cuenta o lo quitaron): se olvida y se reintenta.
                if (e.response?.data?.code !== 'ORG_FORBIDDEN') throw e;
                setEmpresaElegida(null);
                res = await getOrganizacion();
            }
            const { data } = res;
            // Se guarda aunque tenga una sola: si después suma otra, el server
            // empieza a exigir que cada pedido diga con cuál trabaja.
            if (data.org) setEmpresaElegida(data.org.id);
            setOrg(data.org);
            setOrgs(data.orgs || []);
            setBloqueadas(data.blockedInvitations || []);
            setEstado(data.org ? 'lista' : data.needsSelection ? 'elegir' : 'sin-empresa');
        } catch (e) {
            setError({
                status: e.response?.status,
                message: e.response?.data?.message || 'No se pudo conectar con el servidor'
            });
            setEstado('error');
        }
    }, []);

    useEffect(() => { refresh(); }, [refresh]);

    const crear = async (name, taxId) => {
        const { data } = await bootstrapOrganizacion(name, taxId);
        setEmpresaElegida(data.org.id);
        await refresh();
    };

    // id = empresa a usar; null = volver al selector.
    const elegir = async (id) => {
        setEmpresaElegida(id);
        await refresh();
    };

    return { estado, org, orgs, bloqueadas, error, refresh, crear, elegir };
}
