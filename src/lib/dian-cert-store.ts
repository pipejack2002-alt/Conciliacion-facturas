/**
 * Almacén local seguro en IndexedDB para recordar el Certificado Digital (.p12 / .pfx)
 * y la configuración opcional de Buzón IMAP por cada NIT de empresa conciliada,
 * ahorrando tiempo al contador en cierres mensuales recurrentes.
 */

export interface StoredCompanyDianCert {
  nit: string;
  fileName: string;
  p12Base64: string;
  password: string;
  environment: "produccion" | "habilitacion";
  subjectName?: string;
  validTo?: string;
  updatedAt: number;
}

export interface StoredCompanyImapConfig {
  nit: string;
  email: string;
  appPassword: string;
  imapHost?: string;
  updatedAt: number;
}

const DB_NAME = "conciliador_dian_credentials_v1";
const CERT_STORE = "certs_by_nit";
const IMAP_STORE = "imap_by_nit";

function normalizeNitKey(nit: string): string {
  const digits = (nit || "").replace(/[-–—]\s*\d\s*$/, "").replace(/\D+/g, "");
  if (digits.length === 10 && (digits.startsWith("8") || digits.startsWith("9"))) {
    return digits.slice(0, 9);
  }
  return digits || "default";
}

function openCredsDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CERT_STORE)) {
        db.createObjectStore(CERT_STORE, { keyPath: "nit" });
      }
      if (!db.objectStoreNames.contains(IMAP_STORE)) {
        db.createObjectStore(IMAP_STORE, { keyPath: "nit" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveCompanyDianCert(cert: StoredCompanyDianCert): Promise<void> {
  try {
    const db = await openCredsDb();
    const record: StoredCompanyDianCert = {
      ...cert,
      nit: normalizeNitKey(cert.nit),
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CERT_STORE, "readwrite");
      tx.objectStore(CERT_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}

export async function loadCompanyDianCert(nit: string): Promise<StoredCompanyDianCert | null> {
  try {
    const db = await openCredsDb();
    const key = normalizeNitKey(nit);
    const res = await new Promise<StoredCompanyDianCert | null>((resolve, reject) => {
      const tx = db.transaction(CERT_STORE, "readonly");
      const req = tx.objectStore(CERT_STORE).get(key);
      req.onsuccess = () => resolve((req.result as StoredCompanyDianCert) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}

export async function deleteCompanyDianCert(nit: string): Promise<void> {
  try {
    const db = await openCredsDb();
    const key = normalizeNitKey(nit);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CERT_STORE, "readwrite");
      tx.objectStore(CERT_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}

export async function saveCompanyImapConfig(cfg: StoredCompanyImapConfig): Promise<void> {
  try {
    const db = await openCredsDb();
    const record: StoredCompanyImapConfig = {
      ...cfg,
      nit: normalizeNitKey(cfg.nit),
      updatedAt: Date.now(),
    };
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IMAP_STORE, "readwrite");
      tx.objectStore(IMAP_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {}
}

export async function loadCompanyImapConfig(nit: string): Promise<StoredCompanyImapConfig | null> {
  try {
    const db = await openCredsDb();
    const key = normalizeNitKey(nit);
    const res = await new Promise<StoredCompanyImapConfig | null>((resolve, reject) => {
      const tx = db.transaction(IMAP_STORE, "readonly");
      const req = tx.objectStore(IMAP_STORE).get(key);
      req.onsuccess = () => resolve((req.result as StoredCompanyImapConfig) ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return res;
  } catch {
    return null;
  }
}
