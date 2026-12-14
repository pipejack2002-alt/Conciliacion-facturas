import { ESTADO_LABEL } from "@/lib/conciliar";
import type { EstadoConciliacion } from "@/lib/types";
import { cn } from "@/lib/cn";

const styles: Record<EstadoConciliacion, { pill: string; dot: string }> = {
  conciliado: {
    pill: "bg-ok-bg text-ok border border-ok/25",
    dot: "bg-ok",
  },
  totalizado: {
    pill: "bg-teal-soft text-teal-deep dark:text-teal border border-teal/30",
    dot: "bg-teal",
  },
  diferencia: {
    pill: "bg-warn-bg text-warn border border-warn/30",
    dot: "bg-warn",
  },
  pendiente: {
    pill: "bg-danger-bg text-danger border border-danger/25",
    dot: "bg-danger",
  },
  duplicado: {
    pill: "bg-rose-100/90 text-rose-800 border border-rose-300/90 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/70",
    dot: "bg-rose-600 dark:bg-rose-400",
  },
  no_aplica: {
    pill: "bg-bg-subtle text-ink-subtle border border-line",
    dot: "bg-ink-subtle",
  },
  solo_siigo: {
    pill: "bg-info-bg text-info border border-info/25",
    dot: "bg-info",
  },
  cruce_nc: {
    pill: "bg-info-bg text-info border border-info/25",
    dot: "bg-info",
  },
  posible_typo: {
    pill: "bg-warn-bg text-warn border border-warn/30",
    dot: "bg-warn",
  },
};

export function BadgeEstado({ estado }: { estado: EstadoConciliacion }) {
  const s = styles[estado];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[11px] font-bold tracking-tight shadow-2xs",
        s.pill,
      )}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", s.dot)} />
      <span>{ESTADO_LABEL[estado]}</span>
    </span>
  );
}
