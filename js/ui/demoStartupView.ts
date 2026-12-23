/**
 * PURPOSE: v0.6.1 — Isolated Welcome Stage Overlay & Startup Toggle Controller.
 * WHY THIS EXISTS: Gives returning learners control over whether Princess Iron Fan (1941)
 *                  auto-loads on startup without touching any of the 11 frozen RC-1 core modules.
 *                  When Demo Film on Startup is OFF, pauses initial demo playback and presents a
 *                  calm, fixed 16:9 dark cinema welcome stage (Zero Video Jump <= 1px).
 */

import { CuratedLesson, LESSON_CATALOG } from '../data/lessonCatalog.ts';
import { customLessonStore } from '../engine/customLessonStore.ts';
import {
  getAutoloadDemoPreference,
  setAutoloadDemoPreference,
  subscribeAutoloadDemoPreference
} from '../engine/demoStartupPrefs.ts';
import { progressStore } from '../engine/progressStore.ts';
import { escapeHtml, formatClockTime } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export interface DemoStartupCallbacks {
  onOpenLibrary: () => void;
  onOpenImport: () => void;
  onResumeLesson: (lesson: CuratedLesson, resumeAtSec: number) => void;
}

interface ResumableLessonTarget {
  lesson: CuratedLesson;
  lastTimeSec: number;
  percent: number;
}

function findMostRecentResumableLesson(): ResumableLessonTarget | null {
  const snapshot = progressStore.getSnapshot();
  const entries = Object.values(snapshot.lessonProgress || {})
    .filter((entry) => entry && entry.lastTimeSec > 2 && entry.percent < 98)
    .sort((a, b) => b.updatedAt - a.updatedAt);

  if (entries.length === 0) return null;

  const allLessons: CuratedLesson[] = [...LESSON_CATALOG, ...customLessonStore.getAll()];
  for (const entry of entries) {
    const match = allLessons.find((l) => l.id === entry.lessonId);
    if (match) {
      return {
        lesson: match,
        lastTimeSec: entry.lastTimeSec,
        percent: entry.percent
      };
    }
  }
  return null;
}

class DemoStartupViewController {
  private mounted = false;
  private visible = false;
  private surfaceEl: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private toggleEl: HTMLInputElement | null = null;
  private callbacks: DemoStartupCallbacks | null = null;

  mount(callbacks: DemoStartupCallbacks) {
    this.callbacks = callbacks;
    if (this.mounted) {
      this.syncToggleState();
      if (this.visible) this.render();
      return;
    }
    this.mounted = true;

    this.surfaceEl = document.getElementById('video-surface');
    this.videoEl = document.querySelector<HTMLVideoElement>('#video-surface video');
    this.toggleEl = document.getElementById('toggle-autoload-demo') as HTMLInputElement | null;

    if (this.surfaceEl) {
      let existing = document.getElementById('welcome-stage-overlay');
      if (!existing) {
        existing = document.createElement('div');
        existing.id = 'welcome-stage-overlay';
        existing.className = 'welcome-stage-overlay hidden';
        existing.setAttribute('aria-hidden', 'true');
        existing.setAttribute('role', 'region');
        existing.setAttribute('aria-label', 'LinguaPlay welcome stage');
        this.surfaceEl.appendChild(existing);
      }
      this.overlayEl = existing;

      this.overlayEl.addEventListener('click', (e) => {
        e.stopPropagation();
        const target = e.target as HTMLElement;
        if (target.closest('#btn-welcome-resume')) {
          const resumable = findMostRecentResumableLesson();
          this.hide();
          if (resumable && this.callbacks) {
            soundEffects.play('tap', true);
            this.callbacks.onResumeLesson(resumable.lesson, resumable.lastTimeSec);
          } else {
            this.callbacks?.onOpenLibrary();
          }
          return;
        }
        if (target.closest('#btn-welcome-library')) {
          soundEffects.play('tap', true);
          this.callbacks?.onOpenLibrary();
          return;
        }
        if (target.closest('#btn-welcome-import')) {
          soundEffects.play('tap', true);
          this.callbacks?.onOpenImport();
          return;
        }
      });
    }

    // Keep initial demo quietly paused while Welcome Stage is active
    this.videoEl?.addEventListener('play', () => {
      if (this.visible && this.videoEl && !this.videoEl.paused) {
        this.videoEl.pause();
      }
    });

    // Dismiss Welcome Stage when learner loads local video or subtitle files
    document.getElementById('input-video')?.addEventListener('change', () => {
      this.hide();
    });
    document.getElementById('input-srt')?.addEventListener('change', () => {
      this.hide();
    });

    // Bind Studio Settings -> Media & App toggle
    this.syncToggleState();
    this.toggleEl?.addEventListener('change', () => {
      const enabled = Boolean(this.toggleEl?.checked);
      setAutoloadDemoPreference(enabled);
      soundEffects.play(enabled ? 'toggleOn' : 'toggleOff', true);
      if (!enabled) {
        this.show();
      } else {
        this.hide();
      }
    });

    subscribeAutoloadDemoPreference((enabled) => {
      this.syncToggleState();
      if (!enabled && !this.visible) {
        // Only auto-show on external preference change when video is idle at start
        if (!this.videoEl || (this.videoEl.paused && this.videoEl.currentTime < 1)) {
          this.show();
        }
      } else if (enabled && this.visible) {
        this.hide();
      }
    });

    progressStore.subscribe(() => {
      if (this.visible) this.render();
    });

    // Startup check: if Demo Film on Startup is OFF, pause demo and present calm Welcome Stage
    if (!getAutoloadDemoPreference()) {
      this.show();
    }
  }

  private syncToggleState() {
    if (this.toggleEl) {
      this.toggleEl.checked = getAutoloadDemoPreference();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  show() {
    if (!this.surfaceEl || !this.overlayEl) return;
    this.visible = true;
    if (this.videoEl && !this.videoEl.paused) {
      this.videoEl.pause();
    }
    this.render();
    this.surfaceEl.classList.add('is-welcome-stage');
    this.overlayEl.classList.remove('hidden');
    this.overlayEl.setAttribute('aria-hidden', 'false');
  }

  hide() {
    if (!this.visible) return;
    this.visible = false;
    this.surfaceEl?.classList.remove('is-welcome-stage');
    this.overlayEl?.classList.add('hidden');
    this.overlayEl?.setAttribute('aria-hidden', 'true');
  }

  private render() {
    if (!this.overlayEl) return;
    const resumable = findMostRecentResumableLesson();

    if (resumable) {
      const timeLabel = formatClockTime(resumable.lastTimeSec);
      this.overlayEl.innerHTML = `
        <div class="welcome-stage-card">
          <div class="welcome-stage-kicker">LinguaPlay Immersion Studio</div>
          <h2 class="welcome-stage-title">Pick up where you left off</h2>
          <p class="welcome-stage-subtitle">
            <span>${escapeHtml(resumable.lesson.title)}</span>
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">${escapeHtml(timeLabel)}</span>
          </p>
          <div class="welcome-stage-actions">
            <button id="btn-welcome-resume" type="button" class="welcome-btn welcome-btn-primary">
              Resume Last Lesson
            </button>
            <button id="btn-welcome-library" type="button" class="welcome-btn welcome-btn-secondary">
              Open Lesson Library
            </button>
            <button id="btn-welcome-import" type="button" class="welcome-btn welcome-btn-ghost">
              Import Video / Audio / YouTube
            </button>
          </div>
        </div>
      `;
      return;
    }

    this.overlayEl.innerHTML = `
      <div class="welcome-stage-card">
        <div class="welcome-stage-kicker">LinguaPlay Immersion Studio</div>
        <h2 class="welcome-stage-title">Choose a film or import your own media</h2>
        <p class="welcome-stage-subtitle">
          <span>5 Classic Chinese Films</span>
          <span aria-hidden="true">·</span>
          <span>Audio Podcasts</span>
          <span aria-hidden="true">·</span>
          <span>YouTube Immersion</span>
        </p>
        <div class="welcome-stage-actions">
          <button id="btn-welcome-library" type="button" class="welcome-btn welcome-btn-primary">
            Open Lesson Library
          </button>
          <button id="btn-welcome-import" type="button" class="welcome-btn welcome-btn-secondary">
            Import Video / Audio / YouTube
          </button>
        </div>
      </div>
    `;
  }
}

export const demoStartupView = new DemoStartupViewController();
