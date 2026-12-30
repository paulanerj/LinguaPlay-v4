/**
 * PURPOSE: Phase 64 — PWA-Side Companion Extension Import Bridge (Zero DOM, Lazy-Loaded).
 * WHY THIS EXISTS: Strictly decodes, validates, and sanitizes Base64URL `#lp-import=` payloads
 *                  sent from the LinguaPlay Companion Extension, enforces exact `firestore.rules`
 *                  field length/range limits, strips any HTML/script markup, deduplicates against
 *                  `mediaCardStore`, and writes clean cards into the learner's FSRS deck.
 */

import { mediaCardStore, type MediaFlashcard } from './mediaCardStore.ts';
import { HANZI_RE } from './sharedUtils.ts';

export const LP_IMPORT_HASH_PREFIX = '#lp-import=';

const MAX_ENCODED_HASH_CHARS = 65_536;
const MAX_CARDS_PER_IMPORT = 50;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;

// Exact field length limits aligned with firestore.rules `isValidMediaCardFields`
export const EXTENSION_CARD_LIMITS = {
  tokenMax: 64,
  pinyinMax: 200,
  meaningMax: 600,
  sentenceMax: 600,
  translationMax: 600,
  lessonTitleMax: 160,
  noteMax: 600,
  clipMaxSec: 86_400
} as const;

export interface SanitizedExtensionCard {
  token: string;
  pinyin: string;
  meaning: string;
  sentence: string;
  translation: string;
  clipStart: number;
  clipEnd: number;
  lessonTitle: string;
  platformName: string;
  note?: string;
}

export type ParseExtensionHashResult =
  | {
      ok: true;
      cards: SanitizedExtensionCard[];
      rejectedCount: number;
      platforms: string[];
    }
  | {
      ok: false;
      error: string;
    };

export interface ExtensionImportSummary {
  ok: boolean;
  importedCount: number;
  skippedDuplicateCount: number;
  rejectedCount: number;
  platforms: string[];
  error?: string;
}

export interface MediaCardStoreLike {
  getCard(token: string): MediaFlashcard | undefined;
  upsertCard(input: Omit<MediaFlashcard, 'createdAt' | 'fsrs'>): MediaFlashcard;
}

/**
 * Strips script/style blocks, HTML tags, dangerous URL schemes, and control chars,
 * then clamps strictly to `maxLen`.
 */
export function stripUnsafeMarkup(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw
    .replace(/<(script|style|iframe|object|embed)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\b(?:javascript|vbscript|data)\s*:/gi, '')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.slice(0, maxLen);
}

/**
 * Strict UTF-8 Base64URL decoder rejecting non-Base64URL characters and oversize payloads.
 */
export function decodeBase64UrlUtf8(encoded: string): string | null {
  const trimmed = String(encoded || '').trim();
  if (!trimmed || trimmed.length > MAX_ENCODED_HASH_CHARS || !BASE64URL_RE.test(trimmed)) {
    return null;
  }

  const padded = trimmed
    .replace(/-/g, '+')
    .replace(/_/g, '/')
    .padEnd(Math.ceil(trimmed.length / 4) * 4, '=');

  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
    return Buffer.from(padded, 'base64').toString('utf8');
  } catch {
    return null;
  }
}

function sanitizeCardRecord(raw: unknown): SanitizedExtensionCard | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;

  const token = stripUnsafeMarkup(rec.token, EXTENSION_CARD_LIMITS.tokenMax);
  if (!token || !HANZI_RE.test(token)) return null;

  const pinyin = stripUnsafeMarkup(rec.pinyin, EXTENSION_CARD_LIMITS.pinyinMax);
  const meaning = stripUnsafeMarkup(rec.meaning, EXTENSION_CARD_LIMITS.meaningMax);
  const sentence = stripUnsafeMarkup(rec.sentence, EXTENSION_CARD_LIMITS.sentenceMax);
  const translation = stripUnsafeMarkup(rec.translation, EXTENSION_CARD_LIMITS.translationMax);
  const platformName = stripUnsafeMarkup(rec.platformName, 48) || 'Streaming';
  const pageTitle = stripUnsafeMarkup(rec.pageTitle, 100);
  const explicitLessonTitle = stripUnsafeMarkup(rec.lessonTitle, EXTENSION_CARD_LIMITS.lessonTitleMax);

  const lessonTitle = (
    explicitLessonTitle ||
    (pageTitle && pageTitle.toLowerCase() !== platformName.toLowerCase()
      ? `${platformName} · ${pageTitle}`
      : platformName)
  ).slice(0, EXTENSION_CARD_LIMITS.lessonTitleMax);

  const rawStart = Number(rec.clipStart ?? rec.timestampSec ?? 0);
  const clipStart = Number.isFinite(rawStart)
    ? Math.max(0, Math.min(EXTENSION_CARD_LIMITS.clipMaxSec, Math.round(rawStart)))
    : 0;

  const rawEnd = Number(rec.clipEnd ?? clipStart);
  const clipEnd = Number.isFinite(rawEnd)
    ? Math.max(clipStart, Math.min(EXTENSION_CARD_LIMITS.clipMaxSec, Math.round(rawEnd)))
    : clipStart;

  const note = stripUnsafeMarkup(rec.note, EXTENSION_CARD_LIMITS.noteMax);

  return {
    token,
    pinyin,
    meaning,
    sentence,
    translation,
    clipStart,
    clipEnd,
    lessonTitle,
    platformName,
    ...(note ? { note } : {})
  };
}

/**
 * Parses and strictly validates an incoming `#lp-import=<base64url>` hash string.
 */
export function parseExtensionImportHash(rawHash: string): ParseExtensionHashResult {
  const hash = String(rawHash || '').trim();
  if (!hash.startsWith(LP_IMPORT_HASH_PREFIX)) {
    return { ok: false, error: 'Missing #lp-import= prefix.' };
  }

  const encoded = hash.slice(LP_IMPORT_HASH_PREFIX.length).split('&')[0];
  const decoded = decodeBase64UrlUtf8(encoded);
  if (!decoded) {
    return { ok: false, error: 'Malformed or oversized companion import payload.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return { ok: false, error: 'Invalid JSON in companion import payload.' };
  }

  let rawCards: unknown[] = [];
  if (Array.isArray(parsed)) {
    rawCards = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.cards)) {
      rawCards = obj.cards;
    } else if (typeof obj.token === 'string') {
      rawCards = [obj];
    } else {
      return { ok: false, error: 'Companion payload contains no cards array.' };
    }
  } else {
    return { ok: false, error: 'Invalid companion payload structure.' };
  }

  const capped = rawCards.slice(0, MAX_CARDS_PER_IMPORT);
  const cards: SanitizedExtensionCard[] = [];
  const seenTokens = new Set<string>();
  const platformSet = new Set<string>();
  let rejectedCount = Math.max(0, rawCards.length - capped.length);

  for (let i = 0; i < capped.length; i++) {
    const clean = sanitizeCardRecord(capped[i]);
    if (!clean) {
      rejectedCount += 1;
      continue;
    }
    if (seenTokens.has(clean.token)) continue;
    seenTokens.add(clean.token);
    cards.push(clean);
    platformSet.add(clean.platformName);
  }

  if (cards.length === 0) {
    return { ok: false, error: 'No valid Mandarin cards found in companion payload.' };
  }

  return {
    ok: true,
    cards,
    rejectedCount,
    platforms: Array.from(platformSet)
  };
}

/**
 * Decodes `#lp-import=...`, deduplicates against existing cards in `mediaCardStore`,
 * and saves newly captured cards into the learner's FSRS deck.
 */
export function importExtensionCardsFromHash(
  rawHash: string,
  store: MediaCardStoreLike = mediaCardStore
): ExtensionImportSummary {
  const parsed = parseExtensionImportHash(rawHash);
  if ('error' in parsed) {
    return {
      ok: false,
      importedCount: 0,
      skippedDuplicateCount: 0,
      rejectedCount: 0,
      platforms: [],
      error: parsed.error
    };
  }

  let importedCount = 0;
  let skippedDuplicateCount = 0;

  for (let i = 0; i < parsed.cards.length; i++) {
    const card = parsed.cards[i];
    const existing = store.getCard(card.token);
    if (existing) {
      skippedDuplicateCount += 1;
      continue;
    }

    store.upsertCard({
      token: card.token,
      pinyin: card.pinyin,
      meaning: card.meaning,
      sentence: card.sentence,
      translation: card.translation,
      clipStart: card.clipStart,
      clipEnd: card.clipEnd,
      lessonTitle: card.lessonTitle,
      ...(card.note ? { note: card.note } : {})
    });
    importedCount += 1;
  }

  return {
    ok: true,
    importedCount,
    skippedDuplicateCount,
    rejectedCount: parsed.rejectedCount,
    platforms: parsed.platforms
  };
}
