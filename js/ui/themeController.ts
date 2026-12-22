/**
 * PURPOSE: Dual-theme controller (Dark Studio / Light Daylight Study).
 * WHY THIS EXISTS: Manages semantic theme switching via html.dark with localStorage persistence.
 */

import { readStorageString, writeStorageString } from '../engine/sharedUtils.ts';

export type StudioTheme = 'dark' | 'light';

const STORAGE_KEY = 'linguaplay_theme_v2';

export class ThemeController {
  private theme: StudioTheme = 'dark';

  constructor() {
    const saved = this.loadSavedTheme();
    this.applyTheme(saved);

    document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const choice = btn.dataset.themeChoice;
        if (choice === 'dark' || choice === 'light') {
          this.setTheme(choice);
        }
      });
    });
  }

  private loadSavedTheme(): StudioTheme {
    const stored = readStorageString(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') {
      return stored;
    }
    return 'dark';
  }

  setTheme(next: StudioTheme) {
    this.applyTheme(next);
    writeStorageString(STORAGE_KEY, next);
  }

  getTheme(): StudioTheme {
    return this.theme;
  }

  private applyTheme(next: StudioTheme) {
    this.theme = next;
    const isDark = next === 'dark';
    document.documentElement.classList.toggle('dark', isDark);
    document.documentElement.setAttribute('data-theme', next);

    const metaTheme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.content = isDark ? '#0b0f17' : '#f8fafc';
    }

    document.querySelectorAll<HTMLButtonElement>('[data-theme-choice]').forEach((btn) => {
      const active = btn.dataset.themeChoice === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
}
