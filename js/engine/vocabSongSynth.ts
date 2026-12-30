/**
 * PURPOSE: Phase 63 — Lightweight Web Audio API Pentatonic Vocab Song Synthesizer & Lyria Seam (Zero DOM).
 * WHY THIS EXISTS: Plays a pleasant, soft pentatonic backing beat synced to a generated vocabulary
 *                  song's BPM and `.lrc` line timestamps with clean start/stop/mute lifecycle and
 *                  zero audio leaks, while exposing a clean `MusicGenerationProvider` interface
 *                  ready for future server-side Lyria backing-track generation.
 */

import type { GeneratedLine } from './contentTestGate.ts';
import type { ContentSetting } from './parametricBriefEngine.ts';

export interface MusicGenerationRequest {
  title: string;
  bpm: number;
  setting: ContentSetting;
  durationSec: number;
  lyricsPrompt: string;
}

export interface MusicGenerationResult {
  available: boolean;
  audioUrl?: string;
  providerName: string;
  reason?: string;
}

export interface MusicGenerationProvider {
  readonly name: string;
  generateBackingTrack(
    req: MusicGenerationRequest,
    signal?: AbortSignal
  ): Promise<MusicGenerationResult>;
}

/**
 * Default no-op provider; future Lyria server-side audio synthesis plugs in via setMusicGenerationProvider().
 */
export const noopMusicGenerationProvider: MusicGenerationProvider = {
  name: 'web-audio-pentatonic-fallback',
  async generateBackingTrack(): Promise<MusicGenerationResult> {
    return {
      available: false,
      providerName: 'web-audio-pentatonic-fallback',
      reason: 'Using built-in Web Audio pentatonic synth'
    };
  }
};

let activeMusicProvider: MusicGenerationProvider = noopMusicGenerationProvider;

export function getMusicGenerationProvider(): MusicGenerationProvider {
  return activeMusicProvider;
}

export function setMusicGenerationProvider(provider: MusicGenerationProvider | null) {
  activeMusicProvider = provider ?? noopMusicGenerationProvider;
}

export interface SongPlaybackCallbacks {
  onLineChange?: (index: number, line: GeneratedLine) => void;
  onBeat?: (step: number) => void;
  onEnd?: () => void;
}

// Warm C-major pentatonic scale (Hz): C4, D4, E4, G4, A4, C5, D5, E5
const PENTATONIC_HZ = [261.63, 293.66, 329.63, 392.0, 440.0, 523.25, 587.33, 659.25];
const ARPEGGIO_PATTERN = [0, 2, 4, 5, 4, 2, 3, 1];
const BASS_PATTERN = [130.81, 130.81, 164.81, 146.83]; // C3, C3, E3, D3

type AudioContextCtor = new () => AudioContext;

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof globalThis === 'undefined') return null;
  const g = globalThis as unknown as {
    AudioContext?: AudioContextCtor;
    webkitAudioContext?: AudioContextCtor;
  };
  return g.AudioContext || g.webkitAudioContext || null;
}

/**
 * Self-contained pentatonic beat synthesizer synced to timed song lines.
 * Safe in headless/SSR/Jest environments (falls back to clean timer-driven line sync when AudioContext is unavailable).
 */
export class VocabSongSynth {
  private ctx: AudioContext | null = null;
  private beatTimer: ReturnType<typeof setInterval> | null = null;
  private syncTimer: ReturnType<typeof setInterval> | null = null;
  private playing = false;
  private muted = false;
  private beatStep = 0;
  private currentLineIdx = -1;
  private startWallMs = 0;
  private totalDurationSec = 0;

  public isPlaying(): boolean {
    return this.playing;
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setMuted(muted: boolean) {
    this.muted = Boolean(muted);
  }

  public start(
    lines: GeneratedLine[],
    bpm = 96,
    callbacks: SongPlaybackCallbacks = {}
  ): void {
    this.stop();
    if (!Array.isArray(lines) || lines.length === 0) {
      callbacks.onEnd?.();
      return;
    }

    const safeBpm = Math.max(72, Math.min(132, Math.round(bpm || 96)));
    const eighthMs = Math.round((60 / safeBpm / 2) * 1000);

    // Normalize line timings
    const normalized = lines.map((line, i) => {
      const span = Number(((60 / safeBpm) * 8).toFixed(2));
      const start =
        typeof line.startSec === 'number' && Number.isFinite(line.startSec)
          ? line.startSec
          : i * span;
      const end =
        typeof line.endSec === 'number' && Number.isFinite(line.endSec) && line.endSec > start
          ? line.endSec
          : start + span;
      return { line, start, end };
    });

    this.totalDurationSec = normalized[normalized.length - 1].end;
    this.playing = true;
    this.beatStep = 0;
    this.currentLineIdx = -1;
    this.startWallMs = Date.now();

    // Lazily open Web Audio context if available
    const Ctor = resolveAudioContextCtor();
    if (Ctor) {
      try {
        this.ctx = new Ctor();
        if (this.ctx.state === 'suspended') {
          void this.ctx.resume().catch(() => {});
        }
      } catch {
        this.ctx = null;
      }
    }

    // Emit line 0 immediately
    this.currentLineIdx = 0;
    callbacks.onLineChange?.(0, normalized[0].line);
    this.playStepSound(0);
    callbacks.onBeat?.(0);

    this.beatTimer = setInterval(() => {
      if (!this.playing) return;
      this.beatStep += 1;
      this.playStepSound(this.beatStep);
      callbacks.onBeat?.(this.beatStep);
    }, eighthMs);

    this.syncTimer = setInterval(() => {
      if (!this.playing) return;
      const elapsedSec = (Date.now() - this.startWallMs) / 1000;
      if (elapsedSec >= this.totalDurationSec + 0.15) {
        this.stop();
        callbacks.onEnd?.();
        return;
      }

      let activeIdx = this.currentLineIdx;
      for (let i = 0; i < normalized.length; i++) {
        if (elapsedSec >= normalized[i].start && elapsedSec < normalized[i].end) {
          activeIdx = i;
          break;
        }
      }
      if (activeIdx !== this.currentLineIdx && activeIdx >= 0 && activeIdx < normalized.length) {
        this.currentLineIdx = activeIdx;
        callbacks.onLineChange?.(activeIdx, normalized[activeIdx].line);
      }
    }, 100);
  }

  private playStepSound(step: number) {
    if (this.muted || !this.ctx || this.ctx.state === 'closed') return;
    try {
      const now = this.ctx.currentTime;

      // Soft pentatonic pluck every 8th note
      const noteIdx = ARPEGGIO_PATTERN[step % ARPEGGIO_PATTERN.length];
      const freq = PENTATONIC_HZ[noteIdx];
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(0.065, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, now + 0.24);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + 0.26);

      // Warm bass pulse on beats 1 and 3 (step % 4 === 0)
      if (step % 4 === 0) {
        const barIdx = Math.floor(step / 8) % BASS_PATTERN.length;
        const bassOsc = this.ctx.createOscillator();
        const bassGain = this.ctx.createGain();
        bassOsc.type = 'sine';
        bassOsc.frequency.setValueAtTime(BASS_PATTERN[barIdx], now);
        bassOsc.frequency.exponentialRampToValueAtTime(BASS_PATTERN[barIdx] * 0.85, now + 0.14);
        bassGain.gain.setValueAtTime(0.001, now);
        bassGain.gain.exponentialRampToValueAtTime(0.11, now + 0.012);
        bassGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.22);
        bassOsc.connect(bassGain);
        bassGain.connect(this.ctx.destination);
        bassOsc.start(now);
        bassOsc.stop(now + 0.24);
      }
    } catch {
      // Ignore Web Audio autoplay restrictions gracefully
    }
  }

  public stop(): void {
    this.playing = false;
    this.currentLineIdx = -1;
    if (this.beatTimer !== null) {
      clearInterval(this.beatTimer);
      this.beatTimer = null;
    }
    if (this.syncTimer !== null) {
      clearInterval(this.syncTimer);
      this.syncTimer = null;
    }
    if (this.ctx) {
      const toClose = this.ctx;
      this.ctx = null;
      try {
        if (toClose.state !== 'closed') {
          void toClose.close().catch(() => {});
        }
      } catch {
        // Ignore close errors
      }
    }
  }

  public dispose(): void {
    this.stop();
  }
}

export const vocabSongSynth = new VocabSongSynth();
