#!/usr/bin/env node
/**
 * PURPOSE: Phase 56 — Deterministic Subtitle Quality Gate & Atomic Catalog Publisher.
 * WHY THIS EXISTS: Prevents garbled ASR hallucinations, English-only tracks, repetition loops,
 *                  or broken timestamps from ever reaching public/data/catalog.json, and enforces
 *                  honest 'full' vs 'starter' subtitle coverage labeling.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TIMESTAMP_REGEX =
  /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{3})/;

export function parseTimestampToSeconds(h, m, s, ms) {
  return Number(h) * 3600 + Number(m) * 60 + Number(s) + Number(ms) / 1000;
}

export function formatSecondsToSrtTimestamp(totalSec) {
  const safe = Math.max(0, Number.isFinite(totalSec) ? totalSec : 0);
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalWholeSec = Math.floor(totalMs / 1000);
  const s = totalWholeSec % 60;
  const totalMin = Math.floor(totalWholeSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Strictly parses UTF-8 SRT content and collects structural & monotonic timestamp errors.
 */
export function parseSrtStrict(rawText) {
  const text = String(rawText || '').replace(/^\uFEFF/, '').trim();
  if (!text) {
    return { cues: [], syntaxErrors: ['Empty SRT payload'], timestampErrors: [] };
  }

  const blocks = text.split(/\r?\n\s*\r?\n/);
  const cues = [];
  const syntaxErrors = [];
  const timestampErrors = [];

  for (let i = 0; i < blocks.length; i++) {
    const lines = blocks[i]
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    let tsIdx = lines.findIndex((l) => TIMESTAMP_REGEX.test(l));
    if (tsIdx === -1) {
      syntaxErrors.push(`Block ${i + 1}: missing valid SRT timestamp line`);
      continue;
    }

    const match = lines[tsIdx].match(TIMESTAMP_REGEX);
    if (!match) {
      syntaxErrors.push(`Block ${i + 1}: malformed timestamp "${lines[tsIdx]}"`);
      continue;
    }

    const startSec = parseTimestampToSeconds(match[1], match[2], match[3], match[4]);
    const endSec = parseTimestampToSeconds(match[5], match[6], match[7], match[8]);
    const textLines = lines.slice(tsIdx + 1).filter(Boolean);

    if (textLines.length === 0) {
      syntaxErrors.push(`Block ${i + 1}: cue has no subtitle text`);
      continue;
    }

    if (!(startSec < endSec)) {
      timestampErrors.push(
        `Cue ${cues.length + 1}: non-positive duration (${startSec.toFixed(3)}s >= ${endSec.toFixed(3)}s)`
      );
    }

    if (cues.length > 0) {
      const prev = cues[cues.length - 1];
      if (startSec < prev.startSec - 0.001) {
        timestampErrors.push(
          `Cue ${cues.length + 1}: non-monotonic start (${startSec.toFixed(3)}s < previous ${prev.startSec.toFixed(3)}s)`
        );
      }
    }

    cues.push({
      index: cues.length + 1,
      startSec,
      endSec,
      primaryLine: textLines[0],
      secondaryLine: textLines.length > 1 ? textLines.slice(1).join(' ') : ''
    });
  }

  return { cues, syntaxErrors, timestampErrors };
}

/**
 * Computes CJK Hanzi purity across the target-language primary line of all cues,
 * ignoring punctuation, whitespace, brackets, and digits.
 */
export function computeHanziRatio(cues) {
  let hanziCount = 0;
  let lexicalCharCount = 0;

  for (const cue of cues) {
    const line = String(cue.primaryLine || '');
    for (const ch of line) {
      if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(ch)) {
        hanziCount += 1;
        lexicalCharCount += 1;
      } else if (/[A-Za-z\u00c0-\u024f\u0400-\u04ff]/.test(ch)) {
        lexicalCharCount += 1;
      }
    }
  }

  if (lexicalCharCount === 0) return 0;
  return hanziCount / lexicalCharCount;
}

function normalizePhraseForLoopCheck(line) {
  return String(line || '')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
    .trim();
}

/**
 * Detects ASR hallucination repetition loops where the same phrase repeats >= minConsecutive times.
 */
export function detectRepetitionLoops(cues, minConsecutive = 5) {
  const loops = [];
  let runPhrase = '';
  let runStartCue = 0;
  let runLength = 0;

  const flush = () => {
    if (runPhrase && runLength >= minConsecutive) {
      loops.push({
        phrase: runPhrase,
        startCue: runStartCue,
        length: runLength
      });
    }
  };

  for (let i = 0; i < cues.length; i++) {
    const norm = normalizePhraseForLoopCheck(cues[i].primaryLine);
    if (norm && norm === runPhrase) {
      runLength += 1;
    } else {
      flush();
      runPhrase = norm;
      runStartCue = i + 1;
      runLength = norm ? 1 : 0;
    }
  }
  flush();

  return loops;
}

/**
 * Runs the complete Phase 56 Quality Gate on raw SRT text.
 */
export function auditSubtitleSrt(srtText, options = {}) {
  const durationSec = Number(options.durationSec || 0);
  const minHanziRatio = options.minHanziRatio ?? 0.8;
  const maxConsecutiveRepeats = options.maxConsecutiveRepeats ?? 5;
  const minCoverageRatio = options.minCoverageRatio ?? 0.7;
  const minFullLineCount = options.minFullLineCount ?? 50;

  const { cues, syntaxErrors, timestampErrors } = parseSrtStrict(srtText);
  const lineCount = cues.length;
  const hanziRatio = computeHanziRatio(cues);
  const repetitionLoops = detectRepetitionLoops(cues, maxConsecutiveRepeats);
  const lastCueSec = lineCount > 0 ? cues[lineCount - 1].endSec : 0;
  const coverageRatio = durationSec > 0 ? Math.min(1, lastCueSec / durationSec) : lineCount >= minFullLineCount ? 1 : 0;

  const reasons = [];
  if (lineCount === 0) {
    reasons.push('No valid subtitle cues parsed');
  }
  if (syntaxErrors.length > 0) {
    reasons.push(`SRT syntax errors (${syntaxErrors.length}): ${syntaxErrors[0]}`);
  }
  if (timestampErrors.length > 0) {
    reasons.push(`Timestamp ordering/duration errors (${timestampErrors.length}): ${timestampErrors[0]}`);
  }
  if (lineCount > 0 && hanziRatio < minHanziRatio) {
    reasons.push(
      `Hanzi purity too low (${(hanziRatio * 100).toFixed(1)}% < ${(minHanziRatio * 100).toFixed(0)}% required)`
    );
  }
  if (repetitionLoops.length > 0) {
    const first = repetitionLoops[0];
    reasons.push(
      `ASR repetition loop detected ("${first.phrase}" repeated ${first.length}x starting at cue ${first.startCue})`
    );
  }

  const passed = reasons.length === 0;
  const meetsFullThreshold =
    passed && lineCount >= minFullLineCount && (durationSec <= 0 || coverageRatio >= minCoverageRatio);
  const recommendedCoverage = meetsFullThreshold ? 'full' : 'starter';

  return {
    passed,
    reasons,
    lineCount,
    hanziRatio: Number(hanziRatio.toFixed(4)),
    lastCueSec: Number(lastCueSec.toFixed(2)),
    coverageRatio: Number(coverageRatio.toFixed(4)),
    repetitionLoops,
    syntaxErrors,
    timestampErrors,
    recommendedCoverage
  };
}

/**
 * Atomically updates public/data/catalog.json with verified subtitle audit results.
 */
export function publishToCatalog({
  catalogPath,
  entryId,
  srtPath,
  audit,
  subtitleSource = 'ai-transcribed',
  entryMetadata = {}
}) {
  if (!audit || !audit.passed) {
    throw new Error(
      `Refusing to publish "${entryId}" to catalog: quality gate failed (${(audit?.reasons || []).join('; ')})`
    );
  }

  const absPath = path.resolve(catalogPath);
  const raw = fs.readFileSync(absPath, 'utf8');
  const manifest = JSON.parse(raw);
  if (!Array.isArray(manifest.entries)) {
    throw new Error(`Invalid catalog manifest at ${absPath}: missing entries array`);
  }

  const nowIso = new Date().toISOString();
  const idx = manifest.entries.findIndex((e) => e.id === entryId);
  const existing = idx >= 0 ? manifest.entries[idx] : {};

  const updated = {
    ...existing,
    ...entryMetadata,
    id: entryId,
    srtPath: srtPath || existing.srtPath || `/data/subtitles/${entryId}.srt`,
    lineCount: audit.lineCount,
    subtitleCoverage: audit.recommendedCoverage,
    subtitleSource,
    streamStatus: existing.streamStatus || 'verified',
    verifiedAt: nowIso
  };

  if (idx >= 0) {
    manifest.entries[idx] = updated;
  } else {
    manifest.entries.push(updated);
  }
  manifest.generatedAt = nowIso;

  const tmpPath = `${absPath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.renameSync(tmpPath, absPath);

  return updated;
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const args = process.argv.slice(2);
  const getArg = (flag) => {
    const idx = args.indexOf(flag);
    return idx >= 0 ? args[idx + 1] : undefined;
  };

  const srtFile = getArg('--srt');
  const durationSec = Number(getArg('--duration') || 0);
  if (!srtFile) {
    console.error('Usage: node scripts/content-factory/quality-gate.mjs --srt <path> [--duration <sec>]');
    process.exit(1);
  }

  const rawSrt = fs.readFileSync(path.resolve(srtFile), 'utf8');
  const result = auditSubtitleSrt(rawSrt, { durationSec });
  console.log(JSON.stringify(result, null, 2));
  process.exit(result.passed ? 0 : 2);
}
