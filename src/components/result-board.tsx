import { useEffect, useMemo, useState, useRef, useCallback, lazy, Suspense } from "react";
import {
  AlertTriangle,
  Building2,
  Calculator,
  Check,
  Download,
  FileCheck,
  FileSpreadsheet,
  FolderOpen,
  FolderSync,
  Loader2,
  Mail,
  PackageCheck,
  Printer,
  Search,
  ShieldCheck,
  Users,
  X,
  Award,
  Sparkles,
  Keyboard,
  ArrowUp,
  ArrowDown,
  Filter,
  RotateCcw,
  Trash2,
  Unlock,
} from "lucide-react";
import { DeltaBanner, ReplaceBar } from "./audit-chrome";
import { reviewOf, useConciliacion, type TabId } from "@/lib/store";
import { daysAgo, formatMoney, formatMoneyExact } from "@/lib/format";
import { ESTADO_LABEL, inCola } from "@/lib/conciliar";
import { exportAuditoriaXlsx } from "@/lib/export-excel";
import { exportSiigoTemplateXlsx } from "@/lib/export-siigo";
import { exportWorldOfficeTemplateXlsx } from "@/lib/export-worldoffice";
import { exportHelisaTemplateXlsx } from "@/lib/export-helisa";
import { exportExtraErpTemplateXlsx, type ExtraErpFormat } from "@/lib/export-multi-erp";
import { getTaxInsight } from "@/lib/tax-insights";
import { downloadDianInvoiceViaSoapServerFn } from "@/lib/dian-soap-server";
import { syncImapInvoicesServerFn } from "@/lib/dian-imap-server";
import { parseDianUblInvoiceDetail, type UblInvoiceDetail } from "@/lib/parse-dian-ubl-detail";
import { generateUblInvoicePdfBytes } from "@/lib/ubl-invoice-pdf";
import {
  loadCompanyDianCert,
  saveCompanyDianCert,
  deleteCompanyDianCert,
  loadCompanyImapConfig,
  saveCompanyImapConfig,
  type StoredCompanyDianCert,
  type StoredCompanyImapConfig,
} from "@/lib/dian-cert-store";
import { downloadFiscalSupportPdf } from "@/lib/fiscal-support-pdf";
import { consumePendingUploadedDianPdfs, consumePendingUploadedDianXmls } from "@/lib/parse-dian-xml";
import { loadPersistedWatchDirHandle, savePersistedWatchDirHandle } from "@/lib/watch-folder-store";
import { DianDirectConnectModal } from "./board/dian-direct-connect-modal";
import {
  getNitSinDv,
  buildCandidatePasswordsForDianPdf,
  unlockDianPdfFastNative,
  inspectPdfOpenPasswordRequirement,
  extractPdfsFromZipBuffer,
  downloadUnlockedPdf,
  downloadUnlockedPdfsBundleZip,
  openDianAssistedAutoUnlockWindow,
  base64ToUint8,
  type UnlockedDianPdfResult,
} from "@/lib/dian-pdf-unlocker";

const HistoryModal = lazy(() =>
  import("./history-modal").then((m) => ({ default: m.HistoryModal })),
);
const TaxSummaryModal = lazy(() =>
  import("./tax-summary-modal").then((m) => ({ default: m.TaxSummaryModal })),
);
const ExecutiveReportModal = lazy(() =>
  import("./executive-report-modal").then((m) => ({ default: m.ExecutiveReportModal })),
);
const NominaAuditModal = lazy(() =>
  import("./nomina-audit-modal").then((m) => ({ default: m.NominaAuditModal })),
);
const ActaConciliacionModal = lazy(() =>
  import("./acta-conciliacion-modal").then((m) => ({ default: m.ActaConciliacionModal })),
);
const DianCufeUnlockerModal = lazy(() =>
  import("./dian-cufe-unlocker-modal").then((m) => ({ default: m.DianCufeUnlockerModal })),
);
import type { ConciliacionRow, EstadoConciliacion } from "@/lib/types";
import { cn } from "@/lib/cn";
import { KpiRow } from "./kpi-row";
import { ConciliationProgress } from "./conciliation-progress";
import { DocTable } from "./board/doc-table";
import { DetailDrawer } from "./board/detail-drawer";
import { CruceBanner } from "./board/cruce-banner";
import { Empty, shortTipo } from "./board/board-utils";
import { exportCsv } from "@/lib/export-csv";

const TABS: { id: TabId; label: string }[] = [
  { id: "cola", label: "Cola" },
  { id: "pendiente", label: "Por registrar" },
  { id: "posible_typo", label: "Revisar factura" },
  { id: "totalizado", label: "Totalizados" },
  { id: "duplicado", label: "Dobles" },
  { id: "diferencia", label: "Diferencias" },
  { id: "cruce_nc", label: "Cruces NC" },
  { id: "conciliado", label: "Registrados" },
  { id: "emitidos", label: "Emitidos" },
  { id: "todos", label: "Todos" },
  { id: "solo_siigo", label: "Solo libros" },
];

type MaterialidadFilter = "todos" | "altos" | "con_sugerencia" | "riesgo_fiscal" | "sin_revisar";

const RANK: Record<string, number> = {
  duplicado: 0,
  diferencia: 1,
  pendiente: 2,
  posible_typo: 3,
  cruce_nc: 4,
  totalizado: 5,
  conciliado: 6,
  solo_siigo: 7,
  no_aplica: 8,
};

export function ResultBoard() {
  const result = useConciliacion((s) => s.result);
  const query = useConciliacion((s) => s.query);
  const setQuery = useConciliacion((s) => s.setQuery);
  const tab = useConciliacion((s) => s.tab);
  const setTab = useConciliacion((s) => s.setTab);
  const sort = useConciliacion((s) => s.sort);
  const setSort = useConciliacion((s) => s.setSort);
  const sortDirection = useConciliacion((s) => s.sortDirection);
  const toggleSort = useConciliacion((s) => s.toggleSort);
  const columnFilters = useConciliacion((s) => s.columnFilters);
  const _setColumnFilter = useConciliacion((s) => s.setColumnFilter);
  const clearColumnFilter = useConciliacion((s) => s.clearColumnFilter);
  const clearAllColumnFilters = useConciliacion((s) => s.clearAllColumnFilters);
  const groupByProveedor = useConciliacion((s) => s.groupByProveedor);
  const toggleGroup = useConciliacion((s) => s.toggleGroup);
  const hideRevisados = useConciliacion((s) => s.hideRevisados);
  const toggleHideRevisados = useConciliacion((s) => s.toggleHideRevisados);
  const reviews = useConciliacion((s) => s.reviews);
  const selectedId = useConciliacion((s) => s.selectedId);
  const select = useConciliacion((s) => s.select);
  const reset = useConciliacion((s) => s.reset);
  const dianName = useConciliacion((s) => s.dianName);
  const movName = useConciliacion((s) => s.movName);
  const mov = useConciliacion((s) => s.mov);
  const delta = useConciliacion((s) => s.delta);
  const markValidated = useConciliacion((s) => s.markValidated);
  const flash = useConciliacion((s) => s.flash);
  const error = useConciliacion((s) => s.error);
  const loadHistorySession = useConciliacion((s) => s.loadHistorySession);

  const [showTaxModal, setShowTaxModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [showNominaModal, setShowNominaModal] = useState(false);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [showActaModal, setShowActaModal] = useState(false);
  const [showDianUnlockerModal, setShowDianUnlockerModal] = useState(false);
  const [dianUnlockerRow, setDianUnlockerRow] = useState<ConciliacionRow | null>(null);
  const [materialidad, setMaterialidad] = useState<MaterialidadFilter>("todos");
  const [showShortcutsHelp, setShowShortcutsHelp] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // Conexión Directa Web Service SOAP DIAN (.p12), Buzón Recepción Correo (IMAP) y Carpeta Auto-Desbloqueo
  const [savedCert, setSavedCert] = useState<StoredCompanyDianCert | null>(null);
  const [savedImap, setSavedImap] = useState<StoredCompanyImapConfig | null>(null);
  const [syncingImapGlobal, setSyncingImapGlobal] = useState(false);
  const [connectModalState, setConnectModalState] = useState<{
    row?: ConciliacionRow | null;
    initialTab?: "soap_p12" | "imap_mail" | "local_tools";
    diagnosticMessage?: string | null;
  } | null>(null);
  const [watchDirHandle, setWatchDirHandle] = useState<any | null>(null);
  const [watchDirName, setWatchDirName] = useState<string>("");
  const [rememberedDirHandle, setRememberedDirHandle] = useState<any | null>(null);
  const [boardDragOver, setBoardDragOver] = useState(false);
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(new Set());
  const [unlockedByCufe, setUnlockedByCufe] = useState<Record<string, UnlockedDianPdfResult>>({});
  const [ublDetailByCufe, setUblDetailByCufe] = useState<Record<string, UblInvoiceDetail>>({});
  const processedWatchFilesRef = useRef<Set<string>>(new Set());
  const pendingDeleteLockedRef = useRef<Set<string>>(new Set());
  const lastRequestedRowRef = useRef<ConciliacionRow | null>(null);

  const unlockedList = useMemo(() => Object.values(unlockedByCufe), [unlockedByCufe]);
  const unlockedCufeSet = useMemo(() => new Set(Object.keys(unlockedByCufe)), [unlockedByCufe]);

  const allSessionPasswords = useMemo(() => {
    if (!result) return [];
    return buildCandidatePasswordsForDianPdf({
      companyNit: result.company.nit,
      companyNombre: result.company.nombre,
      allRows: result.rows,
    });
  }, [result]);

  const saveUnlockedItemToBoard = useCallback(
    async (item: UnlockedDianPdfResult, explicitCufe?: string, triggerBrowserSave = true) => {
      let cufeKey = (explicitCufe || "").trim().toLowerCase();
      if (!cufeKey && result && item.extractedText) {
        const lowerTxt = item.extractedText.toLowerCase();
        const foundByCufe = result.rows.find((r) => r.cufe && lowerTxt.includes(r.cufe.toLowerCase()));
        if (foundByCufe) {
          cufeKey = foundByCufe.cufe.toLowerCase();
        }
      }
      if (!cufeKey && lastRequestedRowRef.current?.cufe) {
        cufeKey = lastRequestedRowRef.current.cufe.toLowerCase();
      }
      if (!cufeKey) {
        cufeKey = item.unlockedFileName.toLowerCase();
      }

      setUnlockedByCufe((prev) => ({ ...prev, [cufeKey]: item }));

      if (watchDirHandle) {
        try {
          processedWatchFilesRef.current.add(item.unlockedFileName.toLowerCase());
          const outHandle = await watchDirHandle.getFileHandle(item.unlockedFileName, { create: true });
          const writable = await outHandle.createWritable();
          await writable.write(item.unlockedPdfBytes);
          await writable.close();
          return;
        } catch {
          // fallback a descarga del navegador
        }
      }

      if (triggerBrowserSave) {
        downloadUnlockedPdf(item, item.unlockedFileName);
      }
    },
    [result, watchDirHandle],
  );

  // Cargar Certificado .p12 y Buzón IMAP recordados localmente para el NIT de la empresa actual
  useEffect(() => {
    if (!result?.company.nit) return;
    let cancelled = false;
    (async () => {
      const [cert, imap] = await Promise.all([
        loadCompanyDianCert(result.company.nit),
        loadCompanyImapConfig(result.company.nit),
      ]);
      if (cancelled) return;
      setSavedCert(cert);
      setSavedImap(imap);
    })();
    return () => {
      cancelled = true;
    };
  }, [result?.company.nit]);

  // Recuperar carpeta vigilada guardada en IndexedDB de sesiones anteriores
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const savedHandle = await loadPersistedWatchDirHandle();
      if (!savedHandle || cancelled) return;
      try {
        const perm =
          typeof savedHandle.queryPermission === "function"
            ? await savedHandle.queryPermission({ mode: "readwrite" })
            : "prompt";
        if (cancelled) return;
        if (perm === "granted") {
          setWatchDirHandle(savedHandle);
          setWatchDirName(savedHandle.name || "Facturas DIAN");
        } else {
          setRememberedDirHandle(savedHandle);
        }
      } catch {
        setRememberedDirHandle(savedHandle);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Vigilante selectivo de carpeta en segundo plano: inspecciona en < 0.5 ms el cifrado binario ISO 32000
  // y desbloquea ÚNICAMENTE los PDFs que tienen contraseña de apertura, dejando intactos todos los demás archivos.
  useEffect(() => {
    if (!watchDirHandle || !result) return;
    let cancelled = false;
    let scanning = false;
    let isFirstSweep = true;

    const scanFolder = async () => {
      if (cancelled || scanning || !watchDirHandle) return;
      scanning = true;
      let sweepUnlockedCount = 0;
      let sweepLastUnlockedName = "";
      let sweepSkippedNoPassword = 0;

      try {
        // Reintentar borrar PDFs bloqueados previos si el visor del navegador los tenía temporalmente abiertos
        if (pendingDeleteLockedRef.current.size > 0 && typeof watchDirHandle.removeEntry === "function") {
          for (const lockedName of [...pendingDeleteLockedRef.current]) {
            try {
              await watchDirHandle.removeEntry(lockedName);
              pendingDeleteLockedRef.current.delete(lockedName);
            } catch {
              // seguirá intentando en el próximo ciclo cuando se libere el archivo
            }
          }
        }

        for await (const [entryName, entryHandle] of (watchDirHandle as any).entries()) {
          if (cancelled) break;
          if (entryHandle.kind !== "file") continue;
          const lower = String(entryName).toLowerCase();
          if (
            lower.endsWith("_sin_clave.pdf") ||
            lower.endsWith(".crdownload") ||
            lower.endsWith(".part") ||
            lower.endsWith(".tmp") ||
            processedWatchFilesRef.current.has(lower)
          ) {
            continue;
          }
          // Cualquier otro archivo de la carpeta (.xlsx, .docx, .xml, imágenes, etc.) no se toca jamás
          if (!lower.endsWith(".pdf") && !lower.endsWith(".zip")) continue;

          const file: File = await entryHandle.getFile();
          const isRecentDownload = Date.now() - file.lastModified < 15000;
          if (!file.size || file.size < 64) {
            if (!isRecentDownload) {
              processedWatchFilesRef.current.add(`${file.name}__${file.size}__${file.lastModified}`);
            }
            continue;
          }

          const fileKey = `${file.name}__${file.size}__${file.lastModified}`;
          if (processedWatchFilesRef.current.has(fileKey)) continue;

          const buf = await file.arrayBuffer();
          const preferred = lastRequestedRowRef.current;
          const unlockedBatch: Array<{ item: UnlockedDianPdfResult; matchedCufe?: string }> = [];

          if (lower.endsWith(".pdf")) {
            const inspection = await inspectPdfOpenPasswordRequirement(buf);
            if (!inspection.isCompletePdf && isRecentDownload) {
              // El navegador aún está terminando de volcar el archivo a disco; reintentar en el siguiente ciclo
              continue;
            }
            if (!inspection.isValidPdf || !inspection.requiresOpenPassword) {
              // NO tiene contraseña de apertura (PDF normal, RUT, extracto o ya libre): dejar 100% intacto
              processedWatchFilesRef.current.add(fileKey);
              sweepSkippedNoPassword++;
              continue;
            }

            try {
              const fast = await unlockDianPdfFastNative({
                pdfBuffer: buf,
                originalFileName: file.name,
                companyNit: result.company.nit,
                preferredRow: preferred,
                allRows: result.rows,
                candidates: allSessionPasswords,
                includeSinClaveSuffix: true,
              });
              if (fast.item.wasEncrypted && fast.item.matchedPassword) {
                unlockedBatch.push(fast);
              }
            } catch {
              // PDF protegido con una clave ajena a los NITs de esta empresa: dejar el archivo intacto
              processedWatchFilesRef.current.add(fileKey);
              continue;
            }
          } else if (lower.endsWith(".zip")) {
            let extracted: Array<{ fileName: string; pdfBytes: Uint8Array }> = [];
            try {
              extracted = await extractPdfsFromZipBuffer(buf);
            } catch {
              if (!isRecentDownload) processedWatchFilesRef.current.add(fileKey);
              continue;
            }

            let zipHadLockedPdf = false;
            for (const entry of extracted) {
              const inspection = await inspectPdfOpenPasswordRequirement(entry.pdfBytes);
              if (!inspection.requiresOpenPassword) continue;
              zipHadLockedPdf = true;
              try {
                const fast = await unlockDianPdfFastNative({
                  pdfBuffer: entry.pdfBytes,
                  originalFileName: entry.fileName,
                  companyNit: result.company.nit,
                  preferredRow: preferred,
                  allRows: result.rows,
                  candidates: allSessionPasswords,
                  includeSinClaveSuffix: true,
                });
                if (fast.item.wasEncrypted && fast.item.matchedPassword) {
                  unlockedBatch.push(fast);
                }
              } catch {
                // ignorar entrada cuya clave no corresponda a los NITs de la empresa
              }
            }

            if (!zipHadLockedPdf) {
              processedWatchFilesRef.current.add(fileKey);
              sweepSkippedNoPassword++;
              continue;
            }
          }

          processedWatchFilesRef.current.add(fileKey);

          for (const { item, matchedCufe } of unlockedBatch) {
            await saveUnlockedItemToBoard(item, matchedCufe, false);
            sweepUnlockedCount++;
            sweepLastUnlockedName = item.unlockedFileName;
          }

          // Reemplazar ÚNICAMENTE si era un archivo .PDF individual con contraseña (jamás borrar contenedores .ZIP ni PDFs sin clave)
          if (
            lower.endsWith(".pdf") &&
            unlockedBatch.length > 0 &&
            typeof watchDirHandle.removeEntry === "function" &&
            !unlockedBatch.some((u) => u.item.unlockedFileName.toLowerCase() === file.name.toLowerCase())
          ) {
            try {
              await watchDirHandle.removeEntry(file.name);
            } catch {
              pendingDeleteLockedRef.current.add(file.name);
            }
          }
        }

        if (sweepUnlockedCount === 1) {
          flash(
            `PDF con clave desbloqueado: "${sweepLastUnlockedName}" guardado en "${watchDirName}"${sweepSkippedNoPassword > 0 ? ` (${sweepSkippedNoPassword} sin clave dejado(s) intacto(s))` : ""}.`,
          );
        } else if (sweepUnlockedCount > 1) {
          flash(
            `Desbloqueadas ${sweepUnlockedCount} facturas con contraseña en "${watchDirName}"${sweepSkippedNoPassword > 0 ? ` · ${sweepSkippedNoPassword} archivo(s) sin clave se dejaron como están` : ""}.`,
          );
        } else if (isFirstSweep && sweepSkippedNoPassword > 0) {
          flash(
            `Carpeta "${watchDirName}" verificada: ${sweepSkippedNoPassword} archivo(s) sin contraseña se dejaron intactos. Solo se desbloquearán los PDFs con clave.`,
          );
        }
      } catch {
        // continuar vigilancia
      } finally {
        isFirstSweep = false;
        scanning = false;
      }
    };

    const iv = window.setInterval(scanFolder, 900);
    void scanFolder();
    return () => {
      cancelled = true;
      window.clearInterval(iv);
    };
  }, [watchDirHandle, watchDirName, result, allSessionPasswords, saveUnlockedItemToBoard, flash]);

  // Si el usuario subió archivos .XML o paquetes .ZIP de la DIAN en la pantalla inicial, extraer detalle de ítems UBL 2.1 y PDFs sin clave
  useEffect(() => {
    if (!result) return;
    const pendingZipPdfs = consumePendingUploadedDianPdfs();
    const pendingXmls = consumePendingUploadedDianXmls();
    if (pendingZipPdfs.length === 0 && pendingXmls.length === 0) return;

    let cancelled = false;
    (async () => {
      let pdfCount = 0;

      // 1. Procesar XMLs UBL 2.1 subidos directamente (extrae ítems y genera PDF vectorial si no venía PDF adjunto)
      for (const xmlStr of pendingXmls) {
        if (cancelled) break;
        const detail = parseDianUblInvoiceDetail(xmlStr);
        if (!detail || !detail.cufe) continue;
        const cufeKey = detail.cufe.toLowerCase();
        setUblDetailByCufe((prev) => ({ ...prev, [cufeKey]: detail }));

        const genBytes = generateUblInvoicePdfBytes(detail);
        const ublName = `${detail.id || "Factura_DIAN"}_UBL_SIN_CLAVE.pdf`;
        await saveUnlockedItemToBoard(
          {
            fileName: ublName,
            unlockedFileName: ublName,
            unlockedPdfBytes: genBytes,
            wasEncrypted: false,
            matchedPassword: null,
            matchedSourceLabel: "XML Oficial UBL 2.1",
            pageCount: 1,
            previewDataUrls: [],
            extractedText: detail.cufe,
            extractedLines: [],
          },
          detail.cufe,
          false,
        );
        pdfCount++;
      }

      // 2. Si el .ZIP también traía el PDF original del proveedor, este reemplaza al generado conservando el detalle de ítems UBL
      for (const entry of pendingZipPdfs) {
        if (cancelled) break;
        try {
          const fast = await unlockDianPdfFastNative({
            pdfBuffer: entry.pdfBytes,
            originalFileName: entry.fileName,
            companyNit: result.company.nit,
            allRows: result.rows,
            candidates: allSessionPasswords,
            includeSinClaveSuffix: true,
          });
          await saveUnlockedItemToBoard(fast.item, fast.matchedCufe, false);
          pdfCount++;
        } catch {
          // ignorar entradas corruptas
        }
      }

      if (pdfCount > 0 && !cancelled) {
        flash(`${pdfCount} documento(s) listos con PDF sin contraseña y detalle UBL 2.1 para descarga en 1 clic.`);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [result, allSessionPasswords, saveUnlockedItemToBoard, flash]);

  const handleConnectWatchFolder = useCallback(
    async (forcePicker = false): Promise<any | null> => {
      // Si ya existe una carpeta recordada en IndexedDB y no se pidió cambiarla explícitamente, reactivarla en 1 clic
      if (!forcePicker && rememberedDirHandle && typeof rememberedDirHandle.requestPermission === "function") {
        try {
          const perm = await rememberedDirHandle.requestPermission({ mode: "readwrite" });
          if (perm === "granted") {
            processedWatchFilesRef.current.clear();
            setWatchDirHandle(rememberedDirHandle);
            setWatchDirName(rememberedDirHandle.name || "Facturas DIAN");
            setRememberedDirHandle(null);
            flash(
              `Carpeta "${rememberedDirHandle.name}" reactivada: solo se desbloquearán los PDFs que tengan contraseña; los demás archivos quedan como están.`,
            );
            return rememberedDirHandle;
          }
        } catch {
          // continuar al selector de carpetas
        }
      }

      const win = window as any;
      if (typeof win.showDirectoryPicker !== "function") {
        flash("Usa Chrome o Edge para elegir carpeta de auto-desbloqueo, o arrastra aquí el PDF descargado.");
        return null;
      }
      try {
        const handle = await win.showDirectoryPicker({ mode: "readwrite" });
        processedWatchFilesRef.current.clear();
        setWatchDirHandle(handle);
        setWatchDirName(handle.name || "Facturas DIAN");
        setRememberedDirHandle(null);
        await savePersistedWatchDirHandle(handle);
        flash(
          `Carpeta "${handle.name}" conectada: solo se desbloquearán las facturas que tengan contraseña; todos los demás archivos quedan intactos.`,
        );
        return handle;
      } catch (err: any) {
        if (err?.name && err.name !== "AbortError") {
          flash(
            "El navegador no permite elegir la raíz del sistema directamente: crea o elige una subcarpeta (ej. 'Facturas DIAN' en Escritorio o Documentos).",
          );
        }
        return null;
      }
    },
    [rememberedDirHandle, flash],
  );

  const handleDropLockedFilesInline = useCallback(
    async (files: FileList, preferredRow?: ConciliacionRow | null) => {
      if (!result || files.length === 0) return;
      let count = 0;
      let skippedNoPwd = 0;
      let lastName = "";
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();
        if (!lower.endsWith(".pdf") && !lower.endsWith(".zip")) continue;
        const buf = await file.arrayBuffer();
        if (lower.endsWith(".zip")) {
          const extracted = await extractPdfsFromZipBuffer(buf);
          for (const entry of extracted) {
            const inspection = await inspectPdfOpenPasswordRequirement(entry.pdfBytes);
            if (!inspection.requiresOpenPassword) {
              skippedNoPwd++;
              continue;
            }
            const fast = await unlockDianPdfFastNative({
              pdfBuffer: entry.pdfBytes,
              originalFileName: entry.fileName,
              companyNit: result.company.nit,
              preferredRow: extracted.length === 1 ? preferredRow : null,
              allRows: result.rows,
              candidates: allSessionPasswords,
              includeSinClaveSuffix: true,
            });
            await saveUnlockedItemToBoard(fast.item, fast.matchedCufe, true);
            lastName = fast.item.unlockedFileName;
            count++;
          }
        } else if (lower.endsWith(".pdf")) {
          const inspection = await inspectPdfOpenPasswordRequirement(buf);
          if (!inspection.requiresOpenPassword) {
            skippedNoPwd++;
            continue;
          }
          const fast = await unlockDianPdfFastNative({
            pdfBuffer: buf,
            originalFileName: file.name,
            companyNit: result.company.nit,
            preferredRow: files.length === 1 ? preferredRow : null,
            allRows: result.rows,
            candidates: allSessionPasswords,
            includeSinClaveSuffix: true,
          });
          await saveUnlockedItemToBoard(fast.item, fast.matchedCufe, true);
          lastName = fast.item.unlockedFileName;
          count++;
        }
      }
      if (count === 1) {
        flash(
          `Contraseña eliminada: descargando "${lastName}"${skippedNoPwd > 0 ? ` (${skippedNoPwd} archivo(s) sin clave omitido(s))` : ""}.`,
        );
      } else if (count > 1) {
        flash(
          `${count} facturas con clave desbloqueadas${skippedNoPwd > 0 ? ` · ${skippedNoPwd} archivo(s) sin clave se dejaron como están` : ""}.`,
        );
      } else if (skippedNoPwd > 0) {
        flash(
          skippedNoPwd === 1
            ? "El PDF seleccionado ya está libre de contraseña; se dejó tal como está."
            : `Los ${skippedNoPwd} PDFs seleccionados ya están libres de contraseña; no requieren desbloqueo.`,
        );
      }
    },
    [result, allSessionPasswords, saveUnlockedItemToBoard, flash],
  );

  const handleOpenManualDianLookup = useCallback(
    (row: ConciliacionRow, dirNameOverride?: string) => {
      if (!result || !row.cufe) return;
      const nitRec = getNitSinDv(result.company.nit);
      const nitEmi = getNitSinDv(row.nitContraparte);
      lastRequestedRowRef.current = row;
      try {
        void navigator.clipboard.writeText(nitRec || nitEmi || row.cufe);
      } catch {}
      openDianAssistedAutoUnlockWindow({
        cufe: row.cufe,
        nitReceptor: nitRec,
        nitEmisor: nitEmi,
        docNumero: row.numero,
      });
      const activeFolderLabel = dirNameOverride || watchDirName;
      flash(
        activeFolderLabel
          ? `NIT ${nitRec || nitEmi} copiado (Ctrl+V). Guarda el PDF en "${activeFolderLabel}" y quedará _SIN_CLAVE.pdf automáticamente.`
          : `NIT ${nitRec || nitEmi} copiado (Ctrl+V). También puedes arrastrar el PDF descargado sobre esta tabla para quitarle la clave al instante.`,
      );
    },
    [result, watchDirName, flash],
  );

  const handleConnectWatchFolderAndOpenDian = useCallback(
    async (row: ConciliacionRow) => {
      if (watchDirHandle) {
        handleOpenManualDianLookup(row, watchDirName);
        return;
      }
      const connected = await handleConnectWatchFolder(false);
      if (connected) {
        handleOpenManualDianLookup(row, connected.name || "Facturas DIAN");
      }
    },
    [watchDirHandle, watchDirName, handleConnectWatchFolder, handleOpenManualDianLookup],
  );

  const handleSyncImapMailbox = useCallback(
    async (
      cfg: StoredCompanyImapConfig,
      targetRow?: ConciliacionRow | null,
    ): Promise<boolean> => {
      if (!result) return false;
      setSyncingImapGlobal(true);
      try {
        await saveCompanyImapConfig(cfg);
        setSavedImap(cfg);

        const targetCufes = result.rows.map((r) => r.cufe).filter(Boolean);
        const res = await syncImapInvoicesServerFn({
          data: {
            email: cfg.email,
            appPassword: cfg.appPassword,
            imapHost: cfg.imapHost,
            daysBack: 50,
            maxMessages: 55,
            targetCufes,
            candidatePasswords: allSessionPasswords.map((c) => c.password),
          },
        });

        if (!res.ok) {
          setConnectModalState({
            row: targetRow ?? null,
            initialTab: "imap_mail",
            diagnosticMessage: res.error || "No se pudo sincronizar el buzón IMAP.",
          });
          return false;
        }

        const invoices = res.invoices || [];
        let matchedTarget = false;
        for (const inv of invoices) {
          const pdfBytes = base64ToUint8(inv.base64Pdf);
          if (inv.ublDetail && inv.cufe) {
            const cKey = inv.cufe.toLowerCase();
            setUblDetailByCufe((prev) => ({ ...prev, [cKey]: inv.ublDetail! }));
          }
          const isTarget = Boolean(
            targetRow?.cufe && inv.cufe && targetRow.cufe.toLowerCase() === inv.cufe.toLowerCase(),
          );
          if (isTarget) matchedTarget = true;

          await saveUnlockedItemToBoard(
            {
              fileName: inv.filename,
              unlockedFileName: inv.filename,
              unlockedPdfBytes: pdfBytes,
              wasEncrypted: false,
              matchedPassword: null,
              matchedSourceLabel: "Buzón Recepción Correo",
              pageCount: 1,
              previewDataUrls: [],
              extractedText: inv.cufe,
              extractedLines: [],
            },
            inv.cufe || undefined,
            isTarget,
          );
        }

        if (invoices.length > 0) {
          flash(
            `Buzón sincronizado: ${invoices.length} factura(s) extraídas del correo y listas sin clave en la tabla.`,
          );
        } else {
          flash(
            `Buzón revisado (${res.scannedMessages || 0} correos recientes): no se hallaron adjuntos nuevos de este período. Usa Certificado .p12 para las compras que no llegaron al correo.`,
          );
        }
        return invoices.length > 0 || matchedTarget;
      } finally {
        setSyncingImapGlobal(false);
      }
    },
    [result, allSessionPasswords, saveUnlockedItemToBoard, flash],
  );

  const handleDirectDownloadPdf = useCallback(
    async (
      row: ConciliacionRow,
      options?: { silentBatch?: boolean; overrideCert?: StoredCompanyDianCert | null },
    ): Promise<boolean> => {
      if (!result || !row.cufe) return false;
      const silentBatch = Boolean(options?.silentBatch);
      const cufeKey = row.cufe.toLowerCase();

      // 1. Si ya está en memoria (del Web Service SOAP, Buzón Correo, ZIP o Carpeta), descargar al instante en 0 ms
      if (unlockedByCufe[cufeKey]) {
        if (!silentBatch) {
          downloadUnlockedPdf(unlockedByCufe[cufeKey]);
          flash(`Descargando ${unlockedByCufe[cufeKey].unlockedFileName} (sin contraseña)`);
        }
        return true;
      }

      const activeCert = options?.overrideCert !== undefined ? options.overrideCert : savedCert;

      // 2. Si aún no hay Certificado Digital .p12 conectado para esta empresa:
      if (!activeCert) {
        if (!silentBatch) {
          if (watchDirHandle) {
            handleOpenManualDianLookup(row, watchDirName);
          } else {
            setConnectModalState({
              row,
              initialTab: "soap_p12",
              diagnosticMessage: null,
            });
          }
        }
        return false;
      }

      const cleanSupplier = (row.nombreContraparte || "")
        .replace(/[^A-Za-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 20);
      const fileName = `${row.numero || "Factura"}${cleanSupplier ? `_${cleanSupplier}` : ""}_SIN_CLAVE.pdf`;

      const rowPasswords = buildCandidatePasswordsForDianPdf({
        companyNit: result.company.nit,
        rowNit: row.nitContraparte,
        allRows: result.rows,
      }).map((c) => c.password);

      lastRequestedRowRef.current = row;
      setDownloadingIds((prev) => new Set(prev).add(row.id));

      try {
        const soapRes = await downloadDianInvoiceViaSoapServerFn({
          data: {
            cufe: row.cufe,
            p12Base64: activeCert.p12Base64,
            certPassword: activeCert.password,
            environment: activeCert.environment,
            passwords: rowPasswords,
            filename: fileName,
          },
        });

        if (soapRes.ok && soapRes.base64Pdf) {
          const pdfBytes = base64ToUint8(soapRes.base64Pdf);
          const outName = soapRes.filename || fileName;
          if (soapRes.ublDetail) {
            setUblDetailByCufe((prev) => ({ ...prev, [cufeKey]: soapRes.ublDetail! }));
          }

          const unlockedObj: UnlockedDianPdfResult = {
            fileName: outName,
            unlockedFileName: outName,
            unlockedPdfBytes: pdfBytes,
            wasEncrypted: false,
            matchedPassword: null,
            matchedSourceLabel: "Web Service SOAP DIAN (.p12)",
            pageCount: 1,
            previewDataUrls: [],
            extractedText: row.cufe,
            extractedLines: [],
          };
          await saveUnlockedItemToBoard(unlockedObj, row.cufe, !silentBatch);
          if (!silentBatch) {
            const itemsCount = soapRes.ublDetail?.lines.length || 0;
            flash(
              itemsCount > 0
                ? `Factura ${outName} descargada con ${itemsCount} ítem(s) detallados desde el Web Service DIAN.`
                : `Factura ${outName} descargada directamente desde el Web Service DIAN.`,
            );
          }
          return true;
        }

        if (!silentBatch) {
          setConnectModalState({
            row,
            initialTab: "soap_p12",
            diagnosticMessage:
              soapRes.error ||
              "No fue posible recuperar el XML desde WcfDianCustomerServices.svc con el certificado actual.",
          });
        }
        return false;
      } catch (err: any) {
        if (!silentBatch) {
          setConnectModalState({
            row,
            initialTab: "soap_p12",
            diagnosticMessage: String(err?.message || "Error de comunicación con vpfe.dian.gov.co."),
          });
        }
        return false;
      } finally {
        setDownloadingIds((prev) => {
          const next = new Set(prev);
          next.delete(row.id);
          return next;
        });
      }
    },
    [
      result,
      unlockedByCufe,
      savedCert,
      watchDirHandle,
      watchDirName,
      handleOpenManualDianLookup,
      saveUnlockedItemToBoard,
      flash,
    ],
  );

  const handleBatchDownloadPdfs = useCallback(
    async (rowsToDownload: ConciliacionRow[]) => {
      if (rowsToDownload.length === 0 || !result) return;
      if (!savedCert) {
        setConnectModalState({
          row: rowsToDownload[0],
          initialTab: "soap_p12",
          diagnosticMessage:
            "Conecta el Certificado Digital (.p12) de la empresa para descargar este lote completo en 1 clic desde el Web Service de la DIAN.",
        });
        return;
      }

      let okCount = 0;
      const batchItems: UnlockedDianPdfResult[] = [];
      for (let i = 0; i < rowsToDownload.length; i++) {
        const target = rowsToDownload[i];
        const ok = await handleDirectDownloadPdf(target, { silentBatch: true });
        if (ok) {
          okCount++;
        } else if (i === 0) {
          setConnectModalState({
            row: target,
            initialTab: "soap_p12",
            diagnosticMessage:
              "El Web Service DIAN rechazó la primera consulta del lote. Verifica la vigencia o contraseña del certificado .p12.",
          });
          return;
        }
      }

      if (okCount > 0) {
        // Si ya quedaron en unlockedByCufe, ofrecer o disparar descarga
        for (const r of rowsToDownload) {
          const item = r.cufe ? unlockedByCufe[r.cufe.toLowerCase()] : undefined;
          if (item) batchItems.push(item);
        }
        flash(
          `${okCount} factura(s) PDF UBL 2.1 descargadas desde la DIAN con detalle de ítems. Haz clic en "ZIP Sin Clave" arriba para guardarlas todas juntas.`,
        );
      }
    },
    [result, savedCert, unlockedByCufe, handleDirectDownloadPdf, flash],
  );

  const hasActiveFilters = Boolean(
    (columnFilters.estado && columnFilters.estado.length > 0) ||
    (columnFilters.tipo && columnFilters.tipo.length > 0) ||
    (columnFilters.proveedor && columnFilters.proveedor.trim().length > 0) ||
    columnFilters.hasCufe != null ||
    (columnFilters.fechaRange && columnFilters.fechaRange !== "all") ||
    (columnFilters.montoRange && columnFilters.montoRange !== "all")
  );

  // Atajo de teclado global Ctrl+K / Cmd+K para enfocar el buscador
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const counts = useMemo(() => {
    if (!result) return {} as Record<TabId, number>;
    const rows = result.rows.filter((r) => r.estado !== "no_aplica");
    return {
      cola: result.totals.cola,
      pendiente: result.totals.pendientesRecibidos,
      posible_typo: rows.filter((r) => r.estado === "posible_typo").length,
      totalizado: result.totals.totalizados,
      duplicado: result.totals.duplicados,
      diferencia: result.totals.diferencias,
      cruce_nc: result.totals.crucesNc,
      conciliado: rows.filter((r) => r.estado === "conciliado").length,
      emitidos: rows.filter((r) => r.grupo === "Emitido").length,
      todos: rows.length,
      solo_siigo: result.orphans.length,
    } satisfies Record<TabId, number>;
  }, [result]);

  const filtered = useMemo(() => {
    if (!result) return [];
    const q = query.trim().toLowerCase();
    let list = result.rows.filter((r) => {
      if (r.estado === "no_aplica") return false;
      if (tab === "solo_siigo") {
        if (r.estado !== "solo_siigo") return false;
      } else {
        if (r.estado === "solo_siigo" && tab !== "todos") return false;
        if (tab === "cola") {
          if (!inCola(r)) return false;
        } else if (tab === "pendiente") {
          if (r.prioridad !== "audit" || r.estado !== "pendiente") return false;
        } else if (tab === "posible_typo") {
          if (r.estado !== "posible_typo") return false;
        } else if (tab === "emitidos") {
          if (r.grupo !== "Emitido") return false;
        } else if (tab === "cruce_nc") {
          if (r.estado !== "cruce_nc" && r.linked.length === 0) return false;
        } else if (tab !== "todos" && r.estado !== tab) {
          return false;
        }
      }
      if (hideRevisados && reviewOf(reviews, r)?.done) return false;

      // Filtro de Materialidad
      const amt = r.estado === "solo_siigo" ? r.totalSiigo : r.totalDian;
      if (materialidad === "altos" && amt < 5000000) return false;
      if (materialidad === "con_sugerencia" && !getTaxInsight(r)) return false;
      if (materialidad === "riesgo_fiscal" && getTaxInsight(r)?.tipo !== "riesgo_fiscal_radian") return false;
      if (materialidad === "sin_revisar" && reviewOf(reviews, r)?.done) return false;

      // Filtros específicos por columna ("El filtríco")
      if (columnFilters.estado && columnFilters.estado.length > 0) {
        if (!columnFilters.estado.includes(r.estado)) return false;
      }
      if (columnFilters.tipo && columnFilters.tipo.length > 0) {
        const sTipo = shortTipo(r.tipo);
        if (!columnFilters.tipo.includes(sTipo) && !columnFilters.tipo.includes(r.tipo)) return false;
      }
      if (columnFilters.proveedor && columnFilters.proveedor.trim().length > 0) {
        const pQuery = columnFilters.proveedor.trim().toLowerCase();
        if (
          !r.nombreContraparte.toLowerCase().includes(pQuery) &&
          !r.nitContraparte.includes(pQuery)
        ) {
          return false;
        }
      }
      if (columnFilters.hasCufe != null) {
        if (columnFilters.hasCufe && !r.cufe) return false;
        if (!columnFilters.hasCufe && r.cufe) return false;
      }
      if (columnFilters.fechaRange && columnFilters.fechaRange !== "all") {
        const dias = daysAgo(r.fecha);
        if (columnFilters.fechaRange === "7dias" && (dias == null || dias > 7)) return false;
        if (columnFilters.fechaRange === "15dias" && (dias == null || dias > 15)) return false;
        if (columnFilters.fechaRange === "30dias" && (dias == null || dias > 30)) return false;
        if (columnFilters.fechaRange === "mas30dias" && (dias == null || dias <= 30)) return false;
      }
      if (columnFilters.montoRange && columnFilters.montoRange !== "all") {
        if (columnFilters.montoRange === "gte5m" && amt < 5000000) return false;
        if (columnFilters.montoRange === "1m_5m" && (amt < 1000000 || amt >= 5000000)) return false;
        if (columnFilters.montoRange === "lt1m" && amt >= 1000000) return false;
      }

      if (!q) return true;
      return (
        r.numero.toLowerCase().includes(q) ||
        r.nombreContraparte.toLowerCase().includes(q) ||
        r.nitContraparte.includes(q) ||
        r.tipo.toLowerCase().includes(q) ||
        r.cufe.toLowerCase().includes(q) ||
        r.alerta.toLowerCase().includes(q) ||
        r.comprobantes.join(" ").toLowerCase().includes(q)
      );
    });

    const dirMult = sortDirection === "desc" ? -1 : 1;

    list = [...list].sort((a, b) => {
      const amtA = a.estado === "solo_siigo" ? a.totalSiigo : a.totalDian;
      const amtB = b.estado === "solo_siigo" ? b.totalSiigo : b.totalDian;

      if (sort === "monto" || sort === "dian") {
        const diff = amtA - amtB;
        if (diff !== 0) return diff * dirMult;
        return (a.numero || "").localeCompare(b.numero || "", undefined, { numeric: true });
      }

      if (sort === "libros") {
        const librosA = a.hits.length ? a.totalSiigo : 0;
        const librosB = b.hits.length ? b.totalSiigo : 0;
        const diff = librosA - librosB;
        if (diff !== 0) return diff * dirMult;
        return (amtA - amtB) * dirMult;
      }

      if (sort === "fecha") {
        const dateA = a.fecha || "";
        const dateB = b.fecha || "";
        const cmp = dateA.localeCompare(dateB);
        if (cmp !== 0) return cmp * dirMult;
        return (amtB - amtA);
      }

      if (sort === "proveedor") {
        const nameA = a.nombreContraparte || "";
        const nameB = b.nombreContraparte || "";
        const cmp = nameA.localeCompare(nameB, "es", { sensitivity: "base" });
        if (cmp !== 0) return cmp * dirMult;
        return (amtB - amtA);
      }

      if (sort === "documento") {
        const docA = a.numero || "";
        const docB = b.numero || "";
        const cmp = docA.localeCompare(docB, undefined, { numeric: true, sensitivity: "base" });
        if (cmp !== 0) return cmp * dirMult;
        return (amtB - amtA);
      }

      if (sort === "cufe") {
        const cufeA = a.cufe || "";
        const cufeB = b.cufe || "";
        if (!cufeA && cufeB) return 1 * dirMult;
        if (cufeA && !cufeB) return -1 * dirMult;
        const cmp = cufeA.localeCompare(cufeB);
        if (cmp !== 0) return cmp * dirMult;
        return (amtB - amtA);
      }

      if (sort === "estado") {
        const ra = RANK[a.estado] ?? 9;
        const rb = RANK[b.estado] ?? 9;
        if (ra !== rb) return (ra - rb) * dirMult;
        return (amtB - amtA);
      }

      // Default: sort === "prioridad"
      const ra = RANK[a.estado] ?? 9;
      const rb = RANK[b.estado] ?? 9;
      if (ra !== rb) return (ra - rb) * dirMult;
      return amtB - amtA;
    });

    return list;
  }, [result, query, tab, sort, sortDirection, columnFilters, hideRevisados, reviews, materialidad]);

  const groups = useMemo(() => {
    if (!groupByProveedor) return null;
    const map = new Map<string, ConciliacionRow[]>();
    for (const r of filtered) {
      const k = r.nitContraparte || r.nombreContraparte || "Sin NIT";
      const arr = map.get(k) || [];
      arr.push(r);
      map.set(k, arr);
    }
    return [...map.entries()]
      .map(([nit, rows]) => ({
        nit,
        nombre: rows[0]?.nombreContraparte || "—",
        rows,
        total: rows.reduce((s, r) => s + (r.estado === "solo_siigo" ? r.totalSiigo : r.totalDian), 0),
      }))
      .sort((a, b) => b.total - a.total);
  }, [filtered, groupByProveedor]);

  const selected = result?.rows.find((r) => r.id === selectedId) ?? null;
  const selectedIndex = filtered.findIndex((r) => r.id === selectedId);

  // Atajos globales de teclado
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
        if (e.key === "Escape") {
          (e.target as HTMLElement)?.blur();
        }
        return;
      }

      if (e.key === "Escape") {
        if (selectedId) select(null);
        if (showShortcutsHelp) setShowShortcutsHelp(false);
      } else if (e.key === "ArrowDown" || e.key === "j") {
        e.preventDefault();
        if (filtered.length === 0) return;
        if (selectedIndex === -1 || selectedIndex >= filtered.length - 1) {
          select(filtered[0].id);
        } else {
          select(filtered[selectedIndex + 1].id);
        }
      } else if (e.key === "ArrowUp" || e.key === "k") {
        e.preventDefault();
        if (filtered.length === 0) return;
        if (selectedIndex <= 0) {
          select(filtered[filtered.length - 1].id);
        } else {
          select(filtered[selectedIndex - 1].id);
        }
      } else if ((e.key === "v" || e.key === "V" || e.key === " ") && selected) {
        e.preventDefault();
        const isDone = reviewOf(reviews, selected)?.done;
        markValidated(selected, isDone ? "omitir" : "validada");
        flash(isDone ? "Documento desmarcado" : "✅ Documento validado");
      } else if (e.key === "?") {
        setShowShortcutsHelp((prev) => !prev);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [filtered, selectedIndex, selected, selectedId, reviews, select, markValidated, flash, showShortcutsHelp]);

  if (!result) return null;

  const handleExportErp = (
    erp: "siigo" | "world_office" | "helisa" | ExtraErpFormat,
    label: string,
  ) => {
    let count = 0;
    if (erp === "siigo") {
      count = exportSiigoTemplateXlsx(result.rows, result.company, result.periodLabel, mov);
    } else if (erp === "world_office") {
      count = exportWorldOfficeTemplateXlsx(result.rows, result.company, result.periodLabel, mov);
    } else if (erp === "helisa") {
      count = exportHelisaTemplateXlsx(result.rows, result.company, result.periodLabel, mov);
    } else {
      count = exportExtraErpTemplateXlsx(erp, result.rows, result.company, result.periodLabel, mov);
    }
    if (count === 0) {
      flash("No hay facturas pendientes por causar en este período.");
      return;
    }
    flash(`Plantilla de causación ${label} descargada (${count} ${count === 1 ? "documento" : "documentos"}).`);
  };

  const sumaDian = filtered.reduce((s, r) => s + (r.estado === "solo_siigo" ? r.totalSiigo : r.totalDian), 0);

  return (
    <div
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) {
          e.preventDefault();
          setBoardDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) {
          setBoardDragOver(false);
        }
      }}
      onDrop={(e) => {
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          e.preventDefault();
          setBoardDragOver(false);
          void handleDropLockedFilesInline(
            e.dataTransfer.files,
            lastRequestedRowRef.current ?? selected,
          );
        }
      }}
      className="relative mx-auto w-full max-w-[1680px] px-3 sm:px-6 lg:px-8 pb-20"
    >
      {boardDragOver && (
        <div
          onDragLeave={() => setBoardDragOver(false)}
          className="fixed inset-4 z-50 flex flex-col items-center justify-center rounded-3xl border-2 border-dashed border-teal bg-slate-950/85 backdrop-blur-sm text-white pointer-events-none animate-in fade-in"
        >
          <Unlock className="size-10 text-teal mb-3" />
          <p className="text-lg font-extrabold">
            Suelta aquí tus PDFs o ZIPs descargados de la DIAN
          </p>
          <p className="mt-1 text-xs text-slate-300">
            Se eliminará la contraseña con el NIT de Emisor o Receptor y se descargará _SIN_CLAVE.pdf al
            instante.
          </p>
        </div>
      )}

      {/* Cabecera Ejecutiva de Empresa + Centro de Acciones Organizado */}
      <section className="executive-panel rounded-2xl p-4 sm:p-5 space-y-3.5">
        {/* Fila 1: Identidad de la Empresa + Archivos + Re-auditar */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-3.5 border-b border-line/70">
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-teal-700 to-emerald-600 text-white font-display font-black text-sm shadow-sm">
              {(result.company.nombre || "E").slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="font-display text-base sm:text-lg font-extrabold text-ink tracking-tight truncate">
                  {result.company.nombre}
                </h1>
                <span className="inline-flex items-center rounded-md bg-bg-subtle border border-line px-2 py-0.5 font-mono text-[11px] font-bold text-ink-muted">
                  NIT {result.company.nit}
                </span>
                {result.periodLabel ? (
                  <span className="inline-flex items-center rounded-md bg-teal-soft/70 border border-teal/25 px-2 py-0.5 text-[11px] font-bold text-teal-deep dark:text-teal">
                    {result.periodLabel}
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-subtle">
                <span className="truncate max-w-[280px] sm:max-w-[360px]" title={dianName}>
                  <strong className="font-semibold text-ink-muted">DIAN:</strong> {dianName}
                </span>
                <span className="text-line-strong">·</span>
                <span className="truncate max-w-[280px] sm:max-w-[360px]" title={movName}>
                  <strong className="font-semibold text-ink-muted">Libros:</strong> {movName}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <ReplaceBar />
            <button
              type="button"
              onClick={reset}
              className="no-print inline-flex h-8 items-center gap-1.5 rounded-lg border border-danger/30 bg-danger-bg px-2.5 text-xs font-bold text-danger hover:bg-danger hover:text-white transition shadow-2xs cursor-pointer"
              title="Vaciar todos los datos de la conciliación y volver a cargar"
            >
              <Trash2 className="size-3.5" />
              <span>Vaciar</span>
            </button>
          </div>
        </div>

        {/* Fila 2: Acciones Operativas Agrupadas */}
        <div className="no-print flex flex-wrap items-center justify-between gap-2.5">
          {/* Grupo 1: Conexión DIAN & Gestión PDF */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                setConnectModalState({
                  row: selected ?? null,
                  initialTab: "soap_p12",
                  diagnosticMessage: null,
                })
              }
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition shadow-xs cursor-pointer",
                savedCert
                  ? "border border-ok/40 bg-ok-bg text-ok hover:bg-ok hover:text-white"
                  : "bg-teal text-white hover:bg-teal-deep",
              )}
              title="Conectar Certificado Digital (.p12 / .pfx) al Web Service SOAP oficial de la DIAN (GetXmlByDocumentKey) sin Cloudflare ni extensiones"
            >
              <ShieldCheck className="size-3.5" />
              <span>{savedCert ? "DIAN .p12 Activo" : "Conectar DIAN (.p12)"}</span>
            </button>

            <button
              type="button"
              disabled={syncingImapGlobal}
              onClick={() => {
                if (savedImap) {
                  void handleSyncImapMailbox(savedImap, selected ?? null);
                } else {
                  setConnectModalState({
                    row: selected ?? null,
                    initialTab: "imap_mail",
                    diagnosticMessage: null,
                  });
                }
              }}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition cursor-pointer shadow-2xs",
                savedImap
                  ? "border-ok/40 bg-ok-bg text-ok"
                  : "border-line bg-bg-surface text-ink hover:border-teal hover:text-teal",
              )}
              title="Sincronizar Buzón de Recepción de Facturas (Gmail, Outlook, Zoho o IMAP corporativo)"
            >
              {syncingImapGlobal ? (
                <Loader2 className="size-3.5 animate-spin text-teal" />
              ) : (
                <Mail className="size-3.5 text-teal" />
              )}
              <span>{savedImap ? "Sincronizar Buzón" : "Buzón Correo"}</span>
            </button>

            <button
              type="button"
              onClick={() => void handleConnectWatchFolder(Boolean(watchDirHandle))}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition cursor-pointer shadow-2xs",
                watchDirHandle
                  ? "border-ok/40 bg-ok-bg text-ok"
                  : "border-line bg-bg-surface text-ink hover:border-teal hover:text-teal",
              )}
              title="Conecta o reactiva tu carpeta local: desbloquea únicamente los PDFs que tienen contraseña y deja todos los demás archivos intactos"
            >
              {watchDirHandle ? <FolderSync className="size-3.5 text-ok" /> : <FolderOpen className="size-3.5 text-teal" />}
              <span>
                {watchDirHandle
                  ? `Carpeta: ${watchDirName}`
                  : rememberedDirHandle
                  ? `Activar "${rememberedDirHandle.name}"`
                  : "Carpeta Local"}
              </span>
            </button>

            {unlockedList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const safeComp = (result.company.nombre || "DIAN").replace(/[^A-Za-z0-9]+/g, "_").slice(0, 18);
                  downloadUnlockedPdfsBundleZip(unlockedList, `Facturas_Sin_Clave_${safeComp}.zip`);
                  flash(`Descargando .ZIP con ${unlockedList.length} facturas PDF sin contraseña.`);
                }}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 px-2.5 text-xs font-bold text-white transition shadow-xs cursor-pointer"
              >
                <PackageCheck className="size-3.5" />
                <span>ZIP Sin Clave ({unlockedList.length})</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                setDianUnlockerRow(selected ?? filtered.find((r) => Boolean(r.cufe)) ?? null);
                setShowDianUnlockerModal(true);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer shadow-2xs"
              title="Soltar PDFs/ZIPs locales para quitarles la contraseña"
            >
              <Unlock className="size-3.5 text-teal" />
              <span>Quitar Clave PDF</span>
            </button>
          </div>

          {/* Grupo 2: Reportes & Auditoría Fiscal */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowActaModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-teal/35 bg-teal-soft/50 px-2.5 text-xs font-bold text-teal-deep dark:text-teal hover:bg-teal hover:text-white transition shadow-2xs cursor-pointer"
              title="Generar Acta formal de conciliación con firmas de Contador y Revisor Fiscal"
            >
              <Award className="size-3.5" />
              <span>Acta Oficial</span>
            </button>

            <button
              type="button"
              onClick={() => setShowReportModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink hover:border-teal/60 hover:text-teal transition cursor-pointer shadow-2xs"
            >
              <FileCheck className="size-3.5 text-teal" />
              <span>Informe</span>
            </button>

            <button
              type="button"
              onClick={() => setShowTaxModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink hover:border-teal/60 hover:text-teal transition cursor-pointer shadow-2xs"
              title="Simulador Tributario IVA (Form. 300), ReteFuente (Form. 350) y Control Art. 771-2 E.T."
            >
              <Calculator className="size-3.5 text-teal" />
              <span>IVA / ReteFuente</span>
            </button>

            <button
              type="button"
              onClick={() => setShowNominaModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink hover:border-teal/60 hover:text-teal transition cursor-pointer shadow-2xs"
              title="Auditoría de Nómina Electrónica y Cargas Parafiscales"
            >
              <Users className="size-3.5 text-teal" />
              <span>Nómina</span>
            </button>

            <button
              type="button"
              onClick={() => setShowHistoryModal(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink hover:border-teal/60 hover:text-teal transition cursor-pointer shadow-2xs"
            >
              <Building2 className="size-3.5 text-teal" />
              <span>Historial</span>
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink-muted hover:text-ink hover:border-line-strong transition cursor-pointer shadow-2xs"
              title="Imprimir reporte actual"
            >
              <Printer className="size-3.5" />
            </button>
          </div>

          {/* Grupo 3: Exportación & Plantillas ERP */}
          <div className="flex flex-wrap items-center gap-1.5">
            <div className="inline-flex rounded-lg border border-line bg-bg-surface p-0.5 shadow-2xs">
              <button
                type="button"
                onClick={() => {
                  const fullUniverse = result.rows.filter((r) => r.estado !== "no_aplica");
                  exportAuditoriaXlsx(fullUniverse, result, tab, reviews);
                  flash("Descargando reporte completo en Excel con todas las hojas...");
                }}
                className="inline-flex h-7 items-center gap-1.5 rounded-md px-2.5 text-xs font-bold text-ink hover:bg-ok-bg hover:text-ok transition cursor-pointer"
                title="Descargar libro de Excel completo con hojas de Conciliadas, Pendientes, Totalizadas, Solo Libros y Resumen"
              >
                <FileSpreadsheet className="size-3.5 text-ok" />
                <span>Excel (.xlsx)</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const fullUniverse = result.rows.filter((r) => r.estado !== "no_aplica");
                  exportCsv(fullUniverse, result, tab);
                  flash("Descargando archivo CSV con todo el universo de auditoría...");
                }}
                className="inline-flex h-7 items-center gap-1 rounded-md border-l border-line px-2 text-xs font-semibold text-ink-muted hover:bg-teal-soft/50 hover:text-teal transition cursor-pointer"
                title="Descargar datos en formato CSV plano de todo el universo"
              >
                <Download className="size-3" />
                <span>CSV</span>
              </button>
            </div>

            <div className="relative inline-flex items-center rounded-lg border border-teal/35 bg-teal-soft/35 p-0.5 text-xs shadow-2xs">
              <span className="inline-flex items-center px-2 py-0.5 font-extrabold text-teal-deep dark:text-teal text-[11px]">
                Causar:
              </span>
              <button
                type="button"
                onClick={() => handleExportErp("siigo", "Siigo")}
                className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-bold text-teal hover:bg-bg-surface hover:text-teal-deep transition cursor-pointer"
                title="Exportar archivo de causación masiva para Siigo Pyme (P / U)"
              >
                Siigo
              </button>
              <button
                type="button"
                onClick={() => handleExportErp("world_office", "World Office")}
                className="inline-flex h-7 items-center gap-1 rounded-md border-l border-teal/20 px-2 text-[11px] font-bold text-teal hover:bg-bg-surface hover:text-teal-deep transition cursor-pointer"
                title="Exportar archivo de causación masiva para World Office (FC / NCC)"
              >
                W. Office
              </button>
              <button
                type="button"
                onClick={() => handleExportErp("helisa", "Helisa")}
                className="inline-flex h-7 items-center gap-1 rounded-md border-l border-teal/20 px-2 text-[11px] font-bold text-teal hover:bg-bg-surface hover:text-teal-deep transition cursor-pointer"
                title="Exportar archivo de causación masiva para Helisa (01 / 03)"
              >
                Helisa
              </button>
              <select
                defaultValue=""
                onChange={(e) => {
                  const val = e.target.value as ExtraErpFormat | "";
                  if (!val) return;
                  const labels: Record<ExtraErpFormat, string> = {
                    siigo_nube: "Siigo Nube",
                    alegra: "Alegra",
                    loggro: "Loggro",
                    siesa: "Siesa / CGUno",
                  };
                  handleExportErp(val, labels[val]);
                  e.currentTarget.value = "";
                }}
                className="h-7 rounded-md border-l border-teal/20 bg-transparent px-1.5 text-[11px] font-bold text-teal-deep dark:text-teal outline-none hover:bg-bg-surface cursor-pointer"
                title="Más plantillas de software contable (Siigo Nube, Alegra, Loggro, Siesa)"
              >
                <option value="">+ ERPs</option>
                <option value="siigo_nube">Siigo Nube</option>
                <option value="alegra">Alegra</option>
                <option value="loggro">Loggro</option>
                <option value="siesa">Siesa / CGUno</option>
              </select>
            </div>
          </div>
        </div>
      </section>

      {error ? (
        <p className="mt-3 rounded-xl border border-danger/30 bg-danger-bg px-4 py-2.5 text-sm font-medium text-danger">{error}</p>
      ) : null}
      {result.periodWarning ? (
        <div className="mt-3 flex items-start gap-2.5 rounded-xl border border-warn/40 bg-warn-bg px-4 py-3 text-sm text-warn">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div className="leading-snug">{result.periodWarning}</div>
        </div>
      ) : null}
      {delta ? <DeltaBanner delta={delta} /> : null}

      {/* 1. Barra de Progreso y Efectividad Comercial */}
      <div className="mt-4">
        <ConciliationProgress
          result={result}
          currentTab={tab}
          onSelectTab={setTab}
        />
      </div>

      {/* 2. Tarjetas KPI de Estado */}
      <div className="mt-4">
        <KpiRow result={result} currentTab={tab} onSelectTab={setTab} />
      </div>

      <div className="mt-5 executive-panel rounded-2xl p-3 sm:p-4 flex flex-col gap-3 no-print">
        {/* Pestañas de estado (scroll horizontal limpio en móvil, wrap en escritorio) */}
        <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1 rounded-xl border border-line/80 bg-bg-subtle/75 p-1 custom-scrollbar">
          {TABS.map((t) => {
            const c = counts[t.id] ?? 0;
            const isAlertTab = (t.id === "duplicado" || t.id === "diferencia" || t.id === "cola") && c > 0;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={cn(
                  "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold sm:px-3 transition-all cursor-pointer",
                  tab === t.id
                    ? "bg-teal text-white shadow-xs"
                    : "text-ink-muted hover:text-ink hover:bg-bg-surface/80",
                )}
              >
                <span>{t.label}</span>
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.2 text-[10.5px] font-mono font-bold tabular-nums",
                    tab === t.id
                      ? "bg-white/20 text-white"
                      : isAlertTab
                        ? "bg-danger/15 text-danger border border-danger/25"
                        : "bg-bg-surface text-ink-subtle border border-line/70",
                  )}
                >
                  {c}
                </span>
              </button>
            );
          })}
        </div>

        {/* Barra de Filtros y Búsqueda */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <label className="relative min-w-44 flex-1 max-w-sm">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-subtle" />
              <input
                ref={searchInputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar NIT, proveedor, N° factura…"
                className="h-9 w-full rounded-lg border border-line bg-bg-elevated pl-9 pr-14 text-xs outline-none focus:border-teal transition shadow-2xs"
              />
              {query ? (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-ink-subtle hover:text-ink text-xs transition"
                  title="Limpiar búsqueda"
                >
                  ✕
                </button>
              ) : (
                <kbd className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded border border-line bg-bg-subtle px-1.5 py-0.5 text-[10px] font-medium text-ink-subtle">
                  Ctrl K
                </kbd>
              )}
            </label>
            <span className="text-xs text-ink-subtle hidden sm:inline-block">
              {filtered.length} {filtered.length === 1 ? "documento" : "documentos"}
            </span>

            {/* Píldoras de Filtro por Materialidad */}
            <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-bg-elevated p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setMaterialidad("todos")}
                className={cn(
                  "rounded px-2 py-1 font-medium transition",
                  materialidad === "todos" ? "bg-teal text-white font-semibold" : "text-ink-muted hover:text-ink",
                )}
              >
                Todos
              </button>
              <button
                type="button"
                onClick={() => setMaterialidad("altos")}
                className={cn(
                  "rounded px-2 py-1 font-medium transition",
                  materialidad === "altos" ? "bg-teal text-white font-semibold" : "text-ink-muted hover:text-ink",
                )}
                title="Filtrar facturas de monto mayor o igual a $5.000.000 COP"
              >
                ≥ $5M
              </button>
              <button
                type="button"
                onClick={() => setMaterialidad("con_sugerencia")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition cursor-pointer",
                  materialidad === "con_sugerencia" ? "bg-teal text-white font-semibold" : "text-ink-muted hover:text-ink",
                )}
                title="Filtrar partidas con causas tributarias detectadas (Retefuente, IVA, Redondeo)"
              >
                <Sparkles className="size-3 text-amber-500" />
                Con Sugerencia
              </button>
              <button
                type="button"
                onClick={() => setMaterialidad("riesgo_fiscal")}
                className={cn(
                  "inline-flex items-center gap-1 rounded px-2 py-1 font-medium transition cursor-pointer",
                  materialidad === "riesgo_fiscal"
                    ? "bg-rose-600 text-white font-semibold"
                    : "text-rose-700 dark:text-rose-300 hover:text-rose-900 dark:hover:text-rose-100 bg-rose-50/70 dark:bg-rose-950/50 hover:bg-rose-100/70 dark:hover:bg-rose-900/50 border border-rose-200/80 dark:border-rose-800/60",
                )}
                title="Filtrar facturas a crédito en riesgo por Art. 771-2 E.T. (sin acuses de recibo RADIAN)"
              >
                <AlertTriangle className="size-3 text-current" />
                Riesgo Art. 771-2
              </button>
              <button
                type="button"
                onClick={() => setMaterialidad("sin_revisar")}
                className={cn(
                  "rounded px-2 py-1 font-medium transition",
                  materialidad === "sin_revisar" ? "bg-teal text-white font-semibold" : "text-ink-muted hover:text-ink",
                )}
                title="Mostrar únicamente documentos sin validar"
              >
                Sin Validar
              </button>
            </div>

            <div className="inline-flex items-center rounded-lg border border-line bg-bg-elevated shadow-2xs">
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as typeof sort)}
                className="h-9 rounded-l-lg border-r border-line bg-transparent px-2.5 text-xs text-ink outline-none cursor-pointer"
                title="Criterio de ordenamiento principal"
              >
                <option value="prioridad">Ordenar: Prioridad contable</option>
                <option value="estado">Ordenar: Estado</option>
                <option value="documento">Ordenar: N° Documento</option>
                <option value="proveedor">Ordenar: Proveedor</option>
                <option value="cufe">Ordenar: CUFE</option>
                <option value="fecha">Ordenar: Fecha</option>
                <option value="dian">Ordenar: Monto DIAN</option>
                <option value="libros">Ordenar: Libros</option>
              </select>
              <button
                type="button"
                onClick={() => toggleSort(sort)}
                className="inline-flex h-9 items-center gap-1 px-2.5 text-xs font-semibold text-teal hover:bg-teal-soft/40 transition cursor-pointer"
                title={`Cambiar dirección de orden (actual: ${sortDirection === "asc" ? "Menor a mayor / A-Z" : "Mayor a menor / Z-A"}). Clic para alternar.`}
              >
                {sortDirection === "asc" ? (
                  <>
                    <ArrowUp className="size-3.5" />
                    <span>Asc</span>
                  </>
                ) : (
                  <>
                    <ArrowDown className="size-3.5" />
                    <span>Desc</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleGroup}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition",
                groupByProveedor ? "border-teal bg-teal-soft/60 text-teal font-semibold" : "border-line bg-bg-elevated text-ink-muted hover:text-ink",
              )}
            >
              <Users className="size-3.5" />
              Agrupar proveedor
            </button>

            <button
              type="button"
              onClick={toggleHideRevisados}
              className={cn(
                "inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition",
                hideRevisados ? "border-teal bg-teal-soft/60 text-teal font-semibold" : "border-line bg-bg-elevated text-ink-muted hover:text-ink",
              )}
            >
              <Check className="size-3.5" />
              Ocultar validados
            </button>

            {/* Atajos de teclado helper */}
            <button
              type="button"
              onClick={() => setShowShortcutsHelp(!showShortcutsHelp)}
              className="inline-flex h-9 items-center gap-1 rounded-lg border border-line bg-bg-elevated px-2 text-xs text-ink-muted hover:text-teal hover:border-teal transition"
              title="Ver atajos de teclado"
            >
              <Keyboard className="size-3.5" />
            </button>
          </div>
        </div>

        {/* Legend de Atajos de Teclado */}
        {showShortcutsHelp && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-teal/30 bg-teal-soft/40 px-3.5 py-2 text-xs text-ink animate-in fade-in">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <span className="font-semibold text-teal inline-flex items-center gap-1.5">
                <Keyboard className="size-3.5" />
                <span>Atajos de teclado:</span>
              </span>
              <span><kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">↓</kbd> / <kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">j</kbd> Siguiente</span>
              <span><kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">↑</kbd> / <kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">k</kbd> Anterior</span>
              <span><kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">V</kbd> / <kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">Espacio</kbd> Validar</span>
              <span><kbd className="rounded bg-bg border border-line px-1.5 py-0.5 font-mono text-[10px]">Esc</kbd> Cerrar detalle</span>
            </div>
            <button
              type="button"
              onClick={() => setShowShortcutsHelp(false)}
              className="text-ink-subtle hover:text-ink"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

        {/* Barra de Filtros por Columna Activos ("El filtríco") */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-teal/30 bg-teal-soft/30 px-3.5 py-2 text-xs text-ink animate-in fade-in">
            <span className="font-semibold text-teal flex items-center gap-1.5">
              <Filter className="size-3.5" />
              Filtros activos:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {columnFilters.estado && columnFilters.estado.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-bg-surface px-2 py-0.5 border border-line shadow-2xs text-[11px] font-medium">
                  <span>Estado: {columnFilters.estado.map((e) => ESTADO_LABEL[e as EstadoConciliacion] || e).join(", ")}</span>
                  <button
                    type="button"
                    onClick={() => clearColumnFilter("estado")}
                    className="text-ink-subtle hover:text-danger ml-0.5 cursor-pointer font-bold"
                    title="Quitar filtro de estado"
                  >
                    ✕
                  </button>
                </span>
              )}
              {columnFilters.tipo && columnFilters.tipo.length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-bg-surface px-2 py-0.5 border border-line shadow-2xs text-[11px] font-medium">
                  <span>Tipo: {columnFilters.tipo.join(", ")}</span>
                  <button
                    type="button"
                    onClick={() => clearColumnFilter("tipo")}
                    className="text-ink-subtle hover:text-danger ml-0.5 cursor-pointer font-bold"
                    title="Quitar filtro de tipo de documento"
                  >
                    ✕
                  </button>
                </span>
              )}
              {columnFilters.proveedor && columnFilters.proveedor.trim().length > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-bg-surface px-2 py-0.5 border border-line shadow-2xs text-[11px] font-medium">
                  <span>Proveedor: "{columnFilters.proveedor}"</span>
                  <button
                    type="button"
                    onClick={() => clearColumnFilter("proveedor")}
                    className="text-ink-subtle hover:text-danger ml-0.5 cursor-pointer font-bold"
                    title="Quitar filtro de proveedor"
                  >
                    ✕
                  </button>
                </span>
              )}
              {columnFilters.hasCufe != null && (
                <span className="inline-flex items-center gap-1 rounded-md bg-bg-surface px-2 py-0.5 border border-line shadow-2xs text-[11px] font-medium">
                  <span>CUFE: {columnFilters.hasCufe ? "Solo con CUFE" : "Sin CUFE"}</span>
                  <button
                    type="button"
                    onClick={() => clearColumnFilter("hasCufe")}
                    className="text-ink-subtle hover:text-danger ml-0.5 cursor-pointer font-bold"
                    title="Quitar filtro de CUFE"
                  >
                    ✕
                  </button>
                </span>
              )}
              {columnFilters.fechaRange && columnFilters.fechaRange !== "all" && (
                <span className="inline-flex items-center gap-1 rounded-md bg-bg-surface px-2 py-0.5 border border-line shadow-2xs text-[11px] font-medium">
                  <span>
                    Fecha:{" "}
                    {columnFilters.fechaRange === "7dias"
                      ? "Últimos 7 días"
                      : columnFilters.fechaRange === "15dias"
                      ? "Últimos 15 días"
                      : columnFilters.fechaRange === "30dias"
                      ? "Últimos 30 días"
                      : "Más de 30 días"}
                  </span>
                  <button
                    type="button"
                    onClick={() => clearColumnFilter("fechaRange")}
                    className="text-ink-subtle hover:text-danger ml-0.5 cursor-pointer font-bold"
                    title="Quitar filtro de fecha"
                  >
                    ✕
                  </button>
                </span>
              )}
              {columnFilters.montoRange && columnFilters.montoRange !== "all" && (
                <span className="inline-flex items-center gap-1 rounded-md bg-bg-surface px-2 py-0.5 border border-line shadow-2xs text-[11px] font-medium">
                  <span>
                    Monto:{" "}
                    {columnFilters.montoRange === "gte5m"
                      ? "≥ $5.000.000"
                      : columnFilters.montoRange === "1m_5m"
                      ? "$1M - $5M"
                      : "< $1.000.000"}
                  </span>
                  <button
                    type="button"
                    onClick={() => clearColumnFilter("montoRange")}
                    className="text-ink-subtle hover:text-danger ml-0.5 cursor-pointer font-bold"
                    title="Quitar filtro de monto"
                  >
                    ✕
                  </button>
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={clearAllColumnFilters}
              className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold text-teal hover:underline cursor-pointer"
            >
              <RotateCcw className="size-3" />
              Limpiar todos los filtros
            </button>
          </div>
        )}
      </div>

      {tab === "cruce_nc" && result.cruzes.length ? <CruceBanner cruzes={result.cruzes} /> : null}

      {/* Banner Especial de Causación Masiva a ERPs en Pestaña 'Por Registrar' */}
      {tab === "pendiente" && result.totals.pendientesRecibidos > 0 && (
        <div className="mt-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 rounded-xl border border-teal/40 bg-teal-soft/40 p-4 shadow-2xs animate-in fade-in">
          <div className="flex items-center gap-3">
            <div className="flex size-9 items-center justify-center rounded-lg bg-teal text-white shrink-0 shadow-xs">
              <Download className="size-4" />
            </div>
            <div>
              <h4 className="text-xs font-bold text-ink flex items-center gap-1.5">
                <span>Causación Masiva en 1 Clic para tu ERP</span>
                <span className="rounded bg-teal/20 px-1.5 py-0.5 text-[10px] font-bold text-teal-deep">
                  {result.totals.pendientesRecibidos} facturas pendientes
                </span>
              </h4>
              <p className="text-[11px] text-ink-muted leading-tight mt-0.5">
                Descarga la plantilla con asientos de partida doble (gasto + IVA descontable vs. proveedores) para causar estas facturas en segundos:
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExportErp("siigo", "Siigo")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-sky-500 shrink-0" />
              <span>Siigo</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportErp("siigo_nube", "Siigo Nube")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-cyan-500 shrink-0" />
              <span>Siigo Nube</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportErp("world_office", "World Office")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span>World Office</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportErp("helisa", "Helisa")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-amber-500 shrink-0" />
              <span>Helisa</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportErp("alegra", "Alegra")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-teal-500 shrink-0" />
              <span>Alegra</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportErp("loggro", "Loggro")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-indigo-500 shrink-0" />
              <span>Loggro</span>
            </button>
            <button
              type="button"
              onClick={() => handleExportErp("siesa", "Siesa / CGUno")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition shadow-2xs cursor-pointer"
            >
              <span className="size-1.5 rounded-full bg-slate-500 shrink-0" />
              <span>Siesa</span>
            </button>
          </div>
        </div>
      )}

      {groups ? (
        <div className="mt-4 space-y-3">
          {groups.length === 0 ? (
            <Empty tab={tab} />
          ) : (
            groups.map((g) => (
              <details
                key={g.nit}
                open
                className="overflow-hidden rounded-xl border border-line bg-bg-elevated"
              >
                <summary className="flex cursor-pointer select-none items-center justify-between border-b border-line/60 bg-bg-subtle/50 px-4 py-3">
                  <div className="flex items-center gap-3">
                    <span className="font-medium">{g.nombre}</span>
                    <span className="font-mono text-xs text-ink-subtle">{g.nit}</span>
                  </div>
                  <div className="text-right text-sm">
                    <div className="tabular-nums font-medium">{formatMoney(g.total)}</div>
                    <div className="text-xs text-ink-subtle">{g.rows.length} docs</div>
                  </div>
                </summary>
                <DocTable
                  rows={g.rows}
                  selectedId={selectedId}
                  reviews={reviews}
                  onSelect={select}
                  onDirectDownloadPdf={(r) => void handleDirectDownloadPdf(r)}
                  onBatchDownloadPdfs={(rowsBatch) => void handleBatchDownloadPdfs(rowsBatch)}
                  downloadingIds={downloadingIds}
                  unlockedCufes={unlockedCufeSet}
                  onOpenDianUnlocker={(r) => {
                    setDianUnlockerRow(r);
                    setShowDianUnlockerModal(true);
                  }}
                  compact
                />
              </details>
            ))
          )}
        </div>
      ) : (
        <div className="mt-4 overflow-hidden rounded-2xl executive-panel">
          {filtered.length === 0 ? (
            <Empty tab={tab} />
          ) : (
            <DocTable
              rows={filtered}
              selectedId={selectedId}
              reviews={reviews}
              onSelect={select}
              onDirectDownloadPdf={(r) => void handleDirectDownloadPdf(r)}
              onBatchDownloadPdfs={(rowsBatch) => void handleBatchDownloadPdfs(rowsBatch)}
              downloadingIds={downloadingIds}
              unlockedCufes={unlockedCufeSet}
              onOpenDianUnlocker={(r) => {
                setDianUnlockerRow(r);
                setShowDianUnlockerModal(true);
              }}
              footer={formatMoneyExact(sumaDian)}
            />
          )}
        </div>
      )}

      {selected ? (
        <DetailDrawer
          row={selected}
          onClose={() => select(null)}
          onPrev={selectedIndex > 0 ? () => select(filtered[selectedIndex - 1].id) : undefined}
          onNext={selectedIndex < filtered.length - 1 ? () => select(filtered[selectedIndex + 1].id) : undefined}
          onDirectDownloadPdf={(r) => void handleDirectDownloadPdf(r)}
          isDownloadingPdf={downloadingIds.has(selected.id)}
          isPdfUnlocked={Boolean(selected.cufe && unlockedCufeSet.has(selected.cufe.toLowerCase()))}
          ublDetail={selected.cufe ? ublDetailByCufe[selected.cufe.toLowerCase()] : undefined}
          onOpenDianUnlocker={(r) => {
            setDianUnlockerRow(r);
            setShowDianUnlockerModal(true);
          }}
        />
      ) : null}

      {connectModalState ? (
        <DianDirectConnectModal
          row={connectModalState.row}
          result={result}
          initialTab={connectModalState.initialTab}
          savedCert={savedCert}
          savedImap={savedImap}
          diagnosticMessage={connectModalState.diagnosticMessage}
          watchDirName={watchDirName}
          rememberedDirName={rememberedDirHandle?.name}
          isBusy={Boolean(connectModalState.row && downloadingIds.has(connectModalState.row.id))}
          onClose={() => setConnectModalState(null)}
          onSaveCertAndDownload={async (cert, targetRow) => {
            await saveCompanyDianCert(cert);
            setSavedCert(cert);
            if (!targetRow) {
              flash(`Certificado Digital .p12 (${cert.subjectName || cert.fileName}) conectado para ${result.company.nombre}.`);
              return true;
            }
            return await handleDirectDownloadPdf(targetRow, { overrideCert: cert });
          }}
          onDeleteCert={async () => {
            await deleteCompanyDianCert(result.company.nit);
            setSavedCert(null);
            flash("Certificado .p12 desvinculado de esta empresa.");
          }}
          onSyncImapMailbox={handleSyncImapMailbox}
          onDownloadFiscalSupportPdf={(targetRow) => {
            const fname = downloadFiscalSupportPdf(targetRow, result);
            flash(`Descargado soporte fiscal vectorial "${fname}".`);
          }}
          onDropLockedFiles={(files, targetRow) => handleDropLockedFilesInline(files, targetRow)}
          onConnectWatchFolderAndOpenDian={handleConnectWatchFolderAndOpenDian}
          onOpenManualDianLookup={(r) => handleOpenManualDianLookup(r)}
        />
      ) : null}

      <Suspense fallback={null}>
        {showDianUnlockerModal && (
          <DianCufeUnlockerModal
            open={showDianUnlockerModal}
            onClose={() => setShowDianUnlockerModal(false)}
            result={result}
            initialRow={dianUnlockerRow ?? selected}
          />
        )}

        {showHistoryModal && (
          <HistoryModal
            open={showHistoryModal}
            onClose={() => setShowHistoryModal(false)}
            onSelectEntry={loadHistorySession}
          />
        )}
        {showTaxModal && (
          <TaxSummaryModal
            open={showTaxModal}
            onClose={() => setShowTaxModal(false)}
            result={result}
            movLines={mov}
          />
        )}
        {showReportModal && (
          <ExecutiveReportModal
            open={showReportModal}
            onClose={() => setShowReportModal(false)}
            result={result}
            dianName={dianName}
            movName={movName}
          />
        )}
        {showNominaModal && (
          <NominaAuditModal
            open={showNominaModal}
            onClose={() => setShowNominaModal(false)}
            result={result}
            movLines={mov}
          />
        )}
        {showActaModal && (
          <ActaConciliacionModal
            open={showActaModal}
            onClose={() => setShowActaModal(false)}
            result={result}
            dianName={dianName}
            movName={movName}
          />
        )}
      </Suspense>
    </div>
  );
}
