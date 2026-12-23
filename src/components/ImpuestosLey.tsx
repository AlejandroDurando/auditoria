import React, { useEffect, useMemo, useState } from 'react';
import { Eye, Loader2, RefreshCw } from 'lucide-react';
import { cn, formatCurrency } from '../lib/utils';
import { ClaveAcceso } from './ClaveAcceso';
import { fijarClave, useExpedientesLector } from '../lib/expedientesLector';
import {
  cargarImpuestos, impuestoDe, mesCorto, mesLargo, mesesExigibles, notasPorMes, useImpuestos,
  type Fondo, type Nota,
} from '../lib/impuestos';
import { VisorPdf } from './ExpedientesLector';
import { BandaError, Encabezado, Panel, Pestanas, TituloSeccion, Vacio, boton } from './ui';

// Impuestos de ley (pedido del usuario 16/12/2026): las notas de debito del
// banco de cada fondo, mes por mes. Un cuadro por region (sucursal): una fila
// por fondo y una columna por mes con el impuesto Ley 25.413 que debito el
// banco, y sus totales; un clic muestra los renglones de la nota y el ojo la
// abre. No se compara con el PIMyS (usuario 23/12/2026; eso lo hace V6 en cada
// expediente). Un mes sin nota es un faltante (a veces la rinden al mes
// siguiente, junto con la de ese mes: por eso se cuenta por mes de la nota).

const REGIONES = ['Rafaela', 'Sucursal Noroeste', 'Sucursal Oeste', 'Sucursal Reconquista'] as const;
type Region = typeof REGIONES[number];

const pesos = (v: number | null | undefined) => (typeof v === 'number' ? formatCurrency(v) : '—');
/** Importe sin el signo: el cuadro tiene una columna por mes. */
const numero = (v: number) => v.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const sumar = (valores: (number | null)[]) => valores.reduce<number>((a, v) => a + (v ?? 0), 0);

function Linea({ rotulo, importe, fuerte }: { rotulo: string; importe: number | null; fuerte?: boolean; key?: React.Key }) {
  return (
    <div className="flex items-center justify-between gap-x-3 min-h-8 px-3.5 border-b border-linea-suave last:border-b-0 text-sm">
      <span className={cn('min-w-0', fuerte ? 'font-medium text-tinta' : 'text-tinta-2')}>{rotulo}</span>
      <span className={cn('font-mono text-tinta cifras', fuerte && 'font-medium')}>{pesos(importe)}</span>
    </div>
  );
}

function DetalleNota({ nota, fondo, onVer }: {
  nota: Nota; fondo?: Fondo; onVer: (carpeta: string, archivo: string, hoja: number | null) => void;
  key?: React.Key;
}) {
  // La misma nota puede estar en dos pagos del mismo PDF: un solo ojo por archivo.
  const archivos = nota.pagos.filter((p, i, t) => p.archivo && t.findIndex(q => q.archivo === p.archivo) === i);
  return (
    <Panel className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-2.5 border-b border-linea">
        <div className="min-w-0">
          <p className="text-sm font-medium text-tinta">
            {fondo?.nombre || 'Fondo sin identificar'} · {nota.mes ? mesLargo(nota.mes) : nota.mes_texto || 'mes ilegible'}
          </p>
          <p className="text-xs text-tenue">
            Nota de débito N° {nota.numero || '—'} · {nota.pagos.length ? `rendida en ${nota.carpeta}` : nota.carpeta}
            {nota.debil && ' · renglones leídos por OCR en una sola pasada'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {archivos.map(p => (
            <button key={p.archivo} type="button" className={boton.secundario} onClick={() => onVer(nota.carpeta, p.archivo, p.hoja_nota)}
              title="Abrir el PDF en la nota del banco">
              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
              Nota del banco
            </button>
          ))}
        </div>
      </div>

      <Linea rotulo="Impuesto Ley 25.413" importe={nota.impuesto} fuerte />
      <Linea rotulo="Gastos y comisiones" importe={nota.comisiones} />
      <Linea rotulo="IVA" importe={nota.iva} />
      {nota.otros.map((o, i) => <Linea key={i} rotulo={`${o.codigo} ${o.concepto}`} importe={o.importe} />)}
      <Linea rotulo="Total debitado" importe={nota.total} />

      {nota.creditos && (
        <p className="px-3.5 py-2 border-t border-linea bg-aviso-fondo text-sm text-aviso-tinta">
          La nota trae un renglón que devuelve plata (contranota).
        </p>
      )}

      <div className="px-3.5 py-2.5 border-t border-linea">
        <p className="text-xs text-tenue mb-1">Renglones de la nota</p>
        <ul className="text-sm text-tinta-2 grid gap-x-6 gap-y-0.5 @2xl:grid-cols-2">
          {nota.renglones.map((r, i) => (
            <li key={i} className="flex items-baseline gap-2 min-w-0">
              <span className="font-mono text-xs text-tenue">{r.codigo}</span>
              <span className="min-w-0 flex-1 truncate" title={r.concepto}>{r.concepto}</span>
              <span className="font-mono cifras text-tinta">{pesos(r.importe)}</span>
            </li>
          ))}
        </ul>
      </div>
    </Panel>
  );
}

export function ImpuestosLey() {
  const { clave } = useExpedientesLector();
  const { catalogo, cargando, error } = useImpuestos();
  const [region, setRegion] = useState<Region>('Rafaela');
  const [elegida, setElegida] = useState<{ fondo: string; mes: string } | null>(null);
  const [pdf, setPdf] = useState<{ nombre: string; clave: string; hoja: number; vez: number } | null>(null);
  const [anchoPdf, setAnchoPdf] = useState(() => Math.round(window.innerWidth * 0.48));

  useEffect(() => { if (clave) cargarImpuestos(); }, [clave]);
  useEffect(() => { setElegida(null); }, [region]);

  const meses = useMemo(() => {
    if (!catalogo) return [];
    // Los meses exigibles y, si ya hay una nota de un mes posterior, ese mes.
    const conNota = catalogo.notas.map(n => n.mes).filter((m): m is string => !!m && m >= catalogo.desde);
    return [...new Set([...mesesExigibles(catalogo.desde), ...conNota])].sort();
  }, [catalogo]);
  const exigibles = useMemo(() => new Set(catalogo ? mesesExigibles(catalogo.desde) : []), [catalogo]);

  const filas = useMemo(() => (catalogo?.fondos || [])
    .filter(f => f.region === region)
    .map(f => ({ fondo: f, notas: notasPorMes(catalogo!.notas, f.id) })), [catalogo, region]);

  const faltantesDe = (r: Region) => (catalogo?.fondos || []).filter(f => f.region === r)
    .reduce((n, f) => {
      const notas = notasPorMes(catalogo!.notas, f.id);
      return n + [...exigibles].filter(m => !notas.has(m)).length;
    }, 0);

  if (!clave) {
    return <ClaveAcceso titulo="Impuestos de ley" error={error} onClave={fijarClave} />;
  }

  const anio = meses[0]?.slice(0, 4);
  const columnas = `8.25rem repeat(${Math.max(meses.length, 1)}, minmax(4.5rem,1fr)) 5.25rem 2.5rem`;
  const notasElegidas = elegida ? filas.find(f => f.fondo.id === elegida.fondo)?.notas.get(elegida.mes) || [] : [];
  const sinFondo = (catalogo?.notas || []).filter(n => !n.fondo || !n.mes);

  return (
    <div className="@container" style={pdf && window.innerWidth >= 1024 ? { marginRight: Math.max(0, anchoPdf - 32) } : undefined}>
      <Encabezado
        titulo="Impuestos de ley"
        detalle={catalogo
          ? `Impuesto Ley 25.413 debitado por el banco: ${catalogo.notas.length} ${catalogo.notas.length === 1 ? 'nota' : 'notas'} en ${catalogo.expedientes.length} expedientes auditados · faltantes desde ${mesLargo(catalogo.desde)}`
          : 'Impuesto Ley 25.413 de cada fondo, mes por mes'}
        acciones={
          <button type="button" onClick={() => cargarImpuestos(true)} disabled={cargando} className={boton.secundario} title="Volver a leer las notas">
            {cargando ? <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> : <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />}
            Actualizar
          </button>
        }
      />

      {error && <BandaError className="mb-4" onReintentar={() => cargarImpuestos(true)}>{error}</BandaError>}

      <Pestanas
        rotulo="Región"
        valor={region}
        onCambio={setRegion}
        opciones={REGIONES.map(r => ({ valor: r, rotulo: r, cantidad: catalogo ? faltantesDe(r) : undefined }))}
        className="mb-4"
      />

      <Panel>
        {!catalogo ? (
          <Vacio>{cargando ? 'Leyendo las notas del banco…' : 'Todavía no hay notas del banco cargadas.'}</Vacio>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-max">
              <div className="grid items-center h-8 px-3.5 border-b border-linea text-xs text-tenue" style={{ gridTemplateColumns: columnas }}>
                <span className="sticky left-0 z-10 bg-superficie">Fondo</span>
                {meses.map(m => <span key={m} className="pr-1 text-right">{mesCorto(m, anio)}</span>)}
                <span className="text-right">Total</span>
                <span className="text-right">Faltan</span>
              </div>
              {filas.map(({ fondo, notas }) => {
                const faltan = [...exigibles].filter(m => !notas.has(m)).length;
                return (
                  <div key={fondo.id} className="grid items-center min-h-9 px-3.5 border-b border-linea-suave last:border-b-0 text-sm" style={{ gridTemplateColumns: columnas }}>
                    <span className="sticky left-0 z-10 bg-superficie min-w-0 truncate text-tinta" title={fondo.nombre}>{fondo.nombre}</span>
                    {meses.map(m => {
                      const delMes = notas.get(m);
                      const activa = elegida?.fondo === fondo.id && elegida.mes === m;
                      if (!delMes) {
                        return exigibles.has(m)
                          ? <span key={m} className="pr-1 text-right text-xs font-medium text-error" title={`Falta la nota de ${mesLargo(m)}`}>Falta</span>
                          : <span key={m} className="pr-1 text-right text-xs text-tenue-2" aria-label="Todavía no corresponde">·</span>;
                      }
                      const importe = impuestoDe(delMes);
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={activa}
                          onClick={() => setElegida(activa ? null : { fondo: fondo.id, mes: m })}
                          title={`${mesLargo(m)}: nota ${delMes.map(n => n.numero || '—').join(', ')} (${delMes[0].carpeta})`}
                          className={cn(
                            'h-7 pr-[3px] text-right font-mono cifras rounded-[0.375rem] border text-[0.6875rem] cursor-pointer transition-colors',
                            activa ? 'border-tinta bg-realce text-tinta' : 'border-transparent hover:bg-realce text-tinta',
                          )}
                        >
                          {importe === null ? 'Sin leer' : numero(importe)}
                        </button>
                      );
                    })}
                    <span className="text-right font-mono text-[0.6875rem] font-medium text-tinta cifras">{numero(sumar([...notas.values()].map(impuestoDe)))}</span>
                    <span className={cn('text-right font-mono text-xs cifras', faltan ? 'text-error font-medium' : 'text-tenue')}>{faltan}</span>
                  </div>
                );
              })}
              {filas.length > 0 && (
                <div className="grid items-center h-8 px-3.5 border-t border-linea bg-hundida text-xs text-tenue" style={{ gridTemplateColumns: columnas }}>
                  <span className="sticky left-0 z-10 bg-hundida">Total del mes</span>
                  {meses.map(m => (
                    <span key={m} className="pr-1 text-right font-mono text-[0.6875rem] text-tinta cifras">
                      {numero(sumar(filas.map(f => impuestoDe(f.notas.get(m) || []))))}
                    </span>
                  ))}
                  <span className="text-right font-mono text-[0.6875rem] font-medium text-tinta cifras">
                    {numero(sumar(filas.flatMap(f => [...f.notas.values()].map(impuestoDe))))}
                  </span>
                  <span className="text-right font-mono cifras text-tinta">{faltantesDe(region)}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </Panel>
      {catalogo && (
        <p className="mt-2 text-xs text-tenue">
          Importes en pesos, solo el impuesto (sin comisiones ni IVA). «Falta» = no está la nota de ese mes; los totales no la incluyen.
        </p>
      )}

      {notasElegidas.map(n => (
        <DetalleNota
          key={n.carpeta + n.numero}
          nota={n}
          fondo={catalogo?.fondos.find(f => f.id === n.fondo)}
          onVer={(carpeta, archivo, hoja) => setPdf({ nombre: archivo, clave: `${carpeta}/${archivo}`, hoja: hoja || 1, vez: Date.now() })}
        />
      ))}

      {sinFondo.length > 0 && (
        <>
          <TituloSeccion cantidad={sinFondo.length} detalle="El lector no pudo leer el mes o identificar el fondo: no entran en el cuadro.">
            Notas sin ubicar
          </TituloSeccion>
          {sinFondo.map(n => (
            <DetalleNota
              key={n.carpeta + n.numero + n.total}
              nota={n}
              fondo={catalogo?.fondos.find(f => f.id === n.fondo)}
              onVer={(carpeta, archivo, hoja) => setPdf({ nombre: archivo, clave: `${carpeta}/${archivo}`, hoja: hoja || 1, vez: Date.now() })}
            />
          ))}
        </>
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
