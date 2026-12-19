/**
 * PURPOSE: SentenceLab 3.0 Controller (Study Workspace Tab 3 — Phases 4, 5 & 14).
 * WHY THIS EXISTS: Provides four active comprehension tools on the active movie line:
 *                  1) Tactile Word-Order Builder with SVO structure labels & reorder grading
 *                  2) Cloze / Fill-in-the-Blank Recall Drill with contextual distractors
 *                  3) Active Listening Dictation Studio (Hanzi or Pinyin + tone grading)
 *                  4) Automatic Mandarin Grammar Pattern Breakdown
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { getRendererScriptMode, getSubtitleTokens } from '../subtitleRenderer.ts';
import { detectGrammarPatterns, formatScriptText } from '../engine/linguisticAnalyzer.ts';
import { getSentenceTranslation } from './translationService.ts';
import { DictationGradeResult, gradeDictation } from '../engine/dictationGrader.ts';
import { progressStore } from '../engine/progressStore.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type LabSubMode = 'builder' | 'cloze' | 'dictate' | 'grammar';

export interface SentenceLabActions {
  onSpeakText: (text: string, rate?: number) => void;
  onReplaySubtitle: (subtitle: Subtitle) => void;
  onNextSubtitle: () => void;
  onPauseVideo: () => void;
  onInspectToken: (token: string) => void;
}

const FALLBACK_DISTRACTORS = ['准备', '方便', '希望', '一起', '觉得', '不用', '喜欢', '非常', '可以', '附近'];

export class SentenceLabController {
  private workspace: HTMLElement | null;
  private analysisEl: HTMLElement | null;
  private feedbackEl: HTMLElement | null;
  private btnStructure: HTMLElement | null;
  private builderWrap: HTMLElement | null;
  private clozeWrap: HTMLElement | null;
  private dictateWrap: HTMLElement | null;
  private grammarWrap: HTMLElement | null;
  private actions: SentenceLabActions;

  private activeSubtitle: Subtitle | null = null;
  private originalTokens: string[] = [];
  private showStructure = false;
  private isShuffled = false;
  private subMode: LabSubMode = 'builder';
  private clozeTargetIndex = 0;
  private clozeAnswered: string | null = null;

  // Phase 14 Dictation Studio state
  private dictationDraft = '';
  private dictationGrade: DictationGradeResult | null = null;
  private dictationShowMeaning = true;
  private dictationShowAnswer = false;
  private dictationCompletedIds: Set<number> = new Set();

  constructor(actions: SentenceLabActions) {
    this.actions = actions;
    this.workspace = document.getElementById('sentence-lab-workspace');
    this.analysisEl = document.getElementById('sentence-analysis');
    this.feedbackEl = document.getElementById('sentence-lab-feedback');
    this.btnStructure = document.getElementById('btn-lab-structure');
    this.builderWrap = document.getElementById('lab-mode-builder');
    this.clozeWrap = document.getElementById('lab-mode-cloze');
    this.dictateWrap = document.getElementById('lab-mode-dictate');
    this.grammarWrap = document.getElementById('lab-mode-grammar');

    this.bindControls();
    this.bindTileInteractions();
  }

  private bindControls() {
    document.querySelectorAll<HTMLButtonElement>('[data-lab-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.labMode as LabSubMode;
        if (!mode) return;
        this.subMode = mode;
        document.querySelectorAll<HTMLButtonElement>('[data-lab-mode]').forEach((b) => {
          const active = b.dataset.labMode === mode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        this.syncSubModeVisibility();
        if (this.activeSubtitle) {
          this.renderSubtitle(this.activeSubtitle);
        }
      });
    });

    document.getElementById('btn-lab-tts')?.addEventListener('click', () => {
      const sentence =
        this.subMode === 'builder'
          ? this.getCurrentOrder().join('')
          : this.activeSubtitle?.text || '';
      if (sentence) this.actions.onSpeakText(sentence);
    });

    document.getElementById('btn-lab-replay')?.addEventListener('click', () => {
      if (this.activeSubtitle) {
        this.actions.onReplaySubtitle(this.activeSubtitle);
      }
    });

    document.getElementById('btn-lab-reset')?.addEventListener('click', () => {
      this.isShuffled = false;
      if (this.activeSubtitle) {
        this.renderSubtitle(this.activeSubtitle);
      }
    });

    document.getElementById('btn-lab-shuffle')?.addEventListener('click', () => {
      if (!this.workspace) return;
      const tiles = Array.from(this.workspace.querySelectorAll<HTMLElement>('.lab-token'));
      if (tiles.length < 2) return;

      const shuffled = [...tiles].sort(() => Math.random() - 0.5);
      this.workspace.innerHTML = '';
      shuffled.forEach((el) => this.workspace!.appendChild(el));
      this.isShuffled = true;
      this.updateOrderFeedback();
    });

    this.btnStructure?.addEventListener('click', () => {
      this.showStructure = !this.showStructure;
      this.btnStructure?.setAttribute('aria-pressed', String(this.showStructure));
      this.btnStructure?.classList.toggle('studio-btn-primary', this.showStructure);
      if (this.activeSubtitle) {
        this.renderBuilder(this.activeSubtitle);
      }
    });

    // Cloze Quiz delegated choices
    this.clozeWrap?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const choiceBtn = target.closest<HTMLElement>('[data-cloze-choice]');
      if (choiceBtn?.dataset.clozeChoice) {
        this.clozeAnswered = choiceBtn.dataset.clozeChoice;
        this.actions.onSpeakText(this.clozeAnswered);
        if (this.activeSubtitle) this.renderCloze(this.activeSubtitle);
        return;
      }

      if (target.closest('[data-cloze-next]')) {
        if (this.originalTokens.length > 0) {
          this.clozeTargetIndex = (this.clozeTargetIndex + 1) % this.originalTokens.length;
          this.clozeAnswered = null;
          if (this.activeSubtitle) this.renderCloze(this.activeSubtitle);
        }
      }
    });

    // Phase 14 Dictation Studio delegated interactions
    this.dictateWrap?.addEventListener('input', (e) => {
      const input = (e.target as HTMLElement).closest<HTMLInputElement>('#dictation-input');
      if (input) {
        this.dictationDraft = input.value;
      }
    });

    this.dictateWrap?.addEventListener('keydown', (e) => {
      const input = (e.target as HTMLElement).closest<HTMLInputElement>('#dictation-input');
      if (input && e.key === 'Enter') {
        e.preventDefault();
        this.checkDictation();
      }
    });

    this.dictateWrap?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!this.activeSubtitle) return;

      if (target.closest('#btn-dictate-check')) {
        this.checkDictation();
        return;
      }

      if (target.closest('#btn-dictate-slow')) {
        this.actions.onSpeakText(this.activeSubtitle.text, 0.72);
        return;
      }

      if (target.closest('#btn-dictate-clip')) {
        this.actions.onReplaySubtitle(this.activeSubtitle);
        return;
      }

      if (target.closest('#btn-dictate-hint')) {
        const preview = gradeDictation(this.activeSubtitle, this.dictationDraft);
        const nextMissing = preview.tokenGrades.find((g) => g.status !== 'exact');
        if (nextMissing) {
          const hintText = nextMissing.token;
          this.dictationDraft = this.dictationDraft.trim()
            ? `${this.dictationDraft.trim()} ${hintText}`
            : hintText;
          this.actions.onSpeakText(nextMissing.token, 0.85);
          this.dictationGrade = gradeDictation(this.activeSubtitle, this.dictationDraft);
          this.renderDictate(this.activeSubtitle, true);
        }
        return;
      }

      if (target.closest('#btn-dictate-clear')) {
        this.dictationDraft = '';
        this.dictationGrade = null;
        this.dictationShowAnswer = false;
        this.renderDictate(this.activeSubtitle, true);
        return;
      }

      if (target.closest('#btn-dictate-toggle-meaning')) {
        this.dictationShowMeaning = !this.dictationShowMeaning;
        this.renderDictate(this.activeSubtitle);
        return;
      }

      if (target.closest('#btn-dictate-reveal')) {
        this.dictationShowAnswer = !this.dictationShowAnswer;
        this.renderDictate(this.activeSubtitle);
        return;
      }

      if (target.closest('#btn-dictate-next-line')) {
        this.actions.onNextSubtitle();
        return;
      }
    });
  }

  private checkDictation() {
    if (!this.activeSubtitle) return;
    const input = document.getElementById('dictation-input') as HTMLInputElement | null;
    if (input) {
      this.dictationDraft = input.value;
    }
    this.dictationGrade = gradeDictation(this.activeSubtitle, this.dictationDraft);

    if (this.dictationGrade.isComplete && !this.dictationCompletedIds.has(this.activeSubtitle.id)) {
      this.dictationCompletedIds.add(this.activeSubtitle.id);
      progressStore.recordReview();
    }
    this.renderDictate(this.activeSubtitle, true);
  }

  private syncSubModeVisibility() {
    this.builderWrap?.classList.toggle('hidden', this.subMode !== 'builder');
    this.clozeWrap?.classList.toggle('hidden', this.subMode !== 'cloze');
    this.dictateWrap?.classList.toggle('hidden', this.subMode !== 'dictate');
    this.grammarWrap?.classList.toggle('hidden', this.subMode !== 'grammar');
  }

  private bindTileInteractions() {
    if (!this.workspace) return;

    let draggedEl: HTMLElement | null = null;
    let movedDuringPointer = false;

    this.workspace.addEventListener('pointerdown', (e) => {
      const tile = (e.target as HTMLElement).closest<HTMLElement>('.lab-token');
      if (!tile) return;
      draggedEl = tile;
      movedDuringPointer = false;
      tile.classList.add('dragging');
      try {
        tile.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    });

    this.workspace.addEventListener('pointermove', (e) => {
      if (!draggedEl || !this.workspace) return;
      const under = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('.lab-token');
      if (under && under !== draggedEl && under.parentElement === this.workspace) {
        const rect = under.getBoundingClientRect();
        const after = e.clientX - rect.left > rect.width / 2;
        if (after) under.after(draggedEl);
        else under.before(draggedEl);
        movedDuringPointer = true;
      }
    });

    const endDrag = (e: PointerEvent) => {
      if (!draggedEl) return;
      const finishedTile = draggedEl;
      draggedEl.classList.remove('dragging');
      try {
        draggedEl.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      draggedEl = null;

      if (movedDuringPointer) {
        this.updateOrderFeedback();
      } else {
        const token = finishedTile.dataset.token;
        if (token) {
          this.handleTileTap(finishedTile, token);
        }
      }
    };

    this.workspace.addEventListener('pointerup', endDrag);
    this.workspace.addEventListener('pointercancel', endDrag);
  }

  private swapSourceTile: HTMLElement | null = null;

  private handleTileTap(tile: HTMLElement, token: string) {
    if (this.isShuffled && this.workspace) {
      if (!this.swapSourceTile || !this.workspace.contains(this.swapSourceTile)) {
        this.swapSourceTile = tile;
        this.workspace.querySelectorAll('.active-token').forEach((el) => el.classList.remove('active-token'));
        tile.classList.add('active-token');
        this.actions.onSpeakText(token);
        return;
      }

      if (this.swapSourceTile === tile) {
        tile.classList.remove('active-token');
        this.swapSourceTile = null;
        return;
      }

      const first = this.swapSourceTile;
      const placeholder = document.createElement('span');
      first.before(placeholder);
      tile.before(first);
      placeholder.replaceWith(tile);

      first.classList.remove('active-token');
      this.swapSourceTile = null;
      this.actions.onSpeakText(token);
      this.updateOrderFeedback();
      return;
    }

    this.workspace?.querySelectorAll('.active-token').forEach((el) => el.classList.remove('active-token'));
    tile.classList.add('active-token');
    setTimeout(() => tile.classList.remove('active-token'), 260);

    this.actions.onPauseVideo();
    this.actions.onSpeakText(token);
    this.actions.onInspectToken(token);
  }

  private getCurrentOrder(): string[] {
    if (!this.workspace) return [];
    return Array.from(this.workspace.querySelectorAll<HTMLElement>('.lab-token'))
      .map((el) => el.dataset.token || '')
      .filter(Boolean);
  }

  private updateOrderFeedback() {
    if (!this.feedbackEl || this.originalTokens.length === 0) return;

    const current = this.getCurrentOrder();
    const isExactMatch =
      current.length === this.originalTokens.length &&
      current.every((t, i) => t === this.originalTokens[i]);

    this.feedbackEl.classList.remove('hidden');
    if (isExactMatch && this.isShuffled) {
      this.feedbackEl.classList.add('is-match');
      this.feedbackEl.textContent = 'Correct — exact original Mandarin word order restored.';
    } else if (isExactMatch) {
      this.feedbackEl.classList.add('is-match');
      this.feedbackEl.textContent = 'Matches original sentence order. Tap Shuffle to test recall.';
    } else {
      this.feedbackEl.classList.remove('is-match');
      this.feedbackEl.textContent = `Current arrangement: ${current.join(' ')}`;
    }
  }

  renderSubtitle(subtitle: Subtitle | null) {
    const isDifferent = subtitle?.id !== this.activeSubtitle?.id;
    this.activeSubtitle = subtitle;
    if (isDifferent) {
      this.isShuffled = false;
      this.clozeAnswered = null;
      this.clozeTargetIndex = 0;
      this.dictationDraft = '';
      this.dictationGrade = null;
      this.dictationShowAnswer = false;
    }

    this.syncSubModeVisibility();
    this.renderBuilder(subtitle);
    this.renderCloze(subtitle);
    this.renderDictate(subtitle);
    this.renderGrammar(subtitle);
  }

  private renderBuilder(subtitle: Subtitle | null) {
    if (!this.workspace) return;
    const scriptMode = getRendererScriptMode();

    if (!subtitle) {
      this.originalTokens = [];
      this.workspace.innerHTML = `
        <div class="w-full text-center text-xs text-[var(--text-muted)] py-4">
          Play the video or select any subtitle line to practice in Sentence Lab.
        </div>
      `;
      this.analysisEl?.classList.add('hidden');
      this.feedbackEl?.classList.add('hidden');
      return;
    }

    const tokens = getSubtitleTokens(subtitle).filter((t) => {
      return dictionaryEngine.getEntry(t).truthStatus !== 'NON_LEXICAL';
    });

    this.originalTokens = [...tokens];

    const structureMap = new Map<number, string>();
    const analysis: { subject?: string; verb?: string; object?: string; result?: string } = {};
    let foundSubject = false;
    let foundVerb = false;

    tokens.forEach((token, idx) => {
      const entry = dictionaryEngine.getEntry(token).entry;
      const isPronoun = ['我', '你', '他', '她', '它', '我们', '你们', '他们', '大家'].includes(token);
      const isVerb = entry?.meaning?.toLowerCase().includes('to ') || false;

      if (!foundSubject && (isPronoun || idx === 0)) {
        analysis.subject = token;
        structureMap.set(idx, 'SUBJ');
        foundSubject = true;
      } else if (foundSubject && !foundVerb && isVerb) {
        analysis.verb = token;
        structureMap.set(idx, 'VERB');
        foundVerb = true;
      } else if (foundVerb && idx === tokens.length - 1) {
        analysis.result = token;
        structureMap.set(idx, 'COMP');
      } else if (foundVerb) {
        analysis.object = token;
        structureMap.set(idx, 'OBJ');
      }
    });

    if (this.analysisEl) {
      const parts: string[] = [];
      if (analysis.subject) parts.push(`Subject: ${formatScriptText(analysis.subject, scriptMode)}`);
      if (analysis.verb) parts.push(`Verb: ${formatScriptText(analysis.verb, scriptMode)}`);
      if (analysis.object) parts.push(`Object: ${formatScriptText(analysis.object, scriptMode)}`);
      if (analysis.result) parts.push(`Complement: ${formatScriptText(analysis.result, scriptMode)}`);

      if (this.showStructure && parts.length > 0) {
        this.analysisEl.textContent = parts.join('  ·  ');
        this.analysisEl.classList.remove('hidden');
      } else {
        this.analysisEl.classList.add('hidden');
      }
    }

    this.workspace.innerHTML = tokens
      .map((token, idx) => {
        const entry = dictionaryEngine.getEntry(token).entry;
        const pinyin = entry?.pinyin || '';
        const primary = entry?.meaning ? entry.meaning.split(/[;|]/)[0].trim() : '';
        const isPhrase = token.length > 1;
        const structureLabel = this.showStructure ? structureMap.get(idx) : null;
        const title = [pinyin, primary].filter(Boolean).join(' — ');
        const displayToken = formatScriptText(token, scriptMode);

        return `
          <div class="lab-token ${isPhrase ? 'is-phrase' : ''}" data-token="${escapeHtml(token)}" title="${escapeHtml(title)}">
            ${pinyin ? `<span class="lab-pinyin">${escapeHtml(pinyin)}</span>` : ''}
            <span class="lab-text">${escapeHtml(displayToken)}</span>
            ${structureLabel ? `<span class="lab-structure-label">${structureLabel}</span>` : ''}
          </div>
        `;
      })
      .join('');

    this.feedbackEl?.classList.add('hidden');
  }

  private renderCloze(subtitle: Subtitle | null) {
    if (!this.clozeWrap) return;
    if (!subtitle || this.originalTokens.length === 0) {
      this.clozeWrap.innerHTML = `<p class="text-xs text-[var(--text-muted)] m-0">Select any line to start a Cloze recall drill.</p>`;
      return;
    }

    const scriptMode = getRendererScriptMode();
    const preferredIndices = this.originalTokens
      .map((t, i) => ({ t, i }))
      .filter(({ t }) => t.length >= 2);
    const chosenIdx =
      preferredIndices.length > 0
        ? preferredIndices[this.clozeTargetIndex % preferredIndices.length].i
        : this.clozeTargetIndex % this.originalTokens.length;

    const targetToken = this.originalTokens[chosenIdx];
    const targetEntry = dictionaryEngine.getEntry(targetToken).entry;
    const translation = getSentenceTranslation(subtitle);

    const distractorPool = [
      ...this.originalTokens.filter((t) => t !== targetToken && t.length >= 2),
      ...FALLBACK_DISTRACTORS.filter((t) => t !== targetToken)
    ];
    const uniqueDistractors: string[] = [];
    for (const d of distractorPool) {
      if (!uniqueDistractors.includes(d)) uniqueDistractors.push(d);
      if (uniqueDistractors.length === 3) break;
    }

    const choices = [targetToken, ...uniqueDistractors].sort((a, b) => {
      const ha = (a.charCodeAt(0) + subtitle.id + chosenIdx) % 31;
      const hb = (b.charCodeAt(0) + subtitle.id + chosenIdx) % 31;
      return ha - hb;
    });

    const promptHtml = this.originalTokens
      .map((t, i) => {
        if (i !== chosenIdx) {
          return `<span>${escapeHtml(formatScriptText(t, scriptMode))}</span>`;
        }
        if (this.clozeAnswered === targetToken) {
          return `<span class="px-2 py-0.5 rounded bg-[var(--status-success-soft)] text-[var(--status-success)] font-bold">${escapeHtml(formatScriptText(targetToken, scriptMode))}</span>`;
        }
        return `<span class="px-3 py-0.5 rounded border border-dashed border-[var(--accent-primary)] text-[var(--accent-primary)] font-mono text-sm">____</span>`;
      })
      .join(' ');

    const isCorrect = this.clozeAnswered === targetToken;
    const isWrong = this.clozeAnswered !== null && !isCorrect;

    this.clozeWrap.innerHTML = `
      <div class="flex flex-col gap-3">
        <div class="study-card-subtle">
          <div class="text-xs font-medium text-[var(--text-muted)] mb-2">Fill in the missing expression</div>
          <div class="font-[var(--font-cjk)] text-xl leading-relaxed text-[var(--text-primary)]">
            ${promptHtml}
          </div>
          <div class="text-xs text-[var(--text-secondary)] mt-2">${escapeHtml(translation.natural)}</div>
          ${
            targetEntry?.meaning
              ? `<div class="text-xs text-[var(--text-muted)] mt-1">Hint: ${escapeHtml(targetEntry.meaning.split(/[;|]/)[0].trim())}</div>`
              : ''
          }
        </div>

        <div class="grid grid-cols-2 gap-2">
          ${choices
            .map((c) => {
              const chosen = this.clozeAnswered === c;
              let btnStyle = '';
              if (chosen && c === targetToken) btnStyle = 'studio-btn-success';
              else if (chosen && c !== targetToken) btnStyle = 'studio-btn-danger';
              return `
                <button type="button" class="studio-btn min-h-[44px] font-[var(--font-cjk)] text-base ${btnStyle}" data-cloze-choice="${escapeHtml(c)}">
                  ${escapeHtml(formatScriptText(c, scriptMode))}
                </button>
              `;
            })
            .join('')}
        </div>

        ${
          isCorrect
            ? `<div class="lab-feedback is-match flex items-center justify-between gap-2">
                 <span>Correct — ${escapeHtml(formatScriptText(targetToken, scriptMode))} (${escapeHtml(targetEntry?.pinyin || '')})</span>
                 <button type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[30px]" data-cloze-next="true">Next Blank</button>
               </div>`
            : isWrong
            ? `<div class="lab-feedback">Not quite — listen to the line again and try another option.</div>`
            : ''
        }
      </div>
    `;
  }

  private renderDictate(subtitle: Subtitle | null, preserveFocus = false) {
    if (!this.dictateWrap) return;
    if (!subtitle || this.originalTokens.length === 0) {
      this.dictateWrap.innerHTML = `<p class="text-xs text-[var(--text-muted)] m-0">Select any subtitle line to practice listening dictation.</p>`;
      return;
    }

    const scriptMode = getRendererScriptMode();
    const translation = getSentenceTranslation(subtitle);
    const grade = this.dictationGrade;

    const statusBadge = grade
      ? grade.isComplete
        ? `<span class="text-xs font-semibold text-[var(--status-success)] tabular-nums">✓ Complete · 100%</span>`
        : grade.toneMismatchCount > 0 && grade.missingCount === 0
        ? `<span class="text-xs font-semibold text-[var(--status-warning)] tabular-nums">△ Check Tones · ${grade.accuracyPercent}%</span>`
        : `<span class="text-xs font-semibold text-[var(--accent-primary)] tabular-nums">${grade.accuracyPercent}% Matched</span>`
      : `<span class="text-xs text-[var(--text-muted)] tabular-nums">${this.originalTokens.length} words</span>`;

    const tokensHtml = grade
      ? `
        <div class="flex flex-wrap gap-1.5 mt-2">
          ${grade.tokenGrades
            .map((tg) => {
              const display = formatScriptText(tg.token, scriptMode);
              if (tg.status === 'exact') {
                return `
                  <div class="dictation-chip is-exact">
                    <span class="font-[var(--font-cjk)] text-sm font-semibold">✓ ${escapeHtml(display)}</span>
                    <span class="text-[10px] font-mono opacity-85">${escapeHtml(tg.targetPinyin || tg.note)}</span>
                  </div>
                `;
              }
              if (tg.status === 'tone-mismatch') {
                return `
                  <div class="dictation-chip is-tone">
                    <span class="font-[var(--font-cjk)] text-sm font-semibold">△ ${escapeHtml(display)}</span>
                    <span class="text-[10px] font-mono">${escapeHtml(tg.note)}</span>
                  </div>
                `;
              }
              return `
                <div class="dictation-chip is-missing">
                  <span class="font-mono text-xs">× ____</span>
                  <span class="text-[10px] opacity-80">${tg.token.length} ${tg.token.length === 1 ? 'char' : 'chars'}</span>
                </div>
              `;
            })
            .join('')}
        </div>
      `
      : '';

    this.dictateWrap.innerHTML = `
      <div class="flex flex-col gap-3">
        <div class="study-card-subtle flex flex-col gap-2.5">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-[var(--text-muted)]">Listen &amp; Type Dictation</span>
            ${statusBadge}
          </div>

          <div class="grid grid-cols-3 gap-2">
            <button id="btn-dictate-clip" type="button" class="studio-btn min-h-[40px] text-xs">
              Play Clip
            </button>
            <button id="btn-dictate-slow" type="button" class="studio-btn min-h-[40px] text-xs">
              Slow 0.7x
            </button>
            <button id="btn-dictate-toggle-meaning" type="button" class="studio-btn studio-btn-ghost min-h-[40px] text-xs">
              ${this.dictationShowMeaning ? 'Hide Cue' : 'Show Cue'}
            </button>
          </div>

          ${
            this.dictationShowMeaning
              ? `<div class="text-xs text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]">
                   Meaning cue: ${escapeHtml(translation.natural)}
                 </div>`
              : ''
          }
        </div>

        <div class="flex flex-col gap-2">
          <label for="dictation-input" class="text-xs text-[var(--text-muted)]">
            Type Hanzi or Pinyin (e.g. <span class="font-mono text-[var(--text-secondary)]">zao3 shang4</span> or <span class="font-mono text-[var(--text-secondary)]">zaoshang</span>)
          </label>
          <input
            id="dictation-input"
            type="text"
            class="transcript-search-input px-3"
            placeholder="Type what you hear..."
            value="${escapeHtml(this.dictationDraft)}"
            autocomplete="off"
            autocorrect="off"
            spellcheck="false"
          />
          <div class="grid grid-cols-4 gap-1.5">
            <button id="btn-dictate-check" type="button" class="studio-btn studio-btn-primary col-span-2 min-h-[42px]">
              Check
            </button>
            <button id="btn-dictate-hint" type="button" class="studio-btn min-h-[42px] text-xs">
              Hint
            </button>
            <button id="btn-dictate-clear" type="button" class="studio-btn studio-btn-ghost min-h-[42px] text-xs">
              Clear
            </button>
          </div>
        </div>

        ${
          grade
            ? `<div class="lab-feedback ${grade.isComplete ? 'is-match' : ''}">
                 <div class="flex items-center justify-between gap-2">
                   <span>${escapeHtml(grade.summary)}</span>
                   ${
                     grade.isComplete
                       ? `<button id="btn-dictate-next-line" type="button" class="studio-btn studio-btn-primary text-xs py-1 px-2.5 min-h-[32px] shrink-0">Next Line</button>`
                       : ''
                   }
                 </div>
                 ${tokensHtml}
               </div>`
            : ''
        }

        <div class="flex items-center justify-between gap-2 pt-1">
          <button id="btn-dictate-reveal" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[34px]">
            ${this.dictationShowAnswer ? 'Hide Target Line' : 'Reveal Target Line'}
          </button>
          <button id="btn-dictate-next-line" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[34px]">
            Skip / Next Line
          </button>
        </div>

        ${
          this.dictationShowAnswer
            ? `<div class="study-card-subtle">
                 <div class="font-[var(--font-cjk)] text-base font-semibold text-[var(--text-primary)]">
                   ${escapeHtml(formatScriptText(subtitle.text, scriptMode))}
                 </div>
                 <div class="text-xs text-[var(--accent-primary)] mt-1">
                   ${escapeHtml(
                     this.originalTokens
                       .map((t) => dictionaryEngine.getEntry(t).entry?.pinyin || '')
                       .filter(Boolean)
                       .join(' ')
                   )}
                 </div>
               </div>`
            : ''
        }
      </div>
    `;

    if (preserveFocus) {
      const input = document.getElementById('dictation-input') as HTMLInputElement | null;
      if (input) {
        input.focus();
        input.setSelectionRange(input.value.length, input.value.length);
      }
    }
  }

  private renderGrammar(subtitle: Subtitle | null) {
    if (!this.grammarWrap) return;
    if (!subtitle) {
      this.grammarWrap.innerHTML = `<p class="text-xs text-[var(--text-muted)] m-0">Select any line to analyze its Mandarin grammar structures.</p>`;
      return;
    }

    const scriptMode = getRendererScriptMode();
    const patterns = detectGrammarPatterns(subtitle.text);

    if (patterns.length === 0) {
      this.grammarWrap.innerHTML = `
        <div class="study-card-subtle">
          <div class="text-sm font-medium text-[var(--text-primary)]">Direct SVO Statement</div>
          <p class="text-xs text-[var(--text-secondary)] mt-1 mb-0 leading-relaxed">
            This line follows standard Subject–Verb–Object Mandarin word order without nested conjunctions or disposal particles. Switch to Builder and enable Structure to inspect each constituent.
          </p>
        </div>
      `;
      return;
    }

    this.grammarWrap.innerHTML = `
      <div class="flex flex-col gap-3">
        ${patterns
          .map(
            (p) => `
            <div class="study-card-subtle">
              <div class="flex items-baseline justify-between gap-2">
                <span class="font-[var(--font-cjk)] text-base font-semibold text-[var(--accent-primary)]">${escapeHtml(formatScriptText(p.pattern, scriptMode))}</span>
                <span class="text-xs font-mono text-[var(--text-muted)]">${escapeHtml(p.level)}</span>
              </div>
              <div class="font-[var(--font-cjk)] text-sm text-[var(--text-primary)] mt-1.5 px-2.5 py-1.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-subtle)]">
                ${escapeHtml(formatScriptText(p.matchedText, scriptMode))}
              </div>
              <p class="text-xs text-[var(--text-secondary)] mt-2 mb-0 leading-relaxed">${escapeHtml(p.explanation)}</p>
            </div>
          `
          )
          .join('')}
      </div>
    `;
  }
}
