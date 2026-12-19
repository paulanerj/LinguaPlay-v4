/**
 * PURPOSE: Virtualized 60fps Interactive Transcript Controller with Subtitle Scrubbing,
 *          Tactile Thumb Scrub Rail, Dynamic Row Height Measurement & HSK Search/Filters (Phases 2, 9 & 11).
 * WHY THIS EXISTS: Turns the subtitle list itself into a responsive timeline: learners can browse,
 *                  search/filter 3,000+ lines at 60fps, or enable Scrub Mode / drag the thumb rail
 *                  to continuously scrub the video using only the subtitles.
 */

import { Subtitle } from '../state.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { formatTimestamp, getRendererScriptMode, getSubtitleTokens, renderSubtitleRow } from '../subtitleRenderer.ts';
import { analyzeComprehension } from '../engine/comprehensibleInput.ts';
import { getSentenceTranslation } from './translationService.ts';
import { extractSceneVocabBriefing } from '../engine/customLessonStore.ts';
import { formatScriptText } from '../engine/linguisticAnalyzer.ts';

export type TranscriptFilter = 'all' | 'saved' | 'new' | 'hsk12' | 'hsk34';

export interface TranscriptActions {
  onSeekToLine: (start: number) => void;
  onScrubToLine: (sub: Subtitle) => void;
  onReplayLine: (start: number, end: number) => void;
  onToggleSaveToken?: (token: string) => void;
  onSpeakToken?: (token: string) => void;
}

const VIRTUAL_THRESHOLD = 60;
const DEFAULT_ROW_HEIGHT = 86;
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
  private actions: TranscriptActions;

  private allSubtitles: Subtitle[] = [];
  private visibleSubtitles: Subtitle[] = [];
  private savedWords: Set<string> = new Set();
  private activeSubtitleId: number | null = null;
  private selectedToken: string | null = null;

  private searchQuery = '';
  private activeFilter: TranscriptFilter = 'all';
  private vocabDrawerOpen = false;

  // Phase 11: Subtitle Scrubbing & Tactile Thumb Rail
  private scrubMode = false;
  private isRailDragging = false;
  private lastScrubbedSubId: number | null = null;
  private scrubSeekRaf: number | null = null;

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
  private searchDebounce: ReturnType<typeof setTimeout> | null = null;

  constructor(actions: TranscriptActions) {
    this.actions = actions;
    this.container = document.getElementById('transcript-panel');
    this.metaEl = document.getElementById('transcript-meta');
    this.followBtn = document.getElementById('btn-jump-active');
    this.scrubModeBtn = document.getElementById('btn-scrub-mode');
    this.vocabBtn = document.getElementById('btn-scene-vocab');
    this.vocabDrawer = document.getElementById('scene-vocab-drawer');
    this.scrubReticle = document.getElementById('transcript-scrub-reticle');
    this.scrubHud = document.getElementById('transcript-scrub-hud');
    this.scrubRail = document.getElementById('transcript-scrub-rail');
    this.scrubThumb = document.getElementById('transcript-scrub-thumb');
    this.scrubPreview = document.getElementById('transcript-scrub-preview');
    this.searchInput = document.getElementById('transcript-search') as HTMLInputElement | null;
    this.searchClearBtn = document.getElementById('btn-transcript-search-clear');

    this.bindSearchAndFilters();
    this.bindScrubbingControls();
    this.bindVocabBriefing();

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
      this.resizeObserver = new ResizeObserver(() => {
        if (this.isVirtualized) {
          this.measuredHeights.clear();
          this.rebuildOffsets();
          this.scheduleVirtualRender(true);
        }
      });
      this.resizeObserver.observe(this.container);
    }

    this.followBtn?.addEventListener('click', () => {
      this.lastUserScroll = 0;
      if (this.searchQuery || this.activeFilter !== 'all') {
        this.resetFilters();
      }
      this.scrollToActive(true);
    });

    this.container?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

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

      if (target.closest('.token')) return;

      const row = target.closest<HTMLElement>('.transcript-row');
      if (row) {
        const start = parseFloat(row.dataset.start || '0');
        if (!Number.isNaN(start)) {
          this.actions.onSeekToLine(start);
        }
      }
    });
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
    const briefing = extractSceneVocabBriefing(this.allSubtitles, this.savedWords, 6);
    const jumpNote =
      briefing.projectedFamiliarPercent > briefing.currentFamiliarPercent
        ? `Save these ${briefing.items.length} words to jump ${briefing.currentFamiliarPercent}% → ${briefing.projectedFamiliarPercent}% familiar.`
        : `${briefing.currentFamiliarPercent}% familiar — key multi-character expressions from this scene.`;

    this.vocabDrawer.innerHTML = `
      <div class="flex flex-col gap-2">
        <div class="flex items-center justify-between gap-2">
          <span class="text-xs font-semibold text-[var(--text-primary)]">Scene Vocab Briefing</span>
          <span class="text-[11px] text-[var(--accent-primary)] tabular-nums">${this.escapeHtml(jumpNote)}</span>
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

  private bindSearchAndFilters() {
    this.searchInput?.addEventListener('input', () => {
      const val = this.searchInput?.value || '';
      this.searchClearBtn?.classList.toggle('hidden', val.length === 0);
      if (this.searchDebounce) clearTimeout(this.searchDebounce);
      this.searchDebounce = setTimeout(() => {
        this.searchQuery = val.trim().toLowerCase();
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
    this.applyFiltersAndRender();
  }

  resetFilters() {
    this.searchQuery = '';
    if (this.searchInput) this.searchInput.value = '';
    this.searchClearBtn?.classList.add('hidden');
    this.setFilter('all');
  }

  private matchesFilterAndQuery(sub: Subtitle): boolean {
    const tokens = getSubtitleTokens(sub);

    if (this.activeFilter === 'saved') {
      if (!tokens.some((t) => this.savedWords.has(t))) return false;
    } else if (this.activeFilter === 'new') {
      const hasNewLexical = tokens.some((t) => {
        const res = dictionaryEngine.getEntry(t);
        return res.truthStatus !== 'NON_LEXICAL' && !this.savedWords.has(t);
      });
      if (!hasNewLexical) return false;
    } else if (this.activeFilter === 'hsk12') {
      const hasHsk12 = tokens.some((t) => {
        const hsk = dictionaryEngine.getEntry(t).entry?.hsk;
        return hsk === 1 || hsk === 2;
      });
      if (!hasHsk12) return false;
    } else if (this.activeFilter === 'hsk34') {
      const hasHsk34 = tokens.some((t) => {
        const hsk = dictionaryEngine.getEntry(t).entry?.hsk;
        return hsk === 3 || hsk === 4;
      });
      if (!hasHsk34) return false;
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
    if (this.scrubMode || this.isRailDragging) return false;
    return Date.now() - this.lastUserScroll > 2800 && this.searchQuery === '' && this.activeFilter === 'all';
  }

  private rebuildOffsets() {
    const n = this.visibleSubtitles.length;
    this.rowOffsets = new Array(n);
    let y = 0;
    for (let i = 0; i < n; i++) {
      this.rowOffsets[i] = y;
      y += this.measuredHeights.get(i) ?? DEFAULT_ROW_HEIGHT;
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

  private updateMetaSummary() {
    if (!this.metaEl) return;
    if (this.allSubtitles.length === 0) {
      this.metaEl.textContent = '0 lines';
      return;
    }

    const isFiltered = this.searchQuery !== '' || this.activeFilter !== 'all';
    if (isFiltered) {
      this.metaEl.textContent = `${this.visibleSubtitles.length.toLocaleString()} of ${this.allSubtitles.length.toLocaleString()} matching lines`;
      return;
    }

    const sample =
      this.allSubtitles.length > 300
        ? this.allSubtitles.slice(0, 300)
        : this.allSubtitles;
    const report = analyzeComprehension(sample, this.savedWords);
    const lineLabel = `${this.allSubtitles.length.toLocaleString()} ${this.allSubtitles.length === 1 ? 'line' : 'lines'}`;
    this.metaEl.textContent = `${lineLabel} · ${report.familiarPercent}% familiar · ${report.readinessLabel}`;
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

  private buildRowHtml(sub: Subtitle, virtualIdx?: number): string {
    const isActive = this.activeSubtitleId !== null && sub.id === this.activeSubtitleId;
    const stateClass =
      this.activeSubtitleId === null ? '' : isActive ? 'active' : 'inactive';
    const html = renderSubtitleRow(sub, this.savedWords, `transcript-row ${stateClass}`);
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
    for (let i = startIdx; i <= endIdx; i++) {
      slice.push(this.buildRowHtml(this.visibleSubtitles[i], i));
    }
    this.windowEl.innerHTML = slice.join('');
    this.applySelectedTokenHighlight();

    // Measure actual rendered heights for dynamic-height phone wrapping accuracy
    let changed = false;
    this.windowEl.querySelectorAll<HTMLElement>('.virtual-row-slot').forEach((slot) => {
      const vidx = Number(slot.dataset.vidx);
      const h = Math.ceil(slot.getBoundingClientRect().height);
      if (h > 20 && Math.abs((this.measuredHeights.get(vidx) ?? DEFAULT_ROW_HEIGHT) - h) > 2) {
        this.measuredHeights.set(vidx, h);
        changed = true;
      }
    });
    if (changed) {
      this.rebuildOffsets();
    }
  }

  updateActiveRow(activeId: number | null) {
    this.activeSubtitleId = activeId;
    if (!this.container) return;

    if (this.isVirtualized) {
      if (activeId !== null && this.canAutoScroll()) {
        this.scrollToActive(false);
      }
      this.renderVirtualWindow(true);
      this.syncThumbPositionFromScroll();
      return;
    }

    const rows = this.container.querySelectorAll<HTMLElement>('.transcript-row');
    rows.forEach((row) => {
      const id = Number(row.dataset.id);
      const isActive = activeId !== null && id === activeId;
      row.classList.toggle('active', isActive);
      row.classList.toggle('inactive', activeId !== null && !isActive);
    });

    if (activeId !== null && this.canAutoScroll()) {
      this.scrollToActive(false);
    }
    this.syncThumbPositionFromScroll();
  }

  scrollToActive(force = false) {
    if (!this.container || this.activeSubtitleId === null) return;

    if (this.isVirtualized) {
      const idx = this.visibleSubtitles.findIndex((s) => s.id === this.activeSubtitleId);
      if (idx === -1) return;
      const rowTop = this.rowOffsets[idx] ?? idx * DEFAULT_ROW_HEIGHT;
      const rowH = this.measuredHeights.get(idx) ?? DEFAULT_ROW_HEIGHT;
      const targetTop = Math.max(0, rowTop - Math.floor(this.container.clientHeight / 2) + rowH / 2);
      const currentTop = this.container.scrollTop;
      const isVisible = rowTop >= currentTop && rowTop + rowH <= currentTop + this.container.clientHeight;

      if (force || !isVisible) {
        this.isProgrammaticScroll = true;
        this.container.scrollTo({ top: targetTop, behavior: force ? 'smooth' : 'auto' });
        this.renderVirtualWindow(true);
        setTimeout(() => {
          this.isProgrammaticScroll = false;
        }, 250);
      }
      return;
    }

    const activeRow = this.container.querySelector<HTMLElement>(
      `.transcript-row[data-id="${this.activeSubtitleId}"]`
    );
    if (!activeRow) return;

    const rowRect = activeRow.getBoundingClientRect();
    const panelRect = this.container.getBoundingClientRect();
    const isVisible = rowRect.top >= panelRect.top && rowRect.bottom <= panelRect.bottom;

    if (force || !isVisible) {
      this.isProgrammaticScroll = true;
      activeRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => {
        this.isProgrammaticScroll = false;
      }, 250);
    }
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
