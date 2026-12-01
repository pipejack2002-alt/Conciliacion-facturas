import type { UblInvoiceDetail, UblInvoiceLineItem } from "./parse-dian-ubl-detail.ts";
import { formatMoneyExact } from "./format.ts";
import { buildDianSearchDocumentUrl } from "./dian-pdf-unlocker.ts";

/**
 * Generador vectorial multi-página (%PDF-1.4, 100% texto seleccionable Ctrl+C) de la
 * Representación Gráfica de Factura Electrónica / Nota Crédito / Nota Débito UBL 2.1
 * a partir del XML oficial recuperado de la DIAN (GetXmlByDocumentKey o Buzón Correo).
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

function wrapText(text: string, maxChars: number): string[] {
  const words = (text || "").trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ["—"];
  const lines: string[] = [];
  let current = "";
  for (const w of words) {
    if (!current) {
      current = w.slice(0, maxChars);
    } else if (current.length + 1 + w.length <= maxChars) {
      current += " " + w;
    } else {
      lines.push(current);
      current = w.slice(0, maxChars);
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, 4);
}

interface PageBuilder {
  cmds: string[];
  linkRect?: { x1: number; y1: number; x2: number; y2: number; uri: string };
}

export function generateUblInvoicePdfBytes(detail: UblInvoiceDetail): Uint8Array {
  const pageW = 612;
  const pageH = 792;
  const pages: PageBuilder[] = [];

  const createPage = (): PageBuilder => {
    const p: PageBuilder = { cmds: [] };
    pages.push(p);
    return p;
  };

  const fillRect = (
    p: PageBuilder,
    x: number,
    yTop: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
  ) => {
    const yPdf = pageH - yTop - h;
    p.cmds.push(`${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x} ${yPdf} ${w} ${h} re f`);
  };

  const strokeRect = (
    p: PageBuilder,
    x: number,
    yTop: number,
    w: number,
    h: number,
    r: number,
    g: number,
    b: number,
    lw = 0.6,
  ) => {
    const yPdf = pageH - yTop - h;
    p.cmds.push(
      `${lw} w ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} RG ${x} ${yPdf} ${w} ${h} re S`,
    );
  };

  const drawText = (
    p: PageBuilder,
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
    p.cmds.push(
      `BT /${font} ${size} Tf ${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)} rg ${x.toFixed(1)} ${yPdf.toFixed(1)} Td (${pdfEscapeWinAnsi(text)}) Tj ET`,
    );
  };

  const drawHeader = (p: PageBuilder, pageIdx: number) => {
    // Franja superior
    fillRect(p, 0, 0, pageW, 82, 0.047, 0.31, 0.302);
    const supName = (detail.supplier.registrationName || detail.supplier.tradeName || "EMISOR").slice(
      0,
      46,
    );
    drawText(p, supName, 34, 26, "F2", 12, 1, 1, 1);

    const supNit = detail.supplier.dv
      ? `${detail.supplier.nit}-${detail.supplier.dv}`
      : detail.supplier.nit;
    drawText(
      p,
      `NIT: ${supNit}  ·  Resp. Fiscal: ${detail.supplier.taxResponsibilities || "O-48"}`,
      34,
      42,
      "F1",
      8,
      0.84,
      0.96,
      0.94,
    );

    const locParts = [detail.supplier.address, detail.supplier.city, detail.supplier.phone]
      .filter(Boolean)
      .join(" · ")
      .slice(0, 68);
    drawText(
      p,
      locParts || detail.supplier.email || "Documento Electronico Validado por la DIAN (UBL 2.1)",
      34,
      55,
      "F1",
      7.5,
      0.8,
      0.93,
      0.91,
    );

    if (detail.resolutionNumber) {
      drawText(
        p,
        `Res. DIAN ${detail.resolutionNumber} (${detail.resolutionStartDate || ""} a ${detail.resolutionEndDate || ""}) ${detail.resolutionRange}`.slice(
          0,
          78,
        ),
        34,
        69,
        "F1",
        7,
        0.76,
        0.9,
        0.88,
      );
    }

    // Caja derecha del número de factura
    fillRect(p, 412, 12, 166, 58, 1, 1, 1);
    drawText(p, detail.documentTypeLabel.slice(0, 28), 420, 26, "F2", 7.5, 0.047, 0.31, 0.302);
    drawText(p, `No. ${detail.id || "S/N"}`, 420, 44, "F2", 12.5, 0.06, 0.09, 0.16);
    drawText(
      p,
      `Emision: ${detail.issueDate || "—"} ${detail.issueTime ? detail.issueTime.slice(0, 8) : ""}`,
      420,
      59,
      "F3",
      7.5,
      0.3,
      0.35,
      0.42,
    );

    if (pageIdx === 0) {
      // Datos del Adquiriente
      fillRect(p, 34, 94, 544, 54, 0.969, 0.98, 0.988);
      strokeRect(p, 34, 94, 544, 54, 0.82, 0.86, 0.9);
      drawText(p, "ADQUIRIENTE / COMPRADOR:", 44, 108, "F2", 7.5, 0.05, 0.45, 0.42);
      drawText(
        p,
        (detail.customer.registrationName || detail.customer.tradeName || "ADQUIRIENTE").slice(0, 52),
        44,
        121,
        "F2",
        9.5,
      );
      const custNit = detail.customer.dv
        ? `${detail.customer.nit}-${detail.customer.dv}`
        : detail.customer.nit;
      drawText(
        p,
        `NIT: ${custNit}  ·  Ciudad: ${detail.customer.city || "Colombia"}  ·  Dir: ${(detail.customer.address || "—").slice(0, 34)}`,
        44,
        136,
        "F1",
        8,
        0.28,
        0.33,
        0.4,
      );

      drawText(p, `Forma Pago: ${detail.paymentFormLabel}`, 415, 108, "F2", 8, 0.06, 0.09, 0.16);
      drawText(
        p,
        `Vencimiento: ${detail.dueDate || detail.issueDate || "—"}`,
        415,
        121,
        "F1",
        8,
        0.28,
        0.33,
        0.4,
      );
      drawText(p, `Moneda: ${detail.currency}`, 415, 136, "F1", 8, 0.28, 0.33, 0.4);
      return 158;
    }

    return 96;
  };

  const drawTableHeader = (p: PageBuilder, y: number): number => {
    fillRect(p, 34, y, 544, 20, 0.059, 0.09, 0.165);
    drawText(p, "#", 40, y + 13, "F2", 7.5, 1, 1, 1);
    drawText(p, "CODIGO", 60, y + 13, "F2", 7.5, 1, 1, 1);
    drawText(p, "DESCRIPCION DEL PRODUCTO / SERVICIO (XML UBL 2.1)", 114, y + 13, "F2", 7.5, 1, 1, 1);
    drawText(p, "CANT.", 346, y + 13, "F2", 7.5, 1, 1, 1);
    drawText(p, "VR. UNITARIO", 390, y + 13, "F2", 7.5, 1, 1, 1);
    drawText(p, "IMP.", 468, y + 13, "F2", 7.5, 1, 1, 1);
    drawText(p, "SUBTOTAL", 514, y + 13, "F2", 7.5, 1, 1, 1);
    return y + 20;
  };

  let curPage = createPage();
  let curY = drawHeader(curPage, 0);
  curY = drawTableHeader(curPage, curY);

  const effectiveLines: UblInvoiceLineItem[] =
    detail.lines.length > 0
      ? detail.lines
      : [
          {
            lineNumber: "1",
            code: "GEN",
            description: detail.notes[0] || "Operacion comercial segun documento electronico UBL 2.1",
            quantity: 1,
            unitCode: "EA",
            unitPrice: detail.lineExtensionAmount || detail.payableAmount,
            discount: 0,
            taxRate: detail.ivaTotal > 0 ? 19 : 0,
            taxSchemeId: detail.incTotal > 0 ? "04" : "01",
            taxSchemeName: detail.incTotal > 0 ? "INC" : "IVA",
            taxAmount: detail.ivaTotal + detail.incTotal,
            lineSubtotal: detail.lineExtensionAmount || detail.payableAmount,
          },
        ];

  effectiveLines.forEach((line, idx) => {
    const descLines = wrapText(line.description, 42);
    const rowH = Math.max(18, descLines.length * 10 + 7);

    if (curY + rowH > 565) {
      drawText(
        curPage,
        `Continua en la siguiente pagina... (${detail.id})`,
        34,
        755,
        "F1",
        7.5,
        0.45,
        0.5,
        0.56,
      );
      curPage = createPage();
      curY = drawHeader(curPage, pages.length - 1);
      curY = drawTableHeader(curPage, curY);
    }

    if (idx % 2 === 1) {
      fillRect(curPage, 34, curY, 544, rowH, 0.978, 0.984, 0.99);
    }
    strokeRect(curPage, 34, curY, 544, rowH, 0.89, 0.91, 0.94, 0.4);

    drawText(curPage, String(line.lineNumber || idx + 1).slice(0, 4), 40, curY + 12, "F3", 7.5);
    drawText(curPage, (line.code || "—").slice(0, 10), 60, curY + 12, "F3", 7.2, 0.3, 0.35, 0.42);

    descLines.forEach((dl, dIdx) => {
      drawText(curPage, dl, 114, curY + 12 + dIdx * 9.5, "F1", 7.8);
    });

    const qtyStr = Number.isInteger(line.quantity)
      ? String(line.quantity)
      : line.quantity.toFixed(2);
    drawText(curPage, qtyStr, 348, curY + 12, "F3", 7.8);
    drawText(curPage, formatMoneyExact(line.unitPrice), 386, curY + 12, "F3", 7.5);

    const taxBadge =
      line.taxRate > 0
        ? `${line.taxSchemeId === "04" ? "INC" : "IVA"} ${line.taxRate}%`
        : "0%";
    drawText(curPage, taxBadge, 465, curY + 12, "F3", 7.2, 0.25, 0.32, 0.4);
    drawText(curPage, formatMoneyExact(line.lineSubtotal), 506, curY + 12, "F2", 7.8);

    curY += rowH;
  });

  // Si no caben los totales en la página actual, abrir página nueva
  if (curY + 195 > 755) {
    curPage = createPage();
    curY = drawHeader(curPage, pages.length - 1) + 8;
  } else {
    curY += 10;
  }

  // Caja izquierda: Sugerencia Contable PUC + Notas
  fillRect(curPage, 34, curY, 316, 86, 0.955, 0.985, 0.98);
  strokeRect(curPage, 34, curY, 316, 86, 0.6, 0.82, 0.78);
  drawText(
    curPage,
    "CLASIFICACION CONTABLE SUGERIDA POR ITEMS (PUC):",
    42,
    curY + 14,
    "F2",
    7.8,
    0.047,
    0.31,
    0.302,
  );
  drawText(
    curPage,
    `${detail.suggestedPuc.cuentaGasto} - ${detail.suggestedPuc.nombreGasto}`.slice(0, 56),
    42,
    curY + 28,
    "F2",
    8.5,
  );
  if (detail.suggestedPuc.alertaContable) {
    wrapText(detail.suggestedPuc.alertaContable, 58)
      .slice(0, 2)
      .forEach((al, idx) => {
        drawText(curPage, al, 42, curY + 42 + idx * 10, "F1", 7.3, 0.55, 0.28, 0.04);
      });
  } else if (detail.notes.length > 0) {
    wrapText(`Nota: ${detail.notes[0]}`, 58)
      .slice(0, 2)
      .forEach((nl, idx) => {
        drawText(curPage, nl, 42, curY + 42 + idx * 10, "F1", 7.3, 0.3, 0.35, 0.42);
      });
  }

  // Caja derecha: Totales Tributarios
  fillRect(curPage, 360, curY, 218, 86, 0.969, 0.98, 0.988);
  strokeRect(curPage, 360, curY, 218, 86, 0.82, 0.86, 0.9);
  const subtotalShow = detail.lineExtensionAmount || Math.max(0, detail.payableAmount - detail.ivaTotal - detail.incTotal);
  drawText(curPage, "Subtotal Bruto:", 368, curY + 14, "F1", 8, 0.3, 0.35, 0.42);
  drawText(curPage, formatMoneyExact(subtotalShow), 488, curY + 14, "F3", 8);

  drawText(curPage, "IVA Facturado (01):", 368, curY + 27, "F1", 8, 0.3, 0.35, 0.42);
  drawText(curPage, formatMoneyExact(detail.ivaTotal), 488, curY + 27, "F3", 8);

  drawText(curPage, "Impoconsumo (04):", 368, curY + 40, "F1", 8, 0.3, 0.35, 0.42);
  drawText(curPage, formatMoneyExact(detail.incTotal), 488, curY + 40, "F3", 8);

  const totalRete = detail.reteFuenteTotal + detail.reteIvaTotal + detail.reteIcaTotal;
  drawText(curPage, "Retenciones XML:", 368, curY + 53, "F1", 8, 0.3, 0.35, 0.42);
  drawText(curPage, formatMoneyExact(totalRete), 488, curY + 53, "F3", 8);

  fillRect(curPage, 360, curY + 62, 218, 24, 0.047, 0.31, 0.302);
  drawText(curPage, "TOTAL FACTURA:", 368, curY + 77, "F2", 8.8, 1, 1, 1);
  drawText(curPage, formatMoneyExact(detail.payableAmount), 480, curY + 77, "F2", 9.5, 1, 1, 1);

  curY += 96;

  // Bloque inferior: CUFE oficial + Enlace QR verificable en DIAN
  const verifyUrl =
    detail.qrUrl ||
    buildDianSearchDocumentUrl(detail.cufe, detail.customer.nit, detail.supplier.nit, detail.id);

  fillRect(curPage, 34, curY, 544, 64, 0.965, 0.975, 0.99);
  strokeRect(curPage, 34, curY, 544, 64, 0.78, 0.84, 0.92);
  drawText(
    curPage,
    "REPRESENTACION GRAFICA GENERADA DESDE EL XML OFICIAL FIRMADO DIAN (UBL 2.1 - ART. 616-1 E.T.)",
    42,
    curY + 13,
    "F2",
    7.3,
    0.047,
    0.31,
    0.302,
  );
  const cufe = detail.cufe || "";
  drawText(curPage, `CUFE/CUDE: ${cufe.slice(0, 68)}`, 42, curY + 26, "F3", 7.4);
  if (cufe.length > 68) {
    drawText(curPage, cufe.slice(68), 42, curY + 36, "F3", 7.4);
  }
  drawText(
    curPage,
    `Verificar autenticidad en portal DIAN (clic aqui): ${verifyUrl.slice(0, 74)}`,
    42,
    curY + 52,
    "F2",
    7.3,
    0.08,
    0.38,
    0.68,
  );

  curPage.linkRect = {
    x1: 34,
    y1: pageH - curY - 64,
    x2: 578,
    y2: pageH - curY,
    uri: verifyUrl,
  };

  // Ensamblar objetos PDF 1.4 multi-página
  const encoder = new TextEncoder();
  const objects: string[] = [];

  // Obj 1: Catalog, Obj 2: Pages, Obj 3..5: Fonts
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  objects.push(""); // placeholder Obj 2 Pages
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
  );
  objects.push(
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
  );
  objects.push(
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>\nendobj\n",
  );

  const pageObjIds: number[] = [];

  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageFooterCmd = `BT /F1 7 Tf 0.45 0.50 0.56 rg 490 18 Td (Pagina ${i + 1} de ${pages.length}) Tj ET`;
    const streamStr = [...p.cmds, pageFooterCmd].join("\n");
    const streamLen = encoder.encode(streamStr).byteLength;

    const pageObjId = objects.length + 1;
    const contentObjId = objects.length + 2;
    const annotObjId = p.linkRect ? objects.length + 3 : null;
    pageObjIds.push(pageObjId);

    objects.push(
      `${pageObjId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageW} ${pageH}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjId} 0 R${annotObjId ? ` /Annots [${annotObjId} 0 R]` : ""} >>\nendobj\n`,
    );
    objects.push(
      `${contentObjId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamStr}\nendstream\nendobj\n`,
    );
    if (p.linkRect && annotObjId) {
      objects.push(
        `${annotObjId} 0 obj\n<< /Type /Annot /Subtype /Link /Rect [${p.linkRect.x1} ${p.linkRect.y1} ${p.linkRect.x2} ${p.linkRect.y2}] /Border [0 0 0] /A << /S /URI /URI (${pdfEscapeWinAnsi(p.linkRect.uri)}) >> >>\nendobj\n`,
      );
    }
  }

  objects[1] = `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pages.length} >>\nendobj\n`;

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
