/**
 * PURPOSE: Phase 61 — Isolated Reading & OCR Universal Content Importer View.
 * WHY THIS EXISTS: Hosts the 3-tab Reading Import experience (Paste / EPUB / PDF / TXT,
 *                  Web Article URL, and Photo / Manga OCR with pre-save review, rotation,
 *                  scanned-PDF fallback, and live Study Fit preview) cleanly separated from
 *                  zero-DOM parsers under js/engine/.
 */

import { importWebArticleFromUrl } from '../engine/articleImporter.ts';
import { buildReadingDocumentFromText, parseEpubBytes } from '../engine/epubImporter.ts';
import {
  buildReadingDocumentFromOcr,
  runImageOcr,
  type OcrLanguage
} from '../engine/ocrEngine.ts';
import { analyzeReadingStudyFit } from '../engine/readingTokenizer.ts';
import type { ReadingDocument } from '../engine/readingTypes.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import type { StudyFitReport } from '../engine/studyFitAnalyzer.ts';

export type ReadingImportTab = 'file-text' | 'article' | 'ocr';

export interface ReadingImporterCallbacks {
  onImportComplete: (doc: ReadingDocument) => Promise<void> | void;
  onCancel: () => void;
}

export class ReadingImporterView {
  private hostEl: HTMLElement | null = null;
  private boundHostEl: HTMLElement | null = null;
  private callbacks: ReadingImporterCallbacks;
  private activeTab: ReadingImportTab = 'file-text';

  // Paste / File state
  private docTitle = '';
  private pastedText = '';
  private pendingFileDoc: ReadingDocument | null = null;
  private scannedPdfBytes: Uint8Array | null = null;
  private scannedPdfTitle = '';
  private scannedPdfPages = 0;

  // Article URL state
  private articleUrl = '';
  private articleDoc: ReadingDocument | null = null;
  private articleSuggestPaste = false;

  // OCR state
  private ocrLang: OcrLanguage = 'chi_sim';
  private ocrTitle = '';
  private ocrImageBlob: Blob | null = null;
  private ocrPreviewUrl = '';
  private ocrRotationDeg = 0;
  private ocrExtractedText = '';
  private ocrProgressPct = 0;
  private ocrProgressLabel = '';
  private ocrRunning = false;

  // Shared status
  private busyMessage = '';
  private errorMessage = '';
  private pasteListener: ((e: ClipboardEvent) => void) | null = null;

  constructor(callbacks: ReadingImporterCallbacks) {
    this.callbacks = callbacks;
  }

  public mount(hostEl: HTMLElement, initialTab: ReadingImportTab = 'file-text') {
    this.hostEl = hostEl;
    this.activeTab = initialTab;
    this.errorMessage = '';
    this.busyMessage = '';
    this.bindEvents();
    this.render();
  }

  public unmount() {
    if (this.pasteListener) {
      document.removeEventListener('paste', this.pasteListener);
      this.pasteListener = null;
    }
    this.boundHostEl = null;
    this.revokePreviewUrl();
  }

  private revokePreviewUrl() {
    if (this.ocrPreviewUrl) {
      try {
        URL.revokeObjectURL(this.ocrPreviewUrl);
      } catch {
        // Ignore
      }
      this.ocrPreviewUrl = '';
    }
  }

  private bindEvents() {
    if (!this.hostEl || this.boundHostEl === this.hostEl) return;
    this.boundHostEl = this.hostEl;

    this.hostEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;

      const tabBtn = target.closest<HTMLButtonElement>('[data-rs-import-tab]');
      if (tabBtn?.dataset.rsImportTab) {
        this.activeTab = tabBtn.dataset.rsImportTab as ReadingImportTab;
        this.errorMessage = '';
        this.render();
        return;
      }

      if (target.closest('#btn-rs-import-cancel')) {
        this.callbacks.onCancel();
        return;
      }

      if (target.closest('#btn-rs-pick-file')) {
        this.hostEl?.querySelector<HTMLInputElement>('#input-rs-doc-file')?.click();
        return;
      }

      if (target.closest('#btn-rs-scanned-pdf-ocr')) {
        void this.handleScannedPdfToOcr();
        return;
      }

      if (target.closest('#btn-rs-fetch-article')) {
        void this.handleFetchArticle();
        return;
      }

      if (target.closest('#btn-rs-switch-to-paste')) {
        this.activeTab = 'file-text';
        this.errorMessage = '';
        this.articleSuggestPaste = false;
        this.render();
        return;
      }

      const ocrLangBtn = target.closest<HTMLButtonElement>('[data-rs-ocr-lang]');
      if (ocrLangBtn?.dataset.rsOcrLang) {
        this.ocrLang = ocrLangBtn.dataset.rsOcrLang === 'chi_tra' ? 'chi_tra' : 'chi_sim';
        this.render();
        return;
      }

      if (target.closest('#btn-rs-pick-image')) {
        this.hostEl?.querySelector<HTMLInputElement>('#input-rs-ocr-file')?.click();
        return;
      }

      if (target.closest('#btn-rs-capture-camera')) {
        this.hostEl?.querySelector<HTMLInputElement>('#input-rs-ocr-camera')?.click();
        return;
      }

      if (target.closest('#btn-rs-ocr-rotate')) {
        this.ocrRotationDeg = (this.ocrRotationDeg + 90) % 360;
        this.render();
        return;
      }

      if (target.closest('#btn-rs-run-ocr')) {
        void this.handleRunOcr();
        return;
      }

      if (target.closest('#btn-rs-save-open')) {
        void this.handleSaveAndOpen();
      }
    });

    this.hostEl.addEventListener('change', (e) => {
      const target = e.target as HTMLInputElement | null;
      if (!target) return;
      if (target.id === 'input-rs-doc-file' && target.files?.[0]) {
        void this.handleDocFileSelected(target.files[0]);
        target.value = '';
        return;
      }
      if ((target.id === 'input-rs-ocr-file' || target.id === 'input-rs-ocr-camera') && target.files?.[0]) {
        this.handleOcrImageSelected(target.files[0]);
        target.value = '';
      }
    });

    this.hostEl.addEventListener('input', (e) => {
      const target = e.target as HTMLInputElement | HTMLTextAreaElement | null;
      if (!target) return;
      if (target.id === 'input-rs-title') {
        this.docTitle = target.value;
        this.updateSaveButtonAndPreview();
      } else if (target.id === 'input-rs-paste-text') {
        this.pastedText = target.value;
        this.pendingFileDoc = null;
        this.scannedPdfBytes = null;
        this.updateSaveButtonAndPreview();
      } else if (target.id === 'input-rs-article-url') {
        this.articleUrl = target.value;
      } else if (target.id === 'input-rs-ocr-title') {
        this.ocrTitle = target.value;
      } else if (target.id === 'input-rs-ocr-text') {
        this.ocrExtractedText = target.value;
        this.updateSaveButtonAndPreview();
      }
    });

    // Clipboard image paste support when OCR tab is open
    if (!this.pasteListener) {
      this.pasteListener = (e: ClipboardEvent) => {
        if (this.activeTab !== 'ocr' || !this.hostEl?.offsetParent) return;
        const items = e.clipboardData?.items;
        if (!items) return;
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          if (item.type && item.type.startsWith('image/')) {
            const blob = item.getAsFile();
            if (blob) {
              e.preventDefault();
              this.handleOcrImageSelected(blob);
              return;
            }
          }
        }
      };
      document.addEventListener('paste', this.pasteListener);
    }
  }

  private async handleDocFileSelected(file: File) {
    this.errorMessage = '';
    this.scannedPdfBytes = null;
    this.pendingFileDoc = null;
    const name = file.name || 'Document';
    const lower = name.toLowerCase();

    try {
      if (lower.endsWith('.epub')) {
        this.busyMessage = `Extracting chapters from ${name}...`;
        this.render();
        const buf = await file.arrayBuffer();
        const doc = parseEpubBytes(buf, name);
        this.pendingFileDoc = doc;
        this.docTitle = doc.title;
        this.pastedText = '';
        this.busyMessage = '';
        this.render();
        return;
      }

      if (lower.endsWith('.pdf')) {
        this.busyMessage = `Reading PDF pages from ${name}...`;
        this.render();
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        const { extractPdfDocument } = await import('../engine/pdfImporter.ts');
        const res = await extractPdfDocument(bytes, name, (page, total) => {
          this.busyMessage = `Extracting PDF page ${page} of ${total}...`;
          const statusEl = this.hostEl?.querySelector<HTMLElement>('#rs-import-busy');
          if (statusEl) statusEl.textContent = this.busyMessage;
        });
        this.busyMessage = '';

        if (res.looksScanned || !res.document) {
          this.scannedPdfBytes = bytes;
          this.scannedPdfTitle = res.title;
          this.scannedPdfPages = res.pageCount;
          this.pendingFileDoc = null;
          this.render();
          return;
        }

        this.pendingFileDoc = res.document;
        this.docTitle = res.document.title;
        this.pastedText = '';
        this.render();
        return;
      }

      // Plain .txt / .md fallback
      const text = await file.text();
      this.pastedText = text;
      this.docTitle = name.replace(/\.(txt|md|markdown)$/i, '').trim();
      this.busyMessage = '';
      this.render();
    } catch (err) {
      this.busyMessage = '';
      this.errorMessage =
        err instanceof Error ? err.message : 'Unable to parse that file. Try another document or paste text.';
      this.render();
    }
  }

  private async handleScannedPdfToOcr() {
    if (!this.scannedPdfBytes) return;
    this.errorMessage = '';
    this.busyMessage = 'Rendering PDF page 1 for Mandarin OCR...';
    this.render();
    try {
      const { renderPdfPageToImageBlob } = await import('../engine/pdfImporter.ts');
      const pngBlob = await renderPdfPageToImageBlob(this.scannedPdfBytes, 1, 1.8);
      this.busyMessage = '';
      this.activeTab = 'ocr';
      this.ocrTitle = this.scannedPdfTitle || 'Scanned PDF Page 1';
      this.handleOcrImageSelected(pngBlob);
      await this.handleRunOcr();
    } catch (err) {
      this.busyMessage = '';
      this.errorMessage =
        err instanceof Error ? err.message : 'Unable to render scanned PDF page for OCR.';
      this.render();
    }
  }

  private async handleFetchArticle() {
    const url = this.articleUrl.trim();
    if (!url) {
      this.errorMessage = 'Paste an https:// article link to fetch.';
      this.render();
      return;
    }
    this.errorMessage = '';
    this.articleSuggestPaste = false;
    this.articleDoc = null;
    this.busyMessage = 'Extracting clean article text...';
    this.render();

    const res = await importWebArticleFromUrl(url);
    this.busyMessage = '';

    if (!res.ok) {
      const fail = res as { ok: false; error: string; suggestPaste: boolean };
      this.errorMessage = fail.error;
      this.articleSuggestPaste = fail.suggestPaste;
      this.render();
      return;
    }

    this.articleDoc = res.document;
    this.render();
  }

  private handleOcrImageSelected(blob: Blob) {
    this.revokePreviewUrl();
    this.ocrImageBlob = blob;
    this.ocrRotationDeg = 0;
    this.errorMessage = '';
    this.ocrProgressPct = 0;
    this.ocrProgressLabel = '';
    try {
      this.ocrPreviewUrl = URL.createObjectURL(blob);
    } catch {
      this.ocrPreviewUrl = '';
    }
    if (!this.ocrTitle && 'name' in blob && typeof (blob as File).name === 'string') {
      this.ocrTitle = (blob as File).name.replace(/\.[^.]+$/, '').trim();
    }
    this.render();
  }

  private async getRotatedOcrBlob(blob: Blob, deg: number): Promise<Blob> {
    if (deg % 360 === 0 || typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
      return blob;
    }
    try {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      const swap = deg % 180 !== 0;
      canvas.width = swap ? bitmap.height : bitmap.width;
      canvas.height = swap ? bitmap.width : bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return blob;
      ctx.translate(canvas.width / 2, canvas.height / 2);
      ctx.rotate((deg * Math.PI) / 180);
      ctx.drawImage(bitmap, -bitmap.width / 2, -bitmap.height / 2);
      const out = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      bitmap.close();
      return out || blob;
    } catch {
      return blob;
    }
  }

  private async handleRunOcr() {
    if (!this.ocrImageBlob || this.ocrRunning) return;
    this.ocrRunning = true;
    this.errorMessage = '';
    this.ocrProgressPct = 5;
    this.ocrProgressLabel = 'Starting Mandarin OCR...';
    this.render();

    try {
      const preparedBlob = await this.getRotatedOcrBlob(this.ocrImageBlob, this.ocrRotationDeg);
      const result = await runImageOcr(preparedBlob, {
        lang: this.ocrLang,
        onProgress: (pct, label) => {
          this.ocrProgressPct = pct;
          this.ocrProgressLabel = label;
          const bar = this.hostEl?.querySelector<HTMLElement>('#rs-ocr-progress-fill');
          const lbl = this.hostEl?.querySelector<HTMLElement>('#rs-ocr-progress-label');
          if (bar) bar.style.width = `${pct}%`;
          if (lbl) lbl.textContent = label;
        }
      });

      this.ocrRunning = false;
      this.ocrExtractedText = result.text;
      if (!result.text.trim()) {
        this.errorMessage =
          'No Mandarin text was detected in this image. Try rotating, cropping closer, or switching Simplified/Traditional.';
      }
      this.render();
    } catch (err) {
      this.ocrRunning = false;
      this.errorMessage =
        err instanceof Error ? err.message : 'OCR failed — check connection for language pack or paste text directly.';
      this.render();
    }
  }

  private buildPreviewDocument(): ReadingDocument | null {
    try {
      if (this.activeTab === 'file-text') {
        if (this.pendingFileDoc) {
          return this.docTitle.trim()
            ? { ...this.pendingFileDoc, title: this.docTitle.trim().slice(0, 180) }
            : this.pendingFileDoc;
        }
        if (this.pastedText.trim().length > 0) {
          return buildReadingDocumentFromText(this.pastedText, {
            title: this.docTitle.trim() || undefined,
            sourceKind: 'text'
          });
        }
        return null;
      }

      if (this.activeTab === 'article') {
        return this.articleDoc;
      }

      if (this.activeTab === 'ocr') {
        if (this.ocrExtractedText.trim().length > 0) {
          return buildReadingDocumentFromOcr(
            this.ocrExtractedText,
            this.ocrTitle.trim() || 'OCR Reading Scan'
          );
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  private renderStudyFitPreviewHtml(doc: ReadingDocument | null): string {
    if (!doc) return '';
    const fit: StudyFitReport = analyzeReadingStudyFit(doc.chapters);
    const verdictClass =
      fit.verdict === 'i+1 Sweet Spot'
        ? 'rs-fit-sweet'
        : fit.verdict === 'Comfortable Review'
          ? 'rs-fit-comfort'
          : fit.verdict === 'Not Mandarin'
            ? 'rs-fit-warn'
            : 'rs-fit-stretch';

    return `
      <div class="rs-study-fit-preview" id="rs-import-study-fit">
        <div class="rs-study-fit-row">
          <span class="rs-fit-verdict ${verdictClass}">${escapeHtml(fit.verdict)}</span>
          <span class="rs-meta-sep" aria-hidden="true">·</span>
          <span class="tabular-nums">${fit.knownPercent}% Known</span>
          <span class="rs-meta-sep" aria-hidden="true">·</span>
          <span class="tabular-nums">${fit.iPlusOneCount} i+1 sentences</span>
          <span class="rs-meta-sep" aria-hidden="true">·</span>
          <span>${escapeHtml(fit.estimatedHskBand)}</span>
          <span class="rs-meta-sep" aria-hidden="true">·</span>
          <span class="tabular-nums">${doc.stats.hanziCount} Hanzi</span>
          <span class="rs-meta-sep" aria-hidden="true">·</span>
          <span class="tabular-nums">${doc.chapters.length} ${doc.chapters.length === 1 ? 'section' : 'chapters'}</span>
        </div>
        ${fit.warning ? `<p class="rs-fit-warning">${escapeHtml(fit.warning)}</p>` : ''}
      </div>
    `;
  }

  private updateSaveButtonAndPreview() {
    if (!this.hostEl) return;
    const previewDoc = this.buildPreviewDocument();
    const previewHost = this.hostEl.querySelector<HTMLElement>('#rs-import-preview-host');
    if (previewHost) {
      previewHost.innerHTML = this.renderStudyFitPreviewHtml(previewDoc);
    }
    const saveBtn = this.hostEl.querySelector<HTMLButtonElement>('#btn-rs-save-open');
    if (saveBtn) {
      saveBtn.disabled = !previewDoc || this.ocrRunning || Boolean(this.busyMessage);
    }
  }

  private resetFormState() {
    this.docTitle = '';
    this.pastedText = '';
    this.pendingFileDoc = null;
    this.scannedPdfBytes = null;
    this.scannedPdfTitle = '';
    this.scannedPdfPages = 0;
    this.articleUrl = '';
    this.articleDoc = null;
    this.articleSuggestPaste = false;
    this.ocrTitle = '';
    this.ocrImageBlob = null;
    this.ocrRotationDeg = 0;
    this.ocrExtractedText = '';
    this.ocrProgressPct = 0;
    this.ocrProgressLabel = '';
    this.errorMessage = '';
    this.busyMessage = '';
    this.revokePreviewUrl();
  }

  private async handleSaveAndOpen() {
    const doc = this.buildPreviewDocument();
    if (!doc) {
      this.errorMessage = 'Add text, upload a document, fetch an article, or run OCR first.';
      this.render();
      return;
    }
    this.resetFormState();
    await this.callbacks.onImportComplete(doc);
  }

  private render() {
    if (!this.hostEl) return;
    const previewDoc = this.buildPreviewDocument();
    const canSave = Boolean(previewDoc) && !this.ocrRunning && !this.busyMessage;

    this.hostEl.innerHTML = `
      <div class="rs-importer-shell">
        <div class="rs-importer-header">
          <div>
            <h2 class="rs-section-heading">Import Mandarin Reading</h2>
            <p class="rs-section-subtext">EPUB books, PDF documents, HTTPS web articles, photos/manga OCR, or pasted text.</p>
          </div>
          <button id="btn-rs-import-cancel" type="button" class="rs-btn">Back to Library</button>
        </div>

        <div class="rs-segmented" role="tablist" aria-label="Import source">
          <button
            type="button"
            role="tab"
            class="rs-seg-btn ${this.activeTab === 'file-text' ? 'is-active' : ''}"
            data-rs-import-tab="file-text"
            aria-selected="${this.activeTab === 'file-text'}"
          >Paste / File (.epub, .pdf, .txt)</button>
          <button
            type="button"
            role="tab"
            class="rs-seg-btn ${this.activeTab === 'article' ? 'is-active' : ''}"
            data-rs-import-tab="article"
            aria-selected="${this.activeTab === 'article'}"
          >Web Article URL</button>
          <button
            type="button"
            role="tab"
            class="rs-seg-btn ${this.activeTab === 'ocr' ? 'is-active' : ''}"
            data-rs-import-tab="ocr"
            aria-selected="${this.activeTab === 'ocr'}"
          >Photo / Manga OCR</button>
        </div>

        ${
          this.busyMessage
            ? `<div id="rs-import-busy" class="rs-notice" role="status">${escapeHtml(this.busyMessage)}</div>`
            : ''
        }

        ${
          this.errorMessage
            ? `<div id="rs-import-error" class="rs-notice rs-notice-error" role="alert">
                <span>${escapeHtml(this.errorMessage)}</span>
                ${
                  this.articleSuggestPaste
                    ? `<button id="btn-rs-switch-to-paste" type="button" class="rs-btn rs-btn-sm">Paste Article Text</button>`
                    : ''
                }
              </div>`
            : ''
        }

        ${this.activeTab === 'file-text' ? this.renderFileTextTab() : ''}
        ${this.activeTab === 'article' ? this.renderArticleTab() : ''}
        ${this.activeTab === 'ocr' ? this.renderOcrTab() : ''}

        <div id="rs-import-preview-host">
          ${this.renderStudyFitPreviewHtml(previewDoc)}
        </div>

        <div class="rs-importer-actions">
          <button
            id="btn-rs-save-open"
            type="button"
            class="rs-btn rs-btn-primary"
            ${canSave ? '' : 'disabled'}
          >Open in Reader</button>
        </div>
      </div>
    `;
  }

  private renderFileTextTab(): string {
    return `
      <div class="rs-import-panel">
        <div class="rs-drop-bar">
          <input id="input-rs-doc-file" type="file" accept=".epub,.pdf,.txt,.md,application/epub+zip,application/pdf,text/plain" class="hidden" />
          <div class="rs-drop-copy">
            <div class="rs-drop-title">Upload an EPUB, PDF, or Text file</div>
            <div class="rs-drop-hint">Parsed 100% locally on your device — works offline.</div>
          </div>
          <button id="btn-rs-pick-file" type="button" class="rs-btn">Choose File</button>
        </div>

        ${
          this.scannedPdfBytes
            ? `<div id="rs-scanned-pdf-banner" class="rs-notice rs-notice-warn">
                <span>This PDF (${this.scannedPdfPages} ${this.scannedPdfPages === 1 ? 'page' : 'pages'}) looks like scanned images with little embedded text.</span>
                <button id="btn-rs-scanned-pdf-ocr" type="button" class="rs-btn rs-btn-primary rs-btn-sm">Run OCR on Page 1</button>
              </div>`
            : ''
        }

        ${
          this.pendingFileDoc
            ? `<div class="rs-loaded-file-summary" id="rs-loaded-file-summary">
                <strong>${escapeHtml(this.pendingFileDoc.title)}</strong>
                <span class="rs-meta-sep" aria-hidden="true">·</span>
                <span>${this.pendingFileDoc.sourceKind.toUpperCase()}</span>
                <span class="rs-meta-sep" aria-hidden="true">·</span>
                <span class="tabular-nums">${this.pendingFileDoc.chapters.length} chapters</span>
              </div>`
            : ''
        }

        <label class="rs-field">
          <span class="rs-field-label">Title (optional)</span>
          <input
            id="input-rs-title"
            type="text"
            class="rs-input"
            placeholder="e.g., 茶馆第一章 or Today's Article"
            value="${escapeHtml(this.docTitle)}"
          />
        </label>

        <label class="rs-field">
          <span class="rs-field-label">Or paste Mandarin text / Markdown</span>
          <textarea
            id="input-rs-paste-text"
            class="rs-textarea"
            rows="7"
            placeholder="粘贴中文文章、故事或段落……（支持空行分段与 # 标题分章）"
          >${escapeHtml(this.pastedText)}</textarea>
        </label>
      </div>
    `;
  }

  private renderArticleTab(): string {
    return `
      <div class="rs-import-panel">
        <label class="rs-field">
          <span class="rs-field-label">Public HTTPS Mandarin article link</span>
          <div class="rs-inline-row">
            <input
              id="input-rs-article-url"
              type="url"
              class="rs-input"
              placeholder="https://example.com/chinese-article"
              value="${escapeHtml(this.articleUrl)}"
            />
            <button id="btn-rs-fetch-article" type="button" class="rs-btn rs-btn-primary">Fetch Article</button>
          </div>
        </label>

        ${
          this.articleDoc
            ? `<div id="rs-article-preview" class="rs-article-preview">
                <div class="rs-article-preview-title">${escapeHtml(this.articleDoc.title)}</div>
                <p class="rs-article-preview-excerpt">${escapeHtml(
                  (this.articleDoc.chapters[0]?.paragraphs[0] || '').slice(0, 180)
                )}</p>
              </div>`
            : `<p class="rs-helper-note">Strips navigation chrome and scripts cleanly. If a publisher uses a paywall, you can paste the text in one tap.</p>`
        }
      </div>
    `;
  }

  private renderOcrTab(): string {
    return `
      <div class="rs-import-panel">
        <div class="rs-ocr-toolbar">
          <div class="rs-segmented" role="group" aria-label="OCR script language">
            <button
              type="button"
              class="rs-seg-btn ${this.ocrLang === 'chi_sim' ? 'is-active' : ''}"
              data-rs-ocr-lang="chi_sim"
              aria-pressed="${this.ocrLang === 'chi_sim'}"
            >Simplified (简体)</button>
            <button
              type="button"
              class="rs-seg-btn ${this.ocrLang === 'chi_tra' ? 'is-active' : ''}"
              data-rs-ocr-lang="chi_tra"
              aria-pressed="${this.ocrLang === 'chi_tra'}"
            >Traditional (繁體)</button>
          </div>

          <div class="rs-ocr-upload-btns">
            <input id="input-rs-ocr-file" type="file" accept="image/png,image/jpeg,image/webp,image/*" class="hidden" />
            <input id="input-rs-ocr-camera" type="file" accept="image/*" capture="environment" class="hidden" />
            <button id="btn-rs-pick-image" type="button" class="rs-btn">Upload Image</button>
            <button id="btn-rs-capture-camera" type="button" class="rs-btn">Camera</button>
          </div>
        </div>

        <p class="rs-helper-note">Supports PNG, JPG, WebP, Manga screenshots, or paste directly with Cmd/Ctrl+V.</p>

        ${
          this.ocrPreviewUrl
            ? `<div class="rs-ocr-preview-card">
                <div class="rs-ocr-img-stage">
                  <img
                    src="${escapeHtml(this.ocrPreviewUrl)}"
                    alt="Selected page preview for OCR"
                    class="rs-ocr-preview-img"
                    style="transform: rotate(${this.ocrRotationDeg}deg)"
                  />
                </div>
                <div class="rs-ocr-preview-actions">
                  <button id="btn-rs-ocr-rotate" type="button" class="rs-btn rs-btn-sm">Rotate 90°</button>
                  <button
                    id="btn-rs-run-ocr"
                    type="button"
                    class="rs-btn rs-btn-primary rs-btn-sm"
                    ${this.ocrRunning ? 'disabled' : ''}
                  >${this.ocrRunning ? 'Scanning...' : 'Extract Mandarin Text'}</button>
                </div>
              </div>`
            : ''
        }

        ${
          this.ocrRunning || this.ocrProgressPct > 0
            ? `<div class="rs-ocr-progress-wrap" id="rs-ocr-progress">
                <div id="rs-ocr-progress-label" class="rs-ocr-progress-label">${escapeHtml(
                  this.ocrProgressLabel || 'Processing...'
                )}</div>
                <div class="rs-progress-track">
                  <div id="rs-ocr-progress-fill" class="rs-progress-fill" style="width:${this.ocrProgressPct}%"></div>
                </div>
              </div>`
            : ''
        }

        <label class="rs-field">
          <span class="rs-field-label">Scan title</span>
          <input
            id="input-rs-ocr-title"
            type="text"
            class="rs-input"
            placeholder="e.g., Manga Page 12 or Textbook Dialogue"
            value="${escapeHtml(this.ocrTitle)}"
          />
        </label>

        <label class="rs-field">
          <span class="rs-field-label">Pre-save OCR review (edit or clean up any stray characters before reading)</span>
          <textarea
            id="input-rs-ocr-text"
            class="rs-textarea"
            rows="6"
            placeholder="Extracted Mandarin text will appear here for quick review..."
          >${escapeHtml(this.ocrExtractedText)}</textarea>
        </label>
      </div>
    `;
  }
}
