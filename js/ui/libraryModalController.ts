/**
 * PURPOSE: Phase 19 + 50 + 52 — Visual Lesson & Film Library, Audio/LRC Import Studio & Offline Packs.
 * WHY THIS EXISTS: Editorial visual catalog with 16:9 artwork cards, Featured Film hero,
 *                  Audio-Only Podcast / MP3 + LRC import studio, per-lesson Offline Pack toggles,
 *                  and real Continue Watching resume bars.
 */

import { CuratedLesson, LESSON_CATALOG } from '../data/lessonCatalog.ts';
import { customLessonStore } from '../engine/customLessonStore.ts';
import { isLrcText, parseLrcToCues } from '../engine/lrcParser.ts';
import { offlinePackStore } from '../engine/offlinePackStore.ts';
import { progressStore } from '../engine/progressStore.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import { tokenTrie } from '../tokenTrie.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { audioStageView } from './audioStageView.ts';
import { renderOfflinePackToggle, renderOfflineStorageFooter } from './offlinePackView.ts';
import { escapeHtml, formatClockTime } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';
import { vocabImporterModal } from './vocabImporterModal.ts';

function computeLessonKnownPercent(lesson: CuratedLesson): number | null {
  if (!lesson.inlineSrt || !wordStatusStore.hasAnyUserProgress()) return null;
  const lines = lesson.inlineSrt
    .split(/\r?\n/)
    .filter((l) => /[\u4e00-\u9fff]/.test(l));
  if (lines.length === 0) return null;

  try {
    const uniqueTokens = new Set<string>();
    let knownCount = 0;
    for (let i = 0; i < lines.length; i++) {
      const tokens = tokenTrie.segment(lines[i]);
      for (let j = 0; j < tokens.length; j++) {
        const t = tokens[j];
        if (!/[\u4e00-\u9fff]/.test(t) || uniqueTokens.has(t)) continue;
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

function getCreateFormatCopy(kind: 'video' | 'audio'): CreateFormatCopy {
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

type LibraryView = 'curated' | 'custom' | 'create';
type CuratedFilter = 'all' | 'film' | 'hsk12' | 'hsk34';

const SAMPLE_PASTE_SCRIPT = `你好！请问去地铁站怎么走？ | Hello! Excuse me, how do I get to the subway station?
一直往前走，然后在第二个路口右转。 | Walk straight ahead, then turn right at the second intersection.
大概需要走几分钟？ | Roughly how many minutes does it take to walk?
不远，走路五分钟就到了。 | Not far, it takes just five minutes on foot.
太感谢你了，祝你今天愉快！ | Thank you so much, have a wonderful day!`;

const SAMPLE_LRC_SCRIPT = `[ti:Beijing Morning Podcast]
[00:01.00]大家好，欢迎收听今天的中文播客！ | Hello everyone, welcome to today's Mandarin podcast!
[00:05.50]今天我们聊聊在北京坐地铁的日常体验。 | Today we're talking about riding the Beijing subway daily.
[00:11.00]虽然早高峰人很多，但是非常准时方便。 | Although rush hour is crowded, it's super punctual and convenient.`;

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
  private footerHost: HTMLElement | null;
  private activeLessonId = 'princess_iron_fan';
  private activeView: LibraryView = 'curated';
  private curatedFilter: CuratedFilter = 'all';
  private isOpen = false;
  private createError = '';
  private createMediaKind: 'video' | 'audio' = 'video';
  private pendingAudioFile: File | null = null;
  private pendingVideoFile: File | null = null;
  private pendingAudioDurationSec: number | undefined = undefined;
  private onSelectLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void;

  constructor(onSelectLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void) {
    this.onSelectLesson = onSelectLesson;
    this.backdrop = document.getElementById('library-backdrop');
    this.modal = document.getElementById('library-modal');
    this.listEl = document.getElementById('library-list');
    this.footerHost = document.getElementById('library-offline-footer-host');

    audioStageView.mount();

    document.getElementById('btn-open-library')?.addEventListener('click', () => this.open());
    document.getElementById('btn-close-library')?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', () => this.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) this.close();
    });

    this.modal?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      const tabBtn = target.closest<HTMLElement>('[data-library-view]');
      if (tabBtn?.dataset.libraryView) {
        this.activeView = tabBtn.dataset.libraryView as LibraryView;
        this.createError = '';
        this.renderView();
        return;
      }

      const filterBtn = target.closest<HTMLElement>('[data-library-filter]');
      if (filterBtn?.dataset.libraryFilter) {
        this.curatedFilter = filterBtn.dataset.libraryFilter as CuratedFilter;
        this.renderView();
        return;
      }

      const mediaKindBtn = target.closest<HTMLElement>('[data-create-media-kind]');
      if (mediaKindBtn?.dataset.createMediaKind) {
        const nextKind = mediaKindBtn.dataset.createMediaKind === 'audio' ? 'audio' : 'video';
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
        if (this.createMediaKind === 'audio') {
          if (titleEl && !titleEl.value.trim()) titleEl.value = 'Beijing Morning Podcast';
          if (textEl) textEl.value = SAMPLE_LRC_SCRIPT;
        } else {
          if (titleEl && !titleEl.value.trim()) titleEl.value = 'Asking for Subway Directions';
          if (textEl) textEl.value = SAMPLE_PASTE_SCRIPT;
        }
        return;
      }

      if (target.closest('#btn-create-custom-lesson')) {
        void this.handleCreateLesson();
        return;
      }

      if (target.closest('#btn-library-import-vocab')) {
        vocabImporterModal.open('hsk');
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

    // File pickers for transcript (.lrc/.srt/.vtt/.txt) and audio (.mp3/.m4a/.wav/.ogg)
    this.modal?.addEventListener('change', (e) => {
      const target = e.target as HTMLElement;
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
      if (this.isOpen) this.renderView();
    });

    offlinePackStore.subscribe(() => {
      if (this.isOpen) this.renderView();
    });

    this.renderView();
  }

  private findLessonById(id: string): CuratedLesson | undefined {
    const allLessons: CuratedLesson[] = [...LESSON_CATALOG, ...customLessonStore.getAll()];
    return allLessons.find((l) => l.id === id);
  }

  private async launchLesson(lesson: CuratedLesson) {
    const watchProg = progressStore.getLessonProgress(lesson.id);
    const resumeSec =
      watchProg && watchProg.lastTimeSec > 4 && watchProg.percent < 96
        ? watchProg.lastTimeSec
        : undefined;

    this.activeLessonId = lesson.id;
    this.renderView();
    this.close();

    // Hydrate cached SRT / cached media from Offline Pack Cache API before passing to RC-1 core
    const hydrated = await offlinePackStore.resolveLessonForPlayback(lesson);
    audioStageView.setActiveLesson(hydrated);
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
    if (attachBtn) attachBtn.textContent = copy.attachBtnLabel;

    const clearBtn = document.getElementById('btn-clear-pending-audio');
    if (clearBtn) clearBtn.textContent = copy.removeBtnLabel;

    const textLabel = document.getElementById('custom-lesson-text-label');
    if (textLabel) textLabel.innerHTML = copy.textareaLabelHtml;

    const textArea = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
    if (textArea) textArea.placeholder = copy.textareaPlaceholder;

    this.syncAudioStatusUi();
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
        const zhLineCount = content.split(/\r?\n/).filter((l) => /[\u4e00-\u9fff]/.test(l)).length;
        cueSummary = `${zhLineCount} Chinese lines ready`;
      }

      if (titleEl && !titleEl.value.trim()) {
        titleEl.value = suggestedTitle;
      }
      if (textEl) {
        textEl.value = content;
      }
      if (statusEl) {
        statusEl.textContent = `Loaded "${file.name}" · ${cueSummary}`;
        statusEl.classList.remove('hidden');
      }
      soundEffects.play('success', true);
    };
    reader.readAsText(file);
  }

  private async handleCreateLesson() {
    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    const levelEl = document.getElementById('custom-lesson-level') as HTMLSelectElement | null;
    const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;

    const rawInput = textEl?.value || '';
    const isAudio = this.createMediaKind === 'audio' || this.pendingAudioFile !== null;
    const attachedFile = isAudio ? this.pendingAudioFile : this.pendingVideoFile;
    let mediaUrl: string | undefined;

    if (attachedFile && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      mediaUrl = URL.createObjectURL(attachedFile);
    }

    try {
      const created = customLessonStore.createLesson({
        title: titleEl?.value || '',
        level: levelEl?.value || 'HSK 2–3',
        category: isAudio ? 'Audio Podcast' : 'Custom Script',
        rawInput,
        mediaKind: isAudio ? 'audio' : 'video',
        audioFileName: isAudio ? this.pendingAudioFile?.name : undefined,
        durationSec: isAudio ? this.pendingAudioDurationSec : undefined,
        mediaUrl
      });

      if (attachedFile) {
        await offlinePackStore.cacheLocalMediaBlob(
          created.id,
          attachedFile,
          created.title,
          created.inlineSrt
        );
      }

      this.pendingAudioFile = null;
      this.pendingVideoFile = null;
      this.pendingAudioDurationSec = undefined;
      this.createMediaKind = 'video';
      this.createError = '';
      this.activeLessonId = created.id;
      this.activeView = 'custom';
      this.renderView();
      soundEffects.play('success', true);
      this.close();
      audioStageView.setActiveLesson(created);
      this.onSelectLesson(created);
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
    if (this.isOpen) {
      this.renderView();
    }
  }

  open(initialView?: LibraryView) {
    if (!this.isOpen) soundEffects.play('sheetOpen', true);
    this.isOpen = true;
    if (initialView) this.activeView = initialView;
    this.renderView();
    this.backdrop?.classList.add('is-open');
    this.modal?.classList.add('is-open');
    this.modal?.setAttribute('aria-hidden', 'false');
  }

  close() {
    if (this.isOpen) soundEffects.play('sheetClose', true);
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
  }

  private matchesFilter(lesson: CuratedLesson): boolean {
    if (this.curatedFilter === 'all') return true;
    if (this.curatedFilter === 'film') return Boolean(lesson.featured || lesson.category === 'Classic Film');
    if (this.curatedFilter === 'hsk12') return lesson.level.includes('1') || lesson.level === 'HSK 2';
    if (this.curatedFilter === 'hsk34') {
      return (
        lesson.level.includes('3') ||
        lesson.level.includes('4') ||
        lesson.level.includes('5') ||
        lesson.level.includes('6')
      );
    }
    return true;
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
          referrerpolicy="no-referrer"
          onerror="this.style.display='none'"
        />
        <div class="lesson-art-scrim" aria-hidden="true"></div>
      `
      : renderBenchmarkCoverSvg();

    const knownPct = computeLessonKnownPercent(lesson);
    const metaBits = [
      escapeHtml(lesson.category),
      escapeHtml(lesson.level),
      knownPct !== null ? `${knownPct}% known` : null,
      lesson.durationLabel ? escapeHtml(lesson.durationLabel) : null,
      `${lesson.lineCount.toLocaleString()} lines`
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
      filterBar.querySelectorAll<HTMLButtonElement>('[data-library-filter]').forEach((btn) => {
        const active = btn.dataset.libraryFilter === this.curatedFilter;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }

    if (this.footerHost) {
      const summary = offlinePackStore.getOfflineStorageSummary();
      this.footerHost.innerHTML =
        this.activeView === 'create' ? '' : renderOfflineStorageFooter(summary);
    }

    if (!this.listEl) return;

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
          <div class="segmented-control grid grid-cols-2" role="group" aria-label="Lesson media format">
            <button type="button" class="segmented-btn py-1.5 px-3 text-xs ${this.createMediaKind === 'video' ? 'is-active' : ''}" data-create-media-kind="video" aria-pressed="${this.createMediaKind === 'video'}">Video / Script</button>
            <button type="button" class="segmented-btn py-1.5 px-3 text-xs ${this.createMediaKind === 'audio' ? 'is-active' : ''}" data-create-media-kind="audio" aria-pressed="${this.createMediaKind === 'audio'}">Audio Podcast</button>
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
            <button id="btn-pick-audio-file" type="button" class="studio-btn text-xs py-1 px-2.5 min-h-[32px]">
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
          ></textarea>
        </div>

        <div id="custom-lesson-error" class="${this.createError ? '' : 'hidden'} text-xs text-[var(--status-danger)]">
          ${escapeHtml(this.createError)}
        </div>

        <div class="flex items-center justify-between gap-2 pt-1">
          <span class="text-xs text-[var(--text-muted)]">Auto-timed, segmented, and saved locally for offline study.</span>
          <button id="btn-create-custom-lesson" type="button" class="studio-btn studio-btn-primary min-h-[42px] px-4 shrink-0">
            Create &amp; Study
          </button>
        </div>
      `;
      return;
    }

    if (this.activeView === 'custom') {
      if (customLessons.length === 0) {
        this.listEl.className = 'flex flex-col items-center justify-center text-center py-8 px-4 gap-3';
        this.listEl.innerHTML = `
          <p class="text-sm font-medium text-[var(--text-primary)] m-0">No custom lessons yet</p>
          <p class="text-xs text-[var(--text-muted)] m-0 max-w-[38ch] leading-relaxed">
            Import a Mandarin MP3 podcast + LRC transcript, or paste any dialogue or bilingual SRT/VTT to study offline.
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
          const offlineEntry = offlinePackStore.getOfflinePackStatus(lesson.id);
          return `
            <div class="library-lesson-card ${isActive ? 'is-active' : ''}" data-lesson-id="${escapeHtml(lesson.id)}" role="button" tabindex="0">
              <div class="flex items-center justify-between gap-2 w-full">
                <span class="font-[var(--font-display)] text-sm font-semibold text-[var(--text-primary)] text-left truncate">${escapeHtml(lesson.title)}</span>
                <span class="flex items-center gap-1.5 shrink-0">
                  ${isAudio ? '<span class="audio-lesson-badge" data-audio-badge="true">Audio</span>' : ''}
                  <span class="text-xs font-mono text-[var(--accent-primary)]">${escapeHtml(lesson.level)}</span>
                </span>
              </div>
              <div class="flex items-center justify-between gap-2 w-full mt-2">
                <div class="metadata-line mt-0 text-xs">
                  <span class="tabular-nums">${lesson.lineCount} lines</span>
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
    const filtered = LESSON_CATALOG.filter((l) => this.matchesFilter(l));
    this.listEl.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3.5';

    this.listEl.innerHTML = filtered
      .map((lesson) => this.renderCoverArtwork(lesson, Boolean(lesson.featured && this.curatedFilter !== 'hsk12')))
      .join('');
  }
}
