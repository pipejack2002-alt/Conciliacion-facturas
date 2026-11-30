import { useRef, useState } from "react";
import {
  X,
  KeyRound,
  Download,
  FileCheck2,
  FolderSync,
  Upload,
  ExternalLink,
  Loader2,
  ShieldAlert,
  CheckCircle2,
  Copy,
  Unlock,
} from "lucide-react";
import type { ConciliacionResult, ConciliacionRow } from "@/lib/types";
import { formatMoneyExact } from "@/lib/format";
import { getNitSinDv } from "@/lib/dian-pdf-unlocker";
import { extractDianAuthUrlFromInput } from "@/lib/dian-token-server";
import { cn } from "@/lib/cn";

interface DianDirectConnectModalProps {
  row: ConciliacionRow;
  result: ConciliacionResult;
  initialTokenUrl: string;
  diagnosticMessage?: string | null;
  gatedByCloudflare?: boolean;
  watchDirName?: string;
  rememberedDirName?: string;
  isBusy?: boolean;
  onClose: () => void;
  onSaveAndDownloadWithToken: (cleanTokenUrl: string, row: ConciliacionRow) => Promise<boolean>;
  onDownloadFiscalSupportPdf: (row: ConciliacionRow) => void;
  onDropLockedFiles: (files: FileList, preferredRow: ConciliacionRow) => Promise<void>;
  onConnectWatchFolderAndOpenDian: (row: ConciliacionRow) => Promise<void>;
  onOpenManualDianLookup: (row: ConciliacionRow) => void;
}

export function DianDirectConnectModal({
  row,
  result,
  initialTokenUrl,
  diagnosticMessage,
  gatedByCloudflare,
  watchDirName,
  rememberedDirName,
  isBusy,
  onClose,
  onSaveAndDownloadWithToken,
  onDownloadFiscalSupportPdf,
  onDropLockedFiles,
  onConnectWatchFolderAndOpenDian,
  onOpenManualDianLookup,
}: DianDirectConnectModalProps) {
  const [tokenDraft, setTokenDraft] = useState(initialTokenUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<"rec" | "emi" | null>(null);
  const [unlockingFiles, setUnlockingFiles] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [showTokenSection, setShowTokenSection] = useState(Boolean(initialTokenUrl || diagnosticMessage));
  const fileInputRef = useRef<HTMLInputElement>(null);

  const nitReceptor = getNitSinDv(result.company.nit);
  const nitEmisor = getNitSinDv(row.nitContraparte);

  const copyNit = (val: string, which: "rec" | "emi") => {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    setCopiedKey(which);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleTokenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    const extracted = extractDianAuthUrlFromInput(tokenDraft);
    if (!extracted || !extracted.toLowerCase().includes("dian.gov.co")) {
      setLocalError(
        "Pega el enlace oficial que empieza por https://catalogo-vpfe.dian.gov.co/User/AuthToken?...",
      );
      return;
    }
    if (/\/user\/searchdocument|\/document\/showdocument/i.test(extracted)) {
      setLocalError(
        "Pegaste el enlace del buscador público (SearchDocument), el cual está protegido por Cloudflare Turnstile. Aquí solo funciona el enlace User/AuthToken?pk=... enviado a tu correo electrónico.",
      );
      return;
    }
    const ok = await onSaveAndDownloadWithToken(extracted, row);
    if (ok) {
      onClose();
    }
  };

  const handleFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUnlockingFiles(true);
    try {
      await onDropLockedFiles(files, row);
      onClose();
    } finally {
      setUnlockingFiles(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl rounded-2xl border border-line bg-bg-surface shadow-2xl overflow-hidden text-ink"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera Ejecutiva */}
        <div className="flex items-start justify-between gap-4 border-b border-line bg-bg-elevated px-6 py-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center rounded-md bg-teal-soft px-2 py-0.5 text-[11px] font-bold text-teal border border-teal/25">
                Desbloqueo Automático NIT
              </span>
              <span className="font-mono text-xs font-bold text-ink-muted">
                {row.numero || "Documento DIAN"}
              </span>
            </div>
            <h3 className="mt-1 text-base font-extrabold tracking-tight text-ink">
              {row.nombreContraparte || "Proveedor"} · {formatMoneyExact(row.totalDian)}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-subtle hover:bg-bg-subtle hover:text-ink transition cursor-pointer"
            aria-label="Cerrar"
          >
            <X className="size-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[84vh] overflow-y-auto">
          {/* Explicación clara de Cloudflare + Contraseñas NIT */}
          <div className="rounded-xl border border-line bg-bg-elevated px-4 py-3 text-xs leading-relaxed text-ink-muted">
            El portal público de la DIAN protege la búsqueda por CUFE con{" "}
            <strong className="text-ink">Cloudflare Turnstile (anti-bots)</strong> y cifra cada PDF con
            el <strong className="text-ink">NIT sin DV del Receptor o del Emisor</strong>. Elige abajo tu
            carpeta una sola vez (o suelta aquí el PDF descargado) y la app{" "}
            <strong className="text-teal">
              quitará la contraseña, renombrará a {row.numero || "Factura"}_SIN_CLAVE.pdf y borrará el
              bloqueado automáticamente
            </strong>
            .
          </div>

          {(diagnosticMessage || localError) && (
            <div
              className={cn(
                "flex items-start gap-3 rounded-xl border p-3.5 text-xs leading-relaxed",
                gatedByCloudflare
                  ? "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200"
                  : "border-rose-500/40 bg-rose-500/10 text-rose-900 dark:text-rose-200",
              )}
            >
              <ShieldAlert className="size-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Aviso de conexión DIAN</p>
                <p className="mt-0.5 opacity-90">{localError || diagnosticMessage}</p>
              </div>
            </div>
          )}

          {/* Vía Principal: Carpeta Auto-Desbloqueo + Quitar clave al instante con NIT Receptor/Emisor */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Tarjeta Izquierda: Elegir Carpeta + Abrir DIAN con NIT copiado */}
            <div className="rounded-xl border border-teal/40 bg-teal-soft/20 p-4 flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center gap-2">
                  <div className="flex size-7 items-center justify-center rounded-lg bg-teal text-white shrink-0">
                    <FolderSync className="size-3.5" />
                  </div>
                  <h4 className="text-xs font-extrabold text-ink">
                    {watchDirName
                      ? `Carpeta activa: ${watchDirName}`
                      : rememberedDirName
                      ? `Reactivar carpeta "${rememberedDirName}"`
                      : "1. Carpeta Auto-Desbloqueo + Abrir DIAN"}
                  </h4>
                </div>
                <p className="text-[11px] text-ink-muted leading-snug">
                  Copia el NIT automáticamente y abre el CUFE en la DIAN. Cuando des{" "}
                  <strong className="text-ink">Guardar</strong> al PDF en esa carpeta (ej. una carpeta{" "}
                  <code className="font-mono text-[10px]">Facturas DIAN</code> en Escritorio), quedará{" "}
                  <strong className="text-ink">_SIN_CLAVE.pdf</strong> al instante y se eliminará el que
                  tenía clave.
                </p>

                {/* NITs exactos de esta factura listos para copiar */}
                <div className="flex flex-wrap items-center gap-1.5 pt-1">
                  {nitReceptor && (
                    <button
                      type="button"
                      onClick={() => copyNit(nitReceptor, "rec")}
                      className="inline-flex items-center gap-1 rounded-md border border-line bg-bg-surface px-2 py-1 text-[11px] font-mono font-bold text-ink hover:border-teal transition cursor-pointer"
                      title="Copiar NIT Receptor sin DV"
                    >
                      <span className="font-sans font-normal text-ink-muted">Receptor:</span>
                      <span>{nitReceptor}</span>
                      {copiedKey === "rec" ? (
                        <CheckCircle2 className="size-3 text-emerald-500" />
                      ) : (
                        <Copy className="size-3 text-ink-subtle" />
                      )}
                    </button>
                  )}
                  {nitEmisor && (
                    <button
                      type="button"
                      onClick={() => copyNit(nitEmisor, "emi")}
                      className="inline-flex items-center gap-1 rounded-md border border-line bg-bg-surface px-2 py-1 text-[11px] font-mono font-bold text-ink hover:border-teal transition cursor-pointer"
                      title="Copiar NIT Emisor sin DV"
                    >
                      <span className="font-sans font-normal text-ink-muted">Emisor:</span>
                      <span>{nitEmisor}</span>
                      {copiedKey === "emi" ? (
                        <CheckCircle2 className="size-3 text-emerald-500" />
                      ) : (
                        <Copy className="size-3 text-ink-subtle" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await onConnectWatchFolderAndOpenDian(row);
                    onClose();
                  }}
                  className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-lg bg-teal px-3 text-xs font-bold text-white hover:bg-teal-deep transition cursor-pointer shadow-xs"
                >
                  <FolderSync className="size-3.5" />
                  <span>
                    {watchDirName
                      ? "Abrir en DIAN (NIT Copiado)"
                      : rememberedDirName
                      ? `Activar "${rememberedDirName}" y Abrir DIAN`
                      : "Elegir Carpeta y Abrir en DIAN"}
                  </span>
                </button>
                {!watchDirName && (
                  <button
                    type="button"
                    onClick={() => {
                      onOpenManualDianLookup(row);
                    }}
                    className="inline-flex h-7 w-full items-center justify-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-teal transition cursor-pointer"
                  >
                    <span>Solo abrir consulta DIAN (copiar NIT {nitReceptor || nitEmisor})</span>
                    <ExternalLink className="size-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Tarjeta Derecha: Soltar el PDF descargado (ej. desde la barra Descargas de Edge) */}
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragOver(false);
                void handleFilesSelected(e.dataTransfer.files);
              }}
              onClick={() => fileInputRef.current?.click()}
              className={cn(
                "rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center text-center gap-2.5 transition cursor-pointer",
                dragOver
                  ? "border-teal bg-teal-soft/40"
                  : "border-line-strong/60 bg-bg-elevated hover:border-teal hover:bg-teal-soft/15",
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.zip"
                multiple
                className="hidden"
                onChange={(e) => void handleFilesSelected(e.target.files)}
              />
              <div className="flex size-10 items-center justify-center rounded-xl bg-teal-soft text-teal border border-teal/25">
                {unlockingFiles ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <Unlock className="size-5" />
                )}
              </div>
              <div>
                <h4 className="text-xs font-extrabold text-ink">
                  ¿Ya descargaste el PDF con clave? Suéltalo aquí
                </h4>
                <p className="mt-1 text-[11px] text-ink-muted leading-snug">
                  Arrástralo directo desde la barra de <strong>Descargas</strong> del navegador o haz clic
                  para elegirlo. Se prueba el NIT <strong>{nitReceptor}</strong> /{" "}
                  <strong>{nitEmisor}</strong> y baja <strong>_SIN_CLAVE.pdf</strong> al instante.
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 py-1.5 text-[11px] font-bold text-teal">
                <Upload className="size-3.5" />
                <span>Seleccionar PDF / ZIP de Descargas</span>
              </span>
            </div>
          </div>

          {/* Vía 2: Soporte Fiscal Vectorial Instantáneo */}
          <div className="rounded-xl border border-line bg-bg-elevated px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <FileCheck2 className="size-4 text-teal shrink-0" />
              <div>
                <h4 className="text-xs font-bold text-ink">
                  Soporte Fiscal DIAN + Asiento PUC (.PDF Instantáneo sin clave)
                </h4>
                <p className="text-[11px] text-ink-muted">
                  Genera el comprobante PDF vectorial con CUFE, NIT Módulo 11, IVA y asiento contable.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onDownloadFiscalSupportPdf(row);
                onClose();
              }}
              className="inline-flex h-8 items-center justify-center gap-1.5 rounded-lg border border-teal/40 bg-teal/10 px-3 text-xs font-bold text-teal hover:bg-teal hover:text-white transition cursor-pointer shrink-0"
            >
              <Download className="size-3.5" />
              <span>Descargar Soporte PDF</span>
            </button>
          </div>

          {/* Vía 3 (Opcional Colapsable): Token Acceso DIAN por correo */}
          <div className="rounded-xl border border-line bg-bg-elevated overflow-hidden">
            <button
              type="button"
              onClick={() => setShowTokenSection((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-semibold text-ink-muted hover:text-ink transition cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <KeyRound className="size-3.5 text-teal" />
                <span>Opción avanzada: Conectar enlace Token Acceso DIAN del correo (User/AuthToken)</span>
              </span>
              <span className="text-[11px] text-teal">{showTokenSection ? "Ocultar" : "Configurar"}</span>
            </button>
            {showTokenSection && (
              <form onSubmit={handleTokenSubmit} className="border-t border-line px-4 py-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-muted">
                  <span>
                    Copia el vínculo del botón <strong>&ldquo;Ingrese aquí&rdquo;</strong> del correo{" "}
                    <strong>Token Acceso DIAN</strong> (sin abrirlo antes):
                  </span>
                  <a
                    href="https://catalogo-vpfe.dian.gov.co/User/CompanyLogin"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-semibold text-teal hover:underline"
                  >
                    <span>Solicitar correo en DIAN</span>
                    <ExternalLink className="size-3" />
                  </a>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={tokenDraft}
                    onChange={(e) => setTokenDraft(e.target.value)}
                    placeholder="https://catalogo-vpfe.dian.gov.co/User/AuthToken?pk=...&rk=...&token=..."
                    className="h-9 flex-1 rounded-lg border border-line bg-bg-surface px-3 font-mono text-xs text-ink outline-none focus:border-teal"
                  />
                  <button
                    type="submit"
                    disabled={Boolean(isBusy)}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-teal px-3.5 text-xs font-bold text-white hover:bg-teal-deep disabled:opacity-60 transition cursor-pointer shrink-0"
                  >
                    {isBusy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Download className="size-3.5" />
                    )}
                    <span>Conectar Token</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
