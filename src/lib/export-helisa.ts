import * as XLSX from "xlsx";
import type { CompanyInfo, ConciliacionRow, MovLine } from "./types.ts";
import { inferPucAccountForRow } from "./puc-classifier.ts";

/**
 * Genera la plantilla oficial de importación de movimientos, notas crédito y retenciones
 * compatible con Helisa (Estructura de Comprobantes de Diario / Causación Helisa GW / NIIF).
 */
export function exportHelisaTemplateXlsx(
  rows: ConciliacionRow[],
  company: CompanyInfo,
  periodLabel: string,
  movLines: MovLine[] = [],
): number {
  const pendingRows = rows.filter(
    (r) => r.prioridad === "audit" && (r.estado === "pendiente" || r.estado === "posible_typo"),
  );
  if (pendingRows.length === 0) {
    return 0;
  }

  const data: Array<Record<string, any>> = [];

  pendingRows.forEach((r, idx) => {
    const compNum = String(idx + 1).padStart(6, "0");
    const isNC = /nota\s*(?:de\s*)?cr[eé]dito/i.test(r.tipo || "");
    const tipoComp = isNC ? "03" : "01";
    const iva = Math.round((r.iva || 0) * 100) / 100;
    const total = Math.round((r.totalDian || 0) * 100) / 100;
    const net = Math.max(0, Math.round((total - iva) * 100) / 100);
    const baseImpuestos = Math.max(0, Math.round((net - (r.inc || 0)) * 100) / 100);
    const docDate = r.fecha
      ? r.fecha.slice(0, 10).replace(/-/g, "/")
      : new Date().toISOString().slice(0, 10).replace(/-/g, "/");
    const docRef = r.numero || `FAC-${idx + 1}`;
    const cleanNit = (r.nitContraparte || "").replace(/\D/g, "");
    const puc = inferPucAccountForRow(r, movLines, company.nit);
    const cc = puc.centroCosto || "001";

    const reteFuente =
      !isNC && puc.cuentaReteFuente && puc.tarifaReteFuente && baseImpuestos > 0
        ? Math.round(baseImpuestos * puc.tarifaReteFuente)
        : 0;
    const reteIca =
      !isNC && puc.cuentaReteIca && puc.tarifaReteIca && baseImpuestos > 0
        ? Math.round(baseImpuestos * puc.tarifaReteIca)
        : 0;
    const netoPagar = Math.max(0, Math.round((total - reteFuente - reteIca) * 100) / 100);

    // 1. Gasto / Servicio
    data.push({
      "Tipo Comprobante": tipoComp,
      "Número Comprobante": compNum,
      "Fecha (AAAA/MM/DD)": docDate,
      "Cuenta Contable": puc.cuentaGasto,
      "Nombre de Cuenta": puc.nombreGasto,
      "NIT / Tercero": cleanNit,
      "Razón Social Tercero": r.nombreContraparte,
      "Cheque / Documento Ref": docRef,
      "Concepto Movimiento": `${isNC ? "Nota Crédito" : "Causación Factura"} ${docRef}`,
      "Débito": isNC ? 0 : net,
      "Crédito": isNC ? net : 0,
      "Base Retención": baseImpuestos,
      "Centro Costos": cc,
    });

    // 2. IVA Descontable
    if (iva > 0) {
      data.push({
        "Tipo Comprobante": tipoComp,
        "Número Comprobante": compNum,
        "Fecha (AAAA/MM/DD)": docDate,
        "Cuenta Contable": puc.cuentaIva,
        "Nombre de Cuenta": puc.nombreIva,
        "NIT / Tercero": cleanNit,
        "Razón Social Tercero": r.nombreContraparte,
        "Cheque / Documento Ref": docRef,
        "Concepto Movimiento": `IVA Descontable ${docRef}`,
        "Débito": isNC ? 0 : iva,
        "Crédito": isNC ? iva : 0,
        "Base Retención": baseImpuestos,
        "Centro Costos": cc,
      });
    }

    // 3. ReteFuente
    if (reteFuente > 0 && puc.cuentaReteFuente) {
      data.push({
        "Tipo Comprobante": tipoComp,
        "Número Comprobante": compNum,
        "Fecha (AAAA/MM/DD)": docDate,
        "Cuenta Contable": puc.cuentaReteFuente,
        "Nombre de Cuenta": puc.nombreReteFuente || "Retención en la Fuente",
        "NIT / Tercero": cleanNit,
        "Razón Social Tercero": r.nombreContraparte,
        "Cheque / Documento Ref": docRef,
        "Concepto Movimiento": `ReteFuente (${((puc.tarifaReteFuente || 0) * 100).toFixed(1)}%) ${docRef}`,
        "Débito": 0,
        "Crédito": reteFuente,
        "Base Retención": baseImpuestos,
        "Centro Costos": cc,
      });
    }

    // 4. ReteICA
    if (reteIca > 0 && puc.cuentaReteIca) {
      data.push({
        "Tipo Comprobante": tipoComp,
        "Número Comprobante": compNum,
        "Fecha (AAAA/MM/DD)": docDate,
        "Cuenta Contable": puc.cuentaReteIca,
        "Nombre de Cuenta": puc.nombreReteIca || "ReteICA por Pagar",
        "NIT / Tercero": cleanNit,
        "Razón Social Tercero": r.nombreContraparte,
        "Cheque / Documento Ref": docRef,
        "Concepto Movimiento": `ReteICA ${docRef}`,
        "Débito": 0,
        "Crédito": reteIca,
        "Base Retención": baseImpuestos,
        "Centro Costos": cc,
      });
    }

    // 5. Proveedores Nacionales
    data.push({
      "Tipo Comprobante": tipoComp,
      "Número Comprobante": compNum,
      "Fecha (AAAA/MM/DD)": docDate,
      "Cuenta Contable": puc.cuentaPasivo,
      "Nombre de Cuenta": puc.nombrePasivo,
      "NIT / Tercero": cleanNit,
      "Razón Social Tercero": r.nombreContraparte,
      "Cheque / Documento Ref": docRef,
      "Concepto Movimiento": `${isNC ? "Aplicación NC" : "Pasivo Factura"} ${docRef}`,
      "Débito": isNC ? netoPagar : 0,
      "Crédito": isNC ? 0 : netoPagar,
      "Base Retención": 0,
      "Centro Costos": cc,
    });
  });

  const ws = XLSX.utils.json_to_sheet(data);
  ws["!cols"] = [
    { wch: 18 },
    { wch: 20 },
    { wch: 18 },
    { wch: 18 },
    { wch: 38 },
    { wch: 18 },
    { wch: 40 },
    { wch: 22 },
    { wch: 38 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Plantilla_Helisa");

  const cleanEmpresaNit = (company.nit || "EMPRESA").replace(/\D/g, "");
  const cleanPeriod = (periodLabel || "PERIODO").replace(/[\s\-_/]/g, "_");
  XLSX.writeFile(wb, `Plantilla_Helisa_Compras_${cleanEmpresaNit}_${cleanPeriod}.xlsx`);
  return pendingRows.length;
}
