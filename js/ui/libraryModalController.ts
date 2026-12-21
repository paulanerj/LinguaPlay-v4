/**
 * PURPOSE: Phase 19 — Visual Lesson & Film Library + Custom Lesson Studio Controller.
 * WHY THIS EXISTS: Transforms the library into an editorial visual catalog with 16:9 artwork
 *                  cards, a full-width Featured Film hero (Princess Iron Fan · 1941),
 *                  level filters, real Continue Watching resume bars, and Paste-to-Lesson Studio.
 */

import { CuratedLesson, LESSON_CATALOG } from '../data/lessonCatalog.ts';
import { customLessonStore } from '../engine/customLessonStore.ts';
import { progressStore } from '../engine/progressStore.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import { tokenTrie } from '../tokenTrie.ts';
import { dictionaryEngine } from '../dictionaryEngine.ts';
import { soundEffects } from './soundEffects.ts';
import { vocabImporterModal } from './vocabImporterModal.ts';

function computeLessonKnownPercent(lesson: CuratedLesson): number | null {
  if (!lesson.inlineSrt || !wordStatusStore.hasAnyUserProgress()) return null;
  // Extract Chinese text lines from SRT quickly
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

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatResumeTime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

type LibraryView = 'curated' | 'custom' | 'create';
type CuratedFilter = 'all' | 'film' | 'hsk12' | 'hsk34';

const SAMPLE_PASTE_SCRIPT = `你好！请问去地铁站怎么走？ | Hello! Excuse me, how do I get to the subway station?
一直往前走，然后在第二个路口右转。 | Walk straight ahead, then turn right at the second intersection.
大概需要走几分钟？ | Roughly how many minutes does it take to walk?
不远，走路五分钟就到了。 | Not far, it takes just five minutes on foot.
太感谢你了，祝你今天愉快！ | Thank you so much, have a wonderful day!`;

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
  private activeLessonId = 'princess_iron_fan';
  private activeView: LibraryView = 'curated';
  private curatedFilter: CuratedFilter = 'all';
  private isOpen = false;
  private createError = '';
  private onSelectLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void;

  constructor(onSelectLesson: (lesson: CuratedLesson, resumeAtSec?: number) => void) {
    this.onSelectLesson = onSelectLesson;
    this.backdrop = document.getElementById('library-backdrop');
    this.modal = document.getElementById('library-modal');
    this.listEl = document.getElementById('library-list');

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

      const deleteBtn = target.closest<HTMLElement>('[data-delete-custom-id]');
      if (deleteBtn?.dataset.deleteCustomId) {
        e.stopPropagation();
        customLessonStore.deleteLesson(deleteBtn.dataset.deleteCustomId);
        this.renderView();
        return;
      }

      if (target.closest('#btn-insert-sample-script')) {
        const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
        const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
        if (titleEl && !titleEl.value.trim()) titleEl.value = 'Asking for Subway Directions';
        if (textEl) textEl.value = SAMPLE_PASTE_SCRIPT;
        return;
      }

      if (target.closest('#btn-create-custom-lesson')) {
        this.handleCreateLesson();
        return;
      }

      if (target.closest('#btn-library-import-vocab')) {
        vocabImporterModal.open('hsk');
        return;
      }

      if (target.closest('#btn-pick-subtitle-file') || target.closest('#custom-lesson-dropzone')) {
        const fileInput = document.getElementById('custom-lesson-file-input') as HTMLInputElement | null;
        fileInput?.click();
        return;
      }

      const card = target.closest<HTMLElement>('[data-lesson-id]');
      if (card?.dataset.lessonId) {
        const allLessons: CuratedLesson[] = [...LESSON_CATALOG, ...customLessonStore.getAll()];
        const lesson = allLessons.find((l) => l.id === card.dataset.lessonId);
        if (lesson) {
          const watchProg = progressStore.getLessonProgress(lesson.id);
          const resumeSec =
            watchProg && watchProg.lastTimeSec > 4 && watchProg.percent < 96
              ? watchProg.lastTimeSec
              : undefined;
          this.activeLessonId = lesson.id;
          this.renderView();
          this.close();
          this.onSelectLesson(lesson, resumeSec);
        }
      }
    });

    // Phase 31: SRT/VTT/TXT File Picker & Drag-and-Drop in Create Lesson Studio
    this.modal?.addEventListener('change', (e) => {
      const input = (e.target as HTMLElement).closest<HTMLInputElement>('#custom-lesson-file-input');
      const file = input?.files?.[0];
      if (file) {
        this.ingestSubtitleFile(file);
        input.value = '';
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
      const file = e.dataTransfer?.files?.[0];
      if (file) {
        this.ingestSubtitleFile(file);
      }
    });

    wordStatusStore.subscribe(() => {
      if (this.isOpen) {
        this.renderView();
      }
    });

    this.renderView();
  }

  private ingestSubtitleFile(file: File) {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const content = String(ev.target?.result || '').trim();
      if (!content) return;
      const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
      const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;
      const statusEl = document.getElementById('custom-lesson-file-status');
      if (titleEl && !titleEl.value.trim()) {
        titleEl.value = file.name.replace(/\.(srt|vtt|txt)$/i, '').replace(/[_-]+/g, ' ').trim();
      }
      if (textEl) {
        textEl.value = content;
      }
      const zhLineCount = content.split(/\r?\n/).filter((l) => /[\u4e00-\u9fff]/.test(l)).length;
      if (statusEl) {
        statusEl.textContent = `Loaded "${file.name}" · ${zhLineCount} Chinese lines ready`;
        statusEl.classList.remove('hidden');
      }
      soundEffects.play('success', true);
    };
    reader.readAsText(file);
  }

  private handleCreateLesson() {
    const titleEl = document.getElementById('custom-lesson-title') as HTMLInputElement | null;
    const levelEl = document.getElementById('custom-lesson-level') as HTMLSelectElement | null;
    const textEl = document.getElementById('custom-lesson-text') as HTMLTextAreaElement | null;

    const rawInput = textEl?.value || '';
    try {
      const created = customLessonStore.createLesson({
        title: titleEl?.value || '',
        level: levelEl?.value || 'HSK 2–3',
        category: 'Custom Script',
        rawInput
      });
      this.createError = '';
      this.activeLessonId = created.id;
      this.activeView = 'custom';
      this.renderView();
      soundEffects.play('success', true);
      this.close();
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
    if (this.curatedFilter === 'hsk34') return lesson.level.includes('3') || lesson.level.includes('4') || lesson.level.includes('5');
    return true;
  }

  private renderCoverArtwork(lesson: CuratedLesson, isFeatured: boolean): string {
    const watch = progressStore.getLessonProgress(lesson.id);
    const hasProgress = watch !== null && watch.percent > 0;
    const isActive = lesson.id === this.activeLessonId;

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
      ? `<span class="lesson-status-text is-playing">Now Playing${hasProgress && watch!.lastTimeSec > 4 ? ` · ${formatResumeTime(watch!.lastTimeSec)}` : ''}</span>`
      : hasProgress && watch!.lastTimeSec > 4 && watch!.percent < 96
        ? `<span class="lesson-status-text is-resume">Resume at ${formatResumeTime(watch!.lastTimeSec)}</span>`
        : '';

    if (isFeatured) {
      return `
        <button
          type="button"
          class="lesson-hero-card ${isActive ? 'is-active' : ''}"
          data-lesson-id="${escapeHtml(lesson.id)}"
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
                  <span>${hasProgress && watch!.lastTimeSec > 4 && watch!.percent < 96 ? `Continue ${formatResumeTime(watch!.lastTimeSec)}` : isActive ? 'Continue Studying' : 'Watch & Study'}</span>
                </span>
                ${hasProgress ? `<span class="text-xs font-mono tabular-nums text-white/80">${watch!.percent}% watched</span>` : ''}
              </div>
            </div>
            ${progressStrip}
          </div>
        </button>
      `;
    }

    return `
      <button
        type="button"
        class="lesson-art-card ${isActive ? 'is-active' : ''}"
        data-lesson-id="${escapeHtml(lesson.id)}"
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
        </div>
      </button>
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

    if (!this.listEl) return;

    if (this.activeView === 'create') {
      this.listEl.className = 'flex flex-col gap-3';
      this.listEl.innerHTML = `
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div class="sm:col-span-2 flex flex-col gap-1">
            <label for="custom-lesson-title" class="text-xs font-medium text-[var(--text-muted)]">Lesson Title</label>
            <input
              id="custom-lesson-title"
              type="text"
              class="transcript-search-input px-3"
              placeholder="e.g. Ordering Street Food"
            />
          </div>
          <div class="flex flex-col gap-1">
            <label for="custom-lesson-level" class="text-xs font-medium text-[var(--text-muted)]">Target Level</label>
            <select id="custom-lesson-level" class="transcript-search-input px-3">
              <option value="HSK 1">HSK 1</option>
              <option value="HSK 2">HSK 2</option>
              <option value="HSK 2–3" selected>HSK 2–3</option>
              <option value="HSK 3–4">HSK 3–4</option>
              <option value="Native">Native</option>
            </select>
          </div>
        </div>

        <div
          id="custom-lesson-dropzone"
          class="lesson-dropzone"
          role="button"
          tabindex="0"
          aria-label="Upload or drop an SRT, VTT, or text subtitle file"
        >
          <input id="custom-lesson-file-input" type="file" accept=".srt,.vtt,.txt" class="hidden" />
          <div class="text-xs font-medium text-[var(--text-primary)]">
            Drop an <span class="font-mono">.srt</span>, <span class="font-mono">.vtt</span>, or <span class="font-mono">.txt</span> file here, or tap to browse
          </div>
          <div id="custom-lesson-file-status" class="hidden text-xs text-[var(--status-success)] font-medium mt-1"></div>
        </div>

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="custom-lesson-text" class="text-xs font-medium text-[var(--text-muted)]">
              Or paste Mandarin text, bilingual lines (<span class="font-mono">中文 | English</span>), or SRT/VTT
            </label>
            <button id="btn-insert-sample-script" type="button" class="studio-btn studio-btn-ghost text-xs py-1 px-2 min-h-[30px]">
              Insert Sample
            </button>
          </div>
          <textarea
            id="custom-lesson-text"
            rows="6"
            class="custom-lesson-textarea"
            placeholder="你好！今天天气真好。 | Hello! The weather is great today."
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
          <p class="text-xs text-[var(--text-muted)] m-0 max-w-[36ch] leading-relaxed">
            Paste any Mandarin dialogue, podcast transcript, or bilingual SRT/VTT to build your own interactive study scene.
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
          return `
            <div class="library-lesson-card ${isActive ? 'is-active' : ''}" data-lesson-id="${escapeHtml(lesson.id)}" role="button" tabindex="0">
              <div class="flex items-baseline justify-between gap-2 w-full">
                <span class="font-[var(--font-display)] text-sm font-semibold text-[var(--text-primary)] text-left truncate">${escapeHtml(lesson.title)}</span>
                <span class="text-xs font-mono text-[var(--accent-primary)] shrink-0">${escapeHtml(lesson.level)}</span>
              </div>
              <div class="flex items-center justify-between gap-2 w-full mt-2">
                <div class="metadata-line mt-0 text-xs">
                  <span class="tabular-nums">${lesson.lineCount} lines</span>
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
