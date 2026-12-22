/**
 * PURPOSE: Main-thread RPC bridge to lexiconWorker.ts.
 * WHY THIS EXISTS: Provides typed async access to off-thread lexicon loading and batch
 *                  subtitle segmentation with graceful fallback in non-browser runtimes.
 */

import { PackedDictEntry } from './lexiconCodec.ts';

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

class LexiconWorkerClient {
  private worker: Worker | null = null;
  private ready = false;
  private readyInfo: WorkerReadyInfo | null = null;
  private nextRequestId = 1;
  private pending = new Map<number, (payload: WorkerInboundMessage) => void>();
  private readyPromise: Promise<WorkerReadyInfo> | null = null;
  private resolveReady: ((info: WorkerReadyInfo) => void) | null = null;
  private rejectReady: ((err: Error) => void) | null = null;

  isSupported(): boolean {
    return typeof window !== 'undefined' && typeof Worker !== 'undefined';
  }

  isReady(): boolean {
    return this.ready;
  }

  getReadyInfo(): WorkerReadyInfo | null {
    return this.readyInfo;
  }

  private async fetchLexiconBufferOnMainThread(url: string, attempts = 2): Promise<ArrayBuffer> {
    let lastError: unknown = null;
    for (let i = 0; i < attempts; i++) {
      try {
        const res = await fetch(url, { credentials: 'same-origin' });
        if (!res.ok) {
          throw new Error(`Lexicon HTTP ${res.status}`);
        }
        return await res.arrayBuffer();
      } catch (err) {
        lastError = err;
        if (i < attempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, 400 * (i + 1)));
        }
      }
    }
    if (typeof caches !== 'undefined') {
      try {
        const cached = await caches.match(url);
        if (cached && cached.ok) {
          return await cached.arrayBuffer();
        }
      } catch {
        // Ignore Cache API errors
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Lexicon load failed'));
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

    let attemptedMainThreadTransfer = false;

    this.readyPromise = new Promise<WorkerReadyInfo>((resolve, reject) => {
      this.resolveReady = resolve;
      this.rejectReady = (err) => {
        this.readyPromise = null;
        reject(err);
      };
    });

    try {
      this.worker = new Worker(new URL('../workers/lexiconWorker.ts', import.meta.url), {
        type: 'module',
        credentials: 'same-origin'
      });

      this.worker.onmessage = (event: MessageEvent<WorkerInboundMessage>) => {
        const msg = event.data;
        if (!msg) return;

        if (msg.type === 'READY') {
          this.ready = true;
          this.readyInfo = {
            source: msg.source,
            entryCount: msg.entryCount,
            nodeCount: msg.nodeCount,
            durationMs: msg.durationMs
          };
          this.resolveReady?.(this.readyInfo);
          return;
        }

        if (msg.type === 'ERROR') {
          // Safari/WebKit module workers behind auth proxies can fail worker-context fetch();
          // recover seamlessly by fetching with page credentials and transferring the buffer zero-copy.
          if (!attemptedMainThreadTransfer && this.worker) {
            attemptedMainThreadTransfer = true;
            void this.fetchLexiconBufferOnMainThread(resolvedUrl)
              .then((buffer) => {
                this.worker?.postMessage(
                  { type: 'INIT_BUFFER', buffer, curatedWords },
                  [buffer]
                );
              })
              .catch((fetchErr) => {
                const detail = fetchErr instanceof Error ? fetchErr.message : String(fetchErr);
                this.rejectReady?.(new Error(msg.message || detail || 'Worker lexicon initialization failed'));
              });
            return;
          }
          this.rejectReady?.(new Error(msg.message || 'Worker lexicon initialization failed'));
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
        this.rejectReady?.(new Error(err.message || 'Lexicon worker crashed'));
      };

      this.worker.postMessage({ type: 'INIT', url: resolvedUrl, curatedWords });
    } catch (err) {
      this.rejectReady?.(err instanceof Error ? err : new Error(String(err)));
    }

    return this.readyPromise;
  }

  prepareSubtitles(
    subtitles: Array<{ id: number; text: string }>
  ): Promise<PreparedSubtitlesPayload> {
    if (!this.worker || !this.ready) {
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
    if (!this.worker || !this.ready) {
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
    if (!this.worker || !this.ready || !query.trim()) {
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
