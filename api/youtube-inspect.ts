/**
 * PURPOSE: Phase 58B — Stateless Vercel Serverless Route (`GET /api/youtube-inspect?v=<id>`).
 * WHY THIS EXISTS: Checks YouTube embeddability & metadata, discovers available Mandarin
 *                  caption tracks (preferring manual zh-Hans/zh-Hant/zh over auto-ASR) plus
 *                  optional English pairing, converts to bilingual UTF-8 .srt via the shared
 *                  zero-DOM caption parser, and degrades cleanly without ever throwing raw 500s.
 */

import {
  formatCuesToSrt,
  isAllowedYouTubeCaptionUrl,
  isValidYouTubeId,
  pairBilingualCues,
  parseYouTubeCaptionPayload,
  selectBestEnglishTrack,
  selectBestMandarinTrack,
  type CaptionCue,
  type YouTubeCaptionTrackMeta
} from '../js/engine/youtubeCaptionParser.ts';

const UPSTREAM_TIMEOUT_MS = 8000;
const MAX_CAPTION_BYTES = 1_500_000;

export type YouTubeInspectCaptionSource = 'manual-zh' | 'auto-zh' | 'none';

export interface YouTubeInspectResponse {
  ok: true;
  videoId: string;
  title: string | null;
  authorName: string | null;
  embeddable: boolean;
  captionSource: YouTubeInspectCaptionSource;
  hasEnglishTrack: boolean;
  srt: string | null;
  availableLanguages: string[];
}

export interface VercelLikeRequest {
  method?: string;
  query?: Record<string, string | string[] | undefined>;
  url?: string;
}

export interface VercelLikeResponse {
  status(code: number): VercelLikeResponse;
  setHeader(name: string, value: string): void;
  json(body: unknown): void;
}

interface RawCaptionTrack {
  baseUrl?: string;
  languageCode?: string;
  kind?: string;
  name?: { simpleText?: string; runs?: Array<{ text?: string }> };
  isTranslatable?: boolean;
}

function normalizeRawTracks(rawList: unknown): YouTubeCaptionTrackMeta[] {
  if (!Array.isArray(rawList)) return [];
  const tracks: YouTubeCaptionTrackMeta[] = [];

  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as RawCaptionTrack;
    const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : '';
    const languageCode = typeof raw.languageCode === 'string' ? raw.languageCode.trim() : '';
    if (!baseUrl || !languageCode || !isAllowedYouTubeCaptionUrl(baseUrl)) continue;

    const name =
      typeof raw.name?.simpleText === 'string'
        ? raw.name.simpleText
        : Array.isArray(raw.name?.runs)
          ? raw.name.runs.map((r) => r.text || '').join('')
          : undefined;

    tracks.push({
      baseUrl,
      languageCode,
      kind: typeof raw.kind === 'string' ? raw.kind : undefined,
      name,
      isTranslatable: Boolean(raw.isTranslatable)
    });
  }

  return tracks;
}

/**
 * Extracts captionTracks array safely from YouTube watch HTML when Innertube omits them.
 */
function extractCaptionTracksFromHtml(html: string): YouTubeCaptionTrackMeta[] {
  const marker = '"captionTracks":';
  const startIdx = html.indexOf(marker);
  if (startIdx === -1) return [];

  const arrStart = html.indexOf('[', startIdx + marker.length);
  if (arrStart === -1) return [];

  let depth = 0;
  let inString = false;
  let escaped = false;
  let endIdx = -1;

  for (let i = arrStart; i < Math.min(html.length, arrStart + 200_000); i++) {
    const ch = html[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        endIdx = i;
        break;
      }
    }
  }

  if (endIdx === -1) return [];

  try {
    const rawJson = html.slice(arrStart, endIdx + 1);
    const parsed = JSON.parse(rawJson) as unknown;
    return normalizeRawTracks(parsed);
  } catch {
    return [];
  }
}

async function fetchTextCapped(
  url: string,
  init: RequestInit,
  fetchImpl: typeof fetch
): Promise<{ ok: boolean; status: number; text: string }> {
  const res = await fetchImpl(url, init);
  if (!res.ok) {
    return { ok: false, status: res.status, text: '' };
  }
  const text = await res.text();
  if (text.length > MAX_CAPTION_BYTES) {
    return { ok: true, status: res.status, text: text.slice(0, MAX_CAPTION_BYTES) };
  }
  return { ok: true, status: res.status, text };
}

async function fetchCaptionCuesForTrack(
  track: YouTubeCaptionTrackMeta,
  signal: AbortSignal,
  fetchImpl: typeof fetch
): Promise<CaptionCue[]> {
  if (!isAllowedYouTubeCaptionUrl(track.baseUrl)) return [];

  // Prefer JSON3 for structured timestamps, fall back to raw XML
  try {
    const json3Url = new URL(track.baseUrl);
    json3Url.searchParams.set('fmt', 'json3');
    if (isAllowedYouTubeCaptionUrl(json3Url.toString())) {
      const jsonRes = await fetchTextCapped(
        json3Url.toString(),
        {
          method: 'GET',
          headers: { Accept: 'application/json, text/plain, */*' },
          signal
        },
        fetchImpl
      );
      if (jsonRes.ok && jsonRes.text.trim()) {
        const cues = parseYouTubeCaptionPayload(jsonRes.text);
        if (cues.length > 0) return cues;
      }
    }
  } catch {
    // Fall through to raw XML timedtext payload
  }

  try {
    const xmlRes = await fetchTextCapped(
      track.baseUrl,
      {
        method: 'GET',
        headers: { Accept: 'application/xml, text/xml, text/plain, */*' },
        signal
      },
      fetchImpl
    );
    if (xmlRes.ok && xmlRes.text.trim()) {
      return parseYouTubeCaptionPayload(xmlRes.text);
    }
  } catch {
    // Graceful empty fallback
  }

  return [];
}

/**
 * Pure inspect routine shared by the Vercel serverless handler and Jest tests.
 * Never throws on upstream YouTube failures — always returns a structured JSON payload.
 */
export async function inspectYouTubeVideo(
  videoId: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {}
): Promise<YouTubeInspectResponse> {
  const fetchImpl = options.fetchImpl || fetch;
  const timeoutMs =
    typeof options.timeoutMs === 'number' && options.timeoutMs > 0
      ? options.timeoutMs
      : UPSTREAM_TIMEOUT_MS;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let title: string | null = null;
  let authorName: string | null = null;
  let embeddable = true;
  let tracks: YouTubeCaptionTrackMeta[] = [];

  try {
    // 1. Live embeddability & metadata via public YouTube oEmbed
    const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;

    try {
      const oeRes = await fetchImpl(oembedUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal
      });
      if (oeRes.ok) {
        const oeJson = (await oeRes.json()) as Record<string, unknown>;
        title = typeof oeJson.title === 'string' && oeJson.title.trim() ? oeJson.title.trim() : null;
        authorName =
          typeof oeJson.author_name === 'string' && oeJson.author_name.trim()
            ? oeJson.author_name.trim()
            : null;
        embeddable = true;
      } else if (oeRes.status === 401 || oeRes.status === 403 || oeRes.status === 404) {
        embeddable = false;
      }
    } catch {
      // Keep default embeddable = true if oEmbed timed out, continue gracefully
    }

    // 2. Discover available caption tracks via YouTube Innertube player endpoint
    try {
      const playerRes = await fetchImpl('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'com.google.android.youtube/19.09.37 (Linux; U; Android 11) gzip'
        },
        body: JSON.stringify({
          videoId,
          context: {
            client: {
              clientName: 'ANDROID',
              clientVersion: '19.09.37',
              androidSdkVersion: 30,
              hl: 'en',
              gl: 'US'
            }
          }
        }),
        signal: controller.signal
      });

      if (playerRes.ok) {
        const playerJson = (await playerRes.json()) as {
          videoDetails?: { title?: string; author?: string };
          playabilityStatus?: { playableInEmbed?: boolean };
          captions?: {
            playerCaptionsTracklistRenderer?: {
              captionTracks?: unknown;
            };
          };
        };

        if (!title && typeof playerJson?.videoDetails?.title === 'string') {
          title = playerJson.videoDetails.title.trim() || null;
        }
        if (!authorName && typeof playerJson?.videoDetails?.author === 'string') {
          authorName = playerJson.videoDetails.author.trim() || null;
        }
        if (playerJson?.playabilityStatus?.playableInEmbed === false) {
          embeddable = false;
        }
        tracks = normalizeRawTracks(
          playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks
        );
      }
    } catch {
      // Fall through to watch HTML fallback
    }

    // 3. Fallback: parse captionTracks from watch page HTML if Innertube returned none
    if (tracks.length === 0) {
      try {
        const watchRes = await fetchTextCapped(
          watchUrl,
          {
            method: 'GET',
            headers: {
              'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
              'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
            },
            signal: controller.signal
          },
          fetchImpl
        );
        if (watchRes.ok && watchRes.text) {
          tracks = extractCaptionTracksFromHtml(watchRes.text);
        }
      } catch {
        // Graceful fallback
      }
    }

    const availableLanguages = Array.from(new Set(tracks.map((t) => t.languageCode)));
    const selectedMandarin = selectBestMandarinTrack(tracks);

    if (!selectedMandarin) {
      return {
        ok: true,
        videoId,
        title,
        authorName,
        embeddable,
        captionSource: 'none',
        hasEnglishTrack: false,
        srt: null,
        availableLanguages
      };
    }

    const selectedEnglish = selectBestEnglishTrack(tracks);
    const [zhCues, enCues] = await Promise.all([
      fetchCaptionCuesForTrack(selectedMandarin.track, controller.signal, fetchImpl),
      selectedEnglish
        ? fetchCaptionCuesForTrack(selectedEnglish, controller.signal, fetchImpl)
        : Promise.resolve([])
    ]);

    if (zhCues.length === 0) {
      return {
        ok: true,
        videoId,
        title,
        authorName,
        embeddable,
        captionSource: 'none',
        hasEnglishTrack: false,
        srt: null,
        availableLanguages
      };
    }

    const paired = pairBilingualCues(zhCues, enCues);
    const hasEnglishTrack = enCues.length > 0 && paired.some((c) => Boolean(c.en));
    const srt = formatCuesToSrt(paired);

    return {
      ok: true,
      videoId,
      title,
      authorName,
      embeddable,
      captionSource: srt ? selectedMandarin.source : 'none',
      hasEnglishTrack: Boolean(srt && hasEnglishTrack),
      srt: srt || null,
      availableLanguages
    };
  } catch {
    return {
      ok: true,
      videoId,
      title,
      authorName,
      embeddable,
      captionSource: 'none',
      hasEnglishTrack: false,
      srt: null,
      availableLanguages: []
    };
  } finally {
    clearTimeout(timer);
  }
}

function extractQueryVideoId(req: VercelLikeRequest): string {
  const fromQuery = req.query?.v;
  if (typeof fromQuery === 'string') return fromQuery.trim();
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0].trim();

  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      const parsed = new URL(req.url, 'https://localhost');
      return (parsed.searchParams.get('v') || '').trim();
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

    const videoId = extractQueryVideoId(req);
    if (!isValidYouTubeId(videoId)) {
      res.setHeader('Cache-Control', 'no-store');
      res.status(400).json({
        ok: false,
        error: 'Invalid or missing YouTube video ID. Expected 11-character alphanumeric ID in ?v=.'
      });
      return;
    }

    const payload = await inspectYouTubeVideo(videoId);
    res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
    res.status(200).json(payload);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({
      ok: false,
      error: 'Unable to inspect YouTube video right now. Paste subtitles manually to continue.'
    });
  }
}
