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

const STORAGE_KEY = 'linguaplay_progress_v1';

export interface DailyActivity {
  date: string; // YYYY-MM-DD local date
  reviews: number;
  wordsInspected: number;
  studySeconds: number;
  lessonsOpened: number;
}

export interface ProgressSnapshot {
  dailyGoalReviews: number;
  dailyGoalMinutes: number;
  activityByDate: Record<string, DailyActivity>;
  completedLessonIds: string[];
  lastActiveDate: string | null;
}

export interface HSKBandProgress {
  level: number;
  label: string;
  encountered: number;
  saved: number;
  mastered: number;
  targetBenchmark: number;
}

export interface BackupPayload {
  version: 1;
  exportedAt: string;
  progress: ProgressSnapshot;
  mediaCards: MediaFlashcard[];
  customLessons?: CustomLessonRecord[];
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
    lessonsOpened: 0
  };
}

class ProgressStore {
  private state: ProgressSnapshot;
  private listeners: Array<() => void> = [];

  constructor() {
    this.state = this.load();
  }

  private load(): ProgressSnapshot {
    const fallback: ProgressSnapshot = {
      dailyGoalReviews: 15,
      dailyGoalMinutes: 10,
      activityByDate: {},
      completedLessonIds: [],
      lastActiveDate: null
    };

    if (typeof window === 'undefined' || !window.localStorage) return fallback;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw) as Partial<ProgressSnapshot>;
      return {
        dailyGoalReviews: typeof parsed.dailyGoalReviews === 'number' ? parsed.dailyGoalReviews : 15,
        dailyGoalMinutes: typeof parsed.dailyGoalMinutes === 'number' ? parsed.dailyGoalMinutes : 10,
        activityByDate: parsed.activityByDate && typeof parsed.activityByDate === 'object' ? parsed.activityByDate : {},
        completedLessonIds: Array.isArray(parsed.completedLessonIds) ? parsed.completedLessonIds : [],
        lastActiveDate: typeof parsed.lastActiveDate === 'string' ? parsed.lastActiveDate : null
      };
    } catch {
      return fallback;
    }
  }

  private save() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage quota errors
    }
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

  recordLessonOpened(lessonId: string) {
    const today = this.ensureToday();
    today.lessonsOpened += 1;
    if (lessonId && !this.state.completedLessonIds.includes(lessonId)) {
      this.state.completedLessonIds.push(lessonId);
    }
    this.save();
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

  getLast7Days(): Array<{ key: string; shortLabel: string; reviews: number; words: number; minutes: number }> {
    const days: Array<{ key: string; shortLabel: string; reviews: number; words: number; minutes: number }> = [];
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
        minutes: Math.round((act?.studySeconds || 0) / 60)
      });
    }
    return days;
  }

  getHSKBreakdown(): HSKBandProgress[] {
    const targets: Record<number, number> = { 1: 150, 2: 150, 3: 300, 4: 600 };
    const bands = new Map<number, HSKBandProgress>();
    for (let lvl = 1; lvl <= 4; lvl++) {
      bands.set(lvl, {
        level: lvl,
        label: `HSK ${lvl}`,
        encountered: 0,
        saved: 0,
        mastered: 0,
        targetBenchmark: targets[lvl]
      });
    }

    const cards = mediaCardStore.getAllCards();
    const cardMap = new Map<string, MediaFlashcard>();
    cards.forEach((c) => cardMap.set(c.token, c));

    const seenTokens = new Set<string>();
    Object.values(learningMemory.getAllMemory()).forEach((rec) => {
      if (rec.encounterCount > 0 || rec.saveCount > 0 || rec.reviewCount > 0) {
        seenTokens.add(rec.token);
      }
    });
    cards.forEach((c) => seenTokens.add(c.token));

    seenTokens.forEach((token) => {
      const entry = dictionaryEngine.getEntry(token).entry;
      const hsk = entry?.hsk;
      if (!hsk || hsk < 1 || hsk > 4) return;
      const band = bands.get(hsk);
      if (!band) return;

      band.encountered += 1;
      const card = cardMap.get(token);
      if (card) {
        band.saved += 1;
        if (card.fsrs.state === 'review' && card.fsrs.stability >= 5) {
          band.mastered += 1;
        }
      }
    });

    return Array.from(bands.values());
  }

  exportBackupJSON(): string {
    const payload: BackupPayload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      progress: this.state,
      mediaCards: mediaCardStore.getAllCards(),
      customLessons: customLessonStore.getAll()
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
            lessonsOpened: Number(day.lessonsOpened) || 0
          };
          importedDays += 1;
        } else {
          existing.reviews = Math.max(existing.reviews, Number(day.reviews) || 0);
          existing.wordsInspected = Math.max(existing.wordsInspected, Number(day.wordsInspected) || 0);
          existing.studySeconds = Math.max(existing.studySeconds, Number(day.studySeconds) || 0);
          existing.lessonsOpened = Math.max(existing.lessonsOpened, Number(day.lessonsOpened) || 0);
        }
      }
    }

    if (typeof parsed.progress?.dailyGoalReviews === 'number') {
      this.state.dailyGoalReviews = parsed.progress.dailyGoalReviews;
    }
    if (typeof parsed.progress?.dailyGoalMinutes === 'number') {
      this.state.dailyGoalMinutes = parsed.progress.dailyGoalMinutes;
    }

    let importedCards = 0;
    if (Array.isArray(parsed.mediaCards)) {
      importedCards = mediaCardStore.importCards(parsed.mediaCards);
    }

    if (Array.isArray(parsed.customLessons)) {
      customLessonStore.importLessons(parsed.customLessons);
    }

    this.save();
    return { importedCards, importedDays };
  }
}

export const progressStore = new ProgressStore();
