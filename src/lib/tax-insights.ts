import type { ConciliacionRow } from "./types.ts";
import { formatMoney } from "./format.ts";

export interface TaxInsight {
  tipo:
    | "redondeo"
    | "retefuente"
    | "retencion_asumida"
    | "iva"
    | "impoconsumo"
    | "reteiva"
    | "reteica"
    | "posible_duplicado"
    | "trm_diferencia"
    | "comision_bancaria"
    | "riesgo_fiscal_radian"
    | "radian_aceptado"
    | "radian_reclamado"
    | "contado_exento";
  etiqueta: string;
  detalle: string;
  tarifa?: string;
  probabilidad: "alta" | "media";
  montoEnRiesgo?: number;
}

/**
 * Determina si una operación o factura electrónica corresponde a una compra de CONTADO
 * (pago inmediato, contado comercial, caja menor, peajes, combustible, mostrador, etc.).
 *
 * MARCO NORMATIVO DIAN (COLOMBIA):
 * - Art. 771-2 del Estatuto Tributario
 * - Art. 616-1 del Estatuto Tributario
 * - Resolución DIAN 000085 de 2022
 *
 * REGLA FUNDAMENTAL:
 * Las facturas de CONTADO NO requieren acuses de recibo ni eventos en el sistema RADIAN
 * para ser soporte válido de costos, deducciones en el impuesto sobre la renta e impuestos
 * descontables en IVA.
 * Los eventos de acuse de recibo aplican EXCLUSIVAMENTE a las operaciones a CRÉDITO o con plazo.
 */
export function isContado(row: ConciliacionRow): boolean {
  // 1. Campo explícito formaPago (del reporte oficial DIAN o ERP contable)
  if (row.formaPago) {
    const fp = row.formaPago.toLowerCase().trim();
    // DIAN Código 1 = Contado; 2 = Crédito
    if (
      fp.includes("contado") ||
      fp === "1" ||
      fp.includes("inmediato") ||
      fp.includes("cash") ||
      fp.includes("efectivo")
    ) {
      return true;
    }
    if (fp.includes("crédito") || fp.includes("credito") || fp === "2" || fp.includes("plazo")) {
      return false;
    }
  }

  // 2. Alerta o descripción explícita de contado / pago inmediato
  const alerta = (row.alerta || "").toLowerCase();
  const tipo = (row.tipo || "").toLowerCase();
  if (
    alerta.includes("contado") ||
    alerta.includes("pago inmediato") ||
    tipo.includes("contado") ||
    alerta.includes("caja menor")
  ) {
    return true;
  }

  // Si la alerta o tipo menciona explícitamente crédito o plazo, no es contado
  if (alerta.includes("crédito") || alerta.includes("credito") || alerta.includes("plazo")) {
    return false;
  }

  // 3. Proveedores que por su naturaleza comercial operan de contado / caja menor / peajes / combustible
  const contraparte = (row.nombreContraparte || "").toLowerCase();
  const esComercioContado =
    /coviandina|autopista|invias|concesion|peaje|terpel|primax|biomax|texaco|estacion.*servicio|combustible|distracom|zeuss|gasolin|exito|cencosud|jumbo|carulla|d1\b|ara\b|olimpica|alkosto|makro|homecenter|sodimac|panamericana|farmatodo|cruz\s*verde|drogueria|crepes|restaurante|cafeteria|mcdonald|el\s*corral|starbucks|avianca|latam|uber|cabify|taxis/i.test(
      contraparte
    );
  if (esComercioContado) {
    return true;
  }

  // 4. Si los movimientos contables registrados en libros tocan directamente cuentas de caja (1105) o bancos (1110)
  // sin pasar por proveedores/cuentas por pagar (2205 / 2335)
  if (row.hits && row.hits.length > 0) {
    const cuentas = row.hits.map((h) => h.cuenta);
    const tocaCajaOBanco = cuentas.some((c) => c.startsWith("1105") || c.startsWith("1110") || c.startsWith("1120"));
    const tocaProveedores = cuentas.some((c) => c.startsWith("2205") || c.startsWith("2335"));
    if (tocaCajaOBanco && !tocaProveedores) {
      return true;
    }
  }

  return false;
}

/**
 * Analiza una fila para identificar si corresponde a deducciones tributarias (Retefuente, IVA, ReteICA),
 * redondeo, ajuste por TRM de moneda extranjera, comisiones bancarias pendientes de causar en L,
 * o riesgo fiscal por falta de eventos de acuse de recibo según el Art. 771-2 del Estatuto Tributario.
 */
export function getTaxInsight(row: ConciliacionRow): TaxInsight | null {
  // A. Detección de ajuste por TRM / Moneda extranjera (e.g. Seguros Bolívar)
  if (row.alerta && /trm/i.test(row.alerta)) {
    const linkedItem = row.linked?.[0];
    const diffTrm = linkedItem ? Math.abs(row.totalDian - linkedItem.total) : 0;
    return {
      tipo: "trm_diferencia",
      etiqueta: diffTrm > 0 ? `Ajuste TRM (${formatMoney(diffTrm)})` : "Ajuste TRM",
      detalle: `${row.alerta} ${diffTrm > 0 ? `Diferencia de ${formatMoney(diffTrm)} a registrar en cuenta de diferencia en cambio (PUC 530525 / 421020).` : ""}`.trim(),
      probabilidad: "alta",
    };
  }

  // B. Detección de comisiones bancarias / fiduciarias pendientes de causar en Nota L
  if (
    row.estado === "pendiente" &&
    !/camara\s+de\s+comercio|c\.?\s*de\s*comercio/i.test(row.nombreContraparte) &&
    (/credicorp|banco|fiduciaria|fidu|bancolombia|davivienda|bbva|occidente|popular/i.test(row.nombreContraparte) ||
      /banco.*bogot[aá]|bco.*bogot[aá]/i.test(row.nombreContraparte) ||
      /comisi[oó]n|tarifa|transferencia/i.test(row.tipo) ||
      /comisi[oó]n/i.test(row.alerta))
  ) {
    return {
      tipo: "comision_bancaria",
      etiqueta: "Comisión bancaria",
      detalle: `Factura de comisiones bancarias con IVA (${formatMoney(row.totalDian)}). Se causa habitualmente mediante nota contable / ajuste de extracto debitando gastos financieros (PUC 530515), ya sea registrando el total con IVA como mayor valor del gasto o discriminando el IVA descontable (PUC 2408).`,
      probabilidad: "alta",
    };
  }

  // C. Detección para facturas recibidas pendientes de registrar
  if (row.estado === "pendiente" && row.grupo === "Recibido") {
    // 1. Cámara de Comercio
    if (/camara\s+de\s+comercio|c\.?\s*de\s*comercio/i.test(row.nombreContraparte)) {
      return {
        tipo: "redondeo",
        etiqueta: "Cámara de Comercio / Trámite",
        detalle: `Factura por compra de certificados o trámites ante Cámara de Comercio (${formatMoney(row.totalDian)}). Si se canceló en efectivo o caja menor, verificar si está pendiente de legalizar o causar en cuenta 5140 (Gastos legales).`,
        probabilidad: "alta",
      };
    }

    // 2. Combustible / Estaciones de servicio
    if (/masser|terpel|biomax|esso|mobil|texaco|primax|combustible|gasolina/i.test(row.nombreContraparte)) {
      return {
        tipo: "redondeo",
        etiqueta: "Gasto de Combustible",
        detalle: `Factura de combustible (${formatMoney(row.totalDian)}). Suele pagarse en efectivo o anticipo y legalizarse mediante reembolso de gastos o caja menor.`,
        probabilidad: "alta",
      };
    }

    // 3. Transporte y Envíos
    if (/colvanes|servientrega|interrapidisimo|envia|coordinadora|deprisa/i.test(row.nombreContraparte)) {
      return {
        tipo: "redondeo",
        etiqueta: "Transporte y Envíos",
        detalle: `Factura de envíos o mensajería (${formatMoney(row.totalDian)}). Verificar si se pagó de contado por caja menor o está en trámite de radicación contable.`,
        probabilidad: "alta",
      };
    }

    // 4. Ferretería y Materiales
    if (/sodimac|homecenter|easy|ferreter|almacen.*ingeniero/i.test(row.nombreContraparte)) {
      return {
        tipo: "redondeo",
        etiqueta: "Materiales / Ferretería",
        detalle: `Compra de materiales o insumos de ferretería (${formatMoney(row.totalDian)}). Verificar si la factura está en trámite de legalización o pendiente de radicar.`,
        probabilidad: "alta",
      };
    }

    // 5. Eventos RADIAN Reales detectados en Application response (030–034)
    if (row.radianStatus === "reclamada") {
      return {
        tipo: "radian_reclamado",
        etiqueta: "Factura Reclamada (031)",
        detalle: `Esta factura registra un Reclamo formal (031) en RADIAN (${(row.eventosRadian || []).join(", ")}). NO debe causarse como costo deducible ni tomarse IVA descontable.`,
        probabilidad: "alta",
        montoEnRiesgo: row.totalDian,
      };
    }

    if (row.radianStatus === "aceptada") {
      return {
        tipo: "radian_aceptado",
        etiqueta: "RADIAN Completo (Deducible)",
        detalle: `Factura a crédito con eventos RADIAN verificados (${(row.eventosRadian || []).join(" · ")}). Costo e IVA 100% soportados ante DIAN; solo falta causar en contabilidad.`,
        probabilidad: "alta",
      };
    }

    // 6. Exclusión de Facturas de CONTADO (Regla de Oro Tributaria)
    // Conforme al Art. 771-2 y Art. 616-1 del E.T. y Res. 000085 de la DIAN:
    // A las facturas de contado o pago inmediato NO se les exige la emisión de eventos RADIAN.
    if (isContado(row)) {
      return {
        tipo: "contado_exento",
        etiqueta: "Contado (No requiere acuses)",
        detalle: `Factura cancelada de contado o pago inmediato (${formatMoney(row.totalDian)}). Conforme al Art. 771-2 del E.T. y Res. 000085 DIAN, NO requiere acuses de recibo ni eventos RADIAN; es costo deducible e IVA descontable de forma directa. Pendiente de registrar en libros contables.`,
        probabilidad: "alta",
      };
    }

    // 7. Semáforo de Riesgo Fiscal DIAN (Art. 771-2 del Estatuto Tributario y Eventos RADIAN)
    if (row.radianStatus === "en_proceso" && row.eventosRadian?.length) {
      return {
        tipo: "riesgo_fiscal_radian",
        etiqueta: `RADIAN Parcial (${row.eventosRadian.length}/3 acuses)`,
        detalle: `Registra: ${row.eventosRadian.join(", ")}. Falta completar Recibo del bien/servicio (032) y Aceptación para asegurar deducibilidad plena (Art. 771-2 E.T.).`,
        probabilidad: "alta",
        montoEnRiesgo: row.totalDian,
      };
    }

    // Aplica EXCLUSIVAMENTE a facturas comerciales a CRÉDITO o con plazo pendientes sin acuses
    if (row.totalDian > 0 && (/factura/i.test(row.tipo) || /cr[eé]dito/i.test(row.alerta))) {
      return {
        tipo: "riesgo_fiscal_radian",
        etiqueta: "Riesgo Art. 771-2 E.T. (Sin Acuses)",
        detalle: `Factura a crédito sin evento de recibo registrado: en riesgo de desconocimiento de costo en Renta e IVA descontable (${formatMoney(row.totalDian)}). Según el Art. 771-2 del E.T. y Resolución DIAN 000085, las facturas a crédito requieren los 3 acuses de recibo en DIAN para ser deducibles.`,
        probabilidad: "alta",
        montoEnRiesgo: row.totalDian,
      };
    }
  }

  // D. Detección de naturaleza contable para movimientos de 'Solo libros'
  if (row.estado === "solo_siigo") {
    const hitsDesc = row.hits.map((h) => h.descripcion).join(" ");
    const textBlob = `${row.tipo} ${row.nombreContraparte} ${row.comprobantes.join(" ")} ${hitsDesc}`.toLowerCase();

    // 1. Nómina y pagos laborales
    if (/n[oó]mina|laboral|sueldo|salario|cesant|prima|vacaci/i.test(textBlob)) {
      return {
        tipo: "redondeo",
        etiqueta: "Pasivo laboral / Nómina",
        detalle: "Movimiento de nómina de empleados o pagos laborales. No genera factura comercial ante la DIAN; su soporte es el documento de nómina electrónica.",
        probabilidad: "alta",
      };
    }

    // 2. Documentos Soporte (P 004 / P 005) pendientes de transmisión o validación en DIAN
    if (/^P\s*004|^P-004|^P\s*005|^P-005/i.test(row.numero) || row.tipo.toLowerCase().includes("soporte")) {
      return {
        tipo: "redondeo",
        etiqueta: "Doc. Soporte pendiente DIAN",
        detalle: `Comprobante de compra a persona no obligada (${row.numero}). Se encuentra contabilizado en libros pero aún no figura en el reporte DIAN del mes. Verifica si está pendiente de transmisión electrónica.`,
        probabilidad: "alta",
      };
    }

    // 3. Cámara de Comercio / Trámites Registrales Mercantiles
    if (/camara\s+de\s+comercio|c\.?\s*de\s*comercio/i.test(textBlob)) {
      return {
        tipo: "redondeo",
        etiqueta: "Cámara de Comercio / Registro",
        detalle: "Gasto legal por compra de certificados, trámites o registros mercantiles ante Cámara de Comercio. En libros se causa habitualmente en cuenta 5140 (Gastos legales).",
        probabilidad: "alta",
      };
    }

    // 4. Servicios Públicos Domiciliarios y Telecomunicaciones
    if (/caribemar|afinia|air-?\s*e|enel|epm|gases|acueducto|energia|energ[ií]a|vatia|triple\s+a|\belectrificadora\b|\belectrificaci[oó]n\b|servicio\s+el[eé]ctrico|telecomunic|claro|tigo/i.test(textBlob)) {
      return {
        tipo: "redondeo",
        etiqueta: "Servicio Público",
        detalle: "Gasto de servicios públicos domiciliarios o telecomunicaciones. Fiscalmente se respalda con la factura/recibo de servicios públicos como documento equivalente.",
        probabilidad: "alta",
      };
    }

    // 5. Seguridad Social y Parafiscales (PILA)
    if (/sura|sanitas|nueva eps|salud total|susalud|compensar|colsubsidio|cafam|comfama|combarranquilla|porvenir|proteccion|colfondos|old mutual|positiva|pila|parafiscal|seguridad social/i.test(textBlob)) {
      return {
        tipo: "redondeo",
        etiqueta: "Seguridad Social / PILA",
        detalle: "Aportes parafiscales y seguridad social (salud, pensión, ARL, caja de compensación). Su soporte oficial es la planilla PILA integrada, no factura comercial.",
        probabilidad: "alta",
      };
    }

    // 6. Tasas y Entidades Públicas Oficiales
    if (/\btasa\b|\bentidad\s+p[uú]blica\b|\banla\b|\bdian\s+impuestos\b|\bdirecci[oó]n\s+de\s+impuestos\b|\balcald[ií]a\b|\bgobernaci[oó]n\b|secretar[ií]a\s+de\s+hacienda|superintend/i.test(textBlob)) {
      return {
        tipo: "redondeo",
        etiqueta: "Tasa / Entidad Pública",
        detalle: "Pago oficial a entidad gubernamental o autoridad ambiental. Las tasas o licencias públicas no se soportan con factura comercial electrónica estándar.",
        probabilidad: "alta",
      };
    }

    // 7. Reembolsos de Caja Menor
    if (/caja menor|reembolso|legalizaci[oó]n|fondo fijo/i.test(textBlob)) {
      return {
        tipo: "redondeo",
        etiqueta: "Reembolso / Caja Menor",
        detalle: "Comprobante de legalización o reembolso de gastos menores. Ampara consumos menores autorizados internamente.",
        probabilidad: "media",
      };
    }

    // 7. Tercero con otras facturas en DIAN en el periodo
    if (row.linked && row.linked.length > 0) {
      return {
        tipo: "trm_diferencia",
        etiqueta: `Tiene ${row.linked.length} factura(s) en DIAN`,
        detalle: `Este tercero registra ${row.linked.length} factura(s) en el reporte DIAN del periodo con importes o fechas distintas. Revisa si corresponde a causaciones anticipadas o acumuladas.`,
        probabilidad: "media",
      };
    }

    return {
      tipo: "redondeo",
      etiqueta: "Solo en Libros",
      detalle: "Registro contable sin factura electrónica en el reporte DIAN del mes. Puedes investigarlo, registrar notas de auditoría o validarlo.",
      probabilidad: "media",
    };
  }

  // E. Facturas conciliadas que incluyen Retención Asumida o ajuste menor por redondeo
  if (row.estado === "conciliado") {
    if (row.alerta && /retenci[oó]n\s+asumida/i.test(row.alerta)) {
      return {
        tipo: "retencion_asumida",
        etiqueta: "Retención asumida OK",
        detalle: row.alerta,
        probabilidad: "alta",
      };
    }
    const minorDiff = Math.abs(row.diferencia || 0);
    if (minorDiff > 0 && minorDiff <= 1000) {
      return {
        tipo: "redondeo",
        etiqueta: `Redondeo (±${formatMoney(minorDiff)})`,
        detalle: `Ajuste menor de ${formatMoney(minorDiff)} COP entre DIAN y libros atribuible a redondeo de decimales, dentro de la tolerancia contable.`,
        probabilidad: "alta",
      };
    }
    return null;
  }

  // E2. Facturas con doble causación confirmada en libros
  if (row.estado === "duplicado") {
    const compCount = Math.max(2, row.comprobantes?.length || 2);
    const excessInBooks = Math.max(0, Math.round((row.totalSiigo - row.totalDian) * 100) / 100);
    return {
      tipo: "posible_duplicado",
      etiqueta:
        excessInBooks > 0
          ? `Doble causación (+${formatMoney(excessInBooks)})`
          : `Causada ${compCount} veces`,
      detalle:
        row.alerta ||
        `Factura registrada ${compCount} veces en libros (${(row.comprobantes || []).join(", ")}). Reversa el asiento duplicado para evitar sobrecosto e IVA descontable improcedente ante la DIAN.`,
      probabilidad: "alta",
      montoEnRiesgo: excessInBooks > 0 ? excessInBooks : row.totalDian,
    };
  }

  if (row.estado !== "diferencia" && row.estado !== "totalizado") {
    return null;
  }

  const diff = Math.abs(row.diferencia);
  if (diff === 0) return null;

  const totalDian = Math.abs(row.totalDian);
  const totalSiigo = Math.abs(row.totalSiigo);
  if (totalDian === 0) return null;
  const isHigherInBooks = row.diferencia < 0; // Libros > DIAN

  // 1. Detección de redondeo de centavos o pesos menores (hasta ±$1.000 COP)
  if (diff <= 1000) {
    return {
      tipo: "redondeo",
      etiqueta: `Redondeo (±${formatMoney(diff)})`,
      detalle: `La diferencia es de solo ${formatMoney(diff)} pesos, atribuible a redondeo en decimales de facturación.`,
      probabilidad: "alta",
    };
  }

  // 2. Base gravable estimada (sin IVA)
  const baseGravable = row.iva > 0 ? totalDian - row.iva : totalDian / 1.19;

  // 3. Causación sobre base antes de IVA (19%)
  if (!isHigherInBooks) {
    const ivaEstimado19 = totalDian - totalDian / 1.19;
    if (Math.abs(diff - ivaEstimado19) <= 1000 || Math.abs(totalSiigo - totalDian / 1.19) <= 1000) {
      return {
        tipo: "iva",
        tarifa: "19%",
        etiqueta: "Causación sin IVA (19%)",
        detalle: `El valor registrado en libros (${formatMoney(totalSiigo)}) coincide con el subtotal antes de IVA del 19% (${formatMoney(totalDian / 1.19)}).`,
        probabilidad: "alta",
      };
    }

    // IVA 5%
    const ivaEstimado5 = totalDian - totalDian / 1.05;
    if (Math.abs(diff - ivaEstimado5) <= 1000 || Math.abs(totalSiigo - totalDian / 1.05) <= 1000) {
      return {
        tipo: "iva",
        tarifa: "5%",
        etiqueta: "Causación sin IVA (5%)",
        detalle: `El valor registrado coincide con la base gravable con tarifa del 5% de IVA.`,
        probabilidad: "alta",
      };
    }

    // Impoconsumo (INC 8%)
    const incReal = row.inc && row.inc > 0 ? row.inc : totalDian - totalDian / 1.08;
    if (Math.abs(diff - incReal) <= 800 || (row.inc && Math.abs(totalSiigo - (totalDian - row.inc)) <= 800)) {
      return {
        tipo: "impoconsumo",
        tarifa: "8%",
        etiqueta: "Causación sin Impoconsumo (8%)",
        detalle: `La diferencia (${formatMoney(diff)}) coincide con el Impuesto Nacional al Consumo (INC 8%). Recuerda que el INC es mayor valor del costo/gasto (Art. 512-1 E.T.).`,
        probabilidad: "alta",
      };
    }
  }

  // 4. ReteIVA (15% sobre el valor del IVA)
  if (row.iva > 0) {
    const reteIva15 = row.iva * 0.15;
    if (Math.abs(diff - reteIva15) <= 500) {
      return {
        tipo: "reteiva",
        tarifa: "15% del IVA",
        etiqueta: isHigherInBooks ? "ReteIVA 15% asumido" : "ReteIVA 15%",
        detalle: isHigherInBooks
          ? `El mayor valor en libros (+${formatMoney(diff)}) coincide con ReteIVA del 15% asumido sobre ${formatMoney(row.iva)}.`
          : `La diferencia (${formatMoney(diff)}) coincide con la retención de IVA del 15% aplicada sobre ${formatMoney(row.iva)}.`,
        probabilidad: "alta",
      };
    }
  }

  // 5. Retenciones en la Fuente individuales y combinadas con ReteICA Municipal
  const TARIFAS_RETENCION = [
    { tarifa: "2.5%", pct: 0.025, desc: "Compras generales declarantes (2.5%)" },
    { tarifa: "3.5%", pct: 0.035, desc: "Compras no declarantes / Servicios generales (3.5%)" },
    { tarifa: "4.0%", pct: 0.04, desc: "Servicios generales / Mantenimiento / Arrendamientos (4.0%)" },
    { tarifa: "5.0%", pct: 0.05, desc: "Retención combinada: ReteFuente Servicios (4.0%) + ReteICA Municipal (10‰ = 1.0%)" },
    { tarifa: "5.25%", pct: 0.0525, desc: "Retención combinada: ReteFuente Servicios (4.0%) + ReteICA (12.5‰ = 1.25%)" },
    { tarifa: "4.97%", pct: 0.04966, desc: "Retención combinada: ReteFuente Servicios (4.0%) + ReteICA (9.66‰)" },
    { tarifa: "3.47%", pct: 0.03466, desc: "Retención combinada: ReteFuente Compras (2.5%) + ReteICA (9.66‰)" },
    { tarifa: "3.60%", pct: 0.03604, desc: "Retención combinada: ReteFuente Compras (2.5%) + ReteICA (11.04‰)" },
    { tarifa: "1.0%", pct: 0.01, desc: "Combustibles / Transporte de carga (1.0%)" },
    { tarifa: "6.0%", pct: 0.06, desc: "Arrendamiento de bienes inmuebles (6.0%)" },
    { tarifa: "11.0%", pct: 0.11, desc: "Honorarios y comisiones declarantes (11.0%)" },
    { tarifa: "10.0%", pct: 0.1, desc: "Honorarios no declarantes (10.0%)" },
  ];

  // Si la factura tiene ingresos propios gravados parciales (ej. CDA con RUNT/SICOV/ANSV donde IVA 19% revela la base propia = IVA / 0.19)
  const basePropiaPorIva = row.iva > 0 ? row.iva / 0.19 : 0;

  for (const { tarifa, pct, desc } of TARIFAS_RETENCION) {
    const retencionEstimada = baseGravable * pct;
    const retencionSobreTotal = totalDian * pct;
    const retencionSobreBaseIva = basePropiaPorIva > 0 ? basePropiaPorIva * pct : -999999;
    const matchesBase = Math.abs(diff - retencionEstimada) <= 800;
    const matchesTotal = Math.abs(diff - retencionSobreTotal) <= 800;
    const matchesBaseIva = basePropiaPorIva > 0 && Math.abs(diff - retencionSobreBaseIva) <= 800;

    if (matchesBase || matchesTotal || matchesBaseIva) {
      const refBase = matchesBaseIva
        ? basePropiaPorIva
        : matchesBase
          ? baseGravable
          : totalDian;
      if (isHigherInBooks) {
        return {
          tipo: "retencion_asumida",
          tarifa,
          etiqueta: `Retención asumida ${tarifa}`,
          detalle: `El mayor valor en libros (+${formatMoney(diff)}) coincide con retención asumida / gross-up de ${desc} sobre la base gravada de ${formatMoney(refBase)}.`,
          probabilidad: "alta",
        };
      }
      return {
        tipo: "retefuente",
        tarifa,
        etiqueta: `Retefuente ${tarifa}`,
        detalle: `La diferencia (${formatMoney(diff)}) coincide con un descuento de ${desc} sobre la base estimada de ${formatMoney(refBase)}.`,
        probabilidad: "alta",
      };
    }
  }

  // 6. ReteICA Municipal individual
  const TARIFAS_RETEICA = [
    { tarifa: "9.66‰", pct: 0.00966, desc: "ReteICA Servicios / Comercio (9.66 por mil)" },
    { tarifa: "10.0‰", pct: 0.01, desc: "ReteICA Municipal (10.0 por mil)" },
    { tarifa: "12.5‰", pct: 0.0125, desc: "ReteICA Servicios Especiales / CDA (12.5 por mil)" },
    { tarifa: "4.14‰", pct: 0.00414, desc: "ReteICA Industrial (4.14 por mil)" },
    { tarifa: "11.04‰", pct: 0.01104, desc: "ReteICA Actividades Especiales (11.04 por mil)" },
  ];

  for (const { tarifa, pct, desc } of TARIFAS_RETEICA) {
    const reteIcaEstimado = baseGravable * pct;
    if (Math.abs(diff - reteIcaEstimado) <= 500) {
      return {
        tipo: "reteica",
        tarifa,
        etiqueta: isHigherInBooks ? `ReteICA asumido ${tarifa}` : `ReteICA ${tarifa}`,
        detalle: isHigherInBooks
          ? `El mayor valor en libros (+${formatMoney(diff)}) coincide con ${desc} asumido.`
          : `La diferencia (${formatMoney(diff)}) coincide con la retención de ICA (${desc}).`,
        probabilidad: "media",
      };
    }
  }

  // 7. Respaldo explícito para cualquier otra diferencia real en libros (nunca dejar la columna muda)
  return {
    tipo: "retefuente",
    etiqueta: isHigherInBooks
      ? `Mayor valor en libros (+${formatMoney(diff)})`
      : `Menor valor en libros (-${formatMoney(diff)})`,
    detalle: isHigherInBooks
      ? `En libros se registró ${formatMoney(totalSiigo)} frente a ${formatMoney(totalDian)} en DIAN (+${formatMoney(diff)}). Verifica si corresponde a retenciones asumidas, fletes/cargos adicionales o ajuste de causación.`
      : `En libros figura ${formatMoney(totalSiigo)} frente a ${formatMoney(totalDian)} en DIAN (-${formatMoney(diff)}). Verifica si corresponde a retenciones practicadas en CxP, descuento pronto pago o nota crédito parcial.`,
    probabilidad: "media",
  };
}
