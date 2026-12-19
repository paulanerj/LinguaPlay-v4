/**
 * PURPOSE: Universal SRT & WebVTT Subtitle Parsing.
 * WHY THIS EXISTS: Deterministically converts SRT or VTT files into structured Subtitle objects.
 * CONTRACT:
 *   - Input: Raw SRT or VTT string.
 *   - Output: Array of Subtitle objects sorted with monotonic numeric IDs.
 */

import { Subtitle } from './state.ts';

const TIME_LINE_RE =
  /(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})\s*-->\s*(?:(\d{1,2}):)?(\d{2}):(\d{2})[,.](\d{3})/;

export function parseSRT(data: string): Subtitle[] {
  const normalized = data.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = normalized.trim().split(/\n\s*\n/);
  const subs: Subtitle[] = [];
  let autoId = 1;

  for (const block of blocks) {
    const rawLines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (rawLines.length === 0) continue;

    // Skip WebVTT header or NOTE comments
    if (rawLines[0].startsWith('WEBVTT') || rawLines[0].startsWith('NOTE')) {
      continue;
    }

    let timeLineIdx = -1;
    let timeMatch: RegExpMatchArray | null = null;
    for (let i = 0; i < Math.min(2, rawLines.length); i++) {
      const m = rawLines[i].match(TIME_LINE_RE);
      if (m) {
        timeLineIdx = i;
        timeMatch = m;
        break;
      }
    }

    if (timeLineIdx === -1 || !timeMatch) continue;

    const parsedId = timeLineIdx === 1 ? parseInt(rawLines[0], 10) : NaN;
    const id = Number.isFinite(parsedId) ? parsedId : autoId;
    autoId = Math.max(autoId + 1, id + 1);

    const start = partsToSeconds(timeMatch[1], timeMatch[2], timeMatch[3], timeMatch[4]);
    const end = partsToSeconds(timeMatch[5], timeMatch[6], timeMatch[7], timeMatch[8]);

    // Strip basic HTML/VTT formatting tags cleanly and detect bilingual Chinese + English cues
    const contentLines = rawLines
      .slice(timeLineIdx + 1)
      .map((l) => l.replace(/<[^>]+>/g, '').trim())
      .filter(Boolean);

    const cjkLines = contentLines.filter((l) => /[\u4e00-\u9fff]/.test(l));
    const nonCjkLines = contentLines.filter((l) => !/[\u4e00-\u9fff]/.test(l));

    let text = '';
    let translation: string | undefined;

    if (cjkLines.length > 0 && nonCjkLines.length > 0) {
      text = cjkLines.join(' ').trim();
      translation = nonCjkLines.join(' ').trim();
    } else {
      text = contentLines.join(' ').trim();
    }

    if (text) {
      subs.push(translation ? { id, start, end, text, translation } : { id, start, end, text });
    }
  }

  return subs;
}

function partsToSeconds(hStr: string | undefined, mStr: string, sStr: string, msStr: string): number {
  const h = hStr ? parseInt(hStr, 10) : 0;
  const m = parseInt(mStr, 10);
  const s = parseInt(sStr, 10);
  const ms = parseInt(msStr, 10);
  return h * 3600 + m * 60 + s + ms / 1000;
}
