/**
 * PURPOSE: Phase 64 — Lazy Companion Extension Import Toast & URL Hash Cleaner.
 * WHY THIS EXISTS: Executes ONLY when `window.location.hash` begins with `#lp-import=`,
 *                  imports sanitized cards via `extensionBridge.ts`, clears the URL hash cleanly
 *                  via `history.replaceState`, and displays a calm, Zero-Video-Jump toast.
 */

import {
  importExtensionCardsFromHash,
  LP_IMPORT_HASH_PREFIX,
  type ExtensionImportSummary
} from '../engine/extensionBridge.ts';
import { soundEffects } from './soundEffects.ts';

let hideTimer: ReturnType<typeof setTimeout> | null = null;

function formatSummaryMessage(summary: ExtensionImportSummary): string {
  if (!summary.ok) {
    return summary.error || 'Could not import cards from Companion Extension.';
  }

  const platformLabel =
    summary.platforms.length === 1
      ? summary.platforms[0]
      : summary.platforms.length > 1
        ? `${summary.platforms[0]} + ${summary.platforms.length - 1} more`
        : 'Companion Extension';

  if (summary.importedCount > 0) {
    const noun = summary.importedCount === 1 ? 'card' : 'cards';
    const dupSuffix =
      summary.skippedDuplicateCount > 0
        ? ` (${summary.skippedDuplicateCount} already in deck)`
        : '';
    return `Imported ${summary.importedCount} ${noun} from ${platformLabel} into your FSRS deck${dupSuffix}.`;
  }

  if (summary.skippedDuplicateCount > 0) {
    const noun = summary.skippedDuplicateCount === 1 ? 'card' : 'cards';
    return `${summary.skippedDuplicateCount} ${noun} from ${platformLabel} already in your FSRS deck.`;
  }

  return 'No new cards to import.';
}

function showExtensionToast(message: string, isError: boolean) {
  if (typeof document === 'undefined') return;
  let toastEl = document.getElementById('extension-import-toast');
  if (!toastEl) {
    toastEl = document.createElement('div');
    toastEl.id = 'extension-import-toast';
    toastEl.className = 'ext-import-toast';
    toastEl.setAttribute('role', 'status');
    toastEl.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastEl);
  }

  toastEl.textContent = '';
  toastEl.classList.toggle('is-error', isError);

  const msgSpan = document.createElement('span');
  msgSpan.className = 'ext-import-toast-msg';
  msgSpan.textContent = message;
  toastEl.appendChild(msgSpan);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ext-import-toast-close';
  closeBtn.setAttribute('aria-label', 'Dismiss import notification');
  closeBtn.textContent = '×';
  closeBtn.addEventListener('click', () => {
    toastEl?.classList.remove('is-visible');
  });
  toastEl.appendChild(closeBtn);

  toastEl.classList.add('is-visible');

  if (hideTimer) clearTimeout(hideTimer);
  hideTimer = setTimeout(() => {
    toastEl?.classList.remove('is-visible');
  }, 5200);
}

/**
 * Processes `window.location.hash` if it starts with `#lp-import=`, clears the URL hash via
 * `history.replaceState`, and displays a calm toast confirmation.
 */
export function processExtensionImportHashIfPresent(): ExtensionImportSummary | null {
  if (typeof window === 'undefined') return null;
  const rawHash = window.location.hash || '';
  if (!rawHash.startsWith(LP_IMPORT_HASH_PREFIX)) return null;

  const summary = importExtensionCardsFromHash(rawHash);

  // Clean URL hash immediately without reloading or shifting layout
  try {
    const cleanUrl = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(null, '', cleanUrl);
  } catch {
    // Ignore history API restrictions
  }

  if (summary.ok && summary.importedCount > 0) {
    soundEffects.play('success', true);
  }
  showExtensionToast(formatSummaryMessage(summary), !summary.ok);
  return summary;
}
