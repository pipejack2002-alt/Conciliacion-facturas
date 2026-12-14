import {
  ShieldAlert,
  Clock,
  AlertTriangle,
  Copy,
  Scale,
  CheckCircle2,
  FileSpreadsheet,
  ArrowLeftRight,
} from "lucide-react";
import { formatMoney, formatPct } from "@/lib/format";
import type { ConciliacionResult } from "@/lib/types";
import { cn } from "@/lib/cn";
import type { TabId } from "@/lib/store";

export function KpiRow({
  result,
  currentTab,
  onSelectTab,
}: {
  result: ConciliacionResult;
  currentTab?: TabId;
  onSelectTab: (t: TabId) => void;
}) {
  const t = result.totals;
  const typoCount = result.rows.filter((r) => r.estado === "posible_typo").length;
  const duplicadoExcess = result.rows
    .filter((r) => r.estado === "duplicado")
    .reduce((sum, r) => sum + Math.max(0, r.totalSiigo - r.totalDian), 0);

  const items: {
    label: string;
    value: string;
    hint: string;
    icon: typeof ShieldAlert;
    tone: "teal" | "danger" | "warn" | "ok" | "neutral";
    alert?: boolean;
    tab: TabId;
  }[] = [
    {
      label: "A revisar",
      value: String(t.cola),
      hint: t.cola === 0 ? "Sin pendientes" : formatMoney(t.valorCola),
      icon: ShieldAlert,
      tone: t.cola > 0 ? "danger" : "ok",
      alert: t.cola > 0,
      tab: "cola",
    },
    {
      label: "Por registrar",
      value: String(t.pendientesRecibidos),
      hint: formatMoney(t.valorPendienteRecibido),
      icon: Clock,
      tone: t.pendientesRecibidos > 0 ? "warn" : "neutral",
      alert: t.pendientesRecibidos > 0,
      tab: "pendiente",
    },
    ...(typoCount > 0
      ? [
          {
            label: "Revisar factura",
            value: String(typoCount),
            hint: "Posible error al digitar N°",
            icon: AlertTriangle,
            tone: "warn" as const,
            alert: true,
            tab: "posible_typo" as TabId,
          },
        ]
      : []),
    ...(t.totalizados > 0
      ? [
          {
            label: "Totalizados",
            value: String(t.totalizados),
            hint: `${formatMoney(t.valorTotalizado)} agrupado`,
            icon: FileSpreadsheet,
            tone: "teal" as const,
            tab: "totalizado" as TabId,
          },
        ]
      : []),
    {
      label: "Doble registro",
      value: String(t.duplicados),
      hint:
        t.duplicados === 0
          ? "0 duplicados"
          : duplicadoExcess > 0
            ? `${formatMoney(duplicadoExcess)} sobrecosto`
            : "2+ comprobantes",
      icon: Copy,
      tone: t.duplicados > 0 ? "danger" : "neutral",
      alert: t.duplicados > 0,
      tab: "duplicado",
    },
    {
      label: "Diferencias",
      value: String(t.diferencias),
      hint: t.diferencias === 0 ? "$0 diferencia" : formatMoney(t.valorDiferencia),
      icon: Scale,
      tone: t.diferencias > 0 ? "warn" : "neutral",
      alert: t.diferencias > 0,
      tab: "diferencia",
    },
    ...(t.crucesNc > 0
      ? [
          {
            label: "Cruces NC",
            value: String(t.crucesNc),
            hint: `${formatMoney(t.valorCrucesNc || 0)} compensado`,
            icon: ArrowLeftRight,
            tone: "teal" as const,
            tab: "cruce_nc" as TabId,
          },
        ]
      : []),
    {
      label: "Recibidos OK",
      value: formatPct(t.pctRecibidos),
      hint: `${t.recibidos} compras · ${t.crucesNc} cruces`,
      icon: CheckCircle2,
      tone: "ok",
      tab: "conciliado",
    },
  ];

  const toneIconClass: Record<typeof items[number]["tone"], string> = {
    teal: "bg-teal-soft/80 text-teal border-teal/25",
    danger: "bg-danger-bg text-danger border-danger/25",
    warn: "bg-warn-bg text-warn border-warn/25",
    ok: "bg-ok-bg text-ok border-ok/25",
    neutral: "bg-bg-subtle text-ink-subtle border-line",
  };

  const toneTopBar: Record<typeof items[number]["tone"], string> = {
    teal: "bg-teal",
    danger: "bg-danger",
    warn: "bg-warn",
    ok: "bg-ok",
    neutral: "bg-line",
  };

  return (
    <div
      className={cn(
        "grid grid-cols-2 gap-3",
        items.length >= 8
          ? "sm:grid-cols-4 lg:grid-cols-8"
          : items.length === 7
            ? "sm:grid-cols-3 lg:grid-cols-7"
            : items.length === 6
              ? "sm:grid-cols-3 lg:grid-cols-6"
              : "sm:grid-cols-3 lg:grid-cols-5",
      )}
    >
      {items.map((k) => {
        const Icon = k.icon;
        const isActive = currentTab === k.tab;

        return (
          <button
            key={k.label}
            type="button"
            onClick={() => onSelectTab(k.tab)}
            className={cn(
              "group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all duration-200 cursor-pointer overflow-hidden card-interactive",
              isActive
                ? "border-teal bg-teal-soft/25 shadow-md ring-2 ring-teal/25 -translate-y-0.5"
                : k.alert
                  ? "border-danger/35 bg-bg-surface hover:border-danger/70 hover:-translate-y-0.5 hover:shadow-md"
                  : "border-line bg-bg-surface hover:border-teal/50 hover:-translate-y-0.5 hover:shadow-md",
            )}
          >
            {/* Línea de acento superior */}
            <span
              className={cn(
                "absolute inset-x-0 top-0 h-[3px] transition-opacity",
                isActive ? "bg-teal opacity-100" : k.alert ? `${toneTopBar[k.tone]} opacity-90` : `${toneTopBar[k.tone]} opacity-40 group-hover:opacity-90`,
              )}
            />

            {/* Header del KPI con Icono en contenedor */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] font-extrabold uppercase tracking-wider text-ink-muted group-hover:text-ink transition-colors truncate">
                {k.label}
              </span>
              <div
                className={cn(
                  "relative flex size-8 shrink-0 items-center justify-center rounded-xl border transition-transform group-hover:scale-105",
                  isActive ? "bg-teal text-white border-teal shadow-xs" : toneIconClass[k.tone],
                )}
              >
                {k.alert && !isActive && (
                  <span className="absolute -top-0.5 -right-0.5 flex size-2">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75" />
                    <span className="relative inline-flex size-2 rounded-full bg-danger" />
                  </span>
                )}
                <Icon className="size-4" />
              </div>
            </div>

            {/* Valor Principal */}
            <div
              className={cn(
                "mt-2.5 font-display text-2xl sm:text-[30px] leading-none font-black tabular-nums tracking-tight",
                isActive
                  ? "text-teal-deep dark:text-teal"
                  : k.tone === "danger"
                    ? "text-danger"
                    : k.tone === "warn" && k.alert
                      ? "text-warn"
                      : "text-ink",
              )}
            >
              {k.value}
            </div>

            {/* Mini Barra de Progreso en Recibidos OK */}
            {k.tab === "conciliado" && (
              <div className="mt-2 w-full bg-bg-subtle rounded-full h-1.5 overflow-hidden border border-line/50">
                <div
                  className="bg-linear-to-r from-emerald-500 to-teal-500 h-full rounded-full transition-all duration-700"
                  style={{
                    width: `${Math.min(100, Math.max(0, Math.round(t.pctRecibidos * 100)))}%`,
                  }}
                />
              </div>
            )}

            {/* Subtítulo / Monto */}
            <div
              className={cn(
                "mt-2 text-xs font-semibold truncate tabular-nums",
                k.tone === "danger" && k.alert ? "text-danger/90" : "text-ink-muted",
              )}
              title={k.hint}
            >
              {k.hint}
            </div>
          </button>
        );
      })}
    </div>
  );
}
