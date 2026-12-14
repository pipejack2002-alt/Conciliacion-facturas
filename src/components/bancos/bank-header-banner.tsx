import { memo } from "react";
import { Landmark, Sparkles, Trash2, Download, Award, FileText } from "lucide-react";

interface BankHeaderBannerProps {
  modoVista: "homologado" | "universal";
  onSetModoVista: (mode: "homologado" | "universal") => void;
  hasData: boolean;
  onVaciar: () => void;
  isDemoMode: boolean;
  canLoadDemo: boolean;
  onCargarDemo: () => void;
  canExport: boolean;
  onExportarExcel: () => void;
  onGenerarActa?: () => void;
  onExportarAsientoAjuste?: () => void;
  hasUnrecordedNotes?: boolean;
}

export const BankHeaderBanner = memo(function BankHeaderBanner({
  modoVista,
  onSetModoVista,
  hasData,
  onVaciar,
  isDemoMode,
  canLoadDemo,
  onCargarDemo,
  canExport,
  onExportarExcel,
  onGenerarActa,
  onExportarAsientoAjuste,
  hasUnrecordedNotes,
}: BankHeaderBannerProps) {
  return (
    <div className="space-y-4">
      {/* Selector de Modo: Homologado vs Universal */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-2 bg-bg-surface border border-line rounded-2xl shadow-2xs">
        <div className="flex items-center gap-1.5 p-1 bg-bg-subtle rounded-xl">
          <button
            type="button"
            onClick={() => onSetModoVista("homologado")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer select-none ${
              modoVista === "homologado"
                ? "bg-teal text-white shadow-xs"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <Landmark className="size-3.5" />
            <span>Bancos Homologados (Caja Social / Credicorp / Banistmo)</span>
          </button>
          <button
            type="button"
            onClick={() => onSetModoVista("universal")}
            className={`flex items-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer select-none ${
              modoVista === "universal"
                ? "bg-teal text-white shadow-xs font-bold"
                : "text-ink-muted hover:text-ink"
            }`}
          >
            <Sparkles className="size-3.5" />
            <span>Conciliador Universal (Cualquier Banco · Excel / CSV / PDF)</span>
          </button>
        </div>
        <span className="text-[11px] text-ink-muted hidden md:inline-block pr-2">
          Modelos pre-validados con extracción automática para cuentas colombianas e internacionales
        </span>
      </div>

      {/* Banner Principal de Conciliación Bancaria */}
      <div className="relative overflow-hidden rounded-3xl border border-teal-800/30 dark:border-teal-500/20 bg-linear-to-br from-slate-950 via-[#0c2329] to-teal-950 p-5 sm:p-6 text-white shadow-xl">
        <div className="pointer-events-none absolute inset-0 dot-grid-subtle opacity-20" />
        <div className="pointer-events-none absolute -top-20 -right-20 size-72 rounded-full bg-teal-500/15 blur-3xl" />

        <div className="relative flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span className="rounded-xl bg-teal-400/15 border border-teal-400/30 p-2 text-teal-300 shadow-xs">
                <Landmark className="size-5" />
              </span>
              <h1 className="font-display text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                Módulo de Conciliación Bancaria y Tesorería
              </h1>
              <span className="rounded-full bg-emerald-400/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-black text-emerald-300 uppercase tracking-wider">
                PDF & Excel · Bancos & Fondos
              </span>
            </div>
            <p className="mt-1.5 text-xs sm:text-sm text-slate-300 max-w-3xl leading-relaxed">
              Cruce inteligente de extractos bancarios en PDF o Excel (Banco Caja Social, Credicorp Capital, Banistmo, Bancolombia, etc.) contra el libro auxiliar contable (Clase 11 y 1250).
            </p>
          </div>

          {/* Botones de acción alineados horizontalmente */}
          <div className="flex items-center gap-2 shrink-0 flex-wrap">
            {hasData && (
              <button
                type="button"
                onClick={onVaciar}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-rose-400/35 bg-rose-500/15 px-3 text-xs font-bold text-rose-200 hover:bg-rose-600 hover:text-white transition cursor-pointer whitespace-nowrap backdrop-blur-xs"
                title="Vaciar extracto y movimientos cargados para dejar la plantilla en blanco"
              >
                <Trash2 className="size-3.5" />
                <span>Vaciar</span>
              </button>
            )}

            {!isDemoMode && canLoadDemo && (
              <button
                type="button"
                onClick={onCargarDemo}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/18 transition cursor-pointer whitespace-nowrap backdrop-blur-xs"
                title="Cargar datos de ejemplo de extracto y contabilidad para demostración"
              >
                <Sparkles className="size-3.5 text-teal-300" />
                <span>Cargar Ejemplo</span>
              </button>
            )}

            {hasData && onGenerarActa && (
              <button
                type="button"
                onClick={onGenerarActa}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-teal-400/35 bg-teal-400/15 px-3 text-xs font-bold text-teal-200 hover:bg-teal-500 hover:text-slate-950 transition cursor-pointer whitespace-nowrap backdrop-blur-xs"
                title="Generar Acta Oficial Imprimible de Conciliación Bancaria con firmas de Revisoría"
              >
                <Award className="size-3.5" />
                <span>Acta Oficial NIIF</span>
              </button>
            )}

            {hasData && hasUnrecordedNotes && onExportarAsientoAjuste && (
              <button
                type="button"
                onClick={onExportarAsientoAjuste}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/15 bg-white/10 px-3 text-xs font-bold text-white hover:bg-white/18 transition cursor-pointer whitespace-nowrap backdrop-blur-xs"
                title="Descargar comprobante de diario listo para importar en Siigo / World Office / Helisa"
              >
                <FileText className="size-3.5 text-teal-300" />
                <span>Asiento ERP (.xlsx)</span>
              </button>
            )}

            <button
              type="button"
              onClick={onExportarExcel}
              disabled={!canExport}
              className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-linear-to-r from-teal-500 to-emerald-500 hover:from-teal-400 hover:to-emerald-400 px-3.5 text-xs font-extrabold text-slate-950 transition cursor-pointer shadow-md disabled:opacity-45 whitespace-nowrap"
              title="Descargar libro de auditoría y conciliación bancaria con estilos profesionales"
            >
              <Download className="size-3.5" />
              <span>Exportar Excel</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
