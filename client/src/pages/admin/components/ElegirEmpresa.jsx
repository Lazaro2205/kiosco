import { PantallaCentrada } from './PantallaCentrada';

// Selector para el dueño con más de una empresa.
export function ElegirEmpresa({ empresas, onElegir, pie }) {
    return (
        <PantallaCentrada pie={pie}>
            <div className="w-full max-w-[440px] rounded-2xl border border-border bg-card px-8 py-9 shadow-[0_10px_40px_rgba(24,24,27,0.08)]">
                <h1 className="mt-0 mb-5 font-heading text-xl text-foreground">¿Con qué empresa querés trabajar?</h1>
                <div className="flex flex-col gap-3">
                    {empresas.map((e) => (
                        <button
                            key={e.id}
                            type="button"
                            onClick={() => onElegir(e.id)}
                            className="flex w-full flex-col gap-0.5 rounded-lg border border-border bg-card px-3.5 py-3.5 text-left text-[0.95rem] text-foreground transition-colors hover:border-primary hover:bg-accent"
                        >
                            <strong>{e.name}</strong>
                            <span className="text-xs text-muted-foreground">Cód: {e.code}</span>
                        </button>
                    ))}
                </div>
            </div>
        </PantallaCentrada>
    );
}
