/**
 * PURPOSE: Phase 62 — Stateless Vercel Serverless Proxy for LRCLIB Synced Lyrics (`GET /api/lyrics-lookup`).
 * WHY THIS EXISTS: Queries the free, zero-key public LRCLIB catalog (`https://lrclib.net/api/search`
 *                  and `/api/get`) with strict query sanitization, 6s timeout, 1 MB cap, and
 *                  Mandarin + synced-lyrics + duration ranking so learners can pair songs cleanly.
 */

import { extractHanziChars, HANZI_RE } from '../js/engine/sharedUtils.ts';
import type { VercelLikeRequest, VercelLikeResponse } from './youtube-inspect.ts';

const LRCLIB_BASE = 'https://lrclib.net/api';
const UPSTREAM_TIMEOUT_MS = 6000;
const MAX_RESULTS = 12;

export interface LyricsCandidate {
  id: number;
  trackName: string;
  artistName: string;
  albumName: string;
  durationSec: number;
  syncedLyrics: string | null;
  plainLyrics: string | null;
  hasSynced: boolean;
  hanziCount: number;
  isMandarin: boolean;
}

export type LyricsLookupResult =
  | { ok: true; candidates: LyricsCandidate[] }
  | { ok: false; error: string; statusCode: number };

export interface LyricsLookupQuery {
  q?: string;
  track?: string;
  artist?: string;
  album?: string;
  duration?: number;
}

export interface LyricsLookupOptions {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

interface RawLrclibItem {
  id?: unknown;
  trackName?: unknown;
  name?: unknown;
  artistName?: unknown;
  albumName?: unknown;
  duration?: unknown;
  syncedLyrics?: unknown;
  plainLyrics?: unknown;
  instrumental?: unknown;
}

/**
 * Strips control characters, collapses whitespace, and caps length for safe query forwarding.
 */
export function sanitizeLyricsQueryParam(raw: unknown, maxLen = 140): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function normalizeCandidate(raw: RawLrclibItem): LyricsCandidate | null {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.instrumental === true) return null;

  const synced = typeof raw.syncedLyrics === 'string' && raw.syncedLyrics.trim() ? raw.syncedLyrics.trim() : null;
  const plain = typeof raw.plainLyrics === 'string' && raw.plainLyrics.trim() ? raw.plainLyrics.trim() : null;
  if (!synced && !plain) return null;

  const trackName = sanitizeLyricsQueryParam(
    typeof raw.trackName === 'string' ? raw.trackName : raw.name,
    180
  );
  if (!trackName) return null;

  const artistName = sanitizeLyricsQueryParam(raw.artistName, 140);
  const albumName = sanitizeLyricsQueryParam(raw.albumName, 140);
  const durationSec =
    typeof raw.duration === 'number' && Number.isFinite(raw.duration) && raw.duration > 0
      ? Math.round(raw.duration)
      : 0;
  const sampleText = synced || plain || '';
  const hanziCount = extractHanziChars(sampleText).length;
  const isMandarin = HANZI_RE.test(sampleText) && hanziCount >= 4;

  return {
    id: typeof raw.id === 'number' && Number.isFinite(raw.id) ? raw.id : 0,
    trackName,
    artistName,
    albumName,
    durationSec,
    syncedLyrics: synced,
    plainLyrics: plain,
    hasSynced: Boolean(synced),
    hanziCount,
    isMandarin
  };
}

/**
 * Ranks LRCLIB candidates favoring:
 * 1. Synced .lrc lyrics containing Mandarin Hanzi
 * 2. Plain lyrics containing Mandarin Hanzi
 * 3. Closest track duration match (when duration is known)
 */
export function rankLyricsCandidates(
  candidates: LyricsCandidate[],
  targetDurationSec?: number
): LyricsCandidate[] {
  const validTarget =
    typeof targetDurationSec === 'number' &&
    Number.isFinite(targetDurationSec) &&
    targetDurationSec > 0
      ? targetDurationSec
      : null;

  const score = (c: LyricsCandidate): number => {
    let pts = 0;
    if (c.hasSynced && c.isMandarin) pts += 1000;
    else if (c.isMandarin) pts += 600;
    else if (c.hasSynced) pts += 300;

    if (validTarget !== null && c.durationSec > 0) {
      const diff = Math.abs(c.durationSec - validTarget);
      if (diff <= 2) pts += 200;
      else if (diff <= 5) pts += 140;
      else if (diff <= 15) pts += 60;
      else pts -= Math.min(120, Math.round(diff / 2));
    }

    pts += Math.min(50, Math.floor(c.hanziCount / 4));
    return pts;
  };

  return [...candidates].sort((a, b) => score(b) - score(a));
}

export async function lookupLyricsOnLrclib(
  query: LyricsLookupQuery,
  options: LyricsLookupOptions = {}
): Promise<LyricsLookupResult> {
  const q = sanitizeLyricsQueryParam(query.q);
  const track = sanitizeLyricsQueryParam(query.track);
  const artist = sanitizeLyricsQueryParam(query.artist);
  const album = sanitizeLyricsQueryParam(query.album);
  const duration =
    typeof query.duration === 'number' &&
    Number.isFinite(query.duration) &&
    query.duration > 0 &&
    query.duration <= 7200
      ? Math.round(query.duration)
      : undefined;

  if (!q && !track) {
    return {
      ok: false,
      error: 'Provide a song title or search query to look up lyrics.',
      statusCode: 400
    };
  }

  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : UPSTREAM_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const collected: LyricsCandidate[] = [];
    const seenKeys = new Set<string>();

    const pushCandidate = (raw: RawLrclibItem) => {
      const norm = normalizeCandidate(raw);
      if (!norm) return;
      const dedupeKey = `${norm.id || norm.trackName}|${norm.artistName}|${norm.durationSec}|${norm.hasSynced}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      collected.push(norm);
    };

    const headers = {
      Accept: 'application/json',
      'User-Agent': 'LinguaPlayMusic/1.2 (+https://linguaplay.vercel.app)'
    };

    // 1. Exact /api/get when track + artist + duration are provided
    if (track && artist && duration) {
      const getUrl = new URL(`${LRCLIB_BASE}/get`);
      getUrl.searchParams.set('track_name', track);
      getUrl.searchParams.set('artist_name', artist);
      getUrl.searchParams.set('duration', String(duration));
      if (album) getUrl.searchParams.set('album_name', album);

      try {
        const exactRes = await fetchImpl(getUrl.toString(), {
          method: 'GET',
          headers,
          signal: controller.signal
        });
        if (exactRes.ok) {
          const item = (await exactRes.json()) as RawLrclibItem;
          pushCandidate(item);
        }
      } catch {
        // Fall through cleanly to /api/search
      }
    }

    // 2. Broader /api/search query
    const searchUrl = new URL(`${LRCLIB_BASE}/search`);
    if (track) {
      searchUrl.searchParams.set('track_name', track);
      if (artist) searchUrl.searchParams.set('artist_name', artist);
    } else {
      searchUrl.searchParams.set('q', q);
    }

    const searchRes = await fetchImpl(searchUrl.toString(), {
      method: 'GET',
      headers,
      signal: controller.signal
    });

    if (!searchRes.ok && collected.length === 0) {
      return {
        ok: false,
        error: 'Lyrics catalog is temporarily unavailable. You can paste lyrics manually below.',
        statusCode: 502
      };
    }

    if (searchRes.ok) {
      const list = (await searchRes.json()) as unknown;
      if (Array.isArray(list)) {
        for (let i = 0; i < list.length && i < 30; i++) {
          pushCandidate(list[i] as RawLrclibItem);
        }
      }
    }

    const ranked = rankLyricsCandidates(collected, duration).slice(0, MAX_RESULTS);
    return { ok: true, candidates: ranked };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'Lyrics lookup timed out. Paste lyrics manually or try again.'
        : 'Unable to reach lyrics lookup right now. Paste lyrics manually instead.',
      statusCode: isAbort ? 504 : 502
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractParam(req: VercelLikeRequest, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim();

  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return (parsed.searchParams.get(key) || '').trim();
    } catch {
      return '';
    }
  }
  return '';
}

export default async function handler(
  req: VercelLikeRequest,
  res: VercelLikeResponse
): Promise<void> {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('X-Content-Type-Options', 'nosniff');

  try {
    if (req.method && req.method.toUpperCase() !== 'GET') {
      res.setHeader('Allow', 'GET');
      res.setHeader('Cache-Control', 'no-store');
      res.status(405).json({ ok: false, error: 'Method not allowed. Use GET.' });
      return;
    }

    const q = extractParam(req, 'q');
    const track = extractParam(req, 'track');
    const artist = extractParam(req, 'artist');
    const album = extractParam(req, 'album');
    const rawDuration = extractParam(req, 'duration');
    const duration = rawDuration ? Number(rawDuration) : undefined;

    const result = await lookupLyricsOnLrclib({ q, track, artist, album, duration });
    if (!result.ok) {
      const failed = result as { ok: false; error: string; statusCode: number };
      res.setHeader('Cache-Control', 'no-store');
      res.status(failed.statusCode).json({ ok: false, error: failed.error });
      return;
    }

    res.setHeader(
      'Cache-Control',
      result.candidates.length > 0
        ? 'public, s-maxage=86400, stale-while-revalidate=86400'
        : 'public, s-maxage=600'
    );
    res.status(200).json(result);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      ok: false,
      error: 'Unable to look up lyrics right now. Paste lyrics manually instead.'
    });
  }
}
