import React, { useEffect, useMemo, useState } from 'react';
import { Eye, Loader2, RefreshCw } from 'lucide-react';
import { cn, formatCurrency } from '../lib/utils';
import { ClaveAcceso } from './ClaveAcceso';
import { fijarClave, useExpedientesLector } from '../lib/expedientesLector';
import {
  cargarImpuestos, estadoDeNota, imputadoEnPimys, mesCorto, mesLargo, mesesExigibles, notasPorMes, useImpuestos,
  type EstadoNota, type Fondo, type Nota,
} from '../lib/impuestos';
import { VisorPdf } from './ExpedientesLector';
import { BandaError, Encabezado, EstadoBadge, Panel, Pestanas, Punto, TituloSeccion, Vacio, boton } from './ui';

// Impuestos de ley (pedido del usuario 16/12/2026): las notas de debito del
// banco de cada fondo, mes por mes. Un cuadro por region (sucursal): una fila
// por fondo y una columna por mes; la celda dice si la nota esta rendida y un
// clic muestra lo que debito el banco contra lo que imputo el PIMyS, con el
// ojo al PIMyS y a la nota. Todos los fondos tienen que rendirla todos los
// meses: un mes sin nota es un faltante (a veces la rinden al mes siguiente,
// junto con la de ese mes: por eso se cuenta por mes de la nota).

const REGIONES = ['Rafaela', 'Sucursal Noroeste', 'Sucursal Oeste', 'Sucursal Reconquista'] as const;
type Region = typeof REGIONES[number];

const pesos = (v: number | null | undefined) => (typeof v === 'number' ? formatCurrency(v) : '—');
const iguales = (a: number | null, b: number | null) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= 0.01 : null;
const PEOR: Record<EstadoNota, number> = { ok: 0, revisar: 1, error: 2 };
const peor = (notas: Nota[]): EstadoNota =>
  notas.map(estadoDeNota).sort((a, b) => PEOR[b] - PEOR[a])[0] || 'revisar';

/** Renglon 'banco contra PIMyS' del detalle. */
function Comparacion({ rotulo, banco, pimys, nota }: {
  rotulo: string; banco: number | null; pimys?: number | null; nota?: string;
}) {
  const igual = pimys === undefined ? null : iguales(banco, pimys ?? null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_7.5rem_7.5rem_4.5rem] items-center gap-x-3 min-h-8 px-3.5 border-b border-linea-suave last:border-b-0 text-sm">
      <span className="min-w-0 text-tinta-2">{rotulo}{nota && <span className="ml-1.5 text-xs text-tenue">{nota}</span>}</span>
      <span className="text-right font-mono text-tinta cifras">{pesos(banco)}</span>
      <span className="text-right font-mono text-tinta cifras">{pimys === undefined ? '' : pesos(pimys)}</span>
      <span className="justify-self-end">
        {igual === true && <EstadoBadge estado="ok">Igual</EstadoBadge>}
        {igual === false && <EstadoBadge estado="error">Distinto</EstadoBadge>}
      </span>
    </div>
  );
}

function DetalleNota({ nota, fondo, onVer }: {
  nota: Nota; fondo?: Fondo; onVer: (carpeta: string, archivo: string, hoja: number | null) => void;
  key?: React.Key;
}) {
  const pimys = imputadoEnPimys(nota);
  const porConcepto = pimys.c002 !== null || pimys.c003 !== null;
  const estado = estadoDeNota(nota);
  const bancoSinIva = Math.round(((nota.impuesto || 0) + (nota.comisiones || 0)) * 100) / 100;
  const sinPimys = nota.pagos.length > 0 && nota.pagos.every(p => p.sin_pimys);
  const otrosCodigos = [...new Set(nota.pagos.flatMap(p => p.otros_codigos || []))];
  const textoV6 = [...new Set(nota.pagos.map(p => p.v6_texto).filter(Boolean))] as string[];
  return (
    <Panel className="mt-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3.5 py-2.5 border-b border-linea">
        <div className="min-w-0">
          <p className="text-sm font-medium text-tinta">
            {fondo?.nombre || 'Fondo sin identificar'} · {nota.mes ? mesLargo(nota.mes) : nota.mes_texto || 'mes ilegible'}
          </p>
          <p className="text-xs text-tenue">
            Nota de débito N° {nota.numero || '—'} · rendida en {nota.carpeta}
            {nota.debil && ' · renglones leídos por OCR en una sola pasada'}
            {sinPimys && ' · sin PIMyS: la nota hace de PIMyS'}
            {otrosCodigos.length > 0 && ` · el pago trae otro PIMyS (${otrosCodigos.join(', ')}) que no se separa acá`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <EstadoBadge estado={estado} />
          {nota.pagos.map(p => (
            <React.Fragment key={p.pimys + p.archivo}>
              {p.hoja_pimys && (
                <button type="button" className={boton.secundario} onClick={() => onVer(nota.carpeta, p.archivo, p.hoja_pimys)}
                  title="Abrir el PDF en el PIMyS">
                  <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  PIMyS {p.pimys}
                </button>
              )}
              <button type="button" className={boton.secundario} onClick={() => onVer(nota.carpeta, p.archivo, p.hoja_nota)}
                title="Abrir el PDF en la nota del banco">
                <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                Nota del banco
              </button>
            </React.Fragment>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)_7.5rem_7.5rem_4.5rem] gap-x-3 px-3.5 h-8 items-center border-b border-linea text-xs text-tenue">
        <span>Concepto</span>
        <span className="text-right">Banco</span>
        <span className="text-right">PIMyS</span>
        <span />
      </div>
      {porConcepto ? (
        <>
          <Comparacion rotulo="Impuesto Ley 25.413" nota="código 003" banco={nota.impuesto} pimys={pimys.c003} />
          <Comparacion rotulo="Gastos y comisiones" nota="código 002" banco={nota.comisiones} pimys={pimys.c002} />
        </>
      ) : (
        <>
          <Comparacion rotulo="Impuesto Ley 25.413" nota="código 003" banco={nota.impuesto} />
          <Comparacion rotulo="Gastos y comisiones" nota="código 002" banco={nota.comisiones} />
          <Comparacion rotulo="Impuesto y comisiones" nota="el PIMyS no separa los códigos" banco={bancoSinIva} pimys={pimys.total} />
        </>
      )}
      <Comparacion rotulo="IVA" nota="no va en el PIMyS" banco={nota.iva} />
      <Comparacion rotulo="Total debitado" banco={nota.total} />

      {(nota.otros.length > 0 || nota.creditos) && (
        <div className="px-3.5 py-2 border-t border-linea bg-aviso-fondo text-sm text-aviso-tinta">
          {nota.otros.length > 0 && (
            <p>
              Conceptos sin código conocido, comparar con el PIMyS:{' '}
              {nota.otros.map(o => `${o.codigo} ${o.concepto} ${pesos(o.importe)}`).join(' · ')}
            </p>
          )}
          {nota.creditos && <p>La nota trae un renglón que devuelve plata (contranota): revisar si hay una nota de crédito aparte.</p>}
        </div>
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
        {textoV6.length > 0 && (
          <p className="mt-2 text-xs text-tenue">Lector (V6): {textoV6.join(' · ')}</p>
        )}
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
  const columnas = `minmax(9rem,1.4fr) repeat(${Math.max(meses.length, 1)}, minmax(3.25rem,1fr)) 3.5rem`;
  const notasElegidas = elegida ? filas.find(f => f.fondo.id === elegida.fondo)?.notas.get(elegida.mes) || [] : [];
  const sinFondo = (catalogo?.notas || []).filter(n => !n.fondo || !n.mes);

  return (
    <div className="@container" style={pdf && window.innerWidth >= 1024 ? { marginRight: Math.max(0, anchoPdf - 32) } : undefined}>
      <Encabezado
        titulo="Impuestos de ley"
        detalle={catalogo
          ? `Notas de débito del banco: ${catalogo.notas.length} ${catalogo.notas.length === 1 ? 'nota' : 'notas'} en ${catalogo.expedientes.length} expedientes auditados · faltantes desde ${mesLargo(catalogo.desde)}`
          : 'Notas de débito del banco de cada fondo, mes por mes'}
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
            <div className="min-w-[46rem]">
              <div className="grid items-center gap-x-1 h-8 px-3.5 border-b border-linea text-xs text-tenue" style={{ gridTemplateColumns: columnas }}>
                <span>Fondo</span>
                {meses.map(m => <span key={m} className="text-center">{mesCorto(m, anio)}</span>)}
                <span className="text-right">Faltan</span>
              </div>
              {filas.map(({ fondo, notas }) => {
                const faltan = [...exigibles].filter(m => !notas.has(m)).length;
                return (
                  <div key={fondo.id} className="grid items-center gap-x-1 min-h-9 px-3.5 border-b border-linea-suave last:border-b-0 text-sm" style={{ gridTemplateColumns: columnas }}>
                    <span className="min-w-0 truncate text-tinta" title={fondo.nombre}>{fondo.nombre}</span>
                    {meses.map(m => {
                      const delMes = notas.get(m);
                      const activa = elegida?.fondo === fondo.id && elegida.mes === m;
                      if (!delMes) {
                        return exigibles.has(m)
                          ? <span key={m} className="text-center text-xs font-medium text-error" title={`Falta la nota de ${mesLargo(m)}`}>Falta</span>
                          : <span key={m} className="text-center text-xs text-tenue-2" aria-label="Todavía no corresponde">·</span>;
                      }
                      const estado = peor(delMes);
                      return (
                        <button
                          key={m}
                          type="button"
                          aria-pressed={activa}
                          onClick={() => setElegida(activa ? null : { fondo: fondo.id, mes: m })}
                          title={`${mesLargo(m)}: nota ${delMes.map(n => n.numero || '—').join(', ')} (${delMes[0].carpeta})`}
                          className={cn(
                            'h-7 inline-flex items-center justify-center gap-1 rounded-[0.375rem] border text-xs cursor-pointer transition-colors',
                            activa ? 'border-tinta bg-realce text-tinta' : 'border-transparent hover:bg-realce text-tinta-2',
                          )}
                        >
                          <Punto estado={estado} />
                          {delMes.length > 1 ? delMes.length : 'Está'}
                        </button>
                      );
                    })}
                    <span className={cn('text-right font-mono text-xs cifras', faltan ? 'text-error font-medium' : 'text-tenue')}>{faltan}</span>
                  </div>
                );
              })}
              {filas.length > 0 && (
                <div className="grid items-center gap-x-1 h-8 px-3.5 border-t border-linea bg-hundida text-xs text-tenue" style={{ gridTemplateColumns: columnas }}>
                  <span>Faltan en el mes</span>
                  {meses.map(m => {
                    const n = exigibles.has(m) ? filas.filter(f => !f.notas.has(m)).length : 0;
                    return <span key={m} className={cn('text-center font-mono cifras', n > 0 && 'text-error font-medium')}>{exigibles.has(m) ? n : ''}</span>;
                  })}
                  <span className="text-right font-mono cifras text-tinta">{faltantesDe(region)}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </Panel>
      {catalogo && (
        <p className="mt-2 text-xs text-tenue">
          «Falta» = ningún expediente auditado trae la nota de ese mes. Lo anterior a Timbó está en papel y todavía no se cargó.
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
