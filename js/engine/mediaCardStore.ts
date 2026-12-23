/**
 * PURPOSE: Media-Rich Context Flashcard Store & Anki Exporter (Phase 7).
 * WHY THIS EXISTS: Automatically captures sentence context, translation, clip timestamps,
 *                  optional video frame snapshot, and FSRS schedule whenever a learner saves a word.
 */

import {
  createNewFSRSCard,
  FSRSCard,
  FSRSRating,
  isCardDue,
  scheduleFSRSReview
} from './fsrsEngine.ts';
import { wordNotesStore } from './wordNotesStore.ts';
import { getActiveMediaAdapter } from './mediaPlaybackAdapter.ts';

export interface MediaFlashcard {
  token: string;
  pinyin: string;
  meaning: string;
  sentence: string;
  translation: string;
  clipStart: number;
  clipEnd: number;
  lessonTitle: string;
  thumbnailDataUrl?: string;
  note?: string;
  createdAt: number;
  fsrs: FSRSCard;
}

const STORAGE_KEY = 'linguaplay_media_cards_v2';

export function captureVideoThumbnail(video: HTMLVideoElement | null): string | undefined {
  const activeAdapter = getActiveMediaAdapter();
  if (activeAdapter && !activeAdapter.canCaptureFrame()) {
    return undefined;
  }
  if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
    return undefined;
  }
  try {
    const canvas = document.createElement('canvas');
    const targetW = 240;
    const targetH = Math.round((video.videoHeight / video.videoWidth) * targetW);
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.drawImage(video, 0, 0, targetW, targetH);
    return canvas.toDataURL('image/jpeg', 0.65);
  } catch {
    // Gracefully skip if cross-origin video taints canvas
    return undefined;
  }
}

class MediaCardStore {
  private cards: Map<string, MediaFlashcard> = new Map();
  private listeners: Array<() => void> = [];

  constructor() {
    this.load();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private load() {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as MediaFlashcard[];
      if (Array.isArray(parsed)) {
        parsed.forEach((c) => {
          if (c && c.token) {
            this.cards.set(c.token, {
              ...c,
              fsrs: c.fsrs || createNewFSRSCard(c.createdAt || Date.now())
            });
          }
        });
      }
    } catch {
      // Ignore corrupted local cache
    }
  }

  private save() {
    if (typeof localStorage === 'undefined') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Array.from(this.cards.values())));
    } catch {
      // Quota or private mode fallback: drop thumbnails and retry
      try {
        const lean = Array.from(this.cards.values()).map((c) => ({
          ...c,
          thumbnailDataUrl: undefined
        }));
        localStorage.setItem(STORAGE_KEY, JSON.stringify(lean));
      } catch {
        // Ignore
      }
    }
    this.listeners.forEach((fn) => fn());
  }

  upsertCard(input: Omit<MediaFlashcard, 'createdAt' | 'fsrs'>): MediaFlashcard {
    const existing = this.cards.get(input.token);
    const syncedNote =
      input.note !== undefined
        ? input.note
        : existing?.note || wordNotesStore.getNote(input.token) || undefined;
    const card: MediaFlashcard = {
      ...input,
      note: syncedNote,
      createdAt: existing?.createdAt || Date.now(),
      fsrs: existing?.fsrs || createNewFSRSCard(Date.now())
    };
    this.cards.set(input.token, card);
    this.save();
    return card;
  }

  updateNote(token: string, note: string) {
    wordNotesStore.setNote(token, note);
    const card = this.cards.get(token);
    if (!card) return;
    card.note = note.trim() || undefined;
    this.cards.set(token, card);
    this.save();
  }

  removeCard(token: string) {
    this.cards.delete(token);
    this.save();
  }

  clearAll() {
    this.cards.clear();
    this.save();
  }

  getCard(token: string): MediaFlashcard | undefined {
    return this.cards.get(token);
  }

  getAllCards(): MediaFlashcard[] {
    return Array.from(this.cards.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  getSavedTokens(): Set<string> {
    return new Set(this.cards.keys());
  }

  getDueCards(now: number = Date.now()): MediaFlashcard[] {
    return this.getAllCards()
      .filter((c) => isCardDue(c.fsrs, now))
      .sort((a, b) => a.fsrs.dueAt - b.fsrs.dueAt);
  }

  reviewCard(token: string, rating: FSRSRating, now: number = Date.now()): MediaFlashcard | null {
    const card = this.cards.get(token);
    if (!card) return null;
    const { card: nextFsrs } = scheduleFSRSReview(card.fsrs, rating, now);
    const updated: MediaFlashcard = { ...card, fsrs: nextFsrs };
    this.cards.set(token, updated);
    this.save();
    return updated;
  }

  importCards(incoming: MediaFlashcard[]): number {
    let addedOrUpdated = 0;
    for (const raw of incoming) {
      if (!raw || typeof raw.token !== 'string' || !raw.token.trim()) continue;
      const existing = this.cards.get(raw.token);
      if (!existing || (raw.fsrs?.reps || 0) >= (existing.fsrs?.reps || 0)) {
        this.cards.set(raw.token, {
          token: raw.token,
          pinyin: raw.pinyin || '',
          meaning: raw.meaning || '',
          sentence: raw.sentence || '',
          translation: raw.translation || '',
          clipStart: Number(raw.clipStart) || 0,
          clipEnd: Number(raw.clipEnd) || 0,
          lessonTitle: raw.lessonTitle || 'Imported',
          thumbnailDataUrl: raw.thumbnailDataUrl,
          note: typeof raw.note === 'string' ? raw.note : undefined,
          createdAt: Number(raw.createdAt) || Date.now(),
          fsrs: raw.fsrs || createNewFSRSCard(Date.now())
        });
        addedOrUpdated += 1;
      }
    }
    this.save();
    return addedOrUpdated;
  }

  applyMergedCards(merged: MediaFlashcard[]): boolean {
    if (!Array.isArray(merged)) return false;
    let changed = false;
    for (const card of merged) {
      if (!card || typeof card.token !== 'string' || !card.token.trim()) continue;
      const existing = this.cards.get(card.token);
      const next: MediaFlashcard = {
        ...card,
        thumbnailDataUrl: card.thumbnailDataUrl || existing?.thumbnailDataUrl
      };
      if (!existing || JSON.stringify({ ...existing, thumbnailDataUrl: undefined }) !== JSON.stringify({ ...next, thumbnailDataUrl: undefined })) {
        this.cards.set(card.token, next);
        changed = true;
      }
    }
    if (changed) {
      this.save();
    }
    return changed;
  }

  getForecast7Days(now: number = Date.now()): Array<{ label: string; count: number; isToday: boolean }> {
    const MS_DAY = 24 * 60 * 60 * 1000;
    const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const startOfToday = new Date(now);
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const counts = [0, 0, 0, 0, 0, 0, 0];

    for (const card of this.cards.values()) {
      if (card.fsrs.dueAt <= now || card.fsrs.dueAt < todayMs + MS_DAY) {
        counts[0] += 1;
      } else {
        const diffDays = Math.floor((card.fsrs.dueAt - todayMs) / MS_DAY);
        if (diffDays >= 1 && diffDays < 7) {
          counts[diffDays] += 1;
        }
      }
    }

    return counts.map((count, offset) => {
      const d = new Date(todayMs + offset * MS_DAY);
      return {
        label: offset === 0 ? 'Today' : weekday[d.getDay()],
        count,
        isToday: offset === 0
      };
    });
  }

  exportAnkiTSV(): string {
    const clean = (s: string) => (s || '').replace(/[\t\r\n]+/g, ' ').trim();
    const header =
      '#separator:tab\n#html:false\n#columns:Word\tPinyin\tMeaning\tContextSentence\tTranslation\tLesson\tNote\n';
    const rows = this.getAllCards().map(
      (c) =>
        `${clean(c.token)}\t${clean(c.pinyin)}\t${clean(c.meaning)}\t${clean(c.sentence)}\t${clean(c.translation)}\t${clean(c.lessonTitle)}\t${clean(c.note || '')}`
    );
    return header + rows.join('\n');
  }
}

export const mediaCardStore = new MediaCardStore();
