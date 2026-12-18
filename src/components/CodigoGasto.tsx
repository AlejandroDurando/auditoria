import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PIMYS_CODES } from '../lib/codes';
import { cn } from '../lib/utils';

// Codigo de gasto que se destaca al pasar el mouse y, con un clic, despliega
// su descripcion (pedido del usuario 17/12/2026). El lector ya no escribe la
// descripcion en el texto de V3: sale del catalogo de codigos de la pagina.

const DESCRIPCIONES = (() => {
  const mapa = new Map<string, string>();
  for (const lista of Object.values(PIMYS_CODES)) {
    for (const c of lista as { code: number | string; descripcion: string }[]) {
      const clave = String(c.code).padStart(3, '0');
      if (!mapa.has(clave)) mapa.set(clave, c.descripcion.replace(/\s+/g, ' ').trim());
    }
  }
  return mapa;
})();

/** Descripcion del codigo de gasto ('2', '002' y 2 son el mismo). */
export const descripcionDeCodigo = (codigo: string | number): string | undefined =>
  DESCRIPCIONES.get(String(parseInt(String(codigo), 10)).padStart(3, '0'));

export function CodigoGasto({ codigo, className }: { codigo: string; className?: string; key?: React.Key }) {
  const [abierto, setAbierto] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const boton = useRef<HTMLButtonElement>(null);
  const caja = useRef<HTMLDivElement>(null);
  const descripcion = descripcionDeCodigo(codigo);

  // El cuadro va al body (la tabla corta lo que sale de ella), debajo del
  // codigo o arriba si no entra.
  useLayoutEffect(() => {
    if (!abierto || !boton.current) return;
    const r = boton.current.getBoundingClientRect();
    const ancho = caja.current?.offsetWidth || 320;
    const alto = caja.current?.offsetHeight || 0;
    const left = Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8));
    const abajo = r.bottom + 6;
    const top = abajo + alto > window.innerHeight - 8 ? Math.max(8, r.top - alto - 6) : abajo;
    setPos({ top, left });
  }, [abierto]);

  useEffect(() => {
    if (!abierto) return;
    const fuera = (e: MouseEvent) => {
      const donde = e.target as Node;
      if (boton.current?.contains(donde) || caja.current?.contains(donde)) return;
      setAbierto(false);
    };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') setAbierto(false); };
    const cerrar = () => setAbierto(false);
    document.addEventListener('mousedown', fuera);
    document.addEventListener('keydown', tecla);
    window.addEventListener('scroll', cerrar, true);
    window.addEventListener('resize', cerrar);
    return () => {
      document.removeEventListener('mousedown', fuera);
      document.removeEventListener('keydown', tecla);
      window.removeEventListener('scroll', cerrar, true);
      window.removeEventListener('resize', cerrar);
    };
  }, [abierto]);

  return (
    <>
      <button
        ref={boton}
        type="button"
        aria-expanded={abierto}
        title="Ver la descripción del código"
        // La fila del pago se abre con un clic o con Enter: el del codigo no le llega.
        onClick={e => { e.stopPropagation(); setPos(null); setAbierto(v => !v); }}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') e.stopPropagation(); }}
        className={cn(
          'font-mono rounded-[0.25rem] px-0.5 -mx-0.5 cursor-pointer transition-colors',
          'underline decoration-dotted decoration-tenue-2 underline-offset-2',
          'hover:bg-marca-suave hover:text-marca hover:decoration-marca',
          abierto && 'bg-marca-suave text-marca decoration-marca',
          className,
        )}
      >
        {codigo}
      </button>
      {abierto && createPortal(
        <div
          ref={caja}
          role="tooltip"
          onClick={e => e.stopPropagation()}
          style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
          className="z-50 w-80 max-w-[calc(100vw-1rem)] rounded-[0.5rem] border border-linea-fuerte bg-superficie shadow-lg px-3 py-2 text-sm text-tinta-2"
        >
          <span className="font-mono font-semibold text-tinta">{codigo}</span>
          {' · '}
          {descripcion || 'Sin descripción en el catálogo de códigos.'}
        </div>,
        document.body,
      )}
    </>
  );
}
