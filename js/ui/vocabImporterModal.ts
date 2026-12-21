/**
 * PURPOSE: Phase 45 — Bulk Vocabulary Importer Modal & 10-Second Undo Toast Controller.
 * WHY THIS EXISTS: Gives migrating Mandarin learners a calm, safe 100% client-side importer
 *                  (HSK 1–6 one-tap presets + Pleco/Skritter/Hack Chinese/plain list paste & upload)
 *                  with a mandatory diff preview before mutating wordStatusStore and instant Undo.
 */

import { WordStatus, wordStatusStore } from '../engine/wordStatusStore.ts';
import { computeVocabImportDiff, parseVocabImportText } from '../engine/vocabImporter.ts';
import { soundEffects } from './soundEffects.ts';

type ImporterTab = 'hsk' | 'paste';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class VocabImporterModalController {
  private backdrop: HTMLElement | null = null;
  private modal: HTMLElement | null = null;
  private toastEl: HTMLElement | null = null;

  private isBound = false;
  private isOpen = false;
  private activeTab: ImporterTab = 'hsk';
  private selectedHskLevels: Set<number> = new Set([1]);
  private pastedText = '';
  private uploadedFileName = '';
  private targetStatus: WordStatus = 3; // 3 = Known, 1 = Learning
  private overwriteExisting = false;

  private undoSnapshot: Record<string, WordStatus> | null = null;
  private undoTimer: ReturnType<typeof setTimeout> | null = null;

  private ensureBound() {
    if (this.isBound) return;
    this.backdrop = document.getElementById('vocab-import-backdrop');
    this.modal = document.getElementById('vocab-import-modal');
    this.toastEl = document.getElementById('vocab-import-toast');
    if (!this.modal) return;
    this.isBound = true;

    this.backdrop?.addEventListener('click', () => this.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    this.modal.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      if (target.closest('#btn-close-vocab-import') || target.closest('#btn-cancel-vocab-import')) {
        this.close();
        return;
      }

      const tabBtn = target.closest<HTMLElement>('[data-import-tab]');
      if (tabBtn?.dataset.importTab) {
        this.activeTab = tabBtn.dataset.importTab as ImporterTab;
        soundEffects.play('tab', true);
        this.render();
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-import-hsk]');
      if (hskBtn?.dataset.importHsk) {
        const lvl = Number(hskBtn.dataset.importHsk);
        if (this.selectedHskLevels.has(lvl)) {
          this.selectedHskLevels.delete(lvl);
        } else {
          this.selectedHskLevels.add(lvl);
        }
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const statusBtn = target.closest<HTMLElement>('[data-import-target-status]');
      if (statusBtn?.dataset.importTargetStatus) {
        this.targetStatus = Number(statusBtn.dataset.importTargetStatus) as WordStatus;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      if (target.closest('#btn-vocab-import-pick-file')) {
        const fileInput = document.getElementById('input-vocab-import-file') as HTMLInputElement | null;
        fileInput?.click();
        return;
      }

      if (target.closest('#btn-vocab-import-sample')) {
        this.pastedText = [
          '// Pleco Sample Export',
          '你好[你好]\tni3 hao3\thello',
          '谢谢[謝謝]\txie4 xie5\tthank you',
          '学习[學習]\txue2 xi2\tto study',
          '朋友[朋友]\tpeng2 you5\tfriend',
          '天气[天氣]\ttian1 qi4\tweather'
        ].join('\n');
        this.uploadedFileName = '';
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      if (target.closest('#btn-commit-vocab-import')) {
        this.commitImport();
        return;
      }
    });

    this.modal.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === 'toggle-vocab-import-overwrite') {
        this.overwriteExisting = target.checked;
        this.render();
        return;
      }
      if (target.id === 'input-vocab-import-file') {
        const file = target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
          this.pastedText = String(ev.target?.result || '');
          this.uploadedFileName = file.name;
          soundEffects.play('success', true);
          this.render();
        };
        reader.readAsText(file);
        target.value = '';
      }
    });

    this.modal.addEventListener('input', (e) => {
      const target = e.target as HTMLTextAreaElement;
      if (target.id === 'textarea-vocab-import') {
        this.pastedText = target.value;
        this.uploadedFileName = '';
        this.updateDiffPreviewOnly();
      }
    });

    this.toastEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('#btn-undo-vocab-import')) {
        this.undoLastImport();
      } else if (target.closest('#btn-dismiss-vocab-toast')) {
        this.hideToast();
      }
    });
  }

  open(initialTab: ImporterTab = 'hsk') {
    this.ensureBound();
    if (!this.modal) return;
    this.activeTab = initialTab;
    this.isOpen = true;
    this.render();
    this.backdrop?.classList.add('is-open');
    this.modal.classList.add('is-open');
    this.modal.setAttribute('aria-hidden', 'false');
    soundEffects.play('sheetOpen', true);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
    soundEffects.play('sheetClose', true);
  }

  private getCandidateTokens(): { tokens: string[]; ignoredLines: number; formatLabel: string } {
    if (this.activeTab === 'hsk') {
      const pool = new Set<string>();
      Array.from(this.selectedHskLevels)
        .sort((a, b) => a - b)
        .forEach((lvl) => {
          wordStatusStore.getHskPresetWords(lvl).forEach((w) => pool.add(w));
        });
      return {
        tokens: Array.from(pool),
        ignoredLines: 0,
        formatLabel: 'HSK Preset'
      };
    }

    const parsed = parseVocabImportText(this.pastedText);
    const formatLabel =
      parsed.detectedFormat === 'pleco'
        ? 'Pleco export detected'
        : parsed.detectedFormat === 'tabular'
          ? 'CSV / TSV list detected'
          : 'Plain Hanzi list';
    return {
      tokens: parsed.tokens,
      ignoredLines: parsed.ignoredLines,
      formatLabel
    };
  }

  private buildDiffHtml(): { html: string; applyCount: number } {
    const { tokens, ignoredLines, formatLabel } = this.getCandidateTokens();
    const diff = computeVocabImportDiff(
      tokens,
      this.targetStatus,
      wordStatusStore.exportMap(),
      this.overwriteExisting,
      ignoredLines
    );

    const statusLabel = this.targetStatus === 3 ? 'Known' : 'Learning';
    const hasInput = tokens.length > 0 || ignoredLines > 0;

    if (!hasInput) {
      return {
        applyCount: 0,
        html: `
          <div class="vocab-diff-box text-xs text-[var(--text-muted)]">
            ${
              this.activeTab === 'hsk'
                ? 'Select one or more HSK levels above to preview the import.'
                : 'Paste a word list or upload a .txt, .csv, or .tsv file to preview changes.'
            }
          </div>
        `
      };
    }

    const samplePreview = diff.toApply.slice(0, 10).join(' · ');

    return {
      applyCount: diff.toApply.length,
      html: `
        <div class="vocab-diff-box">
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="text-xs font-semibold text-[var(--text-primary)]">Import Diff Preview</span>
            <span class="text-[11px] font-mono text-[var(--text-muted)]">${escapeHtml(formatLabel)}</span>
          </div>
          <div class="flex flex-col gap-1 text-xs tabular-nums">
            <div class="flex items-center justify-between">
              <span class="text-[var(--text-secondary)]">New words → <strong>${statusLabel}</strong></span>
              <span class="font-mono font-semibold text-[var(--status-success)]">+${diff.newCount.toLocaleString()}</span>
            </div>
            ${
              diff.upgradeCount > 0
                ? `<div class="flex items-center justify-between">
                     <span class="text-[var(--text-secondary)]">Existing words updated → ${statusLabel}</span>
                     <span class="font-mono font-semibold text-[var(--accent-primary)]">${diff.upgradeCount.toLocaleString()}</span>
                   </div>`
                : ''
            }
            <div class="flex items-center justify-between">
              <span class="text-[var(--text-muted)]">Already at same or higher status (skipped)</span>
              <span class="font-mono text-[var(--text-muted)]">${diff.skippedSameOrHigher.toLocaleString()}</span>
            </div>
            ${
              diff.ignoredCount > 0
                ? `<div class="flex items-center justify-between">
                     <span class="text-[var(--text-muted)]">Non-Hanzi / header lines ignored</span>
                     <span class="font-mono text-[var(--text-muted)]">${diff.ignoredCount.toLocaleString()}</span>
                   </div>`
                : ''
            }
          </div>
          ${
            samplePreview
              ? `<div class="text-[11px] font-[var(--font-cjk)] text-[var(--text-muted)] mt-2 pt-2 border-t border-[var(--border-subtle)] truncate">Preview: ${escapeHtml(samplePreview)}${diff.toApply.length > 10 ? ' …' : ''}</div>`
              : ''
          }
          <label class="flex items-center gap-2 mt-2.5 pt-2 border-t border-[var(--border-subtle)] text-xs text-[var(--text-secondary)] cursor-pointer select-none">
            <input id="toggle-vocab-import-overwrite" type="checkbox" ${this.overwriteExisting ? 'checked' : ''} />
            <span>Overwrite words already at a higher familiarity level</span>
          </label>
        </div>
      `
    };
  }

  private updateDiffPreviewOnly() {
    const diffHost = document.getElementById('vocab-import-diff-host');
    const commitBtn = document.getElementById('btn-commit-vocab-import') as HTMLButtonElement | null;
    const { html, applyCount } = this.buildDiffHtml();
    if (diffHost) diffHost.innerHTML = html;
    if (commitBtn) {
      const statusLabel = this.targetStatus === 3 ? 'Known' : 'Learning';
      commitBtn.disabled = applyCount === 0;
      commitBtn.textContent =
        applyCount > 0 ? `Apply ${applyCount.toLocaleString()} Words as ${statusLabel}` : 'Nothing New to Apply';
    }
  }

  private commitImport() {
    const { tokens } = this.getCandidateTokens();
    if (tokens.length === 0) return;

    const result = wordStatusStore.batchApplyStatuses(
      tokens,
      this.targetStatus,
      this.overwriteExisting
    );

    if (result.applied === 0) {
      this.close();
      return;
    }

    this.undoSnapshot = result.previousSnapshot;
    const statusLabel = this.targetStatus === 3 ? 'Known' : 'Learning';
    this.close();
    soundEffects.play('success', true);
    this.showUndoToast(`Imported ${result.applied.toLocaleString()} words as ${statusLabel}`);
  }

  private showUndoToast(message: string) {
    if (!this.toastEl) return;
    if (this.undoTimer) clearTimeout(this.undoTimer);

    this.toastEl.innerHTML = `
      <span class="text-xs font-medium text-[var(--text-primary)] truncate">${escapeHtml(message)}</span>
      <div class="flex items-center gap-1.5 shrink-0">
        <button id="btn-undo-vocab-import" type="button" class="studio-btn studio-btn-primary text-xs py-1 px-2.5 min-h-[34px]">
          Undo
        </button>
        <button id="btn-dismiss-vocab-toast" type="button" class="studio-icon-btn w-[30px] h-[30px]" aria-label="Dismiss notice">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
    `;
    this.toastEl.classList.remove('hidden');

    this.undoTimer = setTimeout(() => {
      this.hideToast();
    }, 10000);
  }

  private undoLastImport() {
    if (!this.undoSnapshot) return;
    wordStatusStore.restoreSnapshot(this.undoSnapshot);
    this.undoSnapshot = null;
    soundEffects.play('tap', true);
    this.hideToast();
  }

  private hideToast() {
    if (this.undoTimer) {
      clearTimeout(this.undoTimer);
      this.undoTimer = null;
    }
    this.toastEl?.classList.add('hidden');
  }

  private render() {
    if (!this.modal) return;

    const hskLevels = [1, 2, 3, 4, 5, 6].map((lvl) => ({
      level: lvl,
      count: wordStatusStore.getHskPresetWords(lvl).length
    }));
    const availableHsk = hskLevels.filter((item) => item.count > 0);
    const { html: diffHtml, applyCount } = this.buildDiffHtml();
    const statusLabel = this.targetStatus === 3 ? 'Known' : 'Learning';

    this.modal.innerHTML = `
      <div class="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-[var(--border-subtle)]">
        <div>
          <h2 id="vocab-import-title" class="font-[var(--font-display)] text-base font-semibold text-[var(--text-primary)] m-0">
            Import Vocabulary
          </h2>
          <p class="text-xs text-[var(--text-muted)] mt-0.5 mb-0">
            Seed your Known or Learning bank so i+1 filtering and Scene Comprehension % work on Day 1.
          </p>
        </div>
        <button id="btn-close-vocab-import" type="button" class="studio-icon-btn shrink-0" aria-label="Close vocabulary importer">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>

      <div class="vocab-import-body flex flex-col gap-3.5">
        <div class="segmented-control w-full grid grid-cols-2" role="tablist" aria-label="Import source">
          <button type="button" role="tab" class="segmented-btn py-2 text-xs ${this.activeTab === 'hsk' ? 'is-active' : ''}" data-import-tab="hsk" aria-selected="${this.activeTab === 'hsk'}">
            One-Tap HSK Presets
          </button>
          <button type="button" role="tab" class="segmented-btn py-2 text-xs ${this.activeTab === 'paste' ? 'is-active' : ''}" data-import-tab="paste" aria-selected="${this.activeTab === 'paste'}">
            Paste / Upload List
          </button>
        </div>

        ${
          this.activeTab === 'hsk'
            ? `
              <div class="flex flex-col gap-2">
                <div class="text-xs text-[var(--text-muted)]">Select the HSK levels you already know or are studying:</div>
                <div class="grid grid-cols-3 gap-2">
                  ${availableHsk
                    .map((item) => {
                      const active = this.selectedHskLevels.has(item.level);
                      return `
                        <button
                          type="button"
                          class="onboarding-word-tile ${active ? 'is-selected' : ''}"
                          data-import-hsk="${item.level}"
                          aria-pressed="${active}"
                        >
                          <span class="text-sm font-semibold">HSK ${item.level}</span>
                          <span class="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">${item.count.toLocaleString()} words</span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              </div>
            `
            : `
              <div class="flex flex-col gap-2">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs text-[var(--text-muted)]">Supports Pleco, Skritter, Hack Chinese CSV/TSV, or plain Hanzi</span>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button id="btn-vocab-import-sample" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[32px]">
                      Sample
                    </button>
                    <button id="btn-vocab-import-pick-file" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px]">
                      Upload File
                    </button>
                    <input id="input-vocab-import-file" type="file" accept=".txt,.csv,.tsv,text/plain,text/csv" class="hidden" />
                  </div>
                </div>
                ${
                  this.uploadedFileName
                    ? `<div class="text-[11px] font-mono text-[var(--accent-primary)]">Loaded: ${escapeHtml(this.uploadedFileName)}</div>`
                    : ''
                }
                <textarea
                  id="textarea-vocab-import"
                  class="vocab-import-textarea"
                  rows="5"
                  placeholder="Paste Pleco flashcards, Skritter/Hack Chinese CSV, or one Chinese word per line..."
                  aria-label="Paste vocabulary list"
                >${escapeHtml(this.pastedText)}</textarea>
              </div>
            `
        }

        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-[var(--text-secondary)]">Import target status</span>
          <div class="segmented-control grid grid-cols-2" role="group" aria-label="Target familiarity status">
            <button type="button" class="segmented-btn py-1.5 px-3 text-xs ${this.targetStatus === 3 ? 'is-active' : ''}" data-import-target-status="3" aria-pressed="${this.targetStatus === 3}">
              Known
            </button>
            <button type="button" class="segmented-btn py-1.5 px-3 text-xs ${this.targetStatus === 1 ? 'is-active' : ''}" data-import-target-status="1" aria-pressed="${this.targetStatus === 1}">
              Learning
            </button>
          </div>
        </div>

        <div id="vocab-import-diff-host">${diffHtml}</div>
      </div>

      <div class="flex items-center justify-between gap-2.5 pt-4 mt-4 border-t border-[var(--border-subtle)]">
        <button id="btn-cancel-vocab-import" type="button" class="studio-btn min-h-[44px] px-4">
          Cancel
        </button>
        <button
          id="btn-commit-vocab-import"
          type="button"
          class="studio-btn studio-btn-primary min-h-[44px] px-5 flex-1 font-semibold"
          ${applyCount === 0 ? 'disabled' : ''}
        >
          ${applyCount > 0 ? `Apply ${applyCount.toLocaleString()} Words as ${statusLabel}` : 'Nothing New to Apply'}
        </button>
      </div>
    `;
  }
}

export const vocabImporterModal = new VocabImporterModalController();
