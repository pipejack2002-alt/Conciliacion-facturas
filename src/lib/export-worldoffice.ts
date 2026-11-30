import * as XLSX from "xlsx";
import type { CompanyInfo, ConciliacionRow, MovLine } from "./types.ts";
import { inferPucAccountForRow } from "./puc-classifier.ts";

/**
 * Genera la plantilla oficial de importación masiva de compras, notas crédito y retenciones
 * compatible con World Office (Estructura de Documentos Contables FC / NCC).
 */
export function exportWorldOfficeTemplateXlsx(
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
    const isNC = /nota\s*(?:de\s*)?cr[eé]dito/i.test(r.tipo || "");
    const tipoDoc = isNC ? "NCC" : "FC";
    const iva = Math.round((r.iva || 0) * 100) / 100;
    const total = Math.round((r.totalDian || 0) * 100) / 100;
    const net = Math.max(0, Math.round((total - iva) * 100) / 100);
    const baseImpuestos = Math.max(0, Math.round((net - (r.inc || 0)) * 100) / 100);
    const docDate = r.fecha ? r.fecha.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const prefijo = r.prefijo || tipoDoc;
    const folio = r.folio || String(idx + 1);
    const docRef = r.numero || `${prefijo}-${folio}`;
    const cleanNit = (r.nitContraparte || "").replace(/\D/g, "");
    const puc = inferPucAccountForRow(r, movLines, company.nit);
    const cc = puc.centroCosto || "01";

    const reteFuente =
      !isNC && puc.cuentaReteFuente && puc.tarifaReteFuente && baseImpuestos > 0
        ? Math.round(baseImpuestos * puc.tarifaReteFuente)
        : 0;
    const reteIca =
      !isNC && puc.cuentaReteIca && puc.tarifaReteIca && baseImpuestos > 0
        ? Math.round(baseImpuestos * puc.tarifaReteIca)
        : 0;
    const netoPagar = Math.max(0, Math.round((total - reteFuente - reteIca) * 100) / 100);

    // 1. Gasto / Costo / Compra
    data.push({
      "Tipo Documento": tipoDoc,
      "Prefijo": prefijo,
      "Número Documento": folio,
      "Fecha (AAAA-MM-DD)": docDate,
      "Identificación Tercero": cleanNit,
      "Razón Social": r.nombreContraparte,
      "Código Cuenta Contable": puc.cuentaGasto,
      "Nombre Cuenta": puc.nombreGasto,
      "Centro Costo": cc,
      "Documento Referencia": docRef,
      "Valor Débito": isNC ? 0 : net,
      "Valor Crédito": isNC ? net : 0,
      "Base Impuesto": baseImpuestos,
      "Detalle / Observación": `${isNC ? "Devolución NC" : "Causación Factura Electrónica"} ${docRef}`,
    });

    // 2. IVA Descontable
    if (iva > 0) {
      data.push({
        "Tipo Documento": tipoDoc,
        "Prefijo": prefijo,
        "Número Documento": folio,
        "Fecha (AAAA-MM-DD)": docDate,
        "Identificación Tercero": cleanNit,
        "Razón Social": r.nombreContraparte,
        "Código Cuenta Contable": puc.cuentaIva,
        "Nombre Cuenta": puc.nombreIva,
        "Centro Costo": cc,
        "Documento Referencia": docRef,
        "Valor Débito": isNC ? 0 : iva,
        "Valor Crédito": isNC ? iva : 0,
        "Base Impuesto": baseImpuestos,
        "Detalle / Observación": `IVA Descontable ${docRef}`,
      });
    }

    // 3. ReteFuente
    if (reteFuente > 0 && puc.cuentaReteFuente) {
      data.push({
        "Tipo Documento": tipoDoc,
        "Prefijo": prefijo,
        "Número Documento": folio,
        "Fecha (AAAA-MM-DD)": docDate,
        "Identificación Tercero": cleanNit,
        "Razón Social": r.nombreContraparte,
        "Código Cuenta Contable": puc.cuentaReteFuente,
        "Nombre Cuenta": puc.nombreReteFuente || "Retención en la Fuente",
        "Centro Costo": cc,
        "Documento Referencia": docRef,
        "Valor Débito": 0,
        "Valor Crédito": reteFuente,
        "Base Impuesto": baseImpuestos,
        "Detalle / Observación": `ReteFuente (${((puc.tarifaReteFuente || 0) * 100).toFixed(1)}%) ${docRef}`,
      });
    }

    // 4. ReteICA
    if (reteIca > 0 && puc.cuentaReteIca) {
      data.push({
        "Tipo Documento": tipoDoc,
        "Prefijo": prefijo,
        "Número Documento": folio,
        "Fecha (AAAA-MM-DD)": docDate,
        "Identificación Tercero": cleanNit,
        "Razón Social": r.nombreContraparte,
        "Código Cuenta Contable": puc.cuentaReteIca,
        "Nombre Cuenta": puc.nombreReteIca || "ReteICA por Pagar",
        "Centro Costo": cc,
        "Documento Referencia": docRef,
        "Valor Débito": 0,
        "Valor Crédito": reteIca,
        "Base Impuesto": baseImpuestos,
        "Detalle / Observación": `ReteICA ${docRef}`,
      });
    }

    // 5. Cuenta por Pagar a Proveedor
    data.push({
      "Tipo Documento": tipoDoc,
      "Prefijo": prefijo,
      "Número Documento": folio,
      "Fecha (AAAA-MM-DD)": docDate,
      "Identificación Tercero": cleanNit,
      "Razón Social": r.nombreContraparte,
      "Código Cuenta Contable": puc.cuentaPasivo,
      "Nombre Cuenta": puc.nombrePasivo,
      "Centro Costo": cc,
      "Documento Referencia": docRef,
      "Valor Débito": isNC ? netoPagar : 0,
      "Valor Crédito": isNC ? 0 : netoPagar,
      "Base Impuesto": 0,
      "Detalle / Observación": `${isNC ? "Disminución Pasivo NC" : "Pasivo Proveedor Factura"} ${docRef}`,
    });
  });

  const ws = XLSX.utils.json_to_sheet(data);
  ws["!cols"] = [
    { wch: 16 },
    { wch: 12 },
    { wch: 18 },
    { wch: 16 },
    { wch: 20 },
    { wch: 42 },
    { wch: 22 },
    { wch: 38 },
    { wch: 14 },
    { wch: 22 },
    { wch: 16 },
    { wch: 16 },
    { wch: 16 },
    { wch: 42 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Plantilla_WorldOffice");

  const cleanEmpresaNit = (company.nit || "EMPRESA").replace(/\D/g, "");
  const cleanPeriod = (periodLabel || "PERIODO").replace(/[\s\-_/]/g, "_");
  XLSX.writeFile(wb, `Plantilla_WorldOffice_Compras_${cleanEmpresaNit}_${cleanPeriod}.xlsx`);
  return pendingRows.length;
}
