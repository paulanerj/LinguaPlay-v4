/**
 * PURPOSE: Phase 61 — Client Web Article URL Importer (Zero DOM).
 * WHY THIS EXISTS: Calls GET /api/article-extract?url=... cleanly with timeout/abort,
 *                  normalizes the response into a canonical ReadingDocument, and degrades
 *                  gracefully to a calm manual-paste fallback when blocked or offline.
 */

import { computeReadingStats } from './readingTokenizer.ts';
import {
  createReadingDocId,
  sanitizeExternalLinkUrl,
  type ReadingDocument
} from './readingTypes.ts';

export interface ArticleImportOutcome {
  ok: true;
  document: ReadingDocument;
}

export interface ArticleImportFailure {
  ok: false;
  error: string;
  suggestPaste: boolean;
}

export type ArticleImportResult = ArticleImportOutcome | ArticleImportFailure;

export async function importWebArticleFromUrl(
  rawUrl: string,
  options: { fetchImpl?: typeof fetch; signal?: AbortSignal } = {}
): Promise<ArticleImportResult> {
  const safeUrl = sanitizeExternalLinkUrl(rawUrl);
  if (!safeUrl || !safeUrl.startsWith('https://')) {
    return {
      ok: false,
      error: 'Enter a valid public https:// article URL.',
      suggestPaste: false
    };
  }

  const fetchImpl = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchImpl) {
    return {
      ok: false,
      error: 'Network unavailable — copy and paste the article text instead.',
      suggestPaste: true
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9500);
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    if (options.signal.aborted) controller.abort();
    else options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const endpoint = `/api/article-extract?url=${encodeURIComponent(safeUrl)}`;
    const res = await fetchImpl(endpoint, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });

    const contentType = res.headers?.get?.('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error: 'Web article fetcher is available on deployed Vercel builds — paste the article text directly below to read offline.',
        suggestPaste: true
      };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      title?: string;
      sourceUrl?: string;
      paragraphs?: string[];
      error?: string;
    };

    if (!res.ok || !json?.ok || !Array.isArray(json.paragraphs) || json.paragraphs.length === 0) {
      return {
        ok: false,
        error:
          json?.error ||
          'This website blocked automatic reading — copy and paste the article text below instead.',
        suggestPaste: true
      };
    }

    const cleanParagraphs = json.paragraphs
      .map((p) => String(p || '').trim())
      .filter((p) => p.length > 0);
    if (cleanParagraphs.length === 0) {
      return {
        ok: false,
        error: 'No readable paragraphs were found — paste the article text directly below.',
        suggestPaste: true
      };
    }

    const chapters = [
      {
        id: 'art_ch_1',
        title: (json.title || 'Web Article').trim().slice(0, 120),
        paragraphs: cleanParagraphs
      }
    ];

    const nowIso = new Date().toISOString();
    const doc: ReadingDocument = {
      id: createReadingDocId('article'),
      title: (json.title || 'Web Article').trim().slice(0, 180),
      sourceKind: 'article',
      sourceUrl: sanitizeExternalLinkUrl(json.sourceUrl || safeUrl),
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

    return { ok: true, document: doc };
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      error: isAbort
        ? 'Article request timed out — paste the article text below to read immediately.'
        : 'Could not reach the article extractor — paste the article text below instead.',
      suggestPaste: true
    };
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}
