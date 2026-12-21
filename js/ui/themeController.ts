/**
 * PURPOSE: Dual-theme controller (Dark Studio / Light Daylight Study).
 * WHY THIS EXISTS: Manages semantic theme switching via html.dark with localStorage persistence.
 */

export type StudioTheme = 'dark' | 'light';

const STORAGE_KEY = 'linguaplay_theme_v2';

export class ThemeController {
  private theme: StudioTheme = 'dark';
  private btnToggle: HTMLElement | null;
  private iconSun: HTMLElement | null;
  private iconMoon: HTMLElement | null;

  constructor() {
    this.btnToggle = document.getElementById('btn-theme-toggle');
    this.iconSun = document.getElementById('icon-sun');
    this.iconMoon = document.getElementById('icon-moon');

    const saved = this.loadSavedTheme();
    this.applyTheme(saved);

    this.btnToggle?.addEventListener('click', () => {
      this.setTheme(this.theme === 'dark' ? 'light' : 'dark');
    });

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
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      if (stored === 'light' || stored === 'dark') {
        return stored;
      }
    } catch {
      // Ignore storage access errors in restricted iframes
    }
    return 'dark';
  }

  setTheme(next: StudioTheme) {
    this.applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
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

    if (this.iconSun && this.iconMoon) {
      this.iconSun.classList.toggle('hidden', !isDark);
      this.iconMoon.classList.toggle('hidden', isDark);
    }

    if (this.btnToggle) {
      this.btnToggle.setAttribute('aria-label', isDark ? 'Switch to light theme' : 'Switch to dark theme');
      this.btnToggle.setAttribute('title', isDark ? 'Switch to light theme' : 'Switch to dark theme');
    }
  }
}
