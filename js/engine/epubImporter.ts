/**
 * PURPOSE: Phase 61 — Offline Client-Side EPUB & Plain Text/Markdown Importer (Zero DOM).
 * WHY THIS EXISTS: Unzips .epub archives offline using fflate, reads container.xml ->
 *                  content.opf spine -> XHTML chapters, sanitizes tags/scripts into pure
 *                  UTF-8 Mandarin paragraphs, and normalizes .txt/.md/pasted text into
 *                  a canonical ReadingDocument.
 */

import { strFromU8, unzipSync } from 'fflate';
import { computeReadingStats } from './readingTokenizer.ts';
import {
  createReadingDocId,
  type ReadingChapter,
  type ReadingDocument,
  type ReadingSourceKind
} from './readingTypes.ts';
import { extractHanziChars } from './sharedUtils.ts';

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  ldquo: '“',
  rdquo: '”',
  lsquo: '‘',
  rsquo: '’',
  laquo: '«',
  raquo: '»',
  middot: '·',
  copy: '©'
};

export function decodeHtmlEntities(input: string): string {
  return String(input || '').replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (_m, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = parseInt(body.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    if (body.startsWith('#')) {
      const code = parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }
    return NAMED_HTML_ENTITIES[body.toLowerCase()] ?? _m;
  });
}

function stripNonContentHtmlBlocks(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|head|nav|footer|aside|iframe|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '\n');
}

function extractFirstHeadingOrTitle(html: string): string {
  const headingMatch = html.match(/<h[1-3]\b[^>]*>([\s\S]*?)<\/h[1-3]>/i);
  if (headingMatch && headingMatch[1]) {
    const clean = decodeHtmlEntities(headingMatch[1].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (clean) return clean.slice(0, 120);
  }
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  if (titleMatch && titleMatch[1]) {
    const clean = decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    if (clean) return clean.slice(0, 120);
  }
  return '';
}

/**
 * Safely converts untrusted XHTML/HTML chapter markup into clean plain-text paragraphs
 * without touching the DOM or injecting any raw HTML.
 */
export function extractParagraphsFromXhtml(xhtml: string): { title: string; paragraphs: string[] } {
  const title = extractFirstHeadingOrTitle(xhtml);
  const bodyMatch = xhtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);
  const scope = bodyMatch ? bodyMatch[1] : xhtml;
  const cleaned = stripNonContentHtmlBlocks(scope);

  // Convert block-level boundaries to double newlines
  const withBreaks = cleaned
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|blockquote|h[1-6]|section|article|tr|dt|dd)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');

  const decoded = decodeHtmlEntities(withBreaks);
  const paragraphs = decoded
    .split(/\n{2,}|\r?\n(?=\s*\S)/)
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length >= 2);

  // Avoid repeating the chapter title verbatim as paragraph #1
  if (title && paragraphs.length > 1 && paragraphs[0] === title) {
    paragraphs.shift();
  }

  return { title, paragraphs };
}

function resolveZipRelativePath(baseFilePath: string, href: string): string {
  const cleanHref = decodeURIComponent(href.split('#')[0].split('?')[0]).trim();
  const baseParts = baseFilePath.split('/').slice(0, -1).filter(Boolean);
  const relParts = cleanHref.split('/').filter(Boolean);
  const stack = [...baseParts];
  for (let i = 0; i < relParts.length; i++) {
    const part = relParts[i];
    if (part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function getZipText(files: Record<string, Uint8Array>, targetPath: string): string | null {
  const exact = files[targetPath];
  if (exact) return strFromU8(exact);
  const lower = targetPath.toLowerCase();
  for (const [key, bytes] of Object.entries(files)) {
    if (key.toLowerCase() === lower) {
      return strFromU8(bytes);
    }
  }
  return null;
}

function parseXmlAttr(tag: string, attrName: string): string {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tag.match(re);
  return (m?.[1] || m?.[2] || '').trim();
}

/**
 * Parses a binary .epub archive completely offline into a normalized ReadingDocument.
 */
export function parseEpubBytes(
  input: ArrayBuffer | Uint8Array,
  fallbackTitle = 'Imported EPUB Book'
): ReadingDocument {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength === 0) {
    throw new Error('The selected EPUB file is empty.');
  }

  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error('Unable to unzip EPUB archive — the file may be corrupted or DRM-protected.');
  }

  // 1. Locate OPF manifest via META-INF/container.xml
  const containerXml = getZipText(files, 'META-INF/container.xml') || '';
  const rootfileMatch = containerXml.match(/<rootfile\b[^>]*>/i);
  let opfPath = rootfileMatch ? parseXmlAttr(rootfileMatch[0], 'full-path') : '';

  if (!opfPath) {
    opfPath = Object.keys(files).find((k) => /\.opf$/i.test(k)) || '';
  }
  if (!opfPath) {
    throw new Error('Invalid EPUB: missing OPF package manifest.');
  }

  const opfXml = getZipText(files, opfPath);
  if (!opfXml) {
    throw new Error('Invalid EPUB: unable to read OPF package file.');
  }

  // 2. Extract book metadata
  const titleMatch = opfXml.match(/<dc:title\b[^>]*>([\s\S]*?)<\/dc:title>/i);
  const authorMatch = opfXml.match(/<dc:creator\b[^>]*>([\s\S]*?)<\/dc:creator>/i);
  const bookTitle =
    (titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '')).trim() : '') ||
    fallbackTitle.replace(/\.epub$/i, '').trim() ||
    'Imported EPUB Book';
  const author = authorMatch
    ? decodeHtmlEntities(authorMatch[1].replace(/<[^>]+>/g, '')).trim() || undefined
    : undefined;

  // 3. Build manifest id -> href map
  const manifestMap = new Map<string, { href: string; mediaType: string }>();
  const itemMatches = opfXml.match(/<item\b[^>]*>/gi) || [];
  for (let i = 0; i < itemMatches.length; i++) {
    const tag = itemMatches[i];
    const id = parseXmlAttr(tag, 'id');
    const href = parseXmlAttr(tag, 'href');
    const mediaType = parseXmlAttr(tag, 'media-type');
    if (id && href) {
      manifestMap.set(id, { href, mediaType });
    }
  }

  // 4. Walk <spine> itemrefs in reading order
  const spineRefs = opfXml.match(/<itemref\b[^>]*>/gi) || [];
  const orderedPaths: string[] = [];
  for (let i = 0; i < spineRefs.length; i++) {
    const idref = parseXmlAttr(spineRefs[i], 'idref');
    const item = manifestMap.get(idref);
    if (!item) continue;
    if (item.mediaType && !/html|xml/i.test(item.mediaType)) continue;
    orderedPaths.push(resolveZipRelativePath(opfPath, item.href));
  }

  // Fallback if spine was omitted: collect xhtml/html files in lexical order
  if (orderedPaths.length === 0) {
    Object.keys(files)
      .filter((k) => /\.(xhtml|html|htm)$/i.test(k) && !/toc|nav/i.test(k))
      .sort()
      .forEach((k) => orderedPaths.push(k));
  }

  const chapters: ReadingChapter[] = [];
  for (let i = 0; i < orderedPaths.length; i++) {
    const xhtml = getZipText(files, orderedPaths[i]);
    if (!xhtml) continue;
    const { title, paragraphs } = extractParagraphsFromXhtml(xhtml);
    if (paragraphs.length === 0) continue;
    chapters.push({
      id: `ch_${chapters.length + 1}`,
      title: title || `Chapter ${chapters.length + 1}`,
      paragraphs
    });
  }

  if (chapters.length === 0) {
    throw new Error('No readable text chapters were found in this EPUB.');
  }

  const nowIso = new Date().toISOString();
  return {
    id: createReadingDocId('epub'),
    title: bookTitle.slice(0, 180),
    author,
    sourceKind: 'epub',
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
}

const CHAPTER_HEADING_RE =
  /^(?:#{1,3}\s+.+|第[零一二三四五六七八九十百千0-9]+[章回节卷篇部][\s：:.、-]*.*|Chapter\s+\d+[\s:.-]*.*)$/i;

/**
 * Splits plain text or Markdown into clean chapters and paragraphs, building a canonical ReadingDocument.
 */
export function buildReadingDocumentFromText(
  rawText: string,
  options: {
    title?: string;
    author?: string;
    sourceKind?: ReadingSourceKind;
    sourceUrl?: string;
  } = {}
): ReadingDocument {
  const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (!normalized) {
    throw new Error('Please provide Mandarin text to import.');
  }

  const rawLines = normalized.split('\n');
  const chapters: ReadingChapter[] = [];
  let currentTitle = 'Chapter 1';
  let currentParagraphs: string[] = [];
  let bufferLines: string[] = [];

  const flushParagraph = () => {
    const joined = bufferLines.join('').trim();
    if (joined) {
      currentParagraphs.push(joined);
    }
    bufferLines = [];
  };

  const flushChapter = () => {
    flushParagraph();
    if (currentParagraphs.length > 0) {
      chapters.push({
        id: `ch_${chapters.length + 1}`,
        title: currentTitle,
        paragraphs: currentParagraphs
      });
      currentParagraphs = [];
    }
  };

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) {
      flushParagraph();
      continue;
    }

    if (CHAPTER_HEADING_RE.test(line)) {
      const cleanHeading = line.replace(/^#{1,3}\s+/, '').trim();
      if (currentParagraphs.length > 0 || bufferLines.length > 0) {
        flushChapter();
      }
      currentTitle = cleanHeading.slice(0, 120) || `Chapter ${chapters.length + 1}`;
      continue;
    }

    // Separate short standalone dialogue/narrative lines when they end cleanly
    if (bufferLines.length > 0) {
      const prev = bufferLines[bufferLines.length - 1];
      if (/[。！？!?」”]$/.test(prev)) {
        flushParagraph();
      }
    }
    bufferLines.push(line);
  }
  flushChapter();

  if (chapters.length === 0) {
    throw new Error('No readable paragraphs found in the provided text.');
  }

  const inferredTitle =
    options.title?.trim() ||
    (chapters[0].title !== 'Chapter 1'
      ? chapters[0].title
      : chapters[0].paragraphs[0].slice(0, 28).trim()) ||
    'Mandarin Reading';

  const nowIso = new Date().toISOString();
  const sourceKind = options.sourceKind || 'text';
  return {
    id: createReadingDocId(sourceKind),
    title: inferredTitle.slice(0, 180),
    author: options.author?.trim() || undefined,
    sourceKind,
    sourceUrl: options.sourceUrl,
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
}

export function countHanziInText(text: string): number {
  return extractHanziChars(text).length;
}
