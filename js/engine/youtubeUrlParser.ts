/**
 * PURPOSE: Phase 54 — Pure Deterministic YouTube URL & Video ID Parser (Zero DOM).
 * WHY THIS EXISTS: Validates untrusted YouTube links (watch, youtu.be, shorts, embed, mobile,
 *                  raw 11-char IDs, and ?t=/start timestamps) and produces privacy-enhanced
 *                  youtube-nocookie.com embed URLs and thumbnails safely.
 */

export interface ParsedYouTubeUrl {
  videoId: string;
  startSeconds?: number;
  embedUrl: string;
  thumbnailUrl: string;
}

export const YOUTUBE_VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
export const YOUTUBE_ID_RE = YOUTUBE_VIDEO_ID_RE;

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com'
]);

const SCHEMELESS_HOST_RE =
  /^(?:www\.|m\.|music\.)?(?:youtube\.com|youtu\.be|youtube-nocookie\.com)(?:\/|\?|$)/i;

/**
 * Canonical strict 11-character YouTube video ID validator.
 */
export function isValidYouTubeVideoId(candidate: unknown): candidate is string {
  return typeof candidate === 'string' && YOUTUBE_VIDEO_ID_RE.test(candidate);
}

export const isValidYouTubeId = isValidYouTubeVideoId;

/**
 * Parses YouTube timestamp formats into non-negative whole seconds:
 *   "90", "90s", "1m30s", "1h2m3s", "2m", "45S"
 */
export function parseYouTubeTimestamp(raw: string | null | undefined): number | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed) return undefined;

  if (/^\d+$/.test(trimmed)) {
    const val = Number(trimmed);
    return Number.isFinite(val) && val >= 0 ? val : undefined;
  }

  const hmsMatch = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(trimmed);
  if (!hmsMatch || (!hmsMatch[1] && !hmsMatch[2] && !hmsMatch[3])) {
    return undefined;
  }

  const hours = hmsMatch[1] ? Number(hmsMatch[1]) : 0;
  const mins = hmsMatch[2] ? Number(hmsMatch[2]) : 0;
  const secs = hmsMatch[3] ? Number(hmsMatch[3]) : 0;
  const total = hours * 3600 + mins * 60 + secs;
  return Number.isFinite(total) && total >= 0 ? total : undefined;
}

export function buildYouTubeEmbedUrl(videoId: string, startSeconds?: number): string {
  const base = `https://www.youtube-nocookie.com/embed/${videoId}`;
  if (typeof startSeconds === 'number' && Number.isFinite(startSeconds) && startSeconds > 0) {
    return `${base}?start=${Math.floor(startSeconds)}`;
  }
  return base;
}

export function buildYouTubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}

/**
 * Parses standard YouTube URLs or a raw 11-character video ID into a validated embed payload.
 * Returns null for invalid hosts, disallowed schemes (e.g. javascript:), or malformed video IDs.
 */
export function parseYouTubeUrl(rawInput: string | null | undefined): ParsedYouTubeUrl | null {
  if (typeof rawInput !== 'string') return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  // 1. Raw 11-character video ID
  if (YOUTUBE_VIDEO_ID_RE.test(trimmed)) {
    return {
      videoId: trimmed,
      embedUrl: buildYouTubeEmbedUrl(trimmed),
      thumbnailUrl: buildYouTubeThumbnailUrl(trimmed)
    };
  }

  // 2. Parse as URL (allow scheme-less YouTube hostnames only)
  const normalized = SCHEMELESS_HOST_RE.test(trimmed) ? `https://${trimmed}` : trimmed;

  let url: URL;
  try {
    url = new URL(normalized);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return null;
  }

  const host = url.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return null;
  }

  const pathSegments = url.pathname.split('/').filter(Boolean);
  let videoId: string | null = null;

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    videoId = pathSegments[0] || null;
  } else if (pathSegments[0] === 'watch') {
    videoId = url.searchParams.get('v');
  } else if (
    pathSegments[0] === 'shorts' ||
    pathSegments[0] === 'embed' ||
    pathSegments[0] === 'live' ||
    pathSegments[0] === 'v'
  ) {
    videoId = pathSegments[1] || null;
  } else if (url.searchParams.has('v')) {
    videoId = url.searchParams.get('v');
  }

  if (!isValidYouTubeVideoId(videoId)) {
    return null;
  }

  // Check ?t=, ?start=, or hash #t=
  let startRaw = url.searchParams.get('t') ?? url.searchParams.get('start');
  if (!startRaw && url.hash) {
    const hashMatch = /(?:^|[#&])t=([^&]+)/i.exec(url.hash);
    if (hashMatch) startRaw = hashMatch[1];
  }
  const startSeconds = parseYouTubeTimestamp(startRaw);

  const result: ParsedYouTubeUrl = {
    videoId,
    embedUrl: buildYouTubeEmbedUrl(videoId, startSeconds),
    thumbnailUrl: buildYouTubeThumbnailUrl(videoId)
  };
  if (startSeconds !== undefined) {
    result.startSeconds = startSeconds;
  }
  return result;
}
