import { useRef, useState } from "react";
import {
  X,
  ShieldCheck,
  Mail,
  FolderSync,
  Download,
  FileCheck2,
  Upload,
  ExternalLink,
  Loader2,
  ShieldAlert,
  CheckCircle2,
  Copy,
  Unlock,
  Trash2,
} from "lucide-react";
import type { ConciliacionResult, ConciliacionRow } from "@/lib/types";
import { formatMoneyExact } from "@/lib/format";
import { getNitSinDv } from "@/lib/dian-pdf-unlocker";
import { inspectDianCertificateServerFn } from "@/lib/dian-soap-server";
import type { StoredCompanyDianCert, StoredCompanyImapConfig } from "@/lib/dian-cert-store";
import { cn } from "@/lib/cn";

type ModalTabId = "soap_p12" | "imap_mail" | "local_tools";

interface DianDirectConnectModalProps {
  row?: ConciliacionRow | null;
  result: ConciliacionResult;
  initialTab?: ModalTabId;
  savedCert: StoredCompanyDianCert | null;
  savedImap: StoredCompanyImapConfig | null;
  diagnosticMessage?: string | null;
  watchDirName?: string;
  rememberedDirName?: string;
  isBusy?: boolean;
  onClose: () => void;
  onSaveCertAndDownload: (
    cert: StoredCompanyDianCert,
    targetRow?: ConciliacionRow | null,
  ) => Promise<boolean>;
  onDeleteCert: () => Promise<void>;
  onSyncImapMailbox: (
    cfg: StoredCompanyImapConfig,
    targetRow?: ConciliacionRow | null,
  ) => Promise<boolean>;
  onDownloadFiscalSupportPdf: (row: ConciliacionRow) => void;
  onDropLockedFiles: (files: FileList, preferredRow?: ConciliacionRow | null) => Promise<void>;
  onConnectWatchFolderAndOpenDian: (row: ConciliacionRow) => Promise<void>;
  onOpenManualDianLookup: (row: ConciliacionRow) => void;
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function DianDirectConnectModal({
  row,
  result,
  initialTab = "soap_p12",
  savedCert,
  savedImap,
  diagnosticMessage,
  watchDirName,
  rememberedDirName,
  isBusy,
  onClose,
  onSaveCertAndDownload,
  onDeleteCert,
  onSyncImapMailbox,
  onDownloadFiscalSupportPdf,
  onDropLockedFiles,
  onConnectWatchFolderAndOpenDian,
  onOpenManualDianLookup,
}: DianDirectConnectModalProps) {
  const [activeTab, setActiveTab] = useState<ModalTabId>(initialTab);
  const [localError, setLocalError] = useState<string | null>(null);

  // Estado Certificado .p12 / .pfx
  const [certFileName, setCertFileName] = useState(savedCert?.fileName || "");
  const [certBase64, setCertBase64] = useState(savedCert?.p12Base64 || "");
  const [certPassword, setCertPassword] = useState(savedCert?.password || "");
  const [certEnv, setCertEnv] = useState<"produccion" | "habilitacion">(
    savedCert?.environment || "produccion",
  );
  const [verifyingCert, setVerifyingCert] = useState(false);
  const certInputRef = useRef<HTMLInputElement>(null);

  // Estado Buzón IMAP
  const [imapEmail, setImapEmail] = useState(savedImap?.email || "");
  const [imapPassword, setImapPassword] = useState(savedImap?.appPassword || "");
  const [imapHost, setImapHost] = useState(savedImap?.imapHost || "");
  const [syncingImap, setSyncingImap] = useState(false);

  // Estado Desbloqueo Local
  const [copiedKey, setCopiedKey] = useState<"rec" | "emi" | null>(null);
  const [unlockingFiles, setUnlockingFiles] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const pdfInputRef = useRef<HTMLInputElement>(null);

  const nitReceptor = getNitSinDv(result.company.nit);
  const nitEmisor = row ? getNitSinDv(row.nitContraparte) : "";

  const copyNit = (val: string, which: "rec" | "emi") => {
    if (!val) return;
    void navigator.clipboard.writeText(val);
    setCopiedKey(which);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handlePickP12File = async (file: File | null) => {
    if (!file) return;
    setLocalError(null);
    const buf = await file.arrayBuffer();
    setCertFileName(file.name);
    setCertBase64(arrayBufferToBase64(buf));
  };

  const handleCertSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!certBase64) {
      setLocalError("Selecciona primero tu archivo de Certificado Digital (.p12 o .pfx).");
      return;
    }

    setVerifyingCert(true);
    try {
      const check = await inspectDianCertificateServerFn({
        data: { p12Base64: certBase64, password: certPassword },
      });
      if (!check.ok) {
        setLocalError(check.error || "No se pudo validar el certificado .p12.");
        return;
      }

      const certRecord: StoredCompanyDianCert = {
        nit: result.company.nit,
        fileName: certFileName || "certificado_dian.p12",
        p12Base64: certBase64,
        password: certPassword,
        environment: certEnv,
        subjectName: check.subjectName,
        validTo: check.validTo,
        updatedAt: Date.now(),
      };

      const ok = await onSaveCertAndDownload(certRecord, row);
      if (ok || !row) {
        onClose();
      }
    } finally {
      setVerifyingCert(false);
    }
  };

  const handleImapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    if (!imapEmail.trim() || !imapPassword.trim()) {
      setLocalError("Ingresa el correo de recepción de facturas y la contraseña de aplicación.");
      return;
    }
    setSyncingImap(true);
    try {
      const cfg: StoredCompanyImapConfig = {
        nit: result.company.nit,
        email: imapEmail.trim(),
        appPassword: imapPassword.trim(),
        imapHost: imapHost.trim() || undefined,
        updatedAt: Date.now(),
      };
      const ok = await onSyncImapMailbox(cfg, row);
      if (ok) {
        onClose();
      }
    } finally {
      setSyncingImap(false);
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
                Descarga Directa DIAN en 1 Clic
              </span>
              <span className="font-mono text-xs font-bold text-ink-muted">
                {result.company.nombre} ({nitReceptor})
              </span>
            </div>
            <h3 className="mt-1 text-base font-extrabold tracking-tight text-ink">
              {row
                ? `${row.numero || "Factura"} · ${row.nombreContraparte} · ${formatMoneyExact(row.totalDian)}`
                : "Configurar Conexión Directa DIAN (.p12 SOAP & Buzón de Recepción)"}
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

        {/* Pestañas de Conexión */}
        <div className="grid grid-cols-3 border-b border-line bg-bg-subtle/40 px-4 pt-2 gap-1 text-xs">
          <button
            type="button"
            onClick={() => {
              setLocalError(null);
              setActiveTab("soap_p12");
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-t-xl px-3 py-2.5 font-bold border-b-2 transition cursor-pointer",
              activeTab === "soap_p12"
                ? "border-teal bg-bg-surface text-teal"
                : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            <ShieldCheck className="size-3.5 shrink-0" />
            <span>1. Web Service DIAN (.p12)</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLocalError(null);
              setActiveTab("imap_mail");
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-t-xl px-3 py-2.5 font-bold border-b-2 transition cursor-pointer",
              activeTab === "imap_mail"
                ? "border-teal bg-bg-surface text-teal"
                : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            <Mail className="size-3.5 shrink-0" />
            <span>2. Buzón Recepción Correo</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setLocalError(null);
              setActiveTab("local_tools");
            }}
            className={cn(
              "inline-flex items-center justify-center gap-1.5 rounded-t-xl px-3 py-2.5 font-bold border-b-2 transition cursor-pointer",
              activeTab === "local_tools"
                ? "border-teal bg-bg-surface text-teal"
                : "border-transparent text-ink-muted hover:text-ink",
            )}
          >
            <Unlock className="size-3.5 shrink-0" />
            <span>3. Desbloqueo PDF Local</span>
          </button>
        </div>

        <div className="p-6 space-y-4 max-h-[80vh] overflow-y-auto">
          {(diagnosticMessage || localError) && (
            <div className="flex items-start gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs leading-relaxed text-rose-900 dark:text-rose-200">
              <ShieldAlert className="size-4 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Aviso de conexión</p>
                <p className="mt-0.5 opacity-95">{localError || diagnosticMessage}</p>
              </div>
            </div>
          )}

          {/* TAB 1: WEB SERVICE OFICIAL SOAP DIAN (.P12 / .PFX -> GetXmlByDocumentKey) */}
          {activeTab === "soap_p12" && (
            <form onSubmit={handleCertSubmit} className="space-y-4">
              <div className="rounded-xl border border-teal/35 bg-teal-soft/20 p-4 text-xs leading-relaxed text-ink-muted">
                <p className="font-bold text-ink">
                  Descarga directa 100% en la nube sin Cloudflare ni extensiones (incluso facturas enviadas al correo del jefe)
                </p>
                <p className="mt-1">
                  Conecta una sola vez el <strong className="text-ink">Certificado Digital (.p12 / .pfx)</strong> de
                  facturación electrónica de la empresa (sirve el gratuito de la DIAN, Andes SCD, GSE o Certicámara). El
                  servidor consulta <code className="font-mono text-[11px]">GetXmlByDocumentKey</code> en{" "}
                  <code className="font-mono text-[11px]">vpfe.dian.gov.co</code>, extrae todos los productos/ítems
                  comprados y descarga el PDF UBL 2.1 sin clave en 1 clic.
                </p>
              </div>

              {savedCert && (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-xs">
                  <div>
                    <p className="font-bold text-emerald-800 dark:text-emerald-200">
                      Certificado activo: {savedCert.subjectName || savedCert.fileName}
                    </p>
                    <p className="text-[11px] text-emerald-700/90 dark:text-emerald-300/90">
                      Archivo: {savedCert.fileName}
                      {savedCert.validTo ? ` · Vigente hasta: ${savedCert.validTo}` : ""}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await onDeleteCert();
                      setCertBase64("");
                      setCertFileName("");
                      setCertPassword("");
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-rose-600 hover:bg-rose-500 hover:text-white transition cursor-pointer"
                  >
                    <Trash2 className="size-3.5" />
                    <span>Quitar</span>
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-ink mb-1.5">
                    Archivo Certificado Digital (.p12 / .pfx)
                  </label>
                  <input
                    ref={certInputRef}
                    type="file"
                    accept=".p12,.pfx"
                    className="hidden"
                    onChange={(e) => void handlePickP12File(e.target.files?.[0] ?? null)}
                  />
                  <button
                    type="button"
                    onClick={() => certInputRef.current?.click()}
                    className="flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-line bg-bg-elevated px-3 text-xs font-semibold text-ink hover:border-teal transition cursor-pointer"
                  >
                    <span className="truncate">
                      {certFileName || "Seleccionar archivo .p12 o .pfx..."}
                    </span>
                    <Upload className="size-3.5 text-teal shrink-0" />
                  </button>
                </div>

                <div>
                  <label className="block text-xs font-bold text-ink mb-1.5">
                    Contraseña del Certificado .p12
                  </label>
                  <input
                    type="password"
                    value={certPassword}
                    onChange={(e) => setCertPassword(e.target.value)}
                    placeholder="Clave de tu firma electrónica"
                    className="h-10 w-full rounded-lg border border-line bg-bg-elevated px-3 text-xs text-ink outline-none focus:border-teal"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="inline-flex items-center gap-2 text-xs">
                  <span className="text-ink-muted font-medium">Ambiente DIAN:</span>
                  <select
                    value={certEnv}
                    onChange={(e) => setCertEnv(e.target.value as "produccion" | "habilitacion")}
                    className="h-8 rounded-lg border border-line bg-bg-elevated px-2.5 text-xs font-semibold text-ink outline-none"
                  >
                    <option value="produccion">Producción (vpfe.dian.gov.co)</option>
                    <option value="habilitacion">Habilitación / Pruebas (vpfe-hab)</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={verifyingCert || Boolean(isBusy)}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-teal px-5 text-xs font-bold text-white hover:bg-teal-deep disabled:opacity-60 transition cursor-pointer shadow-sm"
                >
                  {verifyingCert || isBusy ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      <span>Consultando Web Service DIAN...</span>
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="size-4" />
                      <span>
                        {row
                          ? `Conectar .p12 y Descargar ${row.numero || "Factura"}`
                          : "Guardar Certificado .p12 para esta Empresa"}
                      </span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* TAB 2: BUZÓN DE RECEPCIÓN DE CORREO (IMAP / GMAIL / OUTLOOK) */}
          {activeTab === "imap_mail" && (
            <form onSubmit={handleImapSubmit} className="space-y-4">
              <div className="rounded-xl border border-line bg-bg-elevated p-4 text-xs leading-relaxed text-ink-muted">
                <p className="font-bold text-ink">
                  Sincroniza el buzón de recepción de compras y trae los PDFs con diseño original de tus proveedores
                </p>
                <p className="mt-1">
                  Lee automáticamente los paquetes <code className="font-mono">.ZIP</code> enviados por proveedores a{" "}
                  <strong className="text-ink">Gmail, Google Workspace, Microsoft 365 / Outlook o correo corporativo</strong>,
                  extrae el PDF original y el XML UBL 2.1, quita cualquier clave y deja listas todas las facturas de la tabla.
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-ink mb-1.5">
                    Correo de Recepción de Facturas
                  </label>
                  <input
                    type="email"
                    value={imapEmail}
                    onChange={(e) => setImapEmail(e.target.value)}
                    placeholder="facturacion@tuempresa.com"
                    className="h-10 w-full rounded-lg border border-line bg-bg-elevated px-3 text-xs text-ink outline-none focus:border-teal"
                  />
                </div>
                <div>
                  <label className="block text-xs font-bold text-ink mb-1.5">
                    Contraseña / Clave de Aplicación (16 dígitos)
                  </label>
                  <input
                    type="password"
                    value={imapPassword}
                    onChange={(e) => setImapPassword(e.target.value)}
                    placeholder="Contraseña IMAP o App Password"
                    className="h-10 w-full rounded-lg border border-line bg-bg-elevated px-3 text-xs text-ink outline-none focus:border-teal"
                  />
                </div>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                <div className="flex-1">
                  <label className="block text-[11px] font-semibold text-ink-muted mb-1">
                    Servidor IMAP (opcional — se detecta solo para Gmail, Outlook y Zoho)
                  </label>
                  <input
                    type="text"
                    value={imapHost}
                    onChange={(e) => setImapHost(e.target.value)}
                    placeholder="Ej. imap.gmail.com o outlook.office365.com"
                    className="h-9 w-full rounded-lg border border-line bg-bg-elevated px-3 font-mono text-xs text-ink outline-none focus:border-teal"
                  />
                </div>

                <button
                  type="submit"
                  disabled={syncingImap}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-teal px-5 text-xs font-bold text-white hover:bg-teal-deep disabled:opacity-60 transition cursor-pointer shrink-0 shadow-sm"
                >
                  {syncingImap ? (
                    <>
                      <Loader2 className="size-4 animate-spin" />
                      <span>Sincronizando Buzón...</span>
                    </>
                  ) : (
                    <>
                      <Mail className="size-4" />
                      <span>Sincronizar Facturas del Correo</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          )}

          {/* TAB 3: DESBLOQUEO LOCAL INSTANTÁNEO + SOPORTE FISCAL */}
          {activeTab === "local_tools" && (
            <div className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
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
                  onClick={() => pdfInputRef.current?.click()}
                  className={cn(
                    "rounded-xl border-2 border-dashed p-4 flex flex-col items-center justify-center text-center gap-2.5 transition cursor-pointer",
                    dragOver
                      ? "border-teal bg-teal-soft/40"
                      : "border-line-strong/60 bg-bg-elevated hover:border-teal hover:bg-teal-soft/15",
                  )}
                >
                  <input
                    ref={pdfInputRef}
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
                      Soltar PDFs o ZIPs con Clave NIT
                    </h4>
                    <p className="mt-1 text-[11px] text-ink-muted leading-snug">
                      Prueba automáticamente el NIT Receptor ({nitReceptor}) y Emisor
                      {nitEmisor ? ` (${nitEmisor})` : ""} y descarga <strong>_SIN_CLAVE.pdf</strong>.
                    </p>
                  </div>
                </div>

                {row && (
                  <div className="rounded-xl border border-line bg-bg-elevated p-4 flex flex-col justify-between gap-3">
                    <div className="space-y-2">
                      <h4 className="text-xs font-extrabold text-ink flex items-center gap-1.5">
                        <FolderSync className="size-3.5 text-teal" />
                        <span>
                          {watchDirName
                            ? `Carpeta activa: ${watchDirName}`
                            : rememberedDirName
                            ? `Reactivar "${rememberedDirName}"`
                            : "Carpeta Auto-Desbloqueo + Portal DIAN"}
                        </span>
                      </h4>
                      <p className="text-[11px] text-ink-muted leading-snug">
                        Solo desbloquea las facturas que tengan contraseña; todos los demás archivos de la carpeta quedan como están.
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {nitReceptor && (
                          <button
                            type="button"
                            onClick={() => copyNit(nitReceptor, "rec")}
                            className="inline-flex items-center gap-1 rounded border border-line bg-bg-surface px-2 py-1 text-[11px] font-mono font-bold text-ink cursor-pointer"
                          >
                            <span>Receptor: {nitReceptor}</span>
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
                            className="inline-flex items-center gap-1 rounded border border-line bg-bg-surface px-2 py-1 text-[11px] font-mono font-bold text-ink cursor-pointer"
                          >
                            <span>Emisor: {nitEmisor}</span>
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
                        className="inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-teal px-3 text-xs font-bold text-white hover:bg-teal-deep transition cursor-pointer"
                      >
                        <FolderSync className="size-3.5" />
                        <span>Elegir Carpeta y Abrir en DIAN</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => onOpenManualDianLookup(row)}
                        className="inline-flex h-7 w-full items-center justify-center gap-1 text-[11px] font-semibold text-ink-muted hover:text-teal cursor-pointer"
                      >
                        <span>Solo abrir consulta DIAN</span>
                        <ExternalLink className="size-3" />
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {row && (
                <div className="rounded-xl border border-line bg-bg-elevated px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <FileCheck2 className="size-4 text-teal shrink-0" />
                    <div>
                      <h4 className="text-xs font-bold text-ink">
                        Soporte Fiscal Auxiliar + Asiento PUC (.PDF Instantáneo)
                      </h4>
                      <p className="text-[11px] text-ink-muted">
                        Genera al instante el comprobante auxiliar con los totales del Excel DIAN y asiento PUC.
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
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
