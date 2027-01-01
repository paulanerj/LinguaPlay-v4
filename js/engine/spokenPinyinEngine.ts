/**
 * PURPOSE: Spoken Mandarin Pinyin Priority Ranker & Deterministic Tone-Sandhi Engine (Phase 67).
 * WHY THIS EXISTS: CC-CEDICT lists rare/literary or surname readings first for many high-frequency
 *                  Mandarin characters (e.g., 说 -> shuì before shuō, 还 -> Huán before hái).
 *                  This pure zero-DOM engine keeps cold-boot footprint minimal (~2 kB) while
 *                  ranking everyday spoken readings first and computing deterministic tone-sandhi
 *                  shifts (3+3 -> 2+3, 不 bù -> bú, 一 yī -> yí/yì) for words and full lines.
 */

import { extractHanziChars } from './sharedUtils.ts';

export interface SpokenReadingRule {
  pinyin: string;
  meaningMatcher?: RegExp;
  alternates?: string[];
}

export interface ToneSandhiResult {
  hasSandhi: boolean;
  spokenPinyin: string;
  ruleLabel?: string;
  ruleDetail?: string;
}

// Compact packed table: "char|spokenPinyin|meaningRegex|alt1;alt2"
const PACKED_SPOKEN_RULES = `说|shuō|speak|talk|say|shuì (persuade)
还|hái|still|yet|also|huán (return)
长|cháng|long|length|zhǎng (grow)
了|le|completed|particle|liǎo (finish)
得|de|structural|linking|dé (get);děi (must)
着|zhe|aspect|ongoing|zháo (touch);zhuó (wear)
行|xíng|walk|all right|OK|háng (row)
重|zhòng|heavy|serious|chóng (repeat)
都|dōu|all|both|dū (capital)
发|fā|send|issue|develop|fà (hair)
会|huì|can|know|meeting|kuài (accounts)
看|kàn|see|look|read|kān (guard)
为|wèi|because|for|wéi (act as)
和|hé|and|together|huò (mix)
给|gěi|give|for|allow|jǐ (supply)
没|méi|have not|not|mò (sink)
要|yào|want|need|will|yāo (demand)
干|gàn|work|do|manage|gān (dry)
把|bǎ|hold|grasp|bà (handle)
乐|lè|happy|cheerful|yuè (music)
觉|jué|feel|aware|jiào (sleep)
只|zhǐ|only|merely|just|zhī (classifier)
好|hǎo|good|well|hào (fond of)
少|shǎo|few|less|shào (young)
地|de|-ly|adverbial|dì (earth)
的|de|possessive|particle|dí (really)
个|gè|individual|classifier|
过|guò|cross|pass|
谁|shéi|who|shuí (formal)
哪|nǎ|which|how|něi (coll.)
那|nà|that|those|nèi (coll.)
这|zhè|this|these|zhèi (coll.)
什|shén|what|
漂|piào|pretty|beautiful|piāo (float)
难|nán|difficult|hard|nàn (disaster)`;

let ruleMapCache: Map<string, SpokenReadingRule> | null = null;

function getRuleMap(): Map<string, SpokenReadingRule> {
  if (ruleMapCache) return ruleMapCache;
  const map = new Map<string, SpokenReadingRule>();
  for (const row of PACKED_SPOKEN_RULES.split('\n')) {
    const parts = row.split('|');
    const hanzi = parts[0];
    const pinyin = parts[1];
    const altRaw = parts[parts.length - 1] || '';
    const matcherParts = parts.slice(2, parts.length - 1).filter(Boolean);
    const alternates = altRaw
      ? altRaw.split(';').map((s) => s.trim()).filter(Boolean)
      : undefined;
    map.set(hanzi, {
      pinyin,
      meaningMatcher:
        matcherParts.length > 0 ? new RegExp(`\\b(${matcherParts.join('|')})\\b`, 'i') : undefined,
      alternates
    });
  }
  ruleMapCache = map;
  return map;
}

export function resolveSpokenPinyin(token: string | undefined, rawPinyin: string): string {
  const trimmed = (rawPinyin || '').trim();
  if (!token) return trimmed;
  const rule = getRuleMap().get(token.trim());
  return rule ? rule.pinyin : trimmed;
}

export function getAlternateSpokenReadings(token: string | undefined): string[] {
  if (!token) return [];
  const rule = getRuleMap().get(token.trim());
  return rule?.alternates ? [...rule.alternates] : [];
}

export function prioritizeSpokenMeaningBlocks(token: string | undefined, rawMeaning: string): string {
  if (!token || !rawMeaning || !rawMeaning.includes('|')) return rawMeaning;
  const rule = getRuleMap().get(token.trim());
  if (!rule?.meaningMatcher) return rawMeaning;

  const blocks = rawMeaning.split('|').map((b) => b.trim()).filter(Boolean);
  if (blocks.length < 2) return rawMeaning;

  const preferred: string[] = [];
  const secondary: string[] = [];
  for (const block of blocks) {
    if (rule.meaningMatcher.test(block)) preferred.push(block);
    else secondary.push(block);
  }
  return preferred.length > 0 ? [...preferred, ...secondary].join(' | ') : rawMeaning;
}

const THIRD_TONE_RE = /[ǎěǐǒǔǚ]/;
const FOURTH_TONE_RE = /[àèìòùǜ]/;
const NON_FOURTH_TONED_RE = /[āēīōūǖáéíóúǘǎěǐǒǔǚ]/;
const CLAUSE_BREAK_RE = /[，,。！？!?;；：:、—–\-\n]/;
const T3_TO_T2: Record<string, string> = { ǎ: 'á', ě: 'é', ǐ: 'í', ǒ: 'ó', ǔ: 'ú', ǚ: 'ǘ' };

function isOrdinalOrCountingYi(chars: string[], idx: number): boolean {
  return (
    /^[第初十二三四五六七八九百千万零]$/.test(chars[idx - 1] || '') ||
    /^[二三四五六七八九十零百千万]$/.test(chars[idx + 1] || '')
  );
}

/**
 * Deterministic spoken Mandarin tone-sandhi calculator for words, compounds, or full sentences.
 */
export function computeToneSandhi(hanzi: string, pinyin: string): ToneSandhiResult {
  const cleanPinyin = (pinyin || '').trim().replace(/\s+/g, ' ');
  if (!hanzi || !cleanPinyin) return { hasSandhi: false, spokenPinyin: cleanPinyin };

  const updated = cleanPinyin.split(/\s+/).filter(Boolean);
  if (updated.length < 2) return { hasSandhi: false, spokenPinyin: cleanPinyin };

  const chars: string[] = [];
  const breakBefore = new Set<number>();
  let pendingBreak = false;
  for (const ch of hanzi) {
    if (CLAUSE_BREAK_RE.test(ch)) pendingBreak = true;
    else if (/[\u3400-\u9fff\uf900-\ufaff]/.test(ch)) {
      if (pendingBreak && chars.length > 0) breakBefore.add(chars.length);
      pendingBreak = false;
      chars.push(ch);
    }
  }

  const eff = chars.length > 0 ? chars : extractHanziChars(hanzi);
  const rules = new Set<string>();
  let changed = false;
  const len = Math.min(eff.length, updated.length);

  for (let i = 0; i < len - 1; i++) {
    if (breakBefore.has(i + 1)) continue;
    const next = updated[i + 1];
    if (eff[i] === '不' && /^bù$/i.test(updated[i]) && FOURTH_TONE_RE.test(next)) {
      updated[i] = 'bú';
      changed = true;
      rules.add('不 sandhi');
    } else if (eff[i] === '一' && /^yī$/i.test(updated[i]) && !isOrdinalOrCountingYi(eff, i)) {
      if (FOURTH_TONE_RE.test(next)) {
        updated[i] = 'yí';
        changed = true;
        rules.add('一 sandhi');
      } else if (NON_FOURTH_TONED_RE.test(next)) {
        updated[i] = 'yì';
        changed = true;
        rules.add('一 sandhi');
      }
    }
  }

  let runStart = -1;
  const flushRun = (end: number) => {
    if (runStart === -1) return;
    if (end - runStart >= 2) {
      for (let k = runStart; k < end - 1; k++) {
        const raised = updated[k].replace(THIRD_TONE_RE, (m) => T3_TO_T2[m] || m);
        if (raised !== updated[k]) {
          updated[k] = raised;
          changed = true;
        }
      }
      rules.add('3rd-tone sandhi');
    }
    runStart = -1;
  };

  for (let i = 0; i <= updated.length; i++) {
    if (i === updated.length || breakBefore.has(i)) flushRun(i);
    if (i === updated.length) break;
    if (THIRD_TONE_RE.test(updated[i])) {
      if (runStart === -1) runStart = i;
    } else flushRun(i);
  }

  const spokenPinyin = updated.join(' ');
  if (!changed || spokenPinyin === cleanPinyin) return { hasSandhi: false, spokenPinyin: cleanPinyin };

  const ruleLabel = Array.from(rules).join(' · ');
  return { hasSandhi: true, spokenPinyin, ruleLabel, ruleDetail: `${ruleLabel}: spoken as ${spokenPinyin}` };
}
