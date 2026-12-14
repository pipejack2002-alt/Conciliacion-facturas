import { useMemo, useState, useEffect, useRef } from "react";
import { ArrowUp, ArrowDown, AlertTriangle, Sparkles, Copy, ShieldCheck, Download, Loader2, MoveHorizontal } from "lucide-react";
import { BadgeEstado } from "../badge-estado";
import { reviewOf, useConciliacion, type Review } from "@/lib/store";
import { daysAgo, formatDate, formatMoneyExact } from "@/lib/format";
import { getTaxInsight } from "@/lib/tax-insights";
import type { ConciliacionRow, EstadoConciliacion } from "@/lib/types";
import { cn } from "@/lib/cn";
import {
  DOC_COLUMN_STORAGE_KEY,
  DOC_TABLE_COLUMNS,
  type DocColumnKey,
} from "@/lib/column-resize";
import { ColumnHeader } from "./column-header";
import { ColumnsLayoutButton } from "./column-resize-controls";
import { useColumnWidths } from "./use-column-widths";
import { CopyButton, getInitials } from "./board-utils";
import { TablePagination } from "./table-pagination";
import { BatchActionsBar } from "./batch-actions-bar";
import { HighlightedText } from "./highlighted-text";
import { exportAuditoriaXlsx } from "@/lib/export-excel";

export function DocTable({
  rows,
  selectedId,
  reviews,
  onSelect,
  onOpenDianUnlocker,
  onDirectDownloadPdf,
  onBatchDownloadPdfs,
  downloadingIds,
  unlockedCufes,
  footer,
  compact,
}: {
  rows: ConciliacionRow[];
  selectedId: string | null;
  reviews: Record<string, Review>;
  onSelect: (id: string) => void;
  onOpenDianUnlocker?: (row: ConciliacionRow) => void;
  onDirectDownloadPdf?: (row: ConciliacionRow) => void;
  onBatchDownloadPdfs?: (rows: ConciliacionRow[]) => void;
  downloadingIds?: Set<string>;
  unlockedCufes?: Set<string>;
  footer?: string;
  compact?: boolean;
}) {
  const sort = useConciliacion((s) => s.sort);
  const sortDirection = useConciliacion((s) => s.sortDirection);
  const setSort = useConciliacion((s) => s.setSort);
  const columnFilters = useConciliacion((s) => s.columnFilters);
  const setColumnFilter = useConciliacion((s) => s.setColumnFilter);
  const clearColumnFilter = useConciliacion((s) => s.clearColumnFilter);
  const markValidated = useConciliacion((s) => s.markValidated);
  const flash = useConciliacion((s) => s.flash);
  const result = useConciliacion((s) => s.result);
  const query = useConciliacion((s) => s.query);

  // Paginación de alto rendimiento para grandes volúmenes de facturas
  const [pageSize, setPageSize] = useState<number>(compact ? 0 : 50);
  const [currentPage, setCurrentPage] = useState<number>(1);

  // Selección múltiple para acciones masivas (Batch Actions)
  const [selectedBatchIds, setSelectedBatchIds] = useState<Set<string>>(new Set());

  // Anchos dinámicos e interactivos por columna con persistencia local
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const {
    widths: colWidths,
    totalColumnsWidth,
    isCustomized: hasCustomWidths,
    setColumnWidth,
    nudgeColumnWidth,
    toggleColumnAutoExpand,
    resetColumnWidth,
    resetAllWidths,
    applyPreset,
    fitToContainer,
  } = useColumnWidths(DOC_COLUMN_STORAGE_KEY, DOC_TABLE_COLUMNS);

  const checkboxColWidth = compact ? 0 : 38;
  const totalTableWidth = totalColumnsWidth + checkboxColWidth;

  function getResizeProps(col: DocColumnKey) {
    return {
      width: colWidths[col],
      resizeSpec: DOC_TABLE_COLUMNS[col],
      hasAnyCustomWidth: hasCustomWidths,
      onResize: (next: number) => setColumnWidth(col, next),
      onStepWidth: (dir: "increase" | "decrease") => nudgeColumnWidth(col, dir),
      onToggleAutoExpand: () => toggleColumnAutoExpand(col),
      onResetWidth: () => resetColumnWidth(col),
      onResetAllWidths: resetAllWidths,
    };
  }

  // Reset de página y selección al cambiar datos o filtros
  useEffect(() => {
    setCurrentPage(1);
    setSelectedBatchIds(new Set());
  }, [rows]);

  const totalPages = pageSize === 0 ? 1 : Math.max(1, Math.ceil(rows.length / pageSize));

  const paginatedRows = useMemo(() => {
    if (pageSize === 0 || compact) return rows;
    const start = (currentPage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, currentPage, pageSize, compact]);

  const selectedRowsList = useMemo(() => {
    return rows.filter((r) => selectedBatchIds.has(r.id));
  }, [rows, selectedBatchIds]);

  function handleBatchMark(action: "validada" | "omitir") {
    if (selectedRowsList.length === 0) return;
    selectedRowsList.forEach((r) => {
      markValidated(r, action);
    });
    flash(
      action === "validada"
        ? `✅ ${selectedRowsList.length} documento${selectedRowsList.length === 1 ? "" : "s"} marcado${selectedRowsList.length === 1 ? "" : "s"} como validado${selectedRowsList.length === 1 ? "" : "s"}.`
        : `Marcas removidas en ${selectedRowsList.length} documento${selectedRowsList.length === 1 ? "" : "s"}.`
    );
    setSelectedBatchIds(new Set());
  }

  function handleBatchExport() {
    if (!result || selectedRowsList.length === 0) return;
    exportAuditoriaXlsx(selectedRowsList, result, "seleccionadas", reviews);
    flash(`Descargando ${selectedRowsList.length} registro${selectedRowsList.length === 1 ? "" : "s"} seleccionado${selectedRowsList.length === 1 ? "" : "s"} en Excel...`);
  }

  const stateCounts = useMemo(() => {
    const map: Record<string, number> = {};
    for (const r of rows) {
      map[r.estado] = (map[r.estado] || 0) + 1;
    }
    return map;
  }, [rows]);

  const stateOptions: { id: EstadoConciliacion; label: string }[] = [
    { id: "pendiente", label: "Por registrar" },
    { id: "posible_typo", label: "Revisar factura" },
    { id: "totalizado", label: "Totalizados" },
    { id: "duplicado", label: "Dobles" },
    { id: "diferencia", label: "Diferencias" },
    { id: "cruce_nc", label: "Cruces NC" },
    { id: "conciliado", label: "Registrados" },
    { id: "solo_siigo", label: "Solo libros" },
  ];

  return (
    <div className="relative">
      {!compact && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line/70 bg-bg-subtle/35 px-3 py-1.5 text-[11px] text-ink-subtle">
          <span className="inline-flex items-center gap-1.5">
            <MoveHorizontal className="size-3.5 text-teal shrink-0" />
            <span>
              Arrastra los bordes <strong className="font-semibold text-ink">↔</strong> de cada encabezado (o doble clic) para ampliar o disminuir columnas
            </span>
          </span>
          <ColumnsLayoutButton
            specs={DOC_TABLE_COLUMNS}
            widths={colWidths}
            isCustomized={hasCustomWidths}
            onStepColumn={nudgeColumnWidth}
            onSetColumnWidth={setColumnWidth}
            onToggleAutoExpand={toggleColumnAutoExpand}
            onApplyPreset={applyPreset}
            onFitToContainer={() => {
              const containerW = scrollContainerRef.current?.clientWidth;
              if (containerW && containerW > 320) {
                fitToContainer(containerW - checkboxColWidth - 2);
              }
            }}
            onResetAll={resetAllWidths}
          />
        </div>
      )}

      <div ref={scrollContainerRef} className="overflow-x-auto">
        <table
          className="text-left text-sm table-fixed border-collapse"
          style={{ width: "100%", minWidth: `${totalTableWidth}px` }}
        >
          <colgroup>
            {!compact && <col style={{ width: `${checkboxColWidth}px` }} />}
            <col style={{ width: `${colWidths.estado}px` }} />
            <col style={{ width: `${colWidths.documento}px` }} />
            <col style={{ width: `${colWidths.proveedor}px` }} />
            <col style={{ width: `${colWidths.cufe}px` }} />
            <col style={{ width: `${colWidths.fecha}px` }} />
            <col style={{ width: `${colWidths.dian}px` }} />
            <col style={{ width: `${colWidths.libros}px` }} />
            <col />
          </colgroup>
          {!compact ? (
            <thead className="sticky top-0 z-10 border-b border-line bg-bg-surface/95 backdrop-blur text-[11px] sm:text-xs uppercase tracking-wider text-ink-subtle shadow-xs">
              <tr>
                {!compact && (
                  <th className="w-[38px] px-2 py-2.5 text-center border-r border-line/40">
                    <input
                      type="checkbox"
                      checked={paginatedRows.length > 0 && paginatedRows.every((r) => selectedBatchIds.has(r.id))}
                      onChange={(e) => {
                        const next = new Set(selectedBatchIds);
                        if (e.target.checked) {
                          paginatedRows.forEach((r) => next.add(r.id));
                        } else {
                          paginatedRows.forEach((r) => next.delete(r.id));
                        }
                        setSelectedBatchIds(next);
                      }}
                      className="size-3.5 rounded border-line text-teal focus:ring-teal cursor-pointer accent-teal"
                      title="Seleccionar todas las visibles en esta página"
                    />
                  </th>
                )}
                <ColumnHeader
                  columnKey="estado"
                  title="ESTADO"
                  {...getResizeProps("estado")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: Estado</span>
                    {columnFilters.estado?.length ? (
                      <button
                        type="button"
                        onClick={() => clearColumnFilter("estado")}
                        className="text-[11px] text-teal hover:underline font-semibold cursor-pointer"
                      >
                        Limpiar
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar:</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("estado", "asc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "estado" && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3" /> Prioridad
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("estado", "desc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "estado" && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3" /> Invertido
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Filtrar por estado:</span>
                    <div className="space-y-1 max-h-44 overflow-y-auto pr-1">
                      {stateOptions.map((opt) => {
                        const count = stateCounts[opt.id] || 0;
                        const isChecked = columnFilters.estado?.includes(opt.id) ?? false;
                        return (
                          <label
                            key={opt.id}
                            className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-bg-subtle cursor-pointer text-xs"
                          >
                            <div className="flex items-center gap-1.5">
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={(e) => {
                                  const curr = columnFilters.estado || [];
                                  const next = e.target.checked
                                    ? [...curr, opt.id]
                                    : curr.filter((s) => s !== opt.id);
                                  if (next.length === 0) clearColumnFilter("estado");
                                  else setColumnFilter("estado", next);
                                }}
                                className="rounded border-line text-teal focus:ring-teal size-3.5"
                              />
                              <span>{opt.label}</span>
                            </div>
                            <span className="text-[10px] text-ink-subtle font-mono">{count}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />

            <ColumnHeader
              columnKey="documento"
              title="DOCUMENTO"
              className="whitespace-nowrap"
              {...getResizeProps("documento")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: Documento</span>
                    {columnFilters.tipo?.length ? (
                      <button
                        type="button"
                        onClick={() => clearColumnFilter("tipo")}
                        className="text-[11px] text-teal hover:underline font-semibold cursor-pointer"
                      >
                        Limpiar
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar por número:</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("documento", "asc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "documento" && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3" /> A → Z (Asc)
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("documento", "desc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "documento" && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3" /> Z → A (Desc)
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Filtrar por tipo de documento:</span>
                    <div className="space-y-1">
                      {[
                        { id: "Factura", label: "Facturas electrónicas" },
                        { id: "soporte", label: "Documentos soporte" },
                        { id: "Nomina", label: "Nómina electrónica" },
                        { id: "crédito", label: "Notas crédito" },
                        { id: "equivalente", label: "Documentos equivalentes" },
                      ].map((t) => {
                        const isChecked = columnFilters.tipo?.includes(t.id) ?? false;
                        return (
                          <label
                            key={t.id}
                            className="flex items-center gap-2 rounded px-2 py-1 hover:bg-bg-subtle cursor-pointer text-xs"
                          >
                            <input
                              type="checkbox"
                              checked={isChecked}
                              onChange={(e) => {
                                const curr = columnFilters.tipo || [];
                                const next = e.target.checked
                                  ? [...curr, t.id]
                                  : curr.filter((x) => x !== t.id);
                                if (next.length === 0) clearColumnFilter("tipo");
                                else setColumnFilter("tipo", next);
                              }}
                              className="rounded border-line text-teal focus:ring-teal size-3.5"
                            />
                            <span>{t.label}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />

            <ColumnHeader
              columnKey="proveedor"
              title="PROVEEDOR / CLIENTE"
              {...getResizeProps("proveedor")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: Proveedor</span>
                    {columnFilters.proveedor?.trim() ? (
                      <button
                        type="button"
                        onClick={() => clearColumnFilter("proveedor")}
                        className="text-[11px] text-teal hover:underline font-semibold cursor-pointer"
                      >
                        Limpiar
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar alfabéticamente:</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("proveedor", "asc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "proveedor" && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3" /> A → Z
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("proveedor", "desc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "proveedor" && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3" /> Z → A
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Filtrar por proveedor o NIT:</span>
                    <input
                      type="text"
                      placeholder="Ej. Éxito, Claro, 900..."
                      value={columnFilters.proveedor || ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val.trim()) clearColumnFilter("proveedor");
                        else setColumnFilter("proveedor", val);
                      }}
                      className="w-full rounded-lg border border-line bg-bg-elevated px-2.5 py-1.5 text-xs outline-none focus:border-teal"
                    />
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />

            <ColumnHeader
              columnKey="cufe"
              title="CUFE"
              {...getResizeProps("cufe")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: CUFE</span>
                    {columnFilters.hasCufe != null ? (
                      <button
                        type="button"
                        onClick={() => clearColumnFilter("hasCufe")}
                        className="text-[11px] text-teal hover:underline font-semibold cursor-pointer"
                      >
                        Limpiar
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar:</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("cufe", "asc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "cufe" && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3" /> Con CUFE 1°
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("cufe", "desc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "cufe" && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3" /> Sin CUFE 1°
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Filtrar por presencia de CUFE:</span>
                    <div className="space-y-1">
                      <button
                        type="button"
                        onClick={() => { clearColumnFilter("hasCufe"); close(); }}
                        className={cn(
                          "w-full text-left rounded px-2 py-1 text-xs transition cursor-pointer",
                          columnFilters.hasCufe == null ? "bg-teal-soft text-teal font-semibold" : "hover:bg-bg-subtle text-ink"
                        )}
                      >
                        Todos los documentos
                      </button>
                      <button
                        type="button"
                        onClick={() => { setColumnFilter("hasCufe", true); close(); }}
                        className={cn(
                          "w-full text-left rounded px-2 py-1 text-xs transition cursor-pointer",
                          columnFilters.hasCufe === true ? "bg-teal-soft text-teal font-semibold" : "hover:bg-bg-subtle text-ink"
                        )}
                      >
                        Solo con CUFE registrado
                      </button>
                      <button
                        type="button"
                        onClick={() => { setColumnFilter("hasCufe", false); close(); }}
                        className={cn(
                          "w-full text-left rounded px-2 py-1 text-xs transition cursor-pointer",
                          columnFilters.hasCufe === false ? "bg-teal-soft text-teal font-semibold" : "hover:bg-bg-subtle text-ink"
                        )}
                      >
                        Solo sin CUFE
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />

            <ColumnHeader
              columnKey="fecha"
              title="FECHA"
              className="whitespace-nowrap"
              {...getResizeProps("fecha")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: Fecha</span>
                    {columnFilters.fechaRange && columnFilters.fechaRange !== "all" ? (
                      <button
                        type="button"
                        onClick={() => clearColumnFilter("fechaRange")}
                        className="text-[11px] text-teal hover:underline font-semibold cursor-pointer"
                      >
                        Limpiar
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar cronológicamente:</span>
                    <div className="space-y-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("fecha", "asc"); close(); }}
                        className={cn(
                          "w-full flex items-center justify-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition cursor-pointer",
                          sort === "fecha" && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3.5 shrink-0" />
                        <span>Menor a mayor (más antiguo primero)</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("fecha", "desc"); close(); }}
                        className={cn(
                          "w-full flex items-center justify-start gap-2 rounded-md border px-2.5 py-1.5 text-xs transition cursor-pointer",
                          sort === "fecha" && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3.5 shrink-0" />
                        <span>Mayor a menor (más reciente primero)</span>
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Filtrar por período:</span>
                    <div className="space-y-1">
                      {[
                        { id: "all", label: "Todas las fechas" },
                        { id: "7dias", label: "Últimos 7 días" },
                        { id: "15dias", label: "Últimos 15 días" },
                        { id: "30dias", label: "Últimos 30 días" },
                        { id: "mas30dias", label: "Más de 30 días" },
                      ].map((opt) => {
                        const isCurrent = (columnFilters.fechaRange || "all") === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              if (opt.id === "all") clearColumnFilter("fechaRange");
                              else setColumnFilter("fechaRange", opt.id as any);
                              close();
                            }}
                            className={cn(
                              "w-full text-left rounded px-2 py-1 text-xs transition cursor-pointer",
                              isCurrent ? "bg-teal-soft text-teal font-semibold" : "hover:bg-bg-subtle text-ink"
                            )}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />

            <ColumnHeader
              columnKey="dian"
              title="DIAN"
              align="right"
              className="whitespace-nowrap"
              {...getResizeProps("dian")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: Monto DIAN</span>
                    {columnFilters.montoRange && columnFilters.montoRange !== "all" ? (
                      <button
                        type="button"
                        onClick={() => clearColumnFilter("montoRange")}
                        className="text-[11px] text-teal hover:underline font-semibold cursor-pointer"
                      >
                        Limpiar
                      </button>
                    ) : null}
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar por valor:</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("dian", "desc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          (sort === "dian" || sort === "monto") && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3" /> Mayor a menor
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("dian", "asc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          (sort === "dian" || sort === "monto") && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3" /> Menor a mayor
                      </button>
                    </div>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Filtrar por rango:</span>
                    <div className="space-y-1">
                      {[
                        { id: "all", label: "Todos los montos" },
                        { id: "gte5m", label: "≥ $5.000.000 (Altos)" },
                        { id: "1m_5m", label: "$1.000.000 a $5.000.000" },
                        { id: "lt1m", label: "< $1.000.000 (Menores)" },
                      ].map((opt) => {
                        const isCurrent = (columnFilters.montoRange || "all") === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => {
                              if (opt.id === "all") clearColumnFilter("montoRange");
                              else setColumnFilter("montoRange", opt.id as any);
                              close();
                            }}
                            className={cn(
                              "w-full text-left rounded px-2 py-1 text-xs transition cursor-pointer",
                              isCurrent ? "bg-teal-soft text-teal font-semibold" : "hover:bg-bg-subtle text-ink"
                            )}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />

            <ColumnHeader
              columnKey="libros"
              title="LIBROS"
              align="right"
              className="whitespace-nowrap"
              {...getResizeProps("libros")}
              renderFilter={(close) => (
                <div className="space-y-3">
                  <div className="flex items-center justify-between border-b border-line pb-2">
                    <span className="font-semibold text-ink">Columna: Libros</span>
                  </div>

                  <div>
                    <span className="text-[11px] font-medium text-ink-subtle block mb-1">Ordenar por valor en libros:</span>
                    <div className="grid grid-cols-2 gap-1.5">
                      <button
                        type="button"
                        onClick={() => { setSort("libros", "desc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "libros" && sortDirection === "desc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowDown className="size-3" /> Mayor a menor
                      </button>
                      <button
                        type="button"
                        onClick={() => { setSort("libros", "asc"); close(); }}
                        className={cn(
                          "flex items-center justify-center gap-1 rounded-md border px-2 py-1 text-xs transition cursor-pointer",
                          sort === "libros" && sortDirection === "asc"
                            ? "bg-teal text-bg-elevated border-teal font-semibold"
                            : "border-line bg-bg-subtle hover:bg-teal-soft/50 text-ink"
                        )}
                      >
                        <ArrowUp className="size-3" /> Menor a mayor
                      </button>
                    </div>
                  </div>

                  <div className="flex justify-end pt-1 border-t border-line">
                    <button
                      type="button"
                      onClick={close}
                      className="rounded-md bg-bg-subtle px-2.5 py-1 text-xs font-medium text-ink hover:bg-line transition cursor-pointer"
                    >
                      Listo
                    </button>
                  </div>
                </div>
              )}
            />
            <th className="p-0" aria-hidden="true" />
          </tr>
        </thead>
      ) : null}
      <tbody>
        {paginatedRows.map((r) => {
          const dias = daysAgo(r.fecha);
          const done = reviewOf(reviews, r)?.done;
          const action = reviewOf(reviews, r)?.action;
          const insight = getTaxInsight(r);

          return (
            <tr
              key={r.id}
              onClick={() => {
                const sel = window.getSelection()?.toString();
                if (sel && sel.trim().length > 0) return;
                onSelect(r.id);
              }}
              className={cn(
                "cursor-pointer border-b border-line/70 last:border-0 hover:bg-teal-soft/30 transition-all duration-150 select-text",
                selectedId === r.id && "bg-teal-soft/70 ring-1 ring-inset ring-teal/30",
                done && "opacity-55",
              )}
            >
              {!compact && (
                <td className="w-[38px] px-2 py-2 text-center align-top" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    checked={selectedBatchIds.has(r.id)}
                    onChange={(e) => {
                      const next = new Set(selectedBatchIds);
                      if (e.target.checked) next.add(r.id);
                      else next.delete(r.id);
                      setSelectedBatchIds(next);
                    }}
                    className="size-3.5 rounded border-line text-teal focus:ring-teal cursor-pointer accent-teal"
                  />
                </td>
              )}
              <td className="px-2.5 py-2 overflow-hidden align-top">
                <div className="flex flex-col items-start gap-1 min-w-0">
                  <div className="flex items-center gap-1 flex-wrap max-w-full">
                    <BadgeEstado estado={r.estado} />
                    {done ? (
                      <span className="text-[10px] font-semibold text-ok">
                        {action === "omitir" ? "Omitida" : "Validada"}
                      </span>
                    ) : null}
                  </div>
                  {insight && (
                    <span
                      className={cn(
                        "inline-flex items-center gap-1 max-w-full rounded px-1.5 py-0.5 text-[10px] font-bold border shadow-2xs",
                        insight.tipo === "contado_exento" || insight.tipo === "retencion_asumida"
                          ? "bg-emerald-50 text-emerald-900 border-emerald-300 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-700/60 font-semibold"
                          : insight.tipo === "redondeo"
                          ? "bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600"
                          : insight.tipo === "retefuente"
                          ? "bg-amber-100 text-amber-950 border-amber-400 dark:bg-amber-950/70 dark:text-amber-200 dark:border-amber-700/60"
                          : insight.tipo === "iva"
                          ? "bg-blue-100 text-blue-950 border-blue-400 dark:bg-blue-950/70 dark:text-blue-200 dark:border-blue-700/60"
                          : insight.tipo === "trm_diferencia"
                          ? "bg-sky-100 text-sky-950 border-sky-400 dark:bg-sky-950/70 dark:text-sky-200 dark:border-sky-700/60"
                          : insight.tipo === "comision_bancaria"
                          ? "bg-emerald-100 text-emerald-950 border-emerald-400 dark:bg-emerald-950/70 dark:text-emerald-200 dark:border-emerald-700/60"
                          : insight.tipo === "riesgo_fiscal_radian" || insight.tipo === "posible_duplicado"
                          ? "bg-rose-100 text-rose-950 border-rose-300 dark:bg-rose-950/70 dark:text-rose-200 dark:border-rose-700/60 font-extrabold"
                          : "bg-teal-100 text-teal-950 border-teal-400 dark:bg-teal-950/70 dark:text-teal-200 dark:border-teal-700/60",
                      )}
                      title={insight.detalle}
                    >
                      {insight.tipo === "riesgo_fiscal_radian" || insight.tipo === "posible_duplicado" ? (
                        <AlertTriangle className="size-2.5 shrink-0 text-rose-600 dark:text-rose-400" />
                      ) : insight.tipo === "contado_exento" || insight.tipo === "retencion_asumida" ? (
                        <ShieldCheck className="size-2.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                      ) : (
                        <Sparkles className="size-2.5 shrink-0 text-current" />
                      )}
                      <span className="truncate">{insight.etiqueta}</span>
                    </span>
                  )}
                </div>
              </td>
              <td className="px-2.5 py-2 overflow-hidden align-top whitespace-nowrap">
                <div className="flex items-center gap-1.5 min-w-0">
                  <HighlightedText
                    text={r.numero || "—"}
                    query={query}
                    className="font-bold tabular-nums select-text text-ink text-xs sm:text-sm tracking-tight truncate"
                  />
                  {r.numero && (
                    <CopyButton
                      text={r.numero}
                      label={`Copiar N° ${r.numero}`}
                      successMessage={`N° de documento ${r.numero} copiado`}
                      className="rounded p-0.5 text-ink-subtle hover:bg-teal-soft hover:text-teal transition cursor-pointer shrink-0"
                    >
                      <Copy className="size-3" />
                    </CopyButton>
                  )}
                </div>
              </td>
              <td className="px-2.5 py-2 overflow-hidden align-top">
                <div className="flex items-start gap-2 min-w-0">
                  <div className="flex size-6 shrink-0 items-center justify-center rounded bg-teal-soft/80 text-[9px] font-bold text-teal shadow-2xs mt-0.5">
                    {getInitials(r.nombreContraparte)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <div className="min-w-0 flex-1 truncate font-semibold text-ink text-xs select-text" title={r.nombreContraparte}>
                        <HighlightedText text={r.nombreContraparte || "—"} query={query} />
                      </div>
                      {r.nombreContraparte && (
                        <CopyButton
                          text={r.nombreContraparte}
                          label="Copiar nombre del proveedor"
                          successMessage={`Proveedor "${r.nombreContraparte}" copiado`}
                          className="rounded p-0.5 text-ink-subtle hover:bg-teal-soft hover:text-teal transition cursor-pointer shrink-0"
                        >
                          <Copy className="size-2.5" />
                        </CopyButton>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                      <HighlightedText
                        text={r.nitContraparte}
                        query={query}
                        className="font-mono text-[11px] text-ink-subtle font-medium select-text truncate"
                      />
                      {r.nitContraparte && (
                        <CopyButton
                          text={r.nitContraparte}
                          label="Copiar NIT al portapapeles"
                          successMessage={`NIT ${r.nitContraparte} copiado`}
                        />
                      )}
                    </div>
                    {r.linked.length ? (
                      <div className="mt-0.5 text-[11px] text-info font-medium truncate w-full" title={r.linked.map((l) => l.numero).join(", ")}>
                        {r.estado === "solo_siigo" ? "DIAN: " : "Cruza con: "}
                        {r.linked.map((l) => l.numero).join(", ")}
                      </div>
                    ) : null}
                    {r.alerta ? (
                      r.estado === "duplicado" ? (
                        <div
                          className="mt-1 inline-flex items-start gap-1 rounded-md bg-rose-50 dark:bg-rose-950/60 px-2 py-0.5 text-[11px] font-semibold text-rose-900 dark:text-rose-200 border border-rose-200/90 dark:border-rose-700/60 leading-snug select-text max-w-full shadow-2xs"
                          title={r.alerta}
                        >
                          <AlertTriangle className="size-3 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                          <span className="line-clamp-2">{r.alerta}</span>
                        </div>
                      ) : r.estado === "posible_typo" ? (
                        <div
                          className="mt-1 inline-flex items-center gap-1 rounded-md bg-amber-50 dark:bg-amber-950/60 px-2 py-0.5 text-[11px] font-medium text-amber-900 dark:text-amber-200 border border-amber-200/90 dark:border-amber-700/60 leading-snug select-text max-w-full shadow-2xs"
                          title={r.alerta}
                        >
                          <Sparkles className="size-3 text-amber-600 dark:text-amber-400 shrink-0" />
                          <span className="truncate">{r.alerta}</span>
                        </div>
                      ) : (
                        <div
                          className="mt-0.5 line-clamp-2 text-[11px] text-amber-800 dark:text-amber-300 font-medium leading-snug select-text w-full"
                          title={r.alerta}
                        >
                          {r.alerta}
                        </div>
                      )
                    ) : null}
                  </div>
                </div>
              </td>
              <td className="px-2 py-2 overflow-hidden align-top">
                {r.cufe ? (() => {
                  const isDownloading = Boolean(downloadingIds?.has(r.id));
                  const isUnlockedReady = Boolean(unlockedCufes?.has(r.cufe.toLowerCase()));
                  return (
                    <div className="flex items-center justify-between gap-1 min-w-0" onClick={(e) => e.stopPropagation()}>
                      <CopyButton
                        text={r.cufe}
                        label="Copiar CUFE"
                        successMessage="CUFE copiado al portapapeles"
                        className="group inline-flex items-center gap-1 min-w-0 flex-1 truncate rounded px-1 py-0.5 font-mono text-[10px] text-ink-muted hover:bg-teal-soft hover:text-teal transition cursor-pointer"
                      >
                        <Copy className="size-2.5 shrink-0 opacity-40 group-hover:opacity-100 transition-opacity" />
                        <span className="truncate">{r.cufe}</span>
                      </CopyButton>
                      {(onDirectDownloadPdf || onOpenDianUnlocker) && (
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (onDirectDownloadPdf) {
                              onDirectDownloadPdf(r);
                            } else if (onOpenDianUnlocker) {
                              onOpenDianUnlocker(r);
                            }
                          }}
                          title={
                            isUnlockedReady
                              ? `Descargar ${r.numero}_SIN_CLAVE.pdf (ya libre de contraseña)`
                              : `Descargar PDF de ${r.numero} sin contraseña`
                          }
                          className={cn(
                            "inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] font-extrabold transition cursor-pointer shrink-0 shadow-2xs disabled:opacity-60",
                            isUnlockedReady
                              ? "border-ok/40 bg-ok-bg text-ok hover:bg-ok hover:text-white"
                              : "border-teal/50 bg-teal text-white hover:bg-teal-deep",
                          )}
                        >
                          {isDownloading ? (
                            <>
                              <Loader2 className="size-2.5 shrink-0 animate-spin" />
                              <span>PDF…</span>
                            </>
                          ) : (
                            <>
                              <Download className="size-2.5 shrink-0" />
                              <span>{isUnlockedReady ? "Sin Clave" : "PDF"}</span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  );
                })() : (
                  <span className="text-ink-subtle text-xs">—</span>
                )}
              </td>
              <td className="px-2 py-2 overflow-hidden align-top whitespace-nowrap tabular-nums text-ink-muted text-xs">
                <div className="truncate">{formatDate(r.fecha)}</div>
                {dias != null ? (
                  <div className={cn("text-[10px] font-medium truncate", dias > 30 ? "text-danger" : "text-ink-subtle")}>
                    {dias} {dias === 1 ? "día" : "días"}
                  </div>
                ) : null}
              </td>
              <td className="px-2.5 pr-3.5 py-2 overflow-hidden align-top whitespace-nowrap text-right tabular-nums">
                <div className="font-semibold text-ink text-xs sm:text-sm truncate">{formatMoneyExact(r.totalDian)}</div>
                {r.iva ? (
                  <div className="text-[10px] text-ink-subtle truncate" title="IVA en DIAN">
                    IVA {formatMoneyExact(r.iva)}
                  </div>
                ) : null}
              </td>
              <td className="px-2.5 pr-3.5 py-2 overflow-hidden align-top whitespace-nowrap text-right tabular-nums">
                <div className="font-semibold text-ink text-xs sm:text-sm truncate">
                  {r.hits.length ? formatMoneyExact(r.totalSiigo) : "—"}
                </div>
                {r.hits.length ? (
                  <div
                    className={cn(
                      "text-[10px] font-semibold truncate",
                      r.diferencia === 0
                        ? "text-ok"
                        : r.estado === "conciliado" && Math.abs(r.diferencia) <= 1000
                          ? "text-ink-subtle"
                          : "text-danger",
                    )}
                  >
                    {r.diferencia === 0
                      ? "Cuadrado"
                      : r.estado === "conciliado" && Math.abs(r.diferencia) <= 1000
                        ? `Redondeo ${formatMoneyExact(r.diferencia)}`
                        : `Dif. ${formatMoneyExact(r.diferencia)}`}
                  </div>
                ) : null}
              </td>
              <td className="p-0" aria-hidden="true" />
            </tr>
          );
        })}
      </tbody>
      {footer ? (() => {
        const totalDianVis = rows.reduce((s, r) => s + (r.estado === "solo_siigo" ? 0 : r.totalDian), 0);
        const totalIvaVis = rows.reduce((s, r) => s + (r.iva || 0), 0);
        const totalLibrosVis = rows.reduce((s, r) => s + (r.hits.length || r.estado === "solo_siigo" ? r.totalSiigo : 0), 0);
        const difVis = totalDianVis - totalLibrosVis;
        return (
          <tfoot className="border-t border-line bg-bg-subtle/60 text-xs font-medium text-ink-muted">
            <tr>
              <td colSpan={!compact ? 6 : 5} className="px-3 py-2.5 text-right">
                <span className="font-semibold text-ink">Totales visibles ({rows.length} {rows.length === 1 ? "registro" : "registros"})</span>
              </td>
              <td className="px-2.5 pr-3.5 py-2.5 text-right font-mono whitespace-nowrap overflow-hidden">
                <div className="font-bold text-ink truncate">{footer}</div>
                {totalIvaVis > 0 && (
                  <div className="text-[10px] text-ink-subtle truncate">IVA {formatMoneyExact(totalIvaVis)}</div>
                )}
              </td>
              <td className="px-2.5 pr-3.5 py-2.5 text-right font-mono whitespace-nowrap overflow-hidden">
                <div className="font-bold text-ink truncate">{totalLibrosVis > 0 ? formatMoneyExact(totalLibrosVis) : "—"}</div>
                {totalLibrosVis > 0 && (
                  <div className={cn("text-[10px] font-semibold truncate", difVis === 0 ? "text-ok" : "text-danger")}>
                    {difVis === 0 ? "Cuadrado" : `Dif. ${formatMoneyExact(difVis)}`}
                  </div>
                )}
              </td>
              <td className="p-0" aria-hidden="true" />
            </tr>
          </tfoot>
        );
      })() : null}
      </table>
    </div>

    {!compact && (
      <TablePagination
        currentPage={currentPage}
        totalPages={totalPages}
        pageSize={pageSize}
        totalItems={rows.length}
        onPageChange={setCurrentPage}
        onPageSizeChange={(newSize) => {
          setPageSize(newSize);
          setCurrentPage(1);
        }}
      />
    )}

    {!compact && (
      <BatchActionsBar
        selectedRows={selectedRowsList}
        onMarkValidated={handleBatchMark}
        onExportSelected={handleBatchExport}
        onDownloadPdfs={onBatchDownloadPdfs}
        onClearSelection={() => setSelectedBatchIds(new Set())}
      />
    )}
  </div>
  );
}
