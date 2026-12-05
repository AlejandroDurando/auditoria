import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MessageSquare, X } from 'lucide-react';
import type { Comentario } from '../../api/expedientes';
import { cn } from '../lib/utils';
import { boton, campo } from './ui';

// Comentarios de un pago para el compañero de trabajo, como las notas de
// Excel: un icono chico, apagado si no hay comentarios y claro si hay. Al
// pasar el mouse se ven; al tocarlo se abre el cuadro para escribir.

const CLAVE_AUTOR = 'auditor:autor';

export type AccionComentario = { texto: string; autor?: string } | { borrar: string };

function fecha(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Cuadro flotante junto al icono. Va al body: la tabla corta lo que sale de ella. */
function Flotante({ ancla, children, onMouseEnter, onMouseLeave, onCerrar }: {
  ancla: HTMLElement; children: React.ReactNode; onMouseEnter?: () => void; onMouseLeave?: () => void;
  onCerrar?: () => void;
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const caja = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const r = ancla.getBoundingClientRect();
    const ancho = caja.current?.offsetWidth || 288;
    const alto = caja.current?.offsetHeight || 0;
    const left = Math.max(8, Math.min(r.right - ancho, window.innerWidth - ancho - 8));
    const abajo = r.bottom + 6;
    const top = abajo + alto > window.innerHeight - 8 ? Math.max(8, r.top - alto - 6) : abajo;
    setPos({ top, left });
  }, [ancla, children]);
  return createPortal(
    <div
      ref={caja}
      // Los eventos de un portal suben por el arbol de React: sin cortarlos,
      // la fila del pago se abriria o cerraria (y el espacio no se escribiria).
      onClick={e => e.stopPropagation()}
      onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onCerrar?.(); }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      style={{ position: 'fixed', top: pos?.top ?? -9999, left: pos?.left ?? -9999 }}
      className="comentario-flotante z-50 w-72 rounded-[0.5rem] border border-linea-fuerte bg-superficie shadow-lg text-sm"
    >
      {children}
    </div>,
    document.body,
  );
}

function Lista({ comentarios, onBorrar }: { comentarios: Comentario[]; onBorrar?: (id: string) => void }) {
  return (
    <div className="max-h-60 overflow-y-auto">
      {comentarios.map(c => (
        <div key={c.id} className="group px-3 py-2 border-b border-linea-suave last:border-b-0">
          <div className="flex items-center gap-2 text-xs text-tenue">
            <span className="font-medium text-tinta-2">{c.autor || 'Sin nombre'}</span>
            <span>{fecha(c.fecha)}</span>
            {onBorrar && (
              <button
                type="button"
                aria-label="Borrar comentario"
                title="Borrar comentario"
                onClick={() => onBorrar(c.id)}
                className="ml-auto opacity-0 group-hover:opacity-100 focus:opacity-100 text-tenue hover:text-error transition-opacity"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            )}
          </div>
          <p className="mt-0.5 text-tinta whitespace-pre-wrap break-words">{c.texto}</p>
        </div>
      ))}
    </div>
  );
}

export function ComentarioPago({ comentarios, onAccion }: {
  comentarios: Comentario[];
  onAccion: (accion: AccionComentario) => Promise<void>;
}) {
  const boton_ = useRef<HTMLButtonElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [hover, setHover] = useState(false);
  const [texto, setTexto] = useState('');
  const [autor, setAutor] = useState(() => localStorage.getItem(CLAVE_AUTOR) || '');
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const salida = useRef<number>();
  const hay = comentarios.length > 0;

  // Cierra al tocar afuera, con Escape o al desplazar la pagina (no la lista).
  useEffect(() => {
    if (!abierto) return;
    const cerrar = () => setAbierto(false);
    const desplazar = (e: Event) => { if (!(e.target instanceof Element && e.target.closest('.comentario-flotante'))) cerrar(); };
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') cerrar(); };
    window.addEventListener('click', cerrar);
    window.addEventListener('keydown', tecla);
    window.addEventListener('scroll', desplazar, true);
    return () => {
      window.removeEventListener('click', cerrar);
      window.removeEventListener('keydown', tecla);
      window.removeEventListener('scroll', desplazar, true);
    };
  }, [abierto]);

  const entrar = () => { window.clearTimeout(salida.current); setHover(true); };
  const salir = () => { salida.current = window.setTimeout(() => setHover(false), 150); };

  const ejecutar = async (accion: AccionComentario) => {
    setGuardando(true);
    setError('');
    try {
      await onAccion(accion);
      if ('texto' in accion) setTexto('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  };

  const comentar = () => {
    const t = texto.trim();
    if (!t || guardando) return;
    const a = autor.trim();
    localStorage.setItem(CLAVE_AUTOR, a);
    ejecutar({ texto: t, autor: a || undefined });
  };

  const rotulo = hay ? `${comentarios.length} comentario${comentarios.length > 1 ? 's' : ''}` : 'Comentar';

  return (
    <>
      <button
        ref={boton_}
        type="button"
        aria-label={rotulo}
        aria-expanded={abierto}
        onClick={(e) => { e.stopPropagation(); setAbierto(a => !a); setHover(false); }}
        onKeyDown={(e) => e.stopPropagation()}
        onMouseEnter={hay ? entrar : undefined}
        onMouseLeave={hay ? salir : undefined}
        className={cn(
          'inline-flex items-center justify-center w-6 h-6 rounded-[0.375rem] shrink-0 transition-colors hover:bg-realce',
          hay ? 'text-tinta sacudida' : 'text-tenue-2 opacity-40 hover:opacity-100',
        )}
      >
        <MessageSquare className="w-3.5 h-3.5" fill={hay ? 'currentColor' : 'none'} fillOpacity={hay ? 0.15 : 0} aria-hidden="true" />
      </button>

      {!abierto && hover && hay && boton_.current && (
        <Flotante ancla={boton_.current} onMouseEnter={entrar} onMouseLeave={salir}>
          <Lista comentarios={comentarios} />
        </Flotante>
      )}

      {abierto && boton_.current && (
        <Flotante ancla={boton_.current} onCerrar={() => setAbierto(false)}>
          {hay && <Lista comentarios={comentarios} onBorrar={id => ejecutar({ borrar: id })} />}
          <div className={cn('p-2.5 space-y-2', hay && 'border-t border-linea')}>
            <textarea
              autoFocus
              value={texto}
              onChange={e => setTexto(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) comentar(); }}
              placeholder="Escribí un comentario…"
              rows={3}
              maxLength={2000}
              className={cn(campo, 'h-auto py-1.5 resize-none')}
            />
            <div className="flex items-center gap-2">
              <input
                value={autor}
                onChange={e => setAutor(e.target.value)}
                placeholder="Tu nombre"
                maxLength={60}
                className={cn(campo, 'h-[1.625rem] text-xs flex-1 min-w-0')}
              />
              <button type="button" onClick={comentar} disabled={!texto.trim() || guardando}
                className={cn(boton.primario, 'h-[1.625rem] text-xs disabled:opacity-50')}>
                {guardando ? 'Guardando…' : 'Comentar'}
              </button>
            </div>
            {error && <p className="text-xs text-error">{error}</p>}
          </div>
        </Flotante>
      )}
    </>
  );
}
