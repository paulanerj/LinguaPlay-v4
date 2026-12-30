/**
 * PURPOSE: Phase 62 — Interactive Tap-to-Sync .lrc Creator Modal.
 * WHY THIS EXISTS: Lets learners turn any plain Mandarin lyrics or unsynced podcast transcript
 *                  into a synchronized .lrc/.srt study lesson by tapping Spacebar or "Stamp Line"
 *                  in real time, fine-tuning timestamps ±250ms, auto-estimating timings, and
 *                  exporting .lrc or launching straight into the player — with Zero Video Jump.
 */

import {
  adjustLineTimestamp,
  analyzeLyricsStudyFit,
  autoEstimateTimestamps,
  createLyricAlignerSession,
  exportLrc,
  exportSrt,
  formatLrcTimestamp,
  setActiveLineIndex,
  stampLine,
  undoLastStamp,
  type LyricAlignerSession
} from '../engine/lyricAlignerEngine.ts';
import { escapeHtml, formatClockTime } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export interface LyricSyncSavePayload {
  lrc: string;
  srt: string;
  lineCount: number;
  title: string;
  artist: string;
  durationSec?: number;
}

export interface LyricSyncOpenOptions {
  title?: string;
  artist?: string;
  rawLyrics: string;
  audioUrl?: string;
  youtubeVideoId?: string;
  durationSec?: number;
  onSaveAndLaunch: (payload: LyricSyncSavePayload) => void | Promise<void>;
}

class LyricSyncStudioView {
  private backdrop: HTMLElement | null = null;
  private modal: HTMLElement | null = null;
  private isOpen = false;
  private session: LyricAlignerSession | null = null;
  private options: LyricSyncOpenOptions | null = null;
  private statusMessage = '';
  private errorMessage = '';
  private timerRunning = false;
  private timerElapsedSec = 0;
  private timerLastTickMs = 0;
  private timerRafId: number | null = null;
  private listenersBound = false;

  private ensureElements(): boolean {
    if (!this.backdrop) {
      this.backdrop = document.getElementById('lyric-sync-backdrop');
    }
    if (!this.modal) {
      this.modal = document.getElementById('lyric-sync-modal');
    }
    if (!this.backdrop || !this.modal) return false;

    if (!this.listenersBound) {
      this.listenersBound = true;
      this.backdrop.addEventListener('click', () => this.close());
      document.addEventListener('keydown', this.handleKeydown);
      this.modal.addEventListener('click', this.handleClick);
      this.modal.addEventListener('input', this.handleInput);
    }
    return true;
  }

  public open(opts: LyricSyncOpenOptions): void {
    if (!this.ensureElements()) return;

    this.stopTimer();
    this.options = opts;
    this.statusMessage = '';
    this.errorMessage = '';
    this.timerElapsedSec = 0;
    this.session = createLyricAlignerSession(opts.rawLyrics, {
      title: opts.title,
      artist: opts.artist
    });

    this.isOpen = true;
    this.render();
    this.backdrop?.classList.add('is-open');
    this.modal?.classList.add('is-open');
    this.modal?.setAttribute('aria-hidden', 'false');
    soundEffects.play('sheetOpen', true);
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopTimer();
    const audio = this.getAudioElement();
    if (audio) {
      try {
        audio.pause();
      } catch {
        // Ignore pause error
      }
    }
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
  }

  private getAudioElement(): HTMLAudioElement | null {
    return document.getElementById('lyric-sync-audio') as HTMLAudioElement | null;
  }

  private getCurrentPlaybackTimeSec(): number {
    const audio = this.getAudioElement();
    if (audio && Number.isFinite(audio.currentTime) && (audio.currentTime > 0 || !audio.paused)) {
      return audio.currentTime;
    }
    return this.timerElapsedSec;
  }

  private startTimer(): void {
    if (this.timerRunning) return;
    this.timerRunning = true;
    this.timerLastTickMs = performance.now();
    const tick = (now: number) => {
      if (!this.timerRunning) return;
      const dt = Math.max(0, (now - this.timerLastTickMs) / 1000);
      this.timerLastTickMs = now;
      this.timerElapsedSec += dt;
      this.updateClockReadout();
      this.timerRafId = requestAnimationFrame(tick);
    };
    this.timerRafId = requestAnimationFrame(tick);
    this.updateTimerButtons();
  }

  private stopTimer(): void {
    this.timerRunning = false;
    if (this.timerRafId !== null) {
      cancelAnimationFrame(this.timerRafId);
      this.timerRafId = null;
    }
    this.updateTimerButtons();
  }

  private updateClockReadout(): void {
    const readout = document.getElementById('lyric-sync-clock');
    if (readout) {
      readout.textContent = formatLrcTimestamp(this.getCurrentPlaybackTimeSec()).slice(1, -1);
    }
  }

  private updateTimerButtons(): void {
    const toggleBtn = document.getElementById('btn-lyric-timer-toggle');
    if (toggleBtn) {
      toggleBtn.textContent = this.timerRunning ? 'Pause Timer' : 'Start Timer';
    }
  }

  private handleKeydown = (e: KeyboardEvent): void => {
    if (!this.isOpen) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
      return;
    }
    const target = e.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    if (e.code === 'Space' || e.key === ' ') {
      e.preventDefault();
      this.handleStampCurrentLine();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      this.handleUndo();
    }
  };

  private handleInput = (e: Event): void => {
    const target = e.target as HTMLElement;
    if (!this.session) return;
    if (target.id === 'lyric-sync-title-input') {
      this.session = { ...this.session, title: (target as HTMLInputElement).value };
    } else if (target.id === 'lyric-sync-artist-input') {
      this.session = { ...this.session, artist: (target as HTMLInputElement).value };
    }
  };

  private handleClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement;
    if (target.closest('#btn-close-lyric-sync')) {
      this.close();
      return;
    }
    if (target.closest('#btn-lyric-stamp')) {
      this.handleStampCurrentLine();
      return;
    }
    if (target.closest('#btn-lyric-undo')) {
      this.handleUndo();
      return;
    }
    if (target.closest('#btn-lyric-auto-estimate')) {
      this.handleAutoEstimate();
      return;
    }
    if (target.closest('#btn-lyric-timer-toggle')) {
      if (this.timerRunning) this.stopTimer();
      else this.startTimer();
      return;
    }
    if (target.closest('#btn-lyric-timer-reset')) {
      this.stopTimer();
      this.timerElapsedSec = 0;
      const audio = this.getAudioElement();
      if (audio) {
        try {
          audio.currentTime = 0;
        } catch {
          // Ignore seek error
        }
      }
      this.updateClockReadout();
      return;
    }
    if (target.closest('#btn-lyric-download-lrc')) {
      this.handleDownloadLrc();
      return;
    }
    if (target.closest('#btn-lyric-save-launch')) {
      void this.handleSaveAndLaunch();
      return;
    }

    const adjustBtn = target.closest<HTMLElement>('[data-adjust-idx]');
    if (adjustBtn && this.session) {
      e.stopPropagation();
      const idx = Number(adjustBtn.dataset.adjustIdx);
      const delta = Number(adjustBtn.dataset.adjustDelta);
      if (Number.isFinite(idx) && Number.isFinite(delta)) {
        this.session = adjustLineTimestamp(this.session, idx, delta);
        soundEffects.play('tap', true);
        this.renderLineListAndStatus();
      }
      return;
    }

    const lineRow = target.closest<HTMLElement>('[data-sync-line-idx]');
    if (lineRow && this.session) {
      const idx = Number(lineRow.dataset.syncLineIdx);
      if (Number.isFinite(idx)) {
        this.session = setActiveLineIndex(this.session, idx);
        this.renderLineListAndStatus();
      }
    }
  };

  private handleStampCurrentLine(): void {
    if (!this.session || this.session.lines.length === 0) return;
    if (this.session.activeIndex >= this.session.lines.length) {
      this.statusMessage = 'All lines are stamped. Fine-tune any line or Save & Launch.';
      this.renderLineListAndStatus();
      return;
    }

    // If neither audio nor timer has started yet, auto-start timer so consecutive taps advance smoothly
    const audio = this.getAudioElement();
    const audioPlaying = Boolean(audio && !audio.paused && audio.currentTime > 0);
    if (!audioPlaying && !this.timerRunning) {
      this.startTimer();
    }

    let nowSec = this.getCurrentPlaybackTimeSec();
    const prevIdx = this.session.activeIndex - 1;
    const prevTs = prevIdx >= 0 ? this.session.lines[prevIdx]?.timestampSec : null;
    if (prevTs !== null && prevTs !== undefined && nowSec <= prevTs) {
      nowSec = Number((prevTs + 0.5).toFixed(2));
      if (!audioPlaying) {
        this.timerElapsedSec = nowSec;
      }
    }

    this.session = stampLine(this.session, nowSec);
    this.errorMessage = '';
    this.statusMessage =
      this.session.activeIndex >= this.session.lines.length
        ? 'All lines stamped! Review timings or tap Save & Launch.'
        : `Stamped line ${this.session.activeIndex} of ${this.session.lines.length}`;
    soundEffects.play('tap', true);
    this.renderLineListAndStatus();

    const nextActive = this.modal?.querySelector<HTMLElement>('.lyric-sync-row.is-active');
    nextActive?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  private handleUndo(): void {
    if (!this.session || this.session.history.length === 0) return;
    this.session = undoLastStamp(this.session);
    this.statusMessage = `Rewound to line ${this.session.activeIndex + 1}`;
    soundEffects.play('tap', true);
    this.renderLineListAndStatus();
  }

  private handleAutoEstimate(): void {
    if (!this.session || this.session.lines.length === 0) return;
    const audio = this.getAudioElement();
    const dur =
      audio && Number.isFinite(audio.duration) && audio.duration > 5
        ? audio.duration
        : this.options?.durationSec;
    this.session = autoEstimateTimestamps(this.session, dur);
    this.errorMessage = '';
    this.statusMessage = 'Estimated timestamps proportionally across all lines. Fine-tune any line below.';
    soundEffects.play('success', true);
    this.renderLineListAndStatus();
  }

  private handleDownloadLrc(): void {
    if (!this.session) return;
    const lrc = exportLrc(this.session, {
      fallbackEstimate: true,
      durationSec: this.options?.durationSec
    });
    if (!lrc) {
      this.errorMessage = 'Add or stamp at least one lyric line first.';
      this.renderLineListAndStatus();
      return;
    }

    const safeName = (this.session.title || 'mandarin-lyrics')
      .replace(/[^\p{L}\p{N}_-]+/gu, '_')
      .slice(0, 60);
    const blob = new Blob([lrc], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${safeName || 'mandarin-lyrics'}.lrc`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    this.statusMessage = `Downloaded ${anchor.download}`;
    soundEffects.play('success', true);
    this.renderLineListAndStatus();
  }

  private async handleSaveAndLaunch(): Promise<void> {
    if (!this.session || !this.options) return;
    if (this.session.lines.length === 0) {
      this.errorMessage = 'Add at least one lyric line before launching.';
      this.renderLineListAndStatus();
      return;
    }

    const audio = this.getAudioElement();
    const dur =
      audio && Number.isFinite(audio.duration) && audio.duration > 5
        ? Math.round(audio.duration)
        : this.options.durationSec;

    const lrc = exportLrc(this.session, { fallbackEstimate: true, durationSec: dur });
    const { srt, lineCount } = exportSrt(this.session, { fallbackEstimate: true, durationSec: dur });
    if (!srt || lineCount === 0) {
      this.errorMessage = 'Unable to build timed subtitles from these lyrics.';
      this.renderLineListAndStatus();
      return;
    }

    const payload: LyricSyncSavePayload = {
      lrc,
      srt,
      lineCount,
      title: this.session.title.trim() || 'Mandarin Song Study',
      artist: this.session.artist.trim(),
      durationSec: dur
    };

    const callback = this.options.onSaveAndLaunch;
    soundEffects.play('success', true);
    this.close();
    await callback(payload);
  }

  private renderLineListHtml(): string {
    if (!this.session || this.session.lines.length === 0) {
      return `<div class="audio-studio-empty">No syncable lyric lines found. Paste Mandarin lines in Music &amp; Lyrics first.</div>`;
    }

    return this.session.lines
      .map((line, idx) => {
        const isActive = idx === this.session!.activeIndex;
        const isStamped = line.timestampSec !== null;
        const tsText = isStamped ? formatLrcTimestamp(line.timestampSec!) : '[--:--.--]';
        return `
          <div class="lyric-sync-row ${isActive ? 'is-active' : ''} ${isStamped ? 'is-stamped' : ''}" data-sync-line-idx="${idx}" role="button" tabindex="0">
            <span class="lyric-sync-ts tabular-nums">${tsText}</span>
            <span class="lyric-sync-text">${escapeHtml(line.text)}</span>
            ${
              isStamped
                ? `
              <span class="lyric-sync-nudge">
                <button type="button" class="lyric-nudge-btn" data-adjust-idx="${idx}" data-adjust-delta="-250" aria-label="Nudge line ${idx + 1} earlier by 250 milliseconds">-250ms</button>
                <button type="button" class="lyric-nudge-btn" data-adjust-idx="${idx}" data-adjust-delta="250" aria-label="Nudge line ${idx + 1} later by 250 milliseconds">+250ms</button>
              </span>
            `
                : `<span class="lyric-sync-cue-hint">${isActive ? 'Next' : ''}</span>`
            }
          </div>
        `;
      })
      .join('');
  }

  private renderLineListAndStatus(): void {
    const listHost = document.getElementById('lyric-sync-lines-list');
    if (listHost) listHost.innerHTML = this.renderLineListHtml();

    const progressHost = document.getElementById('lyric-sync-progress');
    if (progressHost && this.session) {
      const stampedCount = this.session.lines.filter((l) => l.timestampSec !== null).length;
      progressHost.textContent = `${stampedCount} / ${this.session.lines.length} lines stamped`;
    }

    const undoBtn = document.getElementById('btn-lyric-undo') as HTMLButtonElement | null;
    if (undoBtn && this.session) {
      undoBtn.disabled = this.session.history.length === 0;
    }

    const statusEl = document.getElementById('lyric-sync-status');
    if (statusEl) {
      statusEl.textContent = this.errorMessage || this.statusMessage;
      statusEl.classList.toggle('is-error', Boolean(this.errorMessage));
    }
  }

  private render(): void {
    if (!this.modal || !this.session) return;

    const fit = analyzeLyricsStudyFit(this.session, { durationSec: this.options?.durationSec });
    const stampedCount = this.session.lines.filter((l) => l.timestampSec !== null).length;
    const hasAudioUrl = Boolean(this.options?.audioUrl);

    const fitSummaryHtml = fit
      ? `
        <div class="audio-fit-strip tabular-nums" aria-label="Lyrics study fit">
          <span class="audio-fit-verdict">${escapeHtml(fit.verdict)}</span>
          <span aria-hidden="true">·</span>
          <span>${fit.knownPercent}% known</span>
          <span aria-hidden="true">·</span>
          <span>${fit.iPlusOneCount} i+1 lines</span>
          <span aria-hidden="true">·</span>
          <span>${escapeHtml(fit.estimatedHskBand)}</span>
        </div>
      `
      : '';

    this.modal.innerHTML = `
      <div class="sheet-handle sm:hidden" aria-hidden="true"></div>
      <div class="lyric-sync-header">
        <div class="min-w-0">
          <h2 id="lyric-sync-title" class="font-[var(--font-display)] text-base font-semibold text-[var(--text-primary)] m-0">
            Tap-to-Sync Lyrics (.lrc)
          </h2>
          <p class="text-xs text-[var(--text-muted)] mt-0.5 mb-0">
            Play your track and press Space or tap Stamp Line as each lyric begins.
          </p>
        </div>
        <button id="btn-close-lyric-sync" type="button" class="studio-icon-btn shrink-0" aria-label="Close Tap-to-Sync Studio">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>

      <div class="lyric-sync-meta-grid">
        <input
          id="lyric-sync-title-input"
          type="text"
          class="custom-lesson-input"
          placeholder="Track or episode title"
          value="${escapeHtml(this.session.title)}"
          aria-label="Track title"
        />
        <input
          id="lyric-sync-artist-input"
          type="text"
          class="custom-lesson-input"
          placeholder="Artist or host (optional)"
          value="${escapeHtml(this.session.artist)}"
          aria-label="Artist name"
        />
      </div>

      ${fitSummaryHtml}

      <div class="lyric-sync-player-bar">
        ${
          hasAudioUrl
            ? `<audio id="lyric-sync-audio" class="lyric-sync-audio-el" controls preload="metadata" src="${escapeHtml(this.options!.audioUrl!)}"></audio>`
            : ''
        }
        <div class="lyric-sync-clock-row">
          <span class="lyric-sync-clock-label">Clock</span>
          <span id="lyric-sync-clock" class="lyric-sync-clock tabular-nums">00:00.00</span>
          <div class="flex items-center gap-1.5 ml-auto">
            <button id="btn-lyric-timer-toggle" type="button" class="studio-btn text-xs min-h-[38px] px-3">
              ${this.timerRunning ? 'Pause Timer' : 'Start Timer'}
            </button>
            <button id="btn-lyric-timer-reset" type="button" class="studio-btn studio-btn-ghost text-xs min-h-[38px] px-2.5">
              Reset
            </button>
          </div>
        </div>
        ${
          this.options?.durationSec
            ? `<div class="text-[11px] text-[var(--text-muted)] tabular-nums">Track length: ${formatClockTime(this.options.durationSec)}</div>`
            : ''
        }
      </div>

      <div class="lyric-sync-controls-bar">
        <button id="btn-lyric-stamp" type="button" class="studio-btn studio-btn-primary lyric-stamp-btn">
          Stamp Line (Space)
        </button>
        <button id="btn-lyric-undo" type="button" class="studio-btn min-h-[44px] px-3.5 text-xs" ${this.session.history.length === 0 ? 'disabled' : ''}>
          Undo
        </button>
        <button id="btn-lyric-auto-estimate" type="button" class="studio-btn min-h-[44px] px-3.5 text-xs">
          Auto-Estimate
        </button>
      </div>

      <div class="lyric-sync-progress-row">
        <span id="lyric-sync-progress" class="text-xs font-mono tabular-nums text-[var(--text-muted)]">
          ${stampedCount} / ${this.session.lines.length} lines stamped
        </span>
        <span id="lyric-sync-status" class="lyric-sync-status ${this.errorMessage ? 'is-error' : ''}" role="status" aria-live="polite">
          ${escapeHtml(this.errorMessage || this.statusMessage)}
        </span>
      </div>

      <div id="lyric-sync-lines-list" class="lyric-sync-lines-list" role="list" aria-label="Lyric lines to sync">
        ${this.renderLineListHtml()}
      </div>

      <div class="lyric-sync-footer">
        <button id="btn-lyric-download-lrc" type="button" class="studio-btn min-h-[44px] px-4 text-xs">
          Download .lrc
        </button>
        <button id="btn-lyric-save-launch" type="button" class="studio-btn studio-btn-primary min-h-[44px] px-5 text-xs">
          Save &amp; Launch in Player
        </button>
      </div>
    `;

    const audio = this.getAudioElement();
    if (audio) {
      audio.addEventListener('timeupdate', () => this.updateClockReadout());
    }
  }
}

export const lyricSyncStudioView = new LyricSyncStudioView();
