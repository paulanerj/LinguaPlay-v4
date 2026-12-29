/**
 * PURPOSE: Word Study, Character Writing Lab & Acoustic Pitch-Tracking Shadowing Controller (Tab 2 — Phases 4, 9, 12 & 13).
 * WHY THIS EXISTS: Renders deep dictionary breakdown, Mandarin 5-level Tone Contour SVG,
 *                  Radical/Component Decomposition + Tianzige Finger-Draw Writing Lab,
 *                  Grammar context, Phrase Explorer, and live YIN F0 Pitch-Tracking Shadowing Diagnostics.
 */

import { AppState, stateManager } from '../state.ts';
import { seekActiveExternalAdapter } from '../engineLoop.ts';
import { dictionaryEngine, LexiconSearchHit } from '../dictionaryEngine.ts';
import { getRendererScriptMode, renderSubtitleRow } from '../subtitleRenderer.ts';
import { getHeatLabel } from '../frequencyHeatmap.ts';
import { getSentenceTranslation } from './translationService.ts';
import {
  detectGrammarPatterns,
  detectToneSandhi,
  formatScriptText
} from '../engine/linguisticAnalyzer.ts';
import { renderToneContourSVG } from '../engine/toneContour.ts';
import {
  analyzeCharacter,
  extractChineseCharacters,
  findWordsSharingCharacter,
  getComponentDetails
} from '../engine/characterBreakdown.ts';
import { formatDictEntry } from '../engine/dictionaryFormatter.ts';
import { prefetchHanziStrokes } from '../engine/hanziStrokeLoader.ts';
import {
  detectPitchHz,
  evaluatePitchSamples,
  PitchDiagnosticReport,
  PitchSample
} from '../engine/pitchTracker.ts';
import { WritingLabUpdate, WritingLabWidget } from './writingLabWidget.ts';
import { WORD_STATUS_LIST, WordStatus, wordStatusStore } from '../engine/wordStatusStore.ts';
import { wordNotesStore } from '../engine/wordNotesStore.ts';
import { mediaCardStore } from '../engine/mediaCardStore.ts';
import type { HanziLookupPadView } from './hanziLookupPadView.ts';
import { escapeHtml, HANZI_RE } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export interface WordStudyActions {
  onSpeakText: (text: string) => void;
  onReplayInterval: (start: number, end: number) => void;
  onReplayActive: () => void;
  onToggleSave: (token: string) => void;
  onSetWordStatus?: (token: string, status: WordStatus) => void;
  onSelectToken: (token: string) => void;
  onJumpToSubtitle: (subtitleId: number | string) => void;
  onReviewAccept: () => void;
  onReviewDecline: () => void;
  onReviewGotIt: (token: string) => void;
  onReviewStillLearning: (token: string) => void;
  onReviewSkip: () => void;
}

export type WordStudySubTab = 'context' | 'write' | 'shadow' | 'phrases';

export class WordStudyController {
  private focusPanel: HTMLElement | null;
  private explorerEl: HTMLElement | null;
  private explorerContent: HTMLElement | null;
  private dictSearchInput: HTMLInputElement | null;
  private dictSearchClearBtn: HTMLElement | null;
  private dictSearchResultsEl: HTMLElement | null;
  private actions: WordStudyActions;

  // Phase 32 & 38: Off-Thread 120K Global Dictionary Search & Compound Finder state
  private dictSearchTimer: ReturnType<typeof setTimeout> | null = null;
  private dictSearchSeq = 0;
  private dictSearchHits: LexiconSearchHit[] = [];
  private compoundSearchSeq = 0;

  // Phase 20: Tabbed Word Study Studio (zero endless scrolling on mobile)
  private activeSubTab: WordStudySubTab = 'context';
  private lastState: AppState | null = null;

  // Phase 12, 23 & 25: Character Writing Lab & Interactive Component Explorer
  private writingLab = new WritingLabWidget();
  private selectedChar = '';
  private inspectedComponent: string | null = null;
  private showExtraMeanings = false;
  private lastRenderedToken: string | null = null;

  // Phase 9 & 13: Acoustic Shadowing & F0 Pitch Tracking
  private mediaRecorder: MediaRecorder | null = null;
  private audioChunks: Blob[] = [];
  private myAudioUrl: string | null = null;
  private isRecording = false;
  private recordStartedAt = 0;
  private lastRecordingDurationSec: number | null = null;
  private activeClipDurationSec: number | null = null;
  private currentTargetPinyin = '';
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  private waveformRaf: number | null = null;
  private pitchSamples: PitchSample[] = [];
  private lastPitchReport: PitchDiagnosticReport | null = null;
  private abCompareTimer: ReturnType<typeof setTimeout> | null = null;

  private exampleTranslationMode: 'natural' | 'literal' = 'natural';
  private hanziLookupPad: HanziLookupPadView | null = null;
  private hanziLookupPadPromise: Promise<HanziLookupPadView> | null = null;

  constructor(actions: WordStudyActions) {
    this.actions = {
      ...actions,
      onReplayInterval: (start, end) => {
        actions.onReplayInterval(start, end);
        seekActiveExternalAdapter(start, { end, play: true });
      },
      onReplayActive: () => {
        actions.onReplayActive();
        const state = stateManager.peekState();
        const active = state.subtitles.find((s) => s.id === state.activeSubtitleId);
        if (active) {
          seekActiveExternalAdapter(active.start, { end: active.end, play: true });
        }
      },
      onJumpToSubtitle: (subtitleId) => {
        actions.onJumpToSubtitle(subtitleId);
        const state = stateManager.peekState();
        const target = state.subtitles.find((s) => String(s.id) === String(subtitleId));
        if (target) {
          seekActiveExternalAdapter(target.start);
        }
      }
    };
    this.focusPanel = document.getElementById('focus-panel');
    this.explorerEl = document.getElementById('phrase-explorer');
    this.explorerContent = document.getElementById('phrase-explorer-content');
    this.dictSearchInput = document.getElementById('input-word-dict-search') as HTMLInputElement | null;
    this.dictSearchClearBtn = document.getElementById('btn-word-dict-search-clear');
    this.dictSearchResultsEl = document.getElementById('word-dict-search-results');

    document.getElementById('btn-close-explorer')?.addEventListener('click', () => {
      this.explorerEl?.classList.add('hidden');
    });

    // Phase 49 + 60: Lazy-loaded Handwriting Canvas & Radical Lookup Pad (single trigger listener)
    const hanziPadTrigger = document.getElementById('btn-toggle-hanzi-pad');
    hanziPadTrigger?.addEventListener('click', () => {
      if (this.hanziLookupPad) {
        this.hanziLookupPad.toggle();
        return;
      }
      if (!this.hanziLookupPadPromise) {
        this.hanziLookupPadPromise = import('./hanziLookupPadView.ts').then(
          ({ HanziLookupPadView: PadView }) => {
            const instance = new PadView(
              document.getElementById('hanzi-lookup-pad-host'),
              hanziPadTrigger,
              {
                onLookupCharacter: (ch) => {
                  void dictionaryEngine.ensureEntry(ch).then(() => {
                    this.actions.onSelectToken(ch);
                    this.clearGlobalDictSearch();
                  });
                },
                onAppendToSearch: (ch) => {
                  if (!this.dictSearchInput) return;
                  this.dictSearchInput.value = `${this.dictSearchInput.value}${ch}`;
                  this.dictSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
                  this.dictSearchInput.focus();
                }
              },
              { bindTriggerClick: false }
            );
            this.hanziLookupPad = instance;
            return instance;
          }
        );
      }
      void this.hanziLookupPadPromise.then((pad) => pad.toggle());
    });

    this.bindGlobalDictionarySearch();
    this.bindDelegatedEvents();
  }

  public focusSearch() {
    if (!this.dictSearchInput) return;
    this.dictSearchInput.focus();
    this.dictSearchInput.select();
  }

  private clearGlobalDictSearch() {
    if (this.dictSearchTimer) {
      clearTimeout(this.dictSearchTimer);
      this.dictSearchTimer = null;
    }
    this.dictSearchSeq += 1;
    this.dictSearchHits = [];
    if (this.dictSearchInput) this.dictSearchInput.value = '';
    this.dictSearchClearBtn?.classList.add('hidden');
    if (this.dictSearchResultsEl) {
      this.dictSearchResultsEl.innerHTML = '';
      this.dictSearchResultsEl.classList.add('hidden');
    }
  }

  private bindGlobalDictionarySearch() {
    this.dictSearchInput?.addEventListener('input', () => {
      const q = (this.dictSearchInput?.value || '').trim();
      this.dictSearchClearBtn?.classList.toggle('hidden', q.length === 0);

      if (this.dictSearchTimer) {
        clearTimeout(this.dictSearchTimer);
      }

      if (!q) {
        this.dictSearchSeq += 1;
        this.dictSearchHits = [];
        if (this.dictSearchResultsEl) {
          this.dictSearchResultsEl.innerHTML = '';
          this.dictSearchResultsEl.classList.add('hidden');
        }
        return;
      }

      const seq = ++this.dictSearchSeq;
      this.dictSearchTimer = setTimeout(async () => {
        const hits = await dictionaryEngine.searchEntries(q, 16);
        if (seq !== this.dictSearchSeq) return;
        this.dictSearchHits = hits;
        this.renderGlobalDictSearchResults(q, hits);
      }, 130);
    });

    this.dictSearchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        this.clearGlobalDictSearch();
        this.dictSearchInput?.blur();
      } else if (e.key === 'Enter' && this.dictSearchHits.length > 0) {
        e.preventDefault();
        const top = this.dictSearchHits[0];
        if (top) {
          soundEffects.play('tap', true);
          this.actions.onSelectToken(top.token);
          this.clearGlobalDictSearch();
          this.dictSearchInput?.blur();
        }
      }
    });

    this.dictSearchClearBtn?.addEventListener('click', () => {
      soundEffects.play('tap', true);
      this.clearGlobalDictSearch();
      this.dictSearchInput?.focus();
    });

    this.dictSearchResultsEl?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const speakBtn = target.closest<HTMLElement>('[data-dict-speak]');
      if (speakBtn?.dataset.dictSpeak) {
        e.stopPropagation();
        this.actions.onSpeakText(speakBtn.dataset.dictSpeak);
        return;
      }

      const hitBtn = target.closest<HTMLElement>('[data-dict-hit]');
      if (hitBtn?.dataset.dictHit) {
        soundEffects.play('tap', true);
        this.actions.onSelectToken(hitBtn.dataset.dictHit);
        this.clearGlobalDictSearch();
      }
    });
  }

  private renderGlobalDictSearchResults(query: string, hits: LexiconSearchHit[]) {
    if (!this.dictSearchResultsEl) return;
    if (hits.length === 0) {
      this.dictSearchResultsEl.innerHTML = `
        <div class="px-3 py-3 text-xs text-[var(--text-muted)] text-center">
          No dictionary entries found for &ldquo;${escapeHtml(query)}&rdquo;.
        </div>
      `;
      this.dictSearchResultsEl.classList.remove('hidden');
      return;
    }

    const scriptMode = getRendererScriptMode();
    const rowsHtml = hits
      .map((hit) => {
        const displayHanzi = formatScriptText(hit.token, scriptMode);
        const formatted = formatDictEntry(hit.entry, hit.token);
        const sandhi = detectToneSandhi(hit.token, formatted.displayPinyin);
        const statusVal = wordStatusStore.getStatus(hit.token);
        const statusMeta = WORD_STATUS_LIST[statusVal];
        const metaParts: string[] = [];
        if (hit.entry.hsk && hit.entry.hsk <= 6) {
          metaParts.push(`HSK ${hit.entry.hsk}`);
        }
        if (statusMeta && statusMeta.status > 0) {
          metaParts.push(statusMeta.label);
        }

        return `
          <div class="dict-search-hit" role="option" tabindex="0" data-dict-hit="${escapeHtml(hit.token)}">
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2 flex-wrap">
                <span class="font-[var(--font-cjk)] text-base font-bold text-[var(--text-primary)]">${escapeHtml(displayHanzi)}</span>
                <span class="text-xs font-medium text-[var(--accent-primary)]">${escapeHtml(formatted.displayPinyin)}</span>
                ${
                  sandhi
                    ? `<span class="text-[11px] font-mono text-[var(--text-muted)]">→ ${escapeHtml(sandhi.spokenPinyin)}</span>`
                    : ''
                }
                ${
                  metaParts.length > 0
                    ? `<span class="text-[11px] text-[var(--text-muted)]">${escapeHtml(metaParts.join(' · '))}</span>`
                    : ''
                }
              </div>
              <div class="text-xs text-[var(--text-secondary)] truncate mt-0.5">${escapeHtml(formatted.primarySummary)}</div>
            </div>
            <button
              type="button"
              class="studio-icon-btn w-[34px] h-[34px] shrink-0"
              data-dict-speak="${escapeHtml(hit.token)}"
              aria-label="Pronounce ${escapeHtml(displayHanzi)}"
              title="Pronounce"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            </button>
          </div>
        `;
      })
      .join('');

    this.dictSearchResultsEl.innerHTML = `
      <div class="px-3 py-1.5 text-[11px] text-[var(--text-muted)] border-b border-[var(--border-subtle)] flex items-center justify-between">
        <span>${hits.length} ${hits.length === 1 ? 'entry' : 'entries'} · Tap to inspect</span>
        <span class="font-mono">Enter ↵</span>
      </div>
      ${rowsHtml}
    `;
    this.dictSearchResultsEl.classList.remove('hidden');
  }

  private bindDelegatedEvents() {
    this.focusPanel?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const saveBtn = target.closest<HTMLElement>('#btn-save-word');
      if (saveBtn?.dataset.token) {
        this.actions.onToggleSave(saveBtn.dataset.token);
        return;
      }

      const statusBtn = target.closest<HTMLElement>('[data-word-status-token]');
      if (statusBtn?.dataset.wordStatusToken && statusBtn.dataset.wordStatusValue !== undefined) {
        const nextStatus = Number(statusBtn.dataset.wordStatusValue) as WordStatus;
        this.actions.onSetWordStatus?.(statusBtn.dataset.wordStatusToken, nextStatus);
        return;
      }

      const speakBtn = target.closest<HTMLElement>('[data-study-speak]');
      if (speakBtn?.dataset.studySpeak) {
        this.actions.onSpeakText(speakBtn.dataset.studySpeak);
        return;
      }

      const replayBtn = target.closest<HTMLElement>('[data-study-replay-start]');
      if (replayBtn) {
        const start = parseFloat(replayBtn.dataset.studyReplayStart || '0');
        const end = parseFloat(replayBtn.dataset.studyReplayEnd || '0');
        this.actions.onReplayInterval(start, end > start ? end : start + 3);
        return;
      }

      // Phase 24: Expandable extra dictionary meanings
      if (target.closest('#btn-toggle-extra-meanings')) {
        this.showExtraMeanings = !this.showExtraMeanings;
        soundEffects.play('tap', true);
        if (this.lastState) this.render(this.lastState);
        return;
      }

      // Phase 12, 23 & 25: Writing Lab & Interactive Component Explorer Controls
      const charTab = target.closest<HTMLElement>('[data-writing-char]');
      if (charTab?.dataset.writingChar) {
        this.inspectedComponent = null;
        soundEffects.play('tab', true);
        this.selectWritingCharacter(charTab.dataset.writingChar);
        return;
      }
      const inspectComp = target.closest<HTMLElement>('[data-inspect-component]');
      if (inspectComp?.dataset.inspectComponent) {
        const glyph = inspectComp.dataset.inspectComponent;
        this.inspectedComponent = this.inspectedComponent === glyph ? null : glyph;
        soundEffects.play('tap', true);
        this.refreshCharacterExplorerUI();
        return;
      }
      if (target.closest('[data-component-back]')) {
        this.inspectedComponent = null;
        soundEffects.play('tap', true);
        this.refreshCharacterExplorerUI();
        return;
      }
      const traceCompBtn = target.closest<HTMLElement>('[data-trace-component]');
      if (traceCompBtn?.dataset.traceComponent) {
        const glyph = traceCompBtn.dataset.traceComponent;
        soundEffects.play('step', true);
        const canvas = document.getElementById('writing-lab-canvas') as HTMLCanvasElement | null;
        if (canvas) {
          this.mountWritingCanvas(canvas, glyph);
        }
        return;
      }
      if (target.closest('#btn-writing-animate')) {
        soundEffects.play('step', true);
        this.writingLab.playStrokeAnimation();
        return;
      }
      if (target.closest('#btn-writing-quiz')) {
        const btn = target.closest<HTMLElement>('#btn-writing-quiz');
        const isQuiz = this.writingLab.toggleQuizMode();
        soundEffects.play(isQuiz ? 'toggleOn' : 'toggleOff', true);
        if (btn) {
          btn.setAttribute('aria-pressed', String(isQuiz));
          btn.classList.toggle('is-active', isQuiz);
          btn.textContent = isQuiz ? 'Quiz' : 'Free';
        }
        return;
      }
      if (target.closest('#btn-writing-radical')) {
        const btn = target.closest<HTMLElement>('#btn-writing-radical');
        const on = this.writingLab.toggleRadicalHighlight();
        soundEffects.play(on ? 'toggleOn' : 'toggleOff', true);
        if (btn) {
          btn.setAttribute('aria-pressed', String(on));
          btn.classList.toggle('is-active', on);
        }
        return;
      }
      if (target.closest('#btn-writing-hint')) {
        this.writingLab.showHint();
        return;
      }
      if (target.closest('#btn-writing-guide')) {
        const btn = target.closest<HTMLElement>('#btn-writing-guide');
        const visible = this.writingLab.toggleGuide();
        soundEffects.play(visible ? 'toggleOn' : 'toggleOff', true);
        if (btn) {
          btn.setAttribute('aria-pressed', String(visible));
          btn.classList.toggle('is-active', visible);
        }
        return;
      }
      if (target.closest('#btn-writing-undo')) {
        soundEffects.play('tap', true);
        this.writingLab.undo();
        return;
      }
      if (target.closest('#btn-writing-clear')) {
        soundEffects.play('tap', true);
        this.writingLab.clear();
        return;
      }

      const transToggle = target.closest<HTMLElement>('#btn-study-trans-toggle');
      if (transToggle) {
        this.exampleTranslationMode = this.exampleTranslationMode === 'natural' ? 'literal' : 'natural';
        const display = document.getElementById('study-translation-display');
        if (display) {
          transToggle.textContent = this.exampleTranslationMode === 'natural' ? 'Natural' : 'Literal';
          display.textContent =
            this.exampleTranslationMode === 'natural'
              ? display.dataset.natural || ''
              : display.dataset.literal || '';
          display.classList.toggle('font-mono', this.exampleTranslationMode === 'literal');
        }
        return;
      }

      if (target.closest('#btn-play-source')) {
        this.actions.onReplayActive();
        return;
      }
      if (target.closest('#btn-record-audio')) {
        void this.toggleRecording();
        return;
      }
      if (target.closest('#btn-play-mine')) {
        this.playMyAudio();
        return;
      }
      if (target.closest('#btn-compare-ab')) {
        this.playABComparison();
        return;
      }

      const subTabBtn = target.closest<HTMLElement>('[data-word-subtab]');
      if (subTabBtn?.dataset.wordSubtab) {
        const nextTab = subTabBtn.dataset.wordSubtab as WordStudySubTab;
        if (nextTab !== this.activeSubTab) {
          this.activeSubTab = nextTab;
          if (this.lastState) this.render(this.lastState);
        }
        return;
      }

      const exploreBtn = target.closest<HTMLElement>('[data-open-explorer]');
      if (exploreBtn?.dataset.openExplorer) {
        this.activeSubTab = 'phrases';
        if (this.lastState) this.render(this.lastState);
        return;
      }

      const inlineExplorerSpeak = target.closest<HTMLElement>('[data-explorer-speak]');
      if (inlineExplorerSpeak?.dataset.explorerSpeak) {
        this.actions.onSpeakText(inlineExplorerSpeak.dataset.explorerSpeak);
        return;
      }

      const inlineExplorerWord = target.closest<HTMLElement>('[data-explorer-word]');
      if (inlineExplorerWord?.dataset.explorerWord) {
        const nextWord = inlineExplorerWord.dataset.explorerWord;
        void dictionaryEngine.ensureEntry(nextWord).then(() => {
          this.actions.onSelectToken(nextWord);
        });
        return;
      }

      if (target.closest('[data-review-accept]')) {
        this.actions.onReviewAccept();
        return;
      }
      if (target.closest('[data-review-decline]')) {
        this.actions.onReviewDecline();
        return;
      }
      const goSub = target.closest<HTMLElement>('[data-review-jump]');
      if (goSub?.dataset.reviewJump) {
        this.actions.onJumpToSubtitle(goSub.dataset.reviewJump);
        return;
      }
      const gotIt = target.closest<HTMLElement>('[data-review-got-it]');
      if (gotIt) {
        this.actions.onReviewGotIt(gotIt.dataset.reviewGotIt || '');
        return;
      }
      const stillLearning = target.closest<HTMLElement>('[data-review-still-learning]');
      if (stillLearning) {
        this.actions.onReviewStillLearning(stillLearning.dataset.reviewStillLearning || '');
        return;
      }
      if (target.closest('[data-review-skip]')) {
        this.actions.onReviewSkip();
      }
    });

    this.focusPanel?.addEventListener('input', (e) => {
      const target = e.target as HTMLElement;
      if (target.id === 'input-word-study-note') {
        const textarea = target as HTMLTextAreaElement;
        const noteToken = textarea.dataset.noteToken || '';
        if (!noteToken) return;
        const value = textarea.value;
        wordNotesStore.setNote(noteToken, value);
        mediaCardStore.updateNote(noteToken, value);
        const hintEl = document.getElementById('word-note-saved-hint');
        if (hintEl) {
          hintEl.textContent = value.trim().length > 0 ? 'Saved' : 'Cleared';
        }
      }
    });

    this.explorerContent?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const speakBtn = target.closest<HTMLElement>('[data-explorer-speak]');
      if (speakBtn?.dataset.explorerSpeak) {
        this.actions.onSpeakText(speakBtn.dataset.explorerSpeak);
        return;
      }
      const relatedBtn = target.closest<HTMLElement>('[data-explorer-word]');
      if (relatedBtn?.dataset.explorerWord) {
        const nextWord = relatedBtn.dataset.explorerWord;
        void dictionaryEngine.ensureEntry(nextWord).then(() => {
          this.renderPhraseExplorer(nextWord);
          this.actions.onSelectToken(nextWord);
        });
      }
    });
  }

  private selectWritingCharacter(char: string) {
    this.selectedChar = char;
    this.inspectedComponent = null;
    this.focusPanel?.querySelectorAll<HTMLElement>('[data-writing-char]').forEach((btn) => {
      const active = btn.dataset.writingChar === char;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    this.refreshCharacterExplorerUI();

    const canvas = document.getElementById('writing-lab-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.mountWritingCanvas(canvas, char);
    }
  }

  private refreshCharacterExplorerUI() {
    if (!this.selectedChar) return;
    const analysis = analyzeCharacter(this.selectedChar);
    const infoWrap = document.getElementById('writing-char-info');
    if (infoWrap) {
      infoWrap.innerHTML = this.renderCharacterMetaHtml(analysis);
    }
    const relatedWrap = document.getElementById('writing-related-words');
    if (relatedWrap && this.lastState) {
      const targetGlyph = this.inspectedComponent || this.selectedChar;
      relatedWrap.innerHTML = this.renderSharedCharacterWordsHtml(
        targetGlyph,
        this.lastState.selectedToken || '',
        getRendererScriptMode()
      );
    }
  }

  private mountWritingCanvas(canvas: HTMLCanvasElement, char: string) {
    const counterEl = document.getElementById('writing-stroke-count');
    const feedbackEl = document.getElementById('writing-grade-feedback');
    const animateBtn = document.getElementById('btn-writing-animate');
    const hintBtn = document.getElementById('btn-writing-hint');
    const radicalBtn = document.getElementById('btn-writing-radical');

    const handleUpdate = (u: WritingLabUpdate) => {
      if (counterEl) {
        if (u.total > 0) {
          counterEl.textContent = `${u.drawn} / ${u.total} strokes`;
        } else if (u.status === 'loading') {
          counterEl.textContent = 'Loading…';
        } else {
          counterEl.textContent = u.drawn > 0 ? `${u.drawn} drawn` : 'Free Trace';
        }
      }
      if (feedbackEl) {
        feedbackEl.textContent = u.feedback;
        feedbackEl.classList.remove('is-success', 'is-mistake');
        if (u.status === 'complete' || u.status === 'correct') {
          feedbackEl.classList.add('is-success');
        } else if (u.status === 'mistake') {
          feedbackEl.classList.add('is-mistake');
        }
      }
      if (animateBtn) {
        animateBtn.classList.toggle('hidden', !u.hasVectorData && u.status !== 'loading');
      }
      if (hintBtn) {
        hintBtn.classList.toggle('hidden', !u.quizMode || !u.hasVectorData);
      }
      if (radicalBtn) {
        radicalBtn.classList.toggle('hidden', !u.hasRadicalStrokes);
      }
    };

    this.writingLab.mount(canvas, char, handleUpdate);
  }

  private renderCharacterMetaHtml(analysis: ReturnType<typeof analyzeCharacter>): string {
    const compDetail = this.inspectedComponent
      ? getComponentDetails(this.inspectedComponent)
      : null;

    const componentChips = analysis.components
      .map((c) => {
        const isActive = this.inspectedComponent === c.glyph;
        const roleTag = c.role === 'radical' ? 'Radical' : c.role === 'phonetic' ? 'Sound' : c.role === 'semantic' ? 'Meaning' : '';
        return `
          <button
            type="button"
            class="component-chip-btn ${isActive ? 'is-active' : ''}"
            data-inspect-component="${escapeHtml(c.glyph)}"
            aria-pressed="${isActive}"
            title="Inspect component ${escapeHtml(c.glyph)}"
          >
            <strong class="font-[var(--font-cjk)] text-sm text-[var(--text-primary)]">${escapeHtml(c.glyph)}</strong>
            <span class="text-[11px] text-[var(--text-muted)]">${escapeHtml(c.meaning)}</span>
            ${roleTag ? `<span class="text-[10px] font-mono text-[var(--accent-primary)]">${roleTag}</span>` : ''}
          </button>
        `;
      })
      .join('');

    const drillDownHtml = compDetail
      ? `
        <div class="component-drilldown mt-2.5">
          <div class="flex items-center justify-between gap-2">
            <div class="flex items-baseline gap-2 min-w-0">
              <span class="font-[var(--font-cjk)] text-lg font-bold text-[var(--accent-primary)]">${escapeHtml(compDetail.glyph)}</span>
              ${compDetail.pinyin ? `<span class="text-xs font-mono text-[var(--text-secondary)]">${escapeHtml(compDetail.pinyin)}</span>` : ''}
              <span class="text-xs font-medium text-[var(--text-primary)] truncate">${escapeHtml(compDetail.meaning)}</span>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${
                compDetail.isTraceableHanzi && compDetail.glyph !== analysis.char
                  ? `<button type="button" class="studio-btn studio-btn-primary text-[11px] py-1 px-2 min-h-[30px]" data-trace-component="${escapeHtml(compDetail.glyph)}">Trace ${escapeHtml(compDetail.glyph)}</button>`
                  : ''
              }
              <button type="button" class="studio-btn studio-btn-ghost text-[11px] py-1 px-2 min-h-[30px]" data-component-back="true">← ${escapeHtml(analysis.char)}</button>
            </div>
          </div>
          <p class="text-xs text-[var(--text-secondary)] mt-1.5 mb-0 leading-relaxed">${escapeHtml(compDetail.mnemonic)}</p>
        </div>
      `
      : '';

    return `
      <div class="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-secondary)]">
        <button
          type="button"
          class="inline-flex items-baseline gap-1 bg-transparent border-0 p-0 cursor-pointer text-xs text-[var(--text-secondary)] hover:text-[var(--accent-primary)]"
          data-inspect-component="${escapeHtml(analysis.radical)}"
          title="Inspect radical ${escapeHtml(analysis.radical)}"
        >
          <span>Radical</span>
          <strong class="font-[var(--font-cjk)] text-sm text-[var(--accent-primary)] underline decoration-dotted underline-offset-2">${escapeHtml(analysis.radical)}</strong>
          <span>(${escapeHtml(analysis.radicalMeaning)})</span>
        </button>
        <span aria-hidden="true">·</span>
        <span>${escapeHtml(analysis.structure)}</span>
        ${analysis.strokesCount > 0 ? `<span aria-hidden="true">·</span><span class="font-mono tabular-nums">${analysis.strokesCount} strokes</span>` : ''}
      </div>
      <div class="flex flex-wrap gap-1.5 mt-2">
        ${componentChips}
      </div>
      ${drillDownHtml}
      <p class="text-xs text-[var(--text-muted)] mt-2 mb-0 leading-relaxed">${escapeHtml(analysis.etymology)}</p>
    `;
  }

  private renderSharedCharacterWordsHtml(
    targetGlyph: string,
    currentToken: string,
    scriptMode: 'simplified' | 'traditional'
  ): string {
    const lessonTokenSet = new Set<string>();
    const subtitles = this.lastState?.subtitles || [];
    for (const sub of subtitles) {
      const toks = sub.tokens && sub.tokens.length > 0 ? sub.tokens : [sub.text];
      for (const t of toks) {
        if (t && HANZI_RE.test(t)) lessonTokenSet.add(t);
      }
    }

    const loadedDictWords = dictionaryEngine
      .getLoadedEntries()
      .slice(0, 1800)
      .map(([w]) => w);

    const shared = findWordsSharingCharacter(
      targetGlyph,
      currentToken,
      Array.from(lessonTokenSet),
      (word) => {
        const hit = dictionaryEngine.getEntry(word).entry;
        if (!hit) return null;
        const f = formatDictEntry(hit, word);
        return { pinyin: f.displayPinyin, summary: f.primarySummary };
      },
      loadedDictWords
    );

    if (shared.length === 0) {
      return '';
    }

    return `
      <div class="mt-3.5 pt-3 border-t border-[var(--border-subtle)]">
        <div class="flex items-center justify-between gap-2 mb-2">
          <span class="text-xs font-medium text-[var(--text-muted)]">Words sharing <strong class="font-[var(--font-cjk)] text-[var(--accent-primary)]">${escapeHtml(targetGlyph)}</strong></span>
          <span class="text-[11px] text-[var(--text-muted)]">Tap to study</span>
        </div>
        <div class="grid grid-cols-2 gap-1.5">
          ${shared
            .map(
              (item) => `
              <button
                type="button"
                class="related-char-word-btn"
                data-explorer-word="${escapeHtml(item.word)}"
              >
                <div class="flex items-baseline justify-between gap-1.5 w-full">
                  <span class="font-[var(--font-cjk)] text-sm font-semibold text-[var(--text-primary)]">${escapeHtml(formatScriptText(item.word, scriptMode))}</span>
                  <span class="text-[10px] font-mono text-[var(--text-muted)] truncate">${escapeHtml(item.pinyin)}</span>
                </div>
                <div class="flex items-center justify-between gap-1.5 w-full mt-0.5">
                  <span class="text-[11px] text-[var(--text-secondary)] truncate">${escapeHtml(item.meaning)}</span>
                  ${item.fromLesson ? `<span class="text-[10px] font-medium text-[var(--accent-primary)] shrink-0">Lesson</span>` : ''}
                </div>
              </button>
            `
            )
            .join('')}
        </div>
      </div>
    `;
  }

  private stopWaveformLoop() {
    if (this.waveformRaf !== null) {
      cancelAnimationFrame(this.waveformRaf);
      this.waveformRaf = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
      this.analyser = null;
    }
  }

  private startWaveformAndPitchTracker(stream: MediaStream) {
    const canvas = document.getElementById('shadow-waveform') as HTMLCanvasElement | null;
    const liveHzEl = document.getElementById('live-pitch-hz');
    if (typeof AudioContext === 'undefined') return;

    try {
      this.audioCtx = new AudioContext();
      const source = this.audioCtx.createMediaStreamSource(stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 1024;
      source.connect(this.analyser);

      const floatBuf = new Float32Array(this.analyser.fftSize);
      const sampleRate = this.audioCtx.sampleRate;
      this.pitchSamples = [];

      const ctx2d = canvas?.getContext('2d') || null;
      let frameTick = 0;

      const draw = () => {
        if (!this.isRecording || !this.analyser) return;
        this.waveformRaf = requestAnimationFrame(draw);
        this.analyser.getFloatTimeDomainData(floatBuf);

        // Extract F0 pitch every 2nd animation frame (~30Hz pitch curve sampling)
        frameTick += 1;
        if (frameTick % 2 === 0) {
          const { hz, rms } = detectPitchHz(floatBuf, sampleRate);
          this.pitchSamples.push({
            timeMs: Date.now() - this.recordStartedAt,
            hz,
            rms
          });
          if (liveHzEl) {
            liveHzEl.textContent = hz ? `${Math.round(hz)} Hz` : 'Listening...';
          }
        }

        if (canvas && ctx2d) {
          const w = canvas.width;
          const h = canvas.height;
          ctx2d.clearRect(0, 0, w, h);

          ctx2d.lineWidth = 2;
          ctx2d.strokeStyle = '#38bdf8';
          ctx2d.beginPath();

          const step = Math.max(1, Math.floor(floatBuf.length / 128));
          const count = Math.floor(floatBuf.length / step);
          const sliceWidth = w / count;
          let x = 0;
          for (let i = 0; i < floatBuf.length; i += step) {
            const y = (0.5 + floatBuf[i] * 0.85) * h;
            if (i === 0) ctx2d.moveTo(x, y);
            else ctx2d.lineTo(x, y);
            x += sliceWidth;
          }
          ctx2d.stroke();
        }
      };

      draw();
    } catch {
      // Ignore unsupported AudioContext constraints
    }
  }

  async toggleRecording() {
    const btnRecord = document.getElementById('btn-record-audio');
    const status = document.getElementById('recording-status');
    const btnPlayMine = document.getElementById('btn-play-mine');
    const btnCompare = document.getElementById('btn-compare-ab');
    const pitchBox = document.getElementById('pitch-diagnostics-box');

    if (this.isRecording) {
      this.lastRecordingDurationSec = Math.max(0.2, (Date.now() - this.recordStartedAt) / 1000);
      this.mediaRecorder?.stop();
      this.isRecording = false;
      this.stopWaveformLoop();
      if (btnRecord) btnRecord.textContent = 'Record';
      if (status) status.textContent = this.buildPacingNote();

      // Phase 13: Evaluate real acoustic F0 pitch trajectory against target Mandarin tones
      this.lastPitchReport = evaluatePitchSamples(this.pitchSamples, this.currentTargetPinyin);
      if (pitchBox) {
        pitchBox.innerHTML = this.renderPitchDiagnosticHtml(this.lastPitchReport);
        pitchBox.classList.remove('hidden');
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.mediaRecorder = new MediaRecorder(stream);
      this.audioChunks = [];
      this.lastPitchReport = null;
      this.recordStartedAt = Date.now();

      this.mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) this.audioChunks.push(e.data);
      };

      this.mediaRecorder.onstop = () => {
        const mimeType = this.mediaRecorder?.mimeType || 'audio/webm';
        const blob = new Blob(this.audioChunks, { type: mimeType });
        if (this.myAudioUrl) URL.revokeObjectURL(this.myAudioUrl);
        this.myAudioUrl = URL.createObjectURL(blob);
        btnPlayMine?.classList.remove('hidden');
        btnCompare?.classList.remove('hidden');
        stream.getTracks().forEach((track) => track.stop());
      };

      this.mediaRecorder.onerror = () => {
        this.isRecording = false;
        this.stopWaveformLoop();
        stream.getTracks().forEach((track) => track.stop());
        if (btnRecord) btnRecord.textContent = 'Record';
        if (status) status.textContent = 'Recording stopped due to an audio capture error.';
      };

      this.mediaRecorder.start();
      this.isRecording = true;
      this.startWaveformAndPitchTracker(stream);
      if (btnRecord) btnRecord.textContent = 'Stop';
      if (status) status.textContent = 'Recording — speak the word clearly to track your Mandarin pitch curve.';
      btnPlayMine?.classList.add('hidden');
      btnCompare?.classList.add('hidden');
      pitchBox?.classList.add('hidden');
    } catch {
      if (status) status.textContent = 'Microphone access is unavailable in this browser.';
    }
  }

  private renderPitchDiagnosticHtml(report: PitchDiagnosticReport): string {
    if (report.voicedFrames < 4) {
      return `
        <div class="text-xs text-[var(--text-muted)]">${escapeHtml(report.feedback)}</div>
      `;
    }

    const scoreColor =
      report.toneScore >= 80
        ? 'text-[var(--status-success)]'
        : report.toneScore >= 60
        ? 'text-[var(--accent-primary)]'
        : 'text-[var(--status-danger)]';

    return `
      <div class="flex items-baseline justify-between gap-2 mb-1.5">
        <span class="text-xs font-medium text-[var(--text-secondary)]">Spoken vs. Target Pitch (Chao 1–5)</span>
        <span class="text-sm font-bold font-mono tabular-nums ${scoreColor}">${report.toneScore}% Tone Match</span>
      </div>
      ${report.svgOverlay}
      <div class="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-1">
        <span>Dashed = Target · Solid = Your Voice</span>
        <span class="font-mono tabular-nums">${report.voicedFrames} voiced frames</span>
      </div>
      <p class="text-xs text-[var(--text-secondary)] mt-2 mb-0 leading-relaxed">${escapeHtml(report.feedback)}</p>
    `;
  }

  private buildPacingNote(): string {
    if (this.lastRecordingDurationSec === null) return 'Recording saved.';
    const rec = this.lastRecordingDurationSec.toFixed(1);
    if (this.activeClipDurationSec && this.activeClipDurationSec > 0.3) {
      const ratio = this.lastRecordingDurationSec / this.activeClipDurationSec;
      const pace =
        ratio < 0.78
          ? 'slightly faster than native'
          : ratio > 1.28
          ? 'slower than native pace'
          : 'well-matched to native rhythm';
      return `Recorded ${rec}s vs ${this.activeClipDurationSec.toFixed(1)}s native (${pace}).`;
    }
    return `Recorded ${rec}s. Tap Play Mine or A/B Compare.`;
  }

  playMyAudio() {
    if (this.myAudioUrl) {
      const audio = new Audio(this.myAudioUrl);
      void audio.play();
    }
  }

  playABComparison() {
    if (this.abCompareTimer !== null) {
      clearTimeout(this.abCompareTimer);
      this.abCompareTimer = null;
    }
    this.actions.onReplayActive();
    const delayMs = Math.min(6000, Math.max(1200, Math.round((this.activeClipDurationSec || 2.2) * 1000) + 450));
    this.abCompareTimer = setTimeout(() => {
      this.abCompareTimer = null;
      this.playMyAudio();
    }, delayMs);
  }

  render(state: AppState) {
    this.lastState = state;
    if (!this.focusPanel) return;

    const token = state.selectedToken;
    const scriptMode = getRendererScriptMode();
    const reviewHtml = this.buildGuidedReviewHtml(state);

    if (!token) {
      this.activeClipDurationSec = null;
      this.currentTargetPinyin = '';
      this.lastRenderedToken = null;
      this.explorerEl?.classList.add('hidden');
      this.focusPanel.innerHTML = `
        ${reviewHtml}
        <div class="flex flex-col items-center justify-center text-center py-10 px-4">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">Select any word to study it in depth</p>
          <p class="text-xs text-[var(--text-muted)] mt-1.5 max-w-[30ch] leading-relaxed m-0">
            Tap any word in the video subtitles or transcript to inspect its tone contour, stroke-order writing lab, pitch shadowing, and usage phrases.
          </p>
        </div>
      `;
      return;
    }

    if (token !== this.lastRenderedToken) {
      this.lastRenderedToken = token;
      this.lastPitchReport = null;
      this.selectedChar = '';
      this.inspectedComponent = null;
      this.showExtraMeanings = false;
      this.explorerEl?.classList.add('hidden');
      if (this.abCompareTimer !== null) {
        clearTimeout(this.abCompareTimer);
        this.abCompareTimer = null;
      }
    }

    const lookup = dictionaryEngine.getEntry(token);
    const entry = lookup.entry;
    const formatted = formatDictEntry(entry, token);
    const isSaved = state.savedWords.has(token);
    const heatLabel = getHeatLabel(token, state.savedWords);
    const isSuggested = token === state.lastAttentionTarget;
    const displayToken = formatScriptText(token, scriptMode);
    const sandhi = entry ? detectToneSandhi(token, formatted.displayPinyin) : null;
    const contourPinyin = sandhi ? sandhi.spokenPinyin : formatted.displayPinyin || '';
    this.currentTargetPinyin = contourPinyin;
    const contourSvg = contourPinyin ? renderToneContourSVG(contourPinyin) : '';

    const chars = extractChineseCharacters(displayToken);
    if (chars.length > 0 && !chars.includes(this.selectedChar)) {
      this.selectedChar = chars[0];
    }
    if (chars.length > 0) {
      prefetchHanziStrokes(chars);
    }
    const activeCharAnalysis = this.selectedChar ? analyzeCharacter(this.selectedChar) : null;

    if (this.activeSubTab === 'write' && !activeCharAnalysis) {
      this.activeSubTab = 'context';
    }

    const metaItems: string[] = [];
    if (entry?.hsk) metaItems.push(`HSK ${entry.hsk}`);
    if (formatted.posLabel) metaItems.push(formatted.posLabel);
    if (formatted.frequencyTier) metaItems.push(formatted.frequencyTier);
    else if (heatLabel && heatLabel !== 'None' && heatLabel !== 'Rare') metaItems.push(heatLabel);

    const examples = state.subtitles.filter((s) => s.text.includes(token)).slice(0, 2);
    const firstExample = examples[0] || null;
    this.activeClipDurationSec = firstExample ? Math.max(0.5, firstExample.end - firstExample.start) : null;
    const trans = firstExample ? getSentenceTranslation(firstExample) : null;
    const patterns = firstExample ? detectGrammarPatterns(firstExample.text) : [];

    const cleanMeaning = formatted.primaryMeanings.join(' · ');

    const toneCardHtml = contourSvg
      ? `
        <div class="mb-3 p-2.5 rounded-[var(--radius-md)] bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
          <div class="flex items-center justify-between text-[11px] text-[var(--text-muted)] mb-1">
            <span>Tone Contour${sandhi ? ' (Spoken Sandhi)' : ''}</span>
            <span class="font-mono">${escapeHtml(contourPinyin)}</span>
          </div>
          <div class="flex justify-center">${contourSvg}</div>
          ${
            sandhi
              ? `<div class="text-xs text-[var(--text-secondary)] mt-1.5 pt-1.5 border-t border-[var(--border-subtle)]">${escapeHtml(sandhi.rule)}</div>`
              : ''
          }
        </div>
      `
      : '';

    const contextPaneHtml = `
      ${toneCardHtml}
      <div class="study-section">
        <h3 class="study-section-title">Context from this video</h3>
        ${
          firstExample && trans
            ? `
            <div class="flex flex-col gap-3">
              ${renderSubtitleRow(firstExample, state.savedWords, 'example-row')}
              <div class="study-card-subtle">
                <div class="flex items-center justify-between gap-2 mb-1.5">
                  <span class="text-xs font-medium text-[var(--text-muted)]">Translation</span>
                  <button id="btn-study-trans-toggle" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[34px]">
                    ${this.exampleTranslationMode === 'natural' ? 'Natural' : 'Literal'}
                  </button>
                </div>
                <div
                  id="study-translation-display"
                  class="text-sm text-[var(--text-primary)] leading-relaxed ${this.exampleTranslationMode === 'literal' ? 'font-mono text-xs' : ''}"
                  data-natural="${escapeHtml(trans.natural)}"
                  data-literal="${escapeHtml(trans.literal)}"
                >${escapeHtml(this.exampleTranslationMode === 'natural' ? trans.natural : trans.literal)}</div>
              </div>
              <div class="grid grid-cols-2 gap-2">
                <button type="button" class="studio-btn min-h-[44px]" data-study-speak="${escapeHtml(firstExample.text)}">
                  Speak Sentence
                </button>
                <button
                  type="button"
                  class="studio-btn min-h-[44px]"
                  data-study-replay-start="${firstExample.start}"
                  data-study-replay-end="${firstExample.end}"
                >
                  Replay Clip
                </button>
              </div>
            </div>
          `
            : `<p class="text-xs text-[var(--text-muted)] m-0">No context lines available in the current subtitle track.</p>`
        }
      </div>

      ${
        patterns.length > 0
          ? `
          <div class="study-section">
            <h3 class="study-section-title">Grammar in this line</h3>
            <div class="flex flex-col gap-2">
              ${patterns
                .map(
                  (p) => `
                  <div class="study-card-subtle">
                    <div class="flex items-baseline justify-between gap-2">
                      <span class="font-[var(--font-cjk)] text-sm font-semibold text-[var(--accent-primary)]">${escapeHtml(formatScriptText(p.pattern, scriptMode))}</span>
                      <span class="text-xs text-[var(--text-muted)]">${escapeHtml(p.level)}</span>
                    </div>
                    <p class="text-xs text-[var(--text-secondary)] mt-1 mb-0 leading-relaxed">${escapeHtml(p.explanation)}</p>
                  </div>
                `
                )
                .join('')}
            </div>
          </div>
        `
          : ''
      }

      ${(() => {
        const existingNote = wordNotesStore.getNote(token) || mediaCardStore.getCard(token)?.note || '';
        return `
          <div class="study-section">
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <label for="input-word-study-note" class="study-section-title m-0">Personal Note &amp; Mnemonic</label>
              <span id="word-note-saved-hint" class="text-[11px] text-[var(--text-muted)]">${existingNote ? 'Saved' : 'Auto-saved'}</span>
            </div>
            <textarea
              id="input-word-study-note"
              rows="2"
              class="deck-note-input w-full"
              data-note-token="${escapeHtml(token)}"
              placeholder="Add a memory hook, usage nuance, or personal reminder for ${escapeHtml(displayToken)}…"
            >${escapeHtml(existingNote)}</textarea>
          </div>
        `;
      })()}
    `;

    const writePaneHtml = activeCharAnalysis
      ? `
        <div class="study-section">
          <div class="flex items-center justify-between gap-2 mb-2.5">
            <h3 class="study-section-title m-0">Character &amp; Stroke Lab</h3>
            <span id="writing-stroke-count" class="text-xs font-mono tabular-nums text-[var(--text-muted)]">${activeCharAnalysis.strokesCount > 0 ? `0 / ${activeCharAnalysis.strokesCount} strokes` : 'Loading…'}</span>
          </div>

          ${
            chars.length > 1
              ? `<div class="flex items-center gap-1.5 mb-3">
                   ${chars
                     .map(
                       (ch) => `
                       <button
                         type="button"
                         class="writing-char-tab ${ch === this.selectedChar ? 'is-active' : ''}"
                         data-writing-char="${escapeHtml(ch)}"
                         aria-pressed="${ch === this.selectedChar}"
                       >${escapeHtml(ch)}</button>
                     `
                     )
                     .join('')}
                 </div>`
              : ''
          }

          <div id="writing-char-info" class="study-card-subtle mb-3">
            ${this.renderCharacterMetaHtml(activeCharAnalysis)}
          </div>

          <div class="flex flex-col items-center gap-2">
            <canvas
              id="writing-lab-canvas"
              class="writing-lab-canvas"
              width="216"
              height="216"
              aria-label="Practice writing ${escapeHtml(activeCharAnalysis.char)}"
            ></canvas>
            <div id="writing-grade-feedback" class="writing-feedback-line" aria-live="polite">
              Loading stroke order…
            </div>
            <div class="flex flex-wrap items-center justify-center gap-1.5 w-full mt-0.5">
              <button
                id="btn-writing-animate"
                type="button"
                class="studio-btn studio-btn-primary text-xs px-3 min-h-[40px]"
              >
                Stroke Order
              </button>
              <button
                id="btn-writing-quiz"
                type="button"
                class="studio-btn text-xs px-2.5 min-h-[40px] ${this.writingLab.isQuizMode() ? 'is-active' : ''}"
                aria-pressed="${this.writingLab.isQuizMode()}"
                title="Toggle stroke-by-stroke quiz grading vs free tracing"
              >
                ${this.writingLab.isQuizMode() ? 'Quiz' : 'Free'}
              </button>
              <button
                id="btn-writing-radical"
                type="button"
                class="studio-btn text-xs px-2.5 min-h-[40px] ${this.writingLab.isRadicalHighlighted() ? 'is-active' : ''}"
                aria-pressed="${this.writingLab.isRadicalHighlighted()}"
                title="Highlight radical strokes in blue"
              >
                Radical
              </button>
              <button
                id="btn-writing-hint"
                type="button"
                class="studio-btn text-xs px-2.5 min-h-[40px]"
                title="Flash the next expected stroke"
              >
                Hint
              </button>
              <button
                id="btn-writing-guide"
                type="button"
                class="studio-btn text-xs px-2.5 min-h-[40px] ${this.writingLab.isGuideVisible() ? 'is-active' : ''}"
                aria-pressed="${this.writingLab.isGuideVisible()}"
              >
                Guide
              </button>
              <button id="btn-writing-undo" type="button" class="studio-btn text-xs px-2.5 min-h-[40px]">
                Undo
              </button>
              <button id="btn-writing-clear" type="button" class="studio-btn studio-btn-ghost text-xs px-2.5 min-h-[40px]">
                Clear
              </button>
            </div>
          </div>

          <div id="writing-related-words">
            ${this.renderSharedCharacterWordsHtml(this.inspectedComponent || activeCharAnalysis.char, token, scriptMode)}
          </div>
        </div>
      `
      : `<div class="study-section"><p class="text-xs text-[var(--text-muted)] m-0">No Hanzi characters available to trace for this token.</p></div>`;

    const shadowPaneHtml = `
      ${toneCardHtml}
      <div class="study-section">
        <div class="flex items-center justify-between gap-2 mb-2">
          <h3 class="study-section-title m-0">Acoustic Pitch &amp; Shadowing Lab</h3>
          <span id="live-pitch-hz" class="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            ${this.activeClipDurationSec ? `Native ${this.activeClipDurationSec.toFixed(1)}s` : 'Ready'}
          </span>
        </div>
        <div class="relative mb-2.5">
          <canvas id="shadow-waveform" width="320" height="44" class="shadow-waveform-canvas"></canvas>
          ${
            !this.isRecording && !this.lastRecordingDurationSec
              ? `<span class="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-[var(--text-muted)]">Tap Record to capture &amp; compare your tone pitch</span>`
              : ''
          }
        </div>
        <div class="grid grid-cols-2 gap-2">
          <button id="btn-play-source" type="button" class="studio-btn min-h-[44px]">Listen Native</button>
          <button id="btn-record-audio" type="button" class="studio-btn studio-btn-danger min-h-[44px]">
            ${this.isRecording ? 'Stop' : 'Record'}
          </button>
          <button id="btn-play-mine" type="button" class="studio-btn studio-btn-success min-h-[44px] ${this.myAudioUrl ? '' : 'hidden'}">
            Play Mine
          </button>
          <button id="btn-compare-ab" type="button" class="studio-btn studio-btn-primary min-h-[44px] ${this.myAudioUrl ? '' : 'hidden'}">
            A/B Compare
          </button>
        </div>
        <div id="recording-status" class="text-xs text-[var(--text-muted)] mt-2">${this.lastRecordingDurationSec ? escapeHtml(this.buildPacingNote()) : ''}</div>
        <div id="pitch-diagnostics-box" class="study-card-subtle mt-3 ${this.lastPitchReport ? '' : 'hidden'}">
          ${this.lastPitchReport ? this.renderPitchDiagnosticHtml(this.lastPitchReport) : ''}
        </div>
      </div>
    `;

    const phrasesPaneHtml = `
      <div class="study-section">
        ${this.buildPhraseExplorerInnerHtml(token, scriptMode)}
      </div>
    `;

    const activePaneHtml =
      this.activeSubTab === 'write'
        ? writePaneHtml
        : this.activeSubTab === 'shadow'
        ? shadowPaneHtml
        : this.activeSubTab === 'phrases'
        ? phrasesPaneHtml
        : contextPaneHtml;

    this.focusPanel.innerHTML = `
      ${reviewHtml}
      <div class="study-section pb-3 mb-3">
        ${isSuggested ? '<div class="text-xs font-medium text-[var(--accent-primary)] mb-1">Recommended focus</div>' : ''}
        <div class="flex items-center justify-between gap-3">
          <div class="flex items-baseline gap-2 flex-wrap min-w-0">
            <h2 class="study-word-headline m-0 text-[1.75rem]">${escapeHtml(displayToken)}</h2>
            ${formatted.displayPinyin ? `<div class="study-word-pinyin mt-0">${escapeHtml(formatted.displayPinyin)}</div>` : ''}
            ${
              sandhi
                ? `<span class="sandhi-inline" title="${escapeHtml(sandhi.rule)}">→ ${escapeHtml(sandhi.spokenPinyin)}</span>`
                : ''
            }
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <button type="button" class="studio-icon-btn w-[38px] h-[38px]" data-study-speak="${escapeHtml(token)}" aria-label="Pronounce ${escapeHtml(displayToken)}" title="Pronounce word">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            </button>
            <button id="btn-save-word" type="button" class="save-btn min-h-[38px] ${isSaved ? 'saved' : ''}" data-token="${escapeHtml(token)}" aria-pressed="${isSaved}">
              ${isSaved ? 'Saved' : 'Save'}
            </button>
          </div>
        </div>

        ${
          metaItems.length > 0
            ? `<div class="text-[11px] font-mono text-[var(--text-muted)] mt-1">${escapeHtml(metaItems.join(' · '))}</div>`
            : ''
        }

        ${
          cleanMeaning
            ? `<p class="study-word-meaning mt-1.5 mb-0 text-sm">${escapeHtml(cleanMeaning)}</p>`
            : `<p class="text-sm text-[var(--text-muted)] mt-1.5 mb-0">No direct dictionary entry found. Try inspecting individual characters in the Write tab.</p>`
        }

        ${
          formatted.extraMeanings.length > 0
            ? `
              ${
                this.showExtraMeanings
                  ? `<p class="text-xs text-[var(--text-secondary)] mt-1 mb-0 leading-relaxed">${escapeHtml(formatted.extraMeanings.join(' · '))}</p>`
                  : ''
              }
              <button id="btn-toggle-extra-meanings" type="button" class="dict-extra-toggle mt-1">
                ${this.showExtraMeanings ? 'Show fewer meanings' : `More meanings (+${formatted.extraMeanings.length})`}
              </button>
            `
            : ''
        }

        ${
          formatted.classifiers.length > 0 || formatted.notes.length > 0
            ? `<div class="dict-footnote mt-1.5">
                 ${formatted.classifiers.length > 0 ? `<span>Measure: <strong class="font-[var(--font-cjk)] text-[var(--text-secondary)]">${escapeHtml(formatted.classifiers.join(', '))}</strong></span>` : ''}
                 ${formatted.classifiers.length > 0 && formatted.notes.length > 0 ? `<span aria-hidden="true"> · </span>` : ''}
                 ${formatted.notes.length > 0 ? `<span>Also: ${escapeHtml(formatted.notes.join('; '))}</span>` : ''}
               </div>`
            : ''
        }

        <div class="mt-2.5">
          <div class="word-status-bar" role="group" aria-label="Word familiarity level">
            ${WORD_STATUS_LIST.map((item) => {
              const active = item.status === wordStatusStore.getStatus(token);
              return `
                <button
                  type="button"
                  class="word-status-btn status-opt-${item.key} ${active ? 'is-active' : ''}"
                  data-word-status-token="${escapeHtml(token)}"
                  data-word-status-value="${item.status}"
                  aria-pressed="${active}"
                >${item.label}</button>
              `;
            }).join('')}
          </div>
        </div>
      </div>

      <!-- Clean 4-Tab Word Study Switcher (Always Above the Fold on Mobile) -->
      <div class="segmented-control w-full mb-3.5" role="tablist" aria-label="Word study tools">
        <button type="button" role="tab" class="segmented-btn py-2 text-xs ${this.activeSubTab === 'context' ? 'is-active' : ''}" data-word-subtab="context" aria-selected="${this.activeSubTab === 'context'}">Context</button>
        <button type="button" role="tab" class="segmented-btn py-2 text-xs ${this.activeSubTab === 'write' ? 'is-active' : ''}" data-word-subtab="write" aria-selected="${this.activeSubTab === 'write'}">Write</button>
        <button type="button" role="tab" class="segmented-btn py-2 text-xs ${this.activeSubTab === 'shadow' ? 'is-active' : ''}" data-word-subtab="shadow" aria-selected="${this.activeSubTab === 'shadow'}">Shadow</button>
        <button type="button" role="tab" class="segmented-btn py-2 text-xs ${this.activeSubTab === 'phrases' ? 'is-active' : ''}" data-word-subtab="phrases" aria-selected="${this.activeSubTab === 'phrases'}">Phrases</button>
      </div>

      ${activePaneHtml}
    `;

    // Only mount interactive Tianzige canvas when Write tab is active (prevents scroll-lock on phones)
    if (this.activeSubTab === 'write' && activeCharAnalysis) {
      const canvas = document.getElementById('writing-lab-canvas') as HTMLCanvasElement | null;
      if (canvas) {
        this.mountWritingCanvas(canvas, activeCharAnalysis.char);
      }
    }

    // Hydrate live 120K dictionary compounds asynchronously when Phrases tab is active
    if (this.activeSubTab === 'phrases') {
      void this.hydrateLiveCompounds(token, scriptMode);
    }
  }

  private async hydrateLiveCompounds(token: string, scriptMode: 'simplified' | 'traditional') {
    const seq = ++this.compoundSearchSeq;
    const container = document.getElementById('word-compounds-list');
    if (!container || container.dataset.compoundsToken !== token) return;

    const chars = extractChineseCharacters(token);
    if (chars.length === 0) {
      container.innerHTML = `<div class="text-xs text-[var(--text-muted)] py-1">No dictionary compounds available for this token.</div>`;
      return;
    }

    const queries = token.length > 1 ? [token, chars[0]] : [chars[0]];
    const seen = new Set<string>([token]);
    const collected: LexiconSearchHit[] = [];

    for (const q of queries) {
      const hits = await dictionaryEngine.searchEntries(q, 18);
      if (seq !== this.compoundSearchSeq) return;
      for (const hit of hits) {
        if (seen.has(hit.token)) continue;
        if (hit.token.length < 2) continue;
        seen.add(hit.token);
        collected.push(hit);
      }
    }

    // Rank direct supersets & HSK compounds highest
    collected.sort((a, b) => {
      const aDirect = a.token.includes(token) ? 1 : 0;
      const bDirect = b.token.includes(token) ? 1 : 0;
      if (aDirect !== bDirect) return bDirect - aDirect;
      const aHsk = a.entry.hsk && a.entry.hsk <= 6 ? a.entry.hsk : 99;
      const bHsk = b.entry.hsk && b.entry.hsk <= 6 ? b.entry.hsk : 99;
      if (aHsk !== bHsk) return aHsk - bHsk;
      return a.token.length - b.token.length;
    });

    const top = collected.slice(0, 8);
    const liveContainer = document.getElementById('word-compounds-list');
    if (!liveContainer || liveContainer.dataset.compoundsToken !== token) return;

    if (top.length === 0) {
      liveContainer.innerHTML = `<div class="text-xs text-[var(--text-muted)] py-1">No related compound words found in dictionary.</div>`;
      return;
    }

    liveContainer.innerHTML = top
      .map((hit) => {
        const displayHanzi = formatScriptText(hit.token, scriptMode);
        const formatted = formatDictEntry(hit.entry, hit.token);
        const hskMeta = hit.entry.hsk && hit.entry.hsk <= 6 ? ` · HSK ${hit.entry.hsk}` : '';
        return `
          <div class="dict-search-hit rounded-[var(--radius-md)] border border-[var(--border-subtle)] bg-[var(--surface-elevated)]" role="button" tabindex="0" data-explorer-word="${escapeHtml(hit.token)}">
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2 flex-wrap">
                <span class="font-[var(--font-cjk)] text-sm font-bold text-[var(--text-primary)]">${escapeHtml(displayHanzi)}</span>
                <span class="text-xs font-medium text-[var(--accent-primary)]">${escapeHtml(formatted.displayPinyin)}</span>
                ${hskMeta ? `<span class="text-[11px] text-[var(--text-muted)]">${escapeHtml(hskMeta)}</span>` : ''}
              </div>
              <div class="text-xs text-[var(--text-secondary)] truncate mt-0.5">${escapeHtml(formatted.primarySummary)}</div>
            </div>
            <button
              type="button"
              class="studio-icon-btn w-[36px] h-[36px] shrink-0"
              data-explorer-speak="${escapeHtml(hit.token)}"
              aria-label="Pronounce ${escapeHtml(displayHanzi)}"
              title="Pronounce"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            </button>
          </div>
        `;
      })
      .join('');
  }

  private buildPhraseExplorerInnerHtml(token: string, scriptMode: 'simplified' | 'traditional'): string {
    const entry = dictionaryEngine.getEntry(token).entry;
    if (!entry) {
      return `<p class="text-xs text-[var(--text-muted)] m-0">No phrase examples found for this token.</p>`;
    }

    // Prioritize real contextual occurrences from the active film/lesson first
    const sceneLines = (this.lastState?.subtitles || [])
      .filter((s) => s.text.includes(token))
      .slice(0, 4)
      .map((s) => ({
        zh: s.text,
        en: getSentenceTranslation(s).natural
      }));

    const examples =
      sceneLines.length > 0
        ? sceneLines
        : token === '不用'
        ? [
            { zh: '你不用担心。', en: "You don't need to worry." },
            { zh: '今天不用上班。', en: 'No need to work today.' },
            { zh: '你不用等我。', en: "You don't need to wait for me." }
          ]
        : [
            { zh: `这个词是“${token}”。`, en: `This expression is “${token}” (${entry.meaning.split(/[;|]/)[0].trim()}).` },
            { zh: `请再听一遍“${token}”的发音。`, en: `Listen once more to the pronunciation of “${token}”.` }
          ];

    const examplesHeading = sceneLines.length > 0 ? `Occurrences in This Lesson (${sceneLines.length})` : 'Usage Notes';
    const chars = extractChineseCharacters(token);
    const compoundHeading =
      chars.length > 0
        ? `120K Dictionary Compounds (${formatScriptText(chars[0], scriptMode)})`
        : 'Related Dictionary Compounds';

    const note =
      entry.pos === 'verb'
        ? `“${formatScriptText(token, scriptMode)}” functions as a verb phrase in spoken Mandarin.`
        : `“${formatScriptText(token, scriptMode)}” — ${entry.meaning.split(/[;|]/).slice(0, 2).join('; ')}.`;

    return `
      <div class="flex flex-col gap-3.5">
        <div class="flex flex-col gap-2">
          <div class="text-xs font-medium text-[var(--text-muted)]">${escapeHtml(examplesHeading)}</div>
          ${examples
            .map(
              (ex) => `
              <div class="study-card-subtle flex items-start justify-between gap-2">
                <div>
                  <div class="font-[var(--font-cjk)] text-base text-[var(--text-primary)]">${escapeHtml(formatScriptText(ex.zh, scriptMode))}</div>
                  <div class="text-xs text-[var(--text-muted)] mt-0.5">${escapeHtml(ex.en)}</div>
                </div>
                <button type="button" class="studio-icon-btn w-[40px] h-[40px]" data-explorer-speak="${escapeHtml(ex.zh)}" aria-label="Pronounce example">
                  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  </svg>
                </button>
              </div>
            `
            )
            .join('')}
        </div>

        <div class="text-xs text-[var(--text-secondary)] leading-relaxed p-3 rounded-[var(--radius-md)] bg-[var(--accent-soft)]">
          ${escapeHtml(note)}
        </div>

        <div>
          <div class="flex items-center justify-between gap-2 mb-2">
            <span class="text-xs font-medium text-[var(--text-muted)]">${escapeHtml(compoundHeading)}</span>
            <span class="text-[11px] text-[var(--text-muted)]">Tap to inspect</span>
          </div>
          <div id="word-compounds-list" data-compounds-token="${escapeHtml(token)}" class="flex flex-col gap-1.5">
            <div class="text-xs text-[var(--text-muted)] py-1">Searching 120K dictionary compounds…</div>
          </div>
        </div>
      </div>
    `;
  }

  renderPhraseExplorer(token: string) {
    this.activeSubTab = 'phrases';
    if (this.lastState && this.lastState.selectedToken === token) {
      this.render(this.lastState);
      return;
    }
    if (!this.explorerEl || !this.explorerContent) return;
    const entry = dictionaryEngine.getEntry(token).entry;
    if (!entry) {
      this.explorerEl.classList.add('hidden');
      return;
    }
    const scriptMode = getRendererScriptMode();
    this.explorerEl.classList.remove('hidden');
    this.explorerContent.innerHTML = this.buildPhraseExplorerInnerHtml(token, scriptMode);
    void this.hydrateLiveCompounds(token, scriptMode);
  }

  private buildGuidedReviewHtml(state: AppState): string {
    const decision = state.activeGuidedControlDecision;
    if (!decision) return '';

    if (decision.shouldSurfaceReviewEntry && decision.proposedReviewSubtitleId !== null) {
      const entry = state.reviewQueuePreview?.find(
        (e) => e.subtitleId === decision.proposedReviewSubtitleId
      );
      const dueCount = entry?.dueTokensCount || entry?.targetTokens.length || 0;
      const topTokens = entry?.targetTokens.slice(0, 3).join(' · ') || '';

      return `
        <div class="study-card-subtle mb-4 border-[var(--accent-primary)]">
          <div class="text-xs font-semibold text-[var(--accent-primary)] mb-1">Review Ready</div>
          <div class="text-sm font-medium text-[var(--text-primary)]">
            ${dueCount} ${dueCount === 1 ? 'word' : 'words'} ready for quick reinforcement.
          </div>
          ${topTokens ? `<div class="text-xs text-[var(--text-muted)] mt-1">${escapeHtml(topTokens)}</div>` : ''}
          <div class="flex gap-2 mt-3">
            <button type="button" class="studio-btn studio-btn-primary flex-1 min-h-[42px]" data-review-accept="true">Start Review</button>
            <button type="button" class="studio-btn flex-1 min-h-[42px]" data-review-decline="true">Later</button>
          </div>
        </div>
      `;
    }

    if (decision.reviewProgressState === 'ROW_PROPOSED' && decision.proposedReviewSubtitleId !== null) {
      return `
        <div class="study-card-subtle mb-4">
          <div class="text-xs font-semibold text-[var(--accent-primary)] mb-1">Review Active</div>
          <p class="text-xs text-[var(--text-secondary)] m-0 mb-3">
            Jump to line #${escapeHtml(String(decision.proposedReviewSubtitleId))} to review target vocabulary in context.
          </p>
          <button
            type="button"
            class="studio-btn studio-btn-primary w-full min-h-[42px]"
            data-review-jump="${escapeHtml(String(decision.proposedReviewSubtitleId))}"
          >
            Go to Line #${escapeHtml(String(decision.proposedReviewSubtitleId))}
          </button>
        </div>
      `;
    }

    if (decision.reviewProgressState === 'ROW_ACTIVE') {
      const entry = state.reviewQueuePreview?.find(
        (e) => e.subtitleId === decision.proposedReviewSubtitleId
      );
      const targetTokens = entry?.targetTokens || [];
      return `
        <div class="study-card-subtle mb-4">
          <div class="text-xs font-semibold text-[var(--status-success)] mb-1">Active Review Line</div>
          <div class="text-sm font-medium text-[var(--text-primary)] mb-3">
            ${escapeHtml(targetTokens.join(' · ') || 'Active vocabulary')}
          </div>
          <div class="flex flex-col gap-2">
            <button type="button" class="studio-btn studio-btn-success w-full min-h-[42px]" data-review-got-it="${escapeHtml(targetTokens[0] || '')}">
              Got It
            </button>
            <div class="grid grid-cols-2 gap-2">
              <button type="button" class="studio-btn min-h-[42px]" data-review-still-learning="${escapeHtml(targetTokens[0] || '')}">
                Still Learning
              </button>
              <button type="button" class="studio-btn studio-btn-ghost min-h-[42px]" data-review-skip="true">
                Skip
              </button>
            </div>
          </div>
        </div>
      `;
    }

    return '';
  }
}
