/**
 * Lector profundo de Facturas Electrónicas UBL 2.1 DIAN (Anexo Técnico 1.9)
 * Extrae encabezado, resolución de numeración, datos completos de Emisor y Adquiriente,
 * detalle línea por línea de productos/servicios (<cac:InvoiceLine>), desglose de IVA / Impoconsumo /
 * Retenciones (<cac:TaxTotal> y <cac:WithholdingTaxTotal>), QR oficial y sugerencia PUC por ítems.
 */

export interface UblInvoiceLineItem {
  lineNumber: string;
  code: string;
  description: string;
  quantity: number;
  unitCode: string;
  unitPrice: number;
  discount: number;
  taxRate: number;
  taxSchemeId: string; // "01"=IVA, "04"=INC, "ZZ"=No aplica
  taxSchemeName: string;
  taxAmount: number;
  lineSubtotal: number;
}

export interface UblTaxSummaryItem {
  schemeId: string; // "01" IVA, "04" INC, "05" ReteIVA, "06" ReteFuente, "07" ReteICA
  schemeName: string;
  percent: number;
  taxableAmount: number;
  taxAmount: number;
  isWithholding: boolean;
}

export interface UblPartyDetail {
  nit: string;
  dv: string;
  registrationName: string;
  tradeName: string;
  address: string;
  city: string;
  department: string;
  phone: string;
  email: string;
  taxResponsibilities: string;
}

export interface UblInvoiceDetail {
  documentTypeLabel: string;
  isCreditNote: boolean;
  isDebitNote: boolean;
  id: string;
  prefix: string;
  folio: string;
  cufe: string;
  issueDate: string;
  issueTime: string;
  dueDate: string;
  currency: string;
  paymentFormLabel: string; // Contado | Crédito
  paymentMethodCode: string;
  resolutionNumber: string;
  resolutionStartDate: string;
  resolutionEndDate: string;
  resolutionRange: string;
  qrUrl: string;
  notes: string[];
  supplier: UblPartyDetail;
  customer: UblPartyDetail;
  lines: UblInvoiceLineItem[];
  taxes: UblTaxSummaryItem[];
  withholdings: UblTaxSummaryItem[];
  lineExtensionAmount: number;
  taxExclusiveAmount: number;
  allowanceTotalAmount: number;
  chargeTotalAmount: number;
  ivaTotal: number;
  incTotal: number;
  reteFuenteTotal: number;
  reteIvaTotal: number;
  reteIcaTotal: number;
  payableAmount: number;
  suggestedPuc: {
    cuentaGasto: string;
    nombreGasto: string;
    alertaContable?: string;
  };
}

function decodeXmlEntities(str: string): string {
  return (str || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function firstTagContent(xml: string, localNames: string[]): string {
  if (!xml) return "";
  for (const name of localNames) {
    const re = new RegExp(
      `<(?:[a-zA-Z0-9_-]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${name}>`,
      "i",
    );
    const m = re.exec(xml);
    if (m && m[1] !== undefined) {
      const raw = m[1].trim();
      const cdata = raw.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
      return decodeXmlEntities((cdata ? cdata[1] : raw).trim());
    }
  }
  return "";
}

function firstTagWithAttrs(
  xml: string,
  localName: string,
): { attrs: string; content: string } | null {
  if (!xml) return null;
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}(\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
    "i",
  );
  const m = re.exec(xml);
  if (!m) return null;
  return {
    attrs: m[1] || "",
    content: decodeXmlEntities((m[2] || "").trim()),
  };
}

function attrValue(attrs: string, attrName: string): string {
  if (!attrs) return "";
  const re = new RegExp(`${attrName}\\s*=\\s*["']([^"']*)["']`, "i");
  const m = re.exec(attrs);
  return m ? decodeXmlEntities(m[1].trim()) : "";
}

function allBlocks(xml: string, localName: string): string[] {
  const out: string[] = [];
  if (!xml) return out;
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localName}>`,
    "gi",
  );
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    out.push(m[1]);
  }
  return out;
}

function parseAmount(raw: string): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/[^\d.,-]/g, "").trim();
  if (!cleaned) return 0;
  const n = Number(cleaned.replace(/,/g, ""));
  return Number.isFinite(n) ? n : 0;
}

export function unwrapInnerInvoiceXml(xmlRaw: string): string {
  let xml = (xmlRaw || "").trim();
  if (!xml.includes("<")) return "";

  if (/<(?:[a-zA-Z0-9_-]+:)?AttachedDocument[\s>]/i.test(xml)) {
    const cdataRegex = /<!\[CDATA\[([\s\S]*?)\]\]>/g;
    let m: RegExpExecArray | null;
    while ((m = cdataRegex.exec(xml)) !== null) {
      const candidate = m[1].trim();
      if (/<(?:[a-zA-Z0-9_-]+:)?(?:Invoice|CreditNote|DebitNote)[\s>]/i.test(candidate)) {
        return candidate;
      }
    }
    const attachmentBlock = firstTagContent(xml, ["Attachment"]);
    const fallback = firstTagContent(attachmentBlock || xml, ["Description"]);
    if (fallback && /<(?:[a-zA-Z0-9_-]+:)?(?:Invoice|CreditNote|DebitNote)[\s>]/i.test(fallback)) {
      xml = fallback;
    }
  }
  return xml;
}

function parsePartyDetail(partyContainerXml: string): UblPartyDetail {
  const partyBlock = firstTagContent(partyContainerXml, ["Party"]) || partyContainerXml;
  const taxSchemeBlock = firstTagContent(partyBlock, ["PartyTaxScheme"]);
  const legalEntityBlock = firstTagContent(partyBlock, ["PartyLegalEntity"]);
  const partyNameBlock = firstTagContent(partyBlock, ["PartyName"]);
  const addressBlock =
    firstTagContent(partyBlock, ["PhysicalLocation"]) ||
    firstTagContent(taxSchemeBlock, ["RegistrationAddress"]) ||
    firstTagContent(partyBlock, ["PostalAddress"]);
  const contactBlock = firstTagContent(partyBlock, ["Contact"]);

  const companyIdTag =
    firstTagWithAttrs(taxSchemeBlock, "CompanyID") ||
    firstTagWithAttrs(legalEntityBlock, "CompanyID") ||
    firstTagWithAttrs(partyBlock, "CompanyID");

  const nit = (companyIdTag?.content || firstTagContent(partyBlock, ["ID"])).replace(/\s+/g, "");
  const dv = attrValue(companyIdTag?.attrs || "", "schemeID");

  const registrationName =
    firstTagContent(taxSchemeBlock, ["RegistrationName"]) ||
    firstTagContent(legalEntityBlock, ["RegistrationName"]) ||
    firstTagContent(partyNameBlock, ["Name"]) ||
    "";
  const tradeName = firstTagContent(partyNameBlock, ["Name"]) || registrationName;

  const address = firstTagContent(addressBlock, ["Line", "StreetName"]);
  const city = firstTagContent(addressBlock, ["CityName"]);
  const department = firstTagContent(addressBlock, ["CountrySubentity"]);
  const phone = firstTagContent(contactBlock, ["Telephone"]);
  const email = firstTagContent(contactBlock, ["ElectronicMail"]);
  const taxResponsibilities = firstTagContent(taxSchemeBlock, ["TaxLevelCode"]);

  return {
    nit,
    dv,
    registrationName,
    tradeName,
    address,
    city,
    department,
    phone,
    email,
    taxResponsibilities,
  };
}

function parseTaxTotals(blocks: string[], isWithholding: boolean): UblTaxSummaryItem[] {
  const items: UblTaxSummaryItem[] = [];
  for (const b of blocks) {
    const subtotals = allBlocks(b, "TaxSubtotal");
    if (subtotals.length > 0) {
      for (const sub of subtotals) {
        const taxableAmount = parseAmount(firstTagContent(sub, ["TaxableAmount"]));
        const taxAmount = parseAmount(firstTagContent(sub, ["TaxAmount"]));
        const cat = firstTagContent(sub, ["TaxCategory"]);
        const percent = parseAmount(firstTagContent(cat || sub, ["Percent"]));
        const scheme = firstTagContent(cat || sub, ["TaxScheme"]);
        const schemeId = firstTagContent(scheme, ["ID"]) || (isWithholding ? "06" : "01");
        const schemeName =
          firstTagContent(scheme, ["Name"]) ||
          (schemeId === "04" ? "INC" : schemeId === "01" ? "IVA" : "Impuesto");
        if (taxAmount > 0 || taxableAmount > 0) {
          items.push({
            schemeId,
            schemeName,
            percent,
            taxableAmount,
            taxAmount,
            isWithholding,
          });
        }
      }
    } else {
      const taxAmount = parseAmount(firstTagContent(b, ["TaxAmount"]));
      if (taxAmount > 0) {
        items.push({
          schemeId: isWithholding ? "06" : "01",
          schemeName: isWithholding ? "Retención" : "IVA",
          percent: 0,
          taxableAmount: 0,
          taxAmount,
          isWithholding,
        });
      }
    }
  }
  return items;
}

function inferSmartPucFromLines(
  lines: UblInvoiceLineItem[],
  supplierName: string,
  incTotal: number,
): { cuentaGasto: string; nombreGasto: string; alertaContable?: string } {
  const haystack = `${supplierName} ${lines.map((l) => l.description).join(" ")}`
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  if (incTotal > 0 || /\b(restaurante|almuerzo|comida|cena|desayuno|cafeteria|alimentacion|menu|bebida|catering)\b/.test(haystack)) {
    return {
      cuentaGasto: "51956001",
      nombreGasto: "Casino y Restaurante (Atención a Empleados / Clientes)",
      alertaContable:
        incTotal > 0
          ? "Incluye Impoconsumo (8%): regístrelo como mayor valor del gasto en 519560 (NO como IVA descontable 2408)."
          : undefined,
    };
  }
  if (/\b(gasolina|acpm|combustible|diesel|lubricante|estacion de servicio|eds|peaje|parqueadero)\b/.test(haystack)) {
    return {
      cuentaGasto: "51953501",
      nombreGasto: "Combustibles y Lubricantes",
    };
  }
  if (/\b(hotel|alojamiento|hospedaje|tiquete|vuelo|aerolinea|viatico|transporte pasajero|taxi)\b/.test(haystack)) {
    return {
      cuentaGasto: "51550501",
      nombreGasto: "Gastos de Viaje — Alojamiento y Manutención",
    };
  }
  if (/\b(papeleria|resma|toner|tinta|boligrafo|carpeta|utiles|aseo|cafeteria insumos)\b/.test(haystack)) {
    return {
      cuentaGasto: "51953001",
      nombreGasto: "Útiles, Papelería y Fotocopias",
    };
  }
  if (/\b(flete|acarreo|mensajeria|envio|carga|logistica|servientrega|interrapidisimo|coordinadora)\b/.test(haystack)) {
    return {
      cuentaGasto: "51355001",
      nombreGasto: "Transporte, Fletes y Acarreos",
    };
  }
  if (/\b(honorario|asesoria|consultoria|auditoria|revisoria|juridic|contable)\b/.test(haystack)) {
    return {
      cuentaGasto: "51102501",
      nombreGasto: "Asesoría Financiera, Contable y Jurídica",
    };
  }
  if (/\b(mantenimiento|reparacion|repuesto|mano de obra|taller|ferreteria)\b/.test(haystack)) {
    return {
      cuentaGasto: "51451501",
      nombreGasto: "Mantenimiento y Reparaciones — Maquinaria y Equipo",
    };
  }
  if (/\b(arriendo|arrendamiento|canon|bodega|local)\b/.test(haystack)) {
    return {
      cuentaGasto: "51201001",
      nombreGasto: "Arrendamientos — Construcciones y Edificaciones",
    };
  }
  if (/\b(energia|acueducto|internet|telecomunicacion|celular|gas natural|servicio publico)\b/.test(haystack)) {
    return {
      cuentaGasto: "51353001",
      nombreGasto: "Servicios Públicos y Telecomunicaciones",
    };
  }
  if (/\b(software|licencia|nube|hosting|suscripcion|dominio|servidor)\b/.test(haystack)) {
    return {
      cuentaGasto: "51959505",
      nombreGasto: "Licencias de Software y Servicios Cloud",
    };
  }
  return {
    cuentaGasto: "51359501",
    nombreGasto: "Otros Servicios y Gastos Operacionales",
  };
}

/**
 * Parsea un XML UBL 2.1 (Invoice, CreditNote, DebitNote o AttachedDocument) y devuelve
 * toda la estructura comercial y fiscal lista para generar la Representación Gráfica PDF.
 */
export function parseDianUblInvoiceDetail(xmlRaw: string): UblInvoiceDetail | null {
  const xml = unwrapInnerInvoiceXml(xmlRaw);
  if (!xml) return null;

  const isCreditNote = /<(?:[a-zA-Z0-9_-]+:)?CreditNote[\s>]/i.test(xml);
  const isDebitNote = /<(?:[a-zA-Z0-9_-]+:)?DebitNote[\s>]/i.test(xml);
  const isInvoice = /<(?:[a-zA-Z0-9_-]+:)?Invoice[\s>]/i.test(xml);
  if (!isInvoice && !isCreditNote && !isDebitNote) return null;

  const extensionsBlock = firstTagContent(xml, ["UBLExtensions"]);
  const dianExtBlock = firstTagContent(extensionsBlock, ["DianExtensions"]);
  const authPeriodBlock = firstTagContent(dianExtBlock, ["AuthorizationPeriod"]);
  const authInvoicesBlock = firstTagContent(dianExtBlock, ["AuthorizedInvoices"]);

  const resolutionNumber = firstTagContent(dianExtBlock, ["InvoiceAuthorization"]);
  const resolutionStartDate = firstTagContent(authPeriodBlock, ["StartDate"]);
  const resolutionEndDate = firstTagContent(authPeriodBlock, ["EndDate"]);
  const resPrefix = firstTagContent(authInvoicesBlock, ["Prefix"]);
  const resFrom = firstTagContent(authInvoicesBlock, ["From"]);
  const resTo = firstTagContent(authInvoicesBlock, ["To"]);
  const resolutionRange =
    resFrom && resTo ? `${resPrefix ? `${resPrefix} ` : ""}${resFrom} al ${resTo}` : "";

  const qrRaw = firstTagContent(dianExtBlock, ["QRCode"]);
  const qrUrlMatch = qrRaw.match(/https?:\/\/[^\s"'<>]+/i);
  const qrUrl = qrUrlMatch ? qrUrlMatch[0] : "";

  // Quitar extensiones y bloques anidados antes de leer tags de primer nivel
  const rootClean = xml
    .replace(/<(?:[a-zA-Z0-9_-]+:)?UBLExtensions[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?UBLExtensions>/gi, "")
    .replace(/<(?:[a-zA-Z0-9_-]+:)?Signature[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?Signature>/gi, "");

  const rootHeaderOnly = rootClean
    .replace(
      /<(?:[a-zA-Z0-9_-]+:)?AccountingSupplierParty[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?AccountingSupplierParty>/gi,
      "",
    )
    .replace(
      /<(?:[a-zA-Z0-9_-]+:)?AccountingCustomerParty[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?AccountingCustomerParty>/gi,
      "",
    )
    .replace(/<(?:[a-zA-Z0-9_-]+:)?(?:InvoiceLine|CreditNoteLine|DebitNoteLine)[\s\S]*$/i, "");

  const fullId = firstTagContent(rootHeaderOnly, ["ID"]);
  const prefix = resPrefix || firstTagContent(dianExtBlock, ["Prefix"]);
  const folio =
    prefix && fullId.toUpperCase().startsWith(prefix.toUpperCase())
      ? fullId.slice(prefix.length).replace(/^[-_\s]+/, "")
      : fullId;

  const cufe = firstTagContent(rootHeaderOnly, ["UUID"]);
  const issueDate = firstTagContent(rootHeaderOnly, ["IssueDate"]);
  const issueTime = firstTagContent(rootHeaderOnly, ["IssueTime"]).replace(/-05:00$/, "");
  const dueDate =
    firstTagContent(rootHeaderOnly, ["DueDate"]) ||
    firstTagContent(firstTagContent(rootClean, ["PaymentMeans"]), ["PaymentDueDate"]);
  const currency = firstTagContent(rootHeaderOnly, ["DocumentCurrencyCode"]) || "COP";

  const paymentMeansBlock = firstTagContent(rootClean, ["PaymentMeans"]);
  const payFormId = firstTagContent(paymentMeansBlock, ["ID"]);
  const paymentFormLabel = payFormId === "2" ? "Crédito" : "Contado";
  const paymentMethodCode = firstTagContent(paymentMeansBlock, ["PaymentMeansCode"]) || "10";

  const notes = allBlocks(rootHeaderOnly, "Note")
    .map((n) => decodeXmlEntities(n.replace(/<[^>]+>/g, "").trim()))
    .filter((n) => n.length > 0 && n.length < 350);

  const supplier = parsePartyDetail(firstTagContent(rootClean, ["AccountingSupplierParty"]));
  const customer = parsePartyDetail(firstTagContent(rootClean, ["AccountingCustomerParty"]));

  // Extraer líneas de detalle (<cac:InvoiceLine> / <cac:CreditNoteLine> / <cac:DebitNoteLine>)
  const lineTagName = isCreditNote
    ? "CreditNoteLine"
    : isDebitNote
    ? "DebitNoteLine"
    : "InvoiceLine";
  const rawLineBlocks = allBlocks(rootClean, lineTagName);

  const lines: UblInvoiceLineItem[] = rawLineBlocks.map((lb, idx) => {
    const lineId = firstTagContent(lb, ["ID"]) || String(idx + 1);
    const qtyTag =
      firstTagWithAttrs(lb, "InvoicedQuantity") ||
      firstTagWithAttrs(lb, "CreditedQuantity") ||
      firstTagWithAttrs(lb, "DebitedQuantity");
    const quantity = parseAmount(qtyTag?.content || "1") || 1;
    const unitCode = attrValue(qtyTag?.attrs || "", "unitCode") || "EA";
    const lineSubtotal = parseAmount(firstTagContent(lb, ["LineExtensionAmount"]));

    const itemBlock = firstTagContent(lb, ["Item"]);
    const description =
      allBlocks(itemBlock, "Description")
        .map((d) => decodeXmlEntities(d.trim()))
        .filter(Boolean)
        .join(" - ") ||
      firstTagContent(itemBlock, ["Name"]) ||
      `Ítem ${idx + 1}`;

    const stdIdBlock = firstTagContent(itemBlock, ["StandardItemIdentification"]);
    const sellerIdBlock = firstTagContent(itemBlock, ["SellersItemIdentification"]);
    const code =
      firstTagContent(sellerIdBlock, ["ID"]) || firstTagContent(stdIdBlock, ["ID"]) || "";

    const priceBlock = firstTagContent(lb, ["Price"]);
    const unitPrice =
      parseAmount(firstTagContent(priceBlock, ["PriceAmount"])) ||
      (quantity > 0 ? lineSubtotal / quantity : lineSubtotal);

    let discount = 0;
    for (const ac of allBlocks(lb, "AllowanceCharge")) {
      if (firstTagContent(ac, ["ChargeIndicator"]).toLowerCase() === "false") {
        discount += parseAmount(firstTagContent(ac, ["Amount"]));
      }
    }

    const lineTaxes = parseTaxTotals(allBlocks(lb, "TaxTotal"), false);
    const primaryTax = lineTaxes[0];

    return {
      lineNumber: lineId,
      code,
      description,
      quantity,
      unitCode,
      unitPrice,
      discount,
      taxRate: primaryTax?.percent ?? 0,
      taxSchemeId: primaryTax?.schemeId ?? "ZZ",
      taxSchemeName: primaryTax?.schemeName ?? "Exento",
      taxAmount: lineTaxes.reduce((s, t) => s + t.taxAmount, 0),
      lineSubtotal,
    };
  });

  // Extraer impuestos globales de primer nivel (sin mezclar con los TaxTotal internos de cada línea)
  const rootWithoutLines = rootClean.replace(
    new RegExp(
      `<(?:[a-zA-Z0-9_-]+:)?${lineTagName}[\\s\\S]*?<\\/(?:[a-zA-Z0-9_-]+:)?${lineTagName}>`,
      "gi",
    ),
    "",
  );
  const taxes = parseTaxTotals(allBlocks(rootWithoutLines, "TaxTotal"), false);
  const withholdings = parseTaxTotals(allBlocks(rootWithoutLines, "WithholdingTaxTotal"), true);

  const monetaryBlock =
    firstTagContent(rootWithoutLines, ["LegalMonetaryTotal"]) ||
    firstTagContent(rootWithoutLines, ["RequestedMonetaryTotal"]);

  const lineExtensionAmount = parseAmount(firstTagContent(monetaryBlock, ["LineExtensionAmount"]));
  const taxExclusiveAmount = parseAmount(firstTagContent(monetaryBlock, ["TaxExclusiveAmount"]));
  const allowanceTotalAmount = parseAmount(firstTagContent(monetaryBlock, ["AllowanceTotalAmount"]));
  const chargeTotalAmount = parseAmount(firstTagContent(monetaryBlock, ["ChargeTotalAmount"]));
  const payableAmount =
    parseAmount(firstTagContent(monetaryBlock, ["PayableAmount"])) ||
    parseAmount(firstTagContent(monetaryBlock, ["TaxInclusiveAmount"]));

  const ivaTotal = taxes
    .filter((t) => t.schemeId === "01" || /iva/i.test(t.schemeName))
    .reduce((s, t) => s + t.taxAmount, 0);
  const incTotal = taxes
    .filter((t) => t.schemeId === "04" || /inc|consumo/i.test(t.schemeName))
    .reduce((s, t) => s + t.taxAmount, 0);
  const reteFuenteTotal = withholdings
    .filter((t) => t.schemeId === "06")
    .reduce((s, t) => s + t.taxAmount, 0);
  const reteIvaTotal = withholdings
    .filter((t) => t.schemeId === "05")
    .reduce((s, t) => s + t.taxAmount, 0);
  const reteIcaTotal = withholdings
    .filter((t) => t.schemeId === "07")
    .reduce((s, t) => s + t.taxAmount, 0);

  const documentTypeLabel = isCreditNote
    ? "NOTA CRÉDITO ELECTRÓNICA"
    : isDebitNote
    ? "NOTA DÉBITO ELECTRÓNICA"
    : "FACTURA ELECTRÓNICA DE VENTA";

  const suggestedPuc = inferSmartPucFromLines(lines, supplier.registrationName, incTotal);

  return {
    documentTypeLabel,
    isCreditNote,
    isDebitNote,
    id: fullId,
    prefix,
    folio,
    cufe,
    issueDate,
    issueTime,
    dueDate,
    currency,
    paymentFormLabel,
    paymentMethodCode,
    resolutionNumber,
    resolutionStartDate,
    resolutionEndDate,
    resolutionRange,
    qrUrl,
    notes,
    supplier,
    customer,
    lines,
    taxes,
    withholdings,
    lineExtensionAmount,
    taxExclusiveAmount,
    allowanceTotalAmount,
    chargeTotalAmount,
    ivaTotal,
    incTotal,
    reteFuenteTotal,
    reteIvaTotal,
    reteIcaTotal,
    payableAmount,
    suggestedPuc,
  };
}
