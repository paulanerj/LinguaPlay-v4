/**
 * PURPOSE: Phase 59 — Isolated Internal YouTube Finder UI Controller (`js/ui/youtubeFinderView.ts`).
 * WHY THIS EXISTS: Powers the Library's first-class "YouTube" tab ("filter-within-a-filter"):
 *                  lazy-loads /data/youtube-index.json on demand (0.00 kB startup JS bloat),
 *                  ranks verified PG-13 Mandarin videos by personal i+1 fit in <10ms, filters
 *                  by HSK band / Manual Captions / Duration / Topic / Search, and launches
 *                  one-tap into the YouTube Immersion Player with IndexedDB yt:<videoId> caching.
 */

import type { CuratedLesson } from '../data/lessonCatalog.ts';
import {
  createDefaultYouTubeFinderFilters,
  filterYouTubeIndex,
  YOUTUBE_INDEX_TOPIC_LABELS,
  YOUTUBE_INDEX_TOPICS,
  youtubeIndexStore,
  type YouTubeFinderFilterState,
  type YouTubeHskFilterRange,
  type YouTubeIndexEntry,
  type YouTubeIndexTopic
} from '../engine/youtubeIndexStore.ts';
import {
  buildLearnerVocabSnapshot,
  rankYouTubeIndex,
  type RankedYouTubeIndexEntry
} from '../engine/youtubeIndexRanker.ts';
import { subtitleCacheStore } from '../engine/subtitleCacheStore.ts';
import { getCaptionFetchProvider } from '../engine/youtubePreExam.ts';
import { parseSRT } from '../subtitleParser.ts';
import { escapeHtml, formatClockTime } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export interface YouTubeFinderLaunchOptions {
  onLaunchYouTubeLesson: (lesson: CuratedLesson) => Promise<void> | void;
  onFallbackToCreate?: (videoId: string, title: string) => void;
  resolveCuratedYouTubeLesson?: (videoId: string) => CuratedLesson | undefined;
}

export class YouTubeFinderViewController {
  private hostEl: HTMLElement | null = null;
  private options: YouTubeFinderLaunchOptions;
  private entries: YouTubeIndexEntry[] = [];
  private loadingIndex = false;
  private loadedOnce = false;
  private loadError = '';
  private launchingVideoId = '';
  private statusNotice = '';
  private statusNoticeVideoId = '';
  private statusNoticeTitle = '';
  private statusIsError = false;
  private filterState: YouTubeFinderFilterState = createDefaultYouTubeFinderFilters();
  private boundHosts = new WeakSet<HTMLElement>();

  constructor(options: YouTubeFinderLaunchOptions) {
    this.options = options;
  }

  public mountAndRender(hostEl: HTMLElement) {
    this.hostEl = hostEl;
    if (!this.boundHosts.has(hostEl)) {
      this.boundHosts.add(hostEl);
      this.bindEvents(hostEl);
    }

    if (!this.loadedOnce && !this.loadingIndex) {
      void this.ensureIndexLoaded();
    }

    this.render();
  }

  public refreshIfVisible() {
    if (this.hostEl && this.hostEl.querySelector('.yt-finder-shell')) {
      this.renderCardsAndSummaryOnly();
    }
  }

  public async ensureIndexLoaded(): Promise<YouTubeIndexEntry[]> {
    if (this.loadedOnce && this.entries.length > 0) {
      return this.entries;
    }
    if (this.loadingIndex) {
      return this.entries;
    }
    this.loadingIndex = true;
    this.loadError = '';
    this.render();

    try {
      const res = await youtubeIndexStore.loadIndex();
      this.entries = res.entries;
      this.loadedOnce = true;
      if (this.entries.length === 0) {
        this.loadError = 'Unable to load the verified Mandarin YouTube index right now.';
      }
    } catch {
      this.loadError = 'Unable to load the verified Mandarin YouTube index right now.';
    } finally {
      this.loadingIndex = false;
      this.render();
    }
    return this.entries;
  }

  private bindEvents(hostEl: HTMLElement) {
    hostEl.addEventListener('input', (e) => {
      const target = e.target as HTMLElement;
      const searchEl = target.closest<HTMLInputElement>('#youtube-finder-search');
      if (!searchEl) return;
      this.filterState.query = searchEl.value;
      this.renderCardsAndSummaryOnly();
    });

    hostEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.yt-finder-shell')) return;

      if (target.closest('#btn-yt-finder-clear-search')) {
        this.filterState.query = '';
        const input = hostEl.querySelector<HTMLInputElement>('#youtube-finder-search');
        if (input) {
          input.value = '';
          input.focus();
        }
        this.renderCardsAndSummaryOnly();
        return;
      }

      if (target.closest('#btn-yt-finder-reset')) {
        this.filterState = createDefaultYouTubeFinderFilters();
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      if (target.closest('#btn-yt-finder-retry')) {
        this.loadedOnce = false;
        void this.ensureIndexLoaded();
        return;
      }

      const fallbackCreateBtn = target.closest<HTMLElement>('[data-yt-fallback-create]');
      if (fallbackCreateBtn && this.options.onFallbackToCreate) {
        const vid = fallbackCreateBtn.dataset.ytFallbackCreate || this.statusNoticeVideoId;
        const title = this.statusNoticeTitle;
        this.statusNotice = '';
        this.options.onFallbackToCreate(vid, title);
        return;
      }

      const presetBtn = target.closest<HTMLElement>('[data-yt-preset]');
      if (presetBtn?.dataset.ytPreset) {
        const preset = presetBtn.dataset.ytPreset;
        soundEffects.play('tap', true);
        if (preset === 'for-your-level') {
          this.filterState.hskRange = 'all';
          this.filterState.sortMode = 'for-your-level';
        } else if (preset === '1-2' || preset === '3-4' || preset === '5-6') {
          this.filterState.hskRange =
            this.filterState.hskRange === preset ? 'all' : (preset as YouTubeHskFilterRange);
        } else if (preset === 'manual_zh') {
          this.filterState.captionQuality =
            this.filterState.captionQuality === 'manual_zh' ? 'all' : 'manual_zh';
        } else if (preset === 'under10') {
          this.filterState.duration =
            this.filterState.duration === 'under10' ? 'all' : 'under10';
        }
        this.render();
        return;
      }

      const topicBtn = target.closest<HTMLElement>('[data-yt-topic]');
      if (topicBtn?.dataset.ytTopic) {
        const nextTopic = topicBtn.dataset.ytTopic as 'all' | YouTubeIndexTopic;
        this.filterState.topic = this.filterState.topic === nextTopic ? 'all' : nextTopic;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const card = target.closest<HTMLElement>('[data-yt-finder-id]');
      if (card?.dataset.ytFinderId) {
        const entry = this.entries.find((item) => item.videoId === card.dataset.ytFinderId);
        if (entry) {
          void this.handleLaunchEntry(entry);
        }
      }
    });

    hostEl.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'BUTTON') return;
      const card = target.closest<HTMLElement>('[data-yt-finder-id]');
      if (card?.dataset.ytFinderId) {
        e.preventDefault();
        const entry = this.entries.find((item) => item.videoId === card.dataset.ytFinderId);
        if (entry) {
          void this.handleLaunchEntry(entry);
        }
      }
    });
  }

  private getRankedEntries(): RankedYouTubeIndexEntry[] {
    const filtered = filterYouTubeIndex(this.entries, this.filterState);
    const snapshot = buildLearnerVocabSnapshot();
    return rankYouTubeIndex(filtered, snapshot, this.filterState.sortMode);
  }

  private async handleLaunchEntry(entry: YouTubeIndexEntry) {
    if (this.launchingVideoId) return;
    this.launchingVideoId = entry.videoId;
    this.statusNotice = `Loading verified Mandarin captions for "${entry.title}"...`;
    this.statusNoticeVideoId = entry.videoId;
    this.statusNoticeTitle = entry.title;
    this.statusIsError = false;
    this.renderCardsAndSummaryOnly();

    const cacheKey = `yt:${entry.videoId}`;
    let srtText: string | null = null;
    let resolvedCaptionType: 'manual_zh' | 'auto_zh' = entry.captionTrackType;

    try {
      // 1. Check IndexedDB yt:<videoId> cache first for instant zero-network replay
      srtText = await subtitleCacheStore.getCachedSubtitle(cacheKey);

      // 2. If not cached yet, check if a curated local SRT exists for this exact videoId
      if (!srtText && this.options.resolveCuratedYouTubeLesson) {
        const curatedMatch = this.options.resolveCuratedYouTubeLesson(entry.videoId);
        if (curatedMatch) {
          const resolved = await subtitleCacheStore.resolveSubtitle(curatedMatch);
          if (resolved.srtText) {
            srtText = resolved.srtText;
            await subtitleCacheStore.putCachedSubtitle(cacheKey, srtText);
          }
        }
      }

      // 3. Otherwise fetch live captions via Phase 58B /api/youtube-inspect and cache under yt:<videoId>
      if (!srtText) {
        const provider = getCaptionFetchProvider();
        const fetched = await provider.fetchCaptions(entry.videoId);
        if (fetched && fetched.srtText.trim()) {
          srtText = fetched.srtText;
          if (fetched.source === 'youtube-auto') {
            resolvedCaptionType = 'auto_zh';
          } else if (fetched.source === 'youtube-manual') {
            resolvedCaptionType = 'manual_zh';
          }
          await subtitleCacheStore.putCachedSubtitle(cacheKey, srtText);
        }
      }

      if (!srtText || !srtText.trim()) {
        this.statusNotice =
          'Captions could not be fetched automatically right now. You can paste an .srt transcript to study this video.';
        this.statusIsError = true;
        this.launchingVideoId = '';
        this.renderCardsAndSummaryOnly();
        return;
      }

      const parsedCues = parseSRT(srtText);

      // Phase 60: Automatically upgrade metadata_estimated index entries with exact client-side transcript profile
      if (parsedCues.length > 0 && entry.fingerprintSource !== 'transcript') {
        const upgraded = await youtubeIndexStore.upgradeEntryFromTranscript(
          entry.videoId,
          parsedCues,
          entry.durationSec
        );
        if (upgraded) {
          this.entries = youtubeIndexStore.getCachedEntries();
        }
      }

      const lesson: CuratedLesson = {
        id: `yt_finder_${entry.videoId}`,
        title: entry.title,
        subtitle: `${entry.channel} · ${entry.hskBand} Verified YouTube`,
        level: entry.hskBand,
        category: 'YouTube',
        videoUrl: '',
        mediaKind: 'youtube',
        format: 'youtube',
        youtubeVideoId: entry.videoId,
        youtubeCaptionType: resolvedCaptionType,
        inlineSrt: srtText,
        lineCount: parsedCues.length > 0 ? parsedCues.length : entry.cueCount,
        durationSec: entry.durationSec,
        durationLabel: formatClockTime(entry.durationSec),
        coverImage: entry.thumbnailUrl,
        subtitleCoverage: 'full',
        subtitleSource: 'curated'
      };

      this.statusNotice = '';
      this.statusIsError = false;
      this.launchingVideoId = '';
      soundEffects.play('success', true);
      await this.options.onLaunchYouTubeLesson(lesson);
    } catch {
      this.statusNotice =
        'Unable to open this video right now. Check your connection or try again.';
      this.statusIsError = true;
      this.launchingVideoId = '';
      this.renderCardsAndSummaryOnly();
    }
  }

  private renderCardHtml(ranked: RankedYouTubeIndexEntry): string {
    const { entry, knownPercent, fitLabel } = ranked;
    const isLaunching = this.launchingVideoId === entry.videoId;
    const capClass =
      entry.captionTrackType === 'manual_zh' ? 'yt-finder-cap-manual' : 'yt-finder-cap-auto';
    const capLabel = entry.captionTrackType === 'manual_zh' ? 'Manual ZH' : 'Auto ZH';
    const fitClass =
      fitLabel === 'Great Fit'
        ? 'yt-finder-fit-great'
        : fitLabel === 'Comfortable'
          ? 'yt-finder-fit-good'
          : 'yt-finder-fit-stretch';

    const isEstimated = entry.fingerprintSource === 'metadata_estimated';
    const fitBadgeText = isLaunching
      ? 'Loading captions...'
      : isEstimated
        ? `~${knownPercent}% Est. · ${fitLabel}`
        : `${knownPercent}% Known · ${fitLabel}`;

    return `
      <div
        class="yt-finder-card ${isLaunching ? 'is-loading' : ''}"
        data-yt-finder-id="${escapeHtml(entry.videoId)}"
        data-fingerprint-source="${escapeHtml(entry.fingerprintSource)}"
        role="button"
        tabindex="0"
        aria-label="Study ${escapeHtml(entry.title)} by ${escapeHtml(entry.channel)}"
      >
        <div class="yt-finder-thumb">
          <span class="yt-finder-thumb-fallback" aria-hidden="true">${escapeHtml(entry.hskBand)}</span>
          <img
            src="${escapeHtml(entry.thumbnailUrl)}"
            alt="${escapeHtml(entry.title)}"
            class="yt-finder-thumb-img"
            loading="lazy"
            decoding="async"
            referrerpolicy="no-referrer"
            onerror="this.style.display='none'"
          />
          <span class="yt-finder-duration">${escapeHtml(formatClockTime(entry.durationSec))}</span>
        </div>
        <div class="yt-finder-card-body">
          <div class="yt-finder-card-title">${escapeHtml(entry.title)}</div>
          <div class="yt-finder-card-channel">${escapeHtml(entry.channel)}</div>
          <div class="yt-finder-card-meta">
            <span class="yt-finder-hsk">${escapeHtml(entry.hskBand)}</span>
            <span aria-hidden="true">·</span>
            <span class="${capClass}">${capLabel}</span>
            <span aria-hidden="true">·</span>
            <span class="${fitClass} tabular-nums">${fitBadgeText}</span>
          </div>
        </div>
      </div>
    `;
  }

  private renderCardsAndSummaryOnly() {
    if (!this.hostEl) return;
    const ranked = this.getRankedEntries();

    const countEl = this.hostEl.querySelector<HTMLElement>('#yt-finder-count');
    if (countEl) {
      countEl.textContent =
        ranked.length === this.entries.length
          ? `${this.entries.length} verified videos`
          : `${ranked.length} of ${this.entries.length} verified videos`;
    }

    const clearBtn = this.hostEl.querySelector<HTMLElement>('#btn-yt-finder-clear-search');
    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !this.filterState.query.trim());
    }

    const noticeEl = this.hostEl.querySelector<HTMLElement>('#yt-finder-status-banner');
    if (noticeEl) {
      if (this.statusNotice) {
        noticeEl.className = `yt-finder-status-banner ${this.statusIsError ? 'is-error' : ''}`;
        noticeEl.innerHTML = `
          <span>${escapeHtml(this.statusNotice)}</span>
          ${
            this.statusIsError && this.options.onFallbackToCreate
              ? `<button type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px]" data-yt-fallback-create="${escapeHtml(this.statusNoticeVideoId)}">Paste Transcript</button>`
              : ''
          }
        `;
      } else {
        noticeEl.className = 'hidden';
        noticeEl.innerHTML = '';
      }
    }

    const gridHost = this.hostEl.querySelector<HTMLElement>('#yt-finder-results-host');
    if (!gridHost) return;

    if (this.loadingIndex && this.entries.length === 0) {
      gridHost.innerHTML = `
        <div class="yt-finder-empty">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">Loading verified Mandarin index...</p>
          <p class="text-xs text-[var(--text-muted)] m-0">Checking PG-13 Mandarin-captioned YouTube videos for your vocabulary.</p>
        </div>
      `;
      return;
    }

    if (this.loadError && this.entries.length === 0) {
      gridHost.innerHTML = `
        <div class="yt-finder-empty">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">${escapeHtml(this.loadError)}</p>
          <button id="btn-yt-finder-retry" type="button" class="studio-btn text-xs min-h-[38px] px-3">Retry</button>
        </div>
      `;
      return;
    }

    if (ranked.length === 0) {
      gridHost.innerHTML = `
        <div class="yt-finder-empty">
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">No verified videos match these filters</p>
          <p class="text-xs text-[var(--text-muted)] m-0">Try broadening your HSK band, topic, or search terms.</p>
          <button id="btn-yt-finder-reset" type="button" class="studio-btn text-xs min-h-[38px] px-3">Reset Filters</button>
        </div>
      `;
      return;
    }

    gridHost.innerHTML = `
      <div class="yt-finder-grid">
        ${ranked.map((item) => this.renderCardHtml(item)).join('')}
      </div>
    `;
  }

  private render() {
    if (!this.hostEl) return;
    const isForLevelActive =
      this.filterState.hskRange === 'all' && this.filterState.sortMode === 'for-your-level';

    this.hostEl.className = 'yt-finder-shell';
    this.hostEl.innerHTML = `
      <div class="yt-finder-header-row">
        <div class="yt-finder-search-wrap">
          <input
            id="youtube-finder-search"
            type="search"
            class="yt-finder-search-input"
            placeholder="Search verified Mandarin videos..."
            value="${escapeHtml(this.filterState.query)}"
            autocomplete="off"
            aria-label="Search verified Mandarin YouTube videos"
          />
          <button
            id="btn-yt-finder-clear-search"
            type="button"
            class="yt-finder-search-clear ${this.filterState.query.trim() ? '' : 'hidden'}"
            aria-label="Clear YouTube search"
          >×</button>
        </div>
        <span id="yt-finder-count" class="yt-finder-count tabular-nums"></span>
      </div>

      <div class="yt-finder-strip" role="group" aria-label="Filter verified YouTube videos">
        <button type="button" class="yt-finder-filter-btn ${isForLevelActive ? 'is-active' : ''}" data-yt-preset="for-your-level" aria-pressed="${isForLevelActive}">For Your Level</button>
        <button type="button" class="yt-finder-filter-btn ${this.filterState.hskRange === '1-2' ? 'is-active' : ''}" data-yt-preset="1-2" aria-pressed="${this.filterState.hskRange === '1-2'}">HSK 1–2</button>
        <button type="button" class="yt-finder-filter-btn ${this.filterState.hskRange === '3-4' ? 'is-active' : ''}" data-yt-preset="3-4" aria-pressed="${this.filterState.hskRange === '3-4'}">HSK 3–4</button>
        <button type="button" class="yt-finder-filter-btn ${this.filterState.hskRange === '5-6' ? 'is-active' : ''}" data-yt-preset="5-6" aria-pressed="${this.filterState.hskRange === '5-6'}">HSK 5–6</button>
        <button type="button" class="yt-finder-filter-btn ${this.filterState.captionQuality === 'manual_zh' ? 'is-active' : ''}" data-yt-preset="manual_zh" aria-pressed="${this.filterState.captionQuality === 'manual_zh'}">Manual Captions</button>
        <button type="button" class="yt-finder-filter-btn ${this.filterState.duration === 'under10' ? 'is-active' : ''}" data-yt-preset="under10" aria-pressed="${this.filterState.duration === 'under10'}">Under 10 min</button>
      </div>

      <div class="yt-finder-strip" role="group" aria-label="Filter by topic">
        <button type="button" class="yt-finder-filter-btn yt-finder-topic-btn ${this.filterState.topic === 'all' ? 'is-active' : ''}" data-yt-topic="all" aria-pressed="${this.filterState.topic === 'all'}">All Topics</button>
        ${YOUTUBE_INDEX_TOPICS.map((topic) => {
          const active = this.filterState.topic === topic;
          return `<button type="button" class="yt-finder-filter-btn yt-finder-topic-btn ${active ? 'is-active' : ''}" data-yt-topic="${topic}" aria-pressed="${active}">${escapeHtml(YOUTUBE_INDEX_TOPIC_LABELS[topic])}</button>`;
        }).join('')}
      </div>

      <div id="yt-finder-status-banner" class="hidden" role="status" aria-live="polite"></div>
      <div id="yt-finder-results-host"></div>
    `;

    this.renderCardsAndSummaryOnly();
  }
}
