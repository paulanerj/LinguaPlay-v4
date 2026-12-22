/**
 * PURPOSE: Phase 50 — Isolated Audio Stage Overlay inside #video-surface for Podcast / MP3 Mode.
 * WHY THIS EXISTS: Presents a calm, high-contrast Audio Immersion stage when playing audio-only
 *                  lessons while preserving exact 16:9 #video-surface geometry (Zero Video Jump),
 *                  clickable Hanzi subtitles, Cinema HUD controls, and RC-1 video.currentTime authority.
 */

import type { CuratedLesson } from '../data/lessonCatalog.ts';
import { getActiveMediaAdapter, HtmlMediaPlaybackAdapter } from '../engine/mediaPlaybackAdapter.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';

const WAVEFORM_HEIGHTS = [28, 52, 74, 42, 88, 64, 96, 48, 82, 58, 92, 44, 70, 50, 66, 34];

class AudioStageViewController {
  private mounted = false;
  private surfaceEl: HTMLElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private progressFillEl: HTMLElement | null = null;
  private isAudioMode = false;
  private activeTitle = '';
  private activeMeta = '';
  private activeFileName = '';

  mount() {
    if (this.mounted) return;
    this.mounted = true;

    this.surfaceEl = document.getElementById('video-surface');
    this.videoEl = document.querySelector<HTMLVideoElement>('video');
    if (!this.surfaceEl) return;

    let existing = document.getElementById('audio-stage-overlay');
    if (!existing) {
      existing = document.createElement('div');
      existing.id = 'audio-stage-overlay';
      existing.className = 'audio-stage-overlay hidden';
      existing.setAttribute('aria-hidden', 'true');
      this.surfaceEl.appendChild(existing);
    }
    this.overlayEl = existing;

    if (this.videoEl) {
      const syncPlayState = () => {
        if (!this.overlayEl || !this.videoEl) return;
        const playing = !this.videoEl.paused && !this.videoEl.ended;
        this.overlayEl.classList.toggle('is-playing', playing);
      };

      const syncProgress = () => {
        if (!this.isAudioMode || !this.progressFillEl || !this.videoEl) return;
        const dur = Number.isFinite(this.videoEl.duration) && this.videoEl.duration > 0 ? this.videoEl.duration : 0;
        const pct = dur > 0 ? Math.max(0, Math.min(100, (this.videoEl.currentTime / dur) * 100)) : 0;
        this.progressFillEl.style.transform = `scaleX(${(pct / 100).toFixed(4)})`;
      };

      this.videoEl.addEventListener('play', syncPlayState);
      this.videoEl.addEventListener('playing', syncPlayState);
      this.videoEl.addEventListener('pause', syncPlayState);
      this.videoEl.addEventListener('ended', syncPlayState);
      this.videoEl.addEventListener('timeupdate', syncProgress);
      this.videoEl.addEventListener('loadedmetadata', syncProgress);
    }
  }

  setActiveLesson(lesson: CuratedLesson | null) {
    this.mount();
    const isAudio = lesson?.mediaKind === 'audio';
    this.isAudioMode = isAudio;

    const activeAdapter = getActiveMediaAdapter();
    if (activeAdapter instanceof HtmlMediaPlaybackAdapter) {
      activeAdapter.setKind(isAudio ? 'audio' : 'video');
    }

    if (!this.surfaceEl || !this.overlayEl) return;

    this.surfaceEl.classList.toggle('is-audio-stage', isAudio);
    this.overlayEl.classList.toggle('hidden', !isAudio);
    this.overlayEl.setAttribute('aria-hidden', String(!isAudio));

    if (!isAudio || !lesson) {
      return;
    }

    this.activeTitle = lesson.title || 'Audio Lesson';
    this.activeFileName = lesson.audioFileName || '';
    this.activeMeta = [
      lesson.level || 'Custom',
      lesson.durationLabel || null,
      `${lesson.lineCount.toLocaleString()} lines`
    ]
      .filter(Boolean)
      .join(' · ');

    this.render();
  }

  isActive(): boolean {
    return this.isAudioMode;
  }

  private render() {
    if (!this.overlayEl) return;
    const playing = Boolean(this.videoEl && !this.videoEl.paused && !this.videoEl.ended);
    this.overlayEl.classList.toggle('is-playing', playing);

    const barsHtml = WAVEFORM_HEIGHTS.map(
      (h, idx) =>
        `<span class="audio-stage-bar" style="--bar-base:${h}%; --bar-delay:${(idx * 75) % 600}ms;"></span>`
    ).join('');

    this.overlayEl.innerHTML = `
      <div class="audio-stage-inner">
        <div class="audio-stage-badge">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
            <path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z" />
          </svg>
          <span>Audio Immersion</span>
        </div>
        <div class="audio-stage-title">${escapeHtml(this.activeTitle)}</div>
        <div class="audio-stage-meta">${escapeHtml(this.activeMeta)}${this.activeFileName ? ` · ${escapeHtml(this.activeFileName)}` : ''}</div>
        <div class="audio-stage-waveform" aria-hidden="true">${barsHtml}</div>
        <div class="audio-stage-progress-track" aria-hidden="true">
          <div id="audio-stage-progress-fill" class="audio-stage-progress-fill"></div>
        </div>
      </div>
    `;

    this.progressFillEl = this.overlayEl.querySelector<HTMLElement>('#audio-stage-progress-fill');
  }
}

export const audioStageView = new AudioStageViewController();
