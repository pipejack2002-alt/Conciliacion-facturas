import { useEffect, useState } from "react";
import { AlertTriangle, Check, Copy, Sparkles, X, ShieldCheck, BookOpen, Unlock, ExternalLink, Edit3, Link2, Download, Loader2 } from "lucide-react";
import { BadgeEstado } from "../badge-estado";
import { reviewOf, useConciliacion } from "@/lib/store";
import { daysAgo, formatDate, formatMoneyExact } from "@/lib/format";
import { getTaxInsight } from "@/lib/tax-insights";
import { inferPucAccountForRow, saveLearnedPucRule } from "@/lib/puc-classifier";
import { exportSiigoTemplateXlsx } from "@/lib/export-siigo";
import { exportWorldOfficeTemplateXlsx } from "@/lib/export-worldoffice";
import { exportHelisaTemplateXlsx } from "@/lib/export-helisa";
import { exportExtraErpTemplateXlsx } from "@/lib/export-multi-erp";
import { buildDianQrDirectUrl, getNitSinDv } from "@/lib/dian-pdf-unlocker";
import type { UblInvoiceDetail } from "@/lib/parse-dian-ubl-detail";
import type { ConciliacionRow } from "@/lib/types";
import { cn } from "@/lib/cn";
import { CopyButton, Field } from "./board-utils";

export function DetailDrawer({
  row,
  onClose,
  onPrev,
  onNext,
  onOpenDianUnlocker,
  onDirectDownloadPdf,
  isDownloadingPdf,
  isPdfUnlocked,
  ublDetail,
}: {
  row: ConciliacionRow;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onOpenDianUnlocker?: (row: ConciliacionRow) => void;
  onDirectDownloadPdf?: (row: ConciliacionRow) => void;
  isDownloadingPdf?: boolean;
  isPdfUnlocked?: boolean;
  ublDetail?: UblInvoiceDetail;
}) {
  const review = useConciliacion((s) => reviewOf(s.reviews, row));
  const setReview = useConciliacion((s) => s.setReview);
  const markValidated = useConciliacion((s) => s.markValidated);
  const linkManualRow = useConciliacion((s) => s.linkManualRow);
  const flash = useConciliacion((s) => s.flash);
  const mov = useConciliacion((s) => s.mov);
  const result = useConciliacion((s) => s.result);
  const dias = daysAgo(row.fecha);
  const insight = getTaxInsight(row);
  const [pucVersion, setPucVersion] = useState(0);
  const [editingPuc, setEditingPuc] = useState(false);
  const [customCuentaGasto, setCustomCuentaGasto] = useState("");
  const [customNombreGasto, setCustomNombreGasto] = useState("");
  const [manualSearch, setManualSearch] = useState("");

  // Re-calcula al guardar una regla PUC aprendida (pucVersion)
  const pucSuggestion =
    row.grupo === "Recibido" && row.estado !== "solo_siigo" && row.totalDian > 0 && pucVersion >= 0
      ? inferPucAccountForRow(row, mov, result?.company.nit || "")
      : null;

  const isNC = /nota\s*(?:de\s*)?cr[eé]dito/i.test(row.tipo || "");

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "TEXTAREA" || tag === "INPUT") return;
      if (e.key === "Escape") onClose();
      if (e.key === "ArrowLeft" && onPrev) onPrev();
      if (e.key === "ArrowRight" && onNext) onNext();
      if (e.key === "v" || e.key === "V") markValidated(row, "validada");
      if (e.key === "c" || e.key === "C") {
        if (row.cufe) {
          void navigator.clipboard.writeText(row.cufe);
          flash("CUFE copiado");
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [row, onClose, onPrev, onNext, markValidated, flash]);

  function copy(text: string) {
    void navigator.clipboard.writeText(text);
    flash("CUFE copiado");
  }

  const markedAt = review?.at
    ? new Date(review.at).toLocaleString("es-CO", { dateStyle: "short", timeStyle: "short" })
    : "";

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-ink/30 no-print" onClick={onClose}>
      <aside
        className="flex h-full w-full max-w-md sm:max-w-lg lg:max-w-xl flex-col overflow-y-auto border-l border-line bg-bg-elevated p-5 shadow-xl [scrollbar-width:thin]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between gap-3">
          <div>
            <BadgeEstado estado={row.estado} />
            <div className="flex items-center gap-2 mt-2">
              <h2 className="font-display text-2xl font-semibold select-text">{row.numero || "Sin número"}</h2>
              {row.numero && (
                <CopyButton
                  text={row.numero}
                  label="Copiar N° de documento"
                  successMessage={`N° de documento ${row.numero} copiado al portapapeles`}
                  className="rounded p-1 text-ink-subtle hover:bg-teal-soft hover:text-teal transition cursor-pointer"
                >
                  <Copy className="size-4" />
                </CopyButton>
              )}
            </div>
            <p className="text-sm text-ink-muted">{row.tipo}</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-2 hover:bg-bg-subtle" aria-label="Cerrar">
            <X className="size-5" />
          </button>
        </div>

        {/* Card de Insight Tributario / Redondeo si existe */}
        {insight && (
          <div
            className={cn(
              "mb-4 rounded-xl border p-3.5 text-xs shadow-xs",
              insight.tipo === "contado_exento"
                ? "border-emerald-300 bg-emerald-50/95 text-emerald-950 ring-1 ring-emerald-200 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-100 dark:ring-emerald-800/60"
                : insight.tipo === "trm_diferencia"
                ? "border-sky-300 bg-sky-50/90 text-sky-950 dark:border-sky-700/60 dark:bg-sky-950/60 dark:text-sky-100"
                : insight.tipo === "comision_bancaria"
                ? "border-emerald-300 bg-emerald-50/90 text-emerald-950 dark:border-emerald-700/60 dark:bg-emerald-950/60 dark:text-emerald-100"
                : insight.tipo === "riesgo_fiscal_radian"
                ? "border-rose-300 bg-rose-50/95 text-rose-950 ring-1 ring-rose-200 dark:border-rose-700/60 dark:bg-rose-950/60 dark:text-rose-100 dark:ring-rose-800/60"
                : "border-amber-300 bg-amber-50/90 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/60 dark:text-amber-100",
            )}
          >
            <div className="flex items-center gap-1.5 font-bold mb-1.5 text-sm">
              {insight.tipo === "riesgo_fiscal_radian" ? (
                <AlertTriangle className="size-4 shrink-0 text-rose-600 dark:text-rose-400" />
              ) : insight.tipo === "contado_exento" ? (
                <ShieldCheck className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Sparkles className="size-4 shrink-0 text-current" />
              )}
              {insight.tipo === "riesgo_fiscal_radian"
                ? "Alerta Fiscal Preventiva:"
                : insight.tipo === "contado_exento"
                ? "Régimen DIAN Contado:"
                : "Sugerencia Tributaria:"}{" "}
              {insight.etiqueta}
            </div>
            <p className="leading-relaxed opacity-95 text-xs">{insight.detalle}</p>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-x-3 gap-y-3 text-sm">
          <Field label="Grupo" value={row.grupo} />
          <Field
            label="Fecha"
            value={`${formatDate(row.fecha)}${dias != null ? ` · ${dias} días` : ""}`}
          />
          <Field label="NIT" value={row.nitContraparte} mono copyable />
          <Field label="Contraparte" value={row.nombreContraparte} copyable />
          <Field label="Total DIAN" value={formatMoneyExact(row.totalDian)} copyable />
          <Field label="Valor en libros" value={row.hits.length ? formatMoneyExact(row.totalSiigo) : "—"} copyable />
          <Field label="Diferencia" value={formatMoneyExact(row.diferencia)} />
          <Field label="Cruce" value={row.matchVia || "sin match"} copyable={Boolean(row.matchVia)} />
          {(row.inc ?? 0) > 0 && (
            <Field label="Impoconsumo (INC)" value={formatMoneyExact(row.inc || 0)} />
          )}
        </dl>
        {row.eventosRadian && row.eventosRadian.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-bg-subtle/60 px-3 py-2 text-xs">
            <span className="font-bold text-ink-muted">Eventos RADIAN DIAN:</span>
            {row.eventosRadian.map((ev) => (
              <span
                key={ev}
                className={cn(
                  "rounded-full px-2 py-0.5 text-[10px] font-bold font-mono",
                  ev.startsWith("031")
                    ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                    : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
                )}
              >
                {ev}
              </span>
            ))}
          </div>
        )}
        {row.estado === "posible_typo" && (
          <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50/95 dark:border-amber-700/60 dark:bg-amber-950/60 p-3.5 text-xs text-amber-950 dark:text-amber-100 shadow-xs">
            <div className="flex items-center justify-between gap-2 mb-1.5">
              <div className="flex items-center gap-1.5 font-bold text-sm text-amber-900 dark:text-amber-200">
                <Sparkles className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
                Sugerencia de Conciliación Inteligente
              </div>
              <span className="rounded bg-amber-200/80 dark:bg-amber-800/60 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-amber-900 dark:text-amber-200">
                Revisar Factura
              </span>
            </div>
            <p className="leading-relaxed text-xs text-amber-900/90 dark:text-amber-200/90 font-medium">
              {row.alerta}
            </p>
            {review?.done && review.action === "validada" ? (
              <div className="mt-2.5 flex items-center gap-1.5 text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/60 px-2.5 py-1.5 rounded-lg border border-emerald-200 dark:border-emerald-700/60">
                <Check className="size-3.5 text-emerald-600 dark:text-emerald-400" />
                Sugerencia aceptada y validada en auditoría
              </div>
            ) : (
              <div className="mt-3 flex items-center gap-2 pt-2 border-t border-amber-200/60 dark:border-amber-700/50">
                <button
                  type="button"
                  onClick={() => {
                    markValidated(row, "validada");
                    flash("Sugerencia aceptada y marcada como validada");
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shadow-2xs transition cursor-pointer"
                >
                  <Check className="size-3.5" />
                  Aceptar Sugerencia y Validar
                </button>
              </div>
            )}
          </div>
        )}
        {row.alerta && row.estado !== "posible_typo" ? (
          <p className="mt-4 rounded-lg bg-warn-bg px-3 py-2 text-sm text-warn">{row.alerta}</p>
        ) : null}
        {row.linked.length ? (
          <div className="mt-4 rounded-xl border border-teal/20 bg-teal-soft/40 p-3.5 text-xs shadow-xs">
            <div className="flex items-center gap-1.5 font-bold mb-2.5">
              <Link2 className="size-3.5 text-teal shrink-0" />
              <span className="text-teal-deep font-extrabold text-sm">
                {row.estado === "solo_siigo" ? "Facturas del Tercero en DIAN:" : "Documento Relacionado:"}
              </span>
            </div>
            <div className="space-y-2">
              {row.linked.map((l) => (
                <div
                  key={l.id}
                  className="flex items-center justify-between gap-3 bg-bg-surface p-3 rounded-lg border border-line shadow-2xs"
                >
                  <div>
                    <span className="font-bold text-ink text-sm block">{l.numero}</span>
                    <span className="text-ink-muted text-xs block mt-0.5">
                      {l.tipo} · {formatMoneyExact(l.total)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => useConciliacion.getState().select(l.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal text-white hover:bg-teal-deep text-xs font-bold shadow-xs cursor-pointer shrink-0 transition-all"
                  >
                    Ver Documento →
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Detalle de Ítems Comprados extraído del XML Oficial UBL 2.1 (Web Service SOAP DIAN / Buzón) */}
        {ublDetail && ublDetail.lines.length > 0 && (
          <div className="mt-4 rounded-xl border border-emerald-500/35 bg-emerald-500/5 p-3.5 text-xs shadow-xs space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-bold text-ink flex items-center gap-1.5">
                <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span>Detalle de Ítems Facturados (XML Oficial UBL 2.1)</span>
              </div>
              <span className="rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                {ublDetail.lines.length} {ublDetail.lines.length === 1 ? "línea" : "líneas"}
              </span>
            </div>

            {ublDetail.suggestedPuc.alertaContable && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] font-medium text-amber-900 dark:text-amber-200">
                {ublDetail.suggestedPuc.alertaContable}
              </div>
            )}

            <div className="overflow-x-auto rounded-lg border border-line bg-bg-surface">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="border-b border-line bg-bg-subtle/60 text-left text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                    <th className="px-2.5 py-1.5">Descripción del Producto / Servicio</th>
                    <th className="px-2 py-1.5 text-right">Cant.</th>
                    <th className="px-2 py-1.5 text-right">Imp.</th>
                    <th className="px-2.5 py-1.5 text-right">Subtotal</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {ublDetail.lines.slice(0, 12).map((ln, idx) => (
                    <tr key={`${ln.lineNumber}-${idx}`}>
                      <td className="px-2.5 py-1.5 text-ink font-medium">{ln.description}</td>
                      <td className="px-2 py-1.5 text-right font-mono text-ink-muted">{ln.quantity}</td>
                      <td className="px-2 py-1.5 text-right font-mono text-ink-muted">
                        {ln.taxRate > 0
                          ? `${ln.taxSchemeId === "04" ? "INC" : "IVA"} ${ln.taxRate}%`
                          : "0%"}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-ink">
                        {formatMoneyExact(ln.lineSubtotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {pucSuggestion &&
              row.nitContraparte &&
              pucSuggestion.cuentaGasto !== ublDetail.suggestedPuc.cuentaGasto && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-ink-muted">
                    Sugerencia por ítems:{" "}
                    <strong className="font-mono text-ink">{ublDetail.suggestedPuc.cuentaGasto}</strong> ·{" "}
                    {ublDetail.suggestedPuc.nombreGasto}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      saveLearnedPucRule(result?.company.nit || "", row.nitContraparte, {
                        ...pucSuggestion,
                        cuentaGasto: ublDetail.suggestedPuc.cuentaGasto,
                        nombreGasto: ublDetail.suggestedPuc.nombreGasto,
                      });
                      setPucVersion((v) => v + 1);
                      flash(
                        `Cuenta PUC actualizada a ${ublDetail.suggestedPuc.cuentaGasto} según detalle real del XML.`,
                      );
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-teal px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-deep transition cursor-pointer"
                  >
                    <Check className="size-3" />
                    <span>Aplicar PUC por Ítems</span>
                  </button>
                </div>
              )}
          </div>
        )}

        {/* Asiento Contable Sugerido (Partida Doble PUC) */}
        {pucSuggestion && (() => {
          const ivaAmt = Math.round(row.iva || 0);
          const netAmt = Math.max(0, Math.round(row.totalDian - ivaAmt));
          const baseImp = Math.max(0, Math.round(netAmt - (row.inc || 0)));
          const reteFuenteAmt =
            !isNC && pucSuggestion.cuentaReteFuente && pucSuggestion.tarifaReteFuente && baseImp > 0
              ? Math.round(baseImp * pucSuggestion.tarifaReteFuente)
              : 0;
          const reteIcaAmt =
            !isNC && pucSuggestion.cuentaReteIca && pucSuggestion.tarifaReteIca && baseImp > 0
              ? Math.round(baseImp * pucSuggestion.tarifaReteIca)
              : 0;
          const netoPagarAmt = Math.max(0, Math.round(row.totalDian - reteFuenteAmt - reteIcaAmt));

          return (
            <div className="mt-4 rounded-xl border border-teal/30 bg-bg-surface p-3.5 text-xs shadow-xs">
              <div className="flex items-center justify-between gap-2 mb-2">
                <div className="flex items-center gap-1.5 font-bold text-ink">
                  <BookOpen className="size-4 text-teal shrink-0" />
                  <span>
                    Asiento Contable PUC ({isNC ? "Reversión Nota Crédito" : "Partida Doble"})
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 text-[10px] font-bold",
                      pucSuggestion.origen === "regla_aprendida"
                        ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                        : pucSuggestion.origen === "historial_tercero"
                        ? "bg-teal/15 text-teal"
                        : "bg-bg-subtle text-ink-muted",
                    )}
                  >
                    {pucSuggestion.origen === "regla_aprendida"
                      ? "Regla Aprendida"
                      : pucSuggestion.origen === "historial_tercero"
                      ? "Historial Tercero"
                      : "Clasificador PUC"}
                  </span>
                  {row.nitContraparte && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomCuentaGasto(pucSuggestion.cuentaGasto);
                        setCustomNombreGasto(pucSuggestion.nombreGasto);
                        setEditingPuc((prev) => !prev);
                      }}
                      className="inline-flex items-center gap-1 rounded border border-line bg-bg-elevated px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted hover:border-teal hover:text-teal transition cursor-pointer"
                      title="Personalizar y recordar la cuenta PUC de gasto/costo para este proveedor"
                    >
                      <Edit3 className="size-3" />
                      <span>Editar PUC</span>
                    </button>
                  )}
                </div>
              </div>

              {editingPuc && (
                <div className="mb-2.5 rounded-lg border border-teal/40 bg-teal-soft/20 p-2.5 space-y-2">
                  <p className="text-[11px] font-semibold text-teal-deep">
                    Guardar regla permanente para {row.nombreContraparte || row.nitContraparte}:
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={customCuentaGasto}
                      onChange={(e) => setCustomCuentaGasto(e.target.value)}
                      placeholder="Ej. 51353001"
                      className="rounded border border-line bg-bg-elevated px-2 py-1 font-mono text-xs outline-none focus:border-teal"
                    />
                    <input
                      type="text"
                      value={customNombreGasto}
                      onChange={(e) => setCustomNombreGasto(e.target.value)}
                      placeholder="Nombre cuenta gasto/costo"
                      className="col-span-2 rounded border border-line bg-bg-elevated px-2 py-1 text-xs outline-none focus:border-teal"
                    />
                  </div>
                  <div className="flex justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingPuc(false)}
                      className="rounded px-2 py-1 text-[11px] text-ink-muted hover:text-ink cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const cleanCode = customCuentaGasto.trim();
                        if (!/^\d{4,10}$/.test(cleanCode)) {
                          flash("Ingresa un código PUC numérico válido (4 a 10 dígitos).");
                          return;
                        }
                        saveLearnedPucRule(result?.company.nit || "", row.nitContraparte, {
                          ...pucSuggestion,
                          cuentaGasto: cleanCode,
                          nombreGasto: customNombreGasto.trim() || "Gasto / Costo asignado",
                        });
                        setPucVersion((v) => v + 1);
                        setEditingPuc(false);
                        flash(`Regla PUC ${cleanCode} guardada para ${row.nombreContraparte || row.nitContraparte}`);
                      }}
                      className="rounded bg-teal px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-deep cursor-pointer"
                    >
                      Guardar para este NIT
                    </button>
                  </div>
                </div>
              )}

              <div className="overflow-hidden rounded-lg border border-line bg-bg-elevated">
                <table className="w-full text-[11px]">
                  <thead className="border-b border-line bg-bg-subtle/60 text-ink-subtle uppercase">
                    <tr>
                      <th className="px-2.5 py-1.5 text-left">Cuenta PUC</th>
                      <th className="px-2 py-1.5 text-right">Débito</th>
                      <th className="px-2.5 py-1.5 text-right">Crédito</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    <tr>
                      <td className="px-2.5 py-1.5">
                        <span className="font-mono font-bold text-ink">{pucSuggestion.cuentaGasto}</span>
                        <span className="ml-1.5 text-ink-muted">{pucSuggestion.nombreGasto}</span>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-semibold text-ink">
                        {isNC ? "—" : formatMoneyExact(netAmt)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-ink">
                        {isNC ? formatMoneyExact(netAmt) : "—"}
                      </td>
                    </tr>
                    {ivaAmt > 0 && (
                      <tr>
                        <td className="px-2.5 py-1.5">
                          <span className="font-mono font-bold text-ink">{pucSuggestion.cuentaIva}</span>
                          <span className="ml-1.5 text-ink-muted">{pucSuggestion.nombreIva}</span>
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono font-semibold text-ink">
                          {isNC ? "—" : formatMoneyExact(ivaAmt)}
                        </td>
                        <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-ink">
                          {isNC ? formatMoneyExact(ivaAmt) : "—"}
                        </td>
                      </tr>
                    )}
                    {reteFuenteAmt > 0 && pucSuggestion.cuentaReteFuente && (
                      <tr>
                        <td className="px-2.5 py-1.5">
                          <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                            {pucSuggestion.cuentaReteFuente}
                          </span>
                          <span className="ml-1.5 text-ink-muted">
                            {pucSuggestion.nombreReteFuente || "ReteFuente"}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-ink-subtle">—</td>
                        <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-amber-700 dark:text-amber-300">
                          {formatMoneyExact(reteFuenteAmt)}
                        </td>
                      </tr>
                    )}
                    {reteIcaAmt > 0 && pucSuggestion.cuentaReteIca && (
                      <tr>
                        <td className="px-2.5 py-1.5">
                          <span className="font-mono font-bold text-amber-700 dark:text-amber-300">
                            {pucSuggestion.cuentaReteIca}
                          </span>
                          <span className="ml-1.5 text-ink-muted">
                            {pucSuggestion.nombreReteIca || "ReteICA"}
                          </span>
                        </td>
                        <td className="px-2 py-1.5 text-right font-mono text-ink-subtle">—</td>
                        <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-amber-700 dark:text-amber-300">
                          {formatMoneyExact(reteIcaAmt)}
                        </td>
                      </tr>
                    )}
                    <tr>
                      <td className="px-2.5 py-1.5">
                        <span className="font-mono font-bold text-teal">{pucSuggestion.cuentaPasivo}</span>
                        <span className="ml-1.5 text-ink-muted">{pucSuggestion.nombrePasivo}</span>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono font-semibold text-teal">
                        {isNC ? formatMoneyExact(netoPagarAmt) : "—"}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-mono font-semibold text-teal">
                        {isNC ? "—" : formatMoneyExact(netoPagarAmt)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {result && row.hits.length === 0 && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-line">
                  <span className="text-[11px] text-ink-muted font-medium">Causar esta factura en ERP:</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        exportSiigoTemplateXlsx([row], result.company, result.periodLabel, mov);
                        flash(`Asiento Siigo descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-sky-500 shrink-0" />
                      <span>Siigo</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportExtraErpTemplateXlsx("siigo_nube", [row], result.company, result.periodLabel, mov);
                        flash(`Asiento Siigo Nube descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-cyan-500 shrink-0" />
                      <span>Siigo Nube</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportWorldOfficeTemplateXlsx([row], result.company, result.periodLabel, mov);
                        flash(`Asiento World Office descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-emerald-500 shrink-0" />
                      <span>World Office</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportHelisaTemplateXlsx([row], result.company, result.periodLabel, mov);
                        flash(`Asiento Helisa descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-amber-500 shrink-0" />
                      <span>Helisa</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportExtraErpTemplateXlsx("alegra", [row], result.company, result.periodLabel, mov);
                        flash(`Asiento Alegra descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-teal-500 shrink-0" />
                      <span>Alegra</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportExtraErpTemplateXlsx("loggro", [row], result.company, result.periodLabel, mov);
                        flash(`Asiento Loggro descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-indigo-500 shrink-0" />
                      <span>Loggro</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        exportExtraErpTemplateXlsx("siesa", [row], result.company, result.periodLabel, mov);
                        flash(`Asiento Siesa descargado para ${row.numero}`);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                    >
                      <span className="size-1.5 rounded-full bg-slate-500 shrink-0" />
                      <span>Siesa</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })()}
        {row.cufe ? (
          <div className="mt-4 rounded-xl border border-teal/35 bg-teal-soft/20 p-3 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-teal-deep">
                Consulta DIAN por CUFE & PDF Sin Clave
              </span>
              <span className="text-[10px] font-semibold text-ink-subtle">
                NIT Receptor: <strong className="font-mono text-ink">{getNitSinDv(result?.company.nit)}</strong> · Emisor: <strong className="font-mono text-ink">{getNitSinDv(row.nitContraparte)}</strong>
              </span>
            </div>
            <button
              type="button"
              onClick={() => copy(row.cufe)}
              className="flex w-full items-start gap-2 rounded-lg border border-line bg-bg-elevated px-2.5 py-1.5 text-left hover:border-teal transition cursor-pointer"
            >
              <Copy className="mt-0.5 size-3.5 shrink-0 text-teal" />
              <span className="break-all font-mono text-[11px] leading-relaxed text-ink">
                {row.cufe}
              </span>
            </button>
            <div className="flex flex-wrap items-center gap-2">
              {onDirectDownloadPdf && (
                <button
                  type="button"
                  disabled={isDownloadingPdf}
                  onClick={() => onDirectDownloadPdf(row)}
                  className={cn(
                    "flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-extrabold text-white transition shadow-2xs cursor-pointer disabled:opacity-60",
                    isPdfUnlocked ? "bg-ok hover:opacity-90" : "bg-teal hover:bg-teal-deep",
                  )}
                >
                  {isDownloadingPdf ? (
                    <>
                      <Loader2 className="size-3.5 shrink-0 animate-spin" />
                      <span>Descargando PDF…</span>
                    </>
                  ) : (
                    <>
                      <Download className="size-3.5 shrink-0" />
                      <span>{isPdfUnlocked ? "Descargar PDF Sin Clave (Listo)" : "Descargar PDF Sin Clave"}</span>
                    </>
                  )}
                </button>
              )}
              {onOpenDianUnlocker && (
                <button
                  type="button"
                  onClick={() => onOpenDianUnlocker(row)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-teal/40 bg-bg-elevated px-2.5 py-2 text-xs font-semibold text-teal hover:bg-teal hover:text-white transition cursor-pointer"
                  title="Abrir panel para soltar o renombrar PDFs con clave manualmente"
                >
                  <Unlock className="size-3.5 shrink-0" />
                  <span>Desbloquear archivo local</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  const nitReceptor = getNitSinDv(result?.company.nit);
                  const nitEmisor = getNitSinDv(row.nitContraparte);
                  const nitSinDv = nitReceptor || nitEmisor;
                  void navigator.clipboard.writeText(nitSinDv || row.cufe);
                  flash(`NIT sin DV (${nitSinDv}) copiado y CUFE pre-cargado en la URL de la DIAN`);
                  window.open(
                    buildDianQrDirectUrl(row.cufe, nitSinDv, nitEmisor, row.numero),
                    "_blank",
                    "noopener,noreferrer",
                  );
                }}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-line bg-bg-elevated px-2.5 py-2 text-xs font-medium text-ink-muted hover:border-teal hover:text-teal transition cursor-pointer"
                title="Abrir portal DIAN en pestaña nueva"
              >
                <ExternalLink className="size-3.5 shrink-0" />
              </button>
            </div>
          </div>
        ) : null}

        {/* Cruce Manual 1-a-1 con Comprobante en "Solo en libros" */}
        {result &&
          (row.estado === "pendiente" || row.estado === "diferencia" || row.estado === "posible_typo") && (() => {
            const soloLibrosRows = result.rows.filter((r) => r.estado === "solo_siigo");
            if (soloLibrosRows.length === 0) return null;
            const cleanNitRow = (row.nitContraparte || "").replace(/\D/g, "").slice(0, 9);
            const q = manualSearch.trim().toLowerCase();
            const candidates = soloLibrosRows
              .filter((o) => {
                if (!q) return true;
                return (
                  (o.numero || "").toLowerCase().includes(q) ||
                  (o.nombreContraparte || "").toLowerCase().includes(q) ||
                  (o.nitContraparte || "").includes(q) ||
                  o.comprobantes.join(" ").toLowerCase().includes(q)
                );
              })
              .sort((a, b) => {
                const sameNitA = cleanNitRow && (a.nitContraparte || "").replace(/\D/g, "").slice(0, 9) === cleanNitRow ? 1 : 0;
                const sameNitB = cleanNitRow && (b.nitContraparte || "").replace(/\D/g, "").slice(0, 9) === cleanNitRow ? 1 : 0;
                if (sameNitA !== sameNitB) return sameNitB - sameNitA;
                return Math.abs(a.totalSiigo - row.totalDian) - Math.abs(b.totalSiigo - row.totalDian);
              })
              .slice(0, 5);

            return (
              <div className="mt-4 rounded-xl border border-line bg-bg-surface p-3.5 text-xs space-y-2.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-bold text-ink">
                    <Link2 className="size-4 text-teal shrink-0" />
                    <span>Cruce Manual con Comprobante en Libros</span>
                  </div>
                  <span className="text-[10px] font-semibold text-ink-subtle">
                    {soloLibrosRows.length} sin cruzar
                  </span>
                </div>
                <input
                  type="text"
                  value={manualSearch}
                  onChange={(e) => setManualSearch(e.target.value)}
                  placeholder="Buscar comprobante huérfano por N°, NIT o tercero..."
                  className="w-full rounded-lg border border-line bg-bg-elevated px-2.5 py-1.5 text-xs outline-none focus:border-teal"
                />
                {candidates.length === 0 ? (
                  <p className="text-[11px] text-ink-subtle">No se encontraron comprobantes con ese criterio.</p>
                ) : (
                  <div className="space-y-1.5 max-h-44 overflow-y-auto pr-0.5">
                    {candidates.map((cand) => {
                      const sameNit =
                        cleanNitRow &&
                        (cand.nitContraparte || "").replace(/\D/g, "").slice(0, 9) === cleanNitRow;
                      return (
                        <div
                          key={cand.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-line bg-bg-elevated px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="font-mono font-bold text-ink truncate">
                                {cand.numero || cand.comprobantes[0] || "Comprobante"}
                              </span>
                              {sameNit && (
                                <span className="rounded bg-teal/15 px-1.5 py-0.5 text-[9px] font-bold text-teal shrink-0">
                                  Mismo NIT
                                </span>
                              )}
                            </div>
                            <div className="truncate text-[11px] text-ink-muted">
                              {cand.nombreContraparte || cand.nitContraparte} · {formatMoneyExact(cand.totalSiigo)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => linkManualRow(row.id, cand.id)}
                            className="shrink-0 rounded-md bg-teal px-2.5 py-1 text-[11px] font-bold text-white hover:bg-teal-deep transition cursor-pointer"
                          >
                            Vincular
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

        <div className="mt-5 rounded-xl border border-line bg-bg px-3 py-3">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-subtle">
            Control de Auditoría y Trazabilidad
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            Registre notas de auditoría y valide el documento. Al cargar el
            extracto contable actualizado, el cruce se confirmará automáticamente.
          </p>
          <label className="mt-3 block text-xs font-semibold uppercase tracking-wider text-ink-subtle">
            Notas de auditoría
          </label>
          <textarea
            value={review?.note ?? ""}
            onChange={(e) => setReview(row, { note: e.target.value })}
            rows={3}
            placeholder="Ej. Radicado en compras comprobante P-003, pendiente causación..."
            className="mt-1 w-full rounded-lg border border-line bg-bg-elevated px-3 py-2 text-sm outline-none focus:border-teal"
          />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => markValidated(row, "validada")}
              className={cn(
                "inline-flex h-10 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold cursor-pointer",
                review?.done && review.action === "validada"
                  ? "bg-ok-bg text-ok border border-ok/30"
                  : "bg-teal text-white hover:bg-teal-deep transition",
              )}
            >
              <Check className="size-4" />
              {review?.done && review.action === "validada" ? "Validado" : "Validar documento"}
            </button>
            <button
              type="button"
              onClick={() => markValidated(row, "omitir")}
              className={cn(
                "inline-flex h-10 items-center justify-center rounded-lg border px-3 text-sm font-semibold cursor-pointer",
                review?.done && review.action === "omitir"
                  ? "border-warn bg-warn-bg text-warn"
                  : "border-line text-ink-muted",
              )}
            >
              Omitir
            </button>
          </div>
          {review?.done && markedAt ? (
            <p className="mt-2 text-xs text-ink-subtle">
              {review.action === "omitir" ? "Omitido" : "Validado"} el {markedAt}. Atajo: V
            </p>
          ) : (
            <p className="mt-2 text-xs text-ink-subtle">Atajos: V validar · C copiar CUFE · ← →</p>
          )}
        </div>

        <div className="mt-4 flex gap-2">
          <button
            type="button"
            disabled={!onPrev}
            onClick={onPrev}
            className="h-10 flex-1 rounded-lg border border-line text-sm disabled:opacity-40 cursor-pointer"
          >
            Anterior
          </button>
          <button
            type="button"
            disabled={!onNext}
            onClick={onNext}
            className="h-10 flex-1 rounded-lg border border-line text-sm disabled:opacity-40 cursor-pointer"
          >
            Siguiente
          </button>
        </div>

        <h3 className="mt-6 text-xs font-semibold uppercase tracking-wider text-ink-subtle">
          Líneas en contabilidad ({row.hits.length})
        </h3>
        {row.hits.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">No aparece en el movimiento del mes. Hay que registrarla.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {row.hits.slice(0, 30).map((h, i) => (
              <li key={i} className="rounded-lg border border-line bg-bg px-3 py-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="font-mono text-xs">{h.comprobante || h.cruce}</span>
                  <span className="tabular-nums">
                    {h.debito ? formatMoneyExact(h.debito) : formatMoneyExact(h.credito)}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-xs text-ink-muted">
                  {h.cuenta} · {h.descripcion || h.nombre}
                </div>
              </li>
            ))}
          </ul>
        )}
      </aside>
    </div>
  );
}
