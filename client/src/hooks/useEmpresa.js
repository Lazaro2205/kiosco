import { useState, useEffect, useCallback } from 'react';
import { getPlan, getOwners, inviteOwner, cancelOwnerInvitation, removeOwner } from '../api';

// Plan de la empresa, dueños e invitaciones pendientes.
export function useEmpresa() {
    const [plan, setPlan] = useState(null);
    const [duenos, setDuenos] = useState([]);
    const [invitaciones, setInvitaciones] = useState([]);
    const [error, setError] = useState(null);

    const refresh = useCallback(async () => {
        setError(null);
        try {
            const [p, o] = await Promise.all([getPlan(), getOwners()]);
            setPlan(p.data.data);
            setDuenos(o.data.data.owners);
            setInvitaciones(o.data.data.invitations);
        } catch (e) {
            setError(e.response?.data?.message || 'Error al cargar los datos de la empresa');
        }
    }, []);

    useEffect(() => { refresh(); }, [refresh]);

    const invitar = async (email) => { await inviteOwner(email); await refresh(); };
    const cancelarInvitacion = async (id) => { await cancelOwnerInvitation(id); await refresh(); };

    return { plan, duenos, invitaciones, error, invitar, cancelarInvitacion, quitarDueno: removeOwner };
}
