import { useEffect, useState, useCallback, useRef, lazy, Suspense } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { UploadPanel } from "@/components/upload-panel";
import { ResultBoard } from "@/components/result-board";
import { ThemeToggle } from "@/components/theme-toggle";
import { useConciliacion } from "@/lib/store";
import { TributoAuthGuardian, TributoUserBadge } from "@/components/tributo-auth-guardian";
import { ToastHost } from "@/components/audit-chrome";
import { FileCheck, BarChart3, Landmark, Unlock } from "lucide-react";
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
const FacturasDianModule = lazy(() =>
  import("@/components/facturas-dian-module").then((m) => ({ default: m.FacturasDianModule }))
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

  return (
    <div className="min-h-screen bg-bg text-ink flex flex-col selection:bg-teal-soft selection:text-teal-deep">
      {/* Header Corporativo Ejecutivo */}
      <header className="sticky top-0 z-30 border-b border-line bg-bg-surface/92 backdrop-blur-md px-3 py-2.5 sm:px-6 sm:py-3 lg:px-8 shadow-2xs">
        <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-2.5 sm:gap-3">
          {/* Logo y Nombre del Conciliador */}
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <AppLogo className="size-8 sm:size-9 shrink-0 shadow-xs" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-display font-extrabold text-sm sm:text-base tracking-tight text-ink truncate">
                  Conciliador Fiscal & Bancario
                </span>
                <span className="hidden xs:inline-block sm:inline-block rounded-md bg-teal-soft border border-teal/30 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-teal-deep dark:text-teal shrink-0">
                  TributoApp
                </span>
              </div>
              <p className="text-[11px] text-ink-muted font-medium hidden md:block">
                Cruce Inteligente de Facturas DIAN, Libros ERP y Bancos
              </p>
            </div>
          </div>

          {/* Selector de Módulos (Tabs Principales de la Suite) */}
          <nav
            aria-label="Módulos principales"
            className="order-3 lg:order-2 flex w-full lg:w-auto overflow-x-auto items-center gap-1 rounded-xl border border-line bg-bg-subtle/80 p-1 shadow-2xs custom-scrollbar"
          >
            <button
              type="button"
              onClick={() => setActiveModule("dian")}
              className={cn(
                "flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none whitespace-nowrap",
                activeModule === "dian"
                  ? "bg-teal text-white shadow-xs font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface"
              )}
            >
              <FileCheck className="size-3.5 shrink-0" />
              <span>Conciliador DIAN</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveModule("facturas_dian")}
              className={cn(
                "flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none whitespace-nowrap",
                activeModule === "facturas_dian"
                  ? "bg-teal text-white shadow-xs font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface"
              )}
            >
              <Unlock className="size-3.5 shrink-0" />
              <span>Facturas PDF DIAN</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveModule("dashboard_bi")}
              className={cn(
                "flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none whitespace-nowrap",
                activeModule === "dashboard_bi"
                  ? "bg-teal text-white shadow-xs font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface"
              )}
            >
              <BarChart3 className="size-3.5 shrink-0" />
              <span>Dashboard BI</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveModule("bancos")}
              className={cn(
                "flex-1 lg:flex-initial flex items-center justify-center gap-1.5 px-2.5 sm:px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none whitespace-nowrap",
                activeModule === "bancos"
                  ? "bg-teal text-white shadow-xs font-extrabold"
                  : "text-ink-muted hover:text-ink hover:bg-bg-surface"
              )}
            >
              <Landmark className="size-3.5 shrink-0" />
              <span>Bancos</span>
            </button>
          </nav>

          {/* Acciones Derecha: Modo Oscuro, User Badge, Link */}
          <div className="order-2 lg:order-3 flex items-center gap-2 text-xs shrink-0">
            {/* Toggle de Modo Oscuro Ejecutivo */}
            <ThemeToggle />

            {/* Badge de usuario / sesión verificada */}
            <TributoUserBadge />

            <a
              href="https://www.tributoapp.me"
              target="_blank"
              rel="noopener noreferrer"
              className="hidden xl:inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-elevated px-3 py-1.5 font-medium text-ink-muted hover:border-teal hover:text-teal transition"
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
            {result ? (
              <ResultBoard />
            ) : (
              <UploadPanel onOpenFacturasDian={() => setActiveModule("facturas_dian")} />
            )}
          </div>
        )}

        {/* Pestaña: Facturas PDF DIAN (Descarga Directa + Desbloqueo Instantáneo Sin Clave) */}
        {activeModule === "facturas_dian" && (
          <Suspense
            fallback={
              <div className="mx-auto w-full max-w-[1600px] p-12 text-center text-ink-muted">
                <div className="inline-block size-6 animate-spin rounded-full border-2 border-teal border-t-transparent mb-2" />
                <p className="text-xs">Cargando Bóveda y Descargador de Facturas PDF DIAN...</p>
              </div>
            }
          >
            <div className="w-full">
              <FacturasDianModule />
            </div>
          </Suspense>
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
