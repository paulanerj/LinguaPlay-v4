/**
 * PURPOSE: Phase 64 — Compact Mandarin Lexicon & Greedy Longest-Match Cue Tokenizer.
 * WHY THIS EXISTS: Provides instant, zero-latency Mandarin word segmentation, tone-marked
 *                  Pinyin, clean English glosses, and HSK badges inside the Companion Extension's
 *                  Shadow-DOM overlay using a compact packaged lexicon built from LinguaPlay's
 *                  CC-CEDICT pipeline.
 */

export type CompactLexiconTuple = [pinyin: string, meaning: string, hsk?: number];
export type CompactLexiconMap = Record<string, CompactLexiconTuple>;

export interface TokenizedSegment {
  text: string;
  isHanzi: boolean;
  pinyin: string;
  meaning: string;
  hsk?: number;
  tone: 1 | 2 | 3 | 4 | 5;
}

const HANZI_CHAR_RE = /[\u3400-\u9fff]/;
const TONE1_RE = /[āēīōūǖ]/i;
const TONE2_RE = /[áéíóúǘ]/i;
const TONE3_RE = /[ǎěǐǒǔǚ]/i;
const TONE4_RE = /[àèìòùǜ]/i;

/**
 * Instant built-in fallback lexicon used until async `data/lexicon-compact.json` loads
 * (and in headless unit tests).
 */
export const FALLBACK_COMPACT_LEXICON: CompactLexiconMap = {
  你好: ['nǐ hǎo', 'hello; hi', 1],
  谢谢: ['xiè xie', 'to thank; thanks', 1],
  朋友: ['péng you', 'friend', 1],
  今天: ['jīn tiān', 'today', 1],
  明天: ['míng tiān', 'tomorrow', 1],
  喜欢: ['xǐ huan', 'to like; to be fond of', 1],
  电影: ['diàn yǐng', 'movie; film', 1],
  天气: ['tiān qì', 'weather', 1],
  学习: ['xué xí', 'to learn; to study', 1],
  中文: ['Zhōng wén', 'Chinese language', 1],
  咖啡: ['kā fēi', 'coffee', 2],
  准备: ['zhǔn bèi', 'to prepare; ready', 2],
  决定: ['jué dìng', 'to decide; decision', 3],
  明白: ['míng bai', 'clear; to understand', 2],
  世界: ['shì jiè', 'world', 3],
  习惯: ['xí guàn', 'habit; to be used to', 3],
  旅行: ['lǚ xíng', 'to travel; journey', 2],
  我们: ['wǒ men', 'we; us', 1],
  他们: ['tā men', 'they; them', 1],
  什么: ['shén me', 'what', 1],
  时候: ['shí hou', 'time; moment', 1],
  一起: ['yī qǐ', 'together', 2],
  知道: ['zhī dào', 'to know', 2],
  因为: ['yīn wèi', 'because', 2],
  所以: ['suǒ yǐ', 'therefore; so', 2],
  我: ['wǒ', 'I; me', 1],
  你: ['nǐ', 'you', 1],
  他: ['tā', 'he; him', 1],
  她: ['tā', 'she; her', 1],
  的: ['de', 'possessive/attributive particle', 1],
  了: ['le', 'completed action particle', 1],
  是: ['shì', 'to be', 1],
  在: ['zài', 'at; in; currently', 1],
  很: ['hěn', 'very', 1],
  好: ['hǎo', 'good; well', 1],
  看: ['kàn', 'to watch; to look at', 1],
  说: ['shuō', 'to speak; to say', 1],
  去: ['qù', 'to go', 1],
  来: ['lái', 'to come', 1],
  想: ['xiǎng', 'to think; to want', 1]
};

/**
 * Infers primary tone (1–5) from the first syllable of a tone-marked pinyin string.
 */
export function detectPrimaryTone(pinyin: string): 1 | 2 | 3 | 4 | 5 {
  const firstSyl = String(pinyin || '').trim().split(/\s+/)[0] || '';
  if (TONE1_RE.test(firstSyl)) return 1;
  if (TONE2_RE.test(firstSyl)) return 2;
  if (TONE3_RE.test(firstSyl)) return 3;
  if (TONE4_RE.test(firstSyl)) return 4;
  return 5;
}

/**
 * Cleans verbose CC-CEDICT gloss strings into concise, learner-friendly definitions.
 */
export function formatCompactMeaning(raw: string): string {
  return String(raw || '')
    .replace(/\s*\|\s*/g, '; ')
    .replace(/CL:[^;|]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/^;\s*|;\s*$/g, '')
    .trim()
    .slice(0, 140);
}

/**
 * Greedy longest-match Mandarin tokenizer (max token length 6) for real-time subtitle cues.
 */
export function tokenizeCue(
  text: string,
  lexicon: CompactLexiconMap = FALLBACK_COMPACT_LEXICON
): TokenizedSegment[] {
  const input = String(text || '');
  const segments: TokenizedSegment[] = [];
  const maxWordLen = 6;
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    if (!HANZI_CHAR_RE.test(ch)) {
      // Group consecutive non-Hanzi characters cleanly
      let j = i + 1;
      while (j < input.length && !HANZI_CHAR_RE.test(input[j])) {
        j += 1;
      }
      segments.push({
        text: input.slice(i, j),
        isHanzi: false,
        pinyin: '',
        meaning: '',
        tone: 5
      });
      i = j;
      continue;
    }

    let matchedWord = ch;
    let matchedEntry: CompactLexiconTuple | undefined = lexicon[ch];
    const maxTry = Math.min(maxWordLen, input.length - i);

    for (let len = maxTry; len >= 2; len--) {
      const slice = input.slice(i, i + len);
      const entry = lexicon[slice];
      if (entry) {
        matchedWord = slice;
        matchedEntry = entry;
        break;
      }
    }

    const pinyin = matchedEntry?.[0] || '';
    const meaning = matchedEntry?.[1] ? formatCompactMeaning(matchedEntry[1]) : '';
    const hsk = typeof matchedEntry?.[2] === 'number' && matchedEntry[2] >= 1 && matchedEntry[2] <= 6
      ? matchedEntry[2]
      : undefined;

    segments.push({
      text: matchedWord,
      isHanzi: true,
      pinyin,
      meaning,
      ...(hsk !== undefined ? { hsk } : {}),
      tone: detectPrimaryTone(pinyin)
    });

    i += matchedWord.length;
  }

  return segments;
}
