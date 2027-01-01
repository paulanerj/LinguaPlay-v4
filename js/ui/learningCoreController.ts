/**
 * PURPOSE: Learning Core Controller (Zone 1 — Immutable Immersion Surface).
 * WHY THIS EXISTS: Strictly owns #subtitle-display (with masking modes), #quick-word-panel
 *                  (with tone sandhi hints), #sentence-panel, and #quick-preview-tooltip.
 */

import { AppState, stateManager, Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { formatTimestamp, getRendererScriptMode, renderSubtitleRow } from '../subtitleRenderer.ts';
import { getHeatLabel } from '../frequencyHeatmap.ts';
import { getSentenceTranslation, TranslationMode } from './translationService.ts';
import { formatScriptText } from '../engine/linguisticAnalyzer.ts';
import { formatDictEntry } from '../engine/dictionaryFormatter.ts';
import { computeToneSandhi } from '../engine/spokenPinyinEngine.ts';
import { WORD_STATUS_LIST, WordStatus, wordStatusStore } from '../engine/wordStatusStore.ts';
import { getActiveMediaAdapter, MediaPlaybackAdapter } from '../engine/mediaPlaybackAdapter.ts';
import { escapeHtml, HANZI_RE, readStorageString, writeStorageString } from '../engine/sharedUtils.ts';
import { focusLayoutController } from './focusLayoutController.ts';

export type SubtitleMaskMode = 'all' | 'no-pinyin' | 'blur' | 'hidden';
export type OverlayTranslationMode = 'show' | 'peek' | 'hide';

const OVERLAY_TRANS_KEY = 'linguaplay_overlay_trans_v1';

export interface LearningCoreActions {
  onReplayActive: () => void;
  onSpeakText: (text: string) => void;
  onToggleSaveToken: (token: string) => void;
  onOpenWordStudy: (token: string) => void;
  onSetWordStatus?: (token: string, status: WordStatus) => void;
}

export class LearningCoreController {
  private subDisplay: HTMLElement | null;
  private quickWordPanel: HTMLElement | null;
  private mobileWordSheet: HTMLElement | null;
  private mobileWordSheetBackdrop: HTMLElement | null;
  private sentencePanel: HTMLElement | null;
  private sentenceTextEl: HTMLElement | null;
  private sentenceModeTag: HTMLElement | null;
  private tooltip: HTMLElement | null;
  private translationMode: TranslationMode = 'natural';
  private maskMode: SubtitleMaskMode = 'all';
  private overlayTranslationMode: OverlayTranslationMode = 'show';
  private activeSubtitle: Subtitle | null = null;
  private lastRenderedSubtitle: Subtitle | null = null;
  private lastLessonFingerprint = '';
  private lastAppState: AppState | null = null;
  private mobileSheetOpen = false;
  private pendingTapToken: string | null = null;
  private actions: LearningCoreActions;
  private adapter: MediaPlaybackAdapter | null = null;

  private tooltipTimeout: ReturnType<typeof setTimeout> | null = null;
  private touchTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(actions: LearningCoreActions, adapter?: MediaPlaybackAdapter | null) {
    this.actions = actions;
    this.adapter = adapter ?? null;
    this.subDisplay = document.getElementById('subtitle-display');
    this.quickWordPanel = document.getElementById('quick-word-panel');
    this.mobileWordSheet = document.getElementById('mobile-word-sheet');
    this.mobileWordSheetBackdrop = document.getElementById('mobile-word-sheet-backdrop');
    this.sentencePanel = document.getElementById('sentence-panel');
    this.sentenceTextEl = document.getElementById('sentence-panel-text');
    this.sentenceModeTag = document.getElementById('sentence-mode-tag');
    this.tooltip = document.getElementById('quick-preview-tooltip');

    this.loadOverlayTranslationPref();
    this.bindSentenceStripControls();
    this.bindTooltipDelegation();
    this.bindExplicitWordTapGate();
    focusLayoutController.registerWordSheetDismissHandler(() => this.dismissMobileWordSheet());

    if (typeof window !== 'undefined') {
      window.addEventListener('linguaplay:active-tab-changed', () => {
        this.renderMiniPlayerLine(this.activeSubtitle);
      });
    }

    const stageTitle = document.getElementById('cinema-stage-title');
    if (stageTitle && typeof MutationObserver !== 'undefined') {
      const obs = new MutationObserver(() => this.renderMiniPlayerLine(this.activeSubtitle));
      obs.observe(stageTitle, { childList: true, characterData: true, subtree: true });
    }

    wordStatusStore.subscribe(() => {
      if (this.subDisplay) {
        this.subDisplay.querySelectorAll<HTMLElement>('.token').forEach((el) => {
          const tok = el.dataset.token;
          if (!tok) return;
          el.classList.remove('status-new', 'status-learning', 'status-familiar', 'status-known', 'status-ignored');
          el.classList.add(`status-${wordStatusStore.getStatusKey(tok)}`);
        });
      }
      if (this.lastAppState?.selectedToken) {
        this.renderQuickWordStrip(this.lastAppState);
      }
    });
  }

  private isMobileWordSheetViewport(): boolean {
    return typeof window === 'undefined' || window.innerWidth <= 767;
  }

  /**
   * Ensures #mobile-word-sheet ONLY opens from an explicit user tap/activation on a word token
   * inside the subtitle dock or transcript on mobile viewports — never from subtitle cue transitions
   * or background re-renders — AND guarantees first-tap consistency across both inactive/active
   * transcript rows and same-word re-taps.
   */
  private bindExplicitWordTapGate() {
    if (typeof document === 'undefined') return;
    const armSheetFromTarget = (target: EventTarget | null) => {
      if (!this.isMobileWordSheetViewport()) return;
      const el = target instanceof HTMLElement ? target : null;
      if (!el || el.closest('#mobile-word-sheet')) return;
      const host = el.closest('#subtitle-display, #transcript-panel, #active-subtitle-dock-slot');
      if (!host) return;
      const tokenEl =
        el.closest<HTMLElement>('.token[data-token]') ||
        el.closest<HTMLElement>('.token-container')?.querySelector<HTMLElement>('.token[data-token]');
      const token = tokenEl?.dataset.token;
      if (!token) return;

      // Capture playing state BEFORE frozen uiBindings.ts synchronously pauses <video>
      const isAlreadyOpen = Boolean(this.mobileWordSheet?.classList.contains('is-open'));
      focusLayoutController.capturePlaybackStateBeforeWordTap(this.getAdapter(), isAlreadyOpen);

      this.mobileSheetOpen = true;
      this.pendingTapToken = token;

      // Ensure first-tap consistency even when re-tapping the exact same word after dismissal
      // (where frozen uiBindings.ts skips renderQuickWordStrip because state.selectedToken didn't change)
      // or when an inactive transcript row seeks synchronously before TOKEN_CLICK resolves.
      void dictionaryEngine.ensureEntry(token).then(() => {
        if (
          !this.mobileSheetOpen ||
          this.pendingTapToken !== token ||
          !this.isMobileWordSheetViewport()
        ) {
          return;
        }
        const sheet = this.mobileWordSheet;
        if (!sheet || !sheet.classList.contains('is-open') || sheet.dataset.activeToken !== token) {
          const snapshot = this.lastAppState ?? stateManager.peekState();
          this.renderMobileWordSheet(token, snapshot);
        }
      });
    };

    document.addEventListener('click', (e) => armSheetFromTarget(e.target), true);
    document.addEventListener(
      'keydown',
      (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          armSheetFromTarget(e.target);
        }
      },
      true
    );
  }

  setAdapter(adapter: MediaPlaybackAdapter | null) {
    this.adapter = adapter;
  }

  getAdapter(): MediaPlaybackAdapter | null {
    return this.adapter ?? getActiveMediaAdapter();
  }

  canCaptureFrame(): boolean {
    return this.getAdapter()?.canCaptureFrame() ?? false;
  }

  getCurrentPlaybackTime(): number {
    return this.getAdapter()?.getCurrentTime() ?? 0;
  }

  pausePlayback(): void {
    this.getAdapter()?.pause();
  }

  playPlayback(): void {
    const res = this.getAdapter()?.play();
    if (res && typeof (res as Promise<void>).catch === 'function') {
      void (res as Promise<void>).catch(() => {});
    }
  }

  seekPlayback(seconds: number): void {
    this.getAdapter()?.seekTo(seconds);
  }

  private loadOverlayTranslationPref() {
    const saved = readStorageString(OVERLAY_TRANS_KEY);
    if (saved === 'show' || saved === 'peek' || saved === 'hide') {
      this.overlayTranslationMode = saved;
    }
    this.syncOverlayTranslationButtons();
  }

  private syncOverlayTranslationButtons() {
    document.querySelectorAll<HTMLButtonElement>('[data-overlay-translation]').forEach((b) => {
      const active = b.dataset.overlayTranslation === this.overlayTranslationMode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
  }

  setOverlayTranslationMode(mode: OverlayTranslationMode) {
    this.overlayTranslationMode = mode;
    writeStorageString(OVERLAY_TRANS_KEY, mode);
    this.syncOverlayTranslationButtons();
    this.applyOverlayTranslationClass();
  }

  cycleOverlayTranslationMode(): OverlayTranslationMode {
    const order: OverlayTranslationMode[] = ['show', 'peek', 'hide'];
    const next = order[(order.indexOf(this.overlayTranslationMode) + 1) % order.length];
    this.setOverlayTranslationMode(next);
    return next;
  }

  getOverlayTranslationMode(): OverlayTranslationMode {
    return this.overlayTranslationMode;
  }

  private applyOverlayTranslationClass() {
    const el = this.subDisplay?.querySelector<HTMLElement>('#subtitle-translation');
    if (!el) return;
    el.classList.remove('is-peek', 'is-revealed', 'is-hidden');
    if (this.overlayTranslationMode === 'hide') {
      el.classList.add('is-hidden');
    } else if (this.overlayTranslationMode === 'peek') {
      el.classList.add('is-peek');
    }
  }

  dismissMobileWordSheet() {
    this.mobileSheetOpen = false;
    this.pendingTapToken = null;
    this.mobileWordSheetBackdrop?.classList.remove('is-open');
    if (!this.mobileWordSheet) return;
    const wasOpen = this.mobileWordSheet.classList.contains('is-open');
    this.mobileWordSheet.classList.remove('is-open');
    this.mobileWordSheet.setAttribute('aria-hidden', 'true');
    delete this.mobileWordSheet.dataset.activeToken;
    if (wasOpen) {
      focusLayoutController.notifyWordSheetClosed(this.getAdapter());
    }
  }

  setMaskMode(mode: SubtitleMaskMode) {
    this.maskMode = mode;
    if (!this.subDisplay) return;
    this.subDisplay.classList.remove('mask-no-pinyin', 'mask-blur', 'mask-hidden');
    if (mode !== 'all') {
      this.subDisplay.classList.add(`mask-${mode}`);
    }
  }

  getMaskMode(): SubtitleMaskMode {
    return this.maskMode;
  }

  private setTranslationMode(mode: TranslationMode) {
    this.translationMode = mode;
    document.querySelectorAll<HTMLButtonElement>('[data-translation-mode]').forEach((b) => {
      const active = b.dataset.translationMode === mode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    if (this.sentenceModeTag) {
      this.sentenceModeTag.textContent = mode === 'literal' ? 'Literal' : 'Natural';
    }
    this.renderSentenceStrip(this.activeSubtitle);
  }

  private handleQuickWordClick(target: HTMLElement) {
    if (target.closest('[data-quick-dismiss]')) {
      this.dismissMobileWordSheet();
      return;
    }

    const speakBtn = target.closest<HTMLElement>('[data-quick-speak]');
    if (speakBtn?.dataset.quickSpeak) {
      this.actions.onSpeakText(speakBtn.dataset.quickSpeak);
      return;
    }

    const saveBtn = target.closest<HTMLElement>('[data-quick-save]');
    if (saveBtn?.dataset.quickSave) {
      this.actions.onToggleSaveToken(saveBtn.dataset.quickSave);
      return;
    }

    const statusBtn = target.closest<HTMLElement>('[data-word-status-token]');
    if (statusBtn?.dataset.wordStatusToken && statusBtn.dataset.wordStatusValue !== undefined) {
      const nextStatus = Number(statusBtn.dataset.wordStatusValue) as WordStatus;
      this.actions.onSetWordStatus?.(statusBtn.dataset.wordStatusToken, nextStatus);
      return;
    }

    const studyBtn = target.closest<HTMLElement>('[data-quick-study]');
    if (studyBtn?.dataset.quickStudy) {
      this.dismissMobileWordSheet();
      this.actions.onOpenWordStudy(studyBtn.dataset.quickStudy);
    }
  }

  private bindSentenceStripControls() {
    document.querySelectorAll<HTMLButtonElement>('[data-translation-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.translationMode as TranslationMode;
        if (mode !== 'natural' && mode !== 'literal') return;
        this.setTranslationMode(mode);
      });
    });

    document.getElementById('btn-sentence-mode-tap')?.addEventListener('click', () => {
      if (!this.activeSubtitle) return;
      this.setTranslationMode(this.translationMode === 'natural' ? 'literal' : 'natural');
    });

    document.getElementById('btn-sentence-tts')?.addEventListener('click', () => {
      if (this.activeSubtitle) {
        this.actions.onSpeakText(this.activeSubtitle.text);
      }
    });

    this.quickWordPanel?.addEventListener('click', (e) => {
      this.handleQuickWordClick(e.target as HTMLElement);
    });

    this.mobileWordSheet?.addEventListener('click', (e) => {
      this.handleQuickWordClick(e.target as HTMLElement);
    });

    this.subDisplay?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const replayBtn = target.closest('[data-overlay-replay]');
      if (replayBtn) {
        e.stopPropagation();
        this.actions.onReplayActive();
        return;
      }
      const transEl = target.closest<HTMLElement>('#subtitle-translation');
      if (transEl && this.overlayTranslationMode === 'peek') {
        e.stopPropagation();
        transEl.classList.toggle('is-revealed');
      }
    });
  }

  private bindTooltipDelegation() {
    if (!this.tooltip) return;

    const showTooltip = (target: HTMLElement) => {
      if (!this.tooltip) return;
      const token = target.getAttribute('data-token');
      if (!token) return;

      const lookup = dictionaryEngine.getEntry(token);
      if (lookup.entry) {
        const formatted = formatDictEntry(lookup.entry, token);
        const sandhi = computeToneSandhi(token, formatted.displayPinyin);
        this.tooltip.innerHTML = `
          <div class="flex items-baseline gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
            <span>${escapeHtml(formatted.displayPinyin)}</span>
            ${sandhi.hasSandhi ? `<span class="text-[11px] font-medium text-[var(--accent-primary)]">Spoken: ${escapeHtml(sandhi.spokenPinyin)}</span>` : ''}
          </div>
          <div class="text-xs text-[var(--text-secondary)] mt-0.5">${escapeHtml(formatted.primarySummary)}</div>
        `;
      } else if (lookup.truthStatus === 'MISSING') {
        this.tooltip.innerHTML = `
          <div class="text-xs text-[var(--text-muted)]">Not in lexicon</div>
        `;
      } else {
        return;
      }

      const rect = target.getBoundingClientRect();
      const centerX = Math.max(110, Math.min(window.innerWidth - 110, rect.left + rect.width / 2));
      this.tooltip.style.left = `${centerX}px`;
      this.tooltip.style.top = `${Math.max(56, rect.top)}px`;
      this.tooltip.classList.remove('hidden');
    };

    const hideTooltip = () => {
      if (this.tooltipTimeout) {
        clearTimeout(this.tooltipTimeout);
        this.tooltipTimeout = null;
      }
      if (this.tooltip && !this.tooltip.classList.contains('hidden')) {
        this.tooltip.classList.add('hidden');
      }
    };

    const isCoarsePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches;

    if (!isCoarsePointer) {
      document.body.addEventListener('mouseover', (e) => {
        const tokenEl = (e.target as HTMLElement).closest<HTMLElement>('.token');
        if (tokenEl) {
          if (this.tooltipTimeout) clearTimeout(this.tooltipTimeout);
          showTooltip(tokenEl);
        }
      });

      document.body.addEventListener('mouseout', (e) => {
        const tokenEl = (e.target as HTMLElement).closest<HTMLElement>('.token');
        if (tokenEl) {
          this.tooltipTimeout = setTimeout(hideTooltip, 110);
        }
      });
    }

    document.body.addEventListener(
      'touchstart',
      (e) => {
        const target = e.target as HTMLElement | null;
        if (!target || !target.classList) return;
        const tokenEl = target.closest<HTMLElement>('.token');
        if (tokenEl) {
          if (this.touchTimeout) clearTimeout(this.touchTimeout);
          this.touchTimeout = setTimeout(() => {
            this.touchTimeout = null;
            showTooltip(tokenEl);
          }, 420);
        }
      },
      { passive: true }
    );

    document.body.addEventListener(
      'touchend',
      () => {
        if (this.touchTimeout) {
          clearTimeout(this.touchTimeout);
          this.touchTimeout = null;
        }
        if (this.tooltip && !this.tooltip.classList.contains('hidden')) {
          this.tooltipTimeout = setTimeout(hideTooltip, 1400);
        }
      },
      { passive: true }
    );

    document.body.addEventListener(
      'touchmove',
      () => {
        if (!this.touchTimeout && (!this.tooltip || this.tooltip.classList.contains('hidden'))) {
          return;
        }
        if (this.touchTimeout) {
          clearTimeout(this.touchTimeout);
          this.touchTimeout = null;
        }
        hideTooltip();
      },
      { passive: true }
    );
  }

  renderOverlay(subtitle: Subtitle | null, state: AppState) {
    this.activeSubtitle = subtitle;
    this.renderSentenceStrip(subtitle);

    if (!this.subDisplay) return;
    const videoSurface = document.getElementById('video-surface');

    const subs = state.subtitles || [];
    const lessonFingerprint =
      subs.length === 0 ? '' : `${subs.length}:${subs[0].id}:${subs[0].text.slice(0, 16)}`;
    if (lessonFingerprint !== this.lastLessonFingerprint) {
      this.lastLessonFingerprint = lessonFingerprint;
      this.lastRenderedSubtitle = null;
      this.subDisplay.classList.remove('is-holding-gap');
    }

    if (!subtitle) {
      // Hold last cue softly dimmed between silence gaps inside locked Active Subtitle Dock (zero flicker)
      if (focusLayoutController.isDocked() && this.lastRenderedSubtitle && this.subDisplay.innerHTML.trim()) {
        this.subDisplay.classList.remove('hidden');
        this.subDisplay.classList.add('is-holding-gap');
        focusLayoutController.updateActiveSubtitleContext(null, subs, { holdingGap: true });
        return;
      }

      this.subDisplay.innerHTML = '';
      this.subDisplay.classList.add('hidden');
      this.subDisplay.classList.remove('is-holding-gap');
      videoSurface?.classList.remove('has-active-subtitle');
      focusLayoutController.updateActiveSubtitleContext(null, subs, { holdingGap: false });
      return;
    }

    this.lastRenderedSubtitle = subtitle;
    this.subDisplay.classList.remove('is-holding-gap');

    const rowHtml = renderSubtitleRow(subtitle, state.savedWords, 'overlay-active');
    const translation = getSentenceTranslation(subtitle);

    this.subDisplay.innerHTML = `
      <div class="overlay-shell">
        <button
          type="button"
          class="overlay-replay-btn"
          data-overlay-replay="true"
          aria-label="Replay current subtitle"
          title="Replay line (R)"
        >
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
        ${rowHtml}
      </div>
      <div id="subtitle-translation"><span class="subtitle-translation-text">${escapeHtml(translation.natural)}</span></div>
    `;
    this.subDisplay.classList.remove('hidden');
    videoSurface?.classList.add('has-active-subtitle');
    this.setMaskMode(this.maskMode);
    this.applyOverlayTranslationClass();
    this.syncOverlayHighlights(state);
    focusLayoutController.decorateSubtitleTokens(this.subDisplay);
    focusLayoutController.updateActiveSubtitleContext(subtitle, subs, { holdingGap: false });
  }

  syncOverlayHighlights(state: AppState) {
    if (!this.subDisplay) return;
    this.subDisplay.querySelectorAll('.token.attention-target').forEach((el) => {
      el.classList.remove('attention-target');
    });
    if (state.lastAttentionTarget) {
      this.subDisplay
        .querySelectorAll(`.token[data-token="${CSS.escape(state.lastAttentionTarget)}"]`)
        .forEach((el) => el.classList.add('attention-target'));
    }

    this.subDisplay.querySelectorAll('.token.active, .token.selected').forEach((el) => {
      el.classList.remove('active', 'selected');
    });
    if (state.selectedToken) {
      this.subDisplay
        .querySelectorAll(`.token[data-token="${CSS.escape(state.selectedToken)}"]`)
        .forEach((el) => el.classList.add('active', 'selected'));
    }
  }

  renderQuickWordStrip(state: AppState) {
    this.lastAppState = state;
    if (!this.quickWordPanel) return;

    const scriptMode = getRendererScriptMode();
    const token = state.selectedToken;
    if (!token) {
      // Never auto-dismiss an explicitly user-opened mobile Word Card during background
      // SUBTITLE_TRANSITION / attention-target / lexicon-hydration ticks; dismissal is owned
      // strictly by user exit hatches (×, backdrop, Escape, tab switch, overlay switch, or clear()).
      const hintToken = state.lastAttentionTarget;
      if (hintToken) {
        this.quickWordPanel.classList.remove('is-idle');
        const lookup = dictionaryEngine.getEntry(hintToken);
        const formatted = formatDictEntry(lookup.entry, hintToken);
        const displayHint = formatScriptText(hintToken, scriptMode);
        this.quickWordPanel.innerHTML = `
          <div class="quick-word-main">
            <span class="text-xs font-medium text-[var(--text-muted)]">Focus</span>
            <span class="quick-word-hanzi">${escapeHtml(displayHint)}</span>
            ${formatted.displayPinyin ? `<span class="quick-word-pinyin">${escapeHtml(formatted.displayPinyin)}</span>` : ''}
            ${lookup.entry ? `<span class="quick-word-meaning">${escapeHtml(formatted.primarySummary)}</span>` : ''}
          </div>
          <div class="quick-word-actions">
            <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[34px]" data-quick-study="${escapeHtml(hintToken)}">
              Inspect
            </button>
          </div>
        `;
      } else {
        this.quickWordPanel.classList.add('is-idle');
        this.quickWordPanel.innerHTML = `
          <div class="quick-word-main">
            <span class="text-sm text-[var(--text-muted)]">Tap any highlighted word in the subtitles or transcript for pinyin and meaning.</span>
          </div>
        `;
      }
      return;
    }

    this.quickWordPanel.classList.remove('is-idle');

    const lookup = dictionaryEngine.getEntry(token);
    const entry = lookup.entry;
    const formatted = formatDictEntry(entry, token);
    const isSaved = state.savedWords.has(token);
    const displayToken = formatScriptText(token, scriptMode);
    const sandhi = entry ? computeToneSandhi(token, formatted.displayPinyin) : null;
    const primaryMeaning = formatted.primarySummary;

    const metaParts: string[] = [];
    if (entry?.hsk) metaParts.push(`HSK ${entry.hsk}`);
    formatted.registerTags.forEach((tag) => {
      if (!metaParts.includes(tag)) metaParts.push(tag);
    });
    if (formatted.posLabel && !metaParts.includes(formatted.posLabel)) {
      metaParts.push(formatted.posLabel);
    } else if (metaParts.length === 0) {
      const heat = getHeatLabel(token, state.savedWords);
      if (heat && heat !== 'None' && heat !== 'Rare') metaParts.push(heat);
    }

    const currentStatus = wordStatusStore.getStatus(token);
    const statusBarHtml = (compact: boolean) => `
      <div class="word-status-bar ${compact ? 'is-compact' : ''}" role="group" aria-label="Word familiarity level">
        ${WORD_STATUS_LIST.map((item) => {
          const active = item.status === currentStatus;
          return `
            <button
              type="button"
              class="word-status-btn status-opt-${item.key} ${active ? 'is-active' : ''}"
              data-word-status-token="${escapeHtml(token)}"
              data-word-status-value="${item.status}"
              aria-pressed="${active}"
              title="Mark as ${item.label}"
            >${compact ? item.shortLabel : item.label}</button>
          `;
        }).join('')}
      </div>
    `;

    this.quickWordPanel.innerHTML = `
      <div class="quick-word-main cursor-pointer" data-quick-study="${escapeHtml(token)}">
        <span class="quick-word-hanzi">${escapeHtml(displayToken)}</span>
        ${formatted.displayPinyin ? `<span class="quick-word-pinyin">${escapeHtml(formatted.displayPinyin)}</span>` : ''}
        ${sandhi?.hasSandhi ? `<span class="sandhi-spoken-pill" data-sandhi-pill="true" title="${escapeHtml(sandhi.ruleDetail || sandhi.ruleLabel || 'Spoken tone sandhi')}">Spoken: ${escapeHtml(sandhi.spokenPinyin)}</span>` : ''}
        <span class="quick-word-meaning" title="${escapeHtml(primaryMeaning)}">${escapeHtml(primaryMeaning)}</span>
        ${metaParts.length > 0 ? `<span class="quick-word-meta">${escapeHtml(metaParts.slice(0, 3).join(' · '))}</span>` : ''}
      </div>
      <div class="quick-word-actions">
        ${statusBarHtml(true)}
        <button type="button" class="studio-icon-btn w-[36px] h-[36px]" data-quick-speak="${escapeHtml(token)}" aria-label="Pronounce ${escapeHtml(displayToken)}" title="Pronounce">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          </svg>
        </button>
        <button type="button" class="save-btn ${isSaved ? 'saved' : ''}" data-quick-save="${escapeHtml(token)}" aria-pressed="${isSaved}">
          <span>${isSaved ? 'Saved ✓' : 'Save Card'}</span>
        </button>
        <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[36px]" data-quick-study="${escapeHtml(token)}">
          Study
        </button>
      </div>
    `;

    // Phase 20 & 24 + Sprint 1B + ui-focus-v2.2 + 66B: Learner-First Mobile Word Sheet
    // ONLY opens when explicitly armed by a user word token tap on mobile (never re-opens on cue transitions)
    if (this.mobileWordSheet && this.mobileSheetOpen && this.isMobileWordSheetViewport()) {
      this.renderMobileWordSheet(token, state);
    }
  }

  private renderMobileWordSheet(token: string, state: AppState) {
    if (!this.mobileWordSheet || !this.mobileSheetOpen || !this.isMobileWordSheetViewport()) {
      return;
    }

    const scriptMode = getRendererScriptMode();
    const lookup = dictionaryEngine.getEntry(token);
    const entry = lookup.entry;
    const formatted = formatDictEntry(entry, token);
    const isSaved = state.savedWords.has(token);
    const displayToken = formatScriptText(token, scriptMode);
    const sandhi = entry ? computeToneSandhi(token, formatted.displayPinyin) : null;
    const primaryMeaning = formatted.primarySummary;
    const currentStatus = wordStatusStore.getStatus(token);

    const statusBarHtml = `
      <div class="word-status-bar" role="group" aria-label="Word familiarity level">
        ${WORD_STATUS_LIST.map((item) => {
          const active = item.status === currentStatus;
          return `
            <button
              type="button"
              class="word-status-btn status-opt-${item.key} ${active ? 'is-active' : ''}"
              data-word-status-token="${escapeHtml(token)}"
              data-word-status-value="${item.status}"
              aria-pressed="${active}"
              title="Mark as ${item.label}"
            >${item.label}</button>
          `;
        }).join('')}
      </div>
    `;

    const mobileMetaBits: string[] = [];
    if (entry?.hsk) mobileMetaBits.push(`HSK ${entry.hsk}`);
    formatted.registerTags.forEach((tag) => {
      if (!mobileMetaBits.includes(tag)) mobileMetaBits.push(tag);
    });
    if (formatted.posLabel && !mobileMetaBits.includes(formatted.posLabel)) {
      mobileMetaBits.push(formatted.posLabel);
    }
    if (mobileMetaBits.length < 2 && formatted.frequencyTier) {
      mobileMetaBits.push(formatted.frequencyTier);
    }
    const mobileMeta = mobileMetaBits.slice(0, 3).join(' · ');

    this.mobileWordSheet.innerHTML = `
      <div class="mobile-word-sheet-top">
        <div class="min-w-0 flex-1 cursor-pointer" data-quick-study="${escapeHtml(token)}">
          <div class="flex items-baseline gap-2 flex-wrap">
            <span class="font-[var(--font-cjk)] mobile-word-hanzi font-bold text-[var(--accent-primary)]">${escapeHtml(displayToken)}</span>
            ${formatted.displayPinyin ? `<span class="mobile-word-pinyin font-medium text-[var(--text-secondary)]">${escapeHtml(formatted.displayPinyin)}</span>` : ''}
            ${sandhi?.hasSandhi ? `<span class="sandhi-spoken-pill" data-sandhi-pill="true" title="${escapeHtml(sandhi.ruleDetail || sandhi.ruleLabel || 'Spoken tone sandhi')}">Spoken: ${escapeHtml(sandhi.spokenPinyin)}</span>` : ''}
            ${mobileMeta ? `<span class="text-[11px] font-mono text-[var(--text-muted)]">${escapeHtml(mobileMeta)}</span>` : ''}
          </div>
          <div class="text-sm text-[var(--text-primary)] mt-0.5 line-clamp-2 leading-snug">${escapeHtml(primaryMeaning)}</div>
          ${formatted.alternateReadings.length > 0 ? `<div class="text-[11px] text-[var(--text-muted)] mt-0.5">Alt: ${escapeHtml(formatted.alternateReadings.slice(0, 2).join(' · '))}</div>` : ''}
          ${formatted.classifiers.length > 0 ? `<div class="text-[11px] text-[var(--text-muted)] mt-0.5">Measure: ${escapeHtml(formatted.classifiers.slice(0, 2).join(', '))}</div>` : ''}
        </div>
        <button type="button" class="studio-icon-btn w-[44px] h-[44px] min-w-[44px] min-h-[44px] shrink-0" data-quick-dismiss="true" aria-label="Close word card">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
      ${statusBarHtml}
      <div class="mobile-word-sheet-actions">
        <button type="button" class="studio-btn min-h-[44px] text-xs" data-quick-speak="${escapeHtml(token)}">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          </svg>
          <span>Hear</span>
        </button>
        <button type="button" class="${isSaved ? 'save-btn saved' : 'studio-btn studio-btn-primary'} min-h-[44px] text-xs font-semibold" data-quick-save="${escapeHtml(token)}" aria-pressed="${isSaved}">
          <span>${isSaved ? 'Saved ✓' : 'Save Card'}</span>
        </button>
        <button type="button" class="studio-btn min-h-[44px] text-xs" data-quick-study="${escapeHtml(token)}">
          <span>Deep Study ›</span>
        </button>
      </div>
    `;

    // Enforce Single Active Overlay contract before revealing the Word Card
    focusLayoutController.notifyOverlayOpened('word-sheet');

    this.mobileWordSheet.dataset.activeToken = token;
    this.mobileWordSheet.classList.add('is-open');
    this.mobileWordSheet.setAttribute('aria-hidden', 'false');
    this.mobileWordSheetBackdrop?.classList.add('is-open');
    focusLayoutController.notifyWordSheetOpened(this.getAdapter());
  }

  private getSpoilerFreeLessonLabel(): string {
    const raw =
      document.getElementById('cinema-stage-title')?.textContent?.trim() ||
      document.getElementById('mobile-topbar-lesson-title')?.textContent?.trim() ||
      '';
    const stripped = raw
      .replace(/\([^)]*\)/g, '')
      .replace(/（[^）]*）/g, '')
      .replace(/[\u3400-\u9fff\uf900-\ufaff]+/g, '')
      .replace(/[·•|—–-]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (stripped && !HANZI_RE.test(stripped)) {
      return stripped;
    }
    return 'Listening Lab';
  }

  private renderMiniPlayerLine(subtitle: Subtitle | null) {
    const miniLine = document.getElementById('mini-player-line');
    if (!miniLine) return;

    const isLab = typeof document !== 'undefined' && document.body?.dataset.activeTab === 'lab';
    if (isLab) {
      const label = this.getSpoilerFreeLessonLabel();
      const timeSec = subtitle ? subtitle.start : this.getCurrentPlaybackTime();
      miniLine.textContent = `${label} · ${formatTimestamp(Math.max(0, timeSec))}`;
      miniLine.classList.add('is-lab-neutral');
      return;
    }

    miniLine.classList.remove('is-lab-neutral');
    const scriptMode = getRendererScriptMode();
    miniLine.textContent = subtitle
      ? formatScriptText(subtitle.text, scriptMode)
      : 'Ready · Tap Play';
  }

  private renderSentenceStrip(subtitle: Subtitle | null) {
    this.renderMiniPlayerLine(subtitle);

    if (!this.sentenceTextEl) return;

    if (!subtitle) {
      this.sentencePanel?.classList.add('is-idle');
      this.sentenceTextEl.textContent = 'Play the video or tap any transcript line to inspect its translation.';
      this.sentenceTextEl.classList.remove('is-literal');
      this.sentenceTextEl.classList.add('text-[var(--text-muted)]');
      return;
    }

    this.sentencePanel?.classList.remove('is-idle');
    const result = getSentenceTranslation(subtitle);
    this.sentenceTextEl.classList.remove('text-[var(--text-muted)]');

    if (this.translationMode === 'literal') {
      this.sentenceTextEl.textContent = result.literal;
      this.sentenceTextEl.classList.add('is-literal');
    } else {
      this.sentenceTextEl.textContent = result.natural;
      this.sentenceTextEl.classList.remove('is-literal');
    }
  }

  clear() {
    this.activeSubtitle = null;
    this.dismissMobileWordSheet();
    document.getElementById('video-surface')?.classList.remove('has-active-subtitle');
    if (this.subDisplay) {
      this.subDisplay.innerHTML = '';
      this.subDisplay.classList.add('hidden');
    }
    focusLayoutController.updateActiveSubtitleContext(null, []);
    this.renderSentenceStrip(null);
  }
}
