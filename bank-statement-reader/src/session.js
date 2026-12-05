// Stores the unlocked bank statement in this browser's IndexedDB so reloads,
// tab closes, and navigation keep your active statement open without re-uploading.

const DB_NAME = 'bank-statement-reader';
const STORE_NAME = 'session';
const ACTIVE_KEY = 'active';

// Fallback map for environments without IndexedDB (e.g. Node unit tests).
const memoryStore = new Map();

function openDb() {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve, reject) => {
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

export async function loadSession() {
  try {
    const db = await openDb();
    if (!db) return memoryStore.get(ACTIVE_KEY) || null;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(ACTIVE_KEY);
      req.onsuccess = () => {
        const val = req.result;
        db.close();
        if (!val || !val.bytes || !val.fileName) resolve(null);
        else resolve({ ...val, bytes: val.bytes instanceof Uint8Array ? val.bytes : new Uint8Array(val.bytes) });
      };
      req.onerror = () => {
        db.close();
        reject(req.error);
      };
    });
  } catch {
    return null;
  }
}

export async function saveSession({ fileName, bytes, sheetName, settings }) {
  if (!fileName || !bytes) return false;
  const record = {
    fileName,
    bytes: bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes),
    sheetName,
    settings,
    savedAt: Date.now(),
  };
  try {
    const db = await openDb();
    if (!db) {
      memoryStore.set(ACTIVE_KEY, record);
      return true;
    }
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(record, ACTIVE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    return false;
  }
}

export async function clearSession() {
  memoryStore.delete(ACTIVE_KEY);
  try {
    const db = await openDb();
    if (!db) return true;
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(ACTIVE_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    });
  } catch {
    return false;
  }
}
