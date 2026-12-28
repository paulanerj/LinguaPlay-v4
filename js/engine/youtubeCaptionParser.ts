/**
 * PURPOSE: Phase 58B — Pure Zero-DOM YouTube Caption Parser, Validator & Bilingual Aligner.
 * WHY THIS EXISTS: Shared cleanly between Vercel serverless (/api/youtube-inspect) and Jest
 *                  unit tests. Validates YouTube IDs strictly, prioritizes manual Mandarin
 *                  caption tracks over auto-ASR, parses YouTube JSON3/XML captions into
 *                  monotonic UTF-8 .srt, and aligns optional English gloss tracks.
 */

export const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_CAPTION_HOSTS = new Set([
  'www.youtube.com',
  'youtube.com',
  'm.youtube.com',
  'video.google.com'
]);

export interface CaptionCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface BilingualCaptionCue {
  startSec: number;
  endSec: number;
  zh: string;
  en?: string;
}

export interface YouTubeCaptionTrackMeta {
  baseUrl: string;
  languageCode: string;
  kind?: string;
  name?: string;
  isTranslatable?: boolean;
}

export interface SelectedMandarinTrack {
  track: YouTubeCaptionTrackMeta;
  source: 'manual-zh' | 'auto-zh';
}

/**
 * Strict 11-character YouTube video ID validator preventing SSRF/injection.
 */
export function isValidYouTubeId(id: unknown): id is string {
  return typeof id === 'string' && YOUTUBE_ID_RE.test(id);
}

/**
 * Verifies a YouTube timedtext URL uses HTTPS and an allowlisted YouTube host.
 */
export function isAllowedYouTubeCaptionUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' && ALLOWED_CAPTION_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' '
};

function decodeEntityPass(text: string): string {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|(amp|lt|gt|quot|apos|nbsp));/g,
    (match, dec: string | undefined, hex: string | undefined, named: string | undefined) => {
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : match;
      }
      if (named !== undefined && named in NAMED_ENTITIES) {
        return NAMED_ENTITIES[named];
      }
      return match;
    }
  );
}

/**
 * Decodes HTML/XML entities (including YouTube's occasional double-encoded &#39; / &amp;#39;).
 */
export function decodeHtmlEntities(raw: string): string {
  if (!raw || !raw.includes('&')) return raw;
  const once = decodeEntityPass(raw);
  // Handle YouTube XML double-encoding such as &amp;#39; or &amp;quot; in at most one extra pass
  if (once !== raw && /&(?:#\d+|#x[0-9a-fA-F]+|amp|lt|gt|quot|apos|nbsp);/.test(once)) {
    return decodeEntityPass(once);
  }
  return once;
}

/**
 * Strips inline XML/HTML caption tags, control characters, and collapses whitespace cleanly.
 */
export function cleanCaptionText(raw: string): string {
  const decoded = decodeHtmlEntities(String(raw || ''));
  return decoded
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u200b\ufeff]/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Enforces strictly monotonic start timestamps and positive cue durations.
 */
export function normalizeMonotonicCues(rawCues: CaptionCue[]): CaptionCue[] {
  const valid = rawCues
    .filter(
      (c) =>
        c &&
        typeof c.text === 'string' &&
        c.text.trim().length > 0 &&
        Number.isFinite(c.startSec) &&
        Number.isFinite(c.endSec)
    )
    .map((c) => ({
      startSec: Math.max(0, Number(c.startSec)),
      endSec: Math.max(0, Number(c.endSec)),
      text: c.text.trim()
    }))
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec);

  const normalized: CaptionCue[] = [];
  for (let i = 0; i < valid.length; i++) {
    const cur = valid[i];
    let startSec = cur.startSec;
    if (normalized.length > 0) {
      const prev = normalized[normalized.length - 1];
      if (startSec < prev.startSec) {
        startSec = prev.startSec;
      }
    }
    let endSec = cur.endSec;
    if (endSec <= startSec) {
      const nextStart = i + 1 < valid.length ? valid[i + 1].startSec : startSec + 2.5;
      endSec = Math.max(startSec + 0.5, Math.min(startSec + 4.0, nextStart));
    }
    normalized.push({
      startSec: Number(startSec.toFixed(3)),
      endSec: Number(endSec.toFixed(3)),
      text: cur.text
    });
  }
  return normalized;
}

/**
 * Parses YouTube XML timedtext payloads (supports both <text start dur> and format3 <p t d>).
 */
export function parseYouTubeXmlCaptions(xml: string): CaptionCue[] {
  const source = String(xml || '').trim();
  if (!source) return [];

  const cues: CaptionCue[] = [];

  // Format 1: Classic <text start="1.23" dur="2.5">...</text>
  const textTagRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  let match: RegExpExecArray | null;
  while ((match = textTagRe.exec(source)) !== null) {
    const attrs = match[1] || '';
    const body = match[2] || '';
    const startMatch = /\bstart="([^"]+)"/i.exec(attrs);
    const durMatch = /\bdur="([^"]+)"/i.exec(attrs);
    const startSec = startMatch ? Number.parseFloat(startMatch[1]) : NaN;
    const durSec = durMatch ? Number.parseFloat(durMatch[1]) : 2.2;
    const text = cleanCaptionText(body);
    if (!Number.isFinite(startSec) || !text) continue;
    const safeDur = Number.isFinite(durSec) && durSec > 0 ? durSec : 2.2;
    cues.push({ startSec, endSec: startSec + safeDur, text });
  }

  if (cues.length > 0) {
    return normalizeMonotonicCues(cues);
  }

  // Format 2: Timedtext srv3 <p t="1230" d="2500"><s>...</s></p>
  const pTagRe = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
  while ((match = pTagRe.exec(source)) !== null) {
    const attrs = match[1] || '';
    const body = match[2] || '';
    const tMatch = /\bt="(\d+)"/i.exec(attrs);
    const dMatch = /\bd="(\d+)"/i.exec(attrs);
    const tMs = tMatch ? Number.parseInt(tMatch[1], 10) : NaN;
    const dMs = dMatch ? Number.parseInt(dMatch[1], 10) : 2200;
    const text = cleanCaptionText(body);
    if (!Number.isFinite(tMs) || !text) continue;
    const startSec = tMs / 1000;
    const safeDurSec = Number.isFinite(dMs) && dMs > 0 ? dMs / 1000 : 2.2;
    cues.push({ startSec, endSec: startSec + safeDurSec, text });
  }

  return normalizeMonotonicCues(cues);
}

interface Json3Segment {
  utf8?: string;
}

interface Json3Event {
  tStartMs?: number;
  dDurationMs?: number;
  segs?: Json3Segment[];
}

/**
 * Parses YouTube fmt=json3 caption payloads into monotonic CaptionCue[].
 */
export function parseYouTubeJson3Captions(payload: string | Record<string, unknown>): CaptionCue[] {
  let obj: Record<string, unknown> | null = null;
  if (typeof payload === 'string') {
    const trimmed = payload.trim();
    if (!trimmed) return [];
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return [];
    }
  } else if (payload && typeof payload === 'object') {
    obj = payload;
  }

  if (!obj || !Array.isArray(obj.events)) return [];

  const cues: CaptionCue[] = [];
  const events = obj.events as Json3Event[];

  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (!ev || !Array.isArray(ev.segs) || typeof ev.tStartMs !== 'number') continue;

    const rawText = ev.segs
      .map((seg) => (seg && typeof seg.utf8 === 'string' ? seg.utf8 : ''))
      .join('');
    const text = cleanCaptionText(rawText);
    if (!text) continue;

    const startSec = Math.max(0, ev.tStartMs / 1000);
    const durSec =
      typeof ev.dDurationMs === 'number' && Number.isFinite(ev.dDurationMs) && ev.dDurationMs > 0
        ? ev.dDurationMs / 1000
        : 2.2;

    cues.push({
      startSec,
      endSec: startSec + durSec,
      text
    });
  }

  return normalizeMonotonicCues(cues);
}

/**
 * Auto-detects YouTube JSON3 vs XML caption payloads and returns normalized cues.
 */
export function parseYouTubeCaptionPayload(payload: string): CaptionCue[] {
  const trimmed = String(payload || '').trim();
  if (!trimmed) return [];
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return parseYouTubeJson3Captions(trimmed);
  }
  return parseYouTubeXmlCaptions(trimmed);
}

/**
 * Aligns an optional English caption track to Mandarin cues by best timestamp overlap
 * (or closest start within <= maxWindowSec, default 1.5s) for bilingual SRT output.
 */
export function pairBilingualCues(
  zhCues: CaptionCue[],
  enCues: CaptionCue[],
  maxWindowSec = 1.5
): BilingualCaptionCue[] {
  const normalizedZh = normalizeMonotonicCues(zhCues);
  const normalizedEn = normalizeMonotonicCues(enCues);

  if (normalizedEn.length === 0) {
    return normalizedZh.map((c) => ({
      startSec: c.startSec,
      endSec: c.endSec,
      zh: c.text
    }));
  }

  return normalizedZh.map((zh) => {
    let bestCue: CaptionCue | null = null;
    let bestScore = -Infinity;
    const zhMid = (zh.startSec + zh.endSec) / 2;

    for (let i = 0; i < normalizedEn.length; i++) {
      const en = normalizedEn[i];
      // Fast bounds reject outside maxWindowSec
      if (en.endSec < zh.startSec - maxWindowSec) continue;
      if (en.startSec > zh.endSec + maxWindowSec) break;

      const overlap = Math.min(zh.endSec, en.endSec) - Math.max(zh.startSec, en.startSec);
      const startDelta = Math.abs(zh.startSec - en.startSec);
      const midDelta = Math.abs(zhMid - (en.startSec + en.endSec) / 2);

      if (overlap <= 0 && startDelta > maxWindowSec && midDelta > maxWindowSec) {
        continue;
      }

      // Strongly prefer genuine time overlap, break ties by closer start/midpoint
      const score = overlap > 0 ? 100 + overlap - startDelta * 0.25 : maxWindowSec - Math.min(startDelta, midDelta);
      if (score > bestScore) {
        bestScore = score;
        bestCue = en;
      }
    }

    return bestCue
      ? { startSec: zh.startSec, endSec: zh.endSec, zh: zh.text, en: bestCue.text }
      : { startSec: zh.startSec, endSec: zh.endSec, zh: zh.text };
  });
}

export function formatSecondsToSrtClock(totalSec: number): string {
  const safe = Math.max(0, Number.isFinite(totalSec) ? totalSec : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const wholeSec = Math.floor(totalMs / 1000);
  const s = wholeSec % 60;
  const totalMin = Math.floor(wholeSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Formats monolingual or bilingual cues into clean UTF-8 SRT.
 */
export function formatCuesToSrt(cues: Array<CaptionCue | BilingualCaptionCue>): string {
  if (!Array.isArray(cues) || cues.length === 0) return '';

  const blocks: string[] = [];
  let prevStart = 0;

  for (let i = 0; i < cues.length; i++) {
    const cue = cues[i];
    const primary = 'zh' in cue ? cue.zh.trim() : cue.text.trim();
    const secondary = 'en' in cue && typeof cue.en === 'string' ? cue.en.trim() : '';
    if (!primary) continue;

    let startSec = Number.isFinite(cue.startSec) ? Math.max(0, cue.startSec) : prevStart;
    if (blocks.length > 0 && startSec < prevStart) {
      startSec = prevStart;
    }
    const endSec =
      Number.isFinite(cue.endSec) && cue.endSec > startSec ? cue.endSec : startSec + 2.0;
    prevStart = startSec;

    const body = secondary ? `${primary}\n${secondary}` : primary;
    blocks.push(
      `${blocks.length + 1}\n${formatSecondsToSrtClock(startSec)} --> ${formatSecondsToSrtClock(endSec)}\n${body}`
    );
  }

  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : '';
}

const MANDARIN_LANG_PRIORITY = ['zh-hans', 'zh-cn', 'zh-sg', 'zh', 'zh-hant', 'zh-tw', 'zh-hk'];

function mandarinRank(languageCode: string): number {
  const norm = String(languageCode || '').trim().toLowerCase();
  if (!norm) return -1;
  const exactIdx = MANDARIN_LANG_PRIORITY.indexOf(norm);
  if (exactIdx !== -1) return exactIdx;
  if (norm.startsWith('zh-') || norm.startsWith('zh_')) {
    return MANDARIN_LANG_PRIORITY.length;
  }
  return -1;
}

/**
 * Selects the highest-priority Mandarin caption track, strictly preferring manual tracks
 * (zh-Hans, zh-CN, zh-Hant, zh-TW, zh) over auto-generated ASR tracks.
 */
export function selectBestMandarinTrack(
  tracks: readonly YouTubeCaptionTrackMeta[]
): SelectedMandarinTrack | null {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;

  const candidates = tracks
    .filter((t) => t && typeof t.baseUrl === 'string' && t.baseUrl.trim().length > 0)
    .map((track) => ({
      track,
      rank: mandarinRank(track.languageCode),
      isAsr: String(track.kind || '').toLowerCase() === 'asr'
    }))
    .filter((c) => c.rank >= 0);

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.isAsr !== b.isAsr) return a.isAsr ? 1 : -1;
    return a.rank - b.rank;
  });

  const best = candidates[0];
  return {
    track: best.track,
    source: best.isAsr ? 'auto-zh' : 'manual-zh'
  };
}

/**
 * Selects the highest-priority English caption track (manual before ASR) for optional bilingual pairing.
 */
export function selectBestEnglishTrack(
  tracks: readonly YouTubeCaptionTrackMeta[]
): YouTubeCaptionTrackMeta | null {
  if (!Array.isArray(tracks) || tracks.length === 0) return null;

  const candidates = tracks
    .filter((t) => t && typeof t.baseUrl === 'string' && t.baseUrl.trim().length > 0)
    .map((track) => {
      const norm = String(track.languageCode || '').trim().toLowerCase();
      const isEn = norm === 'en' || norm.startsWith('en-') || norm.startsWith('en_');
      const rank = norm === 'en' ? 0 : norm === 'en-us' ? 1 : norm === 'en-gb' ? 2 : 3;
      const isAsr = String(track.kind || '').toLowerCase() === 'asr';
      return { track, isEn, rank, isAsr };
    })
    .filter((c) => c.isEn);

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (a.isAsr !== b.isAsr) return a.isAsr ? 1 : -1;
    return a.rank - b.rank;
  });

  return candidates[0].track;
}
