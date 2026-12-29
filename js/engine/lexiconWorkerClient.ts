/**
 * PURPOSE: Main-thread RPC bridge to lexiconWorker.ts with resilient Safari/WebKit recovery.
 * WHY THIS EXISTS: Provides typed async access to off-thread lexicon loading and batch
 *                  subtitle segmentation, with exponential backoff retries, Cache Storage
 *                  recovery, and a time-sliced main-thread fallback if WebKit blocks or
 *                  crashes the module worker (preventing premature fallback to 19-word mode).
 */

import { TokenTrie } from '../tokenTrie.ts';
import { SegmentationPostProcessor } from '../segmentationPostProcessor.ts';
import { decodeLexiconBinary, encodeLexiconBinary, PackedDictEntry } from './lexiconCodec.ts';
import { readCachedLexicon, writeCachedLexicon } from './lexiconCache.ts';
import { HANZI_RE } from './sharedUtils.ts';

export interface WorkerReadyInfo {
  source: 'indexeddb' | 'network';
  entryCount: number;
  nodeCount: number;
  durationMs: number;
}

export interface PreparedSubtitlesPayload {
  tokensById: Record<number, string[]>;
  entries: Record<string, PackedDictEntry>;
  durationMs: number;
}

export interface LexiconSearchHit {
  token: string;
  entry: PackedDictEntry;
}

type WorkerInboundMessage =
  | ({ type: 'READY' } & WorkerReadyInfo)
  | { type: 'ERROR'; message?: string }
  | ({ type: 'SUBTITLES_PREPARED'; requestId: number } & PreparedSubtitlesPayload)
  | { type: 'LOOKUP_RESULT'; requestId: number; entry?: PackedDictEntry | null }
  | { type: 'SEARCH_RESULT'; requestId: number; results: LexiconSearchHit[] };

export interface LexiconClientOptions {
  fetchBackoffMs?: number[];
  workerBootTimeoutMs?: number;
  workerRetryDelayMs?: number;
  minFullEntryCount?: number;
  createWorker?: () => Worker;
  fetchImpl?: typeof fetch;
}

const DEFAULT_FETCH_BACKOFF_MS = [400, 800, 1500, 2500];
const DEFAULT_WORKER_BOOT_TIMEOUT_MS = 18000;
const DEFAULT_WORKER_RETRY_DELAY_MS = 600;
const DEFAULT_MIN_FULL_ENTRY_COUNT = 1000;

function isHtmlContentType(contentType: string | null): boolean {
  return Boolean(contentType && /\btext\/html\b/i.test(contentType));
}

export function looksLikeJsonObjectBuffer(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < Math.min(bytes.length, 64); i++) {
    const b = bytes[i];
    // Skip UTF-8 BOM and ASCII whitespace
    if (i === 0 && bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
      i = 2;
      continue;
    }
    if (b === 0x20 || b === 0x09 || b === 0x0a || b === 0x0d) continue;
    return b === 0x7b; // '{'
  }
  return false;
}

function stripPinyinMarks(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ü/g, 'u')
    .replace(/[1-5]/g, '')
    .replace(/\s+/g, '');
}

export class LexiconWorkerClient {
  private worker: Worker | null = null;
  private ready = false;
  private localMode = false;
  private readyInfo: WorkerReadyInfo | null = null;
  private nextRequestId = 1;
  private pending = new Map<number, (payload: WorkerInboundMessage) => void>();
  private readyPromise: Promise<WorkerReadyInfo> | null = null;
  private resolveReady: ((info: WorkerReadyInfo) => void) | null = null;
  private rejectReady: ((err: Error) => void) | null = null;

  // Time-sliced main-thread fallback structures (only hydrated if Web Worker crashes/blocks)
  private localDict = new Map<string, PackedDictEntry>();
  private localTrie = new TokenTrie();
  private localPostProcessor = new SegmentationPostProcessor();

  private readonly options: LexiconClientOptions;

  constructor(options: LexiconClientOptions = {}) {
    this.options = options;
  }

  isSupported(): boolean {
    return typeof window !== 'undefined' && typeof Worker !== 'undefined';
  }

  isReady(): boolean {
    return this.ready;
  }

  isLocalFallbackActive(): boolean {
    return this.localMode;
  }

  getReadyInfo(): WorkerReadyInfo | null {
    return this.readyInfo;
  }

  private terminateWorker(): void {
    if (this.worker) {
      try {
        this.worker.onmessage = null;
        this.worker.onerror = null;
        this.worker.terminate();
      } catch {
        // Ignore worker termination errors
      }
      this.worker = null;
    }
  }

  private createDefaultWorker(): Worker {
    if (this.options.createWorker) {
      return this.options.createWorker();
    }
    return new Worker(new URL('../workers/lexiconWorker.ts', import.meta.url), {
      type: 'module',
      credentials: 'same-origin'
    });
  }

  public async fetchLexiconBufferOnMainThread(url: string, attempts?: number): Promise<ArrayBuffer> {
    const backoff = this.options.fetchBackoffMs ?? DEFAULT_FETCH_BACKOFF_MS;
    const totalAttempts = attempts ?? backoff.length + 1;
    const fetchFn = this.options.fetchImpl ?? fetch;
    let lastError: unknown = null;

    for (let i = 0; i < totalAttempts; i++) {
      try {
        const res = await fetchFn(url, { credentials: 'same-origin' });
        if (!res.ok) {
          throw new Error(`Lexicon HTTP ${res.status}`);
        }
        if (isHtmlContentType(res.headers?.get?.('content-type') || null)) {
          throw new Error('Lexicon response was HTML instead of JSON');
        }
        const buffer = await res.arrayBuffer();
        if (!looksLikeJsonObjectBuffer(buffer)) {
          throw new Error('Lexicon payload is not a JSON object');
        }
        return buffer;
      } catch (err) {
        lastError = err;
        if (i < totalAttempts - 1) {
          const delayMs = backoff[Math.min(i, backoff.length - 1)] ?? 400;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }
    }

    if (typeof caches !== 'undefined') {
      try {
        const cached = await caches.match(url);
        if (cached && cached.ok && !isHtmlContentType(cached.headers?.get?.('content-type') || null)) {
          const buffer = await cached.arrayBuffer();
          if (looksLikeJsonObjectBuffer(buffer)) {
            return buffer;
          }
        }
      } catch {
        // Ignore Cache API errors
      }
    }

    throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Lexicon load failed'));
  }

  private async hydrateLocalFallback(
    resolvedUrl: string,
    curatedWords: Array<[string, PackedDictEntry]>
  ): Promise<WorkerReadyInfo> {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const minEntries = this.options.minFullEntryCount ?? DEFAULT_MIN_FULL_ENTRY_COUNT;

    const curatedMap = new Map<string, PackedDictEntry>();
    curatedWords.forEach(([w, e]) => curatedMap.set(w, e));

    this.localDict.clear();
    curatedMap.forEach((val, key) => this.localDict.set(key, val));

    let source: 'indexeddb' | 'network' = 'network';
    let loadedFromCache = false;

    try {
      const cached = await readCachedLexicon();
      if (cached) {
        const decoded = decodeLexiconBinary(cached.buffer);
        if (decoded && decoded.size >= minEntries) {
          decoded.forEach((val, key) => {
            if (!curatedMap.has(key)) this.localDict.set(key, val);
          });
          source = 'indexeddb';
          loadedFromCache = true;
        }
      }
    } catch {
      // Fall through to network fetch
    }

    if (!loadedFromCache) {
      const buffer = await this.fetchLexiconBufferOnMainThread(resolvedUrl);
      const text = new TextDecoder('utf-8').decode(buffer);
      let rawData: Record<string, unknown> | null = JSON.parse(text) as Record<string, unknown>;
      if (typeof rawData !== 'object' || rawData === null || Array.isArray(rawData)) {
        throw new Error('Invalid lexicon format: root is not an object');
      }

      for (const word in rawData) {
        if (!Object.prototype.hasOwnProperty.call(rawData, word) || curatedMap.has(word)) continue;
        const info = rawData[word];
        if (Array.isArray(info) && info.length >= 2 && typeof info[0] === 'string' && typeof info[1] === 'string') {
          const pos = typeof info[2] === 'string' && info[2] !== 'unknown' ? info[2] : undefined;
          this.localDict.set(word, { pinyin: info[0], meaning: info[1], pos });
        } else if (typeof info === 'object' && info !== null) {
          const obj = info as PackedDictEntry;
          if (obj.pinyin && obj.meaning) {
            this.localDict.set(word, obj);
          }
        }
      }
      // Release large raw JSON before Trie build
      rawData = null;
      await new Promise((resolve) => setTimeout(resolve, 0));
    }

    if (this.localDict.size < minEntries) {
      throw new Error(`Incomplete lexicon payload (${this.localDict.size} entries)`);
    }

    // Time-sliced Trie build keeps Safari/iOS UI responsive at 60fps
    this.localTrie.clear();
    const keys = Array.from(this.localDict.keys());
    const chunkSize = 4000;
    for (let i = 0; i < keys.length; i += chunkSize) {
      const end = Math.min(keys.length, i + chunkSize);
      for (let j = i; j < end; j++) {
        this.localTrie.insert(keys[j]);
      }
      if (end < keys.length) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    }

    this.localMode = true;
    this.ready = true;

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const info: WorkerReadyInfo = {
      source,
      entryCount: this.localDict.size,
      nodeCount: this.localTrie.getNodeCount(),
      durationMs: Math.max(0, Math.round(now - startedAt))
    };
    this.readyInfo = info;

    if (!loadedFromCache) {
      setTimeout(() => {
        try {
          const binary = encodeLexiconBinary(this.localDict);
          void writeCachedLexicon(binary, this.localDict.size);
        } catch {
          // Non-fatal under storage quota pressure
        }
      }, 600);
    }

    return info;
  }

  init(url: string, curatedWords: Array<[string, PackedDictEntry]>): Promise<WorkerReadyInfo> {
    if (this.readyPromise) return this.readyPromise;
    if (!this.isSupported()) {
      return Promise.reject(new Error('Web Workers not supported in this runtime'));
    }

    const resolvedUrl = (() => {
      try {
        return new URL(url, window.location.href).href;
      } catch {
        return url;
      }
    })();

    const bootTimeoutMs = this.options.workerBootTimeoutMs ?? DEFAULT_WORKER_BOOT_TIMEOUT_MS;
    const workerRetryDelayMs = this.options.workerRetryDelayMs ?? DEFAULT_WORKER_RETRY_DELAY_MS;

    let settled = false;
    let attemptedMainThreadTransfer = false;
    let workerRetried = false;
    let fallbackStarted = false;
    let bootTimer: ReturnType<typeof setTimeout> | null = null;

    const clearBootTimer = () => {
      if (bootTimer) {
        clearTimeout(bootTimer);
        bootTimer = null;
      }
    };

    const finishSuccess = (info: WorkerReadyInfo) => {
      if (settled) return;
      settled = true;
      clearBootTimer();
      this.ready = true;
      this.readyInfo = info;
      this.resolveReady?.(info);
    };

    const finishFailure = (err: Error) => {
      if (settled) return;
      settled = true;
      clearBootTimer();
      this.readyPromise = null;
      this.rejectReady?.(err);
    };

    const engageLocalFallback = (reason: string) => {
      if (settled || fallbackStarted) return;
      fallbackStarted = true;
      clearBootTimer();
      this.terminateWorker();

      void this.hydrateLocalFallback(resolvedUrl, curatedWords)
        .then((info) => {
          finishSuccess(info);
        })
        .catch((fallbackErr) => {
          const detail = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          finishFailure(new Error(detail || reason || 'Lexicon initialization failed'));
        });
    };

    const spawnWorker = () => {
      if (settled || fallbackStarted) return;
      clearBootTimer();
      this.terminateWorker();

      bootTimer = setTimeout(() => {
        engageLocalFallback('Lexicon worker boot timed out');
      }, bootTimeoutMs);

      try {
        this.worker = this.createDefaultWorker();

        this.worker.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
          const msg = event.data;
          if (!msg) return;

          if (msg.type === 'READY') {
            this.localMode = false;
            finishSuccess({
              source: msg.source,
              entryCount: msg.entryCount,
              nodeCount: msg.nodeCount,
              durationMs: msg.durationMs
            });
            return;
          }

          if (msg.type === 'ERROR') {
            // Safari/WebKit module workers behind auth proxies can fail worker-context fetch();
            // recover seamlessly by fetching with page credentials and transferring the buffer zero-copy.
            if (!attemptedMainThreadTransfer && this.worker) {
              attemptedMainThreadTransfer = true;
              clearBootTimer();
              bootTimer = setTimeout(() => {
                engageLocalFallback(msg.message || 'Lexicon worker buffer init timed out');
              }, bootTimeoutMs);

              void this.fetchLexiconBufferOnMainThread(resolvedUrl)
                .then((buffer) => {
                  if (settled || fallbackStarted) return;
                  if (this.worker) {
                    this.worker.postMessage(
                      { type: 'INIT_BUFFER', buffer, curatedWords },
                      [buffer]
                    );
                  } else {
                    engageLocalFallback(msg.message || 'Lexicon worker unavailable');
                  }
                })
                .catch((fetchErr) => {
                  const detail = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
                  engageLocalFallback(detail || msg.message || 'Worker lexicon initialization failed');
                });
              return;
            }
            engageLocalFallback(msg.message || 'Worker lexicon initialization failed');
            return;
          }

          if (
            msg.type === 'SUBTITLES_PREPARED' ||
            msg.type === 'LOOKUP_RESULT' ||
            msg.type === 'SEARCH_RESULT'
          ) {
            const resolver = this.pending.get(msg.requestId);
            if (resolver) {
              this.pending.delete(msg.requestId);
              resolver(msg);
            }
          }
        };

        this.worker.onerror = (err) => {
          const errMsg = err?.message || 'Lexicon worker crashed';
          // If the worker crashed mid-session after already being ready, keep future queries safe.
          if (settled) {
            return;
          }
          if (!workerRetried) {
            workerRetried = true;
            clearBootTimer();
            this.terminateWorker();
            setTimeout(() => {
              spawnWorker();
            }, workerRetryDelayMs);
            return;
          }
          engageLocalFallback(errMsg);
        };

        this.worker.postMessage({ type: 'INIT', url: resolvedUrl, curatedWords });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        engageLocalFallback(msg);
      }
    };

    this.readyPromise = new Promise<WorkerReadyInfo>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = reject;
    });

    spawnWorker();
    return this.readyPromise;
  }

  private prepareSubtitlesLocal(
    subtitles: Array<{ id: number; text: string }>
  ): PreparedSubtitlesPayload {
    const startedAt = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const tokensById: Record<number, string[]> = {};
    const entries: Record<string, PackedDictEntry> = {};

    for (let i = 0; i < subtitles.length; i++) {
      const sub = subtitles[i];
      const rawTokens = this.localTrie.segment(sub.text);
      const refined = this.localPostProcessor.process(rawTokens);
      tokensById[sub.id] = refined;

      for (let j = 0; j < refined.length; j++) {
        const token = refined[j];
        if (!entries[token]) {
          const found = this.localDict.get(token);
          if (found) {
            entries[token] = found;
          }
        }
      }
    }

    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    return {
      tokensById,
      entries,
      durationMs: Math.max(0, Math.round(now - startedAt))
    };
  }

  private searchLocal(rawQuery: string, limit: number): LexiconSearchHit[] {
    const query = rawQuery.trim();
    if (!query) return [];

    const maxResults = Math.max(1, Math.min(40, limit || 24));
    const hasCjk = HANZI_RE.test(query);
    const qLower = query.toLowerCase();
    const qPinyin = stripPinyinMarks(query);
    const escapedEn = qLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const enWordRegex = !hasCjk && qLower.length >= 2 ? new RegExp(`\\b${escapedEn}\\b`, 'i') : null;

    const scored: Array<{ token: string; entry: PackedDictEntry; score: number }> = [];

    this.localDict.forEach((entry, token) => {
      let score = 0;

      if (hasCjk) {
        if (token === query) {
          score = 1000;
        } else if (token.startsWith(query)) {
          score = 650 - token.length * 10;
        } else if (token.includes(query)) {
          score = 350 - token.length * 10;
        }
      } else {
        const pyNorm = stripPinyinMarks(entry.pinyin || '');
        if (qPinyin.length >= 2) {
          if (pyNorm === qPinyin) {
            score = Math.max(score, 820 - token.length * 12);
          } else if (pyNorm.startsWith(qPinyin)) {
            score = Math.max(score, 520 - token.length * 10);
          }
        }

        const meaningLower = (entry.meaning || '').toLowerCase();
        if (meaningLower) {
          if (enWordRegex && enWordRegex.test(meaningLower)) {
            const idx = meaningLower.search(enWordRegex);
            const posBonus = idx < 18 ? 140 : idx < 45 ? 60 : 0;
            score = Math.max(score, 580 + posBonus - token.length * 18);
          } else if (qLower.length >= 3 && meaningLower.includes(qLower)) {
            score = Math.max(score, 260 - token.length * 12);
          }
        }
      }

      if (score > 0) {
        if (entry.hsk) {
          score += (7 - Math.min(6, entry.hsk)) * 45;
        }
        if (/^surname\b/i.test(entry.meaning || '') && !entry.meaning.includes(';')) {
          score -= 180;
        }
        scored.push({ token, entry, score });
      }
    });

    scored.sort((a, b) => b.score - a.score || a.token.length - b.token.length);
    return scored.slice(0, maxResults).map((s) => ({
      token: s.token,
      entry: s.entry
    }));
  }

  prepareSubtitles(
    subtitles: Array<{ id: number; text: string }>
  ): Promise<PreparedSubtitlesPayload> {
    if (!this.ready) {
      return Promise.reject(new Error('Lexicon worker not ready'));
    }
    if (this.localMode) {
      return Promise.resolve(this.prepareSubtitlesLocal(subtitles));
    }
    if (!this.worker) {
      return Promise.reject(new Error('Lexicon worker not ready'));
    }

    const requestId = this.nextRequestId++;
    return new Promise((resolve) => {
      this.pending.set(requestId, (msg) => {
        if (msg.type === 'SUBTITLES_PREPARED') {
          resolve({
            tokensById: msg.tokensById,
            entries: msg.entries,
            durationMs: msg.durationMs
          });
        }
      });
      this.worker!.postMessage({
        type: 'PREPARE_SUBTITLES',
        requestId,
        subtitles
      });
    });
  }

  lookup(token: string): Promise<PackedDictEntry | null> {
    if (!this.ready) {
      return Promise.resolve(null);
    }
    if (this.localMode) {
      return Promise.resolve(this.localDict.get(token) || null);
    }
    if (!this.worker) {
      return Promise.resolve(null);
    }
    const requestId = this.nextRequestId++;
    return new Promise((resolve) => {
      this.pending.set(requestId, (msg) => {
        resolve(msg.type === 'LOOKUP_RESULT' ? msg.entry || null : null);
      });
      this.worker!.postMessage({ type: 'LOOKUP', requestId, token });
    });
  }

  search(query: string, limit = 24): Promise<LexiconSearchHit[]> {
    if (!this.ready || !query.trim()) {
      return Promise.resolve([]);
    }
    if (this.localMode) {
      return Promise.resolve(this.searchLocal(query, limit));
    }
    if (!this.worker) {
      return Promise.resolve([]);
    }
    const requestId = this.nextRequestId++;
    return new Promise((resolve) => {
      this.pending.set(requestId, (msg) => {
        resolve(msg.type === 'SEARCH_RESULT' ? msg.results || [] : []);
      });
      this.worker!.postMessage({ type: 'SEARCH', requestId, query, limit });
    });
  }
}

export const lexiconWorkerClient = new LexiconWorkerClient();
