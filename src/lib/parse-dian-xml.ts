import type { DianDoc } from "./types.ts";

/**
 * Lector nativo de Facturas Electrónicas UBL 2.1 de la DIAN en formato .XML o paquetes .ZIP
 * Soporta AttachedDocument (con XML interno en CDATA), Invoice, CreditNote, DebitNote y ApplicationResponse.
 */

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function firstTagContent(xml: string, localNames: string[]): string {
  for (const name of localNames) {
    const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${name}>`, "i");
    const m = re.exec(xml);
    if (m && m[1] !== undefined) {
      const raw = m[1].trim();
      const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
      return decodeXmlEntities((cdata ? cdata[1] : raw).trim());
    }
  }
  return "";
}

function allBlocks(xml: string, localName: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`, "gi");
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function extractPartyInfo(partyBlock: string): { nit: string; nombre: string } {
  if (!partyBlock) return { nit: "", nombre: "" };
  const taxSchemeBlock = firstTagContent(partyBlock, ["PartyTaxScheme"]);
  const legalEntityBlock = firstTagContent(partyBlock, ["PartyLegalEntity"]);
  const partyNameBlock = firstTagContent(partyBlock, ["PartyName"]);

  const nit =
    firstTagContent(taxSchemeBlock, ["CompanyID"]) ||
    firstTagContent(legalEntityBlock, ["CompanyID"]) ||
    firstTagContent(partyBlock, ["CompanyID", "ID"]);

  const nombre =
    firstTagContent(taxSchemeBlock, ["RegistrationName"]) ||
    firstTagContent(legalEntityBlock, ["RegistrationName"]) ||
    firstTagContent(partyNameBlock, ["Name"]) ||
    "";

  return { nit: nit.replace(/\s+/g, ""), nombre: nombre.trim() };
}

function splitPrefijoAndFolio(fullId: string, explicitPrefix: string): { prefijo: string; folio: string } {
  const cleanId = (fullId || "").trim();
  const cleanPref = (explicitPrefix || "").trim();
  if (cleanPref && cleanId.toUpperCase().startsWith(cleanPref.toUpperCase())) {
    const rest = cleanId.slice(cleanPref.length).replace(/^[-_\s]+/, "");
    return { prefijo: cleanPref, folio: rest || cleanId };
  }
  const m = cleanId.match(/^([A-Za-z]+)[-_\s]*0*(\d+)$/);
  if (m) {
    return { prefijo: cleanPref || m[1], folio: m[2] };
  }
  return { prefijo: cleanPref, folio: cleanId };
}

/**
 * Parsea un documento XML UBL 2.1 de la DIAN (AttachedDocument, Invoice, CreditNote, DebitNote, ApplicationResponse)
 */
export function parseSingleDianXml(xmlRaw: string): DianDoc | null {
  if (!xmlRaw || typeof xmlRaw !== "string") return null;
  let xml = xmlRaw.trim();
  if (!xml.includes("<")) return null;

  // Si es un AttachedDocument contenedor, extraer el documento UBL interno del CDATA (soportando etiquetas anidadas del mismo nombre)
  if (/<(?:[a-zA-Z0-9_-]+:)?AttachedDocument[\s>]/i.test(xml)) {
    const cdataRegex = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
    let cdataMatch: RegExpExecArray | null;
    let extractedInner = "";
    while ((cdataMatch = cdataRegex.exec(xml)) !== null) {
      const candidate = cdataMatch[1].trim();
      if (/<(?:[a-zA-Z0-9_-]+:)?(?:Invoice|CreditNote|DebitNote|ApplicationResponse)[\s>]/i.test(candidate)) {
        extractedInner = candidate;
        break;
      }
    }
    if (!extractedInner) {
      const attachmentBlock = firstTagContent(xml, ["Attachment"]);
      const fallbackInner = firstTagContent(attachmentBlock || xml, ["Description"]);
      if (
        fallbackInner &&
        /<(?:[a-zA-Z0-9_-]+:)?(?:Invoice|CreditNote|DebitNote|ApplicationResponse)[\s>]/i.test(fallbackInner)
      ) {
        extractedInner = fallbackInner;
      }
    }
    if (extractedInner) {
      xml = extractedInner;
    }
  }

  const isCreditNote = /<(?:[a-zA-Z0-9_-]+:)?CreditNote[\s>]/i.test(xml);
  const isDebitNote = /<(?:[a-zA-Z0-9_-]+:)?DebitNote[\s>]/i.test(xml);
  const isAppResponse = /<(?:[a-zA-Z0-9_-]+:)?ApplicationResponse[\s>]/i.test(xml);
  const isInvoice = /<(?:[a-zA-Z0-9_-]+:)?Invoice[\s>]/i.test(xml);

  if (!isInvoice && !isCreditNote && !isDebitNote && !isAppResponse) {
    return null;
  }

  // Extraer ID y Prefijo del documento raíz (evitando capturar IDs internos de extensiones UBLExtensions)
  const xmlWithoutExtensions = xml.replace(
    /<(?:[a-zA-Z0-9_-]+:)?UBLExtensions[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?UBLExtensions>/gi,
    "",
  );

  const invoiceControlBlock = firstTagContent(xml, ["InvoiceControl", "AuthorizedInvoices"]);
  const explicitPrefix = firstTagContent(invoiceControlBlock, ["Prefix"]);

  const docId = firstTagContent(xmlWithoutExtensions, ["ID"]);
  const cufe = firstTagContent(xmlWithoutExtensions, ["UUID"]) || firstTagContent(xml, ["UUID"]);
  const fechaEmision = firstTagContent(xmlWithoutExtensions, ["IssueDate"]).slice(0, 10);

  if (isAppResponse) {
    const sender = extractPartyInfo(firstTagContent(xmlWithoutExtensions, ["SenderParty"]));
    const receiver = extractPartyInfo(firstTagContent(xmlWithoutExtensions, ["ReceiverParty"]));
    const docResp = firstTagContent(xmlWithoutExtensions, ["DocumentResponse"]);
    const respBlock = firstTagContent(docResp, ["Response"]);
    const respCode = firstTagContent(respBlock, ["ResponseCode"]);
    const respDesc = firstTagContent(respBlock, ["Description"]);
    const docRefBlock = firstTagContent(docResp, ["DocumentReference"]);
    const refId = firstTagContent(docRefBlock, ["ID"]);
    const refUuid = firstTagContent(docRefBlock, ["UUID"]);
    const statusText = `${respCode} ${respDesc}`.trim();

    return {
      tipo: "Application response",
      cufe,
      prefijo: "",
      folio: refId || docId,
      fechaEmision,
      fechaRecepcion: fechaEmision,
      nitEmisor: sender.nit,
      nombreEmisor: sender.nombre,
      nitReceptor: receiver.nit,
      nombreReceptor: receiver.nombre,
      iva: 0,
      inc: 0,
      total: 0,
      estadoDian: statusText || "Aprobado",
      grupo: "",
      docReferencia: refUuid || refId || undefined,
    };
  }

  const supplier = extractPartyInfo(
    firstTagContent(xmlWithoutExtensions, ["AccountingSupplierParty"]),
  );
  const customer = extractPartyInfo(
    firstTagContent(xmlWithoutExtensions, ["AccountingCustomerParty"]),
  );

  const invoiceTypeCode = firstTagContent(xmlWithoutExtensions, ["InvoiceTypeCode"]);
  const customizationId = firstTagContent(xmlWithoutExtensions, ["CustomizationID"]);
  const isDocSoporte = invoiceTypeCode === "05" || customizationId === "11";

  let tipo = "Factura electrónica de venta";
  if (isCreditNote) tipo = "Nota de crédito electrónica";
  else if (isDebitNote) tipo = "Nota de débito electrónica";
  else if (isDocSoporte) tipo = "Documento soporte con no obligados";

  // Impuestos: separar IVA (01) de INC / Impoconsumo (04, 02, 22)
  // Solo tomar los bloques <TaxTotal> de nivel cabecera (removiendo líneas de detalle primero)
  const headerLevelXml = xmlWithoutExtensions
    .replace(/<(?:[a-zA-Z0-9_-]+:)?(?:InvoiceLine|CreditNoteLine|DebitNoteLine)[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?(?:InvoiceLine|CreditNoteLine|DebitNoteLine)>/gi, "");

  let iva = 0;
  let inc = 0;
  const taxTotals = allBlocks(headerLevelXml, "TaxTotal");
  for (const tt of taxTotals) {
    const subtotals = allBlocks(tt, "TaxSubtotal");
    if (subtotals.length > 0) {
      for (const st of subtotals) {
        const amt = Number(firstTagContent(st, ["TaxAmount"])) || 0;
        const schemeBlock = firstTagContent(st, ["TaxScheme"]);
        const schemeId = firstTagContent(schemeBlock, ["ID"]).trim();
        const schemeName = firstTagContent(schemeBlock, ["Name"]).toLowerCase();
        if (schemeId === "01" || schemeName.includes("iva")) {
          iva += amt;
        } else if (schemeId === "04" || schemeId === "02" || schemeId === "22" || schemeName.includes("inc") || schemeName.includes("consumo")) {
          inc += amt;
        }
      }
    } else {
      iva += Number(firstTagContent(tt, ["TaxAmount"])) || 0;
    }
  }

  const monetaryBlock = firstTagContent(headerLevelXml, ["LegalMonetaryTotal", "RequestedMonetaryTotal"]);
  const total =
    Number(firstTagContent(monetaryBlock, ["PayableAmount"])) ||
    Number(firstTagContent(monetaryBlock, ["TaxInclusiveAmount"])) ||
    0;

  // Forma de pago: 1 = Contado, 2 = Crédito
  const paymentMeansBlock = firstTagContent(headerLevelXml, ["PaymentMeans"]);
  const paymentId = firstTagContent(paymentMeansBlock, ["ID"]);
  const formaPago = paymentId === "1" ? "Contado" : paymentId === "2" ? "Crédito" : paymentId;

  // Referencia de factura en Notas Crédito / Débito
  const billingRef = firstTagContent(headerLevelXml, ["BillingReference"]);
  const invDocRef = firstTagContent(billingRef, ["InvoiceDocumentReference"]);
  const docReferencia = firstTagContent(invDocRef, ["ID"]) || undefined;

  const { prefijo, folio } = splitPrefijoAndFolio(docId, explicitPrefix);

  return {
    tipo,
    cufe,
    prefijo,
    folio,
    fechaEmision,
    fechaRecepcion: fechaEmision,
    nitEmisor: supplier.nit,
    nombreEmisor: supplier.nombre,
    nitReceptor: customer.nit,
    nombreReceptor: customer.nombre,
    iva: Math.round(iva * 100) / 100,
    inc: Math.round(inc * 100) / 100,
    total: Math.round(total * 100) / 100,
    estadoDian: "Validado UBL 2.1",
    grupo: "",
    formaPago,
    docReferencia,
  };
}

/**
 * Extrae entradas .xml (y .zip anidados) desde un buffer ZIP estándar
 */
export async function extractXmlTextsFromZipBuffer(
  zipBuffer: ArrayBuffer | Uint8Array,
  depth = 0,
): Promise<string[]> {
  if (depth > 2) return [];
  const bytes =
    zipBuffer instanceof Uint8Array
      ? new Uint8Array(zipBuffer.buffer, zipBuffer.byteOffset, zipBuffer.byteLength)
      : new Uint8Array(zipBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");
  const xmlTexts: string[] = [];

  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) return [];

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > bytes.byteLength || view.getUint32(ptr, true) !== 0x02014b50) break;
    const compressionMethod = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const fileNameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const fileName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen));
    ptr += 46 + fileNameLen + extraLen + commentLen;

    const lower = fileName.toLowerCase();
    if (!lower.endsWith(".xml") && !lower.endsWith(".zip") && !lower.endsWith(".pdf")) continue;
    if (localHeaderOffset + 30 > bytes.byteLength || view.getUint32(localHeaderOffset, true) !== 0x04034b50) {
      continue;
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    let entryBytes: Uint8Array | null = null;
    if (compressionMethod === 0) {
      entryBytes = compressedSlice.slice();
    } else if (compressionMethod === 8 && typeof DecompressionStream !== "undefined") {
      try {
        const ds = new DecompressionStream("deflate-raw");
        const writer = ds.writable.getWriter();
        void writer.write(compressedSlice.slice());
        void writer.close();
        const decompressedBuffer = await new Response(ds.readable).arrayBuffer();
        entryBytes = new Uint8Array(decompressedBuffer);
      } catch {
        entryBytes = null;
      }
    }

    if (!entryBytes) continue;
    if (lower.endsWith(".xml")) {
      xmlTexts.push(decoder.decode(entryBytes));
    } else if (lower.endsWith(".pdf") && pendingUploadedZipPdfs.length < 300) {
      const baseName = fileName.split(/[\\/]/).pop() || "Factura_DIAN.pdf";
      pendingUploadedZipPdfs.push({ fileName: baseName, pdfBytes: entryBytes });
    } else if (lower.endsWith(".zip")) {
      const nested = await extractXmlTextsFromZipBuffer(entryBytes, depth + 1);
      xmlTexts.push(...nested);
    }
  }

  return xmlTexts;
}

const pendingUploadedZipPdfs: Array<{ fileName: string; pdfBytes: Uint8Array }> = [];
const pendingUploadedXmls: string[] = [];

export function consumePendingUploadedDianPdfs(): Array<{ fileName: string; pdfBytes: Uint8Array }> {
  if (pendingUploadedZipPdfs.length === 0) return [];
  return pendingUploadedZipPdfs.splice(0, pendingUploadedZipPdfs.length);
}

export function consumePendingUploadedDianXmls(): string[] {
  if (pendingUploadedXmls.length === 0) return [];
  return pendingUploadedXmls.splice(0, pendingUploadedXmls.length);
}

/**
 * Procesa uno o varios archivos .XML o .ZIP de facturación electrónica DIAN y devuelve DianDoc[]
 */
export async function parseDianXmlOrZipFile(file: File): Promise<DianDoc[]> {
  const lower = (file.name || "").toLowerCase();
  const docs: DianDoc[] = [];

  if (lower.endsWith(".xml")) {
    const text = await file.text();
    const parsed = parseSingleDianXml(text);
    if (parsed) {
      docs.push(parsed);
      if (pendingUploadedXmls.length < 400) pendingUploadedXmls.push(text);
    }
    return docs;
  }

  if (lower.endsWith(".zip")) {
    const buf = await file.arrayBuffer();
    const xmlList = await extractXmlTextsFromZipBuffer(buf);
    for (const xml of xmlList) {
      const parsed = parseSingleDianXml(xml);
      if (parsed) {
        docs.push(parsed);
        if (pendingUploadedXmls.length < 400) pendingUploadedXmls.push(xml);
      }
    }
  }

  return docs;
}
