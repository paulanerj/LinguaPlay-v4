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

type WorkerRequest =
  | { type: 'INIT'; url: string; curatedWords: Array<[string, PackedDictEntry]> }
  | { type: 'PREPARE_SUBTITLES'; requestId: number; subtitles: Array<{ id: number; text: string }> }
  | { type: 'LOOKUP'; requestId: number; token: string };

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

async function handleInit(url: string, curatedWords: Array<[string, PackedDictEntry]>) {
  const startedAt = performance.now();

  curatedMap.clear();
  curatedWords.forEach(([w, e]) => curatedMap.set(w, e));
  workerDict.clear();
  mergeCurated();

  try {
    // 1. Try instant warm load from IndexedDB binary cache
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

    // 2. Cold fetch & compile off-thread, then persist binary cache to IndexedDB
    const response = await fetch(url);
    if (!response.ok) {
      throw new Error(`Lexicon fetch failed: ${response.status} ${response.statusText}`);
    }
    const rawData = (await response.json()) as Record<string, unknown>;

    if (typeof rawData === 'object' && rawData !== null && !Array.isArray(rawData)) {
      for (const [word, info] of Object.entries(rawData)) {
        if (curatedMap.has(word)) continue;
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

    // Write precompiled binary artifact asynchronously so subsequent boots are instant
    const binary = encodeLexiconBinary(workerDict);
    void writeCachedLexicon(binary, workerDict.size);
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

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  switch (msg.type) {
    case 'INIT':
      void handleInit(msg.url, msg.curatedWords);
      break;
    case 'PREPARE_SUBTITLES':
      handlePrepareSubtitles(msg.requestId, msg.subtitles);
      break;
    case 'LOOKUP':
      handleLookup(msg.requestId, msg.token);
      break;
  }
};
