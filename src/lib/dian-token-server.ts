import { createServerFn } from "@tanstack/react-start";
import { createHash } from "node:crypto";
import { decryptPdfNativeBytes } from "./pdf-native-decrypt.ts";
import { extractPdfsFromZipBuffer } from "./dian-pdf-unlocker.ts";

export interface DownloadDianInvoicePayload {
  cufe: string;
  dianAuthTokenUrl?: string;
  passwords: string[];
  filename: string;
}

export interface DownloadDianInvoiceResult {
  ok: boolean;
  base64Pdf?: string;
  filename?: string;
  wasEncrypted?: boolean;
  passwordUsed?: string | null;
  gatedByCloudflare?: boolean;
  needsTokenOrVisibleCheck?: boolean;
  error?: string;
}

interface CachedDianCookieJar {
  cookieHeader: string;
  expiresAt: number;
}

const dianCookieCache = new Map<string, CachedDianCookieJar>();
const DIAN_COOKIE_TTL_MS = 25 * 60 * 1000;

function isAllowedDianHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      u.protocol === "https:" &&
      (host === "catalogo-vpfe.dian.gov.co" ||
        host.endsWith(".dian.gov.co") ||
        host.endsWith(".blob.core.windows.net"))
    );
  } catch {
    return false;
  }
}

function hasPdfOrZipMagic(u8: Uint8Array): "pdf" | "zip" | null {
  if (!u8 || u8.byteLength < 8) return null;
  if (u8[0] === 0x50 && u8[1] === 0x4b && u8[2] === 0x03 && u8[3] === 0x04) {
    return "zip";
  }
  const limit = Math.min(u8.byteLength - 5, 1024);
  for (let i = 0; i <= limit; i++) {
    if (
      u8[i] === 0x25 &&
      u8[i + 1] === 0x50 &&
      u8[i + 2] === 0x44 &&
      u8[i + 3] === 0x46 &&
      u8[i + 4] === 0x2d
    ) {
      return "pdf";
    }
  }
  return null;
}

function isCloudflareChallengeResponse(res: Response, bodyPreview?: string): boolean {
  if (res.headers.get("cf-mitigated") === "challenge") return true;
  if (res.status === 403 || res.status === 503) {
    const server = (res.headers.get("server") || "").toLowerCase();
    if (server.includes("cloudflare")) return true;
  }
  if (bodyPreview) {
    const lower = bodyPreview.toLowerCase();
    if (
      lower.includes("cf-turnstile") ||
      lower.includes("challenges.cloudflare.com") ||
      lower.includes("just a moment...") ||
      lower.includes("_cf_chl_opt")
    ) {
      return true;
    }
  }
  return false;
}

function collectSetCookies(res: Response, jar: Map<string, string>): void {
  const anyHeaders = res.headers as unknown as { getSetCookie?: () => string[] };
  const rawList: string[] =
    typeof anyHeaders.getSetCookie === "function"
      ? anyHeaders.getSetCookie()
      : (res.headers.get("set-cookie") || "")
          .split(/,(?=\s*[A-Za-z0-9_.-]+=)/g)
          .filter(Boolean);

  for (const item of rawList) {
    const firstPair = item.split(";")[0]?.trim();
    if (!firstPair) continue;
    const eqIdx = firstPair.indexOf("=");
    if (eqIdx <= 0) continue;
    const name = firstPair.slice(0, eqIdx).trim();
    const val = firstPair.slice(eqIdx + 1).trim();
    if (name && val) {
      jar.set(name, val);
    }
  }
}

function serializeCookieJar(jar: Map<string, string>): string {
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

async function resolveDianSessionCookieHeader(
  tokenUrl: string,
): Promise<{ cookieHeader?: string; gatedByCloudflare?: boolean }> {
  const trimmed = tokenUrl.trim();
  if (!trimmed) return {};
  if (!isAllowedDianHost(trimmed)) {
    return {};
  }

  const hash = createHash("sha256").update(trimmed).digest("hex");
  const cached = dianCookieCache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    return { cookieHeader: cached.cookieHeader };
  }

  const jar = new Map<string, string>();
  let currentUrl = trimmed;

  for (let hop = 0; hop < 5; hop++) {
    if (!isAllowedDianHost(currentUrl)) break;
    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        ...(jar.size > 0 ? { Cookie: serializeCookieJar(jar) } : {}),
      },
    });

    collectSetCookies(res, jar);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) break;
      currentUrl = new URL(loc, currentUrl).href;
      continue;
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      const text = (await res.text()).slice(0, 4096);
      if (isCloudflareChallengeResponse(res, text)) {
        return { gatedByCloudflare: true };
      }
    } else if (isCloudflareChallengeResponse(res)) {
      return { gatedByCloudflare: true };
    }
    break;
  }

  if (jar.size > 0) {
    const cookieHeader = serializeCookieJar(jar);
    dianCookieCache.set(hash, {
      cookieHeader,
      expiresAt: Date.now() + DIAN_COOKIE_TTL_MS,
    });
    return { cookieHeader };
  }

  return {};
}

async function fetchDianDocumentBytes(
  endpointUrl: string,
  cookieHeader?: string,
): Promise<{ bytes?: Uint8Array; kind?: "pdf" | "zip"; gatedByCloudflare?: boolean }> {
  let currentUrl = endpointUrl;

  for (let hop = 0; hop < 4; hop++) {
    if (!isAllowedDianHost(currentUrl)) return {};
    const useCookies = cookieHeader && new URL(currentUrl).hostname.endsWith("dian.gov.co");

    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "application/pdf,application/zip,application/octet-stream,*/*",
        ...(useCookies ? { Cookie: cookieHeader } : {}),
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return {};
      currentUrl = new URL(loc, currentUrl).href;
      continue;
    }

    if (!res.ok) {
      const preview = (await res.text().catch(() => "")).slice(0, 2048);
      if (isCloudflareChallengeResponse(res, preview)) {
        return { gatedByCloudflare: true };
      }
      return {};
    }

    const buf = await res.arrayBuffer();
    const u8 = new Uint8Array(buf);
    const kind = hasPdfOrZipMagic(u8);
    if (kind) {
      return { bytes: u8, kind };
    }

    const preview = new TextDecoder("utf-8").decode(u8.subarray(0, Math.min(u8.byteLength, 2048)));
    if (isCloudflareChallengeResponse(res, preview)) {
      return { gatedByCloudflare: true };
    }
    return {};
  }

  return {};
}

/**
 * Descarga y desbloquea una factura electrónica desde los endpoints oficiales de catalogo-vpfe.dian.gov.co
 * usando el enlace legítimo "Token Acceso DIAN" del contribuyente cuando está disponible.
 * Si el portal exige verificación humana Cloudflare Turnstile, detiene el intento sin evadir el reto
 * e informa al cliente para abrir la ventana visible asistida.
 */
export const downloadDianInvoiceServerFn = createServerFn({ method: "POST" })
  .validator((d: DownloadDianInvoicePayload) => d)
  .handler(async ({ data }): Promise<DownloadDianInvoiceResult> => {
    const cleanCufe = String(data.cufe || "").trim();
    if (!/^[0-9a-fA-F-]{32,128}$/.test(cleanCufe)) {
      return { ok: false, error: "CUFE inválido para consulta DIAN." };
    }

    try {
      let cookieHeader: string | undefined;
      if (data.dianAuthTokenUrl && data.dianAuthTokenUrl.trim()) {
        const sessionRes = await resolveDianSessionCookieHeader(data.dianAuthTokenUrl);
        if (sessionRes.gatedByCloudflare) {
          return {
            ok: false,
            gatedByCloudflare: true,
            needsTokenOrVisibleCheck: true,
            error: "Cloudflare Turnstile requiere verificación visible en el navegador.",
          };
        }
        cookieHeader = sessionRes.cookieHeader;
      }

      const enc = encodeURIComponent(cleanCufe);
      const endpoints = [
        `https://catalogo-vpfe.dian.gov.co/Document/DownloadPDF?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/GetGraphicRepresentation?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/DownloadZipFilesEquivalente?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/DownloadZipFiles?trackId=${enc}`,
      ];

      let sawCloudflareGate = false;

      for (const url of endpoints) {
        const res = await fetchDianDocumentBytes(url, cookieHeader);
        if (res.gatedByCloudflare) {
          sawCloudflareGate = true;
          break;
        }
        if (res.bytes && res.kind) {
          let pdfBytes = res.bytes;
          if (res.kind === "zip") {
            const extracted = await extractPdfsFromZipBuffer(res.bytes.buffer as ArrayBuffer);
            if (extracted.length === 0) continue;
            pdfBytes = extracted[0].pdfBytes;
          }

          const decrypted = await decryptPdfNativeBytes(pdfBytes, data.passwords || []);
          const finalBytes = decrypted.pdfBytes;
          return {
            ok: true,
            base64Pdf: Buffer.from(finalBytes).toString("base64"),
            filename: data.filename || "Factura_DIAN_SIN_CLAVE.pdf",
            wasEncrypted: decrypted.wasEncrypted,
            passwordUsed: decrypted.passwordUsed,
          };
        }
      }

      return {
        ok: false,
        gatedByCloudflare: sawCloudflareGate,
        needsTokenOrVisibleCheck: true,
        error: sawCloudflareGate
          ? "La DIAN protege esta consulta con verificación humana Cloudflare Turnstile."
          : "Se requiere Token Acceso DIAN activo o descarga en ventana visible.",
      };
    } catch (err: any) {
      return {
        ok: false,
        needsTokenOrVisibleCheck: true,
        error: String(err?.message || "No se pudo conectar directamente con la DIAN."),
      };
    }
  });
