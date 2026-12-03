import React, { useState, useEffect, useRef } from 'react';
import { ZoomIn, ZoomOut, RotateCcw, AlertTriangle, Loader2 } from 'lucide-react';
import type { Resaltado } from '../../api/expedientes';

declare global {
  interface Window {
    pdfjsLib: any;
  }
}

interface Props {
  base64: string;
  fileName: string;
  /** Hoja en la que se abre (1, 2, ...). 'vez' cambia en cada pedido, para
   *  volver a ella aunque sea la misma hoja del mismo PDF. */
  pagina?: { n: number; vez: number };
  /** Validacion cuyo ojo abrio el PDF ('V1') y donde estan sus datos en las
   *  hojas (resaltados.py del lector): se pintan en amarillo. */
  validacion?: string;
  resaltados?: Resaltado[];
  /** PDF del pago al que pertenecen los resaltados. Un dato puede estar en
   *  otro PDF del expediente ('archivo', el Libro Diario): se pinta cuando
   *  ese es el que se muestra (fileName) y la tira lleva de uno a otro. */
  archivoDelPago?: string;
  onIrA?: (archivo: string, hoja: number) => void;
}

/** Una caja de un dato sobre su hoja, en fracciones del ancho y el alto. */
interface Marca { dato: string; valor: string; caja: [number, number, number, number]; secundaria?: boolean }

function PageCanvas({ pdf, pageNum, scale, onRendered, marcas }: {
  key?: number; pdf: any; pageNum: number; scale: number; onRendered?: (n: number) => void;
  marcas?: Marca[];
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const renderTaskRef = useRef<any>(null);

  useEffect(() => {
    if (!pdf || !canvasRef.current) return;
    let active = true;

    if (renderTaskRef.current) {
      renderTaskRef.current.cancel();
      renderTaskRef.current = null;
    }

    pdf.getPage(pageNum).then((page: any) => {
      if (!active || !canvasRef.current) return;
      const dpr = window.devicePixelRatio || 1;
      const viewport = page.getViewport({ scale });
      const canvas = canvasRef.current;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      canvas.width = viewport.width * dpr;
      canvas.height = viewport.height * dpr;
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;
      ctx.scale(dpr, dpr);
      const task = page.render({ canvasContext: ctx, viewport });
      renderTaskRef.current = task;
      task.promise.then(
        () => { renderTaskRef.current = null; onRendered?.(pageNum); },
        (err: any) => { if (err.name !== 'RenderingCancelledException') console.error(err); }
      );
    });

    return () => {
      active = false;
      if (renderTaskRef.current) {
        renderTaskRef.current.cancel();
        renderTaskRef.current = null;
      }
    };
  }, [pdf, pageNum, scale]);

  return (
    <div data-pagina={pageNum} className="relative bg-superficie rounded-[0.375rem] shadow-md border border-slate-200 overflow-hidden shrink-0">
      <canvas ref={canvasRef} className="block" />
      {/* Lo que leyo el lector: amarillo fuerte donde el dato lleva su rotulo
          (o no hay otro), suave donde el mismo valor se repite en la hoja. */}
      {marcas?.map((m, i) => {
        const [x0, y0, x1, y1] = m.caja;
        return (
          <div
            key={i}
            title={`${m.dato}: ${m.valor}${m.secundaria ? ' (el mismo valor, en otro lugar de la hoja)' : ''}`}
            className="absolute rounded-[2px]"
            style={{
              left: `calc(${x0 * 100}% - 3px)`, top: `calc(${y0 * 100}% - 2px)`,
              width: `calc(${(x1 - x0) * 100}% + 6px)`, height: `calc(${(y1 - y0) * 100}% + 4px)`,
              background: m.secundaria ? 'rgba(255, 235, 59, 0.28)' : 'rgba(255, 235, 59, 0.75)',
              outline: m.secundaria ? 'none' : '1.5px solid rgba(217, 119, 6, 0.85)',
              mixBlendMode: 'multiply',
            }}
          />
        );
      })}
    </div>
  );
}

export function PdfScrollViewer({ base64, fileName, pagina, validacion, resaltados, archivoDelPago, onIrA }: Props) {
  // PDF en el que esta cada dato; los de este se pintan en sus hojas.
  const archivoDe = (r: Resaltado) => r.archivo ?? archivoDelPago ?? fileName;
  const deEstePdf = resaltados?.filter(r => archivoDe(r) === fileName);
  const [pdf, setPdf] = useState<any>(null);
  // Ir a la hoja pedida. Las hojas se dibujan de a una y cambian de alto al
  // dibujarse: se vuelve a ubicar cada vez que termina una anterior o la
  // misma, hasta que el usuario scrollea por su cuenta.
  const contenedorRef = useRef<HTMLDivElement>(null);
  const objetivoRef = useRef<{ n: number; y?: number } | null>(null);
  // 'y': altura del dato dentro de la hoja (fraccion): queda a la vista, a
  // un tercio del panel, aunque este al pie de la hoja.
  const irAHoja = (n: number, y?: number) => {
    const el = contenedorRef.current?.querySelector<HTMLElement>(`[data-pagina="${n}"]`);
    const cont = contenedorRef.current;
    if (!el || !cont) return;
    const dentro = y === undefined ? 0 : Math.max(0, y * el.offsetHeight - cont.clientHeight * 0.35);
    cont.scrollTop = el.offsetTop - 16 + dentro;   // el contenedor es relative
  };
  /** Altura del primer dato resaltado de la hoja (los que llevan rotulo primero). */
  const alturaEn = (n: number, datos = deEstePdf) => {
    const cajas = (datos || []).flatMap(r => r.cajas.filter(c => c.hoja === n));
    const elegidas = cajas.some(c => !c.secundaria) ? cajas.filter(c => !c.secundaria) : cajas;
    return elegidas.length ? Math.min(...elegidas.map(c => c.caja[1])) : undefined;
  };
  useEffect(() => {
    const y = pagina ? alturaEn(pagina.n) : undefined;
    objetivoRef.current = pagina && (pagina.n > 1 || y !== undefined) ? { n: pagina.n, y } : null;
    if (pagina) irAHoja(pagina.n, y);
  }, [pagina?.vez]);
  const alDibujar = (n: number) => {
    const objetivo = objetivoRef.current;
    if (objetivo && n <= objetivo.n) irAHoja(objetivo.n, objetivo.y);
  };
  const soltar = () => { objetivoRef.current = null; };
  const [totalPages, setTotalPages] = useState(0);
  const [scale, setScale] = useState(1.2);
  const [libLoaded, setLibLoaded] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (window.pdfjsLib) { setLibLoaded(true); return; }
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.min.js';
    script.async = true;
    script.onload = () => {
      window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/2.16.105/pdf.worker.min.js';
      setLibLoaded(true);
    };
    script.onerror = () => setError('No se pudo cargar PDF.js. Comprobá tu conexión.');
    document.body.appendChild(script);
  }, []);

  useEffect(() => {
    if (!libLoaded || !base64) return;
    let active = true;
    setLoading(true);
    setError(null);
    setPdf(null);
    setTotalPages(0);
    try {
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      window.pdfjsLib.getDocument({ data: bytes }).promise.then(
        (doc: any) => {
          if (!active) return;
          setPdf(doc);
          setTotalPages(doc.numPages);
          setLoading(false);
        },
        (err: any) => {
          if (!active) return;
          setError('Error al procesar el PDF.');
          setLoading(false);
        }
      );
    } catch {
      setError('Archivo PDF inválido.');
      setLoading(false);
    }
    return () => { active = false; };
  }, [libLoaded, base64]);

  return (
    <div className="flex flex-col h-full bg-hundida-2">
      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 px-4 py-2 border-b border-slate-200 bg-superficie shrink-0">
        <span className="text-xs text-slate-500 font-medium truncate max-w-[12.5rem]">{fileName}</span>
        <div className="flex items-center gap-1">
          <button onClick={() => setScale(s => Math.max(s - 0.2, 0.6))} disabled={!pdf}
            className="p-1.5 hover:bg-hundida-2 rounded-[0.375rem] text-slate-600 disabled:opacity-30 outline-none" title="Reducir">
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-semibold text-slate-500 font-mono w-10 text-center">{Math.round(scale * 100)}%</span>
          <button onClick={() => setScale(s => Math.min(s + 0.2, 3.0))} disabled={!pdf}
            className="p-1.5 hover:bg-hundida-2 rounded-[0.375rem] text-slate-600 disabled:opacity-30 outline-none" title="Ampliar">
            <ZoomIn className="w-4 h-4" />
          </button>
          <button onClick={() => setScale(1.2)} disabled={!pdf}
            className="ml-1 p-1.5 hover:bg-hundida-2 rounded-[0.375rem] text-slate-600 disabled:opacity-30 outline-none" title="Restablecer">
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
        {totalPages > 0 && (
          <span className="text-xs text-slate-400 font-mono shrink-0">{totalPages} págs.</span>
        )}
      </div>

      {/* Datos de la validacion: cual leyo el lector y en que hoja esta.
          Tocar uno lleva a su hoja. */}
      {resaltados && resaltados.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 px-4 py-2 border-b border-slate-200 bg-superficie shrink-0">
          {validacion && <span className="text-xs font-semibold text-slate-500 font-mono">{validacion}</span>}
          {resaltados.map((r, i) => {
            const hoja = r.cajas.find(c => !c.secundaria)?.hoja ?? r.cajas[0]?.hoja ?? r.hojas[0];
            const aca = archivoDe(r) === fileName;
            const donde = hoja ? `${aca ? '' : `${archivoDe(r).replace(/\.pdf$/i, '')} · `}hoja ${hoja}` : '';
            // 'buscado': el lector no leyo el dato en la factura; el valor es
            // el del SAP y se muestra donde figura (o que no figura).
            const nota = r.buscado
              ? (r.estado === 'ubicado'
                  ? `no se leyó: es el del SAP, que figura en ${donde}${r.sin_rotulo ? ' (no junto a su rótulo: revisar)' : ''}`
                  : 'no se leyó: es el del SAP y no se ubicó en la factura')
              : r.estado === 'no_leido' ? 'no se leyó'
              : r.estado === 'no_ubicado' ? 'sin ubicar en la hoja' : donde;
            const origen = r.ia ? ' · IA' : r.debil ? ' · lectura débil' : '';
            const puedeIr = !!hoja && (aca || !!onIrA);
            return (
              <button
                key={i}
                type="button"
                disabled={!puedeIr}
                onClick={() => {
                  if (!hoja) return;
                  if (aca) { const y = alturaEn(hoja, [r]); objetivoRef.current = { n: hoja, y }; irAHoja(hoja, y); }
                  else onIrA?.(archivoDe(r), hoja);
                }}
                title={r.buscado ? 'El lector no leyó este dato en la factura: buscó en ella el valor que registra SAP. Mirá que esté donde corresponde (el total, el número del comprobante).'
                  : r.estado === 'ubicado' ? `Ir a ${aca ? `la hoja ${hoja}` : `${archivoDe(r).replace(/\.pdf$/i, '')}, hoja ${hoja}`}`
                  : r.estado === 'no_ubicado' ? 'El lector leyó este valor, pero no se encontró escrito así en la hoja'
                  : 'El lector no leyó este dato'}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-[0.375rem] border bg-transparent text-xs text-slate-700 cursor-pointer hover:bg-hundida-2 disabled:cursor-default outline-none ${r.difiere ? 'border-rose-400' : 'border-slate-200'}`}
              >
                <span aria-hidden="true" className="w-2 h-2 rounded-[2px] shrink-0"
                  style={{ background: r.estado === 'ubicado' ? 'rgb(250, 204, 21)' : 'transparent',
                           border: r.estado === 'ubicado' ? '1px solid rgb(202, 138, 4)' : '1px dashed rgb(148, 163, 184)' }} />
                <span className="font-medium">{r.dato}</span>
                {r.valor && <span className="font-mono">{r.valor}</span>}
                {r.difiere && <span className="font-medium text-rose-600">≠ distinto</span>}
                <span className={r.buscado ? 'text-amber-600' : 'text-slate-400'}>{nota}{origen}</span>
              </button>
            );
          })}
        </div>
      )}

      {/* Scrollable pages */}
      <div ref={contenedorRef} onWheel={soltar} onTouchMove={soltar} onMouseDown={soltar}
        className="relative flex-1 overflow-y-auto p-4 flex flex-col items-center gap-4">
        {loading && (
          <div className="flex flex-col items-center justify-center gap-3 mt-20">
            <Loader2 className="w-8 h-8 text-acento animate-spin" />
            <p className="text-sm text-slate-500">Cargando documento...</p>
          </div>
        )}
        {error && (
          <div className="max-w-sm mx-auto mt-16 bg-superficie p-6 rounded-[0.5rem] border border-rose-200 flex flex-col items-center gap-3 text-center caja">
            <AlertTriangle className="w-10 h-10 text-rose-500" />
            <p className="text-sm text-slate-600">{error}</p>
          </div>
        )}
        {pdf && Array.from({ length: totalPages }, (_, i) => i + 1).map(pageNum => (
          <PageCanvas key={pageNum} pdf={pdf} pageNum={pageNum} scale={scale} onRendered={alDibujar}
            marcas={deEstePdf?.flatMap(r => r.cajas.filter(c => c.hoja === pageNum)
              .map(c => ({ dato: r.dato, valor: r.valor, caja: c.caja, secundaria: c.secundaria })))} />
        ))}
      </div>
    </div>
  );
}
