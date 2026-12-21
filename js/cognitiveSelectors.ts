import { cognitiveInference } from './cognitiveInference.ts';
import { reinforcementPlanner } from './reinforcementPlanner.ts';
import { computeCognitiveAttentionAdvice } from './cognitiveAttention.ts';
import { computeSubtitlePriority } from './subtitleCognitivePriority.ts';
import { generateReviewCandidates } from './reviewPlanner.ts';
import { timeAuthority } from './timeAuthority.ts';

export const cognitiveSelectors = {
  getProfile(token: string, now: number = timeAuthority.getNow()) {
    return cognitiveInference.deriveTokenProfile(token, now);
  },

  getReinforcementCandidates(now: number = timeAuthority.getNow()) {
    const allProfiles = cognitiveInference.deriveAllProfiles(now);
    return reinforcementPlanner.planReinforcement(now, allProfiles);
  },

  getAttentionAdvice(tokens: string[], baselineTarget: string | null, now: number = timeAuthority.getNow()) {
    const candidates = this.getReinforcementCandidates(now);
    return computeCognitiveAttentionAdvice(tokens, baselineTarget, candidates);
  },

  getSubtitlePriority(subtitleId: string | number, tokens: string[], now: number = timeAuthority.getNow()) {
    const candidates = this.getReinforcementCandidates(now);
    return computeSubtitlePriority(subtitleId, tokens, candidates);
  },

  getReviewCandidates(
    subtitles: { id: string | number; tokens?: string[] }[],
    now: number = timeAuthority.getNow(),
    precomputedCandidates?: ReturnType<typeof reinforcementPlanner.planReinforcement>,
    precomputedCandidateMap?: Map<string, ReturnType<typeof reinforcementPlanner.planReinforcement>[number]>
  ) {
    const candidates = precomputedCandidates ?? this.getReinforcementCandidates(now);
    const candidateMap =
      precomputedCandidateMap ?? new Map(candidates.map((c) => [c.token, c]));
    const priorities = new Map();
    for (let i = 0; i < subtitles.length; i++) {
      const subtitle = subtitles[i];
      if (subtitle.tokens) {
        priorities.set(
          subtitle.id,
          computeSubtitlePriority(subtitle.id, subtitle.tokens, candidates, candidateMap)
        );
      }
    }
    return generateReviewCandidates(subtitles, priorities, candidates, candidateMap);
  }
};
