/**
 * PURPOSE: Phase 67 (v1.6.0) — 1-Tap Speak-Along Shadowing Coach Sheet UI (Strictly Lazy-Loaded).
 * WHY THIS EXISTS: Lets speaking-focused learners practice any active subtitle line in 3 focused
 *                  steps (Play Native 0.75×/1.0× -> Record & Score Pinyin Syllables -> Compare
 *                  Native vs. Me) while obeying Single Active Overlay, Auto-Pause/Resume,
 *                  Pinyin+ (50/50) balance, WCAG AA contrast, and >= 44px touch targets.
 */

import '../../css/modules/speak-along.css';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { stateManager, type Subtitle } from '../state.ts';
import { getDisplayPinyin } from '../engine/dictionaryFormatter.ts';
import { getActiveMediaAdapter } from '../engine/mediaPlaybackAdapter.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import { speechEngine } from '../engine/speechEngine.ts';
import {
  SpeakAlongCoach,
  expandTargetTokensToSyllables,
  type SpeakCoachSnapshot,
  type SpeakTargetToken,
  type SpeechInputProvider
} from '../engine/speakAlongCoach.ts';
import { focusLayoutController } from './focusLayoutController.ts';
import { getSentenceTranslation } from './translationService.ts';

declare global {
  interface Window {
    __LINGUAPLAY_SPEAK_PROVIDER__?: SpeechInputProvider;
  }
}

class SpeakAlongViewController {
  private backdrop: HTMLElement | null = null;
  private sheet: HTMLElement | null = null;
  private coach: SpeakAlongCoach;
  private isBound = false;
  private isOpen = false;
  private wasPlayingBeforeOpen = false;
  private activeIndex = 0;
  private segmentTimer: ReturnType<typeof setInterval> | null = null;
  private savedPlaybackRate: number | null = null;
  private compareAudio: HTMLAudioElement | null = null;

  constructor() {
    this.coach = new SpeakAlongCoach({
      lookupPinyin: (hanzi) => {
        const res = dictionaryEngine.getEntry(hanzi);
        return getDisplayPinyin(res.entry, hanzi);
      }
    });
    this.coach.subscribe((snap) => {
      if (this.isOpen) {
        this.render(snap);
      }
    });
  }

  private ensureBound() {
    if (this.isBound || typeof document === 'undefined') return;
    this.backdrop = document.getElementById('speak-along-backdrop');
    this.sheet = document.getElementById('speak-along-sheet');
    if (!this.sheet) return;
    this.isBound = true;

    focusLayoutController.registerOverlay('speak-along', () => this.close());

    this.backdrop?.addEventListener('click', () => this.close());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    this.sheet.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (target.closest('[data-speak-close]')) {
        this.close();
        return;
      }
      if (target.closest('[data-speak-play-native]')) {
        void this.playNativeLine();
        return;
      }
      if (target.closest('[data-speak-speed]')) {
        this.coach.toggleSpeed();
        return;
      }
      if (target.closest('[data-speak-record]')) {
        const snap = this.coach.getSnapshot();
        if (snap.status === 'recording') {
          void this.coach.stopRecording();
        } else {
          this.stopAllAudioPlayback();
          this.syncMockProviderIfPresent();
          void this.coach.startRecording();
        }
        return;
      }
      if (target.closest('[data-speak-compare]')) {
        void this.playNativeVsMe();
        return;
      }
      if (target.closest('[data-speak-prev]')) {
        this.stepLine(-1);
        return;
      }
      if (target.closest('[data-speak-next]')) {
        this.stepLine(1);
      }
    });
  }

  private syncMockProviderIfPresent() {
    if (typeof window !== 'undefined' && window.__LINGUAPLAY_SPEAK_PROVIDER__) {
      this.coach.setProvider(window.__LINGUAPLAY_SPEAK_PROVIDER__);
    }
  }

  private resolveTargetTokens(subtitle: Subtitle): SpeakTargetToken[] {
    const tokens = subtitle.tokens && subtitle.tokens.length > 0 ? subtitle.tokens : [subtitle.text];
    return tokens.map((tok) => {
      const lookup = dictionaryEngine.getEntry(tok);
      return {
        token: tok,
        pinyin: getDisplayPinyin(lookup.entry, tok)
      };
    });
  }

  private loadSubtitleAtIndex(idx: number) {
    const subs = stateManager.peekState().subtitles || [];
    if (subs.length === 0) return;
    const clamped = Math.max(0, Math.min(subs.length - 1, idx));
    this.activeIndex = clamped;
    const sub = subs[clamped];
    const translation = getSentenceTranslation(sub);
    this.coach.setTargetLine({
      id: sub.id,
      text: sub.text,
      translation: translation.natural,
      start: sub.start,
      end: sub.end,
      tokens: this.resolveTargetTokens(sub)
    });
  }

  open(subtitleId?: number) {
    this.ensureBound();
    if (!this.sheet) return;

    this.syncMockProviderIfPresent();

    // Capture playing state BEFORE pausing active playback and enforcing Single Active Overlay
    const adapter = getActiveMediaAdapter();
    if (!this.isOpen) {
      this.wasPlayingBeforeOpen = Boolean(adapter && !adapter.isPaused());
    }
    focusLayoutController.notifyOverlayOpened('speak-along');

    if (adapter && !adapter.isPaused()) {
      adapter.pause();
    }

    const state = stateManager.peekState();
    const subs = state.subtitles || [];
    const targetId = subtitleId ?? state.activeSubtitleId;
    let foundIdx = targetId !== null && targetId !== undefined
      ? subs.findIndex((s) => s.id === targetId)
      : -1;
    if (foundIdx < 0) foundIdx = 0;

    this.loadSubtitleAtIndex(foundIdx);
    this.isOpen = true;

    this.backdrop?.classList.remove('hidden');
    this.sheet.classList.remove('hidden');
    this.render(this.coach.getSnapshot());

    this.backdrop?.classList.add('is-open');
    this.backdrop?.setAttribute('aria-hidden', 'false');
    this.sheet.classList.add('is-open');
    this.sheet.setAttribute('aria-hidden', 'false');

    const dockBtn = document.getElementById('btn-dock-speak');
    dockBtn?.classList.add('is-active');
    dockBtn?.setAttribute('aria-pressed', 'true');
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.stopAllAudioPlayback();
    this.coach.dispose();

    this.backdrop?.classList.remove('is-open');
    this.backdrop?.setAttribute('aria-hidden', 'true');
    this.backdrop?.classList.add('hidden');
    this.sheet?.classList.remove('is-open');
    this.sheet?.setAttribute('aria-hidden', 'true');
    this.sheet?.classList.add('hidden');

    const dockBtn = document.getElementById('btn-dock-speak');
    dockBtn?.classList.remove('is-active');
    dockBtn?.setAttribute('aria-pressed', 'false');

    // Restore playback deterministically if playing before Speak-Along opened and no other overlay took focus
    if (this.wasPlayingBeforeOpen) {
      this.wasPlayingBeforeOpen = false;
      const anotherOverlayOpen = Boolean(
        document.querySelector(
          '#library-modal.is-open, #mobile-sheet.is-open, #reading-studio-modal.is-open, #mobile-word-sheet.is-open'
        )
      );
      if (!anotherOverlayOpen) {
        const adapter = getActiveMediaAdapter();
        if (adapter && adapter.isPaused()) {
          const res = adapter.play();
          if (res && typeof (res as Promise<void>).catch === 'function') {
            void (res as Promise<void>).catch(() => {});
          }
        }
      }
    }
  }

  private stepLine(delta: number) {
    const subs = stateManager.peekState().subtitles || [];
    if (subs.length === 0) return;
    const nextIdx = Math.max(0, Math.min(subs.length - 1, this.activeIndex + delta));
    if (nextIdx === this.activeIndex) return;
    this.stopAllAudioPlayback();
    this.loadSubtitleAtIndex(nextIdx);
    const sub = subs[nextIdx];
    const adapter = getActiveMediaAdapter();
    if (sub && adapter) {
      adapter.seekTo(Math.max(0, sub.start + 0.05));
    }
  }

  private stopAllAudioPlayback() {
    if (this.segmentTimer) {
      clearInterval(this.segmentTimer);
      this.segmentTimer = null;
    }
    speechEngine.stop();
    if (this.compareAudio) {
      try {
        this.compareAudio.pause();
        this.compareAudio.currentTime = 0;
      } catch {
        // ignore
      }
      this.compareAudio = null;
    }
    const adapter = getActiveMediaAdapter();
    if (adapter && this.savedPlaybackRate !== null) {
      adapter.setPlaybackRate(this.savedPlaybackRate);
      this.savedPlaybackRate = null;
    }
    if (adapter && !adapter.isPaused()) {
      adapter.pause();
    }
  }

  private async playNativeSegmentPromise(): Promise<void> {
    const snap = this.coach.getSnapshot();
    const line = snap.targetLine;
    if (!line) return;

    const adapter = getActiveMediaAdapter();
    const duration = adapter ? adapter.getDuration() : 0;
    const canUseMediaSegment =
      Boolean(adapter) &&
      Number.isFinite(duration) &&
      duration > 0 &&
      line.end > line.start;

    if (canUseMediaSegment && adapter) {
      this.savedPlaybackRate = adapter.getPlaybackRate();
      adapter.setPlaybackRate(snap.speed);
      adapter.seekTo(Math.max(0, line.start));
      try {
        const res = adapter.play();
        if (res && typeof (res as Promise<void>).then === 'function') {
          await res;
        }
      } catch {
        // Autoplay or stream fallback -> use Mandarin TTS cleanly
        if (this.savedPlaybackRate !== null) {
          adapter.setPlaybackRate(this.savedPlaybackRate);
          this.savedPlaybackRate = null;
        }
        await this.speakViaTts(line.text, snap.speed);
        return;
      }

      const maxWaitMs = Math.max(900, Math.min(12000, ((line.end - line.start) / snap.speed) * 1000 + 350));
      await new Promise<void>((resolve) => {
        const startedAt = Date.now();
        this.segmentTimer = setInterval(() => {
          const nowTime = adapter.getCurrentTime();
          if (nowTime >= line.end || adapter.isPaused() || Date.now() - startedAt >= maxWaitMs) {
            if (this.segmentTimer) {
              clearInterval(this.segmentTimer);
              this.segmentTimer = null;
            }
            adapter.pause();
            if (this.savedPlaybackRate !== null) {
              adapter.setPlaybackRate(this.savedPlaybackRate);
              this.savedPlaybackRate = null;
            }
            resolve();
          }
        }, 60);
      });
      return;
    }

    await this.speakViaTts(line.text, snap.speed);
  }

  private speakViaTts(text: string, speed: number): Promise<void> {
    return new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const safety = setTimeout(done, 4500);
      speechEngine.speak(text, speed, () => {
        clearTimeout(safety);
        done();
      });
    });
  }

  private async playNativeLine() {
    this.stopAllAudioPlayback();
    this.coach.setStatus('listening-native');
    await this.playNativeSegmentPromise();
    if (!this.isOpen) return;
    const cur = this.coach.getSnapshot();
    this.coach.setStatus(cur.score ? 'feedback' : 'idle');
  }

  private async playNativeVsMe() {
    const snap = this.coach.getSnapshot();
    if (!snap.recordedAudioUrl) return;
    const clipUrl = snap.recordedAudioUrl;

    this.stopAllAudioPlayback();
    this.coach.setStatus('comparing');

    await this.playNativeSegmentPromise();
    if (!this.isOpen) return;

    await new Promise<void>((resolve) => {
      if (typeof Audio === 'undefined') {
        resolve();
        return;
      }
      const audio = new Audio(clipUrl);
      this.compareAudio = audio;
      let doneFlag = false;
      const finish = () => {
        if (doneFlag) return;
        doneFlag = true;
        this.compareAudio = null;
        resolve();
      };
      const safety = setTimeout(finish, 8000);
      audio.onended = () => {
        clearTimeout(safety);
        finish();
      };
      audio.onerror = () => {
        clearTimeout(safety);
        finish();
      };
      void audio.play().catch(() => {
        clearTimeout(safety);
        finish();
      });
    });

    if (!this.isOpen) return;
    const cur = this.coach.getSnapshot();
    this.coach.setStatus(cur.score ? 'feedback' : 'idle');
  }

  private render(snap: SpeakCoachSnapshot) {
    if (!this.sheet) return;
    const subs = stateManager.peekState().subtitles || [];
    const totalLines = subs.length;
    const line = snap.targetLine;
    const isRecording = snap.status === 'recording';
    const isComparing = snap.status === 'comparing';
    const isListeningNative = snap.status === 'listening-native';
    const canCompare = Boolean(snap.recordedAudioUrl) && !isRecording;
    const canPrev = this.activeIndex > 0 && !isRecording;
    const canNext = this.activeIndex < totalLines - 1 && !isRecording;

    const syllablesHtml = (() => {
      if (!line) {
        return `<div class="text-sm text-[var(--text-muted)]">Play or tap any subtitle line first.</div>`;
      }
      if (snap.score && snap.score.syllables.length > 0) {
        return snap.score.syllables
          .map((syl) => {
            const statusClass =
              syl.status === 'match' ? 'is-match' : syl.status === 'close' ? 'is-close' : 'is-retry';
            const statusMark = syl.status === 'match' ? '✓' : syl.status === 'close' ? '~' : '!';
            const statusLabel =
              syl.status === 'match' ? 'Clear' : syl.status === 'close' ? 'Close tone' : 'Retry';
            return `
              <span class="speak-syllable-chip ${statusClass}" data-syllable-status="${syl.status}" aria-label="${escapeHtml(syl.hanzi)} ${escapeHtml(syl.spokenPinyin || syl.citationPinyin)} ${statusLabel}">
                <span class="speak-syllable-pinyin" data-tone="${syl.tone}">${escapeHtml(syl.spokenPinyin || syl.citationPinyin)}</span>
                <span class="speak-syllable-hanzi">${escapeHtml(syl.hanzi)}</span>
                <span class="speak-syllable-mark" aria-hidden="true">${statusMark}</span>
              </span>
            `;
          })
          .join('');
      }

      const { syllables } = expandTargetTokensToSyllables(line.tokens);
      if (syllables.length === 0) {
        return `<span class="speak-syllable-hanzi">${escapeHtml(line.text)}</span>`;
      }
      return syllables
        .map(
          (syl) => `
            <span class="speak-syllable-chip">
              <span class="speak-syllable-pinyin" data-tone="${syl.tone}">${escapeHtml(syl.citationPinyin)}</span>
              <span class="speak-syllable-hanzi">${escapeHtml(syl.hanzi)}</span>
            </span>
          `
        )
        .join('');
    })();

    const sandhiHtml =
      line && line.sandhi.hasSandhi
        ? `<div class="speak-along-sandhi-row" data-speak-sandhi="true" title="${escapeHtml(line.sandhi.ruleDetail || line.sandhi.ruleLabel || 'Spoken tone sandhi')}">
             <span>Spoken: ${escapeHtml(line.sandhi.spokenPinyin)}</span>
           </div>`
        : '';

    const feedbackHtml = (() => {
      if (isRecording) {
        return `
          <div class="speak-along-feedback" role="status" aria-live="polite">
            <div class="speak-along-feedback-head">
              <span class="speak-along-clarity">Listening in Mandarin (zh-CN)...</span>
            </div>
            <p class="speak-along-summary">${
              snap.interimTranscript
                ? `Hearing: “${escapeHtml(snap.interimTranscript)}”`
                : 'Speak the line aloud at a natural pace, then tap Stop.'
            }</p>
          </div>
        `;
      }
      if (snap.status === 'fallback' && snap.fallbackMessage) {
        return `
          <div class="speak-along-feedback" role="status" aria-live="polite">
            <div class="speak-along-feedback-head">
              <span class="speak-along-clarity">Listen &amp; Repeat Mode</span>
            </div>
            <p class="speak-along-fallback-note">${escapeHtml(snap.fallbackMessage)}</p>
          </div>
        `;
      }
      if (snap.score) {
        return `
          <div class="speak-along-feedback" data-speak-feedback="true" role="status" aria-live="polite">
            <div class="speak-along-feedback-head">
              <span class="speak-along-clarity" data-speak-clarity="${snap.score.clarityPercent}">${snap.score.clarityPercent}% Clear</span>
              <span class="speak-along-legend">✓ Match · ~ Close · ! Retry</span>
            </div>
            <p class="speak-along-summary">${escapeHtml(snap.score.summary)}</p>
            ${snap.recognizedText ? `<p class="speak-along-heard">Heard: “${escapeHtml(snap.recognizedText)}”</p>` : ''}
            ${snap.pitchFeedback ? `<p class="speak-along-fallback-note">${escapeHtml(snap.pitchFeedback)}</p>` : ''}
            ${snap.fallbackMessage ? `<p class="speak-along-fallback-note">${escapeHtml(snap.fallbackMessage)}</p>` : ''}
          </div>
        `;
      }
      return `
        <div class="speak-along-feedback" role="status" aria-live="polite">
          <p class="speak-along-summary">1. Listen to Native · 2. Tap Speak &amp; repeat aloud · 3. Compare Native → Me</p>
        </div>
      `;
    })();

    this.sheet.innerHTML = `
      <div class="speak-along-header">
        <div class="speak-along-title-group">
          <h3 id="speak-along-title" class="speak-along-title">Speak-Along Coach</h3>
          <span class="speak-along-meta">${totalLines > 0 ? `Line ${this.activeIndex + 1} of ${totalLines}` : 'Ready'}</span>
        </div>
        <button type="button" class="speak-along-close-btn" data-speak-close="true" aria-label="Close Speak-Along Coach">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>

      <div class="speak-along-body">
        <div class="speak-along-target-card">
          <div class="speak-along-syllables">${syllablesHtml}</div>
          ${sandhiHtml}
          ${line?.translation ? `<p class="speak-along-translation">${escapeHtml(line.translation)}</p>` : ''}
        </div>

        <div class="speak-along-controls">
          <div class="speak-along-row">
            <button type="button" class="speak-ctrl-btn is-grow" data-speak-play-native="true" ${isRecording || !line ? 'disabled' : ''}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
              <span>${isListeningNative ? 'Playing Native…' : 'Play Native'}</span>
            </button>
            <button
              type="button"
              class="speak-ctrl-btn is-speed ${snap.speed === 0.75 ? 'is-slow' : ''}"
              data-speak-speed="true"
              aria-label="Toggle native speed, currently ${snap.speed}x"
              ${isRecording ? 'disabled' : ''}
            >
              ${snap.speed === 0.75 ? '0.75×' : '1.0×'}
            </button>
          </div>

          <button
            type="button"
            class="speak-ctrl-btn ${isRecording ? 'is-recording' : 'is-primary'}"
            data-speak-record="true"
            ${!line ? 'disabled' : ''}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              ${
                isRecording
                  ? '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" />'
                  : '<path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" /><path d="M19 10v2a7 7 0 0 1-14 0v-2" /><line x1="12" x2="12" y1="19" y2="22" />'
              }
            </svg>
            <span>${isRecording ? 'Stop & Score' : 'Speak'}</span>
          </button>

          <div class="speak-along-row">
            <button type="button" class="speak-ctrl-btn" data-speak-prev="true" aria-label="Previous line" ${!canPrev ? 'disabled' : ''}>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m15 18-6-6 6-6" />
              </svg>
              <span>Prev</span>
            </button>
            <button type="button" class="speak-ctrl-btn is-grow" data-speak-compare="true" ${!canCompare ? 'disabled' : ''}>
              <span>${isComparing ? 'Comparing…' : 'Native → Me'}</span>
            </button>
            <button type="button" class="speak-ctrl-btn" data-speak-next="true" aria-label="Next line" ${!canNext ? 'disabled' : ''}>
              <span>Next</span>
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="m9 18 6-6-6-6" />
              </svg>
            </button>
          </div>
        </div>

        ${feedbackHtml}
      </div>
    `;
  }
}

export const speakAlongView = new SpeakAlongViewController();
