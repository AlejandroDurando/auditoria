// Autorizaciones requeridas en el PIMyS según código de gasto o sector solicitante.
// Fuente única de verdad: se usa tanto para el panel "Autorizaciones PIMyS"
// como para construir las reglas de V4 en el prompt de Gemini.
//
// Las reglas base viven acá; las que el usuario agrega desde la app se guardan
// en localStorage y se combinan con las base mediante los getters.

export interface AutorizacionPorZona {
  zona: string;
  alcance: string;
  firmante: string;
}

export interface AutorizacionCodigo {
  id?: string;
  codigos: string[];
  concepto: string;
  tipo: 'fijo' | 'zona';
  /** Firmantes habilitados cuando tipo === 'fijo'. Si hay más de uno, basta con cualquiera. */
  firmantes?: string[];
  /** Firmantes por sucursal cuando tipo === 'zona' */
  zonas?: AutorizacionPorZona[];
  /**
   * Excepción: si el Solicitante del PIMyS es uno de estos agentes, el firmante
   * habitual se reemplaza por los indicados acá.
   */
  excepcion?: {
    motivo: string;
    agentes: string[];
    firmantes: string[];
  };
  /**
   * Firmas que reemplazan al firmante habitual cuando aparecen como Aprobador
   * del PIMyS (no como Responsable de FF).
   */
  equivalentes?: string[];
  nota?: string;
  /** true si la agregó el usuario desde la app (se puede editar/eliminar) */
  custom?: boolean;
}

export interface AutorizacionSector {
  id?: string;
  sector: string;
  agentes: string[];
  jefes: string[];
  custom?: boolean;
}

/** Zonas / sucursales usadas para resolver el firmante según el origen del expediente. */
export const ZONAS_SUCURSAL: Record<string, string> = {
  Rafaela: 'UT Adm Rafaela, Ag. Rafaela, Ag. Rafaela Norte, María Juana',
  Noroeste: 'Suc. Noroeste, Ag. San Cristóbal, Ag. San Guillermo, Ag. Sunchales, Ag. Tostado',
  Oeste: 'Suc. Oeste, Ag. El Trébol, Ag. Las Rosas, Ag. San Jorge',
  Reconquista: 'Suc. Reconquista, Ag. Villa Ocampo, Ag. Vera, Ag. Calchaquí',
};

export const ZONAS = ['Rafaela', 'Noroeste', 'Oeste', 'Reconquista'] as const;

/** Autorizaciones base disparadas por el código de gasto imputado en el PIMyS. */
export const AUTORIZACIONES_POR_CODIGO: AutorizacionCodigo[] = [
  {
    codigos: ['302', '310', '313', '314', '400', '401', '412', '415', '418'],
    concepto: 'Movilidades (alquileres, mano de obra y repuestos de vehículos y equipos)',
    tipo: 'fijo',
    firmantes: ['pimysmovrafaela@epe.santafe.gov.ar', 'pimysmovsantafe@epe.santafe.gov.ar'],
    excepcion: {
      motivo: 'La compra la realiza el propio sector Movilidades Rafaela',
      agentes: ['Mariano Cipolatti', 'Alejandro Mansilla', 'Carlos Ternengo'],
      firmantes: ['Fabio Ingaramo'],
    },
    equivalentes: ['Fabio Ingaramo', 'Mariano Cipolatti', 'Alejandro Mansilla', 'Carlos Ternengo'],
    nota:
      'Suc. Reconquista y sus agencias (Villa Ocampo, Vera, Calchaquí): autoriza Movilidades Santa Fe (pimysmovsantafe@epe.santafe.gov.ar) o Fabio Ingaramo, cuya firma vale siempre; el correo de Movilidades Rafaela no vale ahí. Resto de las zonas: la autorización llega por correo de Movilidades Rafaela y debe figurar adjunta al PIMyS. También vale la firma de Fabio Ingaramo o de un agente de Movilidades como Aprobador. Si el PIMyS lo inicia otro sector, además hace falta la firma del jefe de ese sector.',
  },
  {
    codigos: ['200'],
    concepto: 'Compra de bienes muebles',
    tipo: 'fijo',
    firmantes: ['Mónica Pereyra'],
    nota: 'Uso restrictivo: autorización previa del Área Abastecimiento. Es un alta de bien de uso: lleva formulario 4500 y se remite a Patrimonio.',
  },
  {
    codigos: ['202'],
    concepto: 'Adquisición de útiles, herramientas y equipos de trabajo',
    tipo: 'zona',
    zonas: [
      { zona: 'Rafaela', alcance: ZONAS_SUCURSAL.Rafaela, firmante: 'Cristian Berrino' },
      { zona: 'Noroeste', alcance: ZONAS_SUCURSAL.Noroeste, firmante: 'Franco Blonski' },
      { zona: 'Oeste', alcance: ZONAS_SUCURSAL.Oeste, firmante: 'Juan Pascualetto' },
      { zona: 'Reconquista', alcance: ZONAS_SUCURSAL.Reconquista, firmante: 'Diego Alonso' },
    ],
    nota: 'Además de la firma del Jefe de Sucursal, el expediente debe remitirse al área de Patrimonio para el alta del bien de uso.',
  },
  {
    codigos: ['226'],
    concepto:
      'Mantenimientos menores y esporádicos de motosierras, motoguadañas, tracto-segadoras y hormigoneras',
    tipo: 'zona',
    zonas: [
      { zona: 'Rafaela', alcance: ZONAS_SUCURSAL.Rafaela, firmante: 'Juan Chianalino' },
      { zona: 'Noroeste', alcance: ZONAS_SUCURSAL.Noroeste, firmante: 'Eduardo Argañaraz' },
      { zona: 'Oeste', alcance: ZONAS_SUCURSAL.Oeste, firmante: 'Leonardo Rostagno' },
      { zona: 'Reconquista', alcance: ZONAS_SUCURSAL.Reconquista, firmante: 'Rosana Corgniali' },
    ],
    nota: 'Firma del Jefe Administrativo de la Sucursal de origen del expediente.',
  },
  {
    codigos: ['218'],
    concepto: 'Materiales para conexionistas y fraude',
    tipo: 'fijo',
    firmantes: ['Germán Elias'],
    nota: 'Previa autorización del Área Control de Pérdidas, lo inicie quien lo inicie.',
  },
  {
    codigos: ['103'],
    concepto: 'Materiales menores de seguridad (ropa, calzado y elementos de trabajo)',
    tipo: 'fijo',
    firmantes: ['Carlos Alvarez', 'Pablo Tosetto'],
    excepcion: {
      motivo: 'El PIMyS lo inicia el propio sector Higiene y Seguridad',
      agentes: ['Carlos Alvarez', 'Emanuel Georgis', 'Pablo Tosetto'],
      firmantes: ['Andrés Blancato', 'Emanuel Duarte Durán'],
    },
    nota: 'Siempre con la autorización de Higiene y Seguridad, aunque el código lo pida solo para calzado y ropa: lo que se compra con este código se lo piden igual. Si lo inicia otro sector, firma Carlos Alvarez o Pablo Tosetto; si lo inicia Higiene y Seguridad, su jefe (Andrés Blancato o Emanuel Duarte Durán). Emanuel Georgis no autoriza.',
  },
  {
    codigos: ['602'],
    concepto: 'Requiere autorización específica del responsable del área',
    tipo: 'fijo',
    firmantes: ['Sergio Cenci'],
  },
  {
    codigos: ['609'],
    concepto: 'Requiere autorización específica del responsable del área',
    tipo: 'fijo',
    firmantes: ['Sergio Cenci', 'Gustavo Fernández'],
    nota: 'Basta con la firma de cualquiera de los dos. El 609 lo usan solo las sucursales, que absorben el internet de sus agencias: en el fondo de una agencia se observa (V3).',
  },
];

/**
 * Autorizaciones base disparadas por el agente que figura como "Solicitante" del PIMyS.
 * Si el Solicitante es uno de los agentes listados, el PIMyS debe llevar la firma
 * del jefe autorizante correspondiente a ese sector.
 */
export const AUTORIZACIONES_POR_SECTOR: AutorizacionSector[] = [
  { sector: 'Capacitación', agentes: ['Julio Tascón'], jefes: ['Francisco Catinot'] },
  { sector: 'Ingeniería', agentes: ['Mario Alberto'], jefes: ['Carlos Curet'] },
  {
    sector: 'Higiene y Seguridad',
    agentes: ['Carlos Alvarez', 'Emanuel Georgis', 'Pablo Tosetto'],
    jefes: ['Andrés Blancato', 'Emanuel Duarte Durán'],
  },
  {
    sector: 'Cómputos',
    agentes: ['Adrián Lapasin'],
    jefes: ['Hernán Cossu', 'Matías Fantin', 'Gustavo Fernández'],
  },
  {
    // Fraude depende de Comercial; también vale Germán Elias (Control de Pérdidas) solo.
    // En el código 218 Elias se exige siempre.
    sector: 'Fraude (Fiscalización de Suministros)',
    agentes: ['Federico Perotti'],
    jefes: ['Cristian Berrino', 'Mauricio Hartmann', 'Germán Elias'],
  },
  {
    sector: 'Estación Transformadora (ET Rafaela Oeste y ET Rafaela Sur)',
    agentes: ['Sergio Juárez', 'Fabio Díaz'],
    jefes: ['Roberto Bosio'],
  },
  {
    sector: 'Compras Rafaela',
    agentes: ['Diego Cordero', 'Mauro Restelli'],
    jefes: ['Gustavo Alberdi'],
  },
  {
    sector: 'Asesoría Letrada',
    agentes: ['Natalia Heinicke', 'Alejandra Galle', 'Rodrigo Mazzarelli'],
    jefes: ['Carlos Paganini'],
  },
];

/* ─── Persistencia de reglas agregadas por el usuario ──────────────────────── */

const LS_CODIGOS = 'epe_auth_codigos_custom';
const LS_SECTORES = 'epe_auth_sectores_custom';

function readLS<T>(key: string): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeLS<T>(key: string, value: T[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* almacenamiento lleno o no disponible: la regla igual queda en memoria */
  }
}

function newId(): string {
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

/** Reglas por código agregadas por el usuario. */
export function getCustomCodigos(): AutorizacionCodigo[] {
  return readLS<AutorizacionCodigo>(LS_CODIGOS).map(a => ({ ...a, custom: true }));
}

/** Reglas por sector agregadas por el usuario. */
export function getCustomSectores(): AutorizacionSector[] {
  return readLS<AutorizacionSector>(LS_SECTORES).map(a => ({ ...a, custom: true }));
}

/** Todas las reglas por código: las base más las agregadas por el usuario. */
export function getAllCodigos(): AutorizacionCodigo[] {
  return [...AUTORIZACIONES_POR_CODIGO, ...getCustomCodigos()];
}

/** Todas las reglas por sector: las base más las agregadas por el usuario. */
export function getAllSectores(): AutorizacionSector[] {
  return [...AUTORIZACIONES_POR_SECTOR, ...getCustomSectores()];
}

export function addCodigo(entry: Omit<AutorizacionCodigo, 'id' | 'custom'>): AutorizacionCodigo[] {
  const list = readLS<AutorizacionCodigo>(LS_CODIGOS);
  list.push({ ...entry, id: newId() });
  writeLS(LS_CODIGOS, list);
  return getCustomCodigos();
}

export function removeCodigo(id: string): AutorizacionCodigo[] {
  writeLS(LS_CODIGOS, readLS<AutorizacionCodigo>(LS_CODIGOS).filter(a => a.id !== id));
  return getCustomCodigos();
}

export function addSector(entry: Omit<AutorizacionSector, 'id' | 'custom'>): AutorizacionSector[] {
  const list = readLS<AutorizacionSector>(LS_SECTORES);
  list.push({ ...entry, id: newId() });
  writeLS(LS_SECTORES, list);
  return getCustomSectores();
}

export function removeSector(id: string): AutorizacionSector[] {
  writeLS(LS_SECTORES, readLS<AutorizacionSector>(LS_SECTORES).filter(a => a.id !== id));
  return getCustomSectores();
}

/* ─── Construcción del bloque de reglas para el prompt de Gemini ───────────── */

/**
 * Texto compacto de las reglas, embebido en el prompt de Gemini (validación V4).
 * Incluye tanto las reglas base como las que el usuario haya agregado desde la app.
 */
export function buildAuthorizationRulesForPrompt(): string {
  const porCodigo = getAllCodigos()
    .map(a => {
      const cods = a.codigos.join(', ');
      const exc = a.excepcion
        ? ` EXCEPCIÓN OBLIGATORIA: si el Solicitante del PIMyS es ${a.excepcion.agentes
            .map(x => `"${x}"`)
            .join(' o ')} (${a.excepcion.motivo}), NO se exige el firmante habitual: en ese caso la autorización válida es la de ${a.excepcion.firmantes
            .map(x => `"${x}"`)
            .join(' o ')}. No marques error por la ausencia del firmante habitual cuando aplica esta excepción.`
        : '';
      const eq = a.equivalentes?.length
        ? ` También es válida, en lugar de ${(a.firmantes || []).map(f => `"${f}"`).join(' o ')}, la firma de ${a.equivalentes
            .map(x => `"${x}"`)
            .join(' o ')} como Aprobador 1 o Aprobador 2 (NO cuenta si solo figura como Responsable de FF). Esta autorización se exige ADEMÁS de la del jefe del sector del Solicitante, si ese sector tiene una regla propia: son dos controles distintos y los dos deben cumplirse.`
        : '';
      if (a.tipo === 'fijo') {
        const firmantes = (a.firmantes || []).map(f => `"${f}"`).join(' o ');
        return `- Código(s) ${cods} (${a.concepto}): requiere SIEMPRE la autorización de ${firmantes}, sin importar la sucursal.${a.nota ? ` ${a.nota}` : ''}${eq}${exc}`;
      }
      const zonas = (a.zonas || [])
        .map(z => `${z.zona} (${z.alcance}) → "${z.firmante}"`)
        .join('; ');
      return `- Código(s) ${cods} (${a.concepto}): requiere la firma del jefe según la sucursal de origen del expediente: ${zonas}.${a.nota ? ` ${a.nota}` : ''}${exc}`;
    })
    .join('\n');

  const porSector = getAllSectores()
    .map(s => {
      const agentes = s.agentes.map(x => `"${x}"`).join(' o ');
      const jefes = s.jefes.map(x => `"${x}"`).join(' o ');
      return `- Sector ${s.sector}: si el Solicitante del PIMyS es ${agentes}, el PIMyS DEBE llevar la firma/autorización de ${jefes}.`;
    })
    .join('\n');

  return `AUTORIZACIONES OBLIGATORIAS SEGÚN CÓDIGO DE GASTO:
${porCodigo}

AUTORIZACIONES OBLIGATORIAS SEGÚN EL AGENTE SOLICITANTE DEL PIMyS:
El campo "Solicitante" figura en el encabezado del PIMyS (ej. "76352 - Olmedo Valeria Yanina"). Si ese Solicitante coincide con alguno de los agentes listados, verificá la firma del jefe autorizante de su sector:
${porSector}

Para CADA autorización que corresponda, indicá en las observaciones de V4 una línea con el formato exacto: "Control [Código NNN | Sector X]: Autorización de **[Nombre esperado]** - [Verificada/Falta]". Si falta alguna autorización requerida, V4 debe calificarse como 'fail' (o 'warning' si el documento no permite verificarlo) y explicitar cuál firma falta.`;
}
