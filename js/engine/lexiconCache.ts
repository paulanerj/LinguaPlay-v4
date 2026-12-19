/**
 * PURPOSE: IndexedDB persistence layer for precompiled binary lexicon artifacts.
 * WHY THIS EXISTS: Enables <300ms warm boots without re-fetching or re-parsing JSON.
 */

const DB_NAME = 'linguaplay_lexicon_cache';
const DB_VERSION = 1;
const STORE_NAME = 'artifacts';
const DEFAULT_KEY = 'cn_lexicon_lplex2';

export interface CachedLexiconArtifact {
  key: string;
  version: number;
  entryCount: number;
  cachedAt: number;
  buffer: ArrayBuffer;
}

function openCacheDB(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readCachedLexicon(key = DEFAULT_KEY): Promise<CachedLexiconArtifact | null> {
  const db = await openCacheDB();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        const result = req.result as CachedLexiconArtifact | undefined;
        db.close();
        resolve(result && result.buffer instanceof ArrayBuffer ? result : null);
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writeCachedLexicon(
  buffer: ArrayBuffer,
  entryCount: number,
  key = DEFAULT_KEY
): Promise<boolean> {
  const db = await openCacheDB();
  if (!db) return false;

  return new Promise((resolve) => {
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
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}
