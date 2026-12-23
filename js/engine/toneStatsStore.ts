/**
 * PURPOSE: Persistent Mandarin Tone-Pair Mastery Matrix Store (Phase 33).
 * WHY THIS EXISTS: Tracks lifetime ear-training accuracy across all 16 core Mandarin
 *                  tone pairs (1-1 through 4-4) so learners can spot weak tone transitions
 *                  at a glance and drill their weakest pairs adaptively.
 */

import { readStorageJson, writeStorageJson } from './sharedUtils.ts';

export interface TonePairStat {
  correct: number;
  attempts: number;
}

const STORAGE_KEY = 'linguaplay_tone_stats_v1';

export const CORE_TONE_NUMBERS = [1, 2, 3, 4] as const;

export const ALL_16_TONE_PAIRS: string[] = [];
for (const t1 of CORE_TONE_NUMBERS) {
  for (const t2 of CORE_TONE_NUMBERS) {
    ALL_16_TONE_PAIRS.push(`${t1}-${t2}`);
  }
}

class ToneStatsStore {
  private stats: Record<string, TonePairStat> = {};
  private listeners: Array<() => void> = [];

  constructor() {
    this.load();
  }

  public subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private load() {
    const parsed = readStorageJson<Record<string, unknown> | null>(STORAGE_KEY, null);
    if (!parsed || typeof parsed !== 'object') return;
    for (const [k, v] of Object.entries(parsed)) {
      if (
        v &&
        typeof v === 'object' &&
        typeof (v as TonePairStat).correct === 'number' &&
        typeof (v as TonePairStat).attempts === 'number'
      ) {
        this.stats[k] = {
          correct: Math.max(0, Math.floor((v as TonePairStat).correct)),
          attempts: Math.max(0, Math.floor((v as TonePairStat).attempts))
        };
      }
    }
  }

  private save() {
    writeStorageJson(STORAGE_KEY, this.stats);
    this.listeners.forEach((fn) => fn());
  }

  public recordAttempt(pairKey: string, isCorrect: boolean) {
    if (!pairKey) return;
    const prev = this.stats[pairKey] || { correct: 0, attempts: 0 };
    this.stats[pairKey] = {
      correct: prev.correct + (isCorrect ? 1 : 0),
      attempts: prev.attempts + 1
    };
    this.save();
  }

  public getStat(pairKey: string): TonePairStat {
    return this.stats[pairKey] || { correct: 0, attempts: 0 };
  }

  public getAccuracyPercent(pairKey: string): number | null {
    const s = this.stats[pairKey];
    if (!s || s.attempts === 0) return null;
    return Math.round((s.correct / s.attempts) * 100);
  }

  public getOverallStats(): {
    totalAttempts: number;
    totalCorrect: number;
    accuracyPercent: number | null;
    masteredPairs: number;
    practicedPairs: number;
  } {
    let totalAttempts = 0;
    let totalCorrect = 0;
    let masteredPairs = 0;
    let practicedPairs = 0;

    for (const pairKey of ALL_16_TONE_PAIRS) {
      const s = this.stats[pairKey];
      if (s && s.attempts > 0) {
        totalAttempts += s.attempts;
        totalCorrect += s.correct;
        practicedPairs += 1;
        if (s.attempts >= 3 && s.correct / s.attempts >= 0.8) {
          masteredPairs += 1;
        }
      }
    }

    return {
      totalAttempts,
      totalCorrect,
      accuracyPercent: totalAttempts > 0 ? Math.round((totalCorrect / totalAttempts) * 100) : null,
      masteredPairs,
      practicedPairs
    };
  }

  /**
   * Returns pair keys sorted from weakest accuracy (or unpracticed with slight lower priority than actively failing)
   * so adaptive "Drill Weakest" targets the exact tone transitions the user confuses most.
   */
  public getWeaknessScore(pairKey: string): number {
    const s = this.stats[pairKey];
    if (!s || s.attempts === 0) return 0.52; // Untested pairs get mid-high drill priority
    // Smoothed Laplace accuracy: lower accuracy -> higher weakness priority (0..1, lower is weaker)
    const acc = s.correct / s.attempts;
    return acc;
  }

  public getWeakestPairs(maxCount = 5): string[] {
    return [...ALL_16_TONE_PAIRS]
      .sort((a, b) => this.getWeaknessScore(a) - this.getWeaknessScore(b))
      .slice(0, maxCount);
  }

  public reset() {
    this.stats = {};
    this.save();
  }

  public exportMap(): Record<string, TonePairStat> {
    const copy: Record<string, TonePairStat> = {};
    for (const [k, v] of Object.entries(this.stats)) {
      copy[k] = { correct: v.correct, attempts: v.attempts };
    }
    return copy;
  }

  public importMap(map: Record<string, TonePairStat>) {
    if (!map || typeof map !== 'object') return;
    let changed = false;
    for (const [k, v] of Object.entries(map)) {
      if (!v || typeof v !== 'object') continue;
      const correct = Math.max(0, Math.floor(Number(v.correct) || 0));
      const attempts = Math.max(correct, Math.floor(Number(v.attempts) || 0));
      const prev = this.stats[k];
      if (!prev || attempts > prev.attempts) {
        this.stats[k] = { correct, attempts };
        changed = true;
      }
    }
    if (changed) this.save();
  }
}

export const toneStatsStore = new ToneStatsStore();
