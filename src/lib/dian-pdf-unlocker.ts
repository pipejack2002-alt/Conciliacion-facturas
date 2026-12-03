import { getDocumentProxy, extractText } from "unpdf";
import {
  decryptPdfNativeBytes,
  inspectPdfOpenPasswordRequirement,
  type PdfPasswordInspection,
} from "./pdf-native-decrypt.ts";
import {
  EXTENSION_VERSION,
  EXTENSION_MANIFEST_JSON,
  EXTENSION_BACKGROUND_JS,
  EXTENSION_PAGE_HOOK_JS,
  EXTENSION_CONTENT_JS,
  EXTENSION_APP_BRIDGE_JS,
} from "./dian-extension-source.ts";

export { EXTENSION_VERSION, inspectPdfOpenPasswordRequirement, type PdfPasswordInspection };

/**
 * Determina con precisión binaria y sin modificar el archivo si un PDF exige contraseña al abrirse.
 * Los PDFs normales o con solo restricción de edición/propietario (ej. RUT DIAN, extractos, Cámara de Comercio)
 * devuelven `false` para que el vigilante de carpeta los deje 100% intactos.
 */
export async function doesPdfRequireOpenPassword(
  pdfBuffer: ArrayBuffer | Uint8Array,
): Promise<boolean> {
  const inspection = await inspectPdfOpenPasswordRequirement(pdfBuffer);
  return inspection.isValidPdf && inspection.isCompletePdf && inspection.requiresOpenPassword;
}

export const DIAN_SEARCH_DOCUMENT_URL =
  "https://catalogo-vpfe.dian.gov.co/User/SearchDocument";

/**
 * Construye el enlace directo al buscador de documentos de la DIAN con DocumentKey (PascalCase)
 * para que la página de la DIAN rellene automáticamente el campo CUFE sin redirección 302
 * y conserve los parámetros nit, emisor y doc (Prefijo+Número) para la extensión de autollenado.
 */
export function buildDianQrDirectUrl(
  cufe: string,
  nitSinDv?: string,
  emisorNitSinDv?: string,
  docNumero?: string,
): string {
  return buildDianSearchDocumentUrl(cufe, nitSinDv, emisorNitSinDv, docNumero);
}

/**
 * Construye la URL de SearchDocument pasando DocumentKey (CUFE), nit (Receptor sin DV),
 * emisor (Emisor sin DV) y doc (Prefijo y Número de Factura, ej. FE-29159)
 */
export function buildDianSearchDocumentUrl(
  cufe?: string,
  nitSinDv?: string,
  emisorNitSinDv?: string,
  docNumero?: string,
): string {
  const cleanCufe = (cufe || "").trim();
  const cleanNit = (nitSinDv || "").trim();
  const cleanEmisor = (emisorNitSinDv || "").trim();
  const cleanDoc = (docNumero || "").trim();
  if (!cleanCufe && !cleanNit) return DIAN_SEARCH_DOCUMENT_URL;
  const params = new URLSearchParams();
  if (cleanCufe) params.set("DocumentKey", cleanCufe);
  if (cleanNit) params.set("nit", cleanNit);
  if (cleanEmisor) params.set("emisor", cleanEmisor);
  if (cleanDoc) params.set("doc", cleanDoc);
  return `${DIAN_SEARCH_DOCUMENT_URL}?${params.toString()}`;
}

/**
 * Construye un marcador inteligente (Bookmarklet) para la barra de favoritos del navegador
 * que rellena simultáneamente la casilla de CUFE y la casilla de NIT sin DV en la página de la DIAN
 * para que el usuario solo tenga que hacer clic en el botón verde "Buscar".
 */
export function buildDianAutofillBookmarklet(cufe: string, nitSinDv: string): string {
  const safeCufe = (cufe || "").trim().replace(/[^a-zA-Z0-9-]/g, "");
  const safeNit = (nitSinDv || "").trim().replace(/\D+/g, "");
  const code = `(function(){var c="${safeCufe}",n="${safeNit}";function fill(cufeVal,nitVal){var inputs=Array.from(document.querySelectorAll('input[type="text"],input:not([type])')).filter(function(el){return el.offsetParent!==null;});var cInput=document.querySelector('input[name*="DocumentKey" i],input[id*="DocumentKey" i],input[placeholder*="CUFE" i],input[placeholder*="UUID" i]')||inputs[0];var nInput=document.querySelector('input[name*="Nit" i],input[id*="Nit" i],input[placeholder*="NIT" i],input[placeholder*="emisor" i]')||inputs[1];if(cInput&&cufeVal){cInput.focus();cInput.value=cufeVal;cInput.dispatchEvent(new Event("input",{bubbles:true}));cInput.dispatchEvent(new Event("change",{bubbles:true}));}if(nInput&&nitVal){nInput.focus();nInput.value=nitVal;nInput.dispatchEvent(new Event("input",{bubbles:true}));nInput.dispatchEvent(new Event("change",{bubbles:true}));}}if(navigator.clipboard&&navigator.clipboard.readText){navigator.clipboard.readText().then(function(txt){if(txt&&txt.indexOf("|")>10){var parts=txt.trim().split("|");fill(parts[0].trim(),parts[1].trim());}else{fill(txt&&txt.trim().length>=30?txt.trim():c,n);}}).catch(function(){fill(c,n);});}else{fill(c,n);}})();`;
  return `javascript:${encodeURIComponent(code)}`;
}

/**
 * Obtiene el NIT limpio sin puntos, comas ni dígito de verificación (DV),
 * tal como lo exige el portal de la DIAN y como viene cifrada la contraseña del PDF.
 */
export function getNitSinDv(nit: string | undefined | null): string {
  if (!nit) return "";
  const raw = String(nit).trim();
  if (!raw) return "";

  // Si trae guion explícito de DV al final (ej. "901.260.460-1" o "802009158 - 4"), quitamos el sufijo
  const withoutExplicitDv = raw.replace(/[-–—]\s*\d\s*$/, "");
  const digits = withoutExplicitDv.replace(/\D+/g, "");
  if (!digits) return "";

  // Si tenía guion explícito, ya quedó sin DV
  if (withoutExplicitDv !== raw) {
    return digits;
  }

  // En Colombia, los NIT de personas jurídicas sin guion que tienen 10 dígitos y empiezan por 8 o 9
  // traen el dígito de verificación concatenado al final (9 dígitos base + 1 DV).
  if (digits.length === 10 && (digits.startsWith("8") || digits.startsWith("9"))) {
    return digits.slice(0, 9);
  }

  return digits;
}

/**
 * Genera todas las variantes posibles de un NIT para probar como contraseña del PDF de la DIAN
 * (primero el NIT sin DV de 9 dígitos, luego los dígitos completos, etc.)
 */
export function extractNitPasswordVariants(nit: string | undefined | null): string[] {
  if (!nit) return [];
  const sinDv = getNitSinDv(nit);
  const allDigits = String(nit).replace(/\D+/g, "");
  const variants: string[] = [];

  const add = (v: string) => {
    const clean = v.trim();
    if (clean.length >= 5 && !variants.includes(clean)) {
      variants.push(clean);
    }
  };

  if (sinDv) add(sinDv);
  if (allDigits) {
    if (allDigits.length === 10) {
      add(allDigits.slice(0, 9));
    }
    add(allDigits);
    if (allDigits.length >= 8 && allDigits !== sinDv) {
      add(allDigits.slice(0, -1));
    }
  }

  return variants;
}

export interface PasswordCandidate {
  password: string;
  sourceLabel: string;
}

/**
 * Construye la lista priorizada de contraseñas candidatas (NIT del Receptor sin DV,
 * NIT del Emisor sin DV, contraseña manual si se indicó, y todos los NIT de la conciliación activa).
 */
export function buildCandidatePasswordsForDianPdf(options: {
  companyNit?: string;
  companyNombre?: string;
  rowNit?: string;
  rowNombre?: string;
  allRows?: Array<{ nitContraparte: string; nombreContraparte?: string }>;
  customPassword?: string;
}): PasswordCandidate[] {
  const seen = new Set<string>();
  const list: PasswordCandidate[] = [];

  const pushCandidate = (pwd: string, sourceLabel: string) => {
    const clean = pwd.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    list.push({ password: clean, sourceLabel });
  };

  // 1. Contraseña manual ingresada por el usuario (máxima prioridad)
  if (options.customPassword && options.customPassword.trim()) {
    const manual = options.customPassword.trim();
    pushCandidate(manual, "Clave ingresada manualmente");
    for (const v of extractNitPasswordVariants(manual)) {
      pushCandidate(v, "NIT manual sin DV");
    }
  }

  // 2. NIT de la empresa receptora / pagadora (Receptor en DIAN)
  if (options.companyNit) {
    const label = options.companyNombre
      ? `NIT Receptor (${options.companyNombre})`
      : "NIT Receptor (Empresa)";
    for (const v of extractNitPasswordVariants(options.companyNit)) {
      pushCandidate(v, label);
    }
  }

  // 3. NIT del proveedor / emisor de la fila seleccionada
  if (options.rowNit) {
    const label = options.rowNombre
      ? `NIT Emisor/Contraparte (${options.rowNombre})`
      : `NIT Emisor/Contraparte (${options.rowNit})`;
    for (const v of extractNitPasswordVariants(options.rowNit)) {
      pushCandidate(v, label);
    }
  }

  // 4. Todos los demás NIT presentes en la sesión de conciliación DIAN
  if (options.allRows && options.allRows.length > 0) {
    for (const r of options.allRows) {
      if (!r.nitContraparte) continue;
      const label = r.nombreContraparte
        ? `NIT en Conciliación (${r.nombreContraparte})`
        : `NIT en Conciliación (${r.nitContraparte})`;
      for (const v of extractNitPasswordVariants(r.nitContraparte)) {
        pushCandidate(v, label);
      }
    }
  }

  return list;
}

export interface PdfSelectableTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  fontSize: number;
}

export interface PdfJpegPageInput {
  jpegBytes: Uint8Array;
  pixelWidth: number;
  pixelHeight: number;
  ptWidth: number;
  ptHeight: number;
  textItems?: PdfSelectableTextItem[];
}

/**
 * Codifica una cadena Unicode al formato literal de PDF en WinAnsiEncoding (CP1252 / Latin-1)
 * para que todo el texto (incluyendo tildes, eñes, símbolos de moneda, etc.) sea 100% seleccionable y copiable.
 */
export function encodeWinAnsiPdfString(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    let code = input.charCodeAt(i);
    // Reemplazos comunes de tipografía Unicode a CP1252 / ASCII
    if (code === 0x2013 || code === 0x2014 || code === 0x2212) code = 0x2d; // guiones
    else if (code === 0x2018 || code === 0x2019) code = 0x27; // comillas simples
    else if (code === 0x201c || code === 0x201d) code = 0x22; // comillas dobles
    else if (code === 0x2022) code = 0xb7; // viñeta
    else if (code === 0x20ac) code = 0x80; // euro

    if (code === 0x28) {
      out += "\\(";
    } else if (code === 0x29) {
      out += "\\)";
    } else if (code === 0x5c) {
      out += "\\\\";
    } else if (code >= 0x20 && code <= 0x7e) {
      out += String.fromCharCode(code);
    } else if (code >= 0xa0 && code <= 0xff) {
      out += "\\" + code.toString(8).padStart(3, "0");
    } else if (code === 0x09 || code === 0x0a || code === 0x0d) {
      out += " ";
    } else if (code > 0xff) {
      out += "?";
    }
  }
  return out;
}

/**
 * Construye un archivo binario PDF 1.4 estándar, multipágina, 100% SIN CONTRASEÑA
 * y CON CAPA DE TEXTO DIGITAL SELECCIONABLE Y COPIABLE (Ctrl+C) sobre la representación visual exacta.
 */
export function buildUnencryptedPdfFromJpegs(pages: PdfJpegPageInput[]): Uint8Array {
  if (pages.length === 0) {
    throw new Error("No hay páginas para generar el PDF desbloqueado.");
  }

  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;

  const writeStr = (str: string) => {
    const bytes = encoder.encode(str);
    chunks.push(bytes);
    offset += bytes.byteLength;
  };

  const writeBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    offset += bytes.byteLength;
  };

  // Objetos del PDF:
  // 1: Catalog
  // 2: Pages
  // 3: Font (Helvetica WinAnsiEncoding para capa de texto seleccionable)
  // Por cada página i (0..N-1):
  //   pageObjId = 4 + i * 3
  //   contentObjId = 5 + i * 3
  //   imgObjId = 6 + i * 3
  const totalObjects = 3 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);

  // Cabecera PDF 1.4 con comentario binario estándar
  writeStr("%PDF-1.4\n%\xFF\xFF\xFF\xFF\n");

  // Objeto 1: Catalog
  offsets[1] = offset;
  writeStr("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");

  // Objeto 2: Pages
  const kidsRef = pages.map((_, i) => `${4 + i * 3} 0 R`).join(" ");
  offsets[2] = offset;
  writeStr(`2 0 obj\n<< /Type /Pages /Kids [ ${kidsRef} ] /Count ${pages.length} >>\nendobj\n`);

  // Objeto 3: Fuente estándar Type1 Helvetica con WinAnsiEncoding (permite seleccionar y copiar todo el texto)
  offsets[3] = offset;
  writeStr(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
  );

  // Objetos por cada página
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pageObjId = 4 + i * 3;
    const contentObjId = 5 + i * 3;
    const imgObjId = 6 + i * 3;

    const ptW = Number(Math.max(72, p.ptWidth || 612).toFixed(2));
    const ptH = Number(Math.max(72, p.ptHeight || 792).toFixed(2));
    const pxW = Math.max(1, Math.round(p.pixelWidth));
    const pxH = Math.max(1, Math.round(p.pixelHeight));

    // Page Object (incluye tanto el XObject de imagen como la fuente /F1 para selección de texto)
    offsets[pageObjId] = offset;
    writeStr(
      `${pageObjId} 0 obj\n` +
        `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 ${ptW} ${ptH} ] ` +
        `/Resources << /Font << /F1 3 0 R >> /XObject << /Im0 ${imgObjId} 0 R >> >> ` +
        `/Contents ${contentObjId} 0 R >>\n` +
        `endobj\n`,
    );

    // Content Stream Object:
    // 1) Dibuja la factura de alta resolución (/Im0 Do)
    // 2) Superpone la capa de texto digital original en modo 3 Tr (invisible pero 100% seleccionable y copiable con el mouse)
    let contentStream = `q\n${ptW} 0 0 ${ptH} 0 0 cm\n/Im0 Do\nQ\n`;
    if (p.textItems && p.textItems.length > 0) {
      contentStream += "BT\n3 Tr\n";
      for (const item of p.textItems) {
        const cleanStr = (item.str || "").trim();
        if (!cleanStr) continue;
        const encoded = encodeWinAnsiPdfString(item.str);
        if (!encoded) continue;

        const fontSize = Math.max(4, Math.min(72, Number((item.fontSize || 9).toFixed(2))));
        const x = Number(Math.max(0, Math.min(ptW, item.x || 0)).toFixed(2));
        const y = Number(Math.max(0, Math.min(ptH, item.y || 0)).toFixed(2));

        // Ajustar escala horizontal (Tz) para que el ancho de selección con el cursor coincida con el texto visual
        const estimatedWidth = Math.max(1, item.str.length * fontSize * 0.52);
        const tz =
          item.width && item.width > 1
            ? Math.max(40, Math.min(240, Math.round((item.width / estimatedWidth) * 100)))
            : 100;

        contentStream += `${tz} Tz\n/F1 ${fontSize} Tf\n1 0 0 1 ${x} ${y} Tm\n(${encoded}) Tj\n`;
      }
      contentStream += "ET\n";
    }

    const contentBytes = encoder.encode(contentStream);
    offsets[contentObjId] = offset;
    writeStr(`${contentObjId} 0 obj\n<< /Length ${contentBytes.byteLength} >>\nstream\n`);
    writeBytes(contentBytes);
    writeStr("\nendstream\nendobj\n");

    // Image XObject (DCTDecode = raw JPEG bytes)
    offsets[imgObjId] = offset;
    writeStr(
      `${imgObjId} 0 obj\n` +
        `<< /Type /XObject /Subtype /Image /Width ${pxW} /Height ${pxH} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode ` +
        `/Length ${p.jpegBytes.byteLength} >>\nstream\n`,
    );
    writeBytes(p.jpegBytes);
    writeStr("\nendstream\nendobj\n");
  }

  // Tabla XREF
  const xrefOffset = offset;
  writeStr(`xref\n0 ${totalObjects + 1}\n`);
  writeStr("0000000000 65535 f \n");
  for (let objId = 1; objId <= totalObjects; objId++) {
    const padded = String(offsets[objId]).padStart(10, "0");
    writeStr(`${padded} 00000 n \n`);
  }

  // Trailer
  writeStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  );

  // Concatenar todos los fragmentos en un único Uint8Array
  const result = new Uint8Array(offset);
  let pos = 0;
  for (const chunk of chunks) {
    result.set(chunk, pos);
    pos += chunk.byteLength;
  }
  return result;
}

/**
 * Agrupa los fragmentos de texto de una página PDF en líneas legibles de arriba hacia abajo
 * y de izquierda a derecha, para que el usuario pueda copiar descripciones, ítems y valores con 1 clic.
 */
export function groupTextItemsIntoLines(items: PdfSelectableTextItem[]): string[] {
  if (!items || items.length === 0) return [];
  const valid = items.filter((it) => it.str && it.str.trim().length > 0);
  if (valid.length === 0) return [];

  // En coordenadas PDF, Y crece de abajo hacia arriba; ordenamos de mayor Y (arriba) a menor Y (abajo)
  const sorted = [...valid].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.5) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: Array<{ y: number; parts: Array<{ x: number; str: string }> }> = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= 3.5) {
      last.parts.push({ x: item.x, str: item.str.trim() });
    } else {
      lines.push({ y: item.y, parts: [{ x: item.x, str: item.str.trim() }] });
    }
  }

  return lines
    .map((line) =>
      line.parts
        .sort((a, b) => a.x - b.x)
        .map((p) => p.str)
        .join("   ")
        .trim(),
    )
    .filter((l) => l.length > 0);
}

/**
 * Convierte un Data URL base64 (ej. "data:image/jpeg;base64,...") en un Uint8Array
 */
function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(",");
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Descomprime archivos .pdf contenidos dentro de un archivo .zip descargado de la DIAN
 */
export async function extractPdfsFromZipBuffer(
  zipBuffer: ArrayBuffer | Uint8Array,
): Promise<Array<{ fileName: string; pdfBytes: Uint8Array }>> {
  const bytes =
    zipBuffer instanceof Uint8Array
      ? new Uint8Array(zipBuffer.buffer, zipBuffer.byteOffset, zipBuffer.byteLength)
      : new Uint8Array(zipBuffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder("utf-8");
  const extracted: Array<{ fileName: string; pdfBytes: Uint8Array }> = [];

  // Buscar el End of Central Directory (EOCD) signature 0x06054b50 desde el final
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= Math.max(0, bytes.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }

  if (eocdOffset === -1) {
    throw new Error("El archivo ZIP no tiene un formato válido.");
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  let ptr = cdOffset;
  for (let idx = 0; idx < totalEntries; idx++) {
    if (ptr + 46 > bytes.byteLength || view.getUint32(ptr, true) !== 0x02014b50) {
      break;
    }
    const compressionMethod = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const fileNameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const fileName = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + fileNameLen));
    ptr += 46 + fileNameLen + extraLen + commentLen;

    if (!fileName.toLowerCase().endsWith(".pdf")) continue;

    if (
      localHeaderOffset + 30 > bytes.byteLength ||
      view.getUint32(localHeaderOffset, true) !== 0x04034b50
    ) {
      continue;
    }

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressedSlice = bytes.subarray(dataStart, dataStart + compressedSize);

    if (compressionMethod === 0) {
      extracted.push({
        fileName: fileName.split("/").pop() || fileName,
        pdfBytes: compressedSlice.slice(),
      });
    } else if (compressionMethod === 8 && typeof DecompressionStream !== "undefined") {
      const ds = new DecompressionStream("deflate-raw");
      const writer = ds.writable.getWriter();
      writer.write(compressedSlice.slice());
      writer.close();
      const decompressedBuffer = await new Response(ds.readable).arrayBuffer();
      extracted.push({
        fileName: fileName.split("/").pop() || fileName,
        pdfBytes: new Uint8Array(decompressedBuffer),
      });
    }
  }

  return extracted;
}

export interface UnlockedDianPdfResult {
  fileName: string;
  unlockedFileName: string;
  unlockedPdfBytes: Uint8Array;
  wasEncrypted: boolean;
  matchedPassword: string | null;
  matchedSourceLabel: string | null;
  pageCount: number;
  previewDataUrls: string[];
  extractedText: string;
  extractedLines: string[];
}

export interface InvoiceNamingRowHint {
  numero: string;
  prefijo?: string;
  folio?: string;
  cufe?: string;
  nitContraparte?: string;
  nombreContraparte?: string;
}

/**
 * Verifica con el motor real de renderizado (pdfjs) que un PDF desbloqueado:
 * 1) Abra sin pedir contraseña,
 * 2) Contenga operadores reales de dibujo/texto/imagen en sus páginas, y
 * 3) En navegador, al renderizarse sobre un canvas produzca píxeles visibles no blancos (evitando 100% páginas en blanco).
 */
async function verifyUnlockedPdfRendersContent(pdfBytes: Uint8Array): Promise<{
  valid: boolean;
  pageCount: number;
  extractedText: string;
}> {
  let doc: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  try {
    doc = await getDocumentProxy(pdfBytes.slice(), {
      useSystemFonts: true,
      isOffscreenCanvasSupported: false,
    } as any);

    const pageCount = doc.numPages;
    if (!pageCount || pageCount < 1) {
      return { valid: false, pageCount: 0, extractedText: "" };
    }

    const pagesToCheck = Math.min(pageCount, 2);
    let anyVisiblePage = false;
    const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

    for (let p = 1; p <= pagesToCheck; p++) {
      const page = await doc.getPage(p);
      const opList = await page.getOperatorList();
      if (!opList || !Array.isArray(opList.fnArray) || opList.fnArray.length === 0) {
        continue;
      }

      if (isBrowser) {
        const vp = page.getViewport({ scale: 0.6 });
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(vp.width));
        canvas.height = Math.max(1, Math.ceil(vp.height));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (ctx) {
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({
            canvas,
            canvasContext: ctx as any,
            viewport: vp,
          } as any).promise;

          const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
          let nonWhitePixels = 0;
          for (let i = 0; i < imgData.length; i += 16) {
            if (imgData[i] < 248 || imgData[i + 1] < 248 || imgData[i + 2] < 248) {
              nonWhitePixels++;
              if (nonWhitePixels >= 12) break;
            }
          }
          if (nonWhitePixels >= 12) {
            anyVisiblePage = true;
            break;
          }
        } else {
          anyVisiblePage = true;
        }
      } else {
        anyVisiblePage = true;
      }
    }

    if (!anyVisiblePage) {
      return { valid: false, pageCount, extractedText: "" };
    }

    let extractedText = "";
    try {
      const txtRes = await extractText(doc, { mergePages: true });
      extractedText = typeof txtRes.text === "string" ? txtRes.text : "";
    } catch {
      extractedText = "";
    }

    return { valid: true, pageCount, extractedText };
  } catch {
    return { valid: false, pageCount: 0, extractedText: "" };
  } finally {
    if (doc) {
      try {
        await doc.loadingTask?.destroy();
      } catch {}
    }
  }
}

/**
 * Desencripta un PDF de la DIAN combinando desencriptación vectorial nativa (ISO 32000-1/2)
 * con verificación visual anti-páginas-en-blanco y respaldo automático de reconstrucción en alta resolución.
 */
export async function unlockDianPdfFastNative(options: {
  pdfBuffer: ArrayBuffer | Uint8Array;
  originalFileName: string;
  companyNit?: string;
  preferredRow?: InvoiceNamingRowHint | null;
  allRows?: InvoiceNamingRowHint[];
  candidates: PasswordCandidate[];
  includeSinClaveSuffix?: boolean;
}): Promise<{ item: UnlockedDianPdfResult; matchedCufe?: string }> {
  const rawBytes =
    options.pdfBuffer instanceof Uint8Array
      ? new Uint8Array(
          options.pdfBuffer.buffer,
          options.pdfBuffer.byteOffset,
          options.pdfBuffer.byteLength,
        )
      : new Uint8Array(options.pdfBuffer);

  const lowerFileName = (options.originalFileName || "").toLowerCase().replace(/\s+/g, "");
  const allRows = options.allRows || [];

  // 1. Identificar fila exacta si el nombre del archivo contiene el CUFE (comportamiento nativo DIAN: {CUFE}.pdf)
  let matchedRow: InvoiceNamingRowHint | undefined = allRows.find((r) => {
    const cufe = (r.cufe || "").trim().toLowerCase();
    return cufe.length >= 24 && lowerFileName.includes(cufe.slice(0, 32));
  });

  // 2. Priorizar NIT Receptor sin DV y NIT Emisor sin DV de la fila identificada
  const prioritizedMap = new Map<string, string>();
  const addNitPriority = (nitRaw: string | undefined, label: string) => {
    for (const v of extractNitPasswordVariants(nitRaw)) {
      if (!prioritizedMap.has(v)) prioritizedMap.set(v, label);
    }
  };

  addNitPriority(options.companyNit, "NIT Receptor (Empresa)");
  if (matchedRow?.nitContraparte) {
    addNitPriority(matchedRow.nitContraparte, "NIT Emisor / Contraparte");
  }
  if (options.preferredRow?.nitContraparte) {
    addNitPriority(options.preferredRow.nitContraparte, "NIT Factura Seleccionada");
  }
  for (const c of options.candidates) {
    if (c.password && !prioritizedMap.has(c.password)) {
      prioritizedMap.set(c.password, c.sourceLabel);
    }
  }

  const pwdList = [...prioritizedMap.keys()];

  try {
    const nativeRes = await decryptPdfNativeBytes(rawBytes, pwdList);
    if (nativeRes.unlocked && nativeRes.pdfBytes.byteLength > 64) {
      // Verificación visual y de operadores obligatoria para garantizar CERO páginas en blanco
      const renderCheck = await verifyUnlockedPdfRendersContent(nativeRes.pdfBytes);
      if (renderCheck.valid) {
        const extractedText = renderCheck.extractedText || matchedRow?.cufe || "";

        if (!matchedRow && allRows.length > 0 && extractedText) {
          const compactTxt = extractedText.toLowerCase().replace(/\s+/g, "");
          matchedRow = allRows.find((r) => {
            const cufe = (r.cufe || "").trim().toLowerCase();
            return cufe.length >= 24 && compactTxt.includes(cufe.slice(0, 32));
          });
        }

        const targetRow = matchedRow || options.preferredRow || undefined;
        const baseDoc = targetRow
          ? formatInvoicePrefixAndNumber(targetRow.prefijo, targetRow.folio, targetRow.numero)
          : inferInvoiceDocFileName({
              originalFileName: options.originalFileName,
              extractedText,
              matchedPassword: nativeRes.passwordUsed,
              allRows,
              includeSinClaveSuffix: false,
            }).replace(/\.pdf$/i, "");

        const cleanSupplier = (targetRow?.nombreContraparte || "")
          .replace(/[^A-Za-z0-9]+/g, "_")
          .replace(/^_+|_+$/g, "")
          .slice(0, 20);

        const finalBase = `${baseDoc}${cleanSupplier ? `_${cleanSupplier}` : ""}`.replace(
          /_SIN_CLAVE$/i,
          "",
        );
        const unlockedFileName =
          options.includeSinClaveSuffix !== false ? `${finalBase}_SIN_CLAVE.pdf` : `${finalBase}.pdf`;

        return {
          matchedCufe: matchedRow?.cufe || options.preferredRow?.cufe,
          item: {
            fileName: options.originalFileName,
            unlockedFileName,
            unlockedPdfBytes: nativeRes.pdfBytes,
            wasEncrypted: nativeRes.wasEncrypted,
            matchedPassword: nativeRes.passwordUsed || null,
            matchedSourceLabel: nativeRes.passwordUsed
              ? prioritizedMap.get(nativeRes.passwordUsed) || "NIT sin DV"
              : null,
            pageCount: renderCheck.pageCount || 1,
            previewDataUrls: [],
            extractedText,
            extractedLines: [],
          },
        };
      }
    }
  } catch {
    // Respaldo inmediato a reconstrucción híbrida de alta resolución con pdfjs
  }

  const fallbackCandidates: PasswordCandidate[] = [...prioritizedMap.entries()].map(
    ([password, sourceLabel]) => ({ password, sourceLabel }),
  );
  const fallbackItem = await unlockDianPdfBuffer(
    rawBytes,
    options.originalFileName,
    fallbackCandidates,
    {
      preferredDocNumero: (matchedRow || options.preferredRow)?.numero,
      allRows,
      includeSinClaveSuffix: options.includeSinClaveSuffix !== false,
      skipNativeAttempt: true,
    },
  );
  return {
    item: fallbackItem,
    matchedCufe: matchedRow?.cufe || options.preferredRow?.cufe,
  };
}

/**
 * Formatea limpiamente el Prefijo y Número de una factura (ej. Serie="FE", Folio="29159" -> "FE-29159")
 */
export function formatInvoicePrefixAndNumber(
  rawSerie?: string,
  rawFolio?: string,
  fallbackDoc?: string,
): string {
  const cleanSerie = String(rawSerie || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "");
  const cleanFolio = String(rawFolio || "")
    .trim()
    .replace(/[^A-Za-z0-9_-]/g, "");
  const serie = /^(folio|fecha|emisi|total|nit|cufe)$/i.test(cleanSerie) ? "" : cleanSerie;
  const folio = /^(serie|fecha|emisi|total|nit|cufe)$/i.test(cleanFolio) ? "" : cleanFolio;

  if (serie && folio) {
    const upperS = serie.toUpperCase();
    const upperF = folio.toUpperCase();
    if (upperF === upperS || upperF.startsWith(upperS + "-")) {
      return folio;
    }
    if (upperF.startsWith(upperS)) {
      const rest = folio.slice(serie.length).replace(/^[-_]+/, "");
      return rest ? `${serie}-${rest}` : folio;
    }
    return `${serie.replace(/-+$/, "")}-${folio.replace(/^-+/, "")}`;
  }
  if (folio) return folio;
  if (serie) return serie;

  const cleanFallback = String(fallbackDoc || "")
    .trim()
    .replace(/\.pdf$/i, "")
    .replace(/_SIN_CLAVE$/i, "")
    .replace(/[^A-Za-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleanFallback || "Factura_DIAN";
}

/**
 * Infiere el nombre de archivo ideal con Prefijo y Número de Factura (ej. "FE-29159.pdf")
 * cruzando el CUFE o NIT/Folio contra las filas de la conciliación, leyendo Serie/Folio del texto
 * del PDF o usando la factura seleccionada.
 */
export function inferInvoiceDocFileName(options: {
  originalFileName: string;
  extractedText?: string;
  matchedPassword?: string | null;
  preferredDocNumero?: string;
  allRows?: InvoiceNamingRowHint[];
  includeSinClaveSuffix?: boolean;
}): string {
  const text = options.extractedText || "";
  const origName = options.originalFileName || "";
  const compactHaystack = `${text} ${origName}`.toLowerCase().replace(/\s+/g, "");

  const applySuffix = (base: string): string => {
    const clean = base
      .trim()
      .replace(/\.pdf$/i, "")
      .replace(/_SIN_CLAVE$/i, "");
    const safe = clean || "Factura_DIAN";
    return options.includeSinClaveSuffix ? `${safe}_SIN_CLAVE.pdf` : `${safe}.pdf`;
  };

  // 1. Cruzar por CUFE exacto (o primeros 32 caracteres del CUFE) en el texto del PDF o nombre original
  if (options.allRows && options.allRows.length > 0 && compactHaystack.length > 20) {
    for (const row of options.allRows) {
      const cufe = (row.cufe || "").trim().toLowerCase();
      if (cufe.length >= 24 && compactHaystack.includes(cufe.slice(0, 32))) {
        return applySuffix(formatInvoicePrefixAndNumber(row.prefijo, row.folio, row.numero));
      }
    }

    // 2. Cruzar por NIT del emisor + Número/Folio en el texto extraído
    const upperText = `${text} ${origName}`.toUpperCase();
    for (const row of options.allRows) {
      const rowNit = getNitSinDv(row.nitContraparte || "");
      const nitMatches =
        rowNit &&
        (rowNit === options.matchedPassword ||
          compactHaystack.includes(rowNit));
      if (!nitMatches) continue;

      const formattedNum = formatInvoicePrefixAndNumber(
        row.prefijo,
        row.folio,
        row.numero,
      ).toUpperCase();
      const rawFolio = (row.folio || "").trim().toUpperCase();
      if (
        (formattedNum.length >= 3 && upperText.includes(formattedNum)) ||
        (rawFolio.length >= 3 && upperText.includes(rawFolio))
      ) {
        return applySuffix(formatInvoicePrefixAndNumber(row.prefijo, row.folio, row.numero));
      }
    }
  }

  // 3. Extraer Serie / Prefijo y Folio / Número directamente del texto del PDF de la DIAN
  if (text) {
    const serieMatch =
      text.match(/(?:Serie|Prefijo)[ \t]*:[ \t]*([^\r\n]+)/i) ||
      text.match(/Prefijo[ \t]+([A-Za-z0-9]{1,6})\b/i);
    const folioMatch =
      text.match(/(?:Folio|Consecutivo)[ \t]*:[ \t]*([^\r\n]+)/i) ||
      text.match(/Factura\s+Electr[óo]nica(?:\s+de\s+Venta)?[\s\S]{0,60}?(?:No\.?|N[°º]|N[úu]mero)[ \t]*:?[ \t]*([A-Za-z0-9-]{2,20})/i);

    const rawSerie = serieMatch ? serieMatch[1].trim().split(/\s+/)[0] : "";
    const rawFolio = folioMatch ? folioMatch[1].trim().split(/\s+/)[0] : "";
    if (rawSerie || rawFolio) {
      const combined = formatInvoicePrefixAndNumber(rawSerie, rawFolio, "");
      if (combined && combined !== "Factura_DIAN") {
        return applySuffix(combined);
      }
    }
  }

  // 4. Usar el número de factura preferido (ej. la fila activa en el modal: "FE-29159")
  if (options.preferredDocNumero && options.preferredDocNumero.trim()) {
    return applySuffix(formatInvoicePrefixAndNumber("", "", options.preferredDocNumero));
  }

  // 5. Respaldo al nombre original limpio
  return applySuffix(formatInvoicePrefixAndNumber("", "", origName));
}

/**
 * Desbloquea un archivo PDF de factura electrónica de la DIAN probando automáticamente
 * el NIT del Receptor sin DV, el NIT del Emisor sin DV y los NIT de la sesión.
 * Devuelve un nuevo archivo PDF 100% libre de contraseña Y CON CAPA DE TEXTO SELECCIONABLE (Ctrl+C),
 * nombrado con el Prefijo y Número de la factura (ej. FE-29159.pdf).
 */
export async function unlockDianPdfBuffer(
  pdfBuffer: ArrayBuffer | Uint8Array,
  originalFileName: string,
  candidates: PasswordCandidate[],
  namingOptions?: {
    preferredDocNumero?: string;
    allRows?: InvoiceNamingRowHint[];
    includeSinClaveSuffix?: boolean;
    skipNativeAttempt?: boolean;
  },
): Promise<UnlockedDianPdfResult> {
  const rawBytes =
    pdfBuffer instanceof Uint8Array
      ? new Uint8Array(pdfBuffer.buffer, pdfBuffer.byteOffset, pdfBuffer.byteLength)
      : new Uint8Array(pdfBuffer);

  const pdfjsBaseOpts = {
    useSystemFonts: true,
    disableFontFace: false,
    isOffscreenCanvasSupported: false,
  };

  let doc: Awaited<ReturnType<typeof getDocumentProxy>> | null = null;
  let wasEncrypted = false;
  let matchedPassword: string | null = null;
  let matchedSourceLabel: string | null = null;

  // 1. Intentar abrir sin contraseña primero (por si el PDF ya viene libre)
  try {
    doc = await getDocumentProxy(rawBytes.slice(), pdfjsBaseOpts as any);
    wasEncrypted = false;
  } catch (err: any) {
    const errName = String(err?.name || "");
    const errMsg = String(err?.message || "").toLowerCase();
    const isPasswordError =
      errName === "PasswordException" ||
      errMsg.includes("password") ||
      errMsg.includes("contraseña") ||
      errMsg.includes("encrypted");

    if (!isPasswordError) {
      throw new Error(
        `No se pudo leer el archivo PDF (${originalFileName}): ${err?.message || "Formato inválido"}`,
      );
    }
    wasEncrypted = true;
  }

  // 2. Si tiene contraseña, probar cada NIT candidato automáticamente
  if (wasEncrypted) {
    for (const candidate of candidates) {
      try {
        doc = await getDocumentProxy(rawBytes.slice(), {
          ...pdfjsBaseOpts,
          password: candidate.password,
        } as any);
        matchedPassword = candidate.password;
        matchedSourceLabel = candidate.sourceLabel;
        break;
      } catch {
        // Siguiente NIT candidato
      }
    }

    if (!doc) {
      const triedSample = candidates
        .slice(0, 4)
        .map((c) => c.password)
        .join(", ");
      throw new Error(
        `El PDF está protegido con contraseña y ninguno de los NIT sin DV probados (${triedSample || "ninguno"}) coincidió. Ingresa el NIT del emisor o receptor manualmente arriba.`,
      );
    }
  }

  if (!doc) {
    throw new Error("No fue posible inicializar el documento PDF.");
  }

  try {
    const pageCount = doc.numPages;
    const allExtractedLines: string[] = [];
    const previewDataUrls: string[] = [];
    const jpegPages: PdfJpegPageInput[] = [];
    const isBrowser = typeof window !== "undefined" && typeof document !== "undefined";

    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
      const page = await doc.getPage(pageNum);
      const viewport1x = page.getViewport({ scale: 1.0 });

      const pageTextItems: PdfSelectableTextItem[] = [];
      try {
        const textContent = await page.getTextContent();
        for (const rawItem of textContent.items as any[]) {
          if (!rawItem || typeof rawItem.str !== "string" || !rawItem.str.trim()) continue;
          const tr = Array.isArray(rawItem.transform) ? rawItem.transform : [1, 0, 0, 10, 0, 0];
          const fontSize = Math.max(
            4,
            Math.hypot(Number(tr[2]) || 0, Number(tr[3]) || 0) || Number(rawItem.height) || 9,
          );
          pageTextItems.push({
            str: rawItem.str,
            x: Number(tr[4]) || 0,
            y: Number(tr[5]) || 0,
            width: Number(rawItem.width) || 0,
            fontSize,
          });
        }
      } catch {
        // continuar si alguna página no tiene capa de texto
      }

      const pageLines = groupTextItemsIntoLines(pageTextItems);
      allExtractedLines.push(...pageLines);

      if (isBrowser) {
        // Escala 2.25 (~162 DPI) para máxima nitidez en Adobe Acrobat, textos pequeños y códigos QR
        const scale = 2.25;
        const viewport = page.getViewport({ scale });

        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.ceil(viewport.width));
        canvas.height = Math.max(1, Math.ceil(viewport.height));
        const ctx = canvas.getContext("2d", { willReadFrequently: true });
        if (!ctx) {
          throw new Error("No se pudo crear el contexto gráfico para reconstruir el PDF.");
        }

        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        await page.render({
          canvas,
          canvasContext: ctx as any,
          viewport,
        } as any).promise;

        const jpegDataUrl = canvas.toDataURL("image/jpeg", 0.94);
        previewDataUrls.push(jpegDataUrl);
        jpegPages.push({
          jpegBytes: dataUrlToUint8Array(jpegDataUrl),
          pixelWidth: canvas.width,
          pixelHeight: canvas.height,
          ptWidth: viewport1x.width,
          ptHeight: viewport1x.height,
          textItems: pageTextItems,
        });
      }
    }

    let extractedText = allExtractedLines.join("\n");
    if (!extractedText.trim()) {
      try {
        const textRes = await extractText(doc, { mergePages: true });
        extractedText = typeof textRes.text === "string" ? textRes.text : "";
      } catch {
        extractedText = "";
      }
    }

    // 1. Intentar desencriptación vectorial nativa SOLO si pasa la verificación visual de contenido no blanco
    let unlockedPdfBytes: Uint8Array | null = null;
    if (!wasEncrypted) {
      unlockedPdfBytes = rawBytes.slice();
    } else if (!namingOptions?.skipNativeAttempt) {
      try {
        const pwdList = matchedPassword
          ? [matchedPassword, ...candidates.map((c) => c.password)]
          : candidates.map((c) => c.password);
        const nativeRes = await decryptPdfNativeBytes(rawBytes, pwdList);
        if (nativeRes.unlocked && nativeRes.pdfBytes.byteLength > 64) {
          const check = await verifyUnlockedPdfRendersContent(nativeRes.pdfBytes);
          if (check.valid) {
            unlockedPdfBytes = nativeRes.pdfBytes;
          }
        }
      } catch {
        // Respaldo inmediato a reconstrucción híbrida de alta nitidez
      }
    }

    if (!unlockedPdfBytes) {
      unlockedPdfBytes =
        jpegPages.length > 0 ? buildUnencryptedPdfFromJpegs(jpegPages) : rawBytes.slice();
    }

    const unlockedFileName = inferInvoiceDocFileName({
      originalFileName,
      extractedText,
      matchedPassword,
      preferredDocNumero: namingOptions?.preferredDocNumero,
      allRows: namingOptions?.allRows,
      includeSinClaveSuffix: namingOptions?.includeSinClaveSuffix,
    });

    return {
      fileName: originalFileName,
      unlockedFileName,
      unlockedPdfBytes,
      wasEncrypted,
      matchedPassword,
      matchedSourceLabel,
      pageCount,
      previewDataUrls,
      extractedText,
      extractedLines: allExtractedLines,
    };
  } finally {
    try {
      await doc.loadingTask?.destroy();
    } catch {
      // Ignorar al liberar memoria
    }
  }
}

/**
 * Descarga en el navegador un archivo PDF desbloqueado
 */
export function downloadUnlockedPdf(item: UnlockedDianPdfResult, customName?: string): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const safeBytes = new Uint8Array(item.unlockedPdfBytes);
  const blob = new Blob([safeBytes], {
    type: "application/pdf",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = customName || item.unlockedFileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Permite al usuario elegir en qué carpeta y con qué nombre guardar el PDF desbloqueado
 * usando el selector nativo de archivos del sistema operativo (showSaveFilePicker).
 */
export async function saveUnlockedPdfWithPicker(
  item: UnlockedDianPdfResult,
  customName?: string,
): Promise<string | null> {
  if (typeof window === "undefined") return null;
  const suggestedName = (customName || item.unlockedFileName).endsWith(".pdf")
    ? customName || item.unlockedFileName
    : `${customName || item.unlockedFileName}.pdf`;

  const win = window as any;
  if (typeof win.showSaveFilePicker === "function") {
    try {
      const handle = await win.showSaveFilePicker({
        suggestedName,
        types: [
          {
            description: "Documento PDF desbloqueado",
            accept: { "application/pdf": [".pdf"] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(item.unlockedPdfBytes);
      await writable.close();
      return handle.name || suggestedName;
    } catch (err: any) {
      if (err?.name === "AbortError") return null;
    }
  }

  downloadUnlockedPdf(item, suggestedName);
  return suggestedName;
}

/**
 * Calcula el CRC32 estándar para construir un archivo .ZIP válido en memoria
 */
function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Construye un archivo .ZIP con la versión más reciente de la extensión de Chrome / Edge
 * (manifest.json + background.js + content.js + instrucciones)
 */
export function buildDianExtensionZipBytes(): Uint8Array {
  const encoder = new TextEncoder();

  const readmeTxt = `COMO INSTALAR O ACTUALIZAR LA EXTENSION DE AUTOLLENADO Y DESBLOQUEO DIAN v${EXTENSION_VERSION} EN CHROME O EDGE:
1. Descomprime este archivo ZIP en una carpeta (o selecciona directamente la carpeta "extension-dian-autofill" dentro de C:\\Apps\\CONCILIACION DIAN\\extension-dian-autofill).
2. En Google Chrome abre: chrome://extensions  (o en Microsoft Edge abre: edge://extensions).
3. Activa el interruptor "Modo de desarrollador" (arriba a la derecha).
4. Si ya tenías una versión anterior instalada, haz clic en el ícono de Recargar (🔄) o elimínala con "Quitar" y haz clic en "Cargar descomprimida" (Load unpacked) seleccionando la carpeta (debe decir versión ${EXTENSION_VERSION}).
5. ¡Listo! En la pantalla 1 autollena CUFE y NIT sin DV, y en la pantalla 2 descarga automáticamente el PDF YA DESBLOQUEADO nombrado con el Prefijo y Número de Factura (ej. FE-29159.pdf) conservando el 100% de su texto seleccionable.\n`;

  const files = [
    { name: "manifest.json", data: encoder.encode(EXTENSION_MANIFEST_JSON) },
    { name: "background.js", data: encoder.encode(EXTENSION_BACKGROUND_JS) },
    { name: "page-hook.js", data: encoder.encode(EXTENSION_PAGE_HOOK_JS) },
    { name: "content.js", data: encoder.encode(EXTENSION_CONTENT_JS) },
    { name: "app-bridge.js", data: encoder.encode(EXTENSION_APP_BRIDGE_JS) },
    { name: "INSTRUCCIONES_INSTALACION.txt", data: encoder.encode(readmeTxt) },
  ];

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = encoder.encode(f.name);
    const crc = crc32(f.data);
    const size = f.data.byteLength;

    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, f.data);
    centralParts.push(centralHeader);
    offset += localHeader.byteLength + size;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const c of centralParts) cdSize += c.byteLength;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + cdSize + 22;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  out.set(eocd, pos);
  return out;
}

/**
 * Descarga en el navegador el archivo .ZIP siempre con la versión más actual de la extensión de Chrome / Edge
 */
export function downloadDianAutofillExtensionZip(): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  const zipBytes = buildDianExtensionZipBytes();
  const blob = new Blob([zipBytes.buffer as ArrayBuffer], {
    type: "application/zip",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `extension-dian-autofill-v${EXTENSION_VERSION}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

/**
 * Empaqueta múltiples PDFs ya desbloqueados en un único archivo .ZIP listo para descargar
 */
export function buildUnlockedPdfsBundleZip(
  items: Array<{ unlockedFileName: string; unlockedPdfBytes: Uint8Array }>,
): Uint8Array {
  const encoder = new TextEncoder();
  const usedNames = new Set<string>();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    let safeName = (it.unlockedFileName || `Factura_${i + 1}_SIN_CLAVE.pdf`)
      .replace(/[<>:"/\\|?*]+/g, "-")
      .trim();
    if (!safeName.toLowerCase().endsWith(".pdf")) safeName += ".pdf";
    if (usedNames.has(safeName.toLowerCase())) {
      safeName = safeName.replace(/\.pdf$/i, `_${i + 1}.pdf`);
    }
    usedNames.add(safeName.toLowerCase());

    const nameBytes = encoder.encode(safeName);
    const data = it.unlockedPdfBytes;
    const crc = crc32(data);
    const size = data.byteLength;

    const localHeader = new Uint8Array(30 + nameBytes.byteLength);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.byteLength, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.byteLength);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.byteLength, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.byteLength + size;
  }

  const cdStart = offset;
  let cdSize = 0;
  for (const c of centralParts) cdSize += c.byteLength;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, items.length, true);
  ev.setUint16(10, items.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, cdStart, true);

  const out = new Uint8Array(offset + cdSize + 22);
  let pos = 0;
  for (const p of localParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  for (const p of centralParts) {
    out.set(p, pos);
    pos += p.byteLength;
  }
  out.set(eocd, pos);
  return out;
}

export function downloadUnlockedPdfsBundleZip(
  items: Array<{ unlockedFileName: string; unlockedPdfBytes: Uint8Array }>,
  zipFileName = "Facturas_DIAN_Sin_Clave.zip",
): void {
  if (typeof window === "undefined" || items.length === 0) return;
  const zipBytes = buildUnlockedPdfsBundleZip(items);
  const blob = new Blob([zipBytes.buffer as ArrayBuffer], { type: "application/zip" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = zipFileName.toLowerCase().endsWith(".zip") ? zipFileName : `${zipFileName}.zip`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 6000);
}

export function base64ToUint8(base64: string): Uint8Array {
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Solicita al Puente Directo v3.0.0 la descarga + desencriptación instantánea de una factura por CUFE
 * usando la sesión activa de Token DIAN en el navegador del usuario (sin abrir pestañas).
 */
export function requestDirectDianPdfViaBridge(opts: {
  cufe: string;
  nitReceptor?: string;
  nitEmisor?: string;
  docNumero?: string;
  filename?: string;
  timeoutMs?: number;
}): Promise<{
  ok: boolean;
  pdfBytes?: Uint8Array;
  filename?: string;
  unlocked?: boolean;
  wasEncrypted?: boolean;
  passwordUsed?: string;
  needsInteractiveSession?: boolean;
  error?: string;
}> {
  if (typeof window === "undefined") {
    return Promise.resolve({ ok: false, needsInteractiveSession: true });
  }

  return new Promise((resolve) => {
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timeoutMs = opts.timeoutMs ?? 6500;
    let settled = false;

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      window.removeEventListener("message", onMessage);
      resolve({ ok: false, needsInteractiveSession: true, error: "Tiempo de espera agotado" });
    }, timeoutMs);

    function onMessage(ev: MessageEvent) {
      if (
        ev.source !== window ||
        !ev.data ||
        ev.data.source !== "tributoapp-ext-bridge" ||
        ev.data.type !== "DIRECT_FETCH_DIAN_CUFE_RESULT" ||
        ev.data.requestId !== requestId
      ) {
        return;
      }
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener("message", onMessage);

      if (ev.data.ok && ev.data.base64) {
        try {
          const bytes = base64ToUint8(ev.data.base64);
          resolve({
            ok: true,
            pdfBytes: bytes,
            filename: ev.data.filename,
            unlocked: Boolean(ev.data.unlocked),
            wasEncrypted: Boolean(ev.data.wasEncrypted),
            passwordUsed: ev.data.passwordUsed || "",
          });
          return;
        } catch (e: any) {
          resolve({ ok: false, needsInteractiveSession: true, error: e?.message });
          return;
        }
      }

      resolve({
        ok: false,
        needsInteractiveSession: Boolean(ev.data.needsInteractiveSession),
        error: ev.data.error || "",
      });
    }

    window.addEventListener("message", onMessage);
    window.postMessage(
      {
        source: "tributoapp-webapp",
        type: "DIRECT_FETCH_DIAN_CUFE",
        requestId,
        cufe: opts.cufe,
        nitReceptor: opts.nitReceptor || "",
        nitEmisor: opts.nitEmisor || "",
        docNumero: opts.docNumero || "",
        filename: opts.filename || "",
      },
      "*",
    );
  });
}

/**
 * Abre una ventana lateral compacta de la DIAN con CUFE + NIT sin DV pre-cargados y autounlock=1
 * para que al consultar/descargar se desbloquee enseguida y regrese automáticamente a la App.
 */
export function openDianAssistedAutoUnlockWindow(opts: {
  cufe: string;
  nitReceptor?: string;
  nitEmisor?: string;
  docNumero?: string;
}): Window | null {
  if (typeof window === "undefined") return null;
  const baseUrl = buildDianSearchDocumentUrl(
    opts.cufe,
    opts.nitReceptor,
    opts.nitEmisor,
    opts.docNumero,
  );
  const sep = baseUrl.includes("?") ? "&" : "?";
  const targetUrl = `${baseUrl}${sep}autounlock=1`;
  const width = 660;
  const height = 780;
  const left = Math.max(20, (window.screen?.availWidth || 1366) - width - 30);
  const top = 60;
  return window.open(
    targetUrl,
    "tributoapp_dian_live_portal",
    `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`,
  );
}
