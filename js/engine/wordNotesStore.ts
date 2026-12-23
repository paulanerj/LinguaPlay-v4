/**
 * PURPOSE: Persistent Personal Word Notes & Mnemonic Store (Phase 38).
 * WHY THIS EXISTS: Lets learners attach personal study notes or memory hooks to ANY
 *                  Chinese word directly in the Word Study panel, even before saving it
 *                  as an FSRS flashcard, and exports/imports cleanly with backups.
 */

import { readStorageJson, writeStorageJson } from './sharedUtils.ts';

const STORAGE_KEY = 'linguaplay_word_notes_v1';

class WordNotesStore {
  private notes: Record<string, string> = {};
  private listeners: Array<() => void> = [];

  constructor() {
    this.notes = this.load();
  }

  private load(): Record<string, string> {
    const parsed = readStorageJson<Record<string, unknown> | null>(STORAGE_KEY, null);
    if (!parsed || typeof parsed !== 'object') return {};
    const clean: Record<string, string> = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'string' && val.trim().length > 0) {
        clean[key] = val;
      }
    }
    return clean;
  }

  private save() {
    writeStorageJson(STORAGE_KEY, this.notes);
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  getNote(token: string): string {
    if (!token) return '';
    return this.notes[token] || '';
  }

  setNote(token: string, note: string) {
    if (!token) return;
    const trimmed = note.trim();
    if (!trimmed) {
      if (token in this.notes) {
        delete this.notes[token];
        this.save();
      }
      return;
    }
    if (this.notes[token] === note) return;
    this.notes[token] = note;
    this.save();
  }

  exportMap(): Record<string, string> {
    return { ...this.notes };
  }

  importMap(incoming: Record<string, string>) {
    if (!incoming || typeof incoming !== 'object') return;
    let changed = false;
    for (const [token, val] of Object.entries(incoming)) {
      if (typeof val === 'string' && val.trim().length > 0 && !this.notes[token]) {
        this.notes[token] = val;
        changed = true;
      }
    }
    if (changed) {
      this.save();
    }
  }

  applyMergedMap(merged: Record<string, string>): boolean {
    if (!merged || typeof merged !== 'object') return false;
    let changed = false;
    for (const [token, val] of Object.entries(merged)) {
      if (typeof val === 'string' && val.trim().length > 0 && this.notes[token] !== val) {
        this.notes[token] = val;
        changed = true;
      }
    }
    if (changed) {
      this.save();
    }
    return changed;
  }

  clearAll() {
    this.notes = {};
    this.save();
  }
}

export const wordNotesStore = new WordNotesStore();
