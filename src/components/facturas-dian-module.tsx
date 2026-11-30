import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import {
  Unlock,
  Download,
  Upload,
  Search,
  CheckCircle2,
  FolderOpen,
  FolderSync,
  Sparkles,
  Eye,
  FileText,
  Copy,
  Check,
  Loader2,
  RefreshCw,
  PackageCheck,
  ShieldCheck,
  Trash2,
  X,
  Zap,
  KeyRound,
} from "lucide-react";
import { parseDianSheet, readWorkbook } from "@/lib/parse-excel";
import { parseDianXmlOrZipFile } from "@/lib/parse-dian-xml";
import { buildDemoConciliacionData } from "@/lib/demo-data";
import { useConciliacion } from "@/lib/store";
import { formatDate, formatMoneyExact } from "@/lib/format";
import {
  EXTENSION_VERSION,
  getNitSinDv,
  buildCandidatePasswordsForDianPdf,
  unlockDianPdfBuffer,
  extractPdfsFromZipBuffer,
  downloadUnlockedPdf,
  downloadDianAutofillExtensionZip,
  downloadUnlockedPdfsBundleZip,
  requestDirectDianPdfViaBridge,
  openDianAssistedAutoUnlockWindow,
  base64ToUint8,
  formatInvoicePrefixAndNumber,
  type UnlockedDianPdfResult,
} from "@/lib/dian-pdf-unlocker";
import type { DianDoc } from "@/lib/types";
import { cn } from "@/lib/cn";

interface InvoiceVaultRow {
  id: string;
  numero: string;
  prefijo: string;
  folio: string;
  tipo: string;
  grupo: string;
  fecha: string;
  nitEmisor: string;
  nombreEmisor: string;
  nitReceptor: string;
  nombreReceptor: string;
  iva: number;
  total: number;
  cufe: string;
  estadoContable?: string;
}

type VaultFilterTab = "todas" | "recibidas" | "pendientes_libros" | "desbloqueadas" | "sin_descargar";

export function FacturasDianModule() {
  const globalResult = useConciliacion((s) => s.result);
  const globalDian = useConciliacion((s) => s.dian);
  const globalDianName = useConciliacion((s) => s.dianName);
  const flash = useConciliacion((s) => s.flash);

  // Permite subir solo el Reporte DIAN aquí mismo aunque no haya hecho conciliación contra ERP
  const [standaloneDocs, setStandaloneDocs] = useState<DianDoc[]>([]);
  const [standaloneFileName, setStandaloneFileName] = useState<string>("");
  const [isUploadingReport, setIsUploadingReport] = useState(false);

  // Estado del Puente Extensión v3.0.0
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [bridgeVersion, setBridgeVersion] = useState<string>("");

  // Carpeta vigilada (File System Access API)
  const [watchDirHandle, setWatchDirHandle] = useState<any | null>(null);
  const [watchDirName, setWatchDirName] = useState<string>("");
  const [deleteOriginalLocked, setDeleteOriginalLocked] = useState<boolean>(true);
  const deleteOriginalLockedRef = useRef(deleteOriginalLocked);
  const processedWatchFilesRef = useRef<Set<string>>(new Set());

  // Bóveda en memoria de PDFs ya desbloqueados (indexados por CUFE en minúscula o filename)
  const [unlockedVault, setUnlockedVault] = useState<Record<string, UnlockedDianPdfResult>>({});
  const [inFlightIds, setInFlightIds] = useState<Set<string>>(new Set());
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [customNitPassword, setCustomNitPassword] = useState<string>("");
  const [autoSaveEachPdf, setAutoSaveEachPdf] = useState<boolean>(true);

  // Tabla, filtros y selección
  const [filterTab, setFilterTab] = useState<VaultFilterTab>("todas");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Visor lateral de PDF desbloqueado
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [isDraggingPdf, setIsDraggingPdf] = useState(false);

  const reportInputRef = useRef<HTMLInputElement>(null);
  const pdfInputRef = useRef<HTMLInputElement>(null);
  const activeAssistedRowRef = useRef<InvoiceVaultRow | null>(null);

  useEffect(() => {
    deleteOriginalLockedRef.current = deleteOriginalLocked;
  }, [deleteOriginalLocked]);

  // Construir universo de facturas DIAN (desde conciliación activa o desde reporte DIAN subido aquí)
  const { rows, companyNit, companyNombre, sourceName } = useMemo(() => {
    if (standaloneDocs.length > 0) {
      // Inferir empresa principal por frecuencia de NIT en el reporte DIAN
      const nitFreq = new Map<string, { count: number; nombre: string }>();
      for (const d of standaloneDocs) {
        if (d.nitReceptor) {
          const k = getNitSinDv(d.nitReceptor);
          const prev = nitFreq.get(k) || { count: 0, nombre: d.nombreReceptor };
          nitFreq.set(k, { count: prev.count + 1, nombre: prev.nombre || d.nombreReceptor });
        }
        if (d.nitEmisor && /emitid/i.test(d.grupo || "")) {
          const k = getNitSinDv(d.nitEmisor);
          const prev = nitFreq.get(k) || { count: 0, nombre: d.nombreEmisor };
          nitFreq.set(k, { count: prev.count + 2, nombre: prev.nombre || d.nombreEmisor });
        }
      }
      const top = [...nitFreq.entries()].sort((a, b) => b[1].count - a[1].count)[0];
      const detectedNit = top ? top[0] : "";
      const detectedName = top ? top[1].nombre : "Empresa Reporte DIAN";

      const mapped: InvoiceVaultRow[] = standaloneDocs
        .filter((d) => Boolean(d.cufe) && !/application\s*response/i.test(d.tipo || ""))
        .map((d, idx) => {
          const numero = formatInvoicePrefixAndNumber(d.prefijo, d.folio);
          const isRecibido =
            /recibid/i.test(d.grupo || "") ||
            (detectedNit && getNitSinDv(d.nitReceptor) === detectedNit && getNitSinDv(d.nitEmisor) !== detectedNit);
          return {
            id: `sd_${idx}_${d.cufe.slice(0, 14)}`,
            numero,
            prefijo: d.prefijo,
            folio: d.folio,
            tipo: d.tipo || "Factura electrónica",
            grupo: isRecibido ? "Recibido" : d.grupo || "Emitido",
            fecha: d.fechaEmision || d.fechaRecepcion || "",
            nitEmisor: d.nitEmisor,
            nombreEmisor: d.nombreEmisor,
            nitReceptor: d.nitReceptor || detectedNit,
            nombreReceptor: d.nombreReceptor || detectedName,
            iva: d.iva || 0,
            total: d.total || 0,
            cufe: d.cufe.trim(),
          };
        });

      return {
        rows: mapped,
        companyNit: detectedNit,
        companyNombre: detectedName,
        sourceName: standaloneFileName || "Reporte DIAN",
      };
    }

    if (globalResult && globalResult.rows.length > 0) {
      const cNit = globalResult.company.nit;
      const cName = globalResult.company.nombre;
      const mapped: InvoiceVaultRow[] = globalResult.rows
        .filter((r) => Boolean(r.cufe) && r.estado !== "no_aplica" && r.estado !== "solo_siigo")
        .map((r) => {
          const isRecibido = r.grupo === "Recibido";
          return {
            id: r.id,
            numero: r.numero || formatInvoicePrefixAndNumber(r.prefijo, r.folio),
            prefijo: r.prefijo,
            folio: r.folio,
            tipo: r.tipo,
            grupo: r.grupo,
            fecha: r.fecha,
            nitEmisor: isRecibido ? r.nitContraparte : cNit,
            nombreEmisor: isRecibido ? r.nombreContraparte : cName,
            nitReceptor: isRecibido ? cNit : r.nitContraparte,
            nombreReceptor: isRecibido ? cName : r.nombreContraparte,
            iva: r.iva || 0,
            total: r.totalDian || 0,
            cufe: r.cufe.trim(),
            estadoContable: r.estado,
          };
        });

      return {
        rows: mapped,
        companyNit: cNit,
        companyNombre: cName,
        sourceName: globalDianName || globalResult.periodLabel || "Conciliación Activa",
      };
    }

    if (globalDian && globalDian.length > 0) {
      const mapped: InvoiceVaultRow[] = globalDian
        .filter((d) => Boolean(d.cufe) && !/application\s*response/i.test(d.tipo || ""))
        .map((d, idx) => ({
          id: `gd_${idx}_${d.cufe.slice(0, 14)}`,
          numero: formatInvoicePrefixAndNumber(d.prefijo, d.folio),
          prefijo: d.prefijo,
          folio: d.folio,
          tipo: d.tipo,
          grupo: d.grupo || "Recibido",
          fecha: d.fechaEmision || "",
          nitEmisor: d.nitEmisor,
          nombreEmisor: d.nombreEmisor,
          nitReceptor: d.nitReceptor,
          nombreReceptor: d.nombreReceptor,
          iva: d.iva || 0,
          total: d.total || 0,
          cufe: d.cufe.trim(),
        }));

      return {
        rows: mapped,
        companyNit: mapped[0]?.nitReceptor || "",
        companyNombre: mapped[0]?.nombreReceptor || "Empresa",
        sourceName: globalDianName || "Reporte DIAN",
      };
    }

    return { rows: [], companyNit: "", companyNombre: "", sourceName: "" };
  }, [standaloneDocs, standaloneFileName, globalResult, globalDian, globalDianName]);

  // Contraseñas candidatas de todo el reporte DIAN cargado
  const allCandidatePasswords = useMemo(() => {
    return buildCandidatePasswordsForDianPdf({
      companyNit,
      companyNombre,
      allRows: rows.map((r) => ({
        nitContraparte: r.nitEmisor || r.nitReceptor,
        nombreContraparte: r.nombreEmisor || r.nombreReceptor,
      })),
      customPassword: customNitPassword,
    });
  }, [companyNit, companyNombre, rows, customNitPassword]);

  const registerUnlockedItem = useCallback(
    async (
      item: UnlockedDianPdfResult,
      matchedCufe?: string,
      shouldDownloadToBrowser = true,
    ) => {
      const cleanCufe = (matchedCufe || "").trim().toLowerCase();
      // Intentar empatar por CUFE o por número de factura en el texto extraído
      let vaultKey = cleanCufe;
      if (!vaultKey && item.extractedText) {
        const foundByCufe = rows.find(
          (r) => r.cufe && item.extractedText.toLowerCase().includes(r.cufe.toLowerCase()),
        );
        if (foundByCufe) {
          vaultKey = foundByCufe.cufe.toLowerCase();
        } else {
          const foundByNum = rows.find(
            (r) =>
              r.folio &&
              r.folio.length >= 3 &&
              new RegExp(`\\b${r.folio.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(item.extractedText),
          );
          if (foundByNum) vaultKey = foundByNum.cufe.toLowerCase();
        }
      }
      if (!vaultKey && activeAssistedRowRef.current?.cufe) {
        vaultKey = activeAssistedRowRef.current.cufe.toLowerCase();
      }
      if (!vaultKey) {
        vaultKey = item.unlockedFileName.toLowerCase();
      }

      setUnlockedVault((prev) => ({ ...prev, [vaultKey]: item }));
      setPreviewKey(vaultKey);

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

      if (shouldDownloadToBrowser) {
        downloadUnlockedPdf(item, item.unlockedFileName);
      }
    },
    [rows, watchDirHandle],
  );

  // Escuchar al Puente Directo v3.0.0 (detección + recepción automática de PDFs desbloqueados en pestañas DIAN)
  useEffect(() => {
    if (typeof window === "undefined") return;

    function handleBridgeMsg(ev: MessageEvent) {
      if (ev.source !== window || !ev.data || ev.data.source !== "tributoapp-ext-bridge") return;
      if (ev.data.type === "EXT_BRIDGE_READY") {
        setBridgeConnected(true);
        setBridgeVersion(String(ev.data.version || EXTENSION_VERSION));
      } else if (ev.data.type === "DELIVER_UNLOCKED_PDF_TO_APP" && ev.data.base64) {
        void (async () => {
          try {
            const bytes = base64ToUint8(ev.data.base64);
            const cufeLower = String(ev.data.cufe || "").trim().toLowerCase();
            const matchedRow =
              rows.find((r) => r.cufe.toLowerCase() === cufeLower) || activeAssistedRowRef.current;
            const unlocked = await unlockDianPdfBuffer(
              bytes,
              ev.data.filename || `${matchedRow?.numero || "Factura"}_SIN_CLAVE.pdf`,
              allCandidatePasswords,
              {
                preferredDocNumero: matchedRow?.numero,
                allRows: rows.map((r) => ({
                  numero: r.numero,
                  prefijo: r.prefijo,
                  folio: r.folio,
                  cufe: r.cufe,
                  nitContraparte: r.nitEmisor,
                })),
                includeSinClaveSuffix: true,
              },
            );
            // La extensión ya descargó el archivo sin clave al disco; aquí lo registramos en vivo en la bóveda de la App
            await registerUnlockedItem(unlocked, matchedRow?.cufe || cufeLower, false);
            flash(
              `🔓 Factura ${unlocked.unlockedFileName} recibida y desbloqueada automáticamente en la App.`,
            );
          } catch {
            // continuar
          }
        })();
      }
    }

    window.addEventListener("message", handleBridgeMsg);
    window.postMessage({ source: "tributoapp-webapp", type: "PING_EXT_BRIDGE" }, "*");
    const t = window.setTimeout(() => {
      window.postMessage({ source: "tributoapp-webapp", type: "PING_EXT_BRIDGE" }, "*");
    }, 600);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("message", handleBridgeMsg);
    };
  }, [rows, allCandidatePasswords, flash, registerUnlockedItem]);

  // Vigilante continuo de carpeta Descargas (1 segundo) — funciona incluso SIN extensión instalada
  useEffect(() => {
    if (!watchDirHandle) return;
    let cancelled = false;

    const scanDir = async () => {
      if (cancelled || !watchDirHandle) return;
      try {
        for await (const [entryName, entryHandle] of (watchDirHandle as any).entries()) {
          if (cancelled) break;
          if (entryHandle.kind !== "file") continue;
          const lower = String(entryName).toLowerCase();
          if (lower.endsWith("_sin_clave.pdf") || processedWatchFilesRef.current.has(lower)) continue;
          if (!lower.endsWith(".pdf") && !lower.endsWith(".zip")) continue;

          const file: File = await entryHandle.getFile();
          const fileKey = `${file.name}__${file.size}__${file.lastModified}`;
          if (processedWatchFilesRef.current.has(fileKey)) continue;
          processedWatchFilesRef.current.add(fileKey);

          // Procesar descargas recientes (últimas 3 horas)
          if (Date.now() - file.lastModified > 3 * 60 * 60 * 1000) continue;

          const buffer = await file.arrayBuffer();
          const preferred = activeAssistedRowRef.current;
          const items: UnlockedDianPdfResult[] = [];

          if (lower.endsWith(".zip")) {
            const extracted = await extractPdfsFromZipBuffer(buffer);
            for (const entry of extracted) {
              const u = await unlockDianPdfBuffer(entry.pdfBytes, entry.fileName, allCandidatePasswords, {
                preferredDocNumero: preferred?.numero,
                allRows: rows.map((r) => ({
                  numero: r.numero,
                  prefijo: r.prefijo,
                  folio: r.folio,
                  cufe: r.cufe,
                  nitContraparte: r.nitEmisor,
                })),
                includeSinClaveSuffix: true,
              });
              items.push(u);
            }
          } else {
            const u = await unlockDianPdfBuffer(buffer, file.name, allCandidatePasswords, {
              preferredDocNumero: preferred?.numero,
              allRows: rows.map((r) => ({
                numero: r.numero,
                prefijo: r.prefijo,
                folio: r.folio,
                cufe: r.cufe,
                nitContraparte: r.nitEmisor,
              })),
              includeSinClaveSuffix: true,
            });
            items.push(u);
          }

          for (const item of items) {
            await registerUnlockedItem(item, preferred?.cufe, false);
            if (deleteOriginalLockedRef.current && typeof watchDirHandle.removeEntry === "function") {
              if (file.name.toLowerCase() !== item.unlockedFileName.toLowerCase()) {
                await watchDirHandle.removeEntry(file.name).catch(() => {});
              }
            }
          }

          if (items.length > 0) {
            flash(
              `🔓 Desbloqueado al instante: "${items[0].unlockedFileName}" guardado en "${watchDirName}" (original con clave eliminado).`,
            );
          }
        }
      } catch {
        // continuar vigilancia
      }
    };

    const iv = window.setInterval(scanDir, 1000);
    void scanDir();
    return () => {
      cancelled = true;
      window.clearInterval(iv);
    };
  }, [watchDirHandle, watchDirName, allCandidatePasswords, rows, flash, registerUnlockedItem]);

  // Crear Blob URL limpia para el visor PDF integrado
  const previewItem = previewKey ? unlockedVault[previewKey] || null : null;
  useEffect(() => {
    if (!previewItem) {
      setPreviewBlobUrl(null);
      return;
    }
    const blob = new Blob([previewItem.unlockedPdfBytes.buffer as ArrayBuffer], {
      type: "application/pdf",
    });
    const url = URL.createObjectURL(blob);
    setPreviewBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [previewItem]);

  // Subir Reporte DIAN directo en este módulo
  async function handleUploadDianReport(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setIsUploadingReport(true);
    try {
      const files = Array.from(fileList);
      const parsedDocs: DianDoc[] = [];
      for (const f of files) {
        if (/\.(xml|zip)$/i.test(f.name)) {
          const xmlDocs = await parseDianXmlOrZipFile(f);
          parsedDocs.push(...xmlDocs);
        } else {
          const wb = await readWorkbook(f);
          parsedDocs.push(...parseDianSheet(wb));
        }
      }
      if (parsedDocs.length === 0) {
        flash("⚠️ No se detectaron facturas con CUFE en el archivo seleccionado.");
        return;
      }
      setStandaloneDocs(parsedDocs);
      setStandaloneFileName(files.length === 1 ? files[0].name : `${files.length} archivos DIAN`);
      setSelectedIds(new Set());
      flash(`✅ Reporte DIAN cargado (${parsedDocs.length} documentos listos para descarga sin clave).`);
    } catch (e: any) {
      flash(`⚠️ ${e?.message || "No se pudo leer el reporte DIAN."}`);
    } finally {
      setIsUploadingReport(false);
      if (reportInputRef.current) reportInputRef.current.value = "";
    }
  }

  // Descargar + Desbloquear 1 factura directamente desde la tabla
  async function handleDownloadAndUnlockRow(row: InvoiceVaultRow, silentIfBatch = false): Promise<boolean> {
    const cufeKey = row.cufe.toLowerCase();
    if (unlockedVault[cufeKey]) {
      downloadUnlockedPdf(unlockedVault[cufeKey]);
      setPreviewKey(cufeKey);
      return true;
    }

    const nitRec = getNitSinDv(row.nitReceptor || companyNit);
    const nitEmi = getNitSinDv(row.nitEmisor);
    const cleanSupplier = (row.nombreEmisor || "")
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 22);
    const targetFileName = `${row.numero}${cleanSupplier ? `_${cleanSupplier}` : ""}_SIN_CLAVE.pdf`;

    setInFlightIds((prev) => new Set(prev).add(row.id));
    activeAssistedRowRef.current = row;

    try {
      // 1. Si el Puente Directo v3.0 está activo, intentar descarga directa en segundo plano con la sesión DIAN del usuario
      if (bridgeConnected) {
        const direct = await requestDirectDianPdfViaBridge({
          cufe: row.cufe,
          nitReceptor: nitRec,
          nitEmisor: nitEmi,
          docNumero: row.numero,
          filename: targetFileName,
        });

        if (direct.ok && direct.pdfBytes && direct.pdfBytes.byteLength > 50) {
          const rowPasswords = buildCandidatePasswordsForDianPdf({
            companyNit: row.nitReceptor || companyNit,
            rowNit: row.nitEmisor,
            allRows: rows.map((r) => ({ nitContraparte: r.nitEmisor })),
            customPassword: customNitPassword,
          });
          const unlocked = await unlockDianPdfBuffer(direct.pdfBytes, targetFileName, rowPasswords, {
            preferredDocNumero: row.numero,
            includeSinClaveSuffix: true,
          });
          unlocked.unlockedFileName = targetFileName;
          await registerUnlockedItem(unlocked, row.cufe, autoSaveEachPdf && !silentIfBatch);
          if (!silentIfBatch) {
            flash(`🔓 ¡Descarga directa exitosa! ${targetFileName} guardada YA SIN CONTRASEÑA.`);
          }
          return true;
        }
      }

      // 2. Si requiere sesión pública (Cloudflare Turnstile) o no tiene el puente aún:
      // Copiamos NIT sin DV al portapapeles y abrimos la ventana lateral asistida con autounlock=1
      if (!silentIfBatch) {
        try {
          await navigator.clipboard.writeText(nitRec || nitEmi || row.cufe);
        } catch {}
        openDianAssistedAutoUnlockWindow({
          cufe: row.cufe,
          nitReceptor: nitRec,
          nitEmisor: nitEmi,
          docNumero: row.numero,
        });
        flash(
          watchDirHandle || bridgeConnected
            ? `⚡ Ventana DIAN abierta con CUFE listo y NIT (${nitRec || nitEmi}) copiado: apenas descargues el PDF se desbloqueará solo enseguida.`
            : `⚡ Ventana DIAN abierta con CUFE listo y NIT (${nitRec || nitEmi}) copiado. Conecta tu carpeta Descargas o suelta el PDF aquí para quitarle la clave al instante.`,
        );
      }
      return false;
    } finally {
      setInFlightIds((prev) => {
        const next = new Set(prev);
        next.delete(row.id);
        return next;
      });
    }
  }

  // Descarga en lote de las seleccionadas (con Puente + Token DIAN activo)
  async function handleBatchDownloadSelected() {
    const selectedList = filteredRows.filter((r) => selectedIds.has(r.id));
    if (selectedList.length === 0) return;

    if (!bridgeConnected) {
      flash(
        "💡 Instala y activa primero el Puente Directo Chrome/Edge v3.0 (botón arriba) + tu enlace de Token Acceso DIAN para descargar lotes en 1 clic.",
      );
      return;
    }

    setBatchProgress({ done: 0, total: selectedList.length });
    let successCount = 0;

    for (let i = 0; i < selectedList.length; i++) {
      const ok = await handleDownloadAndUnlockRow(selectedList[i], true);
      if (ok) successCount++;
      setBatchProgress({ done: i + 1, total: selectedList.length });
      if (!ok && i === 0) {
        // Si la primera requiere abrir sesión interactiva DIAN, abrimos la ventana para que inicie su Token DIAN
        setBatchProgress(null);
        openDianAssistedAutoUnlockWindow({
          cufe: selectedList[0].cufe,
          nitReceptor: getNitSinDv(selectedList[0].nitReceptor || companyNit),
          nitEmisor: getNitSinDv(selectedList[0].nitEmisor),
          docNumero: selectedList[0].numero,
        });
        flash(
          "🔑 Abre primero tu enlace 'Token Acceso DIAN' del correo en este navegador para habilitar la descarga masiva silenciosa sin CAPTCHA, o descárgalas con la ventana asistida.",
        );
        return;
      }
    }

    setBatchProgress(null);
    if (successCount > 0) {
      flash(
        `🎉 ${successCount} facturas descargadas desde la DIAN y desbloqueadas en la bóveda. Haz clic en "Descargar Todo (.ZIP)" para bajarlas juntas.`,
      );
    }
  }

  // Procesar PDFs / ZIPs arrastrados manualmente para desbloqueo masivo instantáneo
  async function handleDropLockedFiles(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;
    let count = 0;

    for (const file of files) {
      const lower = file.name.toLowerCase();
      const buf = await file.arrayBuffer();
      if (lower.endsWith(".zip")) {
        const extracted = await extractPdfsFromZipBuffer(buf);
        for (const entry of extracted) {
          const unlocked = await unlockDianPdfBuffer(entry.pdfBytes, entry.fileName, allCandidatePasswords, {
            allRows: rows.map((r) => ({
              numero: r.numero,
              prefijo: r.prefijo,
              folio: r.folio,
              cufe: r.cufe,
              nitContraparte: r.nitEmisor,
            })),
            includeSinClaveSuffix: true,
          });
          await registerUnlockedItem(unlocked, undefined, autoSaveEachPdf);
          count++;
        }
      } else if (lower.endsWith(".pdf") || file.type.includes("pdf")) {
        const unlocked = await unlockDianPdfBuffer(buf, file.name, allCandidatePasswords, {
          preferredDocNumero: files.length === 1 ? activeAssistedRowRef.current?.numero : undefined,
          allRows: rows.map((r) => ({
            numero: r.numero,
            prefijo: r.prefijo,
            folio: r.folio,
            cufe: r.cufe,
            nitContraparte: r.nitEmisor,
          })),
          includeSinClaveSuffix: true,
        });
        await registerUnlockedItem(unlocked, undefined, autoSaveEachPdf);
        count++;
      }
    }

    if (count > 0) {
      flash(`🔓 ${count} ${count === 1 ? "PDF desbloqueado" : "PDFs desbloqueados"} sin contraseña y con texto seleccionable.`);
    }
  }

  async function handleConnectWatchFolder() {
    const win = window as any;
    if (typeof win.showDirectoryPicker !== "function") {
      flash("Usa Google Chrome o Microsoft Edge para conectar tu carpeta Descargas directamente.");
      return;
    }
    try {
      const handle = await win.showDirectoryPicker({ mode: "readwrite" });
      processedWatchFilesRef.current.clear();
      setWatchDirHandle(handle);
      setWatchDirName(handle.name || "Descargas");
      flash(
        `📂 Carpeta "${handle.name}" vigilada en vivo: cada PDF con clave de la DIAN se convertirá en _SIN_CLAVE.pdf y se borrará el bloqueado.`,
      );
    } catch {
      // cancelado por el usuario
    }
  }

  const unlockedList = useMemo(() => Object.values(unlockedVault), [unlockedVault]);

  const counts = useMemo(() => {
    const recibidas = rows.filter((r) => r.grupo === "Recibido").length;
    const pendientesLibros = rows.filter(
      (r) => r.estadoContable === "pendiente" || r.estadoContable === "posible_typo",
    ).length;
    const desbloqueadas = rows.filter((r) => Boolean(unlockedVault[r.cufe.toLowerCase()])).length;
    return {
      todas: rows.length,
      recibidas,
      pendientes_libros: pendientesLibros,
      desbloqueadas,
      sin_descargar: Math.max(0, rows.length - desbloqueadas),
    };
  }, [rows, unlockedVault]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return rows.filter((r) => {
      const isUnlocked = Boolean(unlockedVault[r.cufe.toLowerCase()]);
      if (filterTab === "recibidas" && r.grupo !== "Recibido") return false;
      if (
        filterTab === "pendientes_libros" &&
        r.estadoContable !== "pendiente" &&
        r.estadoContable !== "posible_typo"
      ) {
        return false;
      }
      if (filterTab === "desbloqueadas" && !isUnlocked) return false;
      if (filterTab === "sin_descargar" && isUnlocked) return false;

      if (!q) return true;
      return (
        r.numero.toLowerCase().includes(q) ||
        r.nombreEmisor.toLowerCase().includes(q) ||
        r.nitEmisor.includes(q) ||
        r.cufe.toLowerCase().includes(q)
      );
    });
  }, [rows, unlockedVault, filterTab, searchQuery]);

  const copyQuick = async (text: string, id: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      flash(`${label} copiado`);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
    } catch {}
  };

  return (
    <div className="mx-auto w-full max-w-[1600px] px-3 sm:px-6 lg:px-8 pb-20 space-y-5">
      {/* Cabecera Ejecutiva del Módulo */}
      <div className="rounded-2xl border border-teal/35 bg-linear-to-br from-bg-surface via-bg-surface to-teal-soft/25 p-4 sm:p-6 shadow-xs">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-teal px-3 py-0.5 text-[11px] font-extrabold uppercase tracking-wider text-white shadow-2xs">
                <Unlock className="size-3" />
                Bóveda & Descarga Directa DIAN
              </span>
              {bridgeConnected ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-ok-bg border border-ok/30 px-2.5 py-0.5 text-[11px] font-bold text-ok">
                  <span className="size-2 rounded-full bg-ok animate-pulse" />
                  Puente Directo v{bridgeVersion} Activo
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-bg-subtle border border-line px-2.5 py-0.5 text-[11px] font-semibold text-ink-muted">
                  Modo Ventana Asistida / Vigilante de Carpeta
                </span>
              )}
              {watchDirHandle && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-teal-soft border border-teal/30 px-2.5 py-0.5 text-[11px] font-bold text-teal-deep dark:text-teal">
                  <FolderOpen className="size-3" />
                  Vigilando: "{watchDirName}"
                </span>
              )}
            </div>

            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
              Descarga Facturas del Reporte DIAN y Quita la Contraseña al Instante
            </h1>
            <p className="text-xs sm:text-sm text-ink-muted max-w-3xl leading-relaxed">
              Usa tu reporte Excel DIAN para descargar los PDFs directamente y eliminar su clave NIT en milisegundos, conservando el <strong className="text-ink">100% del texto original seleccionable (`Ctrl+C`)</strong>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleConnectWatchFolder}
              className={cn(
                "inline-flex h-10 items-center gap-2 rounded-xl px-3.5 text-xs font-bold transition cursor-pointer shadow-2xs",
                watchDirHandle
                  ? "border border-teal bg-teal-soft/40 text-teal-deep dark:text-teal hover:bg-teal hover:text-white"
                  : "bg-teal text-white hover:bg-teal-deep",
              )}
              title="Conecta tu carpeta Descargas: cada PDF con clave que bajes de la DIAN se desbloqueará solo y se borrará el bloqueado"
            >
              {watchDirHandle ? <FolderSync className="size-4" /> : <FolderOpen className="size-4" />}
              <span>{watchDirHandle ? `Carpeta: ${watchDirName}` : "1. Conectar Carpeta Descargas"}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                downloadDianAutofillExtensionZip();
                flash(`Extensión Puente Directo v${EXTENSION_VERSION} descargada (.ZIP). Cárgala en chrome://extensions`);
              }}
              className="inline-flex h-10 items-center gap-2 rounded-xl border border-line bg-bg-elevated px-3.5 text-xs font-bold text-ink hover:border-teal hover:text-teal transition cursor-pointer shadow-2xs"
              title="Instala o actualiza el Puente Chrome/Edge v3.0 para descarga en 1 clic sin salir de la App cuando tengas abierto tu Token DIAN"
            >
              <Zap className="size-4 text-teal" />
              <span>{bridgeConnected ? `Actualizar Puente v${EXTENSION_VERSION}` : `Instalar Puente 1-Clic v${EXTENSION_VERSION}`}</span>
            </button>

            {unlockedList.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const safeComp = (companyNombre || "DIAN").replace(/[^A-Za-z0-9]+/g, "_").slice(0, 20);
                  downloadUnlockedPdfsBundleZip(unlockedList, `Facturas_Sin_Clave_${safeComp}.zip`);
                  flash(`📦 Descargando paquete .ZIP con ${unlockedList.length} facturas libres de contraseña.`);
                }}
                className="inline-flex h-10 items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 px-4 text-xs font-extrabold text-white transition cursor-pointer shadow-sm"
              >
                <PackageCheck className="size-4" />
                <span>Descargar Todo en .ZIP ({unlockedList.length})</span>
              </button>
            )}
          </div>
        </div>

        {/* Barra de estado / carga rápida de otro Reporte DIAN + Desbloqueo Drag & Drop */}
        <div className="mt-4 grid grid-cols-1 lg:grid-cols-12 gap-3 pt-4 border-t border-line/70">
          {/* Fuente de Reporte DIAN */}
          <div className="lg:col-span-7 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-bg-elevated px-3.5 py-2.5">
            <div className="min-w-0">
              {rows.length > 0 ? (
                <>
                  <div className="flex items-center gap-2 text-xs font-bold text-ink">
                    <CheckCircle2 className="size-4 text-ok shrink-0" />
                    <span className="truncate">{companyNombre || "Empresa"}</span>
                    {companyNit && (
                      <span className="rounded bg-teal-soft px-2 py-0.5 font-mono text-[11px] font-bold text-teal-deep dark:text-teal">
                        NIT sin DV: {getNitSinDv(companyNit)}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-ink-muted mt-0.5 truncate">
                    Fuente activa: <strong className="text-ink">{sourceName}</strong> · {rows.length} documentos con CUFE ·{" "}
                    <strong className="text-ok">{unlockedList.length} desbloqueados</strong>
                  </p>
                </>
              ) : (
                <div>
                  <div className="text-xs font-bold text-ink">Sube tu Reporte Oficial DIAN (.xlsx, .csv, .zip)</div>
                  <p className="text-[11px] text-ink-muted">
                    No necesitas subir libro contable: carga solo el Excel de la DIAN para listar y descargar todas sus facturas sin clave.
                  </p>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={isUploadingReport}
                onClick={() => reportInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal px-3 text-xs font-bold text-white hover:bg-teal-deep transition cursor-pointer"
              >
                {isUploadingReport ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                <span>{rows.length > 0 ? "Cambiar Reporte DIAN" : "Subir Reporte DIAN"}</span>
              </button>
              {rows.length === 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const demo = buildDemoConciliacionData();
                    setStandaloneDocs(demo.dian);
                    setStandaloneFileName(demo.dianName);
                  }}
                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-line bg-bg-surface px-2.5 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                >
                  <Sparkles className="size-3.5 text-teal" />
                  <span>Demo</span>
                </button>
              )}
              {standaloneDocs.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setStandaloneDocs([]);
                    setStandaloneFileName("");
                  }}
                  className="inline-flex h-8 items-center rounded-lg border border-line px-2 text-xs text-ink-muted hover:text-danger transition cursor-pointer"
                  title="Quitar reporte individual y volver a la conciliación activa"
                >
                  <Trash2 className="size-3.5" />
                </button>
              )}
              <input
                ref={reportInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,.xml,.zip"
                className="hidden"
                onChange={(e) => void handleUploadDianReport(e.target.files)}
              />
            </div>
          </div>

          {/* Dropzone rápida para soltar PDFs/ZIPs encriptados */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingPdf(true);
            }}
            onDragLeave={() => setIsDraggingPdf(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingPdf(false);
              if (e.dataTransfer.files?.length) {
                void handleDropLockedFiles(e.dataTransfer.files);
              }
            }}
            onClick={() => pdfInputRef.current?.click()}
            className={cn(
              "lg:col-span-5 flex items-center justify-between gap-3 rounded-xl border border-dashed px-3.5 py-2.5 cursor-pointer transition",
              isDraggingPdf
                ? "border-teal bg-teal-soft/30"
                : "border-teal/50 bg-bg-elevated hover:border-teal hover:bg-teal-soft/15",
            )}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-teal-soft text-teal">
                <Unlock className="size-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-ink truncate">
                  ¿Ya descargaste PDFs o ZIPs con clave? Suéltalos aquí
                </div>
                <div className="text-[11px] text-ink-muted truncate">
                  Desbloquea 1 o 100 facturas de golpe usando los NITs del reporte
                </div>
              </div>
            </div>
            <span className="shrink-0 rounded-md bg-bg-subtle px-2 py-1 text-[10px] font-bold uppercase text-ink-muted border border-line">
              PDF · ZIP
            </span>
            <input
              ref={pdfInputRef}
              type="file"
              multiple
              accept=".pdf,.zip"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) void handleDropLockedFiles(e.target.files);
                e.target.value = "";
              }}
            />
          </div>
        </div>

        {/* Opciones rápidas de contraseña adicional y borrado automático */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-xs text-ink-muted">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={deleteOriginalLocked}
                onChange={(e) => setDeleteOriginalLocked(e.target.checked)}
                className="size-3.5 rounded accent-teal cursor-pointer"
              />
              <span>Eliminar PDF original con clave en carpeta vigilada</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoSaveEachPdf}
                onChange={(e) => setAutoSaveEachPdf(e.target.checked)}
                className="size-3.5 rounded accent-teal cursor-pointer"
              />
              <span>Guardar `_SIN_CLAVE.pdf` automáticamente al desbloquear</span>
            </label>
          </div>

          <div className="flex items-center gap-1.5">
            <KeyRound className="size-3.5 text-ink-subtle" />
            <span>NIT / Clave adicional (opcional):</span>
            <input
              type="text"
              value={customNitPassword}
              onChange={(e) => setCustomNitPassword(e.target.value)}
              placeholder="Ej. 901260460"
              className="h-7 w-32 rounded-lg border border-line bg-bg-elevated px-2 font-mono text-xs text-ink outline-none focus:border-teal"
            />
          </div>
        </div>
      </div>

      {/* Estado vacío si aún no hay Reporte DIAN */}
      {rows.length === 0 ? (
        <div className="rounded-2xl border border-line bg-bg-surface p-10 text-center space-y-4 shadow-2xs">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-teal-soft text-teal">
            <FileText className="size-7" />
          </div>
          <div className="max-w-lg mx-auto space-y-1.5">
            <h2 className="font-display text-lg font-extrabold text-ink">
              Carga tu Reporte Excel de la DIAN para empezar
            </h2>
            <p className="text-xs sm:text-sm text-ink-muted leading-relaxed">
              Verás todas las facturas recibidas y emitidas con su CUFE y NIT sin DV listos para descargar el PDF oficial y quitarle la contraseña enseguida.
            </p>
          </div>
          <div className="flex justify-center gap-2.5">
            <button
              type="button"
              onClick={() => reportInputRef.current?.click()}
              className="inline-flex h-10 items-center gap-2 rounded-xl bg-teal px-5 text-xs font-extrabold text-white hover:bg-teal-deep transition cursor-pointer shadow-sm"
            >
              <Upload className="size-4" />
              <span>Seleccionar Reporte DIAN (.xlsx / .csv)</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Tabla de Facturas del Reporte DIAN */}
          <div className={cn("space-y-3", previewItem ? "xl:col-span-7" : "xl:col-span-12")}>
            {/* Filtros y Barra de Lote */}
            <div className="flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex flex-nowrap sm:flex-wrap overflow-x-auto gap-1 rounded-xl border border-line bg-bg-elevated p-1 text-xs">
                {(
                  [
                    { id: "todas", label: "Todas", count: counts.todas },
                    { id: "recibidas", label: "Compras Recibidas", count: counts.recibidas },
                    ...(globalResult
                      ? [{ id: "pendientes_libros" as VaultFilterTab, label: "Por Causar en ERP", count: counts.pendientes_libros }]
                      : []),
                    { id: "sin_descargar", label: "Pendientes PDF", count: counts.sin_descargar },
                    { id: "desbloqueadas", label: "🔓 Desbloqueadas", count: counts.desbloqueadas },
                  ] as Array<{ id: VaultFilterTab; label: string; count: number }>
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setFilterTab(t.id)}
                    className={cn(
                      "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-2.5 font-semibold transition cursor-pointer",
                      filterTab === t.id
                        ? "bg-teal text-white shadow-2xs"
                        : "text-ink-muted hover:text-ink",
                    )}
                  >
                    <span>{t.label}</span>
                    <span
                      className={cn(
                        "rounded-full px-1.5 text-[10px] font-mono tabular-nums",
                        filterTab === t.id ? "bg-white/20 text-white" : "bg-bg-subtle text-ink-subtle",
                      )}
                    >
                      {t.count}
                    </span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
                <div className="relative min-w-52 max-w-xs flex-1">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-ink-subtle" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar factura, proveedor, NIT o CUFE..."
                    className="h-9 w-full rounded-xl border border-line bg-bg-elevated pl-8 pr-3 text-xs outline-none focus:border-teal"
                  />
                </div>

                {selectedIds.size > 0 && (
                  <button
                    type="button"
                    disabled={batchProgress !== null}
                    onClick={() => void handleBatchDownloadSelected()}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-teal px-3.5 text-xs font-extrabold text-white hover:bg-teal-deep transition cursor-pointer shadow-xs"
                  >
                    {batchProgress ? (
                      <>
                        <Loader2 className="size-3.5 animate-spin" />
                        <span>
                          Descargando {batchProgress.done}/{batchProgress.total}...
                        </span>
                      </>
                    ) : (
                      <>
                        <Download className="size-3.5" />
                        <span>Descargar Lote Sin Clave ({selectedIds.size})</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Tabla principal */}
            <div className="overflow-x-auto rounded-2xl border border-line bg-bg-elevated shadow-2xs">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead className="border-b border-line bg-bg-surface text-[11px] uppercase tracking-wider text-ink-subtle">
                  <tr>
                    <th className="w-9 px-3 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={
                          filteredRows.length > 0 &&
                          filteredRows.slice(0, 100).every((r) => selectedIds.has(r.id))
                        }
                        onChange={(e) => {
                          const next = new Set(selectedIds);
                          filteredRows.slice(0, 100).forEach((r) => {
                            if (e.target.checked) next.add(r.id);
                            else next.delete(r.id);
                          });
                          setSelectedIds(next);
                        }}
                        className="size-3.5 rounded accent-teal cursor-pointer"
                      />
                    </th>
                    <th className="px-3 py-2.5 font-bold">Factura</th>
                    <th className="px-3 py-2.5 font-bold">Emisor / Proveedor</th>
                    <th className="px-3 py-2.5 font-bold">Fecha</th>
                    <th className="px-3 py-2.5 text-right font-bold">Total DIAN</th>
                    <th className="px-3 py-2.5 font-bold">Estado PDF</th>
                    <th className="px-3 py-2.5 text-right font-bold">Acción Directa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredRows.slice(0, 150).map((row) => {
                    const cufeLower = row.cufe.toLowerCase();
                    const unlocked = unlockedVault[cufeLower];
                    const isLoading = inFlightIds.has(row.id);
                    const nitRecSinDv = getNitSinDv(row.nitReceptor || companyNit);

                    return (
                      <tr
                        key={row.id}
                        className={cn(
                          "transition-colors hover:bg-bg-subtle/40",
                          unlocked && "bg-ok-bg/25",
                        )}
                      >
                        <td className="px-3 py-2.5 text-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(row.id)}
                            onChange={(e) => {
                              const next = new Set(selectedIds);
                              if (e.target.checked) next.add(row.id);
                              else next.delete(row.id);
                              setSelectedIds(next);
                            }}
                            className="size-3.5 rounded accent-teal cursor-pointer"
                          />
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <div className="font-mono font-bold text-ink text-xs">{row.numero}</div>
                          <div className="flex items-center gap-1 text-[10px] text-ink-subtle mt-0.5">
                            <span>{row.grupo}</span>
                            <span>·</span>
                            <button
                              type="button"
                              onClick={() => void copyQuick(row.cufe, `cufe_${row.id}`, "CUFE")}
                              className="inline-flex items-center gap-0.5 font-mono text-teal hover:underline cursor-pointer"
                              title={`Copiar CUFE: ${row.cufe}`}
                            >
                              {copiedId === `cufe_${row.id}` ? (
                                <>
                                  <Check className="size-2.5" /> CUFE copiado
                                </>
                              ) : (
                                <>
                                  <Copy className="size-2.5" /> {row.cufe.slice(0, 10)}…
                                </>
                              )}
                            </button>
                          </div>
                        </td>

                        <td className="px-3 py-2.5 max-w-[240px]">
                          <div className="font-semibold text-ink truncate" title={row.nombreEmisor}>
                            {row.nombreEmisor || "—"}
                          </div>
                          <div className="font-mono text-[10.5px] text-ink-muted">
                            NIT Emisor: {getNitSinDv(row.nitEmisor)} · Clave Receptor: {nitRecSinDv}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap font-mono text-ink-muted">
                          {formatDate(row.fecha)}
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap text-right font-mono font-bold text-ink tabular-nums">
                          {formatMoneyExact(row.total)}
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {unlocked ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-ok-bg border border-ok/30 px-2.5 py-0.5 text-[10.5px] font-bold text-ok">
                              <ShieldCheck className="size-3" />
                              Sin Clave Listo
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-bg-subtle border border-line px-2 py-0.5 text-[10.5px] font-medium text-ink-muted">
                              Con clave DIAN
                            </span>
                          )}
                        </td>

                        <td className="px-3 py-2.5 whitespace-nowrap text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {unlocked ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() => setPreviewKey(cufeLower)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg border border-teal/40 bg-teal-soft/40 px-2.5 text-[11px] font-bold text-teal-deep dark:text-teal hover:bg-teal hover:text-white transition cursor-pointer"
                                >
                                  <Eye className="size-3.5" />
                                  <span>Ver PDF</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => downloadUnlockedPdf(unlocked)}
                                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-ok px-2.5 text-[11px] font-bold text-white hover:opacity-90 transition cursor-pointer"
                                >
                                  <Download className="size-3.5" />
                                  <span>Bajar Sin Clave</span>
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                disabled={isLoading}
                                onClick={() => void handleDownloadAndUnlockRow(row)}
                                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-teal px-3 text-[11px] font-extrabold text-white hover:bg-teal-deep transition cursor-pointer shadow-2xs disabled:opacity-50"
                                title={
                                  bridgeConnected
                                    ? "Descarga directa desde DIAN y elimina la contraseña al instante"
                                    : "Abre consulta directa DIAN con CUFE+NIT listos y desbloquea el PDF enseguida"
                                }
                              >
                                {isLoading ? (
                                  <>
                                    <Loader2 className="size-3.5 animate-spin" />
                                    <span>Desbloqueando...</span>
                                  </>
                                ) : (
                                  <>
                                    <Unlock className="size-3.5" />
                                    <span>Descargar Sin Clave</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {filteredRows.length > 150 && (
                <div className="border-t border-line bg-bg-surface px-4 py-2 text-center text-[11px] text-ink-muted">
                  Mostrando las primeras 150 de {filteredRows.length} facturas. Usa el buscador para filtrar por proveedor o número.
                </div>
              )}
            </div>
          </div>

          {/* Visor Lateral Integrado del PDF Desbloqueado */}
          {previewItem && (
            <div className="xl:col-span-5 rounded-2xl border border-teal/40 bg-bg-surface shadow-lg overflow-hidden sticky top-20">
              <div className="flex items-center justify-between gap-2 border-b border-line bg-teal-soft/30 px-4 py-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <ShieldCheck className="size-4 text-ok shrink-0" />
                    <span className="font-mono text-xs font-extrabold text-ink truncate">
                      {previewItem.unlockedFileName}
                    </span>
                  </div>
                  <p className="text-[11px] text-ink-muted mt-0.5">
                    {previewItem.wasEncrypted
                      ? `Contraseña eliminada (${previewItem.matchedPassword || "NIT"}) · ${previewItem.pageCount} pág. · Texto 100% copiable`
                      : `PDF libre de contraseña · ${previewItem.pageCount} pág.`}
                  </p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => downloadUnlockedPdf(previewItem)}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-teal px-2.5 text-xs font-bold text-white hover:bg-teal-deep transition cursor-pointer"
                  >
                    <Download className="size-3.5" />
                    <span>Guardar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewKey(null)}
                    className="rounded-lg p-1.5 text-ink-subtle hover:bg-bg-subtle hover:text-ink cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </div>

              {previewBlobUrl && (
                <iframe
                  src={previewBlobUrl}
                  title={previewItem.unlockedFileName}
                  className="w-full h-[540px] border-0 bg-white"
                />
              )}

              {previewItem.extractedText && (
                <div className="border-t border-line p-3 bg-bg-elevated flex items-center justify-between gap-2 text-xs">
                  <span className="text-ink-muted truncate">
                    Texto vectorial intacto listo para copiar (`Ctrl+C`)
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void copyQuick(previewItem.extractedText, "preview_txt", "Texto completo de la factura")
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg-surface px-2.5 py-1 font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer shrink-0"
                  >
                    <Copy className="size-3.5" />
                    <span>Copiar texto factura</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Guía rápida de 2 modos para máxima productividad */}
      <div className="rounded-2xl border border-line bg-bg-surface/70 p-4 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
        <div className="flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-teal-soft text-teal font-bold">
            <Zap className="size-4" />
          </div>
          <div>
            <div className="font-bold text-ink">
              Modo 1-Clic Masivo (Con Token Acceso DIAN + Puente v{EXTENSION_VERSION})
            </div>
            <p className="text-ink-muted mt-0.5 leading-relaxed">
              Abre primero en este navegador el enlace de <strong className="text-ink">Token Acceso DIAN</strong> que llega a tu correo e instala el Puente v{EXTENSION_VERSION}. Al seleccionar facturas y pulsar <strong className="text-ink">Descargar Lote Sin Clave</strong>, la App obtiene los PDFs en segundo plano y les quita la clave NIT sin abrir pestañas.
            </p>
          </div>
        </div>

        <div className="flex items-start gap-3">
          <div className="flex size-8 shrink-0 items-center justify-center rounded-xl bg-teal-soft text-teal font-bold">
            <RefreshCw className="size-4" />
          </div>
          <div>
            <div className="font-bold text-ink">
              Modo Vigilante en Vivo (Sin Token de Correo · Cualquier Empresa)
            </div>
            <p className="text-ink-muted mt-0.5 leading-relaxed">
              Haz clic en <strong className="text-ink">Conectar Carpeta Descargas</strong> y luego en <strong className="text-ink">Descargar Sin Clave</strong> sobre cualquier factura: se abre la consulta DIAN con el CUFE y NIT sin DV ya listos, y en cuanto baje el PDF se desbloquea solo, elimina el archivo con clave y aparece aquí listo para ver.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
