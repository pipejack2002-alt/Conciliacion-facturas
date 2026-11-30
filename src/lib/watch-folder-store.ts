/**
 * Almacenamiento persistente en IndexedDB del FileSystemDirectoryHandle
 * para recordar la carpeta de auto-desbloqueo de facturas DIAN entre sesiones.
 */

const DB_NAME = "conciliador_dian_fs_handles_v1";
const STORE_NAME = "handles";
const WATCH_DIR_KEY = "dian_watch_directory";

function openHandlesDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB no disponible"));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePersistedWatchDirHandle(handle: any): Promise<void> {
  try {
    const db = await openHandlesDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).put(handle, WATCH_DIR_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignorar si el navegador restringe serialización de handles
  }
}

export async function loadPersistedWatchDirHandle(): Promise<any | null> {
  try {
    const db = await openHandlesDb();
    const handle = await new Promise<any>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).get(WATCH_DIR_KEY);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return handle;
  } catch {
    return null;
  }
}
