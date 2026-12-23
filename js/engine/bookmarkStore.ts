/**
 * PURPOSE: Persistent Lesson-Aware Subtitle Bookmark & Study Clip Store (Phase 41).
 * WHY THIS EXISTS: Stores bookmarked sentences with their lesson context, clip timestamps,
 *                  translation, and personal note so learners can replay favorite film lines
 *                  across sessions and back them up in JSON exports.
 */

import { readStorageJson, writeStorageJson } from './sharedUtils.ts';

const STORAGE_KEY = 'linguaplay_sentence_bookmarks_v1';

export interface SavedSentenceBookmark {
  key: string; // `${lessonId}::${subtitleId}`
  lessonId: string;
  lessonTitle: string;
  subtitleId: number;
  start: number;
  end: number;
  text: string;
  translation: string;
  note?: string;
  createdAt: number;
}

class BookmarkStore {
  private items: Map<string, SavedSentenceBookmark> = new Map();
  private listeners: Array<() => void> = [];

  constructor() {
    this.load();
  }

  private makeKey(lessonId: string, subtitleId: number): string {
    return `${lessonId || 'default'}::${subtitleId}`;
  }

  private load() {
    const arr = readStorageJson<SavedSentenceBookmark[]>(STORAGE_KEY, []);
    if (!Array.isArray(arr)) return;
    for (const item of arr) {
      if (!item || typeof item.text !== 'string' || typeof item.subtitleId !== 'number') continue;
      const lessonId = item.lessonId || 'default';
      const key = this.makeKey(lessonId, item.subtitleId);
      this.items.set(key, {
        ...item,
        key,
        lessonId,
        lessonTitle: item.lessonTitle || 'Lesson',
        translation: item.translation || '',
        createdAt: Number(item.createdAt) || Date.now()
      });
    }
  }

  private save() {
    writeStorageJson(STORAGE_KEY, this.getAll());
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  getAll(): SavedSentenceBookmark[] {
    return Array.from(this.items.values()).sort((a, b) => b.createdAt - a.createdAt);
  }

  getIdsForLesson(lessonId: string): Set<number> {
    const target = lessonId || 'default';
    const ids = new Set<number>();
    for (const item of this.items.values()) {
      if (item.lessonId === target) {
        ids.add(item.subtitleId);
      }
    }
    return ids;
  }

  has(lessonId: string, subtitleId: number): boolean {
    return this.items.has(this.makeKey(lessonId, subtitleId));
  }

  add(input: Omit<SavedSentenceBookmark, 'key' | 'createdAt'>): SavedSentenceBookmark {
    const lessonId = input.lessonId || 'default';
    const key = this.makeKey(lessonId, input.subtitleId);
    const existing = this.items.get(key);
    const record: SavedSentenceBookmark = {
      ...input,
      key,
      lessonId,
      note: input.note !== undefined ? input.note : existing?.note,
      createdAt: existing?.createdAt || Date.now()
    };
    this.items.set(key, record);
    this.save();
    return record;
  }

  remove(lessonId: string, subtitleId: number) {
    const key = this.makeKey(lessonId, subtitleId);
    if (this.items.delete(key)) {
      this.save();
    }
  }

  removeByKey(key: string) {
    if (this.items.delete(key)) {
      this.save();
    }
  }

  updateNote(key: string, note: string) {
    const existing = this.items.get(key);
    if (!existing) return;
    existing.note = note.trim() || undefined;
    this.items.set(key, existing);
    this.save();
  }

  importItems(incoming: SavedSentenceBookmark[]): number {
    if (!Array.isArray(incoming)) return 0;
    let added = 0;
    for (const raw of incoming) {
      if (!raw || typeof raw.text !== 'string' || typeof raw.subtitleId !== 'number') continue;
      const lessonId = raw.lessonId || 'default';
      const key = this.makeKey(lessonId, raw.subtitleId);
      if (!this.items.has(key)) {
        this.items.set(key, {
          key,
          lessonId,
          lessonTitle: raw.lessonTitle || 'Imported',
          subtitleId: raw.subtitleId,
          start: Number(raw.start) || 0,
          end: Number(raw.end) || 0,
          text: raw.text,
          translation: raw.translation || '',
          note: typeof raw.note === 'string' ? raw.note : undefined,
          createdAt: Number(raw.createdAt) || Date.now()
        });
        added += 1;
      }
    }
    if (added > 0) this.save();
    return added;
  }

  applyMergedItems(merged: SavedSentenceBookmark[]): boolean {
    if (!Array.isArray(merged)) return false;
    let changed = false;
    for (const item of merged) {
      if (!item || typeof item.text !== 'string' || typeof item.subtitleId !== 'number') continue;
      const lessonId = item.lessonId || 'default';
      const key = this.makeKey(lessonId, item.subtitleId);
      const next: SavedSentenceBookmark = { ...item, key, lessonId };
      const existing = this.items.get(key);
      if (!existing || JSON.stringify(existing) !== JSON.stringify(next)) {
        this.items.set(key, next);
        changed = true;
      }
    }
    if (changed) {
      this.save();
    }
    return changed;
  }

  clearAll() {
    this.items.clear();
    this.save();
  }
}

export const bookmarkStore = new BookmarkStore();
