/**
 * PURPOSE: v0.6.1 Unit Test Suite — Demo Startup Preference, Backup Round-Trip & 5-Film Classic Cinema Integrity.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  DEMO_STARTUP_STORAGE_KEY,
  getAutoloadDemoPreference,
  setAutoloadDemoPreference,
  subscribeAutoloadDemoPreference
} from '../js/engine/demoStartupPrefs.ts';
import { progressStore } from '../js/engine/progressStore.ts';
import {
  CLASSIC_FILMS_MANIFEST,
  getClassicFilmById,
  resolveClassicFilmFallbackUrl
} from '../js/data/classicFilmsManifest.ts';
import { parseSRT } from '../js/subtitleParser.ts';

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

describe('v0.6.1: Demo Film on Startup Preference & Backup Portability', () => {
  beforeEach(() => {
    const store = new MemoryStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: store,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: store },
      configurable: true,
      writable: true
    });
  });

  test('defaults to true and persists explicit OFF/ON toggles under linguaplay_autoload_demo_v1', () => {
    expect(getAutoloadDemoPreference()).toBe(true);

    const events: boolean[] = [];
    const unsubscribe = subscribeAutoloadDemoPreference((val) => events.push(val));

    setAutoloadDemoPreference(false);
    expect(localStorage.getItem(DEMO_STARTUP_STORAGE_KEY)).toBe('0');
    expect(getAutoloadDemoPreference()).toBe(false);

    setAutoloadDemoPreference(true);
    expect(localStorage.getItem(DEMO_STARTUP_STORAGE_KEY)).toBe('1');
    expect(getAutoloadDemoPreference()).toBe(true);

    unsubscribe();
    expect(events).toEqual([false, true]);
  });

  test('round-trips autoloadDemo preference in Portable JSON Backup and handles legacy backups gracefully', () => {
    setAutoloadDemoPreference(false);
    const backupJson = progressStore.exportBackupJSON();
    const parsed = JSON.parse(backupJson);
    expect(parsed.preferences?.autoloadDemo).toBe(false);

    // Flip to true locally, then import backup -> must restore false
    setAutoloadDemoPreference(true);
    expect(getAutoloadDemoPreference()).toBe(true);

    progressStore.importBackupJSON(backupJson);
    expect(getAutoloadDemoPreference()).toBe(false);

    // Legacy backup without preferences field must not overwrite current preference
    delete parsed.preferences;
    setAutoloadDemoPreference(true);
    progressStore.importBackupJSON(JSON.stringify(parsed));
    expect(getAutoloadDemoPreference()).toBe(true);
  });
});

describe('v0.6.1: 5-Film Classic Chinese Cinema Catalog & Subtitle Integrity', () => {
  const expectedIds = [
    'princess_iron_fan',
    'street_angel',
    'spring_in_a_small_town',
    'shizijietou',
    'song_at_midnight'
  ];

  test('exposes all 5 verified Archive.org Mandarin classics with primary 512KB MP4 + H.264 mirror fallbacks', () => {
    expect(CLASSIC_FILMS_MANIFEST.map((f) => f.id)).toEqual(expectedIds);

    for (const film of CLASSIC_FILMS_MANIFEST) {
      expect(film.category).toBe('Classic Film');
      expect(film.videoUrl).toMatch(/^https:\/\/archive\.org\/download\/[^/]+\/[^/]+_512kb\.mp4$/);
      expect(film.fallbackVideoUrl).toMatch(/^https:\/\/archive\.org\/download\/[^/]+\/[^/]+\.mp4$/);
      expect(film.fallbackVideoUrl).not.toBe(film.videoUrl);
      expect(resolveClassicFilmFallbackUrl(film.videoUrl)).toBe(film.fallbackVideoUrl);
      expect(getClassicFilmById(film.id)?.title).toBe(film.title);
      expect(film.vocabSampleText.length).toBeGreaterThan(10);
    }

    // Redirected Archive.org CDN URLs still resolve their verified H.264 mirror
    expect(
      resolveClassicFilmFallbackUrl(
        'https://dn600301.us.archive.org/0/items/shizijietou/crossroads_512kb.mp4'
      )
    ).toBe('https://archive.org/download/shizijietou/crossroads.mp4');
    expect(resolveClassicFilmFallbackUrl('https://example.com/custom.mp4')).toBeNull();
  });

  test('bundles valid bilingual Mandarin + English .srt tracks on disk for all 5 Classic Films', () => {
    for (const film of CLASSIC_FILMS_MANIFEST) {
      const relativeSrt = film.srtUrl.replace(/^\//, '');
      const fullPath = path.resolve(process.cwd(), 'public', relativeSrt);
      expect(fs.existsSync(fullPath)).toBe(true);

      const raw = fs.readFileSync(fullPath, 'utf-8');
      const cues = parseSRT(raw);
      expect(cues.length).toBeGreaterThanOrEqual(16);

      // Every cue contains Mandarin Hanzi and valid ascending timestamps
      for (let i = 0; i < Math.min(cues.length, 16); i++) {
        expect(/[\u4e00-\u9fff]/.test(cues[i].text)).toBe(true);
        expect(cues[i].end).toBeGreaterThan(cues[i].start);
      }

      if (film.id === 'princess_iron_fan') {
        expect(film.isStarterSubtitles).toBe(false);
        expect(cues.length).toBeGreaterThanOrEqual(300);
      } else {
        expect(film.isStarterSubtitles).toBe(true);
        expect(film.subtitleCoverageLabel).toContain('Opening Scene');
      }
    }
  });
});
