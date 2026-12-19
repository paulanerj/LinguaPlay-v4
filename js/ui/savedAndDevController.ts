/**
 * PURPOSE: Saved Media Flashcard Deck, FSRS Review Studio, Tone-Pair Ear Trainer,
 *          Hands-Free Commute Audio Review & Developer Inspector (Tabs 4 & 6 — Phases 5, 14 & 16).
 * WHY THIS EXISTS: Consolidates spaced repetition flashcards, tone minimal-pair ear training,
 *                  and hands-free commute audio review in one phone-accessible Review tab.
 */

import { AppState } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { learningMemory } from '../learningMemory.ts';
import { mediaCardStore, MediaFlashcard } from '../engine/mediaCardStore.ts';
import {
  formatIntervalDays,
  FSRSRating,
  isCardDue,
  previewAllRatings
} from '../engine/fsrsEngine.ts';
import { detectToneSandhi, formatScriptText } from '../engine/linguisticAnalyzer.ts';
import { getRendererScriptMode } from '../subtitleRenderer.ts';
import { progressStore } from '../engine/progressStore.ts';
import { buildTonePairDrillQueue, TonePairItem } from '../engine/dictationGrader.ts';
import { renderToneContourSVG } from '../engine/toneContour.ts';
import { commuteAudioPlayer, CommuteAudioItem, CommutePlayerSnapshot } from '../engine/commuteAudioPlayer.ts';
import { getSentenceTranslation } from './translationService.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface SavedAndDevActions {
  onSelectToken: (token: string) => void;
  onSpeakText: (text: string, rate?: number) => void;
  onReplayInterval: (start: number, end: number) => void;
  onToggleSave: (token: string) => void;
  onRunDriftDiagnosis: () => string;
  getPerformanceStats: () => {
    workerSource: string;
    workerBootMs: number | null;
    lastPrepMs: number | null;
    lastPrepOffThread: boolean;
    subtitleOffset: number;
  };
}

type ReviewSubView = 'deck' | 'review' | 'tones' | 'audio';

export class SavedAndDevController {
  private savedContainer: HTMLElement | null;
  private devContainer: HTMLElement | null;
  private actions: SavedAndDevActions;

  private subView: ReviewSubView = 'deck';
  private reviewRevealed = false;
  private lastDriftReport = '';
  private lastExportNote = '';

  // Phase 14: Tone-Pair Minimal Ear Trainer state
  private toneQueue: TonePairItem[] = [];
  private toneIndex = 0;
  private toneSelectedKey: string | null = null;
  private toneStreak = 0;
  private toneHideHanzi = false;

  // Phase 16: Hands-Free Commute Audio state
  private commuteSource: 'cards' | 'lesson' = 'cards';
  private commuteSnap: CommutePlayerSnapshot = commuteAudioPlayer.getSnapshot();

  constructor(actions: SavedAndDevActions) {
    this.actions = actions;
    this.savedContainer = document.getElementById('saved-panel-content');
    this.devContainer = document.getElementById('dev-panel-content');

    commuteAudioPlayer.subscribe((snap) => {
      this.commuteSnap = snap;
      if (this.subView === 'audio') {
        this.rerenderSaved();
      }
    });

    this.savedContainer?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const modeBtn = target.closest<HTMLElement>('[data-saved-view]');
      if (modeBtn?.dataset.savedView) {
        const nextView = modeBtn.dataset.savedView as ReviewSubView;
        if (this.subView === 'audio' && nextView !== 'audio' && this.commuteSnap.isPlaying) {
          commuteAudioPlayer.pause();
        }
        this.subView = nextView;
        this.reviewRevealed = false;
        if (nextView === 'tones') {
          this.refreshToneQueue();
        } else if (nextView === 'audio') {
          this.syncCommuteQueue();
        }
        this.rerenderSaved();
        return;
      }

      if (target.closest('#btn-export-anki')) {
        this.exportAnki();
        return;
      }

      if (target.closest('#btn-fsrs-reveal')) {
        this.reviewRevealed = true;
        this.rerenderSaved();
        return;
      }

      const rateBtn = target.closest<HTMLElement>('[data-fsrs-rate]');
      if (rateBtn?.dataset.fsrsToken && rateBtn.dataset.fsrsRate) {
        const rating = Number(rateBtn.dataset.fsrsRate) as FSRSRating;
        mediaCardStore.reviewCard(rateBtn.dataset.fsrsToken, rating);
        progressStore.recordReview();
        this.reviewRevealed = false;
        this.rerenderSaved();
        return;
      }

      // Phase 14 Tone-Pair Ear Trainer interactions
      if (target.closest('#btn-tone-play')) {
        const item = this.toneQueue[this.toneIndex];
        if (item) this.actions.onSpeakText(item.token, 0.85);
        return;
      }

      if (target.closest('#btn-tone-play-slow')) {
        const item = this.toneQueue[this.toneIndex];
        if (item) this.actions.onSpeakText(item.token, 0.65);
        return;
      }

      if (target.closest('#btn-tone-toggle-blind')) {
        this.toneHideHanzi = !this.toneHideHanzi;
        this.rerenderSaved();
        return;
      }

      const toneChoice = target.closest<HTMLElement>('[data-tone-choice]');
      if (toneChoice?.dataset.toneChoice) {
        const item = this.toneQueue[this.toneIndex];
        if (!item || this.toneSelectedKey !== null) return;
        this.toneSelectedKey = toneChoice.dataset.toneChoice;
        if (this.toneSelectedKey === item.pairKey) {
          this.toneStreak += 1;
          progressStore.recordReview();
        } else {
          this.toneStreak = 0;
        }
        this.rerenderSaved();
        return;
      }

      if (target.closest('#btn-tone-next')) {
        if (this.toneQueue.length > 0) {
          this.toneIndex = (this.toneIndex + 1) % this.toneQueue.length;
          this.toneSelectedKey = null;
          this.rerenderSaved();
          const nextItem = this.toneQueue[this.toneIndex];
          if (nextItem) this.actions.onSpeakText(nextItem.token, 0.85);
        }
        return;
      }

      // Phase 16 Hands-Free Commute Audio Review interactions
      const commuteSrcBtn = target.closest<HTMLElement>('[data-commute-source]');
      if (commuteSrcBtn?.dataset.commuteSource) {
        this.commuteSource = commuteSrcBtn.dataset.commuteSource as 'cards' | 'lesson';
        commuteAudioPlayer.pause();
        this.syncCommuteQueue();
        this.rerenderSaved();
        return;
      }

      if (target.closest('#btn-commute-toggle')) {
        this.syncCommuteQueue();
        commuteAudioPlayer.toggle();
        return;
      }

      if (target.closest('#btn-commute-prev')) {
        commuteAudioPlayer.prev();
        return;
      }

      if (target.closest('#btn-commute-next')) {
        commuteAudioPlayer.next();
        return;
      }

      const commuteSpeedBtn = target.closest<HTMLElement>('[data-commute-speed]');
      if (commuteSpeedBtn?.dataset.commuteSpeed) {
        commuteAudioPlayer.setSpeed(parseFloat(commuteSpeedBtn.dataset.commuteSpeed));
        return;
      }

      const commutePauseBtn = target.closest<HTMLElement>('[data-commute-pause]');
      if (commutePauseBtn?.dataset.commutePause) {
        commuteAudioPlayer.setRecallPauseMs(parseInt(commutePauseBtn.dataset.commutePause, 10));
        return;
      }

      const speakBtn = target.closest<HTMLElement>('[data-saved-speak]');
      if (speakBtn?.dataset.savedSpeak) {
        e.stopPropagation();
        this.actions.onSpeakText(speakBtn.dataset.savedSpeak);
        return;
      }

      const replayBtn = target.closest<HTMLElement>('[data-card-replay-start]');
      if (replayBtn) {
        e.stopPropagation();
        const start = parseFloat(replayBtn.dataset.cardReplayStart || '0');
        const end = parseFloat(replayBtn.dataset.cardReplayEnd || '0');
        this.actions.onReplayInterval(start, end > start ? end : start + 3);
        return;
      }

      const removeBtn = target.closest<HTMLElement>('[data-saved-remove]');
      if (removeBtn?.dataset.savedRemove) {
        e.stopPropagation();
        this.actions.onToggleSave(removeBtn.dataset.savedRemove);
        return;
      }

      const row = target.closest<HTMLElement>('[data-saved-inspect]');
      if (row?.dataset.savedInspect) {
        this.actions.onSelectToken(row.dataset.savedInspect);
      }
    });

    this.devContainer?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target.closest('#btn-run-drift-check')) {
        this.lastDriftReport = this.actions.onRunDriftDiagnosis();
        const pre = document.getElementById('dev-drift-output');
        if (pre) {
          pre.textContent = this.lastDriftReport;
          pre.classList.remove('hidden');
        }
      }
    });
  }

  private lastState: AppState | null = null;
  private lastSubtitlesRef: AppState['subtitles'] | null = null;

  private refreshToneQueue() {
    const subs = this.lastState?.subtitles || [];
    this.toneQueue = buildTonePairDrillQueue(subs);
    if (this.toneIndex >= this.toneQueue.length) {
      this.toneIndex = 0;
    }
    this.toneSelectedKey = null;
  }

  private syncCommuteQueue() {
    const items: CommuteAudioItem[] = [];
    if (this.commuteSource === 'cards') {
      const due = mediaCardStore.getDueCards();
      const source = due.length > 0 ? due : mediaCardStore.getAllCards();
      source.forEach((card) => {
        items.push({
          id: `card_${card.token}`,
          hanzi: card.token,
          pinyin: card.pinyin,
          meaning: card.meaning.split(/[;|]/)[0].trim(),
          sentence: card.sentence,
          translation: card.translation,
          sourceLabel: card.lessonTitle
        });
      });
    } else {
      const subs = (this.lastState?.subtitles || []).slice(0, 60);
      subs.forEach((sub) => {
        const trans = getSentenceTranslation(sub);
        items.push({
          id: `sub_${sub.id}`,
          hanzi: sub.text,
          pinyin: '',
          meaning: trans.natural,
          translation: trans.natural,
          sourceLabel: `Line #${sub.id}`
        });
      });
    }
    commuteAudioPlayer.setQueue(items);
  }

  private rerenderSaved() {
    if (this.lastState) {
      this.renderSaved(this.lastState);
    }
  }

  private exportAnki() {
    const cards = mediaCardStore.getAllCards();
    if (cards.length === 0) return;

    const tsv = mediaCardStore.exportAnkiTSV();
    const blob = new Blob([tsv], { type: 'text/tab-separated-values;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `linguaplay-anki-deck-${new Date().toISOString().slice(0, 10)}.tsv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);

    this.lastExportNote = `Exported ${cards.length} Anki cards (.tsv)`;
    this.rerenderSaved();
  }

  private formatDueLabel(card: MediaFlashcard): string {
    const now = Date.now();
    if (isCardDue(card.fsrs, now)) {
      return card.fsrs.state === 'new' ? 'New' : 'Due now';
    }
    const days = Math.max(1, Math.round((card.fsrs.dueAt - now) / (24 * 60 * 60 * 1000)));
    return `In ${formatIntervalDays(days)}`;
  }

  renderSaved(state: AppState) {
    this.lastState = state;
    if (state.subtitles !== this.lastSubtitlesRef) {
      this.lastSubtitlesRef = state.subtitles;
      if (this.subView === 'tones') this.refreshToneQueue();
      if (this.subView === 'audio') this.syncCommuteQueue();
    }
    if (!this.savedContainer) return;

    const scriptMode = getRendererScriptMode();
    const allCards = mediaCardStore.getAllCards();
    const dueCards = mediaCardStore.getDueCards();
    const metrics = state.sessionMetrics;

    const headerHtml = `
      <div class="flex flex-col gap-2">
        <div class="segmented-control w-full grid grid-cols-4" role="group" aria-label="Review tools">
          <button type="button" class="segmented-btn ${this.subView === 'deck' ? 'is-active' : ''}" data-saved-view="deck">
            Deck (${allCards.length})
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'review' ? 'is-active' : ''}" data-saved-view="review">
            FSRS (${dueCards.length})
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'tones' ? 'is-active' : ''}" data-saved-view="tones">
            Tones
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'audio' ? 'is-active' : ''}" data-saved-view="audio">
            Audio
          </button>
        </div>
        ${
          this.subView === 'deck' && allCards.length > 0
            ? `<div class="flex items-center justify-between gap-2">
                 <span class="text-xs text-[var(--text-muted)]">${this.lastExportNote ? escapeHtml(this.lastExportNote) : 'Spaced repetition media deck'}</span>
                 <button id="btn-export-anki" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px]">
                   Export Anki
                 </button>
               </div>`
            : ''
        }
      </div>
    `;

    if (this.subView === 'review') {
      this.savedContainer.innerHTML = `${headerHtml}${this.renderReviewStudio(dueCards, scriptMode)}`;
      return;
    }

    if (this.subView === 'tones') {
      if (this.toneQueue.length === 0) this.refreshToneQueue();
      this.savedContainer.innerHTML = `${headerHtml}${this.renderToneTrainer(scriptMode)}`;
      return;
    }

    if (this.subView === 'audio') {
      this.savedContainer.innerHTML = `${headerHtml}${this.renderCommuteAudioStudio(scriptMode)}`;
      return;
    }

    const summaryHtml = `
      <div class="grid grid-cols-3 gap-2">
        <div class="study-card-subtle text-center">
          <div class="text-lg font-bold font-mono tabular-nums text-[var(--text-primary)]">${allCards.length}</div>
          <div class="text-xs text-[var(--text-muted)]">Cards</div>
        </div>
        <div class="study-card-subtle text-center">
          <div class="text-lg font-bold font-mono tabular-nums text-[var(--accent-primary)]">${dueCards.length}</div>
          <div class="text-xs text-[var(--text-muted)]">Due</div>
        </div>
        <div class="study-card-subtle text-center">
          <div class="text-lg font-bold font-mono tabular-nums text-[var(--text-primary)]">${metrics?.tokensSeen || 0}</div>
          <div class="text-xs text-[var(--text-muted)]">Seen</div>
        </div>
      </div>
    `;

    if (allCards.length === 0) {
      this.savedContainer.innerHTML = `
        ${headerHtml}
        ${summaryHtml}
        <div class="flex flex-col items-center justify-center text-center py-8 px-4">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">Your flashcard deck is empty</p>
          <p class="text-xs text-[var(--text-muted)] mt-1.5 max-w-[30ch] leading-relaxed m-0">
            Tap any word while watching and press Save to capture a media flashcard, or try the Tones and Audio trainers above right now.
          </p>
        </div>
      `;
      return;
    }

    const itemsHtml = allCards
      .map((card) => {
        const displayWord = formatScriptText(card.token, scriptMode);
        const displaySentence = formatScriptText(card.sentence, scriptMode);
        const dueLabel = this.formatDueLabel(card);
        const primary = card.meaning.split(/[;|]/)[0].trim();

        return `
          <div
            class="study-card-subtle flex flex-col gap-2.5 cursor-pointer hover:border-[var(--accent-primary)] transition-colors"
            data-saved-inspect="${escapeHtml(card.token)}"
          >
            <div class="flex items-start gap-3">
              ${
                card.thumbnailDataUrl
                  ? `<img src="${card.thumbnailDataUrl}" alt="Video frame for ${escapeHtml(displayWord)}" class="w-16 h-11 rounded object-cover shrink-0 border border-[var(--border-subtle)]" />`
                  : ''
              }
              <div class="min-w-0 flex-1">
                <div class="flex items-baseline justify-between gap-2">
                  <div class="flex items-baseline gap-2 min-w-0">
                    <span class="font-[var(--font-cjk)] text-lg font-semibold text-[var(--text-primary)]">${escapeHtml(displayWord)}</span>
                    <span class="text-xs text-[var(--accent-primary)] truncate">${escapeHtml(card.pinyin)}</span>
                  </div>
                  <span class="text-[11px] font-mono text-[var(--text-muted)] shrink-0">${escapeHtml(dueLabel)}</span>
                </div>
                <div class="text-xs text-[var(--text-secondary)] truncate mt-0.5">${escapeHtml(primary)}</div>
              </div>
            </div>

            ${
              displaySentence
                ? `<div class="text-xs font-[var(--font-cjk)] text-[var(--text-muted)] leading-relaxed border-t border-[var(--border-subtle)] pt-2">
                     ${escapeHtml(displaySentence)}
                   </div>`
                : ''
            }

            <div class="flex items-center justify-between gap-2">
              <span class="text-[11px] text-[var(--text-muted)] truncate">${escapeHtml(card.lessonTitle)}</span>
              <div class="flex items-center gap-1.5 shrink-0">
                <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[30px]" data-card-replay-start="${card.clipStart}" data-card-replay-end="${card.clipEnd}">
                  Clip
                </button>
                <button type="button" class="studio-icon-btn w-[30px] h-[30px]" data-saved-speak="${escapeHtml(card.token)}" aria-label="Pronounce ${escapeHtml(displayWord)}">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                    <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
                  </svg>
                </button>
                <button type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[30px]" data-saved-remove="${escapeHtml(card.token)}">
                  Remove
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    this.savedContainer.innerHTML = `
      ${headerHtml}
      ${summaryHtml}
      <div class="flex flex-col gap-2.5">${itemsHtml}</div>
    `;
  }

  private renderToneTrainer(scriptMode: 'simplified' | 'traditional'): string {
    const item = this.toneQueue[this.toneIndex];
    if (!item) {
      return `
        <div class="study-card-subtle text-center py-8 px-4">
          <p class="text-xs text-[var(--text-muted)] m-0">Load any lesson to train Mandarin tone pairs.</p>
        </div>
      `;
    }

    const displayWord = formatScriptText(item.token, scriptMode);
    const answered = this.toneSelectedKey !== null;
    const isCorrect = this.toneSelectedKey === item.pairKey;

    return `
      <div class="study-card-subtle flex flex-col gap-3.5">
        <div class="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <span>Tone-Pair Ear Trainer</span>
          <span class="font-mono tabular-nums text-[var(--accent-primary)]">Streak: ${this.toneStreak} · ${this.toneIndex + 1}/${this.toneQueue.length}</span>
        </div>

        <div class="text-center py-3 rounded-[var(--radius-md)] bg-[var(--surface-canvas)] border border-[var(--border-subtle)]">
          <div class="font-[var(--font-cjk)] text-3xl font-bold text-[var(--text-primary)]">
            ${this.toneHideHanzi && !answered ? '？ ？' : escapeHtml(displayWord)}
          </div>
          ${
            answered
              ? `<div class="text-base font-semibold text-[var(--accent-primary)] mt-1">${escapeHtml(item.pinyin)}</div>
                 <div class="text-xs text-[var(--text-secondary)] mt-0.5">${escapeHtml(item.meaning)}</div>`
              : `<div class="text-xs text-[var(--text-muted)] mt-1.5">Listen and pick the two tones you hear</div>`
          }
        </div>

        <div class="grid grid-cols-3 gap-2">
          <button id="btn-tone-play" type="button" class="studio-btn studio-btn-primary min-h-[42px] text-xs">
            Listen
          </button>
          <button id="btn-tone-play-slow" type="button" class="studio-btn min-h-[42px] text-xs">
            Slow 0.65x
          </button>
          <button id="btn-tone-toggle-blind" type="button" class="studio-btn studio-btn-ghost min-h-[42px] text-xs">
            ${this.toneHideHanzi ? 'Show Hanzi' : 'Audio Only'}
          </button>
        </div>

        <div class="grid grid-cols-2 gap-2">
          ${item.options
            .map((opt) => {
              let cls = '';
              let prefix = '';
              if (answered) {
                if (opt.key === item.pairKey) {
                  cls = 'studio-btn-success';
                  prefix = '✓ ';
                } else if (opt.key === this.toneSelectedKey) {
                  cls = 'studio-btn-danger';
                  prefix = '× ';
                }
              }
              return `
                <button
                  type="button"
                  class="studio-btn min-h-[46px] font-mono text-xs ${cls}"
                  data-tone-choice="${escapeHtml(opt.key)}"
                >
                  ${prefix}${escapeHtml(opt.label)}
                </button>
              `;
            })
            .join('')}
        </div>

        ${
          answered
            ? `
              <div class="flex flex-col gap-2.5 pt-2 border-t border-[var(--border-subtle)]">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-medium ${isCorrect ? 'text-[var(--status-success)]' : 'text-[var(--status-danger)]'}">
                    ${isCorrect ? '✓ Spot-on tone recognition!' : `× Target contour: Tone ${item.tones[0]} + Tone ${item.tones[1]}`}
                  </span>
                  <button id="btn-tone-next" type="button" class="studio-btn studio-btn-primary text-xs py-1.5 px-3 min-h-[36px]">
                    Next Word
                  </button>
                </div>
                ${renderToneContourSVG(item.pinyin)}
              </div>
            `
            : ''
        }
      </div>
    `;
  }

  private renderCommuteAudioStudio(scriptMode: 'simplified' | 'traditional'): string {
    const snap = this.commuteSnap;
    const item = snap.currentItem;
    const phaseLabels: Record<CommutePlayerSnapshot['phase'], string> = {
      idle: 'Ready — Hands-Free Loop',
      'mandarin-prompt': '1/4 · Listening Prompt (Mandarin)',
      'recall-pause': '2/4 · Recall Pause — Say meaning aloud',
      'english-reveal': '3/4 · Meaning Reveal (English)',
      'mandarin-repeat': '4/4 · Reinforcement Repeat'
    };

    const showAnswer =
      snap.phase === 'english-reveal' || snap.phase === 'mandarin-repeat' || snap.phase === 'idle';

    return `
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-medium text-[var(--text-muted)]">Audio Queue Source</span>
          <div class="segmented-control" role="group" aria-label="Commute audio source">
            <button type="button" class="segmented-btn ${this.commuteSource === 'cards' ? 'is-active' : ''}" data-commute-source="cards">
              Saved Deck
            </button>
            <button type="button" class="segmented-btn ${this.commuteSource === 'lesson' ? 'is-active' : ''}" data-commute-source="lesson">
              Active Lesson
            </button>
          </div>
        </div>

        <div class="study-card-subtle flex flex-col gap-3.5">
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="font-medium text-[var(--accent-primary)]">${escapeHtml(phaseLabels[snap.phase])}</span>
            <span class="font-mono tabular-nums text-[var(--text-muted)]">${snap.total > 0 ? `${snap.currentIndex + 1} / ${snap.total}` : '0 / 0'}</span>
          </div>

          ${
            item
              ? `
                <div class="text-center py-4 px-3 rounded-[var(--radius-md)] bg-[var(--surface-canvas)] border border-[var(--border-subtle)]">
                  <div class="font-[var(--font-cjk)] text-2xl font-bold text-[var(--text-primary)] leading-snug">
                    ${escapeHtml(formatScriptText(item.hanzi, scriptMode))}
                  </div>
                  ${
                    item.pinyin
                      ? `<div class="text-sm text-[var(--accent-primary)] mt-1">${escapeHtml(item.pinyin)}</div>`
                      : ''
                  }
                  <div class="text-xs text-[var(--text-secondary)] mt-2 min-h-[1.25rem]">
                    ${showAnswer ? escapeHtml(item.translation || item.meaning) : 'Recall the meaning before it speaks...'}
                  </div>
                </div>
              `
              : `
                <div class="text-center py-6 px-3 text-xs text-[var(--text-muted)]">
                  ${
                    this.commuteSource === 'cards'
                      ? 'Save a few flashcards or switch source to Active Lesson to start hands-free commute review.'
                      : 'Load any lesson to start hands-free commute audio review.'
                  }
                </div>
              `
          }

          <div class="grid grid-cols-3 gap-2">
            <button id="btn-commute-prev" type="button" class="studio-btn min-h-[46px]" ${snap.total === 0 ? 'disabled' : ''}>
              ‹ Prev
            </button>
            <button id="btn-commute-toggle" type="button" class="studio-btn studio-btn-primary min-h-[46px] font-semibold" ${snap.total === 0 ? 'disabled' : ''}>
              ${snap.isPlaying ? 'Pause' : 'Start Loop'}
            </button>
            <button id="btn-commute-next" type="button" class="studio-btn min-h-[46px]" ${snap.total === 0 ? 'disabled' : ''}>
              Next ›
            </button>
          </div>

          <div class="grid grid-cols-2 gap-3 pt-2 border-t border-[var(--border-subtle)]">
            <div class="flex flex-col gap-1">
              <span class="text-[11px] text-[var(--text-muted)]">Speech Speed</span>
              <div class="segmented-control grid grid-cols-3">
                <button type="button" class="segmented-btn tabular-nums ${snap.speed === 0.75 ? 'is-active' : ''}" data-commute-speed="0.75">0.75x</button>
                <button type="button" class="segmented-btn tabular-nums ${snap.speed === 0.9 ? 'is-active' : ''}" data-commute-speed="0.9">0.9x</button>
                <button type="button" class="segmented-btn tabular-nums ${snap.speed === 1.1 ? 'is-active' : ''}" data-commute-speed="1.1">1.1x</button>
              </div>
            </div>
            <div class="flex flex-col gap-1">
              <span class="text-[11px] text-[var(--text-muted)]">Recall Pause</span>
              <div class="segmented-control grid grid-cols-3">
                <button type="button" class="segmented-btn tabular-nums ${snap.recallPauseMs === 1500 ? 'is-active' : ''}" data-commute-pause="1500">1.5s</button>
                <button type="button" class="segmented-btn tabular-nums ${snap.recallPauseMs === 2400 ? 'is-active' : ''}" data-commute-pause="2400">2.4s</button>
                <button type="button" class="segmented-btn tabular-nums ${snap.recallPauseMs === 4000 ? 'is-active' : ''}" data-commute-pause="4000">4.0s</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  private renderReviewStudio(dueCards: MediaFlashcard[], scriptMode: 'simplified' | 'traditional'): string {
    if (dueCards.length === 0) {
      return `
        <div class="study-card-subtle text-center py-10 px-4">
          <div class="text-base font-semibold text-[var(--status-success)]">All caught up</div>
          <p class="text-xs text-[var(--text-secondary)] mt-1.5 mb-0 leading-relaxed">
            No cards are currently due for FSRS review. Save new words while watching to queue them here.
          </p>
        </div>
      `;
    }

    const card = dueCards[0];
    const displayWord = formatScriptText(card.token, scriptMode);
    const displaySentence = formatScriptText(card.sentence || card.token, scriptMode);
    const clozeSentence = displaySentence.replace(displayWord, '【 _____ 】');
    const previews = previewAllRatings(card.fsrs);
    const sandhi = detectToneSandhi(card.token, card.pinyin);

    return `
      <div class="study-card-subtle flex flex-col gap-4">
        <div class="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>${dueCards.length} due in queue</span>
          <span class="font-mono tabular-nums">Reps: ${card.fsrs.reps}</span>
        </div>

        ${
          card.thumbnailDataUrl
            ? `<img src="${card.thumbnailDataUrl}" alt="Scene context" class="w-full h-36 rounded-[var(--radius-md)] object-cover border border-[var(--border-subtle)]" />`
            : ''
        }

        <div class="text-center py-2">
          <div class="font-[var(--font-cjk)] text-2xl font-bold text-[var(--text-primary)]">
            ${this.reviewRevealed ? escapeHtml(displayWord) : escapeHtml(clozeSentence)}
          </div>
          ${
            !this.reviewRevealed && card.translation
              ? `<div class="text-xs text-[var(--text-muted)] mt-2">${escapeHtml(card.translation)}</div>`
              : ''
          }
        </div>

        <div class="flex justify-center gap-2">
          <button type="button" class="studio-btn text-xs" data-saved-speak="${escapeHtml(card.sentence || card.token)}">
            Hear Sentence
          </button>
          <button type="button" class="studio-btn text-xs" data-card-replay-start="${card.clipStart}" data-card-replay-end="${card.clipEnd}">
            Replay Video Clip
          </button>
        </div>

        ${
          !this.reviewRevealed
            ? `<button id="btn-fsrs-reveal" type="button" class="studio-btn studio-btn-primary w-full min-h-[44px]">
                 Reveal Answer
               </button>`
            : `
            <div class="border-t border-[var(--border-subtle)] pt-3 text-center">
              <div class="text-base font-semibold text-[var(--accent-primary)]">${escapeHtml(card.pinyin)}</div>
              ${sandhi ? `<div class="text-xs text-[var(--text-muted)] mt-0.5">Spoken: ${escapeHtml(sandhi.spokenPinyin)}</div>` : ''}
              <div class="text-sm text-[var(--text-primary)] mt-1.5">${escapeHtml(card.meaning)}</div>
              <div class="font-[var(--font-cjk)] text-xs text-[var(--text-secondary)] mt-2">${escapeHtml(displaySentence)}</div>
            </div>

            <div class="grid grid-cols-4 gap-1.5">
              <button type="button" class="studio-btn studio-btn-danger flex-col py-2 px-1 gap-0.5" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="1">
                <span class="text-xs font-semibold">Again</span>
                <span class="text-[10px] font-mono opacity-80">${previews[1]}</span>
              </button>
              <button type="button" class="studio-btn flex-col py-2 px-1 gap-0.5" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="2">
                <span class="text-xs font-semibold">Hard</span>
                <span class="text-[10px] font-mono text-[var(--text-muted)]">${previews[2]}</span>
              </button>
              <button type="button" class="studio-btn studio-btn-primary flex-col py-2 px-1 gap-0.5" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="3">
                <span class="text-xs font-semibold">Good</span>
                <span class="text-[10px] font-mono opacity-90">${previews[3]}</span>
              </button>
              <button type="button" class="studio-btn studio-btn-success flex-col py-2 px-1 gap-0.5" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="4">
                <span class="text-xs font-semibold">Easy</span>
                <span class="text-[10px] font-mono opacity-90">${previews[4]}</span>
              </button>
            </div>
          `
        }
      </div>
    `;
  }

  renderDev(state: AppState) {
    if (!this.devContainer) return;

    const selected = state.selectedToken;
    const memory = selected ? learningMemory.getRecord(selected) : null;
    const pressure = state.activeOrchestrationDecision?.reviewPressureScore ?? 0;
    const perf = this.actions.getPerformanceStats();

    this.devContainer.innerHTML = `
      <div class="study-card-subtle">
        <h3 class="study-section-title">Phase 2 Engine Performance</h3>
        <div class="grid grid-cols-2 gap-y-2 text-xs">
          <span class="text-[var(--text-muted)]">Lexicon Mode</span>
          <span class="font-mono text-right text-[var(--text-primary)]">${escapeHtml(state.lexiconMode || 'FALLBACK')}</span>

          <span class="text-[var(--text-muted)]">Lexicon Source</span>
          <span class="font-mono text-right text-[var(--accent-primary)]">${escapeHtml(perf.workerSource)}</span>

          <span class="text-[var(--text-muted)]">Worker Boot</span>
          <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${perf.workerBootMs !== null ? `${perf.workerBootMs}ms` : 'Loading...'}</span>

          <span class="text-[var(--text-muted)]">Batch Segment</span>
          <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${perf.lastPrepMs !== null ? `${perf.lastPrepMs}ms (${perf.lastPrepOffThread ? 'worker' : 'sync'})` : '—'}</span>

          <span class="text-[var(--text-muted)]">Entries Indexed</span>
          <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${dictionaryEngine.getLoadedCount().toLocaleString()}</span>

          <span class="text-[var(--text-muted)]">Transcript Mode</span>
          <span class="font-mono text-right text-[var(--text-primary)]">${state.subtitles.length > 60 ? 'Virtualized 60fps' : 'Direct'} (${state.subtitles.length})</span>

          <span class="text-[var(--text-muted)]">Subtitle Offset</span>
          <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${perf.subtitleOffset >= 0 ? '+' : ''}${perf.subtitleOffset.toFixed(2)}s</span>

          <span class="text-[var(--text-muted)]">Review Pressure</span>
          <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${Math.round(pressure * 100)}%</span>
        </div>
      </div>

      <div class="study-card-subtle">
        <h3 class="study-section-title">Selected Token Memory Trace</h3>
        ${
          selected
            ? `
            <div class="grid grid-cols-2 gap-y-2 text-xs">
              <span class="text-[var(--text-muted)]">Token</span>
              <span class="font-mono text-right text-[var(--text-primary)]">${escapeHtml(selected)}</span>

              <span class="text-[var(--text-muted)]">Encounters</span>
              <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${memory?.encounterCount || 0}</span>

              <span class="text-[var(--text-muted)]">Reviews</span>
              <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${memory?.reviewCount || 0}</span>

              <span class="text-[var(--text-muted)]">Saves</span>
              <span class="font-mono tabular-nums text-right text-[var(--text-primary)]">${memory?.saveCount || 0}</span>

              <span class="text-[var(--text-muted)]">Inferred State</span>
              <span class="font-mono text-right text-[var(--text-primary)]">${escapeHtml(state.selectedTokenLearningProfile?.inferredState || 'Uninferred')}</span>

              <span class="text-[var(--text-muted)]">Reinforcement</span>
              <span class="font-mono text-right text-[var(--text-primary)]">${escapeHtml(state.selectedTokenReinforcementClass || 'None')}</span>
            </div>
          `
            : `<p class="text-xs text-[var(--text-muted)] m-0">Tap any token to inspect its memory trace.</p>`
        }
      </div>

      <div class="study-card-subtle">
        <div class="flex items-center justify-between gap-2 mb-2">
          <h3 class="study-section-title m-0">Subtitle Sync Check</h3>
          <button id="btn-run-drift-check" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[30px]">
            Run Check
          </button>
        </div>
        <pre id="dev-drift-output" class="${this.lastDriftReport ? '' : 'hidden'} text-[11px] font-mono text-[var(--text-secondary)] whitespace-pre-wrap m-0 mt-2">${escapeHtml(this.lastDriftReport)}</pre>
      </div>
    `;
  }
}
