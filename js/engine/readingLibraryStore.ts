/**
 * PURPOSE: Phase 61 — IndexedDB Reading Library & Starter Samples Store (Zero DOM).
 * WHY THIS EXISTS: Persists imported EPUBs, PDFs, Web Articles, OCR scans, and pasted texts
 *                  offline in IndexedDB (linguaplay_reading_library) with QuotaExceededError
 *                  and Safari private-browsing guards, lazily loads starter Mandarin samples
 *                  from public/data/reading-samples.json (0.00 kB JS bloat), and stores
 *                  reader typography/theme preferences safely.
 */

import { readStorageJson, writeStorageJson } from './sharedUtils.ts';
import {
  DEFAULT_READING_PREFERENCES,
  sanitizeExternalLinkUrl,
  type ReadingChapter,
  type ReadingDocument,
  type ReadingPreferences,
  type ReadingProgress,
  type ReadingSourceKind
} from './readingTypes.ts';
import { computeReadingStats } from './readingTokenizer.ts';

const DB_NAME = 'linguaplay_reading_library';
const DB_VERSION = 1;
const STORE_NAME = 'documents';
const OPEN_TIMEOUT_MS = 1800;
const TX_TIMEOUT_MS = 2400;

const FALLBACK_STORAGE_KEY = 'linguaplay_reading_library_fallback_v1';
const PREFS_STORAGE_KEY = 'linguaplay_reading_prefs_v1';
const SAMPLES_URL = '/data/reading-samples.json';

export interface ReadingLibraryStoreOptions {
  fetchImpl?: typeof fetch;
  openTimeoutMs?: number;
  txTimeoutMs?: number;
}

const VALID_SOURCE_KINDS = new Set<ReadingSourceKind>(['epub', 'pdf', 'article', 'ocr', 'text']);

function isValidChapter(raw: unknown): raw is ReadingChapter {
  if (!raw || typeof raw !== 'object') return false;
  const c = raw as Record<string, unknown>;
  return (
    typeof c.id === 'string' &&
    c.id.length > 0 &&
    typeof c.title === 'string' &&
    Array.isArray(c.paragraphs) &&
    c.paragraphs.every((p) => typeof p === 'string')
  );
}

export function validateReadingDocument(raw: unknown): ReadingDocument | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  if (typeof d.id !== 'string' || !d.id.trim()) return null;
  if (typeof d.title !== 'string' || !d.title.trim()) return null;
  if (typeof d.sourceKind !== 'string' || !VALID_SOURCE_KINDS.has(d.sourceKind as ReadingSourceKind)) {
    return null;
  }
  if (!Array.isArray(d.chapters) || d.chapters.length === 0) return null;
  const chapters = d.chapters.filter(isValidChapter);
  if (chapters.length === 0) return null;

  const nowIso = new Date().toISOString();
  const rawProg = (d.progress && typeof d.progress === 'object'
    ? d.progress
    : {}) as Record<string, unknown>;
  const chapterIndex =
    typeof rawProg.chapterIndex === 'number' && Number.isFinite(rawProg.chapterIndex)
      ? Math.max(0, Math.min(chapters.length - 1, Math.floor(rawProg.chapterIndex)))
      : 0;
  const paragraphIndex =
    typeof rawProg.paragraphIndex === 'number' && Number.isFinite(rawProg.paragraphIndex)
      ? Math.max(0, Math.floor(rawProg.paragraphIndex))
      : 0;
  const scrollRatio =
    typeof rawProg.scrollRatio === 'number' && Number.isFinite(rawProg.scrollRatio)
      ? Math.max(0, Math.min(1, rawProg.scrollRatio))
      : 0;

  const rawStats = (d.stats && typeof d.stats === 'object'
    ? d.stats
    : null) as Record<string, unknown> | null;
  const computedStats =
    rawStats &&
    typeof rawStats.totalChars === 'number' &&
    typeof rawStats.hanziCount === 'number' &&
    typeof rawStats.uniqueWords === 'number' &&
    typeof rawStats.hskBand === 'string' &&
    typeof rawStats.estimatedMinutes === 'number'
      ? {
          totalChars: rawStats.totalChars,
          hanziCount: rawStats.hanziCount,
          uniqueWords: rawStats.uniqueWords,
          hskBand: rawStats.hskBand as ReadingDocument['stats']['hskBand'],
          estimatedMinutes: Math.max(1, rawStats.estimatedMinutes)
        }
      : computeReadingStats(chapters);

  return {
    id: d.id.trim(),
    title: d.title.trim().slice(0, 180),
    author: typeof d.author === 'string' && d.author.trim() ? d.author.trim().slice(0, 120) : undefined,
    sourceKind: d.sourceKind as ReadingSourceKind,
    sourceUrl: sanitizeExternalLinkUrl(typeof d.sourceUrl === 'string' ? d.sourceUrl : undefined),
    createdAt: typeof d.createdAt === 'string' && d.createdAt ? d.createdAt : nowIso,
    updatedAt: typeof d.updatedAt === 'string' && d.updatedAt ? d.updatedAt : nowIso,
    chapters,
    progress: {
      chapterIndex,
      paragraphIndex,
      scrollRatio,
      lastReadAt: typeof rawProg.lastReadAt === 'string' && rawProg.lastReadAt ? rawProg.lastReadAt : nowIso
    },
    stats: computedStats,
    isStarter: Boolean(d.isStarter)
  };
}

export class ReadingLibraryStore {
  private memoryDocs = new Map<string, ReadingDocument>();
  private listeners: Array<() => void> = [];
  private hydrated = false;
  private startersLoaded = false;
  private readonly options: ReadingLibraryStoreOptions;

  constructor(options: ReadingLibraryStoreOptions = {}) {
    this.options = options;
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  private openDB(): Promise<IDBDatabase | null> {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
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
            db.createObjectStore(STORE_NAME, { keyPath: 'id' });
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

  private async readAllFromIdb(): Promise<ReadingDocument[] | null> {
    const db = await this.openDB();
    if (!db) return null;
    const timeoutMs = this.options.txTimeoutMs ?? TX_TIMEOUT_MS;

    return new Promise((resolve) => {
      let settled = false;
      const finish = (docs: ReadingDocument[] | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try {
          db.close();
        } catch {
          // Ignore close error
        }
        resolve(docs);
      };

      const timer = setTimeout(() => finish(null), timeoutMs);
      try {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const rows = Array.isArray(req.result) ? req.result : [];
          const valid = rows
            .map((r) => validateReadingDocument(r))
            .filter((d): d is ReadingDocument => d !== null);
          finish(valid);
        };
        req.onerror = () => finish(null);
        tx.onerror = () => finish(null);
        tx.onabort = () => finish(null);
      } catch {
        finish(null);
      }
    });
  }

  private async writeDocToIdb(doc: ReadingDocument): Promise<boolean> {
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
        const putReq = store.put(doc);
        putReq.onerror = () => finish(false);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  private async deleteDocFromIdb(id: string): Promise<boolean> {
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
        const delReq = store.delete(id);
        delReq.onerror = () => finish(false);
        tx.oncomplete = () => finish(true);
        tx.onerror = () => finish(false);
        tx.onabort = () => finish(false);
      } catch {
        finish(false);
      }
    });
  }

  private persistFallbackLocalStorage(): boolean {
    const userDocs = Array.from(this.memoryDocs.values()).filter((d) => !d.isStarter);
    return writeStorageJson(FALLBACK_STORAGE_KEY, userDocs);
  }

  private hydrateFallbackLocalStorage() {
    const fallback = readStorageJson<unknown[]>(FALLBACK_STORAGE_KEY, []);
    if (!Array.isArray(fallback)) return;
    for (let i = 0; i < fallback.length; i++) {
      const valid = validateReadingDocument(fallback[i]);
      if (valid && !this.memoryDocs.has(valid.id)) {
        this.memoryDocs.set(valid.id, valid);
      }
    }
  }

  public async loadStarterSamples(): Promise<ReadingDocument[]> {
    if (this.startersLoaded) {
      return Array.from(this.memoryDocs.values()).filter((d) => d.isStarter);
    }
    const fetchFn = this.options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
    if (!fetchFn) return [];

    try {
      const res = await fetchFn(SAMPLES_URL, { credentials: 'same-origin' });
      if (!res.ok) return [];
      const ct = res.headers?.get?.('content-type') || '';
      if (/\btext\/html\b/i.test(ct)) return [];
      const json = (await res.json()) as { samples?: unknown[] };
      const rawList = Array.isArray(json?.samples) ? json.samples : [];
      const loaded: ReadingDocument[] = [];
      for (let i = 0; i < rawList.length; i++) {
        const valid = validateReadingDocument({
          ...(rawList[i] as Record<string, unknown>),
          isStarter: true
        });
        if (valid) {
          if (!this.memoryDocs.has(valid.id)) {
            this.memoryDocs.set(valid.id, valid);
          }
          loaded.push(this.memoryDocs.get(valid.id)!);
        }
      }
      this.startersLoaded = true;
      return loaded;
    } catch {
      return [];
    }
  }

  public async hydrate(): Promise<ReadingDocument[]> {
    if (!this.hydrated) {
      const idbDocs = await this.readAllFromIdb();
      if (idbDocs) {
        for (let i = 0; i < idbDocs.length; i++) {
          this.memoryDocs.set(idbDocs[i].id, idbDocs[i]);
        }
      }
      this.hydrateFallbackLocalStorage();
      await this.loadStarterSamples();
      this.hydrated = true;
      this.emit();
    }
    return this.getDocuments();
  }

  public getDocuments(): ReadingDocument[] {
    return Array.from(this.memoryDocs.values()).sort((a, b) => {
      // Recently read/updated user documents first, then starters
      if (Boolean(a.isStarter) !== Boolean(b.isStarter)) {
        return a.isStarter ? 1 : -1;
      }
      const aTime = Date.parse(a.progress?.lastReadAt || a.updatedAt || a.createdAt) || 0;
      const bTime = Date.parse(b.progress?.lastReadAt || b.updatedAt || b.createdAt) || 0;
      return bTime - aTime;
    });
  }

  public getDocumentById(id: string): ReadingDocument | null {
    return this.memoryDocs.get(id) || null;
  }

  public async saveDocument(
    doc: ReadingDocument
  ): Promise<{ doc: ReadingDocument; persisted: 'indexeddb' | 'localStorage' | 'memory' }> {
    const validated = validateReadingDocument(doc);
    if (!validated) {
      throw new Error('Invalid reading document.');
    }
    const updated: ReadingDocument = {
      ...validated,
      updatedAt: new Date().toISOString()
    };
    this.memoryDocs.set(updated.id, updated);

    const idbOk = await this.writeDocToIdb(updated);
    let persisted: 'indexeddb' | 'localStorage' | 'memory' = idbOk ? 'indexeddb' : 'memory';
    if (!idbOk) {
      const lsOk = this.persistFallbackLocalStorage();
      if (lsOk) persisted = 'localStorage';
    }
    this.emit();
    return { doc: updated, persisted };
  }

  public async updateProgress(
    docId: string,
    patch: Partial<ReadingProgress>
  ): Promise<ReadingDocument | null> {
    const existing = this.memoryDocs.get(docId);
    if (!existing) return null;

    const chapterIndex =
      typeof patch.chapterIndex === 'number'
        ? Math.max(0, Math.min(existing.chapters.length - 1, Math.floor(patch.chapterIndex)))
        : existing.progress.chapterIndex;
    const paragraphIndex =
      typeof patch.paragraphIndex === 'number'
        ? Math.max(0, Math.floor(patch.paragraphIndex))
        : existing.progress.paragraphIndex;
    const scrollRatio =
      typeof patch.scrollRatio === 'number' && Number.isFinite(patch.scrollRatio)
        ? Math.max(0, Math.min(1, patch.scrollRatio))
        : existing.progress.scrollRatio;

    const updated: ReadingDocument = {
      ...existing,
      updatedAt: new Date().toISOString(),
      progress: {
        chapterIndex,
        paragraphIndex,
        scrollRatio,
        lastReadAt: new Date().toISOString()
      }
    };
    this.memoryDocs.set(docId, updated);
    const idbOk = await this.writeDocToIdb(updated);
    if (!idbOk && !updated.isStarter) {
      this.persistFallbackLocalStorage();
    }
    this.emit();
    return updated;
  }

  public async deleteDocument(docId: string): Promise<boolean> {
    const existed = this.memoryDocs.delete(docId);
    await this.deleteDocFromIdb(docId);
    this.persistFallbackLocalStorage();
    if (existed) this.emit();
    return existed;
  }

  public getPreferences(): ReadingPreferences {
    const saved = readStorageJson<Partial<ReadingPreferences> | null>(PREFS_STORAGE_KEY, null);
    if (!saved || typeof saved !== 'object') {
      return { ...DEFAULT_READING_PREFERENCES };
    }
    return {
      theme:
        saved.theme === 'daylight' || saved.theme === 'sepia' || saved.theme === 'dark'
          ? saved.theme
          : DEFAULT_READING_PREFERENCES.theme,
      fontSize:
        saved.fontSize === 'sm' ||
        saved.fontSize === 'md' ||
        saved.fontSize === 'lg' ||
        saved.fontSize === 'xl'
          ? saved.fontSize
          : DEFAULT_READING_PREFERENCES.fontSize,
      rubyMode:
        saved.rubyMode === 'off' || saved.rubyMode === 'unknown' || saved.rubyMode === 'all'
          ? saved.rubyMode
          : DEFAULT_READING_PREFERENCES.rubyMode,
      highlightIPlusOne:
        typeof saved.highlightIPlusOne === 'boolean'
          ? saved.highlightIPlusOne
          : DEFAULT_READING_PREFERENCES.highlightIPlusOne,
      ttsRate:
        typeof saved.ttsRate === 'number' && saved.ttsRate >= 0.6 && saved.ttsRate <= 1.5
          ? saved.ttsRate
          : DEFAULT_READING_PREFERENCES.ttsRate
    };
  }

  public savePreferences(patch: Partial<ReadingPreferences>): ReadingPreferences {
    const next: ReadingPreferences = {
      ...this.getPreferences(),
      ...patch
    };
    writeStorageJson(PREFS_STORAGE_KEY, next);
    this.emit();
    return next;
  }
}

export const readingLibraryStore = new ReadingLibraryStore();
