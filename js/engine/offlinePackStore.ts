/**
 * PURPOSE: Phase 52 — Offline PWA Lesson Pack Caching Engine (Zero DOM).
 * WHY THIS EXISTS: Gives learners explicit per-lesson offline caching via Cache API
 *                  (linguaplay-lesson-packs-v1) + localStorage manifest (linguaplay_offline_packs_v1)
 *                  plus bounded Hanzi stroke pre-warming into IndexedDB, with honest partial/CORS
 *                  reporting and full offline playback hydration.
 */

import type { CuratedLesson } from '../data/lessonCatalog.ts';
import { loadHanziStrokeData } from './hanziStrokeLoader.ts';
import { extractHanziChars } from './sharedUtils.ts';

export const OFFLINE_PACK_CACHE_NAME = 'linguaplay-lesson-packs-v1';
export const OFFLINE_PACK_MANIFEST_KEY = 'linguaplay_offline_packs_v1';
export const MAX_STROKES_TO_PREWARM = 80;
export const PARTIAL_STREAM_NOTE = 'Transcript & strokes cached (stream requires network)';
export const YOUTUBE_PARTIAL_STREAM_NOTE =
  'Transcript & strokes cached · YouTube stream requires internet';

export type OfflinePackState = 'not-saved' | 'saving' | 'saved' | 'partial' | 'error';

export interface OfflinePackManifestEntry {
  lessonId: string;
  title: string;
  status: OfflinePackState;
  bytesEstimate: number;
  srtCached: boolean;
  mediaCached: boolean;
  strokesWarmed: number;
  note?: string;
  savedAt: string;
}

export interface OfflineStorageSummary {
  savedCount: number;
  totalBytes: number;
  formattedSize: string;
  entries: OfflinePackManifestEntry[];
}

export interface OfflinePackCacheLike {
  put(request: string, response: Response): Promise<void>;
  match(request: string): Promise<Response | undefined>;
  delete(request: string): Promise<boolean>;
}

export interface OfflinePackCacheStorageLike {
  open(cacheName: string): Promise<OfflinePackCacheLike>;
  delete(cacheName: string): Promise<boolean>;
}

export interface OfflinePackStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface OfflinePackDeps {
  cacheStorage?: OfflinePackCacheStorageLike | null;
  storage?: OfflinePackStorageLike | null;
  fetchFn?: typeof fetch;
  warmStroke?: (char: string) => Promise<unknown>;
  isOnline?: () => boolean;
}

export function buildPackSrtKey(lessonId: string): string {
  return `https://linguaplay.offline/packs/${encodeURIComponent(lessonId)}/subtitles.srt`;
}

export function buildPackMediaKey(lessonId: string): string {
  return `https://linguaplay.offline/packs/${encodeURIComponent(lessonId)}/media`;
}

export function extractUniqueHanziChars(text: string, limit = MAX_STROKES_TO_PREWARM): string[] {
  if (!text) return [];
  const unique = new Set<string>();
  const matches = extractHanziChars(text);
  for (let i = 0; i < matches.length; i++) {
    unique.add(matches[i]);
    if (unique.size >= limit) break;
  }
  return Array.from(unique);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return text.length * 2;
}

export class OfflinePackStore {
  private manifest: Record<string, OfflinePackManifestEntry> = {};
  private listeners: Array<() => void> = [];
  private activeControllers: Map<string, AbortController> = new Map();
  private resolvedObjectUrls: Map<string, string> = new Map();
  private deps: OfflinePackDeps;

  constructor(deps: OfflinePackDeps = {}) {
    this.deps = deps;
    this.loadManifest();
  }

  private getStorage(): OfflinePackStorageLike | null {
    if (this.deps.storage !== undefined) return this.deps.storage;
    if (typeof window === 'undefined') return null;
    try {
      return window.localStorage ?? null;
    } catch {
      return null;
    }
  }

  private getCacheStorage(): OfflinePackCacheStorageLike | null {
    if (this.deps.cacheStorage !== undefined) return this.deps.cacheStorage;
    try {
      if (typeof caches !== 'undefined') {
        return caches as unknown as OfflinePackCacheStorageLike;
      }
    } catch {
      return null;
    }
    return null;
  }

  private getFetch(): typeof fetch | null {
    if (this.deps.fetchFn) return this.deps.fetchFn;
    if (typeof fetch === 'function') return fetch.bind(globalThis);
    return null;
  }

  private isNavigatorOnline(): boolean {
    if (this.deps.isOnline) return this.deps.isOnline();
    if (typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean') {
      return navigator.onLine;
    }
    return true;
  }

  private loadManifest() {
    const storage = this.getStorage();
    if (!storage) return;
    try {
      const raw = storage.getItem(OFFLINE_PACK_MANIFEST_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, OfflinePackManifestEntry>;
      if (parsed && typeof parsed === 'object') {
        for (const [id, entry] of Object.entries(parsed)) {
          if (!entry || typeof entry.lessonId !== 'string') continue;
          // Any interrupted 'saving' state from a closed tab resets to not-saved
          if (entry.status === 'saving') continue;
          this.manifest[id] = entry;
        }
      }
    } catch {
      // Ignore malformed manifest
    }
  }

  private persistManifest() {
    const storage = this.getStorage();
    if (storage) {
      try {
        storage.setItem(OFFLINE_PACK_MANIFEST_KEY, JSON.stringify(this.manifest));
      } catch {
        // Ignore storage quota errors
      }
    }
    this.emit();
  }

  private emit() {
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  getOfflinePackStatus(lessonId: string): OfflinePackManifestEntry {
    const existing = this.manifest[lessonId];
    if (existing) return { ...existing };
    return {
      lessonId,
      title: '',
      status: 'not-saved',
      bytesEstimate: 0,
      srtCached: false,
      mediaCached: false,
      strokesWarmed: 0,
      savedAt: ''
    };
  }

  getOfflineStorageSummary(): OfflineStorageSummary {
    const entries = Object.values(this.manifest).filter(
      (e) => e.status === 'saved' || e.status === 'partial'
    );
    const totalBytes = entries.reduce((sum, e) => sum + (Number(e.bytesEstimate) || 0), 0);
    return {
      savedCount: entries.length,
      totalBytes,
      formattedSize: formatBytes(totalBytes),
      entries: entries.map((e) => ({ ...e }))
    };
  }

  cancelSave(lessonId: string) {
    const ctrl = this.activeControllers.get(lessonId);
    if (ctrl) {
      ctrl.abort();
      this.activeControllers.delete(lessonId);
    }
  }

  /**
   * Explicitly caches a local audio/video Blob under the lesson's offline media key
   * so imported MP3/M4A/WAV podcasts remain playable offline and across page reloads.
   */
  async cacheLocalMediaBlob(
    lessonId: string,
    file: Blob,
    title = 'Audio Lesson',
    srtText?: string
  ): Promise<OfflinePackManifestEntry> {
    const cacheStorage = this.getCacheStorage();
    let mediaCached = false;
    let srtCached = false;
    let totalBytes = 0;

    if (cacheStorage) {
      try {
        const cache = await cacheStorage.open(OFFLINE_PACK_CACHE_NAME);
        const mediaResp = new Response(file, {
          status: 200,
          headers: {
            'Content-Type': file.type || 'audio/mpeg',
            'Content-Length': String(file.size)
          }
        });
        await cache.put(buildPackMediaKey(lessonId), mediaResp);
        mediaCached = true;
        totalBytes += file.size;

        if (srtText) {
          const srtResp = new Response(srtText, {
            status: 200,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' }
          });
          await cache.put(buildPackSrtKey(lessonId), srtResp);
          srtCached = true;
          totalBytes += utf8ByteLength(srtText);
        }
      } catch {
        // Ignore cache write errors under strict storage policies
      }
    }

    const entry: OfflinePackManifestEntry = {
      lessonId,
      title,
      status: mediaCached ? 'saved' : srtCached ? 'partial' : 'not-saved',
      bytesEstimate: totalBytes,
      srtCached,
      mediaCached,
      strokesWarmed: 0,
      note: mediaCached ? undefined : 'Local audio cached for current session only',
      savedAt: new Date().toISOString()
    };

    if (entry.status !== 'not-saved') {
      this.manifest[lessonId] = entry;
      this.persistManifest();
    }

    return entry;
  }

  /**
   * Explicitly saves a lesson pack offline:
   *  1. Caches SRT/transcript text in Cache API.
   *  2. Attempts to cache media asset in Cache API (skipping gracefully on CORS/opaque with honest note).
   *  3. Pre-warms bounded unique Hanzi stroke vectors into IndexedDB.
   */
  async saveLessonOffline(
    lesson: CuratedLesson,
    options: { signal?: AbortSignal; localMediaFile?: Blob | null } = {}
  ): Promise<OfflinePackManifestEntry> {
    this.cancelSave(lesson.id);
    const controller = new AbortController();
    this.activeControllers.set(lesson.id, controller);

    if (options.signal) {
      if (options.signal.aborted) controller.abort();
      else options.signal.addEventListener('abort', () => controller.abort(), { once: true });
    }

    const prevEntry = this.manifest[lesson.id];
    this.manifest[lesson.id] = {
      lessonId: lesson.id,
      title: lesson.title,
      status: 'saving',
      bytesEstimate: prevEntry?.bytesEstimate || 0,
      srtCached: prevEntry?.srtCached || false,
      mediaCached: prevEntry?.mediaCached || false,
      strokesWarmed: prevEntry?.strokesWarmed || 0,
      savedAt: new Date().toISOString()
    };
    this.emit();

    const cacheStorage = this.getCacheStorage();
    const fetchFn = this.getFetch();

    let srtText = '';
    let srtCached = false;
    let mediaCached = false;
    let bytesEstimate = 0;
    let note: string | undefined;

    try {
      const cache = cacheStorage ? await cacheStorage.open(OFFLINE_PACK_CACHE_NAME) : null;

      // 1. Resolve & cache SRT transcript text
      if (lesson.inlineSrt) {
        srtText = lesson.inlineSrt;
      } else if (lesson.isBenchmark) {
        const count = Math.max(1, Math.min(3000, lesson.lineCount || 300));
        const lines: string[] = new Array(count);
        for (let i = 0; i < count; i++) {
          const start = i * 3 + 1;
          const end = start + 2;
          const fmt = (sec: number) => {
            const h = Math.floor(sec / 3600);
            const m = Math.floor((sec % 3600) / 60);
            const s = Math.floor(sec % 60);
            return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},000`;
          };
          lines[i] = `${i + 1}\n${fmt(start)} --> ${fmt(end)}\n今天天气真不错，我们一起学习中文。`;
        }
        srtText = lines.join('\n\n');
      } else if (lesson.srtUrl) {
        // Prefer already-cached SRT if offline
        const existingCached = cache ? await cache.match(buildPackSrtKey(lesson.id)) : undefined;
        if (existingCached) {
          srtText = await existingCached.text();
        } else if (fetchFn) {
          const srtRes = await fetchFn(lesson.srtUrl, { signal: controller.signal });
          if (!srtRes.ok) {
            throw new Error(`Unable to fetch transcript (${srtRes.status})`);
          }
          srtText = await srtRes.text();
        }
      }

      if (srtText) {
        bytesEstimate += utf8ByteLength(srtText);
        if (cache) {
          try {
            await cache.put(
              buildPackSrtKey(lesson.id),
              new Response(srtText, {
                status: 200,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' }
              })
            );
            srtCached = true;
          } catch {
            // QuotaExceededError or private-browsing rejection — fall back gracefully
            note = 'Device storage quota reached — transcript available online only';
          }
          if (srtCached && lesson.srtUrl && lesson.srtUrl.startsWith('/')) {
            try {
              await cache.put(
                lesson.srtUrl,
                new Response(srtText, {
                  status: 200,
                  headers: { 'Content-Type': 'text/plain; charset=utf-8' }
                })
              );
            } catch {
              // Ignore relative-URL put failures in non-browser test environments
            }
          }
        } else {
          srtCached = true;
        }
      }

      if (controller.signal.aborted) {
        throw new Error('Offline save cancelled.');
      }

      // 2. Cache media asset (skip stream fetch for YouTube lessons; graceful fallback on CORS/opaque/quota)
      const isYouTubeLesson = lesson.mediaKind === 'youtube' || Boolean(lesson.youtubeVideoId);
      if (isYouTubeLesson) {
        mediaCached = false;
        note = YOUTUBE_PARTIAL_STREAM_NOTE;
      } else if (options.localMediaFile && cache) {
        try {
          await cache.put(
            buildPackMediaKey(lesson.id),
            new Response(options.localMediaFile, {
              status: 200,
              headers: {
                'Content-Type': options.localMediaFile.type || 'audio/mpeg',
                'Content-Length': String(options.localMediaFile.size)
              }
            })
          );
          mediaCached = true;
          bytesEstimate += options.localMediaFile.size;
        } catch {
          mediaCached = false;
          note = 'Device storage full — local media kept for current session only';
        }
      } else if (cache) {
        // Check if media was already cached (e.g. uploaded local MP3 lesson)
        const existingMedia = await cache.match(buildPackMediaKey(lesson.id));
        if (existingMedia) {
          mediaCached = true;
          const lenHeader = Number(existingMedia.headers?.get('Content-Length') || 0);
          if (lenHeader > 0) {
            bytesEstimate += lenHeader;
          } else {
            try {
              const b = await existingMedia.clone().blob();
              bytesEstimate += b.size;
            } catch {
              // Ignore size measurement failure
            }
          }
        } else if (lesson.videoUrl && fetchFn) {
          const mediaTimeout = new AbortController();
          const timer = setTimeout(() => mediaTimeout.abort(), 12_000);
          const onOuterAbort = () => mediaTimeout.abort();
          controller.signal.addEventListener('abort', onOuterAbort, { once: true });
          try {
            const isBlobUrl = lesson.videoUrl.startsWith('blob:');
            const res = await fetchFn(lesson.videoUrl, {
              mode: isBlobUrl ? undefined : 'cors',
              signal: mediaTimeout.signal
            });

            if (res && res.ok && res.type !== 'opaque') {
              const cloneForSize = res.clone();
              await cache.put(buildPackMediaKey(lesson.id), res);
              mediaCached = true;
              const contentLen = Number(cloneForSize.headers?.get('Content-Length') || 0);
              if (contentLen > 0) {
                bytesEstimate += contentLen;
              } else {
                try {
                  const blob = await cloneForSize.blob();
                  bytesEstimate += blob.size;
                } catch {
                  // Ignore size estimation error
                }
              }
            } else {
              note = PARTIAL_STREAM_NOTE;
            }
          } catch {
            // Remote server blocked CORS or offline — fall back cleanly to partial cache
            note = PARTIAL_STREAM_NOTE;
          } finally {
            clearTimeout(timer);
            controller.signal.removeEventListener('abort', onOuterAbort);
          }
        }
      }

      // 3. Pre-warm unique Hanzi strokes into hanziStrokeLoader IndexedDB (bounded & cancellable)
      let strokesWarmed = 0;
      const chars = extractUniqueHanziChars(srtText, MAX_STROKES_TO_PREWARM);
      const warmFn = this.deps.warmStroke ?? loadHanziStrokeData;
      const shouldWarmStrokes = this.deps.warmStroke !== undefined || this.isNavigatorOnline();

      if (chars.length > 0 && shouldWarmStrokes && !controller.signal.aborted) {
        const batchSize = 6;
        for (let i = 0; i < chars.length; i += batchSize) {
          if (controller.signal.aborted) break;
          const batch = chars.slice(i, i + batchSize);
          const results = await Promise.allSettled(batch.map((ch) => warmFn(ch)));
          for (let r = 0; r < results.length; r++) {
            const settled = results[r];
            if (settled.status === 'fulfilled' && settled.value) {
              strokesWarmed += 1;
            }
          }
        }
        // Approximate ~3 KB per cached vector stroke JSON in IndexedDB
        bytesEstimate += strokesWarmed * 3072;
      }

      const finalStatus: OfflinePackState =
        srtCached && mediaCached ? 'saved' : srtCached ? 'partial' : 'error';

      const finalEntry: OfflinePackManifestEntry = {
        lessonId: lesson.id,
        title: lesson.title,
        status: finalStatus,
        bytesEstimate,
        srtCached,
        mediaCached,
        strokesWarmed,
        note: finalStatus === 'saved' ? undefined : note || PARTIAL_STREAM_NOTE,
        savedAt: new Date().toISOString()
      };

      this.manifest[lesson.id] = finalEntry;
      this.persistManifest();
      return finalEntry;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save offline pack.';
      const errorEntry: OfflinePackManifestEntry = {
        lessonId: lesson.id,
        title: lesson.title,
        status: 'error',
        bytesEstimate: 0,
        srtCached: false,
        mediaCached: false,
        strokesWarmed: 0,
        note: message,
        savedAt: new Date().toISOString()
      };
      this.manifest[lesson.id] = errorEntry;
      this.persistManifest();
      return errorEntry;
    } finally {
      this.activeControllers.delete(lesson.id);
    }
  }

  async removeLessonOffline(lessonId: string): Promise<void> {
    this.cancelSave(lessonId);
    const prevUrl = this.resolvedObjectUrls.get(lessonId);
    if (prevUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(prevUrl);
      this.resolvedObjectUrls.delete(lessonId);
    }

    const cacheStorage = this.getCacheStorage();
    if (cacheStorage) {
      try {
        const cache = await cacheStorage.open(OFFLINE_PACK_CACHE_NAME);
        await cache.delete(buildPackSrtKey(lessonId));
        await cache.delete(buildPackMediaKey(lessonId));
      } catch {
        // Ignore cache delete errors
      }
    }

    if (this.manifest[lessonId]) {
      delete this.manifest[lessonId];
      this.persistManifest();
    } else {
      this.emit();
    }
  }

  async clearAllOfflinePacks(): Promise<void> {
    for (const id of Array.from(this.activeControllers.keys())) {
      this.cancelSave(id);
    }
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      this.resolvedObjectUrls.forEach((url) => URL.revokeObjectURL(url));
    }
    this.resolvedObjectUrls.clear();

    const cacheStorage = this.getCacheStorage();
    if (cacheStorage) {
      try {
        await cacheStorage.delete(OFFLINE_PACK_CACHE_NAME);
      } catch {
        // Ignore
      }
    }

    this.manifest = {};
    this.persistManifest();
  }

  /**
   * Hydrates a lesson with cached SRT & cached media blob URL from Cache API when available,
   * so offline playback (and reloaded custom MP3 audio lessons) work with zero network calls.
   */
  async resolveLessonForPlayback(lesson: CuratedLesson): Promise<CuratedLesson> {
    const cacheStorage = this.getCacheStorage();
    if (!cacheStorage) return lesson;

    try {
      const cache = await cacheStorage.open(OFFLINE_PACK_CACHE_NAME);
      const hydrated: CuratedLesson = { ...lesson };

      if (!hydrated.inlineSrt) {
        const srtResp = await cache.match(buildPackSrtKey(lesson.id));
        if (srtResp) {
          hydrated.inlineSrt = await srtResp.text();
        }
      }

      if (lesson.mediaKind !== 'youtube' && !lesson.youtubeVideoId) {
        const mediaResp = await cache.match(buildPackMediaKey(lesson.id));
        if (mediaResp && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
          const existingObjUrl = this.resolvedObjectUrls.get(lesson.id);
          if (existingObjUrl) {
            hydrated.videoUrl = existingObjUrl;
          } else {
            const blob = await mediaResp.blob();
            if (blob && blob.size > 0) {
              const objUrl = URL.createObjectURL(blob);
              this.resolvedObjectUrls.set(lesson.id, objUrl);
              hydrated.videoUrl = objUrl;
            }
          }
        }
      }

      return hydrated;
    } catch {
      return lesson;
    }
  }
}

export function createOfflinePackStore(deps?: OfflinePackDeps): OfflinePackStore {
  return new OfflinePackStore(deps);
}

export const offlinePackStore = new OfflinePackStore();
