/**
 * PURPOSE: Phase 46 — Pure Rich Anki Media Bundle Packager (.zip + Anki 2.1 TSV + Frame JPEGs) (Zero DOM).
 * WHY THIS EXISTS: Packages saved FSRS flashcards with captured video frame thumbnails,
 *                  HSK 1–6 tags, spoken tone sandhi, cleaned meanings, context sentences,
 *                  and personal mnemonics into a valid, dependency-free store-mode ZIP archive.
 */

import type { MediaFlashcard } from './mediaCardStore.ts';
import { isCardDue } from './fsrsEngine.ts';
import { detectToneSandhi } from './linguisticAnalyzer.ts';
import { formatDictEntry } from './dictionaryFormatter.ts';
import { resolveTokenHskLevel } from './hskBands.ts';

export type AnkiExportScope = 'all' | 'due_learning' | 'current_lesson';

export interface AnkiCardEnricher {
  getNote?: (token: string) => string;
  getHskLevel?: (token: string) => number | undefined;
  getCleanEntry?: (
    token: string,
    fallbackPinyin: string,
    fallbackMeaning: string
  ) => {
    pinyin: string;
    meaning: string;
    hsk?: number;
  };
}

export interface AnkiDeckRow {
  word: string;
  pinyin: string;
  spokenSandhi: string;
  meaning: string;
  contextSentence: string;
  sentenceTranslation: string;
  personalNote: string;
  frameImageHtml: string;
  frameImageFilename?: string;
  source: string;
  tags: string;
  hskTag?: string;
}

export interface AnkiMediaFile {
  filename: string;
  path: string;
  bytes: Uint8Array;
}

export interface AnkiBundlePreview {
  cardCount: number;
  imageCount: number;
  estimatedBytes: number;
  hskTagCounts: Record<string, number>;
  cardsWithNotes: number;
  cardsWithSandhi: number;
}

export interface AnkiBundleResult {
  zipBytes: Uint8Array;
  tsv: string;
  plainTsv: string;
  readme: string;
  mediaFiles: AnkiMediaFile[];
  preview: AnkiBundlePreview;
  rows: AnkiDeckRow[];
}

export interface ZipInputFile {
  name: string;
  data: Uint8Array;
}

export interface ParsedZipEntry {
  name: string;
  crc32: number;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  data: Uint8Array;
}

const UTF8_ENCODER = new TextEncoder();

// Precomputed IEEE 802.3 CRC-32 table (polynomial 0xEDB88320)
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Pure deterministic IEEE 802.3 CRC-32 checksum over raw bytes.
 */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const BASE64_LOOKUP = (() => {
  const arr = new Int16Array(256);
  arr.fill(-1);
  for (let i = 0; i < BASE64_ALPHABET.length; i++) {
    arr[BASE64_ALPHABET.charCodeAt(i)] = i;
  }
  return arr;
})();

/**
 * Pure, runtime-agnostic base64 decoder (works identically in Browser and Node/Jest).
 */
export function decodeBase64ToBytes(base64: string): Uint8Array {
  const cleaned = base64.replace(/[^A-Za-z0-9+/=]/g, '');
  if (!cleaned) return new Uint8Array(0);

  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;

  const outLen = Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
  const out = new Uint8Array(outLen);
  let outIdx = 0;

  for (let i = 0; i < cleaned.length; i += 4) {
    const a = BASE64_LOOKUP[cleaned.charCodeAt(i) & 0xff];
    const b = BASE64_LOOKUP[cleaned.charCodeAt(i + 1) & 0xff];
    const c = cleaned[i + 2] === '=' ? 0 : BASE64_LOOKUP[cleaned.charCodeAt(i + 2) & 0xff];
    const d = cleaned[i + 3] === '=' ? 0 : BASE64_LOOKUP[cleaned.charCodeAt(i + 3) & 0xff];
    if (a < 0 || b < 0 || c < 0 || d < 0) continue;

    const triple = (a << 18) | (b << 12) | (c << 6) | d;
    if (outIdx < outLen) out[outIdx++] = (triple >>> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triple >>> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triple & 0xff;
  }

  return out;
}

/**
 * Decodes an image data URL (`data:image/jpeg;base64,...`) cleanly into raw bytes and file extension.
 */
export function decodeThumbnailDataUrl(
  dataUrl?: string
): { bytes: Uint8Array; ext: string; payload: string } | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const match = dataUrl.trim().match(/^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i);
  if (!match) return null;

  const subtype = match[1].toLowerCase();
  const payload = match[2].replace(/\s+/g, '');
  const bytes = decodeBase64ToBytes(payload);
  if (bytes.length === 0) return null;

  const ext = subtype === 'png' ? 'png' : subtype === 'webp' ? 'webp' : 'jpg';
  return { bytes, ext, payload };
}

function escapeHtmlText(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Sanitizes a field for Anki `#html:true` tab-separated import:
 * - Never leaves raw tabs or newlines (guarantees strict 10-column alignment).
 * - Escapes HTML special characters and optionally preserves newlines as `<br>`.
 */
export function sanitizeAnkiHtmlField(input: string, preserveLineBreaks = false): string {
  const raw = (input || '').trim();
  if (!raw) return '';
  const noTabs = raw.replace(/\t+/g, ' ');
  const escaped = escapeHtmlText(noTabs);
  if (preserveLineBreaks) {
    return escaped.replace(/\r\n|\r|\n/g, '<br>');
  }
  return escaped.replace(/[\r\n]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
}

export function sanitizeAnkiPlainField(input: string): string {
  return (input || '')
    .replace(/[\t\r\n]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function sanitizeAnkiTag(input: string): string {
  const cleaned = (input || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9\u4e00-\u9fff]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 36);
  return cleaned;
}

function formatClipTimestamp(seconds: number): string {
  const clamped = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function filterCardsForAnkiScope(
  cards: MediaFlashcard[],
  scope: AnkiExportScope,
  options: { currentLessonTitle?: string; now?: number } = {}
): MediaFlashcard[] {
  const now = options.now ?? Date.now();
  if (scope === 'all') return [...cards];

  if (scope === 'due_learning') {
    return cards.filter((card) => {
      const due = isCardDue(card.fsrs, now);
      const isMastered = card.fsrs.state === 'review' && card.fsrs.stability >= 3;
      return due || !isMastered;
    });
  }

  if (scope === 'current_lesson') {
    const target = (options.currentLessonTitle || '').trim().toLowerCase();
    if (!target) return [];
    return cards.filter((card) => (card.lessonTitle || '').trim().toLowerCase() === target);
  }

  return [...cards];
}

export function buildAnkiImportReadme(cardCount: number, imageCount: number): string {
  return [
    'LinguaPlay -> Anki Rich Media Bundle Import Guide',
    '=================================================',
    `Deck summary: ${cardCount} ${cardCount === 1 ? 'card' : 'cards'} · ${imageCount} video frame ${imageCount === 1 ? 'thumbnail' : 'thumbnails'}`,
    '',
    'Step 1 — Copy Media Files into Anki (if your bundle includes thumbnails)',
    '  Unzip this archive and copy all files inside the `media/` folder into your Anki profile',
    '  `collection.media` directory:',
    '  • macOS:   ~/Library/Application Support/Anki2/<Profile>/collection.media/',
    '  • Windows: %APPDATA%\\Anki2\\<Profile>\\collection.media\\',
    '  • Linux:   ~/.local/share/Anki2/<Profile>/collection.media/',
    '',
    'Step 2 — Import `linguaplay_deck.tsv` in Anki Desktop',
    '  1. Open Anki Desktop and click File -> Import...',
    '  2. Choose `linguaplay_deck.tsv`. Anki 2.1+ automatically detects the tab separator,',
    '     HTML formatting, and column 10 tags from the header lines.',
    '  3. Map the 10 columns to your preferred Chinese note type:',
    '       1. Word (Hanzi)',
    '       2. Pinyin',
    '       3. Spoken Sandhi',
    '       4. Meaning',
    '       5. Context Sentence',
    '       6. Sentence Translation',
    '       7. Personal Note / Mnemonic',
    '       8. Frame Image',
    '       9. Source',
    '      10. Tags (auto-imported as Anki tags)',
    '',
    'Step 3 — Sync to AnkiMobile / AnkiDroid',
    '  Click Sync in Anki Desktop so your cards and frame thumbnails sync cleanly to your phone.',
    ''
  ].join('\n');
}

/**
 * Pure store-mode (method 0) ZIP archive writer with full UTF-8 filename flag and CRC-32 integrity.
 * Produces valid ZIP files readable by macOS Finder, Windows Explorer, Linux unzip, and Anki tools.
 */
export function createStoreZip(files: ZipInputFile[], timestamp: Date = new Date()): Uint8Array {
  const year = Math.max(1980, timestamp.getFullYear());
  const dosDate =
    (((year - 1980) & 0x7f) << 9) |
    (((timestamp.getMonth() + 1) & 0x0f) << 5) |
    (timestamp.getDate() & 0x1f);
  const dosTime =
    ((timestamp.getHours() & 0x1f) << 11) |
    ((timestamp.getMinutes() & 0x3f) << 5) |
    ((Math.floor(timestamp.getSeconds() / 2)) & 0x1f);

  interface PreparedEntry {
    nameBytes: Uint8Array;
    data: Uint8Array;
    crc: number;
    localOffset: number;
  }

  const prepared: PreparedEntry[] = [];
  let localSectionSize = 0;
  let centralSectionSize = 0;

  for (let i = 0; i < files.length; i++) {
    const nameBytes = UTF8_ENCODER.encode(files[i].name);
    const data = files[i].data;
    const crc = crc32(data);
    prepared.push({
      nameBytes,
      data,
      crc,
      localOffset: localSectionSize
    });
    localSectionSize += 30 + nameBytes.length + data.length;
    centralSectionSize += 46 + nameBytes.length;
  }

  const totalSize = localSectionSize + centralSectionSize + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);
  let offset = 0;

  // 1. Local File Headers + File Data
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i];
    view.setUint32(offset, 0x04034b50, true); // Local file header signature
    view.setUint16(offset + 4, 20, true); // Version needed to extract (2.0)
    view.setUint16(offset + 6, 0x0800, true); // General purpose flag: UTF-8 encoding
    view.setUint16(offset + 8, 0, true); // Compression method: 0 (STORE)
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    view.setUint32(offset + 14, entry.crc, true);
    view.setUint32(offset + 18, entry.data.length, true); // Compressed size
    view.setUint32(offset + 22, entry.data.length, true); // Uncompressed size
    view.setUint16(offset + 26, entry.nameBytes.length, true); // Filename length
    view.setUint16(offset + 28, 0, true); // Extra field length
    offset += 30;

    out.set(entry.nameBytes, offset);
    offset += entry.nameBytes.length;

    out.set(entry.data, offset);
    offset += entry.data.length;
  }

  // 2. Central Directory File Headers
  const centralDirOffset = offset;
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i];
    view.setUint32(offset, 0x02014b50, true); // Central directory signature
    view.setUint16(offset + 4, 20, true); // Version made by
    view.setUint16(offset + 6, 20, true); // Version needed to extract
    view.setUint16(offset + 8, 0x0800, true); // UTF-8 flag
    view.setUint16(offset + 10, 0, true); // STORE
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    view.setUint32(offset + 16, entry.crc, true);
    view.setUint32(offset + 20, entry.data.length, true);
    view.setUint32(offset + 24, entry.data.length, true);
    view.setUint16(offset + 28, entry.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // Extra field length
    view.setUint16(offset + 32, 0, true); // File comment length
    view.setUint16(offset + 34, 0, true); // Disk number start
    view.setUint16(offset + 36, 0, true); // Internal file attributes
    view.setUint32(offset + 38, 0, true); // External file attributes
    view.setUint32(offset + 42, entry.localOffset, true); // Relative offset of local header
    offset += 46;

    out.set(entry.nameBytes, offset);
    offset += entry.nameBytes.length;
  }

  // 3. End of Central Directory Record (EOCD)
  view.setUint32(offset, 0x06054b50, true); // EOCD signature
  view.setUint16(offset + 4, 0, true); // Number of this disk
  view.setUint16(offset + 6, 0, true); // Disk with central directory
  view.setUint16(offset + 8, prepared.length, true); // Entries on this disk
  view.setUint16(offset + 10, prepared.length, true); // Total entries
  view.setUint32(offset + 12, centralSectionSize, true); // Size of central directory
  view.setUint32(offset + 16, centralDirOffset, true); // Offset of central directory
  view.setUint16(offset + 20, 0, true); // Comment length

  return out;
}

/**
 * Pure store-mode ZIP reader for validation & testing.
 */
export function parseStoreZipEntries(zipBytes: Uint8Array): ParsedZipEntry[] {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder();
  const entries: ParsedZipEntry[] = [];

  // Locate EOCD record near end of archive
  let eocdOffset = -1;
  for (let i = zipBytes.length - 22; i >= Math.max(0, zipBytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory signature not found.');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let i = 0; i < totalEntries; i++) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) {
      throw new Error(`Invalid ZIP central directory entry at offset ${cdOffset}.`);
    }
    const compressionMethod = view.getUint16(cdOffset + 10, true);
    const expectedCrc = view.getUint32(cdOffset + 16, true);
    const compressedSize = view.getUint32(cdOffset + 20, true);
    const uncompressedSize = view.getUint32(cdOffset + 24, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localOffset = view.getUint32(cdOffset + 42, true);

    const name = decoder.decode(zipBytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (view.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`Invalid ZIP local header for ${name}.`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = zipBytes.slice(dataStart, dataStart + compressedSize);

    entries.push({
      name,
      crc32: expectedCrc,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      data
    });
  }

  return entries;
}

/**
 * Pure builder producing enriched rows, media files, TSV, README, preview, and ZIP bytes.
 */
export function buildAnkiMediaBundle(
  cards: MediaFlashcard[],
  enricher: AnkiCardEnricher = {},
  timestamp: Date = new Date()
): AnkiBundleResult {
  const mediaMap = new Map<string, AnkiMediaFile>();
  const hskTagCounts: Record<string, number> = {};
  let cardsWithNotes = 0;
  let cardsWithSandhi = 0;

  const rows: AnkiDeckRow[] = cards.map((card) => {
    const cleanEntry = enricher.getCleanEntry
      ? enricher.getCleanEntry(card.token, card.pinyin, card.meaning)
      : (() => {
          const formatted = formatDictEntry(
            { pinyin: card.pinyin, meaning: card.meaning },
            card.token
          );
          return {
            pinyin: formatted.displayPinyin || card.pinyin,
            meaning: formatted.primarySummary || card.meaning,
            hsk: undefined
          };
        })();

    const pinyin = sanitizeAnkiPlainField(cleanEntry.pinyin || card.pinyin);
    const meaning = sanitizeAnkiHtmlField(cleanEntry.meaning || card.meaning, false);
    const sandhi = detectToneSandhi(card.token, pinyin);
    const spokenSandhi =
      sandhi && sandhi.spokenPinyin && sandhi.spokenPinyin !== pinyin
        ? sanitizeAnkiPlainField(sandhi.spokenPinyin)
        : '';
    if (spokenSandhi) cardsWithSandhi += 1;

    const rawNote = (card.note || enricher.getNote?.(card.token) || '').trim();
    const personalNote = sanitizeAnkiHtmlField(rawNote, true);
    if (personalNote) cardsWithNotes += 1;

    // Frame thumbnail extraction + deduplication
    let frameImageHtml = '';
    let frameImageFilename: string | undefined;
    const decodedImg = decodeThumbnailDataUrl(card.thumbnailDataUrl);
    if (decodedImg) {
      const hash = fnv1aHex(`${card.token}|${decodedImg.payload}`);
      const filename = `lp_${hash}.${decodedImg.ext}`;
      if (!mediaMap.has(filename)) {
        mediaMap.set(filename, {
          filename,
          path: `media/${filename}`,
          bytes: decodedImg.bytes
        });
      }
      frameImageFilename = filename;
      frameImageHtml = `<img src="${filename}">`;
    }

    // Source column: "Lesson Title @ mm:ss"
    const lessonName = sanitizeAnkiPlainField(card.lessonTitle || 'LinguaPlay');
    const hasClip = Number(card.clipStart) > 0 || Number(card.clipEnd) > 0;
    const source = sanitizeAnkiHtmlField(
      hasClip ? `${lessonName} @ ${formatClipTimestamp(card.clipStart)}` : lessonName,
      false
    );

    // Tags: linguaplay, optional HSK1-HSK6, optional sanitized lesson tag
    const hskNum = resolveTokenHskLevel(
      card.token,
      cleanEntry.hsk ?? enricher.getHskLevel?.(card.token)
    );
    const hskTag = hskNum ? `HSK${hskNum}` : undefined;
    if (hskTag) {
      hskTagCounts[hskTag] = (hskTagCounts[hskTag] || 0) + 1;
    }

    const tagParts = ['linguaplay'];
    if (hskTag) tagParts.push(hskTag);
    const lessonTag = sanitizeAnkiTag(lessonName);
    if (lessonTag && lessonTag.toLowerCase() !== 'linguaplay') {
      tagParts.push(`lesson_${lessonTag}`);
    }

    return {
      word: sanitizeAnkiHtmlField(card.token, false),
      pinyin: sanitizeAnkiHtmlField(pinyin, false),
      spokenSandhi: sanitizeAnkiHtmlField(spokenSandhi, false),
      meaning,
      contextSentence: sanitizeAnkiHtmlField(card.sentence, false),
      sentenceTranslation: sanitizeAnkiHtmlField(card.translation, false),
      personalNote,
      frameImageHtml,
      frameImageFilename,
      source,
      tags: tagParts.join(' '),
      hskTag
    };
  });

  const tsvHeader = [
    '#separator:tab',
    '#html:true',
    '#tags column:10',
    '#columns:Word\tPinyin\tSpoken Sandhi\tMeaning\tContext Sentence\tSentence Translation\tPersonal Note\tFrame Image\tSource\tTags'
  ].join('\n');

  const tsvBody = rows
    .map((r) =>
      [
        r.word,
        r.pinyin,
        r.spokenSandhi,
        r.meaning,
        r.contextSentence,
        r.sentenceTranslation,
        r.personalNote,
        r.frameImageHtml,
        r.source,
        r.tags
      ].join('\t')
    )
    .join('\n');

  const tsv = rows.length > 0 ? `${tsvHeader}\n${tsvBody}\n` : `${tsvHeader}\n`;

  const plainHeader =
    '#separator:tab\n#html:false\n#tags column:9\n#columns:Word\tPinyin\tSpoken Sandhi\tMeaning\tContext Sentence\tSentence Translation\tPersonal Note\tSource\tTags\n';
  const plainBody = rows
    .map((r) =>
      [
        sanitizeAnkiPlainField(r.word),
        sanitizeAnkiPlainField(r.pinyin),
        sanitizeAnkiPlainField(r.spokenSandhi),
        sanitizeAnkiPlainField(r.meaning),
        sanitizeAnkiPlainField(r.contextSentence),
        sanitizeAnkiPlainField(r.sentenceTranslation),
        sanitizeAnkiPlainField(r.personalNote.replace(/<br>/g, ' ')),
        sanitizeAnkiPlainField(r.source),
        sanitizeAnkiPlainField(r.tags)
      ].join('\t')
    )
    .join('\n');
  const plainTsv = rows.length > 0 ? `${plainHeader}${plainBody}\n` : plainHeader;

  const mediaFiles = Array.from(mediaMap.values());
  const readme = buildAnkiImportReadme(rows.length, mediaFiles.length);

  const zipFiles: ZipInputFile[] = [
    { name: 'linguaplay_deck.tsv', data: UTF8_ENCODER.encode(tsv) },
    { name: 'README_ANKI_IMPORT.txt', data: UTF8_ENCODER.encode(readme) },
    ...mediaFiles.map((m) => ({ name: m.path, data: m.bytes }))
  ];

  const zipBytes = createStoreZip(zipFiles, timestamp);

  const preview: AnkiBundlePreview = {
    cardCount: rows.length,
    imageCount: mediaFiles.length,
    estimatedBytes: zipBytes.length,
    hskTagCounts,
    cardsWithNotes,
    cardsWithSandhi
  };

  return {
    zipBytes,
    tsv,
    plainTsv,
    readme,
    mediaFiles,
    preview,
    rows
  };
}

/**
 * Lightweight preview calculation without serializing the full ZIP buffer.
 */
export function previewAnkiMediaBundle(
  cards: MediaFlashcard[],
  enricher: AnkiCardEnricher = {}
): AnkiBundlePreview {
  return buildAnkiMediaBundle(cards, enricher).preview;
}
