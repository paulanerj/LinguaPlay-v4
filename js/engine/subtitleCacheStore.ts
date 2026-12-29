/**
 * PURPOSE: Phase 55 — Lazy .srt Loader & IndexedDB Cache (Zero DOM).
 * WHY THIS EXISTS: Keeps the browser JS bundle tiny when scaling to 100+ full movies by
 *                  lazily fetching entry.srtPath on first lesson open, persisting raw UTF-8
 *                  .srt text in IndexedDB (linguaplay_srt_cache_v1) for instant offline replay,
 *                  and guarding all IndexedDB operations with Safari-safe timeouts.
 */

const DB_NAME = 'linguaplay_srt_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'subtitles';
const OPEN_TIMEOUT_MS = 1800;
const TX_TIMEOUT_MS = 2200;

export interface CachedSubtitleRecord {
  key: string;
  srtText: string;
  cachedAt: number;
  byteLength: number;
}

export interface SubtitleCacheTarget {
  id: string;
  srtPath?: string;
  srtUrl?: string;
  inlineSrt?: string;
}

export interface SubtitleResolveResult {
  srtText: string | null;
  source: 'inline' | 'memory' | 'indexeddb' | 'network' | 'miss';
}

export interface SubtitleCacheStoreOptions {
  fetchImpl?: typeof fetch;
  retryDelaysMs?: number[];
  openTimeoutMs?: number;
  txTimeoutMs?: number;
}

function isHtmlContentType(contentType: string | null): boolean {
  return Boolean(contentType && /\btext\/html\b/i.test(contentType));
}

function looksLikeHtmlDocument(text: string): boolean {
  const sample = text.trimStart().slice(0, 80).toLowerCase();
  return sample.startsWith('<!doctype html') || sample.startsWith('<html');
}

export class SubtitleCacheStore {
  private memoryCache = new Map<string, string>();
  private readonly options: SubtitleCacheStoreOptions;

  constructor(options: SubtitleCacheStoreOptions = {}) {
    this.options = options;
  }

  private openDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') {
      return Promise.resolve(null);
    }
    const timeoutMs = this.options.openTimeoutMs ?? OPEN_TIMEOUT_MS;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (db: IDBDatabase | null) => {
        if (settled) {
          if (db) {
            try {
              db.close();
            } catch {
              // Ignore late close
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

  public async getCachedSubtitle(key: string): Promise<string | null> {
    if (!key) return null;
    const mem = this.memoryCache.get(key);
    if (typeof mem === 'string' && mem.length > 0) {
      return mem;
    }

    const db = await this.openDB();
    if (!db) return null;
    const timeoutMs = this.options.txTimeoutMs ?? TX_TIMEOUT_MS;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (val: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        if (val) {
          this.memoryCache.set(key, val);
        }
        resolve(val);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(key);
        req.onsuccess = () => {
          const rec = req.result as CachedSubtitleRecord | undefined;
          finish(rec && typeof rec.srtText === 'string' && rec.srtText.length > 0 ? rec.srtText : null);
        };
        req.onerror = () => finish(null);
        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch {
        finish(null);
      }
    });
  }

  public async putCachedSubtitle(key: string, srtText: string): Promise<boolean> {
    if (!key || !srtText) return false;
    this.memoryCache.set(key, srtText);

    const db = await this.openDB();
    if (!db) return false;
    const timeoutMs = this.options.txTimeoutMs ?? TX_TIMEOUT_MS;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        resolve(ok);
      };

      const timer = setTimeout(() => finish(false), timeoutMs);
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        const record: CachedSubtitleRecord = {
          key,
          srtText,
          cachedAt: Date.now(),
          byteLength: srtText.length
        };
        const putReq = store.put(record);
        putReq.onerror = () => finish(false);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  public clearMemoryCache(): void {
    this.memoryCache.clear();
  }

  private async fetchSrtWithRetry(url: string): Promise<string | null> {
    const fetchFn = this.options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
    if (!fetchFn) return null;

    const delays = this.options.retryDelaysMs ?? [350, 700, 1200];
    const attempts = delays.length + 1;

    for (let i = 0; i < attempts; i++) {
      try {
        const res = await fetchFn(url, { credentials: 'same-origin' });
        if (!res.ok) {
          throw new Error(`SRT HTTP ${res.status}`);
        }
        if (isHtmlContentType(res.headers?.get?.('content-type') || null)) {
          throw new Error('SRT fetch returned HTML instead of subtitle text');
        }
        const text = await res.text();
        if (!text.trim() || looksLikeHtmlDocument(text)) {
          throw new Error('Invalid or empty SRT body');
        }
        return text;
      } catch {
        if (i < attempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, delays[Math.min(i, delays.length - 1)]));
        }
      }
    }

    if (typeof caches !== 'undefined') {
      try {
        const cached = await caches.match(url);
        if (cached && cached.ok) {
          const text = await cached.text();
          if (text.trim() && !looksLikeHtmlDocument(text)) {
            return text;
          }
        }
      } catch {
        // Ignore Cache API errors
      }
    }

    return null;
  }

  /**
   * Resolves UTF-8 subtitle text for a catalog lesson:
   * 1. Returns inlineSrt immediately if already bundled (e.g. default boot film).
   * 2. Checks in-memory map & IndexedDB (linguaplay_srt_cache_v1) for instant offline hit.
   * 3. Lazily fetches srtPath (falling back to srtUrl) with retry backoff and caches locally.
   */
  public async resolveSubtitle(target: SubtitleCacheTarget): Promise<SubtitleResolveResult> {
    if (target.inlineSrt && target.inlineSrt.trim()) {
      return { srtText: target.inlineSrt, source: 'inline' };
    }

    const primaryUrl = target.srtPath || target.srtUrl || '';
    const cacheKey = primaryUrl || target.id;
    if (!cacheKey) {
      return { srtText: null, source: 'miss' };
    }

    const mem = this.memoryCache.get(cacheKey);
    if (mem) {
      return { srtText: mem, source: 'memory' };
    }

    const idbHit = await this.getCachedSubtitle(cacheKey);
    if (idbHit) {
      return { srtText: idbHit, source: 'indexeddb' };
    }

    const urlsToTry = Array.from(
      new Set([target.srtPath, target.srtUrl].filter((u): u is string => Boolean(u && u.trim())))
    );

    for (const url of urlsToTry) {
      const fetched = await this.fetchSrtWithRetry(url);
      if (fetched) {
        await this.putCachedSubtitle(cacheKey, fetched);
        return { srtText: fetched, source: 'network' };
      }
    }

    return { srtText: null, source: 'miss' };
  }
}

export const subtitleCacheStore = new SubtitleCacheStore();
