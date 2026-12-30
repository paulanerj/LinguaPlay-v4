/**
 * PURPOSE: Phase 63 — Automated 4-Check Content Quality Test Gate (Zero DOM).
 * WHY THIS EXISTS: Guarantees every AI-generated or offline-composed Mandarin story,
 *                  dialogue, micro-news brief, or vocabulary song passes four objective
 *                  pedagogical checks before delivery:
 *                    1. Target Vocabulary Coverage (>= 80% verbatim target words)
 *                    2. Linguistic & Hanzi Purity (>= 85% Hanzi, valid length, complete English)
 *                    3. HSK & i+1 Comprehensibility (matches requested HSK ceiling + personal % Known)
 *                    4. PG-13 Pedagogy Gate (youtubePedagogyGate + bilingual safety screen)
 */

import type { Subtitle } from '../state.ts';
import {
  analyzeStudyFit,
  type AnalyzeStudyFitOptions,
  type EstimatedHskBand,
  type StudyFitReport
} from './studyFitAnalyzer.ts';
import { evaluateYouTubePedagogyGate } from './youtubePedagogyGate.ts';
import {
  getTargetLineRange,
  type ContentBrief,
  type ContentFormat,
  type HskLevelNumber
} from './parametricBriefEngine.ts';
import { HANZI_RE } from './sharedUtils.ts';

export interface GeneratedLine {
  speaker?: string;
  zh: string;
  en: string;
  startSec?: number;
  endSec?: number;
}

export interface GeneratedContentDraft {
  title: string;
  titleEn?: string;
  format: ContentFormat;
  bpm?: number;
  lines: GeneratedLine[];
}

export type TestGateCheckId =
  | 'vocab_coverage'
  | 'linguistic_purity'
  | 'hsk_comprehensibility'
  | 'pg13_safety';

export interface TestGateCheckResult {
  id: TestGateCheckId;
  label: string;
  passed: boolean;
  detail: string;
}

export interface TestGateReport {
  passed: boolean;
  passedCount: number;
  totalChecks: 4;
  checks: TestGateCheckResult[];
  hitWords: string[];
  missWords: string[];
  coveragePercent: number;
  studyFit: StudyFitReport;
  repairAttempts: number;
  failureReasons: string[];
}

export interface EvaluateTestGateOptions {
  repairAttempts?: number;
  studyFitOptions?: AnalyzeStudyFitOptions;
}

const PG13_EXTRA_BLOCKLIST =
  /\b(porn|nsfw|xxx|nude|hentai|explicit|fuck|shit|bitch|cocaine|heroin|meth|suicide|murder|terrorist|gambling|casino)\b|(色情|黄片|成人视频|裸体|强奸|自杀|毒品|赌博|暴力血腥|杀人|恐怖分子)/i;

function hskBandUpperBound(band: EstimatedHskBand): HskLevelNumber {
  if (band === 'HSK 1–2') return 2;
  if (band === 'HSK 3–4') return 4;
  return 6;
}

/**
 * Converts a GeneratedContentDraft into Subtitle cues suitable for studyFitAnalyzer
 * and youtubePedagogyGate without mutating the draft.
 */
export function draftToSubtitleCues(draft: GeneratedContentDraft): Subtitle[] {
  const cues: Subtitle[] = [];
  let cursor = 0;

  for (let i = 0; i < draft.lines.length; i++) {
    const line = draft.lines[i];
    const start =
      typeof line.startSec === 'number' && Number.isFinite(line.startSec) && line.startSec >= 0
        ? line.startSec
        : cursor;
    const defaultSpan = draft.format === 'song' ? 3.5 : 4.0;
    const end =
      typeof line.endSec === 'number' && Number.isFinite(line.endSec) && line.endSec > start
        ? line.endSec
        : start + defaultSpan;
    cursor = Math.max(cursor + defaultSpan, end);

    cues.push({
      id: i + 1,
      start,
      end,
      text: String(line.zh || '').trim(),
      translation: String(line.en || '').trim()
    });
  }

  return cues;
}

/**
 * Evaluates a generated draft against all 4 Phase 63 automated quality gates.
 */
export function evaluateContentTestGate(
  draft: GeneratedContentDraft,
  brief: ContentBrief,
  options: EvaluateTestGateOptions = {}
): TestGateReport {
  const lines = Array.isArray(draft.lines) ? draft.lines : [];
  const cues = draftToSubtitleCues(draft);
  const totalDurationSec =
    cues.length > 0 ? Math.max(15, cues[cues.length - 1].end) : 0;

  const studyFit = analyzeStudyFit(cues, {
    durationSec: totalDurationSec,
    ...(options.studyFitOptions || {})
  });

  // 1. Target Vocabulary Coverage (>= 80% verbatim in generated Hanzi)
  const fullZh = lines.map((l) => String(l.zh || '')).join('\n');
  const hitWords: string[] = [];
  const missWords: string[] = [];

  for (let i = 0; i < brief.targetWords.length; i++) {
    const w = brief.targetWords[i];
    if (fullZh.includes(w)) {
      hitWords.push(w);
    } else {
      missWords.push(w);
    }
  }

  const coveragePercent =
    brief.targetWords.length === 0
      ? 100
      : Math.round((hitWords.length / brief.targetWords.length) * 100);
  const vocabPassed = coveragePercent >= 80;
  const vocabCheck: TestGateCheckResult = {
    id: 'vocab_coverage',
    label: 'Target Vocabulary Coverage',
    passed: vocabPassed,
    detail:
      brief.targetWords.length === 0
        ? 'No target words requested'
        : vocabPassed
          ? `${hitWords.length}/${brief.targetWords.length} target words used (${coveragePercent}%)`
          : `Only ${hitWords.length}/${brief.targetWords.length} (${coveragePercent}%, need >= 80%). Missing: ${missWords.join('、')}`
  };

  // 2. Linguistic & Hanzi Purity (>= 85% Hanzi, valid line count, complete English per line)
  const lineRange = getTargetLineRange(brief.format, brief.length);
  const missingEnCount = lines.filter((l) => !String(l.en || '').trim()).length;
  const emptyZhCount = lines.filter((l) => !HANZI_RE.test(String(l.zh || ''))).length;
  const hasMinLines = lines.length >= Math.min(4, lineRange.min);
  const purityPassed =
    hasMinLines &&
    emptyZhCount === 0 &&
    missingEnCount === 0 &&
    studyFit.hanziPurityPercent >= 85;

  const purityIssues: string[] = [];
  if (!hasMinLines) purityIssues.push(`only ${lines.length} lines (need >= ${Math.min(4, lineRange.min)})`);
  if (emptyZhCount > 0) purityIssues.push(`${emptyZhCount} line(s) missing Mandarin text`);
  if (missingEnCount > 0) purityIssues.push(`${missingEnCount} line(s) missing English translation`);
  if (studyFit.hanziPurityPercent < 85) {
    purityIssues.push(`Hanzi purity ${studyFit.hanziPurityPercent}% (need >= 85%)`);
  }

  const purityCheck: TestGateCheckResult = {
    id: 'linguistic_purity',
    label: 'Linguistic & Hanzi Purity',
    passed: purityPassed,
    detail: purityPassed
      ? `${studyFit.hanziPurityPercent}% Hanzi purity · ${lines.length} bilingual lines`
      : purityIssues.join('; ')
  };

  // 3. HSK & i+1 Comprehensibility
  const estimatedCeiling = hskBandUpperBound(studyFit.estimatedHskBand);
  // Allow 1 HSK band of headroom above requested level (e.g., HSK 2 target allows HSK 1–2;
  // HSK 3–4 target allows up to HSK 3–4; HSK 5–6 allows up to HSK 5–6).
  const allowedCeiling: HskLevelNumber =
    brief.resolvedHsk <= 2 ? 2 : brief.resolvedHsk <= 4 ? 4 : 6;
  const hskWithinCeiling =
    estimatedCeiling <= allowedCeiling ||
    // If learner specifically asked for advanced custom target words, permit HSK 3–4 band when HSK 1–2 was requested only if hsk56 share is minimal
    (brief.resolvedHsk <= 2 &&
      estimatedCeiling <= 4 &&
      studyFit.hskDistribution.hsk56 <= 10 &&
      studyFit.hskDistribution.hsk12 >= 50);

  const hasLexicalSubstance = studyFit.uniqueLexicalTokens >= 4 && studyFit.verdict !== 'Not Mandarin';
  const hskPassed = hskWithinCeiling && hasLexicalSubstance;
  const hskCheck: TestGateCheckResult = {
    id: 'hsk_comprehensibility',
    label: 'HSK & i+1 Comprehensibility',
    passed: hskPassed,
    detail: hskPassed
      ? `${studyFit.estimatedHskBand} · ${studyFit.knownPercent}% known · ${studyFit.iPlusOneCount} i+1 lines`
      : !hasLexicalSubstance
        ? `Insufficient Mandarin lexical density (${studyFit.uniqueLexicalTokens} unique words)`
        : `Draft evaluated as ${studyFit.estimatedHskBand}, above requested HSK ${brief.resolvedHsk} ceiling`
  };

  // 4. PG-13 Pedagogy Gate
  const pedagogyGate = evaluateYouTubePedagogyGate({
    title: draft.title || 'Mandarin Study Lesson',
    durationSec: totalDurationSec,
    cues,
    hanziPurity: studyFit.hanziPurityPercent / 100,
    minHanziPurity: 0.85,
    minDurationSec: 12,
    minCueCount: 4,
    minCuesPerMin: 2
  });

  const combinedText = `${draft.title || ''}\n${draft.titleEn || ''}\n${lines
    .map((l) => `${l.zh}\n${l.en}`)
    .join('\n')}`;
  const matchedUnsafe = PG13_EXTRA_BLOCKLIST.test(combinedText);
  const pg13Passed = pedagogyGate.pg13Verified && !matchedUnsafe && !pedagogyGate.reasons.some((r) => /repetition loop/i.test(r));

  const pg13Check: TestGateCheckResult = {
    id: 'pg13_safety',
    label: 'PG-13 Pedagogy Safety',
    passed: pg13Passed,
    detail: pg13Passed
      ? 'PG-13 verified · zero repetitive loops or unsafe language'
      : matchedUnsafe
        ? 'Contains non-PG-13 or restricted language'
        : pedagogyGate.reasons.join('; ') || 'Failed PG-13 pedagogy gate'
  };

  const checks: TestGateCheckResult[] = [vocabCheck, purityCheck, hskCheck, pg13Check];
  const passedCount = checks.filter((c) => c.passed).length;
  const failureReasons = checks.filter((c) => !c.passed).map((c) => `${c.label}: ${c.detail}`);

  return {
    passed: passedCount === 4,
    passedCount,
    totalChecks: 4,
    checks,
    hitWords,
    missWords,
    coveragePercent,
    studyFit,
    repairAttempts: options.repairAttempts ?? 0,
    failureReasons
  };
}
