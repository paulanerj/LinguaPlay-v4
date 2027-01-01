/**
 * PURPOSE: Pleco-Grade CC-CEDICT Definition Cleaner, Classifier Parser & Frequency Ranker (Phase 24).
 * WHY THIS EXISTS: Raw CC-CEDICT glosses often lead with "surname Tie | old variant of ... | CL:把[ba3]"
 *                  and capitalized surname pinyin. This engine promotes everyday meanings first,
 *                  extracts measure words cleanly, normalizes pinyin case, and provides crisp POS/frequency labels.
 */

import { DictEntry } from '../dictionaryEngine.ts';
import {
  getAlternateSpokenReadings,
  prioritizeSpokenMeaningBlocks,
  resolveSpokenPinyin
} from './spokenPinyinEngine.ts';

export interface FormattedDictEntry {
  displayPinyin: string;
  alternateReadings: string[];
  primaryMeanings: string[];
  extraMeanings: string[];
  classifiers: string[];
  notes: string[];
  registerTags: string[];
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

const REGISTER_TAG_MATCHERS: Array<{ pattern: RegExp; tag: string }> = [
  { pattern: /^(literary|classical|archaic literary)$/i, tag: 'Literary' },
  { pattern: /\bconjunction\b/i, tag: 'Conjunction' },
  { pattern: /^(coll\.|colloquial|informal|spoken)$/i, tag: 'Colloquial' },
  { pattern: /^(formal|written|elevated)$/i, tag: 'Formal' },
  { pattern: /^(fig\.|figurative|figuratively)$/i, tag: 'Figurative' },
  { pattern: /^(archaic|old|ancient)$/i, tag: 'Archaic' },
  { pattern: /^(dialect|regional|cantonese|taiwan|tw)$/i, tag: 'Regional' },
  { pattern: /^(idiom|proverb|saying)$/i, tag: 'Idiom' },
  { pattern: /^(slang|internet slang)$/i, tag: 'Slang' },
  { pattern: /^(humble|modest)$/i, tag: 'Humble' },
  { pattern: /^(polite|honorific|respectful)$/i, tag: 'Polite' },
  { pattern: /^(derog\.|derogatory|pejorative)$/i, tag: 'Derogatory' },
  { pattern: /\b(modal\s+)?particle\b/i, tag: 'Particle' },
  { pattern: /\bpreposition\b/i, tag: 'Preposition' },
  { pattern: /\badverb\b/i, tag: 'Adverb' },
  { pattern: /^(interj\.|interjection|onom\.|onomatopoeia)$/i, tag: 'Interjection' },
  { pattern: /^(math\.|mathematics)$/i, tag: 'Math' },
  { pattern: /^(med\.|medicine|medical)$/i, tag: 'Medical' },
  { pattern: /^(law|legal)$/i, tag: 'Law' },
  { pattern: /^(music|musical)$/i, tag: 'Music' },
  { pattern: /^(computing|computer|it)$/i, tag: 'Computing' },
  { pattern: /^(econ\.|economics|finance)$/i, tag: 'Finance' }
];

const VERBOSE_LEXICOGRAPHER_RE =
  /^(used\s+(before|after|in|for|to|with|as)\b|conjunction\b|particle\b|preposition\b|adverb\b|indicating\b|expressing\b|referring\b|often\s+used\b|preceded\s+by\b|followed\s+by\b|usually\s+used\b|lit\.\s|figuratively\b|in\s+classical\b|grammar\b)/i;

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

function stripLeadingParentheticals(gloss: string): {
  cleaned: string;
  tags: string[];
  extractedNotes: string[];
} {
  let rest = gloss.trim();
  const tags: string[] = [];
  const extractedNotes: string[] = [];

  for (let i = 0; i < 4; i++) {
    const match = rest.match(/^\(([^()]{1,160})\)\s*(.+)$/);
    if (!match) break;

    const paren = match[1].trim();
    const tail = match[2].trim();
    if (!tail) break;

    let matchedTag: string | null = null;
    for (const rule of REGISTER_TAG_MATCHERS) {
      if (rule.pattern.test(paren)) {
        matchedTag = rule.tag;
        break;
      }
    }

    const isVerboseNote = VERBOSE_LEXICOGRAPHER_RE.test(paren) || paren.length >= 24;

    if (!matchedTag && !isVerboseNote) {
      // Short meaningful disambiguator like "(of a person)" — keep in gloss if concise (< 16 chars)
      // unless it's clearly a grammatical usage note
      if (paren.length < 18 && !/\b(used|clause|verb|noun|sentence|phrase|before|after)\b/i.test(paren)) {
        break;
      }
    }

    if (matchedTag && !tags.includes(matchedTag)) {
      tags.push(matchedTag);
    }

    if (isVerboseNote) {
      const normalizedNote = paren.charAt(0).toUpperCase() + paren.slice(1);
      if (!extractedNotes.includes(normalizedNote)) {
        extractedNotes.push(normalizedNote);
      }
    }

    rest = tail;
  }

  return { cleaned: rest.trim(), tags, extractedNotes };
}

function isLowPriorityGloss(gloss: string): boolean {
  return LOW_PRIORITY_PATTERNS.some((re) => re.test(gloss));
}

function inferPosLabel(
  entry: DictEntry | null,
  primaryMeanings: string[],
  classifiers: string[],
  registerTags: string[]
): string {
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

  const posFromTag = registerTags.find((t) =>
    ['Conjunction', 'Particle', 'Preposition', 'Adverb', 'Interjection', 'Idiom'].includes(t)
  );
  if (posFromTag) return posFromTag;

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
  const py = resolveSpokenPinyin(token, entry.pinyin);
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
      alternateReadings: [],
      primaryMeanings: [],
      extraMeanings: [],
      classifiers: [],
      notes: [],
      registerTags: [],
      posLabel: '',
      frequencyTier: '',
      primarySummary: 'No direct dictionary entry'
    };
  }

  const prioritizedMeaning = prioritizeSpokenMeaningBlocks(token, entry.meaning || '');
  const rawSegments = prioritizedMeaning
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const everyday: string[] = [];
  const notes: string[] = [];
  const classifiers: string[] = [];
  const registerTags: string[] = [];
  const seen = new Set<string>();
  let hadSurnameLead = false;

  rawSegments.forEach((seg, idx) => {
    if (/^CL:/i.test(seg)) {
      classifiers.push(...parseClassifierSegment(seg));
      return;
    }

    const cleanedRaw = cleanGlossText(seg);
    if (!cleanedRaw) return;

    const stripped = stripLeadingParentheticals(cleanedRaw);
    const cleaned = stripped.cleaned || cleanedRaw;

    stripped.tags.forEach((tag) => {
      if (!registerTags.includes(tag)) registerTags.push(tag);
    });
    stripped.extractedNotes.forEach((note) => {
      if (!notes.includes(note)) notes.push(note);
    });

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

  // Promote everyday spoken Mandarin reading first, then normalize capitalized surname pinyin
  let displayPinyin = resolveSpokenPinyin(token, entry.pinyin || '');
  if (hasEveryday && hadSurnameLead && /^[A-ZĀÁǍÀĒÉĚÈŌÓǑÒ]/.test(displayPinyin)) {
    displayPinyin = displayPinyin.charAt(0).toLowerCase() + displayPinyin.slice(1);
  }
  const alternateReadings = getAlternateSpokenReadings(token);

  const primarySummary =
    primaryMeanings.slice(0, 2).join('; ') || 'No direct dictionary entry';

  const posLabel = inferPosLabel(entry, primaryMeanings, classifiers, registerTags);
  // Keep registerTags concise and avoid duplicating posLabel when displayed side-by-side
  const conciseRegisterTags = registerTags.slice(0, 3);

  return {
    displayPinyin,
    alternateReadings,
    primaryMeanings,
    extraMeanings,
    classifiers: Array.from(new Set(classifiers)).slice(0, 4),
    notes: finalNotes.slice(0, 3),
    registerTags: conciseRegisterTags,
    posLabel,
    frequencyTier: inferFrequencyTier(entry, token),
    primarySummary
  };
}
