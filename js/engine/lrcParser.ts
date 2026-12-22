/**
 * PURPOSE: Phase 50 — Pure Deterministic LRC Lyrics/Podcast Timestamp Parser (Zero DOM).
 * WHY THIS EXISTS: Converts synced .lrc transcripts ([mm:ss.xx], [mm:ss.xxx], multi-tag lines,
 *                  [offset:±ms] header tags, and bilingual lines) into SRT-compatible cues
 *                  so audio podcasts get 100% parity with video lessons without touching RC-1 core.
 */

import { formatSrtTimestamp } from './sharedUtils.ts';

export interface LrcCue {
  id: number;
  start: number;
  end: number;
  text: string;
  translation?: string;
}

export interface LrcMetadata {
  title?: string;
  artist?: string;
  album?: string;
  offsetMs: number;
}

export interface LrcParseResult {
  cues: LrcCue[];
  metadata: LrcMetadata;
}

const TIMESTAMP_TAG_RE = /\[(\d{1,3}):(\d{1,2})(?:[.:,](\d{1,3}))?\]/g;
const META_TAG_RE = /^\[(ti|ar|al|by|offset|length):([^\]]*)\]$/i;

function roundSec(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function parseTimestampTagToSeconds(minStr: string, secStr: string, fracStr?: string): number | null {
  const mins = Number(minStr);
  const secs = Number(secStr);
  if (!Number.isFinite(mins) || !Number.isFinite(secs) || mins < 0 || secs < 0 || secs >= 60) {
    return null;
  }

  let fracSec = 0;
  if (fracStr && fracStr.length > 0) {
    const rawFrac = Number(fracStr);
    if (!Number.isFinite(rawFrac)) return null;
    if (fracStr.length === 1) fracSec = rawFrac / 10;
    else if (fracStr.length === 2) fracSec = rawFrac / 100;
    else fracSec = rawFrac / 1000;
  }

  return roundSec(mins * 60 + secs + fracSec);
}

/**
 * Detects whether raw input text contains valid LRC timestamp tags ([mm:ss.xx]).
 */
export function isLrcText(rawInput: string): boolean {
  if (!rawInput || /-->/.test(rawInput)) return false;
  TIMESTAMP_TAG_RE.lastIndex = 0;
  return TIMESTAMP_TAG_RE.test(rawInput);
}

/**
 * Pure deterministic .lrc parser.
 * - Supports [mm:ss.xx], [mm:ss.xxx], and [mm:ss] tags.
 * - Supports multiple timestamp tags on a single line ([00:10.00][00:45.00]Text).
 * - Applies [offset:±ms] header adjustment cleanly (clamped >= 0s).
 * - Supports bilingual lines via `Chinese | English` OR duplicate-timestamp consecutive lines.
 * - Deterministically sorts cues by start time and infers missing end times cleanly.
 */
export function parseLrcToCues(rawLrc: string): LrcParseResult {
  const metadata: LrcMetadata = { offsetMs: 0 };
  if (!rawLrc || typeof rawLrc !== 'string') {
    return { cues: [], metadata };
  }

  const normalized = rawLrc.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  interface RawTimedEntry {
    rawStart: number;
    text: string;
    translation?: string;
    order: number;
  }

  const rawEntries: RawTimedEntry[] = [];
  let orderCounter = 0;

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // Header metadata tag ([ti:...], [ar:...], [al:...], [offset:+500])
    const metaMatch = trimmed.match(META_TAG_RE);
    if (metaMatch) {
      const key = metaMatch[1].toLowerCase();
      const val = metaMatch[2].trim();
      if (key === 'ti' && val) metadata.title = val;
      else if (key === 'ar' && val) metadata.artist = val;
      else if (key === 'al' && val) metadata.album = val;
      else if (key === 'offset') {
        const parsedOffset = Number(val);
        if (Number.isFinite(parsedOffset)) {
          metadata.offsetMs = Math.round(parsedOffset);
        }
      }
      continue;
    }

    // Extract all timestamp tags from this line
    TIMESTAMP_TAG_RE.lastIndex = 0;
    const timestamps: number[] = [];
    let match: RegExpExecArray | null;
    while ((match = TIMESTAMP_TAG_RE.exec(trimmed)) !== null) {
      const sec = parseTimestampTagToSeconds(match[1], match[2], match[3]);
      if (sec !== null) {
        timestamps.push(sec);
      }
    }

    if (timestamps.length === 0) {
      continue;
    }

    // Strip all timestamp tags to recover lyric/transcript payload
    const payload = trimmed.replace(TIMESTAMP_TAG_RE, '').trim();
    if (!payload) {
      continue;
    }

    let text = payload;
    let translation: string | undefined;
    if (payload.includes('|') || payload.includes('\t')) {
      const sep = payload.includes('|') ? '|' : '\t';
      const [left, ...rest] = payload.split(sep);
      const zh = left.trim();
      const en = rest.join(sep).trim();
      if (zh) {
        text = zh;
        translation = en || undefined;
      }
    }

    for (let t = 0; t < timestamps.length; t++) {
      rawEntries.push({
        rawStart: timestamps[t],
        text,
        translation,
        order: orderCounter++
      });
    }
  }

  if (rawEntries.length === 0) {
    return { cues: [], metadata };
  }

  // Apply [offset:±ms] header adjustment (clamped >= 0) and sort deterministically
  const offsetSec = metadata.offsetMs / 1000;
  const adjusted = rawEntries
    .map((entry) => ({
      ...entry,
      start: roundSec(Math.max(0, entry.rawStart + offsetSec))
    }))
    .sort((a, b) => a.start - b.start || a.order - b.order);

  // Merge exact-same-timestamp bilingual pairs (e.g. Chinese line followed by English translation at same timestamp)
  const merged: Array<{ start: number; text: string; translation?: string }> = [];
  for (let i = 0; i < adjusted.length; i++) {
    const cur = adjusted[i];
    const prev = merged[merged.length - 1];
    if (
      prev &&
      Math.abs(prev.start - cur.start) < 0.001 &&
      !prev.translation &&
      !cur.translation &&
      /[\u4e00-\u9fff]/.test(prev.text) &&
      !/[\u4e00-\u9fff]/.test(cur.text)
    ) {
      prev.translation = cur.text;
      continue;
    }
    merged.push({
      start: cur.start,
      text: cur.text,
      translation: cur.translation
    });
  }

  // Infer end times deterministically
  const cues: LrcCue[] = merged.map((item, idx) => {
    const next = merged[idx + 1];
    let end: number;
    if (next && next.start > item.start + 0.1) {
      end = roundSec(next.start);
    } else if (next) {
      end = roundSec(item.start + 1.5);
    } else {
      const charCount = item.text.replace(/\s+/g, '').length;
      const finalDur = Math.max(2.5, Math.min(8.0, Number((charCount / 3.2).toFixed(2))));
      end = roundSec(item.start + finalDur);
    }

    return {
      id: idx + 1,
      start: item.start,
      end,
      text: item.text,
      translation: item.translation
    };
  });

  return { cues, metadata };
}

/**
 * Converts .lrc text directly into valid standard SRT text for RC-1 subtitleParser compatibility.
 */
export function convertLrcToSrt(rawLrc: string): {
  srt: string;
  lineCount: number;
  metadata: LrcMetadata;
} {
  const { cues, metadata } = parseLrcToCues(rawLrc);
  if (cues.length === 0) {
    return { srt: '', lineCount: 0, metadata };
  }

  const blocks = cues.map((cue) => {
    const body = cue.translation ? `${cue.text}\n${cue.translation}` : cue.text;
    return `${cue.id}\n${formatSrtTimestamp(cue.start)} --> ${formatSrtTimestamp(cue.end)}\n${body}`;
  });

  return {
    srt: blocks.join('\n\n'),
    lineCount: cues.length,
    metadata
  };
}
