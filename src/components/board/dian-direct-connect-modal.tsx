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
  isBusy?: boolean;
  onClose: () => void;
  onSaveAndDownloadWithToken: (cleanTokenUrl: string, row: ConciliacionRow) => Promise<boolean>;
  onDownloadFiscalSupportPdf: (row: ConciliacionRow) => void;
  onDropLockedFiles: (files: FileList, preferredRow: ConciliacionRow) => Promise<void>;
  onConnectWatchFolder: () => Promise<void>;
  onOpenManualDianLookup: (row: ConciliacionRow) => void;
}

export function DianDirectConnectModal({
  row,
  result,
  initialTokenUrl,
  diagnosticMessage,
  gatedByCloudflare,
  watchDirName,
  isBusy,
  onClose,
  onSaveAndDownloadWithToken,
  onDownloadFiscalSupportPdf,
  onDropLockedFiles,
  onConnectWatchFolder,
  onOpenManualDianLookup,
}: DianDirectConnectModalProps) {
  const [tokenDraft, setTokenDraft] = useState(initialTokenUrl);
  const [localError, setLocalError] = useState<string | null>(null);
  const [copiedNit, setCopiedNit] = useState(false);
  const [unlockingFiles, setUnlockingFiles] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const nitReceptor = getNitSinDv(result.company.nit);
  const nitEmisor = getNitSinDv(row.nitContraparte);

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
                Descarga Directa Sin Clave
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

        <div className="p-6 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Diagnóstico Técnico Claro si hubo bloqueo Cloudflare o Token vencido */}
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
                <p className="font-bold">
                  {gatedByCloudflare
                    ? "Protección Anti-Bot Cloudflare activa en el portal de la DIAN"
                    : "Validación de sesión DIAN requerida"}
                </p>
                <p className="mt-0.5 opacity-90">{localError || diagnosticMessage}</p>
              </div>
            </div>
          )}

          {/* Vía 1: Conexión Oficial por Token Acceso DIAN */}
          <form
            onSubmit={handleTokenSubmit}
            className="rounded-xl border border-teal/35 bg-teal-soft/20 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <div className="flex size-7 items-center justify-center rounded-lg bg-teal text-white shrink-0">
                  <KeyRound className="size-3.5" />
                </div>
                <div>
                  <h4 className="text-xs font-extrabold text-ink">
                    1. Descargar PDF Original DIAN Sin Clave (vía Token Acceso DIAN)
                  </h4>
                  <p className="text-[11px] text-ink-muted">
                    Conéctalo una sola vez por sesión y descarga cualquier factura de la tabla en 1 clic.
                  </p>
                </div>
              </div>
              <a
                href="https://catalogo-vpfe.dian.gov.co/User/CompanyLogin"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-line bg-bg-elevated px-2.5 py-1 text-[11px] font-semibold text-teal hover:border-teal transition"
              >
                <span>Solicitar Token en DIAN</span>
                <ExternalLink className="size-3" />
              </a>
            </div>

            <div className="rounded-lg border border-line/80 bg-bg-surface/80 px-3 py-2 text-[11px] text-ink-muted leading-relaxed">
              En el correo <strong className="text-ink">Token Acceso DIAN</strong>, haz{" "}
              <strong className="text-ink">clic derecho</strong> sobre el botón{" "}
              <strong className="text-ink">&ldquo;Ingrese aquí&rdquo;</strong> →{" "}
              <strong className="text-ink">Copiar dirección de vínculo</strong> (sin abrirlo antes en el
              navegador) y pégalo a continuación:
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={tokenDraft}
                onChange={(e) => setTokenDraft(e.target.value)}
                placeholder="https://catalogo-vpfe.dian.gov.co/User/AuthToken?pk=...&rk=...&token=..."
                className="h-10 flex-1 rounded-lg border border-line bg-bg-elevated px-3 font-mono text-xs text-ink outline-none focus:border-teal"
              />
              <button
                type="submit"
                disabled={Boolean(isBusy)}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-teal px-4 text-xs font-bold text-white hover:bg-teal-deep disabled:opacity-60 transition cursor-pointer shrink-0 shadow-xs"
              >
                {isBusy ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    <span>Descargando...</span>
                  </>
                ) : (
                  <>
                    <Download className="size-3.5" />
                    <span>Conectar y Descargar PDF</span>
                  </>
                )}
              </button>
            </div>
          </form>

          {/* Vía 2: Soporte Fiscal PDF Vectorial Instantáneo (0 segundos, sin Token) */}
          <div className="rounded-xl border border-line bg-bg-elevated p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <div className="flex size-7 items-center justify-center rounded-lg bg-bg-subtle border border-line text-teal shrink-0 mt-0.5">
                <FileCheck2 className="size-3.5" />
              </div>
              <div>
                <h4 className="text-xs font-extrabold text-ink">
                  2. Soporte Fiscal DIAN + Asiento Contable PUC (.PDF Instantáneo)
                </h4>
                <p className="text-[11px] text-ink-muted leading-snug mt-0.5">
                  Genera al instante el PDF vectorial de auditoría con CUFE completo, validación NIT Módulo
                  11, desglose de IVA y asiento de partida doble sin salir de la aplicación.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                onDownloadFiscalSupportPdf(row);
                onClose();
              }}
              className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-teal/40 bg-teal/10 px-3.5 text-xs font-bold text-teal hover:bg-teal hover:text-white transition cursor-pointer shrink-0"
            >
              <Download className="size-3.5" />
              <span>Descargar Soporte PDF</span>
            </button>
          </div>

          {/* Vía 3: Subir PDFs/ZIPs con clave o Consulta Local Asistida cuando Cloudflare bloquea nube */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl border border-line bg-bg-elevated p-3.5 flex flex-col justify-between gap-2.5">
              <div>
                <h4 className="text-xs font-bold text-ink flex items-center gap-1.5">
                  <Upload className="size-3.5 text-teal" />
                  <span>Quitar clave a PDF o ZIP local</span>
                </h4>
                <p className="text-[11px] text-ink-muted mt-1 leading-snug">
                  Si ya descargaste facturas o un paquete .ZIP con clave NIT, súbelos aquí y se
                  descargarán desbloqueados al instante.
                </p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,.zip"
                multiple
                className="hidden"
                onChange={(e) => void handleFilesSelected(e.target.files)}
              />
              <button
                type="button"
                disabled={unlockingFiles}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-bg-surface px-3 text-xs font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
              >
                {unlockingFiles ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Upload className="size-3.5 text-teal" />
                )}
                <span>Seleccionar PDF / ZIP con Clave</span>
              </button>
            </div>

            <div className="rounded-xl border border-line bg-bg-elevated p-3.5 flex flex-col justify-between gap-2.5">
              <div>
                <h4 className="text-xs font-bold text-ink flex items-center gap-1.5">
                  <FolderSync className="size-3.5 text-teal" />
                  <span>
                    {watchDirName ? `Carpeta conectada: ${watchDirName}` : "Consulta en Portal DIAN"}
                  </span>
                </h4>
                <p className="text-[11px] text-ink-muted mt-1 leading-snug">
                  NIT sin DV para desbloqueo:{" "}
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(nitReceptor || nitEmisor);
                      setCopiedNit(true);
                      setTimeout(() => setCopiedNit(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 font-mono font-bold text-ink hover:text-teal cursor-pointer"
                  >
                    <span>{nitReceptor || nitEmisor}</span>
                    {copiedNit ? (
                      <CheckCircle2 className="size-3 text-emerald-500" />
                    ) : (
                      <Copy className="size-3" />
                    )}
                  </button>
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void onConnectWatchFolder()}
                  className={cn(
                    "inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border px-2 text-[11px] font-semibold transition cursor-pointer",
                    watchDirName
                      ? "border-ok/40 bg-ok-bg text-ok"
                      : "border-line bg-bg-surface text-ink hover:border-teal hover:text-teal",
                  )}
                >
                  <FolderSync className="size-3" />
                  <span>{watchDirName ? "Vigilando" : "Vigilar Carpeta"}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onOpenManualDianLookup(row);
                    onClose();
                  }}
                  className="inline-flex h-8 flex-1 items-center justify-center gap-1 rounded-lg border border-line bg-bg-surface px-2 text-[11px] font-semibold text-ink hover:border-teal hover:text-teal transition cursor-pointer"
                >
                  <span>Abrir DIAN</span>
                  <ExternalLink className="size-3" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
