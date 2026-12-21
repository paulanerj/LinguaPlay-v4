/**
 * PURPOSE: Real-time subtitle synchronization with video playback.
 * WHY THIS EXISTS: Ensures the correct subtitle row is displayed at all times.
 * FROZEN: syncSubtitles logic.
 * CONTRACT:
 *   - Input: Current video time, subtitle list.
 *   - Output: Active subtitle ID or null.
 * SIDE EFFECTS: Updates stateManager.
 * 
 * SYNC INVARIANTS:
 *   - Activation Gating: Subtitles only activate when currentTime is within [start, end].
 *   - Duplicate Prevention: State updates only occur when activeSubtitleId changes.
 *   - Skip Detection: Observes jumps in video time that bypass short subtitle windows.
 *   - Video Authority: video.currentTime is the only source used for activation.
 */

import { stateManager } from './state.ts';

let lastTime = 0;

function findActiveSubtitleId(
  subtitles: ReadonlyArray<{ id: number; start: number; end: number }>,
  currentTime: number
): number | null {
  const n = subtitles.length;
  if (n === 0) return null;

  // Binary search for the last subtitle with start <= currentTime
  let lo = 0;
  let hi = n - 1;
  let candidate = -1;

  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (subtitles[mid].start <= currentTime) {
      candidate = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  // Check candidate and a small backward window for overlapping cues
  for (let i = candidate; i >= 0 && i >= candidate - 4; i--) {
    const sub = subtitles[i];
    if (currentTime >= sub.start && currentTime <= sub.end) {
      return sub.id;
    }
  }

  // Fallback scan only if track wasn't sorted by start time
  if (candidate === -1 || (candidate > 0 && subtitles[candidate].start < subtitles[candidate - 1].start)) {
    for (let i = 0; i < n; i++) {
      const sub = subtitles[i];
      if (currentTime >= sub.start && currentTime <= sub.end) {
        return sub.id;
      }
    }
  }

  return null;
}

export function syncSubtitles(currentTime: number) {
  const { subtitles, activeSubtitleId, debugEnabled } = stateManager.peekState();

  // Only log skipped-subtitle diagnostics when debug mode is enabled and jump is a normal playback tick (<2s)
  if (debugEnabled && currentTime > lastTime && currentTime - lastTime < 2.0) {
    for (let i = 0; i < subtitles.length; i++) {
      const s = subtitles[i];
      if (s.start > currentTime) break;
      if (s.start > lastTime && s.end < currentTime && s.id !== activeSubtitleId) {
        console.warn(
          `[SKIPPED SUBTITLE] id=${s.id} duration=${(s.end - s.start) * 1000}ms delta=${(currentTime - lastTime) * 1000}ms`
        );
      }
    }
  }
  lastTime = currentTime;

  const newId = findActiveSubtitleId(subtitles, currentTime);

  if (newId !== activeSubtitleId) {
    stateManager.setState({ activeSubtitleId: newId });
  }
}
