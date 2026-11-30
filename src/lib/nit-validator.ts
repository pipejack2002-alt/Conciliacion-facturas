import type { DianDoc, MovLine } from "./types.ts";
import { digitsOnly } from "./format.ts";

/**
 * Pesos primos oficiales de la DIAN (Orden Administrativo / RUT) para cálculo de Módulo 11
 * aplicados de derecha a izquierda sobre los dígitos del NIT sin DV.
 */
const PESOS_DIAN_MOD11 = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

/**
 * Calcula el Dígito de Verificación (DV) oficial de la DIAN para un NIT o cédula en Colombia.
 */
export function calcularDigitoVerificacionDian(nitSinDv: string): number | null {
  const clean = digitsOnly(nitSinDv);
  if (!clean || clean.length < 4 || clean.length > 15) return null;

  let suma = 0;
  const len = clean.length;
  for (let i = 0; i < len; i++) {
    const digito = Number(clean[len - 1 - i]);
    const peso = PESOS_DIAN_MOD11[i];
    if (!Number.isFinite(digito) || peso === undefined) return null;
    suma += digito * peso;
  }

  const residuo = suma % 11;
  return residuo > 1 ? 11 - residuo : residuo;
}

export interface NitValidationIssue {
  nitOriginal: string;
  nitBase: string;
  dvEncontrado?: string;
  dvEsperado: number | null;
  nombreEnLibros: string;
  nombreEnDian?: string;
  tipoHallazgo: "dv_invalido" | "razon_social_difiere" | "nit_corto_o_atipico";
  detalle: string;
  comprobantesEjemplo: string[];
}

/**
 * Audita los terceros del auxiliar contable contra las reglas Módulo 11 de la DIAN
 * y contra el padrón oficial de emisores/receptores del reporte DIAN (Pre-validador de Exógena Art. 651 E.T.).
 */
export function auditarTercerosExogena(
  movLines: MovLine[],
  dianDocs: DianDoc[] = [],
): NitValidationIssue[] {
  const dianNameByNit = new Map<string, string>();
  for (const d of dianDocs) {
    const ne = digitsOnly(d.nitEmisor);
    const baseE = ne.length === 10 ? ne.slice(0, 9) : ne;
    if (baseE.length >= 6 && d.nombreEmisor && !dianNameByNit.has(baseE)) {
      dianNameByNit.set(baseE, d.nombreEmisor.trim());
    }
    const nr = digitsOnly(d.nitReceptor);
    const baseR = nr.length === 10 ? nr.slice(0, 9) : nr;
    if (baseR.length >= 6 && d.nombreReceptor && !dianNameByNit.has(baseR)) {
      dianNameByNit.set(baseR, d.nombreReceptor.trim());
    }
  }

  const seenNits = new Map<
    string,
    { raw: string; nombre: string; comps: Set<string> }
  >();

  for (const m of movLines) {
    const raw = (m.nit || "").trim();
    if (!raw || raw === "0") continue;
    const digits = digitsOnly(raw);
    if (!digits) continue;

    const existing = seenNits.get(raw) || {
      raw,
      nombre: (m.nombre || "").trim(),
      comps: new Set<string>(),
    };
    if (!existing.nombre && m.nombre) existing.nombre = m.nombre.trim();
    if (m.comprobante && existing.comps.size < 3) {
      existing.comps.add(m.comprobante.trim());
    }
    seenNits.set(raw, existing);
  }

  const issues: NitValidationIssue[] = [];

  for (const [, info] of seenNits) {
    const raw = info.raw;
    const explicitDvMatch = raw.match(/^([\d.\s]+)-\s*(\d)$/);

    if (explicitDvMatch) {
      const base = digitsOnly(explicitDvMatch[1]);
      const dvGiven = Number(explicitDvMatch[2]);
      const expected = calcularDigitoVerificacionDian(base);
      if (expected !== null && dvGiven !== expected) {
        issues.push({
          nitOriginal: raw,
          nitBase: base,
          dvEncontrado: String(dvGiven),
          dvEsperado: expected,
          nombreEnLibros: info.nombre || "Sin nombre",
          nombreEnDian: dianNameByNit.get(base),
          tipoHallazgo: "dv_invalido",
          detalle: `El NIT ${base}-${dvGiven} tiene dígito de verificación inválido. Según Módulo 11 DIAN debe ser ${base}-${expected}. Riesgo de rechazo en Exógena.`,
          comprobantesEjemplo: Array.from(info.comps),
        });
        continue;
      }
    } else {
      const digits = digitsOnly(raw);
      // Persona jurídica colombiana con 10 dígitos seguidos (9 de NIT + 1 DV)
      if (digits.length === 10 && /^[89]/.test(digits)) {
        const base = digits.slice(0, 9);
        const dvGiven = Number(digits[9]);
        const expected = calcularDigitoVerificacionDian(base);
        if (expected !== null && dvGiven !== expected) {
          issues.push({
            nitOriginal: raw,
            nitBase: base,
            dvEncontrado: String(dvGiven),
            dvEsperado: expected,
            nombreEnLibros: info.nombre || "Sin nombre",
            nombreEnDian: dianNameByNit.get(base),
            tipoHallazgo: "dv_invalido",
            detalle: `NIT jurídico de 10 dígitos (${raw}) no cumple Módulo 11: para ${base} el DV correcto es ${expected}. Verifica si sobró o cambió un dígito.`,
            comprobantesEjemplo: Array.from(info.comps),
          });
          continue;
        }
      } else if (digits.length > 0 && digits.length < 5) {
        issues.push({
          nitOriginal: raw,
          nitBase: digits,
          dvEsperado: null,
          nombreEnLibros: info.nombre || "Sin nombre",
          tipoHallazgo: "nit_corto_o_atipico",
          detalle: `Identificación inusualmente corta (${raw}, ${digits.length} dígitos). Puede corresponder a código interno en vez de NIT/Cédula fiscal.`,
          comprobantesEjemplo: Array.from(info.comps),
        });
        continue;
      }
    }
  }

  return issues;
}
