/**
 * PURPOSE: Phase 61 — Pluggable Offline-Friendly Mandarin OCR Engine (Zero DOM).
 * WHY THIS EXISTS: Defines a clean OcrProvider seam (so an optional cloud Vision provider
 *                  can plug in later with zero UI changes) backed by lazy-loaded tesseract.js
 *                  supporting chi_sim (Simplified) & chi_tra (Traditional) plus CJK cleanup.
 */

import { buildReadingDocumentFromText } from './epubImporter.ts';
import type { ReadingDocument } from './readingTypes.ts';
import { extractHanziChars } from './sharedUtils.ts';

export type OcrLanguage = 'chi_sim' | 'chi_tra';

export interface OcrOptions {
  lang: OcrLanguage;
  onProgress?: (percent: number, statusLabel: string) => void;
}

export interface OcrResult {
  text: string;
  confidence: number;
  hanziCount: number;
  lang: OcrLanguage;
  providerName: string;
}

export interface OcrProvider {
  readonly name: string;
  runOcr(image: Blob | ArrayBuffer | Uint8Array | string, options: OcrOptions): Promise<OcrResult>;
}

/**
 * Cleans typical Mandarin OCR spacing artifacts:
 * - Removes single spaces inserted between adjacent Chinese characters or CJK punctuation
 * - Collapses excessive blank lines while preserving natural paragraph breaks
 */
export function cleanMandarinOcrText(raw: string): string {
  const normalized = String(raw || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const lines = normalized.split('\n').map((line) => {
    // Iteratively remove spaces between two CJK characters / CJK punctuation
    let s = line.trim();
    const cjkSpaceRe = /([\u4e00-\u9fff\u3400-\u4dbf，。！？；：、（）《》“”‘’「」])\s+([\u4e00-\u9fff\u3400-\u4dbf，。！？；：、（）《》“”‘’「」])/g;
    let prev = '';
    while (s !== prev) {
      prev = s;
      s = s.replace(cjkSpaceRe, '$1$2');
    }
    return s;
  });

  return lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Default offline-friendly OCR provider using lazy-loaded tesseract.js.
 * Tesseract is dynamically imported only when runOcr() is invoked (0 kB in initial bundle).
 */
export const tesseractOcrProvider: OcrProvider = {
  name: 'tesseract.js',
  async runOcr(image, options) {
    const lang: OcrLanguage = options.lang === 'chi_tra' ? 'chi_tra' : 'chi_sim';
    options.onProgress?.(5, 'Loading Mandarin OCR engine...');

    const tesseract = await import('tesseract.js');
    const createWorker =
      tesseract.createWorker ||
      (tesseract as unknown as { default?: { createWorker?: typeof tesseract.createWorker } })
        .default?.createWorker;

    if (typeof createWorker !== 'function') {
      throw new Error('OCR worker is unavailable in this environment.');
    }

    const worker = await createWorker(lang, 1, {
      logger: (msg: { status?: string; progress?: number }) => {
        if (!options.onProgress) return;
        const pct =
          typeof msg.progress === 'number' && Number.isFinite(msg.progress)
            ? Math.max(8, Math.min(98, Math.round(msg.progress * 100)))
            : 15;
        const label =
          msg.status === 'recognizing text'
            ? `Recognizing Mandarin text (${pct}%)...`
            : msg.status === 'loading language traineddata'
              ? `Downloading ${lang === 'chi_tra' ? 'Traditional' : 'Simplified'} language pack (${pct}%)...`
              : 'Preparing image for OCR...';
        options.onProgress(pct, label);
      }
    });

    try {
      const inputSource =
        image instanceof Uint8Array
          ? new Blob([image.slice().buffer], { type: 'image/png' })
          : image instanceof ArrayBuffer
            ? new Blob([image], { type: 'image/png' })
            : image;

      const recognition = await worker.recognize(inputSource);
      const cleanedText = cleanMandarinOcrText(recognition?.data?.text || '');
      const confidence = Math.round(Number(recognition?.data?.confidence || 0));
      options.onProgress?.(100, 'OCR complete');

      return {
        text: cleanedText,
        confidence,
        hanziCount: extractHanziChars(cleanedText).length,
        lang,
        providerName: 'tesseract.js'
      };
    } finally {
      try {
        await worker.terminate();
      } catch {
        // Ignore cleanup failure
      }
    }
  }
};

let activeOcrProvider: OcrProvider = tesseractOcrProvider;

export function getOcrProvider(): OcrProvider {
  if (typeof globalThis !== 'undefined') {
    const custom = (globalThis as unknown as { __linguaPlayOcrProvider?: OcrProvider })
      .__linguaPlayOcrProvider;
    if (custom && typeof custom.runOcr === 'function') {
      return custom;
    }
  }
  return activeOcrProvider;
}

export function setOcrProvider(provider: OcrProvider): void {
  activeOcrProvider = provider;
}

export function resetOcrProvider(): void {
  activeOcrProvider = tesseractOcrProvider;
}

/**
 * Runs OCR through the active provider (or an injected override) cleanly.
 */
export async function runImageOcr(
  image: Blob | ArrayBuffer | Uint8Array | string,
  options: OcrOptions,
  providerOverride?: OcrProvider
): Promise<OcrResult> {
  const provider = providerOverride || getOcrProvider();
  const res = await provider.runOcr(image, options);
  const cleanedText = cleanMandarinOcrText(res.text);
  return {
    ...res,
    text: cleanedText,
    hanziCount: extractHanziChars(cleanedText).length
  };
}

/**
 * Converts reviewed/cleaned OCR text into a canonical ReadingDocument.
 */
export function buildReadingDocumentFromOcr(
  reviewedText: string,
  title = 'OCR Scan'
): ReadingDocument {
  return buildReadingDocumentFromText(reviewedText, {
    title: title.trim() || 'OCR Scan',
    sourceKind: 'ocr'
  });
}
