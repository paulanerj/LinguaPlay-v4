/**
 * PURPOSE: IndexedDB persistence layer for precompiled binary lexicon artifacts.
 * WHY THIS EXISTS: Enables <300ms warm boots without re-fetching or re-parsing JSON,
 *                  with strict timeout and onblocked guards so Safari cross-origin iframes
 *                  never stall startup.
 */

const DB_NAME = 'linguaplay_lexicon_cache';
const DB_VERSION = 1;
const STORE_NAME = 'artifacts';
const DEFAULT_KEY = 'cn_lexicon_lplex2';

const OPEN_TIMEOUT_MS = 2000;
const TX_TIMEOUT_MS = 2500;

export interface CachedLexiconArtifact {
  key: string;
  version: number;
  entryCount: number;
  cachedAt: number;
  buffer: ArrayBuffer;
}

function openCacheDB(timeoutMs = OPEN_TIMEOUT_MS): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (db: IDBDatabase | null) => {
      if (settled) {
        if (db) {
          try {
            db.close();
          } catch {
            // Ignore late close errors
          }
        }
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(db);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => finish(req.result);
      req.onerror = () => finish(null);
      req.onblocked = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export async function readCachedLexicon(
  key = DEFAULT_KEY,
  timeoutMs = TX_TIMEOUT_MS
): Promise<CachedLexiconArtifact | null> {
  const db = await openCacheDB(Math.min(OPEN_TIMEOUT_MS, timeoutMs));
  if (!db) return null;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (artifact: CachedLexiconArtifact | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      resolve(artifact);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);

    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = req.result as CachedLexiconArtifact | undefined;
        finish(result && result.buffer instanceof ArrayBuffer ? result : null);
      };
      req.onerror = () => finish(null);
      tx.onabort = () => finish(null);
      tx.onerror = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

export async function writeCachedLexicon(
  buffer: ArrayBuffer,
  entryCount: number,
  key = DEFAULT_KEY,
  timeoutMs = TX_TIMEOUT_MS
): Promise<boolean> {
  const db = await openCacheDB(Math.min(OPEN_TIMEOUT_MS, timeoutMs));
  if (!db) return false;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // Ignore close errors
      }
      resolve(ok);
    };

    const timer = setTimeout(() => finish(false), timeoutMs);

    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const artifact: CachedLexiconArtifact = {
        key,
        version: 2,
        entryCount,
        cachedAt: Date.now(),
        buffer
      };
      store.put(artifact);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}
