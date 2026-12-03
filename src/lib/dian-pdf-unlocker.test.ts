import { describe, it } from "node:test";
import assert from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { createHash } from "node:crypto";
import { getDocumentProxy, extractText } from "unpdf";
import { aesEncryptCBC, decryptPdfNativeBytes, md5, rc4 } from "./pdf-native-decrypt.ts";
import {
  EXTENSION_VERSION,
  getNitSinDv,
  extractNitPasswordVariants,
  buildCandidatePasswordsForDianPdf,
  buildUnencryptedPdfFromJpegs,
  buildDianQrDirectUrl,
  buildDianSearchDocumentUrl,
  buildDianAutofillBookmarklet,
  buildDianExtensionZipBytes,
  buildUnlockedPdfsBundleZip,
  extractPdfsFromZipBuffer,
  formatInvoicePrefixAndNumber,
  inferInvoiceDocFileName,
  groupTextItemsIntoLines,
  unlockDianPdfFastNative,
  inspectPdfOpenPasswordRequirement,
  doesPdfRequireOpenPassword,
  DIAN_SEARCH_DOCUMENT_URL,
} from "./dian-pdf-unlocker.ts";
import {
  EXTENSION_MANIFEST_JSON,
  EXTENSION_BACKGROUND_JS,
  EXTENSION_PAGE_HOOK_JS,
  EXTENSION_CONTENT_JS,
} from "./dian-extension-source.ts";

describe("DIAN CUFE & PDF Unlocker Utilities", () => {
  it("limpia el NIT eliminando puntos, comas y el dígito de verificación (DV)", () => {
    assert.strictEqual(getNitSinDv("901.260.460-1"), "901260460");
    assert.strictEqual(getNitSinDv("802.009.158 - 4"), "802009158");
    assert.strictEqual(getNitSinDv("9012604601"), "901260460");
    assert.strictEqual(getNitSinDv("802009158"), "802009158");
    assert.strictEqual(getNitSinDv("32742699"), "32742699");
  });

  it("genera variantes de contraseña para NIT con y sin DV", () => {
    const variants = extractNitPasswordVariants("901.260.460-1");
    assert.strictEqual(variants[0], "901260460");
    assert.ok(variants.includes("9012604601"));
  });

  it("construye la lista priorizada de contraseñas candidatas (Receptor, Emisor y Conciliación)", () => {
    const candidates = buildCandidatePasswordsForDianPdf({
      companyNit: "901.260.460-1",
      companyNombre: "TECNICOS Y LOGISTICOS DEL CARIBE SAS",
      rowNit: "802009158",
      rowNombre: "ABRASIVOS DE LA COSTA LTDA",
      allRows: [
        { nitContraparte: "890103075", nombreContraparte: "AGRO-COSTA S.A.S" },
      ],
    });

    const passwords = candidates.map((c) => c.password);
    assert.strictEqual(passwords[0], "901260460");
    assert.ok(passwords.includes("802009158"));
    assert.ok(passwords.includes("890103075"));
  });

  it("construye URLs válidas hacia el catálogo VPFE de la DIAN con CUFE, NIT sin DV y Prefijo+Número (doc)", () => {
    const cufe =
      "3df1a8d8c0baf1d8c76d2324c3094986166d3a8d5620faa89b4e050c7fc52be707de1c4ba3d083f9080960a2f31ece93";
    assert.strictEqual(
      DIAN_SEARCH_DOCUMENT_URL,
      "https://catalogo-vpfe.dian.gov.co/User/SearchDocument",
    );
    assert.ok(buildDianQrDirectUrl(cufe, "901260460", "802009158", "FE-29159").includes(cufe));
    assert.ok(buildDianQrDirectUrl(cufe, "901260460", "802009158", "FE-29159").includes("doc=FE-29159"));
    assert.ok(buildDianSearchDocumentUrl(cufe, "901260460", "802009158", "FE-29159").includes("DocumentKey="));
    assert.ok(buildDianSearchDocumentUrl(cufe, "901260460", "802009158", "FE-29159").includes("nit=901260460"));
    assert.ok(buildDianSearchDocumentUrl(cufe, "901260460", "802009158", "FE-29159").includes("emisor=802009158"));
    assert.ok(buildDianSearchDocumentUrl(cufe, "901260460", "802009158", "FE-29159").includes("doc=FE-29159"));
    assert.ok(buildDianAutofillBookmarklet(cufe, "901260460").startsWith("javascript:"));
    const extZip = buildDianExtensionZipBytes();
    assert.ok(extZip.byteLength > 200);
  });

  it("nombra las facturas desbloqueadas con su Prefijo y Número de Factura (ej. FE-29159.pdf)", () => {
    assert.strictEqual(formatInvoicePrefixAndNumber("FE", "29159"), "FE-29159");
    assert.strictEqual(formatInvoicePrefixAndNumber("FE", "FE-29159"), "FE-29159");
    assert.strictEqual(formatInvoicePrefixAndNumber("FE", "FE29159"), "FE-29159");
    assert.strictEqual(formatInvoicePrefixAndNumber("", "730065"), "730065");
    assert.strictEqual(formatInvoicePrefixAndNumber("Folio", "730065"), "730065");

    // 1. Por coincidencia de CUFE en las filas de conciliación
    const cufe =
      "3df1a8d8c0baf1d8c76d2324c3094986166d3a8d5620faa89b4e050c7fc52be707de1c4ba3d083f9080960a2f31ece93";
    assert.strictEqual(
      inferInvoiceDocFileName({
        originalFileName: "RepresentacionGrafica.pdf",
        extractedText: `Factura Electrónica CUFE: ${cufe}`,
        allRows: [{ numero: "FE-29159", prefijo: "FE", folio: "29159", cufe, nitContraparte: "802009158" }],
      }),
      "FE-29159.pdf",
    );

    // 2. Por Serie y Folio en el texto del PDF
    assert.strictEqual(
      inferInvoiceDocFileName({
        originalFileName: "documento_dian.pdf",
        extractedText: "Factura electrónica\nSerie: SETT\nFolio: 10482\nFecha de emisión: 21-10-2026",
      }),
      "SETT-10482.pdf",
    );

    // 3. Por fila seleccionada en el modal (preferredDocNumero)
    assert.strictEqual(
      inferInvoiceDocFileName({
        originalFileName: "RepresentacionGrafica.pdf",
        preferredDocNumero: "FE-29159",
      }),
      "FE-29159.pdf",
    );

    // 4. Con sufijo _SIN_CLAVE para el vigilante de descargas
    assert.strictEqual(
      inferInvoiceDocFileName({
        originalFileName: "ShowDocumentToPublic.pdf",
        preferredDocNumero: "FE-29159",
        includeSinClaveSuffix: true,
      }),
      "FE-29159_SIN_CLAVE.pdf",
    );
  });

  it("mantiene el paquete ZIP descargable sincronizado con la versión más reciente de extension-dian-autofill/", () => {
    const extDir = join(process.cwd(), "extension-dian-autofill");
    const diskManifest = readFileSync(join(extDir, "manifest.json"), "utf8");
    const diskBackground = readFileSync(join(extDir, "background.js"), "utf8");
    const diskPageHook = readFileSync(join(extDir, "page-hook.js"), "utf8");
    const diskContent = readFileSync(join(extDir, "content.js"), "utf8");
    const parsedManifest = JSON.parse(diskManifest);

    assert.strictEqual(EXTENSION_VERSION, parsedManifest.version);
    assert.strictEqual(EXTENSION_MANIFEST_JSON, diskManifest);
    assert.strictEqual(EXTENSION_BACKGROUND_JS, diskBackground);
    assert.strictEqual(EXTENSION_PAGE_HOOK_JS, diskPageHook);
    assert.strictEqual(EXTENSION_CONTENT_JS, diskContent);

    const zipStr = new TextDecoder().decode(buildDianExtensionZipBytes());
    assert.ok(zipStr.includes(`v${EXTENSION_VERSION}`));
    assert.ok(zipStr.includes("SET_CURRENT_INVOICE_FILENAME"));
    assert.ok(zipStr.includes("page-hook.js"));
    assert.ok(zipStr.includes("app-bridge.js"));
  });

  it("empaqueta múltiples facturas desbloqueadas en un único archivo .ZIP válido", async () => {
    const sample1 = new TextEncoder().encode("%PDF-1.4\nFactura 1 sin clave");
    const sample2 = new TextEncoder().encode("%PDF-1.4\nFactura 2 sin clave");
    const zipBytes = buildUnlockedPdfsBundleZip([
      { unlockedFileName: "FE-101_SIN_CLAVE.pdf", unlockedPdfBytes: sample1 },
      { unlockedFileName: "FE-102_SIN_CLAVE.pdf", unlockedPdfBytes: sample2 },
    ]);
    const extracted = await extractPdfsFromZipBuffer(zipBytes.buffer as ArrayBuffer);
    assert.strictEqual(extracted.length, 2);
    assert.strictEqual(extracted[0].fileName, "FE-101_SIN_CLAVE.pdf");
    assert.strictEqual(extracted[1].fileName, "FE-102_SIN_CLAVE.pdf");
  });

  it("genera un PDF 1.4 sin contraseña y con capa de texto digital 100% seleccionable y copiable", async () => {
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0xff, 0xd9]);
    const pdfBytes = buildUnencryptedPdfFromJpegs([
      {
        jpegBytes: fakeJpeg,
        pixelWidth: 1224,
        pixelHeight: 1584,
        ptWidth: 612,
        ptHeight: 792,
        textItems: [
          { str: "ABRASIVOS DE LA COSTA LTDA", x: 50, y: 720, width: 180, fontSize: 11 },
          { str: "NIT 802009158", x: 50, y: 700, width: 90, fontSize: 10 },
          { str: "Factura FE-29159 - Disco de corte 4 1/2", x: 50, y: 650, width: 220, fontSize: 10 },
        ],
      },
    ]);

    const rawPdfString = new TextDecoder().decode(pdfBytes);
    assert.strictEqual(rawPdfString.startsWith("%PDF-1.4"), true);
    assert.ok(rawPdfString.includes("/BaseFont /Helvetica"));
    assert.ok(rawPdfString.includes("3 Tr"));
    assert.strictEqual(rawPdfString.includes("/Encrypt"), false);

    // Verificar con el motor PDF real (unpdf / pdfjs) que el texto del PDF desbloqueado se puede seleccionar/extraer
    const extracted = await extractText(pdfBytes, { mergePages: true });
    assert.ok(extracted.text.includes("ABRASIVOS DE LA COSTA LTDA"));
    assert.ok(extracted.text.includes("NIT 802009158"));
    assert.ok(extracted.text.includes("Factura FE-29159"));
  });

  it("agrupa fragmentos de texto por coordenada Y en renglones ordenados de arriba hacia abajo", () => {
    const lines = groupTextItemsIntoLines([
      { str: "$48.000", x: 400, y: 500, width: 50, fontSize: 10 },
      { str: "DISCO DE CORTE", x: 50, y: 500, width: 100, fontSize: 10 },
      { str: "ENCABEZADO FACTURA", x: 50, y: 700, width: 120, fontSize: 12 },
    ]);
    assert.strictEqual(lines.length, 2);
    assert.strictEqual(lines[0], "ENCABEZADO FACTURA");
    assert.ok(lines[1].includes("DISCO DE CORTE") && lines[1].includes("$48.000"));
  });

  it("desbloquea nativamente un PDF encriptado con NIT (ISO 32000-1) conservando el 100% del texto vectorial original sin convertir a imagen", async () => {
    const PADDING = new Uint8Array([
      0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
      0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
      0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
      0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
    ]);
    const pwd = new TextEncoder().encode("901260460");
    const paddedPwd = new Uint8Array(32);
    paddedPwd.set(pwd);
    paddedPwd.set(PADDING.subarray(0, 32 - pwd.length), pwd.length);

    let ownerHash = md5(paddedPwd);
    for (let i = 0; i < 50; i++) ownerHash = md5(ownerHash);
    let oValue: Uint8Array = new Uint8Array(paddedPwd);
    for (let i = 0; i <= 19; i++) {
      const tk = ownerHash.map((b) => b ^ i);
      oValue = rc4(tk, oValue);
    }

    const id0 = new Uint8Array(16).fill(0x42);
    const P = -4;
    const pBytes = new Uint8Array([P & 0xff, (P >>> 8) & 0xff, (P >>> 16) & 0xff, (P >>> 24) & 0xff]);
    const keyInput = new Uint8Array(32 + 32 + 4 + 16);
    keyInput.set(paddedPwd, 0);
    keyInput.set(oValue, 32);
    keyInput.set(pBytes, 64);
    keyInput.set(id0, 68);
    let fileKey = md5(keyInput);
    for (let i = 0; i < 50; i++) fileKey = md5(fileKey);

    const uInput = new Uint8Array(48);
    uInput.set(PADDING, 0);
    uInput.set(id0, 32);
    let uVal = rc4(fileKey, md5(uInput));
    for (let i = 1; i <= 19; i++) {
      const tk = fileKey.map((b) => b ^ i);
      uVal = rc4(tk, uVal);
    }
    const uFull = new Uint8Array(32);
    uFull.set(uVal, 0);

    const plainStream = new TextEncoder().encode(
      "BT /F1 12 Tf 72 700 Td (Factura FE-29159 ABRASIVOS DE LA COSTA LTDA NIT 802009158) Tj ET",
    );
    const objKeyIn = new Uint8Array(16 + 5);
    objKeyIn.set(fileKey, 0);
    objKeyIn.set([4, 0, 0, 0, 0], 16);
    const obj4Key = md5(objKeyIn);
    const encStream = rc4(obj4Key, plainStream);

    const toHex = (u8: Uint8Array) =>
      Array.from(u8)
        .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
        .join("");
    const idHex = toHex(id0);
    const oHex = toHex(oValue);
    const uHex = toHex(uFull);

    const parts: Uint8Array[] = [];
    let offset = 0;
    const objs: Record<number, number> = {};
    const add = (s: string) => {
      const b = new TextEncoder().encode(s);
      parts.push(b);
      offset += b.length;
    };
    const addB = (b: Uint8Array) => {
      parts.push(b);
      offset += b.length;
    };

    add("%PDF-1.4\n");
    objs[1] = offset;
    add("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
    objs[2] = offset;
    add("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
    objs[3] = offset;
    add(
      "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n",
    );
    objs[4] = offset;
    add(`4 0 obj\n<< /Length ${encStream.length} >>\nstream\n`);
    addB(encStream);
    add("\nendstream\nendobj\n");
    objs[5] = offset;
    add("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
    objs[6] = offset;
    add(
      `6 0 obj\n<< /Filter /Standard /V 2 /R 3 /Length 128 /P -4 /O <${oHex}> /U <${uHex}> >>\nendobj\n`,
    );

    const xrefPos = offset;
    add("xref\n0 7\n0000000000 65535 f \r\n");
    for (let i = 1; i <= 6; i++) add(`${String(objs[i]).padStart(10, "0")} 00000 n \r\n`);
    add(
      `trailer\n<< /Size 7 /Root 1 0 R /Encrypt 6 0 R /ID [<${idHex}> <${idHex}>] >>\nstartxref\n${xrefPos}\n%%EOF\n`,
    );

    const encryptedPdf = new Uint8Array(offset);
    let p = 0;
    for (const chunk of parts) {
      encryptedPdf.set(chunk, p);
      p += chunk.length;
    }

    // 1. Verificar que el PDF original pide contraseña
    await assert.rejects(async () => {
      await getDocumentProxy(encryptedPdf.slice());
    });

    // 2. Desencriptar vectorialmente usando los NIT candidatos
    const decrypted = await decryptPdfNativeBytes(encryptedPdf, ["802009158", "901260460"]);
    assert.strictEqual(decrypted.unlocked, true);
    assert.strictEqual(decrypted.wasEncrypted, true);
    assert.strictEqual(decrypted.passwordUsed, "901260460");

    // 3. Verificar que abre SIN contraseña y conserva el texto vectorial original
    const doc = await getDocumentProxy(decrypted.pdfBytes.slice());
    const extracted = await extractText(doc, { mergePages: true });
    await doc.loadingTask?.destroy();
    assert.ok(extracted.text.includes("Factura FE-29159 ABRASIVOS DE LA COSTA LTDA NIT 802009158"));
  });

  it("desbloquea sin dejar páginas en blanco un PDF multipágina AES-128 (V=4, R=4, /StdCF /Length 16, /ObjStm y /XRef stream) con XRef exacto de 20 bytes para Adobe Acrobat", async () => {
    const PADDING = new Uint8Array([
      0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
      0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
      0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
      0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
    ]);
    const nitReceptor = "800148462";
    const pwdBytes = new TextEncoder().encode(nitReceptor);
    const paddedPwd = new Uint8Array(32);
    paddedPwd.set(pwdBytes);
    paddedPwd.set(PADDING.subarray(0, 32 - pwdBytes.length), pwdBytes.length);

    let ownerHash = md5(paddedPwd);
    for (let i = 0; i < 50; i++) ownerHash = md5(ownerHash);
    let oValue: Uint8Array = new Uint8Array(paddedPwd);
    for (let i = 0; i <= 19; i++) {
      oValue = rc4(ownerHash.map((b) => b ^ i), oValue);
    }

    const id0 = new Uint8Array(16).fill(0x7a);
    const P = -1028;
    const pBytes = new Uint8Array([P & 0xff, (P >>> 8) & 0xff, (P >>> 16) & 0xff, (P >>> 24) & 0xff]);
    // R=4 con /EncryptMetadata false agrega 0xFFFFFFFF al hash MD5 de clave de archivo
    const keyInput = new Uint8Array(32 + 32 + 4 + 16 + 4);
    keyInput.set(paddedPwd, 0);
    keyInput.set(oValue, 32);
    keyInput.set(pBytes, 64);
    keyInput.set(id0, 68);
    keyInput.set([0xff, 0xff, 0xff, 0xff], 84);
    let fileKey = md5(keyInput);
    for (let i = 0; i < 50; i++) fileKey = md5(fileKey);

    const uInput = new Uint8Array(48);
    uInput.set(PADDING, 0);
    uInput.set(id0, 32);
    let uVal = rc4(fileKey, md5(uInput));
    for (let i = 1; i <= 19; i++) {
      uVal = rc4(fileKey.map((b) => b ^ i), uVal);
    }
    const uFull = new Uint8Array(32);
    uFull.set(uVal, 0);

    const encryptAesV2Stream = (objNum: number, plain: Uint8Array): Uint8Array => {
      const extra = new Uint8Array([
        objNum & 0xff,
        (objNum >>> 8) & 0xff,
        (objNum >>> 16) & 0xff,
        0,
        0,
        0x73, 0x41, 0x6c, 0x54, // "sAlT"
      ]);
      const inBuf = new Uint8Array(fileKey.length + extra.length);
      inBuf.set(fileKey, 0);
      inBuf.set(extra, fileKey.length);
      const objKey = md5(inBuf);
      const iv = new Uint8Array(16).fill(0x11 + (objNum & 0x0f));
      const cipher = aesEncryptCBC(plain, objKey, iv, true);
      const out = new Uint8Array(16 + cipher.length);
      out.set(iv, 0);
      out.set(cipher, 16);
      return out;
    };

    const cufe =
      "99aabbccddeeff00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff001122334455667788";

    // Empaquetar Catalog (1), Pages (2), Page1 (3), Page2 (4) y Font (5) dentro de un /Type /ObjStm (obj 8)
    // con offsets intencionalmente desordenados para validar el desempaquetador de ObjStm
    const objBodies: Array<{ num: number; text: string }> = [
      { num: 5, text: "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>" },
      { num: 1, text: "<< /Type /Catalog /Pages 2 0 R >>" },
      { num: 2, text: "<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>" },
      {
        num: 3,
        text: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 6 0 R >>",
      },
      {
        num: 4,
        text: "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 7 0 R >>",
      },
    ];

    // Colocar el cuerpo físico en otro orden distinto al del encabezado para verificar ordenación por relOffset
    const physicalOrder = [objBodies[1], objBodies[2], objBodies[3], objBodies[4], objBodies[0]];
    const relOffsets = new Map<number, number>();
    let bodyConcat = "";
    for (const item of physicalOrder) {
      relOffsets.set(item.num, bodyConcat.length);
      bodyConcat += item.text + "\n";
    }
    const headerPairs = objBodies.map((o) => `${o.num} ${relOffsets.get(o.num)!}`).join(" ") + " ";
    const objStmRaw = new TextEncoder().encode(headerPairs + bodyConcat);
    const objStmCompressed = new Uint8Array(deflateSync(objStmRaw));
    const encObjStm = encryptAesV2Stream(8, objStmCompressed);

    // Streams de contenido comprimidos de Página 1 (obj 6) y Página 2 (obj 7)
    const p1Compressed = new Uint8Array(
      deflateSync(
        new TextEncoder().encode(
          `BT /F1 11 Tf 50 720 Td (EDU-97090 CENTRAL ADMINISTRATIVA PAGINA 1 CUFE ${cufe}) Tj ET`,
        ),
      ),
    );
    const p2Compressed = new Uint8Array(
      deflateSync(
        new TextEncoder().encode(
          "BT /F1 11 Tf 50 720 Td (DETALLE CONTABLE PAGINA 2 TOTAL $ 1.450.000) Tj ET",
        ),
      ),
    );
    const encPage1 = encryptAesV2Stream(6, p1Compressed);
    const encPage2 = encryptAesV2Stream(7, p2Compressed);

    const toHex = (u8: Uint8Array) =>
      Array.from(u8)
        .map((b) => b.toString(16).padStart(2, "0").toUpperCase())
        .join("");

    const chunks: Uint8Array[] = [];
    let offset = 0;
    const writeS = (s: string) => {
      const b = new TextEncoder().encode(s);
      chunks.push(b);
      offset += b.length;
    };
    const writeB = (b: Uint8Array) => {
      chunks.push(b);
      offset += b.length;
    };

    writeS("%PDF-1.6\n%\xE2\xE3\xCF\xD3\n");

    const off6 = offset;
    writeS(`6 0 obj\n<< /Filter /FlateDecode /Length ${encPage1.length} >>\nstream\n`);
    writeB(encPage1);
    writeS("\r\nendstream\nendobj\n");

    const off7 = offset;
    writeS(`7 0 obj\n<< /Filter /FlateDecode /Length ${encPage2.length} >>\nstream\n`);
    writeB(encPage2);
    writeS("\r\nendstream\nendobj\n");

    const off8 = offset;
    writeS(
      `8 0 obj\n<< /Type /ObjStm /N 5 /First ${headerPairs.length} /Filter /FlateDecode /Length ${encObjStm.length} >>\nstream\n`,
    );
    writeB(encObjStm);
    writeS("\nendstream\nendobj\n");

    // Diccionario /Encrypt V=4 R=4 SIN /Length superior y CON /CF << /StdCF << /CFM /AESV2 /Length 16 >> >>
    const off9 = offset;
    writeS(
      `9 0 obj\n<< /Filter /Standard /V 4 /R 4 /P ${P} /EncryptMetadata false /CF << /StdCF << /AuthEvent /DocOpen /CFM /AESV2 /Length 16 >> >> /StmF /StdCF /StrF /StdCF /O <${toHex(oValue)}> /U <${toHex(uFull)}> >>\nendobj\n`,
    );

    // Construir /Type /XRef stream (obj 10) para PDF 1.6
    const xrefPos = offset;
    const xrefEntries: Array<[number, number, number]> = [
      [0, 0, 65535],
      [2, 8, 1], // obj 1 en ObjStm 8 idx 1
      [2, 8, 2], // obj 2 en ObjStm 8 idx 2
      [2, 8, 3], // obj 3 en ObjStm 8 idx 3
      [2, 8, 4], // obj 4 en ObjStm 8 idx 4
      [2, 8, 0], // obj 5 en ObjStm 8 idx 0
      [1, off6, 0],
      [1, off7, 0],
      [1, off8, 0],
      [1, off9, 0],
      [1, xrefPos, 0],
    ];
    // /W [1 3 2] = 6 bytes por entrada
    const xrefRaw = new Uint8Array(xrefEntries.length * 6);
    xrefEntries.forEach(([t, f2, f3], idx) => {
      const p = idx * 6;
      xrefRaw[p] = t;
      xrefRaw[p + 1] = (f2 >>> 16) & 0xff;
      xrefRaw[p + 2] = (f2 >>> 8) & 0xff;
      xrefRaw[p + 3] = f2 & 0xff;
      xrefRaw[p + 4] = (f3 >>> 8) & 0xff;
      xrefRaw[p + 5] = f3 & 0xff;
    });
    const xrefCompressed = new Uint8Array(deflateSync(xrefRaw));
    const idHex = toHex(id0);
    writeS(
      `10 0 obj\n<< /Type /XRef /Size 11 /W [1 3 2] /Root 1 0 R /Encrypt 9 0 R /ID [<${idHex}> <${idHex}>] /Filter /FlateDecode /Length ${xrefCompressed.length} >>\nstream\n`,
    );
    writeB(xrefCompressed);
    writeS(`\nendstream\nendobj\nstartxref\n${xrefPos}\n%%EOF\n`);

    const encryptedPdf = new Uint8Array(offset);
    let pos = 0;
    for (const c of chunks) {
      encryptedPdf.set(c, pos);
      pos += c.length;
    }

    // 1. El PDF original está bloqueado con clave
    await assert.rejects(async () => {
      await getDocumentProxy(encryptedPdf.slice());
    });

    // 2. Desbloquear mediante unlockDianPdfFastNative tal como hace el tablero para EDU-97090
    const unlockedRes = await unlockDianPdfFastNative({
      pdfBuffer: encryptedPdf,
      originalFileName: `${cufe}.pdf`,
      companyNit: "800.148.462-3",
      allRows: [
        {
          numero: "EDU-97090",
          prefijo: "EDU",
          folio: "97090",
          cufe,
          nitContraparte: "900555111",
          nombreContraparte: "CENTRAL ADMINISTRATIVA S.A.S",
        },
      ],
      candidates: [],
      includeSinClaveSuffix: true,
    });

    assert.strictEqual(unlockedRes.item.unlockedFileName, "EDU-97090_CENTRAL_ADMINISTRATI_SIN_CLAVE.pdf");
    assert.strictEqual(unlockedRes.item.wasEncrypted, true);
    assert.strictEqual(unlockedRes.item.matchedPassword, "800148462");
    assert.strictEqual(unlockedRes.item.pageCount, 2);

    // 3. Verificar que cada fila de la tabla XRef cumpla estrictamente los 20 bytes exactos de Adobe Acrobat (ISO 32000-1 §7.5.4)
    const outLatin1 = Buffer.from(unlockedRes.item.unlockedPdfBytes).toString("latin1");
    assert.strictEqual(outLatin1.includes("/Encrypt"), false);
    const xrefMarkerIdx = outLatin1.lastIndexOf("\nxref\n");
    const xrefIdx = xrefMarkerIdx >= 0 ? xrefMarkerIdx + 1 : -1;
    const trailerIdx = outLatin1.indexOf("trailer\n", xrefIdx);
    assert.ok(xrefIdx > 0 && trailerIdx > xrefIdx);
    const xrefBody = outLatin1.slice(xrefIdx + 5, trailerIdx);
    const headerEnd = xrefBody.indexOf("\n");
    const entriesBlock = xrefBody.slice(headerEnd + 1);
    assert.strictEqual(entriesBlock.length % 20, 0, "Cada entrada XRef debe medir exactamente 20 bytes");

    // 4. Abrir el PDF resultante sin clave y comprobar que AMBAS páginas tienen operadores reales y su texto íntegro (CERO páginas en blanco)
    const outDoc = await getDocumentProxy(unlockedRes.item.unlockedPdfBytes.slice());
    assert.strictEqual(outDoc.numPages, 2);
    const page1 = await outDoc.getPage(1);
    const page2 = await outDoc.getPage(2);
    const ops1 = await page1.getOperatorList();
    const ops2 = await page2.getOperatorList();
    assert.ok(ops1.fnArray.length > 0, "Página 1 no puede estar en blanco");
    assert.ok(ops2.fnArray.length > 0, "Página 2 no puede estar en blanco");

    const fullText = await extractText(outDoc, { mergePages: true });
    await outDoc.loadingTask?.destroy();
    assert.ok(fullText.text.includes("EDU-97090 CENTRAL ADMINISTRATIVA PAGINA 1"));
    assert.ok(fullText.text.includes("DETALLE CONTABLE PAGINA 2 TOTAL $ 1.450.000"));
  });

  it("desbloquea un PDF AES-256 (V=5, R=5) usando tanto la clave de Propietario (/O + /OE) como la de Usuario (/U + /UE) y rechaza streams corruptos en blanco", async () => {
    const fileKey = new Uint8Array(32).fill(0x5a);
    const userPwd = "901260460";
    const ownerPwd = "800197268";
    const zeroIv = new Uint8Array(16);

    const sha256 = (b: Uint8Array) => new Uint8Array(createHash("sha256").update(b).digest());
    const concat = (...arrs: Uint8Array[]) => Buffer.concat(arrs);

    const uValSalt = new Uint8Array(8).fill(0x21);
    const uKeySalt = new Uint8Array(8).fill(0x22);
    const uHash = sha256(concat(new TextEncoder().encode(userPwd), uValSalt));
    const uEntry = concat(uHash, uValSalt, uKeySalt); // 48 bytes
    const ueKey = sha256(concat(new TextEncoder().encode(userPwd), uKeySalt));
    const ueEntry = aesEncryptCBC(fileKey, ueKey, zeroIv, false);

    const oValSalt = new Uint8Array(8).fill(0x31);
    const oKeySalt = new Uint8Array(8).fill(0x32);
    const oHash = sha256(concat(new TextEncoder().encode(ownerPwd), oValSalt, uEntry));
    const oEntry = concat(oHash, oValSalt, oKeySalt); // 48 bytes
    const oeKey = sha256(concat(new TextEncoder().encode(ownerPwd), oKeySalt, uEntry));
    const oeEntry = aesEncryptCBC(fileKey, oeKey, zeroIv, false);

    const iv = new Uint8Array(16).fill(0x44);
    const plainContent = new Uint8Array(
      deflateSync(new TextEncoder().encode("BT /F1 12 Tf 72 700 Td (FACTURA AES-256 SIN BLANCOS) Tj ET")),
    );
    const encContent = concat(iv, aesEncryptCBC(plainContent, fileKey, iv, true));

    const toHex = (u8: Uint8Array) => Buffer.from(u8).toString("hex").toUpperCase();
    const buildPdf = (streamPayload: Uint8Array) => {
      const parts: Uint8Array[] = [];
      let off = 0;
      const offs: Record<number, number> = {};
      const wS = (s: string) => {
        const b = new TextEncoder().encode(s);
        parts.push(b);
        off += b.length;
      };
      const wB = (b: Uint8Array) => {
        parts.push(b);
        off += b.length;
      };

      wS("%PDF-1.7\n");
      offs[1] = off;
      wS("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
      offs[2] = off;
      wS("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n");
      offs[3] = off;
      wS(
        "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n",
      );
      offs[4] = off;
      wS(`4 0 obj\n<< /Filter /FlateDecode /Length ${streamPayload.length} >>\nstream\n`);
      wB(streamPayload);
      wS("\nendstream\nendobj\n");
      offs[5] = off;
      wS("5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n");
      offs[6] = off;
      wS(
        `6 0 obj\n<< /Filter /Standard /V 5 /R 5 /Length 256 /P -4 /CF << /StdCF << /CFM /AESV3 /Length 32 >> >> /StmF /StdCF /StrF /StdCF /O <${toHex(oEntry)}> /U <${toHex(uEntry)}> /OE <${toHex(oeEntry)}> /UE <${toHex(ueEntry)}> >>\nendobj\n`,
      );
      const xrefStart = off;
      wS("xref\n0 7\n0000000000 65535 f \n");
      for (let i = 1; i <= 6; i++) wS(`${String(offs[i]).padStart(10, "0")} 00000 n \n`);
      wS(`trailer\n<< /Size 7 /Root 1 0 R /Encrypt 6 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
      return new Uint8Array(Buffer.concat(parts));
    };

    // 1. Desbloqueo exitoso usando únicamente la clave de Propietario (Owner Password)
    const validPdf = buildPdf(encContent);
    const unlockedByOwner = await decryptPdfNativeBytes(validPdf, [ownerPwd]);
    assert.strictEqual(unlockedByOwner.unlocked, true);
    assert.strictEqual(unlockedByOwner.passwordUsed, ownerPwd);
    const doc = await getDocumentProxy(unlockedByOwner.pdfBytes.slice());
    const txt = await extractText(doc, { mergePages: true });
    await doc.loadingTask?.destroy();
    assert.ok(txt.text.includes("FACTURA AES-256 SIN BLANCOS"));

    // 2. Si el stream de contenido quedara corrupto/vacío (causaría página en blanco), la autoverificación DEBE rechazarlo
    const brokenStream = concat(iv, aesEncryptCBC(new Uint8Array([0x00, 0x01, 0x02]), fileKey, iv, true));
    const corruptedPdf = buildPdf(brokenStream);
    const rejectedBlank = await decryptPdfNativeBytes(corruptedPdf, [ownerPwd]);
    assert.strictEqual(
      rejectedBlank.unlocked,
      false,
      "Jamás debe marcar unlocked=true si el stream de página está corrupto o quedaría en blanco",
    );
  });

  it("distingue instantáneamente PDFs con contraseña real de apertura frente a PDFs libres o con solo permisos de propietario (RUT / extractos)", async () => {
    // 1. PDF normal sin diccionario /Encrypt -> NO requiere contraseña (debe dejarse intacto en la carpeta)
    const normalPdf = buildUnencryptedPdfFromJpegs([
      {
        jpegBytes: new Uint8Array([0xff, 0xd8, 0xff, 0xd9]),
        pixelWidth: 100,
        pixelHeight: 100,
        ptWidth: 612,
        ptHeight: 792,
      },
    ]);
    const normalCheck = await inspectPdfOpenPasswordRequirement(normalPdf);
    assert.strictEqual(normalCheck.isValidPdf, true);
    assert.strictEqual(normalCheck.isCompletePdf, true);
    assert.strictEqual(normalCheck.hasEncryptionDict, false);
    assert.strictEqual(normalCheck.requiresOpenPassword, false);
    assert.strictEqual(await doesPdfRequireOpenPassword(normalPdf), false);

    // Helper para construir PDF R=3 con contraseña de usuario configurable ("" para RUT/permisos o "901260460" para factura bloqueada)
    const buildR3PdfWithPasswords = (userPwdStr: string, ownerPwdStr: string): Uint8Array => {
      const PADDING = new Uint8Array([
        0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41,
        0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
        0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80,
        0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
      ]);
      const pad32 = (s: string) => {
        const b = new TextEncoder().encode(s);
        const out = new Uint8Array(32);
        out.set(b.subarray(0, 32));
        if (b.length < 32) out.set(PADDING.subarray(0, 32 - b.length), b.length);
        return out;
      };
      const userPadded = pad32(userPwdStr);
      const ownerPadded = pad32(ownerPwdStr);

      let ownerKey = md5(ownerPadded);
      for (let i = 0; i < 50; i++) ownerKey = md5(ownerKey);
      let oValue: Uint8Array = new Uint8Array(userPadded);
      for (let i = 0; i <= 19; i++) {
        oValue = rc4(ownerKey.map((b) => b ^ i), oValue);
      }

      const id0 = new Uint8Array(16).fill(0x33);
      const P = -1028;
      const pBytes = new Uint8Array([P & 0xff, (P >>> 8) & 0xff, (P >>> 16) & 0xff, (P >>> 24) & 0xff]);
      const keyIn = new Uint8Array(32 + 32 + 4 + 16);
      keyIn.set(userPadded, 0);
      keyIn.set(oValue, 32);
      keyIn.set(pBytes, 64);
      keyIn.set(id0, 68);
      let fileKey = md5(keyIn);
      for (let i = 0; i < 50; i++) fileKey = md5(fileKey);

      const uIn = new Uint8Array(48);
      uIn.set(PADDING, 0);
      uIn.set(id0, 32);
      let uVal = rc4(fileKey, md5(uIn));
      for (let i = 1; i <= 19; i++) {
        uVal = rc4(fileKey.map((b) => b ^ i), uVal);
      }
      const uFull = new Uint8Array(32);
      uFull.set(uVal, 0);

      const toHex = (u8: Uint8Array) => Buffer.from(u8).toString("hex").toUpperCase();
      const idHex = toHex(id0);
      const pdfStr =
        "%PDF-1.4\n" +
        "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n" +
        "2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\n" +
        `3 0 obj\n<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${P} /O <${toHex(oValue)}> /U <${toHex(uFull)}> >>\nendobj\n` +
        "xref\n0 4\n0000000000 65535 f \n0000000009 00000 n \n0000000058 00000 n \n0000000111 00000 n \n" +
        `trailer\n<< /Size 4 /Root 1 0 R /Encrypt 3 0 R /ID [<${idHex}> <${idHex}>] >>\nstartxref\n300\n%%EOF\n`;
      return new TextEncoder().encode(pdfStr);
    };

    // 2. PDF con solo permisos de propietario (clave de apertura vacía "", como RUT DIAN o certificado bancario) -> NO debe tocarse
    const ownerOnlyPdf = buildR3PdfWithPasswords("", "CLAVE_INTERNA_BANCO_999");
    const ownerOnlyCheck = await inspectPdfOpenPasswordRequirement(ownerOnlyPdf);
    assert.strictEqual(ownerOnlyCheck.hasEncryptionDict, true);
    assert.strictEqual(
      ownerOnlyCheck.requiresOpenPassword,
      false,
      "Un PDF que abre sin contraseña de usuario (ej. RUT) debe dejarse intacto",
    );
    assert.strictEqual(await doesPdfRequireOpenPassword(ownerOnlyPdf), false);

    // 3. Factura DIAN protegida con clave de apertura NIT -> SÍ debe detectarse para desbloqueo
    const lockedDianPdf = buildR3PdfWithPasswords("901260460", "901260460");
    const lockedCheck = await inspectPdfOpenPasswordRequirement(lockedDianPdf);
    assert.strictEqual(lockedCheck.hasEncryptionDict, true);
    assert.strictEqual(lockedCheck.requiresOpenPassword, true);
    assert.strictEqual(await doesPdfRequireOpenPassword(lockedDianPdf), true);

    // 4. Archivo en descarga incompleta (sin %%EOF) o no-PDF -> NO debe tocarse
    const incompletePdf = normalPdf.subarray(0, normalPdf.length - 12);
    const incCheck = await inspectPdfOpenPasswordRequirement(incompletePdf);
    assert.strictEqual(incCheck.isCompletePdf, false);
    assert.strictEqual(incCheck.requiresOpenPassword, false);
  });
});
