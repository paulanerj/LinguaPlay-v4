/**
 * PURPOSE: Phase 61 — Calm, Book-Grade Reading & OCR Studio Controller.
 * WHY THIS EXISTS: Provides the full Reading Library, Importer drawer, Interactive Mandarin
 *                  Reader (Daylight / Warm Sepia / Dark Cinema themes, font sizing, Ruby
 *                  Pinyin for unknown words, i+1 sentence highlighting, click-to-tokenize
 *                  Word Inspector with live Known/Learning/FSRS save, TTS Read-Along, and
 *                  chapter navigation) in a fixed overlay with Zero Video Jump (<= 1px).
 */

import { dictionaryEngine } from '../dictionaryEngine.ts';
import { formatDictEntry } from '../engine/dictionaryFormatter.ts';
import { resolveTokenHskLevel } from '../engine/hskBands.ts';
import { mediaCardStore } from '../engine/mediaCardStore.ts';
import { readingLibraryStore } from '../engine/readingLibraryStore.ts';
import {
  analyzeReadingStudyFit,
  tokenizeReadingChapter,
  type ReadingParagraphAnalysis,
  type ReadingSentence
} from '../engine/readingTokenizer.ts';
import {
  SOURCE_KIND_LABELS,
  type ReadingDocument,
  type ReadingFontSize,
  type ReadingPreferences,
  type ReadingTheme,
  type RubyPinyinMode
} from '../engine/readingTypes.ts';
import { debounce, escapeHtml } from '../engine/sharedUtils.ts';
import { speechEngine } from '../engine/speechEngine.ts';
import { wordStatusStore, type WordStatus } from '../engine/wordStatusStore.ts';
import { ReadingImporterView, type ReadingImportTab } from './readingImporterView.ts';
import { focusLayoutController } from './focusLayoutController.ts';
import { soundEffects } from './soundEffects.ts';

type StudioScreen = 'library' | 'import' | 'reader';

interface SelectedWordInspection {
  token: string;
  sentenceText: string;
  pinyin: string;
  meaning: string;
  hsk?: number;
  status: WordStatus;
  savedToDeck: boolean;
}

class ReadingStudioViewController {
  private backdrop: HTMLElement | null = null;
  private modal: HTMLElement | null = null;
  private isBound = false;
  private isOpen = false;

  private screen: StudioScreen = 'library';
  private activeDocId: string | null = null;
  private activeChapterIndex = 0;
  private showDisplayControls = false;
  private showChapterDrawer = false;
  private selectedWord: SelectedWordInspection | null = null;
  private toastMessage = '';
  private toastTimer: ReturnType<typeof setTimeout> | null = null;

  // TTS Read-Along state
  private ttsPlaying = false;
  private ttsSentenceIndex = -1;
  private activeChapterSentences: ReadingSentence[] = [];
  private activeChapterParagraphs: ReadingParagraphAnalysis[] = [];

  private importerView: ReadingImporterView;
  private unsubWordStatus: (() => void) | null = null;
  private unsubLibrary: (() => void) | null = null;
  private saveScrollDebounced = debounce((docId: string, chapterIdx: number, ratio: number) => {
    void readingLibraryStore.updateProgress(docId, {
      chapterIndex: chapterIdx,
      scrollRatio: ratio
    });
  }, 450);

  constructor() {
    this.importerView = new ReadingImporterView({
      onImportComplete: async (doc) => {
        const { doc: saved } = await readingLibraryStore.saveDocument(doc);
        soundEffects.play('success', true);
        this.openDocument(saved.id);
      },
      onCancel: () => {
        this.screen = 'library';
        this.render();
      }
    });
  }

  private ensureBound() {
    if (this.isBound) return;
    this.backdrop = document.getElementById('reading-studio-backdrop');
    this.modal = document.getElementById('reading-studio-modal');
    if (!this.modal) return;
    this.isBound = true;
    focusLayoutController.registerOverlay('reading-studio', () => this.close());

    this.backdrop?.addEventListener('click', () => this.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        if (this.selectedWord) {
          this.selectedWord = null;
          this.renderInspectorOnly();
          return;
        }
        this.close();
      }
    });

    this.modal.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      if (target.closest('#btn-close-reading-studio')) {
        this.close();
        return;
      }

      if (target.closest('#btn-rs-open-import')) {
        this.stopTts();
        this.selectedWord = null;
        this.screen = 'import';
        this.render();
        return;
      }

      const openDocBtn = target.closest<HTMLElement>('[data-rs-open-doc]');
      if (openDocBtn?.dataset.rsOpenDoc) {
        this.openDocument(openDocBtn.dataset.rsOpenDoc);
        return;
      }

      const deleteDocBtn = target.closest<HTMLElement>('[data-rs-delete-doc]');
      if (deleteDocBtn?.dataset.rsDeleteDoc) {
        e.stopPropagation();
        const id = deleteDocBtn.dataset.rsDeleteDoc;
        void readingLibraryStore.deleteDocument(id).then(() => {
          if (this.activeDocId === id) {
            this.activeDocId = null;
            this.screen = 'library';
          }
          this.render();
        });
        return;
      }

      if (target.closest('#btn-rs-back-library')) {
        this.stopTts();
        this.selectedWord = null;
        this.showChapterDrawer = false;
        this.screen = 'library';
        this.render();
        return;
      }

      if (target.closest('#btn-rs-toggle-display')) {
        this.showDisplayControls = !this.showDisplayControls;
        this.showChapterDrawer = false;
        this.render();
        return;
      }

      if (target.closest('#btn-rs-toggle-chapters')) {
        this.showChapterDrawer = !this.showChapterDrawer;
        this.showDisplayControls = false;
        this.render();
        return;
      }

      const chapterBtn = target.closest<HTMLElement>('[data-rs-chapter-idx]');
      if (chapterBtn?.dataset.rsChapterIdx !== undefined) {
        const idx = Number(chapterBtn.dataset.rsChapterIdx);
        if (Number.isInteger(idx)) {
          this.goToChapter(idx);
        }
        return;
      }

      if (target.closest('#btn-rs-prev-chapter')) {
        this.goToChapter(this.activeChapterIndex - 1);
        return;
      }

      if (target.closest('#btn-rs-next-chapter')) {
        this.goToChapter(this.activeChapterIndex + 1);
        return;
      }

      // Typography & Reader preferences
      const themeBtn = target.closest<HTMLButtonElement>('button[data-rs-theme]');
      if (themeBtn?.dataset.rsTheme) {
        readingLibraryStore.savePreferences({ theme: themeBtn.dataset.rsTheme as ReadingTheme });
        this.render();
        return;
      }

      const sizeBtn = target.closest<HTMLButtonElement>('[data-rs-size]');
      if (sizeBtn?.dataset.rsSize) {
        readingLibraryStore.savePreferences({ fontSize: sizeBtn.dataset.rsSize as ReadingFontSize });
        this.render();
        return;
      }

      const rubyBtn = target.closest<HTMLButtonElement>('[data-rs-ruby]');
      if (rubyBtn?.dataset.rsRuby) {
        readingLibraryStore.savePreferences({ rubyMode: rubyBtn.dataset.rsRuby as RubyPinyinMode });
        this.render();
        return;
      }

      if (target.closest('#btn-rs-toggle-iplus1')) {
        const prefs = readingLibraryStore.getPreferences();
        readingLibraryStore.savePreferences({ highlightIPlusOne: !prefs.highlightIPlusOne });
        this.render();
        return;
      }

      // TTS Read-Along controls
      if (target.closest('#btn-rs-tts-toggle')) {
        if (this.ttsPlaying) {
          this.stopTts();
        } else {
          this.startTtsFrom(this.ttsSentenceIndex >= 0 ? this.ttsSentenceIndex : 0);
        }
        return;
      }

      const rateBtn = target.closest<HTMLButtonElement>('[data-rs-tts-rate]');
      if (rateBtn?.dataset.rsTtsRate) {
        const nextRate = Number(rateBtn.dataset.rsTtsRate);
        if (Number.isFinite(nextRate)) {
          readingLibraryStore.savePreferences({ ttsRate: nextRate });
          this.render();
        }
        return;
      }

      const speakSentenceBtn = target.closest<HTMLElement>('[data-rs-speak-sentence]');
      if (speakSentenceBtn?.dataset.rsSpeakSentence !== undefined) {
        const sIdx = Number(speakSentenceBtn.dataset.rsSpeakSentence);
        if (Number.isInteger(sIdx)) {
          this.startTtsFrom(sIdx);
        }
        return;
      }

      // Click-to-tokenize word tap
      const tokenBtn = target.closest<HTMLElement>('[data-rs-token]');
      if (tokenBtn?.dataset.rsToken) {
        const tok = tokenBtn.dataset.rsToken;
        const sentIdx = Number(tokenBtn.dataset.rsSentenceIdx ?? -1);
        const sentenceText =
          this.activeChapterSentences.find((s) => s.index === sentIdx)?.text || tok;
        this.inspectToken(tok, sentenceText);
        return;
      }

      // Word Inspector actions
      if (target.closest('#btn-rs-close-inspector')) {
        this.selectedWord = null;
        this.renderInspectorOnly();
        return;
      }

      if (target.closest('#btn-rs-speak-word') && this.selectedWord) {
        speechEngine.speak(this.selectedWord.token, readingLibraryStore.getPreferences().ttsRate);
        return;
      }

      const statusBtn = target.closest<HTMLButtonElement>('[data-rs-set-status]');
      if (statusBtn?.dataset.rsSetStatus !== undefined && this.selectedWord) {
        const nextStatus = Number(statusBtn.dataset.rsSetStatus) as WordStatus;
        wordStatusStore.setStatus(this.selectedWord.token, nextStatus);
        this.selectedWord = { ...this.selectedWord, status: nextStatus };
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      if (target.closest('#btn-rs-save-fsrs') && this.selectedWord) {
        this.saveSelectedWordToFsrs();
      }
    });

    this.unsubWordStatus = wordStatusStore.subscribe(() => {
      if (this.isOpen && this.screen === 'reader') {
        if (this.selectedWord) {
          this.selectedWord = {
            ...this.selectedWord,
            status: wordStatusStore.getStatus(this.selectedWord.token)
          };
        }
        this.render();
      }
    });

    this.unsubLibrary = readingLibraryStore.subscribe(() => {
      if (this.isOpen && this.screen === 'library') {
        this.render();
      }
    });
  }

  public async open(
    options: { initialScreen?: StudioScreen; importTab?: ReadingImportTab; docId?: string } = {}
  ) {
    this.ensureBound();
    if (!this.modal) return;

    focusLayoutController.notifyOverlayOpened('reading-studio');
    this.isOpen = true;
    this.screen = options.initialScreen || 'library';
    this.backdrop?.classList.add('is-open');
    this.backdrop?.setAttribute('aria-hidden', 'false');
    this.modal.classList.add('is-open');
    this.modal.setAttribute('aria-hidden', 'false');

    // Hydrate IndexedDB & starter samples lazily on first open
    await readingLibraryStore.hydrate();
    if (options.docId && readingLibraryStore.getDocumentById(options.docId)) {
      this.openDocument(options.docId);
      return;
    }
    this.render(options.importTab);
  }

  public close() {
    this.stopTts();
    this.importerView.unmount();
    this.isOpen = false;
    this.selectedWord = null;
    this.showDisplayControls = false;
    this.showChapterDrawer = false;
    this.backdrop?.classList.remove('is-open');
    this.backdrop?.setAttribute('aria-hidden', 'true');
    this.modal?.classList.remove('is-open');
    this.modal?.setAttribute('aria-hidden', 'true');
  }

  public destroy() {
    this.close();
    this.unsubWordStatus?.();
    this.unsubLibrary?.();
  }

  private showToast(message: string) {
    this.toastMessage = message;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    const toastEl = this.modal?.querySelector<HTMLElement>('#rs-toast');
    if (toastEl) {
      toastEl.textContent = message;
      toastEl.classList.remove('hidden');
    }
    this.toastTimer = setTimeout(() => {
      this.toastMessage = '';
      const el = this.modal?.querySelector<HTMLElement>('#rs-toast');
      if (el) el.classList.add('hidden');
    }, 2400);
  }

  private openDocument(docId: string) {
    const doc = readingLibraryStore.getDocumentById(docId);
    if (!doc) return;
    this.stopTts();
    this.activeDocId = doc.id;
    this.activeChapterIndex = Math.max(
      0,
      Math.min(doc.chapters.length - 1, doc.progress?.chapterIndex || 0)
    );
    this.selectedWord = null;
    this.showChapterDrawer = false;
    this.screen = 'reader';
    void readingLibraryStore.updateProgress(doc.id, {
      chapterIndex: this.activeChapterIndex
    });
    this.render();
  }

  private goToChapter(nextIndex: number) {
    const doc = this.activeDocId ? readingLibraryStore.getDocumentById(this.activeDocId) : null;
    if (!doc) return;
    if (nextIndex < 0 || nextIndex >= doc.chapters.length) return;
    this.stopTts();
    this.activeChapterIndex = nextIndex;
    this.selectedWord = null;
    this.showChapterDrawer = false;
    void readingLibraryStore.updateProgress(doc.id, {
      chapterIndex: nextIndex,
      paragraphIndex: 0,
      scrollRatio: 0
    });
    this.render();
    const scrollEl = this.modal?.querySelector<HTMLElement>('#rs-reader-scroll');
    if (scrollEl) scrollEl.scrollTop = 0;
  }

  private inspectToken(token: string, sentenceText: string) {
    const entryRes = dictionaryEngine.getEntry(token);
    const formatted = entryRes.entry ? formatDictEntry(entryRes.entry, token) : null;
    const hsk = entryRes.entry?.hsk ?? resolveTokenHskLevel(token);
    const status = wordStatusStore.getStatus(token);
    const existingCard = mediaCardStore.getCard(token);

    this.selectedWord = {
      token,
      sentenceText,
      pinyin: formatted?.displayPinyin || entryRes.entry?.pinyin || '',
      meaning: formatted?.primarySummary || entryRes.entry?.meaning || 'Dictionary entry unavailable',
      hsk,
      status,
      savedToDeck: Boolean(existingCard)
    };

    if (speechEngine.getPreferences().autoSpeakOnTap) {
      speechEngine.speak(token, readingLibraryStore.getPreferences().ttsRate);
    }

    this.renderInspectorOnly();
  }

  private saveSelectedWordToFsrs() {
    if (!this.selectedWord) return;
    const doc = this.activeDocId ? readingLibraryStore.getDocumentById(this.activeDocId) : null;
    mediaCardStore.upsertCard({
      token: this.selectedWord.token,
      pinyin: this.selectedWord.pinyin,
      meaning: this.selectedWord.meaning,
      sentence: this.selectedWord.sentenceText,
      translation: '',
      clipStart: 0,
      clipEnd: 0,
      lessonTitle: doc ? `Reading · ${doc.title}` : 'Reading Studio'
    });
    this.selectedWord = { ...this.selectedWord, savedToDeck: true };
    soundEffects.play('success', true);
    this.renderInspectorOnly();
    this.showToast(`Saved “${this.selectedWord.token}” to FSRS Review deck`);
  }

  private startTtsFrom(sentenceIndex: number) {
    if (sentenceIndex < 0 || sentenceIndex >= this.activeChapterSentences.length) {
      this.stopTts();
      return;
    }
    this.ttsPlaying = true;
    this.ttsSentenceIndex = sentenceIndex;
    this.highlightActiveTtsSentence();

    const sentence = this.activeChapterSentences[sentenceIndex];
    const rate = readingLibraryStore.getPreferences().ttsRate;
    speechEngine.speak(sentence.text, rate, () => {
      if (!this.ttsPlaying) return;
      const next = sentenceIndex + 1;
      if (next < this.activeChapterSentences.length) {
        this.startTtsFrom(next);
      } else {
        this.stopTts();
      }
    });
  }

  private stopTts() {
    this.ttsPlaying = false;
    this.ttsSentenceIndex = -1;
    speechEngine.stop();
    this.highlightActiveTtsSentence();
  }

  private highlightActiveTtsSentence() {
    if (!this.modal) return;
    const toggleBtn = this.modal.querySelector<HTMLButtonElement>('#btn-rs-tts-toggle');
    if (toggleBtn) {
      toggleBtn.textContent = this.ttsPlaying ? 'Pause' : 'Listen';
      toggleBtn.setAttribute('aria-pressed', String(this.ttsPlaying));
    }
    this.modal.querySelectorAll<HTMLElement>('[data-rs-sentence]').forEach((el) => {
      const idx = Number(el.dataset.rsSentence);
      el.classList.toggle('is-tts-active', this.ttsPlaying && idx === this.ttsSentenceIndex);
    });
  }

  private renderInspectorOnly() {
    const host = this.modal?.querySelector<HTMLElement>('#rs-word-inspector-host');
    if (host) {
      host.innerHTML = this.renderWordInspectorHtml();
    }
    // Sync active token outline
    this.modal?.querySelectorAll<HTMLElement>('[data-rs-token]').forEach((el) => {
      el.classList.toggle('is-selected', Boolean(this.selectedWord && el.dataset.rsToken === this.selectedWord.token));
    });
  }

  private renderWordInspectorHtml(): string {
    if (!this.selectedWord) return '';
    const w = this.selectedWord;

    return `
      <div id="rs-word-inspector" class="rs-inspector" role="region" aria-label="Word details">
        <div class="rs-inspector-top">
          <div class="rs-inspector-head">
            <span class="rs-inspector-hanzi">${escapeHtml(w.token)}</span>
            ${w.pinyin ? `<span class="rs-inspector-pinyin">${escapeHtml(w.pinyin)}</span>` : ''}
            ${w.hsk ? `<span class="rs-inspector-hsk">HSK ${w.hsk}</span>` : ''}
          </div>
          <div class="rs-inspector-top-actions">
            <button id="btn-rs-speak-word" type="button" class="rs-btn rs-btn-sm" aria-label="Pronounce word">Speak</button>
            <button id="btn-rs-close-inspector" type="button" class="rs-btn rs-btn-sm" aria-label="Close word details">Close</button>
          </div>
        </div>
        <p class="rs-inspector-meaning">${escapeHtml(w.meaning)}</p>
        <div class="rs-inspector-footer">
          <div class="rs-segmented" role="group" aria-label="Word familiarity">
            <button type="button" class="rs-seg-btn ${w.status === 0 ? 'is-active' : ''}" data-rs-set-status="0">New</button>
            <button type="button" class="rs-seg-btn ${w.status === 1 || w.status === 2 ? 'is-active' : ''}" data-rs-set-status="1">Learning</button>
            <button type="button" class="rs-seg-btn ${w.status === 3 ? 'is-active' : ''}" data-rs-set-status="3">Known</button>
          </div>
          <button
            id="btn-rs-save-fsrs"
            type="button"
            class="rs-btn ${w.savedToDeck ? '' : 'rs-btn-primary'} rs-btn-sm"
          >${w.savedToDeck ? 'Saved in FSRS ✓' : '+ Save to FSRS Review'}</button>
        </div>
      </div>
    `;
  }

  private renderLibraryScreen(): string {
    const docs = readingLibraryStore.getDocuments();

    const cardsHtml = docs
      .map((doc) => {
        const fit = analyzeReadingStudyFit(doc.chapters);
        const chapterCount = doc.chapters.length;
        const progressPct =
          chapterCount > 1
            ? Math.round(((doc.progress.chapterIndex + (doc.progress.scrollRatio || 0)) / chapterCount) * 100)
            : Math.round((doc.progress.scrollRatio || 0) * 100);
        const sourceLabel = SOURCE_KIND_LABELS[doc.sourceKind] || 'Text';

        return `
          <div class="rs-doc-card" data-rs-doc-card="${escapeHtml(doc.id)}">
            <div class="rs-doc-card-main" data-rs-open-doc="${escapeHtml(doc.id)}" role="button" tabindex="0">
              <div class="rs-doc-kicker">
                <span>${escapeHtml(sourceLabel)}</span>
                <span class="rs-meta-sep" aria-hidden="true">·</span>
                <span>${escapeHtml(doc.stats.hskBand)}</span>
                <span class="rs-meta-sep" aria-hidden="true">·</span>
                <span class="tabular-nums">${fit.knownPercent}% Known</span>
                <span class="rs-meta-sep" aria-hidden="true">·</span>
                <span class="tabular-nums">${doc.stats.estimatedMinutes} min</span>
                ${doc.isStarter ? `<span class="rs-meta-sep" aria-hidden="true">·</span><span>Starter Sample</span>` : ''}
              </div>
              <div class="rs-doc-title">${escapeHtml(doc.title)}</div>
              <div class="rs-doc-submeta tabular-nums">
                ${doc.author ? `${escapeHtml(doc.author)} · ` : ''}${doc.stats.hanziCount} Hanzi · ${fit.iPlusOneCount} i+1 sentences · ${progressPct}% read
              </div>
            </div>
            <div class="rs-doc-card-actions">
              <button type="button" class="rs-btn rs-btn-primary rs-btn-sm" data-rs-open-doc="${escapeHtml(doc.id)}">
                ${progressPct > 0 ? 'Resume' : 'Read'}
              </button>
              ${
                !doc.isStarter
                  ? `<button type="button" class="rs-btn rs-btn-sm rs-btn-danger" data-rs-delete-doc="${escapeHtml(doc.id)}" aria-label="Delete ${escapeHtml(doc.title)}">Delete</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    return `
      <div class="rs-header">
        <div class="rs-header-left">
          <h1 id="reading-studio-title" class="rs-title">Reading &amp; OCR Studio</h1>
        </div>
        <div class="rs-header-right">
          <button id="btn-rs-open-import" type="button" class="rs-btn rs-btn-primary">+ Import</button>
          <button id="btn-close-reading-studio" type="button" class="rs-btn" aria-label="Close Reading Studio">Close</button>
        </div>
      </div>
      <div class="rs-library-body">
        <div class="rs-library-intro">
          <p class="rs-section-subtext">Tap any starter text below or import your own EPUB, PDF, web article, or photo/manga scan for click-to-tokenize reading.</p>
        </div>
        <div class="rs-doc-list" id="rs-doc-list">
          ${
            cardsHtml ||
            `<div class="rs-empty">No reading documents yet. Tap + Import to add an EPUB, PDF, article, or OCR scan.</div>`
          }
        </div>
      </div>
    `;
  }

  private renderReaderScreen(doc: ReadingDocument, prefs: ReadingPreferences): string {
    const chapter = doc.chapters[this.activeChapterIndex] || doc.chapters[0];
    this.activeChapterParagraphs = tokenizeReadingChapter(chapter);
    this.activeChapterSentences = this.activeChapterParagraphs.flatMap((p) => p.sentences);
    const fit = analyzeReadingStudyFit(doc.chapters);

    const paragraphsHtml = this.activeChapterParagraphs
      .map((para) => {
        const sentencesHtml = para.sentences
          .map((sent) => {
            const tokensHtml = sent.tokens
              .map((tok) => {
                if (!tok.isHanzi) {
                  return `<span class="rs-punct">${escapeHtml(tok.text)}</span>`;
                }
                const showRuby =
                  Boolean(tok.pinyin) &&
                  (prefs.rubyMode === 'all' || (prefs.rubyMode === 'unknown' && tok.isUnknown));
                const statusClass =
                  tok.status === 3 || tok.status === 4
                    ? 'is-known'
                    : tok.status === 1 || tok.status === 2
                      ? 'is-learning'
                      : 'is-unknown';
                const selectedClass =
                  this.selectedWord && this.selectedWord.token === tok.text ? 'is-selected' : '';

                const inner = showRuby
                  ? `<ruby>${escapeHtml(tok.text)}<rt class="rs-rt">${escapeHtml(tok.pinyin)}</rt></ruby>`
                  : escapeHtml(tok.text);

                return `<button type="button" class="rs-token ${statusClass} ${selectedClass}" data-rs-token="${escapeHtml(tok.text)}" data-rs-sentence-idx="${sent.index}">${inner}</button>`;
              })
              .join('');

            const iPlusClass =
              prefs.highlightIPlusOne && sent.isIPlusOne ? 'is-iplus1' : '';
            const ttsClass =
              this.ttsPlaying && this.ttsSentenceIndex === sent.index ? 'is-tts-active' : '';

            return `<span class="rs-sentence ${iPlusClass} ${ttsClass}" data-rs-sentence="${sent.index}" data-rs-iplus1="${sent.isIPlusOne ? 'true' : 'false'}">${tokensHtml}<button type="button" class="rs-sent-listen-btn" data-rs-speak-sentence="${sent.index}" aria-label="Listen to sentence" title="Listen to sentence">🔊</button></span>`;
          })
          .join(' ');

        return `<p class="rs-paragraph" data-rs-para="${para.paragraphIndex}">${sentencesHtml}</p>`;
      })
      .join('');

    const displayDrawerHtml = this.showDisplayControls
      ? `
        <div id="rs-display-controls" class="rs-controls-drawer">
          <div class="rs-control-group">
            <span class="rs-control-label">Theme</span>
            <div class="rs-segmented">
              <button type="button" class="rs-seg-btn ${prefs.theme === 'daylight' ? 'is-active' : ''}" data-rs-theme="daylight">Daylight</button>
              <button type="button" class="rs-seg-btn ${prefs.theme === 'sepia' ? 'is-active' : ''}" data-rs-theme="sepia">Sepia</button>
              <button type="button" class="rs-seg-btn ${prefs.theme === 'dark' ? 'is-active' : ''}" data-rs-theme="dark">Dark</button>
            </div>
          </div>
          <div class="rs-control-group">
            <span class="rs-control-label">Text Size</span>
            <div class="rs-segmented">
              <button type="button" class="rs-seg-btn ${prefs.fontSize === 'sm' ? 'is-active' : ''}" data-rs-size="sm">S</button>
              <button type="button" class="rs-seg-btn ${prefs.fontSize === 'md' ? 'is-active' : ''}" data-rs-size="md">M</button>
              <button type="button" class="rs-seg-btn ${prefs.fontSize === 'lg' ? 'is-active' : ''}" data-rs-size="lg">L</button>
              <button type="button" class="rs-seg-btn ${prefs.fontSize === 'xl' ? 'is-active' : ''}" data-rs-size="xl">XL</button>
            </div>
          </div>
          <div class="rs-control-group">
            <span class="rs-control-label">Ruby Pinyin</span>
            <div class="rs-segmented">
              <button type="button" class="rs-seg-btn ${prefs.rubyMode === 'off' ? 'is-active' : ''}" data-rs-ruby="off">Off</button>
              <button type="button" class="rs-seg-btn ${prefs.rubyMode === 'unknown' ? 'is-active' : ''}" data-rs-ruby="unknown">Unknown Only</button>
              <button type="button" class="rs-seg-btn ${prefs.rubyMode === 'all' ? 'is-active' : ''}" data-rs-ruby="all">All</button>
            </div>
          </div>
          <div class="rs-control-group">
            <span class="rs-control-label">Speech Speed</span>
            <div class="rs-segmented">
              <button type="button" class="rs-seg-btn ${prefs.ttsRate === 0.75 ? 'is-active' : ''}" data-rs-tts-rate="0.75">0.75×</button>
              <button type="button" class="rs-seg-btn ${prefs.ttsRate === 1.0 ? 'is-active' : ''}" data-rs-tts-rate="1">1.0×</button>
              <button type="button" class="rs-seg-btn ${prefs.ttsRate === 1.25 ? 'is-active' : ''}" data-rs-tts-rate="1.25">1.25×</button>
            </div>
          </div>
          <div class="rs-control-group">
            <button id="btn-rs-toggle-iplus1" type="button" class="rs-btn rs-btn-sm ${prefs.highlightIPlusOne ? 'rs-btn-primary' : ''}" aria-pressed="${prefs.highlightIPlusOne}">
              i+1 Highlight: ${prefs.highlightIPlusOne ? 'On' : 'Off'}
            </button>
          </div>
        </div>
      `
      : '';

    const chapterDrawerHtml = this.showChapterDrawer
      ? `
        <div id="rs-chapter-drawer" class="rs-chapter-drawer">
          <div class="rs-chapter-drawer-title">Chapters (${doc.chapters.length})</div>
          <div class="rs-chapter-list">
            ${doc.chapters
              .map(
                (ch, idx) => `
              <button type="button" class="rs-chapter-item ${idx === this.activeChapterIndex ? 'is-active' : ''}" data-rs-chapter-idx="${idx}">
                ${escapeHtml(ch.title)}
              </button>
            `
              )
              .join('')}
          </div>
        </div>
      `
      : '';

    return `
      <div class="rs-header">
        <div class="rs-header-left">
          <button id="btn-rs-back-library" type="button" class="rs-btn rs-btn-sm">Library</button>
          <div class="rs-reader-heading">
            <h1 id="reading-studio-title" class="rs-reader-title">${escapeHtml(doc.title)}</h1>
            <div class="rs-reader-stats tabular-nums" id="rs-reader-live-stats">
              <span>${fit.knownPercent}% Known</span>
              <span class="rs-meta-sep" aria-hidden="true">·</span>
              <span>${fit.iPlusOneCount} i+1</span>
              <span class="rs-meta-sep" aria-hidden="true">·</span>
              <span>${escapeHtml(fit.estimatedHskBand)}</span>
            </div>
          </div>
        </div>
        <div class="rs-header-right">
          ${
            doc.chapters.length > 1
              ? `<button id="btn-rs-toggle-chapters" type="button" class="rs-btn rs-btn-sm" aria-expanded="${this.showChapterDrawer}">Chapters</button>`
              : ''
          }
          <button id="btn-rs-tts-toggle" type="button" class="rs-btn rs-btn-sm" aria-pressed="${this.ttsPlaying}">
            ${this.ttsPlaying ? 'Pause' : 'Listen'}
          </button>
          <button id="btn-rs-toggle-display" type="button" class="rs-btn rs-btn-sm" aria-expanded="${this.showDisplayControls}">Aa</button>
          <button id="btn-close-reading-studio" type="button" class="rs-btn rs-btn-sm" aria-label="Close Reading Studio">Close</button>
        </div>
      </div>

      ${displayDrawerHtml}
      ${chapterDrawerHtml}

      <div id="rs-reader-scroll" class="rs-reader-scroll rs-size-${prefs.fontSize} ${prefs.rubyMode !== 'off' ? 'has-ruby' : ''}">
        <article class="rs-article-canvas">
          <header class="rs-chapter-header">
            <h2 class="rs-chapter-title">${escapeHtml(chapter.title)}</h2>
            ${
              doc.sourceUrl
                ? `<a href="${escapeHtml(doc.sourceUrl)}" target="_blank" rel="noopener noreferrer" class="rs-source-link">Original source</a>`
                : ''
            }
          </header>
          <div class="rs-prose" id="rs-prose">
            ${paragraphsHtml}
          </div>

          ${
            doc.chapters.length > 1
              ? `<nav class="rs-chapter-nav" aria-label="Chapter navigation">
                  <button id="btn-rs-prev-chapter" type="button" class="rs-btn" ${this.activeChapterIndex === 0 ? 'disabled' : ''}>Previous</button>
                  <span class="rs-chapter-counter tabular-nums">Chapter ${this.activeChapterIndex + 1} of ${doc.chapters.length}</span>
                  <button id="btn-rs-next-chapter" type="button" class="rs-btn" ${this.activeChapterIndex >= doc.chapters.length - 1 ? 'disabled' : ''}>Next</button>
                </nav>`
              : ''
          }
        </article>
      </div>

      <div id="rs-word-inspector-host">
        ${this.renderWordInspectorHtml()}
      </div>
    `;
  }

  private render(importTab?: ReadingImportTab) {
    if (!this.modal) return;
    const prefs = readingLibraryStore.getPreferences();
    this.modal.dataset.rsTheme = prefs.theme;

    if (this.screen === 'import') {
      this.modal.innerHTML = `
        <div class="rs-shell">
          <div class="rs-header">
            <div class="rs-header-left">
              <h1 id="reading-studio-title" class="rs-title">Import to Reading Studio</h1>
            </div>
            <div class="rs-header-right">
              <button id="btn-close-reading-studio" type="button" class="rs-btn" aria-label="Close Reading Studio">Close</button>
            </div>
          </div>
          <div id="rs-importer-host" class="rs-library-body"></div>
          <div id="rs-toast" class="rs-toast ${this.toastMessage ? '' : 'hidden'}" role="status" aria-live="polite">${escapeHtml(this.toastMessage)}</div>
        </div>
      `;
      const host = this.modal.querySelector<HTMLElement>('#rs-importer-host');
      if (host) {
        this.importerView.mount(host, importTab || 'file-text');
      }
      return;
    }

    if (this.screen === 'reader' && this.activeDocId) {
      const doc = readingLibraryStore.getDocumentById(this.activeDocId);
      if (doc) {
        this.modal.innerHTML = `
          <div class="rs-shell">
            ${this.renderReaderScreen(doc, prefs)}
            <div id="rs-toast" class="rs-toast ${this.toastMessage ? '' : 'hidden'}" role="status" aria-live="polite">${escapeHtml(this.toastMessage)}</div>
          </div>
        `;
        const scrollEl = this.modal.querySelector<HTMLElement>('#rs-reader-scroll');
        if (scrollEl) {
          scrollEl.addEventListener('scroll', () => {
            const maxScroll = Math.max(1, scrollEl.scrollHeight - scrollEl.clientHeight);
            const ratio = Math.max(0, Math.min(1, scrollEl.scrollTop / maxScroll));
            this.saveScrollDebounced(doc.id, this.activeChapterIndex, ratio);
          });
        }
        return;
      }
    }

    this.screen = 'library';
    this.modal.innerHTML = `
      <div class="rs-shell">
        ${this.renderLibraryScreen()}
        <div id="rs-toast" class="rs-toast ${this.toastMessage ? '' : 'hidden'}" role="status" aria-live="polite">${escapeHtml(this.toastMessage)}</div>
      </div>
    `;
  }
}

export const readingStudioView = new ReadingStudioViewController();
