/**
 * PURPOSE: 3-Step Graded Onboarding & 12-Word HSK Placement Controller (Phase 22).
 * WHY THIS EXISTS: Gives new learners a fast, skip-able setup (Script, HSK level or
 *                  12-word calibration check, and Daily Goal) that pre-seeds Known words
 *                  so HSK 1-3 learners immediately see realistic comprehension percentages
 *                  instead of being overwhelmed by red/orange highlights.
 */

import { formatScriptText, ScriptMode } from '../engine/linguisticAnalyzer.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import { progressStore } from '../engine/progressStore.ts';
import { mediaCardStore } from '../engine/mediaCardStore.ts';
import { readStorageString, writeStorageString } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

const ONBOARDING_KEY = 'linguaplay_onboarding_done_v1';

interface CalibrationItem {
  word: string;
  pinyin: string;
  hsk: number;
}

const CALIBRATION_WORDS: CalibrationItem[] = [
  { word: '朋友', pinyin: 'péng you', hsk: 1 },
  { word: '时间', pinyin: 'shí jiān', hsk: 1 },
  { word: '因为', pinyin: 'yīn wèi', hsk: 2 },
  { word: '准备', pinyin: 'zhǔn bèi', hsk: 2 },
  { word: '虽然', pinyin: 'suī rán', hsk: 2 },
  { word: '决定', pinyin: 'jué dìng', hsk: 3 },
  { word: '影响', pinyin: 'yǐng xiǎng', hsk: 3 },
  { word: '经验', pinyin: 'jīng yàn', hsk: 3 },
  { word: '负责', pinyin: 'fù zé', hsk: 4 },
  { word: '坚持', pinyin: 'jiān chí', hsk: 4 },
  { word: '竟然', pinyin: 'jìng rán', hsk: 4 },
  { word: '毕竟', pinyin: 'bì jìng', hsk: 4 }
];

interface GoalPreset {
  id: 'casual' | 'steady' | 'intensive';
  title: string;
  meta: string;
  reviews: number;
  minutes: number;
}

const GOAL_PRESETS: GoalPreset[] = [
  { id: 'casual', title: 'Casual', meta: '5 min · 10 cards / day', reviews: 10, minutes: 5 },
  { id: 'steady', title: 'Steady', meta: '15 min · 20 cards / day', reviews: 20, minutes: 15 },
  { id: 'intensive', title: 'Intensive', meta: '30 min · 40 cards / day', reviews: 40, minutes: 30 }
];

export interface OnboardingActions {
  onApplyScript: (mode: ScriptMode) => void;
  onApplySmartPinyin: (enabled: boolean) => void;
  onComplete: (seededCount: number) => void;
}

export class OnboardingController {
  private backdrop: HTMLElement | null;
  private modal: HTMLElement | null;
  private bodyEl: HTMLElement | null;
  private stepReadoutEl: HTMLElement | null;
  private backBtn: HTMLElement | null;
  private nextBtn: HTMLButtonElement | null;
  private actions: OnboardingActions;

  private step: 1 | 2 | 3 = 1;
  private scriptMode: ScriptMode = 'simplified';
  private smartPinyin = true;
  private levelTab: 'pick' | 'check' = 'pick';
  private selectedHskLevel = 1;
  private checkedWords: Set<string> = new Set();
  private selectedGoal: GoalPreset['id'] = 'steady';

  constructor(actions: OnboardingActions) {
    this.actions = actions;
    this.backdrop = document.getElementById('onboarding-backdrop');
    this.modal = document.getElementById('onboarding-modal');
    this.bodyEl = document.getElementById('onboarding-body');
    this.stepReadoutEl = document.getElementById('onboarding-step-readout');
    this.backBtn = document.getElementById('btn-onboarding-back');
    this.nextBtn = document.getElementById('btn-onboarding-next') as HTMLButtonElement | null;

    this.bindEvents();
  }

  private bindEvents() {
    document.getElementById('btn-onboarding-skip')?.addEventListener('click', () => {
      this.markDone();
      this.close();
    });

    this.backdrop?.addEventListener('click', () => {
      this.markDone();
      this.close();
    });

    this.backBtn?.addEventListener('click', () => {
      if (this.step > 1) {
        this.step = (this.step - 1) as 1 | 2 | 3;
        this.renderStep();
      }
    });

    this.nextBtn?.addEventListener('click', () => {
      if (this.step < 3) {
        this.step = (this.step + 1) as 1 | 2 | 3;
        this.renderStep();
      } else {
        this.finishSetup();
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.modal?.classList.contains('is-open')) {
        this.markDone();
        this.close();
      }
    });

    this.bodyEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const scriptBtn = target.closest<HTMLElement>('[data-onb-script]');
      if (scriptBtn?.dataset.onbScript) {
        this.scriptMode = scriptBtn.dataset.onbScript as ScriptMode;
        this.actions.onApplyScript(this.scriptMode);
        this.renderStep();
        return;
      }

      const pinyinToggle = target.closest<HTMLElement>('[data-onb-pinyin]');
      if (pinyinToggle) {
        this.smartPinyin = !this.smartPinyin;
        this.renderStep();
        return;
      }

      const tabBtn = target.closest<HTMLElement>('[data-onb-level-tab]');
      if (tabBtn?.dataset.onbLevelTab) {
        this.levelTab = tabBtn.dataset.onbLevelTab as 'pick' | 'check';
        this.renderStep();
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-onb-hsk]');
      if (hskBtn?.dataset.onbHsk !== undefined) {
        this.selectedHskLevel = Number(hskBtn.dataset.onbHsk);
        this.renderStep();
        return;
      }

      const checkWordBtn = target.closest<HTMLElement>('[data-onb-word]');
      if (checkWordBtn?.dataset.onbWord) {
        const w = checkWordBtn.dataset.onbWord;
        if (this.checkedWords.has(w)) {
          this.checkedWords.delete(w);
        } else {
          this.checkedWords.add(w);
        }
        this.selectedHskLevel = this.estimateLevelFromCheck();
        this.renderStep();
        return;
      }

      if (target.closest('#btn-onb-import-vocab')) {
        void import('./vocabImporterModal.ts').then(({ vocabImporterModal }) => {
          vocabImporterModal.open('paste');
        });
        return;
      }

      const goalBtn = target.closest<HTMLElement>('[data-onb-goal]');
      if (goalBtn?.dataset.onbGoal) {
        this.selectedGoal = goalBtn.dataset.onbGoal as GoalPreset['id'];
        this.renderStep();
      }
    });
  }

  private estimateLevelFromCheck(): number {
    const count = this.checkedWords.size;
    if (count <= 1) return 0;
    if (count <= 4) return 1;
    if (count <= 8) return 2;
    return 3;
  }

  private hasCompletedOnboarding(): boolean {
    if (typeof window === 'undefined') return true;
    try {
      if (!window.localStorage) return true;
    } catch {
      return true;
    }
    return readStorageString(ONBOARDING_KEY) === '1';
  }

  private markDone() {
    writeStorageString(ONBOARDING_KEY, '1');
  }

  maybeAutoOpen() {
    if (this.hasCompletedOnboarding()) return;
    if (wordStatusStore.hasAnyUserProgress() || mediaCardStore.getAllCards().length > 0) {
      this.markDone();
      return;
    }
    // Slight settle delay so initial video/transcript paints smoothly first
    setTimeout(() => {
      this.open();
    }, 650);
  }

  open() {
    this.step = 1;
    this.renderStep();
    this.backdrop?.classList.add('is-open');
    this.modal?.classList.add('is-open');
    this.modal?.setAttribute('aria-hidden', 'false');
    soundEffects.play('sheetOpen', true);
  }

  close() {
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
    soundEffects.play('sheetClose', true);
  }

  private finishSetup() {
    const goal = GOAL_PRESETS.find((g) => g.id === this.selectedGoal) || GOAL_PRESETS[1];
    progressStore.setDailyGoals(goal.reviews, goal.minutes);
    this.actions.onApplyScript(this.scriptMode);
    this.actions.onApplySmartPinyin(this.smartPinyin);

    const effectiveLevel = this.levelTab === 'check' ? this.estimateLevelFromCheck() : this.selectedHskLevel;
    const seeded = wordStatusStore.seedHskLevel(effectiveLevel, Array.from(this.checkedWords));

    this.markDone();
    this.close();
    soundEffects.play('success', true);
    this.actions.onComplete(seeded);
  }

  private renderStep() {
    if (!this.bodyEl) return;

    if (this.stepReadoutEl) {
      this.stepReadoutEl.textContent = `Step ${this.step} of 3`;
    }
    this.backBtn?.classList.toggle('invisible', this.step === 1);
    if (this.nextBtn) {
      this.nextBtn.textContent = this.step === 3 ? 'Start Learning' : 'Continue';
    }

    if (this.step === 1) {
      this.bodyEl.innerHTML = `
        <div class="flex flex-col gap-4">
          <div>
            <h3 class="font-[var(--font-display)] text-base font-semibold text-[var(--text-primary)] m-0">Choose your Chinese script</h3>
            <p class="text-xs text-[var(--text-muted)] mt-1 m-0">You can switch anytime in Settings.</p>
          </div>
          <div class="grid grid-cols-2 gap-2.5">
            <button type="button" class="onboarding-choice-card ${this.scriptMode === 'simplified' ? 'is-selected' : ''}" data-onb-script="simplified" aria-pressed="${this.scriptMode === 'simplified'}">
              <span class="font-[var(--font-cjk)] text-2xl font-bold text-[var(--text-primary)]">简体中文</span>
              <span class="text-xs font-medium text-[var(--text-secondary)]">Simplified</span>
              <span class="text-[11px] text-[var(--text-muted)]">Mainland China &amp; Singapore</span>
            </button>
            <button type="button" class="onboarding-choice-card ${this.scriptMode === 'traditional' ? 'is-selected' : ''}" data-onb-script="traditional" aria-pressed="${this.scriptMode === 'traditional'}">
              <span class="font-[var(--font-cjk)] text-2xl font-bold text-[var(--text-primary)]">繁體中文</span>
              <span class="text-xs font-medium text-[var(--text-secondary)]">Traditional</span>
              <span class="text-[11px] text-[var(--text-muted)]">Taiwan &amp; Hong Kong</span>
            </button>
          </div>

          <button type="button" class="onboarding-toggle-row" data-onb-pinyin="true" aria-pressed="${this.smartPinyin}">
            <div class="text-left min-w-0">
              <div class="text-sm font-medium text-[var(--text-primary)]">Smart Pinyin Fade</div>
              <div class="text-xs text-[var(--text-muted)]">Automatically hide pinyin above words you mark Known</div>
            </div>
            <span class="onboarding-check-indicator ${this.smartPinyin ? 'is-on' : ''}" aria-hidden="true">${this.smartPinyin ? 'On' : 'Off'}</span>
          </button>
        </div>
      `;
      return;
    }

    if (this.step === 2) {
      const levelChoices = [
        { level: 0, title: 'Complete Beginner · HSK 0', sub: 'Highlight every word as New while you build foundations' },
        { level: 1, title: 'Elementary · HSK 1', sub: 'Pre-mark ~150 essential core words as Known' },
        { level: 2, title: 'Upper Beginner · HSK 2', sub: 'Pre-mark ~300 HSK 1–2 words as Known' },
        { level: 3, title: 'Intermediate · HSK 3+', sub: 'Pre-mark ~550 HSK 1–3 words so only fresh words stand out' }
      ];

      const estLevel = this.estimateLevelFromCheck();
      const estText =
        estLevel === 0
          ? 'Estimated: HSK 0 · Start fresh'
          : `Estimated: HSK ${estLevel} · Pre-seeds HSK 1${estLevel > 1 ? `–${estLevel}` : ''} words as Known`;

      this.bodyEl.innerHTML = `
        <div class="flex flex-col gap-3">
          <div>
            <h3 class="font-[var(--font-display)] text-base font-semibold text-[var(--text-primary)] m-0">Calibrate your known words</h3>
            <p class="text-xs text-[var(--text-muted)] mt-1 m-0">Pre-seeding words you already know fades clutter so new words stand out.</p>
          </div>

          <div class="segmented-control w-full grid grid-cols-2" role="tablist">
            <button type="button" class="segmented-btn py-2 text-xs ${this.levelTab === 'pick' ? 'is-active' : ''}" data-onb-level-tab="pick" aria-selected="${this.levelTab === 'pick'}">Pick HSK Level</button>
            <button type="button" class="segmented-btn py-2 text-xs ${this.levelTab === 'check' ? 'is-active' : ''}" data-onb-level-tab="check" aria-selected="${this.levelTab === 'check'}">12-Word Check</button>
          </div>

          ${
            this.levelTab === 'pick'
              ? `<div class="flex flex-col gap-2">
                  ${levelChoices
                    .map(
                      (c) => `
                      <button type="button" class="onboarding-level-row ${this.selectedHskLevel === c.level ? 'is-selected' : ''}" data-onb-hsk="${c.level}" aria-pressed="${this.selectedHskLevel === c.level}">
                        <div class="text-sm font-semibold text-[var(--text-primary)]">${c.title}</div>
                        <div class="text-xs text-[var(--text-muted)] mt-0.5">${c.sub}</div>
                      </button>
                    `
                    )
                    .join('')}
                </div>`
              : `<div class="flex flex-col gap-2.5">
                  <div class="flex items-center justify-between text-xs text-[var(--text-muted)]">
                    <span>Tap every word you already recognize:</span>
                    <span class="font-mono tabular-nums text-[var(--accent-primary)]">${this.checkedWords.size} / ${CALIBRATION_WORDS.length}</span>
                  </div>
                  <div class="grid grid-cols-3 gap-2">
                    ${CALIBRATION_WORDS.map((item) => {
                      const active = this.checkedWords.has(item.word);
                      const display = formatScriptText(item.word, this.scriptMode);
                      return `
                        <button type="button" class="onboarding-word-tile ${active ? 'is-selected' : ''}" data-onb-word="${item.word}" aria-pressed="${active}">
                          <span class="font-[var(--font-cjk)] text-base font-semibold">${display}</span>
                          <span class="text-[10px] text-[var(--text-muted)]">HSK ${item.hsk}</span>
                        </button>
                      `;
                    }).join('')}
                  </div>
                  <div class="text-xs font-medium text-[var(--accent-primary)] text-center pt-1">${estText}</div>
                </div>`
          }

          <div class="pt-2 border-t border-[var(--border-subtle)] flex items-center justify-between gap-2">
            <span class="text-xs text-[var(--text-muted)]">Migrating from Pleco, Skritter, or Hack Chinese?</span>
            <button id="btn-onb-import-vocab" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[36px] shrink-0">
              Import list
            </button>
          </div>
        </div>
      `;
      return;
    }

    // Step 3: Daily Goal
    this.bodyEl.innerHTML = `
      <div class="flex flex-col gap-3.5">
        <div>
          <h3 class="font-[var(--font-display)] text-base font-semibold text-[var(--text-primary)] m-0">Set your daily rhythm</h3>
          <p class="text-xs text-[var(--text-muted)] mt-1 m-0">Short daily immersion beats long occasional marathons.</p>
        </div>
        <div class="flex flex-col gap-2">
          ${GOAL_PRESETS.map(
            (g) => `
            <button type="button" class="onboarding-level-row ${this.selectedGoal === g.id ? 'is-selected' : ''}" data-onb-goal="${g.id}" aria-pressed="${this.selectedGoal === g.id}">
              <div class="flex items-baseline justify-between gap-2">
                <span class="text-sm font-semibold text-[var(--text-primary)]">${g.title}</span>
                <span class="text-xs font-mono tabular-nums text-[var(--accent-primary)]">${g.meta}</span>
              </div>
            </button>
          `
          ).join('')}
        </div>
        <p class="text-xs text-[var(--text-muted)] m-0 leading-relaxed">
          Tip: Tap any word to rate it <strong>New → Known</strong>, swipe transcript lines right to replay, or swipe left to bookmark &amp; loop.
        </p>
      </div>
    `;
  }
}
