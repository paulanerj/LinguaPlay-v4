/**
 * PURPOSE: Word Study, Character Writing Lab & Acoustic Pitch-Tracking Shadowing Controller (Tab 2 — Phases 4, 9, 12 & 13).
 * WHY THIS EXISTS: Renders deep dictionary breakdown, Mandarin 5-level Tone Contour SVG,
 *                  Radical/Component Decomposition + Tianzige Finger-Draw Writing Lab,
 *                  Grammar context, Phrase Explorer, and live YIN F0 Pitch-Tracking Shadowing Diagnostics.
 */

import { AppState } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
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
  extractChineseCharacters
} from '../engine/characterBreakdown.ts';
import {
  detectPitchHz,
  evaluatePitchSamples,
  PitchDiagnosticReport,
  PitchSample
} from '../engine/pitchTracker.ts';
import { WritingLabWidget } from './writingLabWidget.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface WordStudyActions {
  onSpeakText: (text: string) => void;
  onReplayInterval: (start: number, end: number) => void;
  onReplayActive: () => void;
  onToggleSave: (token: string) => void;
  onSelectToken: (token: string) => void;
  onJumpToSubtitle: (subtitleId: number | string) => void;
  onReviewAccept: () => void;
  onReviewDecline: () => void;
  onReviewGotIt: (token: string) => void;
  onReviewStillLearning: (token: string) => void;
  onReviewSkip: () => void;
}

export class WordStudyController {
  private focusPanel: HTMLElement | null;
  private explorerEl: HTMLElement | null;
  private explorerContent: HTMLElement | null;
  private actions: WordStudyActions;

  // Phase 12: Character Writing Lab
  private writingLab = new WritingLabWidget();
  private selectedChar = '';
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

  constructor(actions: WordStudyActions) {
    this.actions = actions;
    this.focusPanel = document.getElementById('focus-panel');
    this.explorerEl = document.getElementById('phrase-explorer');
    this.explorerContent = document.getElementById('phrase-explorer-content');

    document.getElementById('btn-close-explorer')?.addEventListener('click', () => {
      this.explorerEl?.classList.add('hidden');
    });

    this.bindDelegatedEvents();
  }

  private bindDelegatedEvents() {
    this.focusPanel?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const saveBtn = target.closest<HTMLElement>('#btn-save-word');
      if (saveBtn?.dataset.token) {
        this.actions.onToggleSave(saveBtn.dataset.token);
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

      // Phase 12 Writing Lab Controls
      const charTab = target.closest<HTMLElement>('[data-writing-char]');
      if (charTab?.dataset.writingChar) {
        this.selectWritingCharacter(charTab.dataset.writingChar);
        return;
      }
      if (target.closest('#btn-writing-animate')) {
        this.writingLab.playStrokeAnimation();
        return;
      }
      if (target.closest('#btn-writing-guide')) {
        const btn = target.closest<HTMLElement>('#btn-writing-guide');
        const visible = this.writingLab.toggleGuide();
        if (btn) {
          btn.setAttribute('aria-pressed', String(visible));
          btn.classList.toggle('is-active', visible);
        }
        return;
      }
      if (target.closest('#btn-writing-undo')) {
        this.writingLab.undo();
        return;
      }
      if (target.closest('#btn-writing-clear')) {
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

      const exploreBtn = target.closest<HTMLElement>('[data-open-explorer]');
      if (exploreBtn?.dataset.openExplorer) {
        this.renderPhraseExplorer(exploreBtn.dataset.openExplorer);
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
    this.focusPanel?.querySelectorAll<HTMLElement>('[data-writing-char]').forEach((btn) => {
      const active = btn.dataset.writingChar === char;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const infoWrap = document.getElementById('writing-char-info');
    const analysis = analyzeCharacter(char);
    if (infoWrap) {
      infoWrap.innerHTML = this.renderCharacterMetaHtml(analysis);
    }

    const animateBtn = document.getElementById('btn-writing-animate');
    animateBtn?.classList.toggle('hidden', analysis.strokePaths.length === 0);

    const canvas = document.getElementById('writing-lab-canvas') as HTMLCanvasElement | null;
    if (canvas) {
      this.mountWritingCanvas(canvas, char, analysis.strokesCount);
    }
  }

  private mountWritingCanvas(canvas: HTMLCanvasElement, char: string, targetStrokes: number) {
    const counterEl = document.getElementById('writing-stroke-count');
    const updateCounter = (drawn: number) => {
      if (!counterEl) return;
      counterEl.textContent =
        targetStrokes > 0 ? `${drawn} / ${targetStrokes} strokes` : `${drawn} strokes`;
    };
    updateCounter(0);
    this.writingLab.mount(canvas, char, updateCounter);
  }

  private renderCharacterMetaHtml(analysis: ReturnType<typeof analyzeCharacter>): string {
    return `
      <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[var(--text-secondary)]">
        <span>Radical <strong class="font-[var(--font-cjk)] text-[var(--accent-primary)]">${escapeHtml(analysis.radical)}</strong> (${escapeHtml(analysis.radicalMeaning)})</span>
        <span aria-hidden="true">·</span>
        <span>${escapeHtml(analysis.structure)}</span>
        ${analysis.strokesCount > 0 ? `<span aria-hidden="true">·</span><span class="font-mono tabular-nums">${analysis.strokesCount} strokes</span>` : ''}
      </div>
      <div class="flex flex-wrap gap-1.5 mt-2">
        ${analysis.components
          .map(
            (c) => `
            <span class="inline-flex items-baseline gap-1 text-xs text-[var(--text-secondary)] px-2 py-0.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-subtle)]">
              <strong class="font-[var(--font-cjk)] text-sm text-[var(--text-primary)]">${escapeHtml(c.glyph)}</strong>
              <span class="text-[11px] text-[var(--text-muted)]">${escapeHtml(c.meaning)}</span>
            </span>
          `
          )
          .join('')}
      </div>
      <p class="text-xs text-[var(--text-muted)] mt-2 mb-0 leading-relaxed">${escapeHtml(analysis.etymology)}</p>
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
    if (!this.focusPanel) return;

    const token = state.selectedToken;
    const scriptMode = getRendererScriptMode();
    const reviewHtml = this.buildGuidedReviewHtml(state);

    if (!token) {
      this.activeClipDurationSec = null;
      this.currentTargetPinyin = '';
      this.lastRenderedToken = null;
      this.focusPanel.innerHTML = `
        ${reviewHtml}
        <div class="flex flex-col items-center justify-center text-center py-10 px-4">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">Select any word to study it in depth</p>
          <p class="text-xs text-[var(--text-muted)] mt-1.5 max-w-[30ch] leading-relaxed m-0">
            Tap any word in the video subtitles or transcript to inspect its tone contour, character radicals, finger-draw writing lab, and F0 pitch shadowing diagnostics.
          </p>
        </div>
      `;
      return;
    }

    if (token !== this.lastRenderedToken) {
      this.lastRenderedToken = token;
      this.lastPitchReport = null;
      this.selectedChar = '';
      if (this.abCompareTimer !== null) {
        clearTimeout(this.abCompareTimer);
        this.abCompareTimer = null;
      }
    }

    const lookup = dictionaryEngine.getEntry(token);
    const entry = lookup.entry;
    const isSaved = state.savedWords.has(token);
    const heatLabel = getHeatLabel(token, state.savedWords);
    const isSuggested = token === state.lastAttentionTarget;
    const displayToken = formatScriptText(token, scriptMode);
    const sandhi = entry ? detectToneSandhi(token, entry.pinyin) : null;
    const contourPinyin = sandhi ? sandhi.spokenPinyin : entry?.pinyin || '';
    this.currentTargetPinyin = contourPinyin;
    const contourSvg = contourPinyin ? renderToneContourSVG(contourPinyin) : '';

    const chars = extractChineseCharacters(displayToken);
    if (chars.length > 0 && !chars.includes(this.selectedChar)) {
      this.selectedChar = chars[0];
    }
    const activeCharAnalysis = this.selectedChar ? analyzeCharacter(this.selectedChar) : null;

    const metaItems: string[] = [];
    if (heatLabel && heatLabel !== 'None') metaItems.push(heatLabel);
    if (entry?.hsk) metaItems.push(`HSK ${entry.hsk}`);
    if (entry?.pos && entry.pos !== 'unknown') metaItems.push(entry.pos);

    const examples = state.subtitles.filter((s) => s.text.includes(token)).slice(0, 2);
    const firstExample = examples[0] || null;
    this.activeClipDurationSec = firstExample ? Math.max(0.5, firstExample.end - firstExample.start) : null;
    const trans = firstExample ? getSentenceTranslation(firstExample) : null;
    const patterns = firstExample ? detectGrammarPatterns(firstExample.text) : [];

    this.focusPanel.innerHTML = `
      ${reviewHtml}
      <div class="study-section">
        ${isSuggested ? '<div class="text-xs font-medium text-[var(--accent-primary)] mb-1">Recommended focus</div>' : ''}
        <div class="flex items-start justify-between gap-3">
          <div>
            <h2 class="study-word-headline m-0">${escapeHtml(displayToken)}</h2>
            ${entry ? `<div class="study-word-pinyin">${escapeHtml(entry.pinyin)}</div>` : ''}
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button type="button" class="studio-icon-btn" data-study-speak="${escapeHtml(token)}" aria-label="Pronounce ${escapeHtml(displayToken)}" title="Pronounce word">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            </button>
            <button id="btn-save-word" type="button" class="save-btn ${isSaved ? 'saved' : ''}" data-token="${escapeHtml(token)}" aria-pressed="${isSaved}">
              ${isSaved ? 'Saved' : 'Save'}
            </button>
          </div>
        </div>

        ${
          contourSvg
            ? `
            <div class="mt-3 p-3 rounded-[var(--radius-md)] bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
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
            : ''
        }

        ${
          entry
            ? `<p class="study-word-meaning mb-0">${escapeHtml(entry.meaning)}</p>`
            : `<p class="text-sm text-[var(--text-muted)] mt-2 mb-0">No direct dictionary entry found. Try inspecting individual characters below.</p>`
        }

        ${
          metaItems.length > 0
            ? `<div class="metadata-line">${metaItems
                .map((m) => `<span>${escapeHtml(m)}</span>`)
                .join('<span aria-hidden="true">·</span>')}</div>`
            : ''
        }

        ${
          entry
            ? `<div class="mt-3">
                 <button type="button" class="studio-btn studio-btn-ghost text-xs px-3 py-1.5 min-h-[38px]" data-open-explorer="${escapeHtml(token)}">
                   Open Phrase Explorer
                 </button>
               </div>`
            : ''
        }
      </div>

      ${
        activeCharAnalysis
          ? `
          <div class="study-section">
            <div class="flex items-center justify-between gap-2 mb-2.5">
              <h3 class="study-section-title m-0">Character &amp; Writing Lab</h3>
              <span id="writing-stroke-count" class="text-xs font-mono tabular-nums text-[var(--text-muted)]">0 strokes</span>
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

            <div class="flex flex-col items-center gap-2.5">
              <canvas
                id="writing-lab-canvas"
                class="writing-lab-canvas"
                width="216"
                height="216"
                aria-label="Practice writing ${escapeHtml(activeCharAnalysis.char)}"
              ></canvas>
              <div class="flex flex-wrap items-center justify-center gap-1.5 w-full">
                <button
                  id="btn-writing-animate"
                  type="button"
                  class="studio-btn studio-btn-primary text-xs px-3 min-h-[38px] ${activeCharAnalysis.strokePaths.length === 0 ? 'hidden' : ''}"
                >
                  Stroke Order
                </button>
                <button
                  id="btn-writing-guide"
                  type="button"
                  class="studio-btn text-xs px-3 min-h-[38px] ${this.writingLab.isGuideVisible() ? 'is-active' : ''}"
                  aria-pressed="${this.writingLab.isGuideVisible()}"
                >
                  Guide
                </button>
                <button id="btn-writing-undo" type="button" class="studio-btn text-xs px-3 min-h-[38px]">
                  Undo
                </button>
                <button id="btn-writing-clear" type="button" class="studio-btn studio-btn-ghost text-xs px-3 min-h-[38px]">
                  Clear
                </button>
              </div>
            </div>
          </div>
        `
          : ''
      }

      <div class="study-section">
        <div class="flex items-center justify-between gap-2 mb-2">
          <h3 class="study-section-title m-0">Acoustic Pitch &amp; Shadowing Lab</h3>
          <span id="live-pitch-hz" class="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            ${this.activeClipDurationSec ? `Native ${this.activeClipDurationSec.toFixed(1)}s` : 'Ready'}
          </span>
        </div>
        <canvas id="shadow-waveform" width="320" height="44" class="shadow-waveform-canvas mb-2.5"></canvas>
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
                  <button id="btn-study-trans-toggle" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[32px]">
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
                <button type="button" class="studio-btn min-h-[42px]" data-study-speak="${escapeHtml(firstExample.text)}">
                  Speak Sentence
                </button>
                <button
                  type="button"
                  class="studio-btn min-h-[42px]"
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
    `;

    // Mount interactive Tianzige canvas after DOM paint
    if (activeCharAnalysis) {
      const canvas = document.getElementById('writing-lab-canvas') as HTMLCanvasElement | null;
      if (canvas) {
        this.mountWritingCanvas(canvas, activeCharAnalysis.char, activeCharAnalysis.strokesCount);
      }
    }
  }

  renderPhraseExplorer(token: string) {
    if (!this.explorerEl || !this.explorerContent) return;

    const entry = dictionaryEngine.getEntry(token).entry;
    if (!entry) {
      this.explorerEl.classList.add('hidden');
      return;
    }

    const scriptMode = getRendererScriptMode();
    this.explorerEl.classList.remove('hidden');

    const examples =
      token === '不用'
        ? [
            { zh: '你不用担心。', en: "You don't need to worry." },
            { zh: '今天不用上班。', en: 'No need to work today.' },
            { zh: '你不用等我。', en: "You don't need to wait for me." }
          ]
        : [
            { zh: `${token}很好。`, en: `${token} is very good.` },
            { zh: `我喜欢${token}。`, en: `I like ${token}.` },
            { zh: `你觉得${token}怎么样？`, en: `What do you think about ${token}?` }
          ];

    const related = ['不需要', '没必要', '不必', '可以', '应该']
      .filter((w) => w !== token)
      .slice(0, 4);

    const note =
      entry.pos === 'verb'
        ? `“${formatScriptText(token, scriptMode)}” functions as a verb phrase in spoken Mandarin.`
        : `“${formatScriptText(token, scriptMode)}” appears frequently in everyday conversational Mandarin.`;

    this.explorerContent.innerHTML = `
      <div class="flex flex-col gap-4">
        <div class="study-card-subtle">
          <div class="flex items-start justify-between gap-2">
            <div>
              <div class="font-[var(--font-cjk)] text-xl font-bold text-[var(--text-primary)]">${escapeHtml(formatScriptText(token, scriptMode))}</div>
              <div class="text-sm text-[var(--accent-primary)] mt-0.5">${escapeHtml(entry.pinyin)}</div>
            </div>
            <button type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[36px]" data-explorer-speak="${escapeHtml(token)}">
              Pronounce
            </button>
          </div>
          <p class="text-sm text-[var(--text-secondary)] mt-2 mb-0">${escapeHtml(entry.meaning)}</p>
        </div>

        <div class="flex flex-col gap-2">
          <div class="text-xs font-medium text-[var(--text-muted)]">Practice Examples</div>
          ${examples
            .map(
              (ex) => `
              <div class="study-card-subtle flex items-start justify-between gap-2">
                <div>
                  <div class="font-[var(--font-cjk)] text-base text-[var(--text-primary)]">${escapeHtml(formatScriptText(ex.zh, scriptMode))}</div>
                  <div class="text-xs text-[var(--text-muted)] mt-0.5">${escapeHtml(ex.en)}</div>
                </div>
                <button type="button" class="studio-icon-btn w-[38px] h-[38px]" data-explorer-speak="${escapeHtml(ex.zh)}" aria-label="Pronounce example">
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
          <div class="text-xs font-medium text-[var(--text-muted)] mb-2">Related Expressions</div>
          <div class="flex flex-wrap gap-2">
            ${related
              .map(
                (word) =>
                  `<button type="button" class="related-word-btn" data-explorer-word="${escapeHtml(word)}">${escapeHtml(formatScriptText(word, scriptMode))}</button>`
              )
              .join('')}
          </div>
        </div>
      </div>
    `;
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
