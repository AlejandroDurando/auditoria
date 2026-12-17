import React, { useRef, useState } from 'react';
import { X } from 'lucide-react';
import { boton } from './ui';

/** Ventana que flota sobre la pagina sin taparla: se mueve arrastrando la barra
 *  de titulo y se agranda desde la esquina. Sirve para tener la planilla de
 *  control abierta mientras se revisan los pagos auditados (pedido del
 *  usuario, 16/12/2026). */
export function VentanaFlotante({ titulo, onCerrar, children }: {
  titulo: string; onCerrar: () => void; children: React.ReactNode;
}) {
  const [pos, setPos] = useState(() => ({
    x: Math.max(16, window.innerWidth - 760), y: 80,
  }));
  const arrastre = useRef<{ dx: number; dy: number } | null>(null);

  function empezar(e: React.PointerEvent) {
    if ((e.target as HTMLElement).closest('button')) return;
    arrastre.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function mover(e: React.PointerEvent) {
    if (!arrastre.current) return;
    const x = Math.min(Math.max(0, e.clientX - arrastre.current.dx), window.innerWidth - 120);
    const y = Math.min(Math.max(0, e.clientY - arrastre.current.dy), window.innerHeight - 40);
    setPos({ x, y });
  }
  function soltar() { arrastre.current = null; }

  return (
    <div
      role="dialog"
      aria-label={titulo}
      className="fixed z-50 flex flex-col rounded-lg border border-linea-fuerte bg-superficie shadow-2xl overflow-hidden"
      style={{ left: pos.x, top: pos.y, width: 740, height: '75vh', resize: 'both', minWidth: 360, minHeight: 200 }}
    >
      <div
        className="flex items-center gap-2 px-3 py-1.5 border-b border-linea-suave bg-hundida cursor-move select-none"
        onPointerDown={empezar} onPointerMove={mover} onPointerUp={soltar} onPointerCancel={soltar}
      >
        <span className="text-sm font-semibold text-tinta">{titulo}</span>
        <button type="button" aria-label="Cerrar" className={`${boton.icono} ml-auto`} onClick={onCerrar}>
          <X size={15} />
        </button>
      </div>
      <div className="flex-1 overflow-auto p-3">{children}</div>
    </div>
  );
}
