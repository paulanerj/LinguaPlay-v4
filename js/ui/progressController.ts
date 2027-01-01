/**
 * PURPOSE: Learner Mastery, Streak, Daily Goal & Study Backup Controller (Tab 5 — Phase 10).
 * WHY THIS EXISTS: Gives mobile and desktop learners a clear, honest view of daily study
 *                  momentum, HSK 1–4 vocabulary coverage, 7-day activity rhythm, and one-tap
 *                  offline JSON backup export/import for cross-device portability.
 */

import { progressStore } from '../engine/progressStore.ts';
import { mediaCardStore } from '../engine/mediaCardStore.ts';
import { WordStatus, wordStatusStore } from '../engine/wordStatusStore.ts';
import { toneStatsStore } from '../engine/toneStatsStore.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { formatDictEntry } from '../engine/dictionaryFormatter.ts';
import { formatScriptText } from '../engine/linguisticAnalyzer.ts';
import { getRendererScriptMode } from '../subtitleRenderer.ts';
import { TranscriptFilter } from './transcriptController.ts';
import { CuratedLesson, LESSON_CATALOG } from '../data/lessonCatalog.ts';
import { soundEffects } from './soundEffects.ts';
import { HskSystem } from '../engine/hskBands.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import { renderHskBandsCard } from './hskBandsView.ts';
import { cloudSyncEngine } from '../engine/cloudSyncEngine.ts';
import { renderCloudSyncCard } from './cloudSyncView.ts';

export interface ProgressControllerActions {
  onOpenReviewTab: () => void;
  onFilterTranscript: (filter: TranscriptFilter) => void;
  onBackupImported: () => void;
  onResumeLesson?: (lesson: CuratedLesson, resumeAtSec?: number) => void;
  onInspectToken?: (token: string) => void;
  onSpeakText?: (text: string) => void;
}

type VocabBankTab = 'none' | 'learning' | 'familiar' | 'known' | 'ignored';

export class ProgressController {
  private container: HTMLElement | null;
  private importInput: HTMLInputElement | null;
  private actions: ProgressControllerActions;
  private backupStatus = '';
  private backupIsError = false;
  private activeBankTab: VocabBankTab = 'none';
  private bankSearch = '';
  private selectedHeatmapKey: string | null = null;
  private copyRecapFeedback = '';
  private hskSystem: HskSystem = 'hsk2';

  constructor(actions: ProgressControllerActions) {
    this.actions = actions;
    this.container = document.getElementById('progress-panel-content');
    this.importInput = document.getElementById('input-backup-json') as HTMLInputElement | null;

    this.bindEvents();
    progressStore.subscribe(() => this.render());
    wordStatusStore.subscribe(() => this.render());
    try {
      cloudSyncEngine.init();
      cloudSyncEngine.subscribe(() => this.render());
      cloudSyncEngine.onRemoteHydrated(() => {
        this.actions.onBackupImported();
        this.render();
      });
    } catch (err) {
      console.warn('[CloudSync] Non-fatal init error:', err);
    }
  }

  private bindEvents() {
    const prewarmCloudSync = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('#btn-cloud-signin')) {
        cloudSyncEngine.preloadRuntime();
      }
    };
    this.container?.addEventListener('pointerover', prewarmCloudSync);
    this.container?.addEventListener('focusin', prewarmCloudSync);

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
        window.dispatchEvent(
          new CustomEvent('linguaplay:open-review-subview', { detail: { subView: 'review' } })
        );
        this.actions.onOpenReviewTab();
        return;
      }

      if (target.closest('#btn-progress-train-tones')) {
        window.dispatchEvent(
          new CustomEvent('linguaplay:open-review-subview', {
            detail: { subView: 'tones', weakestTone: true }
          })
        );
        this.actions.onOpenReviewTab();
        return;
      }

      const sessionStepBtn = target.closest<HTMLElement>('[data-session-step]');
      if (sessionStepBtn?.dataset.sessionStep) {
        const step = sessionStepBtn.dataset.sessionStep;
        soundEffects.play('tap', true);
        if (step === 'reviews') {
          window.dispatchEvent(
            new CustomEvent('linguaplay:open-review-subview', { detail: { subView: 'review' } })
          );
          this.actions.onOpenReviewTab();
        } else if (step === 'mine') {
          this.actions.onFilterTranscript('iplus1');
        } else if (step === 'watch') {
          const targetLessonId = sessionStepBtn.dataset.sessionLessonId || LESSON_CATALOG[0]?.id;
          const lesson = LESSON_CATALOG.find((l) => l.id === targetLessonId) || LESSON_CATALOG[0];
          if (lesson) {
            const prog = progressStore.getLessonProgress(lesson.id);
            this.actions.onResumeLesson?.(lesson, prog?.lastTimeSec);
          }
        } else if (step === 'drill') {
          const drillTarget = sessionStepBtn.dataset.sessionDrillTarget === 'write' ? 'write' : 'tones';
          window.dispatchEvent(
            new CustomEvent('linguaplay:open-review-subview', {
              detail: { subView: drillTarget, weakestTone: drillTarget === 'tones' }
            })
          );
          this.actions.onOpenReviewTab();
        }
        return;
      }

      if (target.closest('#btn-open-vocab-importer')) {
        void import('./vocabImporterModal.ts').then(({ vocabImporterModal }) => {
          vocabImporterModal.open('hsk');
        });
        return;
      }

      const hskSysBtn = target.closest<HTMLElement>('[data-hsk-system]');
      if (hskSysBtn?.dataset.hskSystem === 'hsk2' || hskSysBtn?.dataset.hskSystem === 'hsk3') {
        this.hskSystem = hskSysBtn.dataset.hskSystem;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-hsk-filter]');
      if (hskBtn?.dataset.hskFilter) {
        this.actions.onFilterTranscript(hskBtn.dataset.hskFilter as TranscriptFilter);
        return;
      }

      const resumeBtn = target.closest<HTMLElement>('[data-progress-resume]');
      if (resumeBtn?.dataset.progressResume) {
        const lesson = LESSON_CATALOG.find((l) => l.id === resumeBtn.dataset.progressResume);
        if (lesson) {
          const prog = progressStore.getLessonProgress(lesson.id);
          this.actions.onResumeLesson?.(lesson, prog?.lastTimeSec);
        }
        return;
      }

      if (target.closest('#btn-cloud-signin')) {
        void cloudSyncEngine.signIn();
        return;
      }

      if (target.closest('#btn-cloud-sync-now')) {
        void cloudSyncEngine.syncNow();
        return;
      }

      if (target.closest('#btn-cloud-signout')) {
        void cloudSyncEngine.signOutUser();
        return;
      }

      if (target.closest('#btn-export-backup')) {
        this.exportBackup();
        return;
      }

      if (target.closest('#btn-import-backup')) {
        this.importInput?.click();
        return;
      }

      if (target.closest('#btn-copy-study-recap')) {
        this.copyStudyRecap();
        return;
      }

      // Phase 36: Interactive Vocabulary Bank Explorer
      const bankTabBtn = target.closest<HTMLElement>('[data-vocab-bank-tab]');
      if (bankTabBtn?.dataset.vocabBankTab) {
        const nextTab = bankTabBtn.dataset.vocabBankTab as VocabBankTab;
        this.activeBankTab = this.activeBankTab === nextTab ? 'none' : nextTab;
        this.bankSearch = '';
        soundEffects.play('tab', true);
        this.render();
        return;
      }

      const bankSpeakBtn = target.closest<HTMLElement>('[data-bank-speak]');
      if (bankSpeakBtn?.dataset.bankSpeak) {
        e.stopPropagation();
        this.actions.onSpeakText?.(bankSpeakBtn.dataset.bankSpeak);
        return;
      }

      const bankStatusBtn = target.closest<HTMLElement>('[data-bank-set-status]');
      if (bankStatusBtn?.dataset.bankToken && bankStatusBtn.dataset.bankSetStatus !== undefined) {
        e.stopPropagation();
        const nextStatus = Number(bankStatusBtn.dataset.bankSetStatus) as WordStatus;
        wordStatusStore.setStatus(bankStatusBtn.dataset.bankToken, nextStatus);
        soundEffects.play('tap', true);
        return;
      }

      const bankInspectRow = target.closest<HTMLElement>('[data-bank-inspect]');
      if (bankInspectRow?.dataset.bankInspect) {
        soundEffects.play('tap', true);
        this.actions.onInspectToken?.(bankInspectRow.dataset.bankInspect);
        return;
      }

      // Phase 36: 84-Day Heatmap Cell Inspection
      const heatCell = target.closest<HTMLElement>('[data-heatmap-key]');
      if (heatCell?.dataset.heatmapKey) {
        this.selectedHeatmapKey =
          this.selectedHeatmapKey === heatCell.dataset.heatmapKey ? null : heatCell.dataset.heatmapKey;
        this.render();
      }
    });

    this.container?.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === 'input-vocab-bank-search') {
        this.bankSearch = target.value;
        this.render();
        const fresh = document.getElementById('input-vocab-bank-search') as HTMLInputElement | null;
        if (fresh) {
          fresh.focus();
          fresh.setSelectionRange(fresh.value.length, fresh.value.length);
        }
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

  private copyStudyRecap() {
    const today = progressStore.getTodayActivity();
    const streak = progressStore.getCurrentStreak();
    const bestStreak = progressStore.getLongestStreak();
    const lifetime = progressStore.getLifetimeTotals();
    const wordCounts = wordStatusStore.getCounts();
    const tone = toneStatsStore.getOverallStats();
    const summaryLines = [
      `LinguaPlay Mandarin Study Recap (${today.date})`,
      `Streak: ${streak}d (Best: ${bestStreak}d)`,
      `Known Words: ${wordCounts.known} · Familiar: ${wordCounts.familiar} · Learning: ${wordCounts.learning}`,
      `Today: ${today.reviews} reviews · ${today.charsImmersed || 0} Hanzi immersed · ${Math.round(today.studySeconds / 60)}m`,
      `Lifetime: ${lifetime.totalCharsImmersed.toLocaleString()} Hanzi immersed · ${lifetime.totalReviews.toLocaleString()} reviews`,
      tone.totalAttempts > 0 ? `Tone Mastery: ${tone.masteredPairs}/16 pairs (${tone.accuracyPercent}%)` : null
    ]
      .filter(Boolean)
      .join('\n');

    if (navigator.clipboard?.writeText) {
      void navigator.clipboard
        .writeText(summaryLines)
        .then(() => {
          soundEffects.play('success', true);
          this.copyRecapFeedback = 'Copied!';
          this.render();
          setTimeout(() => {
            this.copyRecapFeedback = '';
            this.render();
          }, 2200);
        })
        .catch(() => {
          this.copyRecapFeedback = 'Copy failed';
          this.render();
        });
    }
  }

  render() {
    if (!this.container) return;

    const snap = progressStore.getSnapshot();
    const today = progressStore.getTodayActivity();
    const streak = progressStore.getCurrentStreak();
    const bestStreak = progressStore.getLongestStreak();
    const last7 = progressStore.getLast7Days();
    const hskBands = progressStore.getHSKBreakdown(this.hskSystem);
    const allCards = mediaCardStore.getAllCards();
    const dueCards = mediaCardStore.getDueCards();
    const forecast7 = mediaCardStore.getForecast7Days();
    const wordCounts = wordStatusStore.getCounts();
    const trackedVocabTotal = wordCounts.known + wordCounts.familiar + wordCounts.learning;
    const maxForecast = Math.max(4, ...forecast7.map((d) => d.count));
    const totalUpcoming7 = forecast7.reduce((sum, d) => sum + d.count, 0);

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
    const weekMasteredTotal = last7.reduce((sum, d) => sum + d.wordsMastered, 0);
    const maxMastered = Math.max(3, ...last7.map((d) => d.wordsMastered));

    // Phase 22: Find most recently watched curated lesson for Continue Watching card
    const lessonProgressEntries = Object.values(snap.lessonProgress || {}).sort(
      (a, b) => b.updatedAt - a.updatedAt
    );
    const recentProgress = lessonProgressEntries[0] || null;
    const recentLesson = recentProgress
      ? LESSON_CATALOG.find((l) => l.id === recentProgress.lessonId) || null
      : null;

    const formatClock = (sec: number): string => {
      const s = Math.max(0, Math.floor(sec));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${String(r).padStart(2, '0')}`;
    };

    const continueWatchingHtml =
      recentLesson && recentProgress
        ? `
          <button
            type="button"
            class="progress-resume-card"
            data-progress-resume="${escapeHtml(recentLesson.id)}"
          >
            <div class="progress-resume-thumb">
              ${
                recentLesson.coverImage
                  ? `<img src="${escapeHtml(recentLesson.coverImage)}" alt="${escapeHtml(recentLesson.title)}" class="w-full h-full object-cover" referrerpolicy="no-referrer" />`
                  : `<div class="w-full h-full bg-[var(--surface-canvas)]"></div>`
              }
              <div class="lesson-art-progress">
                <div class="lesson-art-progress-fill" style="width: ${Math.max(4, recentProgress.percent)}%;"></div>
              </div>
            </div>
            <div class="min-w-0 flex-1 text-left">
              <div class="text-[11px] font-medium text-[var(--accent-primary)]">Continue Watching · ${recentProgress.percent}%</div>
              <div class="text-sm font-semibold text-[var(--text-primary)] truncate mt-0.5">${escapeHtml(recentLesson.title)}</div>
              <div class="text-xs text-[var(--text-muted)] font-mono tabular-nums mt-0.5">
                Resume at ${formatClock(recentProgress.lastTimeSec)} · ${escapeHtml(recentLesson.level)}
              </div>
            </div>
          </button>
        `
        : '';

    // FSRS Card Maturity Breakdown
    const masteredCount = allCards.filter((c) => c.fsrs.state === 'review' && c.fsrs.stability >= 3).length;
    const learningCount = allCards.filter((c) => c.fsrs.state !== 'new' && !(c.fsrs.state === 'review' && c.fsrs.stability >= 3)).length;
    const newCardsCount = Math.max(0, allCards.length - masteredCount - learningCount);

    const todaySessionCardHtml = this.renderFiveMinuteSessionCard(
      dueCards.length,
      today,
      recentLesson,
      recentProgress ? formatClock(recentProgress.lastTimeSec) : null
    );

    this.container.innerHTML = `
      <!-- Phase 47: Guided Today's 5-Minute Session Launcher -->
      ${todaySessionCardHtml}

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
          <div class="flex items-baseline justify-between gap-1">
            <span class="text-xs text-[var(--text-muted)]">Streak</span>
            <span class="text-xs font-mono tabular-nums text-[var(--text-muted)]">${todayMinutes}m today</span>
          </div>
          <div class="text-2xl font-bold font-mono tabular-nums text-[var(--text-primary)] my-0.5">
            ${streak} <span class="text-xs font-sans font-medium text-[var(--text-secondary)]">${streak === 1 ? 'day' : 'days'}</span>
          </div>
          <div class="text-[11px] text-[var(--text-muted)] tabular-nums">
            Best: ${bestStreak}d · ${allCards.length} saved
          </div>
        </div>
      </div>

      ${continueWatchingHtml}

      <!-- Phase 43 + Sprint 1D: Honest Immersion Readiness KPIs -->
      ${this.renderImmersionMilestoneCard(wordCounts.known, today.charsImmersed || 0)}

      <!-- Phase 47: Weekly Mastery Velocity ("Words Moving to Known") -->
      <div class="study-card-subtle">
        <div class="flex items-baseline justify-between gap-2 mb-3">
          <h3 class="study-section-title m-0">Words Moving to Known</h3>
          <span class="text-xs font-mono tabular-nums text-[var(--status-success)]">+${weekMasteredTotal} this week</span>
        </div>
        <div class="grid grid-cols-7 gap-1.5 items-end h-[84px] pt-2">
          ${last7
            .map((d) => {
              const val = d.wordsMastered;
              const barPct = val > 0 ? Math.max(16, Math.round((val / maxMastered) * 100)) : 6;
              const isToday = d.shortLabel === 'Today';
              return `
                <div class="flex flex-col items-center gap-1.5 h-full justify-end">
                  <span class="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">${val > 0 ? `+${val}` : ''}</span>
                  <div class="w-full max-w-[26px] h-[48px] flex items-end justify-center">
                    <div
                      class="w-full rounded-t-[4px] transition-all"
                      style="height: ${barPct}%; background-color: ${
                        val > 0 ? 'var(--status-success)' : 'var(--border-subtle)'
                      }; opacity: ${isToday ? '1' : val > 0 ? '0.82' : '0.45'};"
                    ></div>
                  </div>
                  <span class="text-[10px] ${isToday ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}">${escapeHtml(d.shortLabel)}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>

      <!-- Phase 36: 12-Week (84-Day) Study Consistency Heatmap & Tone Mastery Summary -->
      ${this.renderConsistencyHeatmap()}
      ${this.renderToneMasterySummary()}

      <!-- Phase 28, 36 & 45: Interactive 5-Stage Vocabulary Bank Explorer + Bulk Import -->
      <div class="study-card-subtle">
        <div class="flex items-center justify-between gap-2 mb-2.5">
          <div class="min-w-0">
            <h3 class="study-section-title m-0">Vocabulary Bank</h3>
            <span class="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
              ${trackedVocabTotal.toLocaleString()} tracked · Tap a stage to browse
            </span>
          </div>
          <button id="btn-open-vocab-importer" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[36px] shrink-0">
            Import Words
          </button>
        </div>
        <div class="grid ${wordCounts.ignored > 0 ? 'grid-cols-4' : 'grid-cols-3'} gap-2 mb-3">
          <button
            type="button"
            class="vocab-bank-stat-btn ${this.activeBankTab === 'known' ? 'is-active' : ''}"
            data-vocab-bank-tab="known"
            aria-pressed="${this.activeBankTab === 'known'}"
          >
            <span class="text-base font-bold font-mono tabular-nums text-[var(--status-success)]">${wordCounts.known}</span>
            <span class="text-[11px] text-[var(--text-muted)]">Known</span>
          </button>
          <button
            type="button"
            class="vocab-bank-stat-btn ${this.activeBankTab === 'familiar' ? 'is-active' : ''}"
            data-vocab-bank-tab="familiar"
            aria-pressed="${this.activeBankTab === 'familiar'}"
          >
            <span class="text-base font-bold font-mono tabular-nums text-[var(--accent-primary)]">${wordCounts.familiar}</span>
            <span class="text-[11px] text-[var(--text-muted)]">Familiar</span>
          </button>
          <button
            type="button"
            class="vocab-bank-stat-btn ${this.activeBankTab === 'learning' ? 'is-active' : ''}"
            data-vocab-bank-tab="learning"
            aria-pressed="${this.activeBankTab === 'learning'}"
          >
            <span class="text-base font-bold font-mono tabular-nums text-[var(--status-warning)]">${wordCounts.learning}</span>
            <span class="text-[11px] text-[var(--text-muted)]">Learning</span>
          </button>
          ${
            wordCounts.ignored > 0
              ? `
                <button
                  type="button"
                  class="vocab-bank-stat-btn ${this.activeBankTab === 'ignored' ? 'is-active' : ''}"
                  data-vocab-bank-tab="ignored"
                  aria-pressed="${this.activeBankTab === 'ignored'}"
                >
                  <span class="text-base font-bold font-mono tabular-nums text-[var(--text-muted)]">${wordCounts.ignored}</span>
                  <span class="text-[11px] text-[var(--text-muted)]">Ignored</span>
                </button>
              `
              : ''
          }
        </div>
        <div class="w-full h-2.5 rounded-full bg-[var(--surface-canvas)] overflow-hidden flex" role="img" aria-label="Vocabulary mastery distribution">
          ${
            trackedVocabTotal > 0
              ? `
                ${wordCounts.known > 0 ? `<div style="width: ${(wordCounts.known / trackedVocabTotal) * 100}%; background: var(--status-success);"></div>` : ''}
                ${wordCounts.familiar > 0 ? `<div style="width: ${(wordCounts.familiar / trackedVocabTotal) * 100}%; background: var(--accent-primary);"></div>` : ''}
                ${wordCounts.learning > 0 ? `<div style="width: ${(wordCounts.learning / trackedVocabTotal) * 100}%; background: var(--status-warning);"></div>` : ''}
              `
              : `<div style="width: 100%; background: var(--border-subtle); opacity: 0.45;"></div>`
          }
        </div>
        ${this.renderVocabBankDrawer()}
      </div>

      ${
        allCards.length > 0
          ? `
            <div class="study-card-subtle">
              <div class="flex items-baseline justify-between gap-2 mb-2">
                <h3 class="study-section-title m-0">Deck Maturity</h3>
                <span class="text-xs font-mono tabular-nums text-[var(--text-muted)]">${masteredCount} mastered · ${learningCount} learning · ${newCardsCount} new</span>
              </div>
              <div class="w-full h-2.5 rounded-full bg-[var(--surface-canvas)] overflow-hidden flex">
                ${masteredCount > 0 ? `<div style="width: ${(masteredCount / allCards.length) * 100}%; background: var(--status-success);"></div>` : ''}
                ${learningCount > 0 ? `<div style="width: ${(learningCount / allCards.length) * 100}%; background: var(--accent-primary);"></div>` : ''}
                ${newCardsCount > 0 ? `<div style="width: ${(newCardsCount / allCards.length) * 100}%; background: var(--border-strong);"></div>` : ''}
              </div>
            </div>

            <!-- Phase 28: 7-Day Upcoming FSRS Review Forecast -->
            <div class="study-card-subtle">
              <div class="flex items-baseline justify-between gap-2 mb-3">
                <h3 class="study-section-title m-0">7-Day FSRS Forecast</h3>
                <span class="text-xs font-mono tabular-nums text-[var(--text-muted)]">${totalUpcoming7} due next 7d</span>
              </div>
              <div class="grid grid-cols-7 gap-1.5 items-end h-[88px] pt-2">
                ${forecast7
                  .map((d) => {
                    const barPct = d.count > 0 ? Math.max(16, Math.round((d.count / maxForecast) * 100)) : 6;
                    const barBg = d.count === 0
                      ? 'var(--border-subtle)'
                      : d.isToday
                        ? 'var(--status-warning)'
                        : 'var(--status-success)';
                    return `
                      <div class="flex flex-col items-center gap-1.5 h-full justify-end">
                        <span class="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">${d.count > 0 ? d.count : ''}</span>
                        <div class="w-full max-w-[26px] h-[52px] flex items-end justify-center">
                          <div
                            class="w-full rounded-t-[4px] transition-all"
                            style="height: ${barPct}%; background-color: ${barBg}; opacity: ${d.isToday ? '1' : d.count > 0 ? '0.82' : '0.45'};"
                          ></div>
                        </div>
                        <span class="text-[10px] ${d.isToday ? 'font-semibold text-[var(--text-primary)]' : 'text-[var(--text-muted)]'}">${escapeHtml(d.label)}</span>
                      </div>
                    `;
                  })
                  .join('')}
              </div>
            </div>
          `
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

      <!-- Phase 48: Full HSK 1–6 & HSK 3.0 Mastery Bands -->
      ${renderHskBandsCard(hskBands, this.hskSystem)}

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

      <!-- Phase 44: Cross-Device Cloud Sync (Google Sign-In + Firestore) -->
      ${renderCloudSyncCard(cloudSyncEngine.getState())}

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

  private renderVocabBankDrawer(): string {
    if (this.activeBankTab === 'none') return '';

    const statusTarget: WordStatus =
      this.activeBankTab === 'learning'
        ? 1
        : this.activeBankTab === 'familiar'
          ? 2
          : this.activeBankTab === 'known'
            ? 3
            : 4;

    const statusMap = wordStatusStore.exportMap();
    const scriptMode = getRendererScriptMode();
    const query = this.bankSearch.trim().toLowerCase();

    const matchingTokens = Object.entries(statusMap)
      .filter(([, s]) => s === statusTarget)
      .map(([tok]) => tok);

    const enriched = matchingTokens
      .map((token) => {
        const lookup = dictionaryEngine.getEntry(token);
        const formatted = formatDictEntry(lookup.entry, token);
        return {
          token,
          display: formatScriptText(token, scriptMode),
          pinyin: formatted.displayPinyin,
          meaning: formatted.primarySummary,
          hsk: lookup.entry?.hsk
        };
      })
      .filter((item) => {
        if (!query) return true;
        return (
          item.token.includes(query) ||
          item.display.includes(query) ||
          item.pinyin.toLowerCase().includes(query) ||
          item.meaning.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => (a.hsk ?? 9) - (b.hsk ?? 9) || a.token.localeCompare(b.token));

    const visible = enriched.slice(0, 60);
    const tabTitle =
      this.activeBankTab.charAt(0).toUpperCase() + this.activeBankTab.slice(1);

    const nextPromoteStatus: WordStatus = statusTarget === 3 ? 1 : 3;
    const nextPromoteLabel = statusTarget === 3 ? 'Relearn' : 'Known ✓';

    return `
      <div class="mt-3 pt-3 border-t border-[var(--border-subtle)] flex flex-col gap-2.5">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-[var(--text-primary)]">${tabTitle} Words (${enriched.length})</span>
          <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[32px]" data-vocab-bank-tab="${this.activeBankTab}">
            Close
          </button>
        </div>

        ${
          matchingTokens.length > 5
            ? `<input
                id="input-vocab-bank-search"
                type="search"
                class="deck-search-input"
                placeholder="Filter ${tabTitle.toLowerCase()} words..."
                value="${escapeHtml(this.bankSearch)}"
                aria-label="Filter vocabulary bank"
              />`
            : ''
        }

        ${
          visible.length === 0
            ? `<div class="text-xs text-[var(--text-muted)] text-center py-4">No ${tabTitle.toLowerCase()} words${query ? ' match that filter' : ' yet'}.</div>`
            : `
              <div class="vocab-bank-list">
                ${visible
                  .map(
                    (item) => `
                  <div class="vocab-bank-row" data-bank-inspect="${escapeHtml(item.token)}">
                    <div class="min-w-0 flex-1">
                      <div class="flex items-baseline gap-2 flex-wrap">
                        <span class="font-[var(--font-cjk)] text-sm font-bold text-[var(--text-primary)]">${escapeHtml(item.display)}</span>
                        <span class="text-xs text-[var(--accent-primary)]">${escapeHtml(item.pinyin)}</span>
                        ${item.hsk && item.hsk <= 6 ? `<span class="text-[11px] font-mono text-[var(--text-muted)]">HSK ${item.hsk}</span>` : ''}
                      </div>
                      <div class="text-xs text-[var(--text-secondary)] truncate">${escapeHtml(item.meaning)}</div>
                    </div>
                    <div class="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        class="studio-icon-btn w-[34px] h-[34px]"
                        data-bank-speak="${escapeHtml(item.token)}"
                        aria-label="Pronounce ${escapeHtml(item.display)}"
                        title="Pronounce"
                      >
                        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                        </svg>
                      </button>
                      <button
                        type="button"
                        class="studio-btn studio-btn-ghost text-[11px] py-1 px-2 min-h-[34px]"
                        data-bank-token="${escapeHtml(item.token)}"
                        data-bank-set-status="${nextPromoteStatus}"
                      >
                        ${nextPromoteLabel}
                      </button>
                    </div>
                  </div>
                `
                  )
                  .join('')}
              </div>
              ${
                enriched.length > visible.length
                  ? `<div class="text-[11px] text-[var(--text-muted)] text-center">Showing first ${visible.length} of ${enriched.length} words — use search to filter.</div>`
                  : ''
              }
            `
        }
      </div>
    `;
  }

  private renderConsistencyHeatmap(): string {
    const days = progressStore.getHeatmapDays(84);
    const activeDays = days.filter((d) => d.score > 0).length;
    const selectedDay = this.selectedHeatmapKey
      ? days.find((d) => d.key === this.selectedHeatmapKey) || null
      : null;

    return `
      <div class="study-card-subtle">
        <div class="flex items-baseline justify-between gap-2 mb-2.5">
          <h3 class="study-section-title m-0">12-Week Study Consistency</h3>
          <span class="text-xs font-mono tabular-nums text-[var(--text-muted)]">${activeDays} / 84 active days</span>
        </div>
        <div class="consistency-heatmap-grid" role="grid" aria-label="12-week study consistency heatmap">
          ${days
            .map(
              (d) => `
            <button
              type="button"
              class="heatmap-cell level-${d.level} ${d.isToday ? 'is-today' : ''} ${this.selectedHeatmapKey === d.key ? 'is-selected' : ''}"
              data-heatmap-key="${d.key}"
              title="${d.label}: ${d.reviews} reviews · ${d.words} words · ${d.minutes}m"
              aria-label="${d.label}: ${d.reviews} reviews, ${d.words} words, ${d.minutes} minutes"
            ></button>
          `
            )
            .join('')}
        </div>
        <div class="flex items-center justify-between gap-2 mt-2.5 text-[11px] text-[var(--text-muted)]">
          <span class="font-mono tabular-nums truncate">
            ${
              selectedDay
                ? `${escapeHtml(selectedDay.label)}: ${selectedDay.reviews} reviews · ${selectedDay.words} words · ${selectedDay.minutes}m`
                : 'Tap any day square to inspect activity'
            }
          </span>
          <span class="flex items-center gap-1 shrink-0" aria-hidden="true">
            <span>Less</span>
            <span class="heatmap-legend-swatch level-0"></span>
            <span class="heatmap-legend-swatch level-1"></span>
            <span class="heatmap-legend-swatch level-2"></span>
            <span class="heatmap-legend-swatch level-3"></span>
            <span class="heatmap-legend-swatch level-4"></span>
            <span>More</span>
          </span>
        </div>
      </div>
    `;
  }

  private renderFiveMinuteSessionCard(
    dueCount: number,
    today: ReturnType<typeof progressStore.getTodayActivity>,
    recentLesson: CuratedLesson | null,
    resumeClock: string | null
  ): string {
    const toneStats = toneStatsStore.getOverallStats();
    const weakestPair = toneStatsStore.getWeakestPairs(1)[0] || '2-3';
    const useWriteDrill = toneStats.masteredPairs >= 16;

    const step1IsDue = dueCount > 0;
    const step1Done = step1IsDue
      ? false
      : today.reviews > 0 || today.wordsInspected >= 3 || (today.wordsMastered || 0) >= 3;
    const step1Title = step1IsDue ? 'Clear Due Reviews' : 'Mine 3 i+1 Words';
    const step1Meta = step1IsDue
      ? `${dueCount} ${dueCount === 1 ? 'card' : 'cards'} due in FSRS`
      : step1Done
        ? 'Completed today'
        : 'Filter Lines to 1-unknown sentences';

    const targetLesson = recentLesson || LESSON_CATALOG[0] || null;
    const step2Done = today.studySeconds >= 120;
    const step2Title = 'Continue Watching (2 min)';
    const step2Meta = targetLesson
      ? `${targetLesson.title}${resumeClock ? ` · ${resumeClock}` : ''}`
      : 'Open a lesson in Lines';

    const step3Done = (today.drillsCompleted || 0) > 0;
    const step3Title = '60-Second Drill';
    const step3Meta = useWriteDrill
      ? 'Write Recall queue'
      : `Weakest Tone Pair (${weakestPair.replace('-', '→')})`;

    const completedSteps = [step1Done, step2Done, step3Done].filter(Boolean).length;

    const renderStepRow = (opts: {
      stepAttr: string;
      extraAttr?: string;
      title: string;
      meta: string;
      done: boolean;
      ctaLabel: string;
      index: number;
    }) => `
      <button
        type="button"
        class="session-step-row ${opts.done ? 'is-done' : ''}"
        data-session-step="${opts.stepAttr}"
        ${opts.extraAttr || ''}
      >
        <span class="session-step-check ${opts.done ? 'is-done' : ''}" aria-hidden="true">
          ${opts.done ? '✓' : opts.index}
        </span>
        <span class="min-w-0 flex-1 text-left">
          <span class="block text-xs font-semibold text-[var(--text-primary)] leading-snug">${escapeHtml(opts.title)}</span>
          <span class="block text-[11px] text-[var(--text-muted)] truncate mt-0.5 tabular-nums">${escapeHtml(opts.meta)}</span>
        </span>
        <span class="text-xs font-medium ${opts.done ? 'text-[var(--status-success)]' : 'text-[var(--accent-primary)]'} shrink-0">
          ${opts.done ? 'Done' : `${opts.ctaLabel} ›`}
        </span>
      </button>
    `;

    return `
      <section class="study-card-subtle session-launcher-card" aria-label="Today's 5-Minute Session">
        <div class="flex items-baseline justify-between gap-2 mb-2.5">
          <div>
            <h3 class="study-section-title m-0">Today&apos;s 5-Minute Session</h3>
            <p class="text-[11px] text-[var(--text-muted)] mt-0.5 mb-0">Focused daily loop · Tap any step to begin</p>
          </div>
          <span class="text-xs font-mono tabular-nums ${completedSteps === 3 ? 'text-[var(--status-success)] font-semibold' : 'text-[var(--text-muted)]'}">
            ${completedSteps}/3 done
          </span>
        </div>
        <div class="flex flex-col gap-1.5">
          ${renderStepRow({
            stepAttr: step1IsDue ? 'reviews' : 'mine',
            title: step1Title,
            meta: step1Meta,
            done: step1Done,
            ctaLabel: step1IsDue ? 'Review' : 'Browse',
            index: 1
          })}
          ${renderStepRow({
            stepAttr: 'watch',
            extraAttr: targetLesson ? `data-session-lesson-id="${escapeHtml(targetLesson.id)}"` : '',
            title: step2Title,
            meta: step2Meta,
            done: step2Done,
            ctaLabel: 'Watch',
            index: 2
          })}
          ${renderStepRow({
            stepAttr: 'drill',
            extraAttr: `data-session-drill-target="${useWriteDrill ? 'write' : 'tones'}"`,
            title: step3Title,
            meta: step3Meta,
            done: step3Done,
            ctaLabel: 'Drill',
            index: 3
          })}
        </div>
      </section>
    `;
  }

  private renderToneMasterySummary(): string {
    const tone = toneStatsStore.getOverallStats();
    return `
      <div class="study-card-subtle flex items-center justify-between gap-3">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-[var(--text-primary)]">Mandarin Tone-Pair Ear Mastery</div>
          <div class="text-xs font-mono tabular-nums text-[var(--text-muted)] mt-0.5">
            ${
              tone.totalAttempts > 0
                ? `${tone.masteredPairs}/16 pairs mastered · ${tone.accuracyPercent}% lifetime (${tone.totalCorrect}/${tone.totalAttempts})`
                : '0/16 pairs practiced · Train all 16 core pairs in Review → Tones'
            }
          </div>
        </div>
        <button id="btn-progress-train-tones" type="button" class="studio-btn text-xs px-3 min-h-[38px] shrink-0">
          Train
        </button>
      </div>
    `;
  }

  private renderImmersionMilestoneCard(knownCount: number, todayChars: number): string {
    const lifetime = progressStore.getLifetimeTotals();

    const milestones = [
      { label: 'HSK 1', target: 150 },
      { label: 'HSK 2', target: 300 },
      { label: 'HSK 3', target: 600 },
      { label: 'HSK 4', target: 1200 },
      { label: 'HSK 5', target: 2500 },
      { label: 'HSK 6', target: 5000 }
    ];

    const nextMilestone = milestones.find((m) => knownCount < m.target) || milestones[milestones.length - 1];
    const prevTarget =
      milestones[Math.max(0, milestones.indexOf(nextMilestone) - 1)]?.target || 0;
    const isTopReached = knownCount >= nextMilestone.target;
    const bandProgress = isTopReached
      ? 100
      : Math.max(
          2,
          Math.min(
            100,
            Math.round(
              ((knownCount - (nextMilestone === milestones[0] ? 0 : prevTarget)) /
                Math.max(1, nextMilestone.target - (nextMilestone === milestones[0] ? 0 : prevTarget))) *
                100
            )
          )
        );

    return `
      <div class="study-card-subtle flex flex-col gap-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="min-w-0">
            <h3 class="study-section-title m-0">Immersion Readiness</h3>
            <div class="text-[11px] font-mono tabular-nums text-[var(--text-muted)] mt-0.5">
              ${
                isTopReached
                  ? `${nextMilestone.label} Milestone Reached · ${knownCount.toLocaleString()} known words`
                  : `Next: ${nextMilestone.label} · ${knownCount.toLocaleString()} / ${nextMilestone.target.toLocaleString()} known`
              }
            </div>
          </div>
          <button
            id="btn-copy-study-recap"
            type="button"
            class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[34px] shrink-0"
          >
            ${this.copyRecapFeedback ? escapeHtml(this.copyRecapFeedback) : 'Copy Recap'}
          </button>
        </div>

        <div class="w-full h-2 rounded-full bg-[var(--surface-canvas)] overflow-hidden">
          <div class="h-full rounded-full bg-[var(--accent-primary)] transition-all" style="width: ${bandProgress}%;"></div>
        </div>

        <div class="grid grid-cols-3 gap-2 pt-0.5">
          <div class="rounded-[var(--radius-sm)] bg-[var(--surface-canvas)] border border-[var(--border-subtle)] px-2 py-2 text-center">
            <div class="text-sm font-bold font-mono tabular-nums text-[var(--text-primary)]">${lifetime.totalCharsImmersed.toLocaleString()}</div>
            <div class="text-[11px] text-[var(--text-muted)]">Hanzi read</div>
            ${todayChars > 0 ? `<div class="text-[10px] font-mono tabular-nums text-[var(--accent-primary)] mt-0.5">+${todayChars.toLocaleString()} today</div>` : ''}
          </div>
          <div class="rounded-[var(--radius-sm)] bg-[var(--surface-canvas)] border border-[var(--border-subtle)] px-2 py-2 text-center">
            <div class="text-sm font-bold font-mono tabular-nums text-[var(--text-primary)]">${lifetime.totalReviews.toLocaleString()}</div>
            <div class="text-[11px] text-[var(--text-muted)]">FSRS Reviews</div>
          </div>
          <div class="rounded-[var(--radius-sm)] bg-[var(--surface-canvas)] border border-[var(--border-subtle)] px-2 py-2 text-center">
            <div class="text-sm font-bold font-mono tabular-nums text-[var(--text-primary)]">${lifetime.totalMinutes.toLocaleString()}m</div>
            <div class="text-[11px] text-[var(--text-muted)]">Study time</div>
          </div>
        </div>
      </div>
    `;
  }
}
