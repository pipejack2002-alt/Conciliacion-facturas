import { AlertCircle, CheckCircle2, Copy, FileText, ShieldCheck, Sparkles } from "lucide-react";
import { formatMoney } from "@/lib/format";
import type { ConciliacionResult } from "@/lib/types";
import type { TabId } from "@/lib/store";
import { cn } from "@/lib/cn";

interface Props {
  result: ConciliacionResult;
  currentTab: TabId;
  onSelectTab: (tab: TabId) => void;
}

export function ConciliationProgress({ result, currentTab, onSelectTab }: Props) {
  const { totals } = result;

  const totalOperativos = totals.documentos || 1;
  const conciliados = totals.conciliados || 0;
  const pendientes = totals.pendientesRecibidos || 0;
  const crucesNc = totals.crucesNc || 0;
  const duplicados = totals.duplicados || 0;
  const diferencias = totals.diferencias || 0;
  const hallazgosCriticos = duplicados + diferencias;
  const soloSiigo = totals.soloSiigo || 0;

  // Porcentajes proporcionales para la barra segmentada
  const pctConciliado = Math.round((conciliados / totalOperativos) * 100);
  const pctCruces = Math.round((crucesNc / totalOperativos) * 100);
  const pctCriticos = Math.round((hallazgosCriticos / totalOperativos) * 100);
  const pctPendientes = Math.round((pendientes / totalOperativos) * 100);
  const pctResto = Math.max(0, 100 - pctConciliado - pctCruces - pctCriticos - pctPendientes);

  const efectividadCompras = Math.round(totals.pctRecibidos * 100);

  return (
    <div className="executive-panel overflow-hidden rounded-2xl">
      {/* Cabecera Ejecutiva con Efectividad */}
      <div className="relative overflow-hidden bg-linear-to-r from-slate-950 via-[#0d242a] to-teal-950 px-5 py-4 sm:px-6 sm:py-5 text-white">
        <div className="pointer-events-none absolute inset-0 dot-grid-subtle opacity-20" />
        <div className="relative flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-teal-400/15 border border-teal-400/30 text-teal-300 shadow-xs">
              <Sparkles className="size-5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-sm sm:text-base font-extrabold tracking-tight text-white">
                  Cobertura y Efectividad de Conciliación
                </h3>
                {totals.cola === 0 ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-emerald-400/15 border border-emerald-400/30 px-2.5 py-0.5 text-[11px] font-bold text-emerald-300">
                    <ShieldCheck className="size-3" />
                    Auditoría al día
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 border border-rose-400/35 px-2.5 py-0.5 text-[11px] font-bold text-rose-200">
                    <AlertCircle className="size-3" />
                    {totals.cola} {totals.cola === 1 ? "alerta por revisar" : "alertas por revisar"}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-300/90 mt-0.5">
                Cruce automático entre comprobantes ERP y facturación electrónica DIAN ·{" "}
                <span className="text-teal-200 font-semibold">{totals.recibidos} compras auditadas</span>
              </p>
            </div>
          </div>

          {/* Métrica Principal */}
          <div className="flex items-center gap-4 self-start sm:self-auto shrink-0">
            <div className="text-left sm:text-right">
              <div className="flex items-baseline gap-1.5 sm:justify-end">
                <span className="font-display text-3xl sm:text-4xl font-black tracking-tight tabular-nums text-emerald-300">
                  {efectividadCompras}%
                </span>
              </div>
              <span className="text-[11px] font-semibold text-slate-300 block -mt-0.5">
                de compras conciliadas
              </span>
            </div>
          </div>
        </div>

        {/* Barra Segmentada Multicolor de Cobertura */}
        <div className="relative mt-4">
          <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-white/12 flex gap-0.5 p-[1px]">
            {pctConciliado > 0 && (
              <div
                style={{ width: `${pctConciliado}%` }}
                className="h-full rounded-full bg-linear-to-r from-emerald-400 to-teal-400 transition-all duration-500 ease-out"
                title={`Conciliados OK: ${conciliados} docs (${pctConciliado}%)`}
              />
            )}
            {pctCruces > 0 && (
              <div
                style={{ width: `${pctCruces}%` }}
                className="h-full rounded-full bg-sky-400 transition-all duration-500 ease-out"
                title={`Cruces NC: ${crucesNc} (${pctCruces}%)`}
              />
            )}
            {pctCriticos > 0 && (
              <div
                style={{ width: `${Math.max(pctCriticos, 2)}%` }}
                className="h-full rounded-full bg-rose-500 transition-all duration-500 ease-out"
                title={`Doble registro / Diferencias: ${hallazgosCriticos}`}
              />
            )}
            {pctPendientes > 0 && (
              <div
                style={{ width: `${Math.max(pctPendientes, 2)}%` }}
                className="h-full rounded-full bg-amber-400 transition-all duration-500 ease-out"
                title={`Por registrar: ${pendientes} docs`}
              />
            )}
            {pctResto > 0 && (
              <div
                style={{ width: `${pctResto}%` }}
                className="h-full rounded-full bg-indigo-400/75 transition-all duration-500 ease-out"
                title={`Emitidos / Auxiliares: ${pctResto}%`}
              />
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[10.5px] font-medium text-slate-300/90">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-emerald-400" />
              Registrados ({conciliados})
            </span>
            {hallazgosCriticos > 0 && (
              <span className="inline-flex items-center gap-1.5 text-rose-200 font-semibold">
                <span className="size-2 rounded-full bg-rose-500" />
                Dobles / Diferencias ({hallazgosCriticos})
              </span>
            )}
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-amber-400" />
              Por registrar ({pendientes})
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-indigo-400" />
              Solo libros ({soloSiigo})
            </span>
          </div>
        </div>
      </div>

      {/* 4 Segmentos Interactivos Bento */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-line/70">
        {/* 1. Registrados OK */}
        <button
          type="button"
          onClick={() => onSelectTab("conciliado")}
          className={cn(
            "group flex items-center justify-between gap-2 px-4 py-3 text-left transition-colors cursor-pointer bg-bg-surface",
            currentTab === "conciliado"
              ? "bg-ok-bg/75"
              : "hover:bg-bg-subtle/60",
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-ok-bg text-ok border border-ok/20">
              <CheckCircle2 className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-ink-subtle group-hover:text-ink truncate">
                Registrados OK
              </div>
              <div className="text-sm font-extrabold text-ink tabular-nums">
                {conciliados} <span className="text-[11px] font-semibold text-ink-muted">docs</span>
              </div>
            </div>
          </div>
          <span className="text-xs font-bold text-ok font-mono tabular-nums shrink-0">
            {formatMoney(totals.valorDian - totals.valorPendienteRecibido)}
          </span>
        </button>

        {/* 2. Por Registrar */}
        <button
          type="button"
          onClick={() => onSelectTab("pendiente")}
          className={cn(
            "group flex items-center justify-between gap-2 px-4 py-3 text-left transition-colors cursor-pointer bg-bg-surface",
            currentTab === "pendiente"
              ? "bg-warn-bg/75"
              : "hover:bg-bg-subtle/60",
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-warn-bg text-warn border border-warn/20">
              <AlertCircle className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-ink-subtle group-hover:text-ink truncate">
                Por Registrar
              </div>
              <div className="text-sm font-extrabold text-ink tabular-nums">
                {pendientes} <span className="text-[11px] font-semibold text-ink-muted">docs</span>
              </div>
            </div>
          </div>
          <span className="text-xs font-bold text-warn font-mono tabular-nums shrink-0">
            {formatMoney(totals.valorPendienteRecibido)}
          </span>
        </button>

        {/* 3. Solo en Libros */}
        <button
          type="button"
          onClick={() => onSelectTab("solo_siigo")}
          className={cn(
            "group flex items-center justify-between gap-2 px-4 py-3 text-left transition-colors cursor-pointer bg-bg-surface",
            currentTab === "solo_siigo"
              ? "bg-info-bg/75"
              : "hover:bg-bg-subtle/60",
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-info-bg text-info border border-info/20">
              <FileText className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-ink-subtle group-hover:text-ink truncate">
                Solo Libros
              </div>
              <div className="text-sm font-extrabold text-ink tabular-nums">
                {soloSiigo} <span className="text-[11px] font-semibold text-ink-muted">reg.</span>
              </div>
            </div>
          </div>
          <span className="text-[11px] font-bold text-info shrink-0">
            Auxiliares
          </span>
        </button>

        {/* 4. En Cola / Riesgo */}
        <button
          type="button"
          onClick={() => onSelectTab("cola")}
          className={cn(
            "group flex items-center justify-between gap-2 px-4 py-3 text-left transition-colors cursor-pointer bg-bg-surface",
            currentTab === "cola"
              ? "bg-teal-soft/50"
              : "hover:bg-bg-subtle/60",
          )}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-lg border",
                totals.cola === 0
                  ? "bg-ok-bg text-ok border-ok/20"
                  : "bg-danger-bg text-danger border-danger/25",
              )}
            >
              <Copy className="size-4" />
            </span>
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-ink-subtle group-hover:text-ink truncate">
                En Cola de Auditoría
              </div>
              <div className="text-sm font-extrabold text-ink tabular-nums">
                {totals.cola === 0 ? "Al día" : `${totals.cola} alertas`}
              </div>
            </div>
          </div>
          <span
            className={cn(
              "text-xs font-bold font-mono tabular-nums shrink-0",
              totals.cola === 0 ? "text-ok" : "text-danger",
            )}
          >
            {totals.cola === 0 ? "0 riesgo" : formatMoney(totals.valorCola)}
          </span>
        </button>
      </div>
    </div>
  );
}
