import { createServerFn } from "@tanstack/react-start";
import { createHash } from "node:crypto";
import { getSql } from "./db.ts";
import type { HistoryEntry } from "./history-store.ts";
import { verifyTributoToken } from "./tributo-auth.ts";

interface FetchHistoryPayload {
  userId: string;
  authToken?: string;
}

interface SaveHistoryPayload {
  userId: string;
  userEmail?: string;
  authToken?: string;
  entry: HistoryEntry;
}

interface DeleteHistoryPayload {
  id: string;
  userId: string;
  authToken?: string;
}

interface ClearHistoryPayload {
  userId: string;
  authToken?: string;
}

interface CloudStatusPayload {
  userId?: string;
  authToken?: string;
}

const VERIFIED_TOKEN_CACHE_TTL_MS = 5 * 60 * 1000;
const verifiedTokenCache = new Map<string, { userKey: string; expiresAt: number }>();

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Verifica criptográficamente el token SSO de TributoApp en el servidor
 * y extrae la identidad real del usuario autenticado para impedir suplantación de userId.
 */
export async function resolveVerifiedServerUser(
  claimedUserId?: string,
  authToken?: string,
): Promise<{ ok: boolean; userKey: string; error?: string }> {
  const cleanClaimed = (claimedUserId || "").trim().toLowerCase();
  const cleanToken = (authToken || "").trim();
  const isDeployedProd = Boolean(typeof process !== "undefined" && process.env.VERCEL);

  if (cleanToken) {
    const now = Date.now();
    // Limpieza ligera de entradas expiradas
    if (verifiedTokenCache.size > 200) {
      for (const [k, v] of verifiedTokenCache) {
        if (v.expiresAt <= now) verifiedTokenCache.delete(k);
      }
    }

    const tokenHash = hashToken(cleanToken);
    const cached = verifiedTokenCache.get(tokenHash);
    if (cached && cached.expiresAt > now) {
      return { ok: true, userKey: cached.userKey };
    }

    const verified = await verifyTributoToken(cleanToken);
    if (!verified.success || !verified.session?.valid || !verified.session.user) {
      return {
        ok: false,
        userKey: "",
        error: verified.error || "Sesión SSO no válida o expirada",
      };
    }

    const u = verified.session.user;
    const realKey =
      (typeof u.email === "string" && u.email.trim()
        ? u.email.trim().toLowerCase()
        : u.id != null
          ? String(u.id).trim().toLowerCase()
          : "") || cleanClaimed;

    if (!realKey) {
      return { ok: false, userKey: "", error: "No se pudo determinar el usuario del token" };
    }

    verifiedTokenCache.set(tokenHash, {
      userKey: realKey,
      expiresAt: now + VERIFIED_TOKEN_CACHE_TTL_MS,
    });
    return { ok: true, userKey: realKey };
  }

  // En producción desplegada (Vercel), exigir siempre token verificado para operaciones de datos
  if (isDeployedProd) {
    return {
      ok: false,
      userKey: "",
      error: "Autenticación requerida para acceder al historial en la nube",
    };
  }

  // En desarrollo local / PGLite offline permitir el identificador local no vacío
  if (!cleanClaimed || cleanClaimed === "invitado") {
    return { ok: false, userKey: "", error: "Usuario local requerido" };
  }
  return { ok: true, userKey: cleanClaimed };
}

export interface CloudStatusResult {
  success: boolean;
  isConfigured: boolean;
  provider: string;
  mode: "persistent" | "ephemeral" | "error";
  userEntriesCount: number;
  hasDatabaseUrl: boolean;
  error?: string;
}

let tableReadyPromise: Promise<void> | null = null;

/**
 * Asegura que la tabla de historial exista en cualquier backend SQL (Neon, Supabase, Postgres o PGLite)
 * sin requerir pasos manuales de migración en consola.
 */
async function ensureHistoryTableReady(sql: any): Promise<void> {
  if (tableReadyPromise) return tableReadyPromise;

  tableReadyPromise = (async () => {
    try {
      await sql`
        CREATE TABLE IF NOT EXISTS historial_conciliaciones (
          id TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          user_email TEXT,
          company_nit TEXT,
          company_name TEXT,
          period_label TEXT,
          dian_name TEXT,
          mov_name TEXT,
          entry_timestamp BIGINT NOT NULL,
          totals JSONB NOT NULL,
          result JSONB NOT NULL,
          reviews JSONB,
          created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
      `;
      await sql`
        CREATE INDEX IF NOT EXISTS idx_historial_conciliaciones_user_ts 
          ON historial_conciliaciones (user_id, entry_timestamp DESC);
      `;
    } catch (err) {
      console.warn("[history-server] Auto-creación de tabla historial_conciliaciones:", err);
      tableReadyPromise = null;
    }
  })();

  return tableReadyPromise;
}

/**
 * Obtiene el diagnóstico del estado de la base de datos en la nube y la persistencia activa.
 */
export const getCloudStatusServerFn = createServerFn({ method: "POST" })
  .validator((d: CloudStatusPayload) => d)
  .handler(async ({ data }): Promise<CloudStatusResult> => {
    const rawDatabaseUrl =
      typeof process !== "undefined" ? process.env.DATABASE_URL : undefined;
    const hasDatabaseUrl = Boolean(rawDatabaseUrl && rawDatabaseUrl.trim());
    const isVercel = Boolean(typeof process !== "undefined" && process.env.VERCEL);

    try {
      const sql = await getSql();
      await ensureHistoryTableReady(sql);

      let userEntriesCount = 0;
      if (data.userId && data.userId.trim()) {
        const authRes = await resolveVerifiedServerUser(data.userId, data.authToken);
        if (authRes.ok && authRes.userKey) {
          const countRes = await sql<{ count: string | number }>`
            SELECT count(*) as count FROM historial_conciliaciones WHERE user_id = ${authRes.userKey}
          `;
          userEntriesCount = Number(countRes[0]?.count || 0);
        }
      }

      return {
        success: true,
        isConfigured: hasDatabaseUrl,
        provider: hasDatabaseUrl
          ? "PostgreSQL / Neon (Multi-Dispositivo)"
          : isVercel
            ? "PGLite Efímero (Memoria Vercel)"
            : "PGLite (Local Dev)",
        mode: hasDatabaseUrl ? "persistent" : "ephemeral",
        userEntriesCount,
        hasDatabaseUrl,
      };
    } catch (err: any) {
      return {
        success: false,
        isConfigured: hasDatabaseUrl,
        provider: hasDatabaseUrl ? "PostgreSQL / Neon (Error)" : "Desconectado",
        mode: "error",
        userEntriesCount: 0,
        hasDatabaseUrl,
        error: err?.message || "Error al conectar con la base de datos",
      };
    }
  });

/**
 * Obtiene el historial de conciliaciones de la base de datos (Neon/Postgres/PGLite)
 * aislado estrictamente por el identificador verificado del usuario activo.
 */
export const getUserHistoryServerFn = createServerFn({ method: "POST" })
  .validator((d: FetchHistoryPayload) => d)
  .handler(async ({ data }) => {
    const authRes = await resolveVerifiedServerUser(data.userId, data.authToken);
    if (!authRes.ok || !authRes.userKey) return [];

    try {
      const sql = await getSql();
      await ensureHistoryTableReady(sql);
      const normalizedUserId = authRes.userKey;

      const rows = await sql<{
        id: string;
        user_id: string;
        user_email: string | null;
        company_nit: string | null;
        company_name: string | null;
        period_label: string | null;
        dian_name: string | null;
        mov_name: string | null;
        entry_timestamp: number | string;
        totals: any;
        result: any;
        reviews: any;
      }>`
        SELECT id, user_id, user_email, company_nit, company_name, period_label,
               dian_name, mov_name, entry_timestamp, totals, result, reviews
        FROM historial_conciliaciones
        WHERE user_id = ${normalizedUserId}
        ORDER BY entry_timestamp DESC
        LIMIT 50
      `;

      return rows.map((r) => {
        let parsedTotals = r.totals;
        if (typeof parsedTotals === "string") {
          try {
            parsedTotals = JSON.parse(parsedTotals);
          } catch {}
        }

        let parsedResult = r.result;
        if (typeof parsedResult === "string") {
          try {
            parsedResult = JSON.parse(parsedResult);
          } catch {}
        }

        let parsedReviews = r.reviews;
        if (typeof parsedReviews === "string") {
          try {
            parsedReviews = JSON.parse(parsedReviews);
          } catch {}
        }

        return {
          id: r.id,
          timestamp: Number(r.entry_timestamp),
          company: {
            nit: r.company_nit || "",
            nombre: r.company_name || "",
          },
          periodLabel: r.period_label || "",
          dianName: r.dian_name || "",
          movName: r.mov_name || "",
          totals: parsedTotals,
          result: parsedResult,
          reviews: parsedReviews || undefined,
        };
      }) as HistoryEntry[];
    } catch (err) {
      console.error("[history-server] Error al consultar historial en la nube:", err);
      return [];
    }
  });

/**
 * Guarda o actualiza una sesión de conciliación en la nube para el usuario autenticado.
 */
export const saveUserHistoryServerFn = createServerFn({ method: "POST" })
  .validator((d: SaveHistoryPayload) => d)
  .handler(async ({ data }) => {
    const { userEmail, entry } = data;
    const authRes = await resolveVerifiedServerUser(data.userId, data.authToken);
    if (!authRes.ok || !authRes.userKey) {
      return { success: false, error: authRes.error || "No autorizado" };
    }

    try {
      const sql = await getSql();
      await ensureHistoryTableReady(sql);
      const normalizedUserId = authRes.userKey;
      const totalsJson = JSON.stringify(entry.totals || {});
      const resultJson = JSON.stringify(entry.result || {});
      const reviewsJson = entry.reviews ? JSON.stringify(entry.reviews) : null;

      const companyNit = entry.company?.nit || null;
      const companyNombre = entry.company?.nombre || null;

      await sql`
        INSERT INTO historial_conciliaciones (
          id, user_id, user_email, company_nit, company_name, period_label,
          dian_name, mov_name, entry_timestamp, totals, result, reviews, updated_at
        ) VALUES (
          ${entry.id},
          ${normalizedUserId},
          ${userEmail || (normalizedUserId.includes("@") ? normalizedUserId : null)},
          ${companyNit},
          ${companyNombre},
          ${entry.periodLabel || null},
          ${entry.dianName || null},
          ${entry.movName || null},
          ${entry.timestamp},
          ${totalsJson}::jsonb,
          ${resultJson}::jsonb,
          ${reviewsJson}::jsonb,
          now()
        )
        ON CONFLICT (id) DO UPDATE SET
          company_nit = EXCLUDED.company_nit,
          company_name = EXCLUDED.company_name,
          period_label = EXCLUDED.period_label,
          dian_name = EXCLUDED.dian_name,
          mov_name = EXCLUDED.mov_name,
          entry_timestamp = EXCLUDED.entry_timestamp,
          totals = EXCLUDED.totals,
          result = EXCLUDED.result,
          reviews = EXCLUDED.reviews,
          updated_at = now()
        WHERE historial_conciliaciones.user_id = EXCLUDED.user_id
      `;

      return { success: true };
    } catch (err: any) {
      console.error("[history-server] Error al persistir sesión en la nube:", err);
      return { success: false, error: err?.message || "Error al guardar en BD" };
    }
  });

/**
 * Elimina una sesión del historial en la nube por su ID y usuario verificado.
 */
export const deleteUserHistoryServerFn = createServerFn({ method: "POST" })
  .validator((d: DeleteHistoryPayload) => d)
  .handler(async ({ data }) => {
    const { id } = data;
    if (!id) return { success: false };
    const authRes = await resolveVerifiedServerUser(data.userId, data.authToken);
    if (!authRes.ok || !authRes.userKey) {
      return { success: false, error: authRes.error || "No autorizado" };
    }

    try {
      const sql = await getSql();
      await ensureHistoryTableReady(sql);
      const normalizedUserId = authRes.userKey;

      await sql`
        DELETE FROM historial_conciliaciones
        WHERE id = ${id} AND user_id = ${normalizedUserId}
      `;
      return { success: true };
    } catch (err: any) {
      console.error("[history-server] Error al eliminar sesión de la nube:", err);
      return { success: false, error: err?.message };
    }
  });

/**
 * Elimina todo el historial del usuario verificado en la nube.
 */
export const clearUserHistoryServerFn = createServerFn({ method: "POST" })
  .validator((d: ClearHistoryPayload) => d)
  .handler(async ({ data }) => {
    const authRes = await resolveVerifiedServerUser(data.userId, data.authToken);
    if (!authRes.ok || !authRes.userKey) {
      return { success: false, error: authRes.error || "No autorizado" };
    }

    try {
      const sql = await getSql();
      await ensureHistoryTableReady(sql);
      const normalizedUserId = authRes.userKey;

      await sql`
        DELETE FROM historial_conciliaciones
        WHERE user_id = ${normalizedUserId}
      `;
      return { success: true };
    } catch (err: any) {
      console.error("[history-server] Error al vaciar historial en la nube:", err);
      return { success: false, error: err?.message };
    }
  });
