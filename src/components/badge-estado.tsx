import { ESTADO_LABEL } from "@/lib/conciliar";
import type { EstadoConciliacion } from "@/lib/types";
import { cn } from "@/lib/cn";

const styles: Record<EstadoConciliacion, string> = {
  conciliado: "bg-ok-bg text-ok border border-ok/20",
  totalizado: "bg-teal-soft text-teal-deep dark:text-teal border border-teal/30",
  diferencia: "bg-warn-bg text-warn border border-warn/20",
  pendiente: "bg-danger-bg text-danger border border-danger/20",
  duplicado: "bg-warn-bg text-warn border border-warn/20",
  no_aplica: "bg-bg-subtle text-ink-subtle border border-line",
  solo_siigo: "bg-info-bg text-info border border-info/20",
  cruce_nc: "bg-info-bg text-info border border-info/20",
  posible_typo: "bg-warn-bg text-warn border border-warn/20",
};


export function BadgeEstado({ estado }: { estado: EstadoConciliacion }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold tracking-wide",
        styles[estado],
      )}
    >
      {ESTADO_LABEL[estado]}
    </span>
  );
}
