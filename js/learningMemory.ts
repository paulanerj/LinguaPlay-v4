/**
 * PURPOSE: Persistent Token Memory Store.
 * WHY THIS EXISTS: Tracks learner history with tokens across sessions.
 * CONTRACT:
 *   - Minimal, deterministic persistence via localStorage.
 *   - No pedagogical inference yet.
 * 
 * MEMORY INVARIANTS:
 *   - Encounter Semantics: Counts every activation of a subtitle row containing the token.
 *   - Persistence: Schema-consistent localStorage writes on every event.
 *   - R4 Dependency: This raw trace is the prerequisite for future cognitive state inference.
 * 
 * FROZEN POLICY: EncounterPolicy.PER_ACTIVATION
 *   - Re-watching the same subtitle counts as a new encounter.
 *   - This is a frozen learning model assumption for the current baseline.
 */

import { TokenMemoryRecord, TokenMemoryStore } from './pedagogy.ts';

const STORAGE_KEY = 'linguaplay_memory_v1';

class LearningMemory {
  private memory: TokenMemoryStore = {};
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private dirty = false;

  constructor() {
    this.load();
    if (typeof window !== 'undefined') {
      const flushNow = () => this.flushSave();
      window.addEventListener('pagehide', flushNow);
      window.addEventListener('beforeunload', flushNow);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            this.flushSave();
          }
        });
      }
    }
  }

  private load() {
    if (typeof localStorage === 'undefined') {
      this.memory = {};
      return;
    }
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored) {
        this.memory = JSON.parse(stored);
      }
    } catch (err) {
      console.error('[MEMORY] Failed to load memory:', err);
      this.memory = {};
    }
  }

  private saveNow() {
    if (typeof localStorage === 'undefined') return;
    this.dirty = false;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.memory));
    } catch (err) {
      console.error('[MEMORY] Failed to save memory:', err);
    }
  }

  private scheduleSave() {
    if (typeof localStorage === 'undefined') return;
    // In headless/test environments, persist immediately for synchronous assertions
    if (typeof window === 'undefined') {
      this.saveNow();
      return;
    }
    this.dirty = true;
    if (this.saveTimer !== null) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      if (this.dirty) {
        this.saveNow();
      }
    }, 350);
  }

  flushSave() {
    if (this.dirty) {
      this.saveNow();
    }
  }

  getRecord(token: string): TokenMemoryRecord | null {
    return this.memory[token] || null;
  }

  getAllMemory(): TokenMemoryStore {
    return { ...this.memory };
  }

  private mutateEncounter(token: string, timestamp: number) {
    const existing = this.memory[token];
    if (!existing) {
      this.memory[token] = {
        token,
        encounterCount: 1,
        reviewCount: 0,
        saveCount: 0,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp
      };
    } else {
      existing.encounterCount++;
      existing.lastSeenAt = timestamp;
    }
  }

  recordEncounter(token: string, timestamp: number) {
    this.mutateEncounter(token, timestamp);
    this.scheduleSave();
  }

  recordEncountersBatch(tokens: string[], timestamp: number) {
    if (tokens.length === 0) return;
    for (let i = 0; i < tokens.length; i++) {
      this.mutateEncounter(tokens[i], timestamp);
    }
    this.scheduleSave();
  }

  recordReview(token: string, timestamp: number) {
    if (!this.memory[token]) {
      this.memory[token] = {
        token,
        encounterCount: 1, // Assumed seen if reviewed
        reviewCount: 1,
        saveCount: 0,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
        lastReviewedAt: timestamp
      };
    } else {
      this.memory[token].reviewCount++;
      this.memory[token].lastReviewedAt = timestamp;
    }
    this.scheduleSave();
  }

  recordSave(token: string, timestamp: number) {
    if (!this.memory[token]) {
      this.memory[token] = {
        token,
        encounterCount: 1, // Assumed seen if saved
        reviewCount: 0,
        saveCount: 1,
        firstSeenAt: timestamp,
        lastSeenAt: timestamp,
        lastSavedAt: timestamp
      };
    } else {
      this.memory[token].saveCount++;
      this.memory[token].lastSavedAt = timestamp;
    }
    this.scheduleSave();
  }

  clearAllMemory() {
    this.memory = {};
    this.dirty = false;
    if (this.saveTimer !== null) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  }
}

export const learningMemory = new LearningMemory();
