/**
 * PURPOSE: Phase 19 + 50 + 52 — Visual Lesson & Film Library, Audio/LRC Import Studio & Offline Packs.
 * WHY THIS EXISTS: Editorial visual catalog with 16:9 artwork cards, Featured Film hero,
 *                  Audio-Only Podcast / MP3 + LRC import studio, per-lesson Offline Pack toggles,
 *                  and real Continue Watching resume bars.
 */

import {
  BASELINE_CATALOG_ENTRIES,
  catalogEntryToLesson,
  CuratedLesson,
  LESSON_CATALOG
} from '../data/lessonCatalog.ts';
import {
  CatalogEntry,
  CatalogFilterCriteria,
  CatalogHskBand,
  CatalogMediaFormat,
  computeFormatCounts,
  filterCatalog,
  loadVerifiedCatalog
} from '../engine/catalogRegistry.ts';
import { subtitleCacheStore } from '../engine/subtitleCacheStore.ts';
import { buildSrtFromPastedInput, customLessonStore } from '../engine/customLessonStore.ts';
import { isLrcText, parseLrcToCues } from '../engine/lrcParser.ts';
import { offlinePackStore } from '../engine/offlinePackStore.ts';
import { progressStore } from '../engine/progressStore.ts';
import { analyzeStudyFit, type StudyFitReport } from '../engine/studyFitAnalyzer.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import {
  checkYouTubeEmbeddability,
  getCaptionFetchProvider,
  setCaptionFetchProvider,
  vercelCaptionFetchProvider,
  type YouTubePreExamResult
} from '../engine/youtubePreExam.ts';
import {
  evaluateYouTubePedagogyGate,
  type PedagogyGateResult
} from '../engine/youtubePedagogyGate.ts';
import { cloudSyncEngine } from '../engine/cloudSyncEngine.ts';
import { parseSRT } from '../subtitleParser.ts';
import { tokenTrie } from '../tokenTrie.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { audioStageView } from './audioStageView.ts';
import { renderCatalogEmptyState, renderCatalogFilterBar } from './catalogFilterView.ts';
import { demoStartupView } from './demoStartupView.ts';
import {
  renderStudyFitCard,
  renderYouTubeCaptionBar,
  renderYouTubePreExamPreview,
  type YouTubeCaptionFetchStatus
} from './studyFitCardView.ts';
import type { ContentStudioViewController } from './contentStudioView.ts';
import type { PodcastStudioViewController } from './podcastStudioView.ts';
import type { YouTubeFinderViewController } from './youtubeFinderView.ts';
import { youtubeStageView } from './youtubeStageView.ts';
import { renderOfflinePackToggle, renderOfflineStorageFooter } from './offlinePackView.ts';
import { escapeHtml, formatClockTime, HANZI_RE } from '../engine/sharedUtils.ts';
import { parseYouTubeUrl } from '../engine/youtubeUrlParser.ts';
import { focusLayoutController } from './focusLayoutController.ts';
import { soundEffects } from './soundEffects.ts';

function computeLessonKnownPercent(lesson: CuratedLesson): number | null {
  const sourceText = lesson.inlineSrt || lesson.vocabSampleText;
  if (!sourceText || !wordStatusStore.hasAnyUserProgress()) return null;
  const lines = sourceText
    .split(/\r?\n/)
    .filter((l) => HANZI_RE.test(l));
  if (lines.length === 0) return null;

  try {
    const uniqueTokens = new Set<string>();
    let knownCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const tokens = tokenTrie.segment(lines[i]);
      for (let j = 0; j < tokens.length; j++) {
        const t = tokens[j];
        if (!HANZI_RE.test(t) || uniqueTokens.has(t)) continue;
        const res = dictionaryEngine.getEntry(t);
        if (res.truthStatus === 'NON_LEXICAL') continue;
        uniqueTokens.add(t);
        if (wordStatusStore.isKnownOrIgnored(t)) {
          knownCount += 1;
        }
      }
    }
    if (uniqueTokens.size === 0) return null;
    return Math.round((knownCount / uniqueTokens.size) * 100);
  } catch {
    return null;
  }
}

function isAudioFile(file: File): boolean {
  if (file.type && file.type.startsWith('audio/')) return true;
  return /\.(mp3|m4a|wav|ogg|aac|flac)$/i.test(file.name);
}

function isVideoFile(file: File): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  return /\.(mp4|webm|mov|m4v)$/i.test(file.name);
}

function isTranscriptFile(file: File): boolean {
  return /\.(lrc|srt|vtt|txt)$/i.test(file.name);
}

interface CreateFormatCopy {
  titlePlaceholder: string;
  dropzoneAria: string;
  dropzoneHtml: string;
  fileInputAccept: string;
  mediaInputAccept: string;
  attachBtnLabel: string;
  removeBtnLabel: string;
  textareaLabelHtml: string;
  textareaPlaceholder: string;
}

function getCreateFormatCopy(kind: 'video' | 'audio' | 'youtube'): CreateFormatCopy {
  if (kind === 'youtube') {
    return {
      titlePlaceholder: 'e.g. Beijing Street Interview',
      dropzoneAria: 'Upload or drop paired transcript (.srt, .vtt, .lrc, .txt) file',
      dropzoneHtml:
        'Drop paired <span class="font-mono">.srt/.vtt/.lrc/.txt</span> transcript here, or tap to browse',
      fileInputAccept: '.srt,.vtt,.lrc,.txt',
      mediaInputAccept: '.srt,.vtt,.lrc,.txt',
      attachBtnLabel: 'Attach Transcript (.srt / .vtt / .lrc)',
      removeBtnLabel: 'Remove File',
      textareaLabelHtml:
        'Or paste paired <span class="font-mono">.srt/.vtt/.lrc</span> or bilingual lines (<span class="font-mono">中文 | English</span>)',
      textareaPlaceholder:
        '1\n00:00:01,000 --> 00:00:04,500\n你好！今天我们一起用油管视频练习中文。'
    };
  }
  if (kind === 'audio') {
    return {
      titlePlaceholder: 'e.g. Beijing Morning Podcast',
      dropzoneAria:
        'Upload or drop audio (.mp3, .m4a, .wav, .ogg) and transcript (.lrc, .srt, .vtt, .txt) files',
      dropzoneHtml:
        'Drop <span class="font-mono">.mp3/.m4a/.wav/.ogg</span> audio and <span class="font-mono">.lrc/.srt/.vtt/.txt</span> transcript here, or tap to browse',
      fileInputAccept: '.lrc,.srt,.vtt,.txt,.mp3,.m4a,.wav,.ogg,audio/*',
      mediaInputAccept: '.mp3,.m4a,.wav,.ogg,audio/*',
      attachBtnLabel: 'Attach Audio (.mp3 / .m4a / .wav)',
      removeBtnLabel: 'Remove Audio',
      textareaLabelHtml:
        'Or paste synced <span class="font-mono">.lrc</span>, Mandarin text, bilingual lines (<span class="font-mono">中文 | English</span>), or SRT/VTT',
      textareaPlaceholder: '[00:01.00]你好！今天天气真好。 | Hello! The weather is great today.'
    };
  }
  return {
    titlePlaceholder: 'e.g. Beijing Coffee Shop Scene',
    dropzoneAria:
      'Upload or drop video (.mp4, .webm) and transcript (.srt, .vtt, .txt) files',
    dropzoneHtml:
      'Drop <span class="font-mono">.mp4/.webm</span> video and <span class="font-mono">.srt/.vtt/.txt</span> transcript here, or tap to browse',
    fileInputAccept: '.srt,.vtt,.txt,.mp4,.webm,video/*',
    mediaInputAccept: '.mp4,.webm,video/*',
    attachBtnLabel: 'Attach Video (.mp4 / .webm)',
    removeBtnLabel: 'Remove Video',
    textareaLabelHtml:
      'Or paste Mandarin script, bilingual lines (<span class="font-mono">中文 | English</span>), or SRT/VTT',
    textareaPlaceholder: '你好！今天天气真好。 | Hello! The weather is great today.'
  };
}

type LibraryView = 'curated' | 'youtube' | 'audio' | 'ai-studio' | 'custom' | 'create';

const SAMPLE_PASTE_SCRIPT = `你好！请问去地铁站怎么走？ | Hello! Excuse me, how do I get to the subway station?
一直往前走，然后在第二个路口右转。 | Walk straight ahead, then turn right at the second intersection.
大概需要走几分钟？ | Roughly how many minutes does it take to walk?
不远，走路五分钟就到了。 | Not far, it takes just five minutes on foot.
太感谢你了，祝你今天愉快！ | Thank you so much, have a wonderful day!`;

const SAMPLE_LRC_SCRIPT = `[ti:Beijing Morning Podcast]
[00:01.00]大家好，欢迎收听今天的中文播客！ | Hello everyone, welcome to today's Mandarin podcast!
[00:05.50]今天我们聊聊在北京坐地铁的日常体验。 | Today we're talking about riding the Beijing subway daily.
[00:11.00]虽然早高峰人很多，但是非常准时方便。 | Although rush hour is crowded, it's super punctual and convenient.`;

const SAMPLE_YOUTUBE_URL = 'https://youtu.be/dQw4w9WgXcQ?t=15s';
const SAMPLE_YOUTUBE_SRT = `1
00:00:01,000 --> 00:00:04,500
大家好！今天我们一起看一段中文视频。
Hello everyone! Today let's watch a Mandarin clip together.

2
00:00:05,000 --> 00:00:09,000
你可以点击任何生词，马上查看拼音和例句。
You can tap any unfamiliar word to inspect its pinyin and context.

3
00:00:09,500 --> 00:00:13,500
还能随时调整字幕同步时间，反复跟读练习。
You can also fine-tune subtitle sync anytime and shadow along.`;

function renderBenchmarkCoverSvg(): string {
  return `
    <div class="lesson-art-fallback lesson-art-benchmark" aria-hidden="true">
      <svg viewBox="0 0 320 180" fill="none" class="w-full h-full">
        <defs>
          <linearGradient id="benchGrad" x1="0" y1="0" x2="320" y2="180" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stop-color="#0f172a" />
            <stop offset="100%" stop-color="#1e293b" />
          </linearGradient>
        </defs>
        <rect width="320" height="180" fill="url(#benchGrad)" />
        <g stroke="rgba(148,163,184,0.14)" stroke-width="1">
          <line x1="0" y1="45" x2="320" y2="45" />
          <line x1="0" y1="90" x2="320" y2="90" />
          <line x1="0" y1="135" x2="320" y2="135" />
          <line x1="80" y1="0" x2="80" y2="180" />
          <line x1="160" y1="0" x2="160" y2="180" />
          <line x1="240" y1="0" x2="240" y2="180" />
        </g>
        <path d="M18 112 L42 96 L64 118 L86 72 L110 106 L132 54 L156 120 L180 62 L204 102 L228 48 L252 114 L276 76 L302 98" stroke="#60a5fa" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
        <path d="M18 134 L54 128 L90 138 L126 116 L162 142 L198 122 L234 136 L270 118 L302 130" stroke="rgba(96,165,250,0.4)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
        <text x="20" y="34" fill="#e2e8f0" font-family="JetBrains Mono, monospace" font-size="11" font-weight="600">3,000 CUES · 60 FPS</text>
      </svg>
    </div>
  `;
}

export class LibraryModalController {
  private backdrop: HTMLElement | null;
  private modal: HTMLElement | null;
  private listEl: HTMLElement | null;
  private filterHostEl: HTMLElement | null;
  private footerHost: HTMLElement | null;
  private activeLessonId = 'princess_iron_fan';
  private lastLaunchedLesson: CuratedLesson | null = null;
  private activeView: LibraryView = 'curated';
  private catalogEntries: CatalogEntry[] = [...BASELINE_CATALOG_ENTRIES];
  private curatedLessons: CuratedLesson[] = [...LESSON_CATALOG];
  private filterState: Required<CatalogFilterCriteria> = {
    query: '',
    format: 'all',
    hskBand: 'all',
    fullSubtitlesOnly: false
  };
  private isOpen = false;
  private filtersExpanded = false;
  private createError = '';
  private createMediaKind: 'video' | 'audio' | 'youtube' = 'video';
  private pendingAudioFile: File | null = null;
  private pendingVideoFile: File | null = null;
  private pendingAudioDurationSec: number | undefined = undefined;
  private pendingYouTubeUrl = '';
  private pendingTranscriptText = '';
  private youtubePreExamToken = 0;
  private youtubePreExamTimer: ReturnType<typeof setTimeout> | null = null;
  private lastYouTubePreExam: YouTubePreExamResult | null = null;
  private captionFetchStatus: YouTubeCaptionFetchStatus = { kind: 'idle' };
  private captionFetchAbort: AbortController | null = null;
  private lastCaptionFetchedVideoId = '';
  private lastStudyFitReport: StudyFitReport | null = null;
  private lastPedagogyGate: PedagogyGateResult | null = null;
  private promoteState: { videoId: string; status: 'idle' | 'submitting' | 'submitted' | 'error'; message?: string } = {
    videoId: '',
    status: 'idle'
  };
  private youtubeFinderView: YouTubeFinderViewController | null = null;
  private youtubeFinderPromise: Promise<YouTubeFinderViewController> | null = null;
  private podcastStudioView: PodcastStudioViewController | null = null;
  private podcastStudioPromise: Promise<PodcastStudioViewController> | null = null;
  private contentStudioView: ContentStudioViewController | null = null;
  private contentStudioPromise: Promise<ContentStudioViewController> | null = null;
  private indexedYouTubeIds = new Set<string>();
  private indexPrimeStarted = false;
  private onSelectLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void;

  constructor(onSelectLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void) {
    this.onSelectLesson = onSelectLesson;
    setCaptionFetchProvider(vercelCaptionFetchProvider);
    this.backdrop = document.getElementById('library-backdrop');
    this.modal = document.getElementById('library-modal');
    this.listEl = document.getElementById('library-list');
    this.filterHostEl = document.getElementById('catalog-filter-bar-host');
    this.footerHost = document.getElementById('library-offline-footer-host');
    focusLayoutController.registerOverlay('library', () => this.close());

    audioStageView.mount();
    youtubeStageView.mount();
    demoStartupView.mount({
      onOpenLibrary: () => this.open('curated'),
      onOpenImport: () => this.open('create'),
      onResumeLesson: (lesson, resumeAtSec) => {
        void this.launchLesson(lesson, resumeAtSec);
      }
    });

    // Phase 55: Non-blocking load of verified public/data/catalog.json (with offline fallback)
    void loadVerifiedCatalog({ baselineEntries: BASELINE_CATALOG_ENTRIES }).then((res) => {
      if (res.entries.length > 0) {
        this.catalogEntries = res.entries;
        this.curatedLessons = res.entries.map(catalogEntryToLesson);
        if (this.isOpen && this.activeView === 'curated') {
          this.renderView();
        }
      }
    });

    document.getElementById('btn-open-library')?.addEventListener('click', () => this.open());
    const openReadingStudioLazy = () => {
      if (this.isOpen) this.close();
      void import('./readingStudioView.ts').then(({ readingStudioView }) => {
        void readingStudioView.open();
      });
    };
    document.getElementById('btn-open-reading-studio')?.addEventListener('click', openReadingStudioLazy);
    document.getElementById('btn-open-reading-studio-mobile')?.addEventListener('click', openReadingStudioLazy);
    document.getElementById('btn-cinema-switch-film')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.openClassicFilmsShowcase();
    });
    document.getElementById('btn-close-library')?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', () => this.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) this.close();
    });

    this.modal?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const tabBtn = target.closest<HTMLElement>('[data-library-view]');
      if (tabBtn?.dataset.libraryView) {
        const nextView = tabBtn.dataset.libraryView as LibraryView;
        if (this.activeView === 'ai-studio' && nextView !== 'ai-studio') {
          this.contentStudioView?.stopPlayback();
        }
        this.activeView = nextView;
        this.createError = '';
        this.renderView();
        return;
      }

      const filterBtn = target.closest<HTMLElement>('[data-library-filter]');
      if (filterBtn?.dataset.libraryFilter) {
        this.filterState.format = filterBtn.dataset.libraryFilter as 'all' | CatalogMediaFormat;
        this.renderView();
        return;
      }

      const hskBtn = target.closest<HTMLElement>('[data-catalog-hsk]');
      if (hskBtn?.dataset.catalogHsk) {
        this.filterState.hskBand = hskBtn.dataset.catalogHsk as CatalogHskBand;
        this.renderView();
        return;
      }

      if (target.closest('#btn-toggle-catalog-filters')) {
        this.filtersExpanded = !this.filtersExpanded;
        soundEffects.play('tap', true);
        this.renderView();
        return;
      }

      if (target.closest('#btn-clear-catalog-search')) {
        this.filterState.query = '';
        this.renderView();
        const input = document.getElementById('catalog-search-input') as HTMLInputElement | null;
        input?.focus();
        return;
      }

      if (target.closest('#btn-reset-catalog-filters')) {
        this.filterState = {
          query: '',
          format: 'all',
          hskBand: 'all',
          fullSubtitlesOnly: false
        };
        this.renderView();
        return;
      }

      const mediaKindBtn = target.closest<HTMLElement>('[data-create-media-kind]');
      if (mediaKindBtn?.dataset.createMediaKind) {
        const rawKind = mediaKindBtn.dataset.createMediaKind;
        const nextKind: 'video' | 'audio' | 'youtube' =
          rawKind === 'audio' ? 'audio' : rawKind === 'youtube' ? 'youtube' : 'video';
        this.createMediaKind = nextKind;
        soundEffects.play('tap', true);
        this.syncCreateMediaToggleUi();
        return;
      }

      if (target.closest('#btn-clear-pending-audio')) {
        e.stopPropagation();
        this.pendingAudioFile = null;
        this.pendingVideoFile = null;
        this.pendingAudioDurationSec = undefined;
        this.syncAudioStatusUi();
        return;
      }

      // Phase 52: Offline Pack per-lesson actions (stopPropagation so card isn't launched)
      const saveOfflineBtn = target.closest<HTMLElement>('[data-offline-save]');
      if (saveOfflineBtn?.dataset.offlineSave) {
        e.stopPropagation();
        const lesson = this.findLessonById(saveOfflineBtn.dataset.offlineSave);
        if (lesson) {
          soundEffects.play('tap', true);
          void offlinePackStore.saveLessonOffline(lesson);
        }
        return;
      }

      const removeOfflineBtn = target.closest<HTMLElement>('[data-offline-remove]');
      if (removeOfflineBtn?.dataset.offlineRemove) {
        e.stopPropagation();
        soundEffects.play('tap', true);
        void offlinePackStore.removeLessonOffline(removeOfflineBtn.dataset.offlineRemove);
        return;
      }

      const clearOfflineBtn = target.closest<HTMLButtonElement>('#btn-clear-offline-cache');
      if (clearOfflineBtn) {
        e.stopPropagation();
        if (clearOfflineBtn.disabled || offlinePackStore.getOfflineStorageSummary().savedCount === 0) {
          return;
        }
        soundEffects.play('tap', true);
        void offlinePackStore.clearAllOfflinePacks();
        return;
      }

      const deleteBtn = target.closest<HTMLElement>('[data-delete-custom-id]');
      if (deleteBtn?.dataset.deleteCustomId) {
        e.stopPropagation();
        const deleteId = deleteBtn.dataset.deleteCustomId;
        customLessonStore.deleteLesson(deleteId);
        void offlinePackStore.removeLessonOffline(deleteId);
        this.renderView();
        return;
      }

      if (target.closest('#btn-insert-sample-script')) {
        const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
        const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
        const ytInput = document.getElementById('custom-lesson-youtube-url') as HTMLInputElement | null;
        if (this.createMediaKind === 'youtube') {
          if (titleEl && !titleEl.value.trim()) titleEl.value = 'Beijing Street Interview';
          if (ytInput && !ytInput.value.trim()) {
            ytInput.value = SAMPLE_YOUTUBE_URL;
            this.pendingYouTubeUrl = SAMPLE_YOUTUBE_URL;
            this.syncYouTubePreviewUi();
          }
          if (textEl) {
            textEl.value = SAMPLE_YOUTUBE_SRT;
            this.pendingTranscriptText = SAMPLE_YOUTUBE_SRT;
          }
        } else if (this.createMediaKind === 'audio') {
          if (titleEl && !titleEl.value.trim()) titleEl.value = 'Beijing Morning Podcast';
          if (textEl) {
            textEl.value = SAMPLE_LRC_SCRIPT;
            this.pendingTranscriptText = SAMPLE_LRC_SCRIPT;
          }
        } else {
          if (titleEl && !titleEl.value.trim()) titleEl.value = 'Asking for Subway Directions';
          if (textEl) {
            textEl.value = SAMPLE_PASTE_SCRIPT;
            this.pendingTranscriptText = SAMPLE_PASTE_SCRIPT;
          }
        }
        this.syncStudyFitUi();
        return;
      }

      if (target.closest('#btn-fetch-youtube-captions')) {
        const ytInput = document.getElementById('custom-lesson-youtube-url') as HTMLInputElement | null;
        const parsed = parseYouTubeUrl((ytInput?.value || this.pendingYouTubeUrl || '').trim());
        if (parsed) {
          soundEffects.play('tap', true);
          void this.fetchYouTubeCaptions(parsed.videoId, true);
        }
        return;
      }

      if (target.closest('#btn-suggest-youtube-index')) {
        void this.handleSuggestYouTubeIndex();
        return;
      }

      if (target.closest('#btn-create-custom-lesson')) {
        void this.handleCreateLesson();
        return;
      }

      if (target.closest('#btn-library-import-vocab')) {
        void import('./vocabImporterModal.ts').then(({ vocabImporterModal }) => {
          vocabImporterModal.open('hsk');
        });
        return;
      }

      if (target.closest('#btn-pick-audio-file')) {
        const audioInput = document.getElementById('custom-lesson-audio-input') as HTMLInputElement | null;
        audioInput?.click();
        return;
      }

      if (target.closest('#btn-pick-subtitle-file') || target.closest('#custom-lesson-dropzone')) {
        const fileInput = document.getElementById('custom-lesson-file-input') as HTMLInputElement | null;
        fileInput?.click();
        return;
      }

      const card = target.closest<HTMLElement>('[data-lesson-id]');
      if (card?.dataset.lessonId) {
        const lesson = this.findLessonById(card.dataset.lessonId);
        if (lesson) {
          void this.launchLesson(lesson);
        }
      }
    });

    this.modal?.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const target = e.target as HTMLElement;
      if (target.tagName === 'BUTTON' || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') {
        return;
      }
      const card = target.closest<HTMLElement>('[data-lesson-id]');
      if (card?.dataset.lessonId) {
        e.preventDefault();
        const lesson = this.findLessonById(card.dataset.lessonId);
        if (lesson) void this.launchLesson(lesson);
      }
    });

    // Live search & YouTube URL preview on input
    this.modal?.addEventListener('input', (e) => {
      const target = e.target as HTMLElement;
      const searchInput = target.closest<HTMLInputElement>('#catalog-search-input');
      if (searchInput) {
        this.filterState.query = searchInput.value;
        this.renderCuratedCardsOnly();
        return;
      }

      const ytInput = target.closest<HTMLInputElement>('#custom-lesson-youtube-url');
      if (ytInput) {
        this.pendingYouTubeUrl = ytInput.value;
        this.syncYouTubePreviewUi();
        return;
      }

      const transcriptInput = target.closest<HTMLTextAreaElement>('#custom-lesson-text');
      if (transcriptInput) {
        this.pendingTranscriptText = transcriptInput.value;
        this.syncStudyFitUi();
      }
    });

    // File pickers and Full Subtitles Only toggle
    this.modal?.addEventListener('change', (e) => {
      const target = e.target as HTMLElement;
      const fullSubsToggle = target.closest<HTMLInputElement>('#toggle-full-subtitles-only');
      if (fullSubsToggle) {
        this.filterState.fullSubtitlesOnly = Boolean(fullSubsToggle.checked);
        soundEffects.play(this.filterState.fullSubtitlesOnly ? 'toggleOn' : 'toggleOff', true);
        this.renderView();
        return;
      }

      const fileInput = target.closest<HTMLInputElement>('#custom-lesson-file-input');
      if (fileInput?.files?.length) {
        Array.from(fileInput.files).forEach((f) => this.ingestDroppedFile(f));
        fileInput.value = '';
        return;
      }

      const audioInput = target.closest<HTMLInputElement>('#custom-lesson-audio-input');
      const mediaFile = audioInput?.files?.[0];
      if (mediaFile) {
        if (isAudioFile(mediaFile)) {
          this.ingestAudioFile(mediaFile);
        } else if (isVideoFile(mediaFile)) {
          this.ingestVideoFile(mediaFile);
        } else if (this.createMediaKind === 'audio') {
          this.ingestAudioFile(mediaFile);
        } else {
          this.ingestVideoFile(mediaFile);
        }
        audioInput.value = '';
      }
    });

    this.modal?.addEventListener('dragover', (e) => {
      const zone = (e.target as HTMLElement).closest('#custom-lesson-dropzone');
      if (zone) {
        e.preventDefault();
        zone.classList.add('is-dragover');
      }
    });

    this.modal?.addEventListener('dragleave', (e) => {
      const zone = (e.target as HTMLElement).closest('#custom-lesson-dropzone');
      if (zone) {
        zone.classList.remove('is-dragover');
      }
    });

    this.modal?.addEventListener('drop', (e) => {
      const zone = (e.target as HTMLElement).closest('#custom-lesson-dropzone');
      if (!zone) return;
      e.preventDefault();
      zone.classList.remove('is-dragover');
      const files = e.dataTransfer?.files;
      if (files && files.length > 0) {
        Array.from(files).forEach((f) => this.ingestDroppedFile(f));
      }
    });

    wordStatusStore.subscribe(() => {
      if (!this.isOpen) return;
      if (this.activeView === 'youtube') {
        this.youtubeFinderView?.refreshIfVisible();
      } else if (this.activeView === 'audio') {
        this.podcastStudioView?.refreshIfVisible();
      } else {
        this.renderView();
      }
    });

    offlinePackStore.subscribe(() => {
      if (
        this.isOpen &&
        this.activeView !== 'youtube' &&
        this.activeView !== 'audio' &&
        this.activeView !== 'ai-studio'
      ) {
        this.renderView();
      }
    });

    cloudSyncEngine.subscribe(() => {
      if (this.isOpen && this.activeView === 'create' && this.createMediaKind === 'youtube') {
        this.syncPromoteSeamUi();
      }
    });

    this.renderView();
  }

  private findLessonById(id: string): CuratedLesson | undefined {
    if (this.lastLaunchedLesson && this.lastLaunchedLesson.id === id) {
      return this.lastLaunchedLesson;
    }
    const allLessons: CuratedLesson[] = [...this.curatedLessons, ...customLessonStore.getAll()];
    return allLessons.find((l) => l.id === id);
  }

  private async launchLesson(lesson: CuratedLesson, explicitResumeSec?: number) {
    const watchProg = progressStore.getLessonProgress(lesson.id);
    const resumeSec =
      typeof explicitResumeSec === 'number' && explicitResumeSec > 2
        ? explicitResumeSec
        : watchProg && watchProg.lastTimeSec > 4 && watchProg.percent < 96
          ? watchProg.lastTimeSec
          : undefined;

    demoStartupView.hide();
    this.activeLessonId = lesson.id;
    this.lastLaunchedLesson = lesson;
    this.renderView();
    this.close();

    // Hydrate cached SRT / cached media from Offline Pack Cache API before passing to RC-1 core
    let hydrated = await offlinePackStore.resolveLessonForPlayback(lesson);

    // Phase 55: Lazy-fetch and IndexedDB-cache .srt (linguaplay_srt_cache_v1) without touching frozen uiBindings.ts
    if (!hydrated.isBenchmark && !hydrated.inlineSrt && (hydrated.srtPath || hydrated.srtUrl)) {
      const resolved = await subtitleCacheStore.resolveSubtitle(hydrated);
      if (resolved.srtText) {
        hydrated = { ...hydrated, inlineSrt: resolved.srtText };
      }
    }

    this.lastLaunchedLesson = hydrated;
    audioStageView.setActiveLesson(hydrated);
    youtubeStageView.setActiveLesson(hydrated, resumeSec);
    this.onSelectLesson(hydrated, resumeSec);
  }

  private ingestDroppedFile(file: File) {
    if (isAudioFile(file)) {
      this.ingestAudioFile(file);
    } else if (isVideoFile(file)) {
      this.ingestVideoFile(file);
    } else if (isTranscriptFile(file) || !file.type || file.type.startsWith('text/')) {
      this.ingestSubtitleFile(file);
    }
  }

  private ingestVideoFile(file: File) {
    this.pendingVideoFile = file;
    this.pendingAudioFile = null;
    this.pendingAudioDurationSec = undefined;
    this.createMediaKind = 'video';

    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    if (titleEl && !titleEl.value.trim()) {
      titleEl.value = file.name.replace(/\.(mp4|webm|mov|m4v)$/i, '').replace(/[_-]+/g, ' ').trim();
    }

    this.syncCreateMediaToggleUi();
    this.syncAudioStatusUi();
    soundEffects.play('success', true);
  }

  private ingestAudioFile(file: File) {
    this.pendingAudioFile = file;
    this.pendingVideoFile = null;
    this.pendingAudioDurationSec = undefined;
    this.createMediaKind = 'audio';

    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    if (titleEl && !titleEl.value.trim()) {
      titleEl.value = file.name.replace(/\.(mp3|m4a|wav|ogg|aac|flac)$/i, '').replace(/[_-]+/g, ' ').trim();
    }

    // Probe audio duration non-blockingly
    try {
      const probeUrl = URL.createObjectURL(file);
      const probeAudio = document.createElement('audio');
      probeAudio.preload = 'metadata';
      probeAudio.src = probeUrl;
      probeAudio.onloadedmetadata = () => {
        if (Number.isFinite(probeAudio.duration) && probeAudio.duration > 0) {
          this.pendingAudioDurationSec = Math.round(probeAudio.duration);
        }
        URL.revokeObjectURL(probeUrl);
        this.syncAudioStatusUi();
        this.syncStudyFitUi();
      };
      probeAudio.onerror = () => {
        URL.revokeObjectURL(probeUrl);
      };
    } catch {
      // Ignore probe errors in headless/test environments
    }

    this.syncCreateMediaToggleUi();
    this.syncAudioStatusUi();
    soundEffects.play('success', true);
  }

  private syncCreateMediaToggleUi() {
    const copy = getCreateFormatCopy(this.createMediaKind);
    this.modal?.querySelectorAll<HTMLButtonElement>('[data-create-media-kind]').forEach((btn) => {
      const active = btn.dataset.createMediaKind === this.createMediaKind;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    if (titleEl) titleEl.placeholder = copy.titlePlaceholder;

    const dropzone = document.getElementById('custom-lesson-dropzone');
    if (dropzone) dropzone.setAttribute('aria-label', copy.dropzoneAria);

    const dropzoneText = document.getElementById('custom-lesson-dropzone-text');
    if (dropzoneText) dropzoneText.innerHTML = copy.dropzoneHtml;

    const fileInput = document.getElementById('custom-lesson-file-input') as HTMLInputElement | null;
    if (fileInput) fileInput.accept = copy.fileInputAccept;

    const mediaInput = document.getElementById('custom-lesson-audio-input') as HTMLInputElement | null;
    if (mediaInput) mediaInput.accept = copy.mediaInputAccept;

    const attachBtn = document.getElementById('btn-pick-audio-file');
    if (attachBtn) {
      attachBtn.textContent = copy.attachBtnLabel;
      attachBtn.classList.toggle('hidden', this.createMediaKind === 'youtube');
    }

    const clearBtn = document.getElementById('btn-clear-pending-audio');
    if (clearBtn) clearBtn.textContent = copy.removeBtnLabel;

    const ytSection = document.getElementById('custom-lesson-youtube-section');
    if (ytSection) {
      ytSection.classList.toggle('hidden', this.createMediaKind !== 'youtube');
    }

    const textLabel = document.getElementById('custom-lesson-text-label');
    if (textLabel) textLabel.innerHTML = copy.textareaLabelHtml;

    const textArea = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
    if (textArea) textArea.placeholder = copy.textareaPlaceholder;

    this.syncAudioStatusUi();
    this.syncYouTubePreviewUi();
    this.syncStudyFitUi();
  }

  private syncYouTubePreviewUi() {
    const previewEl = document.getElementById('custom-lesson-youtube-preview');
    if (!previewEl) return;

    if (this.youtubePreExamTimer) {
      clearTimeout(this.youtubePreExamTimer);
      this.youtubePreExamTimer = null;
    }

    const raw = this.pendingYouTubeUrl.trim();
    if (!raw) {
      this.cancelInFlightCaptionFetch();
      this.lastYouTubePreExam = null;
      this.lastCaptionFetchedVideoId = '';
      this.captionFetchStatus = { kind: 'idle' };
      previewEl.innerHTML = '';
      previewEl.classList.add('hidden');
      previewEl.classList.remove('is-error');
      this.syncYouTubeCaptionBarUi(false);
      return;
    }

    const parsed = parseYouTubeUrl(raw);
    if (!parsed) {
      this.cancelInFlightCaptionFetch();
      this.lastYouTubePreExam = null;
      this.lastCaptionFetchedVideoId = '';
      this.captionFetchStatus = { kind: 'idle' };
      previewEl.classList.remove('hidden');
      previewEl.classList.add('is-error');
      previewEl.innerHTML = renderYouTubePreExamPreview({ kind: 'invalid' });
      this.syncYouTubeCaptionBarUi(false);
      return;
    }

    if (this.lastCaptionFetchedVideoId && this.lastCaptionFetchedVideoId !== parsed.videoId) {
      this.cancelInFlightCaptionFetch();
      this.captionFetchStatus = { kind: 'idle' };
    }
    this.syncYouTubeCaptionBarUi(true);

    if (this.lastYouTubePreExam && this.lastYouTubePreExam.videoId === parsed.videoId) {
      previewEl.classList.remove('hidden');
      previewEl.classList.toggle('is-error', this.lastYouTubePreExam.embeddable === 'blocked');
      previewEl.innerHTML = renderYouTubePreExamPreview({
        kind: 'resolved',
        result: this.lastYouTubePreExam,
        startSeconds: parsed.startSeconds
      });
      return;
    }

    previewEl.classList.remove('hidden', 'is-error');
    previewEl.innerHTML = renderYouTubePreExamPreview({
      kind: 'checking',
      videoId: parsed.videoId,
      thumbnailUrl: parsed.thumbnailUrl,
      startSeconds: parsed.startSeconds
    });

    const requestToken = ++this.youtubePreExamToken;
    this.youtubePreExamTimer = setTimeout(() => {
      void checkYouTubeEmbeddability(parsed.videoId).then((result) => {
        if (requestToken !== this.youtubePreExamToken) return;
        this.lastYouTubePreExam = result;

        const currentPreviewEl = document.getElementById('custom-lesson-youtube-preview');
        if (currentPreviewEl) {
          currentPreviewEl.classList.remove('hidden');
          currentPreviewEl.classList.toggle('is-error', result.embeddable === 'blocked');
          currentPreviewEl.innerHTML = renderYouTubePreExamPreview({
            kind: 'resolved',
            result,
            startSeconds: parsed.startSeconds
          });
        }

        if (result.embeddable === 'ok' && result.title) {
          const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
          if (titleEl && !titleEl.value.trim()) {
            titleEl.value = result.title;
          }
        }
        this.syncPromoteSeamUi();
      });

      // Quietly prime verified index cache (lazy chunk) so Paste & Promote knows whether videoId is already indexed
      if (!this.indexPrimeStarted) {
        this.indexPrimeStarted = true;
        void import('../engine/youtubeIndexStore.ts').then(({ youtubeIndexStore }) =>
          youtubeIndexStore.loadIndex().then((res) => {
            this.indexedYouTubeIds = new Set(res.entries.map((e) => e.videoId));
            if (this.isOpen && this.activeView === 'create' && this.createMediaKind === 'youtube') {
              this.syncPromoteSeamUi();
            }
          })
        );
      }

      // Phase 58B: Auto-fetch Mandarin captions only when transcript box is empty and online
      const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
      const hasTranscript = Boolean((textEl ? textEl.value : this.pendingTranscriptText).trim());
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!hasTranscript && isOnline && this.lastCaptionFetchedVideoId !== parsed.videoId) {
        void this.fetchYouTubeCaptions(parsed.videoId, false);
      }
    }, 180);
  }

  private cancelInFlightCaptionFetch() {
    if (this.captionFetchAbort) {
      this.captionFetchAbort.abort();
      this.captionFetchAbort = null;
    }
  }

  private syncYouTubeCaptionBarUi(canFetch: boolean) {
    const barEl = document.getElementById('custom-lesson-youtube-captions-bar');
    if (!barEl) return;
    if (!canFetch || this.createMediaKind !== 'youtube') {
      barEl.innerHTML = '';
      barEl.classList.add('hidden');
      return;
    }
    barEl.innerHTML = renderYouTubeCaptionBar({
      canFetch: true,
      status: this.captionFetchStatus
    });
    barEl.classList.remove('hidden');
  }

  private async fetchYouTubeCaptions(videoId: string, isManual: boolean) {
    this.cancelInFlightCaptionFetch();
    this.lastCaptionFetchedVideoId = videoId;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    this.captionFetchAbort = controller;
    this.captionFetchStatus = { kind: 'loading' };
    this.syncYouTubeCaptionBarUi(true);

    const provider = getCaptionFetchProvider();
    const result = await provider.fetchCaptions(videoId, controller?.signal);

    // Ignore stale/aborted completions if user changed URL or cleared field
    if (controller && this.captionFetchAbort !== controller) return;
    if (controller?.signal.aborted) return;
    this.captionFetchAbort = null;

    const currentParsed = parseYouTubeUrl(this.pendingYouTubeUrl.trim());
    if (!currentParsed || currentParsed.videoId !== videoId) return;

    if (result && result.srtText.trim()) {
      const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
      const existingText = (textEl ? textEl.value : this.pendingTranscriptText).trim();
      if (isManual || !existingText) {
        this.pendingTranscriptText = result.srtText;
        if (textEl) {
          textEl.value = result.srtText;
        }
      }

      if (result.title) {
        const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
        if (titleEl && !titleEl.value.trim()) {
          titleEl.value = result.title;
        }
      }

      this.captionFetchStatus = {
        kind: 'loaded',
        source: result.source,
        hasEnglishTrack: result.hasEnglishTrack
      };
      this.syncYouTubeCaptionBarUi(true);
      this.syncStudyFitUi();
      if (isManual) soundEffects.play('success', true);
      return;
    }

    this.captionFetchStatus = { kind: 'unavailable' };
    this.syncYouTubeCaptionBarUi(true);
  }

  private syncStudyFitUi() {
    const hostEl = document.getElementById('study-fit-card-host');
    if (!hostEl) return;

    const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
    const raw = (textEl ? textEl.value : this.pendingTranscriptText).trim();
    if (!raw) {
      this.lastStudyFitReport = null;
      this.lastPedagogyGate = null;
      hostEl.innerHTML = '';
      hostEl.classList.add('hidden');
      this.syncPromoteSeamUi();
      return;
    }

    try {
      const { srt, lineCount } = buildSrtFromPastedInput(raw);
      if (!srt || lineCount === 0) {
        this.lastStudyFitReport = null;
        this.lastPedagogyGate = null;
        hostEl.innerHTML = '';
        hostEl.classList.add('hidden');
        this.syncPromoteSeamUi();
        return;
      }
      const cues = parseSRT(srt);
      if (cues.length === 0) {
        this.lastStudyFitReport = null;
        this.lastPedagogyGate = null;
        hostEl.innerHTML = '';
        hostEl.classList.add('hidden');
        this.syncPromoteSeamUi();
        return;
      }
      const report = analyzeStudyFit(cues, {
        durationSec: this.createMediaKind === 'audio' ? this.pendingAudioDurationSec : undefined
      });
      this.lastStudyFitReport = report;
      const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
      const inferredDur = cues.length > 0 ? Math.max(0, cues[cues.length - 1].end) : 0;
      this.lastPedagogyGate = evaluateYouTubePedagogyGate({
        title: titleEl?.value.trim() || this.lastYouTubePreExam?.title || 'Mandarin Study Video',
        channel: this.lastYouTubePreExam?.authorName || '',
        durationSec: inferredDur,
        cues,
        hanziPurity: report.hanziPurityPercent / 100
      });
      hostEl.innerHTML = renderStudyFitCard(report);
      hostEl.classList.remove('hidden');
    } catch {
      this.lastStudyFitReport = null;
      this.lastPedagogyGate = null;
      hostEl.innerHTML = '';
      hostEl.classList.add('hidden');
    }
    this.syncPromoteSeamUi();
  }

  private getEligiblePromoteCandidate(): {
    videoId: string;
    title: string;
    channel: string;
    hskBand: string;
    captionTrackType: 'manual_zh' | 'auto_zh';
    hanziPurity: number;
    speechPaceCpm: number;
  } | null {
    if (this.createMediaKind !== 'youtube') return null;
    const parsed = parseYouTubeUrl(this.pendingYouTubeUrl.trim());
    if (!parsed) return null;
    if (!this.lastYouTubePreExam || this.lastYouTubePreExam.videoId !== parsed.videoId) return null;
    if (this.lastYouTubePreExam.embeddable !== 'ok') return null;
    if (!this.lastStudyFitReport || this.lastStudyFitReport.verdict === 'Not Mandarin') return null;
    if (!this.lastPedagogyGate || !this.lastPedagogyGate.passed) return null;
    if (this.indexedYouTubeIds.has(parsed.videoId)) return null;

    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    const title = (titleEl?.value.trim() || this.lastYouTubePreExam.title || '').trim();
    const channel = (this.lastYouTubePreExam.authorName || 'YouTube Creator').trim();
    if (!title) return null;

    const captionTrackType: 'manual_zh' | 'auto_zh' =
      this.captionFetchStatus.kind === 'loaded' && this.captionFetchStatus.source === 'youtube-auto'
        ? 'auto_zh'
        : 'manual_zh';

    return {
      videoId: parsed.videoId,
      title,
      channel,
      hskBand: this.lastStudyFitReport.estimatedHskBand,
      captionTrackType,
      hanziPurity: Number((this.lastStudyFitReport.hanziPurityPercent / 100).toFixed(4)),
      speechPaceCpm: this.lastStudyFitReport.charsPerMin
    };
  }

  private syncPromoteSeamUi() {
    const hostEl = document.getElementById('youtube-promote-bar-host');
    const primaryBtn = document.getElementById('btn-create-custom-lesson');
    if (!hostEl) return;

    const candidate = this.getEligiblePromoteCandidate();
    if (primaryBtn) {
      primaryBtn.textContent = candidate ? 'Play & Save to My Library' : 'Create & Study';
    }

    if (!candidate) {
      hostEl.classList.add('hidden');
      hostEl.innerHTML = '';
      return;
    }

    const syncUser = cloudSyncEngine.getState().user;
    const isSignedIn = Boolean(syncUser?.uid);
    const sameState = this.promoteState.videoId === candidate.videoId ? this.promoteState : { videoId: candidate.videoId, status: 'idle' as const };
    const isSubmitted = sameState.status === 'submitted';
    const isSubmitting = sameState.status === 'submitting';

    const noteText = isSubmitted
      ? sameState.message || 'Submitted for verification. Thank you for growing the Mandarin index.'
      : sameState.status === 'error' && sameState.message
        ? sameState.message
        : isSignedIn
          ? 'Passed PG-13 & Mandarin quality checks. Share metadata so others can discover it.'
          : 'Sign in to suggest for the shared index';

    const btnLabel = isSubmitted
      ? 'Suggested ✓'
      : isSubmitting
        ? 'Suggesting...'
        : 'Suggest for Verified Index';

    hostEl.className = 'youtube-promote-bar';
    hostEl.innerHTML = `
      <div class="youtube-promote-copy">
        <span class="youtube-promote-title">New Verified Mandarin Video</span>
        <span class="youtube-promote-note">${escapeHtml(noteText)}</span>
      </div>
      <button
        id="btn-suggest-youtube-index"
        type="button"
        class="youtube-promote-btn ${isSubmitted ? 'is-submitted' : ''}"
        ${!isSignedIn || isSubmitting || isSubmitted ? 'disabled' : ''}
      >${btnLabel}</button>
    `;
  }

  private async handleSuggestYouTubeIndex() {
    const candidate = this.getEligiblePromoteCandidate();
    if (!candidate) return;

    this.promoteState = { videoId: candidate.videoId, status: 'submitting' };
    this.syncPromoteSeamUi();

    const { submitYouTubeIndexCandidate } = await import('../engine/youtubeCandidateSubmit.ts');
    const res = await submitYouTubeIndexCandidate(candidate);
    if (res.ok) {
      this.promoteState = {
        videoId: candidate.videoId,
        status: 'submitted',
        message: res.message
      };
      soundEffects.play('success', true);
    } else {
      const errMsg = (res as { ok: false; error: string }).error;
      this.promoteState = { videoId: candidate.videoId, status: 'error', message: errMsg };
      soundEffects.play('error', true);
    }
    this.syncPromoteSeamUi();
  }

  private syncAudioStatusUi() {
    const statusEl = document.getElementById('custom-lesson-audio-status');
    const clearBtn = document.getElementById('btn-clear-pending-audio');
    if (!statusEl) return;

    if (this.pendingAudioFile) {
      const durLabel =
        this.pendingAudioDurationSec && this.pendingAudioDurationSec > 0
          ? ` · ${formatClockTime(this.pendingAudioDurationSec)}`
          : '';
      statusEl.textContent = `Audio ready: "${this.pendingAudioFile.name}"${durLabel}`;
      statusEl.classList.remove('hidden');
      clearBtn?.classList.remove('hidden');
    } else if (this.pendingVideoFile) {
      statusEl.textContent = `Video ready: "${this.pendingVideoFile.name}"`;
      statusEl.classList.remove('hidden');
      clearBtn?.classList.remove('hidden');
    } else {
      statusEl.textContent = '';
      statusEl.classList.add('hidden');
      clearBtn?.classList.add('hidden');
    }
  }

  private ingestSubtitleFile(file: File) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '').trim();
      if (!content) return;
      const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
      const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
      const statusEl = document.getElementById('custom-lesson-file-status');

      let suggestedTitle = file.name.replace(/\.(lrc|srt|vtt|txt)$/i, '').replace(/[_-]+/g, ' ').trim();
      let cueSummary = '';
      if (isLrcText(content)) {
        const parsed = parseLrcToCues(content);
        if (parsed.metadata.title) suggestedTitle = parsed.metadata.title;
        cueSummary = `${parsed.cues.length} synced LRC lines ready`;
      } else {
        const zhLineCount = content.split(/\r?\n/).filter((l) => HANZI_RE.test(l)).length;
        cueSummary = `${zhLineCount} Chinese lines ready`;
      }

      if (titleEl && !titleEl.value.trim()) {
        titleEl.value = suggestedTitle;
      }
      if (textEl) {
        textEl.value = content;
      }
      this.pendingTranscriptText = content;
      if (statusEl) {
        statusEl.textContent = `Loaded "${file.name}" · ${cueSummary}`;
        statusEl.classList.remove('hidden');
      }
      this.syncStudyFitUi();
      soundEffects.play('success', true);
    };
    reader.readAsText(file);
  }

  private async handleCreateLesson() {
    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    const levelEl = document.getElementById('custom-lesson-level') as HTMLSelectElement | null;
    const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
    const ytInput = document.getElementById('custom-lesson-youtube-url') as HTMLInputElement | null;

    const rawInput = textEl?.value || '';
    const isYouTube = this.createMediaKind === 'youtube';
    const isAudio = !isYouTube && (this.createMediaKind === 'audio' || this.pendingAudioFile !== null);
    const attachedFile = isYouTube ? null : isAudio ? this.pendingAudioFile : this.pendingVideoFile;
    let mediaUrl: string | undefined;
    let youtubeVideoId: string | undefined;
    let youtubeStartSec: number | undefined;

    if (isYouTube) {
      const rawYt = (ytInput?.value || this.pendingYouTubeUrl || '').trim();
      const parsed = parseYouTubeUrl(rawYt);
      if (!parsed) {
        soundEffects.play('error', true);
        this.createError = 'Paste a valid YouTube link or 11-character video ID.';
        const errEl = document.getElementById('custom-lesson-error');
        if (errEl) {
          errEl.textContent = this.createError;
          errEl.classList.remove('hidden');
        }
        return;
      }
      youtubeVideoId = parsed.videoId;
      youtubeStartSec = parsed.startSeconds;
    } else if (attachedFile && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      mediaUrl = URL.createObjectURL(attachedFile);
    }

    try {
      const created = customLessonStore.createLesson({
        title: titleEl?.value || '',
        level: levelEl?.value || 'HSK 2–3',
        category: isYouTube ? 'YouTube' : isAudio ? 'Audio Podcast' : 'Custom Script',
        rawInput,
        mediaKind: isYouTube ? 'youtube' : isAudio ? 'audio' : 'video',
        audioFileName: isAudio ? this.pendingAudioFile?.name : undefined,
        durationSec: isAudio ? this.pendingAudioDurationSec : undefined,
        mediaUrl,
        youtubeVideoId,
        youtubeStartSec
      });
      const launchCreated: CuratedLesson =
        isYouTube &&
        this.captionFetchStatus.kind === 'loaded' &&
        this.captionFetchStatus.source === 'youtube-auto'
          ? { ...created, youtubeCaptionType: 'auto_zh' }
          : created;

      if (attachedFile) {
        await offlinePackStore.cacheLocalMediaBlob(
          created.id,
          attachedFile,
          created.title,
          created.inlineSrt
        );
      }

      this.cancelInFlightCaptionFetch();
      this.pendingAudioFile = null;
      this.pendingVideoFile = null;
      this.pendingAudioDurationSec = undefined;
      this.pendingYouTubeUrl = '';
      this.pendingTranscriptText = '';
      this.lastYouTubePreExam = null;
      this.lastCaptionFetchedVideoId = '';
      this.lastStudyFitReport = null;
      this.lastPedagogyGate = null;
      this.captionFetchStatus = { kind: 'idle' };
      this.createMediaKind = 'video';
      this.createError = '';
      this.activeLessonId = created.id;
      this.lastLaunchedLesson = launchCreated;
      this.activeView = 'custom';
      this.renderView();
      soundEffects.play('success', true);
      this.close();
      audioStageView.setActiveLesson(launchCreated);
      youtubeStageView.setActiveLesson(launchCreated, launchCreated.youtubeStartSec);
      this.onSelectLesson(launchCreated, launchCreated.youtubeStartSec);
    } catch (err) {
      soundEffects.play('error', true);
      this.createError = err instanceof Error ? err.message : 'Unable to create lesson.';
      const errEl = document.getElementById('custom-lesson-error');
      if (errEl) {
        errEl.textContent = this.createError;
        errEl.classList.remove('hidden');
      }
    }
  }

  setActiveLesson(lessonId: string) {
    this.activeLessonId = lessonId;
    const lesson = this.findLessonById(lessonId) || null;
    audioStageView.setActiveLesson(lesson);
    youtubeStageView.setActiveLesson(lesson);
    if (this.isOpen) {
      this.renderView();
    }
  }

  open(initialView?: LibraryView) {
    focusLayoutController.notifyOverlayOpened('library');
    if (!this.isOpen) soundEffects.play('sheetOpen', true);
    this.isOpen = true;
    if (initialView) this.activeView = initialView;
    this.renderView();
    this.backdrop?.classList.add('is-open');
    this.modal?.classList.add('is-open');
    this.modal?.setAttribute('aria-hidden', 'false');
  }

  openClassicFilmsShowcase() {
    this.filterState = {
      query: '',
      format: 'all',
      hskBand: 'all',
      fullSubtitlesOnly: false
    };
    this.filtersExpanded = false;
    this.open('curated');
    if (this.modal) {
      this.modal.scrollTop = 0;
    }
  }

  close() {
    this.contentStudioView?.stopPlayback();
    if (this.isOpen) soundEffects.play('sheetClose', true);
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
  }

  private getFilteredCuratedLessons(): CuratedLesson[] {
    const matchedEntries = filterCatalog(this.catalogEntries, this.filterState);
    const byId = new Map<string, CuratedLesson>(this.curatedLessons.map((l) => [l.id, l]));
    return matchedEntries.map((entry) => byId.get(entry.id) || catalogEntryToLesson(entry));
  }

  private renderCoverArtwork(lesson: CuratedLesson, isFeatured: boolean): string {
    const watch = progressStore.getLessonProgress(lesson.id);
    const hasProgress = watch !== null && watch.percent > 0;
    const isActive = lesson.id === this.activeLessonId;
    const offlineEntry = offlinePackStore.getOfflinePackStatus(lesson.id);

    const progressStrip = hasProgress
      ? `<div class="lesson-art-progress" aria-label="${watch!.percent}% watched"><div class="lesson-art-progress-fill" style="width:${watch!.percent}%"></div></div>`
      : '';

    const coverContent = lesson.coverImage
      ? `
        <img
          src="${escapeHtml(lesson.coverImage)}"
          alt="${escapeHtml(lesson.title)}"
          class="lesson-art-img"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          onerror="this.style.display='none'"
        />
        <div class="lesson-art-scrim" aria-hidden="true"></div>
      `
      : renderBenchmarkCoverSvg();

    const knownPct = computeLessonKnownPercent(lesson);
    const coverageBit = lesson.isStarterSubtitles ? 'Opening Scene' : 'Full Subs';
    const metaBits = [
      lesson.durationLabel ? escapeHtml(lesson.durationLabel) : null,
      escapeHtml(lesson.level),
      coverageBit,
      knownPct !== null ? `${knownPct}% known` : null
    ].filter(Boolean);

    const statusLine = isActive
      ? `<span class="lesson-status-text is-playing">Now Playing${hasProgress && watch!.lastTimeSec > 4 ? ` · ${formatClockTime(watch!.lastTimeSec)}` : ''}</span>`
      : hasProgress && watch!.lastTimeSec > 4 && watch!.percent < 96
        ? `<span class="lesson-status-text is-resume">Resume at ${formatClockTime(watch!.lastTimeSec)}</span>`
        : '';

    if (isFeatured) {
      return `
        <div
          class="lesson-hero-card ${isActive ? 'is-active' : ''}"
          data-lesson-id="${escapeHtml(lesson.id)}"
          role="button"
          tabindex="0"
        >
          <div class="lesson-hero-media">
            ${coverContent}
            <div class="lesson-hero-overlay">
              <div class="lesson-hero-kicker">
                <span>Featured Classic Film</span>
                <span aria-hidden="true">·</span>
                <span>${escapeHtml(lesson.level)}</span>
                <span aria-hidden="true">·</span>
                <span class="tabular-nums">${escapeHtml(lesson.durationLabel || '73 min')}</span>
                <span aria-hidden="true">·</span>
                <span class="tabular-nums">${lesson.lineCount.toLocaleString()} lines</span>
              </div>
              <div class="lesson-hero-title">${escapeHtml(lesson.title)}</div>
              <p class="lesson-hero-subtitle">${escapeHtml(lesson.subtitle)}</p>
              <div class="lesson-hero-footer">
                <span class="lesson-hero-cta">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                    <polygon points="6 4 20 12 6 20 6 4" />
                  </svg>
                  <span>${hasProgress && watch!.lastTimeSec > 4 && watch!.percent < 96 ? `Continue ${formatClockTime(watch!.lastTimeSec)}` : isActive ? 'Continue Studying' : 'Watch & Study'}</span>
                </span>
                ${renderOfflinePackToggle(lesson.id, offlineEntry, true)}
                ${hasProgress ? `<span class="text-xs font-mono tabular-nums text-white/80 ml-auto">${watch!.percent}%</span>` : ''}
              </div>
            </div>
            ${progressStrip}
          </div>
        </div>
      `;
    }

    return `
      <div
        class="lesson-art-card ${isActive ? 'is-active' : ''}"
        data-lesson-id="${escapeHtml(lesson.id)}"
        role="button"
        tabindex="0"
      >
        <div class="lesson-art-media">
          ${coverContent}
          <div class="lesson-art-corner tabular-nums">${escapeHtml(lesson.durationLabel || `${lesson.lineCount} lines`)}</div>
          ${progressStrip}
        </div>
        <div class="lesson-art-body">
          <div class="lesson-art-title">${escapeHtml(lesson.title)}</div>
          <p class="lesson-art-subtitle">${escapeHtml(lesson.subtitle)}</p>
          <div class="lesson-art-meta">
            <span>${metaBits.join(' · ')}</span>
          </div>
          ${statusLine}
          ${renderOfflinePackToggle(lesson.id, offlineEntry, true)}
        </div>
      </div>
    `;
  }

  private renderView() {
    const customLessons = customLessonStore.getAll();

    document.querySelectorAll<HTMLButtonElement>('[data-library-view]').forEach((btn) => {
      const active = btn.dataset.libraryView === this.activeView;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      if (btn.dataset.libraryView === 'custom') {
        btn.textContent = `My Lessons (${customLessons.length})`;
      }
    });

    const filterBar = document.getElementById('library-curated-filters');
    if (filterBar) {
      filterBar.classList.toggle('hidden', this.activeView !== 'curated');
    }
    const importSlot = document.getElementById('library-curated-import-slot');
    if (importSlot) {
      importSlot.classList.toggle('hidden', this.activeView !== 'curated');
    }
    if (this.activeView === 'curated' && this.filterHostEl) {
      const filtered = this.getFilteredCuratedLessons();
      this.filterHostEl.innerHTML = renderCatalogFilterBar({
        state: this.filterState,
        formatCounts: computeFormatCounts(this.catalogEntries),
        resultCount: filtered.length,
        totalCount: this.catalogEntries.length,
        filtersExpanded: this.filtersExpanded
      });
    }

    if (this.footerHost) {
      const summary = offlinePackStore.getOfflineStorageSummary();
      this.footerHost.innerHTML =
        this.activeView === 'create' ||
        this.activeView === 'youtube' ||
        this.activeView === 'audio' ||
        this.activeView === 'ai-studio'
          ? ''
          : renderOfflineStorageFooter(summary);
    }

    if (!this.listEl) return;

    if (this.activeView === 'ai-studio') {
      const targetListEl = this.listEl;
      if (this.contentStudioView) {
        this.contentStudioView.mountAndRender(targetListEl);
      } else {
        targetListEl.className = 'cs-shell';
        targetListEl.innerHTML = `
          <div class="cs-builder-card">
            <p class="text-sm font-medium text-[var(--text-primary)] m-0">Loading Parametric AI Content Studio...</p>
          </div>
        `;
        if (!this.contentStudioPromise) {
          this.contentStudioPromise = import('./contentStudioView.ts')
            .then(({ ContentStudioViewController: StudioView }) => {
              const instance = new StudioView({
                onLaunchLesson: async (lesson, resumeAtSec) => {
                  await this.launchLesson(lesson, resumeAtSec);
                },
                onOpenInReadingStudio: async (docId) => {
                  this.close();
                  const { readingStudioView } = await import('./readingStudioView.ts');
                  await readingStudioView.open({ docId });
                }
              });
              this.contentStudioView = instance;
              return instance;
            })
            .catch((err) => {
              this.contentStudioPromise = null;
              throw err;
            });
        }
        void this.contentStudioPromise
          .then((studio) => {
            if (this.isOpen && this.activeView === 'ai-studio' && this.listEl === targetListEl) {
              studio.mountAndRender(targetListEl);
            }
          })
          .catch(() => {
            if (this.isOpen && this.activeView === 'ai-studio' && this.listEl === targetListEl) {
              targetListEl.innerHTML = `
                <div class="cs-builder-card">
                  <p class="text-sm text-[var(--text-secondary)] m-0">Unable to load AI Content Studio right now. Try switching tabs again.</p>
                </div>
              `;
            }
          });
      }
      return;
    }

    if (this.activeView === 'audio') {
      const targetListEl = this.listEl;
      if (this.podcastStudioView) {
        this.podcastStudioView.mountAndRender(targetListEl);
      } else {
        targetListEl.className = 'audio-studio-shell';
        targetListEl.innerHTML = `
          <div class="audio-studio-empty">
            Loading Podcasts &amp; Music Studio...
          </div>
        `;
        if (!this.podcastStudioPromise) {
          this.podcastStudioPromise = import('./podcastStudioView.ts')
            .then(({ PodcastStudioViewController: AudioStudioView }) => {
              const instance = new AudioStudioView({
                onLaunchLesson: async (lesson, resumeAtSec) => {
                  await this.launchLesson(lesson, resumeAtSec);
                }
              });
              this.podcastStudioView = instance;
              return instance;
            })
            .catch((err) => {
              this.podcastStudioPromise = null;
              throw err;
            });
        }
        void this.podcastStudioPromise
          .then((studio) => {
            if (this.isOpen && this.activeView === 'audio' && this.listEl === targetListEl) {
              studio.mountAndRender(targetListEl);
            }
          })
          .catch(() => {
            if (this.isOpen && this.activeView === 'audio' && this.listEl === targetListEl) {
              targetListEl.innerHTML = `
                <div class="audio-studio-empty">
                  Unable to load Podcasts &amp; Music Studio right now. Try switching tabs again.
                </div>
              `;
            }
          });
      }
      return;
    }

    if (this.activeView === 'youtube') {
      const targetListEl = this.listEl;
      if (this.youtubeFinderView) {
        this.youtubeFinderView.mountAndRender(targetListEl);
      } else {
        targetListEl.className = 'yt-finder-shell';
        targetListEl.innerHTML = `
          <div class="yt-finder-empty">
            <p class="text-sm font-medium text-[var(--text-primary)] m-0">Loading verified Mandarin YouTube Finder...</p>
          </div>
        `;
        if (!this.youtubeFinderPromise) {
          this.youtubeFinderPromise = import('./youtubeFinderView.ts').then(
            ({ YouTubeFinderViewController: FinderView }) => {
              const instance = new FinderView({
                onLaunchYouTubeLesson: async (lesson) => {
                  await this.launchLesson(lesson);
                },
                onFallbackToCreate: (videoId, title) => {
                  this.activeView = 'create';
                  this.createMediaKind = 'youtube';
                  this.pendingYouTubeUrl = `https://www.youtube.com/watch?v=${videoId}`;
                  this.pendingTranscriptText = '';
                  this.renderView();
                  const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
                  if (titleEl && title) titleEl.value = title;
                },
                resolveCuratedYouTubeLesson: (videoId) =>
                  this.curatedLessons.find((l) => l.youtubeVideoId === videoId)
              });
              this.youtubeFinderView = instance;
              return instance;
            }
          );
        }
        void this.youtubeFinderPromise.then((finder) => {
          if (this.isOpen && this.activeView === 'youtube' && this.listEl === targetListEl) {
            finder.mountAndRender(targetListEl);
          }
        });
      }
      return;
    }

    if (this.activeView === 'create') {
      const copy = getCreateFormatCopy(this.createMediaKind);
      const hasPendingMedia = Boolean(this.pendingAudioFile || this.pendingVideoFile);
      const pendingLabel = this.pendingAudioFile
        ? `Audio ready: "${escapeHtml(this.pendingAudioFile.name)}"`
        : this.pendingVideoFile
          ? `Video ready: "${escapeHtml(this.pendingVideoFile.name)}"`
          : '';
      this.listEl.className = 'flex flex-col gap-3';
      this.listEl.innerHTML = `
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <span class="text-xs font-medium text-[var(--text-muted)]">Lesson Format</span>
          <div class="segmented-control lesson-format-segmented grid grid-cols-3" role="group" aria-label="Lesson media format">
            <button type="button" class="segmented-btn py-1.5 px-2.5 text-xs ${this.createMediaKind === 'video' ? 'is-active' : ''}" data-create-media-kind="video" aria-pressed="${this.createMediaKind === 'video'}">Video / Script</button>
            <button type="button" class="segmented-btn py-1.5 px-2.5 text-xs ${this.createMediaKind === 'audio' ? 'is-active' : ''}" data-create-media-kind="audio" aria-pressed="${this.createMediaKind === 'audio'}">Audio Podcast</button>
            <button type="button" class="segmented-btn py-1.5 px-2.5 text-xs ${this.createMediaKind === 'youtube' ? 'is-active' : ''}" data-create-media-kind="youtube" aria-pressed="${this.createMediaKind === 'youtube'}">YouTube</button>
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div class="sm:col-span-2 flex flex-col gap-1">
            <label for="custom-lesson-title" class="text-xs font-medium text-[var(--text-muted)]">Lesson Title</label>
            <input
              id="custom-lesson-title"
              type="text"
              class="transcript-search-input px-3"
              placeholder="${escapeHtml(copy.titlePlaceholder)}"
            />
          </div>
          <div class="flex flex-col gap-1">
            <label for="custom-lesson-level" class="text-xs font-medium text-[var(--text-muted)]">Target Level</label>
            <select id="custom-lesson-level" class="transcript-search-input px-3">
              <option value="HSK 1">HSK 1</option>
              <option value="HSK 2">HSK 2</option>
              <option value="HSK 2–3" selected>HSK 2–3</option>
              <option value="HSK 3–4">HSK 3–4</option>
              <option value="HSK 5–6">HSK 5–6</option>
              <option value="Native">Native</option>
            </select>
          </div>
        </div>

        <div id="custom-lesson-youtube-section" class="flex flex-col gap-1.5 ${this.createMediaKind === 'youtube' ? '' : 'hidden'}">
          <label for="custom-lesson-youtube-url" class="text-xs font-medium text-[var(--text-muted)]">YouTube URL or Video ID</label>
          <input
            id="custom-lesson-youtube-url"
            type="url"
            class="transcript-search-input px-3"
            placeholder="https://www.youtube.com/watch?v=... or youtu.be/..."
            value="${escapeHtml(this.pendingYouTubeUrl)}"
            autocomplete="off"
          />
          <div id="custom-lesson-youtube-preview" class="youtube-url-preview hidden"></div>
          <div id="custom-lesson-youtube-captions-bar" class="youtube-caption-bar hidden"></div>
        </div>

        <div
          id="custom-lesson-dropzone"
          class="lesson-dropzone"
          role="button"
          tabindex="0"
          aria-label="${escapeHtml(copy.dropzoneAria)}"
        >
          <input id="custom-lesson-file-input" type="file" accept="${escapeHtml(copy.fileInputAccept)}" multiple class="hidden" />
          <input id="custom-lesson-audio-input" type="file" accept="${escapeHtml(copy.mediaInputAccept)}" class="hidden" />
          <div id="custom-lesson-dropzone-text" class="text-xs font-medium text-[var(--text-primary)]">
            ${copy.dropzoneHtml}
          </div>
          <div class="flex items-center justify-center gap-2 mt-2">
            <button id="btn-pick-audio-file" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px] ${this.createMediaKind === 'youtube' ? 'hidden' : ''}">
              ${escapeHtml(copy.attachBtnLabel)}
            </button>
            <button id="btn-clear-pending-audio" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[32px] ${hasPendingMedia ? '' : 'hidden'}">
              ${escapeHtml(copy.removeBtnLabel)}
            </button>
          </div>
          <div id="custom-lesson-audio-status" class="${hasPendingMedia ? '' : 'hidden'} text-xs text-[var(--accent-primary)] font-medium mt-1.5">
            ${pendingLabel}
          </div>
          <div id="custom-lesson-file-status" class="hidden text-xs text-[var(--status-success)] font-medium mt-1"></div>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label id="custom-lesson-text-label" for="custom-lesson-text" class="text-xs font-medium text-[var(--text-muted)]">
              ${copy.textareaLabelHtml}
            </label>
            <button id="btn-insert-sample-script" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[30px]">
              Insert Sample
            </button>
          </div>
          <textarea
            id="custom-lesson-text"
            rows="6"
            class="custom-lesson-textarea"
            placeholder="${escapeHtml(copy.textareaPlaceholder)}"
          >${escapeHtml(this.pendingTranscriptText)}</textarea>
        </div>

        <div id="study-fit-card-host" class="hidden"></div>
        <div id="youtube-promote-bar-host" class="hidden"></div>

        <div id="custom-lesson-error" class="${this.createError ? '' : 'hidden'} text-xs text-[var(--status-danger)]">
          ${escapeHtml(this.createError)}
        </div>

        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-xs text-[var(--text-muted)]">Auto-timed, segmented, and saved locally for study.</span>
          <button id="btn-create-custom-lesson" type="button" class="studio-btn studio-btn-primary min-h-[42px] px-4 shrink-0">
            Create &amp; Study
          </button>
        </div>
      `;
      this.syncYouTubePreviewUi();
      this.syncStudyFitUi();
      return;
    }

    if (this.activeView === 'custom') {
      if (customLessons.length === 0) {
        this.listEl.className = 'flex flex-col items-center justify-center text-center py-8 px-4 gap-3';
        this.listEl.innerHTML = `
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">No custom lessons yet</p>
          <p class="text-xs text-[var(--text-muted)] m-0 max-w-[38ch] leading-relaxed">
            Pair a YouTube video with subtitles, import a Mandarin MP3 podcast + LRC, or paste any dialogue or SRT/VTT.
          </p>
          <button type="button" class="studio-btn studio-btn-primary text-xs min-h-[40px]" data-library-view="create">
            + Create First Lesson
          </button>
        `;
        return;
      }

      this.listEl.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3';
      this.listEl.innerHTML = customLessons
        .map((lesson) => {
          const isActive = lesson.id === this.activeLessonId;
          const isAudio = lesson.mediaKind === 'audio';
          const isYouTube = lesson.mediaKind === 'youtube';
          const offlineEntry = offlinePackStore.getOfflinePackStatus(lesson.id);
          return `
            <div class="library-lesson-card ${isActive ? 'is-active' : ''}" data-lesson-id="${escapeHtml(lesson.id)}" role="button" tabindex="0">
              <div class="flex items-center justify-between gap-2 w-full">
                <span class="font-[var(--font-display)] text-sm font-semibold text-[var(--text-primary)] text-left truncate">${escapeHtml(lesson.title)}</span>
                <span class="flex items-center gap-1.5 shrink-0">
                  ${isYouTube ? '<span class="youtube-lesson-badge" data-youtube-badge="true">YouTube</span>' : ''}
                  ${isAudio ? '<span class="audio-lesson-badge" data-audio-badge="true">Audio</span>' : ''}
                  <span class="text-xs font-mono text-[var(--accent-primary)]">${escapeHtml(lesson.level)}</span>
                </span>
              </div>
              <div class="flex items-center justify-between gap-2 w-full mt-2">
                <div class="metadata-line mt-0 text-xs">
                  <span class="tabular-nums">${lesson.lineCount} lines</span>
                  ${isYouTube && lesson.youtubeVideoId ? `<span aria-hidden="true">·</span><span class="font-mono text-[11px] truncate max-w-[110px]">${escapeHtml(lesson.youtubeVideoId)}</span>` : ''}
                  ${lesson.audioFileName ? `<span aria-hidden="true">·</span><span class="truncate max-w-[130px]">${escapeHtml(lesson.audioFileName)}</span>` : ''}
                  ${isActive ? '<span aria-hidden="true">·</span><span class="text-[var(--accent-primary)] font-medium">Now Playing</span>' : ''}
                </div>
                <button
                  type="button"
                  class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[30px]"
                  data-delete-custom-id="${escapeHtml(lesson.id)}"
                  aria-label="Delete ${escapeHtml(lesson.title)}"
                >
                  Delete
                </button>
              </div>
              ${renderOfflinePackToggle(lesson.id, offlineEntry, true)}
            </div>
          `;
        })
        .join('');
      return;
    }

    // Curated Visual Artwork Catalog
    this.renderCuratedCardsOnly();
  }

  private renderCinemaPosterCard(lesson: CuratedLesson): string {
    const watch = progressStore.getLessonProgress(lesson.id);
    const hasProgress = watch !== null && watch.percent > 0;
    const isActive = lesson.id === this.activeLessonId;
    const offlineEntry = offlinePackStore.getOfflinePackStatus(lesson.id);

    const progressStrip = hasProgress
      ? `<div class="lesson-art-progress" aria-label="${watch!.percent}% watched"><div class="lesson-art-progress-fill" style="width:${watch!.percent}%"></div></div>`
      : '';

    const coverContent = lesson.coverImage
      ? `
        <img
          src="${escapeHtml(lesson.coverImage)}"
          alt="${escapeHtml(lesson.title)}"
          class="lesson-art-img"
          loading="lazy"
          decoding="async"
          referrerpolicy="no-referrer"
          onerror="this.style.display='none'"
        />
        <div class="cinema-poster-scrim" aria-hidden="true"></div>
      `
      : renderBenchmarkCoverSvg();

    const metaBits = [
      lesson.durationLabel ? escapeHtml(lesson.durationLabel) : null,
      escapeHtml(lesson.level),
      `${lesson.lineCount.toLocaleString()} lines`
    ].filter(Boolean);

    const actionOverlay = isActive
      ? `<span class="cinema-poster-cue is-playing">Playing</span>`
      : `<span class="cinema-poster-cue is-watch"><svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4" /></svg><span>Watch</span></span>`;

    const resumeMeta =
      !isActive && hasProgress && watch!.lastTimeSec > 4 && watch!.percent < 96
        ? `<span class="cinema-poster-resume tabular-nums">Resume ${formatClockTime(watch!.lastTimeSec)}</span>`
        : '';

    return `
      <div
        class="cinema-poster-card ${isActive ? 'is-active' : ''}"
        data-lesson-id="${escapeHtml(lesson.id)}"
        role="button"
        tabindex="0"
      >
        <div class="cinema-poster-media">
          ${coverContent}
          ${actionOverlay}
          ${progressStrip}
        </div>
        <div class="cinema-poster-body">
          <div class="cinema-poster-title">${escapeHtml(lesson.title)}</div>
          <div class="cinema-poster-meta tabular-nums">${metaBits.join(' · ')}</div>
          ${resumeMeta}
          <div class="cinema-poster-footer">
            ${renderOfflinePackToggle(lesson.id, offlineEntry, true)}
          </div>
        </div>
      </div>
    `;
  }

  private renderCuratedCardsOnly() {
    if (!this.listEl) return;
    const filtered = this.getFilteredCuratedLessons();

    const summaryEl = this.filterHostEl?.querySelector<HTMLElement>('.catalog-filter-summary');
    const hasQuery = Boolean(this.filterState.query.trim());
    const hasActiveFilter =
      hasQuery ||
      this.filterState.format !== 'all' ||
      this.filterState.hskBand !== 'all' ||
      this.filterState.fullSubtitlesOnly;

    if (summaryEl) {
      summaryEl.textContent = hasActiveFilter
        ? `${filtered.length} of ${this.catalogEntries.length}`
        : '';
    }

    const existingClear = this.filterHostEl?.querySelector('#btn-clear-catalog-search');
    if (hasQuery && !existingClear) {
      const wrap = this.filterHostEl?.querySelector('.catalog-search-wrap');
      if (wrap) {
        const btn = document.createElement('button');
        btn.id = 'btn-clear-catalog-search';
        btn.type = 'button';
        btn.className = 'catalog-search-clear';
        btn.setAttribute('aria-label', 'Clear catalog search');
        btn.textContent = '×';
        wrap.appendChild(btn);
      }
    } else if (!hasQuery && existingClear) {
      existingClear.remove();
    }

    if (filtered.length === 0) {
      this.listEl.className = 'flex flex-col gap-4';
      this.listEl.innerHTML = renderCatalogEmptyState();
      return;
    }

    const formatById = new Map<string, CatalogMediaFormat>(
      this.catalogEntries.map((entry) => [entry.id, entry.format])
    );
    const isFilmLesson = (lesson: CuratedLesson) =>
      formatById.get(lesson.id) === 'film' || lesson.category === 'Classic Film';

    const classicFilms = filtered.filter(isFilmLesson);
    const shortLessons = filtered.filter((lesson) => formatById.get(lesson.id) === 'short');
    const podcastLessons = filtered.filter((lesson) => formatById.get(lesson.id) === 'podcast');
    const youtubeLessons = filtered.filter((lesson) => formatById.get(lesson.id) === 'youtube');
    const sceneLessons = filtered.filter(
      (lesson) =>
        !isFilmLesson(lesson) &&
        formatById.get(lesson.id) !== 'short' &&
        formatById.get(lesson.id) !== 'podcast' &&
        formatById.get(lesson.id) !== 'youtube'
    );

    if (!hasQuery && classicFilms.length > 0) {
      const filmCountLabel =
        classicFilms.length === 1 ? '1 Full Film' : `${classicFilms.length} Full Films`;
      const swipeHint =
        classicFilms.length > 1
          ? '<span class="cinema-shelf-hint" aria-hidden="true">Swipe ›</span>'
          : '';

      const cinemaShelfHtml = `
        <section class="cinema-shelf-section" aria-label="Classic Chinese Cinema">
          <div class="cinema-shelf-header">
            <h3 class="cinema-shelf-title">
              <span>Classic Chinese Cinema</span>
              <span class="cinema-shelf-count tabular-nums">· ${filmCountLabel}</span>
            </h3>
            ${swipeHint}
          </div>
          <div id="classic-cinema-shelf" class="cinema-poster-shelf" role="list">
            ${classicFilms.map((lesson) => this.renderCinemaPosterCard(lesson)).join('')}
          </div>
        </section>
      `;

      const renderGridSection = (title: string, ariaLabel: string, items: CuratedLesson[]) =>
        items.length > 0
          ? `
            <section class="library-section" aria-label="${escapeHtml(ariaLabel)}">
              <div class="cinema-shelf-header">
                <h3 class="cinema-shelf-title">
                  <span>${escapeHtml(title)}</span>
                  <span class="cinema-shelf-count tabular-nums">· ${items.length}</span>
                </h3>
              </div>
              <div class="library-scenes-grid">
                ${items.map((lesson) => this.renderCoverArtwork(lesson, false)).join('')}
              </div>
            </section>
          `
          : '';

      const shortsSectionHtml = renderGridSection(
        'Classic Animation Shorts',
        'Classic Animation Shorts',
        shortLessons
      );
      const youtubeSectionHtml = renderGridSection(
        'Modern Mandarin YouTube (HSK 1–4)',
        'Modern Mandarin YouTube',
        youtubeLessons
      );
      const podcastsSectionHtml = renderGridSection(
        'Modern Mandarin Podcasts (HSK 1–3)',
        'Modern Mandarin Podcasts',
        podcastLessons
      );
      const scenesSectionHtml = renderGridSection(
        'Short Scenes & Practice',
        'Short Scenes and Practice',
        sceneLessons
      );

      this.listEl.className = 'flex flex-col gap-4';
      this.listEl.innerHTML = `${cinemaShelfHtml}${youtubeSectionHtml}${shortsSectionHtml}${podcastsSectionHtml}${scenesSectionHtml}`;
      return;
    }

    // Active search query or non-film filter view: clean responsive 2-column grid
    this.listEl.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3.5';
    this.listEl.innerHTML = filtered
      .map((lesson) => this.renderCoverArtwork(lesson, false))
      .join('');
  }
}
