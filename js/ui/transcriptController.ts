/**
 * PURPOSE: Virtualized 60fps Interactive Transcript Controller with Subtitle Scrubbing,
 *          Tactile Thumb Scrub Rail, Dynamic Row Height Measurement & HSK Search/Filters (Phases 2, 9 & 11).
 * WHY THIS EXISTS: Turns the subtitle list itself into a responsive timeline: learners can browse,
 *                  search/filter 3,000+ lines at 60fps, or enable Scrub Mode / drag the thumb rail
 *                  to continuously scrub the video using only the subtitles.
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import {
  formatTimestamp,
  getRendererScriptMode,
  getSmartPinyinFade,
  getSubtitleTokens,
  renderSubtitleRow,
  resolveHskTokenClass
} from '../subtitleRenderer.ts';
import { analyzeComprehension } from '../engine/comprehensibleInput.ts';
import { getSentenceTranslation } from './translationService.ts';
import { extractSceneVocabBriefing } from '../engine/customLessonStore.ts';
import { formatScriptText } from '../engine/linguisticAnalyzer.ts';
import { getDisplayPinyin } from '../engine/dictionaryFormatter.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import { bookmarkStore } from '../engine/bookmarkStore.ts';
import { soundEffects } from './soundEffects.ts';
import { matchesHskTranscriptFilter } from '../engine/hskBands.ts';
import { seekActiveExternalAdapter } from '../engineLoop.ts';
import { getClassicFilmById } from '../data/classicFilmsManifest.ts';
import { subtitleSyncView } from './subtitleSyncView.ts';
import { HANZI_RE } from '../engine/sharedUtils.ts';

export type TranscriptFilter = 'all' | 'iplus1' | 'saved' | 'new' | 'bookmarked' | 'hsk12' | 'hsk34' | 'hsk56';

export interface TranscriptActions {
  onSeekToLine: (start: number) => void;
  onScrubToLine: (sub: Subtitle) => void;
  onReplayLine: (start: number, end: number) => void;
  onLoopLine?: (sub: Subtitle) => void;
  onFocusModeChange?: (enabled: boolean) => void;
  onWordStatusChanged?: () => void;
  onToggleSaveToken?: (token: string) => void;
  onSpeakToken?: (token: string) => void;
}

const VIRTUAL_THRESHOLD = 60;
const DEFAULT_ROW_HEIGHT = 92;
const VIRTUAL_ROW_GAP = 6;
const OVERSCAN_ROWS = 6;

export class TranscriptController {
  private container: HTMLElement | null;
  private metaEl: HTMLElement | null;
  private followBtn: HTMLElement | null;
  private scrubModeBtn: HTMLElement | null;
  private vocabBtn: HTMLElement | null;
  private vocabDrawer: HTMLElement | null;
  private scrubReticle: HTMLElement | null;
  private scrubHud: HTMLElement | null;
  private scrubRail: HTMLElement | null;
  private scrubThumb: HTMLElement | null;
  private scrubPreview: HTMLElement | null;
  private searchInput: HTMLInputElement | null;
  private searchClearBtn: HTMLElement | null;
  private searchToggleBtn: HTMLElement | null;
  private searchDrawer: HTMLElement | null;
  private filterDot: HTMLElement | null;
  private focusModeBtn: HTMLElement | null;
  private readerModeBtn: HTMLElement | null;
  private viewMenuBtn: HTMLElement | null;
  private viewDrawer: HTMLElement | null;
  private viewDot: HTMLElement | null;
  private vocabLabelEl: HTMLElement | null;
  private paneEl: HTMLElement | null;
  private compFillEl: HTMLElement | null;
  private compReadoutEl: HTMLElement | null;
  private starterBannerEl: HTMLElement | null;
  private starterTextEl: HTMLElement | null;
  private loadFullSrtBtn: HTMLButtonElement | null;
  private searchDrawerOpen = false;
  private viewDrawerOpen = false;
  private autoFollow = true;
  private actions: TranscriptActions;

  private allSubtitles: Subtitle[] = [];
  private visibleSubtitles: Subtitle[] = [];
  private savedWords: Set<string> = new Set();
  private bookmarkedIds: Set<number> = new Set();
  private lessonId = 'default';
  private lessonTitle = 'Lesson';
  private activeSubtitleId: number | null = null;
  private selectedToken: string | null = null;

  private searchQuery = '';
  private activeFilter: TranscriptFilter = 'all';
  private vocabDrawerOpen = false;
  private focusMode = false;

  // Phase 31: Flowing Reader View
  private readerMode = false;
  private readerShowPinyin = true;
  private readerShowEnglish = false;
  private readerLimit = 90;

  // Phase 11: Subtitle Scrubbing & Tactile Thumb Rail
  private scrubMode = false;
  private isRailDragging = false;
  private lastScrubbedSubId: number | null = null;
  private scrubSeekRaf: number | null = null;
  private suppressClickUntil = 0;

  // Dynamic-height virtualization state
  private isVirtualized = false;
  private spacerEl: HTMLElement | null = null;
  private windowEl: HTMLElement | null = null;
  private renderedRange: [number, number] = [-1, -1];
  private measuredHeights: Map<number, number> = new Map();
  private rowOffsets: number[] = [];
  private totalHeight = 0;

  private lastUserScroll = 0;
  private isProgrammaticScroll = false;
  private scrollRaf: number | null = null;
  private resizeObserver: ResizeObserver | null = null;
  private lastObservedWidth = 0;
  private searchDebounce: ReturnType<typeof setTimeout> | null = null;

  constructor(actions: TranscriptActions) {
    this.actions = {
      ...actions,
      onSeekToLine: (start) => {
        actions.onSeekToLine(start);
        seekActiveExternalAdapter(start);
      },
      onScrubToLine: (sub) => {
        actions.onScrubToLine(sub);
        seekActiveExternalAdapter(sub.start);
      },
      onReplayLine: (start, end) => {
        actions.onReplayLine(start, end);
        seekActiveExternalAdapter(start, { end, play: true });
      },
      onLoopLine: actions.onLoopLine
        ? (sub) => {
            actions.onLoopLine?.(sub);
            seekActiveExternalAdapter(sub.start, { end: sub.end, play: true });
          }
        : undefined
    };
    this.container = document.getElementById('transcript-panel');
    this.metaEl = document.getElementById('transcript-meta');
    this.followBtn = document.getElementById('btn-jump-active');
    this.scrubModeBtn = document.getElementById('btn-scrub-mode');
    this.vocabBtn = document.getElementById('btn-scene-vocab');
    this.vocabLabelEl = document.getElementById('transcript-vocab-label');
    this.vocabDrawer = document.getElementById('scene-vocab-drawer');
    this.scrubReticle = document.getElementById('transcript-scrub-reticle');
    this.scrubHud = document.getElementById('transcript-scrub-hud');
    this.scrubRail = document.getElementById('transcript-scrub-rail');
    this.scrubThumb = document.getElementById('transcript-scrub-thumb');
    this.scrubPreview = document.getElementById('transcript-scrub-preview');
    this.searchInput = document.getElementById('transcript-search') as HTMLInputElement | null;
    this.searchClearBtn = document.getElementById('btn-transcript-search-clear');
    this.searchToggleBtn = document.getElementById('btn-toggle-transcript-search');
    this.searchDrawer = document.getElementById('transcript-search-drawer');
    this.filterDot = document.getElementById('transcript-filter-dot');
    this.starterBannerEl = document.getElementById('transcript-starter-banner');
    this.starterTextEl = document.getElementById('transcript-starter-text');
    this.loadFullSrtBtn = document.getElementById('btn-load-full-srt') as HTMLButtonElement | null;

    this.loadFullSrtBtn?.addEventListener('click', () => {
      document.getElementById('input-srt')?.click();
    });
    document.getElementById('input-srt')?.addEventListener('change', () => {
      this.starterBannerEl?.classList.add('hidden');
    });
    this.focusModeBtn = document.getElementById('btn-focus-mode');
    this.readerModeBtn = document.getElementById('btn-reader-mode');
    this.viewMenuBtn = document.getElementById('btn-transcript-view-menu');
    this.viewDrawer = document.getElementById('transcript-view-drawer');
    this.viewDot = document.getElementById('transcript-view-dot');
    this.paneEl = document.getElementById('pane-transcript');
    this.compFillEl = document.getElementById('transcript-comp-fill');
    this.compReadoutEl = document.getElementById('transcript-comp-readout');

    this.loadBookmarks();
    bookmarkStore.subscribe(() => {
      this.bookmarkedIds = bookmarkStore.getIdsForLesson(this.lessonId);
      if (this.activeFilter === 'bookmarked') {
        this.applyFiltersAndRender();
      } else {
        this.syncBookmarkRowClasses();
      }
    });
    wordStatusStore.subscribe(() => {
      this.syncWordStatuses();
    });
    this.bindSearchAndFilters();
    this.bindViewMenu();
    this.bindScrubbingControls();
    this.bindVocabBriefing();
    this.bindFocusMode();
    this.bindReaderMode();
    this.bindSwipeGestures();
    subtitleSyncView.mount();
    window.addEventListener('linguaplay:subtitle-sync-changed', () => {
      this.syncViewActiveDot();
    });
    window.addEventListener('linguaplay:layout-changed', () => {
      if (!this.isVirtualized) return;
      this.measuredHeights.clear();
      this.rebuildOffsets();
      this.scheduleVirtualRender(true);
    });
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!this.isVirtualized) return;
        this.measuredHeights.clear();
        this.rebuildOffsets();
        this.scheduleVirtualRender(true);
      });
    }

    this.container?.addEventListener(
      'scroll',
      () => {
        if (!this.isProgrammaticScroll) {
          this.lastUserScroll = Date.now();
        }
        if (this.isVirtualized) {
          this.scheduleVirtualRender();
        }
        this.syncThumbPositionFromScroll();

        if (this.scrubMode && !this.isProgrammaticScroll && !this.isRailDragging) {
          this.scheduleScrollScrubSeek();
        }
      },
      { passive: true }
    );

    if (this.container && typeof ResizeObserver !== 'undefined') {
      this.lastObservedWidth = Math.round(this.container.clientWidth);
      this.resizeObserver = new ResizeObserver((entries) => {
        if (!this.isVirtualized) return;
        const width = Math.round(
          entries[0]?.contentRect?.width ?? this.container?.clientWidth ?? 0
        );
        // Only invalidate measured row heights when width actually changes (text re-wraps).
        // Height changes (opening/closing panels, mobile URL bar) must NOT nuke heights or loop.
        if (width > 0 && Math.abs(width - this.lastObservedWidth) > 2) {
          this.lastObservedWidth = width;
          this.measuredHeights.clear();
          this.rebuildOffsets();
          this.scheduleVirtualRender(true);
        } else {
          // Height changed: just ensure newly exposed viewport rows are rendered without clearing cache
          this.scheduleVirtualRender(false);
        }
      });
      this.resizeObserver.observe(this.container);
    }

    this.followBtn?.addEventListener('click', () => {
      if (this.autoFollow && Date.now() - this.lastUserScroll <= 2800 && this.activeSubtitleId !== null) {
        this.lastUserScroll = 0;
        if (this.searchQuery || this.activeFilter !== 'all') {
          this.resetFilters();
        }
        this.scrollToActive(true);
        return;
      }
      this.autoFollow = !this.autoFollow;
      this.followBtn?.classList.toggle('is-active', this.autoFollow);
      this.followBtn?.setAttribute('aria-pressed', String(this.autoFollow));
      soundEffects.play(this.autoFollow ? 'toggleOn' : 'toggleOff', true);
      if (this.autoFollow) {
        this.lastUserScroll = 0;
        if (this.searchQuery || this.activeFilter !== 'all') {
          this.resetFilters();
        }
        this.scrollToActive(true);
      }
      this.syncViewActiveDot();
    });

    this.container?.addEventListener('click', (e) => {
      if (Date.now() < this.suppressClickUntil) return;
      const target = e.target as HTMLElement;

      if (target.closest('#btn-reader-toggle-pinyin')) {
        this.readerShowPinyin = !this.readerShowPinyin;
        soundEffects.play('tap', true);
        this.renderVisibleList();
        return;
      }

      if (target.closest('#btn-reader-toggle-english')) {
        this.readerShowEnglish = !this.readerShowEnglish;
        soundEffects.play('tap', true);
        this.renderVisibleList();
        return;
      }

      if (target.closest('#btn-reader-load-more')) {
        this.readerLimit += 90;
        soundEffects.play('tap', true);
        this.renderVisibleList();
        return;
      }

      const markParaBtn = target.closest<HTMLElement>('[data-mark-para-ids]');
      if (markParaBtn?.dataset.markParaIds) {
        e.stopPropagation();
        const ids = markParaBtn.dataset.markParaIds.split(',').map(Number).filter((n) => !Number.isNaN(n));
        const tokens: string[] = [];
        ids.forEach((id) => {
          const sub = this.allSubtitles.find((s) => s.id === id);
          if (sub) tokens.push(...getSubtitleTokens(sub));
        });
        const marked = wordStatusStore.markRestOfTokensKnown(tokens);
        if (marked > 0) {
          soundEffects.play('success', true);
          this.actions.onWordStatusChanged?.();
          this.renderVisibleList();
        }
        return;
      }

      const readerPlayBtn = target.closest<HTMLElement>('[data-reader-play-start]');
      if (readerPlayBtn) {
        e.stopPropagation();
        const start = parseFloat(readerPlayBtn.dataset.readerPlayStart || '0');
        const end = parseFloat(readerPlayBtn.dataset.readerPlayEnd || '0');
        if (!Number.isNaN(start)) {
          this.actions.onReplayLine(start, Number.isNaN(end) || end <= start ? start + 3 : end);
        }
        return;
      }

      const markKnownBtn = target.closest<HTMLElement>('[data-mark-line-known]');
      if (markKnownBtn?.dataset.markLineKnown) {
        e.stopPropagation();
        const subId = Number(markKnownBtn.dataset.markLineKnown);
        const sub = this.allSubtitles.find((s) => s.id === subId);
        if (sub) {
          const marked = wordStatusStore.markRestOfTokensKnown(getSubtitleTokens(sub));
          if (marked > 0) {
            soundEffects.play('success', true);
            this.actions.onWordStatusChanged?.();
          }
        }
        return;
      }

      const bookmarkBtn = target.closest<HTMLElement>('[data-bookmark-line]');
      if (bookmarkBtn?.dataset.bookmarkLine) {
        e.stopPropagation();
        const subId = Number(bookmarkBtn.dataset.bookmarkLine);
        this.toggleBookmarkLine(subId, false);
        return;
      }

      const replayBtn = target.closest<HTMLElement>('.replay-btn');
      if (replayBtn) {
        e.stopPropagation();
        const start = parseFloat(replayBtn.dataset.replayStart || '0');
        const end = parseFloat(replayBtn.dataset.replayEnd || '0');
        if (!Number.isNaN(start)) {
          this.actions.onReplayLine(start, Number.isNaN(end) || end <= start ? start + 3 : end);
        }
        return;
      }

      if (target.closest('.token, .token-container')) return;

      const row = target.closest<HTMLElement>('.transcript-row');
      if (row) {
        const start = parseFloat(row.dataset.start || '0');
        if (!Number.isNaN(start)) {
          this.actions.onSeekToLine(start);
        }
      }
    });
  }

  private bindViewMenu() {
    this.viewMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.setViewDrawerOpen(!this.viewDrawerOpen);
    });

    document.addEventListener('click', (e) => {
      if (!this.viewDrawerOpen) return;
      const target = e.target as Node;
      if (this.viewDrawer?.contains(target) || this.viewMenuBtn?.contains(target)) return;
      this.setViewDrawerOpen(false);
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.viewDrawerOpen) {
        this.setViewDrawerOpen(false);
      }
    });
  }

  private setViewDrawerOpen(open: boolean) {
    this.viewDrawerOpen = open;
    this.viewDrawer?.classList.toggle('hidden', !open);
    this.viewMenuBtn?.classList.toggle('is-active', open);
    this.viewMenuBtn?.setAttribute('aria-expanded', String(open));
    if (open && this.searchDrawerOpen) {
      this.setSearchDrawerOpen(false);
    }
  }

  private syncViewActiveDot() {
    const hasNonDefault =
      this.focusMode ||
      this.readerMode ||
      this.scrubMode ||
      !this.autoFollow ||
      subtitleSyncView.isNonDefaultActive();
    this.viewDot?.classList.toggle('hidden', !hasNonDefault);
  }

  private bindReaderMode() {
    this.readerModeBtn?.addEventListener('click', () => {
      this.readerMode = !this.readerMode;
      this.readerModeBtn?.classList.toggle('is-active', this.readerMode);
      this.readerModeBtn?.setAttribute('aria-pressed', String(this.readerMode));
      soundEffects.play(this.readerMode ? 'toggleOn' : 'toggleOff', true);
      this.readerLimit = 90;
      this.syncViewActiveDot();
      this.renderVisibleList();
    });
  }

  setLessonContext(lessonId: string, lessonTitle: string) {
    this.lessonId = lessonId || 'default';
    this.lessonTitle = lessonTitle || 'Lesson';
    subtitleSyncView.setActiveLesson(this.lessonId);
    this.syncStarterSubtitleBanner();
    this.syncViewActiveDot();
    this.bookmarkedIds = bookmarkStore.getIdsForLesson(this.lessonId);
    if (this.activeFilter === 'bookmarked') {
      this.applyFiltersAndRender();
    } else {
      this.syncBookmarkRowClasses();
    }
  }

  private syncStarterSubtitleBanner() {
    if (!this.starterBannerEl) return;
    const classicFilm = getClassicFilmById(this.lessonId);
    const showStarter = Boolean(classicFilm?.isStarterSubtitles);
    this.starterBannerEl.classList.toggle('hidden', !showStarter);
    if (showStarter && this.starterTextEl && classicFilm?.subtitleCoverageLabel) {
      this.starterTextEl.textContent = classicFilm.subtitleCoverageLabel;
    }
  }

  private syncBookmarkRowClasses() {
    this.container?.querySelectorAll<HTMLElement>('.transcript-row').forEach((row) => {
      const id = Number(row.dataset.id);
      const isBm = this.bookmarkedIds.has(id);
      row.classList.toggle('is-bookmarked', isBm);
      const btn = row.querySelector<HTMLElement>('[data-bookmark-line]');
      if (btn) {
        btn.classList.toggle('is-active', isBm);
        btn.setAttribute('aria-pressed', String(isBm));
        const svg = btn.querySelector('svg');
        if (svg) svg.setAttribute('fill', isBm ? 'currentColor' : 'none');
      }
    });
  }

  private loadBookmarks() {
    this.bookmarkedIds = bookmarkStore.getIdsForLesson(this.lessonId);
  }

  private toggleBookmarkLine(subId: number, loopWhenAdded: boolean) {
    if (Number.isNaN(subId)) return;
    const exists = this.bookmarkedIds.has(subId);
    if (exists) {
      this.bookmarkedIds.delete(subId);
      bookmarkStore.remove(this.lessonId, subId);
      soundEffects.play('unsave', true);
    } else {
      this.bookmarkedIds.add(subId);
      const sub = this.allSubtitles.find((s) => s.id === subId);
      if (sub) {
        bookmarkStore.add({
          lessonId: this.lessonId,
          lessonTitle: this.lessonTitle,
          subtitleId: sub.id,
          start: sub.start,
          end: sub.end,
          text: sub.text,
          translation: getSentenceTranslation(sub).natural
        });
      }
      soundEffects.play('save', true);
      if (loopWhenAdded && sub) {
        this.actions.onLoopLine?.(sub);
      }
    }

    if (this.activeFilter === 'bookmarked') {
      this.applyFiltersAndRender();
      return;
    }

    const row = this.container?.querySelector<HTMLElement>(`.transcript-row[data-id="${subId}"]`);
    if (row) {
      const nowBookmarked = this.bookmarkedIds.has(subId);
      row.classList.toggle('is-bookmarked', nowBookmarked);
      const btn = row.querySelector<HTMLElement>('[data-bookmark-line]');
      if (btn) {
        btn.classList.toggle('is-active', nowBookmarked);
        btn.setAttribute('aria-pressed', String(nowBookmarked));
        const svg = btn.querySelector('svg');
        if (svg) svg.setAttribute('fill', nowBookmarked ? 'currentColor' : 'none');
      }
    }
  }

  private bindFocusMode() {
    this.focusModeBtn?.addEventListener('click', () => {
      this.setFocusMode(!this.focusMode);
    });
  }

  setFocusMode(enabled: boolean) {
    this.focusMode = enabled;
    this.focusModeBtn?.classList.toggle('is-active', enabled);
    this.focusModeBtn?.setAttribute('aria-pressed', String(enabled));
    this.paneEl?.classList.toggle('transcript-focus-mode', enabled);
    this.syncViewActiveDot();
    this.actions.onFocusModeChange?.(enabled);
  }

  private bindSwipeGestures() {
    if (!this.container) return;
    let swipeRow: HTMLElement | null = null;
    let startX = 0;
    let startY = 0;
    let currentDx = 0;
    let axisLock: 'h' | 'v' | null = null;

    this.container.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        const target = e.target as HTMLElement | null;
        if (!target || target.closest('button')) return;
        const row = target.closest<HTMLElement>('.transcript-row');
        if (!row) return;
        swipeRow = row;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
        currentDx = 0;
        axisLock = null;
      },
      { passive: true }
    );

    this.container.addEventListener(
      'touchmove',
      (e) => {
        if (!swipeRow || e.touches.length !== 1) return;
        const dx = e.touches[0].clientX - startX;
        const dy = e.touches[0].clientY - startY;

        if (axisLock === null) {
          if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
          axisLock = Math.abs(dx) > Math.abs(dy) * 1.35 ? 'h' : 'v';
        }

        if (axisLock === 'v') {
          swipeRow = null;
          return;
        }

        const clamped = Math.max(-78, Math.min(78, dx * 0.72));
        currentDx = clamped;
        swipeRow.style.transition = 'none';
        swipeRow.style.transform = `translate3d(${clamped}px, 0, 0)`;
        swipeRow.classList.toggle('swipe-hint-right', clamped > 26);
        swipeRow.classList.toggle('swipe-hint-left', clamped < -26);
      },
      { passive: true }
    );

    const finishSwipe = () => {
      if (!swipeRow) return;
      const row = swipeRow;
      const dx = currentDx;
      swipeRow = null;
      currentDx = 0;
      axisLock = null;

      row.style.transition = 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)';
      row.style.transform = 'translate3d(0, 0, 0)';
      row.classList.remove('swipe-hint-right', 'swipe-hint-left');

      if (Math.abs(dx) >= 46) {
        this.suppressClickUntil = Date.now() + 260;
        const subId = Number(row.dataset.id);
        const start = parseFloat(row.dataset.start || '0');
        const end = parseFloat(row.dataset.end || '0');

        if (dx > 0) {
          // Swipe Right -> Replay Line
          soundEffects.play('tap', true);
          if (!Number.isNaN(start)) {
            this.actions.onReplayLine(start, Number.isNaN(end) || end <= start ? start + 3 : end);
          }
        } else {
          // Swipe Left -> Bookmark & Loop Line
          this.toggleBookmarkLine(subId, true);
        }
      }
    };

    this.container.addEventListener('touchend', finishSwipe, { passive: true });
    this.container.addEventListener('touchcancel', finishSwipe, { passive: true });
  }

  private bindVocabBriefing() {
    this.vocabBtn?.addEventListener('click', () => {
      this.vocabDrawerOpen = !this.vocabDrawerOpen;
      this.vocabBtn?.classList.toggle('is-active', this.vocabDrawerOpen);
      this.vocabBtn?.setAttribute('aria-pressed', String(this.vocabDrawerOpen));
      this.vocabDrawer?.classList.toggle('hidden', !this.vocabDrawerOpen);
      if (this.vocabDrawerOpen) {
        this.renderVocabBriefing();
      }
    });

    this.vocabDrawer?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const saveAllBtn = target.closest<HTMLElement>('#btn-brief-save-all');
      if (saveAllBtn?.dataset.briefSaveAll) {
        const tokens = saveAllBtn.dataset.briefSaveAll
          .split('\u001f')
          .map((t) => t.trim())
          .filter(Boolean);
        let added = 0;
        tokens.forEach((tok) => {
          if (!this.savedWords.has(tok)) {
            this.actions.onToggleSaveToken?.(tok);
            added += 1;
          }
        });
        if (added > 0) {
          soundEffects.play('success', true);
          this.renderVocabBriefing();
        }
        return;
      }

      const saveBtn = target.closest<HTMLElement>('[data-brief-save]');
      if (saveBtn?.dataset.briefSave) {
        this.actions.onToggleSaveToken?.(saveBtn.dataset.briefSave);
        return;
      }

      const speakBtn = target.closest<HTMLElement>('[data-brief-speak]');
      if (speakBtn?.dataset.briefSpeak) {
        this.actions.onSpeakToken?.(speakBtn.dataset.briefSpeak);
      }
    });
  }

  private escapeHtml(input: string): string {
    return input
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  private renderVocabBriefing() {
    if (!this.vocabDrawer || !this.vocabDrawerOpen) return;
    if (this.allSubtitles.length === 0) {
      this.vocabDrawer.innerHTML = `<div class="text-xs text-[var(--text-muted)]">Load a lesson to preview its key i+1 vocabulary.</div>`;
      return;
    }

    const scriptMode = getRendererScriptMode();
    const briefing = extractSceneVocabBriefing(this.allSubtitles, this.savedWords, 8);
    const unsavedTokens = briefing.items.filter((item) => !item.isSaved).map((item) => item.token);
    const jumpNote =
      briefing.projectedFamiliarPercent > briefing.currentFamiliarPercent
        ? `Save these ${briefing.items.length} words to jump ${briefing.currentFamiliarPercent}% → ${briefing.projectedFamiliarPercent}% familiar.`
        : `${briefing.currentFamiliarPercent}% familiar — key expressions from this scene.`;

    this.vocabDrawer.innerHTML = `
      <div class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex flex-col min-w-0">
            <span class="text-xs font-semibold text-[var(--text-primary)]">Scene i+1 Vocab Briefing</span>
            <span class="text-[11px] text-[var(--accent-primary)] tabular-nums">${this.escapeHtml(jumpNote)}</span>
          </div>
          ${
            unsavedTokens.length > 0
              ? `<button
                   id="btn-brief-save-all"
                   type="button"
                   class="studio-btn studio-btn-primary text-xs py-1 px-2.5 min-h-[34px] shrink-0"
                   data-brief-save-all="${this.escapeHtml(unsavedTokens.join('\u001f'))}"
                 >Save All (${unsavedTokens.length})</button>`
              : `<span class="text-[11px] font-medium text-[var(--status-success)] shrink-0">All saved</span>`
          }
        </div>
        <div class="flex flex-col gap-1.5">
          ${briefing.items
            .map((item) => {
              const display = this.escapeHtml(formatScriptText(item.token, scriptMode));
              const safeToken = this.escapeHtml(item.token);
              return `
                <div class="scene-vocab-item">
                  <button type="button" class="scene-vocab-word text-left min-w-0 flex-1" data-brief-speak="${safeToken}">
                    <div class="flex items-baseline gap-2">
                      <span class="font-[var(--font-cjk)] text-sm font-semibold text-[var(--text-primary)]">${display}</span>
                      <span class="text-xs text-[var(--accent-primary)]">${this.escapeHtml(item.pinyin)}</span>
                      <span class="text-[11px] font-mono text-[var(--text-muted)] tabular-nums">×${item.occurrences}</span>
                    </div>
                    <div class="text-xs text-[var(--text-secondary)] truncate">${this.escapeHtml(item.meaning)}</div>
                  </button>
                  <button type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px] shrink-0 ${item.isSaved ? 'studio-btn-primary' : ''}" data-brief-save="${safeToken}">
                    ${item.isSaved ? 'Saved' : 'Save'}
                  </button>
                </div>
              `;
            })
            .join('')}
        </div>
      </div>
    `;
  }

  private bindScrubbingControls() {
    this.scrubModeBtn?.addEventListener('click', () => {
      this.setScrubMode(!this.scrubMode);
    });

    if (!this.scrubRail) return;

    const handleRailPointer = (clientY: number) => {
      if (!this.scrubRail || !this.container || this.visibleSubtitles.length === 0) return;
      const rect = this.scrubRail.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
      const idx = Math.min(
        this.visibleSubtitles.length - 1,
        Math.round(ratio * (this.visibleSubtitles.length - 1))
      );
      const sub = this.visibleSubtitles[idx];
      if (!sub) return;

      // Update thumb visual
      if (this.scrubThumb) {
        this.scrubThumb.style.top = `${(ratio * 100).toFixed(2)}%`;
      }

      // Show live floating preview card
      if (this.scrubPreview) {
        this.scrubPreview.innerHTML = `
          <span class="font-mono text-[11px] text-[var(--accent-primary)] tabular-nums">${formatTimestamp(sub.start)} · #${idx + 1}</span>
          <span class="font-[var(--font-cjk)] text-xs text-[var(--text-primary)] truncate max-w-[200px]">${this.escapeHtml(sub.text)}</span>
        `;
        this.scrubPreview.style.top = `${Math.max(10, Math.min(rect.height - 46, clientY - rect.top - 18))}px`;
        this.scrubPreview.classList.remove('hidden');
      }

      // Scroll transcript immediately to this index
      this.scrollToIndex(idx);

      // Scrub video live if line changed
      if (this.lastScrubbedSubId !== sub.id) {
        this.lastScrubbedSubId = sub.id;
        this.actions.onScrubToLine(sub);
      }
    };

    this.scrubRail.addEventListener('pointerdown', (e) => {
      if (this.visibleSubtitles.length === 0) return;
      e.preventDefault();
      this.isRailDragging = true;
      this.scrubRail?.classList.add('is-dragging');
      try {
        this.scrubRail?.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      handleRailPointer(e.clientY);
    });

    this.scrubRail.addEventListener('pointermove', (e) => {
      if (!this.isRailDragging) return;
      e.preventDefault();
      handleRailPointer(e.clientY);
    });

    const endRailDrag = (e: PointerEvent) => {
      if (!this.isRailDragging) return;
      this.isRailDragging = false;
      this.scrubRail?.classList.remove('is-dragging');
      this.scrubPreview?.classList.add('hidden');
      try {
        this.scrubRail?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };

    this.scrubRail.addEventListener('pointerup', endRailDrag);
    this.scrubRail.addEventListener('pointercancel', endRailDrag);
  }

  setScrubMode(enabled: boolean) {
    this.scrubMode = enabled;
    this.scrubModeBtn?.classList.toggle('is-active', enabled);
    this.scrubModeBtn?.setAttribute('aria-pressed', String(enabled));
    this.scrubReticle?.classList.toggle('hidden', !enabled);
    this.syncViewActiveDot();
    if (!enabled) {
      this.scrubHud?.classList.add('hidden');
    } else if (this.visibleSubtitles.length > 0) {
      this.scheduleScrollScrubSeek();
    }
  }

  isScrubModeEnabled(): boolean {
    return this.scrubMode;
  }

  private scheduleScrollScrubSeek() {
    if (this.scrubSeekRaf !== null) return;
    this.scrubSeekRaf = requestAnimationFrame(() => {
      this.scrubSeekRaf = null;
      this.scrubToCenterRow();
    });
  }

  private scrubToCenterRow() {
    if (!this.container || this.visibleSubtitles.length === 0) return;
    const centerY = this.container.scrollTop + this.container.clientHeight * 0.42;

    let targetSub: Subtitle | null = null;
    if (this.isVirtualized) {
      const idx = this.findIndexAtOffset(centerY);
      targetSub = this.visibleSubtitles[idx] || null;
    } else {
      const panelRect = this.container.getBoundingClientRect();
      const focalClientY = panelRect.top + panelRect.height * 0.42;
      const rows = Array.from(this.container.querySelectorAll<HTMLElement>('.transcript-row'));
      let bestDist = Infinity;
      let bestId: number | null = null;
      for (const row of rows) {
        const r = row.getBoundingClientRect();
        const mid = (r.top + r.bottom) / 2;
        const dist = Math.abs(mid - focalClientY);
        if (dist < bestDist) {
          bestDist = dist;
          bestId = Number(row.dataset.id);
        }
      }
      if (bestId !== null) {
        targetSub = this.visibleSubtitles.find((s) => s.id === bestId) || null;
      }
    }

    if (targetSub) {
      if (this.scrubHud) {
        this.scrubHud.textContent = `${formatTimestamp(targetSub.start)} · Scrubbing`;
        this.scrubHud.classList.remove('hidden');
      }
      if (this.lastScrubbedSubId !== targetSub.id) {
        this.lastScrubbedSubId = targetSub.id;
        this.actions.onScrubToLine(targetSub);
      }
    }
  }

  private syncThumbPositionFromScroll() {
    if (!this.container || !this.scrubThumb || this.isRailDragging) return;
    const maxScroll = Math.max(1, this.container.scrollHeight - this.container.clientHeight);
    const ratio = Math.max(0, Math.min(1, this.container.scrollTop / maxScroll));
    this.scrubThumb.style.top = `${(ratio * 100).toFixed(2)}%`;
  }

  private scrollToIndex(idx: number) {
    if (!this.container || this.visibleSubtitles.length === 0) return;
    this.isProgrammaticScroll = true;

    if (this.isVirtualized) {
      const offset = this.rowOffsets[idx] ?? idx * DEFAULT_ROW_HEIGHT;
      const targetTop = Math.max(0, offset - Math.floor(this.container.clientHeight * 0.35));
      this.container.scrollTop = targetTop;
      this.renderVirtualWindow(true);
    } else {
      const sub = this.visibleSubtitles[idx];
      const row = sub
        ? this.container.querySelector<HTMLElement>(`.transcript-row[data-id="${sub.id}"]`)
        : null;
      if (row) {
        row.scrollIntoView({ behavior: 'auto', block: 'center' });
      }
    }

    setTimeout(() => {
      this.isProgrammaticScroll = false;
    }, 120);
  }

  private setSearchDrawerOpen(open: boolean) {
    this.searchDrawerOpen = open;
    this.searchDrawer?.classList.toggle('hidden', !open);
    this.searchToggleBtn?.classList.toggle('is-active', open);
    this.searchToggleBtn?.setAttribute('aria-expanded', String(open));
    if (open) {
      if (this.viewDrawerOpen) this.setViewDrawerOpen(false);
      setTimeout(() => this.searchInput?.focus(), 20);
    }
  }

  private syncFilterIndicator() {
    const hasActive = this.searchQuery !== '' || this.activeFilter !== 'all';
    this.filterDot?.classList.toggle('hidden', !hasActive);
  }

  private bindSearchAndFilters() {
    this.searchToggleBtn?.addEventListener('click', () => {
      this.setSearchDrawerOpen(!this.searchDrawerOpen);
    });

    this.searchInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.setSearchDrawerOpen(false);
      }
    });

    this.searchInput?.addEventListener('input', () => {
      const val = this.searchInput?.value || '';
      this.searchClearBtn?.classList.toggle('hidden', val.length === 0);
      if (this.searchDebounce) clearTimeout(this.searchDebounce);
      this.searchDebounce = setTimeout(() => {
        this.searchQuery = val.trim().toLowerCase();
        this.syncFilterIndicator();
        this.applyFiltersAndRender();
      }, 120);
    });

    this.searchClearBtn?.addEventListener('click', () => {
      if (this.searchInput) {
        this.searchInput.value = '';
        this.searchInput.focus();
      }
      this.searchClearBtn?.classList.add('hidden');
      this.searchQuery = '';
      this.syncFilterIndicator();
      this.applyFiltersAndRender();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-transcript-filter]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const filter = btn.dataset.transcriptFilter as TranscriptFilter;
        if (!filter) return;
        this.setFilter(filter);
      });
    });
  }

  setFilter(filter: TranscriptFilter) {
    this.activeFilter = filter;
    document.querySelectorAll<HTMLButtonElement>('[data-transcript-filter]').forEach((btn) => {
      const active = btn.dataset.transcriptFilter === filter;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (filter !== 'all') {
      this.setSearchDrawerOpen(true);
    }
    this.syncFilterIndicator();
    this.applyFiltersAndRender();
  }

  resetFilters() {
    this.searchQuery = '';
    if (this.searchInput) this.searchInput.value = '';
    this.searchClearBtn?.classList.add('hidden');
    this.setFilter('all');
  }

  private isIPlusOneSubtitle(sub: Subtitle): boolean {
    const tokens = getSubtitleTokens(sub);
    const unknownUnique = new Set<string>();
    for (const tok of tokens) {
      if (!HANZI_RE.test(tok)) continue;
      const res = dictionaryEngine.getEntry(tok);
      if (res.truthStatus === 'NON_LEXICAL') continue;
      if (wordStatusStore.isKnownOrIgnored(tok) || this.savedWords.has(tok)) continue;
      unknownUnique.add(tok);
      if (unknownUnique.size > 1) return false;
    }
    return unknownUnique.size === 1;
  }

  private matchesFilterAndQuery(sub: Subtitle): boolean {
    const tokens = getSubtitleTokens(sub);

    if (this.activeFilter === 'iplus1') {
      if (!this.isIPlusOneSubtitle(sub)) return false;
    } else if (this.activeFilter === 'saved') {
      if (!tokens.some((t) => this.savedWords.has(t))) return false;
    } else if (this.activeFilter === 'bookmarked') {
      if (!this.bookmarkedIds.has(sub.id)) return false;
    } else if (this.activeFilter === 'new') {
      const hasNewLexical = tokens.some((t) => {
        const res = dictionaryEngine.getEntry(t);
        return res.truthStatus !== 'NON_LEXICAL' && wordStatusStore.getStatus(t) === 0;
      });
      if (!hasNewLexical) return false;
    } else if (
      this.activeFilter === 'hsk12' ||
      this.activeFilter === 'hsk34' ||
      this.activeFilter === 'hsk56'
    ) {
      const filterKey = this.activeFilter;
      const hasHskMatch = tokens.some((t) =>
        matchesHskTranscriptFilter(t, filterKey, dictionaryEngine.getEntry(t).entry?.hsk)
      );
      if (!hasHskMatch) return false;
    }

    if (!this.searchQuery) return true;

    const q = this.searchQuery;
    if (sub.text.toLowerCase().includes(q)) return true;

    const joinedPinyin = tokens
      .map((t) => dictionaryEngine.getEntry(t).entry?.pinyin || '')
      .join(' ')
      .toLowerCase();
    const plainPinyin = joinedPinyin.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (joinedPinyin.includes(q) || plainPinyin.includes(q)) return true;

    const trans = getSentenceTranslation(sub);
    if (trans.natural.toLowerCase().includes(q) || trans.literal.toLowerCase().includes(q)) {
      return true;
    }

    return false;
  }

  private applyFiltersAndRender() {
    if (this.searchQuery === '' && this.activeFilter === 'all') {
      this.visibleSubtitles = this.allSubtitles;
    } else {
      this.visibleSubtitles = this.allSubtitles.filter((sub) => this.matchesFilterAndQuery(sub));
    }
    this.measuredHeights.clear();
    this.renderVisibleList();
  }

  private canAutoScroll(): boolean {
    if (!this.autoFollow || this.scrubMode || this.isRailDragging) return false;
    return Date.now() - this.lastUserScroll > 2800 && this.searchQuery === '' && this.activeFilter === 'all';
  }

  private rebuildOffsets() {
    const n = this.visibleSubtitles.length;
    this.rowOffsets = new Array(n);
    let y = 0;
    for (let i = 0; i < n; i++) {
      this.rowOffsets[i] = y;
      const rowH = this.measuredHeights.get(i) ?? DEFAULT_ROW_HEIGHT;
      y += rowH + (i < n - 1 ? VIRTUAL_ROW_GAP : 0);
    }
    this.totalHeight = y;
    if (this.spacerEl) {
      this.spacerEl.style.height = `${this.totalHeight}px`;
    }
  }

  private findIndexAtOffset(y: number): number {
    const n = this.rowOffsets.length;
    if (n === 0) return 0;
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.rowOffsets[mid] <= y) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  private lastComprehensionSubs: Subtitle[] | null = null;
  private lastComprehensionSavedSize = -1;
  private lastComprehensionStatusVer = -1;
  private lastComprehensionSummary = '';
  private lastComprehensionPercent = 0;
  private lastComprehensionNewCount = 0;
  private lastComprehensionIPlusOneCount = 0;
  private measureRaf: number | null = null;

  private updateMetaSummary() {
    if (!this.metaEl) return;
    if (this.allSubtitles.length === 0) {
      this.metaEl.textContent = '0 lines';
      if (this.compFillEl) this.compFillEl.style.transform = 'scaleX(0)';
      if (this.compReadoutEl) this.compReadoutEl.textContent = '';
      if (this.vocabLabelEl) this.vocabLabelEl.textContent = 'i+1 Vocab';
      return;
    }

    const statusVer = wordStatusStore.getVersion();
    const needsRecompute =
      this.lastComprehensionSubs !== this.allSubtitles ||
      this.lastComprehensionSavedSize !== this.savedWords.size ||
      this.lastComprehensionStatusVer !== statusVer ||
      !this.lastComprehensionSummary;

    if (needsRecompute) {
      const sample =
        this.allSubtitles.length > 200
          ? this.allSubtitles.slice(0, 200)
          : this.allSubtitles;
      const report = analyzeComprehension(sample, this.savedWords);
      let iPlusOneCount = 0;
      for (const sub of this.allSubtitles) {
        if (this.isIPlusOneSubtitle(sub)) iPlusOneCount += 1;
      }
      const lineLabel = `${this.allSubtitles.length.toLocaleString()} ${this.allSubtitles.length === 1 ? 'line' : 'lines'}`;
      this.lastComprehensionSubs = this.allSubtitles;
      this.lastComprehensionSavedSize = this.savedWords.size;
      this.lastComprehensionStatusVer = statusVer;
      this.lastComprehensionPercent = report.familiarPercent;
      this.lastComprehensionNewCount = report.newUniqueCount;
      this.lastComprehensionIPlusOneCount = iPlusOneCount;
      const iPlusPart = iPlusOneCount > 0 ? ` · ${iPlusOneCount} i+1` : '';
      this.lastComprehensionSummary = `${report.familiarPercent}% known${iPlusPart} · ${lineLabel}`;
    }

    if (this.compFillEl) {
      this.compFillEl.style.transform = `scaleX(${(this.lastComprehensionPercent / 100).toFixed(3)})`;
    }
    if (this.compReadoutEl) {
      this.compReadoutEl.textContent = `${this.lastComprehensionPercent}% known, ${this.lastComprehensionNewCount} new words`;
    }
    if (this.vocabLabelEl) {
      this.vocabLabelEl.textContent =
        this.lastComprehensionIPlusOneCount > 0
          ? `${this.lastComprehensionIPlusOneCount} i+1`
          : 'i+1 Vocab';
    }

    const isFiltered = this.searchQuery !== '' || this.activeFilter !== 'all';
    const displaySummary = isFiltered
      ? `${this.visibleSubtitles.length.toLocaleString()} of ${this.allSubtitles.length.toLocaleString()} · ${this.lastComprehensionPercent}% known`
      : this.lastComprehensionSummary;

    this.metaEl.textContent = displaySummary;
    window.dispatchEvent(
      new CustomEvent('linguaplay:transcript-stats', {
        detail: {
          summary: displaySummary,
          familiarPercent: this.lastComprehensionPercent,
          iPlusOneCount: this.lastComprehensionIPlusOneCount,
          totalLines: this.allSubtitles.length
        }
      })
    );
  }

  renderList(subtitles: Subtitle[], savedWords: Set<string>, force = false) {
    if (!this.container) return;
    if (!force && this.allSubtitles === subtitles && this.container.childElementCount > 0) {
      return;
    }

    this.allSubtitles = subtitles;
    this.savedWords = savedWords;
    this.applyFiltersAndRender();
    this.renderVocabBriefing();
  }

  private renderVisibleList() {
    if (!this.container) return;
    this.renderedRange = [-1, -1];
    this.updateMetaSummary();

    this.scrubRail?.classList.toggle('hidden', this.visibleSubtitles.length < 3);

    if (this.allSubtitles.length === 0) {
      this.isVirtualized = false;
      this.spacerEl = null;
      this.windowEl = null;
      this.container.innerHTML = `
        <div class="flex flex-col items-center justify-center text-center py-12 px-6 text-[var(--text-muted)]">
          <p class="text-sm font-medium text-[var(--text-secondary)] m-0">No subtitles loaded</p>
          <p class="text-xs mt-1.5 m-0">Choose a graded lesson from Lessons or load an SRT/VTT file.</p>
        </div>
      `;
      return;
    }

    if (this.visibleSubtitles.length === 0) {
      this.isVirtualized = false;
      this.spacerEl = null;
      this.windowEl = null;
      this.container.innerHTML = `
        <div class="flex flex-col items-center justify-center text-center py-12 px-6 text-[var(--text-muted)]">
          <p class="text-sm font-medium text-[var(--text-secondary)] m-0">No lines match your filter</p>
          <p class="text-xs mt-1.5 mb-3">Try a different keyword or switch back to All lines.</p>
          <button type="button" id="btn-reset-transcript-filter" class="studio-btn text-xs">Show All Lines</button>
        </div>
      `;
      document.getElementById('btn-reset-transcript-filter')?.addEventListener('click', () => {
        this.resetFilters();
      });
      return;
    }

    if (this.readerMode) {
      this.isVirtualized = false;
      this.spacerEl = null;
      this.windowEl = null;
      this.scrubRail?.classList.add('hidden');
      this.renderReaderView();
      return;
    }

    this.isVirtualized = this.visibleSubtitles.length > VIRTUAL_THRESHOLD;

    if (!this.isVirtualized) {
      this.spacerEl = null;
      this.windowEl = null;
      this.container.innerHTML = this.visibleSubtitles
        .map((s) => this.buildRowHtml(s))
        .join('');
      this.applySelectedTokenHighlight();
      this.syncThumbPositionFromScroll();
      return;
    }

    this.rebuildOffsets();
    this.container.innerHTML = `
      <div class="virtual-spacer" style="position: relative; width: 100%; height: ${this.totalHeight}px;">
        <div class="virtual-window" style="position: absolute; top: 0; left: 0; right: 0; will-change: transform;"></div>
      </div>
    `;
    this.spacerEl = this.container.querySelector('.virtual-spacer');
    this.windowEl = this.container.querySelector('.virtual-window');
    this.container.scrollTop = 0;
    this.renderVirtualWindow(true);
    this.syncThumbPositionFromScroll();
  }

  private renderReaderView() {
    if (!this.container) return;
    const scriptMode = getRendererScriptMode();
    const fadeKnownPinyin = getSmartPinyinFade();
    const slice = this.visibleSubtitles.slice(0, this.readerLimit);
    const hasMore = this.visibleSubtitles.length > this.readerLimit;

    const escapeHtml = (input: string) =>
      input
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const paragraphs: Subtitle[][] = [];
    for (let i = 0; i < slice.length; i += 3) {
      paragraphs.push(slice.slice(i, i + 3));
    }

    const paragraphsHtml = paragraphs
      .map((group) => {
        const paraIds = group.map((s) => s.id).join(',');
        const startLabel = formatTimestamp(group[0].start);
        const endLabel = formatTimestamp(group[group.length - 1].end);
        let newWordsInPara = 0;

        const sentencesHtml = group
          .map((sub) => {
            const isActive = this.activeSubtitleId !== null && sub.id === this.activeSubtitleId;
            const tokens = getSubtitleTokens(sub);
            const tokensHtml = tokens
              .map((token) => {
                const res = dictionaryEngine.getEntry(token);
                const display = escapeHtml(formatScriptText(token, scriptMode));
                if (res.truthStatus === 'NON_LEXICAL') {
                  return `<span class="reader-punct">${display}</span>`;
                }
                const statusKey = wordStatusStore.getStatusKey(token);
                if (statusKey === 'new') newWordsInPara += 1;
                const hskClass = resolveHskTokenClass(token, res.entry, res.truthStatus, this.savedWords);
                const savedClass = this.savedWords.has(token) ? 'saved' : '';
                const pinyin = this.readerShowPinyin ? getDisplayPinyin(res.entry, token) : '';
                const hidePinyin = fadeKnownPinyin && wordStatusStore.isKnownOrIgnored(token);

                return `
                  <span class="reader-ruby-wrap">
                    ${pinyin && !hidePinyin ? `<span class="reader-pinyin">${escapeHtml(pinyin)}</span>` : ''}
                    <span class="token ${hskClass} ${savedClass} status-${statusKey} reader-hanzi" data-token="${escapeHtml(token)}">${display}</span>
                  </span>
                `;
              })
              .join('');

            return `
              <span class="reader-sentence ${isActive ? 'is-active' : ''}" data-reader-id="${sub.id}">
                <button
                  type="button"
                  class="reader-play-inline"
                  data-reader-play-start="${sub.start}"
                  data-reader-play-end="${sub.end}"
                  aria-label="Play sentence at ${formatTimestamp(sub.start)}"
                  title="Play sentence"
                >
                  <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                </button>${tokensHtml}
              </span>
            `;
          })
          .join(' ');

        const englishBlock = this.readerShowEnglish
          ? `<div class="reader-english">${group.map((s) => escapeHtml(getSentenceTranslation(s).natural)).join(' ')}</div>`
          : '';

        return `
          <article class="reader-paragraph">
            <div class="reader-paragraph-body">${sentencesHtml}</div>
            ${englishBlock}
            <div class="reader-paragraph-footer">
              <span class="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">${startLabel} – ${endLabel}</span>
              ${
                newWordsInPara > 0
                  ? `<button type="button" class="reader-mark-known-btn" data-mark-para-ids="${paraIds}">
                       Mark ${newWordsInPara} new as Known
                     </button>`
                  : `<span class="text-[11px] text-[var(--status-success)]">All words tracked</span>`
              }
            </div>
          </article>
        `;
      })
      .join('');

    this.container.innerHTML = `
      <div class="reader-view">
        <div class="reader-controls-bar">
          <span class="text-xs text-[var(--text-muted)]">Reading View · Tap any word to inspect</span>
          <div class="flex items-center gap-1.5">
            <button id="btn-reader-toggle-pinyin" type="button" class="filter-tab-btn min-h-[30px] px-2.5 text-xs ${this.readerShowPinyin ? 'is-active' : ''}" aria-pressed="${this.readerShowPinyin}">
              Pinyin
            </button>
            <button id="btn-reader-toggle-english" type="button" class="filter-tab-btn min-h-[30px] px-2.5 text-xs ${this.readerShowEnglish ? 'is-active' : ''}" aria-pressed="${this.readerShowEnglish}">
              English
            </button>
          </div>
        </div>
        ${paragraphsHtml}
        ${
          hasMore
            ? `<button id="btn-reader-load-more" type="button" class="studio-btn w-full min-h-[42px] text-xs mt-1">
                 Load Next 90 Lines (${this.visibleSubtitles.length - this.readerLimit} remaining)
               </button>`
            : ''
        }
      </div>
    `;
    this.applySelectedTokenHighlight();
  }

  private buildRowHtml(sub: Subtitle, virtualIdx?: number): string {
    const isActive = this.activeSubtitleId !== null && sub.id === this.activeSubtitleId;
    const stateClass =
      this.activeSubtitleId === null ? '' : isActive ? 'active' : 'inactive';
    const bookmarkClass = this.bookmarkedIds.has(sub.id) ? 'is-bookmarked' : '';
    const html = renderSubtitleRow(sub, this.savedWords, `transcript-row ${stateClass} ${bookmarkClass}`);
    if (this.isVirtualized && virtualIdx !== undefined) {
      return `<div class="virtual-row-slot" data-vidx="${virtualIdx}">${html}</div>`;
    }
    return html;
  }

  private scheduleVirtualRender(force = false) {
    if (this.scrollRaf !== null) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = null;
      this.renderVirtualWindow(force);
    });
  }

  private scheduleHeightMeasurement() {
    if (this.measureRaf !== null || !this.windowEl) return;
    this.measureRaf = requestAnimationFrame(() => {
      this.measureRaf = null;
      if (!this.windowEl || !this.isVirtualized) return;
      let changed = false;
      const slots = this.windowEl.querySelectorAll<HTMLElement>('.virtual-row-slot');
      for (let i = 0; i < slots.length; i++) {
        const slot = slots[i];
        const vidx = Number(slot.dataset.vidx);
        const h = Math.ceil(slot.getBoundingClientRect().height || slot.offsetHeight);
        if (h > 20) {
          const prev = this.measuredHeights.get(vidx);
          if (prev === undefined || Math.abs(prev - h) > 1) {
            this.measuredHeights.set(vidx, h);
            changed = true;
          }
        }
      }
      if (changed) {
        this.rebuildOffsets();
        const startIdx = this.renderedRange[0];
        if (startIdx >= 0 && startIdx < this.rowOffsets.length && this.windowEl) {
          this.windowEl.style.transform = `translate3d(0, ${this.rowOffsets[startIdx]}px, 0)`;
        }
      }
    });
  }

  private renderVirtualWindow(force = false) {
    if (!this.container || !this.windowEl || !this.isVirtualized) return;

    const scrollTop = this.container.scrollTop;
    const viewportHeight = Math.max(240, this.container.clientHeight);
    const total = this.visibleSubtitles.length;

    const firstVisible = this.findIndexAtOffset(scrollTop);
    const lastVisible = this.findIndexAtOffset(scrollTop + viewportHeight);
    const startIdx = Math.max(0, firstVisible - OVERSCAN_ROWS);
    const endIdx = Math.min(total - 1, lastVisible + OVERSCAN_ROWS);

    if (!force && startIdx === this.renderedRange[0] && endIdx === this.renderedRange[1]) {
      return;
    }

    this.renderedRange = [startIdx, endIdx];
    const offsetY = this.rowOffsets[startIdx] ?? startIdx * DEFAULT_ROW_HEIGHT;
    this.windowEl.style.transform = `translate3d(0, ${offsetY}px, 0)`;

    const slice: string[] = [];
    let needsMeasure = false;
    for (let i = startIdx; i <= endIdx; i++) {
      slice.push(this.buildRowHtml(this.visibleSubtitles[i], i));
      if (!this.measuredHeights.has(i)) needsMeasure = true;
    }
    this.windowEl.innerHTML = slice.join('');
    this.applySelectedTokenHighlight();

    // Defer unmeasured slot reads until next frame to prevent forced synchronous reflow during iOS scroll
    if (needsMeasure) {
      this.scheduleHeightMeasurement();
    }
  }

  private syncActiveRowClasses(activeId: number | null) {
    if (!this.container) return;
    if (this.readerMode) {
      const spans = this.container.querySelectorAll<HTMLElement>('.reader-sentence');
      for (let i = 0; i < spans.length; i++) {
        const span = spans[i];
        const id = Number(span.dataset.readerId);
        span.classList.toggle('is-active', activeId !== null && id === activeId);
      }
      return;
    }
    const rows = this.container.querySelectorAll<HTMLElement>('.transcript-row');
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const id = Number(row.dataset.id);
      const isActive = activeId !== null && id === activeId;
      row.classList.toggle('active', isActive);
      row.classList.toggle('inactive', activeId !== null && !isActive);
    }
  }

  updateActiveRow(activeId: number | null) {
    this.activeSubtitleId = activeId;
    if (!this.container) return;

    if (this.isVirtualized) {
      let scrolled = false;
      if (activeId !== null && this.canAutoScroll()) {
        scrolled = this.scrollToActive(false);
      }
      if (!scrolled) {
        // Update classes in-place on currently mounted DOM rows (zero innerHTML rebuild or reflow!)
        this.syncActiveRowClasses(activeId);
      }
      this.syncThumbPositionFromScroll();
      return;
    }

    this.syncActiveRowClasses(activeId);

    if (activeId !== null && this.canAutoScroll()) {
      this.scrollToActive(false);
    }
    this.syncThumbPositionFromScroll();
  }

  scrollToActive(force = false): boolean {
    if (!this.container || this.activeSubtitleId === null) return false;

    if (this.isVirtualized) {
      const idx = this.visibleSubtitles.findIndex((s) => s.id === this.activeSubtitleId);
      if (idx === -1) return false;
      const rowTop = this.rowOffsets[idx] ?? idx * DEFAULT_ROW_HEIGHT;
      const rowH = this.measuredHeights.get(idx) ?? DEFAULT_ROW_HEIGHT;
      const targetTop = Math.max(0, rowTop - Math.floor(this.container.clientHeight / 2) + rowH / 2);
      const currentTop = this.container.scrollTop;
      const isVisible = rowTop >= currentTop && rowTop + rowH <= currentTop + this.container.clientHeight;

      if (force || !isVisible) {
        this.isProgrammaticScroll = true;
        this.container.scrollTo({ top: targetTop, behavior: force ? 'smooth' : 'auto' });
        this.renderVirtualWindow(false);
        this.syncActiveRowClasses(this.activeSubtitleId);
        setTimeout(() => {
          this.isProgrammaticScroll = false;
        }, 250);
        return true;
      }
      return false;
    }

    const activeRow = this.container.querySelector<HTMLElement>(
      `.transcript-row[data-id="${this.activeSubtitleId}"]`
    );
    if (!activeRow) return false;

    const rowRect = activeRow.getBoundingClientRect();
    const panelRect = this.container.getBoundingClientRect();
    const isVisible = rowRect.top >= panelRect.top && rowRect.bottom <= panelRect.bottom;

    if (force || !isVisible) {
      this.isProgrammaticScroll = true;
      activeRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => {
        this.isProgrammaticScroll = false;
      }, 250);
      return true;
    }
    return false;
  }

  syncSavedTokens(savedWords: Set<string>) {
    this.savedWords = savedWords;
    this.renderVocabBriefing();
    if (this.activeFilter === 'saved' || this.activeFilter === 'new') {
      this.applyFiltersAndRender();
      return;
    }
    this.updateMetaSummary();
    if (!this.container) return;

    this.container.querySelectorAll<HTMLElement>('.token').forEach((el) => {
      const token = el.dataset.token;
      if (token) {
        el.classList.toggle('saved', savedWords.has(token));
      }
    });
  }

  syncSelectedToken(selectedToken: string | null) {
    this.selectedToken = selectedToken;
    this.applySelectedTokenHighlight();
  }

  private applySelectedTokenHighlight() {
    if (!this.container) return;
    this.container.querySelectorAll('.token.active, .token.selected').forEach((el) => {
      el.classList.remove('active', 'selected');
    });
    if (this.selectedToken) {
      this.container
        .querySelectorAll(`.token[data-token="${CSS.escape(this.selectedToken)}"]`)
        .forEach((el) => el.classList.add('active', 'selected'));
    }
  }

  syncWordStatuses() {
    this.updateMetaSummary();
    this.renderVocabBriefing();
    if (this.activeFilter === 'new') {
      this.applyFiltersAndRender();
      return;
    }
    if (!this.container) return;

    this.container.querySelectorAll<HTMLElement>('.token').forEach((el) => {
      const token = el.dataset.token;
      if (!token) return;
      el.classList.remove('status-new', 'status-learning', 'status-familiar', 'status-known', 'status-ignored');
      el.classList.add(`status-${wordStatusStore.getStatusKey(token)}`);
    });

    // Update mark-known checkmarks on mounted rows
    this.container.querySelectorAll<HTMLElement>('.transcript-row').forEach((row) => {
      const id = Number(row.dataset.id);
      const sub = this.allSubtitles.find((s) => s.id === id);
      if (!sub) return;
      const hasNew = getSubtitleTokens(sub).some((t) => {
        const r = dictionaryEngine.getEntry(t);
        return r.truthStatus !== 'NON_LEXICAL' && wordStatusStore.getStatus(t) === 0;
      });
      const btn = row.querySelector<HTMLElement>('[data-mark-line-known]');
      if (btn && !hasNew) {
        btn.remove();
      }
    });
  }

  refreshView() {
    this.applyFiltersAndRender();
  }

  clear() {
    this.allSubtitles = [];
    this.visibleSubtitles = [];
    this.activeSubtitleId = null;
    this.lastScrubbedSubId = null;
    this.renderedRange = [-1, -1];
    this.measuredHeights.clear();
    this.rowOffsets = [];
    this.isVirtualized = false;
    this.spacerEl = null;
    this.windowEl = null;
    this.scrubRail?.classList.add('hidden');
    if (this.container) this.container.innerHTML = '';
    if (this.metaEl) this.metaEl.textContent = '0 lines';
  }
}
