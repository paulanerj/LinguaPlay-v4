/**
 * PURPOSE: Learner Mastery, Streak, Daily Goal & Study Backup Controller (Tab 5 — Phase 10).
 * WHY THIS EXISTS: Gives mobile and desktop learners a clear, honest view of daily study
 *                  momentum, HSK 1–4 vocabulary coverage, 7-day activity rhythm, and one-tap
 *                  offline JSON backup export/import for cross-device portability.
 */

import { progressStore } from '../engine/progressStore.ts';
import { mediaCardStore } from '../engine/mediaCardStore.ts';
import { TranscriptFilter } from './transcriptController.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface ProgressControllerActions {
  onOpenReviewTab: () => void;
  onFilterTranscript: (filter: TranscriptFilter) => void;
  onBackupImported: () => void;
}

export class ProgressController {
  private container: HTMLElement | null;
  private importInput: HTMLInputElement | null;
  private actions: ProgressControllerActions;
  private backupStatus = '';
  private backupIsError = false;

  constructor(actions: ProgressControllerActions) {
    this.actions = actions;
    this.container = document.getElementById('progress-panel-content');
    this.importInput = document.getElementById('input-backup-json') as HTMLInputElement | null;

    this.bindEvents();
    progressStore.subscribe(() => this.render());
  }

  private bindEvents() {
    this.container?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const goalBtn = target.closest<HTMLElement>('[data-goal-reviews]');
      if (goalBtn?.dataset.goalReviews) {
        const reviews = Number(goalBtn.dataset.goalReviews);
        const snap = progressStore.getSnapshot();
        progressStore.setDailyGoals(reviews, snap.dailyGoalMinutes);
        return;
      }

      if (target.closest('#btn-progress-start-review')) {
        this.actions.onOpenReviewTab();
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-hsk-filter]');
      if (hskBtn?.dataset.hskFilter) {
        this.actions.onFilterTranscript(hskBtn.dataset.hskFilter as TranscriptFilter);
        return;
      }

      if (target.closest('#btn-export-backup')) {
        this.exportBackup();
        return;
      }

      if (target.closest('#btn-import-backup')) {
        this.importInput?.click();
      }
    });

    this.importInput?.addEventListener('change', (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const text = String(ev.target?.result || '');
          const { importedCards, importedDays } = progressStore.importBackupJSON(text);
          this.backupIsError = false;
          this.backupStatus = `Restored ${importedCards} flashcards and ${importedDays} activity days.`;
          this.actions.onBackupImported();
          this.render();
        } catch (err) {
          this.backupIsError = true;
          this.backupStatus = err instanceof Error ? err.message : 'Invalid backup file.';
          this.render();
        } finally {
          if (this.importInput) this.importInput.value = '';
        }
      };
      reader.readAsText(file);
    });
  }

  private exportBackup() {
    const json = progressStore.exportBackupJSON();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `linguaplay-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    this.backupIsError = false;
    this.backupStatus = 'Study backup downloaded (.json).';
    this.render();
  }

  render() {
    if (!this.container) return;

    const snap = progressStore.getSnapshot();
    const today = progressStore.getTodayActivity();
    const streak = progressStore.getCurrentStreak();
    const last7 = progressStore.getLast7Days();
    const hskBands = progressStore.getHSKBreakdown();
    const allCards = mediaCardStore.getAllCards();
    const dueCards = mediaCardStore.getDueCards();

    const goalRatio = Math.min(1, today.reviews / Math.max(1, snap.dailyGoalReviews));
    const goalPct = Math.round(goalRatio * 100);
    const ringRadius = 26;
    const ringCircumference = 2 * Math.PI * ringRadius;
    const ringDashOffset = ringCircumference * (1 - goalRatio);
    const todayMinutes = Math.max(0, Math.round(today.studySeconds / 60));

    const maxActivity = Math.max(
      4,
      ...last7.map((d) => d.reviews + d.words)
    );

    this.container.innerHTML = `
      <!-- Top Daily Goal & Streak Summary (2-Col Touch-Friendly Grid) -->
      <div class="grid grid-cols-2 gap-3">
        <div class="study-card-subtle flex items-center gap-3">
          <svg width="64" height="64" viewBox="0 0 64 64" class="shrink-0" role="img" aria-label="Daily review goal ${goalPct}% complete">
            <circle cx="32" cy="32" r="${ringRadius}" fill="none" stroke="var(--border-subtle)" stroke-width="5" />
            <circle
              cx="32"
              cy="32"
              r="${ringRadius}"
              fill="none"
              stroke="var(--accent-primary)"
              stroke-width="5"
              stroke-linecap="round"
              stroke-dasharray="${ringCircumference.toFixed(1)}"
              stroke-dashoffset="${ringDashOffset.toFixed(1)}"
              transform="rotate(-90 32 32)"
            />
            <text x="32" y="36" text-anchor="middle" font-size="13" font-weight="700" fill="var(--text-primary)" font-family="var(--font-mono)">${goalPct}%</text>
          </svg>
          <div class="min-w-0">
            <div class="text-xs text-[var(--text-muted)]">Daily Goal</div>
            <div class="text-base font-bold font-mono tabular-nums text-[var(--text-primary)]">
              ${today.reviews}/${snap.dailyGoalReviews}
            </div>
            <div class="text-[11px] text-[var(--text-muted)]">reviews today</div>
          </div>
        </div>

        <div class="study-card-subtle flex flex-col justify-between">
          <div class="flex items-baseline justify-between">
            <span class="text-xs text-[var(--text-muted)]">Streak</span>
            <span class="text-xs font-mono tabular-nums text-[var(--text-muted)]">${todayMinutes}m today</span>
          </div>
          <div class="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)] my-0.5">
            ${streak} <span class="text-xs font-sans font-medium text-[var(--text-secondary)]">${streak === 1 ? 'day' : 'days'}</span>
          </div>
          <div class="text-[11px] text-[var(--text-muted)] tabular-nums">
            ${today.wordsInspected} words inspected · ${allCards.length} saved
          </div>
        </div>
      </div>

      ${
        dueCards.length > 0
          ? `<button id="btn-progress-start-review" type="button" class="studio-btn studio-btn-primary w-full min-h-[44px]">
               Review ${dueCards.length} Due ${dueCards.length === 1 ? 'Card' : 'Cards'} Now
             </button>`
          : ''
      }

      <!-- 7-Day Activity Rhythm -->
      <div class="study-card-subtle">
        <div class="flex items-baseline justify-between gap-2 mb-3">
          <h3 class="study-section-title m-0">7-Day Study Activity</h3>
          <span class="text-xs text-[var(--text-muted)]">Reviews + Words</span>
        </div>
        <div class="grid grid-cols-7 gap-1.5 items-end h-[88px] pt-2">
          ${last7
            .map((d) => {
              const total = d.reviews + d.words;
              const barPct = total > 0 ? Math.max(14, Math.round((total / maxActivity) * 100)) : 6;
              const isToday = d.shortLabel === 'Today';
              return `
                <div class="flex flex-col items-center gap-1.5 h-full justify-end">
                  <span class="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">${total > 0 ? total : ''}</span>
                  <div class="w-full max-w-[26px] h-[52px] flex items-end justify-center">
                    <div
                      class="w-full rounded-t-[4px] transition-all"
                      style="height: ${barPct}%; background-color: ${
                        total > 0 ? 'var(--accent-primary)' : 'var(--border-subtle)'
                      }; opacity: ${isToday ? '1' : total > 0 ? '0.78' : '0.45'};"
                    ></div>
                  </div>
                  <span class="text-[10px] ${isToday ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}">${escapeHtml(d.shortLabel)}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- HSK 1–4 Coverage & Tap-to-Study Filters -->
      <div class="study-card-subtle">
        <div class="flex items-baseline justify-between gap-2 mb-3">
          <h3 class="study-section-title m-0">HSK Vocabulary Coverage</h3>
          <span class="text-xs text-[var(--text-muted)]">Tap band to filter lines</span>
        </div>
        <div class="flex flex-col gap-3">
          ${hskBands
            .map((band) => {
              const pct = Math.min(100, Math.round((band.encountered / band.targetBenchmark) * 100));
              const filterKey: TranscriptFilter = band.level <= 2 ? 'hsk12' : 'hsk34';
              return `
                <button
                  type="button"
                  class="text-left w-full p-2 -mx-2 rounded-[var(--radius-md)] hover:bg-[var(--surface-hover)] transition-colors cursor-pointer bg-transparent border-0"
                  data-hsk-filter="${filterKey}"
                >
                  <div class="flex items-baseline justify-between text-xs mb-1">
                    <span class="font-semibold text-[var(--text-primary)]">${escapeHtml(band.label)}</span>
                    <span class="font-mono tabular-nums text-[var(--text-muted)]">
                      ${band.encountered} seen · ${band.saved} saved · ${band.mastered} mastered
                    </span>
                  </div>
                  <div class="w-full h-2 rounded-full bg-[var(--surface-canvas)] overflow-hidden">
                    <div class="h-full rounded-full bg-[var(--accent-primary)]" style="width: ${Math.max(band.encountered > 0 ? 4 : 0, pct)}%;"></div>
                  </div>
                </button>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- Daily Goal Target Selector -->
      <div class="study-card-subtle">
        <div class="flex items-center justify-between gap-2 mb-2.5">
          <div>
            <div class="text-sm font-medium text-[var(--text-primary)]">Daily Review Target</div>
            <div class="text-xs text-[var(--text-muted)]">Cards per day to keep your streak strong</div>
          </div>
        </div>
        <div class="segmented-control w-full grid grid-cols-3" role="group" aria-label="Daily review goal">
          ${[10, 15, 30]
            .map(
              (count) => `
              <button
                type="button"
                class="segmented-btn py-2 tabular-nums ${snap.dailyGoalReviews === count ? 'is-active' : ''}"
                data-goal-reviews="${count}"
                aria-pressed="${snap.dailyGoalReviews === count}"
              >
                ${count} / day
              </button>
            `
            )
            .join('')}
        </div>
      </div>

      <!-- Portable Offline Backup (JSON Export / Import) -->
      <div class="study-card-subtle">
        <h3 class="study-section-title">Portable Study Backup</h3>
        <p class="text-xs text-[var(--text-muted)] mt-0 mb-3 leading-relaxed">
          Save your FSRS flashcards, streaks, and daily study history to transfer cleanly between phone and desktop.
        </p>
        <div class="grid grid-cols-2 gap-2">
          <button id="btn-export-backup" type="button" class="studio-btn min-h-[44px]">
            Export JSON
          </button>
          <button id="btn-import-backup" type="button" class="studio-btn min-h-[44px]">
            Import JSON
          </button>
        </div>
        ${
          this.backupStatus
            ? `<div class="text-xs mt-2.5 ${this.backupIsError ? 'text-[var(--status-danger)]' : 'text-[var(--status-success)]'}">${escapeHtml(this.backupStatus)}</div>`
            : ''
        }
      </div>
    `;
  }
}
