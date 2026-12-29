/**
 * PURPOSE: Off-Main-Thread Lexicon & Deterministic Segmentation Web Worker.
 * WHY THIS EXISTS: Keeps 13MB lexicon loading, binary IndexedDB caching, Trie construction,
 *                  and batch subtitle segmentation completely off the UI thread (60fps boot & scroll).
 * INVARIANT: Uses the exact deterministic TokenTrie + SegmentationPostProcessor pipeline.
 */

import { TokenTrie } from '../tokenTrie.ts';
import { SegmentationPostProcessor } from '../segmentationPostProcessor.ts';
import { decodeLexiconBinary, encodeLexiconBinary, PackedDictEntry } from '../engine/lexiconCodec.ts';
import { readCachedLexicon, writeCachedLexicon } from '../engine/lexiconCache.ts';
import { HANZI_RE } from '../engine/sharedUtils.ts';

type WorkerRequest =
  | { type: 'INIT'; url: string; curatedWords: Array<[string, PackedDictEntry]> }
  | { type: 'INIT_BUFFER'; buffer: ArrayBuffer; curatedWords: Array<[string, PackedDictEntry]> }
  | { type: 'PREPARE_SUBTITLES'; requestId: number; subtitles: Array<{ id: number; text: string }> }
  | { type: 'LOOKUP'; requestId: number; token: string }
  | { type: 'SEARCH'; requestId: number; query: string; limit: number };

const workerDict = new Map<string, PackedDictEntry>();
const curatedMap = new Map<string, PackedDictEntry>();
const workerTrie = new TokenTrie();
const postProcessor = new SegmentationPostProcessor();
let initialized = false;

function hydrateTrieFromDict() {
  workerTrie.clear();
  workerDict.forEach((_, word) => {
    workerTrie.insert(word);
  });
}

function mergeCurated() {
  curatedMap.forEach((val, key) => {
    workerDict.set(key, val);
  });
}

const WORKER_FETCH_BACKOFF_MS = [400, 800, 1500, 2500];

function isHtmlContentType(contentType: string | null): boolean {
  return Boolean(contentType && /\btext\/html\b/i.test(contentType));
}

async function fetchLexiconJsonWithRetry(url: string, attempts = 5): Promise<Record<string, unknown>> {
  let lastError: unknown = null;
  for (let i = 0; i < attempts; i++) {
    try {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) {
        throw new Error(`Lexicon fetch failed: ${response.status} ${response.statusText}`);
      }
      if (isHtmlContentType(response.headers?.get?.('content-type') || null)) {
        throw new Error('Lexicon fetch returned HTML instead of JSON');
      }
      const data = (await response.json()) as Record<string, unknown>;
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        throw new Error('Lexicon payload root is not a JSON object');
      }
      return data;
    } catch (err) {
      lastError = err;
      if (i < attempts - 1) {
        const delayMs = WORKER_FETCH_BACKOFF_MS[Math.min(i, WORKER_FETCH_BACKOFF_MS.length - 1)];
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  // Offline / proxy fallback: try Service Worker Cache Storage if available
  if (typeof caches !== 'undefined') {
    try {
      const cached = await caches.match(url);
      if (cached && cached.ok && !isHtmlContentType(cached.headers?.get?.('content-type') || null)) {
        const data = (await cached.json()) as Record<string, unknown>;
        if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
          return data;
        }
      }
    } catch {
      // Ignore cache API errors
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError || 'Lexicon fetch failed'));
}

async function compileAndPostReady(
  rawData: Record<string, unknown> | null,
  startedAt: number
) {
  if (typeof rawData === 'object' && rawData !== null && !Array.isArray(rawData)) {
    for (const word in rawData) {
      if (!Object.prototype.hasOwnProperty.call(rawData, word) || curatedMap.has(word)) continue;
      const info = rawData[word];
      if (Array.isArray(info) && info.length >= 2 && typeof info[0] === 'string' && typeof info[1] === 'string') {
        const pos = typeof info[2] === 'string' && info[2] !== 'unknown' ? info[2] : undefined;
        workerDict.set(word, { pinyin: info[0], meaning: info[1], pos });
      } else if (typeof info === 'object' && info !== null) {
        const obj = info as PackedDictEntry;
        if (obj.pinyin && obj.meaning) {
          workerDict.set(word, obj);
        }
      }
    }
  }

  // Release giant parsed JSON object before constructing Trie to cut iOS Safari peak RAM in half
  rawData = null;
  await new Promise((resolve) => setTimeout(resolve, 0));

  hydrateTrieFromDict();
  initialized = true;
  const durationMs = Math.round(performance.now() - startedAt);

  self.postMessage({
    type: 'READY',
    source: 'network',
    entryCount: workerDict.size,
    nodeCount: workerTrie.getNodeCount(),
    durationMs
  });

  // Defer binary IndexedDB persistence slightly so iOS WebKit finishes re-segmentation cleanly first
  setTimeout(() => {
    try {
      const binary = encodeLexiconBinary(workerDict);
      void writeCachedLexicon(binary, workerDict.size);
    } catch {
      // Non-fatal: cache write skipped under storage quota pressure
    }
  }, 600);
}

async function handleInit(url: string, curatedWords: Array<[string, PackedDictEntry]>) {
  const startedAt = performance.now();

  curatedMap.clear();
  curatedWords.forEach(([w, e]) => curatedMap.set(w, e));
  workerDict.clear();
  mergeCurated();

  try {
    // 1. Try instant warm load from IndexedDB binary cache
    try {
      const cached = await readCachedLexicon();
      if (cached) {
        const decoded = decodeLexiconBinary(cached.buffer);
        if (decoded && decoded.size > 1000) {
          decoded.forEach((val, key) => {
            if (!curatedMap.has(key)) workerDict.set(key, val);
          });
          hydrateTrieFromDict();
          initialized = true;
          const durationMs = Math.round(performance.now() - startedAt);
          self.postMessage({
            type: 'READY',
            source: 'indexeddb',
            entryCount: workerDict.size,
            nodeCount: workerTrie.getNodeCount(),
            durationMs
          });
          return;
        }
      }
    } catch {
      // Non-fatal: proceed to cold network fetch
    }

    // 2. Cold fetch & compile off-thread, then persist binary cache to IndexedDB
    const rawData = await fetchLexiconJsonWithRetry(url, 5);
    await compileAndPostReady(rawData, startedAt);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: 'ERROR',
      message
    });
  }
}

async function handleInitBuffer(buffer: ArrayBuffer, curatedWords: Array<[string, PackedDictEntry]>) {
  const startedAt = performance.now();

  curatedMap.clear();
  curatedWords.forEach(([w, e]) => curatedMap.set(w, e));
  workerDict.clear();
  mergeCurated();

  try {
    const text = new TextDecoder('utf-8').decode(buffer);
    const rawData = JSON.parse(text) as Record<string, unknown>;
    await compileAndPostReady(rawData, startedAt);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    self.postMessage({
      type: 'ERROR',
      message
    });
  }
}

function handlePrepareSubtitles(
  requestId: number,
  subtitles: Array<{ id: number; text: string }>
) {
  const startedAt = performance.now();
  const tokensById: Record<number, string[]> = {};
  const entries: Record<string, PackedDictEntry> = {};

  for (let i = 0; i < subtitles.length; i++) {
    const sub = subtitles[i];
    const rawTokens = workerTrie.segment(sub.text);
    const refined = postProcessor.process(rawTokens);
    tokensById[sub.id] = refined;

    for (let j = 0; j < refined.length; j++) {
      const token = refined[j];
      if (!entries[token]) {
        const found = workerDict.get(token);
        if (found) {
          entries[token] = found;
        }
      }
    }
  }

  const durationMs = Math.round(performance.now() - startedAt);
  self.postMessage({
    type: 'SUBTITLES_PREPARED',
    requestId,
    tokensById,
    entries,
    durationMs,
    initialized
  });
}

function handleLookup(requestId: number, token: string) {
  const entry = workerDict.get(token) || null;
  self.postMessage({
    type: 'LOOKUP_RESULT',
    requestId,
    token,
    entry
  });
}

function stripPinyinMarks(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ü/g, 'u')
    .replace(/[1-5]/g, '')
    .replace(/\s+/g, '');
}

function handleSearch(requestId: number, rawQuery: string, limit: number) {
  const query = rawQuery.trim();
  if (!query) {
    self.postMessage({ type: 'SEARCH_RESULT', requestId, results: [] });
    return;
  }

  const maxResults = Math.max(1, Math.min(40, limit || 24));
  const hasCjk = HANZI_RE.test(query);
  const qLower = query.toLowerCase();
  const qPinyin = stripPinyinMarks(query);
  const escapedEn = qLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const enWordRegex = !hasCjk && qLower.length >= 2 ? new RegExp(`\\b${escapedEn}\\b`, 'i') : null;

  const scored: Array<{ token: string; entry: PackedDictEntry; score: number }> = [];

  workerDict.forEach((entry, token) => {
    let score = 0;

    if (hasCjk) {
      if (token === query) {
        score = 1000;
      } else if (token.startsWith(query)) {
        score = 650 - token.length * 10;
      } else if (token.includes(query)) {
        score = 350 - token.length * 10;
      }
    } else {
      const pyNorm = stripPinyinMarks(entry.pinyin || '');
      if (qPinyin.length >= 2) {
        if (pyNorm === qPinyin) {
          score = Math.max(score, 820 - token.length * 12);
        } else if (pyNorm.startsWith(qPinyin)) {
          score = Math.max(score, 520 - token.length * 10);
        }
      }

      const meaningLower = (entry.meaning || '').toLowerCase();
      if (meaningLower) {
        if (enWordRegex && enWordRegex.test(meaningLower)) {
          // Boost shorter everyday words & definitions where the match appears early
          const idx = meaningLower.search(enWordRegex);
          const posBonus = idx < 18 ? 140 : idx < 45 ? 60 : 0;
          score = Math.max(score, 580 + posBonus - token.length * 18);
        } else if (qLower.length >= 3 && meaningLower.includes(qLower)) {
          score = Math.max(score, 260 - token.length * 12);
        }
      }
    }

    if (score > 0) {
      if (entry.hsk) {
        score += (7 - Math.min(6, entry.hsk)) * 45;
      }
      if (/^surname\b/i.test(entry.meaning || '') && !entry.meaning.includes(';')) {
        score -= 180;
      }
      scored.push({ token, entry, score });
    }
  });

  scored.sort((a, b) => b.score - a.score || a.token.length - b.token.length);
  const results = scored.slice(0, maxResults).map((s) => ({
    token: s.token,
    entry: s.entry
  }));

  self.postMessage({
    type: 'SEARCH_RESULT',
    requestId,
    results
  });
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  switch (msg.type) {
    case 'INIT':
      void handleInit(msg.url, msg.curatedWords);
      break;
    case 'INIT_BUFFER':
      void handleInitBuffer(msg.buffer, msg.curatedWords);
      break;
    case 'PREPARE_SUBTITLES':
      handlePrepareSubtitles(msg.requestId, msg.subtitles);
      break;
    case 'LOOKUP':
      handleLookup(msg.requestId, msg.token);
      break;
    case 'SEARCH':
      handleSearch(msg.requestId, msg.query, msg.limit);
      break;
  }
};
