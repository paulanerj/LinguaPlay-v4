/**
 * PURPOSE: Curated Graded Lesson Library + Custom Lesson Studio Controller (Phases 7 & 15).
 * WHY THIS EXISTS: Gives learners immediate access to graded HSK 1–4 Mandarin scenes,
 *                  the 3,000-line virtualization benchmark, AND a Paste-to-Lesson studio
 *                  that turns any Chinese dialogue, article, or bilingual SRT/VTT into a
 *                  persistent playable lesson.
 */

import { CuratedLesson, LESSON_CATALOG } from '../data/lessonCatalog.ts';
import { customLessonStore } from '../engine/customLessonStore.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

type LibraryView = 'curated' | 'custom' | 'create';

const SAMPLE_PASTE_SCRIPT = `你好！请问去地铁站怎么走？ | Hello! Excuse me, how do I get to the subway station?
一直往前走，然后在第二个路口右转。 | Walk straight ahead, then turn right at the second intersection.
大概需要走几分钟？ | Roughly how many minutes does it take to walk?
不远，走路五分钟就到了。 | Not far, it takes just five minutes on foot.
太感谢你了，祝你今天愉快！ | Thank you so much, have a wonderful day!`;

export class LibraryModalController {
  private backdrop: HTMLElement | null;
  private modal: HTMLElement | null;
  private listEl: HTMLElement | null;
  private activeLessonId = 'housewarming';
  private activeView: LibraryView = 'curated';
  private isOpen = false;
  private createError = '';
  private onSelectLesson: (lesson: CuratedLesson) => void;

  constructor(onSelectLesson: (lesson: CuratedLesson) => void) {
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

      const card = target.closest<HTMLElement>('[data-lesson-id]');
      if (card?.dataset.lessonId) {
        const allLessons: CuratedLesson[] = [...LESSON_CATALOG, ...customLessonStore.getAll()];
        const lesson = allLessons.find((l) => l.id === card.dataset.lessonId);
        if (lesson) {
          this.activeLessonId = lesson.id;
          this.renderView();
          this.close();
          this.onSelectLesson(lesson);
        }
      }
    });

    this.renderView();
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
      this.close();
      this.onSelectLesson(created);
    } catch (err) {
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
    this.renderView();
  }

  open(initialView?: LibraryView) {
    this.isOpen = true;
    if (initialView) this.activeView = initialView;
    this.renderView();
    this.backdrop?.classList.add('is-open');
    this.modal?.classList.add('is-open');
    this.modal?.setAttribute('aria-hidden', 'false');
  }

  close() {
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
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

        <div class="flex flex-col gap-1.5">
          <div class="flex items-center justify-between gap-2">
            <label for="custom-lesson-text" class="text-xs font-medium text-[var(--text-muted)]">
              Paste Mandarin text, bilingual lines (<span class="font-mono">中文 | English</span>), or SRT/VTT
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

    this.listEl.className = 'grid grid-cols-1 sm:grid-cols-2 gap-3';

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
                  ${isActive ? '<span aria-hidden="true">·</span><span class="text-[var(--accent-primary)] font-medium">Active</span>' : ''}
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

    // Curated HSK 1–4 catalog
    this.listEl.innerHTML = LESSON_CATALOG.map((lesson) => {
      const isActive = lesson.id === this.activeLessonId;
      return `
        <button
          type="button"
          class="library-lesson-card ${isActive ? 'is-active' : ''}"
          data-lesson-id="${escapeHtml(lesson.id)}"
        >
          <div class="flex items-baseline justify-between gap-2 w-full">
            <span class="font-[var(--font-display)] text-sm font-semibold text-[var(--text-primary)] text-left">${escapeHtml(lesson.title)}</span>
            <span class="text-xs font-mono text-[var(--accent-primary)] shrink-0">${escapeHtml(lesson.level)}</span>
          </div>
          <p class="text-xs text-[var(--text-secondary)] text-left m-0 mt-1 leading-relaxed">${escapeHtml(lesson.subtitle)}</p>
          <div class="metadata-line mt-2 text-xs">
            <span>${escapeHtml(lesson.category)}</span>
            <span aria-hidden="true">·</span>
            <span class="tabular-nums">${lesson.lineCount.toLocaleString()} lines</span>
            ${isActive ? '<span aria-hidden="true">·</span><span class="text-[var(--accent-primary)] font-medium">Active</span>' : ''}
          </div>
        </button>
      `;
    }).join('');
  }
}
