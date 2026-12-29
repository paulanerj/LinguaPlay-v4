/**
 * PURPOSE: Phase 59 — Shared Deterministic PG-13 & Mandarin Pedagogy Gate (Zero DOM).
 * WHY THIS EXISTS: Enforces consistent quality and PG-13 safety standards across both the
 *                  automated YouTube harvester CLI and the client-side "Paste & Promote" flow.
 *                  Rejects non-Mandarin, music-only/silent clips, garbled ASR loops, short
 *                  non-study clips (< 60s), and explicit/unsafe metadata or transcripts.
 */

import { HANZI_RE } from './sharedUtils.ts';

export interface PedagogyCueInput {
  startSec?: number;
  endSec?: number;
  start?: number;
  end?: number;
  text: string;
}

export interface PedagogyGateInput {
  title: string;
  channel?: string;
  durationSec: number;
  cues: readonly PedagogyCueInput[];
  hanziPurity?: number;
  minHanziPurity?: number;
  minDurationSec?: number;
  minCueCount?: number;
  minCuesPerMin?: number;
}

export interface PedagogyGateResult {
  passed: boolean;
  pg13Verified: boolean;
  hanziPurity: number;
  hanziCharCount: number;
  cueCount: number;
  cueDensityPerMin: number;
  avgHanziPerCue: number;
  reasons: string[];
}

const HANZI_CHAR_RE = HANZI_RE;
const LATIN_OR_CYRILLIC_RE = /[A-Za-z\u00c0-\u024f\u0400-\u04ff]/;

// Explicit PG-13 content safety patterns (sexual content, graphic violence/gore, hate, spam/gambling)
const PG13_UNSAFE_ENGLISH_RE =
  /\b(porn|porno|xxx|nsfw|onlyfans|hentai|erotica|sex\s*tape|nude\s*model|strip\s*tease|fuck(?:ing|ed)?|motherfucker|cunt|blowjob|gore|beheading|snuff|suicide\s*how\s*to|nazi\s*propaganda|white\s*supremac|crypto\s*giveaway|casino\s*hack|free\s*v-?bucks)\b/i;

const PG13_UNSAFE_CHINESE_RE =
  /(色情|成人视频|黄片|约炮|裸聊|性交|口交|强奸|乱伦|血腥斩首|自杀教程|赌博平台|博彩网址|六合彩必中|办假证|代开发票|操你妈|肏你妈)/;

// Non-dialogue / music-only metadata indicators
const MUSIC_ONLY_META_RE =
  /\b(official\s*m\/?v|music\s*video|karaoke|instrumental|lyric\s*video|no\s*talking|lo-?fi\s*beats|ambient\s*rain|sleep\s*music|piano\s*cover|dj\s*remix)\b|(纯音乐|无歌词|卡拉OK|伴奏版|官方MV|助眠音乐|白噪音)/i;

// Music-only caption markers
const MUSIC_CUE_MARKER_RE = /^(?:\[?(?:music|音乐|音樂|掌声|applause|laughter|笑声|♪|♫|♬|\s)*\]?)$/i;

function normalizeLineForLoopCheck(text: string): string {
  return text
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .toLowerCase()
    .trim();
}

/**
 * Evaluates a candidate YouTube video's metadata and parsed cues against deterministic
 * PG-13 safety, Hanzi purity (>= 0.70), duration (>= 60s), dialogue density, and caption integrity gates.
 */
export function evaluateYouTubePedagogyGate(input: PedagogyGateInput): PedagogyGateResult {
  const minHanziPurity = typeof input.minHanziPurity === 'number' ? input.minHanziPurity : 0.7;
  const minDurationSec = typeof input.minDurationSec === 'number' ? input.minDurationSec : 60;
  const minCueCount = typeof input.minCueCount === 'number' ? input.minCueCount : 10;
  const minCuesPerMin = typeof input.minCuesPerMin === 'number' ? input.minCuesPerMin : 2.5;

  const reasons: string[] = [];
  const cues = Array.isArray(input.cues) ? input.cues : [];
  const title = String(input.title || '').trim();
  const channel = String(input.channel || '').trim();

  // 1. Compute duration (use explicit durationSec or infer from last cue end)
  let durationSec = Number.isFinite(input.durationSec) && input.durationSec > 0 ? input.durationSec : 0;
  if (durationSec <= 0 && cues.length > 0) {
    let maxEnd = 0;
    for (let i = 0; i < cues.length; i++) {
      const e = typeof cues[i].endSec === 'number' ? cues[i].endSec! : Number(cues[i].end || 0);
      if (Number.isFinite(e) && e > maxEnd) maxEnd = e;
    }
    durationSec = maxEnd;
  }

  // 2. Analyze cue text, Hanzi purity, music-only ratio, and ASR repetition loops
  let hanziCharCount = 0;
  let lexicalCharCount = 0;
  let musicMarkerCues = 0;
  let validDialogueCues = 0;
  let maxConsecutiveRepeat = 1;
  let currentRepeat = 1;
  let prevNorm = '';
  let transcriptUnsafe = false;

  for (let i = 0; i < cues.length; i++) {
    const text = String(cues[i]?.text || '').trim();
    if (!text) continue;

    if (PG13_UNSAFE_ENGLISH_RE.test(text) || PG13_UNSAFE_CHINESE_RE.test(text)) {
      transcriptUnsafe = true;
    }

    if (MUSIC_CUE_MARKER_RE.test(text) || /^[\s♪♫♬]+$/.test(text)) {
      musicMarkerCues += 1;
      continue;
    }

    let cueHanzi = 0;
    for (const ch of text) {
      if (HANZI_CHAR_RE.test(ch)) {
        hanziCharCount += 1;
        lexicalCharCount += 1;
        cueHanzi += 1;
      } else if (LATIN_OR_CYRILLIC_RE.test(ch)) {
        lexicalCharCount += 1;
      }
    }

    if (cueHanzi > 0) {
      validDialogueCues += 1;
    }

    const norm = normalizeLineForLoopCheck(text);
    if (norm.length >= 4 && norm === prevNorm) {
      currentRepeat += 1;
      if (currentRepeat > maxConsecutiveRepeat) {
        maxConsecutiveRepeat = currentRepeat;
      }
    } else {
      currentRepeat = 1;
      prevNorm = norm;
    }
  }

  const computedPurity =
    lexicalCharCount > 0 ? Number((hanziCharCount / lexicalCharCount).toFixed(4)) : 0;
  const hanziPurity =
    typeof input.hanziPurity === 'number' && Number.isFinite(input.hanziPurity)
      ? Math.max(0, Math.min(1, input.hanziPurity))
      : computedPurity;

  const cueCount = validDialogueCues;
  const durationMin = durationSec > 0 ? durationSec / 60 : 0;
  const cueDensityPerMin =
    durationMin > 0 ? Number((cueCount / durationMin).toFixed(2)) : 0;
  const avgHanziPerCue =
    cueCount > 0 ? Number((hanziCharCount / cueCount).toFixed(2)) : 0;

  // 3. PG-13 Content Safety Check (Metadata + Transcript)
  const metaText = `${title} ${channel}`.trim();
  const metaUnsafe = PG13_UNSAFE_ENGLISH_RE.test(metaText) || PG13_UNSAFE_CHINESE_RE.test(metaText);
  const pg13Verified = !metaUnsafe && !transcriptUnsafe;
  if (!pg13Verified) {
    reasons.push('Failed PG-13 content safety filter (explicit, violent, or spam terms detected).');
  }

  // 4. Music-Only / Non-Dialogue Metadata & Cue Ratio Check
  if (MUSIC_ONLY_META_RE.test(metaText)) {
    reasons.push('Rejected music-only, karaoke, or non-talking media metadata.');
  }
  if (cues.length > 0 && musicMarkerCues / cues.length >= 0.35) {
    reasons.push('Rejected music-dominant caption track (>= 35% music/sound cues).');
  }

  // 5. Duration Check (>= 60s)
  if (durationSec < minDurationSec) {
    reasons.push(`Duration too short (${Math.round(durationSec)}s < ${minDurationSec}s minimum).`);
  }

  // 6. Hanzi Purity Check (>= 0.70)
  if (hanziPurity < minHanziPurity) {
    reasons.push(
      `Hanzi purity too low (${Math.round(hanziPurity * 100)}% < ${Math.round(minHanziPurity * 100)}% minimum).`
    );
  }

  // 7. Dialogue Density & Caption Integrity Checks
  if (cueCount < minCueCount) {
    reasons.push(`Too few Mandarin dialogue cues (${cueCount} < ${minCueCount} minimum).`);
  }
  if (hanziCharCount < 50) {
    reasons.push(`Insufficient Mandarin dialogue volume (${hanziCharCount} Hanzi < 50 minimum).`);
  }
  if (durationMin >= 1 && cueDensityPerMin < minCuesPerMin) {
    reasons.push(
      `Dialogue density too sparse (${cueDensityPerMin.toFixed(1)} cues/min < ${minCuesPerMin} minimum).`
    );
  }
  if (cueCount > 0 && avgHanziPerCue < 2.2) {
    reasons.push(`Garbled or fragmented captions (avg ${avgHanziPerCue} Hanzi/cue < 2.2 minimum).`);
  }
  if (maxConsecutiveRepeat >= 5) {
    reasons.push(`Garbled ASR repetition loop detected (${maxConsecutiveRepeat} identical consecutive cues).`);
  }

  return {
    passed: reasons.length === 0,
    pg13Verified,
    hanziPurity,
    hanziCharCount,
    cueCount,
    cueDensityPerMin,
    avgHanziPerCue,
    reasons
  };
}
