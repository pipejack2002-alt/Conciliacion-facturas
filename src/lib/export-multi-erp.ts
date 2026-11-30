import * as XLSX from "xlsx";
import type { CompanyInfo, ConciliacionRow, MovLine } from "./types.ts";
import { inferPucAccountForRow } from "./puc-classifier.ts";

export type ExtraErpFormat = "alegra" | "loggro" | "siesa" | "siigo_nube";

/**
 * Exportador universal de causaciones contables pendientes con partida doble exacta
 * para Alegra, Loggro, Siesa Enterprise / CGUno y Siigo Nube.
 */
export function exportExtraErpTemplateXlsx(
  format: ExtraErpFormat,
  rows: ConciliacionRow[],
  company: CompanyInfo,
  periodLabel: string,
  movLines: MovLine[] = [],
): number {
  const pendingRows = rows.filter(
    (r) => r.prioridad === "audit" && (r.estado === "pendiente" || r.estado === "posible_typo"),
  );
  if (pendingRows.length === 0) return 0;

  const data: Array<Record<string, any>> = [];

  pendingRows.forEach((r, idx) => {
    const isNC = /nota\s*(?:de\s*)?cr[eé]dito/i.test(r.tipo || "");
    const iva = Math.round((r.iva || 0) * 100) / 100;
    const total = Math.round((r.totalDian || 0) * 100) / 100;
    const net = Math.max(0, Math.round((total - iva) * 100) / 100);
    const baseImpuestos = Math.max(0, Math.round((net - (r.inc || 0)) * 100) / 100);
    const docDate = r.fecha ? r.fecha.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const cleanNit = (r.nitContraparte || "").replace(/\D/g, "");
    const docRef = r.numero || `${r.prefijo || "FC"}-${r.folio || idx + 1}`;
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

    if (format === "alegra") {
      // Plantilla de Facturas de Proveedor / Compras Alegra
      data.push({
        "Fecha de emisión (AAAA-MM-DD)": docDate,
        "Fecha de vencimiento (AAAA-MM-DD)": docDate,
        "Identificación proveedor": cleanNit,
        "Nombre proveedor": r.nombreContraparte,
        "Tipo documento": isNC ? "Nota débito / devolución" : "Factura de proveedor",
        "Número factura proveedor": docRef,
        "Código cuenta contable": puc.cuentaGasto,
        "Nombre cuenta": puc.nombreGasto,
        "Subtotal / Base": isNC ? -net : net,
        "Impuesto IVA": isNC ? -iva : iva,
        "Retención sugerida": reteFuente + reteIca,
        "Total neto a pagar": isNC ? -netoPagar : netoPagar,
        "CUFE": r.cufe || "",
        "Observaciones": `Importado desde Conciliador DIAN (${periodLabel})`,
      });
      return;
    }

    const pushDoubleEntryLine = (
      cuenta: string,
      nombreCuenta: string,
      deb: number,
      cred: number,
      base: number,
      detalle: string,
    ) => {
      if (format === "siesa") {
        data.push({
          "C.O.": "001",
          "Tipo Docto": isNC ? "NCC" : "FCP",
          "Consecutivo": idx + 1,
          "Fecha": docDate.replace(/-/g, ""),
          "Auxiliar": cuenta,
          "Descripción Auxiliar": nombreCuenta,
          "Tercero": cleanNit,
          "Razón Social": r.nombreContraparte,
          "Docto. Cruce": docRef,
          "Valor Débito": deb,
          "Valor Crédito": cred,
          "Base Gravable": base,
          "Notas": detalle,
        });
      } else if (format === "loggro") {
        data.push({
          "Tipo Comprobante": isNC ? "NC" : "FC",
          "Consecutivo": idx + 1,
          "Fecha Contable": docDate,
          "Código Cuenta": cuenta,
          "Nombre Cuenta": nombreCuenta,
          "Identificación Tercero": cleanNit,
          "Nombre Tercero": r.nombreContraparte,
          "Doc Externo / Referencia": docRef,
          "Débito": deb,
          "Crédito": cred,
          "Base": base,
          "Descripción": detalle,
        });
      } else {
        // siigo_nube (Comprobante Contable / Factura de Compra Nube)
        data.push({
          "Tipo de comprobante": isNC ? "NC" : "FC",
          "Consecutivo comprobante": idx + 1,
          "Fecha de elaboración": docDate,
          "Código cuenta contable": cuenta,
          "Descripción cuenta": nombreCuenta,
          "Identificación tercero": cleanNit,
          "Nombre tercero": r.nombreContraparte,
          "Factura de compra proveedor": docRef,
          "Débito": deb,
          "Crédito": cred,
          "Base": base,
          "Observaciones": detalle,
        });
      }
    };

    pushDoubleEntryLine(
      puc.cuentaGasto,
      puc.nombreGasto,
      isNC ? 0 : net,
      isNC ? net : 0,
      baseImpuestos,
      `${isNC ? "Devolución NC" : "Causación Factura"} ${docRef}`,
    );

    if (iva > 0) {
      pushDoubleEntryLine(
        puc.cuentaIva,
        puc.nombreIva,
        isNC ? 0 : iva,
        isNC ? iva : 0,
        baseImpuestos,
        `IVA Descontable ${docRef}`,
      );
    }

    if (reteFuente > 0 && puc.cuentaReteFuente) {
      pushDoubleEntryLine(
        puc.cuentaReteFuente,
        puc.nombreReteFuente || "Retención en la Fuente",
        0,
        reteFuente,
        baseImpuestos,
        `ReteFuente ${docRef}`,
      );
    }

    if (reteIca > 0 && puc.cuentaReteIca) {
      pushDoubleEntryLine(
        puc.cuentaReteIca,
        puc.nombreReteIca || "ReteICA por Pagar",
        0,
        reteIca,
        baseImpuestos,
        `ReteICA ${docRef}`,
      );
    }

    pushDoubleEntryLine(
      puc.cuentaPasivo,
      puc.nombrePasivo,
      isNC ? netoPagar : 0,
      isNC ? 0 : netoPagar,
      0,
      `${isNC ? "Aplicación NC" : "Cuenta por Pagar"} ${docRef}`,
    );
  });

  const ws = XLSX.utils.json_to_sheet(data);
  const keys = Object.keys(data[0] || {});
  ws["!cols"] = keys.map((k) => ({ wch: Math.max(16, Math.min(40, k.length + 6)) }));

  const labelByFormat: Record<ExtraErpFormat, string> = {
    alegra: "Alegra",
    loggro: "Loggro",
    siesa: "Siesa_CGUno",
    siigo_nube: "Siigo_Nube",
  };

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, `Plantilla_${labelByFormat[format]}`);

  const cleanNit = (company.nit || "EMPRESA").replace(/\D/g, "");
  const cleanPeriod = (periodLabel || "PERIODO").replace(/[\s\-_/]/g, "_");
  XLSX.writeFile(wb, `Plantilla_${labelByFormat[format]}_Compras_${cleanNit}_${cleanPeriod}.xlsx`);
  return pendingRows.length;
}
