/**
 * PURPOSE: Phase 45 — Client-Side Bulk Vocabulary Importer Engine.
 * WHY THIS EXISTS: Lets learners migrating from Pleco, Skritter, Hack Chinese, or HSK word lists
 *                  parse their existing vocabulary cleanly offline and preview an exact diff before
 *                  committing to wordStatusStore.
 */

import { HANZI_RE } from './sharedUtils.ts';
import { WordStatus } from './wordStatusStore.ts';

export type VocabImportFormat = 'pleco' | 'tabular' | 'plain';

export interface VocabImportParseResult {
  tokens: string[];
  ignoredLines: number;
  detectedFormat: VocabImportFormat;
}

export interface VocabImportDiff {
  targetStatus: WordStatus;
  toApply: string[];
  newCount: number;
  upgradeCount: number;
  skippedSameOrHigher: number;
  ignoredCount: number;
  totalParsed: number;
}

const HANZI_CHAR_RE = HANZI_RE;
const HANZI_SEQ_RE = /[\u4e00-\u9fff\u3400-\u4dbf]{1,12}/g;
const HEADER_WORDS = new Set([
  'word',
  'words',
  'hanzi',
  'chinese',
  'simplified',
  'traditional',
  'character',
  'characters',
  'vocab',
  'vocabulary',
  'term',
  'headword',
  'pinyin',
  'definition',
  'meaning',
  'english',
  'hsk',
  'level',
  'status',
  'tags'
]);

/**
 * Splits a single CSV line respecting quoted fields.
 */
function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current.trim());
  return cols;
}

function isLikelyHeaderRow(cols: string[]): boolean {
  const nonEmpty = cols.map((c) => c.replace(/^["']|["']$/g, '').trim().toLowerCase()).filter(Boolean);
  if (nonEmpty.length === 0) return true;
  if (nonEmpty.some((c) => HANZI_CHAR_RE.test(c))) return false;
  return nonEmpty.every((c) => HEADER_WORDS.has(c) || /^[a-z_\s-]+$/.test(c));
}

/**
 * Extracts clean simplified/headword Hanzi from a single Pleco/tabular cell.
 * Handles Pleco `简体[繁體]` notation and strips parentheticals/readings.
 */
function extractHeadwordFromCell(cell: string): string | null {
  const unquoted = cell.replace(/^["']|["']$/g, '').trim();
  if (!unquoted || !HANZI_CHAR_RE.test(unquoted)) return null;

  // Pleco simplified[traditional] -> take simplified before '['
  const beforeBracket = unquoted.split('[')[0].trim();
  // Also handle pipe separator like `繁|简` or `简/繁`
  const primaryCandidate = beforeBracket.includes('|')
    ? beforeBracket.split('|').pop()!.trim()
    : beforeBracket.split('/')[0].trim();

  const matches = primaryCandidate.match(HANZI_SEQ_RE);
  if (!matches || matches.length === 0) return null;

  // Join contiguous headword if separated only by middot/spaces, otherwise take first valid token
  const token = matches[0].trim();
  return token.length > 0 ? token : null;
}

/**
 * Parses Pleco exports, Skritter / Hack Chinese CSV/TSV files, or plain Hanzi lists
 * into a deduplicated array of valid Chinese tokens plus ignored-line count.
 */
export function parseVocabImportText(rawText: string): VocabImportParseResult {
  const normalized = (rawText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');

  let hasPlecoMarker = false;
  let hasTab = false;
  let hasCsvStructure = false;

  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    if (t.startsWith('//') || /[\u4e00-\u9fff]\[[\u4e00-\u9fff]+\]/.test(t)) {
      hasPlecoMarker = true;
    }
    if (t.includes('\t')) hasTab = true;
    if (t.includes(',') && /[a-zA-Z]/.test(t)) hasCsvStructure = true;
  }

  const detectedFormat: VocabImportFormat = hasPlecoMarker
    ? 'pleco'
    : hasTab || hasCsvStructure
      ? 'tabular'
      : 'plain';

  const seen = new Set<string>();
  const tokens: string[] = [];
  let ignoredLines = 0;

  const pushToken = (tok: string | null): boolean => {
    if (!tok || !HANZI_CHAR_RE.test(tok)) return false;
    if (!seen.has(tok)) {
      seen.add(tok);
      tokens.push(tok);
    }
    return true;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    // Pleco category lines (`// Category Name`) or comment lines (`# ...`)
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
      ignoredLines += 1;
      continue;
    }

    // Tab-separated (Pleco, Anki TSV, Skritter TSV)
    if (trimmed.includes('\t')) {
      const cols = trimmed.split('\t').map((c) => c.trim());
      if (isLikelyHeaderRow(cols)) {
        ignoredLines += 1;
        continue;
      }
      let extracted = false;
      for (const col of cols) {
        const head = extractHeadwordFromCell(col);
        if (head) {
          pushToken(head);
          extracted = true;
          break;
        }
      }
      if (!extracted) ignoredLines += 1;
      continue;
    }

    // CSV with Latin metadata columns (Hack Chinese / Skritter CSV: "你好,ni3 hao3,hello")
    if (trimmed.includes(',') && /[a-zA-Z]/.test(trimmed)) {
      const cols = splitCsvLine(trimmed);
      if (isLikelyHeaderRow(cols)) {
        ignoredLines += 1;
        continue;
      }
      let extracted = false;
      for (const col of cols) {
        const head = extractHeadwordFromCell(col);
        if (head) {
          pushToken(head);
          extracted = true;
          break;
        }
      }
      if (!extracted) ignoredLines += 1;
      continue;
    }

    // Plain Hanzi list (newline, comma, Chinese comma, semicolon, or whitespace separated)
    if (!HANZI_CHAR_RE.test(trimmed)) {
      ignoredLines += 1;
      continue;
    }

    const parts = trimmed
      .split(/[,，;；、\s]+/)
      .map((p) => p.trim())
      .filter(Boolean);

    let lineAdded = false;
    for (const part of parts) {
      const head = extractHeadwordFromCell(part);
      if (head) {
        pushToken(head);
        lineAdded = true;
      }
    }
    if (!lineAdded) {
      ignoredLines += 1;
    }
  }

  return { tokens, ignoredLines, detectedFormat };
}

/**
 * Computes a mandatory pre-commit diff preview before mutating wordStatusStore.
 */
export function computeVocabImportDiff(
  tokens: string[],
  targetStatus: WordStatus,
  existingStatuses: Record<string, WordStatus>,
  overwrite = false,
  ignoredCount = 0
): VocabImportDiff {
  const uniqueTokens = Array.from(new Set(tokens.map((t) => t.trim()).filter(Boolean)));
  const toApply: string[] = [];
  let newCount = 0;
  let upgradeCount = 0;
  let skippedSameOrHigher = 0;

  for (const token of uniqueTokens) {
    const current = existingStatuses[token] ?? 0;
    const isSameOrHigher =
      current === targetStatus ||
      (targetStatus !== 0 && current !== 0 && current >= targetStatus);

    if (!overwrite && isSameOrHigher) {
      skippedSameOrHigher += 1;
      continue;
    }

    if (current === targetStatus) {
      skippedSameOrHigher += 1;
      continue;
    }

    toApply.push(token);
    if (current === 0) {
      newCount += 1;
    } else {
      upgradeCount += 1;
    }
  }

  return {
    targetStatus,
    toApply,
    newCount,
    upgradeCount,
    skippedSameOrHigher,
    ignoredCount,
    totalParsed: uniqueTokens.length
  };
}
