/**
 * PURPOSE: Phase 61 — Pure Mandarin Reading Tokenizer, Sentence Splitter & i+1 Study Fit Engine (Zero DOM).
 * WHY THIS EXISTS: Splits Mandarin paragraphs into sentences, segments each sentence using
 *                  LinguaPlay's existing lexicon/trie without modifying any RC-1 frozen files,
 *                  computes live i+1 highlights and Ruby Pinyin eligibility, and delegates
 *                  document-level Study Fit analysis to studyFitAnalyzer.ts.
 */

import type { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { tokenTrie } from '../tokenTrie.ts';
import { formatDictEntry } from './dictionaryFormatter.ts';
import { resolveTokenHskLevel } from './hskBands.ts';
import { extractHanziChars, HANZI_RE } from './sharedUtils.ts';
import {
  analyzeStudyFit,
  type StudyFitDependencies,
  type StudyFitReport
} from './studyFitAnalyzer.ts';
import { wordStatusStore, type WordStatus } from './wordStatusStore.ts';
import type { ReadingChapter, ReadingStats } from './readingTypes.ts';

export interface ReadingToken {
  text: string;
  isHanzi: boolean;
  isLexical: boolean;
  pinyin: string;
  meaning: string;
  hsk?: number;
  status: WordStatus;
  isKnown: boolean;
  isUnknown: boolean;
}

export interface ReadingSentence {
  index: number;
  text: string;
  tokens: ReadingToken[];
  unknownUniqueWords: string[];
  isIPlusOne: boolean;
}

export interface ReadingParagraphAnalysis {
  paragraphIndex: number;
  rawText: string;
  sentences: ReadingSentence[];
}

export interface ReadingTokenizerDeps {
  segment?: (text: string) => string[];
  getWordStatus?: (token: string) => WordStatus;
  hasUserProgress?: () => boolean;
  lookupEntry?: (token: string) => {
    truthStatus: string;
    pinyin: string;
    meaning: string;
    hsk?: number;
  };
}

function defaultSegment(text: string): string[] {
  const segmented = tokenTrie.segment(text);
  if (segmented && segmented.length > 0) return segmented;
  return Array.from(text);
}

function defaultLookupEntry(token: string): {
  truthStatus: string;
  pinyin: string;
  meaning: string;
  hsk?: number;
} {
  const res = dictionaryEngine.getEntry(token);
  const formatted = res.entry ? formatDictEntry(res.entry, token) : null;
  const hsk = res.entry?.hsk ?? resolveTokenHskLevel(token);
  return {
    truthStatus: res.truthStatus,
    pinyin: formatted?.displayPinyin || res.entry?.pinyin || '',
    meaning: formatted?.primarySummary || res.entry?.meaning || '',
    hsk
  };
}

/**
 * Splits a Mandarin paragraph into natural sentences while preserving sentence-ending
 * punctuation and closing quotation marks.
 */
export function splitParagraphIntoSentences(paragraph: string): string[] {
  const cleaned = String(paragraph || '').replace(/\r\n/g, '\n').trim();
  if (!cleaned) return [];

  const sentences: string[] = [];
  let buf = '';
  const chars = Array.from(cleaned);
  const endPunct = new Set(['。', '！', '？', '!', '?', '；', ';', '…']);
  const closingQuotes = new Set(['”', '’', '」', '』', '》', '）', ')', '"', "'"]);

  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    buf += ch;

    if (endPunct.has(ch)) {
      // Absorb consecutive end punctuation (e.g. "……", "?!") and closing quotes
      while (i + 1 < chars.length && (endPunct.has(chars[i + 1]) || closingQuotes.has(chars[i + 1]))) {
        i += 1;
        buf += chars[i];
      }
      const trimmed = buf.trim();
      if (trimmed) sentences.push(trimmed);
      buf = '';
    }
  }

  const tail = buf.trim();
  if (tail) sentences.push(tail);
  return sentences;
}

/**
 * Tokenizes a single sentence and computes its live i+1 state (exactly 1 unique unknown lexical word).
 */
export function tokenizeReadingSentence(
  sentenceText: string,
  index: number,
  deps: ReadingTokenizerDeps = {}
): ReadingSentence {
  const segmentFn = deps.segment || defaultSegment;
  const statusFn = deps.getWordStatus || ((t: string) => wordStatusStore.getStatus(t));
  const lookupFn = deps.lookupEntry || defaultLookupEntry;

  const rawTokens = segmentFn(sentenceText);
  const tokens: ReadingToken[] = [];
  const unknownSet = new Set<string>();

  for (let i = 0; i < rawTokens.length; i++) {
    const text = rawTokens[i];
    if (!text) continue;
    const isHanzi = HANZI_RE.test(text);
    if (!isHanzi) {
      tokens.push({
        text,
        isHanzi: false,
        isLexical: false,
        pinyin: '',
        meaning: '',
        status: 4,
        isKnown: true,
        isUnknown: false
      });
      continue;
    }

    const info = lookupFn(text);
    const isLexical = info.truthStatus !== 'NON_LEXICAL';
    const status = isLexical ? statusFn(text) : 4;
    const isKnown = !isLexical || status === 3 || status === 4;
    const isUnknown = isLexical && !isKnown;

    if (isUnknown) {
      unknownSet.add(text);
    }

    tokens.push({
      text,
      isHanzi: true,
      isLexical,
      pinyin: info.pinyin,
      meaning: info.meaning,
      hsk: info.hsk,
      status,
      isKnown,
      isUnknown
    });
  }

  const unknownUniqueWords = Array.from(unknownSet);
  return {
    index,
    text: sentenceText,
    tokens,
    unknownUniqueWords,
    isIPlusOne: unknownUniqueWords.length === 1
  };
}

/**
 * Tokenizes an entire chapter's paragraphs into sentences + clickable tokens.
 */
export function tokenizeReadingChapter(
  chapter: ReadingChapter,
  deps: ReadingTokenizerDeps = {}
): ReadingParagraphAnalysis[] {
  const out: ReadingParagraphAnalysis[] = [];
  let sentenceCounter = 0;

  for (let p = 0; p < chapter.paragraphs.length; p++) {
    const rawText = chapter.paragraphs[p];
    const sentenceStrings = splitParagraphIntoSentences(rawText);
    const sentences: ReadingSentence[] = [];
    for (let s = 0; s < sentenceStrings.length; s++) {
      sentences.push(tokenizeReadingSentence(sentenceStrings[s], sentenceCounter, deps));
      sentenceCounter += 1;
    }
    out.push({
      paragraphIndex: p,
      rawText,
      sentences
    });
  }

  return out;
}

/**
 * Converts reading chapters into synthetic Subtitle[] cues so studyFitAnalyzer.ts
 * can compute deterministic personal % Known, i+1 count, HSK band, and Hanzi purity
 * with zero duplicated logic.
 */
export function chaptersToStudyFitCues(chapters: ReadingChapter[]): Subtitle[] {
  const cues: Subtitle[] = [];
  let id = 1;
  let cursorSec = 0;

  for (let c = 0; c < chapters.length; c++) {
    const paragraphs = chapters[c]?.paragraphs || [];
    for (let p = 0; p < paragraphs.length; p++) {
      const sentences = splitParagraphIntoSentences(paragraphs[p]);
      for (let s = 0; s < sentences.length; s++) {
        const text = sentences[s];
        const hanziLen = extractHanziChars(text).length;
        // ~150 chars/min natural reading/listening cadence
        const dur = Math.max(1.5, Number(((hanziLen / 150) * 60).toFixed(2)));
        cues.push({
          id,
          start: cursorSec,
          end: cursorSec + dur,
          text
        });
        cursorSec += dur;
        id += 1;
      }
    }
  }

  return cues;
}

/**
 * Computes live document-level Study Fit metrics (personal % Known, i+1 sentence count,
 * HSK band, and Hanzi purity) by delegating directly to studyFitAnalyzer.ts.
 */
export function analyzeReadingStudyFit(
  chapters: ReadingChapter[],
  deps: ReadingTokenizerDeps = {}
): StudyFitReport {
  const cues = chaptersToStudyFitCues(chapters);
  const fitDeps: StudyFitDependencies = {};
  if (deps.segment) fitDeps.segment = deps.segment;
  if (deps.getWordStatus) fitDeps.getWordStatus = deps.getWordStatus;
  if (deps.hasUserProgress) fitDeps.hasUserProgress = deps.hasUserProgress;
  if (deps.lookupEntry) {
    const lookupFn = deps.lookupEntry;
    fitDeps.getEntryHsk = (tok) => lookupFn(tok).hsk;
    fitDeps.isNonLexical = (tok) => lookupFn(tok).truthStatus === 'NON_LEXICAL';
  }
  return analyzeStudyFit(cues, { deps: fitDeps });
}

/**
 * Computes canonical ReadingStats for a normalized set of chapters.
 */
export function computeReadingStats(
  chapters: ReadingChapter[],
  deps: ReadingTokenizerDeps = {}
): ReadingStats {
  let totalChars = 0;
  let hanziCount = 0;

  for (let c = 0; c < chapters.length; c++) {
    const paragraphs = chapters[c]?.paragraphs || [];
    for (let p = 0; p < paragraphs.length; p++) {
      const text = paragraphs[p] || '';
      totalChars += text.length;
      hanziCount += extractHanziChars(text).length;
    }
  }

  const fit = analyzeReadingStudyFit(chapters, deps);
  // Natural learner reading speed ~160 Hanzi/min
  const estimatedMinutes = Math.max(1, Math.round(hanziCount / 160));

  return {
    totalChars,
    hanziCount,
    uniqueWords: fit.uniqueLexicalTokens,
    hskBand: fit.estimatedHskBand,
    estimatedMinutes
  };
}
