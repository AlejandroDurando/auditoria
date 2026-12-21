import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Eye, Loader2, RefreshCw } from 'lucide-react';
import { cn, formatCurrency } from '../lib/utils';
import { ClaveAcceso } from './ClaveAcceso';
import { fijarClave, useExpedientesLector } from '../lib/expedientesLector';
import { cargarViaticos, ordenAlfabetico, totales, useViaticos, type Viatico } from '../lib/viaticos';
import { VisorPdf } from './ExpedientesLector';
import { BandaError, Encabezado, EstadoBadge, Panel, Punto, Vacio, boton, campo, estadoDe } from './ui';

// Viaticos (pedido del usuario 20/12/2026): las Ordenes de Comision de
// Servicios auditadas por el lector (viaticos.py), en el orden alfabetico de
// los archivos. Arriba se elige la tanda (desde / hasta) y se suman lo
// reconocido, los anticipos y el saldo a favor de los empleados, que es lo que
// el usuario compara con la planilla del otro sistema. Un clic en la fila
// muestra los controles; el ojo abre el PDF en la orden.

const pesos = (v: number | null | undefined) => (typeof v === 'number' ? formatCurrency(v) : '—');
const fechaCorta = (iso?: string | null) => (iso ? iso.split('-').reverse().join('/') : '—');
// Angosto (menos de 56rem): orden y salida van debajo del nombre y el
// anticipo no se muestra (igual se suma arriba).
const COLUMNAS = 'grid-cols-[1rem_minmax(0,1fr)_7rem_7rem_1.75rem] @4xl:grid-cols-[1rem_minmax(0,1.6fr)_4.5rem_5.5rem_7rem_6.5rem_7rem_1.75rem]';
const ANCHO = 'hidden @4xl:block';

function Fila({ v, abierta, onAlternar, onVer }: {
  v: Viatico; abierta: boolean; onAlternar: () => void; onVer: () => void; key?: React.Key;
}) {
  const estado = estadoDe(v.estado);
  const avisos = Object.entries(v.controles).filter(([, c]) => c.estado === 'REVISAR' || c.estado === 'ERROR');
  return (
    <div className="border-b border-linea-suave last:border-b-0">
      <div className={cn('grid items-center gap-x-3 min-h-10 px-3.5 text-sm', COLUMNAS, abierta && 'bg-realce/60')}>
        <button type="button" onClick={onAlternar} aria-expanded={abierta} aria-label="Ver controles"
          className="inline-flex items-center justify-center text-tenue hover:text-tinta bg-transparent border-none cursor-pointer p-0">
          {abierta ? <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" /> : <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
        </button>
        <button type="button" onClick={onAlternar} className="min-w-0 text-left bg-transparent border-none cursor-pointer p-0">
          <span className="flex items-center gap-2 min-w-0">
            <Punto estado={estado} />
            <span className="truncate text-tinta">{v.agente || 'Agente sin leer'}</span>
          </span>
          <span className="block truncate text-xs text-tenue" title={v.archivo}>
            <span className="@4xl:hidden">Orden {v.orden || '—'} · salida {fechaCorta(v.salida)} · </span>
            {v.archivo}{avisos.length > 0 && ` · ${avisos.map(([k]) => k).join(', ')}`}
          </span>
        </button>
        <span className={cn(ANCHO, 'font-mono text-xs text-tinta-2 cifras')}>{v.orden || '—'}</span>
        <span className={cn(ANCHO, 'font-mono text-xs text-tinta-2 cifras')}>{fechaCorta(v.salida)}</span>
        <span className="text-right font-mono text-tinta cifras">{pesos(v.liquidado)}</span>
        <span className={cn(ANCHO, 'text-right font-mono text-tinta-2 cifras')}>{pesos(v.anticipo)}</span>
        <span className={cn('text-right font-mono cifras', typeof v.saldo === 'number' ? 'text-tinta font-medium' : 'text-aviso-tinta')}>
          {typeof v.saldo === 'number' ? pesos(v.saldo) : 'Revisar'}
        </span>
        {v.pdf ? (
          <button type="button" className={boton.icono} onClick={onVer} aria-label="Abrir el PDF en la orden" title="Abrir el PDF en la orden">
            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        ) : <span />}
      </div>
      {abierta && (
        <div className="px-3.5 pb-3 pl-10">
          <div className="border border-linea rounded-[0.375rem] overflow-hidden">
            {Object.entries(v.controles).map(([nombre, c]) => (
              <div key={nombre} className="grid grid-cols-[7rem_5.5rem_minmax(0,1fr)] items-start gap-x-3 px-3 py-1.5 border-b border-linea-suave last:border-b-0 text-sm">
                <span className="text-tinta-2">{nombre}</span>
                <span>{c.estado === 'No aplica'
                  ? <span className="text-xs text-tenue">No aplica</span>
                  : <EstadoBadge estado={estadoDe(c.estado)}>{c.estado === 'OK' ? 'OK' : c.estado === 'ERROR' ? 'Error' : 'Revisar'}</EstadoBadge>}
                </span>
                <span className="text-tinta-2 break-words">{c.detalle}</span>
              </div>
            ))}
          </div>
          <p className="mt-1.5 text-xs text-tenue">
            {[v.encomienda && `Encomienda: ${v.encomienda}`, v.destino && `Destino: ${v.destino}`, v.dias && `${v.dias} días`,
              typeof v.gastos === 'number' && v.gastos > 0 && `Gastos ${pesos(v.gastos)} (${v.tickets || 0} tickets)`,
              v.ia?.length ? `IA: ${v.ia.join(', ')}` : null].filter(Boolean).join(' · ')}
          </p>
        </div>
      )}
    </div>
  );
}

function Total({ rotulo, valor, fuerte }: { rotulo: string; valor: string; fuerte?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-xs text-tenue">{rotulo}</p>
      <p className={cn('font-mono cifras', fuerte ? 'text-lg font-semibold text-tinta' : 'text-base text-tinta')}>{valor}</p>
    </div>
  );
}

export function Viaticos() {
  const { clave } = useExpedientesLector();
  const { catalogo, cargando, error } = useViaticos();
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [abierta, setAbierta] = useState<string | null>(null);
  const [pdf, setPdf] = useState<{ nombre: string; clave: string; hoja: number; vez: number } | null>(null);
  const [anchoPdf, setAnchoPdf] = useState(() => Math.round(window.innerWidth * 0.48));

  useEffect(() => { if (clave) cargarViaticos(); }, [clave]);

  const todos = useMemo(() => [...(catalogo?.viaticos || [])].sort(ordenAlfabetico), [catalogo]);
  const archivos = useMemo(() => [...new Set(todos.map(v => v.archivo))], [todos]);
  const tanda = useMemo(() => {
    const i = desde ? archivos.indexOf(desde) : 0;
    const j = hasta ? archivos.indexOf(hasta) : archivos.length - 1;
    const elegidos = new Set(archivos.slice(Math.max(i, 0), j + 1));
    return todos.filter(v => elegidos.has(v.archivo));
  }, [todos, archivos, desde, hasta]);
  const t = totales(tanda);

  if (!clave) {
    return <ClaveAcceso titulo="Viáticos" error={error} onClave={fijarClave} />;
  }

  const clavesDe = (v: Viatico) => `${v.archivo}#${v.hoja || 0}`;

  return (
    <div className="@container" style={pdf && window.innerWidth >= 1024 ? { marginRight: Math.max(0, anchoPdf - 32) } : undefined}>
      <Encabezado
        titulo="Viáticos"
        detalle={catalogo
          ? `${catalogo.viaticos.length} órdenes de comisión auditadas en ${archivos.length} archivos · en el orden en que se descargan`
          : 'Órdenes de comisión de servicios auditadas por el lector'}
        acciones={
          <button type="button" onClick={() => cargarViaticos(true)} disabled={cargando} className={boton.secundario} title="Volver a leer los viáticos">
            {cargando ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            Actualizar
          </button>
        }
      />

      {error && <BandaError className="mb-4" onReintentar={() => cargarViaticos(true)}>{error}</BandaError>}

      {catalogo && archivos.length > 0 && (
        <Panel className="mb-4">
          <div className="flex flex-wrap items-end gap-x-4 gap-y-2 px-3.5 py-3 border-b border-linea">
            <label className="min-w-[12rem] flex-1 text-xs text-tenue">
              Desde
              <select className={cn(campo, 'mt-1')} value={desde || archivos[0]} onChange={e => setDesde(e.target.value)}>
                {archivos.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            <label className="min-w-[12rem] flex-1 text-xs text-tenue">
              Hasta
              <select className={cn(campo, 'mt-1')} value={hasta || archivos[archivos.length - 1]} onChange={e => setHasta(e.target.value)}>
                {archivos.map(a => <option key={a} value={a}>{a}</option>)}
              </select>
            </label>
            {(desde || hasta) && (
              <button type="button" className={boton.fantasma} onClick={() => { setDesde(''); setHasta(''); }}>Todos</button>
            )}
          </div>
          <div className="grid grid-cols-2 @lg:grid-cols-4 gap-4 px-3.5 py-3">
            <Total rotulo="Órdenes en la tanda" valor={String(t.cantidad)} />
            <Total rotulo="Total reconocido" valor={pesos(t.reconocido)} />
            <Total rotulo="Anticipos" valor={pesos(t.anticipo)} />
            <Total rotulo="Saldo a favor empleados" valor={pesos(t.saldo)} fuerte />
          </div>
          {t.sinSaldo.length > 0 && (
            <p className="px-3.5 pb-3 text-xs text-aviso-tinta">
              No suman (importe sin confirmar): {t.sinSaldo.map(v => `${v.agente || v.archivo} (orden ${v.orden || '—'})`).join('; ')}
            </p>
          )}
        </Panel>
      )}

      <Panel>
        {!catalogo ? (
          <Vacio>{cargando ? 'Leyendo los viáticos…' : 'Todavía no hay viáticos auditados.'}</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[30rem]">
              <div className={cn('grid items-center gap-x-3 h-8 px-3.5 border-b border-linea text-xs text-tenue', COLUMNAS)}>
                <span />
                <span>Agente · archivo</span>
                <span className={ANCHO}>Orden</span>
                <span className={ANCHO}>Salida</span>
                <span className="text-right">Reconocido</span>
                <span className={cn(ANCHO, 'text-right')}>Anticipo</span>
                <span className="text-right">Saldo a favor</span>
                <span />
              </div>
              {tanda.map(v => (
                <Fila
                  key={clavesDe(v)}
                  v={v}
                  abierta={abierta === clavesDe(v)}
                  onAlternar={() => setAbierta(abierta === clavesDe(v) ? null : clavesDe(v))}
                  onVer={() => v.pdf && setPdf({ nombre: v.archivo, clave: v.pdf, hoja: v.hoja || 1, vez: Date.now() })}
                />
              ))}
            </div>
          </div>
        )}
      </Panel>
      {catalogo && (
        <p className="mt-2 text-xs text-tenue">
          El saldo a favor suma solo los importes que el lector confirmó (dos lecturas que coinciden y cierran con la cuota). Actualizado {catalogo.actualizado.replace('T', ' ')}.
        </p>
      )}

      {pdf && (
        <VisorPdf
          archivo={{ nombre: pdf.nombre, clave: pdf.clave, tamano: 0 }}
          clave={clave}
          onCerrar={() => setPdf(null)}
          ancho={anchoPdf}
          onAncho={px => setAnchoPdf(Math.round(Math.min(Math.max(px, 360), window.innerWidth - 400)))}
          pagina={{ n: pdf.hoja, vez: pdf.vez }}
        />
      )}
    </div>
  );
}
