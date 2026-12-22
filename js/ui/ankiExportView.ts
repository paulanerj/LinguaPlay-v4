/**
 * PURPOSE: Phase 46 — Isolated Rich Anki Media Package Export Modal View.
 * WHY THIS EXISTS: Gives learners a calm, focused export sheet with scope filtering,
 *                  live bundle preview (cards, frame thumbnails, notes, HSK tags, size),
 *                  primary .zip Rich Anki Media Bundle download, and quiet text-only .tsv option,
 *                  mounted as a fixed overlay for guaranteed Zero Video Jump.
 */

import { dictionaryEngine } from '../dictionaryEngine.ts';
import {
  AnkiCardEnricher,
  AnkiExportScope,
  buildAnkiMediaBundle,
  filterCardsForAnkiScope
} from '../engine/ankiBundleExporter.ts';
import { formatDictEntry } from '../engine/dictionaryFormatter.ts';
import { mediaCardStore } from '../engine/mediaCardStore.ts';
import { formatBytes } from '../engine/offlinePackStore.ts';
import { wordNotesStore } from '../engine/wordNotesStore.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export interface AnkiExportOpenOptions {
  currentLessonTitle?: string;
  onExported?: (statusNote: string) => void;
}

class AnkiExportViewController {
  private backdrop: HTMLElement | null = null;
  private modal: HTMLElement | null = null;
  private isBound = false;
  private isOpen = false;
  private scope: AnkiExportScope = 'all';
  private currentLessonTitle = '';
  private statusMessage = '';
  private onExported?: (statusNote: string) => void;

  private ensureBound() {
    if (this.isBound) return;
    this.backdrop = document.getElementById('anki-export-backdrop');
    this.modal = document.getElementById('anki-export-modal');
    if (!this.modal) return;
    this.isBound = true;

    this.backdrop?.addEventListener('click', () => this.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    this.modal.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      if (target.closest('#btn-close-anki-export')) {
        this.close();
        return;
      }

      const scopeBtn = target.closest<HTMLElement>('[data-anki-scope]');
      if (scopeBtn?.dataset.ankiScope) {
        const nextScope = scopeBtn.dataset.ankiScope as AnkiExportScope;
        if (nextScope !== this.scope) {
          this.scope = nextScope;
          this.statusMessage = '';
          soundEffects.play('tab', true);
          this.render();
        }
        return;
      }

      if (target.closest('#btn-anki-download-zip')) {
        this.downloadZipBundle();
        return;
      }

      if (target.closest('#btn-anki-download-tsv')) {
        this.downloadPlainTsv();
      }
    });
  }

  private createEnricher(): AnkiCardEnricher {
    return {
      getNote: (token) => wordNotesStore.getNote(token),
      getHskLevel: (token) => dictionaryEngine.getEntry(token).entry?.hsk,
      getCleanEntry: (token, fallbackPinyin, fallbackMeaning) => {
        const hit = dictionaryEngine.getEntry(token).entry;
        const formatted = formatDictEntry(
          hit || { pinyin: fallbackPinyin, meaning: fallbackMeaning },
          token
        );
        return {
          pinyin: formatted.displayPinyin || fallbackPinyin,
          meaning: formatted.primarySummary || fallbackMeaning,
          hsk: hit?.hsk
        };
      }
    };
  }

  private triggerDownload(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  private downloadZipBundle() {
    const allCards = mediaCardStore.getAllCards();
    const scoped = filterCardsForAnkiScope(allCards, this.scope, {
      currentLessonTitle: this.currentLessonTitle
    });
    if (scoped.length === 0) return;

    const bundle = buildAnkiMediaBundle(scoped, this.createEnricher());
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `linguaplay-anki-bundle-${dateStamp}.zip`;
    const copyBytes = new Uint8Array(bundle.zipBytes.length);
    copyBytes.set(bundle.zipBytes);
    const blob = new Blob([copyBytes.buffer], { type: 'application/zip' });
    this.triggerDownload(blob, filename);

    soundEffects.play('success', true);
    const note = `Exported ${bundle.preview.cardCount} Anki cards (${bundle.preview.imageCount} frame images) as .zip`;
    this.statusMessage = `Downloaded ${filename}`;
    this.onExported?.(note);
    this.render();
  }

  private downloadPlainTsv() {
    const allCards = mediaCardStore.getAllCards();
    const scoped = filterCardsForAnkiScope(allCards, this.scope, {
      currentLessonTitle: this.currentLessonTitle
    });
    if (scoped.length === 0) return;

    const bundle = buildAnkiMediaBundle(scoped, this.createEnricher());
    const dateStamp = new Date().toISOString().slice(0, 10);
    const filename = `linguaplay-anki-deck-${dateStamp}.tsv`;
    const blob = new Blob([bundle.plainTsv], { type: 'text/tab-separated-values;charset=utf-8' });
    this.triggerDownload(blob, filename);

    soundEffects.play('success', true);
    const note = `Exported ${bundle.preview.cardCount} Anki cards (.tsv)`;
    this.statusMessage = `Downloaded ${filename}`;
    this.onExported?.(note);
    this.render();
  }

  open(options: AnkiExportOpenOptions = {}) {
    this.ensureBound();
    if (!this.modal) return;

    this.currentLessonTitle = (options.currentLessonTitle || '').trim();
    this.onExported = options.onExported;
    this.scope = 'all';
    this.statusMessage = '';
    this.isOpen = true;

    this.render();
    this.backdrop?.classList.add('is-open');
    this.modal.classList.add('is-open');
    this.modal.setAttribute('aria-hidden', 'false');
    soundEffects.play('sheetOpen', true);
  }

  close() {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
    soundEffects.play('sheetClose', true);
  }

  private render() {
    if (!this.modal) return;
    const allCards = mediaCardStore.getAllCards();
    const dueCards = filterCardsForAnkiScope(allCards, 'due_learning');
    const lessonCards = filterCardsForAnkiScope(allCards, 'current_lesson', {
      currentLessonTitle: this.currentLessonTitle
    });

    const activeCards =
      this.scope === 'due_learning'
        ? dueCards
        : this.scope === 'current_lesson'
          ? lessonCards
          : allCards;

    const bundle = buildAnkiMediaBundle(activeCards, this.createEnricher());
    const { preview } = bundle;
    const hskTags = Object.entries(preview.hskTagCounts).sort(([a], [b]) => a.localeCompare(b));

    const summaryLine =
      preview.cardCount === 0
        ? 'No cards match this export scope.'
        : `${preview.cardCount} ${preview.cardCount === 1 ? 'card' : 'cards'} · ${preview.imageCount} frame ${preview.imageCount === 1 ? 'thumbnail' : 'thumbnails'} · HSK tags & notes included`;

    const metaBits: string[] = [];
    if (preview.cardCount > 0) {
      metaBits.push(`~${formatBytes(preview.estimatedBytes)} bundle`);
      if (preview.cardsWithNotes > 0) {
        metaBits.push(`${preview.cardsWithNotes} personal ${preview.cardsWithNotes === 1 ? 'note' : 'notes'}`);
      }
      if (preview.cardsWithSandhi > 0) {
        metaBits.push(`${preview.cardsWithSandhi} spoken sandhi`);
      }
    }

    this.modal.innerHTML = `
      <div class="flex items-start justify-between gap-3 pb-3 mb-3 border-b border-[var(--border-subtle)]">
        <div>
          <h2 id="anki-export-title" class="font-[var(--font-display)] text-base font-semibold text-[var(--text-primary)] m-0">
            Export to Anki
          </h2>
          <p class="text-xs text-[var(--text-muted)] mt-0.5 mb-0">
            Ready-to-import Anki 2.1 media package with context sentences, HSK tags, sandhi, and frame images.
          </p>
        </div>
        <button id="btn-close-anki-export" type="button" class="studio-icon-btn shrink-0" aria-label="Close Anki export">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>

      <div class="flex flex-col gap-3">
        <div class="flex flex-col gap-1.5">
          <span class="text-xs font-medium text-[var(--text-muted)]">Deck Scope</span>
          <div class="segmented-control w-full grid grid-cols-3" role="group" aria-label="Anki export card scope">
            <button type="button" class="segmented-btn py-2 text-xs ${this.scope === 'all' ? 'is-active' : ''}" data-anki-scope="all" aria-pressed="${this.scope === 'all'}">
              All (${allCards.length})
            </button>
            <button type="button" class="segmented-btn py-2 text-xs ${this.scope === 'due_learning' ? 'is-active' : ''}" data-anki-scope="due_learning" aria-pressed="${this.scope === 'due_learning'}">
              Due / Learn (${dueCards.length})
            </button>
            <button type="button" class="segmented-btn py-2 text-xs ${this.scope === 'current_lesson' ? 'is-active' : ''}" data-anki-scope="current_lesson" aria-pressed="${this.scope === 'current_lesson'}" ${this.currentLessonTitle ? '' : 'disabled'}>
              This Lesson (${lessonCards.length})
            </button>
          </div>
        </div>

        <div class="anki-export-preview" data-anki-preview="true">
          <div class="text-sm font-semibold text-[var(--text-primary)] leading-snug" data-anki-preview-summary>
            ${escapeHtml(summaryLine)}
          </div>
          ${
            metaBits.length > 0
              ? `<div class="text-xs font-mono tabular-nums text-[var(--text-muted)] mt-1">${escapeHtml(metaBits.join(' · '))}</div>`
              : ''
          }
          ${
            hskTags.length > 0
              ? `<div class="anki-export-tag-row mt-2">
                  ${hskTags
                    .map(
                      ([tag, count]) =>
                        `<span class="anki-export-tag-item">${escapeHtml(tag)} <span class="opacity-70">${count}</span></span>`
                    )
                    .join('')}
                </div>`
              : ''
          }
          <div class="text-[11px] text-[var(--text-muted)] mt-2.5 pt-2 border-t border-[var(--border-subtle)] leading-relaxed">
            Includes <span class="font-mono text-[var(--text-secondary)]">linguaplay_deck.tsv</span>${preview.imageCount > 0 ? ', <span class="font-mono text-[var(--text-secondary)]">media/*.jpg</span>,' : ''} and <span class="font-mono text-[var(--text-secondary)]">README_ANKI_IMPORT.txt</span>.
          </div>
        </div>

        ${
          this.statusMessage
            ? `<div class="text-xs font-medium text-[var(--status-success)]" role="status">${escapeHtml(this.statusMessage)}</div>`
            : ''
        }

        <div class="flex flex-col gap-2 pt-1">
          <button
            id="btn-anki-download-zip"
            type="button"
            class="studio-btn studio-btn-primary w-full min-h-[44px] font-semibold"
            ${preview.cardCount === 0 ? 'disabled' : ''}
          >
            Download Rich Anki Bundle (.zip)
          </button>
          <button
            id="btn-anki-download-tsv"
            type="button"
            class="studio-btn studio-btn-ghost w-full min-h-[40px] text-xs"
            ${preview.cardCount === 0 ? 'disabled' : ''}
          >
            Download Text-Only (.tsv)
          </button>
        </div>
      </div>
    `;
  }
}

export const ankiExportView = new AnkiExportViewController();
