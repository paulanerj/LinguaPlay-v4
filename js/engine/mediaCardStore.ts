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
  createdAt: number;
  fsrs: FSRSCard;
}

const STORAGE_KEY = 'linguaplay_media_cards_v2';

export function captureVideoThumbnail(video: HTMLVideoElement | null): string | undefined {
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

  constructor() {
    this.load();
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
  }

  upsertCard(input: Omit<MediaFlashcard, 'createdAt' | 'fsrs'>): MediaFlashcard {
    const existing = this.cards.get(input.token);
    const card: MediaFlashcard = {
      ...input,
      createdAt: existing?.createdAt || Date.now(),
      fsrs: existing?.fsrs || createNewFSRSCard(Date.now())
    };
    this.cards.set(input.token, card);
    this.save();
    return card;
  }

  removeCard(token: string) {
    this.cards.delete(token);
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
          createdAt: Number(raw.createdAt) || Date.now(),
          fsrs: raw.fsrs || createNewFSRSCard(Date.now())
        });
        addedOrUpdated += 1;
      }
    }
    this.save();
    return addedOrUpdated;
  }

  exportAnkiTSV(): string {
    const clean = (s: string) => (s || '').replace(/[\t\r\n]+/g, ' ').trim();
    const header = '#separator:tab\n#html:false\n#columns:Word\tPinyin\tMeaning\tContextSentence\tTranslation\tLesson\n';
    const rows = this.getAllCards().map(
      (c) =>
        `${clean(c.token)}\t${clean(c.pinyin)}\t${clean(c.meaning)}\t${clean(c.sentence)}\t${clean(c.translation)}\t${clean(c.lessonTitle)}`
    );
    return header + rows.join('\n');
  }
}

export const mediaCardStore = new MediaCardStore();
