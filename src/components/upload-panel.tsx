import { useRef, useState, useEffect, lazy, Suspense } from "react";
import {
  Building2,
  Loader2,
  TableProperties,
  Upload,
  Sparkles,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Zap,
  ArrowRight,
  RefreshCw,
  Trash2,
  FileCheck,
  Lock,
  SlidersHorizontal,
} from "lucide-react";
import type * as XLSX from "xlsx";
import {
  findBestDianSheet,
  findBestMovSheet,
  getWorkbookSheets,
  inspectMovSheet,
  parseDianSheet,
  parseMovSheet,
  readWorkbook,
} from "@/lib/parse-excel";
import { parseDianXmlOrZipFile } from "@/lib/parse-dian-xml";
import type { ColumnMapping, DetectedProfile, DianDoc, SoftwareProfileId } from "@/lib/types";
import { useConciliacion } from "@/lib/store";
import { buildDemoConciliacionData } from "@/lib/demo-data";
import { getHistoryEntries, syncUserHistoryWithCloud } from "@/lib/history-store";
import { useTributoAuth } from "./tributo-auth-guardian";

const HistoryModal = lazy(() =>
  import("./history-modal").then((m) => ({ default: m.HistoryModal })),
);
import { GuiaConciliacionModal } from "./guia-conciliacion-modal";
import { ColumnMapperModal } from "./column-mapper-modal";
import { cn } from "@/lib/cn";

export function UploadPanel() {
  const setFiles = useConciliacion((s) => s.setFiles);
  const loadHistorySession = useConciliacion((s) => s.loadHistorySession);
  const setError = useConciliacion((s) => s.setError);
  const error = useConciliacion((s) => s.error);
  const dianRef = useRef<HTMLInputElement>(null);
  const movRef = useRef<HTMLInputElement>(null);

  const [dianFile, setDianFile] = useState<File | null>(null);
  const [movFile, setMovFile] = useState<File | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showGuia, setShowGuia] = useState(false);
  const [historyCount, setHistoryCount] = useState(0);

  const [dianWb, setDianWb] = useState<XLSX.WorkBook | null>(null);
  const [dianPreParsedDocs, setDianPreParsedDocs] = useState<DianDoc[] | null>(null);
  const [movWb, setMovWb] = useState<XLSX.WorkBook | null>(null);

  const [dianSheets, setDianSheets] = useState<string[]>([]);
  const [movSheets, setMovSheets] = useState<string[]>([]);

  const [selectedDianSheet, setSelectedDianSheet] = useState<string>("");
  const [selectedMovSheet, setSelectedMovSheet] = useState<string>("");

  // Estado del Motor Universal de Software Contable
  const [detectedMovProfile, setDetectedMovProfile] = useState<DetectedProfile | null>(null);
  const [movRowsSample, setMovRowsSample] = useState<string[][]>([]);
  const [customMapping, setCustomMapping] = useState<ColumnMapping | null>(null);
  const [customProfileId, setCustomProfileId] = useState<SoftwareProfileId | null>(null);
  const [customHeaderRow, setCustomHeaderRow] = useState<number | null>(null);
  const [showMapperModal, setShowMapperModal] = useState(false);

  const [busy, setBusy] = useState(false);
  const [isDraggingDian, setIsDraggingDian] = useState(false);
  const [isDraggingMov, setIsDraggingMov] = useState(false);

  const { session } = useTributoAuth();
  const userKey = session?.user?.email || (session?.user?.id ? String(session.user.id) : "");

  useEffect(() => {
    try {
      const entries = getHistoryEntries(userKey);
      setHistoryCount(entries.length);

      syncUserHistoryWithCloud(userKey)
        .then((synced) => {
          setHistoryCount(synced.length);
        })
        .catch(() => {});
    } catch {
      setHistoryCount(0);
    }
  }, [showHistory, userKey]);

  async function handleDianPick(fileOrList: File | FileList | null) {
    if (!fileOrList) {
      setDianFile(null);
      setDianWb(null);
      setDianPreParsedDocs(null);
      setDianSheets([]);
      setSelectedDianSheet("");
      return;
    }

    const files = fileOrList instanceof File ? [fileOrList] : Array.from(fileOrList);
    if (!files.length) return;
    const firstFile = files[0];
    setDianFile(firstFile);

    try {
      const isXmlOrZip = files.some((f) => /\.(xml|zip)$/i.test(f.name));
      if (isXmlOrZip) {
        const allXmlDocs: DianDoc[] = [];
        for (const f of files) {
          if (/\.(xml|zip)$/i.test(f.name)) {
            const parsed = await parseDianXmlOrZipFile(f);
            allXmlDocs.push(...parsed);
          } else {
            const wb = await readWorkbook(f);
            allXmlDocs.push(...parseDianSheet(wb));
          }
        }
        if (!allXmlDocs.length) {
          throw new Error("No se detectaron facturas electrónicas UBL 2.1 válidas dentro del archivo XML/ZIP.");
        }
        setDianWb(null);
        setDianPreParsedDocs(allXmlDocs);
        setDianSheets([`UBL 2.1 (${allXmlDocs.length} docs)`]);
        setSelectedDianSheet(`UBL 2.1 (${allXmlDocs.length} docs)`);
        setError(null);
        return;
      }

      setDianPreParsedDocs(null);
      const wb = await readWorkbook(firstFile);
      setDianWb(wb);
      const sheets = getWorkbookSheets(wb);
      setDianSheets(sheets);
      const best = findBestDianSheet(wb);
      setSelectedDianSheet(best || sheets[0] || "");
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al procesar el archivo DIAN.");
    }
  }

  async function handleMovPick(file: File | null) {
    setMovFile(file);
    if (!file) {
      setMovWb(null);
      setMovSheets([]);
      setSelectedMovSheet("");
      setDetectedMovProfile(null);
      setMovRowsSample([]);
      setCustomMapping(null);
      setCustomProfileId(null);
      setCustomHeaderRow(null);
      return;
    }
    try {
      const wb = await readWorkbook(file);
      setMovWb(wb);
      const sheets = getWorkbookSheets(wb);
      setMovSheets(sheets);
      const best = findBestMovSheet(wb);
      const chosen = best || sheets[0] || "";
      setSelectedMovSheet(chosen);

      // Inspección inteligente de perfil de software contable
      const inspection = inspectMovSheet(wb, chosen);
      setDetectedMovProfile(inspection.detectedProfile);
      setMovRowsSample(inspection.rowsSample);
      setCustomMapping(null);
      setCustomProfileId(null);
      setCustomHeaderRow(null);

      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al procesar el archivo contable.");
    }
  }

  function handleSelectMovSheet(sheet: string) {
    setSelectedMovSheet(sheet);
    if (movWb) {
      const inspection = inspectMovSheet(movWb, sheet);
      setDetectedMovProfile(inspection.detectedProfile);
      setMovRowsSample(inspection.rowsSample);
      setCustomMapping(null);
      setCustomProfileId(null);
      setCustomHeaderRow(null);
    }
  }

  async function run() {
    if (!dianFile || !movFile) return;
    setBusy(true);
    setError(null);
    try {
      let dian: DianDoc[] = [];
      if (dianPreParsedDocs && dianPreParsedDocs.length > 0) {
        dian = dianPreParsedDocs;
      } else if (/\.(xml|zip)$/i.test(dianFile.name)) {
        dian = await parseDianXmlOrZipFile(dianFile);
      } else {
        const dWb = dianWb || (await readWorkbook(dianFile));
        dian = parseDianSheet(dWb, selectedDianSheet);
      }
      const mWb = movWb || (await readWorkbook(movFile));
      const mov = parseMovSheet(mWb, selectedMovSheet, {
        mapping: customMapping ?? detectedMovProfile?.mapping,
        profileId: customProfileId ?? detectedMovProfile?.id,
        headerRow: customHeaderRow ?? detectedMovProfile?.headerRow,
      });
      if (!dian.length)
        throw new Error(
          `No pude leer documentos en la hoja '${selectedDianSheet || "seleccionada"}' del reporte DIAN.`
        );
      if (!mov.length)
        throw new Error(
          `No pude leer movimientos en la hoja '${selectedMovSheet || "seleccionada"}' del archivo contable.`
        );
      setFiles(dian, mov, { dian: dianFile.name, mov: movFile.name });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Error al leer los archivos.");
    } finally {
      setBusy(false);
    }
  }

  const isReadyToReconcile = Boolean(dianFile && movFile && !busy);

  const progressPct = isReadyToReconcile ? 100 : dianFile || movFile ? 52 : 8;

  return (
    <div className="mx-auto max-w-6xl px-3 sm:px-6 pb-12 pt-1 sm:pt-2 relative overflow-x-clip space-y-5 sm:space-y-6">
      {/* Hero Ejecutivo de Alto Impacto */}
      <section className="relative overflow-hidden rounded-3xl border border-teal-800/30 dark:border-teal-500/20 bg-linear-to-br from-slate-950 via-[#0b2329] to-teal-950 text-white shadow-xl">
        <div className="pointer-events-none absolute inset-0 dot-grid-subtle opacity-25" />
        <div className="pointer-events-none absolute -top-24 -right-24 size-80 rounded-full bg-teal-500/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-16 size-72 rounded-full bg-emerald-500/10 blur-3xl" />

        <div className="relative px-5 py-6 sm:px-8 sm:py-8 lg:px-10 lg:py-9 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
          <div className="max-w-2xl space-y-3.5 text-left">
            <div className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-teal-400/30 px-3 py-1 text-[11px] font-bold text-teal-200 backdrop-blur-sm">
              <span className="relative flex size-2">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-2 rounded-full bg-emerald-400" />
              </span>
              <Sparkles className="size-3 text-teal-300" />
              <span className="tracking-wider uppercase">Motor de Auditoría y Cruce Fiscal 2026</span>
            </div>

            <h1 className="font-display text-2xl sm:text-3xl lg:text-[38px] font-extrabold tracking-tight text-white leading-[1.12]">
              Conciliador de Facturas DIAN{" "}
              <span className="bg-linear-to-r from-teal-300 via-emerald-300 to-teal-200 bg-clip-text text-transparent">
                vs. Libros Contables
              </span>
            </h1>

            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed max-w-xl">
              Cruce instantáneo de facturación electrónica contra tu ERP. Detecta facturas omitidas,{" "}
              <strong className="text-white font-semibold">dobles causaciones con IVA duplicado</strong>, diferencias de retención y riesgo RADIAN Art. 771-2 en segundos.
            </p>

            {/* Capacidades clave */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5 text-[11px] font-semibold text-teal-100/90">
              {[
                "Cruce UBL 2.1 & Excel DIAN",
                "Detector de Doble Registro",
                "Control Art. 771-2 E.T.",
                "100% Privado en tu Navegador",
              ].map((cap) => (
                <span
                  key={cap}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white/8 border border-white/12 px-2.5 py-1 backdrop-blur-xs"
                >
                  <CheckCircle2 className="size-3 text-emerald-400 shrink-0" />
                  <span>{cap}</span>
                </span>
              ))}
            </div>
          </div>

          {/* Acciones rápidas derecha */}
          <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 shrink-0 lg:min-w-[240px]">
            <button
              type="button"
              onClick={() => {
                const demo = buildDemoConciliacionData();
                setFiles(
                  demo.dian,
                  demo.mov,
                  { dian: demo.dianName, mov: demo.movName },
                  demo.period,
                );
              }}
              className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-linear-to-r from-teal-500 to-emerald-500 hover:from-teal-400 hover:to-emerald-400 px-4 text-xs font-extrabold text-slate-950 shadow-lg shadow-teal-950/40 transition-all hover:-translate-y-0.5 cursor-pointer"
              title="Cargar caso real demostrativo con facturas DIAN, auxiliar contable Siigo, retenciones, notas crédito y nómina electrónica"
            >
              <Sparkles className="size-4 shrink-0" />
              <span>Probar con Caso Demo</span>
            </button>

            <button
              type="button"
              onClick={() => setShowGuia(true)}
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-xl bg-white/10 hover:bg-white/16 border border-white/15 px-4 text-xs font-bold text-white transition cursor-pointer backdrop-blur-xs"
            >
              <HelpCircle className="size-3.5 text-teal-300 shrink-0" />
              <span>¿Cómo exportar? Ver Guía</span>
            </button>

            {historyCount > 0 && (
              <button
                type="button"
                onClick={() => setShowHistory(true)}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-white/6 hover:bg-white/12 border border-white/10 px-4 text-xs font-semibold text-teal-100 transition cursor-pointer"
              >
                <Building2 className="size-3.5 text-teal-300 shrink-0" />
                <span>Historial guardado</span>
                <span className="rounded-full bg-teal-400/20 border border-teal-300/30 px-2 py-0.5 text-[10px] font-black text-teal-200 tabular-nums">
                  {historyCount}
                </span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Pipeline interactivo de 3 pasos con barra de progreso real */}
      <div className="executive-panel rounded-2xl p-3.5 sm:p-4 space-y-3">
        <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-ink-muted">
          <span className="uppercase tracking-wider font-bold text-ink">Flujo de auditoría rápida</span>
          <span className="font-mono text-teal font-bold tabular-nums">
            {isReadyToReconcile ? "Listo para ejecutar · 100%" : dianFile || movFile ? "1 de 2 archivos · 50%" : "Paso 1 de 2"}
          </span>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-bg-subtle">
          <div
            className="h-full rounded-full bg-linear-to-r from-teal-600 to-emerald-500 transition-all duration-500 ease-out"
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <div
            className={cn(
              "p-2.5 sm:p-3 rounded-xl border transition-all flex items-center gap-2.5",
              dianFile
                ? "bg-teal-soft/25 border-teal/50 text-teal-deep dark:text-teal"
                : "bg-bg-subtle/50 border-line/80 text-ink"
            )}
          >
            <div
              className={cn(
                "size-7 sm:size-8 rounded-lg flex items-center justify-center font-black text-xs shrink-0",
                dianFile
                  ? "bg-teal text-white shadow-xs"
                  : "bg-bg-surface text-ink-muted border border-line"
              )}
            >
              {dianFile ? <CheckCircle2 className="size-4" /> : "1"}
            </div>
            <div className="text-xs leading-tight min-w-0">
              <span className="font-bold text-ink block text-xs sm:text-sm truncate">
                Reporte DIAN
              </span>
              <span className="text-[10.5px] font-medium text-ink-subtle hidden sm:block truncate">
                {dianFile ? "Archivo verificado" : "Excel / CSV / XML / ZIP"}
              </span>
            </div>
          </div>

          <div
            className={cn(
              "p-2.5 sm:p-3 rounded-xl border transition-all flex items-center gap-2.5",
              movFile
                ? "bg-teal-soft/25 border-teal/50 text-teal-deep dark:text-teal"
                : "bg-bg-subtle/50 border-line/80 text-ink"
            )}
          >
            <div
              className={cn(
                "size-7 sm:size-8 rounded-lg flex items-center justify-center font-black text-xs shrink-0",
                movFile
                  ? "bg-teal text-white shadow-xs"
                  : "bg-bg-surface text-ink-muted border border-line"
              )}
            >
              {movFile ? <CheckCircle2 className="size-4" /> : "2"}
            </div>
            <div className="text-xs leading-tight min-w-0">
              <span className="font-bold text-ink block text-xs sm:text-sm truncate">
                Movimiento ERP
              </span>
              <span className="text-[10.5px] font-medium text-ink-subtle hidden sm:block truncate">
                {movFile ? "Auxiliar verificado" : "Libro auxiliar contable"}
              </span>
            </div>
          </div>

          <div
            className={cn(
              "p-2.5 sm:p-3 rounded-xl border transition-all flex items-center gap-2.5",
              isReadyToReconcile
                ? "bg-ok-bg/70 border-ok/40 text-ok"
                : "bg-bg-subtle/50 border-line/80 text-ink"
            )}
          >
            <div
              className={cn(
                "size-7 sm:size-8 rounded-lg flex items-center justify-center font-black text-xs shrink-0",
                isReadyToReconcile
                  ? "bg-ok text-white animate-pulse shadow-xs"
                  : "bg-bg-surface text-ink-subtle border border-line"
              )}
            >
              <Zap className="size-3.5 sm:size-4" />
            </div>
            <div className="text-xs leading-tight min-w-0">
              <span className="font-bold text-ink block text-xs sm:text-sm truncate">
                Cruce Listo
              </span>
              <span className="text-[10.5px] font-medium text-ink-subtle hidden sm:block truncate">
                {isReadyToReconcile ? "Haz clic en Conciliar" : "Auditoría en 2 seg"}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Tarjetas de Carga Interactivas (Drag & Drop) */}
      <div className="grid gap-4 sm:gap-5 sm:grid-cols-2">
        {/* DropCard 1: DIAN */}
        <InteractiveDropCard
          step="1"
          label="Reporte Oficial DIAN"
          hint="Excel/CSV de Facturación DIAN o paquete .ZIP / .XML UBL 2.1"
          badgeText="XLSX · CSV · XML · ZIP"
          file={dianFile}
          sheets={dianSheets}
          selectedSheet={selectedDianSheet}
          onSelectSheet={setSelectedDianSheet}
          onPick={() => dianRef.current?.click()}
          onClear={() => handleDianPick(null)}
          isDragging={isDraggingDian}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingDian(true);
          }}
          onDragLeave={() => setIsDraggingDian(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingDian(false);
            if (e.dataTransfer.files?.length) {
              void handleDianPick(e.dataTransfer.files);
            }
          }}
        />

        {/* DropCard 2: Movimiento Contable */}
        <InteractiveDropCard
          step="2"
          label="Movimiento Contable ERP"
          hint="Siigo, World Office, Helisa, Siesa, Alegra, Loggro, Contai, Novasoft, Odoo, SAP o CSV"
          badgeText="XLSX · XLS · CSV"
          file={movFile}
          sheets={movSheets}
          selectedSheet={selectedMovSheet}
          onSelectSheet={handleSelectMovSheet}
          onPick={() => movRef.current?.click()}
          onClear={() => handleMovPick(null)}
          isDragging={isDraggingMov}
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingMov(true);
          }}
          onDragLeave={() => setIsDraggingMov(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingMov(false);
            const dropped = e.dataTransfer.files?.[0];
            if (dropped) void handleMovPick(dropped);
          }}
          footerContent={
            detectedMovProfile && (
              <div className="mt-3 w-full flex items-center justify-between gap-2 p-2.5 rounded-xl bg-purple-500/10 border border-purple-500/30 text-xs shadow-2xs">
                <div className="flex items-center gap-2 min-w-0">
                  <Sparkles className="size-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
                  <div className="truncate">
                    <span className="text-ink-muted font-medium">Software: </span>
                    <strong className="text-ink font-extrabold">
                      {customProfileId ? customProfileId.toUpperCase() : detectedMovProfile.label}
                    </strong>
                    <span className="ml-1.5 text-[10px] font-black px-1.5 py-0.5 rounded-md bg-purple-200/80 dark:bg-purple-900 text-purple-900 dark:text-purple-200 border border-purple-300 dark:border-purple-600">
                      {detectedMovProfile.confidence}%
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowMapperModal(true);
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-ink bg-bg-surface hover:bg-bg-subtle px-2 py-1 rounded-lg border border-line hover:shadow-2xs transition-all cursor-pointer shrink-0"
                >
                  <SlidersHorizontal className="size-3 text-purple-600" />
                  <span>Ajustar</span>
                </button>
              </div>
            )
          }
        />
      </div>

      <input
        ref={dianRef}
        type="file"
        multiple
        accept=".xlsx,.xls,.csv,.xml,.zip"
        className="hidden"
        onChange={(e) => void handleDianPick(e.target.files?.length ? e.target.files : null)}
      />
      <input
        ref={movRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        className="hidden"
        onChange={(e) => void handleMovPick(e.target.files?.[0] ?? null)}
      />

      {/* Alerta de Error */}
      {error && (
        <div className="mt-3.5 rounded-xl bg-danger-bg border border-danger/30 p-3 text-xs sm:text-sm text-danger flex items-start gap-2.5 animate-in fade-in duration-200">
          <AlertCircle className="size-4 shrink-0 mt-0.5" />
          <div className="flex-1 font-medium">{error}</div>
        </div>
      )}

      {/* Barra Principal de Acciones */}
      <div className="mt-5 sm:mt-6 flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <button
          type="button"
          disabled={!isReadyToReconcile}
          onClick={run}
          className={cn(
            "flex-1 inline-flex h-11 sm:h-12 items-center justify-center gap-2 rounded-xl sm:rounded-2xl text-xs sm:text-sm font-black text-white shadow-lg transition-all cursor-pointer select-none",
            isReadyToReconcile
              ? "bg-linear-to-r from-teal-700 via-teal-600 to-emerald-600 hover:from-teal-800 hover:to-emerald-700 shadow-teal-700/25 hover:shadow-teal-700/35 hover:-translate-y-0.5 active:translate-y-0"
              : "bg-bg-subtle text-ink-subtle border border-line cursor-not-allowed shadow-none opacity-60"
          )}
        >
          {busy ? (
            <>
              <Loader2 className="size-4 sm:size-4.5 animate-spin" />
              <span>Conciliando y Auditando...</span>
            </>
          ) : (
            <>
              <Zap className="size-4 sm:size-4.5 text-amber-300 fill-amber-300" />
              <span>Conciliar Facturas DIAN vs Libros</span>
              <ArrowRight className="size-4 opacity-80" />
            </>
          )}
        </button>

        {/* Botón para Vaciar Archivos si hay alguno cargado */}
        {(dianFile || movFile) && (
          <button
            type="button"
            onClick={() => {
              handleDianPick(null);
              handleMovPick(null);
            }}
            className="inline-flex h-11 sm:h-12 items-center justify-center gap-1.5 rounded-xl sm:rounded-2xl border border-red-300 dark:border-red-900 bg-red-50 dark:bg-red-950/40 px-3.5 text-xs font-bold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60 transition shadow-2xs cursor-pointer"
            title="Quitar archivos cargados y dejar la plantilla en blanco"
          >
            <Trash2 className="size-3.5" />
            <span>Vaciar</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setShowHistory(true)}
          className="inline-flex h-11 sm:h-12 items-center justify-center gap-1.5 rounded-xl sm:rounded-2xl border border-line bg-bg-surface px-4 text-xs font-extrabold text-ink hover:border-teal hover:text-teal transition-all shadow-2xs hover:shadow-xs cursor-pointer"
        >
          <Building2 className="size-3.5 text-teal" />
          <span>Historial de Empresas</span>
          {historyCount > 0 && (
            <span className="rounded-full bg-teal-soft px-1.5 py-0.2 text-[10px] font-black text-teal border border-teal/30">
              {historyCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={() => setShowGuia(true)}
          className="inline-flex h-11 sm:h-12 items-center justify-center gap-1.5 rounded-xl sm:rounded-2xl border border-line bg-bg-surface px-3.5 text-xs font-extrabold text-ink hover:border-teal hover:text-teal transition-all shadow-2xs hover:shadow-xs cursor-pointer"
        >
          <HelpCircle className="size-3.5 text-teal" />
          <span>Guía</span>
        </button>
      </div>

      {/* Barra de Compatibilidad y Seguridad Responsiva */}
      <div className="mt-6 sm:mt-7 rounded-2xl border border-line bg-bg-surface/60 px-4 py-3.5 flex flex-col gap-3 text-xs shadow-2xs">
        <div className="flex items-center gap-2.5 text-ink-muted">
          <div className="size-6 rounded-lg bg-teal-soft text-teal flex items-center justify-center shrink-0 border border-teal/20">
            <Lock className="size-3.5" />
          </div>
          <p className="text-xs leading-relaxed">
            <strong className="text-ink font-bold">Privacidad 100% Client-Side:</strong> Tus datos contables se procesan en tu memoria local y nunca viajan a servidores externos.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 border-t border-line/60 pt-2.5 text-[11px]">
          <span className="font-semibold text-ink-subtle mr-1">Compatible con:</span>
          {["Siigo Pyme / Nube", "World Office", "Helisa", "Siesa / CGUno", "Alegra", "Loggro", "Contai", "Novasoft", "ContaPyme", "Odoo", "SAP", "XML / ZIP DIAN"].map((erp) => (
            <span
              key={erp}
              className="rounded-md border border-line bg-bg-elevated px-2 py-0.5 font-semibold text-ink-muted hover:text-teal hover:border-teal/40 transition-colors shadow-2xs"
            >
              {erp}
            </span>
          ))}
        </div>
      </div>

      {/* Modales de Historial, Guía y Mapeador Universal */}
      {showHistory && (
        <Suspense fallback={null}>
          <HistoryModal
            open={showHistory}
            onClose={() => setShowHistory(false)}
            onSelectEntry={(entry) => loadHistorySession(entry)}
          />
        </Suspense>
      )}

      <GuiaConciliacionModal
        open={showGuia}
        onClose={() => setShowGuia(false)}
      />

      {detectedMovProfile && (
        <ColumnMapperModal
          open={showMapperModal}
          onClose={() => setShowMapperModal(false)}
          detectedProfile={detectedMovProfile}
          headers={detectedMovProfile.detectedHeaders}
          rowsSample={movRowsSample}
          onApplyMapping={(mapping, profileId, hRow) => {
            setCustomMapping(mapping);
            setCustomProfileId(profileId);
            setCustomHeaderRow(hRow);
          }}
        />
      )}
    </div>
  );
}

interface InteractiveDropCardProps {
  step: string;
  label: string;
  hint: string;
  badgeText?: string;
  file: File | null;
  sheets?: string[];
  selectedSheet?: string;
  onSelectSheet?: (s: string) => void;
  onPick: () => void;
  onClear: () => void;
  isDragging?: boolean;
  onDragOver?: (e: React.DragEvent) => void;
  onDragLeave?: () => void;
  onDrop?: (e: React.DragEvent) => void;
  footerContent?: React.ReactNode;
}

function InteractiveDropCard({
  step,
  label,
  hint,
  badgeText,
  file,
  sheets,
  selectedSheet,
  onSelectSheet,
  onPick,
  onClear,
  isDragging,
  onDragOver,
  onDragLeave,
  onDrop,
  footerContent,
}: InteractiveDropCardProps) {
  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      className={cn(
        "relative flex min-h-[185px] sm:min-h-[195px] flex-col justify-between rounded-2xl border p-5 transition-all duration-200 executive-panel",
        isDragging
          ? "border-teal bg-teal-soft/30 shadow-lg scale-[1.01] ring-2 ring-teal/30"
          : file
            ? "border-teal/60 bg-bg-surface ring-1 ring-teal/20"
            : "border-line bg-bg-surface hover:border-teal/50 hover:shadow-md"
      )}
    >
      {/* Contenido Principal */}
      <div className="flex w-full flex-col items-start text-left">
        {/* Cabecera de la Tarjeta */}
        <div className="flex w-full items-center justify-between gap-2 mb-2.5 sm:mb-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              className={cn(
                "flex size-6 sm:size-7 shrink-0 items-center justify-center rounded-lg text-xs font-black shadow-2xs",
                file
                  ? "bg-teal text-white"
                  : "bg-teal-deep text-white"
              )}
            >
              {file ? <CheckCircle2 className="size-3.5 sm:size-4" /> : step}
            </span>
            <span className="font-display font-extrabold text-ink text-sm sm:text-base tracking-tight whitespace-nowrap truncate">
              {label}
            </span>
          </div>

          <span
            className={cn(
              "shrink-0 whitespace-nowrap rounded-md px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider border shadow-2xs",
              file
                ? "bg-teal-soft text-teal-deep dark:text-teal border-teal/30"
                : "bg-bg-subtle text-ink-muted border-line"
            )}
          >
            {badgeText || ".XLSX"}
          </span>
        </div>

        {file ? (
          <div className="w-full mt-1 p-3 rounded-xl bg-teal-soft/20 border border-teal/40 shadow-2xs flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="size-8 sm:size-9 rounded-lg bg-teal text-white flex items-center justify-center shrink-0 shadow-2xs">
                <FileCheck className="size-4 sm:size-4.5" />
              </div>
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-black text-ink truncate">
                  {file.name}
                </p>
                <p className="text-[10.5px] sm:text-[11px] font-semibold text-teal-deep dark:text-teal flex items-center gap-1 mt-0.5">
                  <span>✓ Verificado</span>
                  <span>·</span>
                  <span>{formatFileSize(file.size)}</span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={onPick}
                title="Cambiar archivo"
                className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-bg-surface border border-transparent hover:border-line transition cursor-pointer shadow-2xs"
              >
                <RefreshCw className="size-3.5 sm:size-4" />
              </button>
              <button
                type="button"
                onClick={onClear}
                title="Quitar archivo"
                className="p-1.5 rounded-lg text-ink-muted hover:text-danger hover:bg-red-50 dark:hover:bg-red-950/40 border border-transparent hover:border-red-200 dark:hover:border-red-800 transition cursor-pointer shadow-2xs"
              >
                <Trash2 className="size-3.5 sm:size-4" />
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onPick}
            className="w-full mt-1 flex flex-col items-center justify-center py-4 sm:py-5 px-3 rounded-xl border border-dashed border-line hover:border-teal bg-bg-subtle/40 hover:bg-teal-soft/15 transition-all text-center cursor-pointer group shadow-2xs hover:shadow-xs"
          >
            <div className="size-9 sm:size-10 rounded-xl bg-teal-soft text-teal flex items-center justify-center mb-1.5 group-hover:scale-105 group-hover:bg-teal group-hover:text-white transition-all shadow-2xs">
              <Upload className="size-4.5 sm:size-5" />
            </div>
            <span className="text-xs sm:text-sm font-black text-ink group-hover:text-teal transition-colors">
              Arrastra tu archivo aquí o haz clic para explorar
            </span>
            <span className="mt-0.5 text-[10.5px] sm:text-[11px] text-ink-muted font-medium">
              {hint}
            </span>
          </button>
        )}
      </div>

      {/* Selector de Hoja si el archivo tiene múltiples pestañas */}
      {file && sheets && sheets.length > 1 && (
        <div className="mt-3 w-full border-t border-line pt-2.5">
          <div className="flex items-center justify-between text-xs text-ink mb-1 font-bold">
            <div className="flex items-center gap-1.5">
              <TableProperties className="size-3.5 text-teal" />
              <span className="text-[11px]">Hoja de cálculo activa:</span>
            </div>
            <span className="text-[10px] text-teal font-extrabold bg-teal-soft px-1.5 py-0.2 rounded border border-teal/30">
              {sheets.length} pestañas
            </span>
          </div>
          <select
            value={selectedSheet}
            onChange={(e) => onSelectSheet?.(e.target.value)}
            className="h-8 w-full rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-bold text-ink outline-none focus:border-teal transition"
          >
            {sheets.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Contenido Extra / Badge de Software */}
      {footerContent}
    </div>
  );
}
