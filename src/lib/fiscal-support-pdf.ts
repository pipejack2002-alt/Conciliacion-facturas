import type { ConciliacionResult, ConciliacionRow } from "./types.ts";
import { formatDate, formatMoneyExact } from "./format.ts";
import { inferPucAccountForRow } from "./puc-classifier.ts";
import { calcularDigitoVerificacionDian } from "./nit-validator.ts";
import { buildDianSearchDocumentUrl, getNitSinDv } from "./dian-pdf-unlocker.ts";

/**
 * Codifica texto UTF-8 a bytes WinAnsi (ISO-8859-1 / CP1252 básico) y escapa paréntesis PDF
 * para generar documentos PDF 1.4 vectoriales 100% seleccionables (Ctrl+C) sin dependencias pesadas.
 */
function pdfEscapeWinAnsi(text: string): string {
  let out = "";
  const clean = (text || "")
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, "-")
    .replace(/\u2026/g, "...");

  for (let i = 0; i < clean.length; i++) {
    const code = clean.charCodeAt(i);
    if (code === 0x28 || code === 0x29 || code === 0x5c) {
      out += "\\" + clean[i];
    } else if (code >= 0x20 && code <= 0x7e) {
      out += clean[i];
    } else if (code >= 0xa0 && code <= 0xff) {
      out += "\\" + code.toString(8).padStart(3, "0");
    } else {
      out += " ";
    }
  }
  return out;
}

function formatNitWithDv(rawNit: string): string {
  const sinDv = getNitSinDv(rawNit);
  if (!sinDv) return rawNit || "—";
  const dv = calcularDigitoVerificacionDian(sinDv);
  return dv != null ? `${sinDv}-${dv}` : sinDv;
}

/**
 * Genera en memoria un PDF vectorial corporativo (100% texto seleccionable) con el
 * Soporte de Validación Fiscal DIAN, desglose tributario, CUFE completo y Asiento Contable PUC.
 */
export function generateFiscalSupportPdfBytes(
  row: ConciliacionRow,
  result: ConciliacionResult,
): Uint8Array {
  const pageW = 612; // Letter width pt
  const pageH = 792; // Letter height pt
  const cmds: string[] = [];

  const fillRect = (x: number, yTop: number, w: number, h: number, r: number, g: number, b: number) => {
    const yPdf = pageH - yTop - h;
    cmds.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x} ${yPdf} ${w} ${h} re f`);
  };

  const strokeRect = (
    x: number,
    yTop: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    lw = 0.75,
  ) => {
    const yPdf = pageH - yTop - h;
    cmds.push(
      `${lw} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG ${x} ${yPdf} ${w} ${h} re S`,
    );
  };

  const drawText = (
    text: string,
    x: number,
    yTop: number,
    font: "F1" | "F2" | "F3",
    size: number,
    r = 0.06,
    g = 0.09,
    b = 0.16,
  ) => {
    const yPdf = pageH - yTop;
    cmds.push(
      `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x.toFixed(1)} ${yPdf.toFixed(1)} Td (${pdfEscapeWinAnsi(text)}) Tj ET`,
    );
  };

  // 1. Franja Superior Corporativa
  fillRect(0, 0, pageW, 74, 0.047, 0.31, 0.302); // Teal corporativo oscuro
  drawText("SOPORTE DE VALIDACION FISCAL DIAN & CAUSACION CONTABLE", 38, 30, "F2", 12, 1, 1, 1);
  drawText(
    `Expediente Tributario Electronico · Periodo: ${result.periodLabel || "Vigente"} · Conciliador Fiscal TributoApp`,
    38,
    48,
    "F1",
    8.5,
    0.82,
    0.95,
    0.93,
  );
  drawText(`DOC: ${row.numero || "S/N"}`, 455, 32, "F2", 11, 1, 1, 1);
  drawText(`Estado: ${(row.estado || "").toUpperCase()}`, 455, 48, "F1", 8.5, 0.82, 0.95, 0.93);

  // 2. Bloques Emisor / Adquiriente
  const isRecibido = row.grupo !== "Emitido";
  const emisorNombre = isRecibido ? row.nombreContraparte || "PROVEEDOR" : result.company.nombre || "EMPRESA";
  const emisorNit = isRecibido ? formatNitWithDv(row.nitContraparte) : formatNitWithDv(result.company.nit);
  const receptorNombre = isRecibido ? result.company.nombre || "EMPRESA" : row.nombreContraparte || "CLIENTE";
  const receptorNit = isRecibido ? formatNitWithDv(result.company.nit) : formatNitWithDv(row.nitContraparte);

  fillRect(38, 92, 260, 74, 0.969, 0.98, 0.988);
  strokeRect(38, 92, 260, 74, 0.82, 0.86, 0.9);
  drawText("DATOS DEL EMISOR / PROVEEDOR", 48, 108, "F2", 8, 0.05, 0.45, 0.42);
  drawText(emisorNombre.slice(0, 42), 48, 124, "F2", 9.5);
  drawText(`NIT (Mod. 11): ${emisorNit}`, 48, 140, "F3", 8.5, 0.25, 0.3, 0.38);
  drawText(`Tipo Doc: ${(row.tipo || "Factura electronica").slice(0, 38)}`, 48, 155, "F1", 8, 0.35, 0.4, 0.48);

  fillRect(314, 92, 260, 74, 0.969, 0.98, 0.988);
  strokeRect(314, 92, 260, 74, 0.82, 0.86, 0.9);
  drawText("DATOS DEL ADQUIRIENTE / RECEPTOR", 324, 108, "F2", 8, 0.05, 0.45, 0.42);
  drawText(receptorNombre.slice(0, 42), 324, 124, "F2", 9.5);
  drawText(`NIT (Mod. 11): ${receptorNit}`, 324, 140, "F3", 8.5, 0.25, 0.3, 0.38);
  drawText(
    `Fecha Emision: ${formatDate(row.fecha)} · Forma Pago: ${row.formaPago || "Contado/Credito"}`,
    324,
    155,
    "F1",
    8,
    0.35,
    0.4,
    0.48,
  );

  // 3. Resumen Económico y Tributario
  const iva = Math.round(row.iva || 0);
  const inc = Math.round(row.inc || 0);
  const totalDian = row.totalDian || 0;
  const subtotal = Math.max(0, totalDian - iva - inc);

  fillRect(38, 182, 536, 22, 0.059, 0.09, 0.165);
  drawText("RESUMEN DE VALORES REPORTADOS ANTE LA DIAN", 48, 196, "F2", 8.5, 1, 1, 1);

  strokeRect(38, 204, 536, 62, 0.82, 0.86, 0.9);
  drawText("Subtotal / Base Gravable", 48, 222, "F1", 8.5, 0.35, 0.4, 0.48);
  drawText(formatMoneyExact(subtotal), 48, 240, "F3", 10.5);

  drawText("IVA Facturado", 190, 222, "F1", 8.5, 0.35, 0.4, 0.48);
  drawText(formatMoneyExact(iva), 190, 240, "F3", 10.5);

  drawText("Impoconsumo (INC)", 320, 222, "F1", 8.5, 0.35, 0.4, 0.48);
  drawText(formatMoneyExact(inc), 320, 240, "F3", 10.5);

  drawText("TOTAL OFICIAL DIAN", 445, 222, "F2", 8.5, 0.05, 0.45, 0.42);
  drawText(formatMoneyExact(totalDian), 445, 240, "F2", 11.5, 0.047, 0.31, 0.302);

  drawText(
    `Valor en Libros ERP: ${row.totalSiigo ? formatMoneyExact(row.totalSiigo) : "Sin registro en auxiliar"}   |   Diferencia Conciliacion: ${formatMoneyExact(row.diferencia || 0)}`,
    48,
    258,
    "F1",
    8,
    0.3,
    0.35,
    0.42,
  );

  // 4. Bloque CUFE y Trazabilidad RADIAN
  fillRect(38, 282, 536, 74, 0.95, 0.985, 0.98);
  strokeRect(38, 282, 536, 74, 0.55, 0.8, 0.76);
  drawText("HUELLA DIGITAL CRIPTOGRAFICA (CUFE / CUDE - UBL 2.1 DIAN)", 48, 298, "F2", 8, 0.047, 0.31, 0.302);
  const cufe = row.cufe || "No registrado";
  drawText(cufe.slice(0, 68), 48, 314, "F3", 8, 0.06, 0.09, 0.16);
  if (cufe.length > 68) {
    drawText(cufe.slice(68), 48, 326, "F3", 8, 0.06, 0.09, 0.16);
  }
  const eventosStr = row.eventosRadian?.length
    ? row.eventosRadian.join(" · ")
    : "Sin acuses RADIAN registrados en el reporte";
  drawText(`Eventos RADIAN (Art. 771-2 E.T.): ${eventosStr.slice(0, 82)}`, 48, 344, "F1", 8, 0.2, 0.3, 0.35);

  // 5. Asiento Contable Sugerido (Partida Doble PUC)
  let currentY = 374;
  const puc = inferPucAccountForRow(row, []);
  if (puc) {
    fillRect(38, currentY, 536, 22, 0.059, 0.09, 0.165);
    drawText("ASIENTO CONTABLE DE CAUSACION SUGERIDO (PARTIDA DOBLE PUC)", 48, currentY + 14, "F2", 8.5, 1, 1, 1);
    drawText("DEBITO", 425, currentY + 14, "F2", 8, 1, 1, 1);
    drawText("CREDITO", 505, currentY + 14, "F2", 8, 1, 1, 1);
    currentY += 22;

    const isNC = /cr[eé]dito/i.test(row.tipo || "");
    const netAmt = Math.max(0, Math.round(totalDian - iva));
    const baseImp = Math.max(0, Math.round(netAmt - inc));
    const reteFuente =
      !isNC && puc.cuentaReteFuente && puc.tarifaReteFuente && baseImp > 0
        ? Math.round(baseImp * puc.tarifaReteFuente)
        : 0;
    const reteIca =
      !isNC && puc.cuentaReteIca && puc.tarifaReteIca && baseImp > 0
        ? Math.round(baseImp * puc.tarifaReteIca)
        : 0;
    const netoPagar = Math.max(0, Math.round(totalDian - reteFuente - reteIca));

    const lines: Array<{ cta: string; nom: string; deb: string; cre: string }> = [
      {
        cta: puc.cuentaGasto,
        nom: puc.nombreGasto,
        deb: isNC ? "-" : formatMoneyExact(netAmt),
        cre: isNC ? formatMoneyExact(netAmt) : "-",
      },
    ];
    if (iva > 0) {
      lines.push({
        cta: puc.cuentaIva,
        nom: puc.nombreIva,
        deb: isNC ? "-" : formatMoneyExact(iva),
        cre: isNC ? formatMoneyExact(iva) : "-",
      });
    }
    if (reteFuente > 0 && puc.cuentaReteFuente) {
      lines.push({
        cta: puc.cuentaReteFuente,
        nom: puc.nombreReteFuente || "Retencion en la Fuente",
        deb: "-",
        cre: formatMoneyExact(reteFuente),
      });
    }
    if (reteIca > 0 && puc.cuentaReteIca) {
      lines.push({
        cta: puc.cuentaReteIca,
        nom: puc.nombreReteIca || "Retencion ICA",
        deb: "-",
        cre: formatMoneyExact(reteIca),
      });
    }
    lines.push({
      cta: puc.cuentaPasivo,
      nom: puc.nombrePasivo,
      deb: isNC ? formatMoneyExact(netoPagar) : "-",
      cre: isNC ? "-" : formatMoneyExact(netoPagar),
    });

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      if (i % 2 === 1) fillRect(38, currentY, 536, 20, 0.975, 0.98, 0.988);
      strokeRect(38, currentY, 536, 20, 0.88, 0.9, 0.93, 0.5);
      drawText(l.cta, 48, currentY + 13.5, "F3", 8.5, 0.05, 0.35, 0.33);
      drawText(l.nom.slice(0, 46), 108, currentY + 13.5, "F1", 8.5);
      drawText(l.deb, 410, currentY + 13.5, "F3", 8.5);
      drawText(l.cre, 492, currentY + 13.5, "F3", 8.5);
      currentY += 20;
    }
  }

  // 6. Enlace clicable de verificación oficial DIAN + Nota de auditoría
  const verifyY = Math.max(currentY + 24, 540);
  const dianUrl = buildDianSearchDocumentUrl(
    row.cufe,
    getNitSinDv(result.company.nit),
    getNitSinDv(row.nitContraparte),
    row.numero,
  );
  fillRect(38, verifyY, 536, 44, 0.965, 0.975, 0.99);
  strokeRect(38, verifyY, 536, 44, 0.78, 0.84, 0.92);
  drawText(
    "Enlace Oficial de Verificacion en el Catalogo DIAN (clic aqui para abrir en catalogo-vpfe.dian.gov.co):",
    48,
    verifyY + 16,
    "F2",
    8,
    0.05,
    0.35,
    0.55,
  );
  drawText(dianUrl.slice(0, 92), 48, verifyY + 31, "F3", 7.5, 0.08, 0.38, 0.68);

  drawText(
    "Nota Tecnica: Este documento constituye soporte auxiliar de auditoria y causacion contable generado a partir del reporte",
    38,
    735,
    "F1",
    7.5,
    0.42,
    0.46,
    0.52,
  );
  drawText(
    "oficial de validacion previa DIAN. Para obtener la representacion grafica comercial del proveedor conecte su Token Acceso DIAN.",
    38,
    747,
    "F1",
    7.5,
    0.42,
    0.46,
    0.52,
  );

  const streamContent = cmds.join("\n");
  const encoder = new TextEncoder();
  const streamBytes = encoder.encode(streamContent);

  const linkRectYBottom = pageH - verifyY - 44;
  const linkRectYTop = pageH - verifyY;

  const objects: string[] = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R /Annots [8 0 R] >>\nendobj\n`,
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
    "6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n",
    `7 0 obj\n<< /Length ${streamBytes.byteLength} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    `8 0 obj\n<< /Type /Annot /Subtype /Link /Rect [38 ${linkRectYBottom} 574 ${linkRectYTop}] /Border [0 0 0] /A << /S /URI /URI (${pdfEscapeWinAnsi(dianUrl)}) >> >>\nendobj\n`,
  ];

  let pdfStr = "%PDF-1.4\n";
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(encoder.encode(pdfStr).byteLength);
    pdfStr += obj;
  }

  const xrefStart = encoder.encode(pdfStr).byteLength;
  pdfStr += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdfStr += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  pdfStr += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`;

  return encoder.encode(pdfStr);
}

export function downloadFiscalSupportPdf(row: ConciliacionRow, result: ConciliacionResult): string {
  const bytes = generateFiscalSupportPdfBytes(row, result);
  const cleanSupplier = (row.nombreContraparte || "")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 20);
  const fileName = `Soporte_Fiscal_${row.numero || "DIAN"}${cleanSupplier ? `_${cleanSupplier}` : ""}.pdf`;
  const blob = new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return fileName;
}
