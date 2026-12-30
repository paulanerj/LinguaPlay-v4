/**
 * PURPOSE: Phase 62 — Podcast RSS Feed Loader & 3-Tier Transcript Waterfall Engine (Zero DOM).
 * WHY THIS EXISTS: Fetches normalized Mandarin podcast RSS feeds via /api/rss-proxy, lazily loads
 *                  public/data/podcast-directory.json (0.00 kB in JS bundle), and resolves episode
 *                  transcripts across 3 tiers:
 *                    Tier 1: Podcasting 2.0 <podcast:transcript> (.srt / .vtt / .json / .lrc)
 *                    Tier 2: Mandarin show-notes detection -> proportional draft SRT
 *                    Tier 3: Audio-Only playback with 1-tap Attach / Tap-to-Sync + future ASR seam
 */

import { convertLrcToSrt, isLrcText } from './lrcParser.ts';
import { extractHanziChars, formatSrtTimestamp, HANZI_RE } from './sharedUtils.ts';
import { subtitleCacheStore } from './subtitleCacheStore.ts';

export interface PodcastDirectoryEntry {
  id: string;
  title: string;
  author: string;
  hskBand: string;
  category: string;
  description: string;
  feedUrl: string;
  hasTranscriptTag: boolean;
  language: string;
}

export interface PodcastEpisode {
  guid: string;
  title: string;
  audioUrl: string;
  durationSec?: number;
  pubDate?: string;
  description: string;
  transcriptUrl?: string;
  transcriptType?: string;
}

export interface PodcastFeedPayload {
  feedUrl: string;
  title: string;
  author: string;
  description: string;
  artworkUrl?: string;
  language: string;
  episodes: PodcastEpisode[];
}

export type EpisodeTranscriptTier = 'transcript' | 'show_notes' | 'audio_only';

export interface EpisodeTranscriptResult {
  tier: EpisodeTranscriptTier;
  srt: string;
  lineCount: number;
  sourceLabel: string;
  fromCache?: boolean;
}

/**
 * Clean seam for future server-side or local ASR transcription (e.g., Phase 63+ Whisper/Gemini).
 */
export interface AudioTranscriptionProvider {
  readonly name: string;
  transcribeAudio(
    audioUrl: string,
    signal?: AbortSignal
  ): Promise<{ srtText: string; language?: string } | null>;
}

export const noopAudioTranscriptionProvider: AudioTranscriptionProvider = {
  name: 'none',
  async transcribeAudio() {
    return null;
  }
};

let activeAudioTranscriptionProvider: AudioTranscriptionProvider = noopAudioTranscriptionProvider;

export function getAudioTranscriptionProvider(): AudioTranscriptionProvider {
  return activeAudioTranscriptionProvider;
}

export function setAudioTranscriptionProvider(provider: AudioTranscriptionProvider): void {
  activeAudioTranscriptionProvider = provider || noopAudioTranscriptionProvider;
}

let cachedDirectory: PodcastDirectoryEntry[] | null = null;

/**
 * Lazily loads the verified Mandarin podcast starter directory from /data/podcast-directory.json.
 */
export async function loadPodcastDirectory(
  fetchImpl?: typeof fetch
): Promise<PodcastDirectoryEntry[]> {
  if (cachedDirectory) return [...cachedDirectory];

  const fn = fetchImpl || (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fn) return [];

  try {
    const res = await fn('/data/podcast-directory.json', { credentials: 'same-origin' });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    if (!Array.isArray(data)) return [];
    cachedDirectory = data.filter(
      (item): item is PodcastDirectoryEntry =>
        Boolean(item && typeof item === 'object' && typeof (item as PodcastDirectoryEntry).feedUrl === 'string')
    );
    return [...cachedDirectory];
  } catch {
    return [];
  }
}

export function clearPodcastDirectoryCache(): void {
  cachedDirectory = null;
}

export type FetchPodcastFeedResult =
  | { ok: true; feed: PodcastFeedPayload }
  | { ok: false; error: string };

/**
 * Fetches and normalizes any public HTTPS podcast RSS/Atom feed via /api/rss-proxy.
 */
export async function fetchPodcastFeed(
  feedUrl: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}
): Promise<FetchPodcastFeedResult> {
  const trimmed = String(feedUrl || '').trim();
  if (!trimmed) {
    return { ok: false, error: 'Paste a public HTTPS podcast RSS feed link first.' };
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Enter a valid HTTPS podcast RSS link.' };
  }
  if (parsedUrl.protocol !== 'https:') {
    return { ok: false, error: 'Only secure https:// podcast RSS links are supported.' };
  }

  const fn = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fn) {
    return { ok: false, error: 'Network requests are unavailable in this environment.' };
  }

  try {
    const endpoint = `/api/rss-proxy?url=${encodeURIComponent(parsedUrl.toString())}`;
    const res = await fn(endpoint, {
      method: 'GET',
      credentials: 'same-origin',
      signal: options.signal,
      headers: { Accept: 'application/json' }
    });

    const contentType = res.headers?.get?.('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error: 'Podcast RSS proxy is unavailable offline. Try again when connected.'
      };
    }

    const payload = (await res.json()) as {
      ok?: boolean;
      error?: string;
      feedUrl?: string;
      title?: string;
      author?: string;
      description?: string;
      artworkUrl?: string;
      language?: string;
      episodes?: PodcastEpisode[];
    };

    if (!res.ok || !payload.ok || !Array.isArray(payload.episodes)) {
      return {
        ok: false,
        error: payload.error || 'Could not load this podcast feed right now.'
      };
    }

    return {
      ok: true,
      feed: {
        feedUrl: payload.feedUrl || parsedUrl.toString(),
        title: payload.title || 'Mandarin Podcast',
        author: payload.author || '',
        description: payload.description || '',
        artworkUrl: payload.artworkUrl,
        language: payload.language || 'zh',
        episodes: payload.episodes
      }
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return { ok: false, error: 'Feed request was cancelled.' };
    }
    return {
      ok: false,
      error: 'Unable to reach this podcast feed. Check your connection and try again.'
    };
  }
}

const URL_STRIP_RE = /https?:\/\/\S+/gi;
const EMAIL_STRIP_RE = /\b[\w.+-]+@[\w-]+\.[\w.-]+\b/gi;
const LATIN_RE = /[A-Za-z]/g;

/**
 * Strips URLs, emails, and promo lines from episode show notes to evaluate true Mandarin study text.
 */
export function cleanShowNotesText(description: string): string {
  return String(description || '')
    .replace(URL_STRIP_RE, ' ')
    .replace(EMAIL_STRIP_RE, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^(follow us|subscribe|support us|patreon|instagram|youtube|spotify|apple podcasts)/i.test(line))
    .join('\n')
    .trim();
}

/**
 * Tier 2 detector: returns true when show notes contain substantial Mandarin prose
 * (>= 18 Hanzi characters and >= 25% Hanzi ratio vs Latin characters).
 */
export function detectMandarinShowNotes(description: string): boolean {
  const cleaned = cleanShowNotesText(description);
  if (!cleaned) return false;
  const hanziCount = extractHanziChars(cleaned).length;
  if (hanziCount < 18) return false;
  const latinMatches = cleaned.match(LATIN_RE);
  const latinCount = latinMatches ? latinMatches.length : 0;
  const ratio = hanziCount / Math.max(1, hanziCount + latinCount);
  return ratio >= 0.25;
}

/**
 * Fast synchronous transcript tier classifier for episode list rendering (Zero-Pill labels).
 */
export function classifyEpisodeTranscriptTier(episode: PodcastEpisode): EpisodeTranscriptTier {
  if (episode.transcriptUrl && episode.transcriptUrl.trim()) {
    return 'transcript';
  }
  if (detectMandarinShowNotes(episode.description)) {
    return 'show_notes';
  }
  return 'audio_only';
}

/**
 * Builds a proportional character-weighted draft SRT track from Mandarin show notes
 * so learners can immediately read, tokenize, and save flashcards while listening.
 */
export function buildDraftSrtFromShowNotes(
  description: string,
  durationSec?: number
): { srt: string; lineCount: number } {
  const cleaned = cleanShowNotesText(description);
  if (!cleaned) return { srt: '', lineCount: 0 };

  const rawLines = cleaned
    .split('\n')
    .flatMap((para) =>
      para
        .split(/(?<=[。！？!?])/)
        .map((s) => s.trim())
        .filter(Boolean)
    )
    .filter((line) => HANZI_RE.test(line) && line.length >= 2);

  if (rawLines.length === 0) return { srt: '', lineCount: 0 };

  const cappedLines = rawLines.slice(0, 160);
  const weights = cappedLines.map((line) => Math.max(4, line.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const hasDuration =
    typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec >= 15;
  const effectiveDuration = hasDuration
    ? Math.max(cappedLines.length * 1.8, Math.min(durationSec, 7200))
    : Math.max(12, Math.round(totalWeight / 3.2));

  const introPad = Math.min(2, effectiveDuration * 0.02);
  const usableDuration = Math.max(8, effectiveDuration - introPad * 2);

  let cursor = introPad;
  const blocks: string[] = [];

  for (let i = 0; i < cappedLines.length; i++) {
    const share = (weights[i] / totalWeight) * usableDuration;
    const cueDur = Math.max(1.4, share);
    const start = cursor;
    const end = i === cappedLines.length - 1 ? Math.max(start + 1.5, effectiveDuration) : start + cueDur;
    cursor = end;
    blocks.push(
      `${i + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${cappedLines[i]}`
    );
  }

  return {
    srt: blocks.join('\n\n'),
    lineCount: blocks.length
  };
}

function normalizeVttTimestampToSrt(ts: string): string {
  const cleaned = ts.trim().replace('.', ',');
  const parts = cleaned.split(':');
  if (parts.length === 2) {
    const [mm, ssMs] = parts;
    const [ss, ms = '000'] = ssMs.split(',');
    return `00:${mm.padStart(2, '0')}:${ss.padStart(2, '0')},${ms.padEnd(3, '0').slice(0, 3)}`;
  }
  if (parts.length === 3) {
    const [hh, mm, ssMs] = parts;
    const [ss, ms = '000'] = ssMs.split(',');
    return `${hh.padStart(2, '0')}:${mm.padStart(2, '0')}:${ss.padStart(2, '0')},${ms.padEnd(3, '0').slice(0, 3)}`;
  }
  return cleaned;
}

/**
 * Converts a Podcasting 2.0 transcript payload (.srt, .vtt, .lrc, JSON segments, or plain Mandarin)
 * into clean standard SRT compatible with RC-1 subtitleParser.
 */
export function convertTranscriptPayloadToSrt(
  rawContent: string,
  contentType = '',
  fallbackDurationSec?: number
): { srt: string; lineCount: number } {
  const trimmed = String(rawContent || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return { srt: '', lineCount: 0 };

  // 1. Podcasting 2.0 JSON transcript ({ segments: [{ startTime, endTime, body }] })
  if (contentType.includes('json') || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        segments?: Array<{ startTime?: number; endTime?: number; body?: string; text?: string }>;
      };
      const segs = Array.isArray(parsed)
        ? (parsed as Array<{ startTime?: number; endTime?: number; body?: string; text?: string }>)
        : Array.isArray(parsed?.segments)
          ? parsed.segments
          : [];
      const blocks: string[] = [];
      let cueIndex = 0;
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const body = String(s?.body ?? s?.text ?? '').trim();
        if (!body) continue;
        const start = typeof s?.startTime === 'number' && Number.isFinite(s.startTime) ? Math.max(0, s.startTime) : cueIndex * 3;
        const end =
          typeof s?.endTime === 'number' && Number.isFinite(s.endTime) && s.endTime > start
            ? s.endTime
            : start + 3;
        cueIndex += 1;
        blocks.push(`${cueIndex}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${body}`);
      }
      if (blocks.length > 0) {
        return { srt: blocks.join('\n\n'), lineCount: blocks.length };
      }
    } catch {
      // Fall through to text parsers
    }
  }

  // 2. WebVTT or SRT
  if (/-->/.test(trimmed)) {
    const lines = trimmed.replace(/\r\n?/g, '\n').split('\n');
    const blocks: string[] = [];
    let cueNum = 0;
    let i = 0;
    while (i < lines.length) {
      const line = lines[i].trim();
      if (!line || /^WEBVTT/i.test(line) || /^NOTE\b/i.test(line) || /^STYLE\b/i.test(line)) {
        i += 1;
        continue;
      }
      const timeLine = line.includes('-->')
        ? line
        : i + 1 < lines.length && lines[i + 1].includes('-->')
          ? (i += 1, lines[i].trim())
          : '';
      if (!timeLine) {
        i += 1;
        continue;
      }
      const [rawStart, rawEndRest] = timeLine.split('-->');
      const rawEnd = (rawEndRest || '').trim().split(/\s+/)[0] || '';
      const startSrt = normalizeVttTimestampToSrt(rawStart || '00:00:00,000');
      const endSrt = normalizeVttTimestampToSrt(rawEnd || '00:00:03,000');

      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].trim() !== '') {
        const cleanBody = lines[i].replace(/<[^>]+>/g, '').trim();
        if (cleanBody) bodyLines.push(cleanBody);
        i += 1;
      }
      if (bodyLines.length > 0) {
        cueNum += 1;
        blocks.push(`${cueNum}\n${startSrt} --> ${endSrt}\n${bodyLines.join('\n')}`);
      }
    }
    if (blocks.length > 0) {
      return { srt: blocks.join('\n\n'), lineCount: blocks.length };
    }
  }

  // 3. Synced LRC
  if (isLrcText(trimmed)) {
    const { srt, lineCount } = convertLrcToSrt(trimmed);
    if (srt && lineCount > 0) {
      return { srt, lineCount };
    }
  }

  // 4. Plain text transcript fallback
  return buildDraftSrtFromShowNotes(trimmed, fallbackDurationSec);
}

/**
 * Executes the 3-Tier Podcast Transcript Waterfall for an episode:
 *  - Cache hit in subtitleCacheStore (`pod:<guid>`)
 *  - Tier 1: Fetch `<podcast:transcript>` via `/api/rss-proxy?transcriptUrl=...` & cache locally
 *  - Tier 2: Mandarin show-notes detection -> proportional draft SRT
 *  - Optional AudioTranscriptionProvider seam
 *  - Tier 3: Audio-Only playback metadata (0 blocking, 1-tap Attach / Tap-to-Sync)
 */
export async function resolveEpisodeTranscript(
  episode: PodcastEpisode,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal; skipCache?: boolean } = {}
): Promise<EpisodeTranscriptResult> {
  const cacheKey = `pod:${episode.guid}`;

  if (!options.skipCache) {
    const cached = await subtitleCacheStore.getCachedSubtitle(cacheKey);
    if (cached && cached.trim()) {
      const lineCount = (cached.match(/-->/g) || []).length;
      return {
        tier: 'transcript',
        srt: cached,
        lineCount: Math.max(1, lineCount),
        sourceLabel: 'Transcript Ready',
        fromCache: true
      };
    }
  }

  // Tier 1: Podcasting 2.0 <podcast:transcript>
  if (episode.transcriptUrl) {
    const fn = options.fetchImpl || (typeof fetch !== 'undefined' ? fetch : undefined);
    if (fn) {
      try {
        const endpoint = `/api/rss-proxy?transcriptUrl=${encodeURIComponent(episode.transcriptUrl)}`;
        const res = await fn(endpoint, {
          method: 'GET',
          credentials: 'same-origin',
          signal: options.signal,
          headers: { Accept: 'application/json' }
        });
        if (res.ok) {
          const data = (await res.json()) as {
            ok?: boolean;
            content?: string;
            contentType?: string;
          };
          if (data.ok && typeof data.content === 'string' && data.content.trim()) {
            const converted = convertTranscriptPayloadToSrt(
              data.content,
              data.contentType || episode.transcriptType || '',
              episode.durationSec
            );
            if (converted.srt && converted.lineCount > 0) {
              await subtitleCacheStore.putCachedSubtitle(cacheKey, converted.srt);
              return {
                tier: 'transcript',
                srt: converted.srt,
                lineCount: converted.lineCount,
                sourceLabel: 'Transcript Ready'
              };
            }
          }
        }
      } catch {
        // Gracefully fall through to Tier 2 / Tier 3
      }
    }
  }

  // Tier 2: Mandarin Show Notes -> proportional draft SRT
  if (detectMandarinShowNotes(episode.description)) {
    const draft = buildDraftSrtFromShowNotes(episode.description, episode.durationSec);
    if (draft.srt && draft.lineCount > 0) {
      return {
        tier: 'show_notes',
        srt: draft.srt,
        lineCount: draft.lineCount,
        sourceLabel: 'Show Notes Draft'
      };
    }
  }

  // Future ASR Provider seam (no-op by default in v1.2.0)
  if (activeAudioTranscriptionProvider && activeAudioTranscriptionProvider.name !== 'none') {
    try {
      const transcribed = await activeAudioTranscriptionProvider.transcribeAudio(
        episode.audioUrl,
        options.signal
      );
      if (transcribed && transcribed.srtText.trim()) {
        const lineCount = Math.max(1, (transcribed.srtText.match(/-->/g) || []).length);
        await subtitleCacheStore.putCachedSubtitle(cacheKey, transcribed.srtText);
        return {
          tier: 'transcript',
          srt: transcribed.srtText,
          lineCount,
          sourceLabel: 'Auto-Transcribed'
        };
      }
    } catch {
      // Fall through cleanly to Audio Only
    }
  }

  // Tier 3: Audio-Only
  return {
    tier: 'audio_only',
    srt: '',
    lineCount: 0,
    sourceLabel: 'Audio Only'
  };
}

export function formatEpisodeDuration(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '';
  const totalMin = Math.round(sec / 60);
  if (totalMin < 1) return `${Math.round(sec)}s`;
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

export function formatEpisodeDate(pubDate?: string): string {
  if (!pubDate) return '';
  const parsed = Date.parse(pubDate);
  if (!Number.isFinite(parsed)) return '';
  try {
    return new Date(parsed).toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  } catch {
    return '';
  }
}
