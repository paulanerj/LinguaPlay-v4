/**
 * PURPOSE: Phase 63 — Parametric AI Content Studio View (Lazy-Loaded Library Tab).
 * WHY THIS EXISTS: Gives learners a calm, uncluttered one-screen parameter builder to generate
 *                  personalized PG-13 Mandarin Graded Stories, Two-Person Dialogues, Micro-News
 *                  Briefs, and Rhythmic Vocabulary Songs (.lrc + Web Audio backing beat),
 *                  displaying the transparent 4-check Quality Gate scorecard and 1-tap handoffs
 *                  into Reading Studio and Audio Stage.
 */

import type { CuratedLesson } from '../data/lessonCatalog.ts';
import { customLessonStore } from '../engine/customLessonStore.ts';
import {
  buildContentBrief,
  CONTENT_FORMAT_LABELS,
  CONTENT_LENGTH_LABELS,
  CONTENT_SETTING_LABELS,
  inferLearnerHskLevel,
  sanitizeTargetWords,
  selectWeakTargetWords,
  type ContentFormat,
  type ContentLength,
  type ContentSetting,
  type HskTarget
} from '../engine/parametricBriefEngine.ts';
import {
  draftToReadingDocument,
  generateParametricContent,
  type ParametricGenerationResult
} from '../engine/parametricGenerator.ts';
import { readingLibraryStore } from '../engine/readingLibraryStore.ts';
import { escapeHtml, formatClockTime } from '../engine/sharedUtils.ts';
import { speechEngine } from '../engine/speechEngine.ts';
import { vocabSongSynth } from '../engine/vocabSongSynth.ts';
import { soundEffects } from './soundEffects.ts';

export interface ContentStudioCallbacks {
  onLaunchLesson: (lesson: CuratedLesson, resumeAtSec?: number) => Promise<void>;
  onOpenInReadingStudio: (docId: string) => Promise<void>;
}

const FORMAT_OPTIONS: Array<{ id: ContentFormat; label: string }> = [
  { id: 'story', label: 'Story' },
  { id: 'dialogue', label: 'Dialogue' },
  { id: 'song', label: 'Vocab Song' },
  { id: 'micro_news', label: 'Micro-News' }
];

const HSK_OPTIONS: Array<{ value: HskTarget; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 1, label: 'HSK 1' },
  { value: 2, label: 'HSK 2' },
  { value: 3, label: 'HSK 3' },
  { value: 4, label: 'HSK 4' },
  { value: 5, label: 'HSK 5' },
  { value: 6, label: 'HSK 6' }
];

const LENGTH_OPTIONS: ContentLength[] = ['short', 'medium', 'long'];

const SETTING_OPTIONS: ContentSetting[] = [
  'daily-life',
  'cafe',
  'travel',
  'mystery',
  'upbeat-pop',
  'calm-ballad'
];

/**
 * Safely highlights matched target vocabulary words inside escaped Mandarin line HTML.
 */
function highlightTargetWordsHtml(zh: string, targetWords: string[]): string {
  if (!zh || targetWords.length === 0) return escapeHtml(zh);
  const sorted = [...targetWords]
    .filter((w) => w.length > 0)
    .sort((a, b) => b.length - a.length);
  if (sorted.length === 0) return escapeHtml(zh);

  // Build single-pass longest-match highlight without corrupting HTML entities
  let out = '';
  let i = 0;
  while (i < zh.length) {
    let matched: string | null = null;
    for (let j = 0; j < sorted.length; j++) {
      const candidate = sorted[j];
      if (zh.startsWith(candidate, i)) {
        matched = candidate;
        break;
      }
    }
    if (matched) {
      out += `<mark class="cs-target-hit">${escapeHtml(matched)}</mark>`;
      i += matched.length;
    } else {
      out += escapeHtml(zh[i]);
      i += 1;
    }
  }
  return out;
}

export class ContentStudioViewController {
  private hostEl: HTMLElement | null = null;
  private isBound = false;
  private callbacks: ContentStudioCallbacks;

  // Parameter state
  private format: ContentFormat = 'story';
  private hskTarget: HskTarget = 'auto';
  private length: ContentLength = 'medium';
  private setting: ContentSetting = 'daily-life';
  private targetWords: string[] = [];
  private wordSource: 'fsrs-weak' | 'custom' | 'hsk-starter' = 'hsk-starter';
  private customWordDraft = '';
  private showLrcPreview = false;

  // Generation & playback state
  private generating = false;
  private statusNotice = '';
  private errorMessage = '';
  private result: ParametricGenerationResult | null = null;
  private activeLineIdx = -1;
  private dialoguePlaying = false;
  private songPlaying = false;
  private beatMuted = false;

  constructor(callbacks: ContentStudioCallbacks) {
    this.callbacks = callbacks;
    this.loadWeakestWords(false);
  }

  private loadWeakestWords(notify: boolean) {
    const resolvedHsk = this.hskTarget === 'auto' ? inferLearnerHskLevel() : this.hskTarget;
    const picked = selectWeakTargetWords({ limit: 8, hskLevel: resolvedHsk });
    this.targetWords = picked.words;
    this.wordSource = picked.source;
    if (notify) {
      this.statusNotice =
        picked.source === 'fsrs-weak'
          ? `Loaded ${picked.words.length} weakest FSRS & Learning words.`
          : `Loaded ${picked.words.length} HSK ${resolvedHsk} target words (save FSRS cards to personalize further).`;
    }
  }

  public stopPlayback() {
    this.dialoguePlaying = false;
    this.songPlaying = false;
    this.activeLineIdx = -1;
    vocabSongSynth.stop();
    speechEngine.stop();
    this.syncPlaybackUi();
  }

  public mountAndRender(hostEl: HTMLElement) {
    if (this.hostEl !== hostEl) {
      this.hostEl = hostEl;
      this.isBound = false;
    }
    this.bindEvents();
    this.render();
  }

  private bindEvents() {
    if (!this.hostEl || this.isBound) return;
    this.isBound = true;

    this.hostEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const formatBtn = target.closest<HTMLElement>('[data-cs-format]');
      if (formatBtn?.dataset.csFormat) {
        const nextFormat = formatBtn.dataset.csFormat as ContentFormat;
        if (this.format !== nextFormat) {
          this.stopPlayback();
          this.format = nextFormat;
          if (nextFormat === 'song' && this.setting !== 'upbeat-pop' && this.setting !== 'calm-ballad') {
            this.setting = 'upbeat-pop';
          } else if (nextFormat !== 'song' && (this.setting === 'upbeat-pop' || this.setting === 'calm-ballad')) {
            this.setting = 'daily-life';
          }
          soundEffects.play('tap', true);
          this.render();
        }
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-cs-hsk]');
      if (hskBtn?.dataset.csHsk) {
        const raw = hskBtn.dataset.csHsk;
        this.hskTarget = raw === 'auto' ? 'auto' : (Number(raw) as HskTarget);
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const lenBtn = target.closest<HTMLElement>('[data-cs-length]');
      if (lenBtn?.dataset.csLength) {
        this.length = lenBtn.dataset.csLength as ContentLength;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const settingBtn = target.closest<HTMLElement>('[data-cs-setting]');
      if (settingBtn?.dataset.csSetting) {
        this.setting = settingBtn.dataset.csSetting as ContentSetting;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const removeChipBtn = target.closest<HTMLElement>('[data-cs-remove-word]');
      if (removeChipBtn?.dataset.csRemoveWord) {
        const toRemove = removeChipBtn.dataset.csRemoveWord;
        this.targetWords = this.targetWords.filter((w) => w !== toRemove);
        this.wordSource = 'custom';
        this.render();
        return;
      }

      if (target.closest('#btn-cs-add-word')) {
        this.addCustomWordsFromInput();
        return;
      }

      if (target.closest('#btn-cs-use-weak-words')) {
        this.loadWeakestWords(true);
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      if (target.closest('#btn-cs-generate')) {
        void this.handleGenerate();
        return;
      }

      if (target.closest('#btn-cs-open-reading')) {
        void this.handleOpenInReadingStudio();
        return;
      }

      if (target.closest('#btn-cs-play-audio')) {
        this.handleToggleDialogueAudio();
        return;
      }

      if (target.closest('#btn-cs-play-song')) {
        this.handleToggleSongPlayback();
        return;
      }

      if (target.closest('#btn-cs-mute-beat')) {
        this.beatMuted = !this.beatMuted;
        vocabSongSynth.setMuted(this.beatMuted);
        this.syncPlaybackUi();
        return;
      }

      if (target.closest('#btn-cs-save-audio')) {
        void this.handleSaveSongToAudioLibrary();
        return;
      }

      if (target.closest('#btn-cs-download-lrc')) {
        this.handleDownloadLrc();
        return;
      }

      if (target.closest('#btn-cs-toggle-lrc')) {
        this.showLrcPreview = !this.showLrcPreview;
        this.render();
        return;
      }
    });

    this.hostEl.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement | null;
      if (target?.id === 'input-cs-custom-word') {
        this.customWordDraft = target.value;
      }
    });

    this.hostEl.addEventListener('keydown', (e) => {
      const target = e.target as HTMLInputElement | null;
      if (target?.id === 'input-cs-custom-word' && e.key === 'Enter') {
        e.preventDefault();
        this.addCustomWordsFromInput();
      }
    });
  }

  private addCustomWordsFromInput() {
    const inputEl = this.hostEl?.querySelector<HTMLInputElement>('#input-cs-custom-word');
    const raw = (inputEl?.value ?? this.customWordDraft).trim();
    if (!raw) return;
    const additions = sanitizeTargetWords(raw, 12);
    if (additions.length === 0) {
      this.errorMessage = 'Enter Chinese characters (Hanzi) to add target words.';
      this.render();
      return;
    }
    const merged = sanitizeTargetWords([...this.targetWords, ...additions], 12);
    this.targetWords = merged;
    this.wordSource = 'custom';
    this.customWordDraft = '';
    this.errorMessage = '';
    soundEffects.play('tap', true);
    this.render();
  }

  private async handleGenerate() {
    if (this.generating) return;
    this.stopPlayback();
    this.generating = true;
    this.errorMessage = '';
    this.statusNotice = '';
    this.render();

    try {
      const brief = buildContentBrief({
        format: this.format,
        hskTarget: this.hskTarget,
        length: this.length,
        setting: this.setting,
        targetWords: this.targetWords,
        wordSource: this.wordSource
      });
      this.targetWords = brief.targetWords;

      const generated = await generateParametricContent(brief, {
        mode: 'auto',
        maxRepairs: 2
      });
      this.result = generated;
      this.showLrcPreview = generated.draft.format === 'song';
      soundEffects.play('success', true);
    } catch {
      this.errorMessage = 'Unable to generate study content right now. Please try again.';
    } finally {
      this.generating = false;
      this.render();
    }
  }

  private async handleOpenInReadingStudio() {
    if (!this.result) return;
    this.stopPlayback();
    const doc = draftToReadingDocument(this.result.draft, this.result.brief, this.result.report);
    const { doc: saved } = await readingLibraryStore.saveDocument(doc);
    soundEffects.play('success', true);
    await this.callbacks.onOpenInReadingStudio(saved.id);
  }

  private handleToggleDialogueAudio() {
    if (!this.result) return;
    if (this.dialoguePlaying) {
      this.stopPlayback();
      return;
    }
    this.stopPlayback();
    this.dialoguePlaying = true;
    this.speakLineSequentially(0);
  }

  private speakLineSequentially(index: number) {
    if (!this.dialoguePlaying || !this.result) return;
    const lines = this.result.draft.lines;
    if (index < 0 || index >= lines.length) {
      this.stopPlayback();
      return;
    }
    this.activeLineIdx = index;
    this.syncPlaybackUi();

    const line = lines[index];
    const pitch =
      this.result.draft.format === 'dialogue'
        ? index % 2 === 0
          ? 1.06
          : 0.92
        : 1.0;

    speechEngine.speak(
      line.zh,
      undefined,
      () => {
        if (!this.dialoguePlaying) return;
        this.speakLineSequentially(index + 1);
      },
      pitch
    );
  }

  private handleToggleSongPlayback() {
    if (!this.result) return;
    if (this.songPlaying) {
      this.stopPlayback();
      return;
    }
    this.stopPlayback();
    this.songPlaying = true;
    vocabSongSynth.setMuted(this.beatMuted);
    vocabSongSynth.start(this.result.draft.lines, this.result.draft.bpm ?? 96, {
      onLineChange: (idx, line) => {
        if (!this.songPlaying) return;
        this.activeLineIdx = idx;
        this.syncPlaybackUi();
        speechEngine.speak(line.zh, 0.96);
      },
      onEnd: () => {
        this.songPlaying = false;
        this.activeLineIdx = -1;
        this.syncPlaybackUi();
      }
    });
    this.syncPlaybackUi();
  }

  private async handleSaveSongToAudioLibrary() {
    if (!this.result) return;
    this.stopPlayback();

    const { draft, brief, lrc } = this.result;
    const lastEnd = draft.lines[draft.lines.length - 1]?.endSec ?? draft.lines.length * 4;
    const title = draft.titleEn ? `${draft.title} · Vocab Song` : `${draft.title} (Vocab Song)`;

    try {
      const created = customLessonStore.createLesson({
        title,
        level: `HSK ${brief.resolvedHsk}`,
        category: 'Vocab Song',
        rawInput: lrc,
        mediaKind: 'audio',
        durationSec: Math.ceil(lastEnd)
      });

      soundEffects.play('success', true);
      await this.callbacks.onLaunchLesson(created);
    } catch (err) {
      this.errorMessage =
        err instanceof Error ? err.message : 'Could not save song to Audio Library.';
      this.render();
    }
  }

  private handleDownloadLrc() {
    if (!this.result) return;
    try {
      const blob = new Blob([this.result.lrc], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const safeName = this.result.draft.title
        .replace(/[^\u3400-\u9fffa-zA-Z0-9_-]+/g, '_')
        .slice(0, 40) || 'vocab_song';
      a.href = url;
      a.download = `${safeName}.lrc`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.statusNotice = `Downloaded ${safeName}.lrc`;
      this.render();
    } catch {
      this.errorMessage = 'Could not trigger .lrc file download in this browser.';
      this.render();
    }
  }

  private syncPlaybackUi() {
    if (!this.hostEl) return;
    const audioBtn = this.hostEl.querySelector<HTMLButtonElement>('#btn-cs-play-audio');
    if (audioBtn) {
      audioBtn.textContent = this.dialoguePlaying ? 'Stop Audio' : 'Play Dialogue Audio';
      audioBtn.setAttribute('aria-pressed', String(this.dialoguePlaying));
    }
    const songBtn = this.hostEl.querySelector<HTMLButtonElement>('#btn-cs-play-song');
    if (songBtn) {
      songBtn.textContent = this.songPlaying ? 'Stop Song' : 'Play Song with Backing Beat';
      songBtn.setAttribute('aria-pressed', String(this.songPlaying));
    }
    const muteBtn = this.hostEl.querySelector<HTMLButtonElement>('#btn-cs-mute-beat');
    if (muteBtn) {
      muteBtn.textContent = this.beatMuted ? 'Unmute Beat' : 'Mute Beat';
      muteBtn.setAttribute('aria-pressed', String(this.beatMuted));
    }

    this.hostEl.querySelectorAll<HTMLElement>('[data-cs-line-idx]').forEach((row) => {
      const idx = Number(row.dataset.csLineIdx);
      row.classList.toggle('is-active-line', idx === this.activeLineIdx);
    });
  }

  private renderResultHtml(): string {
    if (!this.result) return '';
    const { draft, report, brief, source, lrc } = this.result;
    const sourceLabel = source === 'live-ai' ? 'Live AI' : 'Offline Composer';
    const repairLabel =
      report.repairAttempts > 0
        ? ` · Auto-repaired ×${report.repairAttempts}`
        : '';

    const scorecardRows = report.checks
      .map(
        (chk) => `
          <div class="cs-gate-row ${chk.passed ? 'is-pass' : 'is-fail'}" data-cs-check="${escapeHtml(chk.id)}">
            <span class="cs-gate-icon" aria-hidden="true">${chk.passed ? '✓' : '!'}</span>
            <div class="cs-gate-copy">
              <div class="cs-gate-label">${escapeHtml(chk.label)}</div>
              <div class="cs-gate-detail">${escapeHtml(chk.detail)}</div>
            </div>
          </div>
        `
      )
      .join('');

    const linesHtml = draft.lines
      .map((line, idx) => {
        const prefix =
          draft.format === 'song' && typeof line.startSec === 'number'
            ? `<span class="cs-line-time tabular-nums">${formatClockTime(line.startSec)}</span>`
            : line.speaker
              ? `<span class="cs-line-speaker">${escapeHtml(line.speaker)}</span>`
              : `<span class="cs-line-num tabular-nums">${idx + 1}</span>`;
        return `
          <div class="cs-line-row ${idx === this.activeLineIdx ? 'is-active-line' : ''}" data-cs-line-idx="${idx}">
            <div class="cs-line-gutter">${prefix}</div>
            <div class="cs-line-body">
              <div class="cs-line-zh">${highlightTargetWordsHtml(line.zh, brief.targetWords)}</div>
              <div class="cs-line-en">${escapeHtml(line.en)}</div>
            </div>
          </div>
        `;
      })
      .join('');

    const handoffActions =
      draft.format === 'song'
        ? `
          <button id="btn-cs-play-song" type="button" class="cs-btn cs-btn-primary" aria-pressed="${this.songPlaying}">
            ${this.songPlaying ? 'Stop Song' : 'Play Song with Backing Beat'}
          </button>
          <button id="btn-cs-mute-beat" type="button" class="cs-btn" aria-pressed="${this.beatMuted}">
            ${this.beatMuted ? 'Unmute Beat' : 'Mute Beat'}
          </button>
          <button id="btn-cs-save-audio" type="button" class="cs-btn">
            Save to Audio Library
          </button>
          <button id="btn-cs-download-lrc" type="button" class="cs-btn">
            Download .lrc
          </button>
        `
        : `
          <button id="btn-cs-open-reading" type="button" class="cs-btn cs-btn-primary">
            Open in Reading Studio
          </button>
          <button id="btn-cs-play-audio" type="button" class="cs-btn" aria-pressed="${this.dialoguePlaying}">
            ${this.dialoguePlaying ? 'Stop Audio' : 'Play Dialogue Audio'}
          </button>
        `;

    const lrcBlock =
      draft.format === 'song'
        ? `
          <div class="cs-lrc-section">
            <button id="btn-cs-toggle-lrc" type="button" class="cs-link-btn" aria-expanded="${this.showLrcPreview}">
              ${this.showLrcPreview ? 'Hide synced .lrc preview' : 'Show synced .lrc preview'}
            </button>
            ${
              this.showLrcPreview
                ? `<pre id="cs-lrc-preview" class="cs-lrc-pre">${escapeHtml(lrc)}</pre>`
                : ''
            }
          </div>
        `
        : '';

    return `
      <section id="cs-result-card" class="cs-result-card" aria-label="Generated Mandarin Study Content">
        <div class="cs-scorecard ${report.passed ? 'is-all-passed' : 'is-needs-attention'}" id="cs-quality-scorecard">
          <div class="cs-scorecard-head">
            <div class="cs-scorecard-title-wrap">
              <span id="cs-scorecard-badge" class="cs-score-status ${report.passed ? 'is-pass' : 'is-fail'}">
                ${report.passedCount}/${report.totalChecks} Checks Passed
              </span>
              <span class="cs-score-meta">
                ${escapeHtml(sourceLabel)}${escapeHtml(repairLabel)}
              </span>
            </div>
            <div class="cs-score-metrics tabular-nums">
              ${escapeHtml(report.studyFit.estimatedHskBand)} · ${report.studyFit.knownPercent}% known · ${report.studyFit.iPlusOneCount} i+1 lines · ${report.coveragePercent}% target vocab
            </div>
          </div>
          <div class="cs-gate-grid">
            ${scorecardRows}
          </div>
        </div>

        <div class="cs-piece-header">
          <div>
            <h3 class="cs-piece-title">${escapeHtml(draft.title)}</h3>
            ${draft.titleEn ? `<p class="cs-piece-subtitle">${escapeHtml(draft.titleEn)}</p>` : ''}
          </div>
          <div class="cs-piece-meta tabular-nums">
            ${escapeHtml(CONTENT_FORMAT_LABELS[draft.format])} · ${draft.lines.length} lines${draft.bpm ? ` · ${draft.bpm} BPM` : ''}
          </div>
        </div>

        <div class="cs-handoff-bar">
          ${handoffActions}
        </div>

        <div class="cs-lines-list" id="cs-lines-list">
          ${linesHtml}
        </div>

        ${lrcBlock}
      </section>
    `;
  }

  private render() {
    if (!this.hostEl) return;
    this.hostEl.className = 'cs-shell';

    const resolvedHsk = this.hskTarget === 'auto' ? inferLearnerHskLevel() : this.hskTarget;

    const formatBtns = FORMAT_OPTIONS.map(
      (opt) => `
        <button
          type="button"
          class="cs-seg-btn ${this.format === opt.id ? 'is-active' : ''}"
          data-cs-format="${opt.id}"
          aria-pressed="${this.format === opt.id}"
        >${escapeHtml(opt.label)}</button>
      `
    ).join('');

    const hskBtns = HSK_OPTIONS.map(
      (opt) => `
        <button
          type="button"
          class="cs-choice-btn ${this.hskTarget === opt.value ? 'is-active' : ''}"
          data-cs-hsk="${String(opt.value)}"
          aria-pressed="${this.hskTarget === opt.value}"
        >${escapeHtml(opt.label)}${opt.value === 'auto' ? ` (${resolvedHsk})` : ''}</button>
      `
    ).join('');

    const lenBtns = LENGTH_OPTIONS.map(
      (len) => `
        <button
          type="button"
          class="cs-choice-btn ${this.length === len ? 'is-active' : ''}"
          data-cs-length="${len}"
          aria-pressed="${this.length === len}"
        >${escapeHtml(CONTENT_LENGTH_LABELS[len])}</button>
      `
    ).join('');

    const settingBtns = SETTING_OPTIONS.map(
      (st) => `
        <button
          type="button"
          class="cs-choice-btn ${this.setting === st ? 'is-active' : ''}"
          data-cs-setting="${st}"
          aria-pressed="${this.setting === st}"
        >${escapeHtml(CONTENT_SETTING_LABELS[st])}</button>
      `
    ).join('');

    const wordChips =
      this.targetWords.length > 0
        ? this.targetWords
            .map(
              (word) => `
                <span class="cs-word-chip" data-cs-word="${escapeHtml(word)}">
                  <span>${escapeHtml(word)}</span>
                  <button
                    type="button"
                    class="cs-word-chip-remove"
                    data-cs-remove-word="${escapeHtml(word)}"
                    aria-label="Remove target word ${escapeHtml(word)}"
                  >×</button>
                </span>
              `
            )
            .join('')
        : '<span class="cs-words-empty">No target words yet — tap “Use My Weakest FSRS Words” or add Hanzi below.</span>';

    this.hostEl.innerHTML = `
      <div class="cs-builder-card">
        <div class="cs-builder-head">
          <div>
            <h2 class="cs-builder-title">Parametric AI Content Studio</h2>
            <p class="cs-builder-sub">
              Generate PG-13 i+1 stories, dialogues, micro-news, or rhythmic vocabulary songs tuned to your exact target words. Every draft passes 4 automated quality checks before delivery.
            </p>
          </div>
        </div>

        <div class="cs-field-group">
          <div class="cs-field-label">Format</div>
          <div class="cs-segmented-4" role="group" aria-label="Content format">
            ${formatBtns}
          </div>
        </div>

        <div class="cs-two-col">
          <div class="cs-field-group">
            <div class="cs-field-label">HSK Level</div>
            <div class="cs-choice-row" role="group" aria-label="HSK level target">
              ${hskBtns}
            </div>
          </div>

          <div class="cs-field-group">
            <div class="cs-field-label">Length</div>
            <div class="cs-choice-row" role="group" aria-label="Content length">
              ${lenBtns}
            </div>
          </div>
        </div>

        <div class="cs-field-group">
          <div class="cs-field-label">Setting &amp; Mood</div>
          <div class="cs-choice-row" role="group" aria-label="Setting and mood">
            ${settingBtns}
          </div>
        </div>

        <div class="cs-field-group">
          <div class="cs-field-label-row">
            <span class="cs-field-label">Target Words (${this.targetWords.length}/12)</span>
            <button id="btn-cs-use-weak-words" type="button" class="cs-link-btn">
              Use My Weakest FSRS Words
            </button>
          </div>
          <div id="cs-target-words-list" class="cs-word-chips" aria-label="Target Mandarin words">
            ${wordChips}
          </div>
          <div class="cs-add-word-row">
            <input
              id="input-cs-custom-word"
              type="text"
              class="cs-text-input"
              value="${escapeHtml(this.customWordDraft)}"
              placeholder="Add Hanzi words (e.g. 决定, 习惯)..."
              aria-label="Add custom Mandarin target words"
            />
            <button id="btn-cs-add-word" type="button" class="cs-btn">Add</button>
          </div>
        </div>

        ${this.errorMessage ? `<div class="cs-banner is-error" role="alert">${escapeHtml(this.errorMessage)}</div>` : ''}
        ${this.statusNotice ? `<div class="cs-banner is-info" role="status">${escapeHtml(this.statusNotice)}</div>` : ''}

        <div class="cs-generate-row">
          <button id="btn-cs-generate" type="button" class="cs-btn cs-btn-primary cs-btn-generate" ${this.generating ? 'disabled' : ''}>
            ${this.generating ? 'Generating & Running 4 Quality Checks...' : 'Generate & Run Quality Checks'}
          </button>
        </div>
      </div>

      ${this.renderResultHtml()}
    `;
  }
}
