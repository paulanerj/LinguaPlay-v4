/**
 * PURPOSE: Phase 59 — Verified YouTube Index Schema, Lazy Loader & Instant Filter Engine (Zero DOM).
 * WHY THIS EXISTS: Keeps public/data/youtube-index.json completely out of the initial client JS
 *                  bundle (0.00 kB startup bloat), validates every entry strictly against schema,
 *                  caches in memory + IndexedDB (linguaplay_yt_index_cache_v1), and executes
 *                  sub-millisecond search and multi-facet filtering strictly inside the verified index.
 */

export const YOUTUBE_INDEX_TOPICS = [
  'daily-life',
  'vlogs',
  'comprehensible-input',
  'culture-food',
  'drama-skits',
  'news-interviews'
] as const;

export type YouTubeIndexTopic = (typeof YOUTUBE_INDEX_TOPICS)[number];

export const YOUTUBE_INDEX_TOPIC_LABELS: Record<YouTubeIndexTopic, string> = {
  'daily-life': 'Daily Life',
  vlogs: 'Vlogs',
  'comprehensible-input': 'Comprehensible Input',
  'culture-food': 'Culture & Food',
  'drama-skits': 'Drama & Skits',
  'news-interviews': 'News & Interviews'
};

export const YOUTUBE_HSK_BANDS = [
  'HSK 1',
  'HSK 2',
  'HSK 3',
  'HSK 4',
  'HSK 5',
  'HSK 6'
] as const;

export type YouTubeHskBand = (typeof YOUTUBE_HSK_BANDS)[number];

export type YouTubeCaptionTrackType = 'manual_zh' | 'auto_zh';
export type YouTubeCaptionLang = 'zh-Hans' | 'zh-Hant' | 'zh';
export type YouTubeIndexVerdict = 'excellent' | 'good' | 'stretch';
export type YouTubeHskFilterRange = 'all' | '1-2' | '3-4' | '5-6';
export type YouTubeDurationBucket = 'all' | 'under10' | '10to20' | 'over20';
export type YouTubeCaptionQualityFilter = 'all' | 'manual_zh';
export type YouTubeFinderSortMode = 'for-your-level' | 'hsk-asc' | 'duration-asc' | 'newest';

export interface YouTubeVocabFingerprint {
  topLemmas: string[];
  uniqueWordCount: number;
  hskCounts: Record<'1' | '2' | '3' | '4' | '5' | '6' | 'other', number>;
}

export interface YouTubeIndexEntry {
  videoId: string;
  title: string;
  channel: string;
  channelId?: string;
  thumbnailUrl: string;
  durationSec: number;
  hskBand: YouTubeHskBand;
  speechPaceCpm: number;
  hanziPurity: number;
  cueCount: number;
  captionTrackType: YouTubeCaptionTrackType;
  captionLang: YouTubeCaptionLang;
  topics: YouTubeIndexTopic[];
  pg13Verified: true;
  verdict: YouTubeIndexVerdict;
  vocabFingerprint: YouTubeVocabFingerprint;
  lastVerifiedAt: string;
}

export interface YouTubeIndexManifest {
  schemaVersion: number;
  updatedAt: string;
  entries: YouTubeIndexEntry[];
}

export interface YouTubeFinderFilterState {
  query: string;
  hskRange: YouTubeHskFilterRange;
  topic: 'all' | YouTubeIndexTopic;
  duration: YouTubeDurationBucket;
  captionQuality: YouTubeCaptionQualityFilter;
  sortMode: YouTubeFinderSortMode;
}

export interface LoadYouTubeIndexResult {
  entries: YouTubeIndexEntry[];
  source: 'memory' | 'network' | 'indexeddb' | 'empty';
  updatedAt: string | null;
}

export interface LoadYouTubeIndexOptions {
  indexUrl?: string;
  fetchImpl?: typeof fetch;
  forceRefresh?: boolean;
}

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const VALID_TOPIC_SET = new Set<string>(YOUTUBE_INDEX_TOPICS);
const VALID_HSK_SET = new Set<string>(YOUTUBE_HSK_BANDS);
const VALID_VERDICT_SET = new Set<string>(['excellent', 'good', 'stretch']);
const VALID_CAPTION_TYPE_SET = new Set<string>(['manual_zh', 'auto_zh']);
const VALID_CAPTION_LANG_SET = new Set<string>(['zh-Hans', 'zh-Hant', 'zh']);

const IDB_NAME = 'linguaplay_yt_index_cache_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'manifests';
const IDB_KEY = 'youtube_index_v1';
const IDB_TIMEOUT_MS = 1600;

export function createDefaultYouTubeFinderFilters(): YouTubeFinderFilterState {
  return {
    query: '',
    hskRange: 'all',
    topic: 'all',
    duration: 'all',
    captionQuality: 'all',
    sortMode: 'for-your-level'
  };
}

export function hskBandToNumber(band: YouTubeHskBand): number {
  const n = Number(band.replace('HSK ', ''));
  return Number.isFinite(n) && n >= 1 && n <= 6 ? n : 3;
}

export function validateYouTubeIndexEntry(raw: unknown): YouTubeIndexEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const videoId = typeof r.videoId === 'string' ? r.videoId.trim() : '';
  const title = typeof r.title === 'string' ? r.title.trim() : '';
  const channel = typeof r.channel === 'string' ? r.channel.trim() : '';
  const thumbnailUrl = typeof r.thumbnailUrl === 'string' ? r.thumbnailUrl.trim() : '';

  if (!YOUTUBE_ID_RE.test(videoId) || !title || !channel) return null;
  if (r.pg13Verified !== true) return null;

  const durationSec = Number(r.durationSec);
  const speechPaceCpm = Number(r.speechPaceCpm);
  const hanziPurity = Number(r.hanziPurity);
  const cueCount = Number(r.cueCount);

  if (!Number.isFinite(durationSec) || durationSec < 60) return null;
  if (!Number.isFinite(speechPaceCpm) || speechPaceCpm < 0) return null;
  if (!Number.isFinite(hanziPurity) || hanziPurity < 0.7 || hanziPurity > 1) return null;
  if (!Number.isFinite(cueCount) || cueCount < 1) return null;

  const hskBand = typeof r.hskBand === 'string' ? r.hskBand : '';
  const captionTrackType = typeof r.captionTrackType === 'string' ? r.captionTrackType : '';
  const captionLang = typeof r.captionLang === 'string' ? r.captionLang : '';
  const verdict = typeof r.verdict === 'string' ? r.verdict : '';

  if (!VALID_HSK_SET.has(hskBand)) return null;
  if (!VALID_CAPTION_TYPE_SET.has(captionTrackType)) return null;
  if (!VALID_CAPTION_LANG_SET.has(captionLang)) return null;
  if (!VALID_VERDICT_SET.has(verdict)) return null;

  const rawTopics = Array.isArray(r.topics) ? r.topics : [];
  const topics = Array.from(
    new Set(
      rawTopics.filter((t): t is YouTubeIndexTopic => typeof t === 'string' && VALID_TOPIC_SET.has(t))
    )
  );
  if (topics.length === 0) return null;

  const fp = r.vocabFingerprint as Record<string, unknown> | undefined;
  if (!fp || typeof fp !== 'object') return null;

  const topLemmas = Array.isArray(fp.topLemmas)
    ? fp.topLemmas.filter((w): w is string => typeof w === 'string' && w.trim().length > 0).slice(0, 60)
    : [];
  const uniqueWordCount = Number(fp.uniqueWordCount);
  if (topLemmas.length === 0 || !Number.isFinite(uniqueWordCount) || uniqueWordCount < 1) {
    return null;
  }

  const rawCounts = (fp.hskCounts && typeof fp.hskCounts === 'object'
    ? fp.hskCounts
    : {}) as Record<string, unknown>;
  const safeCount = (k: string): number => {
    const v = Number(rawCounts[k]);
    return Number.isFinite(v) && v >= 0 ? Math.round(v) : 0;
  };

  const lastVerifiedAt =
    typeof r.lastVerifiedAt === 'string' && r.lastVerifiedAt.trim()
      ? r.lastVerifiedAt.trim()
      : new Date(0).toISOString();

  const safeThumb =
    thumbnailUrl.startsWith('https://')
      ? thumbnailUrl
      : `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  const entry: YouTubeIndexEntry = {
    videoId,
    title,
    channel,
    thumbnailUrl: safeThumb,
    durationSec: Math.round(durationSec),
    hskBand: hskBand as YouTubeHskBand,
    speechPaceCpm: Math.round(speechPaceCpm),
    hanziPurity: Number(hanziPurity.toFixed(4)),
    cueCount: Math.round(cueCount),
    captionTrackType: captionTrackType as YouTubeCaptionTrackType,
    captionLang: captionLang as YouTubeCaptionLang,
    topics,
    pg13Verified: true,
    verdict: verdict as YouTubeIndexVerdict,
    vocabFingerprint: {
      topLemmas,
      uniqueWordCount: Math.round(uniqueWordCount),
      hskCounts: {
        '1': safeCount('1'),
        '2': safeCount('2'),
        '3': safeCount('3'),
        '4': safeCount('4'),
        '5': safeCount('5'),
        '6': safeCount('6'),
        other: safeCount('other')
      }
    },
    lastVerifiedAt
  };

  if (typeof r.channelId === 'string' && r.channelId.trim()) {
    entry.channelId = r.channelId.trim();
  }

  return entry;
}

export function validateYouTubeIndexManifest(raw: unknown): YouTubeIndexManifest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.entries)) return null;

  const seen = new Set<string>();
  const entries: YouTubeIndexEntry[] = [];
  for (let i = 0; i < obj.entries.length; i++) {
    const valid = validateYouTubeIndexEntry(obj.entries[i]);
    if (valid && !seen.has(valid.videoId)) {
      seen.add(valid.videoId);
      entries.push(valid);
    }
  }

  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : '',
    entries
  };
}

/**
 * Pure deterministic search & structured filter over the verified YouTube index.
 */
export function filterYouTubeIndex(
  entries: readonly YouTubeIndexEntry[],
  criteria: Partial<YouTubeFinderFilterState>
): YouTubeIndexEntry[] {
  const query = String(criteria.query || '').trim().toLowerCase();
  const hskRange = criteria.hskRange || 'all';
  const topic = criteria.topic || 'all';
  const duration = criteria.duration || 'all';
  const captionQuality = criteria.captionQuality || 'all';

  return entries.filter((entry) => {
    if (hskRange !== 'all') {
      const level = hskBandToNumber(entry.hskBand);
      if (hskRange === '1-2' && level > 2) return false;
      if (hskRange === '3-4' && (level < 3 || level > 4)) return false;
      if (hskRange === '5-6' && level < 5) return false;
    }

    if (topic !== 'all' && !entry.topics.includes(topic)) {
      return false;
    }

    if (duration === 'under10' && entry.durationSec >= 600) return false;
    if (duration === '10to20' && (entry.durationSec < 600 || entry.durationSec > 1200)) return false;
    if (duration === 'over20' && entry.durationSec <= 1200) return false;

    if (captionQuality === 'manual_zh' && entry.captionTrackType !== 'manual_zh') {
      return false;
    }

    if (query) {
      const topicLabels = entry.topics.map((t) => YOUTUBE_INDEX_TOPIC_LABELS[t] || t).join(' ');
      const haystack = `${entry.title} ${entry.channel} ${entry.hskBand} ${entry.topics.join(' ')} ${topicLabels} ${entry.videoId}`.toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }

    return true;
  });
}

function openIndexDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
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
    const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
    try {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE, { keyPath: 'key' });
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

async function readManifestFromIdb(): Promise<YouTubeIndexManifest | null> {
  const db = await openIndexDb();
  if (!db) return null;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: YouTubeIndexManifest | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve(val);
    };
    const timer = setTimeout(() => finish(null), IDB_TIMEOUT_MS);
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(IDB_KEY);
      req.onsuccess = () => {
        const rec = req.result as { manifest?: unknown } | undefined;
        finish(validateYouTubeIndexManifest(rec?.manifest));
      };
      req.onerror = () => finish(null);
      tx.onerror = () => finish(null);
      tx.onabort = () => finish(null);
    } catch {
      finish(null);
    }
  });
}

async function writeManifestToIdb(manifest: YouTubeIndexManifest): Promise<void> {
  const db = await openIndexDb();
  if (!db) return;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve();
    };
    const timer = setTimeout(finish, IDB_TIMEOUT_MS);
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put({ key: IDB_KEY, manifest, cachedAt: Date.now() });
      tx.oncomplete = finish;
      tx.onerror = finish;
      tx.onabort = finish;
    } catch {
      finish();
    }
  });
}

export class YouTubeIndexStore {
  private memoryManifest: YouTubeIndexManifest | null = null;
  private inflight: Promise<LoadYouTubeIndexResult> | null = null;

  public getCachedEntries(): YouTubeIndexEntry[] {
    return this.memoryManifest ? [...this.memoryManifest.entries] : [];
  }

  public hasVideoId(videoId: string): boolean {
    if (!this.memoryManifest || !videoId) return false;
    return this.memoryManifest.entries.some((e) => e.videoId === videoId);
  }

  public clearMemoryCache(): void {
    this.memoryManifest = null;
    this.inflight = null;
  }

  public async loadIndex(options: LoadYouTubeIndexOptions = {}): Promise<LoadYouTubeIndexResult> {
    if (!options.forceRefresh && this.memoryManifest && this.memoryManifest.entries.length > 0) {
      return {
        entries: [...this.memoryManifest.entries],
        source: 'memory',
        updatedAt: this.memoryManifest.updatedAt || null
      };
    }

    if (this.inflight && !options.forceRefresh) {
      return this.inflight;
    }

    const work = this.performLoad(options);
    this.inflight = work;
    try {
      return await work;
    } finally {
      if (this.inflight === work) {
        this.inflight = null;
      }
    }
  }

  private async performLoad(options: LoadYouTubeIndexOptions): Promise<LoadYouTubeIndexResult> {
    const indexUrl = options.indexUrl || '/data/youtube-index.json';
    const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : undefined);

    if (fetchImpl) {
      try {
        const res = await fetchImpl(indexUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          credentials: 'same-origin'
        });
        if (res.ok) {
          const ct = res.headers?.get?.('content-type') || '';
          if (!ct || /application\/json|\+json/i.test(ct)) {
            const parsed = validateYouTubeIndexManifest(await res.json());
            if (parsed && parsed.entries.length > 0) {
              this.memoryManifest = parsed;
              void writeManifestToIdb(parsed);
              return {
                entries: [...parsed.entries],
                source: 'network',
                updatedAt: parsed.updatedAt || null
              };
            }
          }
        }
      } catch {
        // Fall back to IndexedDB cache
      }
    }

    const idbManifest = await readManifestFromIdb();
    if (idbManifest && idbManifest.entries.length > 0) {
      this.memoryManifest = idbManifest;
      return {
        entries: [...idbManifest.entries],
        source: 'indexeddb',
        updatedAt: idbManifest.updatedAt || null
      };
    }

    return { entries: [], source: 'empty', updatedAt: null };
  }
}

export const youtubeIndexStore = new YouTubeIndexStore();
