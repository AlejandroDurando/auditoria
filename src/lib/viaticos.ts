import { useSyncExternalStore } from 'react';
import { guardarClave, leerClave } from '../components/ClaveAcceso';

// Viaticos (pedido del usuario 20/12/2026): las Ordenes de Comision de
// Servicios que audita el lector (viaticos.py) y sube a R2 con su PDF. Lo que
// se suma es el Saldo a favor empleado, por tandas en el orden alfabetico de
// los archivos (como se descargan). Los controles los hace el lector: aca se
// muestran.

export interface Control { estado: 'OK' | 'REVISAR' | 'ERROR' | 'No aplica'; detalle: string }

export interface Viatico {
  archivo: string;
  /** Clave del PDF en R2 ('viaticos/<archivo>'). */
  pdf?: string;
  /** Hoja del PDF donde empieza la orden. */
  hoja?: number;
  orden: string | null;
  fecha?: string | null;
  agente: string | null;
  legajo?: string | null;
  encomienda?: string | null;
  destino?: string | null;
  dias?: string | null;
  salida?: string | null;
  liquidado?: number | null;
  anticipo?: number | null;
  /** Saldo a favor empleado; null si el importe no se confirmo. */
  saldo: number | null;
  gastos?: number | null;
  tickets?: number;
  estado: 'OK' | 'REVISAR' | 'ERROR';
  controles: Record<string, Control>;
  /** 'anticipo': el PDF trae solo un anticipo, sin su orden (no se suma). */
  tipo?: 'anticipo' | null;
  /** Modelos de IA que leyeron hojas de ruta y tickets. */
  ia?: string[];
}

export interface CatalogoViaticos { actualizado: string; viaticos: Viatico[] }

interface Estado { catalogo: CatalogoViaticos | null; cargando: boolean; error: string | null }
let estado: Estado = { catalogo: null, cargando: false, error: null };
const oyentes = new Set<() => void>();
const cambiar = (parcial: Partial<Estado>) => { estado = { ...estado, ...parcial }; oyentes.forEach(f => f()); };

export function useViaticos(): Estado {
  return useSyncExternalStore(
    aviso => { oyentes.add(aviso); return () => { oyentes.delete(aviso); }; },
    () => estado,
  );
}

export async function cargarViaticos(forzar = false) {
  const clave = leerClave();
  if (!clave || estado.cargando || (estado.catalogo && !forzar)) return;
  cambiar({ cargando: true, error: null });
  try {
    const r = await fetch('/api/expedientes?catalogo=viaticos', { headers: { 'x-lector-key': clave } });
    if (r.status === 401) {
      guardarClave('');
      cambiar({ error: 'La clave de acceso no es correcta.' });
      return;
    }
    const datos = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(datos.error || `Error ${r.status}`);
    cambiar({ catalogo: datos as CatalogoViaticos });
  } catch (e) {
    cambiar({ error: e instanceof Error ? e.message : 'No se pudieron leer los viáticos.' });
  } finally {
    cambiar({ cargando: false });
  }
}

const sinAcentos = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Orden alfabetico de los archivos, como se descargan (y como los ordena el lector). */
export function ordenAlfabetico(a: Viatico, b: Viatico): number {
  const x = sinAcentos(a.archivo), y = sinAcentos(b.archivo);
  return x < y ? -1 : x > y ? 1 : (a.hoja || 0) - (b.hoja || 0);
}

export interface Totales { cantidad: number; reconocido: number; anticipo: number; saldo: number; sinSaldo: Viatico[] }

/** Totales de una tanda: lo reconocido, los anticipos y el saldo a favor de
 *  los empleados. Los que no tienen el importe confirmado no suman y se listan. */
export function totales(viaticos: Viatico[]): Totales {
  const t: Totales = { cantidad: viaticos.length, reconocido: 0, anticipo: 0, saldo: 0, sinSaldo: [] };
  for (const v of viaticos) {
    if (v.tipo === 'anticipo') { t.cantidad -= 1; continue; }
    if (typeof v.saldo !== 'number') { t.sinSaldo.push(v); continue; }
    t.saldo += v.saldo;
    t.reconocido += v.liquidado || 0;
    t.anticipo += v.anticipo || 0;
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  return { ...t, reconocido: r(t.reconocido), anticipo: r(t.anticipo), saldo: r(t.saldo) };
}
