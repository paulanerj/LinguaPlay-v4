/**
 * PURPOSE: Framework-Free Media Playback Adapter Seam (Pre-Phase 54 YouTube Lockdown).
 * WHY THIS EXISTS: Isolates direct <video> playback commands behind a clean adapter contract
 *                  so Phase 54 (YouTube) can plug in cleanly without rewriting HUD controllers
 *                  or touching frozen RC-1 runtime core modules.
 */

import { clamp } from './sharedUtils.ts';

export type MediaAdapterKind = 'video' | 'audio' | 'youtube';

export const MIN_PLAYBACK_RATE = 0.25;
export const MAX_PLAYBACK_RATE = 4.0;

export interface MediaPlaybackAdapter {
  getKind(): MediaAdapterKind;
  play(): Promise<void> | void;
  pause(): void;
  seekTo(seconds: number): void;
  getCurrentTime(): number;
  getDuration(): number;
  isPaused(): boolean;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  setMuted(muted: boolean): void;
  isMuted(): boolean;
  setVolume(vol: number): void;
  getVolume(): number;
  canCaptureFrame(): boolean;
  canCacheOffline(): boolean;
}

/**
 * Minimal structural subset of HTMLMediaElement so HtmlMediaPlaybackAdapter
 * remains 100% testable in Node/Jest without full DOM video stubs.
 */
export interface HtmlMediaLike {
  currentTime: number;
  readonly duration: number;
  readonly paused: boolean;
  playbackRate: number;
  muted: boolean;
  volume: number;
  play(): Promise<void> | void;
  pause(): void;
}

export class HtmlMediaPlaybackAdapter implements MediaPlaybackAdapter {
  private media: HtmlMediaLike;
  private kind: 'video' | 'audio';

  constructor(media: HtmlMediaLike, kind: 'video' | 'audio' = 'video') {
    this.media = media;
    this.kind = kind;
  }

  getKind(): MediaAdapterKind {
    return this.kind;
  }

  setKind(kind: 'video' | 'audio'): void {
    this.kind = kind;
  }

  getElement(): HtmlMediaLike {
    return this.media;
  }

  play(): Promise<void> | void {
    return this.media.play();
  }

  pause(): void {
    this.media.pause();
  }

  seekTo(seconds: number): void {
    if (!Number.isFinite(seconds)) return;
    const dur = this.getDuration();
    const bounded = dur > 0 ? clamp(seconds, 0, dur) : Math.max(0, seconds);
    this.media.currentTime = bounded;
  }

  getCurrentTime(): number {
    const t = this.media.currentTime;
    return Number.isFinite(t) && t >= 0 ? t : 0;
  }

  getDuration(): number {
    const d = this.media.duration;
    return Number.isFinite(d) && d > 0 ? d : 0;
  }

  isPaused(): boolean {
    return Boolean(this.media.paused);
  }

  setPlaybackRate(rate: number): void {
    if (!Number.isFinite(rate)) return;
    this.media.playbackRate = clamp(rate, MIN_PLAYBACK_RATE, MAX_PLAYBACK_RATE);
  }

  getPlaybackRate(): number {
    const r = this.media.playbackRate;
    return Number.isFinite(r) && r > 0 ? r : 1;
  }

  setMuted(muted: boolean): void {
    this.media.muted = Boolean(muted);
  }

  isMuted(): boolean {
    return Boolean(this.media.muted) || this.getVolume() === 0;
  }

  setVolume(vol: number): void {
    if (!Number.isFinite(vol)) return;
    const bounded = clamp(vol, 0, 1);
    this.media.volume = bounded;
    if (bounded === 0) {
      this.media.muted = true;
    } else if (this.media.muted && bounded > 0) {
      this.media.muted = false;
    }
  }

  getVolume(): number {
    const v = this.media.volume;
    return Number.isFinite(v) ? clamp(v, 0, 1) : 1;
  }

  canCaptureFrame(): boolean {
    return this.kind === 'video';
  }

  canCacheOffline(): boolean {
    return this.kind === 'video' || this.kind === 'audio';
  }
}

let activeMediaAdapter: MediaPlaybackAdapter | null = null;
let baseHtmlMediaAdapter: HtmlMediaPlaybackAdapter | null = null;
const adapterListeners: Array<(adapter: MediaPlaybackAdapter | null) => void> = [];

export function setActiveMediaAdapter(adapter: MediaPlaybackAdapter | null): void {
  if (adapter instanceof HtmlMediaPlaybackAdapter) {
    baseHtmlMediaAdapter = adapter;
  }
  activeMediaAdapter = adapter;
  adapterListeners.forEach((fn) => fn(adapter));
}

export function getActiveMediaAdapter(): MediaPlaybackAdapter | null {
  return activeMediaAdapter;
}

export function getHtmlMediaAdapter(): HtmlMediaPlaybackAdapter | null {
  return baseHtmlMediaAdapter;
}

export function subscribeActiveMediaAdapter(
  fn: (adapter: MediaPlaybackAdapter | null) => void
): () => void {
  adapterListeners.push(fn);
  return () => {
    const idx = adapterListeners.indexOf(fn);
    if (idx >= 0) adapterListeners.splice(idx, 1);
  };
}

