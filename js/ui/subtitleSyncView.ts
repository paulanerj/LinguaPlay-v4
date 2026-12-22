/**
 * PURPOSE: Phase 51 — Isolated Visual Subtitle Sync Fine-Tuner & Two-Point Drift Alignment UI.
 * WHY THIS EXISTS: Mounts a calm, compact Subtitle Sync panel inside the Playback Settings sheet
 *                  and Lines View drawer without modifying any frozen RC-1 core files or resizing
 *                  #video-surface.
 */

import { stateManager, Subtitle } from '../state.ts';
import { syncSubtitles } from '../subtitleSync.ts';
import {
  applySubtitleTimingTransform,
  clampOffsetMs,
  computeTwoPointAlignment,
  createDefaultTimingConfig,
  formatOffsetMs,
  formatTimingSummary,
  isIdentityTimingConfig,
  SubtitleTimingConfig,
  subtitleTimingStore,
  TimingAnchor
} from '../engine/subtitleTimingOffset.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import { getActiveMediaAdapter } from '../engine/mediaPlaybackAdapter.ts';
import { soundEffects } from './soundEffects.ts';

function formatClockSec(sec: number): string {
  const s = Math.max(0, sec);
  const mins = Math.floor(s / 60);
  const rem = s - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

function isSameTrackContent(a: readonly Subtitle[], b: readonly Subtitle[]): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  const firstSame = a[0].id === b[0].id && a[0].text === b[0].text;
  const lastIdx = a.length - 1;
  const lastSame = a[lastIdx].id === b[lastIdx].id && a[lastIdx].text === b[lastIdx].text;
  const midIdx = Math.floor(a.length / 2);
  const midSame = a[midIdx].id === b[midIdx].id && a[midIdx].text === b[midIdx].text;
  return firstSame && midSame && lastSame;
}

class SubtitleSyncViewController {
  private mounted = false;
  private sheetHost: HTMLElement | null = null;
  private drawerHost: HTMLElement | null = null;
  private activeLessonId = 'default';
  private rawCues: Subtitle[] = [];
  private lastProjectedRef: Subtitle[] | null = null;

  private driftExpanded = false;
  private draftAnchorA: TimingAnchor | null = null;
  private draftAnchorB: TimingAnchor | null = null;
  private statusNote = '';

  mount() {
    if (this.mounted) return;
    this.mounted = true;

    this.sheetHost = document.getElementById('subtitle-sync-sheet-host');
    this.drawerHost = document.getElementById('subtitle-sync-drawer-host');

    const handleContainerClick = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const nudgeBtn = target.closest<HTMLElement>('[data-sync-nudge]');
      if (nudgeBtn?.dataset.syncNudge) {
        e.stopPropagation();
        const deltaMs = Number(nudgeBtn.dataset.syncNudge);
        if (Number.isFinite(deltaMs)) {
          this.nudgeOffset(deltaMs);
        }
        return;
      }

      if (target.closest('[data-sync-reset]')) {
        e.stopPropagation();
        this.resetTiming();
        return;
      }

      if (target.closest('[data-sync-toggle-drift]')) {
        e.stopPropagation();
        this.driftExpanded = !this.driftExpanded;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      if (target.closest('[data-sync-mark-a]')) {
        e.stopPropagation();
        this.captureAnchor('A');
        return;
      }

      if (target.closest('[data-sync-mark-b]')) {
        e.stopPropagation();
        this.captureAnchor('B');
        return;
      }

      if (target.closest('[data-sync-apply-drift]')) {
        e.stopPropagation();
        this.applyDraftDrift();
        return;
      }

      if (target.closest('[data-sync-clear-drift]')) {
        e.stopPropagation();
        this.draftAnchorA = null;
        this.draftAnchorB = null;
        this.statusNote = '';
        soundEffects.play('tap', true);
        this.render();
      }
    };

    this.sheetHost?.addEventListener('click', handleContainerClick);
    this.drawerHost?.addEventListener('click', handleContainerClick);

    stateManager.subscribe((state) => {
      this.handleSubtitlesFromState(state.subtitles);
    });

    subtitleTimingStore.subscribe(() => {
      this.render();
    });

    const initialSubs = stateManager.peekState().subtitles;
    if (initialSubs.length > 0) {
      this.handleSubtitlesFromState(initialSubs);
    }
    this.render();
  }

  setActiveLesson(lessonId: string) {
    const nextId = lessonId || 'default';
    if (this.activeLessonId === nextId) return;
    this.activeLessonId = nextId;
    this.draftAnchorA = null;
    this.draftAnchorB = null;
    this.statusNote = '';

    const saved = subtitleTimingStore.get(this.activeLessonId);
    if (saved.anchorA) this.draftAnchorA = { ...saved.anchorA };
    if (saved.anchorB) this.draftAnchorB = { ...saved.anchorB };

    if (this.rawCues.length > 0) {
      this.projectAndPublish(saved, false);
    }
    this.render();
  }

  isNonDefaultActive(): boolean {
    return !isIdentityTimingConfig(subtitleTimingStore.get(this.activeLessonId));
  }

  private handleSubtitlesFromState(subtitles: Subtitle[]) {
    if (!subtitles || subtitles.length === 0) {
      this.rawCues = [];
      this.lastProjectedRef = null;
      this.render();
      return;
    }

    // Ignore state updates emitted by our own projection
    if (subtitles === this.lastProjectedRef) {
      return;
    }

    if (this.rawCues.length > 0 && isSameTrackContent(this.rawCues, subtitles)) {
      // Same track re-segmented by worker: refresh tokens while preserving original raw timestamps
      this.rawCues = this.rawCues.map((rawCue, idx) => ({
        ...rawCue,
        tokens: subtitles[idx]?.tokens ? [...subtitles[idx].tokens!] : rawCue.tokens
      }));
    } else {
      // Brand new subtitle track: snapshot immutable raw baseline
      this.rawCues = subtitles.map((sub) => ({
        ...sub,
        tokens: sub.tokens ? [...sub.tokens] : undefined
      }));
    }

    const saved = subtitleTimingStore.get(this.activeLessonId);
    if (!isIdentityTimingConfig(saved)) {
      this.projectAndPublish(saved, false);
    }
    this.render();
  }

  private getCurrentVideoTime(): number {
    const adapter = getActiveMediaAdapter();
    if (adapter) {
      const t = adapter.getCurrentTime();
      if (Number.isFinite(t)) return t;
    }
    const video = document.querySelector<HTMLVideoElement>('video');
    return video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
  }

  private projectAndPublish(config: SubtitleTimingConfig, playFeedback = true) {
    if (this.rawCues.length === 0) return;
    const projected = applySubtitleTimingTransform(this.rawCues, config);
    this.lastProjectedRef = projected;
    stateManager.setState({ subtitles: projected });
    syncSubtitles(this.getCurrentVideoTime());
    if (playFeedback) {
      soundEffects.play('tap', true);
    }
    window.dispatchEvent(
      new CustomEvent('linguaplay:subtitle-sync-changed', {
        detail: { lessonId: this.activeLessonId, active: !isIdentityTimingConfig(config) }
      })
    );
  }

  private nudgeOffset(deltaMs: number) {
    const current = subtitleTimingStore.get(this.activeLessonId);
    const next: SubtitleTimingConfig = {
      ...current,
      offsetMs: clampOffsetMs(current.offsetMs + deltaMs)
    };
    this.statusNote = '';
    subtitleTimingStore.set(this.activeLessonId, next);
    this.projectAndPublish(next, true);
    this.render();
  }

  private resetTiming() {
    this.draftAnchorA = null;
    this.draftAnchorB = null;
    this.statusNote = '';
    subtitleTimingStore.reset(this.activeLessonId);
    this.projectAndPublish(createDefaultTimingConfig(), true);
    this.render();
  }

  private resolveTargetCueForAnchor(): { cueIndex: number; rawCue: Subtitle } | null {
    if (this.rawCues.length === 0) return null;
    const state = stateManager.peekState();
    if (state.activeSubtitleId !== null) {
      const idx = this.rawCues.findIndex((c) => c.id === state.activeSubtitleId);
      if (idx >= 0) return { cueIndex: idx, rawCue: this.rawCues[idx] };
    }

    // Fall back to nearest cue to current playback time in current projected timeline
    const now = this.getCurrentVideoTime();
    const currentList = state.subtitles.length === this.rawCues.length ? state.subtitles : this.rawCues;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < currentList.length; i++) {
      const dist = Math.abs(currentList[i].start - now);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    return { cueIndex: bestIdx, rawCue: this.rawCues[bestIdx] };
  }

  private captureAnchor(slot: 'A' | 'B') {
    const resolved = this.resolveTargetCueForAnchor();
    if (!resolved) {
      this.statusNote = 'Load subtitles first to mark an anchor line.';
      this.render();
      return;
    }

    const now = Math.round(this.getCurrentVideoTime() * 1000) / 1000;
    const anchor: TimingAnchor = {
      cueIndex: resolved.cueIndex,
      cueId: resolved.rawCue.id,
      rawStart: resolved.rawCue.start,
      targetTime: now,
      previewText: resolved.rawCue.text.slice(0, 24)
    };

    if (slot === 'A') {
      this.draftAnchorA = anchor;
    } else {
      this.draftAnchorB = anchor;
    }
    this.statusNote = '';
    soundEffects.play('tap', true);
    this.render();
  }

  private applyDraftDrift() {
    if (!this.draftAnchorA || !this.draftAnchorB) return;
    const result = computeTwoPointAlignment(this.draftAnchorA, this.draftAnchorB);
    if (!result.ok) {
      this.statusNote = result.reason || 'Unable to compute drift alignment.';
      this.render();
      return;
    }

    const next: SubtitleTimingConfig = {
      offsetMs: result.offsetMs,
      scale: result.scale,
      anchorA: { ...this.draftAnchorA },
      anchorB: { ...this.draftAnchorB }
    };

    this.statusNote = `Applied ${formatTimingSummary(next)}`;
    subtitleTimingStore.set(this.activeLessonId, next);
    this.projectAndPublish(next, true);
    soundEffects.play('success', true);
    this.render();
  }

  private buildPanelHtml(compact: boolean): string {
    const config = subtitleTimingStore.get(this.activeLessonId);
    const isModified = !isIdentityTimingConfig(config);
    const summaryText = formatTimingSummary(config);
    const hasCues = this.rawCues.length > 0;

    const previewResult =
      this.draftAnchorA && this.draftAnchorB
        ? computeTwoPointAlignment(this.draftAnchorA, this.draftAnchorB)
        : null;

    const previewLine =
      previewResult && previewResult.ok
        ? `Computed: ${previewResult.scale.toFixed(4)}× · ${formatOffsetMs(previewResult.offsetMs)}`
        : previewResult && !previewResult.ok
          ? previewResult.reason || ''
          : 'Seek to a line, tap Mark Line A, seek to a later line, then Mark Line B.';

    return `
      <div class="subsync-card ${compact ? 'subsync-card-compact' : ''}">
        <div class="subsync-header">
          <div class="min-w-0">
            <div class="text-sm font-medium text-[var(--text-primary)]">Subtitle Sync</div>
            <div class="text-[11px] text-[var(--text-muted)]">Saved per lesson · Non-destructive</div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <span
              class="subsync-readout ${isModified ? 'is-active' : ''}"
              data-sync-readout="true"
              aria-live="polite"
            >${escapeHtml(summaryText)}</span>
            <button
              type="button"
              class="studio-btn studio-btn-ghost text-xs px-2.5 min-h-[34px]"
              data-sync-reset="true"
              ${isModified ? '' : 'disabled'}
            >Reset</button>
          </div>
        </div>

        <div class="subsync-steppers" role="group" aria-label="Subtitle timing offset steppers">
          <button type="button" class="studio-btn subsync-step-btn" data-sync-nudge="-500" ${hasCues ? '' : 'disabled'}>-500ms</button>
          <button type="button" class="studio-btn subsync-step-btn" data-sync-nudge="-100" ${hasCues ? '' : 'disabled'}>-100ms</button>
          <button type="button" class="studio-btn subsync-step-btn" data-sync-nudge="100" ${hasCues ? '' : 'disabled'}>+100ms</button>
          <button type="button" class="studio-btn subsync-step-btn" data-sync-nudge="500" ${hasCues ? '' : 'disabled'}>+500ms</button>
        </div>

        <div class="subsync-drift-wrap">
          <button
            type="button"
            class="subsync-drift-toggle"
            data-sync-toggle-drift="true"
            aria-expanded="${this.driftExpanded}"
          >
            <span>Fix Drift (2-Point Align)</span>
            <span class="text-[11px] font-mono text-[var(--text-muted)]">${this.driftExpanded ? 'Hide' : 'Expand'}</span>
          </button>

          ${
            this.driftExpanded
              ? `
                <div class="subsync-drift-body">
                  <div class="grid grid-cols-2 gap-2">
                    <button type="button" class="studio-btn text-xs min-h-[38px]" data-sync-mark-a="true" ${hasCues ? '' : 'disabled'}>
                      Mark Line A Here
                    </button>
                    <button type="button" class="studio-btn text-xs min-h-[38px]" data-sync-mark-b="true" ${hasCues ? '' : 'disabled'}>
                      Mark Line B Here
                    </button>
                  </div>

                  <div class="subsync-anchors-summary">
                    <div class="subsync-anchor-row">
                      <span class="subsync-anchor-tag">A</span>
                      <span class="truncate">
                        ${
                          this.draftAnchorA
                            ? `#${this.draftAnchorA.cueIndex + 1} (${formatClockSec(this.draftAnchorA.rawStart)} → ${formatClockSec(this.draftAnchorA.targetTime)}) · ${escapeHtml(this.draftAnchorA.previewText)}`
                            : 'Not marked yet'
                        }
                      </span>
                    </div>
                    <div class="subsync-anchor-row">
                      <span class="subsync-anchor-tag">B</span>
                      <span class="truncate">
                        ${
                          this.draftAnchorB
                            ? `#${this.draftAnchorB.cueIndex + 1} (${formatClockSec(this.draftAnchorB.rawStart)} → ${formatClockSec(this.draftAnchorB.targetTime)}) · ${escapeHtml(this.draftAnchorB.previewText)}`
                            : 'Not marked yet'
                        }
                      </span>
                    </div>
                  </div>

                  <div class="text-[11px] font-mono tabular-nums ${previewResult && !previewResult.ok ? 'text-[var(--status-warning)]' : 'text-[var(--text-muted)]'}">
                    ${escapeHtml(previewLine)}
                  </div>

                  ${
                    this.statusNote
                      ? `<div class="text-[11px] font-medium text-[var(--status-success)]">${escapeHtml(this.statusNote)}</div>`
                      : ''
                  }

                  <div class="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      class="studio-btn studio-btn-ghost text-xs px-3 min-h-[34px]"
                      data-sync-clear-drift="true"
                      ${this.draftAnchorA || this.draftAnchorB ? '' : 'disabled'}
                    >Clear</button>
                    <button
                      type="button"
                      class="studio-btn studio-btn-primary text-xs px-3 min-h-[34px]"
                      data-sync-apply-drift="true"
                      ${previewResult?.ok ? '' : 'disabled'}
                    >Apply Drift Fix</button>
                  </div>
                </div>
              `
              : ''
          }
        </div>
      </div>
    `;
  }

  render() {
    if (this.sheetHost) {
      this.sheetHost.innerHTML = this.buildPanelHtml(false);
    }
    if (this.drawerHost) {
      this.drawerHost.innerHTML = this.buildPanelHtml(true);
    }
  }
}

export const subtitleSyncView = new SubtitleSyncViewController();
