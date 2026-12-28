/**
 * PURPOSE: Phase 55 — Scalable Verified Catalog Registry & Deterministic Filter Engine (Zero DOM).
 * WHY THIS EXISTS: Decouples LinguaPlay from a small hardcoded lesson array by loading
 *                  public/data/catalog.json with offline localStorage fallback, manifest
 *                  validation, and pure multi-dimensional filtering (query, format, HSK 1–6,
 *                  and Full Subtitles Only) capable of scaling cleanly to 100+ media titles.
 */

import { readStorageJson, writeStorageJson } from './sharedUtils.ts';

export type CatalogMediaFormat = 'film' | 'short' | 'podcast' | 'youtube' | 'scene';
export type CatalogSubtitleCoverage = 'full' | 'starter';
export type CatalogSubtitleSource = 'human' | 'ai-transcribed' | 'curated';
export type CatalogStreamStatus = 'verified' | 'unverified';
export type CatalogHskBand = 'all' | '1-2' | '3-4' | '5-6';

export interface CatalogEntry {
  id: string;
  title: string;
  subtitle: string;
  format: CatalogMediaFormat;
  category: string;
  level: string;
  hskMin: number;
  hskMax: number;
  durationSec: number;
  durationLabel: string;
  lineCount: number;
  videoUrl: string;
  fallbackVideoUrl?: string;
  coverImage?: string;
  featured?: boolean;
  isBenchmark?: boolean;
  srtPath?: string;
  subtitleCoverage: CatalogSubtitleCoverage;
  subtitleSource: CatalogSubtitleSource;
  streamStatus: CatalogStreamStatus;
  verifiedAt: string;
  tags?: string[];
  vocabSampleText?: string;
  youtubeVideoId?: string;
  youtubeStartSec?: number;
}

export interface CatalogManifest {
  schemaVersion: number;
  generatedAt: string;
  entries: CatalogEntry[];
}

export interface CatalogFilterCriteria {
  query?: string;
  format?: 'all' | CatalogMediaFormat;
  hskBand?: CatalogHskBand;
  fullSubtitlesOnly?: boolean;
}

export const CATALOG_CACHE_STORAGE_KEY = 'linguaplay_catalog_manifest_v1';
export const DEFAULT_CATALOG_URL = '/data/catalog.json';

const VALID_FORMATS = new Set<CatalogMediaFormat>(['film', 'short', 'podcast', 'youtube', 'scene']);
const VALID_COVERAGES = new Set<CatalogSubtitleCoverage>(['full', 'starter']);
const VALID_SOURCES = new Set<CatalogSubtitleSource>(['human', 'ai-transcribed', 'curated']);
const VALID_STREAM_STATUS = new Set<CatalogStreamStatus>(['verified', 'unverified']);

function clampHsk(val: unknown, fallback: number): number {
  const n = typeof val === 'number' ? Math.round(val) : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(1, Math.min(6, n));
}

export function inferHskRangeFromLevel(level: string): { hskMin: number; hskMax: number } {
  const matches = String(level || '').match(/[1-6]/g);
  if (!matches || matches.length === 0) {
    return { hskMin: 2, hskMax: 4 };
  }
  const nums = matches.map((m) => Number(m));
  return {
    hskMin: Math.min(...nums),
    hskMax: Math.max(...nums)
  };
}

export function sanitizeCatalogEntry(raw: unknown): CatalogEntry | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const title = typeof obj.title === 'string' ? obj.title.trim() : '';
  const videoUrl = typeof obj.videoUrl === 'string' ? obj.videoUrl.trim() : '';
  const youtubeVideoId =
    typeof obj.youtubeVideoId === 'string' && obj.youtubeVideoId.trim()
      ? obj.youtubeVideoId.trim()
      : undefined;

  const format: CatalogMediaFormat = VALID_FORMATS.has(obj.format as CatalogMediaFormat)
    ? (obj.format as CatalogMediaFormat)
    : obj.category === 'Classic Film'
      ? 'film'
      : 'scene';

  if (!id || !title) return null;
  if (format === 'youtube' ? !youtubeVideoId : !videoUrl) return null;

  const level = typeof obj.level === 'string' && obj.level.trim() ? obj.level.trim() : 'HSK 2–4';
  const inferred = inferHskRangeFromLevel(level);
  const hskMin = clampHsk(obj.hskMin, inferred.hskMin);
  const hskMax = Math.max(hskMin, clampHsk(obj.hskMax, inferred.hskMax));

  const subtitleCoverage: CatalogSubtitleCoverage = VALID_COVERAGES.has(
    obj.subtitleCoverage as CatalogSubtitleCoverage
  )
    ? (obj.subtitleCoverage as CatalogSubtitleCoverage)
    : 'full';

  const subtitleSource: CatalogSubtitleSource = VALID_SOURCES.has(
    obj.subtitleSource as CatalogSubtitleSource
  )
    ? (obj.subtitleSource as CatalogSubtitleSource)
    : 'curated';

  const streamStatus: CatalogStreamStatus = VALID_STREAM_STATUS.has(
    obj.streamStatus as CatalogStreamStatus
  )
    ? (obj.streamStatus as CatalogStreamStatus)
    : 'verified';

  const durationSec =
    typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec) && obj.durationSec >= 0
      ? Math.round(obj.durationSec)
      : 0;
  const lineCount =
    typeof obj.lineCount === 'number' && Number.isFinite(obj.lineCount) && obj.lineCount >= 0
      ? Math.round(obj.lineCount)
      : 0;

  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .map((t) => t.trim())
    : undefined;

  return {
    id,
    title,
    subtitle: typeof obj.subtitle === 'string' ? obj.subtitle.trim() : '',
    format,
    category: typeof obj.category === 'string' && obj.category.trim() ? obj.category.trim() : 'Scene',
    level,
    hskMin,
    hskMax,
    durationSec,
    durationLabel:
      typeof obj.durationLabel === 'string' && obj.durationLabel.trim()
        ? obj.durationLabel.trim()
        : durationSec >= 60
          ? `${Math.max(1, Math.round(durationSec / 60))} min`
          : `${lineCount} lines`,
    lineCount,
    videoUrl,
    fallbackVideoUrl:
      typeof obj.fallbackVideoUrl === 'string' && obj.fallbackVideoUrl.trim()
        ? obj.fallbackVideoUrl.trim()
        : undefined,
    coverImage:
      typeof obj.coverImage === 'string' && obj.coverImage.trim()
        ? obj.coverImage.trim()
        : undefined,
    featured: Boolean(obj.featured),
    isBenchmark: Boolean(obj.isBenchmark),
    srtPath:
      typeof obj.srtPath === 'string' && obj.srtPath.trim() ? obj.srtPath.trim() : undefined,
    subtitleCoverage,
    subtitleSource,
    streamStatus,
    verifiedAt:
      typeof obj.verifiedAt === 'string' && obj.verifiedAt.trim()
        ? obj.verifiedAt.trim()
        : new Date().toISOString(),
    tags,
    vocabSampleText:
      typeof obj.vocabSampleText === 'string' && obj.vocabSampleText.trim()
        ? obj.vocabSampleText.trim()
        : undefined,
    youtubeVideoId:
      typeof obj.youtubeVideoId === 'string' && obj.youtubeVideoId.trim()
        ? obj.youtubeVideoId.trim()
        : undefined,
    youtubeStartSec:
      typeof obj.youtubeStartSec === 'number' && Number.isFinite(obj.youtubeStartSec)
        ? obj.youtubeStartSec
        : undefined
  };
}

export function validateCatalogManifest(raw: unknown): CatalogManifest | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.entries)) return null;

  const seen = new Set<string>();
  const entries: CatalogEntry[] = [];
  for (const item of obj.entries) {
    const clean = sanitizeCatalogEntry(item);
    if (clean && !seen.has(clean.id)) {
      seen.add(clean.id);
      entries.push(clean);
    }
  }
  if (entries.length === 0) return null;

  return {
    schemaVersion: typeof obj.schemaVersion === 'number' ? obj.schemaVersion : 1,
    generatedAt:
      typeof obj.generatedAt === 'string' && obj.generatedAt.trim()
        ? obj.generatedAt.trim()
        : new Date().toISOString(),
    entries
  };
}

function matchesHskBand(entry: CatalogEntry, band: CatalogHskBand): boolean {
  if (band === 'all') return true;
  if (band === '1-2') return entry.hskMin <= 2;
  if (band === '3-4') return entry.hskMin <= 4 && entry.hskMax >= 3;
  if (band === '5-6') return entry.hskMax >= 5;
  return true;
}

/**
 * Pure deterministic catalog filter supporting multi-word query across English title,
 * Chinese title, subtitle, category, level, and tags, combined with format, HSK band,
 * and Full Subtitles Only toggle.
 */
export function filterCatalog<T extends CatalogEntry>(
  entries: readonly T[],
  criteria: CatalogFilterCriteria
): T[] {
  const rawQuery = (criteria.query || '').trim().toLowerCase();
  const queryTerms = rawQuery ? rawQuery.split(/\s+/).filter(Boolean) : [];
  const format = criteria.format || 'all';
  const hskBand = criteria.hskBand || 'all';
  const fullOnly = Boolean(criteria.fullSubtitlesOnly);

  return entries.filter((entry) => {
    if (format !== 'all' && entry.format !== format) {
      return false;
    }
    if (!matchesHskBand(entry, hskBand)) {
      return false;
    }
    if (fullOnly && entry.subtitleCoverage !== 'full') {
      return false;
    }
    if (queryTerms.length > 0) {
      const haystack = [
        entry.title,
        entry.subtitle,
        entry.category,
        entry.level,
        ...(entry.tags || [])
      ]
        .join(' ')
        .toLowerCase();
      for (const term of queryTerms) {
        if (!haystack.includes(term)) {
          return false;
        }
      }
    }
    return true;
  });
}

export function computeFormatCounts(
  entries: readonly CatalogEntry[]
): Record<'all' | CatalogMediaFormat, number> {
  const counts: Record<'all' | CatalogMediaFormat, number> = {
    all: entries.length,
    film: 0,
    short: 0,
    podcast: 0,
    youtube: 0,
    scene: 0
  };
  for (const entry of entries) {
    if (entry.format in counts) {
      counts[entry.format] += 1;
    }
  }
  return counts;
}

export interface LoadCatalogOptions {
  url?: string;
  fetchImpl?: typeof fetch;
  baselineEntries: CatalogEntry[];
}

export interface LoadCatalogResult {
  entries: CatalogEntry[];
  source: 'network' | 'cache' | 'baseline';
  generatedAt: string | null;
}

/**
 * Loads verified catalog.json with localStorage snapshot fallback and built-in baseline fallback.
 */
export async function loadVerifiedCatalog(
  options: LoadCatalogOptions
): Promise<LoadCatalogResult> {
  const url = options.url || DEFAULT_CATALOG_URL;
  const fetchFn = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);

  if (fetchFn) {
    try {
      const res = await fetchFn(url, { credentials: 'same-origin' });
      if (res.ok) {
        const contentType = res.headers?.get?.('content-type') || '';
        if (!/\btext\/html\b/i.test(contentType)) {
          const json = (await res.json()) as unknown;
          const manifest = validateCatalogManifest(json);
          if (manifest) {
            writeStorageJson(CATALOG_CACHE_STORAGE_KEY, manifest);
            return {
              entries: manifest.entries,
              source: 'network',
              generatedAt: manifest.generatedAt
            };
          }
        }
      }
    } catch {
      // Fall through to cached manifest or baseline
    }
  }

  const cached = validateCatalogManifest(
    readStorageJson<unknown>(CATALOG_CACHE_STORAGE_KEY, null)
  );
  if (cached) {
    return {
      entries: cached.entries,
      source: 'cache',
      generatedAt: cached.generatedAt
    };
  }

  return {
    entries: [...options.baselineEntries],
    source: 'baseline',
    generatedAt: null
  };
}
