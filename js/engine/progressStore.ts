/**
 * PURPOSE: Persistent Learner Mastery, Streak, Daily Goal & Backup Engine (Phase 10).
 * WHY THIS EXISTS: Tracks real study activity (active minutes, FSRS reviews, words encountered,
 *                  daily streaks, HSK mastery distribution) in localStorage with full JSON
 *                  export/import portability so learners keep progress across devices.
 */

import { dictionaryEngine } from '../dictionaryEngine.ts';
import { learningMemory } from '../learningMemory.ts';
import { mediaCardStore, MediaFlashcard } from './mediaCardStore.ts';
import { customLessonStore, CustomLessonRecord } from './customLessonStore.ts';
import { wordStatusStore, WordStatus } from './wordStatusStore.ts';
import { TonePairStat, toneStatsStore } from './toneStatsStore.ts';
import { wordNotesStore } from './wordNotesStore.ts';
import { bookmarkStore, SavedSentenceBookmark } from './bookmarkStore.ts';
import { computeHskBands, HskBandMetrics, HskSystem } from './hskBands.ts';
import { SubtitleTimingConfig, subtitleTimingStore } from './subtitleTimingOffset.ts';
import { getAutoloadDemoPreference, setAutoloadDemoPreference } from './demoStartupPrefs.ts';
import { clamp, readStorageJson, writeStorageJson } from './sharedUtils.ts';

const STORAGE_KEY = 'linguaplay_progress_v1';

export interface DailyActivity {
  date: string; // YYYY-MM-DD local date
  reviews: number;
  wordsInspected: number;
  studySeconds: number;
  lessonsOpened: number;
  charsImmersed?: number;
  wordsMastered?: number;
  drillsCompleted?: number;
}

export interface LessonWatchProgress {
  lessonId: string;
  lastTimeSec: number;
  durationSec: number;
  percent: number;
  updatedAt: number;
}

export interface ProgressSnapshot {
  dailyGoalReviews: number;
  dailyGoalMinutes: number;
  activityByDate: Record<string, DailyActivity>;
  completedLessonIds: string[];
  lastActiveDate: string | null;
  lessonProgress: Record<string, LessonWatchProgress>;
}

export type HSKBandProgress = HskBandMetrics;

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  progress: ProgressSnapshot;
  mediaCards: MediaFlashcard[];
  customLessons?: CustomLessonRecord[];
  wordStatuses?: Record<string, WordStatus>;
  toneStats?: Record<string, TonePairStat>;
  wordNotes?: Record<string, string>;
  bookmarks?: SavedSentenceBookmark[];
  subtitleSync?: Record<string, SubtitleTimingConfig>;
  preferences?: {
    autoloadDemo?: boolean;
  };
}

function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getEmptyDay(date: string): DailyActivity {
  return {
    date,
    reviews: 0,
    wordsInspected: 0,
    studySeconds: 0,
    lessonsOpened: 0,
    charsImmersed: 0,
    wordsMastered: 0,
    drillsCompleted: 0
  };
}

class ProgressStore {
  private state: ProgressSnapshot;
  private listeners: Array<() => void> = [];

  constructor() {
    this.state = this.load();
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('linguaplay:words-mastered', (e: Event) => {
        const count = Number((e as CustomEvent<{ count?: number }>).detail?.count || 0);
        if (count > 0) {
          this.recordWordsMastered(count);
        }
      });
    }
  }

  private load(): ProgressSnapshot {
    const fallback: ProgressSnapshot = {
      dailyGoalReviews: 15,
      dailyGoalMinutes: 10,
      activityByDate: {},
      completedLessonIds: [],
      lastActiveDate: null,
      lessonProgress: {}
    };

    const parsed = readStorageJson<Partial<ProgressSnapshot> | null>(STORAGE_KEY, null);
    if (!parsed || typeof parsed !== 'object') return fallback;
    return {
      dailyGoalReviews: typeof parsed.dailyGoalReviews === 'number' ? parsed.dailyGoalReviews : 15,
      dailyGoalMinutes: typeof parsed.dailyGoalMinutes === 'number' ? parsed.dailyGoalMinutes : 10,
      activityByDate: parsed.activityByDate && typeof parsed.activityByDate === 'object' ? parsed.activityByDate : {},
      completedLessonIds: Array.isArray(parsed.completedLessonIds) ? parsed.completedLessonIds : [],
      lastActiveDate: typeof parsed.lastActiveDate === 'string' ? parsed.lastActiveDate : null,
      lessonProgress:
        parsed.lessonProgress && typeof parsed.lessonProgress === 'object' ? parsed.lessonProgress : {}
    };
  }

  private save() {
    writeStorageJson(STORAGE_KEY, this.state);
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private ensureToday(): DailyActivity {
    const key = getLocalDateKey();
    if (!this.state.activityByDate[key]) {
      this.state.activityByDate[key] = getEmptyDay(key);
    }
    this.state.lastActiveDate = key;
    return this.state.activityByDate[key];
  }

  recordWordInspect() {
    const today = this.ensureToday();
    today.wordsInspected += 1;
    this.save();
  }

  recordReview() {
    const today = this.ensureToday();
    today.reviews += 1;
    this.save();
  }

  recordStudySeconds(seconds: number) {
    if (seconds <= 0 || !Number.isFinite(seconds)) return;
    const today = this.ensureToday();
    today.studySeconds += Math.round(seconds);
    this.save();
  }

  recordCharsImmersed(count: number) {
    if (count <= 0 || !Number.isFinite(count)) return;
    const today = this.ensureToday();
    today.charsImmersed = (today.charsImmersed || 0) + Math.round(count);
    this.save();
  }

  recordWordMastered() {
    this.recordWordsMastered(1);
  }

  recordWordsMastered(count: number) {
    if (count <= 0 || !Number.isFinite(count)) return;
    const today = this.ensureToday();
    today.wordsMastered = (today.wordsMastered || 0) + Math.round(count);
    this.save();
  }

  recordDrillCompleted() {
    const today = this.ensureToday();
    today.drillsCompleted = (today.drillsCompleted || 0) + 1;
    this.save();
  }

  recordLessonOpened(lessonId: string) {
    const today = this.ensureToday();
    today.lessonsOpened += 1;
    if (lessonId && !this.state.completedLessonIds.includes(lessonId)) {
      this.state.completedLessonIds.push(lessonId);
    }
    this.save();
  }

  recordLessonProgress(lessonId: string, currentTimeSec: number, durationSec: number) {
    if (!lessonId || !Number.isFinite(currentTimeSec) || !Number.isFinite(durationSec) || durationSec <= 0) {
      return;
    }
    const clampedTime = Math.max(0, Math.min(durationSec, currentTimeSec));
    const percent = Math.max(0, Math.min(100, Math.round((clampedTime / durationSec) * 100)));
    const prev = this.state.lessonProgress[lessonId];
    if (prev && Math.abs(prev.lastTimeSec - clampedTime) < 3 && prev.percent === percent) {
      return;
    }
    this.state.lessonProgress[lessonId] = {
      lessonId,
      lastTimeSec: Math.round(clampedTime),
      durationSec: Math.round(durationSec),
      percent,
      updatedAt: Date.now()
    };
    this.save();
  }

  getLessonProgress(lessonId: string): LessonWatchProgress | null {
    return this.state.lessonProgress[lessonId] || null;
  }

  setDailyGoals(reviews: number, minutes: number) {
    this.state.dailyGoalReviews = Math.max(5, Math.min(200, Math.round(reviews)));
    this.state.dailyGoalMinutes = Math.max(5, Math.min(180, Math.round(minutes)));
    this.save();
  }

  getSnapshot(): ProgressSnapshot {
    return this.state;
  }

  getTodayActivity(): DailyActivity {
    const key = getLocalDateKey();
    return this.state.activityByDate[key] || getEmptyDay(key);
  }

  getCurrentStreak(): number {
    let streak = 0;
    const cursor = new Date();

    for (let i = 0; i < 365; i++) {
      const key = getLocalDateKey(cursor);
      const day = this.state.activityByDate[key];
      const hasActivity =
        day && (day.reviews > 0 || day.wordsInspected > 0 || day.studySeconds >= 30 || day.lessonsOpened > 0);

      if (hasActivity) {
        streak += 1;
      } else if (i === 0) {
        // Today hasn't had activity yet; check if yesterday keeps the streak alive
      } else {
        break;
      }
      cursor.setDate(cursor.getDate() - 1);
    }
    return streak;
  }

  getLongestStreak(): number {
    const activeKeys = Object.entries(this.state.activityByDate)
      .filter(
        ([, day]) =>
          day &&
          (day.reviews > 0 ||
            day.wordsInspected > 0 ||
            day.studySeconds >= 30 ||
            day.lessonsOpened > 0 ||
            (day.charsImmersed || 0) > 0)
      )
      .map(([k]) => k)
      .sort();

    if (activeKeys.length === 0) return 0;

    let best = 1;
    let run = 1;
    for (let i = 1; i < activeKeys.length; i++) {
      const prev = new Date(`${activeKeys[i - 1]}T00:00:00`);
      const curr = new Date(`${activeKeys[i]}T00:00:00`);
      const diffDays = Math.round((curr.getTime() - prev.getTime()) / (24 * 60 * 60 * 1000));
      if (diffDays === 1) {
        run += 1;
        if (run > best) best = run;
      } else if (diffDays > 1) {
        run = 1;
      }
    }
    return Math.max(best, this.getCurrentStreak());
  }

  getLifetimeTotals(): {
    totalReviews: number;
    totalMinutes: number;
    totalCharsImmersed: number;
    totalWordsMastered: number;
    totalDaysActive: number;
  } {
    let totalReviews = 0;
    let totalSeconds = 0;
    let totalCharsImmersed = 0;
    let totalWordsMastered = 0;
    let totalDaysActive = 0;

    for (const day of Object.values(this.state.activityByDate)) {
      if (!day) continue;
      totalReviews += day.reviews || 0;
      totalSeconds += day.studySeconds || 0;
      totalCharsImmersed += day.charsImmersed || 0;
      totalWordsMastered += day.wordsMastered || 0;
      if (
        day.reviews > 0 ||
        day.wordsInspected > 0 ||
        day.studySeconds >= 30 ||
        day.lessonsOpened > 0 ||
        (day.charsImmersed || 0) > 0
      ) {
        totalDaysActive += 1;
      }
    }

    return {
      totalReviews,
      totalMinutes: Math.round(totalSeconds / 60),
      totalCharsImmersed,
      totalWordsMastered,
      totalDaysActive
    };
  }

  getLast7Days(): Array<{
    key: string;
    shortLabel: string;
    reviews: number;
    words: number;
    minutes: number;
    wordsMastered: number;
  }> {
    const days: Array<{
      key: string;
      shortLabel: string;
      reviews: number;
      words: number;
      minutes: number;
      wordsMastered: number;
    }> = [];
    const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const now = new Date();

    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now);
      d.setDate(now.getDate() - offset);
      const key = getLocalDateKey(d);
      const act = this.state.activityByDate[key];
      days.push({
        key,
        shortLabel: offset === 0 ? 'Today' : weekdayNames[d.getDay()],
        reviews: act?.reviews || 0,
        words: act?.wordsInspected || 0,
        minutes: Math.round((act?.studySeconds || 0) / 60),
        wordsMastered: act?.wordsMastered || 0
      });
    }
    return days;
  }

  getHeatmapDays(totalDays = 84): Array<{
    key: string;
    label: string;
    reviews: number;
    words: number;
    minutes: number;
    score: number;
    level: 0 | 1 | 2 | 3 | 4;
    isToday: boolean;
  }> {
    const out: Array<{
      key: string;
      label: string;
      reviews: number;
      words: number;
      minutes: number;
      score: number;
      level: 0 | 1 | 2 | 3 | 4;
      isToday: boolean;
    }> = [];
    const now = new Date();
    const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    for (let offset = totalDays - 1; offset >= 0; offset--) {
      const d = new Date(now);
      d.setDate(now.getDate() - offset);
      const key = getLocalDateKey(d);
      const act = this.state.activityByDate[key];
      const reviews = act?.reviews || 0;
      const words = act?.wordsInspected || 0;
      const minutes = Math.round((act?.studySeconds || 0) / 60);
      const score = reviews * 2 + words + minutes * 2 + (act?.lessonsOpened || 0) * 3;

      let level: 0 | 1 | 2 | 3 | 4 = 0;
      if (score >= 45) level = 4;
      else if (score >= 22) level = 3;
      else if (score >= 8) level = 2;
      else if (score > 0) level = 1;

      out.push({
        key,
        label: `${monthNames[d.getMonth()]} ${d.getDate()}`,
        reviews,
        words,
        minutes,
        score,
        level,
        isToday: offset === 0
      });
    }
    return out;
  }

  getHSKBreakdown(system: HskSystem = 'hsk2'): HSKBandProgress[] {
    const cards = mediaCardStore.getAllCards();
    const savedCardTokens: string[] = [];
    const masteredCardTokens: string[] = [];
    for (let i = 0; i < cards.length; i++) {
      const card = cards[i];
      savedCardTokens.push(card.token);
      if (card.fsrs.state === 'review' && card.fsrs.stability >= 5) {
        masteredCardTokens.push(card.token);
      }
    }

    const encounteredTokens: string[] = [];
    Object.values(learningMemory.getAllMemory()).forEach((rec) => {
      if (rec.encounterCount > 0 || rec.saveCount > 0 || rec.reviewCount > 0) {
        encounteredTokens.push(rec.token);
      }
    });

    return computeHskBands({
      wordStatuses: wordStatusStore.exportMap(),
      encounteredTokens,
      savedCardTokens,
      masteredCardTokens,
      lookupEntryHsk: (token) => dictionaryEngine.getEntry(token).entry?.hsk,
      system
    });
  }

  exportBackupJSON(): string {
    const payload: BackupPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      progress: this.state,
      mediaCards: mediaCardStore.getAllCards(),
      customLessons: customLessonStore.getAll(),
      wordStatuses: wordStatusStore.exportMap(),
      toneStats: toneStatsStore.exportMap(),
      wordNotes: wordNotesStore.exportMap(),
      bookmarks: bookmarkStore.getAll(),
      subtitleSync: subtitleTimingStore.exportMap(),
      preferences: {
        autoloadDemo: getAutoloadDemoPreference()
      }
    };
    return JSON.stringify(payload, null, 2);
  }

  importBackupJSON(jsonText: string): { importedCards: number; importedDays: number } {
    const parsed = JSON.parse(jsonText) as Partial<BackupPayload>;
    if (!parsed || parsed.version !== 1) {
      throw new Error('Unrecognized LinguaPlay backup file format.');
    }

    let importedDays = 0;
    if (parsed.progress?.activityByDate && typeof parsed.progress.activityByDate === 'object') {
      for (const [dateKey, day] of Object.entries(parsed.progress.activityByDate)) {
        if (!day || typeof day !== 'object') continue;
        const existing = this.state.activityByDate[dateKey];
        if (!existing) {
          this.state.activityByDate[dateKey] = {
            date: dateKey,
            reviews: Number(day.reviews) || 0,
            wordsInspected: Number(day.wordsInspected) || 0,
            studySeconds: Number(day.studySeconds) || 0,
            lessonsOpened: Number(day.lessonsOpened) || 0,
            charsImmersed: Number(day.charsImmersed) || 0,
            wordsMastered: Number(day.wordsMastered) || 0,
            drillsCompleted: Number(day.drillsCompleted) || 0
          };
          importedDays += 1;
        } else {
          existing.reviews = Math.max(existing.reviews, Number(day.reviews) || 0);
          existing.wordsInspected = Math.max(existing.wordsInspected, Number(day.wordsInspected) || 0);
          existing.studySeconds = Math.max(existing.studySeconds, Number(day.studySeconds) || 0);
          existing.lessonsOpened = Math.max(existing.lessonsOpened, Number(day.lessonsOpened) || 0);
          existing.charsImmersed = Math.max(existing.charsImmersed || 0, Number(day.charsImmersed) || 0);
          existing.wordsMastered = Math.max(existing.wordsMastered || 0, Number(day.wordsMastered) || 0);
          existing.drillsCompleted = Math.max(existing.drillsCompleted || 0, Number(day.drillsCompleted) || 0);
        }
      }
    }

    if (typeof parsed.progress?.dailyGoalReviews === 'number' && Number.isFinite(parsed.progress.dailyGoalReviews)) {
      this.state.dailyGoalReviews = clamp(Math.round(parsed.progress.dailyGoalReviews), 1, 500);
    }
    if (typeof parsed.progress?.dailyGoalMinutes === 'number' && Number.isFinite(parsed.progress.dailyGoalMinutes)) {
      this.state.dailyGoalMinutes = clamp(Math.round(parsed.progress.dailyGoalMinutes), 1, 480);
    }

    if (Array.isArray(parsed.progress?.completedLessonIds)) {
      const merged = new Set(this.state.completedLessonIds);
      for (const id of parsed.progress.completedLessonIds) {
        if (typeof id === 'string' && id.trim().length > 0) {
          merged.add(id.trim());
        }
      }
      this.state.completedLessonIds = Array.from(merged);
    }

    if (
      typeof parsed.progress?.lastActiveDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.progress.lastActiveDate)
    ) {
      if (!this.state.lastActiveDate || parsed.progress.lastActiveDate > this.state.lastActiveDate) {
        this.state.lastActiveDate = parsed.progress.lastActiveDate;
      }
    }

    if (parsed.progress?.lessonProgress && typeof parsed.progress.lessonProgress === 'object') {
      if (!this.state.lessonProgress) {
        this.state.lessonProgress = {};
      }
      for (const [key, rawEntry] of Object.entries(parsed.progress.lessonProgress)) {
        if (!rawEntry || typeof rawEntry !== 'object') continue;
        const lessonId = typeof rawEntry.lessonId === 'string' && rawEntry.lessonId.trim() ? rawEntry.lessonId : key;
        if (!lessonId) continue;
        const durationSec = Math.max(0, Number(rawEntry.durationSec) || 0);
        const lastTimeSec = Math.max(0, Number(rawEntry.lastTimeSec) || 0);
        const percent = clamp(Math.round(Number(rawEntry.percent) || 0), 0, 100);
        const updatedAt = Math.max(0, Number(rawEntry.updatedAt) || 0);
        const existing = this.state.lessonProgress[lessonId];
        if (!existing || updatedAt > existing.updatedAt || (updatedAt === existing.updatedAt && percent > existing.percent)) {
          this.state.lessonProgress[lessonId] = {
            lessonId,
            lastTimeSec,
            durationSec,
            percent,
            updatedAt
          };
        }
      }
    }

    let importedCards = 0;
    if (Array.isArray(parsed.mediaCards)) {
      importedCards = mediaCardStore.importCards(parsed.mediaCards);
    }

    if (Array.isArray(parsed.customLessons)) {
      customLessonStore.importLessons(parsed.customLessons);
    }

    if (parsed.wordStatuses && typeof parsed.wordStatuses === 'object') {
      wordStatusStore.importMap(parsed.wordStatuses);
    }

    if (parsed.toneStats && typeof parsed.toneStats === 'object') {
      toneStatsStore.importMap(parsed.toneStats);
    }

    if (parsed.wordNotes && typeof parsed.wordNotes === 'object') {
      wordNotesStore.importMap(parsed.wordNotes);
    }

    if (Array.isArray(parsed.bookmarks)) {
      bookmarkStore.importItems(parsed.bookmarks);
    }

    if (parsed.subtitleSync && typeof parsed.subtitleSync === 'object') {
      subtitleTimingStore.importMap(parsed.subtitleSync);
    }

    if (typeof parsed.preferences?.autoloadDemo === 'boolean') {
      setAutoloadDemoPreference(parsed.preferences.autoloadDemo);
    }

    this.save();
    return { importedCards, importedDays };
  }

  applyMergedSnapshot(merged: ProgressSnapshot): boolean {
    if (!merged || typeof merged !== 'object') return false;
    if (JSON.stringify(this.state) === JSON.stringify(merged)) {
      return false;
    }
    this.state = merged;
    this.save();
    return true;
  }

  resetAll() {
    this.state = {
      dailyGoalReviews: 15,
      dailyGoalMinutes: 10,
      activityByDate: {},
      completedLessonIds: [],
      lastActiveDate: null,
      lessonProgress: {}
    };
    this.save();
  }
}

export const progressStore = new ProgressStore();
