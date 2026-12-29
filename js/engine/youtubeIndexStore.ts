/**
 * PURPOSE: Phase 59 + 60 — Verified YouTube Index Schema, Lazy Loader, Transcript Upgrade & Instant Filter Engine (Zero DOM).
 * WHY THIS EXISTS: Keeps public/data/youtube-index.json completely out of the initial client JS
 *                  bundle (0.00 kB startup bloat), validates every entry strictly against schema,
 *                  tracks honest fingerprint provenance (transcript vs metadata_estimated), upgrades
 *                  metadata-estimated entries with real client-side transcript profiles in IndexedDB,
 *                  and executes sub-millisecond search and multi-facet filtering.
 */

import { tokenTrie } from '../tokenTrie.ts';
import { resolveTokenHskLevel } from './hskBands.ts';
import { HANZI_RE } from './sharedUtils.ts';
import { isValidYouTubeVideoId } from './youtubeUrlParser.ts';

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
export type YouTubeFingerprintSource = 'transcript' | 'metadata_estimated';
export type YouTubeHskFilterRange = 'all' | '1-2' | '3-4' | '5-6';
export type YouTubeDurationBucket = 'all' | 'under10' | '10to20' | 'over20';
export type YouTubeCaptionQualityFilter = 'all' | 'manual_zh';
export type YouTubeFinderSortMode = 'for-your-level' | 'hsk-asc' | 'duration-asc' | 'newest';

export interface YouTubeVocabFingerprint {
  topLemmas: string[];
  uniqueWordCount: number;
  hskCounts: Record<'1' | '2' | '3' | '4' | '5' | '6' | 'other', number>;
}

export interface YouTubeTranscriptUpgrade {
  videoId: string;
  fingerprintSource: 'transcript';
  hanziPurity: number;
  cueCount: number;
  speechPaceCpm?: number;
  vocabFingerprint: YouTubeVocabFingerprint;
  upgradedAt: string;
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
  fingerprintSource: YouTubeFingerprintSource;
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

const VALID_TOPIC_SET = new Set<string>(YOUTUBE_INDEX_TOPICS);
const VALID_HSK_SET = new Set<string>(YOUTUBE_HSK_BANDS);
const VALID_VERDICT_SET = new Set<string>(['excellent', 'good', 'stretch']);
const VALID_CAPTION_TYPE_SET = new Set<string>(['manual_zh', 'auto_zh']);
const VALID_CAPTION_LANG_SET = new Set<string>(['zh-Hans', 'zh-Hant', 'zh']);
const VALID_FP_SOURCE_SET = new Set<string>(['transcript', 'metadata_estimated']);
const NON_WS_RE = /\S/;

const IDB_NAME = 'linguaplay_yt_index_cache_v1';
const IDB_VERSION = 2;
const IDB_STORE = 'manifests';
const IDB_UPGRADES_STORE = 'upgrades';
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

/**
 * Pure deterministic client-side transcript fingerprint builder used when real captions
 * arrive from /api/youtube-inspect or local curated SRT, upgrading a metadata_estimated
 * entry to an exact transcript-backed profile.
 */
export function buildTranscriptUpgradeFromCues(
  videoId: string,
  cues: ReadonlyArray<{ text: string; start?: number; end?: number }>,
  durationSec?: number
): YouTubeTranscriptUpgrade | null {
  if (!isValidYouTubeVideoId(videoId) || !Array.isArray(cues) || cues.length === 0) {
    return null;
  }

  const hskCounts: YouTubeVocabFingerprint['hskCounts'] = {
    '1': 0,
    '2': 0,
    '3': 0,
    '4': 0,
    '5': 0,
    '6': 0,
    other: 0
  };

  let hanziChars = 0;
  let totalNonWs = 0;
  const freq = new Map<string, number>();
  const uniqueTokens = new Set<string>();
  let lastEndSec = 0;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const line = String(cue?.text || '');
    if (typeof cue?.end === 'number' && Number.isFinite(cue.end) && cue.end > lastEndSec) {
      lastEndSec = cue.end;
    }
    for (const ch of line) {
      if (NON_WS_RE.test(ch)) {
        totalNonWs += 1;
        if (HANZI_RE.test(ch)) hanziChars += 1;
      }
    }
    const tokens = tokenTrie.segment(line);
    for (let j = 0; j < tokens.length; j++) {
      const tok = tokens[j];
      if (!tok || !HANZI_RE.test(tok)) continue;
      uniqueTokens.add(tok);
      freq.set(tok, (freq.get(tok) || 0) + 1);
    }
  }

  if (uniqueTokens.size === 0 || totalNonWs === 0) {
    return null;
  }

  const hanziPurity = Number((hanziChars / totalNonWs).toFixed(4));
  if (hanziPurity < 0.7) {
    return null;
  }

  for (const tok of uniqueTokens) {
    const lvl = resolveTokenHskLevel(tok);
    if (lvl) {
      hskCounts[String(lvl) as '1' | '2' | '3' | '4' | '5' | '6'] += 1;
    } else {
      hskCounts.other += 1;
    }
  }

  const topLemmas = Array.from(freq.entries())
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .map(([word]) => word)
    .slice(0, 48);

  if (topLemmas.length === 0) {
    return null;
  }

  const effectiveDur = Math.max(durationSec && durationSec > 0 ? durationSec : 0, lastEndSec);
  const speechPaceCpm =
    effectiveDur >= 30
      ? Math.max(40, Math.min(360, Math.round((hanziChars / effectiveDur) * 60)))
      : undefined;

  return {
    videoId,
    fingerprintSource: 'transcript',
    hanziPurity,
    cueCount: cues.length,
    ...(speechPaceCpm !== undefined ? { speechPaceCpm } : {}),
    vocabFingerprint: {
      topLemmas,
      uniqueWordCount: uniqueTokens.size,
      hskCounts
    },
    upgradedAt: new Date().toISOString()
  };
}

export function applyTranscriptUpgradeToEntry(
  entry: YouTubeIndexEntry,
  upgrade: YouTubeTranscriptUpgrade
): YouTubeIndexEntry {
  if (entry.videoId !== upgrade.videoId) return entry;
  return {
    ...entry,
    fingerprintSource: 'transcript',
    hanziPurity: upgrade.hanziPurity,
    cueCount: upgrade.cueCount,
    speechPaceCpm:
      typeof upgrade.speechPaceCpm === 'number' && Number.isFinite(upgrade.speechPaceCpm)
        ? upgrade.speechPaceCpm
        : entry.speechPaceCpm,
    vocabFingerprint: {
      topLemmas: [...upgrade.vocabFingerprint.topLemmas],
      uniqueWordCount: upgrade.vocabFingerprint.uniqueWordCount,
      hskCounts: { ...upgrade.vocabFingerprint.hskCounts }
    }
  };
}

export function validateYouTubeIndexEntry(raw: unknown): YouTubeIndexEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;

  const videoId = typeof r.videoId === 'string' ? r.videoId.trim() : '';
  const title = typeof r.title === 'string' ? r.title.trim() : '';
  const channel = typeof r.channel === 'string' ? r.channel.trim() : '';
  const thumbnailUrl = typeof r.thumbnailUrl === 'string' ? r.thumbnailUrl.trim() : '';

  if (!isValidYouTubeVideoId(videoId) || !title || !channel) return null;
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

  const fingerprintSource: YouTubeFingerprintSource =
    typeof r.fingerprintSource === 'string' && VALID_FP_SOURCE_SET.has(r.fingerprintSource)
      ? (r.fingerprintSource as YouTubeFingerprintSource)
      : 'metadata_estimated';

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
    fingerprintSource,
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
        if (!db.objectStoreNames.contains(IDB_UPGRADES_STORE)) {
          db.createObjectStore(IDB_UPGRADES_STORE, { keyPath: 'videoId' });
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
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        finish(null);
        return;
      }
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

async function writeManifestToIdb(manifest: YouTubeIndexManifest): Promise<boolean> {
  const db = await openIndexDb();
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
        // Ignore
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), IDB_TIMEOUT_MS);
    try {
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        finish(false);
        return;
      }
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const putReq = tx.objectStore(IDB_STORE).put({ key: IDB_KEY, manifest, cachedAt: Date.now() });
      putReq.onerror = () => finish(false);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

async function readUpgradesFromIdb(): Promise<YouTubeTranscriptUpgrade[]> {
  const db = await openIndexDb();
  if (!db) return [];
  return new Promise((resolve) => {
    let settled = false;
    const finish = (rows: YouTubeTranscriptUpgrade[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        db.close();
      } catch {
        // Ignore
      }
      resolve(rows);
    };
    const timer = setTimeout(() => finish([]), IDB_TIMEOUT_MS);
    try {
      if (!db.objectStoreNames.contains(IDB_UPGRADES_STORE)) {
        finish([]);
        return;
      }
      const tx = db.transaction(IDB_UPGRADES_STORE, 'readonly');
      const req = tx.objectStore(IDB_UPGRADES_STORE).getAll();
      req.onsuccess = () => {
        const rawList = Array.isArray(req.result) ? req.result : [];
        const valid = rawList.filter(
          (item): item is YouTubeTranscriptUpgrade =>
            Boolean(
              item &&
                typeof item === 'object' &&
                isValidYouTubeVideoId((item as YouTubeTranscriptUpgrade).videoId) &&
                (item as YouTubeTranscriptUpgrade).fingerprintSource === 'transcript' &&
                Array.isArray((item as YouTubeTranscriptUpgrade).vocabFingerprint?.topLemmas)
            )
        );
        finish(valid);
      };
      req.onerror = () => finish([]);
      tx.onerror = () => finish([]);
      tx.onabort = () => finish([]);
    } catch {
      finish([]);
    }
  });
}

async function writeUpgradeToIdb(upgrade: YouTubeTranscriptUpgrade): Promise<boolean> {
  const db = await openIndexDb();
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
        // Ignore
      }
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), IDB_TIMEOUT_MS);
    try {
      if (!db.objectStoreNames.contains(IDB_UPGRADES_STORE)) {
        finish(false);
        return;
      }
      const tx = db.transaction(IDB_UPGRADES_STORE, 'readwrite');
      const req = tx.objectStore(IDB_UPGRADES_STORE).put(upgrade);
      req.onerror = () => finish(false);
      tx.oncomplete = () => finish(true);
      tx.onerror = () => finish(false);
      tx.onabort = () => finish(false);
    } catch {
      finish(false);
    }
  });
}

export class YouTubeIndexStore {
  private memoryManifest: YouTubeIndexManifest | null = null;
  private memoryUpgrades = new Map<string, YouTubeTranscriptUpgrade>();
  private upgradesHydrated = false;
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
    this.memoryUpgrades.clear();
    this.upgradesHydrated = false;
    this.inflight = null;
  }

  private async ensureUpgradesHydrated(): Promise<void> {
    if (this.upgradesHydrated) return;
    this.upgradesHydrated = true;
    const persisted = await readUpgradesFromIdb();
    for (let i = 0; i < persisted.length; i++) {
      const u = persisted[i];
      if (!this.memoryUpgrades.has(u.videoId)) {
        this.memoryUpgrades.set(u.videoId, u);
      }
    }
  }

  private applyAllUpgradesToManifest(manifest: YouTubeIndexManifest): YouTubeIndexManifest {
    if (this.memoryUpgrades.size === 0) return manifest;
    return {
      ...manifest,
      entries: manifest.entries.map((entry) => {
        const upg = this.memoryUpgrades.get(entry.videoId);
        return upg ? applyTranscriptUpgradeToEntry(entry, upg) : entry;
      })
    };
  }

  /**
   * Computes a real transcript fingerprint when live captions are loaded for an indexed
   * YouTube video, upgrades the in-memory index entry immediately, and persists the
   * transcript profile in IndexedDB so future Finder views display exact % Known.
   */
  public async upgradeEntryFromTranscript(
    videoId: string,
    cues: ReadonlyArray<{ text: string; start?: number; end?: number }>,
    durationSec?: number
  ): Promise<YouTubeIndexEntry | null> {
    const upgrade = buildTranscriptUpgradeFromCues(videoId, cues, durationSec);
    if (!upgrade) return null;

    this.memoryUpgrades.set(videoId, upgrade);
    void writeUpgradeToIdb(upgrade);

    if (!this.memoryManifest) return null;
    let updatedEntry: YouTubeIndexEntry | null = null;
    this.memoryManifest = {
      ...this.memoryManifest,
      entries: this.memoryManifest.entries.map((entry) => {
        if (entry.videoId !== videoId) return entry;
        updatedEntry = applyTranscriptUpgradeToEntry(entry, upgrade);
        return updatedEntry;
      })
    };
    return updatedEntry;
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

    await this.ensureUpgradesHydrated();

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
              const merged = this.applyAllUpgradesToManifest(parsed);
              this.memoryManifest = merged;
              void writeManifestToIdb(parsed);
              return {
                entries: [...merged.entries],
                source: 'network',
                updatedAt: merged.updatedAt || null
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
      const merged = this.applyAllUpgradesToManifest(idbManifest);
      this.memoryManifest = merged;
      return {
        entries: [...merged.entries],
        source: 'indexeddb',
        updatedAt: merged.updatedAt || null
      };
    }

    return { entries: [], source: 'empty', updatedAt: null };
  }
}

export const youtubeIndexStore = new YouTubeIndexStore();
