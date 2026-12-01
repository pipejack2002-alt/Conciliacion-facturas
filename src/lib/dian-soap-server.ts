import { createServerFn } from "@tanstack/react-start";
import { createHash, createSign, randomUUID } from "node:crypto";
import { inflateRawSync } from "node:zlib";
import forge from "node-forge";
import { parseDianUblInvoiceDetail, type UblInvoiceDetail } from "./parse-dian-ubl-detail.ts";
import { generateUblInvoicePdfBytes } from "./ubl-invoice-pdf.ts";
import { decryptPdfNativeBytes } from "./pdf-native-decrypt.ts";

/**
 * Cliente Oficial Web Service SOAP 1.2 + WS-Security X.509 de la DIAN
 * Endpoint Producción: https://vpfe.dian.gov.co/WcfDianCustomerServices.svc
 * Endpoint Habilitación: https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc
 *
 * Consume GetXmlByDocumentKey y GetStatusZip autenticados con Certificado Digital (.p12 / .pfx)
 * bajo Exclusive XML Canonicalization (http://www.w3.org/2001/10/xml-exc-c14n#) + RSA-SHA256,
 * 100% máquina-a-máquina sin Cloudflare Turnstile ni extensiones del navegador.
 */

export interface ParsedDianCertificateInfo {
  subjectName: string;
  issuerName: string;
  serialNumber: string;
  validFrom: string;
  validTo: string;
  certDerBase64: string;
  privateKeyPem: string;
}

export interface InspectCertificatePayload {
  p12Base64: string;
  password: string;
}

export interface InspectCertificateResult {
  ok: boolean;
  subjectName?: string;
  issuerName?: string;
  validTo?: string;
  hasServerDefaultCert?: boolean;
  error?: string;
}

export interface DownloadSoapDianPayload {
  cufe: string;
  p12Base64?: string;
  certPassword?: string;
  environment?: "produccion" | "habilitacion";
  passwords?: string[];
  filename?: string;
}

export interface DownloadSoapDianResult {
  ok: boolean;
  base64Pdf?: string;
  rawXml?: string;
  ublDetail?: UblInvoiceDetail;
  filename?: string;
  source?: "dian_soap_ubl_pdf" | "dian_soap_native_pdf";
  error?: string;
}

export function extractPkcs12Credentials(
  p12Base64: string,
  password: string,
): ParsedDianCertificateInfo {
  const cleanB64 = (p12Base64 || "").replace(/^data:[^;]+;base64,/i, "").replace(/\s+/g, "");
  if (!cleanB64) {
    throw new Error("El archivo de certificado .p12 / .pfx está vacío.");
  }

  const derBytes = forge.util.decode64(cleanB64);
  const asn1 = forge.asn1.fromDer(derBytes);
  const p12 = forge.pkcs12.pkcs12FromAsn1(asn1, false, password || "");

  const keyBags = [
    ...(p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[
      forge.pki.oids.pkcs8ShroudedKeyBag
    ] || []),
    ...(p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag] || []),
  ];
  const certBags =
    p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] || [];

  if (keyBags.length === 0 || certBags.length === 0) {
    throw new Error(
      "El archivo .p12 / .pfx no contiene llave privada y certificado X.509 válidos.",
    );
  }

  const selectedKeyBag = keyBags.find((b) => Boolean(b.key)) || keyBags[0];
  if (!selectedKeyBag?.key) {
    throw new Error("No fue posible desbloquear la llave privada del certificado .p12.");
  }

  const keyLocalId = selectedKeyBag.attributes?.localKeyId?.[0];
  let selectedCertBag = certBags.find((cb) => {
    if (!cb.cert) return false;
    const certLocalId = cb.attributes?.localKeyId?.[0];
    return Boolean(keyLocalId && certLocalId && keyLocalId === certLocalId);
  });

  if (!selectedCertBag) {
    // Elegir el certificado hoja (no CA) cuando no viene localKeyId
    selectedCertBag =
      certBags.find((cb) => {
        if (!cb.cert) return false;
        const bc = cb.cert.getExtension("basicConstraints") as { cA?: boolean } | null;
        return !bc?.cA;
      }) || certBags[0];
  }

  const cert = selectedCertBag?.cert;
  if (!cert) {
    throw new Error("No se encontró el certificado X.509 del titular dentro del archivo .p12.");
  }

  const certAsn1 = forge.pki.certificateToAsn1(cert);
  const certDerBytes = forge.asn1.toDer(certAsn1).getBytes();
  const certDerBase64 = forge.util.encode64(certDerBytes);
  const privateKeyPem = forge.pki.privateKeyToPem(selectedKeyBag.key);

  const getAttrVal = (attrs: forge.pki.CertificateField[], shortName: string) =>
    attrs.find((a) => a.shortName === shortName)?.value?.toString() || "";

  const subjectName =
    getAttrVal(cert.subject.attributes, "CN") ||
    getAttrVal(cert.subject.attributes, "O") ||
    "Certificado Firma Digital";
  const issuerName =
    getAttrVal(cert.issuer.attributes, "CN") ||
    getAttrVal(cert.issuer.attributes, "O") ||
    "Entidad Certificadora";

  return {
    subjectName,
    issuerName,
    serialNumber: cert.serialNumber || "",
    validFrom: cert.validity.notBefore.toISOString().slice(0, 10),
    validTo: cert.validity.notAfter.toISOString().slice(0, 10),
    certDerBase64,
    privateKeyPem,
  };
}

/**
 * Construye un sobre SOAP 1.2 firmado con WS-Security X.509v3 + Exclusive XML Canonicalization (exc-c14n)
 * exactamente como lo valida WcfDianCustomerServices.svc de la DIAN.
 */
export function buildSignedDianSoapEnvelope(options: {
  action: string;
  endpointUrl: string;
  bodyInnerXml: string;
  certDerBase64: string;
  privateKeyPem: string;
}): string {
  const uid = randomUUID().replace(/-/g, "").toUpperCase();
  const tsId = `TS-${uid}`;
  const tokenId = `X509-${uid}`;
  const sigId = `SIG-${uid}`;
  const keyInfoId = `KI-${uid}`;
  const strId = `STR-${uid}`;
  const toId = `ID-${uid}`;

  // Margen de 30s atrás para evitar rechazos por desfase de reloj frente a vpfe.dian.gov.co
  const nowMs = Date.now() - 30_000;
  const createdIso = new Date(nowMs).toISOString();
  const expiresIso = new Date(nowMs + 5 * 60 * 1000).toISOString();

  // 1. Forma canónica exacta Exc-C14N de <wsa:To> con InclusiveNamespaces="soap wcf"
  const canonicalWsaTo =
    `<wsa:To ` +
    `xmlns:soap="http://www.w3.org/2003/05/soap-envelope" ` +
    `xmlns:wcf="http://wcf.dian.colombia" ` +
    `xmlns:wsa="http://www.w3.org/2005/08/addressing" ` +
    `xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd" ` +
    `wsu:Id="${toId}">${options.endpointUrl}</wsa:To>`;

  const digestValue = createHash("sha256").update(canonicalWsaTo, "utf8").digest("base64");

  // 2. Forma canónica exacta Exc-C14N de <ds:SignedInfo> con InclusiveNamespaces="wsa soap wcf"
  const signedInfoInner =
    `<ds:CanonicalizationMethod Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#">` +
    `<ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="wsa soap wcf"></ec:InclusiveNamespaces>` +
    `</ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#rsa-sha256"></ds:SignatureMethod>` +
    `<ds:Reference URI="#${toId}">` +
    `<ds:Transforms>` +
    `<ds:Transform Algorithm="http://www.w3.org/2001/10/xml-exc-c14n#">` +
    `<ec:InclusiveNamespaces xmlns:ec="http://www.w3.org/2001/10/xml-exc-c14n#" PrefixList="soap wcf"></ec:InclusiveNamespaces>` +
    `</ds:Transform>` +
    `</ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>` +
    `<ds:DigestValue>${digestValue}</ds:DigestValue>` +
    `</ds:Reference>`;

  const canonicalSignedInfo =
    `<ds:SignedInfo ` +
    `xmlns:ds="http://www.w3.org/2000/09/xmldsig#" ` +
    `xmlns:soap="http://www.w3.org/2003/05/soap-envelope" ` +
    `xmlns:wcf="http://wcf.dian.colombia" ` +
    `xmlns:wsa="http://www.w3.org/2005/08/addressing">` +
    signedInfoInner +
    `</ds:SignedInfo>`;

  const signer = createSign("RSA-SHA256");
  signer.update(canonicalSignedInfo, "utf8");
  signer.end();
  const signatureValue = signer.sign(options.privateKeyPem, "base64");

  return (
    `<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:wcf="http://wcf.dian.colombia">` +
    `<soap:Header xmlns:wsa="http://www.w3.org/2005/08/addressing">` +
    `<wsse:Security soap:mustUnderstand="true" ` +
    `xmlns:wsse="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-secext-1.0.xsd" ` +
    `xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">` +
    `<wsu:Timestamp wsu:Id="${tsId}">` +
    `<wsu:Created>${createdIso}</wsu:Created>` +
    `<wsu:Expires>${expiresIso}</wsu:Expires>` +
    `</wsu:Timestamp>` +
    `<wsse:BinarySecurityToken ` +
    `EncodingType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-soap-message-security-1.0#Base64Binary" ` +
    `ValueType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3" ` +
    `wsu:Id="${tokenId}">${options.certDerBase64}</wsse:BinarySecurityToken>` +
    `<ds:Signature Id="${sigId}" xmlns:ds="http://www.w3.org/2000/09/xmldsig#">` +
    `<ds:SignedInfo>${signedInfoInner}</ds:SignedInfo>` +
    `<ds:SignatureValue>${signatureValue}</ds:SignatureValue>` +
    `<ds:KeyInfo Id="${keyInfoId}">` +
    `<wsse:SecurityTokenReference wsu:Id="${strId}">` +
    `<wsse:Reference URI="#${tokenId}" ValueType="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-x509-token-profile-1.0#X509v3"/>` +
    `</wsse:SecurityTokenReference>` +
    `</ds:KeyInfo>` +
    `</ds:Signature>` +
    `</wsse:Security>` +
    `<wsa:Action>${options.action}</wsa:Action>` +
    `<wsa:To wsu:Id="${toId}" xmlns:wsu="http://docs.oasis-open.org/wss/2004/01/oasis-200401-wss-wssecurity-utility-1.0.xsd">${options.endpointUrl}</wsa:To>` +
    `</soap:Header>` +
    `<soap:Body>${options.bodyInnerXml}</soap:Body>` +
    `</soap:Envelope>`
  );
}

function unpackZipEntriesSync(
  zipBytes: Uint8Array,
): Array<{ fileName: string; data: Uint8Array }> {
  const out: Array<{ fileName: string; data: Uint8Array }> = [];
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder("utf-8");

  let eocd = -1;
  for (let i = zipBytes.byteLength - 22; i >= Math.max(0, zipBytes.byteLength - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd === -1) return out;

  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);

  for (let idx = 0; idx < count; idx++) {
    if (ptr + 46 > zipBytes.byteLength || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOff = view.getUint32(ptr + 42, true);

    const fileName = decoder.decode(zipBytes.subarray(ptr + 46, ptr + 46 + nameLen));
    ptr += 46 + nameLen + extraLen + commentLen;

    if (localOff + 30 > zipBytes.byteLength || view.getUint32(localOff, true) !== 0x04034b50) {
      continue;
    }
    const localNameLen = view.getUint16(localOff + 26, true);
    const localExtraLen = view.getUint16(localOff + 28, true);
    const start = localOff + 30 + localNameLen + localExtraLen;
    const slice = zipBytes.subarray(start, start + compSize);

    try {
      if (method === 0) {
        out.push({ fileName, data: slice.slice() });
      } else if (method === 8) {
        const inflated = inflateRawSync(slice);
        out.push({ fileName, data: new Uint8Array(inflated) });
      }
    } catch {
      // ignorar entrada corrupta
    }
  }
  return out;
}

function extractSoapTagValue(soapXml: string, localTag: string): string {
  const re = new RegExp(
    `<(?:[a-zA-Z0-9_-]+:)?${localTag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9_-]+:)?${localTag}>`,
    "i",
  );
  const m = re.exec(soapXml);
  return m && m[1] ? m[1].trim() : "";
}

/**
 * Valida e inspecciona un certificado digital .p12/.pfx y también reporta si el servidor
 * ya cuenta con un certificado maestro configurado en variables de entorno.
 */
export const inspectDianCertificateServerFn = createServerFn({ method: "POST" })
  .validator((d: InspectCertificatePayload) => d)
  .handler(async ({ data }): Promise<InspectCertificateResult> => {
    const hasServerDefaultCert = Boolean(
      process.env.DIAN_CERT_P12_BASE64 && process.env.DIAN_CERT_PASSWORD !== undefined,
    );

    if (!data.p12Base64) {
      return {
        ok: hasServerDefaultCert,
        hasServerDefaultCert,
        error: hasServerDefaultCert ? undefined : "Selecciona un archivo .p12 o .pfx.",
      };
    }

    try {
      const info = extractPkcs12Credentials(data.p12Base64, data.password);
      return {
        ok: true,
        subjectName: info.subjectName,
        issuerName: info.issuerName,
        validTo: info.validTo,
        hasServerDefaultCert,
      };
    } catch (err: any) {
      const msg = String(err?.message || "");
      const isBadPassword = /mac|password|pkcs12|decrypt/i.test(msg);
      return {
        ok: false,
        hasServerDefaultCert,
        error: isBadPassword
          ? "La contraseña del certificado digital .p12 / .pfx es incorrecta."
          : `No se pudo leer el certificado .p12: ${msg}`,
      };
    }
  });

/**
 * Descarga el XML oficial firmado directamente desde WcfDianCustomerServices.svc (GetXmlByDocumentKey)
 * usando Certificado Digital (.p12 / .pfx), extrae todos los ítems comprados y construye al instante
 * el PDF vectorial de Representación Gráfica UBL 2.1 sin Cloudflare ni ventanas externas.
 */
export const downloadDianInvoiceViaSoapServerFn = createServerFn({ method: "POST" })
  .validator((d: DownloadSoapDianPayload) => d)
  .handler(async ({ data }): Promise<DownloadSoapDianResult> => {
    const cleanCufe = String(data.cufe || "").trim();
    if (!/^[0-9a-fA-F-]{32,128}$/.test(cleanCufe)) {
      return { ok: false, error: "El código CUFE/CUDE no tiene formato válido." };
    }

    const p12B64 = (data.p12Base64 || process.env.DIAN_CERT_P12_BASE64 || "").trim();
    const certPwd =
      data.p12Base64 !== undefined && data.p12Base64 !== ""
        ? data.certPassword || ""
        : process.env.DIAN_CERT_PASSWORD || "";

    if (!p12B64) {
      return {
        ok: false,
        error: "Conecta primero tu Certificado Digital (.p12 / .pfx) para consultar el Web Service SOAP de la DIAN.",
      };
    }

    let creds: ParsedDianCertificateInfo;
    try {
      creds = extractPkcs12Credentials(p12B64, certPwd);
    } catch (err: any) {
      return {
        ok: false,
        error: `Certificado .p12 inválido o clave incorrecta: ${String(err?.message || err)}`,
      };
    }

    const endpointUrl =
      data.environment === "habilitacion"
        ? "https://vpfe-hab.dian.gov.co/WcfDianCustomerServices.svc"
        : "https://vpfe.dian.gov.co/WcfDianCustomerServices.svc";

    const operations = [
      {
        action: "http://wcf.dian.colombia/IWcfDianCustomerServices/GetXmlByDocumentKey",
        body: `<wcf:GetXmlByDocumentKey><wcf:trackId>${cleanCufe}</wcf:trackId></wcf:GetXmlByDocumentKey>`,
        b64Tags: ["XmlBytesBase64", "ZipBytesBase64"],
      },
      {
        action: "http://wcf.dian.colombia/IWcfDianCustomerServices/GetStatusZip",
        body: `<wcf:GetStatusZip><wcf:trackId>${cleanCufe}</wcf:trackId></wcf:GetStatusZip>`,
        b64Tags: ["XmlBytesBase64", "ZipBytesBase64", "ContentFile"],
      },
    ];

    let lastDianMessage = "";

    for (const op of operations) {
      try {
        const soapEnvelope = buildSignedDianSoapEnvelope({
          action: op.action,
          endpointUrl,
          bodyInnerXml: op.body,
          certDerBase64: creds.certDerBase64,
          privateKeyPem: creds.privateKeyPem,
        });

        const res = await fetch(endpointUrl, {
          method: "POST",
          headers: {
            "Content-Type": `application/soap+xml;charset=UTF-8;action="${op.action}"`,
            Accept: "application/soap+xml, text/xml, */*",
          },
          body: soapEnvelope,
        });

        const respXml = await res.text();
        const dianMsg =
          extractSoapTagValue(respXml, "Message") ||
          extractSoapTagValue(respXml, "StatusMessage") ||
          extractSoapTagValue(respXml, "Reason") ||
          extractSoapTagValue(respXml, "Text");
        if (dianMsg) lastDianMessage = dianMsg.replace(/<[^>]+>/g, " ").trim();

        let payloadB64 = "";
        for (const tag of op.b64Tags) {
          const val = extractSoapTagValue(respXml, tag);
          if (val && !/i:nil\s*=\s*["']true["']/i.test(val) && val.length > 32) {
            payloadB64 = val.replace(/\s+/g, "");
            break;
          }
        }

        if (!payloadB64) continue;

        const rawBuf = new Uint8Array(Buffer.from(payloadB64, "base64"));
        let xmlText = "";
        let embeddedPdfBytes: Uint8Array | null = null;

        // Verificar si viene comprimido en ZIP (PK\x03\x04) o XML directo
        if (
          rawBuf.byteLength > 4 &&
          rawBuf[0] === 0x50 &&
          rawBuf[1] === 0x4b &&
          rawBuf[2] === 0x03 &&
          rawBuf[3] === 0x04
        ) {
          const entries = unpackZipEntriesSync(rawBuf);
          for (const e of entries) {
            const lower = e.fileName.toLowerCase();
            if (lower.endsWith(".pdf") && !embeddedPdfBytes) {
              embeddedPdfBytes = e.data;
            } else if (lower.endsWith(".xml") && !xmlText) {
              xmlText = new TextDecoder("utf-8").decode(e.data);
            }
          }
        } else {
          xmlText = new TextDecoder("utf-8").decode(rawBuf);
        }

        const ublDetail = xmlText ? parseDianUblInvoiceDetail(xmlText) : null;

        if (embeddedPdfBytes) {
          const dec = await decryptPdfNativeBytes(embeddedPdfBytes, data.passwords || []);
          return {
            ok: true,
            base64Pdf: Buffer.from(dec.pdfBytes).toString("base64"),
            rawXml: xmlText || undefined,
            ublDetail: ublDetail || undefined,
            filename: data.filename || `${ublDetail?.id || "Factura_DIAN"}_SIN_CLAVE.pdf`,
            source: "dian_soap_native_pdf",
          };
        }

        if (ublDetail) {
          const pdfBytes = generateUblInvoicePdfBytes(ublDetail);
          return {
            ok: true,
            base64Pdf: Buffer.from(pdfBytes).toString("base64"),
            rawXml: xmlText,
            ublDetail,
            filename: data.filename || `${ublDetail.id || "Factura_DIAN"}_UBL_SIN_CLAVE.pdf`,
            source: "dian_soap_ubl_pdf",
          };
        }
      } catch (err: any) {
        lastDianMessage = String(err?.message || err);
      }
    }

    return {
      ok: false,
      error: lastDianMessage
        ? `Respuesta DIAN Web Service: ${lastDianMessage}`
        : "La DIAN no retornó el XML para este CUFE con el certificado actual (verifica que el certificado corresponda al NIT emisor/adquiriente autorizado en producción).",
    };
  });
