/**
 * PURPOSE: Comprehensible Input ("i+1") Readiness Analyzer (Phase 6).
 * WHY THIS EXISTS: Computes how approachable a video or lesson is for the learner based on
 *                  saved/known vocabulary and HSK/frequency bands.
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { classifyToken } from '../frequencyHeatmap.ts';
import { getSubtitleTokens } from '../subtitleRenderer.ts';
import { wordStatusStore } from './wordStatusStore.ts';

export interface ComprehensionReport {
  totalLexicalTokens: number;
  uniqueLexicalTokens: number;
  familiarPercent: number;
  knownTokenCount: number;
  learningUniqueCount: number;
  newUniqueCount: number;
  readinessLabel: 'Beginner Friendly' | 'Ideal Stretch (i+1)' | 'Challenging';
}

export function analyzeComprehension(
  subtitles: Subtitle[],
  savedWords: Set<string>
): ComprehensionReport {
  let totalLexical = 0;
  let familiarCount = 0;
  const uniqueAll = new Set<string>();
  const uniqueNew = new Set<string>();
  const uniqueLearning = new Set<string>();
  const hasExplicitKnowledge = wordStatusStore.hasAnyUserProgress();

  for (let i = 0; i < subtitles.length; i++) {
    const tokens = getSubtitleTokens(subtitles[i]);
    for (let j = 0; j < tokens.length; j++) {
      const token = tokens[j];
      const res = dictionaryEngine.getEntry(token);
      if (res.truthStatus === 'NON_LEXICAL') continue;

      const status = wordStatusStore.getStatus(token);
      if (status === 4) continue; // Ignored words do not count against comprehension

      totalLexical++;
      uniqueAll.add(token);

      if (status === 3) {
        familiarCount++;
      } else if (status === 2 || status === 1) {
        uniqueLearning.add(token);
        if (status === 2) familiarCount += 0.5;
      } else if (!hasExplicitKnowledge) {
        // Fallback baseline before learner has calibrated or marked words
        const band = classifyToken(token, savedWords);
        const isFamiliar =
          band === 'known' || band === 'common' || (res.entry?.hsk !== undefined && res.entry.hsk <= 1);
        if (isFamiliar) {
          familiarCount++;
        } else {
          uniqueNew.add(token);
        }
      } else {
        uniqueNew.add(token);
      }
    }
  }

  const familiarPercent = totalLexical > 0 ? Math.min(100, Math.round((familiarCount / totalLexical) * 100)) : 0;

  let readinessLabel: ComprehensionReport['readinessLabel'] = 'Ideal Stretch (i+1)';
  if (familiarPercent >= 88) readinessLabel = 'Beginner Friendly';
  else if (familiarPercent < 68) readinessLabel = 'Challenging';

  return {
    totalLexicalTokens: totalLexical,
    uniqueLexicalTokens: uniqueAll.size,
    familiarPercent,
    knownTokenCount: Math.round(familiarCount),
    learningUniqueCount: uniqueLearning.size,
    newUniqueCount: uniqueNew.size,
    readinessLabel
  };
}
