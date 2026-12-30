/**
 * PURPOSE: Phase 63 — Parametric Content Brief & Learner Vocabulary Selector (Zero DOM).
 * WHY THIS EXISTS: Selects 5–12 high-value Mandarin target words directly from the learner's
 *                  FSRS due/weak flashcards and wordStatusStore (Learning / Familiar), infers
 *                  the learner's HSK target when set to 'auto', and builds a validated,
 *                  PG-13-enforced ContentBrief for live AI or deterministic offline generation.
 */

import { mediaCardStore } from './mediaCardStore.ts';
import { HANZI_RE } from './sharedUtils.ts';
import { wordStatusStore, type WordStatus } from './wordStatusStore.ts';

export type ContentFormat = 'story' | 'dialogue' | 'song' | 'micro_news';

export type HskLevelNumber = 1 | 2 | 3 | 4 | 5 | 6;
export type HskTarget = HskLevelNumber | 'auto';

export type ContentLength = 'short' | 'medium' | 'long';

export type ContentSetting =
  | 'daily-life'
  | 'cafe'
  | 'travel'
  | 'mystery'
  | 'upbeat-pop'
  | 'calm-ballad';

export interface ContentBrief {
  format: ContentFormat;
  hskTarget: HskTarget;
  resolvedHsk: HskLevelNumber;
  length: ContentLength;
  setting: ContentSetting;
  targetWords: string[];
  wordSource: 'fsrs-weak' | 'custom' | 'hsk-starter';
  pg13Enforced: true;
  topicHint?: string;
}

export interface ContentBriefInput {
  format?: ContentFormat;
  hskTarget?: HskTarget;
  length?: ContentLength;
  setting?: ContentSetting;
  targetWords?: string[] | string;
  wordSource?: 'fsrs-weak' | 'custom' | 'hsk-starter';
  topicHint?: string;
}

export interface WeakWordSelectionOptions {
  limit?: number;
  hskLevel?: HskLevelNumber;
  wordMap?: Record<string, WordStatus>;
  dueCardTokens?: string[];
  weakCardTokens?: string[];
}

export const CONTENT_FORMAT_LABELS: Record<ContentFormat, string> = {
  story: 'Graded Story',
  dialogue: 'Two-Person Dialogue',
  song: 'Vocab Song',
  micro_news: 'Micro-News Brief'
};

export const CONTENT_SETTING_LABELS: Record<ContentSetting, string> = {
  'daily-life': 'Daily Life',
  cafe: 'Neighborhood Café',
  travel: 'City Travel',
  mystery: 'Light Mystery',
  'upbeat-pop': 'Upbeat Pop Beat',
  'calm-ballad': 'Calm Acoustic Ballad'
};

export const CONTENT_LENGTH_LABELS: Record<ContentLength, string> = {
  short: 'Short',
  medium: 'Medium',
  long: 'Long'
};

const VALID_FORMATS = new Set<ContentFormat>(['story', 'dialogue', 'song', 'micro_news']);
const VALID_LENGTHS = new Set<ContentLength>(['short', 'medium', 'long']);
const VALID_SETTINGS = new Set<ContentSetting>([
  'daily-life',
  'cafe',
  'travel',
  'mystery',
  'upbeat-pop',
  'calm-ballad'
]);

/**
 * Curated, high-utility HSK starter target sets used when a brand-new learner has
 * fewer than 5 saved FSRS / Learning words yet.
 */
const STARTER_TARGET_WORDS_BY_HSK: Record<HskLevelNumber, string[]> = {
  1: ['朋友', '咖啡', '明天', '喜欢', '天气', '电影', '休息', '高兴'],
  2: ['准备', '决定', '方便', '明白', '介绍', '帮忙', '周末', '计划'],
  3: ['经验', '影响', '解决', '办法', '环境', '习惯', '关心', '变化'],
  4: ['印象', '坚持', '交流', '放松', '鼓励', '效果', '安排', '认真'],
  5: ['效率', '观念', '现象', '趋势', '沟通', '平衡', '体会', '启发'],
  6: ['格局', '契机', '沉淀', '共识', '从容', '视角', '突破', '创新']
};

/**
 * Strips non-Hanzi punctuation/ASCII and returns up to `maxWords` unique Hanzi target lemmas.
 */
export function sanitizeTargetWords(raw: string[] | string | undefined, maxWords = 12): string[] {
  if (!raw) return [];
  const pieces = Array.isArray(raw)
    ? raw
    : String(raw).split(/[\s,，、;；|/\n\r]+/);

  const seen = new Set<string>();
  const out: string[] = [];

  for (let i = 0; i < pieces.length; i++) {
    const cleaned = String(pieces[i] || '')
      .replace(/[^\u3400-\u9fff]/g, '')
      .trim();
    if (!cleaned || cleaned.length > 8 || !HANZI_RE.test(cleaned)) continue;
    if (seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxWords) break;
  }

  return out;
}

/**
 * Infers an appropriate HSK study target (1–6) from the learner's known-word profile.
 * Returns HSK 2 for brand-new learners so generated content starts in an approachable i+1 zone.
 */
export function inferLearnerHskLevel(wordMap?: Record<string, WordStatus>): HskLevelNumber {
  const map = wordMap ?? wordStatusStore.exportMap();
  const knownSet = new Set<string>();
  for (const [token, status] of Object.entries(map)) {
    if (status === 3) knownSet.add(token);
  }
  if (knownSet.size < 8) return 2;

  let highestMastered = 0;
  for (let level = 1; level <= 6; level++) {
    const bandWords = wordStatusStore.getHskPresetWords(level as HskLevelNumber);
    if (bandWords.length === 0) continue;
    let knownInBand = 0;
    for (let i = 0; i < bandWords.length; i++) {
      if (knownSet.has(bandWords[i])) knownInBand += 1;
    }
    const ratio = knownInBand / bandWords.length;
    if (ratio >= 0.45 || knownInBand >= 14) {
      highestMastered = level;
    }
  }

  const nextLevel = Math.min(6, Math.max(1, highestMastered + 1));
  return nextLevel as HskLevelNumber;
}

/**
 * Pulls 5–12 high-value target words from due FSRS flashcards, non-mastered FSRS cards,
 * and Learning / Familiar words in wordStatusStore, topping up with level-matched HSK words
 * so every brief has enough vocabulary to weave into a rich i+1 piece.
 */
export function selectWeakTargetWords(
  options: WeakWordSelectionOptions = {}
): { words: string[]; source: 'fsrs-weak' | 'hsk-starter' } {
  const limit = Math.max(5, Math.min(12, Math.floor(options.limit ?? 8)));
  const wordMap = options.wordMap ?? wordStatusStore.exportMap();
  const hskLevel = options.hskLevel ?? inferLearnerHskLevel(wordMap);

  const dueTokens =
    options.dueCardTokens ?? mediaCardStore.getDueCards().map((c) => c.token);
  const weakCardTokens =
    options.weakCardTokens ??
    mediaCardStore
      .getAllCards()
      .filter((c) => (c.fsrs?.lapses ?? 0) > 0 || (c.fsrs?.reps ?? 0) <= 2)
      .map((c) => c.token);

  const learningTokens: string[] = [];
  const familiarTokens: string[] = [];
  for (const [token, status] of Object.entries(wordMap)) {
    if (status === 1) learningTokens.push(token);
    else if (status === 2) familiarTokens.push(token);
  }

  const personalCandidates = sanitizeTargetWords(
    [...dueTokens, ...weakCardTokens, ...learningTokens, ...familiarTokens],
    limit
  );

  const hasPersonalWeakWords = personalCandidates.length > 0;
  const result = [...personalCandidates];
  const seen = new Set<string>(result);

  if (result.length < Math.min(6, limit)) {
    const starterPool = [
      ...(STARTER_TARGET_WORDS_BY_HSK[hskLevel] || STARTER_TARGET_WORDS_BY_HSK[2]),
      ...wordStatusStore.getHskPresetWords(hskLevel)
    ];
    for (let i = 0; i < starterPool.length && result.length < Math.min(6, limit); i++) {
      const candidate = starterPool[i].replace(/[^\u3400-\u9fff]/g, '');
      if (!candidate || candidate.length > 4 || seen.has(candidate)) continue;
      if (wordMap[candidate] === 3 || wordMap[candidate] === 4) continue;
      seen.add(candidate);
      result.push(candidate);
    }
  }

  // Final safety fallback if user marked every starter word Known
  if (result.length < 5) {
    const fallback = STARTER_TARGET_WORDS_BY_HSK[hskLevel] || STARTER_TARGET_WORDS_BY_HSK[2];
    for (let i = 0; i < fallback.length && result.length < 5; i++) {
      if (!seen.has(fallback[i])) {
        seen.add(fallback[i]);
        result.push(fallback[i]);
      }
    }
  }

  return {
    words: result.slice(0, limit),
    source: hasPersonalWeakWords ? 'fsrs-weak' : 'hsk-starter'
  };
}

/**
 * Expected line counts per format and length used by both generator and test gate.
 */
export function getTargetLineRange(
  format: ContentFormat,
  length: ContentLength
): { min: number; max: number; ideal: number } {
  if (format === 'song') {
    if (length === 'short') return { min: 6, max: 12, ideal: 8 };
    if (length === 'long') return { min: 10, max: 20, ideal: 16 };
    return { min: 8, max: 16, ideal: 12 };
  }
  if (format === 'micro_news') {
    if (length === 'short') return { min: 5, max: 9, ideal: 6 };
    if (length === 'long') return { min: 8, max: 16, ideal: 12 };
    return { min: 6, max: 12, ideal: 8 };
  }
  if (length === 'short') return { min: 5, max: 10, ideal: 6 };
  if (length === 'long') return { min: 10, max: 18, ideal: 12 };
  return { min: 7, max: 14, ideal: 9 };
}

/**
 * Builds a validated, PG-13-enforced ContentBrief ready for live Gemini or offline composition.
 */
export function buildContentBrief(input: ContentBriefInput = {}): ContentBrief {
  const format: ContentFormat =
    input.format && VALID_FORMATS.has(input.format) ? input.format : 'story';
  const length: ContentLength =
    input.length && VALID_LENGTHS.has(input.length) ? input.length : 'medium';

  const defaultSetting: ContentSetting = format === 'song' ? 'upbeat-pop' : 'daily-life';
  const setting: ContentSetting =
    input.setting && VALID_SETTINGS.has(input.setting) ? input.setting : defaultSetting;

  const hskTarget: HskTarget =
    input.hskTarget === 'auto' ||
    input.hskTarget === 1 ||
    input.hskTarget === 2 ||
    input.hskTarget === 3 ||
    input.hskTarget === 4 ||
    input.hskTarget === 5 ||
    input.hskTarget === 6
      ? input.hskTarget
      : 'auto';

  const resolvedHsk: HskLevelNumber =
    hskTarget === 'auto' ? inferLearnerHskLevel() : hskTarget;

  const customWords = sanitizeTargetWords(input.targetWords, 12);
  let targetWords: string[];
  let wordSource: ContentBrief['wordSource'];

  if (customWords.length > 0) {
    targetWords = customWords;
    wordSource = input.wordSource ?? 'custom';
  } else {
    const picked = selectWeakTargetWords({ limit: 8, hskLevel: resolvedHsk });
    targetWords = picked.words;
    wordSource = picked.source;
  }

  const topicHint =
    typeof input.topicHint === 'string' && input.topicHint.trim()
      ? input.topicHint.trim().slice(0, 120)
      : undefined;

  return {
    format,
    hskTarget,
    resolvedHsk,
    length,
    setting,
    targetWords,
    wordSource,
    pg13Enforced: true,
    ...(topicHint ? { topicHint } : {})
  };
}
