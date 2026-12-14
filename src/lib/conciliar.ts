import type {
  CompanyInfo,
  ConciliacionResult,
  ConciliacionRow,
  CruceNC,
  DianDoc,
  EstadoConciliacion,
  MovHit,
  MovLine,
  OrphanMov,
} from "./types.ts";
import { digitsOnly } from "./format.ts";

const APP_RESPONSE = /application response/i;
const NOMINA = /nomina|nómina/i;
const NOTA_CREDITO = /nota\s*(?:de\s*)?cr[eé]dito/i;
const FACTURA = /factura/i;
const SOPORTE = /soporte/i;

function stripZeros(s: string): string {
  const t = String(s || "").replace(/^0+/, "");
  return t || "0";
}

function compact(s: string): string {
  return (s || "").toUpperCase().replace(/[\s\-_.]/g, "");
}

function nitKey(s: string): string {
  const d = digitsOnly(s);
  if (d.length >= 10) return d.slice(0, 9);
  return d;
}

function numero(prefijo: string, folio: string): string {
  const p = (prefijo || "").trim().toUpperCase();
  const f = (folio || "").trim();
  return p ? `${p}-${f}` : f;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function closeAmount(a: number, b: number): boolean {
  const d = Math.abs(a - b);
  if (d <= 2) return true;
  const m = Math.max(Math.abs(a), Math.abs(b), 1);
  return d / m <= 0.015;
}

function isNoise(doc: DianDoc): boolean {
  return APP_RESPONSE.test(doc.tipo);
}

function isCreditNote(tipo: string): boolean {
  return NOTA_CREDITO.test(tipo);
}

function isInvoiceLike(tipo: string): boolean {
  return FACTURA.test(tipo) || /equivalente/i.test(tipo) || SOPORTE.test(tipo);
}

export function detectCompany(dian: DianDoc[]): CompanyInfo {
  const nitScores = new Map<string, number>();
  const nameCounts = new Map<string, Map<string, number>>();

  for (const d of dian) {
    const g = (d.grupo || "").trim().toLowerCase();
    let compNit = "";
    let compName = "";

    if (g === "recibido" || g === "recibidos") {
      compNit = d.nitReceptor;
      compName = d.nombreReceptor;
    } else if (g === "emitido" || g === "emitidos") {
      compNit = d.nitEmisor;
      compName = d.nombreEmisor;
    } else {
      const kE = nitKey(d.nitEmisor);
      const kR = nitKey(d.nitReceptor);
      if (kE.length >= 5) {
        nitScores.set(kE, (nitScores.get(kE) || 0) + 1);
        if (d.nombreEmisor && d.nombreEmisor.length > 2) {
          const names = nameCounts.get(kE) || new Map<string, number>();
          names.set(d.nombreEmisor.trim(), (names.get(d.nombreEmisor.trim()) || 0) + 1);
          nameCounts.set(kE, names);
        }
      }
      if (kR.length >= 5) {
        // En compras y gastos recibidos (caso más común de auditoría), el receptor es la empresa auditada
        nitScores.set(kR, (nitScores.get(kR) || 0) + 2);
        if (d.nombreReceptor && d.nombreReceptor.length > 2) {
          const names = nameCounts.get(kR) || new Map<string, number>();
          names.set(d.nombreReceptor.trim(), (names.get(d.nombreReceptor.trim()) || 0) + 1);
          nameCounts.set(kR, names);
        }
      }
    }

    const k = nitKey(compNit);
    if (k.length >= 5) {
      nitScores.set(k, (nitScores.get(k) || 0) + 3);
      if (compName && compName.length > 2) {
        const names = nameCounts.get(k) || new Map<string, number>();
        names.set(compName.trim(), (names.get(compName.trim()) || 0) + 1);
        nameCounts.set(k, names);
      }
    }
  }

  const ranked = [...nitScores.entries()].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { nit: "", nombre: "Empresa" };
  const [nit] = ranked[0];

  let bestName = "Empresa";
  const names = nameCounts.get(nit);
  if (names && names.size > 0) {
    bestName = [...names.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }

  return { nit, nombre: bestName };
}

function grupoOf(doc: DianDoc, companyNit: string): "Emitido" | "Recibido" {
  const g = (doc.grupo || "").trim();
  if (g === "Emitido" || g === "Recibido") return g;
  return nitKey(doc.nitEmisor) === companyNit ? "Emitido" : "Recibido";
}

function counterpart(doc: DianDoc, companyNit: string) {
  if (nitKey(doc.nitEmisor) === companyNit) {
    return { nit: String(doc.nitReceptor || ""), nombre: doc.nombreReceptor };
  }
  return { nit: String(doc.nitEmisor || ""), nombre: doc.nombreEmisor };
}

function comprobanteBase(comp: string): string {
  const c = (comp || "").trim();
  const m = c.match(/^([A-Z])\s+(\d+)\s+(\d+)/);
  if (m) return `${m[1]} ${m[2]} ${m[3]}`;
  return c;
}

function compLetter(base: string): string {
  return (base || "").trim()[0] || "";
}

function compFolio(base: string): string {
  const c = (base || "").trim();
  const m = c.match(/^[A-Z]\s+\d+\s+(\d+)/);
  if (m) return stripZeros(m[1]);
  const m2 = c.match(/(\d{1,12})\s*$/);
  return m2 ? stripZeros(m2[1]) : "";
}

function isSoporte(tipo: string): boolean {
  return SOPORTE.test(tipo);
}

function isIssuedSale(doc: DianDoc, grupo: string): boolean {
  return grupo === "Emitido" && FACTURA.test(doc.tipo);
}

/** Exact prefijo+folio token: DSET1247, EDS305372, F-TLE-00000001060, FE5012100370258, FCHA000023839. */
function hasDocToken(blob: string, prefijo: string, folio: string): boolean {
  const p = compact(prefijo);
  const f = stripZeros(folio);
  if (!f || f === "0") return false;
  const up = blob.toUpperCase().replace(/[\s\-_.]/g, "");

  if (p) {
    // Regex for p + optional 0s + f with optional preceding FE
    const pRegex = new RegExp(`(?:FE)?${p}0*${f}(?:[^0-9]|$)`);
    if (pRegex.test(up)) return true;
    if (f.length >= 7 && up.includes(p + f.slice(-6))) return true;
    // Transposition check (e.g. FOB vs BOF)
    if (p.length === 3) {
      const pTrans = p[2] + p[1] + p[0];
      const pTrans2 = p[1] + p[0] + p[2];
      if (up.includes(pTrans + f) || up.includes(pTrans2 + f)) return true;
    }
  } else {
    // Empty prefix: search standalone folio with min length 4, or with common prefix with min length 2
    if (f.length >= 4) {
      const standaloneRegex = new RegExp(`(?:^|[^0-9])(?:FE)?0*${f}(?:[^0-9]|$)`);
      if (standaloneRegex.test(up)) return true;
    } else if (f.length >= 2) {
      const prefRegex = new RegExp(`(?:FE|FAC|FC|FV|FVE|F)0*${f}(?:[^0-9]|$)`);
      if (prefRegex.test(up)) return true;
    }
  }

  // Búsqueda de prefijos comunes con folio exacto delimitado
  if (f.length >= 2) {
    const commonPrefRegex = new RegExp(`(?:FAC|FC|FV|FE)0*${f}(?:[^0-9]|$)`);
    if (commonPrefRegex.test(up)) return true;
  }

  return false;
}

type LineKind = "venta" | "compra" | "pago" | "recaudo" | "ajuste";

function lineKind(l: { comprobante: string; cuenta: string; descripcion?: string }): LineKind {
  const comp = (l.comprobante || "").trim().toUpperCase();
  const cta = (l.cuenta || "").trim();
  const desc = (l.descripcion || "").trim().toLowerCase();

  // 1. Reglas por código de cuenta PUC (La norma contable estándar en Colombia)
  if (/^4/.test(cta)) return "venta";
  if (/^13/.test(cta)) return "venta";
  if (/^12/.test(cta) || /rendimiento/i.test(desc)) return "ajuste"; // Rendimientos financieros / Inversiones (e.g. Serfinco, Fondos)
  if (/^(5|6|7|14|17|22|23)/.test(cta)) return "compra";
  if (/^11/.test(cta)) {
    // Cuentas de disponible / tesorería (Bancos, Caja)
    if (/^(G|CE|EGR|PAG)/i.test(comp)) return "pago";
    if (/^(R|RC|REC)/i.test(comp)) return "recaudo";
    return "pago";
  }

  // 2. Reglas por comprobantes comunes en Colombia (World Office, Siigo Nube, Helisa, Alegra)
  if (/^(FV|VTA|FAC\b)/i.test(comp)) return "venta";
  if (/^(FC|COM|CP\b|CAU)/i.test(comp)) return "compra";
  if (/^(NC|U\b|NOT|DEV)/i.test(comp)) return "ajuste";
  if (/^(CE|G\b|EGR|PAG)/i.test(comp)) return "pago";
  if (/^(RC|R\b|REC)/i.test(comp)) return "recaudo";

  // 3. Fallback de comprobantes Siigo tradicionales por primera letra
  const letter = comp[0];
  if (letter === "F") return "venta";
  if (letter === "R") return "recaudo";
  if (letter === "G") return "pago";
  if (letter === "U") return "ajuste";
  if (letter === "P") return "compra";
  if (letter === "L") return "ajuste"; // Notas de contabilidad / asientos de ajuste en Siigo

  if (/^(24)/.test(cta)) return "compra";
  return "compra";
}

type IndexedLine = MovLine & {
  blob: string;
  keys: Set<string>;
  base: string;
  nitK: string;
  amt: number;
  kind: LineKind;
  folioN: string;
};

function extractKeys(line: MovLine): Set<string> {
  const refText = line.referencia ? ` ${line.referencia}` : "";
  const text = `${line.descripcion} ${line.cruce}${refText} ${line.observacion} ${line.comprobante}`.toUpperCase();
  const keys = new Set<string>();
  for (const m of text.matchAll(/[FPUNCA]{1,4}-([A-Z0-9]{1,10})-0*(\d{1,12})/g)) {
    keys.add(compact(m[1]) + stripZeros(m[2]));
  }
  for (const m of text.matchAll(/\b([A-Z0-9]{1,8})[-]?0*(\d{1,12})\b/g)) {
    keys.add(compact(m[1]) + stripZeros(m[2]));
  }
  for (const m of text.matchAll(/\bFE([A-Z0-9]{2,8})[-]?0*(\d{1,12})\b/g)) {
    keys.add(compact(m[1]) + stripZeros(m[2]));
  }
  for (const m of text.matchAll(/\b(?:FE|FAC|FC|FV|FVE|F)[-]?0*(\d{2,12})\b/g)) {
    keys.add(stripZeros(m[1]));
  }
  return keys;
}

function indexMov(mov: MovLine[]): IndexedLine[] {
  return mov.map((l) => {
    const base = comprobanteBase(l.comprobante);
    const refText = l.referencia ? ` ${l.referencia}` : "";
    return {
      ...l,
      blob: `${l.descripcion} ${l.cruce}${refText} ${l.observacion} ${l.comprobante} ${l.nombre}`.toUpperCase(),
      keys: extractKeys(l),
      base,
      nitK: nitKey(l.nit),
      amt: Math.max(l.debito, l.credito),
      kind: lineKind({ comprobante: l.comprobante, cuenta: l.cuenta, descripcion: l.descripcion }),
      folioN: compFolio(base),
    };
  });
}

type HitSet = { lines: IndexedLine[]; via: string; score: number };

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  if (Math.abs(a.length - b.length) > 2) return 9;
  const m = a.length;
  const n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    prev = cur;
  }
  return prev[n];
}

function isTransposition(a: string, b: string): boolean {
  if (a.length !== b.length || a === b) return false;
  let diffCount = 0;
  const diffIdx: number[] = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      diffCount++;
      diffIdx.push(i);
      if (diffCount > 2) return false;
    }
  }
  return (
    diffCount === 2 &&
    Math.abs(diffIdx[0] - diffIdx[1]) === 1 &&
    a[diffIdx[0]] === b[diffIdx[1]] &&
    a[diffIdx[1]] === b[diffIdx[0]]
  );
}

function extractNameTokens(name?: string): string[] {
  if (!name) return [];
  const STOP = new Set([
    "SAS", "S.A.S", "S.A.S.", "LTDA", "L.T.D.A", "SA", "S.A", "S.A.", "CIA", "C.I.A",
    "COLOMBIA", "COLOMBIANA", "SOCIEDAD", "EMPRESA", "GRUPO", "DISTRIBUIDORA", "COMERCIALIZADORA",
    "SERVICIOS", "INVERSIONES", "NACIONAL", "INTERNACIONAL", "DE", "LA", "EL", "LOS", "LAS", "Y", "DEL", "EN", "POR"
  ]);
  return name
    .toUpperCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^A-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP.has(w));
}

function isSimilarCompanyName(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  const tokensA = extractNameTokens(a);
  const tokensB = extractNameTokens(b);
  if (!tokensA.length || !tokensB.length) return false;
  let shared = 0;
  for (const ta of tokensA) {
    if (tokensB.some((tb) => tb === ta || (ta.length >= 6 && (tb.includes(ta) || ta.includes(tb))))) {
      shared++;
    }
  }
  return (
    shared >= 2 ||
    (tokensA.length === 1 && shared === 1 && tokensA[0].length >= 5) ||
    (tokensB.length === 1 && shared === 1 && tokensB[0].length >= 5)
  );
}


function _extractPrefixedFolios(blob: string): { pref: string; folio: string }[] {
  const out: { pref: string; folio: string }[] = [];
  const up = blob.toUpperCase();
  for (const m of up.matchAll(/\b([A-Z0-9]{2,8})[-.\s]*0*(\d{1,12})\b/g)) {
    out.push({ pref: compact(m[1]), folio: stripZeros(m[2]) });
  }
  return out;
}

function collectHits(
  doc: DianDoc,
  indexed: IndexedLine[],
  grupo: string,
  cpNit: string,
  takenExact: Set<string>,
): HitSet {
  const p = compact(doc.prefijo);
  const f = stripZeros(doc.folio);
  const want = p && f !== "0" ? p + f : "";
  const sale = isIssuedSale(doc, grupo);
  const soporte = isSoporte(doc.tipo);
  const isNC = isCreditNote(doc.tipo);
  const cpNitK = nitKey(cpNit);

  // Exact matching by number or token (Siigo Pyme + Siigo Nube, World Office, Helisa, Alegra, Loggro, Siesa, Contai, Novasoft, ContaPyme, Odoo, SAP)
  const byNumber = indexed.filter((l) => {
    if (!f || f === "0" || l.folioN !== f) return false;
    if (cpNitK && l.nitK && l.nitK !== cpNitK && !sale) return false;
    const lettr = compLetter(l.base);
    const baseUp = (l.base || "").trim().toUpperCase();
    const isMultiSale = /^(FV|FVE|VTA|FAC\b)/i.test(baseUp);
    const isMultiPur = /^(FC|COM|CP\b|CAU|DS|DSE)/i.test(baseUp);
    const isMultiNC = /^(NC|NCC|NCE|NOT|DEV)/i.test(baseUp);
    if (isNC) return lettr === "U" || lettr === "P" || lettr === "F" || isMultiNC || isMultiPur;
    if (sale) return lettr === "F" || isMultiSale;
    if (soporte || grupo === "Recibido") return lettr === "P" || lettr === "F" || lettr === "U" || isMultiPur || isMultiNC;
    return lettr === "F" || lettr === "P" || lettr === "U" || isMultiSale || isMultiPur || isMultiNC;
  });

  const byToken = indexed.filter((l) => {
    if (cpNitK && l.nitK && l.nitK !== cpNitK && !l.blob.includes(cpNitK)) return false;
    if (want && l.keys.has(want)) return true;
    return hasDocToken(l.blob, doc.prefijo, doc.folio);
  });

  let lines: IndexedLine[] = [];
  let via = "";
  if (byNumber.length) {
    lines = byNumber;
    via = "comprobante=folio";
  }
  if (byToken.length) {
    const extra = byToken.filter(
      (l) => !lines.some((x) => x.base === l.base && x.cuenta === l.cuenta && x.debito === l.debito && x.credito === l.credito),
    );
    lines = lines.concat(extra);
    via = via ? `${via}+prefijo` : (isNC && lines.some((l) => l.base.startsWith("U")) ? "nota devolución (U)" : "prefijo+folio");
  }
  if (lines.length) {
    // Buscar líneas vinculadas por el mismo cruce contable y mismo tercero
    // (ej. Documento soporte emitido P 004 cruzado con causación P 002 / P 001)
    const crucesSet = new Set(lines.map((l) => l.cruce).filter(Boolean));
    if (crucesSet.size > 0) {
      const _existingBases = new Set(lines.map((l) => l.base));
      const cruceMatches = indexed.filter((l) => {
        if (!l.cruce || !crucesSet.has(l.cruce)) return false;
        if (cpNitK && l.nitK && l.nitK !== cpNitK) return false;
        if (lines.some((x) => x.base === l.base && x.cuenta === l.cuenta && x.debito === l.debito && x.credito === l.credito)) return false;

        // A. Si es documento soporte y la línea pertenece a otro comprobante de emisión con diferente folio
        // (ej. lines ya tiene P 003 00000001260, no absorber P 003 00000001259)
        if (isDocumentoSoporte(doc)) {
          const isEmissionComp = /^(P\s*00[345]|P-00[345])/i.test(l.base);
          if (isEmissionComp && compFolio(l.base) !== f) {
            return false;
          }
        }

        // B. Si la línea tiene un folio propio que no coincide con doc.folio y corresponde a otro documento DIAN conocido
        if (l.folioN && l.folioN !== "0" && l.folioN !== f && takenExact.has(l.folioN)) {
          return false;
        }

        // C. En documentos soporte: si el comprobante o sus líneas contienen explícitamente una referencia a OTRO folio DSET del mismo tercero (y no al actual)
        if (isDocumentoSoporte(doc) && f && f.length >= 3) {
          const compLines = indexed.filter((x) => x.base === l.base);
          const compText = compLines.map((x) => `${x.descripcion} ${x.cruce}`).join(" ").toUpperCase();
          const hasCurrentFolio = compText.includes(f);
          const mentionsOtherDoc = indexed.some((otherL) => {
            if (otherL.nitK !== cpNitK || !otherL.folioN || otherL.folioN === "0" || otherL.folioN === f) return false;
            return compText.includes(otherL.folioN);
          });
          if (mentionsOtherDoc && !hasCurrentFolio) {
            return false;
          }
        }

        return true;
      });
      if (cruceMatches.length > 0) {
        lines = lines.concat(cruceMatches);
        via = via ? `${via}+cruce` : "cruce";
      }
    }
    return { lines, via: via || "prefijo+folio", score: 90 };
  }

  const nitK = nitKey(cpNit);
  if (!nitK || f.length < 3) return { lines: [], via: "", score: 0 };

  const sameNit = indexed.filter((l) => l.nitK && (l.nitK === nitK || l.nitK.startsWith(nitK) || nitK.startsWith(l.nitK)));
  const typed: IndexedLine[] = [];
  let seenToken = "";
  for (const l of sameNit) {
    // 1. Excluir egresos, pagos bancarios o tesorería (comprobantes G, CE, cuenta 11, pago de proveedores)
    if (
      l.kind === "pago" ||
      l.kind === "recaudo" ||
      compLetter(l.base) === "G" ||
      /^(G|CE|EGR|PAG)/i.test(l.base) ||
      /^11/.test(l.cuenta)
    ) {
      continue;
    }

    // 2. Verificar que el comprobante contenga causación real (gasto, costo, inventario o activo)
    const compLines = indexed.filter((x) => x.base === l.base);
    const hasExpenseOrAsset = compLines.some((x) => /^(5|6|7|14|15|17|2408)/.test(x.cuenta));
    const isOnlyPaymentOrAdvance = compLines.every((x) => /^(11|1330|2205)/.test(x.cuenta));
    if (isOnlyPaymentOrAdvance && !hasExpenseOrAsset) {
      continue;
    }

    const up = l.blob.replace(/[\s\-_.]/g, "");

    // A. Prefijo exacto (o común) y posible typo/transposición en el folio (ej. FE-1240 vs FE-12400, transposición 8392 vs 8329)
    const effectivePref = p || "FE";
    if (up.includes(effectivePref) || (p && up.includes(p))) {
      const activePref = p && up.includes(p) ? p : effectivePref;
      const re = new RegExp(`${activePref}0*(\\d{3,12})`);
      const m = up.match(re);
      if (m) {
        const candFolio = stripZeros(m[1]);

        // Si candFolio es otra factura real en el reporte DIAN, no es un error de digitación
        const candKey = (p || "") + candFolio;
        if (!takenExact.has(candKey) && !takenExact.has(candFolio)) {
          const dist = levenshtein(f, candFolio);
          const isTransp = isTransposition(f, candFolio);
          // Distancia 1 o transposición para números cortos (<= 5 caracteres); distancia 2 solo para folios largos (>= 6 dígitos)
          const maxDist = f.length >= 6 ? 2 : 1;
          if ((dist >= 1 && dist <= maxDist) || isTransp) {
            const amtOk = closeAmount(l.amt, doc.total || 0);
            if (amtOk) {
              typed.push(l);
              seenToken = p ? `${p}-${candFolio}` : `factura ${candFolio}`;
              break;
            }
          }
        }
      }
    }

    // A2. Folio con posible typo/transposición directo desde cruce o folioN cuando el valor coincide exactamente
    if (!typed.length && f.length >= 3) {
      const candFromCruce = l.cruce ? stripZeros(l.cruce.replace(/\D/g, "")) : "";
      const candFromFolioN = l.folioN && l.folioN !== "0" ? stripZeros(l.folioN) : "";
      const candsToCheck = [candFromCruce, candFromFolioN].filter((c) => c && c.length >= 3 && c !== f);
      for (const candFolio of candsToCheck) {
        const candKey = (p || "") + candFolio;
        if (!takenExact.has(candKey) && !takenExact.has(candFolio)) {
          const dist = levenshtein(f, candFolio);
          const isTransp = isTransposition(f, candFolio);
          const maxDist = Math.max(f.length, candFolio.length) >= 6 ? 2 : 1;
          if ((dist >= 1 && dist <= maxDist) || isTransp) {
            const amtOk = closeAmount(l.amt, doc.total || 0);
            if (amtOk) {
              typed.push(l);
              seenToken = p ? `${p}-${candFolio}` : `factura ${candFolio}`;
              break;
            }
          }
        }
      }
    }

    // B. Folio exacto (o en tokens de texto) pero con error/typo en el prefijo (ej. PJE3 vs PJ3, o falta una letra)
    if (!typed.length && f.length >= 3) {
      const rawText = `${l.descripcion} ${l.cruce} ${l.observacion}`.toUpperCase();
      const tokens = rawText.match(/\b[A-Z0-9]{2,20}\b/g) || [];
      for (const t of tokens) {
        if (t.includes(f)) {
          const idx = t.indexOf(f);
          const candPref = (t.slice(0, idx) || t.slice(idx + f.length)).replace(/[-_.]/g, "");
          const candKey = candPref + f;
          if (candPref && (takenExact.has(candKey) || takenExact.has(candPref))) {
            continue;
          }
          const distP = p ? levenshtein(p, candPref) : 99;
          const isCommonPref = /^(FE|FV|FAC|FVE|FP|COM|FCP|FACV|DS|DSE)$/i.test(candPref);
          const isPrefTypo =
            distP <= 1 ||
            candPref === "" ||
            candPref === "FE" ||
            isCommonPref ||
            (p && candPref.length >= 2 && (p.includes(candPref) || candPref.includes(p)));
          if (isPrefTypo) {
            const amtOk = closeAmount(l.amt, doc.total || 0);
            if (amtOk) {
              typed.push(l);
              seenToken = candPref ? `${candPref}-${f}` : `factura ${f} (sin prefijo)`;
              break;
            }
          }
        }
      }
    }
  }
  if (typed.length) {
    return {
      lines: typed,
      via: `posible digitación ${seenToken}`,
      score: 40,
    };
  }

  return { lines: [], via: "", score: 0 };
}

function registroLines(doc: DianDoc, grupo: string, hits: IndexedLine[]): IndexedLine[] {
  const sale = isIssuedSale(doc, grupo);
  const soporte = isSoporte(doc.tipo);
  const isNC = isCreditNote(doc.tipo);
  if (isNC) return hits;
  const wanted: LineKind[] = sale ? ["venta"] : ["compra", "ajuste"];
  if (soporte) wanted.push("compra");
  const reg = hits.filter(
    (h) => wanted.includes(h.kind) || (grupo === "Recibido" && /^(24|13|22|23|5|6|7|14|17)/.test((h.cuenta || "").trim())),
  );
  return reg.length ? reg : hits.filter((h) => h.kind !== "recaudo" && h.kind !== "pago");
}

function isExplicitAssumedTaxLine(h: IndexedLine): boolean {
  if (!(h.debito > 0)) return false;
  const cta = (h.cuenta || "").trim();
  if (/^2408/.test(cta)) return false;
  if (/^5315/.test(cta)) return true; // PUC 531520 Impuestos asumidos
  if (/^(511595|521595|731595)/.test(cta)) return true; // Otros impuestos asumidos
  if (/^236[578]/.test(cta)) return true; // Reversión/asunción en cuenta de retención
  const txt = `${h.descripcion || ""} ${h.cuentaNombre || ""} ${h.observacion || ""}`;
  return /\basumid[oa]s?\b|retenci[oó]n\s+asumid|impuesto\s+asumid|\bretefuente\b|\breteica\b|\breteiva\b/i.test(
    txt,
  );
}

/**
 * Calcula el valor causado en libros para la factura y detecta automáticamente si en el comprobante
 * (ej. reembolso de caja menor pagado de contado en efectivo) se contabilizó adicionalmente una
 * Retención Asumida (PUC 531520 / créditos 2365-2368 / líneas accesorias de retención),
 * evitando inflar artificialmente el valor en libros cuando Gasto + IVA cuadra al 100% con la DIAN.
 */
function evaluateBookAmount(
  hits: IndexedLine[],
  dianTotal: number,
): { amount: number; assumedTaxAmount: number } {
  if (!hits.length) return { amount: 0, assumedTaxAmount: 0 };
  const byComp = new Map<string, IndexedLine[]>();
  for (const h of hits) {
    const arr = byComp.get(h.base) || [];
    arr.push(h);
    byComp.set(h.base, arr);
  }

  const cands: number[] = [];
  for (const lines of byComp.values()) {
    const byAcc = new Map<string, number>();
    const byDescDeb = new Map<string, number>();
    let maxLine = 0;
    let sumDeb = 0;
    let sumCre = 0;
    let debOperational = 0;
    let debAssumedExplicit = 0;
    let retCre = 0;

    for (const h of lines) {
      maxLine = Math.max(maxLine, h.amt);
      byAcc.set(h.cuenta, round2((byAcc.get(h.cuenta) || 0) + h.amt));
      sumDeb = round2(sumDeb + h.debito);
      sumCre = round2(sumCre + h.credito);

      if (h.debito > 0) {
        if (isExplicitAssumedTaxLine(h)) {
          debAssumedExplicit = round2(debAssumedExplicit + h.debito);
        } else {
          debOperational = round2(debOperational + h.debito);
        }
      }
      if (h.credito > 0 && /^236[578]/.test((h.cuenta || "").trim())) {
        retCre = round2(retCre + h.credito);
      }

      const descKey = (h.descripcion || "").trim().toUpperCase();
      if (descKey) {
        byDescDeb.set(descKey, round2((byDescDeb.get(descKey) || 0) + h.debito));
      }
    }

    // 1. Retención asumida explícita (ej. PUC 531520 Impuestos asumidos) donde Gasto + IVA = Total DIAN
    if (
      dianTotal > 0 &&
      debAssumedExplicit > 0 &&
      debOperational > 0 &&
      Math.abs(debOperational - dianTotal) <= 5
    ) {
      return { amount: debOperational, assumedTaxAmount: debAssumedExplicit };
    }

    // 2. Retención asumida / Gross-up compensada contra créditos 2365/2367/2368 en el mismo comprobante y NIT
    if (dianTotal > 0 && retCre > 0 && sumDeb > dianTotal + 5) {
      const netDebMinusRet = round2(sumDeb - retCre);
      if (Math.abs(netDebMinusRet - dianTotal) <= 5) {
        return { amount: netDebMinusRet, assumedTaxAmount: retCre };
      }
    }

    // 3. Subconjunto exacto en legalizaciones multilínea (Gasto + IVA + Tasas = Total DIAN, más 1..3 líneas de retención asumida <= 16%)
    const debLines = lines.filter((h) => h.debito > 0);
    if (dianTotal > 0 && debLines.length >= 2 && debLines.length <= 14 && sumDeb > dianTotal + 5) {
      const excess = round2(sumDeb - dianTotal);
      if (excess > 0 && excess <= dianTotal * 0.16) {
        const smallNonIva = debLines.filter(
          (h) => !/^2408/.test((h.cuenta || "").trim()) && h.debito > 0 && h.debito <= excess + 2,
        );
        let matchedAssumed = 0;

        // 1 línea de retención asumida
        for (let a = 0; a < smallNonIva.length && !matchedAssumed; a++) {
          const s1 = round2(smallNonIva[a].debito);
          if (Math.abs(s1 - excess) <= 2 && debLines.length - 1 >= 1) {
            matchedAssumed = s1;
          }
        }
        // 2 líneas (ej. ReteFuente 4% + ReteICA 1% o 12.5‰ como en Lixkap y Metrocar CDA)
        for (let a = 0; a < smallNonIva.length && !matchedAssumed; a++) {
          for (let b = a + 1; b < smallNonIva.length && !matchedAssumed; b++) {
            const s2 = round2(smallNonIva[a].debito + smallNonIva[b].debito);
            if (Math.abs(s2 - excess) <= 2 && debLines.length - 2 >= 1) {
              matchedAssumed = s2;
            }
          }
        }
        // 3 líneas (ej. ReteFuente + ReteICA + ReteIVA)
        for (let a = 0; a < smallNonIva.length && !matchedAssumed; a++) {
          for (let b = a + 1; b < smallNonIva.length && !matchedAssumed; b++) {
            for (let c = b + 1; c < smallNonIva.length && !matchedAssumed; c++) {
              const s3 = round2(
                smallNonIva[a].debito + smallNonIva[b].debito + smallNonIva[c].debito,
              );
              if (Math.abs(s3 - excess) <= 2 && debLines.length - 3 >= 1) {
                matchedAssumed = s3;
              }
            }
          }
        }

        if (matchedAssumed > 0) {
          const operationalSum = round2(sumDeb - matchedAssumed);
          const remainingHasExpense = debLines.some(
            (h) => /^(5|6|7|14|15|17)/.test((h.cuenta || "").trim()) && h.debito > excess / 2,
          );
          if (remainingHasExpense && Math.abs(operationalSum - dianTotal) <= 2) {
            return { amount: operationalSum, assumedTaxAmount: matchedAssumed };
          }
        }
      }
    }

    cands.push(
      round2(maxLine),
      ...byAcc.values(),
      sumDeb,
      sumCre,
      ...byDescDeb.values(),
    );
  }

  const pos = cands.filter((n) => n > 0);
  if (!pos.length) return { amount: 0, assumedTaxAmount: 0 };
  const best = pos.reduce((b, v) => (Math.abs(v - dianTotal) < Math.abs(b - dianTotal) ? v : b));
  return { amount: round2(best), assumedTaxAmount: 0 };
}

function uniqueRegistros(hits: IndexedLine[], isDocNC?: boolean): string[] {
  if (isDocNC) {
    return [...new Set(hits.map((h) => h.base).filter(Boolean))];
  }
  const purchaseComps = hits
    .filter(
      (h) =>
        !h.base.startsWith("G ") &&
        !h.base.startsWith("G-") &&
        !h.base.startsWith("R ") &&
        !h.base.startsWith("R-") &&
        !h.base.startsWith("U ") &&
        !h.base.startsWith("U-") &&
        !/^(CE|RC|EGR|REC|PAG)[\s\-_]/i.test(h.base),
    )
    .map((h) => h.base)
    .filter(Boolean);
  return [...new Set(purchaseComps.length ? purchaseComps : hits.map((h) => h.base).filter(Boolean))];
}

function isDocumentoSoporte(doc: DianDoc): boolean {
  return isSoporte(doc.tipo) || (doc.prefijo || "").toUpperCase().startsWith("DS");
}

type VoucherCausationStats = {
  base: string;
  lines: IndexedLine[];
  hasCoreCausation: boolean;
  isReversal: boolean;
  isPayableCreationOnly: boolean;
  operationalAmount: number;
  assumedTaxAmount: number;
  netCoreExpDebit: number;
  netIvaDebit: number;
  netExpIva: number;
};

function isPaymentOrTreasuryBase(base: string): boolean {
  const letter = compLetter(base);
  return (
    letter === "G" ||
    letter === "R" ||
    /^(G|R|CE|RC|EGR|REC|PAG)[\s\-_]/i.test(base)
  );
}

function analyzeVoucherCausation(
  base: string,
  lines: IndexedLine[],
  doc: DianDoc,
  isSale: boolean,
): VoucherCausationStats {
  const dianTotal = doc.total || 0;
  let coreExpDeb = 0;
  let coreExpCre = 0;
  let ivaDeb = 0;
  let ivaCre = 0;
  let revCre = 0;
  let revDeb = 0;
  let payableCre = 0;
  let payableDeb = 0;
  let hasAnyCoreAcc = false;

  for (const h of lines) {
    const cta = (h.cuenta || "").trim();
    if (isSale) {
      if (/^4/.test(cta)) {
        hasAnyCoreAcc = true;
        revCre = round2(revCre + h.credito);
        revDeb = round2(revDeb + h.debito);
      }
      if (/^2408/.test(cta)) {
        ivaCre = round2(ivaCre + h.credito);
        ivaDeb = round2(ivaDeb + h.debito);
      }
    } else {
      if (/^(5(?!315)|6|7|14|15|17)/.test(cta)) {
        hasAnyCoreAcc = true;
        if (h.debito > 0 && !isExplicitAssumedTaxLine(h)) {
          coreExpDeb = round2(coreExpDeb + h.debito);
        }
        if (h.credito > 0) {
          coreExpCre = round2(coreExpCre + h.credito);
        }
      } else if (/^2408/.test(cta)) {
        hasAnyCoreAcc = true;
        ivaDeb = round2(ivaDeb + h.debito);
        ivaCre = round2(ivaCre + h.credito);
      } else if (/^(2205|2335)/.test(cta)) {
        payableCre = round2(payableCre + h.credito);
        payableDeb = round2(payableDeb + h.debito);
      }
    }
  }

  const netCoreExpDebit = round2(coreExpDeb - coreExpCre);
  const netIvaDebit = isSale ? round2(ivaCre - ivaDeb) : round2(ivaDeb - ivaCre);
  const netExpIva = isSale
    ? round2(revCre - revDeb + (ivaCre - ivaDeb))
    : round2(netCoreExpDebit + netIvaDebit);

  const hasCoreCausation = isSale
    ? revCre - revDeb > 1
    : netExpIva > 1 && (netCoreExpDebit > 1 || netIvaDebit > 1);
  const isReversal = isSale
    ? hasAnyCoreAcc && revCre - revDeb < -1
    : hasAnyCoreAcc && netExpIva < -1;
  const isPayableCreationOnly =
    !isSale && !hasAnyCoreAcc && payableCre - payableDeb > 1;

  const bookEval = evaluateBookAmount(lines, dianTotal);
  let operationalAmount = bookEval.amount;
  if (hasCoreCausation && netExpIva > 0) {
    if (
      operationalAmount <= 0 ||
      Math.abs(netExpIva - dianTotal) <= Math.abs(operationalAmount - dianTotal)
    ) {
      operationalAmount = netExpIva;
    }
  } else if (isPayableCreationOnly && operationalAmount <= 0) {
    operationalAmount = round2(payableCre - payableDeb);
  }

  return {
    base,
    lines,
    hasCoreCausation,
    isReversal,
    isPayableCreationOnly,
    operationalAmount: round2(operationalAmount),
    assumedTaxAmount: bookEval.assumedTaxAmount,
    netCoreExpDebit,
    netIvaDebit,
    netExpIva,
  };
}

const NON_INVOICE_PREFIX_STOP = new Set([
  "CM", "ANT", "OC", "CE", "RC", "OP", "CC", "REQ", "OT", "NC", "ND",
  "DEL", "NOV", "OCT", "DIC", "ENE", "FEB", "MAR", "ABR", "MAY", "JUN",
  "JUL", "AGO", "SEP", "DIA", "MES", "ANO", "POR", "CON", "PARA", "SERV",
  "PAGO", "CAJA", "REEM", "LEG", "VAL", "NIT", "CTA", "REF", "NUM",
]);

function isDateToken8(s: string): boolean {
  return /^20\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])$/.test(s);
}

function extractCandidateDocPairs(
  text: string,
  targetFolio: string,
): { pref: string; folio: string; raw: string }[] {
  const up = text.toUpperCase();
  const out: { pref: string; folio: string; raw: string }[] = [];
  const seen = new Set<string>();
  const pushPair = (pref: string, folioRaw: string, raw: string) => {
    const f = stripZeros(folioRaw);
    if (!f || f === "0" || f.length < 2 || isDateToken8(folioRaw)) return;
    const p = compact(pref);
    if (p && NON_INVOICE_PREFIX_STOP.has(p)) return;
    const k = `${p}|${f}`;
    if (seen.has(k)) return;
    seen.add(k);
    out.push({ pref: p, folio: f, raw });
  };

  // 1. Prefijo alfanumérico + separador explícito + folio (ej. FEFB-798, SR2-20760, FE-801)
  for (const m of up.matchAll(/\b([A-Z0-9]{1,6})[-_.]+0*(\d{2,12})\b/g)) {
    if (/^\d+$/.test(m[1]) && m[1].length >= 4) continue; // fechas 2026-11-19
    pushPair(m[1], m[2], m[0]);
  }
  // 2. Prefijo de letras pegado al folio (ej. FEFB798, FEFB801, FEPB798, FV6115)
  for (const m of up.matchAll(/\b([A-Z]{1,6})0*(\d{2,12})\b/g)) {
    pushPair(m[1], m[2], m[0]);
  }
  // 3. Prefijo corto de letras + espacio + folio (ej. FEFB 798, FAC 798, FACTURA 798)
  for (const m of up.matchAll(/\b([A-Z]{1,7})\s+0*(\d{2,12})\b/g)) {
    const pref = m[1];
    if (/^(FACT|FACTURA|FRA|FV|FE|FC|FAC|DOC)$/.test(pref)) {
      pushPair(pref === "FACTURA" || pref === "DOC" ? "" : pref, m[2], m[0]);
    } else if (pref.length <= 5 && !NON_INVOICE_PREFIX_STOP.has(pref)) {
      pushPair(pref, m[2], m[0]);
    }
  }
  // 4. Tokens pegados terminados en el folio objetivo con prefijo alfanumérico (ej. PJ3199875, SR320760)
  if (targetFolio && targetFolio.length >= 3) {
    const tokens = up.match(/\b[A-Z0-9]{3,20}\b/g) || [];
    for (const tok of tokens) {
      if (isDateToken8(tok)) continue;
      if (tok.endsWith(targetFolio) && tok.length > targetFolio.length) {
        const candPref = tok.slice(0, tok.length - targetFolio.length).replace(/0+$/, "");
        if (candPref && /[A-Z]/.test(candPref) && !NON_INVOICE_PREFIX_STOP.has(candPref)) {
          pushPair(candPref, targetFolio, tok);
        }
      }
    }
  }

  return out;
}

type DuplicateDiscoveryResult = {
  extraLines: IndexedLine[];
  typoNotes: { base: string; token: string; crossNit?: string }[];
  unnumberedNotes: { base: string }[];
};

/**
 * Busca causaciones duplicadas adicionales en otros comprobantes del mismo tercero (o bajo otro NIT con
 * prefijo+folio exacto) cuando la factura ya tuvo match exacto, cubriendo:
 * - Errores de digitación en el prefijo o folio del segundo asiento (ej. FEPB798 en P-004 vs FEFB798 en P-002 legalización/reembolso)
 * - Duplicados sin número de factura en descripción pero con idéntico NIT + base + IVA cuando los comprobantes de gasto superan las facturas DIAN
 * - Reembolsos contabilizados bajo NIT de empleado que repiten exactamente el prefijo+folio y valor de una factura ya causada
 *
 * Nunca marca como duplicado un pago/egreso (G/11xx), un reembolso que solo cancela CxP (2205 débito + 5315 asumida),
 * ni un cruce de anticipo (1330) porque exige causación positiva independiente de costo/gasto/activo/IVA.
 */
function findDuplicateCausationHits(
  doc: DianDoc,
  indexed: IndexedLine[],
  grupo: string,
  cpNit: string,
  primaryLines: IndexedLine[],
  takenExactByNit: Map<string, Set<string>>,
  takenFoliosByNit: Map<string, Set<string>>,
  dianDocCountForCp: number,
): DuplicateDiscoveryResult {
  const empty: DuplicateDiscoveryResult = { extraLines: [], typoNotes: [], unnumberedNotes: [] };
  if (
    isNoise(doc) ||
    isCreditNote(doc.tipo) ||
    isDocumentoSoporte(doc) ||
    isIssuedSale(doc, grupo) ||
    grupo !== "Recibido" ||
    !(doc.total > 0) ||
    !primaryLines.length
  ) {
    return empty;
  }

  const cpNitK = nitKey(cpNit);
  if (!cpNitK) return empty;

  const p = compact(doc.prefijo);
  const f = stripZeros(doc.folio);
  const want = p && f !== "0" ? p + f : "";
  const dianTotal = doc.total || 0;
  const dianIva = doc.iva || 0;
  const dianBase = dianIva > 0 ? round2(dianTotal - dianIva) : dianTotal;

  // Verificar que los hits primarios efectivamente contienen al menos una causación real
  const primaryByBase = new Map<string, IndexedLine[]>();
  for (const h of primaryLines) {
    if (!h.base || isPaymentOrTreasuryBase(h.base)) continue;
    const arr = primaryByBase.get(h.base) || [];
    arr.push(h);
    primaryByBase.set(h.base, arr);
  }
  const hasPrimaryCausation = [...primaryByBase.entries()].some(([base, lines]) => {
    const st = analyzeVoucherCausation(base, lines, doc, false);
    return st.hasCoreCausation || st.isPayableCreationOnly;
  });
  if (!hasPrimaryCausation) return empty;

  const matchedBases = new Set(primaryLines.map((l) => l.base).filter(Boolean));
  const nitExactSet = takenExactByNit.get(cpNitK) || new Set<string>();
  const nitFolioSet = takenFoliosByNit.get(cpNitK) || new Set<string>();

  const buildClustersForBase = (baseLines: IndexedLine[]): IndexedLine[][] => {
    const byDesc = new Map<string, IndexedLine[]>();
    const genericLines: IndexedLine[] = [];

    for (const l of baseLines) {
      const descNorm = (l.descripcion || "").trim().toUpperCase();
      const isGenericName = !descNorm || (l.nombre && compact(descNorm) === compact(l.nombre));
      if (isGenericName) {
        genericLines.push(l);
      } else {
        const arr = byDesc.get(descNorm) || [];
        arr.push(l);
        byDesc.set(descNorm, arr);
      }
    }

    if (byDesc.size <= 1) {
      return [baseLines];
    }

    // Fusionar descripciones distintas que compartan exactamente el mismo token de documento (ej. "FEFB798 SERV" y "FEFB798 IVA")
    const mergedByToken = new Map<string, IndexedLine[]>();
    const untokenized: IndexedLine[][] = [];
    for (const [descNorm, lines] of byDesc.entries()) {
      const pairs = extractCandidateDocPairs(
        `${descNorm} ${lines.map((x) => `${x.cruce} ${x.referencia || ""}`).join(" ")}`,
        f,
      );
      if (pairs.length === 1) {
        const tokKey = `${pairs[0].pref}|${pairs[0].folio}`;
        const existing = mergedByToken.get(tokKey) || [];
        mergedByToken.set(tokKey, existing.concat(lines));
      } else {
        untokenized.push(lines);
      }
    }

    const clusters = [...mergedByToken.values(), ...untokenized];
    if (clusters.length === 1) {
      return [clusters[0].concat(genericLines)];
    }
    return clusters;
  };

  // Agrupar líneas del mismo NIT en otros comprobantes (excluyendo tesorería/pagos/recaudos)
  const sameNitByBase = new Map<string, IndexedLine[]>();
  for (const l of indexed) {
    if (!l.base || matchedBases.has(l.base)) continue;
    if (!l.nitK || !(l.nitK === cpNitK || l.nitK.startsWith(cpNitK) || cpNitK.startsWith(l.nitK))) continue;
    if (
      l.kind === "pago" ||
      l.kind === "recaudo" ||
      isPaymentOrTreasuryBase(l.base) ||
      /^11/.test((l.cuenta || "").trim())
    ) {
      continue;
    }
    const arr = sameNitByBase.get(l.base) || [];
    arr.push(l);
    sameNitByBase.set(l.base, arr);
  }

  // Contar todos los clusters de causación de gasto del mismo NIT con idéntico valor (incluyendo los primarios)
  // para la salvaguarda de duplicados sin número de factura (Señal 2).
  let totalSameAmountExpenseClusters = 0;
  for (const [base, lines] of primaryByBase.entries()) {
    const st = analyzeVoucherCausation(base, lines, doc, false);
    if (
      st.hasCoreCausation &&
      (Math.abs(st.operationalAmount - dianTotal) <= 50 || Math.abs(st.netExpIva - dianTotal) <= 50) &&
      (dianIva <= 0 || Math.abs(st.netIvaDebit - dianIva) <= 50)
    ) {
      totalSameAmountExpenseClusters++;
    }
  }

  type EvaluatedCluster = {
    base: string;
    lines: IndexedLine[];
    stats: VoucherCausationStats;
    rawText: string;
    pairs: { pref: string; folio: string; raw: string }[];
    exactAmt: boolean;
    closeAmt: boolean;
    baseOnlyAmt: boolean;
    ivaMatch: boolean;
    referencesOtherDianDoc: boolean;
  };

  const evaluatedClusters: EvaluatedCluster[] = [];
  for (const [base, baseLines] of sameNitByBase.entries()) {
    const clusters = buildClustersForBase(baseLines);
    for (const clusterLines of clusters) {
      const stats = analyzeVoucherCausation(base, clusterLines, doc, false);
      if (!stats.hasCoreCausation) continue;

      const rawText = clusterLines
        .map((l) => `${l.descripcion} ${l.cruce} ${l.referencia || ""} ${l.observacion}`)
        .join(" ")
        .toUpperCase();
      const pairs = extractCandidateDocPairs(rawText, f);

      const exactAmt =
        Math.abs(stats.operationalAmount - dianTotal) <= 50 ||
        Math.abs(stats.netExpIva - dianTotal) <= 50;
      const closeAmt =
        closeAmount(stats.operationalAmount, dianTotal) ||
        closeAmount(stats.netExpIva, dianTotal);
      const baseOnlyAmt =
        dianIva > 0 &&
        (Math.abs(stats.operationalAmount - dianBase) <= 50 ||
          Math.abs(stats.netCoreExpDebit - dianBase) <= 50);
      const ivaMatch = dianIva <= 0 || Math.abs(stats.netIvaDebit - dianIva) <= 50;

      if (exactAmt && ivaMatch) {
        totalSameAmountExpenseClusters++;
      }

      const referencesOtherDianDoc = pairs.some((pair) => {
        const key = pair.pref + pair.folio;
        if (want && key === want) return false;
        if (pair.folio === f && f.length >= 3) return false;
        if (nitExactSet.has(key)) return true;
        if (pair.folio.length >= 3 && nitFolioSet.has(pair.folio) && pair.folio !== f) return true;
        return false;
      });

      evaluatedClusters.push({
        base,
        lines: clusterLines,
        stats,
        rawText,
        pairs,
        exactAmt,
        closeAmt,
        baseOnlyAmt,
        ivaMatch,
        referencesOtherDianDoc,
      });
    }
  }

  const extraLines: IndexedLine[] = [];
  const typoNotes: { base: string; token: string; crossNit?: string }[] = [];
  const unnumberedNotes: { base: string }[] = [];
  const addedBases = new Set<string>();

  for (const cand of evaluatedClusters) {
    if (cand.referencesOtherDianDoc) continue;

    // Señal 1a: Folio exacto (f.length >= 3) con error/variante en el prefijo (ej. FEPB-798 vs FEFB798, FEPB-801 vs FEFB801)
    let matchedToken = "";
    if (f.length >= 3 && (cand.closeAmt || cand.baseOnlyAmt)) {
      for (const pair of cand.pairs) {
        if (pair.folio !== f) continue;
        const candKey = pair.pref + pair.folio;
        if (pair.pref && nitExactSet.has(candKey) && candKey !== want) continue;
        const distP = p ? levenshtein(p, pair.pref) : 99;
        const isCommonPref = /^(FE|FV|FAC|FACT|FRA|FVE|FP|COM|FCP|FACV)$/i.test(pair.pref);
        const isPrefSimilar =
          (p &&
            (distP <= 1 ||
              isTransposition(p, pair.pref) ||
              (pair.pref.length >= 2 && (p.includes(pair.pref) || pair.pref.includes(p))))) ||
          pair.pref === "" ||
          isCommonPref;
        if (isPrefSimilar) {
          matchedToken = pair.pref ? `${pair.pref}-${f}` : `factura ${f}`;
          break;
        }
      }
    }

    // Señal 1b: Prefijo exacto (p.length >= 2) con typo/transposición de 1 dígito en folio + valor e IVA idénticos
    if (!matchedToken && p.length >= 2 && f.length >= 3 && cand.exactAmt && cand.ivaMatch) {
      for (const pair of cand.pairs) {
        if (pair.pref !== p || pair.folio === f || pair.folio.length < 3) continue;
        const candKey = pair.pref + pair.folio;
        if (nitExactSet.has(candKey) || nitFolioSet.has(pair.folio)) continue;
        const distF = levenshtein(f, pair.folio);
        const maxDist = Math.max(f.length, pair.folio.length) >= 6 ? 2 : 1;
        if ((distF >= 1 && distF <= maxDist) || isTransposition(f, pair.folio)) {
          matchedToken = `${pair.pref}-${pair.folio}`;
          break;
        }
      }
    }

    if (matchedToken) {
      extraLines.push(...cand.lines);
      typoNotes.push({ base: cand.base, token: matchedToken });
      addedBases.add(cand.base);
      continue;
    }

    // Señal 2: Causación duplicada sin número de factura en descripción, mismo NIT + mismo valor + mismo IVA,
    // cuando existen más comprobantes de gasto por ese valor que documentos DIAN del proveedor.
    if (
      cand.pairs.length === 0 &&
      cand.exactAmt &&
      cand.ivaMatch &&
      totalSameAmountExpenseClusters > dianDocCountForCp
    ) {
      extraLines.push(...cand.lines);
      unnumberedNotes.push({ base: cand.base });
      addedBases.add(cand.base);
    }
  }

  // Señal 1c (Cross-NIT): Reembolso contabilizado bajo NIT de otro tercero (ej. empleado) que contiene
  // exactamente el mismo prefijo+folio específico (p.length >= 2, f.length >= 3) e idéntico valor e IVA.
  if (p.length >= 2 && f.length >= 3 && want.length >= 5) {
    const crossNitByKey = new Map<string, IndexedLine[]>();
    for (const l of indexed) {
      if (!l.base || matchedBases.has(l.base) || addedBases.has(l.base)) continue;
      if (l.nitK === cpNitK) continue;
      if (
        l.kind === "pago" ||
        l.kind === "recaudo" ||
        isPaymentOrTreasuryBase(l.base) ||
        /^11/.test((l.cuenta || "").trim())
      ) {
        continue;
      }
      if (!(l.keys.has(want) || hasDocToken(l.blob, doc.prefijo, doc.folio))) continue;
      const gKey = `${l.base}|${l.nitK}`;
      const arr = crossNitByKey.get(gKey) || [];
      arr.push(l);
      crossNitByKey.set(gKey, arr);
    }

    for (const lines of crossNitByKey.values()) {
      const base = lines[0].base;
      const stats = analyzeVoucherCausation(base, lines, doc, false);
      if (!stats.hasCoreCausation) continue;
      const exactAmt =
        Math.abs(stats.operationalAmount - dianTotal) <= 50 ||
        Math.abs(stats.netExpIva - dianTotal) <= 50;
      const ivaMatch = dianIva <= 0 || Math.abs(stats.netIvaDebit - dianIva) <= 50;
      if (exactAmt && ivaMatch) {
        extraLines.push(...lines);
        typoNotes.push({
          base,
          token: numero(doc.prefijo, doc.folio),
          crossNit: lines[0].nombre || lines[0].nit || "otro tercero",
        });
        addedBases.add(base);
      }
    }
  }

  return { extraLines, typoNotes, unnumberedNotes };
}

type DuplicateAssessment = {
  isDuplicate: boolean;
  count: number;
  vouchers: VoucherCausationStats[];
  sumOperational: number;
  sumIva: number;
  sameVoucherMultiple?: number;
};

function assessDuplicateCausation(
  comps: string[],
  doc: DianDoc,
  registro: IndexedLine[] = [],
  dianDocCountForCp: number = 1,
  grupo: string = "Recibido",
  hasExplicitFolioMatch: boolean = true,
): DuplicateAssessment {
  const dianTotal = doc.total || 0;
  const dianIva = doc.iva || 0;
  const sale = isIssuedSale(doc, grupo);
  const none: DuplicateAssessment = {
    isDuplicate: false,
    count: comps.length ? 1 : 0,
    vouchers: [],
    sumOperational: 0,
    sumIva: 0,
  };

  if (!comps || !comps.length) return none;

  // Caso especial: doble digitación dentro del MISMO comprobante (ej. 2 líneas idénticas de gasto + 2 de IVA en el mismo P 002)
  if (comps.length === 1 && !sale && !isCreditNote(doc.tipo) && !isDocumentoSoporte(doc) && dianTotal > 0) {
    const compLines = registro.filter((l) => l.base === comps[0]);
    const stats = analyzeVoucherCausation(comps[0], compLines, doc, false);
    if (stats.hasCoreCausation && stats.netExpIva >= dianTotal * 1.95) {
      const mult = Math.round(stats.netExpIva / dianTotal);
      const coreExpDebLines = compLines.filter(
        (h) =>
          h.debito > 0 &&
          /^(5(?!315)|6|7|14|15|17)/.test((h.cuenta || "").trim()) &&
          !isExplicitAssumedTaxLine(h),
      );
      const sameMultipleAmt = mult >= 2 && Math.abs(stats.netExpIva - dianTotal * mult) <= 50;
      const sameMultipleIva = dianIva <= 0 || Math.abs(stats.netIvaDebit - dianIva * mult) <= 50;
      if (sameMultipleAmt && sameMultipleIva && coreExpDebLines.length >= mult) {
        return {
          isDuplicate: true,
          count: mult,
          vouchers: [stats],
          sumOperational: stats.netExpIva,
          sumIva: stats.netIvaDebit,
          sameVoucherMultiple: mult,
        };
      }
    }
    return none;
  }

  if (comps.length <= 1) return none;

  // 1. Nota Crédito cruzada con la causación original o nota de devolución (ej. U 001 + P 001)
  if (isCreditNote(doc.tipo) || comps.some((c) => c.startsWith("U"))) {
    const notasU = comps.filter((c) => c.startsWith("U"));
    const facturasP = comps.filter((c) => !c.startsWith("U"));
    if (notasU.length <= 1 && facturasP.length <= 1) {
      return none;
    }
  }

  // 2. Documentos soporte con no obligados (emisión P 003/004/005 + causación retenciones P 001/002)
  if (isDocumentoSoporte(doc) || /soporte|no\s*obligado|adquisici/i.test(doc.tipo)) {
    const f = stripZeros(doc.folio);
    const emisionComps = comps.filter((c) => compFolio(c) === f);
    const causacionComps = comps.filter((c) => !emisionComps.includes(c));
    if ((emisionComps.length <= 1 && causacionComps.length <= 1) || comps.length <= 2) {
      return none;
    }
  }

  // 3. Análisis real por partida doble en cada comprobante distinto (excluyendo egresos/recaudos G/R/11xx)
  const nonTreasuryComps = comps.filter((c) => {
    if (isPaymentOrTreasuryBase(c)) return false;
    const cLines = registro.filter((l) => l.base === c);
    const isAllTreasury =
      cLines.length > 0 &&
      cLines.every(
        (l) =>
          /^(G|E|R|CE|RC|EGR|REC|PAG)[\s\-_]/i.test(l.comprobante) ||
          /^11/.test((l.cuenta || "").trim()),
      );
    return !isAllTreasury;
  });
  if (nonTreasuryComps.length <= 1) return none;

  const statsList = nonTreasuryComps.map((base) =>
    analyzeVoucherCausation(
      base,
      registro.filter((l) => l.base === base),
      doc,
      sale,
    ),
  );

  const positiveCore = statsList.filter((s) => s.hasCoreCausation);
  const reversals = statsList.filter((s) => s.isReversal);

  // A. Caso principal (contabilidad completa con cuentas 5/6/7/14/15/17/2408 o 4xxx en ventas):
  // Dos o más comprobantes debitan independientemente costo/gasto/activo/IVA para la misma factura.
  // Esto captura P-004 + P-002 (Reembolso CM / Legalización) que doblaron el gasto y el IVA,
  // mientras ignora reembolsos legítimos (como CM727) que solo debitan 2205 + 5315 para cancelar la CxP,
  // y también ignora cruces de anticipo (1330/2805) o anulaciones con reversión.
  if (positiveCore.length >= 2) {
    const effectiveCount = positiveCore.length - reversals.length;
    if (effectiveCount <= 1) return none;

    const sumOperational = round2(positiveCore.reduce((s, v) => s + v.operationalAmount, 0));
    const sumIva = round2(positiveCore.reduce((s, v) => s + Math.max(0, v.netIvaDebit), 0));

    // Salvaguarda: si los comprobantes son causaciones parciales divididas que suman el valor de la factura, NO es duplicado
    if (dianTotal > 0 && sumOperational <= dianTotal * 1.15) {
      return none;
    }

    // Salvaguarda: solo perdonar por dianDocCountForCp cuando el cruce fue genérico (sin folio explícito)
    if (!hasExplicitFolioMatch && dianDocCountForCp >= effectiveCount) {
      return none;
    }

    return {
      isDuplicate: true,
      count: effectiveCount,
      vouchers: positiveCore,
      sumOperational,
      sumIva,
    };
  }

  // B. Si exactamente 1 comprobante tiene causación de costo/gasto/activo/IVA,
  // los demás comprobantes son pagos (2205 débito), cruces de anticipo (1330), retenciones o tesorería → NO duplicado.
  if (positiveCore.length === 1) {
    return none;
  }

  // C. Auxiliar filtrado solo a cuentas por pagar (2205/2335 sin cuentas de gasto/IVA en el archivo):
  const payableCreations = statsList.filter((s) => s.isPayableCreationOnly);
  if (payableCreations.length >= 2) {
    const sumOperational = round2(payableCreations.reduce((s, v) => s + v.operationalAmount, 0));
    if (dianTotal > 0 && sumOperational <= dianTotal * 1.15) {
      return none;
    }
    if (!hasExplicitFolioMatch && dianDocCountForCp >= payableCreations.length) {
      return none;
    }
    return {
      isDuplicate: true,
      count: payableCreations.length,
      vouchers: payableCreations,
      sumOperational,
      sumIva: 0,
    };
  }

  return none;
}

function classifyRow(
  doc: DianDoc,
  registro: IndexedLine[],
  amount: number,
  dianDocCountForCp: number = 1,
  grupo: string = "Recibido",
  dupAssessment?: DuplicateAssessment,
): EstadoConciliacion {
  if (isNoise(doc) && !(doc.total > 0)) return "no_aplica";
  if (!registro.length) return isNoise(doc) ? "no_aplica" : "pendiente";
  const comps = uniqueRegistros(registro, isCreditNote(doc.tipo));
  const dup =
    dupAssessment ||
    assessDuplicateCausation(comps, doc, registro, dianDocCountForCp, grupo, true);
  if (dup.isDuplicate) return "duplicado";
  const dianTotal = doc.total || 0;
  if (dianTotal > 0 && amount > 0) {
    const diff = Math.abs(dianTotal - amount);
    const rel = diff / dianTotal;
    // Cualquier descuadre real superior a $1.000 COP (y > 0.5%, o > $2.500 COP en facturas grandes)
    // debe clasificarse como "diferencia" para no ocultar descuadres ni retenciones netas en la tabla
    if (diff > 1000 && (rel > 0.005 || diff > 2500)) {
      return "diferencia";
    }
  }
  return "conciliado";
}

function toHits(lines: IndexedLine[]): MovHit[] {
  const unique: MovHit[] = [];
  const seen = new Set<string>();
  for (const h of lines) {
    const id = `${h.base}|${h.cuenta}|${h.debito}|${h.credito}|${h.descripcion}`;
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push({
      comprobante: h.comprobante,
      fecha: h.fecha,
      nit: h.nit,
      nombre: h.nombre,
      descripcion: h.descripcion,
      cruce: h.cruce,
      cuenta: h.cuenta,
      debito: h.debito,
      credito: h.credito,
    });
  }
  return unique;
}

function findCruzes(rows: ConciliacionRow[]): CruceNC[] {
  const ncs = rows.filter((r) => isCreditNote(r.tipo) && r.totalDian > 0);
  const facts = rows.filter((r) => isInvoiceLike(r.tipo) && !isCreditNote(r.tipo) && r.totalDian > 0);
  const usedF = new Set<string>();
  const usedN = new Set<string>();
  const out: CruceNC[] = [];
  for (const nc of ncs) {
    const nit = nitKey(nc.nitContraparte);
    const cand = facts
      .filter((f) => !usedF.has(f.id) && nitKey(f.nitContraparte) === nit && closeAmount(f.totalDian, nc.totalDian))
      .sort((a, b) => {
        const fNumA = stripZeros(a.folio);
        const fNumB = stripZeros(b.folio);
        const ncText = `${nc.numero} ${nc.alerta || ""}`.toUpperCase();
        const aMentioned = Boolean(fNumA && fNumA.length >= 3 && ncText.includes(fNumA));
        const bMentioned = Boolean(fNumB && fNumB.length >= 3 && ncText.includes(fNumB));
        if (aMentioned && !bMentioned) return -1;
        if (!aMentioned && bMentioned) return 1;

        // Criterio contable: Priorizar anular facturas que NO están causadas en libros (pendiente/posible_typo)
        // para preservar las facturas que el usuario efectivamente legalizó y registró en contabilidad
        const aIsPendiente = a.estado === "pendiente" || a.estado === "posible_typo" ? 1 : 0;
        const bIsPendiente = b.estado === "pendiente" || b.estado === "posible_typo" ? 1 : 0;
        if (aIsPendiente !== bIsPendiente) {
          return bIsPendiente - aIsPendiente;
        }

        return Math.abs(a.totalDian - nc.totalDian) - Math.abs(b.totalDian - nc.totalDian);
      });
    const f = cand[0];
    if (!f) continue;
    usedF.add(f.id);
    usedN.add(nc.id);
    out.push({
      id: `cruce-${f.id}-${nc.id}`,
      nit: nc.nitContraparte,
      nombre: nc.nombreContraparte,
      facturaId: f.id,
      facturaNumero: f.numero,
      notaId: nc.id,
      notaNumero: nc.numero,
      valor: nc.totalDian,
      facturaEstado: f.estado,
      notaEstado: nc.estado,
    });
  }
  return out;
}

/**
 * Extrae los eventos RADIAN reales (030 Acuse, 031 Reclamo, 032 Recibo bien, 033 Aceptación expresa, 034 Aceptación tácita)
 * contenidos en las filas `Application response` del reporte oficial de la DIAN, indexados por `nitProveedor|prefijoFolio` y `prefijoFolio`.
 */
function extractRadianEventsMap(
  dian: DianDoc[],
  companyNit: string,
): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const addEvt = (key: string, label: string) => {
    if (!key) return;
    const arr = map.get(key) || [];
    if (!arr.includes(label)) {
      arr.push(label);
      map.set(key, arr);
    }
  };

  for (const d of dian) {
    const rawText = `${d.tipo || ""} ${d.estadoDian || ""} ${d.prefijo || ""} ${d.folio || ""}`;
    const isEventRow =
      isNoise(d) ||
      /\b(030|031|032|033|034)\b/.test(d.tipo || "") ||
      /acuse\s+de\s+recibo|recibo\s+del\s+bien|aceptaci[oó]n\s+(expresa|t[aá]cita)|reclamo\s+de\s+la\s+factura/i.test(
        d.tipo || "",
      );
    if (!isEventRow || (d.total && d.total > 0)) continue;

    let label = "Evento RADIAN registrado";
    if (/031|reclamo|rechaz/i.test(rawText)) {
      label = "031 Reclamo de la factura";
    } else if (/034|t[aá]cita/i.test(rawText)) {
      label = "034 Aceptación tácita";
    } else if (/033|aceptaci[oó]n\s+expresa/i.test(rawText)) {
      label = "033 Aceptación expresa";
    } else if (/032|recibo\s+del\s+bien|mercanc[ií]a|servicio/i.test(rawText)) {
      label = "032 Recibo del bien/servicio";
    } else if (/030|acuse/i.test(rawText)) {
      label = "030 Acuse de recibo";
    } else {
      label = `Evento RADIAN (${d.fechaEmision || "Aprobado"})`;
    }

    const cp = counterpart(d, companyNit);
    const cpNit = nitKey(cp.nit);

    const refCandidates: string[] = [];
    if (d.docReferencia) {
      const cRef = compact(d.docReferencia);
      if (cRef.length >= 2) refCandidates.push(cRef);
    }
    const pf = compact(d.prefijo) + stripZeros(d.folio);
    if (pf && pf !== "0" && pf.length >= 2) {
      refCandidates.push(pf);
    }
    const fOnly = stripZeros(d.folio);
    if (fOnly && fOnly !== "0" && fOnly.length >= 3) {
      refCandidates.push(fOnly);
    }

    for (const ref of refCandidates) {
      if (cpNit) addEvt(`${cpNit}|${ref}`, label);
      addEvt(`*|${ref}`, label);
    }
  }

  return map;
}

export function conciliar(
  dian: DianDoc[],
  mov: MovLine[],
  periodLabel: string,
): ConciliacionResult {
  const company = detectCompany(dian);
  const indexed = indexMov(mov);
  const radianMap = extractRadianEventsMap(dian, company.nit);
  const compByBase = new Map<string, IndexedLine[]>();
  for (const item of indexed) {
    if (!item.base) continue;
    const arr = compByBase.get(item.base) || [];
    arr.push(item);
    compByBase.set(item.base, arr);
  }
  const takenExact = new Set(
    dian.map((d) => compact(d.prefijo) + stripZeros(d.folio)).filter((k) => k.length > 3),
  );
  const usedBases = new Set<string>();

  // Contar documentos DIAN por tercero y valor + indexar prefijos/folios conocidos por NIT
  // para evitar robar facturas legítimas del mismo proveedor al buscar dobles causaciones con typo
  const dianCounts = new Map<string, number>();
  const takenExactByNit = new Map<string, Set<string>>();
  const takenFoliosByNit = new Map<string, Set<string>>();
  for (const d of dian) {
    if (isNoise(d)) continue;
    const cp = counterpart(d, company.nit);
    const nk = nitKey(cp.nit);
    const k = `${nk}_${Math.round(d.total || 0)}`;
    dianCounts.set(k, (dianCounts.get(k) || 0) + 1);
    if (nk) {
      const fStr = stripZeros(d.folio);
      const pfStr = compact(d.prefijo) + fStr;
      if (!takenExactByNit.has(nk)) takenExactByNit.set(nk, new Set<string>());
      if (!takenFoliosByNit.has(nk)) takenFoliosByNit.set(nk, new Set<string>());
      if (pfStr && pfStr !== "0") takenExactByNit.get(nk)!.add(pfStr);
      if (fStr && fStr !== "0") takenFoliosByNit.get(nk)!.add(fStr);
    }
  }

  const rows: ConciliacionRow[] = [];

  dian.forEach((doc, i) => {
    const grupo = grupoOf(doc, company.nit);
    const cp = counterpart(doc, company.nit);
    const cpKey = `${nitKey(cp.nit)}_${Math.round(doc.total || 0)}`;
    const dianDocCountForCp = dianCounts.get(cpKey) || 1;
    const found = isNoise(doc)
      ? { lines: [], via: "", score: 0 }
      : collectHits(doc, indexed, grupo, cp.nit, takenExact);

    // Buscar posibles segundas causaciones duplicadas (ej. factura ya causada en P-004 y vuelta a causar
    // en P-002 de reembolso/legalización con error de prefijo como FEFB798 vs FEPB798, sin número o bajo otro NIT)
    let dupDiscovery: DuplicateDiscoveryResult = {
      extraLines: [],
      typoNotes: [],
      unnumberedNotes: [],
    };
    if (found.score >= 80 && found.lines.length > 0 && !isNoise(doc)) {
      dupDiscovery = findDuplicateCausationHits(
        doc,
        indexed,
        grupo,
        cp.nit,
        found.lines,
        takenExactByNit,
        takenFoliosByNit,
        dianDocCountForCp,
      );
      if (dupDiscovery.extraLines.length > 0) {
        const extraUnique = dupDiscovery.extraLines.filter(
          (l) =>
            !found.lines.some(
              (x) =>
                x.base === l.base &&
                x.cuenta === l.cuenta &&
                x.debito === l.debito &&
                x.credito === l.credito &&
                x.descripcion === l.descripcion,
            ),
        );
        if (extraUnique.length > 0) {
          found.lines = found.lines.concat(extraUnique);
        }
      }
    }

    found.lines.forEach((h) => {
      if (h.base && found.score >= 80) usedBases.add(h.base);
    });

    const isNC = isCreditNote(doc.tipo);
    const registro = registroLines(doc, grupo, found.lines);
    const comps = uniqueRegistros(registro, isNC);
    const hasExplicitFolioMatch =
      found.score >= 80 && dupDiscovery.unnumberedNotes.length === 0;
    const dupAssessment = assessDuplicateCausation(
      comps,
      doc,
      registro,
      dianDocCountForCp,
      grupo,
      hasExplicitFolioMatch,
    );
    const bookEval = evaluateBookAmount(registro, doc.total || 0);
    const totalSiigo =
      dupAssessment.isDuplicate && dupAssessment.sumOperational > 0
        ? dupAssessment.sumOperational
        : bookEval.amount;
    const assumedTaxAmount = dupAssessment.isDuplicate ? 0 : bookEval.assumedTaxAmount;
    let estado = classifyRow(
      doc,
      registro,
      totalSiigo,
      dianDocCountForCp,
      grupo,
      dupAssessment,
    );
    let alerta = "";
    let matchVia = found.via;

    if (estado === "duplicado") {
      const dupCompNames =
        dupAssessment.vouchers.length > 0
          ? dupAssessment.vouchers.map((v) => v.base)
          : comps;
      const excessBooks = round2(Math.max(0, totalSiigo - (doc.total || 0)));
      const excessIva =
        (doc.iva || 0) > 0 && dupAssessment.sumIva > (doc.iva || 0) + 1
          ? round2(dupAssessment.sumIva - (doc.iva || 0))
          : 0;
      const noteParts: string[] = [];
      for (const tn of dupDiscovery.typoNotes) {
        if (tn.crossNit) {
          noteParts.push(`${tn.base} bajo tercero "${tn.crossNit}"`);
        } else {
          noteParts.push(`digitada como ${tn.token} en ${tn.base}`);
        }
      }
      for (const un of dupDiscovery.unnumberedNotes) {
        noteParts.push(`sin N° de factura en ${un.base} con mismo NIT y valor`);
      }
      const noteSuffix = noteParts.length ? ` — ${noteParts.join("; ")}` : "";
      const excessSuffix =
        excessBooks > 0
          ? ` Sobrecosto en libros: $${excessBooks.toLocaleString("es-CO")}${
              excessIva > 0
                ? ` (incluye $${excessIva.toLocaleString("es-CO")} de IVA descontable duplicado)`
                : ""
            }.`
          : "";

      if (dupAssessment.sameVoucherMultiple) {
        alerta = `Causada ${dupAssessment.sameVoucherMultiple} veces dentro del mismo comprobante (${dupCompNames[0]}).${excessSuffix}`;
      } else {
        alerta = `Doble causación en ${dupCompNames.length} comprobantes (${dupCompNames.join(" y ")}${noteSuffix}).${excessSuffix}`;
      }
      if (noteParts.length) {
        matchVia = `${matchVia}+doble causación`;
      }
    } else if (found.score === 40) {
      estado = "posible_typo";
      const token = found.via.replace("posible digitación ", "");
      const isPrefMismatch = doc.prefijo && !token.toUpperCase().startsWith(compact(doc.prefijo));
      alerta = isPrefMismatch
        ? `En el movimiento aparece ${token} (mismo NIT y valor). Posible error al digitar el prefijo de la factura (esperado: ${doc.prefijo}).`
        : `En el movimiento aparece ${token} (mismo NIT y valor). Posible error al digitar el número de factura.`;
    } else if (estado === "diferencia") {
      alerta = `DIAN: $${(doc.total || 0).toLocaleString("es-CO")} vs Libros: $${totalSiigo.toLocaleString("es-CO")}.`;
    } else if (assumedTaxAmount > 0 && estado === "conciliado") {
      alerta = `Conciliada al 100% ($${(doc.total || 0).toLocaleString("es-CO")}). En libros incluye retención asumida por $${assumedTaxAmount.toLocaleString("es-CO")} (${comps.join(", ")}).`;
    } else if (isDocumentoSoporte(doc) && comps.length > 1 && estado === "conciliado") {
      const f = stripZeros(doc.folio);
      const emisionComp = comps.find((c) => compFolio(c) === f) || comps[0];
      const causacionComps = comps.filter((c) => c !== emisionComp);
      const causacionLabel = causacionComps.length ? causacionComps.join(", ") : (comps[1] || "Causación");

      matchVia = `Doc. soporte emitido (${emisionComp}) + Causación retenciones (${causacionLabel})`;
      alerta = `Ciclo completo: Emisión soporte (${emisionComp}) y causación con retenciones (${causacionLabel}).`;
    } else if (isNC && comps.some((c) => c.startsWith("U")) && estado === "conciliado") {
      matchVia = "Nota de devolución / ajuste en libros (Comprobante U)";
      alerta = `Registrada en comprobante ${comps.join(", ")} cruzando con la factura correspondiente.`;
    } else if (
      estado === "conciliado" &&
      totalSiigo > 0 &&
      Math.abs(round2((doc.total || 0) - totalSiigo)) > 0
    ) {
      const minorDiff = round2(Math.abs((doc.total || 0) - totalSiigo));
      alerta = `Conciliada con ajuste menor por redondeo de $${minorDiff.toLocaleString("es-CO")} COP.`;
    }

    const prioridad: "audit" | "secundario" =
      grupo === "Recibido" && !isNoise(doc) && !NOMINA.test(doc.tipo) ? "audit" : "secundario";

    // Asociar eventos RADIAN reales provenientes de filas Application response o del estado DIAN
    const cpNitForEvt = nitKey(cp.nit);
    const pfKey = compact(doc.prefijo) + stripZeros(doc.folio);
    const fOnlyKey = stripZeros(doc.folio);
    const matchedEvents: string[] = [];
    if (!isNoise(doc)) {
      const fromExact =
        (cpNitForEvt && pfKey ? radianMap.get(`${cpNitForEvt}|${pfKey}`) : undefined) ||
        (cpNitForEvt && fOnlyKey ? radianMap.get(`${cpNitForEvt}|${fOnlyKey}`) : undefined) ||
        (pfKey && pfKey.length >= 4 ? radianMap.get(`*|${pfKey}`) : undefined) ||
        [];
      for (const ev of fromExact) {
        if (!matchedEvents.includes(ev)) matchedEvents.push(ev);
      }
      if (/aceptaci[oó]n\s+(expresa|t[aá]cita)/i.test(doc.estadoDian || "")) {
        if (!matchedEvents.some((e) => /033|034|aceptaci/i.test(e))) {
          matchedEvents.push("033/034 Aceptación registrada en DIAN");
        }
      } else if (/reclamo|rechazad/i.test(doc.estadoDian || "")) {
        if (!matchedEvents.some((e) => /031|reclamo/i.test(e))) {
          matchedEvents.push("031 Reclamo registrado en DIAN");
        }
      }
    }

    const fpNorm = (doc.formaPago || "").toLowerCase().trim();
    const isDocContado =
      fpNorm === "1" || fpNorm.includes("contado") || fpNorm.includes("efectivo") || fpNorm.includes("inmediato");
    const radianStatus = isDocContado
      ? "exento_contado"
      : matchedEvents.some((e) => /031|reclamo/i.test(e))
        ? "reclamada"
        : matchedEvents.some((e) => /033|034|aceptaci/i.test(e)) || matchedEvents.length >= 2
          ? "aceptada"
          : matchedEvents.length === 1
            ? "en_proceso"
            : "sin_eventos";

    rows.push({
      id: `d-${i}-${(doc.cufe || String(i)).slice(0, 12)}`,
      estado,
      grupo,
      tipo: doc.tipo,
      prefijo: (doc.prefijo || "").trim(),
      folio: String(doc.folio || "").trim(),
      numero: numero(doc.prefijo, doc.folio),
      cufe: doc.cufe || "",
      fecha: doc.fechaEmision || doc.fechaRecepcion,
      nitContraparte: cp.nit,
      nombreContraparte: cp.nombre,
      iva: doc.iva || 0,
      inc: doc.inc || 0,
      totalDian: doc.total || 0,
      totalSiigo: totalSiigo > 0 ? totalSiigo : (estado === "conciliado" ? doc.total || 0 : 0),
      diferencia: round2((doc.total || 0) - totalSiigo),
      hits: toHits(found.lines),
      comprobantes: comps,
      matchVia,
      prioridad,
      linked: [],
      alerta,
      formaPago: doc.formaPago || "",
      eventosRadian: matchedEvents.length > 0 ? matchedEvents : undefined,
      radianStatus: !isNoise(doc) ? radianStatus : undefined,
    });
  });

  // 2nd Pass: Batch / Totalized Invoices (e.g. Camara de Comercio, Peajes, compras en bloque del mismo día)
  const unmatched = rows.filter((r) => r.estado === "pendiente" && r.totalDian > 0 && r.grupo === "Recibido");

  // Agrupamos primero por NIT + FECHA (compras del mismo día registradas en bloque en libros)
  // y luego por NIT completo en el mes
  const groupsToTry: { key: string; nitK: string; docs: typeof unmatched }[] = [];

  // A. Agrupación por NIT + FECHA (mismo día de compra)
  const byNitDate = new Map<string, typeof unmatched>();
  unmatched.forEach((r) => {
    const k = `${nitKey(r.nitContraparte)}|${r.fecha}`;
    const arr = byNitDate.get(k) || [];
    arr.push(r);
    byNitDate.set(k, arr);
  });
  byNitDate.forEach((docs, key) => {
    if (docs.length >= 2) {
      groupsToTry.push({ key, nitK: key.split("|")[0], docs });
    }
  });

  // B. Agrupación por solo NIT (mes completo)
  const byNitOnly = new Map<string, typeof unmatched>();
  unmatched.forEach((r) => {
    const k = nitKey(r.nitContraparte);
    const arr = byNitOnly.get(k) || [];
    arr.push(r);
    byNitOnly.set(k, arr);
  });
  byNitOnly.forEach((docs, key) => {
    if (docs.length >= 2) {
      groupsToTry.push({ key, nitK: key, docs });
    }
  });

  for (const { nitK, docs } of groupsToTry) {
    const activeDocs = docs.filter((d) => d.estado === "pendiente");
    if (activeDocs.length < 2) continue;

    const sumDocs = activeDocs.reduce((s, d) => s + d.totalDian, 0);
    const availMov = indexed.filter(
      (l) => l.nitK === nitK && !usedBases.has(l.base) && l.kind !== "recaudo",
    );
    const compGroups = new Map<string, IndexedLine[]>();
    availMov.forEach((l) => {
      const arr = compGroups.get(l.base) || [];
      arr.push(l);
      compGroups.set(l.base, arr);
    });

    // Ordenar comprobantes para dar prioridad a causaciones (P) sobre egresos (G)
    const sortedCompEntries = [...compGroups.entries()].sort(([baseA], [baseB]) => {
      const isAP = baseA.startsWith("P") ? 1 : 0;
      const isBP = baseB.startsWith("P") ? 1 : 0;
      return isBP - isAP;
    });

    for (const [base, lines] of sortedCompEntries) {
      const compTotal = Math.max(...lines.map((l) => Math.max(l.debito, l.credito, l.amt)));
      if (closeAmount(compTotal, sumDocs)) {
        // Absorber líneas vinculadas por el mismo cruce contable (ej. causación P 002 y egreso G 002)
        const cruces = new Set(lines.map((l) => l.cruce).filter(Boolean));
        let allMatchedLines = [...lines];
        if (cruces.size > 0) {
          const linkedCruces = indexed.filter(
            (l) => l.cruce && cruces.has(l.cruce) && (l.nitK === nitK || !l.nitK) && !usedBases.has(l.base),
          );
          linkedCruces.forEach((l) => usedBases.add(l.base));
          allMatchedLines = allMatchedLines.concat(linkedCruces);
        }

        const allComps = [...new Set(allMatchedLines.map((l) => l.base))];
        activeDocs.forEach((d) => {
          d.estado = "totalizado";
          d.hits = toHits(allMatchedLines);
          d.comprobantes = allComps;
          d.totalSiigo = d.totalDian;
          d.diferencia = 0;
          d.matchVia = `totalizado en bloque (${base})`;
          d.alerta = `Totalizado en libros en comprobante ${base} ($${compTotal.toLocaleString("es-CO")}) junto con ${activeDocs.length} facturas del mismo proveedor.`;
        });
        usedBases.add(base);
        break;
      }
    }
  }

  // 3rd Pass: Single Invoices with same NIT and same Amount (Typo / Folio review / CCB)
  rows
    .filter((r) => r.estado === "pendiente" && r.totalDian > 0 && r.grupo === "Recibido")
    .forEach((r) => {
      const k = nitKey(r.nitContraparte);
      if (!k) return;
      // A. Búsqueda de causación por comprobante multilínea (soporta IVA discriminado: e.g. Base 530515 + IVA 240803 en World Office, Siigo, Helisa, Alegra)
      const unassignedByBase = new Map<string, IndexedLine[]>();
      for (const l of indexed) {
        if (l.nitK === k && !usedBases.has(l.base) && !/rendimiento/i.test(l.descripcion) && l.kind !== "recaudo") {
          const list = unassignedByBase.get(l.base) || [];
          list.push(l);
          unassignedByBase.set(l.base, list);
        }
      }

      for (const [base, lines] of unassignedByBase.entries()) {
        const isFinancialOrComm =
          !/camara\s+de\s+comercio|c\.?\s*de\s*comercio/i.test(r.nombreContraparte) &&
          (/credicorp|banco|fiduciaria|fidu|bancolombia|davivienda|bbva|occidente|popular/i.test(r.nombreContraparte) ||
            /banco.*bogot[aá]|bco.*bogot[aá]/i.test(r.nombreContraparte) ||
            /comisi[oó]n|tarifa|bancari/i.test(r.tipo) ||
            lines.some((x) => /^53/.test(x.cuenta) || /comisi[oó]n|banc/i.test(x.descripcion)));

        if (!isFinancialOrComm) continue;

        const debTotal = lines.filter((x) => x.debito > 0).reduce((s, x) => s + x.debito, 0);
        const has53 = lines.some((x) => /^53/.test(x.cuenta));
        const has2408 = lines.some((x) => /^2408/.test(x.cuenta));

        if (has53 && Math.abs(debTotal - r.totalDian) <= 50) {
          const ivaNote = has2408 ? " (IVA discriminado)" : "";
          r.estado = "conciliado";
          r.hits = toHits(lines);
          r.comprobantes = [base];
          r.totalSiigo = r.totalDian;
          r.diferencia = 0;
          r.matchVia = `Comisión bancaria en ${base}${ivaNote}`;
          r.alerta = `Comisión registrada en comprobante ${base} a gastos financieros (${[...new Set(lines.map((x) => x.cuenta).filter(Boolean))].join(", ")})${ivaNote}.`;
          usedBases.add(base);
          return;
        }
      }

      // B. Búsqueda por línea individual de causación
      const avail = indexed.filter(
        (l) => l.nitK === k && !usedBases.has(l.base) && (l.kind === "compra" || l.kind === "pago") && !/rendimiento/i.test(l.descripcion),
      );
      // Priorizar causaciones (P) sobre pagos (G)
      avail.sort((a, b) => {
        const isAP = a.base.startsWith("P") ? 1 : 0;
        const isBP = b.base.startsWith("P") ? 1 : 0;
        return isBP - isAP;
      });

      for (const l of avail) {
        // En este paso NO hubo coincidencia de número de factura.
        // Por lo tanto, SOLO podemos considerar coincidencia si el valor es idéntico (diferencia <= 50 pesos por centavos)
        // NUNCA si los valores son notablemente distintos.
        const diffAbs = Math.abs(l.amt - r.totalDian);
        const isSameValue = diffAbs <= 50;

        if (isSameValue) {
          const isCamara = /camara\s+de\s+comercio/i.test(r.nombreContraparte);
          const isNC = isCreditNote(r.tipo);

          // Absorber líneas vinculadas por el mismo cruce contable (ej. causación P y egreso G)
          let matchedLines = [l];
          if (l.cruce) {
            const linkedCruces = indexed.filter(
              (x) => x.cruce === l.cruce && (x.nitK === k || !x.nitK) && !usedBases.has(x.base),
            );
            linkedCruces.forEach((x) => usedBases.add(x.base));
            matchedLines = matchedLines.concat(linkedCruces);
          }
          usedBases.add(l.base);

          if (isCamara) {
            r.estado = "conciliado";
            r.hits = toHits(matchedLines);
            r.comprobantes = [...new Set(matchedLines.map((x) => x.base))];
            r.totalSiigo = r.totalDian;
            r.diferencia = 0;
            r.matchVia = `certificado/factura CCB en ${l.base}`;
            r.alerta = `Registrado en libros en comprobante ${l.base} ($${r.totalDian.toLocaleString("es-CO")}).`;
            return;
          } else if (isNC) {
            // Nota Crédito que anula una causación previa en libros (e.g. Seguros en USD / Ajuste TRM)
            r.estado = "cruce_nc";
            r.hits = toHits([l]);
            r.comprobantes = [l.base];
            r.totalSiigo = l.amt;
            r.diferencia = round2(r.totalDian - l.amt);

            // Buscar si en libros hay un comprobante de pago G asociado
            const paymentG = indexed.find(
              (p) =>
                p.nitK === k &&
                p.kind === "pago" &&
                (Math.abs(p.amt - r.totalDian) <= 50 || (p.cruce && l.cruce && p.cruce === l.cruce)),
            );
            const paymentText = paymentG ? ` pagada con egreso ${paymentG.base}` : "";
            const oldDocRef = l.cruce || l.descripcion.match(/\b(POL-?\d+|\d{6,})\b/i)?.[0] || l.base;

            // Buscar si hay una nueva factura de re-emisión por TRM del mismo emisor
            const newerInvoice = rows.find(
              (f) =>
                f.id !== r.id &&
                isInvoiceLike(f.tipo) &&
                !isCreditNote(f.tipo) &&
                nitKey(f.nitContraparte) === k &&
                f.estado === "pendiente",
            );

            if (newerInvoice) {
              const diffTrm = round2(Math.abs(r.totalDian - newerInvoice.totalDian));
              r.matchVia = `Nota Crédito anula causación previa (${l.base})`;
              r.alerta = `Anula la causación previa en libros ${l.base} (${oldDocRef}, $${r.totalDian.toLocaleString("es-CO")})${paymentText}. Enlazada con la nueva factura ${newerInvoice.numero} por ajuste de TRM.`;

              newerInvoice.alerta = `Póliza/Factura re-emitida por ajuste de TRM ($${newerInvoice.totalDian.toLocaleString("es-CO")}). La Nota Crédito ${r.numero} anuló la causación previa ${l.base}${paymentText}. Diferencia por TRM: $${diffTrm.toLocaleString("es-CO")}.`;

              if (!r.linked.some((item) => item.id === newerInvoice.id)) {
                r.linked.push({
                  id: newerInvoice.id,
                  numero: newerInvoice.numero,
                  tipo: newerInvoice.tipo,
                  total: newerInvoice.totalDian,
                });
              }
              if (!newerInvoice.linked.some((item) => item.id === r.id)) {
                newerInvoice.linked.push({
                  id: r.id,
                  numero: r.numero,
                  tipo: r.tipo,
                  total: r.totalDian,
                });
              }
            } else {
              r.matchVia = `Nota Crédito anula causación previa (${l.base})`;
              r.alerta = `Anula la causación previa en libros ${l.base} (${oldDocRef}, $${r.totalDian.toLocaleString("es-CO")})${paymentText}. Pendiente registrar nota contable de ajuste.`;
            }
            if (paymentG) usedBases.add(paymentG.base);
          } else if (
            (/^53/.test(l.cuenta) || /comisi[oó]n|tarifa|banc/i.test(l.descripcion)) &&
            (/credicorp|banco|fiduciaria|fidu|bancolombia|davivienda|bbva|occidente|popular|bogota/i.test(r.nombreContraparte) ||
              /comisi[oó]n|tarifa|bancari/i.test(r.tipo) ||
              /^53/.test(l.cuenta))
          ) {
            // Comisión bancaria en cualquier software registrada como mayor valor del gasto
            r.estado = "conciliado";
            r.hits = toHits([l]);
            r.comprobantes = [l.base];
            r.totalSiigo = r.totalDian;
            r.diferencia = 0;
            r.matchVia = `Comisión bancaria en ${l.base}`;
            r.alerta = `Comisión con IVA registrada en comprobante ${l.base} como gasto financiero (${l.cuenta}).`;
          } else {
            // Un pago (2205 débito contra banco) o una constitución de anticipo (1330 débito contra 2205 crédito sin gasto)
            // NO es la causación de una factura de compra. La factura debe quedar pendiente si no se ha registrado su costo/gasto.
            if (
              l.kind === "pago" ||
              l.kind === "recaudo" ||
              compLetter(l.base) === "G" ||
              /^(G|CE|EGR|PAG)/i.test(l.base) ||
              /^11/.test(l.cuenta)
            ) {
              continue;
            }
            const compLines = indexed.filter((x) => x.base === l.base);
            const hasExpenseOrAsset = compLines.some((x) => /^(5|6|7|14|15|17|2408)/.test(x.cuenta));
            const isOnlyPaymentOrAdvance = compLines.every((x) => /^(11|1330|2205)/.test(x.cuenta));
            if (isOnlyPaymentOrAdvance && !hasExpenseOrAsset) {
              continue;
            }

            r.estado = "posible_typo";
            r.hits = toHits([l]);
            r.comprobantes = [l.base];
            r.totalSiigo = l.amt;
            r.diferencia = round2(r.totalDian - l.amt);
            r.matchVia = `posible digitación ${l.cruce || l.base}`;
            r.alerta = `En libros aparece comprobante ${l.base} (${l.cruce || "sin cruce"}) por el mismo valor ($${l.amt.toLocaleString("es-CO")}), pero con número de factura diferente. Revisar registro.`;
          }
          usedBases.add(l.base);
          break;
        }
      }
    });

  // Pass 2.3: Facturas con mismo número y valor pero causadas bajo otro tercero en libros (ej. Centro Automotriz Serviford)
  rows
    .filter((r) => r.estado === "pendiente" && r.totalDian > 0 && r.grupo === "Recibido")
    .forEach((r) => {
      const f = stripZeros(r.folio);
      if (!f || f === "0" || f.length < 2) return;

      const cpNitK = nitKey(r.nitContraparte);

      for (const l of indexed) {
        if (usedBases.has(l.base)) continue;
        if (
          l.kind === "pago" ||
          l.kind === "recaudo" ||
          compLetter(l.base) === "G" ||
          /^(G|CE|EGR|PAG)/i.test(l.base) ||
          /^11/.test(l.cuenta)
        ) {
          continue;
        }

        const compLines = indexed.filter((x) => x.base === l.base);
        const hasExpenseOrAsset = compLines.some((x) => /^(5|6|7|14|15|17|2408)/.test(x.cuenta));
        if (!hasExpenseOrAsset) continue;

        // Comprobar coincidencia del número de factura (con prefijo o folio exacto)
        const numberMatches =
          hasDocToken(l.blob, r.prefijo, r.folio) ||
          (l.folioN && l.folioN !== "0" && stripZeros(l.folioN) === f) ||
          (l.cruce && hasDocToken(l.cruce, r.prefijo, r.folio)) ||
          (f.length >= 3 && l.cruce && stripZeros(l.cruce).includes(f)) ||
          (f.length >= 4 && l.blob.includes(f));

        if (!numberMatches) continue;

        // Comprobar coincidencia de valor
        const amtMatches = closeAmount(l.amt, r.totalDian) || Math.abs(l.amt - r.totalDian) <= 50;
        if (!amtMatches) continue;

        // Si el NIT en libros es diferente
        if (l.nitK && l.nitK !== cpNitK) {
          r.estado = "posible_typo";
          r.hits = toHits(compLines);
          r.comprobantes = [l.base];
          r.totalSiigo = l.amt;
          r.diferencia = round2(r.totalDian - l.amt);
          r.matchVia = `Factura y valor en libros (Tercero diferente: ${l.nombre || l.nit})`;
          r.alerta = `Registrada en libros en comprobante ${l.base} con el mismo número (${r.numero}) y valor ($${r.totalDian.toLocaleString("es-CO")}), pero asignada al tercero "${l.nombre || 'Desconocido'}" (NIT ${l.nit || 'S/N'}). Revisar tercero en contabilidad.`;
          usedBases.add(l.base);
          break;
        }
      }
    });

  // Pass 2.4: Causaciones del mismo proveedor con error en número de factura Y diferencia en valor (ej. Promotora Colombiana de Extintores)
  rows
    .filter((r) => r.estado === "pendiente" && r.totalDian > 0 && r.grupo === "Recibido")
    .forEach((r) => {
      const k = nitKey(r.nitContraparte);
      const f = stripZeros(r.folio);
      if (!k || !f || f === "0" || f.length < 2) return;

      const p = compact(r.prefijo);

      // Buscar causaciones en libros para este mismo NIT o razón social muy similar
      const candLines = indexed.filter((l) => {
        if (usedBases.has(l.base)) return false;
        if (
          l.kind === "pago" ||
          l.kind === "recaudo" ||
          compLetter(l.base) === "G" ||
          /^(G|CE|EGR|PAG)/i.test(l.base) ||
          /^11/.test(l.cuenta)
        ) {
          return false;
        }
        const isSameNit = l.nitK && (l.nitK === k || l.nitK.startsWith(k) || k.startsWith(l.nitK));
        const isNameMatch = isSimilarCompanyName(r.nombreContraparte, l.nombre);
        if (!isSameNit && !isNameMatch) return false;

        const compLines = indexed.filter((x) => x.base === l.base);
        return compLines.some((x) => /^(5|6|7|14|15|17|2408)/.test(x.cuenta));
      });

      for (const l of candLines) {
        const up = l.blob.replace(/[\s\-_.]/g, "").toUpperCase();
        let candFolio = "";

        if (p && up.includes(p)) {
          const re = new RegExp(`${p}0*(\\d{2,12})`);
          const m = up.match(re);
          if (m) candFolio = stripZeros(m[1]);
        }
        if (!candFolio && l.cruce) {
          const mCruce = l.cruce.match(/\b\d{2,12}\b/);
          if (mCruce) candFolio = stripZeros(mCruce[0]);
        }
        if (!candFolio && l.folioN && l.folioN !== "0") {
          candFolio = stripZeros(l.folioN);
        }
        if (!candFolio && f.length >= 4) {
          const rawText = `${l.descripcion} ${l.cruce} ${l.observacion}`.toUpperCase();
          const tokens = rawText.match(/\b[A-Z0-9]{2,20}\b/g) || [];
          for (const t of tokens) {
            if (t.includes(f)) {
              candFolio = f;
              break;
            }
          }
        }

        if (!candFolio) continue;

        const candKey = (p || "") + candFolio;
        if (takenExact.has(candKey) || (p && takenExact.has(candFolio))) {
          continue;
        }

        const dist = levenshtein(f, candFolio);
        const isTransp = isTransposition(f, candFolio);
        const maxDist = Math.max(f.length, candFolio.length) >= 6 ? 2 : 1;
        const hasExtraZero =
          (candFolio.length === f.length + 1 && (candFolio.includes("0" + f) || candFolio.includes(f + "0") || levenshtein(f, candFolio.replace("0", "")) === 0)) ||
          (f.length === candFolio.length + 1 && (f.includes("0" + candFolio) || f.includes(candFolio + "0")));

        if ((dist >= 1 && dist <= maxDist) || isTransp || hasExtraZero) {
          const compLines = indexed.filter((x) => x.base === l.base);
          const diff = round2(r.totalDian - l.amt);
          r.estado = "posible_typo";
          r.hits = toHits(compLines);
          r.comprobantes = [l.base];
          r.totalSiigo = l.amt;
          r.diferencia = diff;
          r.matchVia = `Posible causación con diferencia (Factura ${candFolio})`;
          r.alerta = `En libros aparece causación para este proveedor en comprobante ${l.base} con número ${candFolio} (posible error de digitación) por valor de $${l.amt.toLocaleString("es-CO")} (diferencia de $${Math.abs(diff).toLocaleString("es-CO")}). Revisar base y factura.`;
          usedBases.add(l.base);
          break;
        }
      }
    });

  const cruzes = findCruzes(rows);
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const c of cruzes) {
    const f = byId.get(c.facturaId);
    const n = byId.get(c.notaId);
    if (f && n) {
      f.linked.push({ id: n.id, numero: n.numero, tipo: n.tipo, total: n.totalDian });
      n.linked.push({ id: f.id, numero: f.numero, tipo: f.tipo, total: f.totalDian });

      // Si la factura cruza con una Nota Crédito en DIAN, su estado oficial es cruce_nc.
      // Anula cualquier asignación espuria de typo contra pagos (ej. egreso G) u otras facturas.
      if (f.estado === "pendiente" || f.estado === "posible_typo") {
        f.estado = "cruce_nc";
        if (f.matchVia?.startsWith("posible digitación") || f.hits.some((h) => compLetter(h.comprobante) === "G" || h.comprobante.startsWith("G") || /^11/.test(h.cuenta))) {
          f.hits = [];
          f.comprobantes = [];
          f.totalSiigo = 0;
          f.diferencia = 0;
          f.matchVia = "";
        }
        f.alerta = `Cruza con Nota Crédito ${n.numero} ($${n.totalDian.toLocaleString("es-CO")}) que anula o compensa la operación.`;
      }
      if (n.estado === "pendiente" || n.estado === "posible_typo") {
        n.estado = "cruce_nc";
        if (n.matchVia?.startsWith("posible digitación") || n.hits.some((h) => compLetter(h.comprobante) === "G" || h.comprobante.startsWith("G") || /^11/.test(h.cuenta))) {
          n.hits = [];
          n.comprobantes = [];
          n.totalSiigo = 0;
          n.diferencia = 0;
          n.matchVia = "";
        }
        n.alerta = `Nota Crédito cruza con Factura ${f.numero} ($${f.totalDian.toLocaleString("es-CO")}). Operación compensada.`;
      }
    }
  }

  const orphans: OrphanMov[] = [];
  const seenOrphan = new Set<string>();
  indexed.forEach((l, i) => {
    if (!l.base || usedBases.has(l.base)) return;
    const isClassicSiigo = /^[FPU]\s/.test(l.comprobante);
    const compLinesOrphan = compByBase.get(l.base) || [l];
    const isModernDocPrefix = /^(FC|FV|FVE|FAC|COM|CAU|NCC|NCE|DS|DSE)[\s\-_0-9]/i.test(l.comprobante);
    const isOtherErpCausacion =
      Boolean(l.origenSoftware && l.origenSoftware !== "siigo_pyme") &&
      l.kind !== "pago" &&
      l.kind !== "recaudo" &&
      !/^(G|R|L|CE|RC|EGR|REC|PAG|CIE|DEP|NOM|AJU)[\s\-_0-9]/i.test(l.comprobante) &&
      Boolean(l.nit || l.referencia) &&
      compLinesOrphan.some((x) => /^(41|5|6|7|14|15|2205|2335)/.test(x.cuenta));

    if (!isClassicSiigo && !isModernDocPrefix && !isOtherErpCausacion) return;
    if (seenOrphan.has(l.base)) return;
    seenOrphan.add(l.base);

    const orphanAmt = Math.max(
      l.debito,
      l.credito,
      ...compLinesOrphan.map((x) => Math.max(x.debito, x.credito)),
    );
    const isNomina = /nomina|nómina|sueldo|salario|cesant|prima|vacaci/i.test(l.descripcion) || /^25/.test(l.cuenta);
    const isPublicEntity = /anla|autoridad\s+nacional|dian|alcald|gobernac/i.test(l.nombre) || l.nit === "900467239";
    const isUtility = /caribemar|afinia|aire|enel|epm|gases|acueducto/i.test(l.nombre);

    let alertaOrphan = `Movimiento registrado en libros en comprobante ${l.base} (${l.cuenta || "sin cuenta"}) sin factura electrónica en el reporte DIAN del periodo.`;
    if (isNomina) {
      alertaOrphan = `Registro contable en cuenta de nómina / pasivos laborales (${l.cuenta}). Las obligaciones laborales no generan factura comercial ante la DIAN.`;
    } else if (isPublicEntity) {
      alertaOrphan = `Pago oficial a entidad pública / tasa administrativa (${l.nombre}). Las entidades gubernamentales están exentas de expedir factura comercial.`;
    } else if (isUtility) {
      alertaOrphan = `Servicio público domiciliario registrado en libros (${l.nombre}). Suelen ampararse bajo documento equivalente de servicios públicos.`;
    }

    const dianMatches = rows.filter(
      (r) =>
        r.estado !== "solo_siigo" &&
        r.estado !== "no_aplica" &&
        !APP_RESPONSE.test(r.tipo) &&
        r.tipo !== "Application response" &&
        isInvoiceLike(r.tipo) &&
        nitKey(r.nitContraparte) === l.nitK,
    );
    if (dianMatches.length > 0) {
      alertaOrphan += ` El emisor tiene ${dianMatches.length} factura(s) en la DIAN en el periodo (ej. ${dianMatches[0].numero}).`;
    }

    const orphanId = `solo-${i}-${l.base.replace(/\s+/g, "_")}`;
    orphans.push({
      id: orphanId,
      comprobante: l.base,
      fecha: l.fecha,
      nit: l.nit,
      nombre: l.nombre,
      descripcion: l.descripcion,
      cruce: l.cruce,
      cuenta: l.cuenta,
      debito: l.debito,
      credito: l.credito,
    });

    rows.push({
      id: orphanId,
      estado: "solo_siigo",
      grupo: "Recibido",
      tipo: isNomina ? "Nómina / Laboral" : isPublicEntity ? "Tasa / Pública" : isUtility ? "Servicio público" : "Causación contable",
      prefijo: "",
      folio: compFolio(l.base),
      numero: l.base,
      cufe: "",
      fecha: l.fecha,
      nitContraparte: l.nit,
      nombreContraparte: l.nombre || "Sin tercero",
      iva: 0,
      totalDian: 0,
      totalSiigo: orphanAmt,
      diferencia: orphanAmt,
      hits: toHits([l]),
      comprobantes: [l.base],
      matchVia: `En libros: ${l.base}`,
      prioridad: orphanAmt >= 5000000 ? "audit" : "secundario",
      linked: dianMatches.map((d) => ({
        id: d.id,
        numero: d.numero,
        tipo: d.tipo,
        total: d.totalDian,
      })),
      alerta: alertaOrphan,
    });
  });

  const op = rows.filter((r) => r.estado !== "no_aplica" && r.estado !== "solo_siigo");
  const recibidos = op.filter((r) => r.prioridad === "audit");
  const pendientesRec = recibidos.filter((r) => r.estado === "pendiente");
  const conciliadosRec = recibidos.filter(
    (r) => r.estado === "conciliado" || r.estado === "cruce_nc" || r.estado === "totalizado",
  );
  const duplicados = op.filter((r) => r.estado === "duplicado").length;
  const diferencias = op.filter((r) => r.estado === "diferencia").length;
  const pendientes = op.filter((r) => r.estado === "pendiente").length;
  const totalizados = op.filter((r) => r.estado === "totalizado").length;
  const colaRows = op.filter(inCola);
  const cola = colaRows.length;

  const periodWarning = checkPeriodMatch(dian, mov);

  return {
    periodLabel,
    company,
    rows,
    orphans,
    cruzes,
    periodWarning,
    totals: {
      documentos: op.length,
      recibidos: recibidos.length,
      conciliados: op.filter((r) => r.estado === "conciliado").length,
      totalizados,
      pendientes,
      pendientesRecibidos: pendientesRec.length,
      diferencias,
      duplicados,
      crucesNc: cruzes.length,
      valorCrucesNc: cruzes.reduce((s, c) => s + c.valor, 0),
      noAplica: rows.filter((r) => r.estado === "no_aplica").length,
      soloSiigo: orphans.length,
      valorDian: recibidos.reduce((s, r) => s + r.totalDian, 0),
      valorPendiente: op.filter((r) => r.estado === "pendiente").reduce((s, r) => s + r.totalDian, 0),
      valorPendienteRecibido: pendientesRec.reduce((s, r) => s + r.totalDian, 0),
      valorTotalizado: op.filter((r) => r.estado === "totalizado").reduce((s, r) => s + r.totalDian, 0),
      valorDiferencia: op.filter((r) => r.estado === "diferencia").reduce((s, r) => s + Math.abs(r.diferencia), 0),
      pctRecibidos: recibidos.length ? conciliadosRec.length / recibidos.length : 0,
      pctConciliado: op.length ? (op.filter((r) => r.estado === "conciliado").length + totalizados) / op.length : 0,
      cola,
      valorCola: round2(colaRows.reduce((s, r) => s + Math.abs(r.totalDian), 0)),
    },
  };
}

const MESES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
];

function formatPeriodKey(ym: string): string {
  const [y, m] = ym.split("-");
  const mesIndex = Number(m) - 1;
  if (mesIndex >= 0 && mesIndex < 12) {
    return `${MESES[mesIndex]} de ${y}`;
  }
  return ym;
}

export function checkPeriodMatch(dian: DianDoc[], mov: MovLine[]): string | undefined {
  const dianCounts = new Map<string, number>();
  for (const d of dian) {
    const f = (d.fechaEmision || d.fechaRecepcion || "").slice(0, 7);
    if (/^[12]\d{3}-(0[1-9]|1[0-2])$/.test(f)) {
      dianCounts.set(f, (dianCounts.get(f) || 0) + 1);
    }
  }

  const movCounts = new Map<string, number>();
  for (const m of mov) {
    const f = (m.fecha || "").slice(0, 7);
    if (/^[12]\d{3}-(0[1-9]|1[0-2])$/.test(f)) {
      movCounts.set(f, (movCounts.get(f) || 0) + 1);
    }
  }

  if (!dianCounts.size || !movCounts.size) return undefined;

  const topDian = [...dianCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  const topMov = [...movCounts.entries()].sort((a, b) => b[1] - a[1])[0];

  if (!topDian || !topMov) return undefined;

  if (topDian[0] !== topMov[0]) {
    const pDian = formatPeriodKey(topDian[0]);
    const pMov = formatPeriodKey(topMov[0]);
    return `Advertencia de período: El reporte DIAN contiene principalmente documentos de ${pDian}, mientras que el archivo contable contiene movimientos de ${pMov}. Verifica que ambos correspondan al mismo mes fiscal.`;
  }

  return undefined;
}


export function inCola(r: ConciliacionRow): boolean {
  if (r.estado === "pendiente" && r.prioridad === "audit") return true;
  if (r.estado === "duplicado") return true;
  if (r.estado === "diferencia") return true;
  if (r.estado === "posible_typo") return true;
  return false;
}


export const ESTADO_LABEL: Record<EstadoConciliacion, string> = {
  conciliado: "Registrado",
  totalizado: "Totalizado",
  diferencia: "Diferencia",
  pendiente: "Por registrar",
  no_aplica: "No aplica",
  solo_siigo: "Solo libros",
  duplicado: "Doble registro",
  cruce_nc: "Cruce factura / NC",
  posible_typo: "Revisar factura",
};
