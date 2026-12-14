import { useEffect, useRef, useState } from "react";
import {
  Columns3,
  Maximize2,
  Minus,
  MoveHorizontal,
  Plus,
  RotateCcw,
} from "lucide-react";
import type { ColumnResizeSpec } from "@/lib/column-resize";
import { cn } from "@/lib/cn";

export function ColumnResizeHandle({
  label,
  width,
  spec,
  onResize,
  onToggleAutoExpand,
}: {
  label: string;
  width: number;
  spec: ColumnResizeSpec;
  onResize: (nextWidth: number) => void;
  onToggleAutoExpand: () => void;
}) {
  const [isDragging, setIsDragging] = useState(false);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
    };
  }, []);

  function handlePointerDown(e: React.PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startWidth = width;
    const prevCursor = document.body.style.cursor;
    const prevUserSelect = document.body.style.userSelect;

    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    setIsDragging(true);

    const onMove = (ev: PointerEvent) => {
      const delta = ev.clientX - startX;
      onResize(startWidth + delta);
    };

    const onEnd = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevUserSelect;
      setIsDragging(false);
      cleanupRef.current = null;
    };

    cleanupRef.current = onEnd;
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Ajustar ancho de columna ${label}`}
      aria-valuenow={width}
      aria-valuemin={spec.minWidth}
      aria-valuemax={spec.maxWidth}
      onPointerDown={handlePointerDown}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onToggleAutoExpand();
      }}
      title={`Arrastra ↔ para ampliar o disminuir "${label}" (${width} px) · Doble clic para expandir o restablecer`}
      className={cn(
        "group/resizer absolute right-0 top-0 bottom-0 z-20 flex w-3 cursor-col-resize items-center justify-end pr-[1px] select-none touch-none",
      )}
    >
      <span
        className={cn(
          "rounded-full transition-all duration-150",
          isDragging
            ? "h-full w-[3px] bg-teal shadow-xs"
            : "h-4 w-[1.5px] bg-line/90 group-hover/resizer:h-full group-hover/resizer:w-[3px] group-hover/resizer:bg-teal",
        )}
      />
    </div>
  );
}

export function ColumnWidthInlineControls({
  width,
  spec,
  isColumnCustom,
  hasAnyCustomWidth,
  onStep,
  onChangeWidth,
  onToggleAutoExpand,
  onResetColumn,
  onResetAll,
}: {
  width: number;
  spec: ColumnResizeSpec;
  isColumnCustom: boolean;
  hasAnyCustomWidth?: boolean;
  onStep: (dir: "increase" | "decrease") => void;
  onChangeWidth: (next: number) => void;
  onToggleAutoExpand: () => void;
  onResetColumn: () => void;
  onResetAll?: () => void;
}) {
  const atMin = width <= spec.minWidth;
  const atMax = width >= spec.maxWidth;
  const isExpanded = width >= spec.autoExpandWidth - 4;

  return (
    <div className="rounded-lg border border-line bg-bg-subtle/60 p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-ink flex items-center gap-1">
          <MoveHorizontal className="size-3 text-teal" />
          <span>Ancho de columna</span>
        </span>
        <span className="rounded bg-bg-surface px-1.5 py-0.5 font-mono text-[10px] font-semibold text-ink-muted border border-line/80">
          {width} px
        </span>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          disabled={atMin}
          onClick={() => onStep("decrease")}
          className="inline-flex items-center justify-center gap-1 rounded-md border border-line bg-bg-surface px-2 py-1 text-xs font-semibold text-ink hover:border-teal hover:text-teal disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer"
          title={`Disminuir ancho de ${spec.label}`}
        >
          <Minus className="size-3" />
          <span>Disminuir</span>
        </button>
        <button
          type="button"
          disabled={atMax}
          onClick={() => onStep("increase")}
          className="inline-flex items-center justify-center gap-1 rounded-md border border-line bg-bg-surface px-2 py-1 text-xs font-semibold text-ink hover:border-teal hover:text-teal disabled:opacity-40 disabled:pointer-events-none transition cursor-pointer"
          title={`Ampliar ancho de ${spec.label}`}
        >
          <Plus className="size-3" />
          <span>Ampliar</span>
        </button>
      </div>

      <input
        type="range"
        min={spec.minWidth}
        max={spec.maxWidth}
        value={width}
        onChange={(e) => onChangeWidth(Number(e.target.value))}
        aria-label={`Deslizador de ancho para ${spec.label}`}
        className="w-full h-1.5 accent-teal cursor-pointer"
      />

      <div className="flex items-center justify-between gap-1.5 pt-0.5">
        <button
          type="button"
          onClick={onToggleAutoExpand}
          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold text-teal hover:bg-teal-soft/60 transition cursor-pointer"
          title="Alternar entre vista ampliada y tamaño estándar"
        >
          <Maximize2 className="size-2.5" />
          <span>{isExpanded ? "Tamaño normal" : "Ampliar lectura"}</span>
        </button>

        <div className="flex items-center gap-2">
          {isColumnCustom && (
            <button
              type="button"
              onClick={onResetColumn}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-ink-muted hover:text-ink transition cursor-pointer"
              title="Restablecer esta columna"
            >
              <RotateCcw className="size-2.5" />
              <span>Normal</span>
            </button>
          )}
          {hasAnyCustomWidth && onResetAll && (
            <button
              type="button"
              onClick={onResetAll}
              className="text-[11px] font-medium text-ink-subtle hover:text-teal hover:underline transition cursor-pointer"
              title="Restablecer el ancho de todas las columnas"
            >
              Todas
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ColumnsLayoutButton<K extends string>({
  specs,
  widths,
  isAutoFit,
  isCustomized,
  onStepColumn,
  onStepAllColumns,
  onSetColumnWidth,
  onToggleAutoExpand,
  onApplyPreset,
  onFitToContainer,
  onResetAll,
}: {
  specs: Record<K, ColumnResizeSpec>;
  widths: Record<K, number>;
  isAutoFit?: boolean;
  isCustomized: boolean;
  onStepColumn: (key: K, dir: "increase" | "decrease") => void;
  onStepAllColumns?: (dir: "increase" | "decrease") => void;
  onSetColumnWidth: (key: K, next: number) => void;
  onToggleAutoExpand: (key: K) => void;
  onApplyPreset: (preset: "compact" | "normal" | "wide") => void;
  onFitToContainer?: () => void;
  onResetAll: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; left: number } | null>(null);
  const btnRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function updatePos() {
      const rect = btnRef.current?.getBoundingClientRect();
      if (!rect) return;
      const popoverWidth = 320;
      const rawLeft = rect.right - popoverWidth;
      const clampedLeft = Math.max(8, Math.min(rawLeft, window.innerWidth - popoverWidth - 8));
      setPopoverPos({ top: rect.bottom + 6, left: clampedLeft });
    }
    updatePos();
    function onOutside(e: MouseEvent) {
      const target = e.target as Node;
      if (
        popRef.current &&
        !popRef.current.contains(target) &&
        btnRef.current &&
        !btnRef.current.contains(target)
      ) {
        setOpen(false);
      }
    }
    function onEsc(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    window.addEventListener("scroll", updatePos, true);
    window.addEventListener("resize", updatePos);
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onEsc);
    return () => {
      window.removeEventListener("scroll", updatePos, true);
      window.removeEventListener("resize", updatePos);
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onEsc);
    };
  }, [open]);

  const keys = Object.keys(specs) as K[];

  return (
    <div className="inline-flex items-center gap-1.5 flex-wrap">
      {onStepAllColumns && (
        <div
          className="inline-flex items-center rounded-lg border border-line bg-bg-surface p-0.5 shadow-2xs"
          title="Achicar o ampliar proporcionalmente todas las columnas de la tabla"
        >
          <button
            type="button"
            onClick={() => onStepAllColumns("decrease")}
            className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-bg-subtle hover:text-teal transition cursor-pointer"
            title="Achicar columnas (−10%)"
            aria-label="Achicar todas las columnas"
          >
            <Minus className="size-3" />
          </button>
          <span className="px-1 text-[10px] font-bold text-ink-subtle select-none">Ancho</span>
          <button
            type="button"
            onClick={() => onStepAllColumns("increase")}
            className="inline-flex size-6 items-center justify-center rounded-md text-ink-muted hover:bg-bg-subtle hover:text-teal transition cursor-pointer"
            title="Ampliar columnas (+10%)"
            aria-label="Ampliar todas las columnas"
          >
            <Plus className="size-3" />
          </button>
        </div>
      )}

      {onFitToContainer && (
        <button
          type="button"
          onClick={onFitToContainer}
          className={cn(
            "inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-bold transition cursor-pointer shadow-2xs",
            isAutoFit
              ? "border-teal/40 bg-teal-soft/50 text-teal-deep dark:text-teal"
              : "border-line bg-bg-surface text-ink-muted hover:border-teal/50 hover:text-teal",
          )}
          title="Autoajustar todas las columnas al 100% del ancho de tu pantalla"
        >
          <Maximize2 className="size-3 shrink-0" />
          <span>{isAutoFit ? "Autoajustada" : "Autoajustar"}</span>
        </button>
      )}

      <button
        ref={btnRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "inline-flex h-7 items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-bold transition cursor-pointer shadow-2xs",
          isCustomized || open
            ? "border-teal/60 bg-teal-soft/60 text-teal"
            : "border-line bg-bg-surface text-ink-muted hover:text-ink hover:border-teal/50",
        )}
        title="Ampliar, disminuir o restablecer el ancho de cada columna (también puedes arrastrar los bordes ↔ del encabezado)"
      >
        <Columns3 className="size-3.5 text-teal" />
        <span>Columnas</span>
      </button>

      {isCustomized && (
        <button
          type="button"
          onClick={onResetAll}
          className="inline-flex h-7 items-center gap-1 rounded-lg border border-line bg-bg-surface px-2 text-[11px] font-semibold text-ink-muted hover:text-teal hover:border-teal/50 transition cursor-pointer"
          title="Restablecer todas las columnas al autoajuste inteligente"
        >
          <RotateCcw className="size-3" />
          <span className="hidden sm:inline">Restablecer</span>
        </button>
      )}

      {open && popoverPos && (
        <div
          ref={popRef}
          style={{
            top: popoverPos.top,
            left: popoverPos.left,
            maxHeight: `${Math.max(240, (typeof window !== "undefined" ? window.innerHeight : 800) - popoverPos.top - 12)}px`,
          }}
          className="fixed z-50 w-80 max-w-[calc(100vw-16px)] rounded-xl border border-line bg-bg-surface p-3.5 shadow-2xl text-xs text-ink animate-in fade-in-50 zoom-in-95 duration-150 space-y-3 overflow-y-auto"
        >
          <div className="flex items-center justify-between border-b border-line pb-2">
            <div>
              <div className="font-bold text-ink flex items-center gap-1.5">
                <Columns3 className="size-3.5 text-teal" />
                <span>Ajustar ancho de columnas</span>
              </div>
              <p className="text-[10.5px] text-ink-subtle mt-0.5">
                Usa − / + o arrastra el borde ↔ de cada encabezado
              </p>
            </div>
            {isCustomized && (
              <button
                type="button"
                onClick={onResetAll}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-teal hover:underline cursor-pointer shrink-0"
              >
                <RotateCcw className="size-3" />
                <span>Normal</span>
              </button>
            )}
          </div>

          {/* Presets rápidos de vista */}
          <div className="space-y-1.5">
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-subtle block">
              Vista rápida:
            </span>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={() => onApplyPreset("compact")}
                className="rounded-md border border-line bg-bg-subtle hover:border-teal hover:text-teal px-2 py-1 text-[11px] font-semibold transition cursor-pointer"
              >
                Compacta
              </button>
              <button
                type="button"
                onClick={() => onApplyPreset("normal")}
                className="rounded-md border border-line bg-bg-subtle hover:border-teal hover:text-teal px-2 py-1 text-[11px] font-semibold transition cursor-pointer"
              >
                Estándar
              </button>
              <button
                type="button"
                onClick={() => onApplyPreset("wide")}
                className="rounded-md border border-line bg-bg-subtle hover:border-teal hover:text-teal px-2 py-1 text-[11px] font-semibold transition cursor-pointer"
              >
                Amplia
              </button>
            </div>
            {onFitToContainer && (
              <button
                type="button"
                onClick={onFitToContainer}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-teal/40 bg-teal-soft/40 hover:bg-teal-soft text-teal px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer"
              >
                <Maximize2 className="size-3" />
                <span>Ajustar al ancho de tu pantalla</span>
              </button>
            )}
          </div>

          {/* Lista individual de columnas con botones - / + */}
          <div className="space-y-1.5 max-h-64 overflow-y-auto pr-1 border-t border-line pt-2.5">
            {keys.map((key) => {
              const spec = specs[key];
              const w = widths[key] ?? spec.defaultWidth;
              return (
                <div
                  key={key}
                  className="flex items-center justify-between gap-2 rounded-lg bg-bg-subtle/50 px-2 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => onToggleAutoExpand(key)}
                    className="min-w-0 flex-1 text-left truncate font-medium text-ink hover:text-teal transition cursor-pointer"
                    title={`Clic para expandir o restablecer "${spec.label}"`}
                  >
                    {spec.label}
                  </button>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={w <= spec.minWidth}
                      onClick={() => onStepColumn(key, "decrease")}
                      className="rounded border border-line bg-bg-surface p-1 text-ink hover:border-teal hover:text-teal disabled:opacity-35 cursor-pointer transition"
                      title={`Disminuir ${spec.label}`}
                    >
                      <Minus className="size-3" />
                    </button>
                    <input
                      type="range"
                      min={spec.minWidth}
                      max={spec.maxWidth}
                      value={w}
                      onChange={(e) => onSetColumnWidth(key, Number(e.target.value))}
                      className="w-16 h-1 accent-teal cursor-pointer"
                      aria-label={`Ancho de ${spec.label}`}
                    />
                    <button
                      type="button"
                      disabled={w >= spec.maxWidth}
                      onClick={() => onStepColumn(key, "increase")}
                      className="rounded border border-line bg-bg-surface p-1 text-ink hover:border-teal hover:text-teal disabled:opacity-35 cursor-pointer transition"
                      title={`Ampliar ${spec.label}`}
                    >
                      <Plus className="size-3" />
                    </button>
                    <span className="w-10 text-right font-mono text-[10px] text-ink-subtle tabular-nums">
                      {w}px
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="flex justify-end border-t border-line pt-2">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md bg-bg-subtle px-3 py-1 text-xs font-semibold text-ink hover:bg-line transition cursor-pointer"
            >
              Listo
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
