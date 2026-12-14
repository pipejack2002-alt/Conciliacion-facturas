import { useEffect, useState, useCallback, useRef, lazy, Suspense } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { UploadPanel } from "@/components/upload-panel";
import { ResultBoard } from "@/components/result-board";
import { ThemeToggle } from "@/components/theme-toggle";
import { useConciliacion } from "@/lib/store";
import { TributoAuthGuardian, TributoUserBadge } from "@/components/tributo-auth-guardian";
import { ToastHost } from "@/components/audit-chrome";
import { FileCheck, BarChart3, Landmark } from "lucide-react";
import { AppLogo } from "@/components/app-logo";
import { cn } from "@/lib/cn";

export const Route = createFileRoute("/")({ component: ProtectedConciliadorApp });

// Carga diferida (lazy loading) de módulos pesados para garantizar tiempo de carga inicial instantáneo
const DashboardBi = lazy(() =>
  import("@/components/dashboard-bi").then((m) => ({ default: m.DashboardBi }))
);
const ConciliacionBancariaView = lazy(() =>
  import("@/components/conciliacion-bancaria").then((m) => ({ default: m.ConciliacionBancariaView }))
);

import {
  type ActiveModuleId,
  STORAGE_ACTIVE_MODULE_KEY,
  getInitialActiveModule,
} from "@/lib/tab-persistence";

function ProtectedConciliadorApp() {
  return (
    <TributoAuthGuardian>
      <ConciliadorApp />
    </TributoAuthGuardian>
  );
}

function ConciliadorApp() {
  const result = useConciliacion((s) => s.result);
  const mov = useConciliacion((s) => s.mov);
  const restoreActiveSession = useConciliacion((s) => s.restoreActiveSession);
  const [activeModule, setActiveModuleState] = useState<ActiveModuleId>(getInitialActiveModule);

  const setActiveModule = useCallback((mod: ActiveModuleId) => {
    setActiveModuleState(mod);
    if (typeof window !== "undefined") {
      try {
        localStorage.setItem(STORAGE_ACTIVE_MODULE_KEY, mod);
        const url = new URL(window.location.href);
        url.searchParams.set("modulo", mod);
        window.history.replaceState(null, "", url.toString());
      } catch {
        // Silently ignore
      }
    }
  }, []);

  // Sincronizar URL inicial para que F5 siempre tenga el parámetro
  useEffect(() => {
    if (typeof window !== "undefined") {
      try {
        const url = new URL(window.location.href);
        // No pisar tokens de autenticación en tránsito
        if (url.searchParams.has("auth_token") || url.searchParams.has("token")) {
          return;
        }
        if (url.searchParams.get("modulo") !== activeModule) {
          url.searchParams.set("modulo", activeModule);
          window.history.replaceState(null, "", url.toString());
        }
      } catch {
        // Silently ignore
      }
    }
  }, [activeModule]);

  // Restaurar sesión activa una sola vez al montar el componente (evita bucles infinitos de re-render / React error #185)
  const hasRestoredRef = useRef(false);
  useEffect(() => {
    if (!hasRestoredRef.current) {
      hasRestoredRef.current = true;
      restoreActiveSession();
    }
  }, [restoreActiveSession]);

  const colaAlerts = result?.totals.cola ?? 0;

  return (
    <div className="min-h-screen bg-bg text-ink flex flex-col selection:bg-teal-soft selection:text-teal-deep">
      {/* Header Corporativo Ejecutivo */}
      <header className="sticky top-0 z-30 border-b border-line/80 glass-card shadow-xs">
        <div className="h-[2.5px] w-full bg-linear-to-r from-teal-700 via-emerald-500 to-teal-600" />
        <div className="mx-auto flex w-full max-w-[1680px] flex-wrap items-center justify-between gap-2.5 sm:gap-4 px-3 py-2.5 sm:px-6 lg:px-8">
          {/* Logo y Nombre del Conciliador */}
          <div className="flex items-center gap-3 min-w-0">
            <AppLogo className="size-9 shrink-0 shadow-sm ring-1 ring-teal/20 rounded-xl" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display font-extrabold text-sm sm:text-[15px] tracking-tight text-ink truncate">
                  Conciliador Fiscal & Bancario
                </span>
                <span className="hidden sm:inline-flex items-center rounded-md bg-teal-soft border border-teal/25 px-1.5 py-0.5 text-[10px] font-black uppercase tracking-wider text-teal-deep dark:text-teal shrink-0">
                  TributoApp
                </span>
              </div>
              <p className="text-[11px] text-ink-subtle font-medium hidden md:block truncate">
                {result
                  ? `${result.company.nombre} · NIT ${result.company.nit}`
                  : "Auditoría Inteligente DIAN, Libros ERP y Bancos"}
              </p>
            </div>
          </div>

          {/* Selector de Módulos (Tabs Principales de la Suite) */}
          <nav
            aria-label="Módulos principales"
            className="order-3 sm:order-2 flex w-full sm:w-auto items-center gap-1 rounded-xl border border-line/90 bg-bg-subtle/90 p-1 shadow-inner"
          >
            <button
              type="button"
              onClick={() => setActiveModule("dian")}
              className={cn(
                "flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer select-none whitespace-nowrap",
                activeModule === "dian"
                  ? "bg-teal text-white shadow-sm ring-1 ring-teal-deep/20 font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface/80"
              )}
            >
              <FileCheck className="size-3.5 shrink-0" />
              <span>Conciliador DIAN</span>
              {colaAlerts > 0 && (
                <span
                  className={cn(
                    "ml-0.5 inline-flex items-center justify-center min-w-[18px] h-[18px] rounded-full px-1 text-[10px] font-black tabular-nums",
                    activeModule === "dian"
                      ? "bg-white/20 text-white"
                      : "bg-danger/15 text-danger border border-danger/25"
                  )}
                >
                  {colaAlerts}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveModule("dashboard_bi")}
              className={cn(
                "flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer select-none whitespace-nowrap",
                activeModule === "dashboard_bi"
                  ? "bg-teal text-white shadow-sm ring-1 ring-teal-deep/20 font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface/80"
              )}
            >
              <BarChart3 className="size-3.5 shrink-0" />
              <span>Dashboard BI</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveModule("bancos")}
              className={cn(
                "flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer select-none whitespace-nowrap",
                activeModule === "bancos"
                  ? "bg-teal text-white shadow-sm ring-1 ring-teal-deep/20 font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface/80"
              )}
            >
              <Landmark className="size-3.5 shrink-0" />
              <span>Bancos</span>
            </button>
          </nav>

          {/* Acciones Derecha: Modo Oscuro, User Badge, Link */}
          <div className="order-2 sm:order-3 flex items-center gap-2 text-xs shrink-0">
            <ThemeToggle />
            <TributoUserBadge />
            <a
              href="https://www.tributoapp.me"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden xl:inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 font-semibold text-ink-muted hover:border-teal hover:text-teal transition shadow-2xs"
            >
              <span>TributoApp.me</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 py-4 sm:py-6">
        {/* Pestaña: Conciliador DIAN (Facturas vs Libros) */}
        {activeModule === "dian" && (
          <div className="w-full">
            {result ? <ResultBoard /> : <UploadPanel />}
          </div>
        )}

        {/* Pestaña: Dashboard BI */}
        {activeModule === "dashboard_bi" && (
          <Suspense
            fallback={
              <div className="mx-auto w-full max-w-[1600px] p-12 text-center text-ink-muted">
                <div className="inline-block size-6 animate-spin rounded-full border-2 border-teal border-t-transparent mb-2" />
                <p className="text-xs">Cargando Centro de Inteligencia Financiera...</p>
              </div>
            }
          >
            <div className="w-full">
              <DashboardBi
                result={result}
                movLines={mov}
                onNavigate={(mod) => setActiveModule(mod)}
              />
            </div>
          </Suspense>
        )}

        {/* Pestaña: Bancos (Conciliación Bancaria y Tesorería) */}
        {activeModule === "bancos" && (
          <Suspense
            fallback={
              <div className="mx-auto w-full max-w-[1600px] p-12 text-center text-ink-muted">
                <div className="inline-block size-6 animate-spin rounded-full border-2 border-teal border-t-transparent mb-2" />
                <p className="text-xs">Cargando Módulo de Conciliación Bancaria...</p>
              </div>
            }
          >
            <div className="w-full">
              <ConciliacionBancariaView movLines={mov} />
            </div>
          </Suspense>
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-line bg-bg-surface/50 py-3.5 px-4 sm:px-6 lg:px-8 text-xs text-ink-muted">
        <div className="mx-auto w-full max-w-[1600px] flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <span>
            © {new Date().getFullYear()} TributoApp S.A.S. · Conciliador Fiscal & Bancario
          </span>
          <span className="text-[11px] text-ink-subtle">
            Procesamiento seguro 100% en el navegador (Client-Side TLS 1.3)
          </span>
        </div>
      </footer>

      {/* Notificaciones Flotantes Globales */}
      <ToastHost />
    </div>
  );
}
