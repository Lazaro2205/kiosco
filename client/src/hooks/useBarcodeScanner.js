import { useEffect, useRef } from 'react';

// Detecta lecturas de un lector de código de barras USB/Bluetooth.
//
// Estos lectores se comportan como un teclado: "tipean" el código muy rápido
// (pocos ms entre tecla y tecla) y terminan con Enter (o Tab). Una persona
// nunca tipea tan rápido, así que se distingue por la velocidad.
//
// Por qué se escucha en toda la ventana (y en fase de captura):
//  - el lector funciona aunque el cursor no esté en ningún campo;
//  - el Enter final del lector se FRENA acá, para que nunca "apriete" el botón
//    que tenga el foco (por ejemplo COBRAR o un método de pago). Sin esto, un
//    escaneo con la ventana de cobro abierta podía registrar una venta.
//
// Si los caracteres del código cayeron dentro de un campo de texto (el lector
// tipea donde esté el cursor), se borran de ese campo antes de avisar.

const MAX_PAUSA_MS = 50;      // pausa máxima entre caracteres de un mismo escaneo
const MAX_PAUSA_FIN_MS = 100; // pausa máxima entre el último carácter y el Enter
const LARGO_MINIMO = 6;       // EAN-8 tiene 8; dejamos margen para códigos internos

function quitarDelCampo(el, codigo) {
    if (!el) return;
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
    const valor = String(el.value ?? '');
    if (!valor.endsWith(codigo)) return;

    // Setter nativo + evento 'input': así React se entera del cambio en
    // campos controlados (un simple el.value = ... no dispara onChange).
    const proto = tag === 'INPUT' ? window.HTMLInputElement.prototype : window.HTMLTextAreaElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    if (!setter) return;
    setter.call(el, valor.slice(0, valor.length - codigo.length));
    el.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * @param {(codigo: string) => void} onScan Se llama con el código leído.
 * @param {{ enabled?: boolean }} [opciones]
 */
export function useBarcodeScanner(onScan, { enabled = true } = {}) {
    const onScanRef = useRef(onScan);
    useEffect(() => { onScanRef.current = onScan; });

    useEffect(() => {
        if (!enabled) return undefined;

        let buffer = '';
        let ultimo = 0;

        const onKeyDown = (e) => {
            if (e.ctrlKey || e.altKey || e.metaKey || e.repeat) {
                buffer = '';
                return;
            }

            const ahora = performance.now();
            const pausa = ahora - ultimo;

            if (e.key === 'Enter' || e.key === 'Tab') {
                const codigo = buffer;
                buffer = '';
                ultimo = 0;
                if (codigo.length >= LARGO_MINIMO && pausa <= MAX_PAUSA_FIN_MS) {
                    e.preventDefault();
                    e.stopPropagation();
                    quitarDelCampo(document.activeElement, codigo);
                    onScanRef.current?.(codigo);
                }
                return;
            }

            // Shift, flechas, teclas muertas, etc.: no cuentan como caracteres.
            if (e.key.length !== 1) return;

            if (pausa > MAX_PAUSA_MS) buffer = '';
            buffer += e.key;
            ultimo = ahora;
        };

        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [enabled]);
}
