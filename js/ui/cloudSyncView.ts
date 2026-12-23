/**
 * PURPOSE: Phase 44 — Isolated Cloud Sync Card View (Zero DOM side effects).
 * WHY THIS EXISTS: Renders the calm Google Sign-In & cross-device sync surface inside
 *                  the Progress tab while keeping auth/Firestore logic strictly in js/engine/.
 */

import type { CloudSyncState } from '../engine/cloudSyncEngine.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';

function formatSyncTime(ts: number | null): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function renderGoogleIcon(): string {
  return `
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" class="shrink-0">
      <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"/>
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"/>
      <path fill="#FBBC05" d="M5.28 14.3a7.21 7.21 0 0 1 0-4.6V6.6H1.28a12 12 0 0 0 0 10.8l4-3.1Z"/>
      <path fill="#EA4335" d="M12 4.75c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.94 1.19 15.23 0 12 0A12 12 0 0 0 1.28 6.6l4 3.1C6.23 6.86 8.88 4.75 12 4.75Z"/>
    </svg>
  `;
}

export function renderCloudSyncCard(state: CloudSyncState): string {
  const alertHtml = state.errorMessage
    ? `
      <div class="cloud-sync-alert" role="alert">
        ${escapeHtml(state.errorMessage)}
        ${
          state.quotaExceeded
            ? ` <a href="${escapeHtml(state.quotaUpgradeUrl)}" target="_blank" rel="noopener noreferrer">Upgrade in Firebase Console</a>`
            : ''
        }
      </div>
    `
    : '';

  if (!state.user) {
    return `
      <section id="cloud-sync-card" class="study-card-subtle cloud-sync-card" aria-label="Cloud Sync">
        <div class="cloud-sync-header">
          <h3 class="study-section-title m-0">Cloud Sync</h3>
          <span class="text-[11px] text-[var(--text-muted)]">Offline-first</span>
        </div>
        <p class="cloud-sync-note">
          Sign in with Google to sync flashcards, word stages, streaks, notes, bookmarks, and custom lessons across devices.
        </p>
        <button id="btn-cloud-signin" type="button" class="studio-btn cloud-sync-signin-btn">
          ${renderGoogleIcon()}
          <span>Sign in with Google</span>
        </button>
        ${alertHtml}
      </section>
    `;
  }

  const initial = (state.user.displayName || state.user.email || 'L').trim().charAt(0).toUpperCase();
  const avatarHtml = state.user.photoURL
    ? `<img src="${escapeHtml(state.user.photoURL)}" alt="" class="cloud-sync-avatar" referrerpolicy="no-referrer" />`
    : `<span class="cloud-sync-avatar-fallback" aria-hidden="true">${escapeHtml(initial)}</span>`;

  const syncTime = formatSyncTime(state.lastSyncedAt);
  const statusText =
    state.status === 'syncing'
      ? 'Syncing…'
      : state.status === 'offline'
        ? 'Offline · saved locally'
        : state.status === 'error'
          ? 'Sync paused'
          : syncTime
            ? `Synced · ${syncTime}`
            : 'Synced';

  return `
    <section id="cloud-sync-card" class="study-card-subtle cloud-sync-card" aria-label="Cloud Sync">
      <div class="cloud-sync-header">
        <h3 class="study-section-title m-0">Cloud Sync</h3>
        <span class="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">${escapeHtml(statusText)}</span>
      </div>
      <div class="cloud-sync-user-row">
        ${avatarHtml}
        <div class="min-w-0 flex-1">
          <div class="text-xs font-semibold text-[var(--text-primary)] truncate">${escapeHtml(state.user.displayName)}</div>
          <div class="text-[11px] text-[var(--text-muted)] truncate">${escapeHtml(state.user.email)}</div>
        </div>
      </div>
      <div class="cloud-sync-actions">
        <button
          id="btn-cloud-sync-now"
          type="button"
          class="studio-btn min-h-[40px] text-xs"
          ${state.status === 'syncing' ? 'disabled' : ''}
        >
          ${state.status === 'syncing' ? 'Syncing…' : 'Sync Now'}
        </button>
        <button id="btn-cloud-signout" type="button" class="studio-btn studio-btn-ghost min-h-[40px] text-xs">
          Sign Out
        </button>
      </div>
      ${alertHtml}
    </section>
  `;
}
