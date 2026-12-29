/**
 * PURPOSE: Phase 59 — Instant Client-Side Personal i+1 Ranker for Verified YouTube Index (Zero DOM).
 * WHY THIS EXISTS: Ranks 100+ verified YouTube videos in < 10ms using each video's compact
 *                  vocabFingerprint and a read-only snapshot of the learner's vocabulary
 *                  (wordStatusStore + frozen learningMemory) BEFORE fetching any .srt file.
 */

import { learningMemory } from '../learningMemory.ts';
import { resolveTokenHskLevel } from './hskBands.ts';
import { wordStatusStore, type WordStatus } from './wordStatusStore.ts';
import {
  hskBandToNumber,
  type YouTubeFinderSortMode,
  type YouTubeIndexEntry
} from './youtubeIndexStore.ts';

export type PersonalFitLabel = 'Great Fit' | 'Comfortable' | 'Good Stretch' | 'Challenge';

export interface LearnerVocabSnapshot {
  knownWords: ReadonlySet<string>;
  familiarWords: ReadonlySet<string>;
  learningWords: ReadonlySet<string>;
  encounteredWords: ReadonlySet<string>;
  hasPersonalVocab: boolean;
}

export interface RankedYouTubeIndexEntry {
  entry: YouTubeIndexEntry;
  knownPercent: number;
  estimatedIPlusOneYield: number;
  matchScore: number;
  fitLabel: PersonalFitLabel;
  matchedLemmaCount: number;
}

/**
 * Captures a read-only snapshot of the learner's vocabulary from wordStatusStore and
 * frozen learningMemory (never mutates learningMemory).
 */
export function buildLearnerVocabSnapshot(overrides?: {
  wordStatuses?: Record<string, WordStatus>;
  memoryTokens?: Iterable<string>;
}): LearnerVocabSnapshot {
  const statusMap = overrides?.wordStatuses ?? wordStatusStore.exportMap();
  const knownWords = new Set<string>();
  const familiarWords = new Set<string>();
  const learningWords = new Set<string>();
  const encounteredWords = new Set<string>();

  for (const [token, status] of Object.entries(statusMap)) {
    if (!token) continue;
    if (status === 3 || status === 4) {
      knownWords.add(token);
    } else if (status === 2) {
      familiarWords.add(token);
    } else if (status === 1) {
      learningWords.add(token);
    }
  }

  if (overrides?.memoryTokens) {
    for (const token of overrides.memoryTokens) {
      if (token) encounteredWords.add(token);
    }
  } else {
    try {
      const mem = learningMemory.getAllMemory();
      for (const [token, rec] of Object.entries(mem)) {
        if (token && rec && (rec.encounterCount >= 3 || rec.reviewCount >= 1)) {
          encounteredWords.add(token);
        }
      }
    } catch {
      // Safe fallback in isolated environments
    }
  }

  const hasPersonalVocab =
    knownWords.size + familiarWords.size + learningWords.size >= 5 || encounteredWords.size >= 10;

  return {
    knownWords,
    familiarWords,
    learningWords,
    encounteredWords,
    hasPersonalVocab
  };
}

/**
 * Scores a single YouTubeIndexEntry deterministically against the learner's vocab snapshot.
 */
export function scoreYouTubeIndexEntry(
  entry: YouTubeIndexEntry,
  snapshot: LearnerVocabSnapshot
): RankedYouTubeIndexEntry {
  const lemmas = entry.vocabFingerprint.topLemmas;
  const totalLemmas = lemmas.length;

  let weightedKnown = 0;
  let matchedLemmaCount = 0;
  let learningTargetHits = 0;

  for (let i = 0; i < totalLemmas; i++) {
    const lemma = lemmas[i];
    // Top lemmas are sorted by frequency — slightly higher weight for top-half core vocabulary
    const freqWeight = i < Math.ceil(totalLemmas * 0.4) ? 1.25 : 1.0;

    if (snapshot.knownWords.has(lemma)) {
      weightedKnown += 1.0 * freqWeight;
      matchedLemmaCount += 1;
    } else if (snapshot.familiarWords.has(lemma)) {
      weightedKnown += 0.6 * freqWeight;
      matchedLemmaCount += 1;
    } else if (snapshot.learningWords.has(lemma)) {
      weightedKnown += 0.25 * freqWeight;
      learningTargetHits += 1;
    } else if (snapshot.encounteredWords.has(lemma)) {
      weightedKnown += 0.35 * freqWeight;
    } else if (!snapshot.hasPersonalVocab) {
      // Cold-start baseline before calibration: treat core HSK 1 words as accessible
      const hsk = resolveTokenHskLevel(lemma);
      if (hsk === 1) {
        weightedKnown += 0.85 * freqWeight;
        matchedLemmaCount += 1;
      }
    }
  }

  let maxWeight = 0;
  const topCut = Math.ceil(totalLemmas * 0.4);
  for (let i = 0; i < totalLemmas; i++) {
    maxWeight += i < topCut ? 1.25 : 1.0;
  }

  const lemmaKnownPct = maxWeight > 0 ? Math.min(100, Math.round((weightedKnown / maxWeight) * 100)) : 0;

  // Blend lightly with HSK distribution only on cold start so beginner videos surface naturally
  let knownPercent = lemmaKnownPct;
  if (!snapshot.hasPersonalVocab) {
    const counts = entry.vocabFingerprint.hskCounts;
    const totalHsk =
      counts['1'] + counts['2'] + counts['3'] + counts['4'] + counts['5'] + counts['6'] + counts.other;
    if (totalHsk > 0) {
      const beginnerShare = Math.round(((counts['1'] + counts['2'] * 0.5) / totalHsk) * 100);
      knownPercent = Math.min(96, Math.round(lemmaKnownPct * 0.6 + beginnerShare * 0.4));
    }
  }

  // Comprehensible input i+1 yield peaks smoothly around 82% known (ideal 75–92% band)
  const idealCenter = 82;
  const distanceFromIdeal = Math.abs(knownPercent - idealCenter);
  const baseIPlusOne = Math.max(0, Math.round(100 - distanceFromIdeal * 2.1));
  const learningBonus = Math.min(12, learningTargetHits * 3);
  const estimatedIPlusOneYield = Math.min(100, baseIPlusOne + learningBonus);

  // Quality & caption bonus so manual Mandarin captions with clean purity break ties cleanly
  const captionBonus = entry.captionTrackType === 'manual_zh' ? 8 : 0;
  const purityBonus = Math.round(Math.max(0, entry.hanziPurity - 0.7) * 20);
  const matchScore = Math.min(100, Math.round(estimatedIPlusOneYield * 0.85 + captionBonus + purityBonus));

  let fitLabel: PersonalFitLabel;
  if (knownPercent >= 93) {
    fitLabel = 'Comfortable';
  } else if (knownPercent >= 74) {
    fitLabel = 'Great Fit';
  } else if (knownPercent >= 55) {
    fitLabel = 'Good Stretch';
  } else {
    fitLabel = 'Challenge';
  }

  return {
    entry,
    knownPercent,
    estimatedIPlusOneYield,
    matchScore,
    fitLabel,
    matchedLemmaCount
  };
}

/**
 * Ranks a list of verified YouTubeIndexEntry items deterministically in < 10ms.
 */
export function rankYouTubeIndex(
  entries: readonly YouTubeIndexEntry[],
  snapshot: LearnerVocabSnapshot,
  sortMode: YouTubeFinderSortMode = 'for-your-level'
): RankedYouTubeIndexEntry[] {
  const scored = entries.map((entry) => scoreYouTubeIndexEntry(entry, snapshot));

  scored.sort((a, b) => {
    if (sortMode === 'hsk-asc') {
      const hDiff = hskBandToNumber(a.entry.hskBand) - hskBandToNumber(b.entry.hskBand);
      if (hDiff !== 0) return hDiff;
      return b.matchScore - a.matchScore || a.entry.videoId.localeCompare(b.entry.videoId);
    }

    if (sortMode === 'duration-asc') {
      const dDiff = a.entry.durationSec - b.entry.durationSec;
      if (dDiff !== 0) return dDiff;
      return b.matchScore - a.matchScore || a.entry.videoId.localeCompare(b.entry.videoId);
    }

    if (sortMode === 'newest') {
      const tDiff = b.entry.lastVerifiedAt.localeCompare(a.entry.lastVerifiedAt);
      if (tDiff !== 0) return tDiff;
      return b.matchScore - a.matchScore || a.entry.videoId.localeCompare(b.entry.videoId);
    }

    // Default: 'for-your-level'
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    if (b.estimatedIPlusOneYield !== a.estimatedIPlusOneYield) {
      return b.estimatedIPlusOneYield - a.estimatedIPlusOneYield;
    }
    if (a.entry.captionTrackType !== b.entry.captionTrackType) {
      return a.entry.captionTrackType === 'manual_zh' ? -1 : 1;
    }
    return a.entry.videoId.localeCompare(b.entry.videoId);
  });

  return scored;
}
