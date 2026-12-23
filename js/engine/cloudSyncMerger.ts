/**
 * PURPOSE: Phase 44 — Pure Offline-First Cloud Sync Merger & Blueprint Sanitizer (Zero DOM, Zero Firebase SDK).
 * WHY THIS EXISTS: Provides deterministic conflict-free merging across all 8 LinguaPlay learner stores
 *                  plus strict volumetric/regex sanitization synchronized verbatim with firebase-blueprint.json
 *                  and firestore.rules. Kept 100% pure so Jest unit tests verify every edge case offline.
 */

import type { DailyActivity, LessonWatchProgress, ProgressSnapshot } from './progressStore.ts';
import type { MediaFlashcard } from './mediaCardStore.ts';
import type { CustomLessonRecord } from './customLessonStore.ts';
import type { WordStatus } from './wordStatusStore.ts';
import type { TonePairStat } from './toneStatsStore.ts';
import type { SavedSentenceBookmark } from './bookmarkStore.ts';
import type { SubtitleTimingConfig } from './subtitleTimingOffset.ts';
import type { FSRSCard, FSRSState } from './fsrsEngine.ts';
import { clamp } from './sharedUtils.ts';

// Synchronized verbatim with firebase-blueprint.json & firestore.rules
export const SYNC_LIMITS = {
  maxIdLen: 128,
  maxDisplayNameLen: 120,
  maxPhotoUrlLen: 512,
  maxEmailLen: 254,
  maxActivityDays: 400,
  maxCompletedLessons: 300,
  maxLessonProgress: 300,
  maxWordStatuses: 15000,
  maxWordNotes: 2000,
  maxToneStats: 32,
  maxSubtitleSync: 200,
  maxMediaCards: 500,
  maxBookmarks: 500,
  maxCustomLessons: 100,
  maxTokenLen: 64,
  maxPinyinLen: 200,
  maxTextLen: 600,
  maxTitleLen: 160,
  maxSubtitleLen: 240,
  maxLevelLen: 48,
  maxCategoryLen: 64,
  maxUrlLen: 1024,
  maxInlineSrtLen: 120000,
  maxLineCount: 5000,
  maxDurationLabelLen: 32,
  maxAudioFileNameLen: 180,
  maxBookmarkKeyLen: 180,
  maxNoteLen: 600,
  maxDurationSec: 86400
} as const;

export const VALID_SYNC_SECTIONS = [
  'progress',
  'wordStatuses',
  'wordNotes',
  'toneStats',
  'subtitleSync'
] as const;

export type SyncSectionId = (typeof VALID_SYNC_SECTIONS)[number];

const SAFE_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const YOUTUBE_ID_REGEX = /^[A-Za-z0-9_-]{11}$/;
const HTTP_URL_REGEX = /^https?:\/\/.+/i;
const VALID_FSRS_STATES: ReadonlySet<FSRSState> = new Set(['new', 'learning', 'review', 'relearning']);

export function truncateStr(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}

export function sanitizeHttpUrl(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed || !HTTP_URL_REGEX.test(trimmed)) return '';
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

export function isValidFirestoreId(id: string): boolean {
  return typeof id === 'string' && id.length >= 1 && id.length <= SYNC_LIMITS.maxIdLen && SAFE_ID_REGEX.test(id);
}

/**
 * Deterministic collision-resistant Firestore document ID matching ^[a-zA-Z0-9_-]{1,128}$.
 * Uses dual 32-bit FNV-1a lanes over UTF-8 code units so arbitrary Mandarin tokens or
 * lesson::subtitle keys always map to the exact same valid Firestore doc ID across devices.
 */
export function makeSafeDocId(prefix: string, rawKey: string): string {
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16) || 'doc';
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < rawKey.length; i++) {
    const code = rawKey.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= code + ((i + 1) * 31);
    h2 = Math.imul(h2, 0x85ebca6b) >>> 0;
  }
  const hex1 = h1.toString(16).padStart(8, '0');
  const hex2 = h2.toString(16).padStart(8, '0');
  return `${safePrefix}_${hex1}${hex2}`;
}

export function normalizeCustomLessonDocId(lessonId: string): string {
  if (isValidFirestoreId(lessonId)) return lessonId;
  return makeSafeDocId('lesson', lessonId || 'custom');
}

export function computeSyncDigest(value: unknown): string {
  const stableStringify = (input: unknown): string => {
    if (input === null || typeof input !== 'object') {
      return JSON.stringify(input);
    }
    if (Array.isArray(input)) {
      return `[${input.map(stableStringify).join(',')}]`;
    }
    const keys = Object.keys(input as Record<string, unknown>).sort();
    const parts: string[] = [];
    for (const k of keys) {
      const v = (input as Record<string, unknown>)[k];
      if (v === undefined) continue;
      parts.push(`${JSON.stringify(k)}:${stableStringify(v)}`);
    }
    return `{${parts.join(',')}}`;
  };
  const raw = stableStringify(value);
  return makeSafeDocId('dg', raw) + `_${raw.length}`;
}

// ============================================================================
// 1. PROGRESS SNAPSHOT MERGER & SANITIZER
// ============================================================================
function sanitizeDailyActivity(dateKey: string, raw: Partial<DailyActivity> | undefined): DailyActivity {
  return {
    date: dateKey,
    reviews: Math.max(0, Math.floor(Number(raw?.reviews) || 0)),
    wordsInspected: Math.max(0, Math.floor(Number(raw?.wordsInspected) || 0)),
    studySeconds: Math.max(0, Math.floor(Number(raw?.studySeconds) || 0)),
    lessonsOpened: Math.max(0, Math.floor(Number(raw?.lessonsOpened) || 0)),
    charsImmersed: Math.max(0, Math.floor(Number(raw?.charsImmersed) || 0)),
    wordsMastered: Math.max(0, Math.floor(Number(raw?.wordsMastered) || 0)),
    drillsCompleted: Math.max(0, Math.floor(Number(raw?.drillsCompleted) || 0))
  };
}

export function mergeProgressSnapshots(
  local: ProgressSnapshot,
  remote: Partial<ProgressSnapshot> | null | undefined
): ProgressSnapshot {
  const safeRemote: Partial<ProgressSnapshot> = remote && typeof remote === 'object' ? remote : {};

  const activityByDate: Record<string, DailyActivity> = {};
  const allDateKeys = new Set<string>([
    ...Object.keys(local.activityByDate || {}),
    ...Object.keys(safeRemote.activityByDate || {})
  ]);

  const sortedDateKeys = Array.from(allDateKeys)
    .filter((k) => DATE_KEY_REGEX.test(k))
    .sort()
    .slice(-SYNC_LIMITS.maxActivityDays);

  for (const key of sortedDateKeys) {
    const l = local.activityByDate?.[key];
    const r = safeRemote.activityByDate?.[key];
    if (l && r) {
      activityByDate[key] = {
        date: key,
        reviews: Math.max(Math.floor(Number(l.reviews) || 0), Math.floor(Number(r.reviews) || 0)),
        wordsInspected: Math.max(Math.floor(Number(l.wordsInspected) || 0), Math.floor(Number(r.wordsInspected) || 0)),
        studySeconds: Math.max(Math.floor(Number(l.studySeconds) || 0), Math.floor(Number(r.studySeconds) || 0)),
        lessonsOpened: Math.max(Math.floor(Number(l.lessonsOpened) || 0), Math.floor(Number(r.lessonsOpened) || 0)),
        charsImmersed: Math.max(Math.floor(Number(l.charsImmersed) || 0), Math.floor(Number(r.charsImmersed) || 0)),
        wordsMastered: Math.max(Math.floor(Number(l.wordsMastered) || 0), Math.floor(Number(r.wordsMastered) || 0)),
        drillsCompleted: Math.max(Math.floor(Number(l.drillsCompleted) || 0), Math.floor(Number(r.drillsCompleted) || 0))
      };
    } else {
      activityByDate[key] = sanitizeDailyActivity(key, l || r);
    }
  }

  const completedSet = new Set<string>();
  for (const id of [
    ...(local.completedLessonIds || []),
    ...(Array.isArray(safeRemote.completedLessonIds) ? safeRemote.completedLessonIds : [])
  ]) {
    if (typeof id === 'string' && id.trim()) {
      completedSet.add(truncateStr(id.trim(), SYNC_LIMITS.maxIdLen));
    }
  }
  const completedLessonIds = Array.from(completedSet).slice(0, SYNC_LIMITS.maxCompletedLessons);

  const mergedLessonProgress: Record<string, LessonWatchProgress> = {};
  const allLessonKeys = new Set<string>([
    ...Object.keys(local.lessonProgress || {}),
    ...Object.keys(safeRemote.lessonProgress || {})
  ]);

  const progressList: LessonWatchProgress[] = [];
  for (const key of allLessonKeys) {
    const l = local.lessonProgress?.[key];
    const r = safeRemote.lessonProgress?.[key];
    const pick =
      l && r
        ? r.updatedAt > l.updatedAt || (r.updatedAt === l.updatedAt && r.percent > l.percent)
          ? r
          : l
        : l || r;
    if (!pick || typeof pick !== 'object') continue;
    const lessonId = truncateStr(pick.lessonId || key, SYNC_LIMITS.maxIdLen);
    if (!lessonId) continue;
    progressList.push({
      lessonId,
      lastTimeSec: Math.max(0, Math.round(Number(pick.lastTimeSec) || 0)),
      durationSec: Math.max(0, Math.round(Number(pick.durationSec) || 0)),
      percent: clamp(Math.round(Number(pick.percent) || 0), 0, 100),
      updatedAt: Math.max(0, Math.round(Number(pick.updatedAt) || 0))
    });
  }
  progressList
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, SYNC_LIMITS.maxLessonProgress)
    .forEach((entry) => {
      mergedLessonProgress[entry.lessonId] = entry;
    });

  const localDate = typeof local.lastActiveDate === 'string' && DATE_KEY_REGEX.test(local.lastActiveDate) ? local.lastActiveDate : '';
  const remoteDate = typeof safeRemote.lastActiveDate === 'string' && DATE_KEY_REGEX.test(safeRemote.lastActiveDate) ? safeRemote.lastActiveDate : '';
  const latestActivityDate = sortedDateKeys.length > 0 ? sortedDateKeys[sortedDateKeys.length - 1] : '';
  const bestDate = [localDate, remoteDate, latestActivityDate].filter(Boolean).sort().pop() || null;

  const localHasGoals = local.dailyGoalReviews !== 15 || local.dailyGoalMinutes !== 10;
  const remoteGoalReviews =
    typeof safeRemote.dailyGoalReviews === 'number' && Number.isFinite(safeRemote.dailyGoalReviews)
      ? clamp(Math.round(safeRemote.dailyGoalReviews), 1, 500)
      : null;
  const remoteGoalMinutes =
    typeof safeRemote.dailyGoalMinutes === 'number' && Number.isFinite(safeRemote.dailyGoalMinutes)
      ? clamp(Math.round(safeRemote.dailyGoalMinutes), 1, 480)
      : null;

  return {
    dailyGoalReviews: localHasGoals
      ? clamp(Math.round(local.dailyGoalReviews || 15), 1, 500)
      : (remoteGoalReviews ?? clamp(Math.round(local.dailyGoalReviews || 15), 1, 500)),
    dailyGoalMinutes: localHasGoals
      ? clamp(Math.round(local.dailyGoalMinutes || 10), 1, 480)
      : (remoteGoalMinutes ?? clamp(Math.round(local.dailyGoalMinutes || 10), 1, 480)),
    activityByDate,
    completedLessonIds,
    lastActiveDate: bestDate,
    lessonProgress: mergedLessonProgress
  };
}

export function sanitizeProgressSnapshot(snap: ProgressSnapshot): ProgressSnapshot {
  return mergeProgressSnapshots(snap, null);
}

export function buildProgressSectionFields(snap: ProgressSnapshot) {
  const clean = sanitizeProgressSnapshot(snap);
  return {
    dailyGoalReviews: clean.dailyGoalReviews,
    dailyGoalMinutes: clean.dailyGoalMinutes,
    activityByDate: clean.activityByDate,
    completedLessonIds: clean.completedLessonIds,
    lastActiveDate: clean.lastActiveDate || '',
    lessonProgress: clean.lessonProgress
  };
}

// ============================================================================
// 2. WORD STATUSES MERGER & SANITIZER
// ============================================================================
export function sanitizeWordStatuses(raw: Record<string, unknown> | null | undefined): Record<string, WordStatus> {
  const out: Record<string, WordStatus> = {};
  if (!raw || typeof raw !== 'object') return out;
  let count = 0;
  for (const [token, val] of Object.entries(raw)) {
    if (count >= SYNC_LIMITS.maxWordStatuses) break;
    if (!token || token.length > SYNC_LIMITS.maxTokenLen) continue;
    if (val === 1 || val === 2 || val === 3 || val === 4) {
      out[token] = val;
      count += 1;
    }
  }
  return out;
}

export function mergeWordStatusMaps(
  local: Record<string, WordStatus>,
  remote: Record<string, unknown> | null | undefined
): Record<string, WordStatus> {
  const cleanLocal = sanitizeWordStatuses(local);
  const cleanRemote = sanitizeWordStatuses(remote);
  const merged: Record<string, WordStatus> = { ...cleanRemote };
  // Preserve higher mastery progress (1 < 2 < 3) across devices; explicit Ignored (4) kept if set locally
  for (const [token, localVal] of Object.entries(cleanLocal)) {
    const remoteVal = merged[token];
    if (remoteVal === undefined) {
      merged[token] = localVal;
    } else if (localVal === 4 || remoteVal === 4) {
      merged[token] = localVal;
    } else {
      merged[token] = Math.max(localVal, remoteVal) as WordStatus;
    }
  }
  return sanitizeWordStatuses(merged);
}

// ============================================================================
// 3. WORD NOTES MERGER & SANITIZER
// ============================================================================
export function sanitizeWordNotes(raw: Record<string, unknown> | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return out;
  let count = 0;
  for (const [token, note] of Object.entries(raw)) {
    if (count >= SYNC_LIMITS.maxWordNotes) break;
    if (!token || token.length > SYNC_LIMITS.maxTokenLen) continue;
    if (typeof note === 'string' && note.trim().length > 0) {
      out[token] = truncateStr(note.trim(), SYNC_LIMITS.maxNoteLen);
      count += 1;
    }
  }
  return out;
}

export function mergeWordNotesMaps(
  local: Record<string, string>,
  remote: Record<string, unknown> | null | undefined
): Record<string, string> {
  const cleanLocal = sanitizeWordNotes(local);
  const cleanRemote = sanitizeWordNotes(remote);
  // Keep remote notes for words without local notes; keep local edits when present
  return sanitizeWordNotes({ ...cleanRemote, ...cleanLocal });
}

// ============================================================================
// 4. TONE STATS MERGER & SANITIZER
// ============================================================================
export function sanitizeToneStats(raw: Record<string, unknown> | null | undefined): Record<string, TonePairStat> {
  const out: Record<string, TonePairStat> = {};
  if (!raw || typeof raw !== 'object') return out;
  let count = 0;
  for (const [pairKey, val] of Object.entries(raw)) {
    if (count >= SYNC_LIMITS.maxToneStats) break;
    if (!pairKey || pairKey.length > 16 || !val || typeof val !== 'object') continue;
    const obj = val as Partial<TonePairStat>;
    const correct = Math.max(0, Math.floor(Number(obj.correct) || 0));
    const attempts = Math.max(correct, Math.floor(Number(obj.attempts) || 0));
    if (attempts > 0) {
      out[pairKey] = { correct, attempts };
      count += 1;
    }
  }
  return out;
}

export function mergeToneStatsMaps(
  local: Record<string, TonePairStat>,
  remote: Record<string, unknown> | null | undefined
): Record<string, TonePairStat> {
  const cleanLocal = sanitizeToneStats(local);
  const cleanRemote = sanitizeToneStats(remote);
  const merged: Record<string, TonePairStat> = { ...cleanRemote };
  for (const [key, lVal] of Object.entries(cleanLocal)) {
    const rVal = merged[key];
    if (!rVal || lVal.attempts >= rVal.attempts) {
      merged[key] = lVal;
    }
  }
  return sanitizeToneStats(merged);
}

// ============================================================================
// 5. SUBTITLE SYNC CONFIGS MERGER & SANITIZER
// ============================================================================
export function sanitizeSubtitleSyncMap(
  raw: Record<string, unknown> | null | undefined
): Record<string, SubtitleTimingConfig> {
  const out: Record<string, SubtitleTimingConfig> = {};
  if (!raw || typeof raw !== 'object') return out;
  let count = 0;
  for (const [lessonId, cfg] of Object.entries(raw)) {
    if (count >= SYNC_LIMITS.maxSubtitleSync) break;
    if (!lessonId || lessonId.length > SYNC_LIMITS.maxIdLen || !cfg || typeof cfg !== 'object') continue;
    const obj = cfg as Partial<SubtitleTimingConfig>;
    const offsetMs = clamp(Math.round(Number(obj.offsetMs) || 0), -120000, 120000);
    const scale = clamp(Number(obj.scale) || 1, 0.8, 1.25);
    if (offsetMs === 0 && Math.abs(scale - 1) < 1e-6) continue;
    const clean: SubtitleTimingConfig = { offsetMs, scale };
    if (obj.anchorA && typeof obj.anchorA === 'object' && Number.isFinite(obj.anchorA.rawStart) && Number.isFinite(obj.anchorA.targetTime)) {
      clean.anchorA = {
        cueIndex: Math.max(0, Math.floor(Number(obj.anchorA.cueIndex) || 0)),
        cueId: Math.max(0, Math.floor(Number(obj.anchorA.cueId) || 0)),
        rawStart: Number(obj.anchorA.rawStart),
        targetTime: Number(obj.anchorA.targetTime),
        previewText: truncateStr(obj.anchorA.previewText, 48)
      };
    }
    if (obj.anchorB && typeof obj.anchorB === 'object' && Number.isFinite(obj.anchorB.rawStart) && Number.isFinite(obj.anchorB.targetTime)) {
      clean.anchorB = {
        cueIndex: Math.max(0, Math.floor(Number(obj.anchorB.cueIndex) || 0)),
        cueId: Math.max(0, Math.floor(Number(obj.anchorB.cueId) || 0)),
        rawStart: Number(obj.anchorB.rawStart),
        targetTime: Number(obj.anchorB.targetTime),
        previewText: truncateStr(obj.anchorB.previewText, 48)
      };
    }
    out[lessonId] = clean;
    count += 1;
  }
  return out;
}

export function mergeSubtitleSyncMaps(
  local: Record<string, SubtitleTimingConfig>,
  remote: Record<string, unknown> | null | undefined
): Record<string, SubtitleTimingConfig> {
  const cleanLocal = sanitizeSubtitleSyncMap(local);
  const cleanRemote = sanitizeSubtitleSyncMap(remote);
  return sanitizeSubtitleSyncMap({ ...cleanRemote, ...cleanLocal });
}

// ============================================================================
// 6. MEDIA CARDS MERGER & SANITIZER (NO thumbnailDataUrl IN FIRESTORE!)
// ============================================================================
export interface CloudMediaCardPayload {
  ownerId: string;
  token: string;
  pinyin: string;
  meaning: string;
  sentence: string;
  translation: string;
  clipStart: number;
  clipEnd: number;
  lessonTitle: string;
  note: string;
  cardCreatedAt: number;
  fsrs: FSRSCard;
}

export function sanitizeFsrsCard(raw: Partial<FSRSCard> | undefined, fallbackNow = Date.now()): FSRSCard {
  const state: FSRSState = raw?.state && VALID_FSRS_STATES.has(raw.state) ? raw.state : 'new';
  const lastReviewAt =
    typeof raw?.lastReviewAt === 'number' && Number.isFinite(raw.lastReviewAt) && raw.lastReviewAt >= 0
      ? Math.round(raw.lastReviewAt)
      : null;
  return {
    state,
    stability: clamp(Number(raw?.stability) || 0, 0, 36500),
    difficulty: clamp(Number(raw?.difficulty) || 5, 0, 15),
    reps: clamp(Math.floor(Number(raw?.reps) || 0), 0, 100000),
    lapses: clamp(Math.floor(Number(raw?.lapses) || 0), 0, 100000),
    lastReviewAt,
    dueAt: Math.max(0, Math.round(Number(raw?.dueAt) || fallbackNow))
  };
}

export function toCloudMediaCardPayload(ownerId: string, card: MediaFlashcard): CloudMediaCardPayload {
  const createdAt = Math.max(0, Math.round(Number(card.createdAt) || Date.now()));
  return {
    ownerId,
    token: truncateStr(card.token.trim(), SYNC_LIMITS.maxTokenLen),
    pinyin: truncateStr(card.pinyin, SYNC_LIMITS.maxPinyinLen),
    meaning: truncateStr(card.meaning, SYNC_LIMITS.maxTextLen),
    sentence: truncateStr(card.sentence, SYNC_LIMITS.maxTextLen),
    translation: truncateStr(card.translation, SYNC_LIMITS.maxTextLen),
    clipStart: clamp(Number(card.clipStart) || 0, 0, SYNC_LIMITS.maxDurationSec),
    clipEnd: clamp(Number(card.clipEnd) || 0, 0, SYNC_LIMITS.maxDurationSec),
    lessonTitle: truncateStr(card.lessonTitle, SYNC_LIMITS.maxTitleLen),
    note: truncateStr(card.note || '', SYNC_LIMITS.maxNoteLen),
    cardCreatedAt: createdAt,
    fsrs: sanitizeFsrsCard(card.fsrs, createdAt)
  };
}

export function fromCloudMediaCardDoc(docData: Record<string, unknown>): MediaFlashcard | null {
  const token = truncateStr(docData.token, SYNC_LIMITS.maxTokenLen).trim();
  if (!token) return null;
  const createdAt = Math.max(0, Math.round(Number(docData.cardCreatedAt) || Date.now()));
  const note = truncateStr(docData.note, SYNC_LIMITS.maxNoteLen).trim();
  return {
    token,
    pinyin: truncateStr(docData.pinyin, SYNC_LIMITS.maxPinyinLen),
    meaning: truncateStr(docData.meaning, SYNC_LIMITS.maxTextLen),
    sentence: truncateStr(docData.sentence, SYNC_LIMITS.maxTextLen),
    translation: truncateStr(docData.translation, SYNC_LIMITS.maxTextLen),
    clipStart: clamp(Number(docData.clipStart) || 0, 0, SYNC_LIMITS.maxDurationSec),
    clipEnd: clamp(Number(docData.clipEnd) || 0, 0, SYNC_LIMITS.maxDurationSec),
    lessonTitle: truncateStr(docData.lessonTitle, SYNC_LIMITS.maxTitleLen) || 'Synced',
    note: note || undefined,
    createdAt,
    fsrs: sanitizeFsrsCard(docData.fsrs as Partial<FSRSCard> | undefined, createdAt)
  };
}

export function mergeMediaCardLists(
  local: MediaFlashcard[],
  remote: MediaFlashcard[]
): MediaFlashcard[] {
  const map = new Map<string, MediaFlashcard>();
  for (const card of local) {
    if (card && card.token) {
      map.set(card.token, card);
    }
  }
  for (const rCard of remote) {
    if (!rCard || !rCard.token) continue;
    const lCard = map.get(rCard.token);
    if (!lCard) {
      map.set(rCard.token, rCard);
      continue;
    }
    const rLast = rCard.fsrs?.lastReviewAt ?? 0;
    const lLast = lCard.fsrs?.lastReviewAt ?? 0;
    const rReps = rCard.fsrs?.reps ?? 0;
    const lReps = lCard.fsrs?.reps ?? 0;
    const remoteWins = rLast > lLast || (rLast === lLast && rReps > lReps);
    const winner = remoteWins ? rCard : lCard;
    const fallback = remoteWins ? lCard : rCard;
    map.set(rCard.token, {
      ...winner,
      note: winner.note || fallback.note,
      // Always preserve local base64 thumbnail since thumbnails never go to Firestore
      thumbnailDataUrl: lCard.thumbnailDataUrl
    });
  }
  return Array.from(map.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, SYNC_LIMITS.maxMediaCards);
}

// ============================================================================
// 7. BOOKMARKS MERGER & SANITIZER
// ============================================================================
export interface CloudBookmarkPayload {
  ownerId: string;
  bookmarkKey: string;
  lessonId: string;
  lessonTitle: string;
  subtitleId: number;
  start: number;
  end: number;
  text: string;
  translation: string;
  note: string;
  itemCreatedAt: number;
}

export function toCloudBookmarkPayload(ownerId: string, item: SavedSentenceBookmark): CloudBookmarkPayload {
  const lessonId = truncateStr(item.lessonId || 'default', SYNC_LIMITS.maxIdLen) || 'default';
  const subtitleId = clamp(Math.floor(Number(item.subtitleId) || 0), 0, 1000000);
  return {
    ownerId,
    bookmarkKey: truncateStr(item.key || `${lessonId}::${subtitleId}`, SYNC_LIMITS.maxBookmarkKeyLen),
    lessonId,
    lessonTitle: truncateStr(item.lessonTitle || 'Lesson', SYNC_LIMITS.maxTitleLen),
    subtitleId,
    start: clamp(Number(item.start) || 0, 0, SYNC_LIMITS.maxDurationSec),
    end: clamp(Number(item.end) || 0, 0, SYNC_LIMITS.maxDurationSec),
    text: truncateStr(item.text, SYNC_LIMITS.maxTextLen) || '—',
    translation: truncateStr(item.translation || '', SYNC_LIMITS.maxTextLen),
    note: truncateStr(item.note || '', SYNC_LIMITS.maxNoteLen),
    itemCreatedAt: Math.max(0, Math.round(Number(item.createdAt) || Date.now()))
  };
}

export function fromCloudBookmarkDoc(docData: Record<string, unknown>): SavedSentenceBookmark | null {
  const text = truncateStr(docData.text, SYNC_LIMITS.maxTextLen).trim();
  if (!text) return null;
  const lessonId = truncateStr(docData.lessonId, SYNC_LIMITS.maxIdLen) || 'default';
  const subtitleId = clamp(Math.floor(Number(docData.subtitleId) || 0), 0, 1000000);
  const note = truncateStr(docData.note, SYNC_LIMITS.maxNoteLen).trim();
  return {
    key: `${lessonId}::${subtitleId}`,
    lessonId,
    lessonTitle: truncateStr(docData.lessonTitle, SYNC_LIMITS.maxTitleLen) || 'Lesson',
    subtitleId,
    start: clamp(Number(docData.start) || 0, 0, SYNC_LIMITS.maxDurationSec),
    end: clamp(Number(docData.end) || 0, 0, SYNC_LIMITS.maxDurationSec),
    text,
    translation: truncateStr(docData.translation, SYNC_LIMITS.maxTextLen),
    note: note || undefined,
    createdAt: Math.max(0, Math.round(Number(docData.itemCreatedAt) || Date.now()))
  };
}

export function mergeBookmarkLists(
  local: SavedSentenceBookmark[],
  remote: SavedSentenceBookmark[]
): SavedSentenceBookmark[] {
  const map = new Map<string, SavedSentenceBookmark>();
  for (const item of remote) {
    if (item && item.key) map.set(item.key, item);
  }
  for (const item of local) {
    if (!item || !item.key) continue;
    const prev = map.get(item.key);
    map.set(item.key, {
      ...item,
      note: item.note || prev?.note
    });
  }
  return Array.from(map.values())
    .sort((a, b) => b.createdAt - a.createdAt)
    .slice(0, SYNC_LIMITS.maxBookmarks);
}

// ============================================================================
// 8. CUSTOM LESSONS MERGER & SANITIZER (STRIPS blob: URLs!)
// ============================================================================
export interface CloudCustomLessonPayload {
  ownerId: string;
  lessonId: string;
  title: string;
  subtitle: string;
  level: string;
  category: string;
  videoUrl: string;
  coverImage: string;
  inlineSrt: string;
  lineCount: number;
  durationLabel: string;
  durationSec: number;
  mediaKind: 'video' | 'audio' | 'youtube';
  audioFileName: string;
  youtubeVideoId: string;
  youtubeStartSec: number;
  lessonCreatedAt: string;
}

export function toCloudCustomLessonPayload(ownerId: string, lesson: CustomLessonRecord): CloudCustomLessonPayload {
  const docId = normalizeCustomLessonDocId(lesson.id);
  const rawYtId = typeof lesson.youtubeVideoId === 'string' ? lesson.youtubeVideoId.trim() : '';
  const validYtId = YOUTUBE_ID_REGEX.test(rawYtId) ? rawYtId : '';
  const mediaKind: 'video' | 'audio' | 'youtube' =
    lesson.mediaKind === 'youtube' && validYtId
      ? 'youtube'
      : lesson.mediaKind === 'audio'
        ? 'audio'
        : 'video';

  return {
    ownerId,
    lessonId: docId,
    title: truncateStr(lesson.title || 'Custom Lesson', SYNC_LIMITS.maxTitleLen) || 'Custom Lesson',
    subtitle: truncateStr(lesson.subtitle || '', SYNC_LIMITS.maxSubtitleLen),
    level: truncateStr(lesson.level || 'Custom', SYNC_LIMITS.maxLevelLen),
    category: truncateStr(lesson.category || 'My Script', SYNC_LIMITS.maxCategoryLen),
    videoUrl: mediaKind === 'youtube' ? '' : sanitizeHttpUrl(lesson.videoUrl, SYNC_LIMITS.maxUrlLen),
    coverImage: sanitizeHttpUrl(lesson.coverImage, SYNC_LIMITS.maxUrlLen),
    inlineSrt: truncateStr(lesson.inlineSrt || '1\n00:00:00,000 --> 00:00:02,000\n你好', SYNC_LIMITS.maxInlineSrtLen),
    lineCount: clamp(Math.floor(Number(lesson.lineCount) || 1), 1, SYNC_LIMITS.maxLineCount),
    durationLabel: truncateStr(lesson.durationLabel || '', SYNC_LIMITS.maxDurationLabelLen),
    durationSec: clamp(Number(lesson.durationSec) || 0, 0, SYNC_LIMITS.maxDurationSec),
    mediaKind,
    audioFileName: truncateStr(lesson.audioFileName || '', SYNC_LIMITS.maxAudioFileNameLen),
    youtubeVideoId: mediaKind === 'youtube' ? validYtId : '',
    youtubeStartSec:
      mediaKind === 'youtube'
        ? clamp(Math.floor(Number(lesson.youtubeStartSec) || 0), 0, SYNC_LIMITS.maxDurationSec)
        : 0,
    lessonCreatedAt: truncateStr(lesson.createdAt || new Date().toISOString(), 48)
  };
}

export function fromCloudCustomLessonDoc(docData: Record<string, unknown>): CustomLessonRecord | null {
  const id = truncateStr(docData.lessonId, SYNC_LIMITS.maxIdLen).trim();
  const inlineSrt = truncateStr(docData.inlineSrt, SYNC_LIMITS.maxInlineSrtLen);
  if (!id || !inlineSrt) return null;

  const rawYtId = truncateStr(docData.youtubeVideoId, 16).trim();
  const validYtId = YOUTUBE_ID_REGEX.test(rawYtId) ? rawYtId : undefined;
  const mediaKind: 'video' | 'audio' | 'youtube' =
    docData.mediaKind === 'youtube' && validYtId
      ? 'youtube'
      : docData.mediaKind === 'audio'
        ? 'audio'
        : 'video';

  const durationSec = clamp(Number(docData.durationSec) || 0, 0, SYNC_LIMITS.maxDurationSec);
  const ytStart = clamp(Math.floor(Number(docData.youtubeStartSec) || 0), 0, SYNC_LIMITS.maxDurationSec);
  const coverImage = sanitizeHttpUrl(docData.coverImage, SYNC_LIMITS.maxUrlLen);
  const durationLabel = truncateStr(docData.durationLabel, SYNC_LIMITS.maxDurationLabelLen);
  const audioFileName = truncateStr(docData.audioFileName, SYNC_LIMITS.maxAudioFileNameLen);

  return {
    id,
    title: truncateStr(docData.title, SYNC_LIMITS.maxTitleLen) || 'Custom Lesson',
    subtitle: truncateStr(docData.subtitle, SYNC_LIMITS.maxSubtitleLen),
    level: truncateStr(docData.level, SYNC_LIMITS.maxLevelLen) || 'Custom',
    category: truncateStr(docData.category, SYNC_LIMITS.maxCategoryLen) || 'My Script',
    videoUrl: mediaKind === 'youtube' ? '' : sanitizeHttpUrl(docData.videoUrl, SYNC_LIMITS.maxUrlLen),
    coverImage: coverImage || undefined,
    inlineSrt,
    lineCount: clamp(Math.floor(Number(docData.lineCount) || 1), 1, SYNC_LIMITS.maxLineCount),
    durationLabel: durationLabel || undefined,
    durationSec: durationSec > 0 ? durationSec : undefined,
    mediaKind,
    audioFileName: audioFileName || undefined,
    youtubeVideoId: validYtId,
    youtubeStartSec: mediaKind === 'youtube' && ytStart > 0 ? ytStart : undefined,
    isCustom: true,
    createdAt: truncateStr(docData.lessonCreatedAt, 48) || new Date().toISOString()
  };
}

export function mergeCustomLessonLists(
  local: CustomLessonRecord[],
  remote: CustomLessonRecord[]
): CustomLessonRecord[] {
  const map = new Map<string, CustomLessonRecord>();
  for (const r of remote) {
    if (r && r.id) map.set(r.id, r);
  }
  for (const l of local) {
    if (!l || !l.id) continue;
    map.set(l.id, l);
  }
  return Array.from(map.values())
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .slice(0, SYNC_LIMITS.maxCustomLessons);
}
