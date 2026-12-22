/**
 * PURPOSE: Phase 52 — Isolated UI Renderer for Offline Lesson Pack Toggles & Storage Footer.
 * WHY THIS EXISTS: Renders calm per-lesson Save Offline / Saved ✓ / Remove controls and the
 *                  Library Offline Storage summary bar without bloating libraryModalController.ts.
 */

import {
  formatBytes,
  OfflinePackManifestEntry,
  OfflineStorageSummary
} from '../engine/offlinePackStore.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';

export function renderOfflinePackToggle(
  lessonId: string,
  entry: OfflinePackManifestEntry,
  compact = false
): string {
  const safeId = escapeHtml(lessonId);

  if (entry.status === 'saving') {
    return `
      <div class="offline-pack-row ${compact ? 'is-compact' : ''}">
        <span class="offline-pack-status is-saving" aria-live="polite">
          <span class="offline-pack-dot" aria-hidden="true"></span>
          <span>Saving offline…</span>
        </span>
      </div>
    `;
  }

  if (entry.status === 'saved' || entry.status === 'partial') {
    const sizeText = formatBytes(entry.bytesEstimate);
    const label = entry.status === 'saved' ? 'Saved ✓' : 'Text Saved ✓';
    return `
      <div class="offline-pack-row ${compact ? 'is-compact' : ''}">
        <div class="offline-pack-saved-meta">
          <span class="offline-pack-status ${entry.status === 'saved' ? 'is-saved' : 'is-partial'}">
            ${label} · ${escapeHtml(sizeText)}
          </span>
          <button
            type="button"
            class="offline-pack-remove-btn"
            data-offline-remove="${safeId}"
            aria-label="Remove offline pack"
          >Remove</button>
        </div>
        ${
          entry.note
            ? `<div class="offline-pack-note">${escapeHtml(entry.note)}</div>`
            : ''
        }
      </div>
    `;
  }

  if (entry.status === 'error') {
    return `
      <div class="offline-pack-row ${compact ? 'is-compact' : ''}">
        <div class="offline-pack-saved-meta">
          <button
            type="button"
            class="offline-pack-save-btn"
            data-offline-save="${safeId}"
          >Retry Offline</button>
          ${entry.note ? `<span class="offline-pack-note is-error truncate">${escapeHtml(entry.note)}</span>` : ''}
        </div>
      </div>
    `;
  }

  return `
    <div class="offline-pack-row ${compact ? 'is-compact' : ''}">
      <button
        type="button"
        class="offline-pack-save-btn"
        data-offline-save="${safeId}"
        aria-label="Save lesson offline"
      >
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" x2="12" y1="15" y2="3" />
        </svg>
        <span>Save Offline</span>
      </button>
    </div>
  `;
}

export function renderOfflineStorageFooter(summary: OfflineStorageSummary): string {
  const countLabel =
    summary.savedCount === 1 ? '1 pack saved' : `${summary.savedCount} packs saved`;

  const isEmpty = summary.savedCount === 0;

  return `
    <div id="library-offline-footer" class="offline-storage-footer" aria-label="Offline storage summary">
      <div class="min-w-0 flex-1">
        <div class="text-xs font-medium text-[var(--text-primary)]">Offline Storage</div>
        <div class="text-[11px] font-mono tabular-nums text-[var(--text-muted)] mt-0.5">
          ${
            !isEmpty
              ? `${countLabel} · ~${escapeHtml(summary.formattedSize)}`
              : '0 packs saved · Tap Save Offline on any lesson'
          }
        </div>
      </div>
      <button
        id="btn-clear-offline-cache"
        type="button"
        class="studio-btn studio-btn-ghost offline-clear-btn text-xs px-2.5 min-h-[34px] shrink-0"
        ${isEmpty ? 'disabled aria-disabled="true"' : 'aria-disabled="false"'}
      >
        Clear Offline Cache
      </button>
    </div>
  `;
}
