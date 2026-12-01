import { createServerFn } from "@tanstack/react-start";
import tls from "node:tls";
import net from "node:net";
import { inflateRawSync } from "node:zlib";
import { decryptPdfNativeBytes } from "./pdf-native-decrypt.ts";
import { parseDianUblInvoiceDetail, type UblInvoiceDetail } from "./parse-dian-ubl-detail.ts";
import { generateUblInvoicePdfBytes } from "./ubl-invoice-pdf.ts";

/**
 * Conector IMAPS (TLS Puerto 993) para Buzones de Recepción de Facturación Electrónica DIAN
 * (Gmail, Google Workspace, Microsoft 365 / Outlook, Zoho, Hostinger, cPanel).
 * Extrae paquetes .ZIP (AttachedDocument XML + Representación Gráfica PDF del proveedor),
 * elimina cualquier clave NIT y los vincula automáticamente por CUFE en el Conciliador.
 */

export interface ImapSyncPayload {
  email: string;
  appPassword: string;
  imapHost?: string;
  daysBack?: number;
  maxMessages?: number;
  targetCufes?: string[];
  candidatePasswords?: string[];
}

export interface ImapExtractedInvoice {
  cufe: string;
  docId: string;
  filename: string;
  base64Pdf: string;
  hasNativeSupplierPdf: boolean;
  ublDetail?: UblInvoiceDetail;
}

export interface ImapSyncResult {
  ok: boolean;
  scannedMessages?: number;
  invoices?: ImapExtractedInvoice[];
  error?: string;
}

export function resolveImapHostForEmail(email: string, customHost?: string): string {
  const cleanCustom = (customHost || "").trim().toLowerCase();
  if (cleanCustom) return cleanCustom;
  const domain = (email.split("@")[1] || "").trim().toLowerCase();
  if (domain === "gmail.com" || domain === "googlemail.com") return "imap.gmail.com";
  if (
    domain === "outlook.com" ||
    domain === "hotmail.com" ||
    domain === "live.com" ||
    domain.endsWith(".onmicrosoft.com")
  ) {
    return "outlook.office365.com";
  }
  if (domain === "zoho.com" || domain === "zohomail.com") return "imap.zoho.com";
  if (domain.includes("yahoo.")) return "imap.mail.yahoo.com";
  if (domain === "icloud.com" || domain === "me.com") return "imap.mail.me.com";
  return domain ? `imap.${domain}` : "";
}

function isSafePublicImapHost(host: string): boolean {
  const clean = (host || "").trim().toLowerCase();
  if (!clean || clean === "localhost" || clean.endsWith(".local") || clean.endsWith(".internal")) {
    return false;
  }
  if (net.isIP(clean)) {
    if (
      clean.startsWith("10.") ||
      clean.startsWith("127.") ||
      clean.startsWith("192.168.") ||
      clean.startsWith("169.254.") ||
      clean === "::1" ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(clean)
    ) {
      return false;
    }
  }
  return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean);
}

function escapeImapQuoted(val: string): string {
  return `"${(val || "").replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function formatImapSinceDate(daysBack: number): string {
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const d = new Date(Date.now() - Math.max(1, daysBack) * 24 * 60 * 60 * 1000);
  return `${d.getUTCDate()}-${months[d.getUTCMonth()]}-${d.getUTCFullYear()}`;
}

class MinimalImapTlsSession {
  private socket: tls.TLSSocket;
  private buffer = "";
  private tagCounter = 1;
  private waiter: {
    tag: string;
    resolve: (raw: string) => void;
    reject: (err: Error) => void;
  } | null = null;
  private greeted = false;
  private greetWaiter: (() => void) | null = null;

  constructor(socket: tls.TLSSocket) {
    this.socket = socket;
    socket.setEncoding("latin1");
    socket.on("data", (chunk: string) => {
      this.buffer += chunk;
      if (!this.greeted && /\* OK/i.test(this.buffer)) {
        this.greeted = true;
        this.buffer = "";
        if (this.greetWaiter) {
          const fn = this.greetWaiter;
          this.greetWaiter = null;
          fn();
        }
        return;
      }
      this.checkWaiter();
    });
    socket.on("error", (err) => {
      if (this.waiter) {
        const w = this.waiter;
        this.waiter = null;
        w.reject(err);
      }
    });
  }

  static async connect(host: string, timeoutMs = 15000): Promise<MinimalImapTlsSession> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Tiempo de espera agotado conectando a ${host}:993.`));
      }, timeoutMs);

      const sock = tls.connect(
        {
          host,
          port: 993,
          servername: host,
          rejectUnauthorized: true,
        },
        () => {
          const sess = new MinimalImapTlsSession(sock);
          if (sess.greeted) {
            clearTimeout(timer);
            resolve(sess);
          } else {
            sess.greetWaiter = () => {
              clearTimeout(timer);
              resolve(sess);
            };
          }
        },
      );

      sock.once("error", (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  }

  private checkWaiter() {
    if (!this.waiter) return;
    const { tag } = this.waiter;
    const re = new RegExp(`(?:^|\\r?\\n)${tag} (OK|NO|BAD)([^\\r\\n]*)\\r?\\n`, "i");
    const m = re.exec(this.buffer);
    if (!m) return;

    const status = m[1].toUpperCase();
    const msg = (m[2] || "").trim();
    const fullResponse = this.buffer;
    this.buffer = "";
    const w = this.waiter;
    this.waiter = null;

    if (status === "OK") {
      w.resolve(fullResponse);
    } else {
      w.reject(new Error(`IMAP ${status}: ${msg}`));
    }
  }

  async command(cmd: string, timeoutMs = 15000): Promise<string> {
    const tag = `A${String(this.tagCounter++).padStart(4, "0")}`;
    this.buffer = "";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiter = null;
        reject(new Error(`Tiempo agotado en comando IMAP (${cmd.split(" ")[0]}).`));
      }, timeoutMs);

      this.waiter = {
        tag,
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      };

      this.socket.write(`${tag} ${cmd}\r\n`, "latin1");
    });
  }

  close() {
    try {
      this.socket.end();
      this.socket.destroy();
    } catch {}
  }
}

function unpackZipAttachmentSync(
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
        out.push({ fileName, data: new Uint8Array(inflateRawSync(slice)) });
      }
    } catch {}
  }
  return out;
}

function extractBase64AttachmentsFromMime(
  rawMimeLatin1: string,
): Array<{ fileName: string; bytes: Uint8Array }> {
  const results: Array<{ fileName: string; bytes: Uint8Array }> = [];

  // Dividir por bloques MIME con Content-Disposition o Content-Type que tengan nombre .zip/.pdf/.xml
  const partRegex =
    /Content-(?:Type|Disposition):[\s\S]{0,450}?(?:name|filename)\*?=(?:"([^"]+)"|([^\r\n;]+))[\s\S]*?\r?\n\r?\n([\s\S]*?)(?=\r?\n--[^\r\n]+|$)/gi;

  let m: RegExpExecArray | null;
  while ((m = partRegex.exec(rawMimeLatin1)) !== null) {
    const rawName = (m[1] || m[2] || "").trim().replace(/^UTF-8''/i, "");
    let decodedName = rawName;
    try {
      decodedName = decodeURIComponent(rawName);
    } catch {}
    const lower = decodedName.toLowerCase();
    if (!lower.endsWith(".zip") && !lower.endsWith(".pdf") && !lower.endsWith(".xml")) {
      continue;
    }

    const headerChunk = m[0].slice(0, m[0].indexOf("\n\n") > 0 ? m[0].indexOf("\n\n") : 500);
    const bodyChunk = (m[3] || "").trim();
    if (!bodyChunk) continue;

    if (/Content-Transfer-Encoding:\s*base64/i.test(headerChunk) || /^[A-Za-z0-9+/=\r\n]+$/.test(bodyChunk.slice(0, 200))) {
      const cleanB64 = bodyChunk.replace(/[^A-Za-z0-9+/=]/g, "");
      if (cleanB64.length > 32) {
        results.push({
          fileName: decodedName,
          bytes: new Uint8Array(Buffer.from(cleanB64, "base64")),
        });
      }
    }
  }

  return results;
}

export const syncImapInvoicesServerFn = createServerFn({ method: "POST" })
  .validator((d: ImapSyncPayload) => d)
  .handler(async ({ data }): Promise<ImapSyncResult> => {
    const email = (data.email || "").trim();
    const appPassword = (data.appPassword || "").replace(/\s+/g, "");
    if (!email || !email.includes("@") || !appPassword) {
      return {
        ok: false,
        error: "Ingresa el correo del buzón de facturación y su contraseña / clave de aplicación.",
      };
    }

    const host = resolveImapHostForEmail(email, data.imapHost);
    if (!isSafePublicImapHost(host)) {
      return {
        ok: false,
        error: "Servidor IMAP inválido. Ejemplo válido: imap.gmail.com o outlook.office365.com.",
      };
    }

    const targetCufeSet =
      data.targetCufes && data.targetCufes.length > 0
        ? new Set(data.targetCufes.map((c) => c.trim().toLowerCase()).filter(Boolean))
        : null;

    let session: MinimalImapTlsSession | null = null;
    try {
      session = await MinimalImapTlsSession.connect(host, 14000);
      await session.command(`LOGIN ${escapeImapQuoted(email)} ${escapeImapQuoted(appPassword)}`, 12000);
      await session.command("SELECT INBOX", 10000);

      const sinceStr = formatImapSinceDate(data.daysBack || 45);
      const searchResp = await session.command(`SEARCH SINCE ${sinceStr}`, 12000);
      const searchLine = searchResp
        .split(/\r?\n/)
        .find((l) => l.trim().toUpperCase().startsWith("* SEARCH"));

      const msgIds = searchLine
        ? searchLine
            .replace(/^\*\s*SEARCH\s*/i, "")
            .trim()
            .split(/\s+/)
            .filter((x) => /^\d+$/.test(x))
        : [];

      const maxScan = Math.min(data.maxMessages || 45, 70);
      const recentIds = msgIds.slice(-maxScan).reverse();

      const extractedMap = new Map<string, ImapExtractedInvoice>();

      for (const seqId of recentIds) {
        // 1. Inspeccionar primero BODYSTRUCTURE ligero para descargar solo correos que traigan .zip / .xml / .pdf
        const structResp = await session
          .command(`FETCH ${seqId} (BODYSTRUCTURE BODY.PEEK[HEADER.FIELDS (SUBJECT)])`, 8000)
          .catch(() => "");
        if (!/\.zip|\.xml|\.pdf|application\/zip|application\/pdf/i.test(structResp)) {
          continue;
        }

        const rawResp = await session.command(`FETCH ${seqId} (BODY.PEEK[])`, 14000).catch(() => "");
        if (!rawResp) continue;

        const attachments = extractBase64AttachmentsFromMime(rawResp);
        if (attachments.length === 0) continue;

        let foundXmlText = "";
        let foundPdfBytes: Uint8Array | null = null;
        let foundPdfName = "";

        for (const att of attachments) {
          const lower = att.fileName.toLowerCase();
          if (lower.endsWith(".zip")) {
            const inner = unpackZipAttachmentSync(att.bytes);
            for (const entry of inner) {
              const elow = entry.fileName.toLowerCase();
              if (elow.endsWith(".pdf") && !foundPdfBytes) {
                foundPdfBytes = entry.data;
                foundPdfName = entry.fileName.split(/[\\/]/).pop() || "Factura.pdf";
              } else if (elow.endsWith(".xml") && !foundXmlText) {
                foundXmlText = new TextDecoder("utf-8").decode(entry.data);
              }
            }
          } else if (lower.endsWith(".pdf") && !foundPdfBytes) {
            foundPdfBytes = att.bytes;
            foundPdfName = att.fileName;
          } else if (lower.endsWith(".xml") && !foundXmlText) {
            foundXmlText = new TextDecoder("utf-8").decode(att.bytes);
          }
        }

        const ublDetail = foundXmlText ? parseDianUblInvoiceDetail(foundXmlText) : null;
        const cufe = (ublDetail?.cufe || "").trim().toLowerCase();

        // Si tenemos filtro de CUFEs del reporte DIAN y el XML tiene CUFE que no pertenece al período, saltar
        if (cufe && targetCufeSet && targetCufeSet.size > 0 && !targetCufeSet.has(cufe)) {
          continue;
        }

        const docId = ublDetail?.id || foundPdfName.replace(/\.pdf$/i, "") || "Factura_Buzon";
        const key = cufe || docId.toLowerCase();
        if (extractedMap.has(key)) continue;

        if (foundPdfBytes) {
          const dec = await decryptPdfNativeBytes(foundPdfBytes, data.candidatePasswords || []);
          extractedMap.set(key, {
            cufe,
            docId,
            filename: `${docId}_SIN_CLAVE.pdf`,
            base64Pdf: Buffer.from(dec.pdfBytes).toString("base64"),
            hasNativeSupplierPdf: true,
            ublDetail: ublDetail || undefined,
          });
        } else if (ublDetail) {
          const generatedPdf = generateUblInvoicePdfBytes(ublDetail);
          extractedMap.set(key, {
            cufe,
            docId,
            filename: `${docId}_UBL_SIN_CLAVE.pdf`,
            base64Pdf: Buffer.from(generatedPdf).toString("base64"),
            hasNativeSupplierPdf: false,
            ublDetail,
          });
        }
      }

      await session.command("LOGOUT", 4000).catch(() => {});
      session.close();

      return {
        ok: true,
        scannedMessages: recentIds.length,
        invoices: [...extractedMap.values()],
      };
    } catch (err: any) {
      if (session) session.close();
      const rawMsg = String(err?.message || err);
      const isAuthErr = /authenticationfailed|invalid credentials|login failed|imap no/i.test(rawMsg);
      return {
        ok: false,
        error: isAuthErr
          ? "Credenciales IMAP rechazadas. En Gmail o Microsoft 365 usa una 'Contraseña de aplicación' (16 caracteres) con IMAP habilitado."
          : `No se pudo sincronizar el buzón (${host}): ${rawMsg}`,
      };
    }
  });
