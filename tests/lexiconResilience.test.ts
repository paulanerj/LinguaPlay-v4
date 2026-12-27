/**
 * PURPOSE: Unit tests for Safari/WebKit lexicon resilience, IndexedDB timeout guards,
 *          retry backoff on transient proxy errors, and worker-crash local fallback.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  LexiconWorkerClient,
  looksLikeJsonObjectBuffer
} from '../js/engine/lexiconWorkerClient.ts';
import { readCachedLexicon } from '../js/engine/lexiconCache.ts';
import { BUNDLED_SUBTITLES_BY_URL } from '../js/data/bundledSubtitles.ts';
import { CLASSIC_FILMS_MANIFEST } from '../js/data/classicFilmsManifest.ts';
import { parseSRT } from '../js/subtitleParser.ts';

function toArrayBuffer(text: string): ArrayBuffer {
  const bytes = new TextEncoder().encode(text);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
}

function makeResponse(
  body: string,
  init: { status?: number; contentType?: string } = {}
): Response {
  const status = init.status ?? 200;
  const contentType = init.contentType ?? 'application/json; charset=utf-8';
  const buf = toArrayBuffer(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'Service Unavailable',
    headers: {
      get: (name: string) => (name.toLowerCase() === 'content-type' ? contentType : null)
    } as Headers,
    arrayBuffer: async () => buf
  } as unknown as Response;
}

describe('Safari Lexicon Resilience & Recovery', () => {
  const originalWindow = globalThis.window;
  const originalWorker = globalThis.Worker;
  const originalCaches = (globalThis as { caches?: unknown }).caches;
  const originalIndexedDB = (globalThis as { indexedDB?: unknown }).indexedDB;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: { location: { href: 'https://example.test/' } },
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'Worker', {
      value: class DummyWorker {},
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'caches', {
      value: undefined,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: undefined,
      configurable: true,
      writable: true
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'window', {
      value: originalWindow,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'Worker', {
      value: originalWorker,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'caches', {
      value: originalCaches,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true
    });
  });

  test('looksLikeJsonObjectBuffer distinguishes valid JSON objects from HTML proxy pages', () => {
    expect(looksLikeJsonObjectBuffer(toArrayBuffer('{"你好":["nǐ hǎo","hello"]}'))).toBe(true);
    expect(looksLikeJsonObjectBuffer(toArrayBuffer('  \n\t {"a":["a","a"]}'))).toBe(true);
    expect(looksLikeJsonObjectBuffer(toArrayBuffer('<!DOCTYPE html><html>502 Bad Gateway</html>'))).toBe(false);
    expect(looksLikeJsonObjectBuffer(toArrayBuffer('[]'))).toBe(false);
  });

  test('fetchLexiconBufferOnMainThread retries transient 503 responses and recovers cleanly', async () => {
    let calls = 0;
    const sampleJson = JSON.stringify({ 你好: ['nǐ hǎo', 'hello'] });
    const mockFetch = (async () => {
      calls++;
      if (calls < 3) {
        return makeResponse('Service Unavailable', { status: 503, contentType: 'text/plain' });
      }
      return makeResponse(sampleJson, { status: 200 });
    }) as unknown as typeof fetch;

    const client = new LexiconWorkerClient({
      fetchBackoffMs: [5, 5, 5],
      fetchImpl: mockFetch
    });

    const buf = await client.fetchLexiconBufferOnMainThread('/data/cn_lexicon_large.json');
    expect(calls).toBe(3);
    expect(new TextDecoder().decode(buf)).toBe(sampleJson);
  });

  test('fetchLexiconBufferOnMainThread rejects 200 OK HTML proxy pages and falls back to Cache Storage', async () => {
    const cachedJson = JSON.stringify({ 铁扇公主: ['tiě shàn gōng zhǔ', 'Princess Iron Fan'] });
    const mockFetch = (async () =>
      makeResponse('<!DOCTYPE html><html>Sign in</html>', {
        status: 200,
        contentType: 'text/html; charset=utf-8'
      })) as unknown as typeof fetch;

    Object.defineProperty(globalThis, 'caches', {
      value: {
        match: async () => makeResponse(cachedJson, { status: 200 })
      },
      configurable: true,
      writable: true
    });

    const client = new LexiconWorkerClient({
      fetchBackoffMs: [5],
      fetchImpl: mockFetch
    });

    const buf = await client.fetchLexiconBufferOnMainThread('/data/cn_lexicon_large.json', 2);
    expect(new TextDecoder().decode(buf)).toBe(cachedJson);
  });

  test('recovers seamlessly via chunked main-thread fallback when Safari Web Worker crashes', async () => {
    let workerSpawnCount = 0;
    const lexiconPayload = JSON.stringify({
      火焰山: ['huǒ yàn shān', 'Flaming Mountains', 'noun'],
      芭蕉扇: ['bā jiāo shàn', 'Palm-leaf fan', 'noun'],
      孙悟空: ['sūn wù kōng', 'Sun Wukong', 'noun'],
      借: ['jiè', 'to borrow', 'verb']
    });

    const mockFetch = (async () => makeResponse(lexiconPayload, { status: 200 })) as unknown as typeof fetch;

    const client = new LexiconWorkerClient({
      fetchBackoffMs: [5],
      workerRetryDelayMs: 5,
      minFullEntryCount: 4,
      fetchImpl: mockFetch,
      createWorker: () => {
        workerSpawnCount++;
        const fakeWorker = {
          onmessage: null as ((ev: MessageEvent) => void) | null,
          onerror: null as ((ev: ErrorEvent) => void) | null,
          postMessage: () => {
            setTimeout(() => {
              fakeWorker.onerror?.({ message: 'Safari module worker blocked' } as ErrorEvent);
            }, 2);
          },
          terminate: () => {}
        };
        return fakeWorker as unknown as Worker;
      }
    });

    const info = await client.init('/data/cn_lexicon_large.json', [
      ['你好', { pinyin: 'nǐ hǎo', meaning: 'Hello', hsk: 1 }]
    ]);

    expect(workerSpawnCount).toBe(2); // initial attempt + 1 clean retry before engaging fallback
    expect(client.isReady()).toBe(true);
    expect(client.isLocalFallbackActive()).toBe(true);
    expect(info.source).toBe('network');
    expect(info.entryCount).toBe(5);

    const lookedUp = await client.lookup('芭蕉扇');
    expect(lookedUp?.pinyin).toBe('bā jiāo shàn');

    const prepared = await client.prepareSubtitles([{ id: 1, text: '孙悟空借芭蕉扇' }]);
    expect(prepared.tokensById[1]).toEqual(['孙悟空', '借', '芭蕉扇']);
    expect(prepared.entries['火焰山']).toBeUndefined();
    expect(prepared.entries['芭蕉扇']?.meaning).toBe('Palm-leaf fan');

    const hits = await client.search('Flaming');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].token).toBe('火焰山');
  });

  test('readCachedLexicon resolves null cleanly when Safari IndexedDB triggers onblocked or hangs', async () => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: {
        open: () => {
          const req: Record<string, unknown> = {};
          setTimeout(() => {
            const onblocked = req.onblocked as (() => void) | undefined;
            onblocked?.();
          }, 5);
          return req;
        }
      },
      configurable: true,
      writable: true
    });

    const started = Date.now();
    const blockedResult = await readCachedLexicon('cn_lexicon_lplex2', 200);
    expect(blockedResult).toBeNull();
    expect(Date.now() - started).toBeLessThan(150);

    // Also verify silent hang resolves via timeout guard
    Object.defineProperty(globalThis, 'indexedDB', {
      value: {
        open: () => ({})
      },
      configurable: true,
      writable: true
    });
    const hungResult = await readCachedLexicon('cn_lexicon_lplex2', 40);
    expect(hungResult).toBeNull();
  });

  test('keeps only Princess Iron Fan inline-bundled for 0ms startup while lazy subtitle files live in public/data/subtitles/', () => {
    const pifUrl = '/data/princess_iron_fan_bilingual.srt';
    const bundled = BUNDLED_SUBTITLES_BY_URL[pifUrl];
    expect(typeof bundled).toBe('string');
    const diskPif = fs.readFileSync(path.resolve(process.cwd(), `public${pifUrl}`), 'utf8');
    expect(bundled).toBe(diskPif);

    const pifCues = parseSRT(bundled);
    expect(pifCues.length).toBe(341);

    // Phase 55 Mobile Startup Performance Rule: non-default films must NOT bloat the JS bundle
    for (const film of CLASSIC_FILMS_MANIFEST) {
      if (film.id !== 'princess_iron_fan') {
        expect(BUNDLED_SUBTITLES_BY_URL[film.srtUrl]).toBeUndefined();
      }
      const lazyDiskPath = path.resolve(process.cwd(), `public/data/subtitles/${film.id}.srt`);
      expect(fs.existsSync(lazyDiskPath)).toBe(true);
    }
  });
});
