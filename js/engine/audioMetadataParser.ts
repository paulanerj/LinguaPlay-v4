/**
 * PURPOSE: Phase 62 — Pure Zero-Dependency MP3 ID3v2.3 / ID3v2.4 Metadata & Lyrics Reader (Zero DOM).
 * WHY THIS EXISTS: Automatically extracts song title (TIT2), artist (TPE1), album (TALB),
 *                  unsynchronized lyrics (USLT), and synchronized lyrics (SYLT -> .lrc) from
 *                  learner-dropped MP3 files using pure DataView binary parsing with strict
 *                  bounds validation — adding 0 KB of third-party npm dependencies.
 */

export interface ParsedAudioMetadata {
  hasId3Tag: boolean;
  id3Version?: string;
  title?: string;
  artist?: string;
  album?: string;
  unsyncedLyrics?: string;
  syncedLyricsLrc?: string;
}

function readSyncsafe32(view: DataView, offset: number): number {
  if (offset + 4 > view.byteLength) return 0;
  const b0 = view.getUint8(offset);
  const b1 = view.getUint8(offset + 1);
  const b2 = view.getUint8(offset + 2);
  const b3 = view.getUint8(offset + 3);
  return ((b0 & 0x7f) << 21) | ((b1 & 0x7f) << 14) | ((b2 & 0x7f) << 7) | (b3 & 0x7f);
}

function decodeLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

function decodeUtf16(bytes: Uint8Array, littleEndian: boolean): string {
  const usableLen = bytes.length - (bytes.length % 2);
  if (usableLen <= 0) return '';
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder(littleEndian ? 'utf-16le' : 'utf-16be', { fatal: false }).decode(
        bytes.subarray(0, usableLen)
      );
    } catch {
      // Fall through to manual decoder
    }
  }
  let out = '';
  for (let i = 0; i < usableLen; i += 2) {
    const code = littleEndian ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1];
    out += String.fromCharCode(code);
  }
  return out;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    try {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    } catch {
      // Fall through
    }
  }
  return decodeLatin1(bytes);
}

function decodeId3Text(encoding: number, payload: Uint8Array): string {
  if (payload.length === 0) return '';

  let decoded = '';
  if (encoding === 0) {
    decoded = decodeLatin1(payload);
  } else if (encoding === 1) {
    if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      decoded = decodeUtf16(payload.subarray(2), true);
    } else if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
      decoded = decodeUtf16(payload.subarray(2), false);
    } else {
      decoded = decodeUtf16(payload, true);
    }
  } else if (encoding === 2) {
    decoded = decodeUtf16(payload, false);
  } else {
    decoded = decodeUtf8(payload);
  }

  return decoded.replace(/\u0000+$/g, '').replace(/\u0000/g, ' ').trim();
}

/**
 * Finds the byte index immediately following the null terminator for a given ID3 text encoding.
 */
function findTerminatorEnd(bytes: Uint8Array, start: number, encoding: number): number {
  const isDoubleByte = encoding === 1 || encoding === 2;
  if (isDoubleByte) {
    for (let i = start; i + 1 < bytes.length; i += 2) {
      if (bytes[i] === 0 && bytes[i + 1] === 0) {
        return i + 2;
      }
    }
    return bytes.length;
  }

  for (let i = start; i < bytes.length; i++) {
    if (bytes[i] === 0) {
      return i + 1;
    }
  }
  return bytes.length;
}

function formatMsToLrcTag(ms: number): string {
  const safeMs = Math.max(0, Math.round(ms));
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  const centis = Math.floor((safeMs % 1000) / 10);
  return `[${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(centis).padStart(2, '0')}]`;
}

function parseUsltFrame(frameBytes: Uint8Array): string {
  // Format: [1 byte encoding] [3 bytes lang] [null-terminated content descriptor] [lyrics text]
  if (frameBytes.length < 5) return '';
  const encoding = frameBytes[0];
  const lyricsStart = findTerminatorEnd(frameBytes, 4, encoding);
  if (lyricsStart >= frameBytes.length) return '';
  return decodeId3Text(encoding, frameBytes.subarray(lyricsStart));
}

function parseSyltFrame(frameBytes: Uint8Array): string {
  // Format: [1 byte encoding] [3 bytes lang] [1 byte timeStampFormat (2=ms)] [1 byte contentType] [null-term descriptor] [entries...]
  if (frameBytes.length < 8) return '';
  const encoding = frameBytes[0];
  const timeStampFormat = frameBytes[4];
  if (timeStampFormat !== 2) return ''; // Only millisecond timestamps can convert deterministically to .lrc

  let offset = findTerminatorEnd(frameBytes, 6, encoding);
  const lines: string[] = [];

  while (offset < frameBytes.length) {
    const textEndWithNull = findTerminatorEnd(frameBytes, offset, encoding);
    const nullLen = encoding === 1 || encoding === 2 ? 2 : 1;
    const textSliceEnd = Math.max(offset, textEndWithNull - nullLen);
    if (textEndWithNull + 4 > frameBytes.length) break;

    const text = decodeId3Text(encoding, frameBytes.subarray(offset, textSliceEnd))
      .replace(/\r?\n/g, ' ')
      .trim();

    const tsView = new DataView(
      frameBytes.buffer,
      frameBytes.byteOffset + textEndWithNull,
      4
    );
    const timestampMs = tsView.getUint32(0, false);
    if (text) {
      lines.push(`${formatMsToLrcTag(timestampMs)}${text}`);
    }

    offset = textEndWithNull + 4;
  }

  return lines.join('\n');
}

/**
 * Parses ID3v2.3 / ID3v2.4 metadata and embedded lyrics from an MP3 buffer.
 * Strictly bounds-checked so malformed or truncated inputs never throw.
 */
export function parseMp3Id3Metadata(input: ArrayBuffer | Uint8Array): ParsedAudioMetadata {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 10) {
    return { hasId3Tag: false };
  }

  // Check "ID3" magic signature
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
    return { hasId3Tag: false };
  }

  const majorVersion = bytes[3];
  const revision = bytes[4];
  const flags = bytes[5];

  // Only ID3v2.3 and ID3v2.4 use 4-char frame IDs
  if (majorVersion !== 3 && majorVersion !== 4) {
    return { hasId3Tag: true, id3Version: `2.${majorVersion}.${revision}` };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tagSize = readSyncsafe32(view, 6);
  const tagEnd = Math.min(bytes.byteLength, 10 + tagSize);

  let offset = 10;

  // Optional extended header (bit 6 of flags)
  if ((flags & 0x40) !== 0) {
    if (offset + 4 > tagEnd) {
      return { hasId3Tag: true, id3Version: `2.${majorVersion}.${revision}` };
    }
    const extSize = majorVersion === 4 ? readSyncsafe32(view, offset) : view.getUint32(offset, false) + 4;
    if (extSize <= 0 || offset + extSize > tagEnd) {
      return { hasId3Tag: true, id3Version: `2.${majorVersion}.${revision}` };
    }
    offset += extSize;
  }

  const result: ParsedAudioMetadata = {
    hasId3Tag: true,
    id3Version: `2.${majorVersion}.${revision}`
  };

  let guardIterations = 0;
  while (offset + 10 <= tagEnd && guardIterations < 512) {
    guardIterations += 1;

    // Padding region starts with 0x00
    if (bytes[offset] === 0x00) break;

    const frameId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    if (!/^[A-Z0-9]{4}$/.test(frameId)) break;

    const frameSize =
      majorVersion === 4 ? readSyncsafe32(view, offset + 4) : view.getUint32(offset + 4, false);
    const frameDataStart = offset + 10;
    const frameDataEnd = frameDataStart + frameSize;

    if (frameSize <= 0 || frameDataEnd > tagEnd) {
      break;
    }

    const frameBytes = bytes.subarray(frameDataStart, frameDataEnd);

    if (frameId === 'TIT2' && !result.title && frameBytes.length >= 2) {
      const val = decodeId3Text(frameBytes[0], frameBytes.subarray(1));
      if (val) result.title = val;
    } else if (frameId === 'TPE1' && !result.artist && frameBytes.length >= 2) {
      const val = decodeId3Text(frameBytes[0], frameBytes.subarray(1));
      if (val) result.artist = val;
    } else if (frameId === 'TALB' && !result.album && frameBytes.length >= 2) {
      const val = decodeId3Text(frameBytes[0], frameBytes.subarray(1));
      if (val) result.album = val;
    } else if (frameId === 'USLT' && !result.unsyncedLyrics) {
      const val = parseUsltFrame(frameBytes);
      if (val) result.unsyncedLyrics = val;
    } else if (frameId === 'SYLT' && !result.syncedLyricsLrc) {
      const val = parseSyltFrame(frameBytes);
      if (val) result.syncedLyricsLrc = val;
    }

    offset = frameDataEnd;
  }

  return result;
}
