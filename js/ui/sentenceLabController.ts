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
import { formatTimestamp, getRendererScriptMode, getSubtitleTokens } from '../subtitleRenderer.ts';
import {
  detectGrammarPatterns,
  findSubtitlesMatchingPattern,
  formatScriptText,
  GrammarPatternMatch
} from '../engine/linguisticAnalyzer.ts';
import { getSentenceTranslation } from './translationService.ts';
import { DictationGradeResult, gradeDictation } from '../engine/dictationGrader.ts';
import {
  detectPitchHz,
  evaluatePitchSamples,
  PitchDiagnosticReport,
  PitchSample
} from '../engine/pitchTracker.ts';
import { progressStore } from '../engine/progressStore.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import { pauseActiveExternalAdapter, seekActiveExternalAdapter } from '../engineLoop.ts';
import { soundEffects } from './soundEffects.ts';

export type LabSubMode = 'builder' | 'cloze' | 'dictate' | 'shadow' | 'grammar';

export interface SentenceLabActions {
  onSpeakText: (text: string, rate?: number) => void;
  onReplaySubtitle: (subtitle: Subtitle) => void;
  onNextSubtitle: () => void;
  onPauseVideo: () => void;
  onInspectToken: (token: string) => void;
  onJumpToSubtitle?: (subtitle: Subtitle) => void;
  getAllSubtitles?: () => Subtitle[];
}

const FALLBACK_DISTRACTORS = ['准备', '方便', '希望', '一起', '觉得', '不用', '喜欢', '非常', '可以', '附近'];

export class SentenceLabController {
  private workspace: HTMLElement | null;
  private analysisEl: HTMLElement | null;
  private feedbackEl: HTMLElement | null;
  private builderTargetEl: HTMLElement | null;
  private builderHintEl: HTMLElement | null;
  private btnStructure: HTMLElement | null;
  private builderWrap: HTMLElement | null;
  private clozeWrap: HTMLElement | null;
  private dictateWrap: HTMLElement | null;
  private shadowWrap: HTMLElement | null;
  private grammarWrap: HTMLElement | null;
  private actions: SentenceLabActions;

  private activeSubtitle: Subtitle | null = null;
  private originalTokens: string[] = [];
  private showStructure = false;
  private builderShowMeaning = true;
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

  // Phase 29 Interactive Sentence Shadowing Studio state
  private shadowShowPinyin = true;
  private shadowRecording = false;
  private shadowMediaRecorder: MediaRecorder | null = null;
  private shadowAudioChunks: Blob[] = [];
  private shadowAudioUrl: string | null = null;
  private shadowAudioCtx: AudioContext | null = null;
  private shadowAnalyser: AnalyserNode | null = null;
  private shadowRaf: number | null = null;
  private shadowStream: MediaStream | null = null;
  private shadowSamples: PitchSample[] = [];
  private shadowReport: PitchDiagnosticReport | null = null;
  private shadowRecordStartMs = 0;
  private shadowLastDurationSec: number | null = null;
  private shadowError = '';
  private shadowAbTimer: ReturnType<typeof setTimeout> | null = null;
  private shadowCompletedIds: Set<number> = new Set();

  // Phase 42: Lesson Grammar Reference Index state
  private grammarLevelFilter: 'all' | 'hsk12' | 'hsk34' | 'hsk56' = 'all';
  private grammarExpandedPatternId: string | null = null;

  constructor(actions: SentenceLabActions) {
    this.actions = {
      ...actions,
      onReplaySubtitle: (subtitle) => {
        actions.onReplaySubtitle(subtitle);
        seekActiveExternalAdapter(subtitle.start, { end: subtitle.end, play: true });
      },
      onPauseVideo: () => {
        actions.onPauseVideo();
        pauseActiveExternalAdapter();
      },
      onJumpToSubtitle: actions.onJumpToSubtitle
        ? (subtitle) => {
            actions.onJumpToSubtitle?.(subtitle);
            seekActiveExternalAdapter(subtitle.start);
          }
        : undefined
    };
    this.workspace = document.getElementById('sentence-lab-workspace');
    this.analysisEl = document.getElementById('sentence-analysis');
    this.feedbackEl = document.getElementById('sentence-lab-feedback');
    this.builderTargetEl = document.getElementById('lab-builder-target');
    this.builderHintEl = document.getElementById('lab-builder-hint');
    this.btnStructure = document.getElementById('btn-lab-structure');
    this.builderWrap = document.getElementById('lab-mode-builder');
    this.clozeWrap = document.getElementById('lab-mode-cloze');
    this.dictateWrap = document.getElementById('lab-mode-dictate');
    this.shadowWrap = document.getElementById('lab-mode-shadow');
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
      if (sentence) this.actions.onSpeakText(sentence, 1);
    });

    document.getElementById('btn-lab-tts-slow')?.addEventListener('click', () => {
      const sentence =
        this.subMode === 'builder'
          ? this.getCurrentOrder().join('')
          : this.activeSubtitle?.text || '';
      if (sentence) this.actions.onSpeakText(sentence, 0.7);
    });

    document.getElementById('btn-lab-replay')?.addEventListener('click', () => {
      if (this.activeSubtitle) {
        this.actions.onReplaySubtitle(this.activeSubtitle);
      }
    });

    document.getElementById('btn-lab-next')?.addEventListener('click', () => {
      this.actions.onNextSubtitle();
    });

    document.getElementById('btn-lab-reset')?.addEventListener('click', () => {
      this.isShuffled = false;
      this.builderHintEl?.classList.remove('hidden');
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
      this.builderHintEl?.classList.add('hidden');
      this.updateOrderFeedback();
    });

    this.builderTargetEl?.addEventListener('click', (e) => {
      if ((e.target as HTMLElement).closest('#btn-lab-toggle-meaning')) {
        this.builderShowMeaning = !this.builderShowMeaning;
        soundEffects.play('tap', true);
        this.renderBuilderTarget(this.activeSubtitle);
      }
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
        const expected = this.originalTokens[this.clozeTargetIndex];
        soundEffects.play(this.clozeAnswered === expected ? 'success' : 'error', true);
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

    // Phase 29 Sentence Shadowing Studio delegated interactions
    this.shadowWrap?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!this.activeSubtitle) return;

      if (target.closest('#btn-shadow-clip')) {
        this.actions.onReplaySubtitle(this.activeSubtitle);
        return;
      }
      if (target.closest('#btn-shadow-slow')) {
        this.actions.onSpeakText(this.activeSubtitle.text, 0.72);
        return;
      }
      if (target.closest('#btn-shadow-toggle-pinyin')) {
        this.shadowShowPinyin = !this.shadowShowPinyin;
        soundEffects.play('tap', true);
        this.renderShadow(this.activeSubtitle);
        return;
      }
      if (target.closest('#btn-shadow-record')) {
        if (this.shadowRecording) {
          this.stopShadowRecording();
        } else {
          void this.startShadowRecording();
        }
        return;
      }
      if (target.closest('#btn-shadow-play-mine')) {
        this.playMyShadowRecording();
        return;
      }
      if (target.closest('#btn-shadow-ab')) {
        this.runShadowABCompare();
        return;
      }
      if (target.closest('#btn-shadow-next')) {
        this.actions.onNextSubtitle();
        return;
      }
    });

    // Phase 30 & 42 Grammar Reference & Lesson Index delegated interactions
    this.grammarWrap?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const levelBtn = target.closest<HTMLElement>('[data-grammar-level-filter]');
      if (levelBtn?.dataset.grammarLevelFilter) {
        this.grammarLevelFilter = levelBtn.dataset.grammarLevelFilter as 'all' | 'hsk12' | 'hsk34' | 'hsk56';
        soundEffects.play('tab', true);
        this.renderGrammar(this.activeSubtitle);
        return;
      }

      const toggleBtn = target.closest<HTMLElement>('[data-grammar-toggle-id]');
      if (toggleBtn?.dataset.grammarToggleId) {
        const pid = toggleBtn.dataset.grammarToggleId;
        this.grammarExpandedPatternId = this.grammarExpandedPatternId === pid ? null : pid;
        soundEffects.play('tap', true);
        this.renderGrammar(this.activeSubtitle);
        return;
      }

      const speakBtn = target.closest<HTMLElement>('[data-grammar-speak]');
      if (speakBtn?.dataset.grammarSpeak) {
        this.actions.onSpeakText(speakBtn.dataset.grammarSpeak, 0.9);
        return;
      }
      const jumpBtn = target.closest<HTMLElement>('[data-grammar-jump-id]');
      if (jumpBtn?.dataset.grammarJumpId) {
        const jumpId = Number(jumpBtn.dataset.grammarJumpId);
        const all = this.actions.getAllSubtitles?.() || [];
        const match = all.find((s) => s.id === jumpId);
        if (match) {
          soundEffects.play('tap', true);
          this.actions.onJumpToSubtitle?.(match);
        }
      }
    });
  }

  private getSentencePinyin(subtitle: Subtitle): string {
    return getSubtitleTokens(subtitle)
      .map((t) => dictionaryEngine.getEntry(t).entry?.pinyin || '')
      .filter(Boolean)
      .join(' ');
  }

  private cleanupShadowRecording(clearAudio = false) {
    if (this.shadowAbTimer) {
      clearTimeout(this.shadowAbTimer);
      this.shadowAbTimer = null;
    }
    if (this.shadowRaf !== null) {
      cancelAnimationFrame(this.shadowRaf);
      this.shadowRaf = null;
    }
    if (this.shadowMediaRecorder && this.shadowMediaRecorder.state !== 'inactive') {
      try {
        this.shadowMediaRecorder.stop();
      } catch {
        // Ignore
      }
    }
    this.shadowMediaRecorder = null;
    if (this.shadowStream) {
      this.shadowStream.getTracks().forEach((t) => t.stop());
      this.shadowStream = null;
    }
    if (this.shadowAudioCtx) {
      void this.shadowAudioCtx.close().catch(() => {});
      this.shadowAudioCtx = null;
      this.shadowAnalyser = null;
    }
    this.shadowRecording = false;
    if (clearAudio && this.shadowAudioUrl) {
      URL.revokeObjectURL(this.shadowAudioUrl);
      this.shadowAudioUrl = null;
    }
  }

  private async startShadowRecording() {
    if (!this.activeSubtitle) return;
    this.actions.onPauseVideo();
    this.cleanupShadowRecording(true);
    this.shadowError = '';
    this.shadowReport = null;
    this.shadowSamples = [];
    this.shadowAudioChunks = [];

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.shadowError = 'Microphone capture is not supported in this browser.';
      this.renderShadow(this.activeSubtitle);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.shadowStream = stream;

      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.shadowAudioCtx = new AudioCtx();
      const source = this.shadowAudioCtx.createMediaStreamSource(stream);
      this.shadowAnalyser = this.shadowAudioCtx.createAnalyser();
      this.shadowAnalyser.fftSize = 2048;
      source.connect(this.shadowAnalyser);

      if (typeof MediaRecorder !== 'undefined') {
        this.shadowMediaRecorder = new MediaRecorder(stream);
        this.shadowMediaRecorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) this.shadowAudioChunks.push(ev.data);
        };
        this.shadowMediaRecorder.onstop = () => {
          if (this.shadowAudioChunks.length > 0) {
            const blob = new Blob(this.shadowAudioChunks, { type: this.shadowAudioChunks[0].type || 'audio/webm' });
            if (this.shadowAudioUrl) URL.revokeObjectURL(this.shadowAudioUrl);
            this.shadowAudioUrl = URL.createObjectURL(blob);
          }
          if (this.activeSubtitle) {
            this.renderShadow(this.activeSubtitle);
          }
        };
        this.shadowMediaRecorder.start();
      }

      this.shadowRecording = true;
      this.shadowRecordStartMs = performance.now();
      soundEffects.play('toggleOn', true);
      this.renderShadow(this.activeSubtitle);
      this.startShadowWaveformLoop();
    } catch {
      this.shadowError = 'Microphone access was denied. Enable mic permission to shadow aloud.';
      this.cleanupShadowRecording(false);
      this.renderShadow(this.activeSubtitle);
    }
  }

  private startShadowWaveformLoop() {
    const buffer = new Float32Array(2048);
    let lastPitchSampleMs = 0;

    const tick = () => {
      if (!this.shadowRecording || !this.shadowAnalyser || !this.shadowAudioCtx) return;

      this.shadowAnalyser.getFloatTimeDomainData(buffer);
      const now = performance.now();

      if (now - lastPitchSampleMs >= 45) {
        lastPitchSampleMs = now;
        const { hz, rms } = detectPitchHz(buffer, this.shadowAudioCtx.sampleRate);
        this.shadowSamples.push({ timeMs: now - this.shadowRecordStartMs, hz, rms });
      }

      const canvas = document.getElementById('lab-shadow-waveform') as HTMLCanvasElement | null;
      if (canvas) {
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const w = canvas.width;
          const h = canvas.height;
          ctx.clearRect(0, 0, w, h);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          const step = Math.max(1, Math.floor(buffer.length / w));
          for (let x = 0; x < w; x++) {
            const v = buffer[x * step] ?? 0;
            const y = h / 2 + v * (h * 0.44);
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
      }

      // Auto-stop after 12 seconds to protect battery/memory
      if (now - this.shadowRecordStartMs > 12000) {
        this.stopShadowRecording();
        return;
      }

      this.shadowRaf = requestAnimationFrame(tick);
    };

    this.shadowRaf = requestAnimationFrame(tick);
  }

  private stopShadowRecording() {
    if (!this.shadowRecording) return;
    const elapsedSec = Math.max(0.2, (performance.now() - this.shadowRecordStartMs) / 1000);
    this.shadowLastDurationSec = elapsedSec;

    if (this.shadowRaf !== null) {
      cancelAnimationFrame(this.shadowRaf);
      this.shadowRaf = null;
    }
    this.shadowRecording = false;

    const recorder = this.shadowMediaRecorder;
    this.shadowMediaRecorder = null;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        // Ignore
      }
    }
    if (this.shadowStream) {
      this.shadowStream.getTracks().forEach((t) => t.stop());
      this.shadowStream = null;
    }
    if (this.shadowAudioCtx) {
      void this.shadowAudioCtx.close().catch(() => {});
      this.shadowAudioCtx = null;
      this.shadowAnalyser = null;
    }

    if (this.activeSubtitle) {
      const targetPinyin = this.getSentencePinyin(this.activeSubtitle);
      this.shadowReport = evaluatePitchSamples(this.shadowSamples, targetPinyin);
      if (this.shadowReport.toneScore >= 55) {
        soundEffects.play('success', true);
        if (!this.shadowCompletedIds.has(this.activeSubtitle.id)) {
          this.shadowCompletedIds.add(this.activeSubtitle.id);
          progressStore.recordReview();
        }
      } else {
        soundEffects.play('toggleOff', true);
      }
      this.renderShadow(this.activeSubtitle);
    }
  }

  private playMyShadowRecording() {
    if (!this.shadowAudioUrl) return;
    const audio = new Audio(this.shadowAudioUrl);
    void audio.play().catch(() => {});
  }

  private runShadowABCompare() {
    if (!this.activeSubtitle || !this.shadowAudioUrl) return;
    if (this.shadowAbTimer) clearTimeout(this.shadowAbTimer);
    this.actions.onReplaySubtitle(this.activeSubtitle);
    const clipMs = Math.min(6000, Math.max(1200, (this.activeSubtitle.end - this.activeSubtitle.start) * 1000));
    this.shadowAbTimer = setTimeout(() => {
      this.playMyShadowRecording();
    }, clipMs + 350);
  }

  private checkDictation() {
    if (!this.activeSubtitle) return;
    const input = document.getElementById('dictation-input') as HTMLInputElement | null;
    if (input) {
      this.dictationDraft = input.value;
    }
    this.dictationGrade = gradeDictation(this.activeSubtitle, this.dictationDraft);

    if (this.dictationGrade.isComplete) {
      soundEffects.play('success', true);
      if (!this.dictationCompletedIds.has(this.activeSubtitle.id)) {
        this.dictationCompletedIds.add(this.activeSubtitle.id);
        progressStore.recordReview();
      }
    } else {
      soundEffects.play('error', true);
    }
    this.renderDictate(this.activeSubtitle, true);
  }

  private syncSubModeVisibility() {
    if (this.subMode !== 'shadow' && this.shadowRecording) {
      this.stopShadowRecording();
    }
    this.builderWrap?.classList.toggle('hidden', this.subMode !== 'builder');
    this.clozeWrap?.classList.toggle('hidden', this.subMode !== 'cloze');
    this.dictateWrap?.classList.toggle('hidden', this.subMode !== 'dictate');
    this.shadowWrap?.classList.toggle('hidden', this.subMode !== 'shadow');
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
      this.cleanupShadowRecording(true);
      this.shadowReport = null;
      this.shadowLastDurationSec = null;
      this.shadowError = '';
    }

    this.syncSubModeVisibility();
    this.renderBuilder(subtitle);
    this.renderCloze(subtitle);
    this.renderDictate(subtitle);
    this.renderShadow(subtitle);
    this.renderGrammar(subtitle);
  }

  private renderBuilderTarget(subtitle: Subtitle | null) {
    if (!this.builderTargetEl) return;
    if (!subtitle) {
      this.builderTargetEl.classList.add('hidden');
      this.builderTargetEl.innerHTML = '';
      return;
    }

    const natural = getSentenceTranslation(subtitle).natural;
    this.builderTargetEl.classList.remove('hidden');
    this.builderTargetEl.innerHTML = `
      <div class="min-w-0 flex-1">
        <div class="text-[11px] font-medium text-[var(--text-muted)]">Target Meaning</div>
        <div class="text-sm text-[var(--text-primary)] leading-snug mt-0.5 ${this.builderShowMeaning ? '' : 'italic text-[var(--text-muted)]'}">
          ${this.builderShowMeaning ? escapeHtml(natural) : 'Hidden (hard mode)'}
        </div>
      </div>
      <button
        id="btn-lab-toggle-meaning"
        type="button"
        class="studio-icon-btn w-[36px] h-[36px] shrink-0"
        aria-pressed="${!this.builderShowMeaning}"
        aria-label="${this.builderShowMeaning ? 'Hide English meaning' : 'Show English meaning'}"
        title="${this.builderShowMeaning ? 'Hide English (hard mode)' : 'Show English meaning'}"
      >
        ${
          this.builderShowMeaning
            ? `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`
            : `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`
        }
      </button>
    `;
  }

  private renderBuilder(subtitle: Subtitle | null) {
    if (!this.workspace) return;
    const scriptMode = getRendererScriptMode();
    this.renderBuilderTarget(subtitle);
    this.builderHintEl?.classList.toggle('hidden', !subtitle || this.isShuffled);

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

  private renderShadow(subtitle: Subtitle | null) {
    if (!this.shadowWrap) return;
    if (!subtitle) {
      this.shadowWrap.innerHTML = `<p class="text-xs text-[var(--text-muted)] m-0">Select any subtitle line to practice speaking and tone shadowing.</p>`;
      return;
    }

    const scriptMode = getRendererScriptMode();
    const translation = getSentenceTranslation(subtitle);
    const pinyinLine = this.getSentencePinyin(subtitle);
    const clipDurSec = Math.max(0.5, subtitle.end - subtitle.start);
    const report = this.shadowReport;

    const scoreColor =
      report && report.toneScore >= 80
        ? 'text-[var(--status-success)]'
        : report && report.toneScore >= 60
        ? 'text-[var(--accent-primary)]'
        : 'text-[var(--status-warning)]';

    this.shadowWrap.innerHTML = `
      <div class="flex flex-col gap-3">
        <div class="study-card-subtle flex flex-col gap-2">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-medium text-[var(--text-muted)]">Sentence Shadowing Studio</span>
            <button id="btn-shadow-toggle-pinyin" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[30px]">
              ${this.shadowShowPinyin ? 'Hide Pinyin' : 'Show Pinyin'}
            </button>
          </div>
          <div class="font-[var(--font-cjk)] text-xl font-semibold leading-relaxed text-[var(--text-primary)]">
            ${escapeHtml(formatScriptText(subtitle.text, scriptMode))}
          </div>
          ${
            this.shadowShowPinyin && pinyinLine
              ? `<div class="text-xs text-[var(--accent-primary)] leading-relaxed">${escapeHtml(pinyinLine)}</div>`
              : ''
          }
          <div class="text-xs text-[var(--text-secondary)] pt-1 border-t border-[var(--border-subtle)]">
            ${escapeHtml(translation.natural)}
          </div>
        </div>

        <!-- Listen & Record Controls -->
        <div class="grid grid-cols-2 gap-2">
          <button id="btn-shadow-clip" type="button" class="studio-btn min-h-[44px] text-xs">
            Listen Native (${clipDurSec.toFixed(1)}s)
          </button>
          <button id="btn-shadow-slow" type="button" class="studio-btn min-h-[44px] text-xs">
            Slow Guide 0.7x
          </button>
        </div>

        <button
          id="btn-shadow-record"
          type="button"
          class="studio-btn ${this.shadowRecording ? 'studio-btn-danger' : 'studio-btn-primary'} w-full min-h-[46px] font-semibold"
        >
          ${this.shadowRecording ? 'Stop & Grade Tone Contour' : 'Record Yourself Speaking'}
        </button>

        ${
          this.shadowRecording
            ? `
              <div class="study-card-subtle flex flex-col gap-2">
                <div class="flex items-center justify-between text-xs">
                  <span class="inline-flex items-center gap-2 font-medium text-[var(--status-danger)]">
                    <span class="shadow-live-dot" aria-hidden="true"></span>
                    Listening to your voice...
                  </span>
                  <span class="font-mono text-[var(--text-muted)]">Speak naturally</span>
                </div>
                <canvas id="lab-shadow-waveform" class="shadow-waveform-canvas" width="320" height="56"></canvas>
              </div>
            `
            : ''
        }

        ${
          this.shadowError
            ? `<div class="lab-feedback text-[var(--status-danger)]">${escapeHtml(this.shadowError)}</div>`
            : ''
        }

        ${
          report
            ? `
              <div class="study-card-subtle flex flex-col gap-2.5">
                <div class="flex items-baseline justify-between gap-2">
                  <span class="text-xs font-medium text-[var(--text-muted)]">Tone Contour Match</span>
                  <span class="text-base font-bold font-mono tabular-nums ${scoreColor}">
                    ${report.toneScore > 0 ? `${report.toneScore}%` : 'Retry'}
                  </span>
                </div>
                ${
                  report.svgOverlay
                    ? `
                      <div class="rounded-[var(--radius-sm)] bg-[var(--surface-canvas)] border border-[var(--border-subtle)] p-2">
                        ${report.svgOverlay}
                        <div class="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-1 px-1">
                          <span>Dashed: Reference tones</span>
                          <span class="text-[var(--accent-primary)]">Solid: Your pitch</span>
                        </div>
                      </div>
                    `
                    : ''
                }
                <p class="text-xs text-[var(--text-secondary)] m-0 leading-relaxed">${escapeHtml(report.feedback)}</p>
                ${
                  this.shadowLastDurationSec !== null
                    ? `<div class="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
                         Pacing: You ${this.shadowLastDurationSec.toFixed(1)}s · Native ${clipDurSec.toFixed(1)}s
                       </div>`
                    : ''
                }
                ${
                  this.shadowAudioUrl
                    ? `
                      <div class="grid grid-cols-3 gap-2 pt-1">
                        <button id="btn-shadow-play-mine" type="button" class="studio-btn min-h-[40px] text-xs">
                          Play Mine
                        </button>
                        <button id="btn-shadow-ab" type="button" class="studio-btn min-h-[40px] text-xs">
                          A/B Compare
                        </button>
                        <button id="btn-shadow-next" type="button" class="studio-btn studio-btn-ghost min-h-[40px] text-xs">
                          Next Line ›
                        </button>
                      </div>
                    `
                    : ''
                }
              </div>
            `
            : ''
        }
      </div>
    `;
  }

  private buildLessonGrammarIndex(allSubs: Subtitle[]): Array<{ pattern: GrammarPatternMatch; lines: Subtitle[] }> {
    const map = new Map<string, { pattern: GrammarPatternMatch; lines: Subtitle[] }>();
    const scanSubs = allSubs.length > 400 ? allSubs.slice(0, 400) : allSubs;

    for (const sub of scanSubs) {
      const matches = detectGrammarPatterns(sub.text, 4);
      for (const m of matches) {
        const existing = map.get(m.id);
        if (existing) {
          if (existing.lines.length < 6) {
            existing.lines.push(sub);
          }
        } else {
          map.set(m.id, { pattern: m, lines: [sub] });
        }
      }
    }

    const levelNum = (lvl: string): number => {
      const m = lvl.match(/\d/);
      return m ? Number(m[0]) : 9;
    };

    return Array.from(map.values()).sort((a, b) => {
      const la = levelNum(a.pattern.level);
      const lb = levelNum(b.pattern.level);
      if (la !== lb) return la - lb;
      return b.lines.length - a.lines.length;
    });
  }

  private matchesGrammarLevelFilter(levelStr: string): boolean {
    if (this.grammarLevelFilter === 'all') return true;
    const m = levelStr.match(/\d/);
    const lvl = m ? Number(m[0]) : 0;
    if (this.grammarLevelFilter === 'hsk12') return lvl === 1 || lvl === 2;
    if (this.grammarLevelFilter === 'hsk34') return lvl === 3 || lvl === 4;
    return lvl >= 5;
  }

  private renderGrammar(subtitle: Subtitle | null) {
    if (!this.grammarWrap) return;
    if (!subtitle) {
      this.grammarWrap.innerHTML = `<p class="text-xs text-[var(--text-muted)] m-0">Select any line to analyze its Mandarin grammar structures.</p>`;
      return;
    }

    const scriptMode = getRendererScriptMode();
    const patterns = detectGrammarPatterns(subtitle.text, 4);
    const allSubs = this.actions.getAllSubtitles?.() || [];
    const lessonIndex = this.buildLessonGrammarIndex(allSubs);
    const filteredIndex = lessonIndex.filter((item) => this.matchesGrammarLevelFilter(item.pattern.level));

    const currentLineHtml =
      patterns.length === 0
        ? `
          <div class="study-card-subtle">
            <div class="text-xs font-semibold text-[var(--text-muted)] uppercase tracking-wide mb-1">Active Line</div>
            <div class="text-sm font-medium text-[var(--text-primary)]">Direct SVO Statement</div>
            <p class="text-xs text-[var(--text-secondary)] mt-1 mb-0 leading-relaxed">
              This line uses straightforward Subject–Verb–Object Mandarin word order. Browse all ${lessonIndex.length} grammar structures in this lesson below.
            </p>
          </div>
        `
        : `
          <div class="flex flex-col gap-2.5">
            <div class="text-xs font-semibold text-[var(--text-muted)]">In Active Line (${patterns.length})</div>
            ${patterns
              .map((p) => {
                const otherLines = findSubtitlesMatchingPattern(p.id, allSubs, subtitle.id, 3);
                return `
                  <div class="study-card-subtle flex flex-col gap-2">
                    <div class="flex items-baseline justify-between gap-2">
                      <span class="font-[var(--font-cjk)] text-base font-semibold text-[var(--accent-primary)]">${escapeHtml(formatScriptText(p.pattern, scriptMode))}</span>
                      <span class="text-xs font-mono text-[var(--text-muted)] shrink-0">${escapeHtml(p.level)}</span>
                    </div>
                    <div class="text-[11px] font-mono text-[var(--text-muted)]">${escapeHtml(p.formula)}</div>
                    <div class="font-[var(--font-cjk)] text-sm text-[var(--text-primary)] px-2.5 py-1.5 rounded bg-[var(--surface-canvas)] border border-[var(--border-subtle)]">
                      ${escapeHtml(formatScriptText(p.matchedText, scriptMode))}
                    </div>
                    <p class="text-xs text-[var(--text-secondary)] m-0 leading-relaxed">${escapeHtml(p.explanation)}</p>

                    <div class="pt-2 border-t border-[var(--border-subtle)] flex items-start justify-between gap-2">
                      <div class="min-w-0">
                        <div class="font-[var(--font-cjk)] text-sm text-[var(--text-primary)]">${escapeHtml(formatScriptText(p.exampleZh, scriptMode))}</div>
                        <div class="text-[11px] text-[var(--accent-primary)] mt-0.5">${escapeHtml(p.examplePinyin)}</div>
                        <div class="text-xs text-[var(--text-muted)] mt-0.5">${escapeHtml(p.exampleEn)}</div>
                      </div>
                      <button
                        type="button"
                        class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[34px] shrink-0"
                        data-grammar-speak="${escapeHtml(p.exampleZh)}"
                        aria-label="Speak example sentence"
                      >
                        Speak
                      </button>
                    </div>

                    ${
                      otherLines.length > 0
                        ? `
                          <div class="pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-1.5">
                            <div class="text-[11px] font-medium text-[var(--text-muted)]">Also in this lesson</div>
                            ${otherLines
                              .map(
                                (line) => `
                                  <button
                                    type="button"
                                    class="related-char-word-btn"
                                    data-grammar-jump-id="${line.id}"
                                  >
                                    <span class="font-mono text-[11px] text-[var(--accent-primary)] tabular-nums shrink-0">${formatTimestamp(line.start)}</span>
                                    <span class="font-[var(--font-cjk)] text-sm text-[var(--text-primary)] truncate w-full">${escapeHtml(formatScriptText(line.text, scriptMode))}</span>
                                  </button>
                                `
                              )
                              .join('')}
                          </div>
                        `
                        : ''
                    }
                  </div>
                `;
              })
              .join('')}
          </div>
        `;

    const lessonIndexHtml =
      lessonIndex.length > 0
        ? `
          <div class="flex flex-col gap-2 pt-3 border-t border-[var(--border-subtle)]">
            <div class="flex items-baseline justify-between gap-2">
              <span class="text-xs font-semibold text-[var(--text-primary)]">Lesson Grammar Index</span>
              <span class="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">${filteredIndex.length} / ${lessonIndex.length} patterns</span>
            </div>

            <div class="segmented-control w-full grid grid-cols-4" role="group" aria-label="Filter grammar by HSK level">
              <button type="button" class="segmented-btn text-xs ${this.grammarLevelFilter === 'all' ? 'is-active' : ''}" data-grammar-level-filter="all">All</button>
              <button type="button" class="segmented-btn text-xs ${this.grammarLevelFilter === 'hsk12' ? 'is-active' : ''}" data-grammar-level-filter="hsk12">HSK 1–2</button>
              <button type="button" class="segmented-btn text-xs ${this.grammarLevelFilter === 'hsk34' ? 'is-active' : ''}" data-grammar-level-filter="hsk34">HSK 3–4</button>
              <button type="button" class="segmented-btn text-xs ${this.grammarLevelFilter === 'hsk56' ? 'is-active' : ''}" data-grammar-level-filter="hsk56">HSK 5+</button>
            </div>

            ${
              filteredIndex.length === 0
                ? `<div class="text-xs text-[var(--text-muted)] text-center py-4">No grammar structures at this HSK level in the current lesson.</div>`
                : `
                  <div class="flex flex-col gap-1.5">
                    ${filteredIndex
                      .map(({ pattern: p, lines }) => {
                        const expanded = this.grammarExpandedPatternId === p.id;
                        return `
                          <div class="study-card-subtle p-0 overflow-hidden">
                            <button
                              type="button"
                              class="w-full text-left px-3 py-2.5 flex items-center justify-between gap-2 min-h-[44px]"
                              data-grammar-toggle-id="${escapeHtml(p.id)}"
                              aria-expanded="${expanded}"
                            >
                              <div class="min-w-0 flex-1">
                                <div class="flex items-baseline gap-2 flex-wrap">
                                  <span class="font-[var(--font-cjk)] text-sm font-semibold text-[var(--text-primary)]">${escapeHtml(formatScriptText(p.pattern, scriptMode))}</span>
                                  <span class="text-[11px] font-mono text-[var(--text-muted)]">${escapeHtml(p.level)} · ×${lines.length}</span>
                                </div>
                                <div class="text-[11px] text-[var(--text-secondary)] truncate mt-0.5">${escapeHtml(p.formula)}</div>
                              </div>
                              <span class="text-xs font-mono text-[var(--text-muted)] shrink-0">${expanded ? '−' : '+'}</span>
                            </button>
                            ${
                              expanded
                                ? `
                                  <div class="px-3 pb-3 pt-2 border-t border-[var(--border-subtle)] flex flex-col gap-2">
                                    <p class="text-xs text-[var(--text-secondary)] m-0 leading-relaxed">${escapeHtml(p.explanation)}</p>
                                    <div class="flex items-center justify-between gap-2 text-xs">
                                      <span class="font-[var(--font-cjk)] text-[var(--text-primary)]">${escapeHtml(formatScriptText(p.exampleZh, scriptMode))}</span>
                                      <button type="button" class="studio-btn studio-btn-ghost text-[11px] py-1 px-2 min-h-[32px] shrink-0" data-grammar-speak="${escapeHtml(p.exampleZh)}">Speak</button>
                                    </div>
                                    <div class="flex flex-col gap-1 pt-1 border-t border-[var(--border-subtle)]">
                                      <span class="text-[11px] text-[var(--text-muted)]">Jump to occurrence in video:</span>
                                      ${lines
                                        .slice(0, 5)
                                        .map(
                                          (line) => `
                                            <button
                                              type="button"
                                              class="related-char-word-btn"
                                              data-grammar-jump-id="${line.id}"
                                            >
                                              <span class="font-mono text-[11px] text-[var(--accent-primary)] tabular-nums shrink-0">${formatTimestamp(line.start)}</span>
                                              <span class="font-[var(--font-cjk)] text-xs text-[var(--text-primary)] truncate w-full">${escapeHtml(formatScriptText(line.text, scriptMode))}</span>
                                            </button>
                                          `
                                        )
                                        .join('')}
                                    </div>
                                  </div>
                                `
                                : ''
                            }
                          </div>
                        `;
                      })
                      .join('')}
                  </div>
                `
            }
          </div>
        `
        : '';

    this.grammarWrap.innerHTML = `
      <div class="flex flex-col gap-3">
        ${currentLineHtml}
        ${lessonIndexHtml}
      </div>
    `;
  }
}
