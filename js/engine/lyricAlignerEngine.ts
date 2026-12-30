/**
 * PURPOSE: Phase 62 — Pure Interactive Tap-to-Sync .lrc Aligner Engine (Zero DOM).
 * WHY THIS EXISTS: Turns plain pasted lyrics or unsynced Mandarin transcripts into accurately
 *                  timed .lrc / .srt lessons via real-time line stamping, undo, ±250ms nudging,
 *                  proportional auto-estimation, and live Study Fit pre-analysis.
 */

import { parseSRT } from '../subtitleParser.ts';
import { convertLrcToSrt, parseLrcToCues } from './lrcParser.ts';
import { analyzeStudyFit, type StudyFitDependencies, type StudyFitReport } from './studyFitAnalyzer.ts';

export interface LyricAlignLine {
  text: string;
  timestampSec: number | null;
}

export interface LyricAlignerSession {
  title: string;
  artist: string;
  lines: LyricAlignLine[];
  activeIndex: number;
  history: number[];
}

const SECTION_HEADER_RE =
  /^(?:\[[^\]]*(?:chorus|verse|bridge|intro|outro|pre-chorus|post-chorus|hook|refrain|interlude|instrumental|solo|rap|主歌|副歌|前奏|间奏|間奏|尾奏|桥段|橋段)[^\]]*\]|(?:chorus|verse|bridge|intro|outro|pre-chorus|hook|refrain|interlude|主歌|副歌|前奏|间奏|尾奏)\s*\d*\s*[:：]?|\(x\d+\))$/i;

const LRC_TAG_STRIP_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:,](\d{1,3}))?\]/g;
const LRC_META_LINE_RE = /^\[(ti|ar|al|by|offset|length):[^\]]*\]$/i;

function roundMs(sec: number): number {
  return Math.max(0, Math.round(sec * 1000) / 1000);
}

/**
 * Splits raw lyrics into clean syncable lines, removing blank lines, LRC headers,
 * and structural section markers like `[Chorus]`, `[Verse 1]`, or `[副歌]`.
 */
export function parsePlainLyricsLines(rawText: string): string[] {
  if (!rawText || typeof rawText !== 'string') return [];

  const normalized = rawText.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rawLines = normalized.split('\n');
  const cleaned: string[] = [];

  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!trimmed) continue;
    if (LRC_META_LINE_RE.test(trimmed)) continue;
    if (SECTION_HEADER_RE.test(trimmed)) continue;

    const stripped = trimmed.replace(LRC_TAG_STRIP_RE, '').trim();
    if (!stripped) continue;
    if (SECTION_HEADER_RE.test(stripped)) continue;
    cleaned.push(stripped);
  }

  return cleaned;
}

/**
 * Creates a fresh Tap-to-Sync session from either plain lyrics text, synced .lrc text
 * (preserving existing timestamps!), or a pre-split line array.
 */
export function createLyricAlignerSession(
  input: string | string[],
  meta: { title?: string; artist?: string } = {}
): LyricAlignerSession {
  if (typeof input === 'string') {
    const parsedLrc = parseLrcToCues(input);
    if (parsedLrc.cues.length > 0) {
      return {
        title: (meta.title || parsedLrc.metadata.title || '').trim(),
        artist: (meta.artist || parsedLrc.metadata.artist || '').trim(),
        lines: parsedLrc.cues.map((cue) => ({
          text: cue.translation ? `${cue.text} | ${cue.translation}` : cue.text,
          timestampSec: roundMs(cue.start)
        })),
        activeIndex: parsedLrc.cues.length,
        history: []
      };
    }
  }

  const lines = Array.isArray(input)
    ? input.map((l) => String(l || '').trim()).filter((l) => l && !SECTION_HEADER_RE.test(l))
    : parsePlainLyricsLines(input);

  return {
    title: String(meta.title || '').trim(),
    artist: String(meta.artist || '').trim(),
    lines: lines.map((text) => ({ text, timestampSec: null })),
    activeIndex: 0,
    history: []
  };
}

/**
 * Stamps the current active line at `currentTimeSec` and advances to the next line.
 */
export function stampLine(
  session: LyricAlignerSession,
  currentTimeSec: number
): LyricAlignerSession {
  if (session.activeIndex < 0 || session.activeIndex >= session.lines.length) {
    return session;
  }

  const safeTime = Number.isFinite(currentTimeSec) ? roundMs(currentTimeSec) : 0;
  const nextLines = session.lines.map((line, idx) =>
    idx === session.activeIndex ? { ...line, timestampSec: safeTime } : line
  );

  return {
    ...session,
    lines: nextLines,
    activeIndex: Math.min(session.lines.length, session.activeIndex + 1),
    history: [...session.history, session.activeIndex]
  };
}

/**
 * Undoes the most recent stamped line and returns active cursor to that line.
 */
export function undoLastStamp(session: LyricAlignerSession): LyricAlignerSession {
  if (session.history.length === 0) return session;
  const nextHistory = session.history.slice(0, -1);
  const lastIdx = session.history[session.history.length - 1];
  const nextLines = session.lines.map((line, idx) =>
    idx === lastIdx ? { ...line, timestampSec: null } : line
  );

  return {
    ...session,
    lines: nextLines,
    activeIndex: lastIdx,
    history: nextHistory
  };
}

/**
 * Nudges a stamped line's timestamp by `deltaMs` (e.g. -250 or +250 ms), clamped >= 0.
 */
export function adjustLineTimestamp(
  session: LyricAlignerSession,
  index: number,
  deltaMs: number
): LyricAlignerSession {
  if (index < 0 || index >= session.lines.length) return session;
  const target = session.lines[index];
  if (target.timestampSec === null || !Number.isFinite(deltaMs)) return session;

  const adjusted = roundMs(Math.max(0, target.timestampSec + deltaMs / 1000));
  const nextLines = session.lines.map((line, idx) =>
    idx === index ? { ...line, timestampSec: adjusted } : line
  );

  return {
    ...session,
    lines: nextLines
  };
}

/**
 * Sets the active stamp cursor explicitly (e.g. user clicked a line to re-stamp it).
 */
export function setActiveLineIndex(
  session: LyricAlignerSession,
  index: number
): LyricAlignerSession {
  const clamped = Math.max(0, Math.min(session.lines.length, Math.floor(index)));
  return { ...session, activeIndex: clamped };
}

/**
 * Proportionally estimates timestamps across all lines using character weights
 * across `totalDurationSec` (or a natural 3.0 chars/sec pace when duration is unknown).
 */
export function autoEstimateTimestamps(
  session: LyricAlignerSession,
  totalDurationSec?: number
): LyricAlignerSession {
  if (session.lines.length === 0) return session;

  const weights = session.lines.map((l) => Math.max(4, l.text.replace(/\s+/g, '').length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const hasDur =
    typeof totalDurationSec === 'number' && Number.isFinite(totalDurationSec) && totalDurationSec >= 10;
  const effectiveDuration = hasDur
    ? Math.min(totalDurationSec, 3600)
    : Math.max(15, Math.round(totalWeight / 3.0));

  const introOffset = Math.min(4, effectiveDuration * 0.04);
  const outroMargin = Math.min(4, effectiveDuration * 0.04);
  const span = Math.max(5, effectiveDuration - introOffset - outroMargin);

  let cursor = introOffset;
  const nextLines: LyricAlignLine[] = session.lines.map((line, idx) => {
    const start = roundMs(cursor);
    cursor += (weights[idx] / totalWeight) * span;
    return { ...line, timestampSec: start };
  });

  return {
    ...session,
    lines: nextLines,
    activeIndex: nextLines.length,
    history: nextLines.map((_, idx) => idx)
  };
}

/**
 * Formats seconds deterministically into `[mm:ss.xx]` LRC timestamp tag.
 */
export function formatLrcTimestamp(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0;
  const totalCentis = Math.round(safe * 100);
  const mins = Math.floor(totalCentis / 6000);
  const secs = Math.floor((totalCentis % 6000) / 100);
  const centis = totalCentis % 100;
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

/**
 * Deterministically exports stamped lines into standard `.lrc` format.
 * If no lines are stamped yet, falls back to auto-estimated timings only when `fallbackEstimate` is true.
 */
export function exportLrc(
  session: LyricAlignerSession,
  options: { fallbackEstimate?: boolean; durationSec?: number } = {}
): string {
  const hasStamped = session.lines.some((l) => l.timestampSec !== null);
  const source =
    !hasStamped && options.fallbackEstimate
      ? autoEstimateTimestamps(session, options.durationSec)
      : session;

  const headerLines: string[] = [];
  if (source.title) headerLines.push(`[ti:${source.title}]`);
  if (source.artist) headerLines.push(`[ar:${source.artist}]`);

  const stamped = source.lines
    .map((line, order) => ({
      text: line.text,
      timestampSec: line.timestampSec,
      order
    }))
    .filter((item): item is { text: string; timestampSec: number; order: number } => item.timestampSec !== null)
    .sort((a, b) => a.timestampSec - b.timestampSec || a.order - b.order);

  if (stamped.length === 0) return '';

  const bodyLines = stamped.map((item) => `${formatLrcTimestamp(item.timestampSec)}${item.text}`);
  return [...headerLines, ...bodyLines].join('\n');
}

/**
 * Exports stamped session directly to valid SRT via lrcParser.convertLrcToSrt.
 */
export function exportSrt(
  session: LyricAlignerSession,
  options: { fallbackEstimate?: boolean; durationSec?: number } = {}
): { srt: string; lineCount: number } {
  const lrc = exportLrc(session, options);
  if (!lrc) return { srt: '', lineCount: 0 };
  const { srt, lineCount } = convertLrcToSrt(lrc);
  return { srt, lineCount };
}

/**
 * Evaluates live Study Fit (% Known, i+1 lines, estimated HSK band, Mandarin purity)
 * for any synced .lrc, plain lyrics text, or active LyricAlignerSession.
 */
export function analyzeLyricsStudyFit(
  input: string | LyricAlignerSession,
  options: { durationSec?: number; deps?: StudyFitDependencies } = {}
): StudyFitReport | null {
  const session = typeof input === 'string' ? createLyricAlignerSession(input) : input;
  if (session.lines.length === 0) return null;

  const { srt } = exportSrt(session, {
    fallbackEstimate: true,
    durationSec: options.durationSec
  });
  if (!srt) return null;

  const cues = parseSRT(srt);
  if (cues.length === 0) return null;

  return analyzeStudyFit(cues, {
    durationSec: options.durationSec,
    deps: options.deps
  });
}
