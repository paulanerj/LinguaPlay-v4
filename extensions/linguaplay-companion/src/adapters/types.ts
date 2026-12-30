/**
 * PURPOSE: Phase 64 — Streaming Site Adapter Contract for LinguaPlay Companion Extension.
 * WHY THIS EXISTS: Enforces a strict read-only DOM/WebVTT subtitle observer interface across
 *                  20 dedicated Tier 1 streaming sites plus the Tier 2 universal HTML5 <video>
 *                  fallback—never decrypting, recording, proxying, or downloading media streams.
 */

export interface ObservedCue {
  text: string;
  startSec: number;
  endSec?: number;
  source: 'dom' | 'textTrack';
}

export interface StreamingPlatformConfig {
  readonly id: string;
  readonly name: string;
  readonly hostPatterns: readonly string[];
  readonly subtitleSelectors: readonly string[];
  readonly videoSelector?: string;
}

export interface StreamingSiteAdapter {
  readonly id: string;
  readonly name: string;
  readonly tier: 1 | 2;
  readonly hostPatterns: readonly string[];
  readonly subtitleSelectors: readonly string[];
  findVideoElement(root?: Document | ParentNode): HTMLVideoElement | null;
  observeSubtitleCues(
    onCue: (cue: ObservedCue) => void,
    root?: Document
  ): () => void;
  cleanup(): void;
}
