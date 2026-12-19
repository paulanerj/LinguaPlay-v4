/**
 * PURPOSE: Deterministic sentence translation resolver.
 * WHY THIS EXISTS: Guarantees every active subtitle has both a readable natural translation
 *                  (when available) and an accurate token-by-token literal gloss fallback.
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { getSubtitleTokens } from '../subtitleRenderer.ts';
import { CURATED_LESSON_TRANSLATIONS } from '../data/lessonCatalog.ts';

export type TranslationMode = 'natural' | 'literal';

const CURATED_TRANSLATIONS: Record<string, string> = {
  ...CURATED_LESSON_TRANSLATIONS,
  '你好！好久不见！欢迎来到我的新家。': 'Hello! Long time no see! Welcome to my new home.',
  '你好！哇，你的新家真漂亮，很大。': 'Hi! Wow, your new home is so lovely and spacious.',
  '谢谢。请进，请坐。你想喝点什么？': 'Thanks. Please come in and have a seat. What would you like to drink?',
  '给我一杯水吧，谢谢。': 'A glass of water for me, please. Thank you.',
  '好的。你觉得这个小区怎么样？': 'Sure. What do you think of this neighborhood?',
  '我觉得这个小区很好，很安静，也很方便。': 'I think this neighborhood is great—quiet and very convenient.',
  '对，附近有一个大超市，还有一个公园。': 'Yes, there is a big supermarket nearby, and a park too.',
  '太好了。你每天都去公园散步吗？': 'That is wonderful. Do you go for a walk in the park every day?',
  '是的，我每天早上都去公园跑步。锻炼身体很重要。': 'Yes, I go jogging in the park every morning. Exercising is really important.',
  '那很好。你今天晚上有空吗？我们一起吃晚饭吧。': 'That is great. Are you free tonight? Let us have dinner together.',
  '好啊，你想吃什么？附近有一家不错的四川饭馆。': 'Sounds good, what do you feel like eating? There is a nice Sichuan restaurant nearby.',
  '四川菜？太棒了，我很喜欢吃辣的。他们家的麻婆豆腐好吃吗？': 'Sichuan food? Awesome, I love spicy food. Is their Mapo Tofu good?',
  '非常地道！那我们六点半去吧。现在我们先休息一下。': 'Super authentic! Let us go at 6:30. For now, let us rest a bit.',
  '好的。你的新工作怎么样？忙不忙？': 'Sounds good. How is your new job going? Busy?',
  '最近有点忙，每天都要开会，但是同事们都很热情。': 'A bit busy lately—meetings every day, though my coworkers are very welcoming.',
  '你好，好久不见。': 'Hello, long time no see.',
  '你最近怎么样？': 'How have you been lately?',
  '我最近有点忙。': 'I have been a bit busy lately.',
  '今天的天气很好。': 'Today’s weather is really nice.',
  '我们一起去吃饭吧。': 'Let us go grab a meal together.',
  '我知道一家不错的饭馆。': 'I know a good restaurant.',
  '希望不用排队。': 'Hopefully we won’t have to wait in line.',
  '你喜欢吃辣的吗？': 'Do you like spicy food?',
  '我其实不太能吃辣。': 'Actually, I cannot handle much spice.',
  '那我们点一点清淡的。': 'Then let us order something mild.',
  '好久不见': 'Long time no see.',
  '好久不见。': 'Long time no see.',
  '我希望那家饭馆不用排队': "I hope that restaurant doesn't have a line.",
  '我希望那家饭馆不用排队。': "I hope that restaurant doesn't have a line.",
  '走吧，我已经饿了。': "Let's go, I'm already hungry.",
  '你不用担心': "You don't need to worry.",
  '你不用担心。': "You don't need to worry.",
  '我觉得这个办法可以。': 'I think this approach works.',
  '如果人太多，我们也可以先去附近走一走。': 'If there are too many people, we can take a walk nearby first.'
};

export interface SentenceTranslationResult {
  natural: string;
  literal: string;
  isReconstructed: boolean;
}

export function getSentenceTranslation(subtitle: Subtitle): SentenceTranslationResult {
  const tokens = getSubtitleTokens(subtitle);
  const literalParts: string[] = [];

  for (const token of tokens) {
    const res = dictionaryEngine.getEntry(token);
    if (res.truthStatus === 'NON_LEXICAL') {
      continue;
    }
    const primary = res.entry?.meaning
      ? res.entry.meaning.split(/[;|]/)[0].replace(/\([^)]*\)/g, '').trim()
      : token;
    if (primary) {
      literalParts.push(primary);
    }
  }

  const literal = literalParts.join(' · ') || subtitle.text;

  if (subtitle.translation && subtitle.translation.trim()) {
    return {
      natural: subtitle.translation.trim(),
      literal,
      isReconstructed: false
    };
  }

  const curated = CURATED_TRANSLATIONS[subtitle.text.trim()];

  if (curated) {
    return {
      natural: curated,
      literal,
      isReconstructed: false
    };
  }

  const reconstructed = literalParts.length > 0 ? literalParts.join(' ') : subtitle.text;

  return {
    natural: reconstructed,
    literal,
    isReconstructed: true
  };
}
