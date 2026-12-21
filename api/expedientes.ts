// Expedientes auditados por el lector (repo lector-expedientes), leidos de
// los Google Sheets regionales, con la cuenta de servicio del lector; los
// Sheets siguen privados. Solo escribe en la pestaña 'Comentarios'. Pide la clave LECTOR_ACCESS_KEY en el
// encabezado 'x-lector-key'.
//
// Variables de entorno (Vercel):
//   GOOGLE_SA_EMAIL, GOOGLE_SA_PRIVATE_KEY      cuenta de servicio del lector
//   SHEET_ID_RAFAELA, SHEET_ID_NOROESTE, SHEET_ID_OESTE, SHEET_ID_RECONQUISTA (opcional)
//   LECTOR_ACCESS_KEY                           clave que pide la vista
//   R2_ACCOUNT_ID, R2_BUCKET, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY
//                                               PDF y catalogo de matriculas en Cloudflare R2
//                                               (token de solo lectura)
//
// GET /api/expedientes            -> { expedientes }
// GET /api/expedientes?pdf=<clave> -> { url } firmada, vence en PDF_VENCE segundos,
//                                     y { resaltados } del PDF si el lector los subio
// GET /api/expedientes?catalogo=1 -> catalogo de matriculas (Matriculador)
// GET /api/expedientes?catalogo=guia -> guia telefonica interna
// GET /api/expedientes?catalogo=impuestos -> notas de debito del banco (Impuestos de ley)
// GET /api/expedientes?catalogo=viaticos -> ordenes de comision auditadas (Viaticos)
// POST /api/expedientes?comentario  {expediente, pimys, texto, autor} -> { comentarios } del pago
// POST /api/expedientes?comentario  {expediente, pimys, borrar: <id>}  -> idem, sin ese comentario
//
// Comentarios de los pagos: pestaña 'Comentarios' del Sheet de la region
// (Id, Expediente, PIMyS, Texto, Autor, Fecha). El lector no la toca.

import crypto, { createHash, timingSafeEqual } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { JWT } from 'google-auth-library';
import type { AuditResult, PaymentData, ValidationResult } from '../src/lib/gemini';

export interface ArchivoPdf {
  nombre: string;
  clave: string;
  tamano: number;
  /** 'caratula' | 'pago' | 'libro_diario' | 'balance' | 'otro', del indice del lector. */
  tipo?: string;
  /** Pagos: primera hoja de cada documento ({pimys: 1, factura: 3, arca: 4, ...}),
   *  para abrir el PDF en la hoja que usa cada validacion. */
  hojas?: Record<string, number>;
}

/** Donde esta en el PDF un dato que uso una validacion (resaltados.py del
 *  lector, '<carpeta>/resaltados.json' en R2). Las cajas van en fracciones
 *  del ancho y alto de la hoja. */
export interface Resaltado {
  dato: string;
  valor: string;
  /** 'ubicado' | 'no_ubicado' (se leyo pero no aparece en la hoja) | 'no_leido' */
  estado: string;
  /** Hojas del documento del que sale el dato (1, 2, ...). */
  hojas: number[];
  cajas: Array<{ hoja: number; caja: [number, number, number, number]; secundaria?: boolean }>;
  ia?: boolean;
  debil?: boolean;
  /** El dato esta en otro PDF del expediente (el Libro Diario), no en el del pago. */
  archivo?: string;
  /** No es igual al otro dato de la validacion (codigo del Libro distinto del
   *  del PIMyS). Aviso del visor: el estado lo da la validacion. */
  difiere?: boolean;
  /** Dato de la factura que el lector NO leyo: 'valor' es el del SAP, que la
   *  validacion busco en el texto de la factura (verificar buscando). */
  buscado?: boolean;
  /** El valor buscado figura en la factura, pero no junto al rotulo del dato
   *  (puede ser un subtotal o una cuota). */
  sin_rotulo?: boolean;
}
/** Por validacion ('V1', 'V6', ...). */
export type ResaltadosPdf = Record<string, Resaltado[]>;

export interface ExpedienteLector {
  id: string;
  carpeta?: string;
  archivos: ArchivoPdf[];
  region: string;
  hoja: string;
  expediente: string;
  rendicion: string;
  fecha?: string;
  responsable?: string;
  auditado?: string;
  estado: string;
  nPagos: number;
  result: AuditResult;
  /** Comentarios por N° de PIMyS del pago. */
  comentarios?: Record<string, Comentario[]>;
}

export interface Comentario {
  id: string;
  texto: string;
  autor?: string;
  /** ISO 8601. */
  fecha: string;
}

type Celda = string | number | boolean | null | undefined;
type Fila = Celda[];

const SUFIJO_DETALLE = ' — Detalle';
// CARATULA: observacion del usuario sobre la caratula (verificados.json del lector, FF 64 Compras).
const VALIDACIONES_EXPEDIENTE = new Set(['V14', 'V15', 'V16', 'V17', 'CARATULA']);

const REGIONES: Array<{ region: string; env: string }> = [
  { region: 'Rafaela', env: 'SHEET_ID_RAFAELA' },
  { region: 'Sucursal Noroeste', env: 'SHEET_ID_NOROESTE' },
  { region: 'Sucursal Oeste', env: 'SHEET_ID_OESTE' },
  { region: 'Sucursal Reconquista', env: 'SHEET_ID_RECONQUISTA' },
];

// ─── Conversion de las filas del Sheet ────────────────────────────────────────

const texto = (c: Celda): string => (c == null ? '' : String(c)).trim();

function numero(c: Celda): number | undefined {
  if (typeof c === 'number') return c;
  const t = texto(c);
  if (!t) return undefined;
  const n = Number(t.replace(/\./g, '').replace(',', '.'));
  return isNaN(n) ? undefined : n;
}

/** '$1.154.132,92' -> 1154132.92 */
function pesos(t: string): number | undefined {
  const n = Number(t.replace(/[$\s.]/g, '').replace(',', '.'));
  return isNaN(n) ? undefined : n;
}

function estadoAStatus(estado: string): ValidationResult['status'] {
  const e = estado.toUpperCase();
  if (e === 'OK') return 'pass';
  if (e === 'ERROR') return 'fail';
  return 'warning';
}

/** Bloques de una pestaña: cada uno empieza con 'EXPEDIENTE ...' en la columna A. */
function bloques(filas: Fila[]): Map<string, Fila[]> {
  const salida = new Map<string, Fila[]>();
  let actual: Fila[] | null = null;
  for (const fila of filas) {
    const a = texto(fila[0]);
    if (a.startsWith('EXPEDIENTE ')) {
      actual = [fila];
      salida.set(a, actual);
    } else if (actual) {
      actual.push(fila);
    }
  }
  return salida;
}

/** 'EXPEDIENTE 2026-00047111 · FF N° 219' -> ['2026-00047111', '219'] */
function partesClave(clave: string): [string, string] {
  const m = clave.match(/^EXPEDIENTE\s+(.+?)\s+·\s+FF\s+N°\s+(.+)$/);
  return m ? [m[1], m[2]] : [clave.replace(/^EXPEDIENTE\s+/, ''), ''];
}

/** 'Fecha: 02/09/2026 · Responsable: 72146 - Malier ... · 5 pagos · Auditado: 30/09/2026 22:30' */
function datosCabecera(datos: string) {
  const campo = (rotulo: string) => {
    const m = datos.match(new RegExp(`${rotulo}:\\s*([^·]+)`));
    const v = m ? m[1].trim() : '';
    return v && v !== '—' ? v : undefined;
  };
  return { fecha: campo('Fecha'), responsable: campo('Responsable'), auditado: campo('Auditado') };
}

/** Datos numericos del bloque del resumen: carátula, totales e importe de cada pago. */
function leerResumen(bloque: Fila[]) {
  let montoAsignado: number | undefined;
  let saldoBanco: number | undefined;
  const totales: { balance?: number; libro?: number; suma?: number } = {};
  const importes: Array<number | undefined> = [];
  let enPagos = false;
  for (const fila of bloque.slice(1)) {
    const a = texto(fila[0]);
    if (a.startsWith('Monto asignado')) {
      montoAsignado = numero(fila[1]);
      saldoBanco = numero(fila[3]);
    } else if (a.startsWith('Total a reponer')) {
      totales.balance = numero(fila[2]);
      totales.libro = numero(fila[4]);
      totales.suma = numero(fila[6]);
    } else if (a === 'PIMyS' && texto(fila[1]) === 'Proveedor') {
      enPagos = true;
    } else if (enPagos) {
      if (/^V\d+$/.test(a) || fila.every(c => !texto(c))) {
        enPagos = false;
      } else {
        importes.push(numero(fila[2]));
      }
    }
  }
  return { montoAsignado, saldoBanco, totales, importes };
}

/** Codigos de gasto que nombra el texto de V3: 'PIMyS 401, 418 - Libro Diario
 *  401' y '202 en el Libro Diario' (aviso de Patrimonio); en los bloques
 *  exportados antes del 18/12/2026, 'Codigo 401 - Repuestos ...'. */
export function codigosDeTexto(texto: string): string[] {
  const cods: string[] = [];
  const patron = /(?:C[oó]digo|PIMyS|Libro Diario) (\d{3}(?:(?:, | y | o )\d{3})*)\b|\b(\d{3}) en el (?:PIMyS|Libro Diario)/g;
  for (const m of texto.matchAll(patron)) cods.push(...(m[1] ? m[1].split(/\D+/) : [m[2]]));
  return [...new Set(cods)];
}

/** 'El balance cuadra: $4.500.000,00 - $3.925.117,25 = $574.882,75 (declarado: $574.882,75)' */
function cuentaV14(detalle: string) {
  const m = detalle.match(/(\$[\d.,]+)\s*-\s*(\$[\d.,]+)\s*=\s*(-?\$[\d.,]+)/);
  if (!m) return {};
  const calculado = pesos(m[3].replace('-', ''));
  return {
    pendiente: pesos(m[2]),
    calculado: calculado === undefined ? undefined : (m[3].startsWith('-') ? -calculado : calculado),
  };
}

export function convertirExpediente(region: string, hoja: string, clave: string,
                                    detalle: Fila[], resumen: Fila[] | undefined): ExpedienteLector {
  const [expediente, rendicion] = partesClave(clave);
  const cabecera = detalle[0];
  let estado = texto(cabecera[4]);
  let ajustado = false;
  const { fecha, responsable, auditado } = datosCabecera(texto(cabecera[5]));
  const { montoAsignado, saldoBanco, totales, importes } = leerResumen(resumen || []);

  const carpeta = texto(cabecera[6]) || undefined;
  const pagos: PaymentData[] = [];
  const archivoDePago: Array<string | undefined> = [];
  const deExpediente: Record<string, ValidationResult> = {};
  let rotacion: AuditResult['rotacion'];
  for (const fila of detalle.slice(1)) {
    const id = texto(fila[2]);
    if (id === 'PAGO') {
      const leido = texto(fila[5]).match(/Leido por OCR:\s*(.+)$/);
      pagos.push({
        orderNumber: texto(fila[1]),
        providerName: texto(fila[3]),
        amount: importes[pagos.length] ?? NaN,
        validations: [],
        leidoPorOcr: leido ? leido[1].trim() : undefined,
      });
      archivoDePago.push(texto(fila[6]) || undefined);
      continue;
    }
    if (id === 'ROT') {
      // 'Afectan el indice: $794.800,34 (6 pagos) | No afectan: 514
      // Prosumidores $42.722,73 (1 pago)' (exportar_sheet.texto_rotacion).
      const t = texto(fila[5]);
      const af = t.match(/Afectan el indice: (\$\s?[\d.,]+) \((\d+) pagos?\)/);
      const no = [...t.matchAll(/No afectan: (\d{3}) ([^$|]*?) (\$\s?[\d.,]+) \((\d+) pagos?\)/g)];
      if (af && no.length) {
        rotacion = {
          afecta: pesos(af[1]) ?? 0,
          pagosAfecta: Number(af[2]),
          noAfecta: no.map(m => ({ codigo: m[1], concepto: m[2].trim(), importe: pesos(m[3]) ?? 0, pagos: Number(m[4]) })),
          aviso: /Falta el importe/.test(t) ? 'Falta el importe de algún pago: verificar.' : undefined,
        };
      }
      continue;
    }
    if (!/^[VD]\d+$/.test(id) && !VALIDACIONES_EXPEDIENTE.has(id)) continue;
    const v: ValidationResult = {
      id: id.toLowerCase(),
      title: texto(fila[3]),
      status: estadoAStatus(texto(fila[4])),
      observations: texto(fila[5]),
    };
    // Pago fuera de la vigencia ARCA: no se observa (decision del usuario,
    // 03/11/2026). Los bloques exportados antes lo traen en REVISAR.
    if (id === 'V9' && v.status === 'warning' && /esta fuera de la vigencia/.test(v.observations)) {
      v.status = 'pass';
      ajustado = true;
    }
    // Codigos de gasto del PIMyS, para mostrarlos junto al numero.
    if (id === 'V3' && pagos.length) {
      const cods = codigosDeTexto(v.observations);
      if (cods.length) pagos[pagos.length - 1].codigos = cods;
    }
    if (VALIDACIONES_EXPEDIENTE.has(id)) deExpediente[id] = v;
    else if (pagos.length) pagos[pagos.length - 1].validations.push(v);
  }

  // Sin importe en el resumen (factura leida por OCR): el que cita V6
  // ('Importe: $70.500,01 ...').
  for (const p of pagos) {
    if (Number.isFinite(p.amount)) continue;
    const v6 = p.validations.find(v => v.id === 'v6');
    // Texto nuevo: '$70.500,01 = SAP.' o 'IMPORTE DISTINTO: Factura $70.500,01 - SAP ...';
    // el de antes, 'Importe: $70.500,01 ...'.
    const m = v6?.observations.match(/(?:Importe:?\s*|^|: Factura |: Nota )(\$\s?[\d.,]*\d)/);
    const n = m ? pesos(m[1]) : undefined;
    if (n !== undefined) p.amount = n;
  }

  // Vales de combustible o de ruedas que el lector leyo con IA: V10 los
  // nombra ('Vale N° 18146 - PRECIO TOTAL: $51.801,60', 'Letra no legible en
  // vale N° 18146') y la pagina los muestra en su seccion.
  for (const p of pagos) {
    const v10 = p.validations.find(v => v.id === 'v10')?.observations || '';
    const vales: NonNullable<PaymentData['vales']> = [];
    // El precio va como numero ('190000.00', igual que el dashboard) y el
    // detalle que leyo Gemini viene entre « ».
    for (const m of v10.matchAll(/Vale N° (\S+) - PRECIO TOTAL: (\$\s?\d[\d.]*,\d{2})(?: - Detalle: «([^»]*)»)?/g)) {
      const n = pesos(m[2]);
      vales.push({ numero: m[1], precioTotal: n !== undefined ? n.toFixed(2) : undefined, legible: n !== undefined,
                   textoExtraido: m[3] });
    }
    for (const m of v10.matchAll(/Letra no legible en vale N° ([^.\s]+(?: numero)?)(?: - Detalle: «([^»]*)»)?/g)) {
      vales.push({ numero: m[1], legible: false, textoExtraido: m[2] });
    }
    if (vales.length) p.vales = vales;
  }

  // Con un V9 corregido, el estado guardado en el Sheet ya no vale: se
  // recalcula con las validaciones corregidas (FF 60 Compras: decia REVISAR
  // y todos los pagos quedaban en verde).
  if (ajustado) {
    const todas = [...pagos.flatMap(p => p.validations), ...Object.values(deExpediente)];
    estado = todas.some(v => v.status === 'fail') ? 'ERROR'
      : todas.some(v => v.status === 'warning') ? 'REVISAR' : 'OK';
  }

  // V14 y V16 van a su lugar en el Balance si dieron OK o ERROR; un REVISAR,
  // y V15 y V17, a la lista de validaciones del expediente.
  const otras: ValidationResult[] = [];
  const v14 = deExpediente.V14;
  const v16 = deExpediente.V16;
  const cuenta = v14 ? cuentaV14(v14.observations) : {};
  const result: AuditResult = {
    mode: 'Expedientes',
    payments: pagos,
    overallSummary: '',
    totalAmount: totales.libro ?? totales.balance ?? totales.suma,
    expedienteNumero: expediente,
    expedienteFecha: fecha,
    fondoFijoNumero: rendicion ? `FF N° ${rendicion}` : undefined,
    agenciaSucursal: hoja,
    responsable,
    rotacion,
  };
  if (v14 || montoAsignado !== undefined) {
    result.balance_inversion = {
      presente: true,
      monto_asignado: montoAsignado,
      saldo_banco_declarado: saldoBanco,
      total_pendiente: cuenta.pendiente,
      saldo_banco_calculado: cuenta.calculado,
      rendiciones_pendientes: totales.balance !== undefined && rendicion
        ? [{ numero: `${rendicion} (esta rendición)`, importe: totales.balance }]
        : [],
    };
    if (v14 && v14.status !== 'warning') {
      result.balance_inversion.validacion_v14 = {
        resultado: v14.status === 'pass' ? 'ok' : 'error',
        detalle: v14.observations,
      };
    }
    if (v16 && v16.status !== 'warning') {
      result.balance_inversion.conciliacion_total = {
        importe_balance: totales.balance,
        importe_libro_diario: totales.libro,
        suma_pagos_bancarios: totales.suma,
        coinciden: v16.status === 'pass',
        detalle: v16.observations,
      };
    }
  }
  for (const id of ['V14', 'V15', 'V16', 'V17', 'CARATULA']) {
    const v = deExpediente[id];
    if (!v) continue;
    const ubicada = (id === 'V14' && result.balance_inversion?.validacion_v14)
      || (id === 'V16' && result.balance_inversion?.conciliacion_total);
    if (!ubicada) otras.push(v);
  }
  if (otras.length) result.validacionesExpediente = otras;

  return {
    id: `${region}|${hoja}|${clave}`,
    carpeta, archivos: [], archivoDePago,
    region, hoja, expediente, rendicion, fecha, responsable, auditado,
    estado, nPagos: pagos.length, result,
  } as ExpedienteLector;
}

// ─── Google Sheets ────────────────────────────────────────────────────────────

// Lectura y escritura: los comentarios se guardan en el Sheet.
async function token(): Promise<string> {
  const email = process.env.GOOGLE_SA_EMAIL;
  const key = (process.env.GOOGLE_SA_PRIVATE_KEY || '').replace(/\\n/g, '\n');
  if (!email || !key) throw new Error('Faltan GOOGLE_SA_EMAIL o GOOGLE_SA_PRIVATE_KEY.');
  const jwt = new JWT({ email, key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
  const { token: t } = await jwt.getAccessToken();
  if (!t) throw new Error('No se obtuvo el token de Google.');
  return t;
}

async function getJson(url: string, t: string, init?: { method: string; body: unknown }) {
  const r = await fetch(url, init
    ? { method: init.method, headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) }
    : { headers: { Authorization: `Bearer ${t}` } });
  if (!r.ok) throw new Error(`Google Sheets respondio ${r.status}`);
  return r.json();
}

async function leerPlanilla(region: string, id: string, t: string): Promise<ExpedienteLector[]> {
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
  const meta = await getJson(`${base}?fields=sheets.properties.title`, t);
  const titulos: string[] = (meta.sheets || []).map((s: any) => s.properties.title);
  const detalles = titulos.filter(x => x.endsWith(SUFIJO_DETALLE));
  if (!detalles.length) return [];
  const rangos = detalles.flatMap(d => {
    const hoja = d.slice(0, -SUFIJO_DETALLE.length);
    return titulos.includes(hoja) ? [`'${d}'!A:G`, `'${hoja}'!A:N`] : [`'${d}'!A:G`];
  });
  if (titulos.includes(HOJA_COMENTARIOS)) rangos.push(`'${HOJA_COMENTARIOS}'!A:F`);
  const params = new URLSearchParams({ valueRenderOption: 'UNFORMATTED_VALUE' });
  rangos.forEach(r => params.append('ranges', r));
  const datos = await getJson(`${base}/values:batchGet?${params}`, t);
  const valores = new Map<string, Fila[]>();
  for (const vr of datos.valueRanges || []) {
    const hoja = String(vr.range).replace(/^'?(.*?)'?!.*$/, '$1').replace(/''/g, "'");
    valores.set(hoja, vr.values || []);
  }

  const comentarios = comentariosDe(valores.get(HOJA_COMENTARIOS) || []);
  const salida: ExpedienteLector[] = [];
  for (const d of detalles) {
    const hoja = d.slice(0, -SUFIJO_DETALLE.length);
    const resumen = bloques(valores.get(hoja) || []);
    for (const [clave, bloque] of bloques(valores.get(d) || [])) {
      const e = convertirExpediente(region, hoja, clave, bloque, resumen.get(clave));
      if (comentarios.has(e.id)) e.comentarios = comentarios.get(e.id);
      salida.push(e);
    }
  }
  return salida;
}

// ─── Comentarios de los pagos ─────────────────────────────────────────────────

const HOJA_COMENTARIOS = 'Comentarios';
const ENCABEZADO_COMENTARIOS = ['Id', 'Expediente', 'PIMyS', 'Texto', 'Autor', 'Fecha'];
const MAX_COMENTARIO = 2000;

/** Filas de la pestaña -> {expediente: {pimys: [comentarios en orden]}}. Las
 *  filas borradas quedan vacias y se saltean. */
function comentariosDe(filas: Fila[]): Map<string, Record<string, Comentario[]>> {
  const salida = new Map<string, Record<string, Comentario[]>>();
  for (const fila of filas.slice(1)) {
    const [id, exp, pimys, txt, autor, fecha] = fila.map(texto);
    if (!id || !exp || !txt) continue;
    if (!salida.has(exp)) salida.set(exp, {});
    const porPago = salida.get(exp)!;
    (porPago[pimys] ||= []).push({ id, texto: txt, autor: autor || undefined, fecha });
  }
  return salida;
}

/** Sheet de la region del expediente ('Rafaela|Ag. Rafaela Norte|EXPEDIENTE ...'). */
function planillaDe(expediente: string): string | undefined {
  const region = expediente.split('|')[0];
  const env = REGIONES.find(r => r.region === region)?.env;
  return env ? process.env[env] : undefined;
}

async function filasComentarios(base: string, t: string): Promise<Fila[] | null> {
  const meta = await getJson(`${base}?fields=sheets.properties.title`, t);
  const titulos: string[] = (meta.sheets || []).map((s: any) => s.properties.title);
  if (!titulos.includes(HOJA_COMENTARIOS)) return null;
  const datos = await getJson(`${base}/values/${encodeURIComponent(`'${HOJA_COMENTARIOS}'!A:F`)}`, t);
  return datos.values || [];
}

async function guardarComentario(cuerpo: any): Promise<{ estado: number; datos: unknown }> {
  const expediente = typeof cuerpo?.expediente === 'string' ? cuerpo.expediente : '';
  const pimys = typeof cuerpo?.pimys === 'string' ? cuerpo.pimys.trim() : '';
  const id = planillaDe(expediente);
  if (!id || !pimys) return { estado: 400, datos: { error: 'Comentario no valido.' } };
  const t = await token();
  const base = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(id)}`;
  let filas = await filasComentarios(base, t);

  if (typeof cuerpo.borrar === 'string') {
    // Se vacia la fila (no se corre el resto): las demas no cambian de lugar.
    const n = (filas || []).findIndex((f, i) => i > 0 && texto(f[0]) === cuerpo.borrar
      && texto(f[1]) === expediente);
    if (n > 0) {
      await getJson(`${base}/values/${encodeURIComponent(`'${HOJA_COMENTARIOS}'!A${n + 1}:F${n + 1}`)}:clear`, t,
        { method: 'POST', body: {} });
      filas![n] = [];
    }
  } else {
    const txt = typeof cuerpo.texto === 'string' ? cuerpo.texto.trim().slice(0, MAX_COMENTARIO) : '';
    const autor = typeof cuerpo.autor === 'string' ? cuerpo.autor.trim().slice(0, 60) : '';
    if (!txt) return { estado: 400, datos: { error: 'El comentario está vacío.' } };
    const fila = [crypto.randomUUID(), expediente, pimys, txt, autor, new Date().toISOString()];
    const nuevas: Fila[] = [fila];
    if (!filas) {
      await getJson(`${base}:batchUpdate`, t, { method: 'POST', body: {
        requests: [{ addSheet: { properties: { title: HOJA_COMENTARIOS, gridProperties: { frozenRowCount: 1 } } } }],
      } });
      filas = [ENCABEZADO_COMENTARIOS];
      nuevas.unshift(ENCABEZADO_COMENTARIOS);
    }
    // RAW: un texto que empieza con '=' no se toma como formula.
    await getJson(`${base}/values/${encodeURIComponent(`'${HOJA_COMENTARIOS}'!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`, t,
      { method: 'POST', body: { values: nuevas } });
    filas.push(fila);
  }
  const comentarios = comentariosDe(filas || []).get(expediente)?.[pimys] || [];
  return { estado: 200, datos: { comentarios } };
}

// ─── PDF en Cloudflare R2 ─────────────────────────────────────────────────────

const PDF_VENCE = 300;

function r2() {
  const { R2_ACCOUNT_ID: cuenta, R2_BUCKET: bucket, R2_ACCESS_KEY_ID: id, R2_SECRET_ACCESS_KEY: secreto } = process.env;
  if (!cuenta || !bucket || !id || !secreto) return null;
  return {
    base: `https://${cuenta}.r2.cloudflarestorage.com/${bucket}`,
    cliente: new AwsClient({ accessKeyId: id, secretAccessKey: secreto, service: 's3', region: 'auto' }),
  };
}

const rutaR2 = (clave: string) => clave.split('/').map(encodeURIComponent).join('/');

/** Todos los PDF del bucket, agrupados por carpeta ('FF N° 219 Las Rosas'). */
async function listarPdfs(): Promise<Map<string, ArchivoPdf[]>> {
  const salida = new Map<string, ArchivoPdf[]>();
  const cfg = r2();
  if (!cfg) return salida;
  let continuacion: string | undefined;
  do {
    const url = new URL(cfg.base);
    url.searchParams.set('list-type', '2');
    if (continuacion) url.searchParams.set('continuation-token', continuacion);
    const r = await cfg.cliente.fetch(url.toString());
    if (!r.ok) throw new Error(`R2 respondio ${r.status}`);
    const xml = await r.text();
    const sinEntidades = (t: string) => t.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"').replace(/&apos;/g, "'");
    for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
      const clave = sinEntidades((m[1].match(/<Key>([\s\S]*?)<\/Key>/) || [])[1] || '');
      const tamano = Number((m[1].match(/<Size>(\d+)<\/Size>/) || [])[1] || 0);
      const corte = clave.indexOf('/');
      if (corte < 0 || !/\.pdf$/i.test(clave)) continue;
      const carpeta = clave.slice(0, corte);
      if (!salida.has(carpeta)) salida.set(carpeta, []);
      salida.get(carpeta)!.push({ nombre: clave.slice(corte + 1), clave, tamano });
    }
    continuacion = /<IsTruncated>true<\/IsTruncated>/.test(xml)
      ? sinEntidades((xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/) || [])[1] || '')
      : undefined;
  } while (continuacion);
  return salida;
}

const sinAcentos = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Carpeta del expediente: la que anoto el lector o, en los bloques
 *  exportados antes de la columna PDF, la del numero de rendicion cuyo nombre
 *  comparte una palabra con la pestaña ('FF N° 84 Ag Rafaela' / 'Ag. Rafaela'). */
function carpetaDe(e: ExpedienteLector, carpetas: string[]): string | undefined {
  if (e.carpeta && carpetas.includes(e.carpeta)) return e.carpeta;
  const nro = e.rendicion.replace(/\D/g, '').replace(/^0+/, '');
  const candidatas = carpetas.filter(c => {
    const m = c.match(/^FF\s+N°\s*0*(\d+)\s/);
    return m && m[1] === nro;
  });
  if (candidatas.length <= 1) return candidatas[0];
  const palabras = sinAcentos(e.hoja).split(/[^a-z]+/).filter(p => p.length > 3);
  return candidatas.find(c => palabras.some(p => sinAcentos(c).includes(p)));
}

/** Orden de los documentos de cada carpeta segun el lector (catalogo/documentos.json):
 *  carátula, pagos en el orden de la carpeta, Libro Diario y Balance. */
type DocIndice = { nombre: string; tipo: string; hojas?: Record<string, number> };

async function leerIndice(): Promise<Record<string, DocIndice[]>> {
  const cfg = r2();
  if (!cfg) return {};
  const r = await cfg.cliente.fetch(`${cfg.base}/${rutaR2('catalogo/documentos.json')}`);
  return r.ok ? r.json() : {};
}

/** Los PDF de la carpeta en el orden del indice, con su tipo. Los que el
 *  indice no nombra (expediente auditado antes del indice) van al final. */
function ordenar(archivos: ArchivoPdf[], indice?: DocIndice[]): ArchivoPdf[] {
  if (!indice?.length) return archivos;
  const pos = new Map(indice.map((d, i) => [d.nombre, i] as const));
  const doc = new Map(indice.map(d => [d.nombre, d] as const));
  return [...archivos]
    .map(a => ({ ...a, tipo: doc.get(a.nombre)?.tipo, hojas: doc.get(a.nombre)?.hojas }))
    .sort((a, b) => (pos.get(a.nombre) ?? 1e9) - (pos.get(b.nombre) ?? 1e9));
}

function asociarPdfs(expedientes: ExpedienteLector[], pdfs: Map<string, ArchivoPdf[]>,
                     indice: Record<string, DocIndice[]> = {}) {
  const carpetas = [...pdfs.keys()];
  for (const e of expedientes as Array<ExpedienteLector & { archivoDePago?: Array<string | undefined> }>) {
    const carpeta = carpetaDe(e, carpetas);
    e.archivos = carpeta ? ordenar(pdfs.get(carpeta) || [], indice[carpeta]) : [];
    e.result.payments.forEach((p, i) => {
      let idx = e.archivos.findIndex(a => a.nombre === e.archivoDePago?.[i]);
      if (idx < 0 && !e.archivoDePago?.[i] && p.providerName) {
        // Bloques exportados antes de la columna PDF: el proveedor sale del
        // nombre del archivo, asi que se busca el unico archivo que empieza
        // con el. Dos archivos del mismo proveedor: no se elige ninguno.
        const prov = sinAcentos(p.providerName);
        const posibles = e.archivos.map((a, j) => [sinAcentos(a.nombre), j] as const)
          .filter(([n]) => n.startsWith(prov));
        if (posibles.length === 1) idx = posibles[0][1];
      }
      if (idx >= 0) { p.sourceFileIdx = idx; p.pageNumber = 1; }
    });
    delete e.archivoDePago;
  }
}

async function urlFirmada(clave: string): Promise<string | null> {
  const cfg = r2();
  if (!cfg) return null;
  const url = new URL(`${cfg.base}/${rutaR2(clave)}`);
  url.searchParams.set('X-Amz-Expires', String(PDF_VENCE));
  const firmado = await cfg.cliente.sign(url.toString(), { method: 'GET', aws: { signQuery: true } });
  return firmado.url;
}

/** Resaltados de un PDF ('FF N° 397 Suc Oeste/Pago.pdf'): los del archivo
 *  dentro de '<carpeta>/resaltados.json'. Sin ese objeto, undefined. */
async function leerResaltados(clave: string): Promise<ResaltadosPdf | undefined> {
  const cfg = r2();
  if (!cfg) return undefined;
  const corte = clave.indexOf('/');
  const r = await cfg.cliente.fetch(`${cfg.base}/${rutaR2(`${clave.slice(0, corte)}/resaltados.json`)}`);
  if (!r.ok) return undefined;
  const datos = await r.json() as { archivos?: Record<string, ResaltadosPdf> };
  return datos.archivos?.[clave.slice(corte + 1)];
}

// ─── Catálogos (Matriculador y guía telefónica) ───────────────────────────────
// Los arma y los sube a R2 el lector (matriculas.py, guia.py): este repo es
// publico y esos datos no van aca. Se devuelven enteros y la busqueda se hace
// en el navegador.
const CATALOGOS: Record<string, { clave: string; nombre: string; comando: string }> = {
  matriculas: { clave: 'catalogo/matriculas.json', nombre: 'el catálogo de matrículas', comando: 'python3 matriculas.py' },
  guia: { clave: 'catalogo/guia.json', nombre: 'la guía telefónica', comando: 'python3 guia.py' },
  impuestos: { clave: 'catalogo/impuestos.json', nombre: 'el catálogo de notas del banco', comando: 'python3 impuestos_ley.py' },
  viaticos: { clave: 'catalogo/viaticos.json', nombre: 'el catálogo de viáticos', comando: 'python3 viaticos.py' },
};

async function leerCatalogo(nombre: string): Promise<{ estado: number; cuerpo: string }> {
  const catalogo = CATALOGOS[nombre] ?? CATALOGOS.matriculas;
  const cfg = r2();
  if (!cfg) return { estado: 500, cuerpo: JSON.stringify({ error: 'Falta configurar R2.' }) };
  const r = await cfg.cliente.fetch(`${cfg.base}/${rutaR2(catalogo.clave)}`);
  if (r.status === 404) {
    return { estado: 404, cuerpo: JSON.stringify({ error: `Todavía no se subió ${catalogo.nombre} (${catalogo.comando} en el lector).` }) };
  }
  if (!r.ok) return { estado: 502, cuerpo: JSON.stringify({ error: `No se pudo leer ${catalogo.nombre}.` }) };
  return { estado: 200, cuerpo: await r.text() };
}

// ─── Clave de acceso ──────────────────────────────────────────────────────────

function claveValida(recibida: unknown): boolean {
  const esperada = process.env.LECTOR_ACCESS_KEY;
  if (!esperada || typeof recibida !== 'string' || !recibida) return false;
  const h = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(h(recibida), h(esperada));
}

export default async function handler(req: any, res: any) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'POST' && req.query?.comentario !== undefined) {
    if (!process.env.LECTOR_ACCESS_KEY || !claveValida(req.headers['x-lector-key'])) {
      res.status(401).json({ error: 'Clave de acceso incorrecta.' });
      return;
    }
    try {
      const cuerpo = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
      const { estado, datos } = await guardarComentario(cuerpo);
      res.status(estado).json(datos);
    } catch (e) {
      console.error(e);
      res.status(502).json({ error: 'No se pudo guardar el comentario.' });
    }
    return;
  }
  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Metodo no permitido.' });
    return;
  }
  if (!process.env.LECTOR_ACCESS_KEY) {
    res.status(500).json({ error: 'Falta configurar LECTOR_ACCESS_KEY.' });
    return;
  }
  if (!claveValida(req.headers['x-lector-key'])) {
    res.status(401).json({ error: 'Clave de acceso incorrecta.' });
    return;
  }
  if (req.query?.catalogo !== undefined) {
    try {
      const { estado, cuerpo } = await leerCatalogo(String(req.query.catalogo));
      if (estado === 200) res.setHeader('Cache-Control', 'private, max-age=600');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.status(estado).send(cuerpo);
    } catch (e) {
      console.error(e);
      res.status(502).json({ error: 'No se pudo leer el catálogo.' });
    }
    return;
  }
  const pdf = req.query?.pdf;
  if (pdf !== undefined) {
    // Solo PDF dentro de una carpeta: 'FF N° 219 Las Rosas/archivo.pdf'.
    // '..' solo es peligroso como carpeta entera; dentro de un nombre vale
    // ('Aguas Santafesinas S.A 200A1630442..pdf', FF 162).
    if (typeof pdf !== 'string' || !/^[^/]+\/[^/]+\.pdf$/i.test(pdf)
        || pdf.split('/').some(p => p === '..' || p === '.')) {
      res.status(400).json({ error: 'Archivo no valido.' });
      return;
    }
    const [url, resaltados] = await Promise.all([
      urlFirmada(pdf),
      leerResaltados(pdf).catch(e => { console.error(e); return undefined; }),
    ]);
    if (!url) {
      res.status(500).json({ error: 'Falta configurar R2.' });
      return;
    }
    res.status(200).json({ url, vence: PDF_VENCE, resaltados });
    return;
  }
  try {
    const t = await token();
    const planillas = REGIONES.filter(r => process.env[r.env]);
    const [listas, pdfs, indice] = await Promise.all([
      Promise.all(planillas.map(r => leerPlanilla(r.region, process.env[r.env] as string, t))),
      listarPdfs().catch(e => { console.error(e); return new Map<string, ArchivoPdf[]>(); }),
      leerIndice().catch(e => { console.error(e); return {}; }),
    ]);
    const expedientes = listas.flat();
    asociarPdfs(expedientes, pdfs, indice);
    res.status(200).json({ expedientes });
  } catch (e) {
    console.error(e);
    res.status(502).json({ error: 'No se pudo leer el Google Sheet.' });
  }
}
