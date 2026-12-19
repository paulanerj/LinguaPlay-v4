/**
 * PURPOSE: Learning Core Controller (Zone 1 — Immutable Immersion Surface).
 * WHY THIS EXISTS: Strictly owns #subtitle-display (with masking modes), #quick-word-panel
 *                  (with tone sandhi hints), #sentence-panel, and #quick-preview-tooltip.
 */

import { AppState, Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { getRendererScriptMode, renderSubtitleRow } from '../subtitleRenderer.ts';
import { getHeatLabel } from '../frequencyHeatmap.ts';
import { getSentenceTranslation, TranslationMode } from './translationService.ts';
import { detectToneSandhi, formatScriptText } from '../engine/linguisticAnalyzer.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type SubtitleMaskMode = 'all' | 'no-pinyin' | 'blur' | 'hidden';

export interface LearningCoreActions {
  onReplayActive: () => void;
  onSpeakText: (text: string) => void;
  onToggleSaveToken: (token: string) => void;
  onOpenWordStudy: (token: string) => void;
}

export class LearningCoreController {
  private subDisplay: HTMLElement | null;
  private quickWordPanel: HTMLElement | null;
  private sentenceTextEl: HTMLElement | null;
  private tooltip: HTMLElement | null;
  private translationMode: TranslationMode = 'natural';
  private maskMode: SubtitleMaskMode = 'all';
  private activeSubtitle: Subtitle | null = null;
  private actions: LearningCoreActions;

  private tooltipTimeout: ReturnType<typeof setTimeout> | null = null;
  private touchTimeout: ReturnType<typeof setTimeout> | null = null;

  constructor(actions: LearningCoreActions) {
    this.actions = actions;
    this.subDisplay = document.getElementById('subtitle-display');
    this.quickWordPanel = document.getElementById('quick-word-panel');
    this.sentenceTextEl = document.getElementById('sentence-panel-text');
    this.tooltip = document.getElementById('quick-preview-tooltip');

    this.bindSentenceStripControls();
    this.bindTooltipDelegation();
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

  private bindSentenceStripControls() {
    const modeButtons = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[data-translation-mode]')
    );
    modeButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const mode = btn.dataset.translationMode as TranslationMode;
        if (mode !== 'natural' && mode !== 'literal') return;
        this.translationMode = mode;
        modeButtons.forEach((b) => {
          const active = b.dataset.translationMode === mode;
          b.classList.toggle('is-active', active);
          b.setAttribute('aria-pressed', String(active));
        });
        this.renderSentenceStrip(this.activeSubtitle);
      });
    });

    document.getElementById('btn-sentence-tts')?.addEventListener('click', () => {
      if (this.activeSubtitle) {
        this.actions.onSpeakText(this.activeSubtitle.text);
      }
    });

    document.getElementById('btn-sentence-replay')?.addEventListener('click', () => {
      this.actions.onReplayActive();
    });

    this.quickWordPanel?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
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

      const studyBtn = target.closest<HTMLElement>('[data-quick-study]');
      if (studyBtn?.dataset.quickStudy) {
        this.actions.onOpenWordStudy(studyBtn.dataset.quickStudy);
      }
    });

    this.subDisplay?.addEventListener('click', (e) => {
      const replayBtn = (e.target as HTMLElement).closest('[data-overlay-replay]');
      if (replayBtn) {
        e.stopPropagation();
        this.actions.onReplayActive();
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
        const primaryMeaning = lookup.entry.meaning.split(/[;|]/)[0].trim();
        this.tooltip.innerHTML = `
          <div class="text-sm font-semibold text-[var(--text-primary)]">${escapeHtml(lookup.entry.pinyin)}</div>
          <div class="text-xs text-[var(--text-secondary)] mt-0.5">${escapeHtml(primaryMeaning)}</div>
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
      if (this.tooltipTimeout) clearTimeout(this.tooltipTimeout);
      this.tooltip?.classList.add('hidden');
    };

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

    document.body.addEventListener(
      'touchstart',
      (e) => {
        const tokenEl = (e.target as HTMLElement).closest<HTMLElement>('.token');
        if (tokenEl) {
          if (this.touchTimeout) clearTimeout(this.touchTimeout);
          this.touchTimeout = setTimeout(() => showTooltip(tokenEl), 420);
        }
      },
      { passive: true }
    );

    document.body.addEventListener('touchend', () => {
      if (this.touchTimeout) clearTimeout(this.touchTimeout);
      this.tooltipTimeout = setTimeout(hideTooltip, 1400);
    });

    document.body.addEventListener(
      'touchmove',
      () => {
        if (this.touchTimeout) clearTimeout(this.touchTimeout);
        hideTooltip();
      },
      { passive: true }
    );
  }

  renderOverlay(subtitle: Subtitle | null, state: AppState) {
    this.activeSubtitle = subtitle;
    this.renderSentenceStrip(subtitle);

    if (!this.subDisplay) return;

    if (!subtitle) {
      this.subDisplay.innerHTML = '';
      this.subDisplay.classList.add('hidden');
      return;
    }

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
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
        ${rowHtml}
      </div>
      <div id="subtitle-translation">${escapeHtml(translation.natural)}</div>
    `;
    this.subDisplay.classList.remove('hidden');
    this.setMaskMode(this.maskMode);
    this.syncOverlayHighlights(state);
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
    if (!this.quickWordPanel) return;

    const scriptMode = getRendererScriptMode();
    const token = state.selectedToken;
    if (!token) {
      const hintToken = state.lastAttentionTarget;
      if (hintToken) {
        const lookup = dictionaryEngine.getEntry(hintToken);
        const primary = lookup.entry?.meaning.split(/[;|]/)[0].trim() || '';
        const displayHint = formatScriptText(hintToken, scriptMode);
        this.quickWordPanel.innerHTML = `
          <div class="quick-word-main">
            <span class="text-xs font-medium text-[var(--text-muted)]">Focus</span>
            <span class="quick-word-hanzi">${escapeHtml(displayHint)}</span>
            ${lookup.entry?.pinyin ? `<span class="quick-word-pinyin">${escapeHtml(lookup.entry.pinyin)}</span>` : ''}
            ${primary ? `<span class="quick-word-meaning">${escapeHtml(primary)}</span>` : ''}
          </div>
          <div class="quick-word-actions">
            <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[34px]" data-quick-study="${escapeHtml(hintToken)}">
              Inspect
            </button>
          </div>
        `;
      } else {
        this.quickWordPanel.innerHTML = `
          <div class="quick-word-main">
            <span class="text-sm text-[var(--text-muted)]">Tap any highlighted word in the subtitles or transcript for pinyin and meaning.</span>
          </div>
        `;
      }
      return;
    }

    const lookup = dictionaryEngine.getEntry(token);
    const entry = lookup.entry;
    const isSaved = state.savedWords.has(token);
    const displayToken = formatScriptText(token, scriptMode);
    const sandhi = entry ? detectToneSandhi(token, entry.pinyin) : null;
    const primaryMeaning = entry?.meaning
      ? entry.meaning.split(/[;|]/)[0].trim()
      : 'No direct dictionary entry';

    const metaParts: string[] = [];
    const heat = getHeatLabel(token, state.savedWords);
    if (heat && heat !== 'None') metaParts.push(heat);
    if (entry?.hsk) metaParts.push(`HSK ${entry.hsk}`);
    if (sandhi) metaParts.push(`Spoken: ${sandhi.spokenPinyin}`);

    this.quickWordPanel.innerHTML = `
      <div class="quick-word-main cursor-pointer" data-quick-study="${escapeHtml(token)}">
        <span class="quick-word-hanzi">${escapeHtml(displayToken)}</span>
        ${entry?.pinyin ? `<span class="quick-word-pinyin">${escapeHtml(entry.pinyin)}</span>` : ''}
        <span class="quick-word-meaning" title="${escapeHtml(entry?.meaning || '')}">${escapeHtml(primaryMeaning)}</span>
        ${metaParts.length > 0 ? `<span class="quick-word-meta">${escapeHtml(metaParts.join(' · '))}</span>` : ''}
      </div>
      <div class="quick-word-actions">
        <button type="button" class="studio-icon-btn w-[36px] h-[36px]" data-quick-speak="${escapeHtml(token)}" aria-label="Pronounce ${escapeHtml(displayToken)}" title="Pronounce">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
            <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          </svg>
        </button>
        <button type="button" class="save-btn ${isSaved ? 'saved' : ''}" data-quick-save="${escapeHtml(token)}" aria-pressed="${isSaved}">
          <span>${isSaved ? 'Saved' : 'Save'}</span>
        </button>
        <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[36px]" data-quick-study="${escapeHtml(token)}">
          Study
        </button>
      </div>
    `;
  }

  private renderSentenceStrip(subtitle: Subtitle | null) {
    const miniLine = document.getElementById('mini-player-line');
    const scriptMode = getRendererScriptMode();
    if (miniLine) {
      miniLine.textContent = subtitle
        ? formatScriptText(subtitle.text, scriptMode)
        : 'Ready — tap Play or choose a transcript line';
    }

    if (!this.sentenceTextEl) return;

    if (!subtitle) {
      this.sentenceTextEl.textContent = 'Play the video or tap any transcript line to inspect its translation.';
      this.sentenceTextEl.classList.remove('is-literal');
      this.sentenceTextEl.classList.add('text-[var(--text-muted)]');
      return;
    }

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
    if (this.subDisplay) {
      this.subDisplay.innerHTML = '';
      this.subDisplay.classList.add('hidden');
    }
    this.renderSentenceStrip(null);
  }
}
