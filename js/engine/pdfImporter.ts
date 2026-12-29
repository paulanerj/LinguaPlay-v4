/**
 * PURPOSE: Phase 61 — Lazy-Loaded Client-Side PDF Importer & Scanned-Page OCR Fallback.
 * WHY THIS EXISTS: Extracts Mandarin text page-by-page from PDF documents using lazy-loaded
 *                  pdfjs-dist (0 kB in initial bundle), detects image-only/scanned PDFs
 *                  (< 15 Hanzi), and renders scanned pages to PNG blobs for 1-tap OCR.
 */

import { computeReadingStats } from './readingTokenizer.ts';
import {
  createReadingDocId,
  type ReadingChapter,
  type ReadingDocument
} from './readingTypes.ts';
import { extractHanziChars } from './sharedUtils.ts';

export const SCANNED_PDF_HANZI_THRESHOLD = 15;

export interface PdfImportResult {
  document: ReadingDocument | null;
  pageCount: number;
  hanziCount: number;
  looksScanned: boolean;
  title: string;
}

type PdfJsModule = typeof import('pdfjs-dist');
let pdfjsPromise: Promise<PdfJsModule> | null = null;

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfjsPromise) {
    pdfjsPromise = import('pdfjs-dist').then((mod) => {
      try {
        if (typeof window !== 'undefined' && mod.GlobalWorkerOptions) {
          mod.GlobalWorkerOptions.workerSrc = new URL(
            'pdfjs-dist/build/pdf.worker.min.mjs',
            import.meta.url
          ).toString();
        }
      } catch {
        // Fallback cleanly if worker URL resolution is unavailable
      }
      return mod;
    });
  }
  return pdfjsPromise;
}

function normalizePageItemsToParagraphs(
  items: Array<{ str?: string; hasEOL?: boolean }>
): string[] {
  const lines: string[] = [];
  let currentLine = '';

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const str = typeof item?.str === 'string' ? item.str : '';
    if (str) {
      // Avoid inserting extra spaces between adjacent CJK chunks
      if (
        currentLine &&
        !/[\s\u4e00-\u9fff]$/.test(currentLine) &&
        !/^[\s\u4e00-\u9fff]/.test(str)
      ) {
        currentLine += ' ';
      }
      currentLine += str;
    }
    if (item?.hasEOL) {
      const trimmed = currentLine.trim();
      if (trimmed) lines.push(trimmed);
      currentLine = '';
    }
  }
  if (currentLine.trim()) {
    lines.push(currentLine.trim());
  }

  // Merge wrapped lines into coherent paragraphs
  const paragraphs: string[] = [];
  let buf = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!buf) {
      buf = line;
    } else if (/[。！？!?；;]$/.test(buf) || buf.length > 180) {
      paragraphs.push(buf);
      buf = line;
    } else {
      buf += line;
    }
  }
  if (buf) paragraphs.push(buf);
  return paragraphs;
}

/**
 * Extracts text from a PDF file page-by-page into a ReadingDocument.
 * Flags `looksScanned: true` whenever total extracted Hanzi < 15 so the UI can offer
 * 1-tap OCR on the scanned page.
 */
export async function extractPdfDocument(
  input: ArrayBuffer | Uint8Array,
  fallbackTitle = 'Imported PDF',
  onProgress?: (page: number, totalPages: number) => void
): Promise<PdfImportResult> {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) {
    throw new Error('The selected PDF file is empty.');
  }

  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useSystemFonts: true
  });
  const pdf = await loadingTask.promise;

  const pageCount = pdf.numPages;
  const title = fallbackTitle.replace(/\.pdf$/i, '').trim() || 'Imported PDF';
  const chapters: ReadingChapter[] = [];
  let totalHanzi = 0;

  try {
    // Group up to 5 pages per chapter for smooth navigation on long books
    const pagesPerChapter = pageCount > 12 ? 5 : 1;
    let currentParagraphs: string[] = [];
    let chapterStartPage = 1;

    for (let p = 1; p <= pageCount; p++) {
      onProgress?.(p, pageCount);
      const page = await pdf.getPage(p);
      const textContent = await page.getTextContent();
      const paragraphs = normalizePageItemsToParagraphs(
        textContent.items as Array<{ str?: string; hasEOL?: boolean }>
      );

      for (let i = 0; i < paragraphs.length; i++) {
        totalHanzi += extractHanziChars(paragraphs[i]).length;
        currentParagraphs.push(paragraphs[i]);
      }

      const isEndOfGroup = p % pagesPerChapter === 0 || p === pageCount;
      if (isEndOfGroup && currentParagraphs.length > 0) {
        const chapterLabel =
          chapterStartPage === p ? `Page ${p}` : `Pages ${chapterStartPage}–${p}`;
        chapters.push({
          id: `pdf_ch_${chapters.length + 1}`,
          title: chapterLabel,
          paragraphs: currentParagraphs
        });
        currentParagraphs = [];
        chapterStartPage = p + 1;
      }
    }
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup error
    }
  }

  const looksScanned = totalHanzi < SCANNED_PDF_HANZI_THRESHOLD;
  if (looksScanned || chapters.length === 0) {
    return {
      document: null,
      pageCount,
      hanziCount: totalHanzi,
      looksScanned: true,
      title
    };
  }

  const nowIso = new Date().toISOString();
  const document: ReadingDocument = {
    id: createReadingDocId('pdf'),
    title: title.slice(0, 180),
    sourceKind: 'pdf',
    createdAt: nowIso,
    updatedAt: nowIso,
    chapters,
    progress: {
      chapterIndex: 0,
      paragraphIndex: 0,
      scrollRatio: 0,
      lastReadAt: nowIso
    },
    stats: computeReadingStats(chapters)
  };

  return {
    document,
    pageCount,
    hanziCount: totalHanzi,
    looksScanned: false,
    title
  };
}

/**
 * Renders a specific page of a scanned/image-only PDF onto an offscreen canvas and
 * returns a PNG Blob ready for the OCR pipeline.
 */
export async function renderPdfPageToImageBlob(
  input: ArrayBuffer | Uint8Array,
  pageNumber = 1,
  scale = 1.8
): Promise<Blob> {
  if (typeof document === 'undefined') {
    throw new Error('PDF page rendering requires a browser canvas.');
  }

  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: bytes.slice(),
    useSystemFonts: true
  });
  const pdf = await loadingTask.promise;

  try {
    const safePage = Math.max(1, Math.min(pdf.numPages, Math.floor(pageNumber)));
    const page = await pdf.getPage(safePage);
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to initialize canvas for PDF page rendering.');
    }

    await page.render({
      canvas,
      canvasContext: ctx,
      viewport
    }).promise;

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!blob) {
      throw new Error('Unable to encode scanned PDF page as PNG.');
    }
    return blob;
  } finally {
    try {
      await loadingTask.destroy();
    } catch {
      // Ignore cleanup error
    }
  }
}
