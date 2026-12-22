/**
 * PURPOSE: Phase 54 — YouTube IFrame Playback Adapter & Lazy API Loader.
 * WHY THIS EXISTS: Implements Sprint 6's MediaPlaybackAdapter seam for YouTube embeds
 *                  with lazy IFrame API loading (zero startup overhead), safe rate/volume/seek
 *                  clamping, mockable YT.Player injection for Jest/Playwright, and clean
 *                  learner-facing error code mapping.
 */

import {
  MediaAdapterKind,
  MediaPlaybackAdapter,
  MIN_PLAYBACK_RATE
} from './mediaPlaybackAdapter.ts';
import { clamp } from './sharedUtils.ts';
import { isValidYouTubeVideoId } from './youtubeUrlParser.ts';

export const YOUTUBE_IFRAME_API_SRC = 'https://www.youtube.com/iframe_api';
export const YOUTUBE_NOCOOKIE_HOST = 'https://www.youtube-nocookie.com';
export const MAX_YOUTUBE_PLAYBACK_RATE = 2.0;

export enum YouTubePlayerState {
  UNSTARTED = -1,
  ENDED = 0,
  PLAYING = 1,
  PAUSED = 2,
  BUFFERING = 3,
  CUED = 5
}

export interface YouTubePlaybackError {
  code: number;
  title: string;
  message: string;
  embedBlocked: boolean;
}

export interface YouTubePlayerLike {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  setPlaybackRate(suggestedRate: number): void;
  getPlaybackRate(): number;
  mute(): void;
  unMute(): void;
  isMuted(): boolean;
  setVolume(volume: number): void; // 0..100
  getVolume(): number; // 0..100
  destroy(): void;
}

export interface YouTubePlayerConstructorOptions {
  host?: string;
  videoId: string;
  width?: string | number;
  height?: string | number;
  playerVars?: Record<string, string | number>;
  events?: {
    onReady?: (event: { target: YouTubePlayerLike }) => void;
    onStateChange?: (event: { data: number; target: YouTubePlayerLike }) => void;
    onError?: (event: { data: number; target: YouTubePlayerLike }) => void;
  };
}

export interface YouTubeNamespaceLike {
  Player: new (
    element: HTMLElement | string,
    options: YouTubePlayerConstructorOptions
  ) => YouTubePlayerLike;
}

declare global {
  interface Window {
    YT?: YouTubeNamespaceLike;
    onYouTubeIframeAPIReady?: () => void;
  }
}

export function mapYouTubeErrorCode(code: number): YouTubePlaybackError {
  switch (code) {
    case 2:
      return {
        code,
        title: 'Invalid YouTube Video ID',
        message: 'Check the YouTube link and re-import this lesson. Your transcript remains studyable below.',
        embedBlocked: false
      };
    case 5:
      return {
        code,
        title: 'Playback Unavailable',
        message: 'This video could not play in the embedded HTML5 player. Your paired transcript stays fully usable below.',
        embedBlocked: false
      };
    case 100:
      return {
        code,
        title: 'Video Not Found or Private',
        message: 'This YouTube video was removed or marked private. You can still study the saved transcript and flashcards.',
        embedBlocked: false
      };
    case 101:
    case 150:
      return {
        code,
        title: 'Embedding Disabled by Creator',
        message: 'The video owner disabled embedded playback. You can watch on YouTube or study the paired transcript & flashcards below.',
        embedBlocked: true
      };
    case -1:
      return {
        code,
        title: 'Offline — YouTube Stream Unavailable',
        message: 'Connect to the internet to stream this YouTube video. Your transcript, Word Study, and flashcards remain available offline.',
        embedBlocked: false
      };
    default:
      return {
        code,
        title: 'YouTube Player Unavailable',
        message: 'Could not load the YouTube player right now. Your transcript and study tools remain ready below.',
        embedBlocked: false
      };
  }
}

export function buildYouTubePlayerVars(options: {
  origin?: string;
  startSeconds?: number;
} = {}): Record<string, string | number> {
  const vars: Record<string, string | number> = {
    playsinline: 1,
    controls: 0,
    rel: 0,
    modestbranding: 1,
    enablejsapi: 1,
    iv_load_policy: 3,
    disablekb: 1
  };

  if (options.origin && /^https?:\/\/[^/\s]+$/i.test(options.origin)) {
    vars.origin = options.origin;
  }

  if (
    typeof options.startSeconds === 'number' &&
    Number.isFinite(options.startSeconds) &&
    options.startSeconds > 0
  ) {
    vars.start = Math.floor(options.startSeconds);
  }

  return vars;
}

let pendingApiPromise: Promise<YouTubeNamespaceLike> | null = null;

/**
 * Lazy-loads https://www.youtube.com/iframe_api ONLY when a learner opens a YouTube lesson.
 * Deduplicates concurrent calls and immediately resolves if window.YT.Player is already present.
 */
export function loadYouTubeIframeApi(timeoutMs = 10_000): Promise<YouTubeNamespaceLike> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('YouTube IFrame API requires a browser environment.'));
  }

  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return Promise.reject(new Error('Offline — cannot load YouTube IFrame API.'));
  }

  if (pendingApiPromise) {
    return pendingApiPromise;
  }

  pendingApiPromise = new Promise<YouTubeNamespaceLike>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };

    const timer = setTimeout(() => {
      pendingApiPromise = null;
      finish(() => reject(new Error('Timed out loading YouTube IFrame API.')));
    }, timeoutMs);

    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        prevReady?.();
      } catch {
        // Ignore third-party callback errors
      }
      if (window.YT && typeof window.YT.Player === 'function') {
        finish(() => resolve(window.YT!));
      } else {
        pendingApiPromise = null;
        finish(() => reject(new Error('YouTube IFrame API loaded without YT.Player.')));
      }
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      `script[src="${YOUTUBE_IFRAME_API_SRC}"]`
    );
    if (!existingScript) {
      const script = document.createElement('script');
      script.src = YOUTUBE_IFRAME_API_SRC;
      script.async = true;
      script.onerror = () => {
        pendingApiPromise = null;
        finish(() => reject(new Error('Failed to load YouTube IFrame API script.')));
      };
      document.head.appendChild(script);
    }
  });

  return pendingApiPromise;
}

export function resetYouTubeApiLoaderForTests(): void {
  pendingApiPromise = null;
}

export interface YouTubeAdapterCallbacks {
  onReady?: () => void;
  onStateChange?: (state: YouTubePlayerState) => void;
  onError?: (error: YouTubePlaybackError) => void;
}

export class YouTubePlaybackAdapter implements MediaPlaybackAdapter {
  private player: YouTubePlayerLike | null;
  private videoId: string;
  private callbacks: YouTubeAdapterCallbacks;
  private destroyed = false;
  private ready = false;
  private playerState: YouTubePlayerState = YouTubePlayerState.UNSTARTED;
  private lastKnownTime = 0;
  private lastKnownDuration = 0;
  private desiredRate = 1.0;
  private desiredVolume = 1.0;
  private desiredMuted = false;
  private pendingSeekSec: number | null = null;
  private lastError: YouTubePlaybackError | null = null;

  constructor(
    videoId: string,
    player: YouTubePlayerLike | null = null,
    callbacks: YouTubeAdapterCallbacks = {}
  ) {
    this.videoId = isValidYouTubeVideoId(videoId) ? videoId : '';
    this.player = player;
    this.callbacks = callbacks;
    if (player) {
      this.ready = true;
    }
  }

  attachPlayer(player: YouTubePlayerLike): void {
    if (this.destroyed) {
      try {
        player.destroy();
      } catch {
        // Ignore cleanup failure
      }
      return;
    }
    this.player = player;
  }

  handlePlayerReady(): void {
    if (this.destroyed) return;
    this.ready = true;
    this.lastError = null;
    if (this.pendingSeekSec !== null) {
      const target = this.pendingSeekSec;
      this.pendingSeekSec = null;
      this.seekTo(target);
    }
    if (this.desiredRate !== 1.0) {
      this.setPlaybackRate(this.desiredRate);
    }
    if (this.desiredMuted) {
      this.setMuted(true);
    } else if (this.desiredVolume !== 1.0) {
      this.setVolume(this.desiredVolume);
    }
    this.callbacks.onReady?.();
  }

  handlePlayerStateChange(stateCode: number): void {
    if (this.destroyed) return;
    this.playerState = stateCode as YouTubePlayerState;
    if (stateCode === YouTubePlayerState.PLAYING || stateCode === YouTubePlayerState.PAUSED) {
      this.lastError = null;
    }
    this.callbacks.onStateChange?.(this.playerState);
  }

  handlePlayerError(errorCode: number): YouTubePlaybackError {
    const mapped = mapYouTubeErrorCode(errorCode);
    this.lastError = mapped;
    this.playerState = YouTubePlayerState.PAUSED;
    if (!this.destroyed) {
      this.callbacks.onError?.(mapped);
    }
    return mapped;
  }

  getVideoId(): string {
    return this.videoId;
  }

  isReady(): boolean {
    return this.ready && !this.destroyed && this.player !== null;
  }

  getError(): YouTubePlaybackError | null {
    return this.lastError;
  }

  getPlayerState(): YouTubePlayerState {
    if (this.destroyed || !this.player) return this.playerState;
    try {
      const s = this.player.getPlayerState();
      if (typeof s === 'number' && Number.isFinite(s)) {
        this.playerState = s as YouTubePlayerState;
      }
    } catch {
      // Keep last known state
    }
    return this.playerState;
  }

  getKind(): MediaAdapterKind {
    return 'youtube';
  }

  play(): void {
    if (this.destroyed || !this.player) return;
    try {
      this.player.playVideo();
      this.playerState = YouTubePlayerState.PLAYING;
    } catch {
      // Ignore player command errors before ready
    }
  }

  pause(): void {
    if (this.destroyed || !this.player) return;
    try {
      this.player.pauseVideo();
      this.playerState = YouTubePlayerState.PAUSED;
    } catch {
      // Ignore player command errors before ready
    }
  }

  seekTo(seconds: number): void {
    if (this.destroyed || !Number.isFinite(seconds)) return;
    const dur = this.getDuration();
    const bounded = dur > 0 ? clamp(seconds, 0, dur) : Math.max(0, seconds);
    this.lastKnownTime = bounded;
    if (!this.player || !this.ready) {
      this.pendingSeekSec = bounded;
      return;
    }
    try {
      this.player.seekTo(bounded, true);
    } catch {
      // Ignore player seek errors before ready
    }
  }

  getCurrentTime(): number {
    if (this.destroyed || !this.player) return this.lastKnownTime;
    try {
      const t = this.player.getCurrentTime();
      if (typeof t === 'number' && Number.isFinite(t) && t >= 0) {
        this.lastKnownTime = t;
        return t;
      }
    } catch {
      // Fall back to last known time
    }
    return this.lastKnownTime;
  }

  getDuration(): number {
    if (this.destroyed || !this.player) return this.lastKnownDuration;
    try {
      const d = this.player.getDuration();
      if (typeof d === 'number' && Number.isFinite(d) && d > 0) {
        this.lastKnownDuration = d;
        return d;
      }
    } catch {
      // Fall back to last known duration
    }
    return this.lastKnownDuration;
  }

  isPaused(): boolean {
    if (this.destroyed || !this.player) return true;
    const state = this.getPlayerState();
    return state !== YouTubePlayerState.PLAYING && state !== YouTubePlayerState.BUFFERING;
  }

  setPlaybackRate(rate: number): void {
    if (this.destroyed || !Number.isFinite(rate)) return;
    const bounded = clamp(rate, MIN_PLAYBACK_RATE, MAX_YOUTUBE_PLAYBACK_RATE);
    this.desiredRate = bounded;
    if (!this.player) return;
    try {
      this.player.setPlaybackRate(bounded);
    } catch {
      // Ignore unsupported rate errors
    }
  }

  getPlaybackRate(): number {
    if (this.destroyed || !this.player) return this.desiredRate;
    try {
      const r = this.player.getPlaybackRate();
      if (typeof r === 'number' && Number.isFinite(r) && r > 0) {
        return clamp(r, MIN_PLAYBACK_RATE, MAX_YOUTUBE_PLAYBACK_RATE);
      }
    } catch {
      // Fall back to desiredRate
    }
    return this.desiredRate;
  }

  setMuted(muted: boolean): void {
    if (this.destroyed) return;
    this.desiredMuted = Boolean(muted);
    if (!this.player) return;
    try {
      if (this.desiredMuted) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
    } catch {
      // Ignore mute errors
    }
  }

  isMuted(): boolean {
    if (this.destroyed || !this.player) return this.desiredMuted || this.desiredVolume === 0;
    try {
      return Boolean(this.player.isMuted()) || this.getVolume() === 0;
    } catch {
      return this.desiredMuted || this.desiredVolume === 0;
    }
  }

  setVolume(vol: number): void {
    if (this.destroyed || !Number.isFinite(vol)) return;
    const bounded = clamp(vol, 0, 1);
    this.desiredVolume = bounded;
    if (bounded === 0) {
      this.desiredMuted = true;
    } else if (this.desiredMuted) {
      this.desiredMuted = false;
    }
    if (!this.player) return;
    try {
      this.player.setVolume(Math.round(bounded * 100));
      if (bounded === 0) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
    } catch {
      // Ignore volume errors
    }
  }

  getVolume(): number {
    if (this.destroyed || !this.player) return this.desiredVolume;
    try {
      const raw = this.player.getVolume();
      if (typeof raw === 'number' && Number.isFinite(raw)) {
        return clamp(raw / 100, 0, 1);
      }
    } catch {
      // Fall back to desiredVolume
    }
    return this.desiredVolume;
  }

  canCaptureFrame(): boolean {
    return false;
  }

  canCacheOffline(): boolean {
    return false;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.ready = false;
    this.playerState = YouTubePlayerState.UNSTARTED;
    const p = this.player;
    this.player = null;
    if (p) {
      try {
        p.destroy();
      } catch {
        // Ignore teardown errors
      }
    }
  }
}
