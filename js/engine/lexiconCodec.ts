/**
 * PURPOSE: Compact Binary Lexicon Codec (LPLEX2).
 * WHY THIS EXISTS: Avoids re-parsing 13MB of pretty-printed JSON on every app launch by
 *                  packing the dictionary into a contiguous UTF-8 ArrayBuffer for IndexedDB.
 */

export interface PackedDictEntry {
  pinyin: string;
  meaning: string;
  pos?: string;
  hsk?: number;
  frequencyBand?: 'common' | 'mid' | 'rare';
}

const MAGIC = 0x4c504c58; // 'LPLX'
const FORMAT_VERSION = 2;
const HEADER_BYTES = 12;

function sanitizeField(val: string | undefined): string {
  if (!val) return '';
  return val.replace(/[\t\r\n]/g, ' ').trim();
}

export function encodeLexiconBinary(entries: Map<string, PackedDictEntry>): ArrayBuffer {
  const lines: string[] = new Array(entries.size);
  let idx = 0;

  entries.forEach((entry, word) => {
    const hsk = entry.hsk ? String(entry.hsk) : '';
    const freq = entry.frequencyBand || '';
    const pos = entry.pos && entry.pos !== 'unknown' ? sanitizeField(entry.pos) : '';
    lines[idx++] = `${sanitizeField(word)}\t${sanitizeField(entry.pinyin)}\t${sanitizeField(entry.meaning)}\t${pos}\t${hsk}\t${freq}`;
  });

  const encoder = new TextEncoder();
  const payload = encoder.encode(lines.join('\n'));

  const buffer = new ArrayBuffer(HEADER_BYTES + payload.byteLength);
  const view = new DataView(buffer);
  view.setUint32(0, MAGIC, false);
  view.setUint32(4, FORMAT_VERSION, false);
  view.setUint32(8, entries.size, false);

  new Uint8Array(buffer, HEADER_BYTES).set(payload);
  return buffer;
}

export function decodeLexiconBinary(buffer: ArrayBuffer): Map<string, PackedDictEntry> | null {
  if (buffer.byteLength < HEADER_BYTES) return null;

  const view = new DataView(buffer);
  const magic = view.getUint32(0, false);
  const version = view.getUint32(4, false);
  if (magic !== MAGIC || version !== FORMAT_VERSION) {
    return null;
  }

  const decoder = new TextDecoder();
  const text = decoder.decode(new Uint8Array(buffer, HEADER_BYTES));
  const map = new Map<string, PackedDictEntry>();

  let start = 0;
  const len = text.length;

  while (start < len) {
    let end = text.indexOf('\n', start);
    if (end === -1) end = len;
    const line = text.slice(start, end);
    start = end + 1;

    if (!line) continue;
    const p1 = line.indexOf('\t');
    if (p1 === -1) continue;
    const p2 = line.indexOf('\t', p1 + 1);
    if (p2 === -1) continue;
    const p3 = line.indexOf('\t', p2 + 1);
    if (p3 === -1) continue;
    const p4 = line.indexOf('\t', p3 + 1);
    const p5 = p4 === -1 ? -1 : line.indexOf('\t', p4 + 1);

    const word = line.slice(0, p1);
    const pinyin = line.slice(p1 + 1, p2);
    const meaning = line.slice(p2 + 1, p3);
    const pos = p4 === -1 ? line.slice(p3 + 1) : line.slice(p3 + 1, p4);
    const hskStr = p4 === -1 ? '' : p5 === -1 ? line.slice(p4 + 1) : line.slice(p4 + 1, p5);
    const freqStr = p5 === -1 ? '' : line.slice(p5 + 1);

    if (!word || !pinyin || !meaning) continue;

    const entry: PackedDictEntry = { pinyin, meaning };
    if (pos) entry.pos = pos;
    if (hskStr) {
      const parsed = Number(hskStr);
      if (parsed >= 1 && parsed <= 6) entry.hsk = parsed;
    }
    if (freqStr === 'common' || freqStr === 'mid' || freqStr === 'rare') {
      entry.frequencyBand = freqStr;
    }

    map.set(word, entry);
  }

  return map;
}
