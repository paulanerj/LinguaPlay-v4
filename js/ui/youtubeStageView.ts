/**
 * PURPOSE: Phase 54 — Isolated YouTube Stage Overlay inside #video-surface.
 * WHY THIS EXISTS: Hosts the privacy-enhanced YouTube IFrame player inside fixed 16:9
 *                  #video-surface geometry (Zero Video Jump <= 1px), lazy-loads the IFrame API
 *                  ONLY when a YouTube lesson opens, bridges RC-1 subtitle sync via engineLoop,
 *                  and surfaces a calm fallback banner when offline or embed-blocked.
 */

import type { CuratedLesson } from '../data/lessonCatalog.ts';
import { stateManager } from '../state.ts';
import {
  getHtmlMediaAdapter,
  setActiveMediaAdapter
} from '../engine/mediaPlaybackAdapter.ts';
import {
  buildYouTubePlayerVars,
  loadYouTubeIframeApi,
  YOUTUBE_NOCOOKIE_HOST,
  YouTubePlaybackAdapter,
  YouTubePlaybackError,
  YouTubePlayerState
} from '../engine/youtubePlaybackAdapter.ts';
import { isValidYouTubeVideoId } from '../engine/youtubeUrlParser.ts';
import {
  pauseActiveExternalAdapter,
  seekActiveExternalAdapter,
  startMediaAdapterClockBridge,
  stopMediaAdapterClockBridge
} from '../engineLoop.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';

class YouTubeStageViewController {
  private mounted = false;
  private surfaceEl: HTMLElement | null = null;
  private overlayEl: HTMLElement | null = null;
  private hostEl: HTMLElement | null = null;
  private fallbackEl: HTMLElement | null = null;
  private autoSyncShortcutEl: HTMLElement | null = null;
  private videoEl: HTMLVideoElement | null = null;

  private isYouTubeMode = false;
  private activeLesson: CuratedLesson | null = null;
  private activeAdapter: YouTubePlaybackAdapter | null = null;
  private activeError: YouTubePlaybackError | null = null;
  private autoSyncDismissedForLessonId = '';
  private sessionSeq = 0;

  mount() {
    if (this.mounted) return;
    this.mounted = true;

    this.surfaceEl = document.getElementById('video-surface');
    this.videoEl = document.querySelector<HTMLVideoElement>('video');
    if (!this.surfaceEl) return;

    let existing = document.getElementById('youtube-stage-overlay');
    if (!existing) {
      existing = document.createElement('div');
      existing.id = 'youtube-stage-overlay';
      existing.className = 'youtube-stage-overlay hidden';
      existing.setAttribute('aria-hidden', 'true');
      existing.innerHTML = `
        <div id="youtube-stage-player-host" class="youtube-stage-player-host"></div>
        <div id="youtube-autosync-shortcut" class="youtube-autosync-shortcut hidden" role="region" aria-label="Auto-caption sync shortcut">
          <button type="button" class="youtube-autosync-action" id="btn-youtube-adjust-sync">
            <span>Auto-captions ·</span>
            <strong>Adjust sync</strong>
          </button>
          <button type="button" class="youtube-autosync-dismiss" id="btn-youtube-dismiss-sync" aria-label="Dismiss auto-caption sync hint">×</button>
        </div>
        <div id="youtube-stage-fallback" class="youtube-stage-fallback hidden" role="status" aria-live="polite"></div>
      `;
      this.surfaceEl.appendChild(existing);
    }

    this.overlayEl = existing;
    this.hostEl = existing.querySelector<HTMLElement>('#youtube-stage-player-host');
    this.fallbackEl = existing.querySelector<HTMLElement>('#youtube-stage-fallback');
    this.autoSyncShortcutEl = existing.querySelector<HTMLElement>('#youtube-autosync-shortcut');

    this.fallbackEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('[data-youtube-retry]')) {
        e.stopPropagation();
        this.retry();
      }
    });

    this.autoSyncShortcutEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('#btn-youtube-dismiss-sync')) {
        e.stopPropagation();
        if (this.activeLesson) {
          this.autoSyncDismissedForLessonId = this.activeLesson.id;
        }
        this.hideAutoSyncShortcut();
        return;
      }
      if (target.closest('#btn-youtube-adjust-sync')) {
        e.stopPropagation();
        this.openSubtitleSyncControl();
      }
    });

    this.bindTransportBridge();
  }

  private bindTransportBridge() {
    document.getElementById('btn-mini-play')?.addEventListener('click', () => {
      if (!this.isYouTubeMode || !this.activeAdapter) return;
      if (this.activeAdapter.isPaused()) {
        void this.activeAdapter.play();
      } else {
        this.activeAdapter.pause();
      }
      this.emitStateUpdate();
    });

    document.getElementById('btn-prev-line')?.addEventListener('click', () => {
      if (!this.isYouTubeMode) return;
      const state = stateManager.peekState();
      if (state.subtitles.length === 0) return;
      const idx = state.subtitles.findIndex((s) => s.id === state.activeSubtitleId);
      const target = idx > 0 ? state.subtitles[idx - 1] : state.subtitles[0];
      if (target) {
        seekActiveExternalAdapter(target.start, { play: true });
      }
    });

    document.getElementById('btn-next-line')?.addEventListener('click', () => {
      if (!this.isYouTubeMode) return;
      const state = stateManager.peekState();
      if (state.subtitles.length === 0) return;
      const idx = state.subtitles.findIndex((s) => s.id === state.activeSubtitleId);
      const nextIdx = idx >= 0 ? Math.min(state.subtitles.length - 1, idx + 1) : 0;
      const target = state.subtitles[nextIdx];
      if (target) {
        seekActiveExternalAdapter(target.start, { play: true });
      }
    });

    document.getElementById('btn-replay-line')?.addEventListener('click', () => {
      if (!this.isYouTubeMode) return;
      const state = stateManager.peekState();
      const active =
        state.subtitles.find((s) => s.id === state.activeSubtitleId) || state.subtitles[0];
      if (active) {
        seekActiveExternalAdapter(active.start, { end: active.end, play: true });
      }
    });

    // Auto-pause on word tap when enabled in YouTube mode
    document.addEventListener('click', (e) => {
      if (!this.isYouTubeMode) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.token')) {
        const autoPauseBtn = document.getElementById('btn-auto-pause');
        const autoPauseOn = autoPauseBtn?.getAttribute('aria-pressed') === 'true';
        if (autoPauseOn) {
          pauseActiveExternalAdapter();
        }
      }
    });

    // Keyboard Play/Pause bridge for Space / K in YouTube mode
    document.addEventListener('keydown', (e) => {
      if (!this.isYouTubeMode || !this.activeAdapter) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space' || e.key === 'k' || e.key === 'K') {
        if (this.activeAdapter.isPaused()) {
          void this.activeAdapter.play();
        } else {
          this.activeAdapter.pause();
        }
        this.emitStateUpdate();
      }
    });
  }

  setActiveLesson(lesson: CuratedLesson | null, startAtSec?: number, forceReload = false) {
    this.mount();

    const isYouTube =
      lesson?.mediaKind === 'youtube' &&
      typeof lesson.youtubeVideoId === 'string' &&
      isValidYouTubeVideoId(lesson.youtubeVideoId);

    if (
      !forceReload &&
      isYouTube &&
      lesson &&
      this.isYouTubeMode &&
      this.activeLesson?.id === lesson.id
    ) {
      return;
    }

    this.sessionSeq += 1;
    const seq = this.sessionSeq;

    if (!isYouTube || !lesson || !lesson.youtubeVideoId) {
      this.teardownYouTube(true);
      return;
    }

    // Tear down any previous YouTube player before creating the new one
    this.teardownYouTube(false);

    this.isYouTubeMode = true;
    this.activeLesson = lesson;
    this.activeError = null;

    if (this.videoEl) {
      try {
        this.videoEl.pause();
      } catch {
        // Ignore pause error
      }
    }

    if (this.surfaceEl && this.overlayEl) {
      this.surfaceEl.classList.add('is-youtube-stage');
      this.overlayEl.classList.remove('hidden');
      this.overlayEl.setAttribute('aria-hidden', 'false');
    }
    this.hideFallback();
    this.syncAutoSyncShortcut(lesson);

    const videoId = lesson.youtubeVideoId;
    const initialStart =
      typeof startAtSec === 'number' && Number.isFinite(startAtSec) && startAtSec > 0
        ? Math.floor(startAtSec)
        : lesson.youtubeStartSec && lesson.youtubeStartSec > 0
          ? Math.floor(lesson.youtubeStartSec)
          : undefined;

    const adapter = new YouTubePlaybackAdapter(videoId, null, {
      onReady: () => {
        if (seq !== this.sessionSeq) return;
        this.hideFallback();
        this.emitStateUpdate();
      },
      onStateChange: (state) => {
        if (seq !== this.sessionSeq) return;
        this.syncMiniPlayIcons(state !== YouTubePlayerState.PLAYING);
        this.emitStateUpdate();
      },
      onError: (err) => {
        if (seq !== this.sessionSeq) return;
        this.activeError = err;
        this.renderFallback(videoId, err.message);
        this.emitStateUpdate();
      }
    });

    this.activeAdapter = adapter;
    setActiveMediaAdapter(adapter);

    startMediaAdapterClockBridge((time, duration) => {
      if (seq !== this.sessionSeq) return;
      window.dispatchEvent(
        new CustomEvent('linguaplay:adapter-tick', {
          detail: { time, duration }
        })
      );
    });

    this.emitStateUpdate();

    // If completely offline and YT API is not already loaded, surface calm fallback right away
    const ytAlreadyPresent = Boolean(
      typeof window !== 'undefined' &&
        (window as unknown as { YT?: { Player?: unknown } }).YT?.Player
    );
    if (typeof navigator !== 'undefined' && navigator.onLine === false && !ytAlreadyPresent) {
      this.activeError = {
        code: -1,
        title: 'Offline',
        message: 'You are offline. The YouTube stream requires an internet connection.',
        embedBlocked: false
      };
      this.renderFallback(videoId, this.activeError.message);
      return;
    }

    void this.mountYouTubePlayer(seq, videoId, initialStart, adapter);
  }

  private async mountYouTubePlayer(
    seq: number,
    videoId: string,
    startSeconds: number | undefined,
    adapter: YouTubePlaybackAdapter
  ) {
    try {
      const YT = await loadYouTubeIframeApi();
      if (seq !== this.sessionSeq || !this.hostEl) return;

      this.hostEl.innerHTML = '';
      const mountNode = document.createElement('div');
      mountNode.id = `yt-player-frame-${seq}`;
      mountNode.style.width = '100%';
      mountNode.style.height = '100%';
      this.hostEl.appendChild(mountNode);

      const origin =
        typeof window !== 'undefined' && window.location?.origin?.startsWith('http')
          ? window.location.origin
          : undefined;

      const player = new YT.Player(mountNode, {
        host: YOUTUBE_NOCOOKIE_HOST,
        videoId,
        width: '100%',
        height: '100%',
        playerVars: buildYouTubePlayerVars({ origin, startSeconds }),
        events: {
          onReady: () => {
            if (seq !== this.sessionSeq) return;
            adapter.handlePlayerReady();
          },
          onStateChange: (ev) => {
            if (seq !== this.sessionSeq) return;
            adapter.handlePlayerStateChange(ev.data);
          },
          onError: (ev) => {
            if (seq !== this.sessionSeq) return;
            adapter.handlePlayerError(ev.data);
          }
        }
      });

      adapter.attachPlayer(player);
    } catch {
      if (seq !== this.sessionSeq) return;
      const message = 'Unable to reach YouTube right now. Check your connection or try again.';
      this.activeError = { code: -1, title: 'Connection unavailable', message, embedBlocked: false };
      this.renderFallback(videoId, message);
      this.emitStateUpdate();
    }
  }

  retry() {
    if (!this.activeLesson) return;
    this.setActiveLesson(this.activeLesson, undefined, true);
  }

  isActive(): boolean {
    return this.isYouTubeMode;
  }

  getError(): YouTubePlaybackError | null {
    return this.activeError;
  }

  private teardownYouTube(restoreHtmlAdapter: boolean) {
    stopMediaAdapterClockBridge();

    if (this.activeAdapter) {
      this.activeAdapter.destroy();
      this.activeAdapter = null;
    }

    if (this.hostEl) {
      this.hostEl.innerHTML = '';
    }
    this.hideFallback();
    this.hideAutoSyncShortcut();
    this.activeError = null;
    this.isYouTubeMode = false;
    this.activeLesson = null;

    if (this.surfaceEl && this.overlayEl) {
      this.surfaceEl.classList.remove('is-youtube-stage');
      this.overlayEl.classList.add('hidden');
      this.overlayEl.setAttribute('aria-hidden', 'true');
    }

    if (restoreHtmlAdapter) {
      const baseHtml = getHtmlMediaAdapter();
      if (baseHtml) {
        setActiveMediaAdapter(baseHtml);
      }
      this.emitStateUpdate();
    }
  }

  private renderFallback(videoId: string, message: string) {
    if (!this.fallbackEl) return;
    const safeWatchUrl = isValidYouTubeVideoId(videoId)
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
      : '';

    this.fallbackEl.innerHTML = `
      <span class="youtube-stage-fallback-kicker">YouTube Stream Unavailable</span>
      <p class="youtube-stage-fallback-title">${escapeHtml(message)}</p>
      <p class="youtube-stage-fallback-desc">
        Your paired transcript, dictionary lookup, Sentence Lab, and FSRS flashcards remain ready below.
      </p>
      <div class="youtube-stage-fallback-actions">
        <button type="button" class="youtube-stage-fallback-btn is-primary" data-youtube-retry="true">
          Retry Stream
        </button>
        ${
          safeWatchUrl
            ? `<a href="${escapeHtml(safeWatchUrl)}" target="_blank" rel="noopener noreferrer" class="youtube-stage-fallback-btn">Open on YouTube</a>`
            : ''
        }
      </div>
    `;
    this.fallbackEl.classList.remove('hidden');
  }

  private hideFallback() {
    if (!this.fallbackEl) return;
    this.fallbackEl.innerHTML = '';
    this.fallbackEl.classList.add('hidden');
  }

  private syncAutoSyncShortcut(lesson: CuratedLesson) {
    if (!this.autoSyncShortcutEl) return;
    const shouldShow =
      lesson.youtubeCaptionType === 'auto_zh' &&
      this.autoSyncDismissedForLessonId !== lesson.id;
    this.autoSyncShortcutEl.classList.toggle('hidden', !shouldShow);
  }

  private hideAutoSyncShortcut() {
    this.autoSyncShortcutEl?.classList.add('hidden');
  }

  private openSubtitleSyncControl() {
    const sheet = document.getElementById('mobile-sheet');
    if (sheet && !sheet.classList.contains('is-open')) {
      document.getElementById('btn-open-sheet')?.click();
    }
    const playbackTab = document.querySelector<HTMLButtonElement>('[data-settings-tab="playback"]');
    playbackTab?.click();
    const syncHost = document.getElementById('subtitle-sync-sheet-host');
    if (syncHost && typeof syncHost.scrollIntoView === 'function') {
      syncHost.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  private syncMiniPlayIcons(paused: boolean) {
    document.getElementById('icon-mini-play')?.classList.toggle('hidden', !paused);
    document.getElementById('icon-mini-pause')?.classList.toggle('hidden', paused);
  }

  private emitStateUpdate() {
    window.dispatchEvent(
      new CustomEvent('linguaplay:adapter-state', {
        detail: {
          kind: this.isYouTubeMode ? 'youtube' : 'html',
          paused: this.activeAdapter ? this.activeAdapter.isPaused() : true
        }
      })
    );
  }
}

export const youtubeStageView = new YouTubeStageViewController();
