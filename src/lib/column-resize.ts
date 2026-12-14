export interface ColumnResizeSpec {
  label: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  autoExpandWidth: number;
  step?: number;
  /** Peso relativo al autoajustar columnas al 100% del contenedor */
  flexWeight?: number;
}

export type DocColumnKey =
  | "estado"
  | "documento"
  | "proveedor"
  | "cufe"
  | "fecha"
  | "dian"
  | "libros";

export type BankColumnKey =
  | "estado"
  | "fecha"
  | "descripcion"
  | "referencia"
  | "montoBanco"
  | "montoLibros"
  | "diagnostico"
  | "auditoria";

export const DOC_COLUMN_STORAGE_KEY = "conciliacion_dian_col_widths_v2";
export const BANK_COLUMN_STORAGE_KEY = "conciliacion_bancos_col_widths_v2";

export const DOC_TABLE_COLUMNS: Record<DocColumnKey, ColumnResizeSpec> = {
  estado: {
    label: "Estado",
    defaultWidth: 205,
    minWidth: 155,
    maxWidth: 380,
    autoExpandWidth: 280,
    step: 28,
    flexWeight: 1.35,
  },
  documento: {
    label: "Documento",
    defaultWidth: 150,
    minWidth: 124,
    maxWidth: 320,
    autoExpandWidth: 215,
    step: 24,
    flexWeight: 0.9,
  },
  proveedor: {
    label: "Proveedor / Cliente",
    defaultWidth: 360,
    minWidth: 220,
    maxWidth: 820,
    autoExpandWidth: 540,
    step: 36,
    flexWeight: 2.7,
  },
  cufe: {
    label: "CUFE",
    defaultWidth: 178,
    minWidth: 140,
    maxWidth: 580,
    autoExpandWidth: 390,
    step: 36,
    flexWeight: 1.05,
  },
  fecha: {
    label: "Fecha",
    defaultWidth: 120,
    minWidth: 102,
    maxWidth: 220,
    autoExpandWidth: 155,
    step: 20,
    flexWeight: 0.7,
  },
  dian: {
    label: "DIAN",
    defaultWidth: 144,
    minWidth: 118,
    maxWidth: 300,
    autoExpandWidth: 205,
    step: 24,
    flexWeight: 0.9,
  },
  libros: {
    label: "Libros",
    defaultWidth: 150,
    minWidth: 122,
    maxWidth: 300,
    autoExpandWidth: 215,
    step: 24,
    flexWeight: 0.95,
  },
};

export const BANK_TABLE_COLUMNS: Record<BankColumnKey, ColumnResizeSpec> = {
  estado: {
    label: "Estado",
    defaultWidth: 152,
    minWidth: 126,
    maxWidth: 280,
    autoExpandWidth: 210,
    step: 24,
    flexWeight: 1.0,
  },
  fecha: {
    label: "Fecha",
    defaultWidth: 116,
    minWidth: 100,
    maxWidth: 200,
    autoExpandWidth: 150,
    step: 20,
    flexWeight: 0.75,
  },
  descripcion: {
    label: "Descripción / Concepto",
    defaultWidth: 300,
    minWidth: 190,
    maxWidth: 700,
    autoExpandWidth: 460,
    step: 36,
    flexWeight: 2.35,
  },
  referencia: {
    label: "Referencia",
    defaultWidth: 134,
    minWidth: 110,
    maxWidth: 300,
    autoExpandWidth: 205,
    step: 24,
    flexWeight: 0.9,
  },
  montoBanco: {
    label: "Monto Extracto",
    defaultWidth: 144,
    minWidth: 120,
    maxWidth: 260,
    autoExpandWidth: 195,
    step: 24,
    flexWeight: 0.95,
  },
  montoLibros: {
    label: "Monto Libros",
    defaultWidth: 144,
    minWidth: 120,
    maxWidth: 260,
    autoExpandWidth: 195,
    step: 24,
    flexWeight: 0.95,
  },
  diagnostico: {
    label: "Diagnóstico Contable",
    defaultWidth: 255,
    minWidth: 170,
    maxWidth: 580,
    autoExpandWidth: 400,
    step: 32,
    flexWeight: 1.9,
  },
  auditoria: {
    label: "Auditoría / Asiento",
    defaultWidth: 164,
    minWidth: 134,
    maxWidth: 280,
    autoExpandWidth: 215,
    step: 24,
    flexWeight: 1.05,
  },
};

export function clampColumnWidth(value: number, spec: ColumnResizeSpec): number {
  if (!Number.isFinite(value)) return spec.defaultWidth;
  return Math.round(Math.min(spec.maxWidth, Math.max(spec.minWidth, value)));
}

export function getDefaultColumnWidths<K extends string>(
  specs: Record<K, ColumnResizeSpec>,
): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of Object.keys(specs) as K[]) {
    out[key] = specs[key].defaultWidth;
  }
  return out;
}

export function stepColumnWidth(
  current: number,
  direction: "increase" | "decrease",
  spec: ColumnResizeSpec,
): number {
  const step = spec.step ?? 28;
  const base = Number.isFinite(current) ? current : spec.defaultWidth;
  const delta = direction === "increase" ? step : -step;
  return clampColumnWidth(base + delta, spec);
}

/**
 * Alterna inteligente al hacer doble clic sobre el borde divisor:
 * - Si está cerca de su ancho base (tolerancia ±10px), amplía a `autoExpandWidth` para leer sin truncar.
 * - Si ya fue ampliada o reducida, restablece exactamente a `defaultWidth`.
 */
export function toggleAutoExpandColumnWidth(
  current: number,
  spec: ColumnResizeSpec,
): number {
  if (Math.abs(current - spec.defaultWidth) <= 10) {
    return clampColumnWidth(spec.autoExpandWidth, spec);
  }
  return spec.defaultWidth;
}

export function scaleAllColumnsPreset<K extends string>(
  specs: Record<K, ColumnResizeSpec>,
  preset: "compact" | "normal" | "wide",
): Record<K, number> {
  const factor = preset === "compact" ? 0.84 : preset === "wide" ? 1.22 : 1;
  const out = {} as Record<K, number>;
  for (const key of Object.keys(specs) as K[]) {
    const spec = specs[key];
    out[key] =
      preset === "normal"
        ? spec.defaultWidth
        : clampColumnWidth(spec.defaultWidth * factor, spec);
  }
  return out;
}

export function scaleWidthsByFactor<K extends string>(
  current: Record<K, number>,
  specs: Record<K, ColumnResizeSpec>,
  factor: number,
): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const key of Object.keys(specs) as K[]) {
    const base = current[key] ?? specs[key].defaultWidth;
    out[key] = clampColumnWidth(base * factor, specs[key]);
  }
  return out;
}

/**
 * Distribuye el ancho disponible entre todas las columnas con precisión al píxel (algoritmo water-filling):
 * - Si la pantalla es más estrecha que la suma de `minWidth`, conserva `minWidth` (scroll horizontal legible sin aplastar).
 * - Si la pantalla es más ancha, reparte el espacio extra proporcionalmente según `flexWeight` / ancho base respetando `maxWidth`,
 *   eliminando huecos vacíos al extremo derecho de la tabla.
 */
export function fitColumnsToContainerWidth<K extends string>(
  current: Record<K, number>,
  specs: Record<K, ColumnResizeSpec>,
  availableWidth: number,
): Record<K, number> {
  const keys = Object.keys(specs) as K[];
  if (!Number.isFinite(availableWidth) || availableWidth <= 0 || keys.length === 0) {
    return { ...current };
  }

  const target = Math.floor(availableWidth);
  const minSum = keys.reduce((sum, k) => sum + specs[k].minWidth, 0);
  if (target <= minSum) {
    const minOut = {} as Record<K, number>;
    for (const k of keys) minOut[k] = specs[k].minWidth;
    return minOut;
  }

  const maxSum = keys.reduce((sum, k) => sum + specs[k].maxWidth, 0);
  if (target >= maxSum) {
    const maxOut = {} as Record<K, number>;
    for (const k of keys) maxOut[k] = specs[k].maxWidth;
    return maxOut;
  }

  // Inicializar en anchos base proporcionales
  const out = {} as Record<K, number>;
  const currentTotal = keys.reduce((sum, k) => sum + (current[k] || specs[k].defaultWidth), 0);
  const initialRatio = currentTotal > 0 ? target / currentTotal : 1;
  for (const k of keys) {
    const base = current[k] || specs[k].defaultWidth;
    out[k] = clampColumnWidth(base * initialRatio, specs[k]);
  }

  // Redistribución iterativa de delta (water-filling) para llenar exactamente el 100% del contenedor
  for (let pass = 0; pass < 6; pass++) {
    const sumNow = keys.reduce((s, k) => s + out[k], 0);
    const delta = target - sumNow;
    if (Math.abs(delta) <= 1) break;

    const growing = delta > 0;
    const flexKeys = keys.filter((k) =>
      growing ? out[k] < specs[k].maxWidth : out[k] > specs[k].minWidth,
    );
    if (flexKeys.length === 0) break;

    const totalWeight = flexKeys.reduce(
      (w, k) => w + (specs[k].flexWeight ?? specs[k].defaultWidth / 150),
      0,
    );

    let distributed = 0;
    for (const k of flexKeys) {
      const weight = specs[k].flexWeight ?? specs[k].defaultWidth / 150;
      const share = Math.round((delta * weight) / totalWeight);
      const nextVal = clampColumnWidth(out[k] + share, specs[k]);
      distributed += nextVal - out[k];
      out[k] = nextVal;
    }

    if (distributed === 0) {
      // Aplicar ±1px en las columnas más flexibles para cerrar la diferencia exacta
      const sortedFlex = [...flexKeys].sort(
        (a, b) => (specs[b].flexWeight ?? 1) - (specs[a].flexWeight ?? 1),
      );
      let rem = target - keys.reduce((s, k) => s + out[k], 0);
      for (const k of sortedFlex) {
        if (rem === 0) break;
        const step = rem > 0 ? 1 : -1;
        const nextVal = clampColumnWidth(out[k] + step, specs[k]);
        rem -= nextVal - out[k];
        out[k] = nextVal;
      }
      break;
    }
  }

  // Absorber último remanente ±1px en la columna con mayor flexWeight con margen disponible
  const finalDelta = target - keys.reduce((s, k) => s + out[k], 0);
  if (finalDelta !== 0) {
    const sorted = [...keys].sort(
      (a, b) => (specs[b].flexWeight ?? 1) - (specs[a].flexWeight ?? 1),
    );
    let rem = finalDelta;
    for (const k of sorted) {
      if (rem === 0) break;
      const nextVal = clampColumnWidth(out[k] + rem, specs[k]);
      rem -= nextVal - out[k];
      out[k] = nextVal;
    }
  }

  return out;
}

export function hasCustomColumnWidths<K extends string>(
  widths: Record<K, number>,
  specs: Record<K, ColumnResizeSpec>,
): boolean {
  for (const key of Object.keys(specs) as K[]) {
    if (Math.abs((widths[key] ?? specs[key].defaultWidth) - specs[key].defaultWidth) > 1) {
      return true;
    }
  }
  return false;
}

export function sanitizeStoredColumnWidths<K extends string>(
  raw: unknown,
  specs: Record<K, ColumnResizeSpec>,
): Record<K, number> {
  const defaults = getDefaultColumnWidths(specs);
  if (!raw || typeof raw !== "object") return defaults;
  const record = raw as Record<string, unknown>;
  const out = { ...defaults };
  for (const key of Object.keys(specs) as K[]) {
    const val = record[key];
    if (typeof val === "number" && Number.isFinite(val)) {
      out[key] = clampColumnWidth(val, specs[key]);
    }
  }
  return out;
}

export function hasStoredColumnWidths(storageKey: string): boolean {
  if (typeof window === "undefined" || !window.localStorage) return false;
  try {
    return Boolean(window.localStorage.getItem(storageKey));
  } catch {
    return false;
  }
}

export function loadColumnWidthsFromStorage<K extends string>(
  storageKey: string,
  specs: Record<K, ColumnResizeSpec>,
): Record<K, number> {
  if (typeof window === "undefined" || !window.localStorage) {
    return getDefaultColumnWidths(specs);
  }
  try {
    const saved = window.localStorage.getItem(storageKey);
    if (!saved) return getDefaultColumnWidths(specs);
    return sanitizeStoredColumnWidths(JSON.parse(saved), specs);
  } catch {
    return getDefaultColumnWidths(specs);
  }
}

export function saveColumnWidthsToStorage<K extends string>(
  storageKey: string,
  widths: Record<K, number>,
): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(widths));
  } catch {
    // Ignorar errores de cuota o modo privado
  }
}

export function clearColumnWidthsFromStorage(storageKey: string): void {
  if (typeof window === "undefined" || !window.localStorage) return;
  try {
    window.localStorage.removeItem(storageKey);
  } catch {
    // Ignorar errores de almacenamiento
  }
}
