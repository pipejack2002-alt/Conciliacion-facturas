export interface ColumnResizeSpec {
  label: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  autoExpandWidth: number;
  step?: number;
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

export const DOC_COLUMN_STORAGE_KEY = "conciliacion_dian_col_widths_v1";
export const BANK_COLUMN_STORAGE_KEY = "conciliacion_bancos_col_widths_v1";

export const DOC_TABLE_COLUMNS: Record<DocColumnKey, ColumnResizeSpec> = {
  estado: {
    label: "Estado",
    defaultWidth: 175,
    minWidth: 115,
    maxWidth: 360,
    autoExpandWidth: 250,
    step: 28,
  },
  documento: {
    label: "Documento",
    defaultWidth: 145,
    minWidth: 95,
    maxWidth: 320,
    autoExpandWidth: 210,
    step: 24,
  },
  proveedor: {
    label: "Proveedor / Cliente",
    defaultWidth: 340,
    minWidth: 160,
    maxWidth: 740,
    autoExpandWidth: 510,
    step: 36,
  },
  cufe: {
    label: "CUFE",
    defaultWidth: 155,
    minWidth: 95,
    maxWidth: 580,
    autoExpandWidth: 390,
    step: 36,
  },
  fecha: {
    label: "Fecha",
    defaultWidth: 105,
    minWidth: 78,
    maxWidth: 220,
    autoExpandWidth: 145,
    step: 20,
  },
  dian: {
    label: "DIAN",
    defaultWidth: 140,
    minWidth: 95,
    maxWidth: 300,
    autoExpandWidth: 195,
    step: 24,
  },
  libros: {
    label: "Libros",
    defaultWidth: 140,
    minWidth: 95,
    maxWidth: 300,
    autoExpandWidth: 195,
    step: 24,
  },
};

export const BANK_TABLE_COLUMNS: Record<BankColumnKey, ColumnResizeSpec> = {
  estado: {
    label: "Estado",
    defaultWidth: 145,
    minWidth: 105,
    maxWidth: 280,
    autoExpandWidth: 205,
    step: 24,
  },
  fecha: {
    label: "Fecha",
    defaultWidth: 105,
    minWidth: 80,
    maxWidth: 200,
    autoExpandWidth: 145,
    step: 20,
  },
  descripcion: {
    label: "Descripción / Concepto",
    defaultWidth: 285,
    minWidth: 150,
    maxWidth: 660,
    autoExpandWidth: 450,
    step: 36,
  },
  referencia: {
    label: "Referencia",
    defaultWidth: 120,
    minWidth: 80,
    maxWidth: 300,
    autoExpandWidth: 200,
    step: 24,
  },
  montoBanco: {
    label: "Monto Extracto",
    defaultWidth: 135,
    minWidth: 95,
    maxWidth: 260,
    autoExpandWidth: 185,
    step: 24,
  },
  montoLibros: {
    label: "Monto Libros",
    defaultWidth: 135,
    minWidth: 95,
    maxWidth: 260,
    autoExpandWidth: 185,
    step: 24,
  },
  diagnostico: {
    label: "Diagnóstico Contable",
    defaultWidth: 235,
    minWidth: 140,
    maxWidth: 560,
    autoExpandWidth: 390,
    step: 32,
  },
  auditoria: {
    label: "Auditoría / Asiento",
    defaultWidth: 155,
    minWidth: 115,
    maxWidth: 280,
    autoExpandWidth: 205,
    step: 24,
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
 * - Si está en su ancho estándar (tolerancia ±6px), amplía a `autoExpandWidth` para leer sin truncar.
 * - Si ya fue ampliada o reducida, restablece exactamente a `defaultWidth`.
 */
export function toggleAutoExpandColumnWidth(
  current: number,
  spec: ColumnResizeSpec,
): number {
  if (Math.abs(current - spec.defaultWidth) <= 6) {
    return clampColumnWidth(spec.autoExpandWidth, spec);
  }
  return spec.defaultWidth;
}

export function scaleAllColumnsPreset<K extends string>(
  specs: Record<K, ColumnResizeSpec>,
  preset: "compact" | "normal" | "wide",
): Record<K, number> {
  const factor = preset === "compact" ? 0.82 : preset === "wide" ? 1.24 : 1;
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

export function fitColumnsToContainerWidth<K extends string>(
  current: Record<K, number>,
  specs: Record<K, ColumnResizeSpec>,
  availableWidth: number,
): Record<K, number> {
  const keys = Object.keys(specs) as K[];
  if (!Number.isFinite(availableWidth) || availableWidth <= 0 || keys.length === 0) {
    return { ...current };
  }
  const currentTotal = keys.reduce((sum, k) => sum + (current[k] || specs[k].defaultWidth), 0);
  if (currentTotal <= 0) return getDefaultColumnWidths(specs);

  const ratio = availableWidth / currentTotal;
  const out = {} as Record<K, number>;
  for (const key of keys) {
    const base = current[key] || specs[key].defaultWidth;
    out[key] = clampColumnWidth(base * ratio, specs[key]);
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
