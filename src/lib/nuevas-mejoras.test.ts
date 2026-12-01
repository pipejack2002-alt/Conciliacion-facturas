import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { parseSingleDianXml } from "./parse-dian-xml.ts";
import {
  calcularDigitoVerificacionDian,
  auditarTercerosExogena,
} from "./nit-validator.ts";
import { detectSoftwareProfile } from "./software-profiles.ts";
import { cellNum } from "./parse-excel.ts";
import { conciliar } from "./conciliar.ts";
import { getTaxInsight } from "./tax-insights.ts";
import { parseTextBankExtract } from "./parse-bank-extract.ts";
import { generateFiscalSupportPdfBytes } from "./fiscal-support-pdf.ts";
import { unlockDianPdfFastNative } from "./dian-pdf-unlocker.ts";
import { parseDianUblInvoiceDetail } from "./parse-dian-ubl-detail.ts";
import { generateUblInvoicePdfBytes } from "./ubl-invoice-pdf.ts";
import { extractPkcs12Credentials, buildSignedDianSoapEnvelope } from "./dian-soap-server.ts";
import { resolveImapHostForEmail } from "./dian-imap-server.ts";
import forge from "node-forge";
import type { DianDoc, MovLine } from "./types.ts";

describe("Nuevas Mejoras Integrales: XML UBL 2.1, Módulo 11, Multi-ERP, RADIAN y Multibanco", () => {
  it("parsea XML UBL 2.1 de Factura Electrónica con IVA e Impoconsumo (INC 8%)", () => {
    const sampleInvoiceXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
               xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
               xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
        <cbc:ID>SETT10450</cbc:ID>
        <cbc:UUID>abc123def456cufe789</cbc:UUID>
        <cbc:IssueDate>2026-10-15</cbc:IssueDate>
        <cac:PaymentMeans>
          <cbc:ID>2</cbc:ID>
        </cac:PaymentMeans>
        <cac:AccountingSupplierParty>
          <cac:Party>
            <cac:PartyTaxScheme>
              <cbc:RegistrationName>PROVEEDOR GASTRONOMICO SAS</cbc:RegistrationName>
              <cbc:CompanyID>900123456</cbc:CompanyID>
            </cac:PartyTaxScheme>
          </cac:Party>
        </cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty>
          <cac:Party>
            <cac:PartyTaxScheme>
              <cbc:RegistrationName>MI EMPRESA RECEPTORA SAS</cbc:RegistrationName>
              <cbc:CompanyID>901260460</cbc:CompanyID>
            </cac:PartyTaxScheme>
          </cac:Party>
        </cac:AccountingCustomerParty>
        <cac:TaxTotal>
          <cbc:TaxAmount>80000.00</cbc:TaxAmount>
          <cac:TaxSubtotal>
            <cbc:TaxAmount>80000.00</cbc:TaxAmount>
            <cac:TaxCategory>
              <cac:TaxScheme><cbc:ID>04</cbc:ID><cbc:Name>INC</cbc:Name></cac:TaxScheme>
            </cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
        <cac:LegalMonetaryTotal>
          <cbc:LineExtensionAmount>1000000.00</cbc:LineExtensionAmount>
          <cbc:PayableAmount>1080000.00</cbc:PayableAmount>
        </cac:LegalMonetaryTotal>
      </Invoice>`;

    const doc = parseSingleDianXml(sampleInvoiceXml);
    assert.ok(doc);
    assert.equal(doc.tipo, "Factura electrónica de venta");
    assert.equal(doc.prefijo, "SETT");
    assert.equal(doc.folio, "10450");
    assert.equal(doc.formaPago, "Crédito");
    assert.equal(doc.inc, 80000);
    assert.equal(doc.total, 1080000);
  });

  it("desenvuelve AttachedDocument CDATA y parsea eventos RADIAN ApplicationResponse (030/033)", () => {
    const innerAppResp = `<ApplicationResponse>
      <cbc:ID>AR-9001</cbc:ID>
      <cbc:UUID>cude-radian-033</cbc:UUID>
      <cbc:IssueDate>2026-10-18</cbc:IssueDate>
      <cac:SenderParty><cac:PartyTaxScheme><cbc:RegistrationName>MI EMPRESA SAS</cbc:RegistrationName><cbc:CompanyID>901260460</cbc:CompanyID></cac:PartyTaxScheme></cac:SenderParty>
      <cac:ReceiverParty><cac:PartyTaxScheme><cbc:RegistrationName>PROVEEDOR SAS</cbc:RegistrationName><cbc:CompanyID>900123456</cbc:CompanyID></cac:PartyTaxScheme></cac:ReceiverParty>
      <cac:DocumentResponse>
        <cac:Response><cbc:ResponseCode>033</cbc:ResponseCode><cbc:Description>Aceptación expresa</cbc:Description></cac:Response>
        <cac:DocumentReference><cbc:ID>SETT10450</cbc:ID><cbc:UUID>abc123def456cufe789</cbc:UUID></cac:DocumentReference>
      </cac:DocumentResponse>
    </ApplicationResponse>`;

    const attachedXml = `<AttachedDocument>
      <cbc:ID>AD-1</cbc:ID>
      <cac:Attachment><cac:ExternalReference><cbc:Description><![CDATA[${innerAppResp}]]></cbc:Description></cac:ExternalReference></cac:Attachment>
    </AttachedDocument>`;

    const doc = parseSingleDianXml(attachedXml);
    assert.ok(doc);
    assert.equal(doc.tipo, "Application response");
    assert.match(doc.estadoDian || "", /033/);
    assert.equal(doc.docReferencia, "abc123def456cufe789");
  });

  it("calcula el Dígito de Verificación oficial DIAN Módulo 11 y audita terceros Exógena", () => {
    // 890903938 (Bancolombia) -> DV = 8
    assert.equal(calcularDigitoVerificacionDian("890903938"), 8);

    const movLinesSample: MovLine[] = [
      {
        cuenta: "510506",
        cuentaNombre: "Gasto",
        comprobante: "FC-1",
        fecha: "2026-10-05",
        nit: "890903938-8",
        nombre: "BANCOLOMBIA SA",
        descripcion: "Comision",
        cruce: "1",
        debito: 50000,
        credito: 0,
        observacion: "",
      },
      {
        cuenta: "510506",
        cuentaNombre: "Gasto",
        comprobante: "FC-2",
        fecha: "2026-10-06",
        nit: "890903938-1",
        nombre: "BANCOLOMBIA MAL DV",
        descripcion: "Comision",
        cruce: "2",
        debito: 80000,
        credito: 0,
        observacion: "",
      },
    ];

    const issues = auditarTercerosExogena(movLinesSample, []);
    const dvError = issues.find((i) => i.tipoHallazgo === "dv_invalido");
    assert.ok(dvError);
    assert.equal(dvError.dvEsperado, 8);
  });

  it("detecta nuevos perfiles ERP (Siesa, Contai, Novasoft, ContaPyme, Odoo) y cellNum miles con puntos", () => {
    assert.equal(cellNum("1.500.000"), 1500000);
    assert.equal(cellNum("48.000"), 48000);
    assert.equal(cellNum("1.234.567,89"), 1234567.89);

    const siesaProfile = detectSoftwareProfile([
      [
        "Auxiliar",
        "Descripción Auxiliar",
        "Docto. Causación",
        "Fecha",
        "Tercero",
        "Razón Social",
        "Docto. Cruce",
        "Valor Débito",
        "Valor Crédito",
      ],
      ["513530", "Servicios", "FCP-10", "2026-10-01", "900123456", "Proveedor", "FE-10", 100000, 0],
    ]);
    assert.equal(siesaProfile.id, "siesa");

    const odooProfile = detectSoftwareProfile([
      [
        "Cuenta",
        "Asiento contable",
        "Fecha",
        "Empresa / Contacto",
        "NIF",
        "Etiqueta",
        "Referencia",
        "Debe",
        "Haber",
      ],
      ["220505 Proveedores", "BILL/2026/10/001", "2026-10-02", "Proveedor SAS", "900123456", "Compra", "FE-20", 0, 500000],
    ]);
    assert.equal(odooProfile.id, "odoo");
  });

  it("correlaciona eventos RADIAN (030/032 y reclamo 031) y comprobantes multi-ERP en conciliar()", () => {
    const dianDocs: DianDoc[] = [
      {
        tipo: "Factura electrónica",
        cufe: "cufe-fac-1",
        folio: "501",
        prefijo: "FE",
        fechaEmision: "2026-10-10",
        fechaRecepcion: "2026-10-10",
        nitEmisor: "900555111",
        nombreEmisor: "PROVEEDOR INSUMOS SAS",
        nitReceptor: "901260460",
        nombreReceptor: "EMPRESA PRUEBA SAS",
        iva: 190000,
        inc: 0,
        total: 1190000,
        estadoDian: "Aprobado",
        grupo: "Recibido",
        formaPago: "2",
      },
      {
        tipo: "Application response",
        cufe: "cude-ev-1",
        folio: "501",
        prefijo: "FE",
        docReferencia: "cufe-fac-1",
        fechaEmision: "2026-10-11",
        fechaRecepcion: "2026-10-11",
        nitEmisor: "901260460",
        nombreEmisor: "EMPRESA PRUEBA SAS",
        nitReceptor: "900555111",
        nombreReceptor: "PROVEEDOR INSUMOS SAS",
        iva: 0,
        total: 0,
        estadoDian: "030 Acuse de recibo",
        grupo: "Emitido",
      },
      {
        tipo: "Application response",
        cufe: "cude-ev-2",
        folio: "501",
        prefijo: "FE",
        docReferencia: "cufe-fac-1",
        fechaEmision: "2026-10-12",
        fechaRecepcion: "2026-10-12",
        nitEmisor: "901260460",
        nombreEmisor: "EMPRESA PRUEBA SAS",
        nitReceptor: "900555111",
        nombreReceptor: "PROVEEDOR INSUMOS SAS",
        iva: 0,
        total: 0,
        estadoDian: "032 Recibo del bien",
        grupo: "Emitido",
      },
    ];

    const movLines: MovLine[] = [
      {
        cuenta: "220505",
        cuentaNombre: "Proveedores Nacionales",
        comprobante: "FC-001-0000501",
        fecha: "2026-10-10",
        nit: "900555111",
        nombre: "PROVEEDOR INSUMOS SAS",
        descripcion: "Compra insumos factura FE 501",
        cruce: "FE-501",
        debito: 0,
        credito: 1190000,
        observacion: "",
      },
      {
        cuenta: "233595",
        cuentaNombre: "Costos y Gastos por Pagar",
        comprobante: "CAU-001-0000999",
        fecha: "2026-10-20",
        nit: "800777888",
        nombre: "PROVEEDOR SOLO LIBROS LTDA",
        descripcion: "Causación gasto sin soporte electrónico",
        cruce: "999",
        debito: 0,
        credito: 650000,
        observacion: "",
      },
    ];

    const res = conciliar(dianDocs, movLines, "Octubre 2026");
    const facRow = res.rows.find((r) => r.folio === "501" && r.estado !== "no_aplica");
    assert.ok(facRow);
    assert.equal(facRow.estado, "conciliado");
    assert.deepEqual(facRow.eventosRadian, ["030 Acuse de recibo", "032 Recibo del bien/servicio"]);
    assert.equal(facRow.radianStatus, "aceptada");

    // Como ya tiene 030 + 032 confirmados, NO debe disparar falsa alarma de riesgo RADIAN Art. 771-2
    const insight = getTaxInsight(facRow);
    assert.notEqual(insight?.tipo, "riesgo_fiscal_radian");

    // El comprobante CAU-001-0000999 debe detectarse como huérfano en solo_siigo
    assert.equal(res.orphans.length, 1);
    assert.equal(res.orphans[0].nit, "800777888");
  });

  it("parsea extractos PDF multibanco (Bancolombia) desambiguando débito vs crédito por saldo acumulado", () => {
    const pages = [
      `BANCOLOMBIA S.A.
       Cuenta Corriente: 123-456789-01
       DESDE: 2026/10/01 HASTA: 2026/10/31
       Saldo Anterior: 10,000,000.00
       2026/10/05 TRANSFERENCIA SUCURSAL VIRTUAL 2,500,000.00 12,500,000.00
       2026/10/08 TRANSF PROVEEDOR NACIONAL 4,000,000.00 8,500,000.00
       2026/10/09 IMPUESTO GOBIERNO 4X1000 16,000.00- 8,484,000.00
       Nuevo Saldo: 8,484,000.00`,
    ];

    const parsed = parseTextBankExtract(pages);
    assert.equal(parsed.bancoId, "bancolombia");
    assert.equal(parsed.items.length, 3);
    assert.equal(parsed.items[0].credito, 2500000);
    assert.equal(parsed.items[0].debito, 0);
    assert.equal(parsed.items[1].debito, 4000000);
    assert.equal(parsed.items[1].credito, 0);
    assert.equal(parsed.items[2].debito, 16000);
    assert.equal(parsed.saldoFinal, 8484000);
  });

  it("genera soporte fiscal PDF vectorial seleccionable (%PDF-1.4) con CUFE y asiento PUC", async () => {
    const dianDocs: DianDoc[] = [
      {
        tipo: "Factura electrónica",
        cufe: "73e20e72b89d982dd547d0abe5191516cea94efc920bb807fd71c30000112233",
        folio: "482565",
        prefijo: "POLS",
        fechaEmision: "2026-09-09",
        fechaRecepcion: "2026-09-09",
        nitEmisor: "901495028",
        nombreEmisor: "EVIMERIA PM S.A.S",
        nitReceptor: "800148462",
        nombreReceptor: "CI CARBONES DE SANTANDER S.A.S.",
        iva: 0,
        inc: 0,
        total: 100000,
        estadoDian: "Aprobado",
        grupo: "Recibido",
        formaPago: "1",
      },
    ];
    const res = conciliar(dianDocs, [], "Septiembre 2026");
    const row = res.rows.find((r) => r.estado !== "no_aplica")!;
    const pdfBytes = generateFiscalSupportPdfBytes(row, res);
    const header = new TextDecoder("ascii").decode(pdfBytes.subarray(0, 8));
    assert.equal(header, "%PDF-1.4");
    const fullAscii = new TextDecoder("latin1").decode(pdfBytes);
    assert.ok(fullAscii.includes("POLS-482565"));
    assert.ok(fullAscii.includes("73e20e72b89d982dd547d0abe5191516cea94efc920bb807fd71c30000112233"));

    // También verifica que unlockDianPdfFastNative identifique la factura por el CUFE en el nombre {CUFE}.pdf
    const fast = await unlockDianPdfFastNative({
      pdfBuffer: pdfBytes,
      originalFileName: "73e20e72b89d982dd547d0abe5191516cea94efc920bb807fd71c30000112233.pdf",
      companyNit: "800148462",
      allRows: res.rows,
      candidates: [],
      includeSinClaveSuffix: true,
    });
    assert.equal(fast.matchedCufe, "73e20e72b89d982dd547d0abe5191516cea94efc920bb807fd71c30000112233");
    assert.equal(fast.item.unlockedFileName, "POLS-482565_EVIMERIA_PM_S_A_S_SIN_CLAVE.pdf");
  });

  it("extrae ítems UBL 2.1, sugiere cuenta PUC por detalle de compra y genera Representación Gráfica PDF", () => {
    const ublXml = `<?xml version="1.0" encoding="UTF-8"?>
      <Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
               xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
               xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
               xmlns:sts="dian:gov:co:facturaelectronica:Structures-2-1">
        <UBLExtensions>
          <UBLExtension>
            <ExtensionContent>
              <sts:DianExtensions>
                <sts:InvoiceControl>
                  <sts:InvoiceAuthorization>18764000001234</sts:InvoiceAuthorization>
                  <sts:AuthorizationPeriod>
                    <cbc:StartDate>2026-01-01</cbc:StartDate>
                    <cbc:EndDate>2027-01-01</cbc:EndDate>
                  </sts:AuthorizationPeriod>
                  <sts:AuthorizedInvoices>
                    <sts:Prefix>FE</sts:Prefix>
                    <sts:From>1</sts:From>
                    <sts:To>50000</sts:To>
                  </sts:AuthorizedInvoices>
                </sts:InvoiceControl>
                <sts:QRCode>https://catalogo-vpfe.dian.gov.co/document/searchqr?documentkey=cufe999888777666555444333222111000</sts:QRCode>
              </sts:DianExtensions>
            </ExtensionContent>
          </UBLExtension>
        </UBLExtensions>
        <cbc:ID>FE1020</cbc:ID>
        <cbc:UUID>cufe999888777666555444333222111000</cbc:UUID>
        <cbc:IssueDate>2026-10-18</cbc:IssueDate>
        <cac:PaymentMeans><cbc:ID>1</cbc:ID></cac:PaymentMeans>
        <cac:AccountingSupplierParty>
          <cac:Party>
            <cac:PartyTaxScheme>
              <cbc:RegistrationName>RESTAURANTE EL CORRAL GOURMET SAS</cbc:RegistrationName>
              <cbc:CompanyID schemeID="4">800222333</cbc:CompanyID>
            </cac:PartyTaxScheme>
          </cac:Party>
        </cac:AccountingSupplierParty>
        <cac:AccountingCustomerParty>
          <cac:Party>
            <cac:PartyTaxScheme>
              <cbc:RegistrationName>CI CARBONES DE SANTANDER SAS</cbc:RegistrationName>
              <cbc:CompanyID schemeID="2">800148462</cbc:CompanyID>
            </cac:PartyTaxScheme>
          </cac:Party>
        </cac:AccountingCustomerParty>
        <cac:TaxTotal>
          <cbc:TaxAmount>8000.00</cbc:TaxAmount>
          <cac:TaxSubtotal>
            <cbc:TaxableAmount>100000.00</cbc:TaxableAmount>
            <cbc:TaxAmount>8000.00</cbc:TaxAmount>
            <cac:TaxCategory>
              <cbc:Percent>8.00</cbc:Percent>
              <cac:TaxScheme><cbc:ID>04</cbc:ID><cbc:Name>INC</cbc:Name></cac:TaxScheme>
            </cac:TaxCategory>
          </cac:TaxSubtotal>
        </cac:TaxTotal>
        <cac:LegalMonetaryTotal>
          <cbc:LineExtensionAmount>100000.00</cbc:LineExtensionAmount>
          <cbc:PayableAmount>108000.00</cbc:PayableAmount>
        </cac:LegalMonetaryTotal>
        <cac:InvoiceLine>
          <cbc:ID>1</cbc:ID>
          <cbc:InvoicedQuantity unitCode="EA">2</cbc:InvoicedQuantity>
          <cbc:LineExtensionAmount>100000.00</cbc:LineExtensionAmount>
          <cac:Item><cbc:Description>ALMUERZO EJECUTIVO GERENCIA</cbc:Description></cac:Item>
          <cac:Price><cbc:PriceAmount>50000.00</cbc:PriceAmount></cac:Price>
        </cac:InvoiceLine>
      </Invoice>`;

    const detail = parseDianUblInvoiceDetail(ublXml);
    assert.ok(detail);
    assert.equal(detail.id, "FE1020");
    assert.equal(detail.lines.length, 1);
    assert.equal(detail.lines[0].description, "ALMUERZO EJECUTIVO GERENCIA");
    assert.equal(detail.incTotal, 8000);
    assert.equal(detail.suggestedPuc.cuentaGasto, "51956001");
    assert.ok(detail.suggestedPuc.alertaContable?.includes("Impoconsumo"));

    const pdfBytes = generateUblInvoicePdfBytes(detail);
    const pdfText = new TextDecoder("latin1").decode(pdfBytes);
    assert.ok(pdfText.startsWith("%PDF-1.4"));
    assert.ok(pdfText.includes("ALMUERZO EJECUTIVO GERENCIA"));
    assert.ok(pdfText.includes("51956001"));
  });

  it("extrae credenciales PKCS#12 (.p12), firma sobre SOAP WS-Security DIAN y resuelve hosts IMAP", () => {
    const keys = forge.pki.rsa.generateKeyPair(1024);
    const cert = forge.pki.createCertificate();
    cert.publicKey = keys.publicKey;
    cert.serialNumber = "01";
    cert.validity.notBefore = new Date();
    cert.validity.notAfter = new Date(Date.now() + 86400_000);
    const attrs = [{ name: "commonName", value: "TRIBUTOAPP PRUEBA SAS" }];
    cert.setSubject(attrs);
    cert.setIssuer(attrs);
    cert.sign(keys.privateKey, forge.md.sha256.create());

    const p12Asn1 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], "ClavePrueba2026");
    const p12Der = forge.asn1.toDer(p12Asn1).getBytes();
    const p12Base64 = forge.util.encode64(p12Der);

    const extracted = extractPkcs12Credentials(p12Base64, "ClavePrueba2026");
    assert.equal(extracted.subjectName, "TRIBUTOAPP PRUEBA SAS");
    assert.ok(extracted.certDerBase64.length > 100);

    const envelope = buildSignedDianSoapEnvelope({
      action: "http://wcf.dian.colombia/IWcfDianCustomerServices/GetXmlByDocumentKey",
      endpointUrl: "https://vpfe.dian.gov.co/WcfDianCustomerServices.svc",
      bodyInnerXml: "<wcf:GetXmlByDocumentKey><wcf:trackId>abc12345</wcf:trackId></wcf:GetXmlByDocumentKey>",
      certDerBase64: extracted.certDerBase64,
      privateKeyPem: extracted.privateKeyPem,
    });
    assert.ok(envelope.includes("wsse:BinarySecurityToken"));
    assert.ok(envelope.includes("ds:SignatureValue"));
    assert.ok(envelope.includes("GetXmlByDocumentKey"));

    assert.equal(resolveImapHostForEmail("facturas@gmail.com"), "imap.gmail.com");
    assert.equal(resolveImapHostForEmail("compras@outlook.com"), "outlook.office365.com");
    assert.equal(resolveImapHostForEmail("contabilidad@miempresa.co"), "imap.miempresa.co");
  });
});
