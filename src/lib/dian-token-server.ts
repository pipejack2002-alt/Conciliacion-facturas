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
  tokenExpiredOrInvalid?: boolean;
  needsTokenOrVisibleCheck?: boolean;
  error?: string;
}

interface CachedDianCookieJar {
  cookieHeader: string;
  expiresAt: number;
}

const dianCookieCache = new Map<string, CachedDianCookieJar>();
const DIAN_COOKIE_TTL_MS = 25 * 60 * 1000;

/**
 * Extrae una URL oficial https://catalogo-vpfe.dian.gov.co/... incluso si el usuario
 * pegó todo el cuerpo del correo o texto alrededor del vínculo.
 */
export function extractDianAuthUrlFromInput(raw: string): string {
  const trimmed = (raw || "").trim();
  if (!trimmed) return "";
  const match = trimmed.match(/https:\/\/catalogo-vpfe(?:-hab)?\.dian\.gov\.co\/[^\s"'<>]+/i);
  return match ? match[0].replace(/[.,;)]+$/, "") : trimmed;
}

function isAllowedDianHost(rawUrl: string): boolean {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    return (
      u.protocol === "https:" &&
      (host === "catalogo-vpfe.dian.gov.co" ||
        host === "catalogo-vpfe-hab.dian.gov.co" ||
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

function isLoginOrErrorUrl(urlStr: string): boolean {
  try {
    const p = new URL(urlStr).pathname.toLowerCase();
    return (
      p.includes("/user/login") ||
      p.includes("/user/companylogin") ||
      p.includes("/user/personlogin") ||
      p.includes("/user/authtokenerror") ||
      p.endsWith("/error")
    );
  } catch {
    return false;
  }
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

function hasAuthenticatedCookie(jar: Map<string, string>): boolean {
  for (const k of jar.keys()) {
    const lower = k.toLowerCase();
    if (
      lower.includes("aspnet") ||
      lower.includes("auth") ||
      lower.includes("session") ||
      lower.includes("identity") ||
      lower.includes("token")
    ) {
      return true;
    }
  }
  return false;
}

async function resolveDianSessionCookieHeader(tokenInput: string): Promise<{
  cookieHeader?: string;
  gatedByCloudflare?: boolean;
  tokenExpiredOrInvalid?: boolean;
}> {
  const extracted = extractDianAuthUrlFromInput(tokenInput);
  if (!extracted || !isAllowedDianHost(extracted)) {
    return { tokenExpiredOrInvalid: true };
  }

  const hash = createHash("sha256").update(extracted).digest("hex");
  const cached = dianCookieCache.get(hash);
  if (cached && cached.expiresAt > Date.now()) {
    return { cookieHeader: cached.cookieHeader };
  }

  const jar = new Map<string, string>();
  let currentUrl = extracted;
  let landedOnLogin = false;

  for (let hop = 0; hop < 6; hop++) {
    if (!isAllowedDianHost(currentUrl)) break;
    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "es-CO,es;q=0.9",
        ...(jar.size > 0 ? { Cookie: serializeCookieJar(jar) } : {}),
      },
    });

    collectSetCookies(res, jar);

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) break;
      const nextUrl = new URL(loc, currentUrl).href;
      if (isLoginOrErrorUrl(nextUrl)) {
        landedOnLogin = true;
        break;
      }
      currentUrl = nextUrl;
      continue;
    }

    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("text/html")) {
      const text = (await res.text()).slice(0, 6144);
      if (isCloudflareChallengeResponse(res, text)) {
        return { gatedByCloudflare: true };
      }
      if (
        isLoginOrErrorUrl(currentUrl) ||
        /token.*expirad|token.*inv[aá]lid|acceso no autorizado/i.test(text)
      ) {
        landedOnLogin = true;
      }
    } else if (isCloudflareChallengeResponse(res)) {
      return { gatedByCloudflare: true };
    }
    break;
  }

  if (landedOnLogin || !hasAuthenticatedCookie(jar)) {
    dianCookieCache.delete(hash);
    return { tokenExpiredOrInvalid: true };
  }

  const cookieHeader = serializeCookieJar(jar);
  dianCookieCache.set(hash, {
    cookieHeader,
    expiresAt: Date.now() + DIAN_COOKIE_TTL_MS,
  });
  return { cookieHeader };
}

async function fetchDianDocumentBytes(
  endpointUrl: string,
  cookieHeader?: string,
): Promise<{ bytes?: Uint8Array; kind?: "pdf" | "zip"; gatedByCloudflare?: boolean; redirectedToLogin?: boolean }> {
  let currentUrl = endpointUrl;

  for (let hop = 0; hop < 5; hop++) {
    if (!isAllowedDianHost(currentUrl)) return {};
    const useCookies = Boolean(cookieHeader) && new URL(currentUrl).hostname.endsWith("dian.gov.co");

    const res = await fetch(currentUrl, {
      method: "GET",
      redirect: "manual",
      headers: {
        Accept: "application/pdf,application/zip,application/octet-stream,*/*",
        "Accept-Language": "es-CO,es;q=0.9",
        ...(useCookies ? { Cookie: cookieHeader! } : {}),
      },
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) return {};
      const nextUrl = new URL(loc, currentUrl).href;
      if (isLoginOrErrorUrl(nextUrl)) {
        return { redirectedToLogin: true };
      }
      currentUrl = nextUrl;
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

async function discoverSignedUrlsFromDetailPage(
  detailPageUrl: string,
  cookieHeader: string,
): Promise<{ urls: string[]; gatedByCloudflare?: boolean }> {
  if (!isAllowedDianHost(detailPageUrl)) return { urls: [] };
  const res = await fetch(detailPageUrl, {
    method: "GET",
    redirect: "manual",
    headers: {
      Accept: "text/html,application/xhtml+xml,*/*;q=0.8",
      "Accept-Language": "es-CO,es;q=0.9",
      Cookie: cookieHeader,
    },
  });

  if (res.status >= 300 && res.status < 400) {
    return { urls: [] };
  }

  const html = (await res.text().catch(() => "")).slice(0, 120_000);
  if (isCloudflareChallengeResponse(res, html.slice(0, 4096))) {
    return { urls: [], gatedByCloudflare: true };
  }

  const found = new Set<string>();
  const addCandidate = (raw: string) => {
    try {
      const clean = raw.replace(/&amp;/g, "&").trim();
      const full = new URL(clean, detailPageUrl).href;
      if (isAllowedDianHost(full)) found.add(full);
    } catch {}
  };

  for (const m of html.matchAll(
    /(\/?Document\/(?:DownloadPDF|GetGraphicRepresentation|DownloadDocument|DownloadZipFiles|DownloadZipFilesEquivalente|GetFile)[^'"\s<>)]*)/gi,
  )) {
    if (m[1]) addCandidate(m[1]);
  }
  for (const m of html.matchAll(/(https:\/\/[^'"\s<>)]*\.blob\.core\.windows\.net\/[^'"\s<>)]+)/gi)) {
    if (m[1]) addCandidate(m[1]);
  }

  return { urls: [...found] };
}

/**
 * Descarga y desbloquea una factura electrónica desde catalogo-vpfe.dian.gov.co
 * utilizando el enlace oficial "Token Acceso DIAN" del correo del contribuyente.
 * Nunca intenta evadir retos Cloudflare Turnstile; si el portal requiere verificación
 * o el token expiró, devuelve el diagnóstico exacto al cliente.
 */
export const downloadDianInvoiceServerFn = createServerFn({ method: "POST" })
  .validator((d: DownloadDianInvoicePayload) => d)
  .handler(async ({ data }): Promise<DownloadDianInvoiceResult> => {
    const cleanCufe = String(data.cufe || "").trim();
    if (!/^[0-9a-fA-F-]{32,128}$/.test(cleanCufe)) {
      return { ok: false, error: "CUFE inválido para consulta DIAN." };
    }

    const rawTokenInput = String(data.dianAuthTokenUrl || "").trim();
    if (!rawTokenInput) {
      return {
        ok: false,
        needsTokenOrVisibleCheck: true,
        error: "Conecta tu enlace oficial Token Acceso DIAN para descargar el PDF directamente.",
      };
    }

    try {
      const sessionRes = await resolveDianSessionCookieHeader(rawTokenInput);
      if (sessionRes.gatedByCloudflare) {
        return {
          ok: false,
          gatedByCloudflare: true,
          needsTokenOrVisibleCheck: true,
          error:
            "El firewall Cloudflare de la DIAN exige validación desde tu navegador local (bloquea IPs de servidores en la nube).",
        };
      }
      if (sessionRes.tokenExpiredOrInvalid || !sessionRes.cookieHeader) {
        return {
          ok: false,
          tokenExpiredOrInvalid: true,
          needsTokenOrVisibleCheck: true,
          error:
            "El enlace Token Acceso DIAN expiró o ya fue abierto en otro navegador. Solicita uno nuevo en la DIAN y copia el enlace del botón 'Ingrese aquí' sin abrirlo antes.",
        };
      }

      const cookieHeader = sessionRes.cookieHeader;
      const enc = encodeURIComponent(cleanCufe);
      const endpoints = [
        `https://catalogo-vpfe.dian.gov.co/Document/DownloadPDF?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/GetGraphicRepresentation?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/DownloadZipFiles?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/DownloadZipFilesEquivalente?trackId=${enc}`,
        `https://catalogo-vpfe.dian.gov.co/Document/GetFile?trackId=${enc}`,
      ];

      let sawCloudflareGate = false;
      let sawRedirectToLogin = false;

      const tryUnpackAndDecrypt = async (
        bytes: Uint8Array,
        kind: "pdf" | "zip",
      ): Promise<DownloadDianInvoiceResult | null> => {
        let pdfBytes = bytes;
        if (kind === "zip") {
          const extracted = await extractPdfsFromZipBuffer(
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
          );
          if (extracted.length === 0) return null;
          pdfBytes = extracted[0].pdfBytes;
        }
        const decrypted = await decryptPdfNativeBytes(pdfBytes, data.passwords || []);
        return {
          ok: true,
          base64Pdf: Buffer.from(decrypted.pdfBytes).toString("base64"),
          filename: data.filename || "Factura_DIAN_SIN_CLAVE.pdf",
          wasEncrypted: decrypted.wasEncrypted,
          passwordUsed: decrypted.passwordUsed,
        };
      };

      for (const url of endpoints) {
        const res = await fetchDianDocumentBytes(url, cookieHeader);
        if (res.gatedByCloudflare) {
          sawCloudflareGate = true;
          break;
        }
        if (res.redirectedToLogin) {
          sawRedirectToLogin = true;
        }
        if (res.bytes && res.kind) {
          const out = await tryUnpackAndDecrypt(res.bytes, res.kind);
          if (out) return out;
        }
      }

      // Si los endpoints directos requieren URL firmada desde la vista de detalle autenticada:
      if (!sawCloudflareGate) {
        const detailPages = [
          `https://catalogo-vpfe.dian.gov.co/Document/Details?trackId=${enc}`,
          `https://catalogo-vpfe.dian.gov.co/Document/ShowDocumentToPublic/${enc}`,
        ];
        for (const detailUrl of detailPages) {
          const discovered = await discoverSignedUrlsFromDetailPage(detailUrl, cookieHeader);
          if (discovered.gatedByCloudflare) {
            sawCloudflareGate = true;
            break;
          }
          for (const signedUrl of discovered.urls) {
            const res = await fetchDianDocumentBytes(signedUrl, cookieHeader);
            if (res.gatedByCloudflare) {
              sawCloudflareGate = true;
              break;
            }
            if (res.bytes && res.kind) {
              const out = await tryUnpackAndDecrypt(res.bytes, res.kind);
              if (out) return out;
            }
          }
          if (sawCloudflareGate) break;
        }
      }

      if (sawCloudflareGate) {
        return {
          ok: false,
          gatedByCloudflare: true,
          needsTokenOrVisibleCheck: true,
          error:
            "La DIAN bloqueó la petición desde la nube con Cloudflare Turnstile. Usa Carpeta Auto-Desbloqueo para descargarla desde tu IP local.",
        };
      }

      if (sawRedirectToLogin) {
        const hash = createHash("sha256").update(extractDianAuthUrlFromInput(rawTokenInput)).digest("hex");
        dianCookieCache.delete(hash);
        return {
          ok: false,
          tokenExpiredOrInvalid: true,
          needsTokenOrVisibleCheck: true,
          error:
            "La sesión de tu Token Acceso DIAN expiró en la DIAN. Solicita un nuevo enlace al correo y pégalo aquí.",
        };
      }

      return {
        ok: false,
        needsTokenOrVisibleCheck: true,
        error:
          "La DIAN no entregó representación gráfica PDF directa para este CUFE (puede ser un documento solo XML o de otro contribuyente).",
      };
    } catch (err: any) {
      return {
        ok: false,
        needsTokenOrVisibleCheck: true,
        error: String(err?.message || "No se pudo establecer conexión con catalogo-vpfe.dian.gov.co."),
      };
    }
  });
