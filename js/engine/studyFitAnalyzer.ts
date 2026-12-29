/**
 * PURPOSE: Phase 58A — Pure Deterministic Study Fit Pre-Examination Engine (Zero DOM).
 * WHY THIS EXISTS: Evaluates any parsed subtitle track (YouTube, Podcast, or Custom Script)
 *                  before the learner commits to watching—computing personal % Known, i+1 line
 *                  density, weighted HSK band, speech pace (chars/min), Hanzi purity, and
 *                  a clear Study Fit verdict without mutating any RC-1 frozen core files.
 */

import type { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { tokenTrie } from '../tokenTrie.ts';
import { resolveTokenHskLevel, type HskLevel } from './hskBands.ts';
import { HANZI_RE } from './sharedUtils.ts';
import { wordStatusStore, type WordStatus } from './wordStatusStore.ts';

export type StudyFitVerdict =
  | 'i+1 Sweet Spot'
  | 'Comfortable Review'
  | 'Stretch Challenge'
  | 'Not Mandarin';

export type SpeechPaceLabel = 'Slow' | 'Natural' | 'Fast';

export type EstimatedHskBand = 'HSK 1–2' | 'HSK 3–4' | 'HSK 5–6';

export interface StudyFitDependencies {
  segment?: (text: string) => string[];
  getWordStatus?: (token: string) => WordStatus;
  hasUserProgress?: () => boolean;
  getEntryHsk?: (token: string) => number | undefined;
  isNonLexical?: (token: string) => boolean;
}

export interface AnalyzeStudyFitOptions {
  durationSec?: number;
  deps?: StudyFitDependencies;
}

export interface StudyFitReport {
  knownPercent: number;
  newUniqueWords: number;
  iPlusOneCount: number;
  totalLines: number;
  totalLexicalTokens: number;
  uniqueLexicalTokens: number;
  estimatedHskBand: EstimatedHskBand;
  hskDistribution: {
    hsk12: number;
    hsk34: number;
    hsk56: number;
  };
  charsPerMin: number;
  paceLabel: SpeechPaceLabel;
  hanziPurityPercent: number;
  verdict: StudyFitVerdict;
  warning: string | null;
}

const HANZI_CHAR_RE = HANZI_RE;
const LATIN_OR_CYRILLIC_RE = /[A-Za-z\u00c0-\u024f\u0400-\u04ff]/;

/**
 * Merges overlapping [start, end] cue intervals to calculate accurate active speech duration.
 */
function computeActiveSpeechSeconds(subtitles: Subtitle[], fallbackDurationSec?: number): number {
  const intervals: Array<[number, number]> = [];
  for (let i = 0; i < subtitles.length; i++) {
    const start = Number(subtitles[i]?.start);
    const end = Number(subtitles[i]?.end);
    if (Number.isFinite(start) && Number.isFinite(end) && end > start) {
      intervals.push([Math.max(0, start), end]);
    }
  }

  if (intervals.length === 0) {
    return typeof fallbackDurationSec === 'number' && Number.isFinite(fallbackDurationSec) && fallbackDurationSec > 0
      ? fallbackDurationSec
      : 0;
  }

  intervals.sort((a, b) => a[0] - b[0]);
  let totalSec = 0;
  let curStart = intervals[0][0];
  let curEnd = intervals[0][1];

  for (let i = 1; i < intervals.length; i++) {
    const [nextStart, nextEnd] = intervals[i];
    if (nextStart <= curEnd) {
      if (nextEnd > curEnd) curEnd = nextEnd;
    } else {
      totalSec += curEnd - curStart;
      curStart = nextStart;
      curEnd = nextEnd;
    }
  }
  totalSec += curEnd - curStart;

  if (totalSec <= 0 && typeof fallbackDurationSec === 'number' && fallbackDurationSec > 0) {
    return fallbackDurationSec;
  }
  return totalSec;
}

/**
 * Computes Hanzi purity (0–100) and total Hanzi character count across cue primary lines.
 */
function computeHanziStats(subtitles: Subtitle[]): {
  hanziCount: number;
  lexicalCharCount: number;
  hanziPurityPercent: number;
} {
  let hanziCount = 0;
  let lexicalCharCount = 0;

  for (let i = 0; i < subtitles.length; i++) {
    const text = String(subtitles[i]?.text || '');
    for (const ch of text) {
      if (HANZI_CHAR_RE.test(ch)) {
        hanziCount += 1;
        lexicalCharCount += 1;
      } else if (LATIN_OR_CYRILLIC_RE.test(ch)) {
        lexicalCharCount += 1;
      }
    }
  }

  const hanziPurityPercent =
    lexicalCharCount > 0 ? Math.round((hanziCount / lexicalCharCount) * 100) : 0;

  return { hanziCount, lexicalCharCount, hanziPurityPercent };
}

/**
 * Classifies speech pace from characters per active speaking minute.
 */
export function classifySpeechPace(charsPerMin: number): SpeechPaceLabel {
  if (charsPerMin < 140) return 'Slow';
  if (charsPerMin <= 210) return 'Natural';
  return 'Fast';
}

/**
 * Estimates dominant HSK band from unique lexical tokens with resolved HSK 1–6 levels.
 */
function estimateHskBand(
  uniqueTokens: Set<string>,
  getEntryHsk: (token: string) => number | undefined
): {
  estimatedHskBand: EstimatedHskBand;
  hskDistribution: { hsk12: number; hsk34: number; hsk56: number };
} {
  let hsk12 = 0;
  let hsk34 = 0;
  let hsk56 = 0;
  let weightedSum = 0;
  let totalResolved = 0;

  uniqueTokens.forEach((token) => {
    const level: HskLevel | null = resolveTokenHskLevel(token, getEntryHsk(token));
    if (!level) return;

    totalResolved += 1;
    weightedSum += level;
    if (level <= 2) hsk12 += 1;
    else if (level <= 4) hsk34 += 1;
    else hsk56 += 1;
  });

  if (totalResolved === 0) {
    return {
      estimatedHskBand: 'HSK 3–4',
      hskDistribution: { hsk12: 0, hsk34: 100, hsk56: 0 }
    };
  }

  const p12 = Math.round((hsk12 / totalResolved) * 100);
  const p34 = Math.round((hsk34 / totalResolved) * 100);
  const p56 = Math.max(0, 100 - p12 - p34);
  const avgLevel = weightedSum / totalResolved;

  let estimatedHskBand: EstimatedHskBand = 'HSK 3–4';
  if (avgLevel <= 2.25) {
    estimatedHskBand = 'HSK 1–2';
  } else if (avgLevel >= 3.85 || p56 >= 45) {
    estimatedHskBand = 'HSK 5–6';
  }

  return {
    estimatedHskBand,
    hskDistribution: { hsk12: p12, hsk34: p34, hsk56: p56 }
  };
}

/**
 * Deterministically evaluates how well a subtitle track matches the learner's vocabulary,
 * target language purity, HSK level, and speech speed.
 */
export function analyzeStudyFit(
  subtitles: Subtitle[],
  options: AnalyzeStudyFitOptions = {}
): StudyFitReport {
  const cues = Array.isArray(subtitles) ? subtitles : [];
  const totalLines = cues.length;
  const deps = options.deps || {};

  const segment = deps.segment || ((text: string) => tokenTrie.segment(text));
  const getWordStatus = deps.getWordStatus || ((token: string) => wordStatusStore.getStatus(token));
  const hasExplicitProgress =
    typeof deps.hasUserProgress === 'function'
      ? deps.hasUserProgress()
      : typeof deps.getWordStatus === 'function'
        ? true
        : wordStatusStore.hasAnyUserProgress();
  const getEntryHsk =
    deps.getEntryHsk || ((token: string) => dictionaryEngine.getEntry(token).entry?.hsk);
  const isNonLexical =
    deps.isNonLexical || ((token: string) => dictionaryEngine.getEntry(token).truthStatus === 'NON_LEXICAL');

  const { hanziCount, hanziPurityPercent } = computeHanziStats(cues);

  let totalLexicalTokens = 0;
  let knownTokenWeight = 0;
  let iPlusOneCount = 0;
  const uniqueLexical = new Set<string>();
  const uniqueNew = new Set<string>();

  for (let i = 0; i < cues.length; i++) {
    const text = String(cues[i]?.text || '').trim();
    if (!text) continue;

    const rawTokens = segment(text);
    const lineUnknownUnique = new Set<string>();
    let lineLexicalCount = 0;

    for (let j = 0; j < rawTokens.length; j++) {
      const token = rawTokens[j];
      if (!token || !HANZI_CHAR_RE.test(token)) continue;
      if (isNonLexical(token)) continue;

      const status = getWordStatus(token);
      if (status === 4) continue; // Ignored words do not count against comprehension

      lineLexicalCount += 1;
      totalLexicalTokens += 1;
      uniqueLexical.add(token);

      if (status === 3) {
        knownTokenWeight += 1;
      } else if (status === 2) {
        knownTokenWeight += 0.5;
      } else if (status === 1) {
        lineUnknownUnique.add(token);
      } else if (!hasExplicitProgress) {
        // Before first calibration, treat core HSK 1 baseline as familiar
        const level = resolveTokenHskLevel(token, getEntryHsk(token));
        if (level === 1) {
          knownTokenWeight += 1;
        } else {
          uniqueNew.add(token);
          lineUnknownUnique.add(token);
        }
      } else {
        uniqueNew.add(token);
        lineUnknownUnique.add(token);
      }
    }

    if (lineLexicalCount > 0 && lineUnknownUnique.size === 1) {
      iPlusOneCount += 1;
    }
  }

  const knownPercent =
    totalLexicalTokens > 0
      ? Math.min(100, Math.round((knownTokenWeight / totalLexicalTokens) * 100))
      : 0;

  const { estimatedHskBand, hskDistribution } = estimateHskBand(uniqueLexical, getEntryHsk);

  const activeSec = computeActiveSpeechSeconds(cues, options.durationSec);
  const charsPerMin = activeSec > 0 ? Math.round((hanziCount / activeSec) * 60) : 0;
  const paceLabel = classifySpeechPace(charsPerMin);

  let verdict: StudyFitVerdict;
  let warning: string | null = null;

  if (hanziPurityPercent < 60) {
    verdict = 'Not Mandarin';
    warning =
      'Under 60% Chinese characters detected — verify that you attached a Mandarin transcript.';
  } else if (knownPercent >= 95) {
    verdict = 'Comfortable Review';
  } else {
    const highIPlusOneDensity = totalLines >= 3 && iPlusOneCount / totalLines >= 0.4 && knownPercent >= 55;
    if ((knownPercent >= 70 && knownPercent <= 94) || highIPlusOneDensity) {
      verdict = 'i+1 Sweet Spot';
    } else {
      verdict = 'Stretch Challenge';
    }
  }

  return {
    knownPercent,
    newUniqueWords: uniqueNew.size,
    iPlusOneCount,
    totalLines,
    totalLexicalTokens,
    uniqueLexicalTokens: uniqueLexical.size,
    estimatedHskBand,
    hskDistribution,
    charsPerMin,
    paceLabel,
    hanziPurityPercent,
    verdict,
    warning
  };
}
