import { useSyncExternalStore } from 'react';
import { guardarClave, leerClave } from '../components/ClaveAcceso';

// Impuestos de ley: notas de debito del banco (gastos y comisiones 002,
// impuesto Ley 25.413 003) de cada fondo, por mes. El catalogo lo arma el
// lector (impuestos_ley.py) con los expedientes auditados y lo sube a R2; la
// API lo devuelve con la clave de acceso. La comparacion la hace el lector
// (V6): aca se muestra.

export interface Renglon { codigo: string; concepto: string; importe: number }

export interface PagoNota {
  pimys: string;
  archivo: string;
  hoja_pimys: number | null;
  hoja_nota: number | null;
  /** La nota hace de PIMyS (no hay PIMyS que comparar). */
  sin_pimys?: boolean;
  /** Codigos de otro PIMyS del mismo pago, que el lector no separa en importes. */
  otros_codigos?: string[];
  pimys_002: number | null;
  pimys_003: number | null;
  /** 002 + 003, o el precio final del PIMyS si no trae el precio por concepto. */
  pimys_total: number | null;
  v6: 'OK' | 'REVISAR' | 'ERROR' | null;
  v6_texto: string | null;
}

export interface Nota {
  carpeta: string;
  fondo: string | null;
  rendicion: string;
  numero: string | null;
  /** '2026-11'. */
  mes: string | null;
  mes_texto: string | null;
  total: number | null;
  /** Lo que debito el banco: impuesto (va al 003), comisiones (al 002) e IVA. */
  impuesto: number | null;
  comisiones: number | null;
  iva: number | null;
  /** Conceptos que el lector no sabe a que codigo van. */
  otros: Renglon[];
  renglones: Renglon[];
  /** Algun renglon devuelve plata (contranota). */
  creditos: boolean;
  /** Renglones leidos en una sola pasada de OCR. */
  debil: boolean;
  pagos: PagoNota[];
}

export interface Fondo { id: string; nombre: string; region: string }

export interface CatalogoImpuestos {
  actualizado: string;
  /** Mes desde el que se cuentan faltantes ('2026-01'). */
  desde: string;
  fondos: Fondo[];
  expedientes: { carpeta: string; fondo: string | null; rendicion: string }[];
  notas: Nota[];
}

interface Estado { catalogo: CatalogoImpuestos | null; cargando: boolean; error: string | null }
let estado: Estado = { catalogo: null, cargando: false, error: null };
const oyentes = new Set<() => void>();
const cambiar = (parcial: Partial<Estado>) => { estado = { ...estado, ...parcial }; oyentes.forEach(f => f()); };

export function useImpuestos(): Estado {
  return useSyncExternalStore(
    aviso => { oyentes.add(aviso); return () => { oyentes.delete(aviso); }; },
    () => estado,
  );
}

export async function cargarImpuestos(forzar = false) {
  const clave = leerClave();
  if (!clave || estado.cargando || (estado.catalogo && !forzar)) return;
  cambiar({ cargando: true, error: null });
  try {
    const r = await fetch('/api/expedientes?catalogo=impuestos', { headers: { 'x-lector-key': clave } });
    if (r.status === 401) {
      guardarClave('');
      cambiar({ error: 'La clave de acceso no es correcta.' });
      return;
    }
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(datos.error || `Error ${r.status}`);
    cambiar({ catalogo: datos as CatalogoImpuestos });
  } catch (e) {
    cambiar({ error: e instanceof Error ? e.message : 'No se pudieron leer las notas del banco.' });
  } finally {
    cambiar({ cargando: false });
  }
}

// ─── Meses ────────────────────────────────────────────────────────────────────

const NOMBRES = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
const LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre',
  'octubre', 'noviembre', 'diciembre'];

/** '2026-11' -> 'Nov' (con el año si no es el de `anio`). */
export function mesCorto(mes: string, anio?: string): string {
  const [a, m] = mes.split('-');
  const nombre = NOMBRES[Number(m) - 1] || mes;
  return anio && a !== anio ? `${nombre} ${a.slice(2)}` : nombre;
}

/** '2026-11' -> 'noviembre de 2026'. */
export function mesLargo(mes: string): string {
  const [a, m] = mes.split('-');
  return `${LARGOS[Number(m) - 1] || mes} de ${a}`;
}

/** Meses que ya tendrian que estar rendidos: de `desde` al mes anterior a
 *  `hoy` (la nota de un mes sale cuando el mes termina). */
export function mesesExigibles(desde: string, hoy = new Date()): string[] {
  const [a0, m0] = desde.split('-').map(Number);
  const fin = hoy.getFullYear() * 12 + hoy.getMonth() - 1;   // mes anterior, en meses desde el año 0
  const meses: string[] = [];
  for (let n = a0 * 12 + (m0 - 1); n <= fin; n++) {
    meses.push(`${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`);
  }
  return meses;
}

// ─── Estado de una nota ───────────────────────────────────────────────────────

export type EstadoNota = 'ok' | 'revisar' | 'error';

/** El peor estado de V6 de sus pagos (lo decide el lector). Un concepto sin
 *  codigo conocido o una contranota quedan, como minimo, para revisar. */
export function estadoDeNota(nota: Nota): EstadoNota {
  const v6 = nota.pagos.map(p => p.v6);
  if (v6.includes('ERROR')) return 'error';
  if (v6.includes('REVISAR') || v6.includes(null) || !nota.pagos.length) return 'revisar';
  if (nota.otros.length || nota.creditos || !nota.mes) return 'revisar';
  return 'ok';
}

const suma = (valores: (number | null)[]) => {
  const leidos = valores.filter((v): v is number => typeof v === 'number');
  return leidos.length ? Math.round(leidos.reduce((a, b) => a + b, 0) * 100) / 100 : null;
};

/** Lo que el PIMyS (o los PIMyS) de la nota imputo al 002, al 003 y en total. */
export function imputadoEnPimys(nota: Nota) {
  return {
    c002: suma(nota.pagos.map(p => p.pimys_002)),
    c003: suma(nota.pagos.map(p => p.pimys_003)),
    total: suma(nota.pagos.map(p => p.pimys_total)),
  };
}

/** Notas de un fondo por mes ('2026-11' -> notas; puede haber mas de una). */
export function notasPorMes(notas: Nota[], fondo: string): Map<string, Nota[]> {
  const mapa = new Map<string, Nota[]>();
  for (const n of notas) {
    if (n.fondo !== fondo || !n.mes) continue;
    mapa.set(n.mes, [...(mapa.get(n.mes) || []), n]);
  }
  return mapa;
}
