/**
 * PURPOSE: Phase 61 — Canonical Reading & OCR Studio Data Types (Zero DOM).
 * WHY THIS EXISTS: Defines the single normalized ReadingDocument contract shared by EPUB,
 *                  PDF, Web Article, OCR, and Plain Text importers, the tokenizer, IndexedDB
 *                  persistence, and the Reading Studio UI.
 */

import type { EstimatedHskBand } from './studyFitAnalyzer.ts';

export type ReadingSourceKind = 'epub' | 'pdf' | 'article' | 'ocr' | 'text';

export type ReadingTheme = 'daylight' | 'sepia' | 'dark';

export type ReadingFontSize = 'sm' | 'md' | 'lg' | 'xl';

export type RubyPinyinMode = 'off' | 'unknown' | 'all';

export interface ReadingChapter {
  id: string;
  title: string;
  paragraphs: string[];
}

export interface ReadingProgress {
  chapterIndex: number;
  paragraphIndex: number;
  scrollRatio: number;
  lastReadAt: string;
}

export interface ReadingStats {
  totalChars: number;
  hanziCount: number;
  uniqueWords: number;
  hskBand: EstimatedHskBand;
  estimatedMinutes: number;
}

export interface ReadingDocument {
  id: string;
  title: string;
  author?: string;
  sourceKind: ReadingSourceKind;
  sourceUrl?: string;
  createdAt: string;
  updatedAt: string;
  chapters: ReadingChapter[];
  progress: ReadingProgress;
  stats: ReadingStats;
  isStarter?: boolean;
}

export interface ReadingPreferences {
  theme: ReadingTheme;
  fontSize: ReadingFontSize;
  rubyMode: RubyPinyinMode;
  highlightIPlusOne: boolean;
  ttsRate: number;
}

export const DEFAULT_READING_PREFERENCES: ReadingPreferences = {
  theme: 'sepia',
  fontSize: 'md',
  rubyMode: 'unknown',
  highlightIPlusOne: true,
  ttsRate: 1.0
};

export const SOURCE_KIND_LABELS: Record<ReadingSourceKind, string> = {
  epub: 'EPUB',
  pdf: 'PDF',
  article: 'Article',
  ocr: 'OCR',
  text: 'Text'
};

export function createReadingDocId(prefix = 'read'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

/**
 * Validates that an external source URL is safe to link (https/http only).
 */
export function sanitizeExternalLinkUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed URLs
  }
  return undefined;
}
