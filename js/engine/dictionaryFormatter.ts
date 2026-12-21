/**
 * PURPOSE: Pleco-Grade CC-CEDICT Definition Cleaner, Classifier Parser & Frequency Ranker (Phase 24).
 * WHY THIS EXISTS: Raw CC-CEDICT glosses often lead with "surname Tie | old variant of ... | CL:把[ba3]"
 *                  and capitalized surname pinyin. This engine promotes everyday meanings first,
 *                  extracts measure words cleanly, normalizes pinyin case, and provides crisp POS/frequency labels.
 */

import { DictEntry } from '../dictionaryEngine.ts';

export interface FormattedDictEntry {
  displayPinyin: string;
  primaryMeanings: string[];
  extraMeanings: string[];
  classifiers: string[];
  notes: string[];
  posLabel: string;
  frequencyTier: string;
  /** Short 1–2 meaning summary for tooltips, quick strip, and mobile popovers */
  primarySummary: string;
}

const LOW_PRIORITY_PATTERNS: RegExp[] = [
  /^surname\b/i,
  /^(old |archaic |ancient |japanese |taiwan |erhua |literary )?variant of\b/i,
  /^abbr\.\s/i,
  /^abbreviation (of|for)\b/i,
  /^see\s+[\u4e00-\u9fff]/i,
  /^also pr\./i,
  /^taiwan pr\./i,
  /^used in\b/i,
  /^bound form\b/i,
  /^old name (of|for)\b/i,
  /^same as\b/i
];

const TONE_MAP: Record<string, [string, string, string, string, string]> = {
  a: ['a', 'ā', 'á', 'ǎ', 'à'],
  e: ['e', 'ē', 'é', 'ě', 'è'],
  i: ['i', 'ī', 'í', 'ǐ', 'ì'],
  o: ['o', 'ō', 'ó', 'ǒ', 'ò'],
  u: ['u', 'ū', 'ú', 'ǔ', 'ù'],
  ü: ['ü', 'ǖ', 'ǘ', 'ǚ', 'ǜ']
};

function numberedSyllableToMarked(syl: string): string {
  const clean = syl.trim().replace(/u:/gi, 'ü').replace(/v/g, 'ü');
  const match = clean.match(/^([a-zA-ZüÜ]+)([1-5])$/);
  if (!match) return clean;
  const base = match[1];
  const tone = Number(match[2]);
  if (tone === 5) return base;

  const lower = base.toLowerCase();
  let targetIdx = -1;
  if (lower.includes('a')) targetIdx = lower.indexOf('a');
  else if (lower.includes('e')) targetIdx = lower.indexOf('e');
  else if (lower.includes('ou')) targetIdx = lower.indexOf('o');
  else {
    for (let i = lower.length - 1; i >= 0; i--) {
      if ('aeiouü'.includes(lower[i])) {
        targetIdx = i;
        break;
      }
    }
  }
  if (targetIdx < 0) return base;
  const ch = lower[targetIdx];
  const marked = TONE_MAP[ch]?.[tone] || ch;
  return base.slice(0, targetIdx) + marked + base.slice(targetIdx + 1);
}

function parseClassifierSegment(segment: string): string[] {
  const body = segment.replace(/^CL:\s*/i, '').trim();
  if (!body) return [];

  return body
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => {
      // Examples: "個|个[ge4]" or "把[ba3]" or "條|条[tiao2]"
      const m = item.match(/^(?:([^|\[]+)\|)?([^\[]+)(?:\[([^\]]+)\])?$/);
      if (!m) return item;
      const hanzi = (m[2] || m[1] || '').trim();
      const rawPy = (m[3] || '').trim();
      if (!rawPy) return hanzi;
      const markedPy = rawPy
        .split(/\s+/)
        .map(numberedSyllableToMarked)
        .join(' ');
      return `${hanzi} (${markedPy})`;
    })
    .slice(0, 4);
}

function cleanGlossText(raw: string): string {
  // Replace inline CC-CEDICT traditional|simplified[pinyin] brackets cleanly
  return raw
    .replace(/([\u4e00-\u9fff]+)\|([\u4e00-\u9fff]+)\[([^\]]+)\]/g, (_m, _trad, simp, py) => {
      const marked = String(py)
        .split(/\s+/)
        .map(numberedSyllableToMarked)
        .join(' ');
      return `${simp} (${marked})`;
    })
    .replace(/\[([a-zA-ZüÜ0-9\s:]+)\]/g, (_m, py) => {
      if (!/[1-5]/.test(py)) return `[${py}]`;
      const marked = String(py)
        .split(/\s+/)
        .map(numberedSyllableToMarked)
        .join(' ');
      return `(${marked})`;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function isLowPriorityGloss(gloss: string): boolean {
  return LOW_PRIORITY_PATTERNS.some((re) => re.test(gloss));
}

function inferPosLabel(entry: DictEntry | null, primaryMeanings: string[], classifiers: string[]): string {
  const rawPos = (entry?.pos || '').trim().toLowerCase();
  const posMap: Record<string, string> = {
    verb: 'Verb',
    v: 'Verb',
    noun: 'Noun',
    n: 'Noun',
    adj: 'Adjective',
    adjective: 'Adjective',
    adv: 'Adverb',
    adverb: 'Adverb',
    pron: 'Pronoun',
    pronoun: 'Pronoun',
    conj: 'Conjunction',
    conjunction: 'Conjunction',
    prep: 'Preposition',
    preposition: 'Preposition',
    part: 'Particle',
    particle: 'Particle',
    mw: 'Measure Word',
    classifier: 'Measure Word',
    num: 'Number',
    interj: 'Interjection',
    phrase: 'Phrase',
    idiom: 'Idiom'
  };

  if (rawPos && rawPos !== 'unknown' && posMap[rawPos]) {
    return posMap[rawPos];
  }

  const first = (primaryMeanings[0] || '').toLowerCase();
  if (classifiers.length > 0) return 'Noun';
  if (first.startsWith('to ')) return 'Verb';
  if (first.includes('classifier for') || first.includes('measure word')) return 'Measure Word';
  if (first.includes('particle')) return 'Particle';
  return '';
}

function inferFrequencyTier(entry: DictEntry | null, token?: string): string {
  if (!entry) return '';
  if (entry.hsk === 1) return 'Core Top 500';
  if (entry.hsk === 2) return 'Essential 1k';
  if (entry.hsk === 3) return 'Common 2k';
  if (entry.hsk === 4) return 'Intermediate';
  if (entry.hsk === 5) return 'Upper-Int.';
  if (entry.hsk && entry.hsk >= 6) return 'Advanced';

  if (entry.frequencyBand === 'common') return 'Common';
  if (entry.frequencyBand === 'mid') return 'Everyday';
  if (token && token.length === 1) return 'Common Hanzi';
  return '';
}

export function getDisplayPinyin(entry: DictEntry | null, token?: string): string {
  if (!entry?.pinyin) return '';
  const py = entry.pinyin.trim();
  if (/^[A-ZĀÁǍÀĒÉĚÈŌÓǑÒ]/.test(py) && /^surname\b/i.test(entry.meaning || '')) {
    const formatted = formatDictEntry(entry, token);
    return formatted.displayPinyin;
  }
  return py;
}

/**
 * Formats a raw CC-CEDICT dictionary entry into a clean Pleco-grade structure.
 */
export function formatDictEntry(entry: DictEntry | null, token?: string): FormattedDictEntry {
  if (!entry) {
    return {
      displayPinyin: '',
      primaryMeanings: [],
      extraMeanings: [],
      classifiers: [],
      notes: [],
      posLabel: '',
      frequencyTier: '',
      primarySummary: 'No direct dictionary entry'
    };
  }

  const rawSegments = (entry.meaning || '')
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const everyday: string[] = [];
  const notes: string[] = [];
  const classifiers: string[] = [];
  const seen = new Set<string>();
  let hadSurnameLead = false;

  rawSegments.forEach((seg, idx) => {
    if (/^CL:/i.test(seg)) {
      classifiers.push(...parseClassifierSegment(seg));
      return;
    }

    const cleaned = cleanGlossText(seg);
    if (!cleaned) return;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    if (idx === 0 && /^surname\b/i.test(cleaned)) {
      hadSurnameLead = true;
    }

    if (isLowPriorityGloss(cleaned)) {
      notes.push(cleaned);
    } else {
      everyday.push(cleaned);
    }
  });

  // Only show surname/variant as primary if NO everyday meanings exist
  const hasEveryday = everyday.length > 0;
  const primaryPool = hasEveryday ? everyday : notes;
  const finalNotes = hasEveryday ? notes : [];

  const primaryMeanings = primaryPool.slice(0, 3);
  const extraMeanings = primaryPool.slice(3, 10);

  // Normalize capitalized surname pinyin (e.g. "Tiě" -> "tiě") when everyday meaning is promoted
  let displayPinyin = (entry.pinyin || '').trim();
  if (hasEveryday && hadSurnameLead && /^[A-ZĀÁǍÀĒÉĚÈŌÓǑÒ]/.test(displayPinyin)) {
    displayPinyin = displayPinyin.charAt(0).toLowerCase() + displayPinyin.slice(1);
  }

  const primarySummary =
    primaryMeanings.slice(0, 2).join('; ') || 'No direct dictionary entry';

  return {
    displayPinyin,
    primaryMeanings,
    extraMeanings,
    classifiers: Array.from(new Set(classifiers)).slice(0, 4),
    notes: finalNotes.slice(0, 3),
    posLabel: inferPosLabel(entry, primaryMeanings, classifiers),
    frequencyTier: inferFrequencyTier(entry, token),
    primarySummary
  };
}
