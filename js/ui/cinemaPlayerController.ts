/**
 * PURPOSE: Phase 17 — Custom Cinematic Video Player & Subtitle Stage Controller.
 * WHY THIS EXISTS: Replaces raw native browser <video controls> with an auto-hiding
 *                  cinema HUD featuring subtitle cue tick marks, interactive timeline
 *                  scrubbing with line preview, center play/pause feedback, speed cycle,
 *                  volume control, and mobile/desktop fullscreen support.
 */

import { Subtitle } from '../state.ts';
import {
  HtmlMediaPlaybackAdapter,
  MediaPlaybackAdapter,
  setActiveMediaAdapter,
  subscribeActiveMediaAdapter
} from '../engine/mediaPlaybackAdapter.ts';
import { clamp, formatClockTime } from '../engine/sharedUtils.ts';
import { resolveClassicFilmFallbackUrl } from '../data/classicFilmsManifest.ts';
import { soundEffects } from './soundEffects.ts';

export interface CinemaPlayerActions {
  onCycleSpeed: () => void;
  onSeek: (seconds: number) => void;
}

export class CinemaPlayerController {
  private video: HTMLVideoElement | null;
  private adapter: MediaPlaybackAdapter | null;
  private surface: HTMLElement | null;
  private hud: HTMLElement | null;
  private centerBtn: HTMLButtonElement | null;
  private playBtn: HTMLButtonElement | null;
  private skipBackBtn: HTMLButtonElement | null;
  private skipFwdBtn: HTMLButtonElement | null;
  private timeReadout: HTMLElement | null;
  private timeline: HTMLElement | null;
  private timelineBuffered: HTMLElement | null;
  private timelinePlayed: HTMLElement | null;
  private timelineThumb: HTMLElement | null;
  private timelineTicks: HTMLElement | null;
  private timelineAbEl: HTMLElement | null;
  private timelineTooltip: HTMLElement | null;
  private abBtn: HTMLButtonElement | null;
  private skipGapsBtn: HTMLButtonElement | null;
  private speedBtn: HTMLButtonElement | null;
  private muteBtn: HTMLButtonElement | null;
  private volumeSlider: HTMLInputElement | null;
  private fullscreenBtn: HTMLButtonElement | null;
  private topTitleEl: HTMLElement | null;
  private topMetaEl: HTMLElement | null;
  private tapRippleEl: HTMLElement | null;

  private actions: CinemaPlayerActions;
  private subtitles: Subtitle[] = [];
  private isScrubbing = false;
  private hudVisible = true;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private rippleTimer: ReturnType<typeof setTimeout> | null = null;
  private lastDuration = 0;
  private triedMirrorFallback = false;

  // Phase 26: A-B Segment Loop, Double-Tap Seek & Silence-Gap Skipper
  private loopA: number | null = null;
  private loopB: number | null = null;
  private skipSilenceGaps = false;
  private lastGapSkipAt = 0;
  private lastCanvasTapAt = 0;
  private lastCanvasTapZone: 'left' | 'center' | 'right' = 'center';
  private singleTapTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    video: HTMLVideoElement | null,
    actions: CinemaPlayerActions,
    adapter?: MediaPlaybackAdapter | null
  ) {
    this.video = video;
    this.adapter = adapter ?? (video ? new HtmlMediaPlaybackAdapter(video, 'video') : null);
    setActiveMediaAdapter(this.adapter);
    this.actions = actions;

    this.surface = document.getElementById('video-surface');
    this.hud = document.getElementById('cinema-hud');
    this.centerBtn = document.getElementById('btn-cinema-center-play') as HTMLButtonElement | null;
    this.playBtn = document.getElementById('btn-cinema-play') as HTMLButtonElement | null;
    this.skipBackBtn = document.getElementById('btn-cinema-back-5') as HTMLButtonElement | null;
    this.skipFwdBtn = document.getElementById('btn-cinema-fwd-5') as HTMLButtonElement | null;
    this.timeReadout = document.getElementById('cinema-time-readout');
    this.timeline = document.getElementById('cinema-timeline');
    this.timelineBuffered = document.getElementById('cinema-timeline-buffered');
    this.timelinePlayed = document.getElementById('cinema-timeline-played');
    this.timelineThumb = document.getElementById('cinema-timeline-thumb');
    this.timelineTicks = document.getElementById('cinema-timeline-ticks');
    this.timelineAbEl = document.getElementById('cinema-timeline-ab');
    this.timelineTooltip = document.getElementById('cinema-timeline-tooltip');
    this.abBtn = document.getElementById('btn-cinema-ab') as HTMLButtonElement | null;
    this.skipGapsBtn = document.getElementById('btn-cinema-skip-gaps') as HTMLButtonElement | null;
    this.speedBtn = document.getElementById('btn-cinema-speed') as HTMLButtonElement | null;
    this.muteBtn = document.getElementById('btn-cinema-mute') as HTMLButtonElement | null;
    this.volumeSlider = document.getElementById('cinema-volume-slider') as HTMLInputElement | null;
    this.fullscreenBtn = document.getElementById('btn-cinema-fullscreen') as HTMLButtonElement | null;
    this.topTitleEl = document.getElementById('cinema-stage-title');
    this.topMetaEl = document.getElementById('cinema-stage-meta');
    this.tapRippleEl = document.getElementById('cinema-tap-ripple');

    this.bindVideoEvents();
    this.bindExternalAdapterEvents();
    this.bindControls();
    this.bindTimelineScrubbing();
    this.syncPlaybackUI();
    this.syncVolumeUI();
    this.syncABLoopUI();
    this.syncTimelineUI();
    this.syncBufferedUI();
    this.setHudVisible(true);
  }

  setLessonInfo(title: string, meta: string, posterUrl?: string) {
    this.triedMirrorFallback = false;
    if (this.topTitleEl) this.topTitleEl.textContent = title;
    if (this.topMetaEl) this.topMetaEl.textContent = meta;
    if (this.video) {
      if (posterUrl) {
        this.video.poster = posterUrl;
      } else {
        this.video.removeAttribute('poster');
      }
    }
    this.syncTimelineUI();
    this.syncBufferedUI();
  }

  setSpeedLabel(speed: number) {
    if (this.adapter?.getKind() === 'youtube') {
      this.adapter.setPlaybackRate(speed);
    }
    if (this.speedBtn) {
      this.speedBtn.textContent = `${Number(speed.toFixed(2))}x`;
    }
  }

  setSubtitles(subtitles: Subtitle[]) {
    this.subtitles = subtitles;
    this.clearABLoop(false);
    this.lastDuration = this.getEffectiveDuration();
    this.renderCueTicks();
    this.syncTimelineUI();
  }

  getAdapter(): MediaPlaybackAdapter | null {
    return this.adapter;
  }

  setAdapter(adapter: MediaPlaybackAdapter | null) {
    this.adapter = adapter;
    setActiveMediaAdapter(adapter);
    this.syncPlaybackUI();
    this.syncVolumeUI();
    this.syncTimelineUI();
  }

  private seekToTime(seconds: number) {
    if (this.adapter?.getKind() === 'youtube') {
      this.adapter.seekTo(seconds);
    }
    this.actions.onSeek(seconds);
  }

  private bindExternalAdapterEvents() {
    subscribeActiveMediaAdapter((next) => {
      this.adapter = next;
      this.lastDuration = this.getEffectiveDuration();
      this.renderCueTicks();
      this.syncPlaybackUI();
      this.syncVolumeUI();
      this.syncTimelineUI();
      this.syncABLoopUI();
    });

    window.addEventListener('linguaplay:adapter-state', () => {
      if (this.adapter?.getKind() !== 'youtube') return;
      this.syncPlaybackUI();
      this.syncVolumeUI();
      this.syncTimelineUI();
      if (this.adapter.isPaused()) {
        this.setHudVisible(true);
        this.clearHideTimer();
      } else {
        this.scheduleAutoHide();
      }
    });

    window.addEventListener('linguaplay:adapter-tick', () => {
      if (this.adapter?.getKind() !== 'youtube') return;
      const nextDur = this.getEffectiveDuration();
      if (Math.abs(nextDur - this.lastDuration) > 0.5) {
        this.lastDuration = nextDur;
        this.renderCueTicks();
      }
      if (!this.isScrubbing) {
        this.syncTimelineUI();
        this.handleActiveLoopOrGapSkip();
      }
    });
  }

  private getEffectiveDuration(): number {
    const mediaDur = this.adapter?.getDuration() ?? 0;
    if (mediaDur > 0) return mediaDur;
    if (this.subtitles.length > 0) {
      return Math.max(1, this.subtitles[this.subtitles.length - 1].end);
    }
    return 0;
  }

  private renderCueTicks() {
    if (!this.timelineTicks) return;
    const duration = this.getEffectiveDuration();
    if (duration <= 0 || this.subtitles.length === 0) {
      this.timelineTicks.innerHTML = '';
      return;
    }

    // Cap rendered cue markers at 96 evenly distributed ticks so long 341–3,000 line films stay crisp
    const maxTicks = 96;
    const step = Math.max(1, Math.ceil(this.subtitles.length / maxTicks));
    const parts: string[] = [];

    for (let i = 0; i < this.subtitles.length; i += step) {
      const pct = clamp((this.subtitles[i].start / duration) * 100, 0, 100);
      parts.push(`<span class="cinema-cue-tick" style="left:${pct.toFixed(2)}%"></span>`);
    }

    this.timelineTicks.innerHTML = parts.join('');
  }

  private bindVideoEvents() {
    if (!this.video) return;

    this.video.addEventListener('play', () => {
      this.syncPlaybackUI();
      this.scheduleAutoHide();
    });

    this.video.addEventListener('pause', () => {
      this.syncPlaybackUI();
      this.setHudVisible(true);
      this.clearHideTimer();
    });

    this.video.addEventListener('ended', () => {
      this.syncPlaybackUI();
      this.setHudVisible(true);
    });

    const syncMediaReady = () => {
      const nextDur = this.getEffectiveDuration();
      if (Math.abs(nextDur - this.lastDuration) > 0.5) {
        this.lastDuration = nextDur;
        this.renderCueTicks();
      }
      this.syncTimelineUI();
      this.syncBufferedUI();
    };

    this.video.addEventListener('loadedmetadata', syncMediaReady);
    this.video.addEventListener('loadeddata', syncMediaReady);
    this.video.addEventListener('canplay', syncMediaReady);
    this.video.addEventListener('durationchange', syncMediaReady);

    this.video.addEventListener('error', () => {
      if (!this.video || this.triedMirrorFallback) return;
      const currentUrl = this.video.currentSrc || this.video.src || '';
      const fallbackUrl = resolveClassicFilmFallbackUrl(currentUrl);
      if (fallbackUrl && fallbackUrl !== currentUrl) {
        this.triedMirrorFallback = true;
        this.video.src = fallbackUrl;
        this.video.load();
      }
    });

    this.video.addEventListener('timeupdate', () => {
      if (!this.isScrubbing) {
        this.syncTimelineUI();
        this.handleActiveLoopOrGapSkip();
      }
    });

    this.video.addEventListener('progress', () => {
      this.syncBufferedUI();
    });

    this.video.addEventListener('volumechange', () => {
      this.syncVolumeUI();
    });
  }

  private bindControls() {
    const togglePlay = (showRipple = false) => {
      if (!this.adapter) return;
      if (this.adapter.isPaused()) {
        const res = this.adapter.play();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          void (res as Promise<void>).catch(() => {});
        }
        if (showRipple) this.flashTapRipple('play');
      } else {
        this.adapter.pause();
        if (showRipple) this.flashTapRipple('pause');
      }
      if (this.adapter.getKind() === 'youtube') {
        this.syncPlaybackUI();
      }
    };

    this.playBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlay(false);
    });

    this.centerBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      togglePlay(true);
    });

    // Clicking empty video canvas: double-tap left/right = ±5s seek; single-tap = HUD/play toggle
    this.surface?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (
        target.closest('#cinema-hud') ||
        target.closest('#subtitle-display') ||
        target.closest('.youtube-stage-fallback') ||
        target.closest('button') ||
        target.closest('input') ||
        target.closest('a')
      ) {
        return;
      }

      const rect = this.surface?.getBoundingClientRect();
      const relX = rect && rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      const zone: 'left' | 'center' | 'right' =
        relX < 0.34 ? 'left' : relX > 0.66 ? 'right' : 'center';

      const now = Date.now();
      if (zone !== 'center' && zone === this.lastCanvasTapZone && now - this.lastCanvasTapAt < 320) {
        if (this.singleTapTimer) {
          clearTimeout(this.singleTapTimer);
          this.singleTapTimer = null;
        }
        this.lastCanvasTapAt = 0;
        if (this.adapter) {
          const dur = this.getEffectiveDuration();
          const delta = zone === 'left' ? -5 : 5;
          const cur = this.adapter.getCurrentTime();
          const next = dur > 0 ? clamp(cur + delta, 0, dur) : Math.max(0, cur + delta);
          this.seekToTime(next);
          this.syncTimelineUI();
          soundEffects.play('step', true);
          this.flashTapRipple(zone === 'left' ? 'back5' : 'fwd5');
          this.scheduleAutoHide();
        }
        return;
      }

      this.lastCanvasTapAt = now;
      this.lastCanvasTapZone = zone;

      if (zone !== 'center') {
        if (this.singleTapTimer) clearTimeout(this.singleTapTimer);
        this.singleTapTimer = setTimeout(() => {
          this.singleTapTimer = null;
          if (window.matchMedia('(pointer: coarse)').matches && this.adapter && !this.adapter.isPaused() && !this.hudVisible) {
            this.setHudVisible(true);
            this.scheduleAutoHide();
            return;
          }
          togglePlay(true);
        }, 230);
        return;
      }

      if (window.matchMedia('(pointer: coarse)').matches && this.adapter && !this.adapter.isPaused() && !this.hudVisible) {
        this.setHudVisible(true);
        this.scheduleAutoHide();
        return;
      }

      togglePlay(true);
    });

    // Hover & movement wake HUD smoothly on desktop
    this.surface?.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'mouse') {
        this.setHudVisible(true);
        this.scheduleAutoHide();
      }
    });

    this.surface?.addEventListener('mouseleave', () => {
      if (this.adapter && !this.adapter.isPaused() && !this.isScrubbing) {
        this.setHudVisible(false);
      }
    });

    this.skipBackBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.adapter) return;
      const next = Math.max(0, this.adapter.getCurrentTime() - 5);
      this.seekToTime(next);
      this.syncTimelineUI();
      this.scheduleAutoHide();
    });

    this.skipFwdBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.adapter) return;
      const dur = this.getEffectiveDuration();
      const cur = this.adapter.getCurrentTime();
      const next = dur > 0 ? Math.min(dur, cur + 5) : cur + 5;
      this.seekToTime(next);
      this.syncTimelineUI();
      this.scheduleAutoHide();
    });

    this.abBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.cycleABLoop();
      this.scheduleAutoHide();
    });

    this.skipGapsBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.skipSilenceGaps = !this.skipSilenceGaps;
      soundEffects.play(this.skipSilenceGaps ? 'toggleOn' : 'toggleOff', true);
      this.skipGapsBtn?.classList.toggle('is-active', this.skipSilenceGaps);
      this.skipGapsBtn?.setAttribute('aria-pressed', String(this.skipSilenceGaps));
      this.scheduleAutoHide();
    });

    this.speedBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.actions.onCycleSpeed();
      this.scheduleAutoHide();
    });

    this.muteBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!this.adapter) return;
      const nextMuted = !this.adapter.isMuted();
      this.adapter.setMuted(nextMuted);
      if (!nextMuted && this.adapter.getVolume() === 0) {
        this.adapter.setVolume(0.8);
      }
      this.syncVolumeUI();
    });

    this.volumeSlider?.addEventListener('input', (e) => {
      e.stopPropagation();
      if (!this.adapter || !this.volumeSlider) return;
      const val = parseFloat(this.volumeSlider.value);
      if (!Number.isNaN(val)) {
        this.adapter.setVolume(val);
      }
      this.syncVolumeUI();
    });

    this.fullscreenBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.toggleFullscreen();
    });

    document.addEventListener('fullscreenchange', () => {
      const isFs = Boolean(document.fullscreenElement);
      this.surface?.classList.toggle('is-fullscreen', isFs);
      this.fullscreenBtn?.setAttribute('aria-pressed', String(isFs));
    });
  }

  private bindTimelineScrubbing() {
    if (!this.timeline) return;

    const getRatioFromClientX = (clientX: number): number => {
      if (!this.timeline) return 0;
      const rect = this.timeline.getBoundingClientRect();
      return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    };

    const updateTooltip = (ratio: number) => {
      if (!this.timelineTooltip) return;
      const duration = this.getEffectiveDuration();
      if (duration <= 0) {
        this.timelineTooltip.classList.add('hidden');
        return;
      }
      const sec = ratio * duration;
      const cue = this.findCueNearTime(sec);
      const timeLabel = formatClockTime(sec);
      this.timelineTooltip.textContent = cue ? `${timeLabel} · ${cue.text.slice(0, 18)}` : timeLabel;
      this.timelineTooltip.style.left = `${clamp(ratio * 100, 10, 90).toFixed(2)}%`;
      this.timelineTooltip.classList.remove('hidden');
    };

    const seekToRatio = (ratio: number) => {
      const duration = this.getEffectiveDuration();
      if (duration <= 0) return;
      const targetSec = ratio * duration;
      this.applyProgressVisual(ratio, targetSec, duration);
      this.seekToTime(targetSec);
    };

    this.timeline.addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      e.preventDefault();
      this.isScrubbing = true;
      this.timeline?.classList.add('is-scrubbing');
      this.clearHideTimer();
      try {
        this.timeline?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      const ratio = getRatioFromClientX(e.clientX);
      updateTooltip(ratio);
      seekToRatio(ratio);
    });

    this.timeline.addEventListener('pointermove', (e) => {
      const ratio = getRatioFromClientX(e.clientX);
      if (this.isScrubbing) {
        e.preventDefault();
        updateTooltip(ratio);
        seekToRatio(ratio);
      } else if (e.pointerType === 'mouse') {
        updateTooltip(ratio);
      }
    });

    const endScrub = (e: PointerEvent) => {
      if (!this.isScrubbing) return;
      this.isScrubbing = false;
      this.timeline?.classList.remove('is-scrubbing');
      this.timelineTooltip?.classList.add('hidden');
      try {
        this.timeline?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      this.scheduleAutoHide();
    };

    this.timeline.addEventListener('pointerup', endScrub);
    this.timeline.addEventListener('pointercancel', endScrub);
    this.timeline.addEventListener('pointerleave', () => {
      if (!this.isScrubbing) {
        this.timelineTooltip?.classList.add('hidden');
      }
    });

    this.timeline.addEventListener('keydown', (e) => {
      if (!this.adapter) return;
      const dur = this.getEffectiveDuration();
      if (dur <= 0) return;
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault();
        const delta = e.key === 'ArrowRight' ? 5 : -5;
        this.seekToTime(clamp(this.adapter.getCurrentTime() + delta, 0, dur));
        this.syncTimelineUI();
      }
    });
  }

  private findCueNearTime(sec: number): Subtitle | null {
    const subs = this.subtitles;
    const n = subs.length;
    if (n === 0) return null;
    let lo = 0;
    let hi = n - 1;
    let cand = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (subs[mid].start <= sec) {
        cand = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (cand >= 0 && sec <= subs[cand].end + 1.5) return subs[cand];
    return null;
  }

  private toggleFullscreen() {
    if (!this.surface || !this.video) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (this.surface.requestFullscreen) {
      void this.surface.requestFullscreen().catch(() => {
        const webkitVideo = this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
        webkitVideo.webkitEnterFullscreen?.();
      });
    } else {
      const webkitVideo = this.video as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
      webkitVideo.webkitEnterFullscreen?.();
    }
  }

  cycleABLoop() {
    if (!this.adapter) return;
    const nowSec = this.adapter.getCurrentTime();

    if (this.loopA === null) {
      this.loopA = nowSec;
      this.loopB = null;
      soundEffects.play('toggleOn', true);
    } else if (this.loopB === null) {
      let a = this.loopA;
      let b = nowSec;
      if (b < a) [a, b] = [b, a];
      if (b - a < 0.8) {
        b = a + 2.5;
      }
      this.loopA = a;
      this.loopB = b;
      soundEffects.play('success', true);
      this.seekToTime(a);
      if (this.adapter.isPaused()) {
        const res = this.adapter.play();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          void (res as Promise<void>).catch(() => {});
        }
      }
    } else {
      this.clearABLoop(true);
      return;
    }

    this.syncABLoopUI();
  }

  clearABLoop(playSound = false) {
    this.loopA = null;
    this.loopB = null;
    if (playSound) soundEffects.play('toggleOff', true);
    this.syncABLoopUI();
  }

  private syncABLoopUI() {
    if (this.abBtn) {
      const hasA = this.loopA !== null;
      const hasBoth = this.loopA !== null && this.loopB !== null;
      this.abBtn.classList.toggle('is-partial', hasA && !hasBoth);
      this.abBtn.classList.toggle('is-active', hasBoth);
      this.abBtn.setAttribute('aria-pressed', String(hasA));
      this.abBtn.textContent = hasBoth ? 'A–B ●' : hasA ? 'A · …' : 'A–B';
    }

    if (!this.timelineAbEl) return;
    const dur = this.getEffectiveDuration();
    if (this.loopA !== null && this.loopB !== null && dur > 0) {
      const leftPct = clamp((this.loopA / dur) * 100, 0, 100);
      const rightPct = clamp((this.loopB / dur) * 100, leftPct + 0.5, 100);
      this.timelineAbEl.style.left = `${leftPct.toFixed(2)}%`;
      this.timelineAbEl.style.width = `${(rightPct - leftPct).toFixed(2)}%`;
      this.timelineAbEl.classList.remove('hidden');
    } else {
      this.timelineAbEl.classList.add('hidden');
    }
  }

  private handleActiveLoopOrGapSkip() {
    if (!this.adapter || this.adapter.isPaused()) return;
    const t = this.adapter.getCurrentTime();

    // 1. A–B Segment Loop takes highest priority
    if (this.loopA !== null && this.loopB !== null) {
      if (t >= this.loopB || t < this.loopA - 0.5) {
        this.seekToTime(this.loopA);
      }
      return;
    }

    // 2. Smart Silence-Gap Skipper (fast-forward dead air > 2.5s between dialogue lines)
    if (!this.skipSilenceGaps || this.subtitles.length === 0) return;
    const now = Date.now();
    if (now - this.lastGapSkipAt < 900) return;

    // Binary search for next subtitle starting after t
    const subs = this.subtitles;
    let lo = 0;
    let hi = subs.length - 1;
    let activeOrPrev = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (subs[mid].start <= t) {
        activeOrPrev = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }

    // If inside an active subtitle (with 0.4s grace), do not skip
    if (activeOrPrev >= 0 && t <= subs[activeOrPrev].end + 0.4) return;

    const nextCue = subs[activeOrPrev + 1];
    if (nextCue && nextCue.start - t > 2.6) {
      this.lastGapSkipAt = now;
      const target = Math.max(t + 0.5, nextCue.start - 0.35);
      this.seekToTime(target);
      this.flashTapRipple('skip');
    }
  }

  private flashTapRipple(state: 'play' | 'pause' | 'back5' | 'fwd5' | 'skip') {
    if (!this.tapRippleEl) return;
    this.tapRippleEl.classList.remove('is-left', 'is-right', 'is-flashing');

    if (state === 'back5') {
      this.tapRippleEl.classList.add('is-left');
      this.tapRippleEl.textContent = '-5s';
    } else if (state === 'fwd5') {
      this.tapRippleEl.classList.add('is-right');
      this.tapRippleEl.textContent = '+5s';
    } else if (state === 'skip') {
      this.tapRippleEl.classList.add('is-right');
      this.tapRippleEl.textContent = 'Skip »';
    } else {
      this.tapRippleEl.innerHTML =
        state === 'play'
          ? `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" /></svg>`
          : `<svg width="26" height="26" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>`;
    }

    void this.tapRippleEl.offsetWidth;
    this.tapRippleEl.classList.add('is-flashing');
    if (this.rippleTimer) clearTimeout(this.rippleTimer);
    this.rippleTimer = setTimeout(() => {
      this.tapRippleEl?.classList.remove('is-flashing', 'is-left', 'is-right');
    }, 420);
  }

  private setHudVisible(visible: boolean) {
    this.hudVisible = visible;
    this.surface?.classList.toggle('hud-visible', visible);
    this.hud?.setAttribute('data-visible', String(visible));
  }

  private clearHideTimer() {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  private scheduleAutoHide() {
    this.clearHideTimer();
    if (!this.adapter || this.adapter.isPaused() || this.isScrubbing) return;
    this.hideTimer = setTimeout(() => {
      if (this.adapter && !this.adapter.isPaused() && !this.isScrubbing) {
        this.setHudVisible(false);
      }
    }, 2600);
  }

  private syncPlaybackUI() {
    const paused = !this.adapter || this.adapter.isPaused();
    this.surface?.classList.toggle('is-paused', paused);
    this.playBtn?.setAttribute('aria-label', paused ? 'Play video' : 'Pause video');
    document.getElementById('icon-cinema-play')?.classList.toggle('hidden', !paused);
    document.getElementById('icon-cinema-pause')?.classList.toggle('hidden', paused);
  }

  private lastFormattedTime = '';
  private lastAriaPct = -1;
  private lastPlayedRatio = -1;
  private lastBufferedRatio = -1;

  private applyProgressVisual(ratio: number, current: number, duration: number) {
    const clamped = clamp(ratio, 0, 1);
    if (Math.abs(clamped - this.lastPlayedRatio) >= 0.0005) {
      this.lastPlayedRatio = clamped;
      if (this.timelinePlayed) {
        this.timelinePlayed.style.transform = `scaleX(${clamped.toFixed(4)})`;
      }
      if (this.timelineThumb) {
        this.timelineThumb.style.left = `${(clamped * 100).toFixed(3)}%`;
      }
    }

    const formatted = `${formatClockTime(current)} / ${formatClockTime(duration)}`;
    if (this.timeReadout && formatted !== this.lastFormattedTime) {
      this.lastFormattedTime = formatted;
      this.timeReadout.textContent = formatted;
    }

    const ariaPct = Math.round(clamped * 100);
    if (ariaPct !== this.lastAriaPct) {
      this.lastAriaPct = ariaPct;
      this.timeline?.setAttribute('aria-valuenow', String(ariaPct));
    }
  }

  private syncTimelineUI() {
    if (!this.adapter) return;
    const duration = this.getEffectiveDuration();
    const current = this.adapter.getCurrentTime();
    const ratio = duration > 0 ? Math.min(1, current / duration) : 0;
    this.applyProgressVisual(ratio, current, duration);
  }

  private syncBufferedUI() {
    if (!this.video || !this.timelineBuffered) return;
    const duration = this.getEffectiveDuration();
    if (duration <= 0 || this.video.buffered.length === 0) {
      if (this.lastBufferedRatio !== 0) {
        this.lastBufferedRatio = 0;
        this.timelineBuffered.style.transform = 'scaleX(0)';
      }
      return;
    }
    const end = this.video.buffered.end(this.video.buffered.length - 1);
    const ratio = clamp(end / duration, 0, 1);
    if (Math.abs(ratio - this.lastBufferedRatio) >= 0.002) {
      this.lastBufferedRatio = ratio;
      this.timelineBuffered.style.transform = `scaleX(${ratio.toFixed(4)})`;
    }
  }

  private syncVolumeUI() {
    if (!this.adapter) return;
    const muted = this.adapter.isMuted();
    document.getElementById('icon-cinema-vol-on')?.classList.toggle('hidden', muted);
    document.getElementById('icon-cinema-vol-off')?.classList.toggle('hidden', !muted);
    this.muteBtn?.setAttribute('aria-label', muted ? 'Unmute audio' : 'Mute audio');
    if (this.volumeSlider) {
      this.volumeSlider.value = muted ? '0' : String(this.adapter.getVolume());
    }
  }
}
