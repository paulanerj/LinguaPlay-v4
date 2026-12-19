/**
 * PURPOSE: Comprehensible Input ("i+1") Readiness Analyzer (Phase 6).
 * WHY THIS EXISTS: Computes how approachable a video or lesson is for the learner based on
 *                  saved/known vocabulary and HSK/frequency bands.
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { classifyToken } from '../frequencyHeatmap.ts';
import { getSubtitleTokens } from '../subtitleRenderer.ts';

export interface ComprehensionReport {
  totalLexicalTokens: number;
  uniqueLexicalTokens: number;
  familiarPercent: number;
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

  for (let i = 0; i < subtitles.length; i++) {
    const tokens = getSubtitleTokens(subtitles[i]);
    for (let j = 0; j < tokens.length; j++) {
      const token = tokens[j];
      const res = dictionaryEngine.getEntry(token);
      if (res.truthStatus === 'NON_LEXICAL') continue;

      totalLexical++;
      uniqueAll.add(token);

      const band = classifyToken(token, savedWords);
      const isFamiliar = band === 'known' || band === 'common' || (res.entry?.hsk !== undefined && res.entry.hsk <= 2);

      if (isFamiliar) {
        familiarCount++;
      } else {
        uniqueNew.add(token);
      }
    }
  }

  const familiarPercent = totalLexical > 0 ? Math.round((familiarCount / totalLexical) * 100) : 0;

  let readinessLabel: ComprehensionReport['readinessLabel'] = 'Ideal Stretch (i+1)';
  if (familiarPercent >= 88) readinessLabel = 'Beginner Friendly';
  else if (familiarPercent < 68) readinessLabel = 'Challenging';

  return {
    totalLexicalTokens: totalLexical,
    uniqueLexicalTokens: uniqueAll.size,
    familiarPercent,
    newUniqueCount: uniqueNew.size,
    readinessLabel
  };
}
