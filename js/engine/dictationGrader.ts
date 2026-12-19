/**
 * PURPOSE: Deterministic Active Listening Dictation Grader & Tone-Pair Minimal Drill Engine (Phase 14).
 * WHY THIS EXISTS: Lets learners type Hanzi or Pinyin (with or without tone numbers) from audio
 *                  and receive instant token-by-token + tone-level diagnostics, plus ear-training
 *                  tone-pair drills built directly from the active lesson's vocabulary.
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { getSubtitleTokens } from '../subtitleRenderer.ts';
import { MandarinTone, parsePinyinTones } from './toneContour.ts';

export type DictationMatchStatus = 'exact' | 'tone-mismatch' | 'missing';

export interface DictationTokenGrade {
  token: string;
  targetPinyin: string;
  targetTones: MandarinTone[];
  status: DictationMatchStatus;
  note: string;
}

export interface DictationGradeResult {
  tokenGrades: DictationTokenGrade[];
  accuracyPercent: number;
  exactCount: number;
  toneMismatchCount: number;
  missingCount: number;
  isComplete: boolean;
  summary: string;
}

export interface TonePairItem {
  token: string;
  pinyin: string;
  meaning: string;
  tones: [MandarinTone, MandarinTone];
  pairKey: string; // e.g. "1-4"
  options: Array<{ key: string; label: string; tones: [MandarinTone, MandarinTone] }>;
}

const TONE_VOWEL_MAP: Record<string, [string, number]> = {
  ā: ['a', 1], á: ['a', 2], ǎ: ['a', 3], à: ['a', 4],
  ē: ['e', 1], é: ['e', 2], ě: ['e', 3], è: ['e', 4],
  ī: ['i', 1], í: ['i', 2], ǐ: ['i', 3], ì: ['i', 4],
  ō: ['o', 1], ó: ['o', 2], ǒ: ['o', 3], ò: ['o', 4],
  ū: ['u', 1], ú: ['u', 2], ǔ: ['u', 3], ù: ['u', 4],
  ǖ: ['v', 1], ǘ: ['v', 2], ǚ: ['v', 3], ǜ: ['v', 4],
  ü: ['v', 5]
};

interface ParsedSyllable {
  base: string;
  tone: number | null; // 1-5 or null if user omitted tone
}

function parseSinglePinyinSyllable(raw: string): ParsedSyllable | null {
  const cleaned = raw.trim().toLowerCase().replace(/[^a-zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜü1-5]/g, '');
  if (!cleaned) return null;

  let base = '';
  let detectedTone: number | null = null;

  for (const ch of cleaned) {
    if (TONE_VOWEL_MAP[ch]) {
      base += TONE_VOWEL_MAP[ch][0];
      if (TONE_VOWEL_MAP[ch][1] !== 5) {
        detectedTone = TONE_VOWEL_MAP[ch][1];
      }
    } else if (ch >= '1' && ch <= '5') {
      detectedTone = parseInt(ch, 10);
    } else if (ch >= 'a' && ch <= 'z') {
      base += ch;
    }
  }

  base = base.replace(/u:/g, 'v');
  if (!base) return null;
  return { base, tone: detectedTone };
}

function parsePinyinList(pinyinStr: string): ParsedSyllable[] {
  if (!pinyinStr) return [];
  // Split on spaces, apostrophes, or right after tone digits (e.g. "zao3shang4")
  const separated = pinyinStr
    .replace(/([1-5])(?=[a-zA-Z])/g, '$1 ')
    .replace(/['’\-]/g, ' ');
  return separated
    .split(/\s+/)
    .map(parseSinglePinyinSyllable)
    .filter((s): s is ParsedSyllable => s !== null);
}

function stripPinyinBaseString(pinyinStr: string): string {
  return parsePinyinList(pinyinStr)
    .map((s) => s.base)
    .join('');
}

function formatToneHint(tones: MandarinTone[]): string {
  if (tones.length === 0) return '';
  return tones.map((t) => (t === 5 ? 'Neutral' : `T${t}`)).join('+');
}

/**
 * Deterministically grades learner dictation input (Hanzi, tone-marked pinyin,
 * numbered pinyin, or toneless pinyin) against a subtitle's segmented lexical tokens.
 */
export function gradeDictation(subtitle: Subtitle, rawInput: string): DictationGradeResult {
  const lexicalTokens = getSubtitleTokens(subtitle).filter(
    (t) => dictionaryEngine.getEntry(t).truthStatus !== 'NON_LEXICAL'
  );

  const normalizedInput = rawInput.trim();
  const inputHasHanzi = /[\u4e00-\u9fff]/.test(normalizedInput);
  const inputSyllables = parsePinyinList(normalizedInput);
  const inputCompactBase = inputSyllables.map((s) => s.base).join('');
  const inputNormalizedHanzi = normalizedInput.replace(/[\s，。！？、；：“”‘’,.!?;:'"-]/g, '');

  // Track cursor for sequential pinyin matching so repeated words grade fairly
  let sylCursor = 0;
  let hanziCursor = 0;

  const tokenGrades: DictationTokenGrade[] = [];
  let exactCount = 0;
  let toneMismatchCount = 0;
  let missingCount = 0;

  for (const token of lexicalTokens) {
    const entry = dictionaryEngine.getEntry(token).entry;
    const targetPinyin = entry?.pinyin || '';
    const targetSyllables = parsePinyinList(targetPinyin);
    const targetTones = parsePinyinTones(targetPinyin).map((s) => s.tone);
    const targetCompactBase = stripPinyinBaseString(targetPinyin);

    // 1) Hanzi match path
    if (inputHasHanzi) {
      const foundIdx = inputNormalizedHanzi.indexOf(token, hanziCursor);
      if (foundIdx !== -1) {
        hanziCursor = foundIdx + token.length;
        exactCount++;
        tokenGrades.push({
          token,
          targetPinyin,
          targetTones,
          status: 'exact',
          note: 'Matched'
        });
        continue;
      }
      // Fallback: check anywhere in input if order slightly differed
      if (inputNormalizedHanzi.includes(token)) {
        exactCount++;
        tokenGrades.push({
          token,
          targetPinyin,
          targetTones,
          status: 'exact',
          note: 'Matched'
        });
        continue;
      }
    }

    // 2) Pinyin syllable match path (supports numbered tones, diacritics, or toneless pinyin)
    if (targetSyllables.length > 0 && inputSyllables.length > 0) {
      let matchedStart = -1;
      for (let i = sylCursor; i <= inputSyllables.length - targetSyllables.length; i++) {
        let baseOk = true;
        for (let k = 0; k < targetSyllables.length; k++) {
          if (inputSyllables[i + k].base !== targetSyllables[k].base) {
            baseOk = false;
            break;
          }
        }
        if (baseOk) {
          matchedStart = i;
          break;
        }
      }

      // Also check glued toneless pinyin (e.g. "zaoshang" matching ["zao", "shang"])
      if (matchedStart === -1 && targetCompactBase && inputCompactBase.includes(targetCompactBase)) {
        // Check if user provided any tones at all
        const userSuppliedTones = inputSyllables.some((s) => s.tone !== null);
        if (!userSuppliedTones) {
          exactCount++;
          tokenGrades.push({
            token,
            targetPinyin,
            targetTones,
            status: 'exact',
            note: `Pinyin matched (${formatToneHint(targetTones)})`
          });
        } else {
          toneMismatchCount++;
          tokenGrades.push({
            token,
            targetPinyin,
            targetTones,
            status: 'tone-mismatch',
            note: `Check tone: ${formatToneHint(targetTones)}`
          });
        }
        continue;
      }

      if (matchedStart !== -1) {
        sylCursor = matchedStart + targetSyllables.length;
        const slice = inputSyllables.slice(matchedStart, matchedStart + targetSyllables.length);
        const userSpecifiedAnyTone = slice.some((s) => s.tone !== null);

        if (!userSpecifiedAnyTone) {
          // Toneless pinyin counts as exact match, with friendly tone reminder
          exactCount++;
          tokenGrades.push({
            token,
            targetPinyin,
            targetTones,
            status: 'exact',
            note: formatToneHint(targetTones) || 'Matched'
          });
          continue;
        }

        let allTonesMatch = true;
        for (let k = 0; k < targetSyllables.length; k++) {
          const expected = targetTones[k] ?? 5;
          const given = slice[k].tone;
          if (given !== null && given !== expected) {
            // Allow neutral tone (5) flexibility when target is neutral
            if (!(expected === 5 && given === 5)) {
              allTonesMatch = false;
              break;
            }
          }
        }

        if (allTonesMatch) {
          exactCount++;
          tokenGrades.push({
            token,
            targetPinyin,
            targetTones,
            status: 'exact',
            note: `Exact ${formatToneHint(targetTones)}`
          });
        } else {
          toneMismatchCount++;
          tokenGrades.push({
            token,
            targetPinyin,
            targetTones,
            status: 'tone-mismatch',
            note: `Target: ${formatToneHint(targetTones)}`
          });
        }
        continue;
      }
    }

    missingCount++;
    tokenGrades.push({
      token,
      targetPinyin,
      targetTones,
      status: 'missing',
      note: 'Missing'
    });
  }

  const total = Math.max(1, tokenGrades.length);
  const rawScore = (exactCount * 1 + toneMismatchCount * 0.65) / total;
  const accuracyPercent = Math.round(rawScore * 100);
  const isComplete = lexicalTokens.length > 0 && missingCount === 0 && toneMismatchCount === 0;

  let summary = 'Type what you hear in Hanzi or Pinyin (e.g. "zao3 shang4" or "zaoshang").';
  if (normalizedInput) {
    if (isComplete) {
      summary = 'Perfect listening recall — every word matched.';
    } else if (missingCount === 0 && toneMismatchCount > 0) {
      summary = `All words heard! Check ${toneMismatchCount} tone ${toneMismatchCount === 1 ? 'mark' : 'marks'} highlighted below.`;
    } else {
      summary = `${exactCount} of ${lexicalTokens.length} words matched (${accuracyPercent}%). Use Hint or Slow Audio to catch the rest.`;
    }
  }

  return {
    tokenGrades,
    accuracyPercent,
    exactCount,
    toneMismatchCount,
    missingCount,
    isComplete,
    summary
  };
}

// ============================================================================
// Tone-Pair Minimal Ear Trainer Queue Builder
// ============================================================================

const FALLBACK_TONE_PAIRS: Array<{ token: string; pinyin: string; meaning: string }> = [
  { token: '咖啡', pinyin: 'kā fēi', meaning: 'coffee' },
  { token: '天气', pinyin: 'tiān qì', meaning: 'weather' },
  { token: '方便', pinyin: 'fāng biàn', meaning: 'convenient' },
  { token: '准备', pinyin: 'zhǔn bèi', meaning: 'to prepare' },
  { token: '地铁', pinyin: 'dì tiě', meaning: 'subway' },
  { token: '公园', pinyin: 'gōng yuán', meaning: 'park' },
  { token: '锻炼', pinyin: 'duàn liàn', meaning: 'to exercise' },
  { token: '热情', pinyin: 'rè qíng', meaning: 'warm / enthusiastic' },
  { token: '周末', pinyin: 'zhōu mò', meaning: 'weekend' },
  { token: '风景', pinyin: 'fēng jǐng', meaning: 'scenery' },
  { token: '出发', pinyin: 'chū fā', meaning: 'to set out' },
  { token: '问题', pinyin: 'wèn tí', meaning: 'question / problem' }
];

const ALL_CORE_TONES: MandarinTone[] = [1, 2, 3, 4];

function buildTonePairOptions(target: [MandarinTone, MandarinTone], seed: number) {
  const candidates: Array<[MandarinTone, MandarinTone]> = [target];

  // Build confusing minimal pairs first (same first tone or same second tone)
  const pool: Array<[MandarinTone, MandarinTone]> = [];
  for (const t1 of ALL_CORE_TONES) {
    for (const t2 of ALL_CORE_TONES) {
      if (t1 === target[0] && t2 === target[1]) continue;
      if (t1 === target[0] || t2 === target[1]) {
        pool.push([t1, t2]);
      }
    }
  }

  for (let i = 0; i < pool.length && candidates.length < 4; i++) {
    const pick = pool[(seed + i * 5) % pool.length];
    const key = `${pick[0]}-${pick[1]}`;
    if (!candidates.some((c) => `${c[0]}-${c[1]}` === key)) {
      candidates.push(pick);
    }
  }

  return candidates
    .map((pair) => ({
      key: `${pair[0]}-${pair[1]}`,
      label: `Tone ${pair[0]} + Tone ${pair[1]}`,
      tones: pair
    }))
    .sort((a, b) => {
      const ha = (a.key.charCodeAt(0) * 17 + a.key.charCodeAt(2) * 31 + seed) % 29;
      const hb = (b.key.charCodeAt(0) * 17 + b.key.charCodeAt(2) * 31 + seed) % 29;
      return ha - hb;
    });
}

export function buildTonePairDrillQueue(subtitles: Subtitle[]): TonePairItem[] {
  const seen = new Set<string>();
  const items: TonePairItem[] = [];

  const tryPush = (token: string, pinyin: string, meaning: string) => {
    if (seen.has(token) || token.length !== 2) return;
    const tones = parsePinyinTones(pinyin).map((s) => s.tone);
    if (tones.length !== 2) return;
    if (tones[0] === 5 || tones[1] === 5) return; // Focus on core 1–4 minimal tone pairs
    seen.add(token);
    const pair: [MandarinTone, MandarinTone] = [tones[0], tones[1]];
    const seed = token.charCodeAt(0) + token.charCodeAt(1);
    items.push({
      token,
      pinyin,
      meaning: meaning.split(/[;|]/)[0].trim(),
      tones: pair,
      pairKey: `${pair[0]}-${pair[1]}`,
      options: buildTonePairOptions(pair, seed)
    });
  };

  // Prioritize real 2-syllable words from the active lesson
  for (let i = 0; i < Math.min(subtitles.length, 120); i++) {
    const tokens = getSubtitleTokens(subtitles[i]);
    for (const token of tokens) {
      if (token.length !== 2) continue;
      const res = dictionaryEngine.getEntry(token);
      if (res.entry?.pinyin && res.entry.meaning) {
        tryPush(token, res.entry.pinyin, res.entry.meaning);
      }
      if (items.length >= 16) break;
    }
    if (items.length >= 16) break;
  }

  // Pad with curated HSK minimal pairs if lesson is tiny
  for (const fb of FALLBACK_TONE_PAIRS) {
    if (items.length >= 10) break;
    tryPush(fb.token, fb.pinyin, fb.meaning);
  }

  return items;
}
