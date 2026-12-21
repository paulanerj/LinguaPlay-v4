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
import { formatDictEntry } from '../engine/dictionaryFormatter.ts';
import { formatTimestamp, getRendererScriptMode, getSubtitleTokens } from '../subtitleRenderer.ts';
import { progressStore } from '../engine/progressStore.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import { bookmarkStore } from '../engine/bookmarkStore.ts';
import { buildTonePairDrillQueue, TonePairItem } from '../engine/dictationGrader.ts';
import { renderToneContourSVG } from '../engine/toneContour.ts';
import { CORE_TONE_NUMBERS, toneStatsStore } from '../engine/toneStatsStore.ts';
import { commuteAudioPlayer, CommuteAudioItem, CommutePlayerSnapshot } from '../engine/commuteAudioPlayer.ts';
import { extractChineseCharacters } from '../engine/characterBreakdown.ts';
import { prefetchHanziStrokes } from '../engine/hanziStrokeLoader.ts';
import { WritingLabUpdate, WritingLabWidget } from './writingLabWidget.ts';
import { getSentenceTranslation } from './translationService.ts';
import { soundEffects } from './soundEffects.ts';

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

type ReviewSubView = 'deck' | 'review' | 'write' | 'tones' | 'audio';
type FsrsStudyMode = 'cloze' | 'audio' | 'word';
type DeckFilterMode = 'all' | 'due' | 'learning' | 'mastered' | 'clips';

interface WriteQuizItem {
  char: string;
  word: string;
  pinyin: string;
  meaning: string;
  sourceLabel: string;
}

export class SavedAndDevController {
  private savedContainer: HTMLElement | null;
  private devContainer: HTMLElement | null;
  private actions: SavedAndDevActions;

  private subView: ReviewSubView = 'deck';
  private fsrsMode: FsrsStudyMode = 'cloze';
  private deckFilter: DeckFilterMode = 'all';
  private deckSearch = '';
  private reviewRevealed = false;
  private sessionReviewedCount = 0;
  private lastDriftReport = '';
  private lastExportNote = '';
  private lastMineNote = '';

  // Phase 27: Swipe-to-grade touch state on FSRS card
  private cardSwipeStartX = 0;
  private cardSwipeStartY = 0;
  private cardSwipeTracking = false;

  // Phase 14 & 33: Tone-Pair Minimal Ear Trainer & Adaptive Mastery Matrix state
  private toneQueue: TonePairItem[] = [];
  private toneIndex = 0;
  private toneSelectedKey: string | null = null;
  private toneStreak = 0;
  private toneHideHanzi = false;
  private toneDrillWeakest = false;
  private toneFocusPair: string | null = null;

  // Phase 16: Hands-Free Commute Audio state
  private commuteSource: 'cards' | 'lesson' = 'cards';
  private commuteSnap: CommutePlayerSnapshot = commuteAudioPlayer.getSnapshot();

  // Phase 40: Skritter-Style Guided Writing Quiz Queue
  private writeQueue: WriteQuizItem[] = [];
  private writeIndex = 0;
  private writeCompletedCount = 0;
  private writeBlindMode = true;
  private writeCurrentCompleted = false;
  private reviewWritingLab = new WritingLabWidget();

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

    bookmarkStore.subscribe(() => {
      if (this.subView === 'deck') {
        this.rerenderSaved();
      }
    });

    window.addEventListener('linguaplay:open-review-subview', (e: Event) => {
      const detail = (e as CustomEvent<{ subView?: ReviewSubView; weakestTone?: boolean }>).detail;
      const nextView = detail?.subView;
      if (!nextView) return;
      if (this.subView === 'audio' && nextView !== 'audio' && this.commuteSnap.isPlaying) {
        commuteAudioPlayer.pause();
      }
      this.subView = nextView;
      this.reviewRevealed = false;
      if (nextView === 'tones') {
        if (detail?.weakestTone) {
          this.toneDrillWeakest = true;
          this.toneFocusPair = null;
          this.toneIndex = 0;
        }
        this.refreshToneQueue();
      } else if (nextView === 'audio') {
        this.syncCommuteQueue();
      } else if (nextView === 'write') {
        this.refreshWriteQueue();
      }
      this.rerenderSaved();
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
        } else if (nextView === 'write') {
          this.refreshWriteQueue();
        }
        this.rerenderSaved();
        return;
      }

      if (target.closest('#btn-export-anki')) {
        this.exportAnki();
        return;
      }

      if (target.closest('#btn-mine-scene-cards')) {
        this.mineCurrentSceneCards();
        return;
      }

      const deckFilterBtn = target.closest<HTMLElement>('[data-deck-filter]');
      if (deckFilterBtn?.dataset.deckFilter) {
        this.deckFilter = deckFilterBtn.dataset.deckFilter as DeckFilterMode;
        soundEffects.play('tab', true);
        this.rerenderSaved();
        return;
      }

      const fsrsModeBtn = target.closest<HTMLElement>('[data-fsrs-mode]');
      if (fsrsModeBtn?.dataset.fsrsMode) {
        const nextMode = fsrsModeBtn.dataset.fsrsMode as FsrsStudyMode;
        if (nextMode !== this.fsrsMode) {
          this.fsrsMode = nextMode;
          this.reviewRevealed = false;
          soundEffects.play('tab', true);
          this.rerenderSaved();
          if (nextMode === 'audio') {
            const firstDue = mediaCardStore.getDueCards()[0];
            if (firstDue) this.actions.onSpeakText(firstDue.sentence || firstDue.token, 0.9);
          }
        }
        return;
      }

      if (target.closest('#btn-fsrs-reveal') || target.closest('[data-fsrs-flip-trigger]')) {
        if (
          !target.closest('button:not(#btn-fsrs-reveal)') &&
          !target.closest('input') &&
          !target.closest('textarea')
        ) {
          this.reviewRevealed = !this.reviewRevealed;
          soundEffects.play('flip', true);
          this.rerenderSaved();
          return;
        }
      }

      const rateBtn = target.closest<HTMLElement>('[data-fsrs-rate]');
      if (rateBtn?.dataset.fsrsToken && rateBtn.dataset.fsrsRate) {
        const rating = Number(rateBtn.dataset.fsrsRate) as FSRSRating;
        this.submitFsrsRating(rateBtn.dataset.fsrsToken, rating);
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

      if (target.closest('#btn-tone-drill-weakest')) {
        this.toneDrillWeakest = !this.toneDrillWeakest;
        if (this.toneDrillWeakest) this.toneFocusPair = null;
        this.toneIndex = 0;
        soundEffects.play(this.toneDrillWeakest ? 'toggleOn' : 'toggleOff', true);
        this.refreshToneQueue();
        this.rerenderSaved();
        return;
      }

      const matrixCell = target.closest<HTMLElement>('[data-tone-matrix-pair]');
      if (matrixCell?.dataset.toneMatrixPair) {
        const pair = matrixCell.dataset.toneMatrixPair;
        this.toneFocusPair = this.toneFocusPair === pair ? null : pair;
        if (this.toneFocusPair) this.toneDrillWeakest = false;
        this.toneIndex = 0;
        soundEffects.play('tap', true);
        this.refreshToneQueue();
        this.rerenderSaved();
        const first = this.toneQueue[0];
        if (first) this.actions.onSpeakText(first.token, 0.85);
        return;
      }

      if (target.closest('#btn-tone-stats-reset')) {
        toneStatsStore.reset();
        this.toneStreak = 0;
        this.toneFocusPair = null;
        soundEffects.play('tap', true);
        this.refreshToneQueue();
        this.rerenderSaved();
        return;
      }

      const toneChoice = target.closest<HTMLElement>('[data-tone-choice]');
      if (toneChoice?.dataset.toneChoice) {
        const item = this.toneQueue[this.toneIndex];
        if (!item || this.toneSelectedKey !== null) return;
        this.toneSelectedKey = toneChoice.dataset.toneChoice;
        const isCorrect = this.toneSelectedKey === item.pairKey;
        toneStatsStore.recordAttempt(item.pairKey, isCorrect);
        progressStore.recordDrillCompleted();
        if (isCorrect) {
          this.toneStreak += 1;
          progressStore.recordReview();
          soundEffects.play('success', true);
        } else {
          this.toneStreak = 0;
          soundEffects.play('error', true);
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

      // Phase 40 Skritter-Style Guided Writing Quiz interactions
      if (target.closest('#btn-rw-speak')) {
        const item = this.writeQueue[this.writeIndex];
        if (item) this.actions.onSpeakText(item.word, 0.85);
        return;
      }

      if (target.closest('#btn-rw-hint')) {
        this.reviewWritingLab.showHint();
        return;
      }

      if (target.closest('#btn-rw-animate')) {
        this.reviewWritingLab.playStrokeAnimation();
        return;
      }

      if (target.closest('#btn-rw-clear')) {
        this.writeCurrentCompleted = false;
        document.getElementById('review-write-complete-bar')?.classList.add('hidden');
        this.reviewWritingLab.clear();
        return;
      }

      if (target.closest('#btn-rw-toggle-blind')) {
        this.writeBlindMode = !this.writeBlindMode;
        const showGuide = !this.writeBlindMode;
        this.reviewWritingLab.setGuideVisible(showGuide);
        soundEffects.play(showGuide ? 'toggleOn' : 'toggleOff', true);
        const btn = document.getElementById('btn-rw-toggle-blind');
        if (btn) {
          btn.textContent = 'Guide';
          btn.classList.toggle('is-active', showGuide);
          btn.setAttribute('aria-pressed', String(showGuide));
        }
        const promptEl = document.getElementById('review-write-prompt-word');
        const item = this.writeQueue[this.writeIndex];
        if (promptEl && item) {
          const scriptMode = getRendererScriptMode();
          const displayWord = formatScriptText(item.word, scriptMode);
          const displayChar = formatScriptText(item.char, scriptMode);
          promptEl.textContent =
            showGuide || this.writeCurrentCompleted
              ? displayWord
              : displayWord.replace(displayChar, '＿');
        }
        return;
      }

      if (target.closest('#btn-rw-next') || target.closest('#btn-rw-complete-next')) {
        if (target.closest('#btn-rw-complete-next')) {
          progressStore.recordDrillCompleted();
        }
        if (this.writeQueue.length > 0) {
          this.writeIndex = (this.writeIndex + 1) % this.writeQueue.length;
          this.writeCurrentCompleted = false;
          soundEffects.play('step', true);
          const upcoming = this.writeQueue
            .slice(this.writeIndex, this.writeIndex + 4)
            .map((q) => q.char);
          if (upcoming.length > 0) prefetchHanziStrokes(upcoming);
          this.rerenderSaved();
          const nextItem = this.writeQueue[this.writeIndex];
          if (nextItem) this.actions.onSpeakText(nextItem.word, 0.85);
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

      const clipRemoveBtn = target.closest<HTMLElement>('[data-clip-remove-key]');
      if (clipRemoveBtn?.dataset.clipRemoveKey) {
        e.stopPropagation();
        bookmarkStore.removeByKey(clipRemoveBtn.dataset.clipRemoveKey);
        soundEffects.play('unsave', true);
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

    this.savedContainer?.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement;
      if (target.id === 'input-deck-search') {
        this.deckSearch = target.value;
        this.rerenderSaved();
        const fresh = document.getElementById('input-deck-search') as HTMLInputElement | null;
        if (fresh) {
          fresh.focus();
          fresh.setSelectionRange(fresh.value.length, fresh.value.length);
        }
        return;
      }
      if (target.id === 'input-card-note' && target.dataset.noteToken) {
        mediaCardStore.updateNote(target.dataset.noteToken, target.value);
        return;
      }
      if (target.dataset.clipNoteKey) {
        bookmarkStore.updateNote(target.dataset.clipNoteKey, target.value);
      }
    });

    // Phase 27: Touch Swipe-to-Grade on Revealed FSRS Cards (Right = Good, Left = Again)
    this.savedContainer?.addEventListener(
      'touchstart',
      (e) => {
        if (this.subView !== 'review' || !this.reviewRevealed || e.touches.length !== 1) return;
        const cardEl = (e.target as HTMLElement).closest<HTMLElement>('[data-fsrs-flip-trigger]');
        if (!cardEl || (e.target as HTMLElement).closest('input, textarea, button')) return;
        this.cardSwipeStartX = e.touches[0].clientX;
        this.cardSwipeStartY = e.touches[0].clientY;
        this.cardSwipeTracking = true;
      },
      { passive: true }
    );

    this.savedContainer?.addEventListener(
      'touchend',
      (e) => {
        if (!this.cardSwipeTracking || this.subView !== 'review' || !this.reviewRevealed) {
          this.cardSwipeTracking = false;
          return;
        }
        this.cardSwipeTracking = false;
        const touch = e.changedTouches[0];
        if (!touch) return;
        const dx = touch.clientX - this.cardSwipeStartX;
        const dy = touch.clientY - this.cardSwipeStartY;
        if (Math.abs(dx) < 58 || Math.abs(dx) < Math.abs(dy) * 1.4) return;
        const due = mediaCardStore.getDueCards();
        if (!due[0]) return;
        this.submitFsrsRating(due[0].token, dx > 0 ? 3 : 1);
      },
      { passive: true }
    );

    // Phase 27: Keyboard FSRS Review Shortcuts (Space = Flip, 1-4 = Again/Hard/Good/Easy)
    document.addEventListener('keydown', (e) => {
      if (this.subView !== 'review') return;
      const panel = document.getElementById('tab-panel-saved');
      if (!panel || panel.classList.contains('hidden')) return;
      const activeTag = (document.activeElement as HTMLElement | null)?.tagName;
      if (activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT') return;

      const due = mediaCardStore.getDueCards();
      if (due.length === 0) return;

      if (e.key === ' ' && !this.reviewRevealed) {
        e.preventDefault();
        this.reviewRevealed = true;
        soundEffects.play('flip', true);
        this.rerenderSaved();
        return;
      }
      if (this.reviewRevealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        this.submitFsrsRating(due[0].token, Number(e.key) as FSRSRating);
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

  private submitFsrsRating(token: string, rating: FSRSRating) {
    mediaCardStore.reviewCard(token, rating);
    progressStore.recordReview();
    if (rating >= 3 && wordStatusStore.getStatus(token) < 2) {
      wordStatusStore.setStatus(token, 2);
    }
    soundEffects.play(rating === 1 ? 'error' : 'success', true);
    this.sessionReviewedCount += 1;
    this.reviewRevealed = false;
    this.rerenderSaved();
    if (this.fsrsMode === 'audio') {
      const nextDue = mediaCardStore.getDueCards()[0];
      if (nextDue) {
        setTimeout(() => this.actions.onSpeakText(nextDue.sentence || nextDue.token, 0.9), 180);
      }
    }
  }

  private mineCurrentSceneCards() {
    const subs = this.lastState?.subtitles || [];
    if (subs.length === 0) {
      this.lastMineNote = 'Load a lesson first to mine vocabulary.';
      this.rerenderSaved();
      return;
    }

    const activeIdx = this.lastState?.activeSubtitleId
      ? Math.max(0, subs.findIndex((s) => s.id === this.lastState?.activeSubtitleId))
      : 0;
    const windowSubs = [
      ...subs.slice(activeIdx, activeIdx + 12),
      ...subs.slice(0, activeIdx)
    ];

    const savedSet = mediaCardStore.getSavedTokens();
    const lessonTitle =
      document.getElementById('cinema-stage-title')?.textContent?.trim() || 'Active Lesson';
    let mined = 0;

    for (const sub of windowSubs) {
      if (mined >= 5) break;
      const tokens = getSubtitleTokens(sub);
      const trans = getSentenceTranslation(sub);
      for (const tok of tokens) {
        if (mined >= 5) break;
        if (!tok || savedSet.has(tok) || !/[\u4e00-\u9fff]/.test(tok)) continue;
        if (wordStatusStore.isKnownOrIgnored(tok)) continue;
        const lookup = dictionaryEngine.getEntry(tok);
        if (!lookup.entry || lookup.truthStatus === 'NON_LEXICAL') continue;

        const formatted = formatDictEntry(lookup.entry, tok);
        mediaCardStore.upsertCard({
          token: tok,
          pinyin: formatted.displayPinyin || lookup.entry.pinyin,
          meaning: formatted.primarySummary,
          sentence: sub.text,
          translation: trans.natural,
          clipStart: sub.start,
          clipEnd: sub.end,
          lessonTitle
        });
        savedSet.add(tok);
        if (wordStatusStore.getStatus(tok) === 0) {
          wordStatusStore.setStatus(tok, 1);
        }
        mined += 1;
      }
    }

    if (mined > 0) {
      soundEffects.play('success', true);
      this.lastMineNote = `Mined ${mined} context ${mined === 1 ? 'card' : 'cards'} from this scene.`;
    } else {
      soundEffects.play('tap', true);
      this.lastMineNote = 'All new words in this scene are already saved or known.';
    }
    this.rerenderSaved();
  }

  private lastState: AppState | null = null;
  private lastSubtitlesRef: AppState['subtitles'] | null = null;

  private refreshToneQueue() {
    const subs = this.lastState?.subtitles || [];
    const prioritized = this.toneFocusPair
      ? [this.toneFocusPair]
      : this.toneDrillWeakest
        ? toneStatsStore.getWeakestPairs(5)
        : undefined;
    this.toneQueue = buildTonePairDrillQueue(subs, prioritized);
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
      if (this.subView === 'write' && this.writeQueue.length === 0) this.refreshWriteQueue();
    }
    if (!this.savedContainer) return;

    const scriptMode = getRendererScriptMode();
    const allCards = mediaCardStore.getAllCards();
    const dueCards = mediaCardStore.getDueCards();
    const metrics = state.sessionMetrics;

    const mobileBadge = document.getElementById('mobile-review-badge');
    if (mobileBadge) {
      mobileBadge.textContent = dueCards.length > 99 ? '99+' : String(dueCards.length);
      mobileBadge.classList.toggle('hidden', dueCards.length === 0);
    }

    const headerHtml = `
      <div class="flex flex-col gap-2">
        <div class="segmented-control w-full grid grid-cols-5" role="group" aria-label="Review tools">
          <button type="button" class="segmented-btn ${this.subView === 'deck' ? 'is-active' : ''}" data-saved-view="deck">
            Deck
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'review' ? 'is-active' : ''}" data-saved-view="review">
            FSRS
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'write' ? 'is-active' : ''}" data-saved-view="write">
            Write
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'tones' ? 'is-active' : ''}" data-saved-view="tones">
            Tones
          </button>
          <button type="button" class="segmented-btn ${this.subView === 'audio' ? 'is-active' : ''}" data-saved-view="audio">
            Audio
          </button>
        </div>
        ${
          this.subView === 'deck'
            ? `<div class="flex items-center justify-between gap-2 flex-wrap">
                 <span class="text-xs text-[var(--text-muted)]">${escapeHtml(this.lastMineNote || this.lastExportNote || 'Context-rich FSRS media deck')}</span>
                 <div class="flex items-center gap-1.5">
                   <button id="btn-mine-scene-cards" type="button" class="studio-btn studio-btn-primary text-xs py-1 px-2.5 min-h-[32px]" title="Auto-capture up to 5 new words from the current scene">
                     + Mine Scene
                   </button>
                   ${
                     allCards.length > 0
                       ? `<button id="btn-export-anki" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px]">
                            Anki TSV
                          </button>`
                       : ''
                   }
                 </div>
               </div>`
            : ''
        }
      </div>
    `;

    if (this.subView === 'review') {
      this.savedContainer.innerHTML = `${headerHtml}${this.renderReviewStudio(dueCards, scriptMode)}`;
      return;
    }

    if (this.subView === 'write') {
      if (this.writeQueue.length === 0) this.refreshWriteQueue();
      const activeItem = this.writeQueue[this.writeIndex];
      const existingCanvas = document.getElementById('review-writing-canvas') as HTMLCanvasElement | null;
      if (
        existingCanvas &&
        activeItem &&
        existingCanvas.dataset.writeChar === activeItem.char &&
        existingCanvas.dataset.writeIndex === String(this.writeIndex) &&
        existingCanvas.dataset.writeScript === scriptMode
      ) {
        return;
      }
      this.savedContainer.innerHTML = `${headerHtml}${this.renderWriteQuiz(scriptMode)}`;
      this.mountReviewWritingCanvas();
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

    const allBookmarks = bookmarkStore.getAll();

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
          <div class="text-lg font-bold font-mono tabular-nums text-[var(--text-primary)]">${allBookmarks.length > 0 ? allBookmarks.length : metrics?.tokensSeen || 0}</div>
          <div class="text-xs text-[var(--text-muted)]">${allBookmarks.length > 0 ? 'Clips' : 'Seen'}</div>
        </div>
      </div>
    `;

    if (allCards.length === 0 && allBookmarks.length === 0) {
      this.savedContainer.innerHTML = `
        ${headerHtml}
        ${summaryHtml}
        <div class="flex flex-col items-center justify-center text-center py-8 px-4 gap-3">
          <div>
            <p class="text-sm font-medium text-[var(--text-primary)] m-0">Your flashcard deck is empty</p>
            <p class="text-xs text-[var(--text-muted)] mt-1.5 max-w-[30ch] leading-relaxed m-0">
              Tap any word while watching to save it, bookmark favorite lines in the transcript, or mine 5 context-rich cards right now.
            </p>
          </div>
          <button id="btn-mine-scene-cards" type="button" class="studio-btn studio-btn-primary min-h-[42px] px-4 text-xs font-semibold">
            + Mine 5 Words from Current Scene
          </button>
        </div>
      `;
      return;
    }

    const q = this.deckSearch.trim().toLowerCase();
    const filterControlsHtml = `
      <div class="flex flex-col gap-2">
        <div class="flex items-center gap-2">
          <input
            id="input-deck-search"
            type="search"
            class="deck-search-input"
            placeholder="${this.deckFilter === 'clips' ? 'Filter bookmarked sentences…' : 'Filter cards by Hanzi, pinyin, or meaning…'}"
            value="${escapeHtml(this.deckSearch)}"
            aria-label="Filter deck items"
          />
        </div>
        <div class="segmented-control w-full grid grid-cols-5" role="group" aria-label="Filter deck status">
          <button type="button" class="segmented-btn text-xs ${this.deckFilter === 'all' ? 'is-active' : ''}" data-deck-filter="all">All</button>
          <button type="button" class="segmented-btn text-xs ${this.deckFilter === 'due' ? 'is-active' : ''}" data-deck-filter="due">Due</button>
          <button type="button" class="segmented-btn text-xs ${this.deckFilter === 'learning' ? 'is-active' : ''}" data-deck-filter="learning">Learn</button>
          <button type="button" class="segmented-btn text-xs ${this.deckFilter === 'mastered' ? 'is-active' : ''}" data-deck-filter="mastered">Done</button>
          <button type="button" class="segmented-btn text-xs ${this.deckFilter === 'clips' ? 'is-active' : ''}" data-deck-filter="clips">Clips</button>
        </div>
      </div>
    `;

    if (this.deckFilter === 'clips') {
      const filteredClips = allBookmarks.filter((clip) => {
        if (!q) return true;
        return (
          clip.text.toLowerCase().includes(q) ||
          clip.translation.toLowerCase().includes(q) ||
          clip.lessonTitle.toLowerCase().includes(q) ||
          (clip.note || '').toLowerCase().includes(q)
        );
      });

      const clipsHtml =
        filteredClips.length === 0
          ? `<div class="text-center text-xs text-[var(--text-muted)] py-6">${allBookmarks.length === 0 ? 'Bookmark any subtitle line in the Transcript to save it here.' : 'No bookmarked clips match this filter.'}</div>`
          : filteredClips
              .map((clip) => {
                const displaySentence = formatScriptText(clip.text, scriptMode);
                return `
                  <div class="study-card-subtle flex flex-col gap-2">
                    <div class="flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <span class="truncate">${escapeHtml(clip.lessonTitle)}</span>
                      <span class="font-mono tabular-nums shrink-0">${formatTimestamp(clip.start)}</span>
                    </div>
                    <div class="font-[var(--font-cjk)] text-base font-medium text-[var(--text-primary)] leading-snug">
                      ${escapeHtml(displaySentence)}
                    </div>
                    ${
                      clip.translation
                        ? `<div class="text-xs text-[var(--text-secondary)] leading-relaxed">${escapeHtml(clip.translation)}</div>`
                        : ''
                    }
                    <input
                      type="text"
                      class="card-note-input"
                      data-clip-note-key="${escapeHtml(clip.key)}"
                      placeholder="Add a personal study note for this line…"
                      value="${escapeHtml(clip.note || '')}"
                      aria-label="Personal note for bookmarked line"
                    />
                    <div class="grid grid-cols-3 gap-1.5 pt-0.5">
                      <button type="button" class="studio-btn text-xs min-h-[38px]" data-saved-speak="${escapeHtml(clip.text)}">
                        Speak
                      </button>
                      <button type="button" class="studio-btn text-xs min-h-[38px]" data-card-replay-start="${clip.start}" data-card-replay-end="${clip.end}">
                        Replay Clip
                      </button>
                      <button type="button" class="studio-btn studio-btn-ghost text-xs min-h-[38px]" data-clip-remove-key="${escapeHtml(clip.key)}">
                        Remove
                      </button>
                    </div>
                  </div>
                `;
              })
              .join('');

      this.savedContainer.innerHTML = `
        ${headerHtml}
        ${summaryHtml}
        ${filterControlsHtml}
        <div class="flex flex-col gap-2.5">${clipsHtml}</div>
      `;
      return;
    }

    const filteredCards = allCards.filter((card) => {
      if (this.deckFilter === 'due' && !isCardDue(card.fsrs)) return false;
      if (this.deckFilter === 'mastered' && !(card.fsrs.state === 'review' && card.fsrs.stability >= 3)) return false;
      if (this.deckFilter === 'learning' && card.fsrs.state === 'review' && card.fsrs.stability >= 3) return false;
      if (!q) return true;
      return (
        card.token.toLowerCase().includes(q) ||
        card.pinyin.toLowerCase().includes(q) ||
        card.meaning.toLowerCase().includes(q) ||
        card.sentence.toLowerCase().includes(q)
      );
    });

    const itemsHtml =
      filteredCards.length === 0
        ? `<div class="text-center text-xs text-[var(--text-muted)] py-6">No flashcards match this filter.</div>`
        : filteredCards
            .map((card) => {
              const displayWord = formatScriptText(card.token, scriptMode);
              const displaySentence = formatScriptText(card.sentence, scriptMode);
              const dueLabel = this.formatDueLabel(card);
              const dictHit = dictionaryEngine.getEntry(card.token).entry;
              const formatted = formatDictEntry(
                dictHit || { pinyin: card.pinyin, meaning: card.meaning },
                card.token
              );
              const displayPinyin = formatted.displayPinyin || card.pinyin;
              const sandhi = detectToneSandhi(card.token, displayPinyin);
              const primary = formatted.primarySummary || card.meaning;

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
                        <div class="flex items-baseline gap-1.5 min-w-0 flex-wrap">
                          <span class="font-[var(--font-cjk)] text-lg font-semibold text-[var(--text-primary)]">${escapeHtml(displayWord)}</span>
                          <span class="text-xs text-[var(--accent-primary)] truncate">${escapeHtml(displayPinyin)}</span>
                          ${sandhi ? `<span class="sandhi-inline text-[11px]">→ ${escapeHtml(sandhi.spokenPinyin)}</span>` : ''}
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
      ${filterControlsHtml}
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

      ${this.renderTonePairMasteryMatrix()}
    `;
  }

  private renderTonePairMasteryMatrix(): string {
    const overall = toneStatsStore.getOverallStats();
    const overallSummary =
      overall.totalAttempts > 0
        ? `${overall.masteredPairs}/16 mastered · ${overall.accuracyPercent}% (${overall.totalCorrect}/${overall.totalAttempts})`
        : '0/16 mastered · Tap any cell to focus';

    const colHeaders = CORE_TONE_NUMBERS.map(
      (t2) => `<div class="tone-matrix-axis">2nd: T${t2}</div>`
    ).join('');

    const rowsHtml = CORE_TONE_NUMBERS.map((t1) => {
      const cells = CORE_TONE_NUMBERS.map((t2) => {
        const pairKey = `${t1}-${t2}`;
        const stat = toneStatsStore.getStat(pairKey);
        const acc = toneStatsStore.getAccuracyPercent(pairKey);
        const isFocused = this.toneFocusPair === pairKey;
        let stateCls = 'is-untested';
        if (acc !== null) {
          if (acc >= 80) stateCls = 'is-strong';
          else if (acc >= 55) stateCls = 'is-mid';
          else stateCls = 'is-weak';
        }
        return `
          <button
            type="button"
            class="tone-matrix-cell ${stateCls} ${isFocused ? 'is-focused' : ''}"
            data-tone-matrix-pair="${pairKey}"
            aria-pressed="${isFocused ? 'true' : 'false'}"
            title="Tone ${t1} + Tone ${t2}: ${stat.attempts > 0 ? `${stat.correct}/${stat.attempts} correct (${acc}%)` : 'Not practiced yet'} — tap to drill"
          >
            <span class="tone-matrix-pair font-mono">${t1}+${t2}</span>
            <span class="tone-matrix-pct tabular-nums">${acc !== null ? `${acc}%` : '—'}</span>
          </button>
        `;
      }).join('');

      return `
        <div class="tone-matrix-axis tone-matrix-row-label">T${t1}</div>
        ${cells}
      `;
    }).join('');

    return `
      <div class="study-card-subtle flex flex-col gap-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="min-w-0">
            <div class="text-xs font-semibold text-[var(--text-primary)]">4×4 Tone-Pair Mastery Matrix</div>
            <div class="text-[11px] font-mono tabular-nums text-[var(--text-muted)] mt-0.5">${overallSummary}</div>
          </div>
          <div class="flex items-center gap-1.5">
            <button
              id="btn-tone-drill-weakest"
              type="button"
              class="filter-tab-btn min-h-[34px] px-2.5 text-xs ${this.toneDrillWeakest ? 'is-active' : ''}"
              aria-pressed="${this.toneDrillWeakest ? 'true' : 'false'}"
            >
              ${this.toneDrillWeakest ? '✓ Weakest Pairs' : 'Drill Weakest'}
            </button>
            ${
              overall.totalAttempts > 0
                ? `<button id="btn-tone-stats-reset" type="button" class="studio-btn studio-btn-ghost text-[11px] py-1 px-2 min-h-[34px]" title="Reset tone accuracy history">Reset</button>`
                : ''
            }
          </div>
        </div>

        ${
          this.toneFocusPair
            ? `<div class="text-[11px] text-[var(--accent-primary)]">Focused on Tone ${this.toneFocusPair.replace('-', ' + Tone ')} · Tap cell again to return to all pairs.</div>`
            : ''
        }

        <div class="tone-matrix-grid" role="grid" aria-label="16 Mandarin tone pair accuracy grid">
          <div class="tone-matrix-axis"></div>
          ${colHeaders}
          ${rowsHtml}
        </div>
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
        <div class="study-card-subtle text-center py-9 px-4 flex flex-col items-center gap-3">
          <div>
            <div class="text-base font-semibold text-[var(--status-success)]">All caught up</div>
            <p class="text-xs text-[var(--text-secondary)] mt-1.5 mb-0 leading-relaxed max-w-[30ch]">
              ${
                this.sessionReviewedCount > 0
                  ? `You completed ${this.sessionReviewedCount} ${this.sessionReviewedCount === 1 ? 'review' : 'reviews'} this session. Great retention momentum!`
                  : 'No cards are currently due for FSRS review. Save words while watching or mine new words from the current scene.'
              }
            </p>
          </div>
          <button id="btn-mine-scene-cards" type="button" class="studio-btn studio-btn-primary text-xs min-h-[40px] px-4">
            + Mine Scene Words
          </button>
        </div>
      `;
    }

    const card = dueCards[0];
    const displayWord = formatScriptText(card.token, scriptMode);
    const displaySentence = formatScriptText(card.sentence || card.token, scriptMode);
    const clozeSentence = displaySentence.replace(displayWord, '【 _____ 】');
    const previews = previewAllRatings(card.fsrs);

    const dictHit = dictionaryEngine.getEntry(card.token).entry;
    const formatted = formatDictEntry(
      dictHit || { pinyin: card.pinyin, meaning: card.meaning },
      card.token
    );
    const displayPinyin = formatted.displayPinyin || card.pinyin;
    const displayMeaning = formatted.primarySummary || card.meaning;

    const sandhi = detectToneSandhi(card.token, displayPinyin);
    const contourPinyin = sandhi ? sandhi.spokenPinyin : displayPinyin;
    const contourSvg = contourPinyin ? renderToneContourSVG(contourPinyin) : '';
    const sessionTotal = this.sessionReviewedCount + dueCards.length;
    const sessionPct = sessionTotal > 0 ? Math.round((this.sessionReviewedCount / sessionTotal) * 100) : 0;

    const frontFaceHtml =
      this.fsrsMode === 'audio'
        ? `
          <div class="text-[11px] font-medium text-[var(--text-muted)]">Audio Recall · Listen &amp; recall meaning</div>
          <button
            type="button"
            class="studio-btn studio-btn-primary rounded-full w-[62px] h-[62px] p-0 my-3"
            data-saved-speak="${escapeHtml(card.sentence || card.token)}"
            aria-label="Play audio prompt"
          >
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
              <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
            </svg>
          </button>
          <div class="text-xs text-[var(--text-muted)]">Tap card to reveal Hanzi, pinyin &amp; meaning</div>
        `
        : this.fsrsMode === 'word'
        ? `
          <div class="text-[11px] font-medium text-[var(--text-muted)]">Hanzi Recognition · Tap card to flip</div>
          <div class="font-[var(--font-cjk)] text-4xl font-bold text-[var(--text-primary)] leading-tight my-4">
            ${escapeHtml(displayWord)}
          </div>
          <div class="text-xs text-[var(--text-muted)]">Recall tones &amp; meaning before revealing</div>
        `
        : `
          ${
            card.thumbnailDataUrl
              ? `<img src="${card.thumbnailDataUrl}" alt="Scene context" class="w-full h-32 rounded-[var(--radius-md)] object-cover border border-[var(--border-subtle)] mb-2" />`
              : ''
          }
          <div class="text-[11px] font-medium text-[var(--text-muted)]">Context Cloze · Tap card to flip</div>
          <div class="font-[var(--font-cjk)] text-2xl font-bold text-[var(--text-primary)] leading-snug my-2">
            ${escapeHtml(clozeSentence)}
          </div>
          ${
            card.translation
              ? `<div class="text-xs text-[var(--text-secondary)] leading-relaxed">${escapeHtml(card.translation)}</div>`
              : ''
          }
        `;

    return `
      <div class="flex flex-col gap-3">
        <!-- Phase 27: 3-Mode FSRS Switcher -->
        <div class="segmented-control w-full grid grid-cols-3" role="group" aria-label="FSRS study mode">
          <button type="button" class="segmented-btn text-xs ${this.fsrsMode === 'cloze' ? 'is-active' : ''}" data-fsrs-mode="cloze">Context Cloze</button>
          <button type="button" class="segmented-btn text-xs ${this.fsrsMode === 'audio' ? 'is-active' : ''}" data-fsrs-mode="audio">Audio Recall</button>
          <button type="button" class="segmented-btn text-xs ${this.fsrsMode === 'word' ? 'is-active' : ''}" data-fsrs-mode="word">Hanzi Only</button>
        </div>

        <!-- Session Progress Strip -->
        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between text-xs text-[var(--text-muted)]">
            <span>${dueCards.length} due · ${this.sessionReviewedCount} done</span>
            <span class="font-mono tabular-nums">Reps: ${card.fsrs.reps}</span>
          </div>
          <div class="w-full h-1.5 rounded-full bg-[var(--surface-elevated)] overflow-hidden">
            <div class="h-full rounded-full bg-[var(--accent-primary)] transition-all" style="width: ${Math.max(4, sessionPct)}%;"></div>
          </div>
        </div>

        <!-- Tactile 3D Flip Flashcard (Swipe Right = Good, Left = Again when revealed) -->
        <div class="fsrs-flip-stage">
          <div class="fsrs-flip-card ${this.reviewRevealed ? 'is-flipped' : ''}" data-fsrs-flip-trigger="true">
            <div class="fsrs-flip-face fsrs-flip-front">
              ${frontFaceHtml}
            </div>

            <div class="fsrs-flip-face fsrs-flip-back">
              <div class="font-[var(--font-cjk)] text-3xl font-bold text-[var(--accent-primary)] leading-tight">
                ${escapeHtml(displayWord)}
              </div>
              <div class="flex items-baseline justify-center gap-2 mt-1 flex-wrap">
                <span class="text-base font-semibold text-[var(--text-primary)]">${escapeHtml(displayPinyin)}</span>
                ${sandhi ? `<span class="sandhi-inline">→ ${escapeHtml(sandhi.spokenPinyin)}</span>` : ''}
              </div>
              ${contourSvg ? `<div class="my-2 flex justify-center">${contourSvg}</div>` : ''}
              <div class="text-sm text-[var(--text-primary)] font-medium mt-1">${escapeHtml(displayMeaning)}</div>
              <div class="font-[var(--font-cjk)] text-xs text-[var(--text-secondary)] mt-2 pt-2 border-t border-[var(--border-subtle)] w-full">
                ${escapeHtml(displaySentence)}
              </div>
              ${
                card.translation
                  ? `<div class="text-[11px] text-[var(--text-muted)] mt-1">${escapeHtml(card.translation)}</div>`
                  : ''
              }
              <input
                id="input-card-note"
                type="text"
                class="card-note-input mt-2.5"
                data-note-token="${escapeHtml(card.token)}"
                placeholder="Add personal mnemonic note (exports to Anki)…"
                value="${escapeHtml(card.note || '')}"
                aria-label="Personal mnemonic note"
              />
            </div>
          </div>
        </div>

        <!-- Quick Audio Context Row -->
        <div class="grid grid-cols-2 gap-2">
          <button type="button" class="studio-btn min-h-[42px] text-xs" data-saved-speak="${escapeHtml(card.sentence || card.token)}">
            Hear Sentence
          </button>
          <button type="button" class="studio-btn min-h-[42px] text-xs" data-card-replay-start="${card.clipStart}" data-card-replay-end="${card.clipEnd}">
            Replay Video Clip
          </button>
        </div>

        ${
          !this.reviewRevealed
            ? `<button id="btn-fsrs-reveal" type="button" class="studio-btn studio-btn-primary w-full min-h-[46px] font-semibold">
                 Flip &amp; Reveal Answer
               </button>`
            : `
            <div class="flex flex-col gap-1.5">
              <div class="grid grid-cols-4 gap-1.5">
                <button type="button" class="studio-btn studio-btn-danger flex-col py-2.5 px-1 gap-0.5 min-h-[52px]" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="1">
                  <span class="text-xs font-semibold">Again</span>
                  <span class="text-[10px] font-mono tabular-nums opacity-80">${previews[1]}</span>
                </button>
                <button type="button" class="studio-btn flex-col py-2.5 px-1 gap-0.5 min-h-[52px]" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="2">
                  <span class="text-xs font-semibold">Hard</span>
                  <span class="text-[10px] font-mono tabular-nums text-[var(--text-muted)]">${previews[2]}</span>
                </button>
                <button type="button" class="studio-btn studio-btn-primary flex-col py-2.5 px-1 gap-0.5 min-h-[52px]" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="3">
                  <span class="text-xs font-semibold">Good</span>
                  <span class="text-[10px] font-mono tabular-nums opacity-90">${previews[3]}</span>
                </button>
                <button type="button" class="studio-btn studio-btn-success flex-col py-2.5 px-1 gap-0.5 min-h-[52px]" data-fsrs-token="${escapeHtml(card.token)}" data-fsrs-rate="4">
                  <span class="text-xs font-semibold">Easy</span>
                  <span class="text-[10px] font-mono tabular-nums opacity-90">${previews[4]}</span>
                </button>
              </div>
              <div class="text-[11px] text-center text-[var(--text-muted)]">Swipe card ← Again · Good → (or keys 1–4)</div>
            </div>
          `
        }
      </div>
    `;
  }

  private refreshWriteQueue() {
    const queue: WriteQuizItem[] = [];
    const seenChars = new Set<string>();

    const pushWordChars = (word: string, fallbackPinyin: string, fallbackMeaning: string, sourceLabel: string) => {
      const chars = extractChineseCharacters(word);
      if (chars.length === 0) return;
      const entry = dictionaryEngine.getEntry(word).entry;
      const formatted = formatDictEntry(
        entry || { pinyin: fallbackPinyin, meaning: fallbackMeaning },
        word
      );
      const displayPinyin = formatted.displayPinyin || fallbackPinyin;
      const displayMeaning = formatted.primarySummary || fallbackMeaning;

      for (const ch of chars) {
        if (seenChars.has(ch)) continue;
        seenChars.add(ch);
        queue.push({
          char: ch,
          word,
          pinyin: displayPinyin,
          meaning: displayMeaning,
          sourceLabel
        });
        if (queue.length >= 28) return;
      }
    };

    // 1. Prioritize due flashcards, then all saved deck cards
    const dueCards = mediaCardStore.getDueCards();
    for (const card of dueCards) {
      pushWordChars(card.token, card.pinyin, card.meaning, 'Due Card');
      if (queue.length >= 28) break;
    }
    if (queue.length < 28) {
      for (const card of mediaCardStore.getAllCards()) {
        pushWordChars(card.token, card.pinyin, card.meaning, 'Deck');
        if (queue.length >= 28) break;
      }
    }

    // 2. Include words currently marked Learning or Familiar
    if (queue.length < 28) {
      const statusMap = wordStatusStore.exportMap();
      for (const [token, status] of Object.entries(statusMap)) {
        if (status === 1 || status === 2) {
          pushWordChars(token, '', '', status === 1 ? 'Learning' : 'Familiar');
          if (queue.length >= 28) break;
        }
      }
    }

    // 3. Fallback to active scene lexical tokens so new learners can practice immediately
    if (queue.length < 16 && this.lastState?.subtitles) {
      for (const sub of this.lastState.subtitles) {
        for (const tok of getSubtitleTokens(sub)) {
          const hit = dictionaryEngine.getEntry(tok);
          if (hit.truthStatus === 'NON_LEXICAL' || !hit.entry) continue;
          pushWordChars(tok, hit.entry.pinyin || '', hit.entry.meaning || '', 'Scene');
          if (queue.length >= 20) break;
        }
        if (queue.length >= 20) break;
      }
    }

    this.writeQueue = queue;
    if (this.writeIndex >= this.writeQueue.length) {
      this.writeIndex = 0;
    }
    this.writeCurrentCompleted = false;

    if (this.writeQueue.length > 0) {
      prefetchHanziStrokes(this.writeQueue.slice(this.writeIndex, this.writeIndex + 5).map((q) => q.char));
    }
  }

  private renderWriteQuiz(scriptMode: 'simplified' | 'traditional'): string {
    if (this.writeQueue.length === 0) {
      return `
        <div class="flex flex-col items-center justify-center text-center py-8 px-4 gap-3">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">No characters queued for writing</p>
          <p class="text-xs text-[var(--text-muted)] m-0 max-w-[30ch]">
            Save words from the video or open a lesson to practice stroke-by-stroke Hanzi recall.
          </p>
        </div>
      `;
    }

    const item = this.writeQueue[this.writeIndex];
    const displayWord = formatScriptText(item.word, scriptMode);
    const displayChar = formatScriptText(item.char, scriptMode);
    const showGuide = !this.writeBlindMode;
    const maskedWord =
      showGuide || this.writeCurrentCompleted
        ? displayWord
        : displayWord.replace(displayChar, '＿');

    return `
      <div class="flex flex-col gap-3">
        <div class="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span class="tabular-nums">Character ${this.writeIndex + 1} / ${this.writeQueue.length} · <span id="review-write-done-count">${this.writeCompletedCount}</span> written</span>
          <span>${escapeHtml(item.sourceLabel)}</span>
        </div>

        <div class="study-card-subtle">
          <div class="flex items-start justify-between gap-2">
            <div class="min-w-0 flex-1">
              <div class="flex items-baseline gap-2.5 flex-wrap">
                <span id="review-write-prompt-word" class="font-[var(--font-cjk)] text-2xl font-bold text-[var(--text-primary)] tracking-wide">${escapeHtml(maskedWord)}</span>
                <span class="text-sm font-semibold text-[var(--accent-primary)]">${escapeHtml(item.pinyin)}</span>
              </div>
              <div class="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed">${escapeHtml(item.meaning)}</div>
            </div>
            <button
              id="btn-rw-speak"
              type="button"
              class="studio-icon-btn w-[40px] h-[40px] shrink-0"
              aria-label="Pronounce word"
              title="Listen"
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            </button>
          </div>
          <div class="flex items-center justify-between text-[11px] text-[var(--text-muted)] mt-2 pt-2 border-t border-[var(--border-subtle)]">
            <span>Write from memory · tap Guide anytime</span>
            <span id="review-write-strokes" class="font-mono tabular-nums">Loading…</span>
          </div>
        </div>

        <div class="flex flex-col items-center gap-2">
          <canvas
            id="review-writing-canvas"
            class="writing-lab-canvas"
            width="216"
            height="216"
            data-write-char="${escapeHtml(item.char)}"
            data-write-index="${this.writeIndex}"
            data-write-script="${scriptMode}"
            aria-label="Draw character ${escapeHtml(displayChar)} from memory"
          ></canvas>

          <div id="review-write-status" class="writing-feedback-line text-center" aria-live="polite">
            Loading stroke order…
          </div>

          <div id="review-write-complete-bar" class="${this.writeCurrentCompleted ? '' : 'hidden'} w-full study-card-subtle flex items-center justify-between gap-2 border-[var(--status-success)]">
            <div class="text-xs font-medium text-[var(--status-success)]">
              ${escapeHtml(displayChar)} mastered — logged to daily review!
            </div>
            <button id="btn-rw-complete-next" type="button" class="studio-btn studio-btn-primary text-xs py-1.5 px-3 min-h-[36px] shrink-0">
              Next ›
            </button>
          </div>

          <div class="grid grid-cols-5 gap-1.5 w-full mt-0.5">
            <button id="btn-rw-hint" type="button" class="studio-btn text-xs px-1 min-h-[40px]" title="Flash next stroke">
              Hint
            </button>
            <button
              id="btn-rw-toggle-blind"
              type="button"
              class="studio-btn text-xs px-1 min-h-[40px] ${showGuide ? 'is-active' : ''}"
              aria-pressed="${showGuide}"
              title="Toggle character outline guide"
            >
              Guide
            </button>
            <button id="btn-rw-animate" type="button" class="studio-btn text-xs px-1 min-h-[40px]" title="Animate stroke order">
              Play
            </button>
            <button id="btn-rw-clear" type="button" class="studio-btn studio-btn-ghost text-xs px-1 min-h-[40px]" title="Clear canvas">
              Clear
            </button>
            <button id="btn-rw-next" type="button" class="studio-btn studio-btn-primary text-xs px-1 min-h-[40px]" title="Next character">
              Next ›
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private mountReviewWritingCanvas() {
    const canvas = document.getElementById('review-writing-canvas') as HTMLCanvasElement | null;
    const item = this.writeQueue[this.writeIndex];
    if (!canvas || !item) return;

    this.reviewWritingLab.setGuideVisible(!this.writeBlindMode);
    this.reviewWritingLab.mount(canvas, item.char, (update) => {
      this.handleReviewWriteUpdate(update);
    });
  }

  private handleReviewWriteUpdate(update: WritingLabUpdate) {
    const strokeEl = document.getElementById('review-write-strokes');
    if (strokeEl) {
      strokeEl.textContent = update.total > 0 ? `${update.drawn} / ${update.total} strokes` : 'Free trace';
    }

    const statusEl = document.getElementById('review-write-status');
    if (statusEl) {
      statusEl.textContent = update.feedback;
      statusEl.classList.toggle('is-success', update.status === 'complete' || update.status === 'correct');
      statusEl.classList.toggle('is-error', update.status === 'mistake');
    }

    if (update.status === 'complete' && !this.writeCurrentCompleted) {
      this.writeCurrentCompleted = true;
      this.writeCompletedCount += 1;
      progressStore.recordReview();

      const doneEl = document.getElementById('review-write-done-count');
      if (doneEl) doneEl.textContent = String(this.writeCompletedCount);

      const promptEl = document.getElementById('review-write-prompt-word');
      const item = this.writeQueue[this.writeIndex];
      if (promptEl && item) {
        promptEl.textContent = formatScriptText(item.word, getRendererScriptMode());
      }

      document.getElementById('review-write-complete-bar')?.classList.remove('hidden');
    }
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
