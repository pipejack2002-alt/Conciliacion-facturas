import * as XLSX from "xlsx";
import type { CompanyInfo, ConciliacionRow, MovLine } from "./types.ts";
import { inferPucAccountForRow } from "./puc-classifier.ts";

export function exportSiigoTemplateXlsx(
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
    const seq = String(idx + 1).padStart(3, "0");
    const isNC = /nota\s*(?:de\s*)?cr[eé]dito/i.test(r.tipo || "");
    const tipoComp = isNC ? "U" : "P";
    const iva = Math.round((r.iva || 0) * 100) / 100;
    const total = Math.round((r.totalDian || 0) * 100) / 100;
    const net = Math.max(0, Math.round((total - iva) * 100) / 100);
    const baseImpuestos = Math.max(0, Math.round((net - (r.inc || 0)) * 100) / 100);
    const docDate = r.fecha ? r.fecha.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const prefijo = r.prefijo || (isNC ? "NC" : "FAC");
    const folio = r.folio || "1";
    const puc = inferPucAccountForRow(r, movLines, company.nit);

    const reteFuente =
      !isNC && puc.cuentaReteFuente && puc.tarifaReteFuente && baseImpuestos > 0
        ? Math.round(baseImpuestos * puc.tarifaReteFuente)
        : 0;
    const reteIca =
      !isNC && puc.cuentaReteIca && puc.tarifaReteIca && baseImpuestos > 0
        ? Math.round(baseImpuestos * puc.tarifaReteIca)
        : 0;
    const netoPagar = Math.max(0, Math.round((total - reteFuente - reteIca) * 100) / 100);

    // 1. Gasto / Costo (Débito en Compra, Crédito en Nota Crédito)
    data.push({
      "Tipo Comprobante": tipoComp,
      "Consecutivo": seq,
      "Fecha": docDate,
      "Cuenta Contable": puc.cuentaGasto,
      "Nombre Cuenta": puc.nombreGasto,
      "NIT / Cédula Tercero": r.nitContraparte,
      "Razón Social Tercero": r.nombreContraparte,
      "Prefijo Factura": prefijo,
      "Número Factura": folio,
      "Débito": isNC ? 0 : net,
      "Crédito": isNC ? net : 0,
      "Descripción / Detalle": `${isNC ? "Nota Crédito" : "Compra Factura"} ${r.numero}`,
    });

    // 2. IVA Descontable
    if (iva > 0) {
      data.push({
        "Tipo Comprobante": tipoComp,
        "Consecutivo": seq,
        "Fecha": docDate,
        "Cuenta Contable": puc.cuentaIva,
        "Nombre Cuenta": puc.nombreIva,
        "NIT / Cédula Tercero": r.nitContraparte,
        "Razón Social Tercero": r.nombreContraparte,
        "Prefijo Factura": prefijo,
        "Número Factura": folio,
        "Débito": isNC ? 0 : iva,
        "Crédito": isNC ? iva : 0,
        "Descripción / Detalle": `IVA ${isNC ? "Devolución" : "Factura"} ${r.numero}`,
      });
    }

    // 3. Retención en la Fuente (si el proveedor registra tarifa habitual en libros)
    if (reteFuente > 0 && puc.cuentaReteFuente) {
      data.push({
        "Tipo Comprobante": tipoComp,
        "Consecutivo": seq,
        "Fecha": docDate,
        "Cuenta Contable": puc.cuentaReteFuente,
        "Nombre Cuenta": puc.nombreReteFuente || "Retención en la Fuente",
        "NIT / Cédula Tercero": r.nitContraparte,
        "Razón Social Tercero": r.nombreContraparte,
        "Prefijo Factura": prefijo,
        "Número Factura": folio,
        "Débito": 0,
        "Crédito": reteFuente,
        "Descripción / Detalle": `ReteFuente (${((puc.tarifaReteFuente || 0) * 100).toFixed(1)}%) Factura ${r.numero}`,
      });
    }

    // 4. ReteICA (si aplica)
    if (reteIca > 0 && puc.cuentaReteIca) {
      data.push({
        "Tipo Comprobante": tipoComp,
        "Consecutivo": seq,
        "Fecha": docDate,
        "Cuenta Contable": puc.cuentaReteIca,
        "Nombre Cuenta": puc.nombreReteIca || "ReteICA por Pagar",
        "NIT / Cédula Tercero": r.nitContraparte,
        "Razón Social Tercero": r.nombreContraparte,
        "Prefijo Factura": prefijo,
        "Número Factura": folio,
        "Débito": 0,
        "Crédito": reteIca,
        "Descripción / Detalle": `ReteICA Factura ${r.numero}`,
      });
    }

    // 5. Cuenta por Pagar a Proveedor
    data.push({
      "Tipo Comprobante": tipoComp,
      "Consecutivo": seq,
      "Fecha": docDate,
      "Cuenta Contable": puc.cuentaPasivo,
      "Nombre Cuenta": puc.nombrePasivo,
      "NIT / Cédula Tercero": r.nitContraparte,
      "Razón Social Tercero": r.nombreContraparte,
      "Prefijo Factura": prefijo,
      "Número Factura": folio,
      "Débito": isNC ? netoPagar : 0,
      "Crédito": isNC ? 0 : netoPagar,
      "Descripción / Detalle": `${isNC ? "Aplicación NC" : "Causación Factura"} ${r.numero}`,
    });
  });

  const ws = XLSX.utils.json_to_sheet(data);
  ws["!cols"] = [
    { wch: 18 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 38 },
    { wch: 20 },
    { wch: 40 },
    { wch: 16 },
    { wch: 16 },
    { wch: 18 },
    { wch: 18 },
    { wch: 38 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Plantilla_Siigo_Compras");

  const cleanNit = (company.nit || "EMPRESA").replace(/\D/g, "");
  const cleanPeriod = (periodLabel || "PERIODO").replace(/[\s\-_/]/g, "_");
  XLSX.writeFile(wb, `Plantilla_Siigo_Compras_${cleanNit}_${cleanPeriod}.xlsx`);
  return pendingRows.length;
}
