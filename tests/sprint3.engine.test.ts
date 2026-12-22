/**
 * Sprint 3 Engine Unit Tests:
 *  - Phase 50: Pure Deterministic LRC Parser (lrcParser.ts)
 *  - Phase 52: Offline PWA Lesson Pack Cache Store (offlinePackStore.ts)
 */

import type { CuratedLesson } from '../js/data/lessonCatalog.ts';
import { convertLrcToSrt, isLrcText, parseLrcToCues } from '../js/engine/lrcParser.ts';
import {
  buildPackMediaKey,
  buildPackSrtKey,
  createOfflinePackStore,
  extractUniqueHanziChars,
  formatBytes,
  OfflinePackCacheLike,
  OfflinePackCacheStorageLike,
  OfflinePackStorageLike,
  PARTIAL_STREAM_NOTE
} from '../js/engine/offlinePackStore.ts';

function createMemoryStorage(): OfflinePackStorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    }
  };
}

function createMemoryCacheStorage(): {
  cacheStorage: OfflinePackCacheStorageLike;
  stores: Map<string, Map<string, Response>>;
} {
  const stores = new Map<string, Map<string, Response>>();

  const cacheStorage: OfflinePackCacheStorageLike = {
    open: async (name: string): Promise<OfflinePackCacheLike> => {
      if (!stores.has(name)) stores.set(name, new Map());
      const bucket = stores.get(name)!;
      return {
        put: async (req: string, res: Response) => {
          bucket.set(req, res.clone());
        },
        match: async (req: string) => {
          const hit = bucket.get(req);
          return hit ? hit.clone() : undefined;
        },
        delete: async (req: string) => bucket.delete(req)
      };
    },
    delete: async (name: string) => stores.delete(name)
  };

  return { cacheStorage, stores };
}

describe('Phase 50: Pure Deterministic LRC Parser', () => {
  test('detects LRC text accurately while rejecting SRT and plain text', () => {
    expect(isLrcText('[00:01.20]你好世界')).toBe(true);
    expect(isLrcText('[01:12.345]播客测试')).toBe(true);
    expect(isLrcText('1\n00:00:01,000 --> 00:00:03,000\n你好')).toBe(false);
    expect(isLrcText('今天天气真好。\n我们去散步吧。')).toBe(false);
  });

  test('parses [mm:ss.xx] and [mm:ss.xxx] tags with metadata and produces valid SRT', () => {
    const raw = `[ti:Beijing Morning Podcast]
[ar:Host Lin]
[al:Season 1]
[00:01.25]大家好，欢迎收听。
[00:04.500]今天天气非常不错。
[00:09.00]我们开始吧！`;

    const { cues, metadata } = parseLrcToCues(raw);
    expect(metadata.title).toBe('Beijing Morning Podcast');
    expect(metadata.artist).toBe('Host Lin');
    expect(metadata.album).toBe('Season 1');
    expect(metadata.offsetMs).toBe(0);

    expect(cues).toHaveLength(3);
    expect(cues[0]).toMatchObject({ id: 1, start: 1.25, end: 4.5, text: '大家好，欢迎收听。' });
    expect(cues[1]).toMatchObject({ id: 2, start: 4.5, end: 9.0, text: '今天天气非常不错。' });
    expect(cues[2].start).toBe(9.0);
    expect(cues[2].end).toBeGreaterThanOrEqual(11.5);
    expect(cues[2].end).toBeLessThanOrEqual(17.0);

    const { srt, lineCount } = convertLrcToSrt(raw);
    expect(lineCount).toBe(3);
    expect(srt).toContain('00:00:01,250 --> 00:00:04,500');
    expect(srt).toContain('00:00:04,500 --> 00:00:09,000');
    expect(srt).toContain('大家好，欢迎收听。');
  });

  test('expands multi-tag lines and deterministically sorts unsorted timestamps', () => {
    const raw = `[00:20.00]第三句
[00:05.00][00:30.50]重复副歌
[00:10.00]第二句`;

    const { cues } = parseLrcToCues(raw);
    expect(cues).toHaveLength(4);
    expect(cues.map((c) => c.start)).toEqual([5, 10, 20, 30.5]);
    expect(cues.map((c) => c.text)).toEqual(['重复副歌', '第二句', '第三句', '重复副歌']);
    expect(cues[0].end).toBe(10);
    expect(cues[1].end).toBe(20);
    expect(cues[2].end).toBe(30.5);
  });

  test('applies positive and negative [offset:±ms] header tags and clamps start >= 0', () => {
    const pos = parseLrcToCues(`[offset:+500]
[00:01.00]第一句
[00:04.00]第二句`);
    expect(pos.metadata.offsetMs).toBe(500);
    expect(pos.cues[0].start).toBe(1.5);
    expect(pos.cues[1].start).toBe(4.5);

    const neg = parseLrcToCues(`[offset:-2000]
[00:01.00]开场白
[00:05.00]正文开始`);
    expect(neg.metadata.offsetMs).toBe(-2000);
    expect(neg.cues[0].start).toBe(0);
    expect(neg.cues[1].start).toBe(3.0);
  });

  test('supports pipe bilingual lines and duplicate-timestamp consecutive bilingual lines', () => {
    const raw = `[00:02.00]你好！ | Hello!
[00:06.00]请问地铁站在哪儿？
[00:06.00]Excuse me, where is the subway station?`;

    const { cues } = parseLrcToCues(raw);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({ text: '你好！', translation: 'Hello!' });
    expect(cues[1]).toMatchObject({
      text: '请问地铁站在哪儿？',
      translation: 'Excuse me, where is the subway station?'
    });

    const { srt } = convertLrcToSrt(raw);
    expect(srt).toContain('你好！\nHello!');
    expect(srt).toContain('请问地铁站在哪儿？\nExcuse me, where is the subway station?');
  });

  test('ignores empty and malformed lines safely', () => {
    const raw = `
[bad-tag] ignored text
[00:75.00] invalid seconds ignored
[00:02.00]
[00:03.50]有效台词
`;
    const { cues } = parseLrcToCues(raw);
    expect(cues).toHaveLength(1);
    expect(cues[0].text).toBe('有效台词');
    expect(cues[0].start).toBe(3.5);
  });
});

describe('Phase 52: Offline PWA Lesson Pack Cache Store', () => {
  const sampleLesson: CuratedLesson = {
    id: 'podcast_offline_test',
    title: 'Beijing Subway Audio',
    subtitle: 'Test offline caching',
    level: 'HSK 2',
    category: 'Audio Podcast',
    mediaKind: 'audio',
    videoUrl: 'https://cdn.example.com/audio/subway.mp3',
    inlineSrt: `1\n00:00:01,000 --> 00:00:04,000\n你好，欢迎收听中文播客。\nHello, welcome to the Mandarin podcast.`,
    lineCount: 1
  };

  test('saves full offline pack (SRT + media + bounded strokes) and persists manifest across reloads', async () => {
    const storage = createMemoryStorage();
    const { cacheStorage } = createMemoryCacheStorage();
    const warmed: string[] = [];

    const mockFetch = (async () =>
      new Response(new Uint8Array(4096), {
        status: 200,
        headers: { 'Content-Type': 'audio/mpeg', 'Content-Length': '4096' }
      })) as unknown as typeof fetch;

    const store = createOfflinePackStore({
      cacheStorage,
      storage,
      fetchFn: mockFetch,
      warmStroke: async (ch) => {
        warmed.push(ch);
        return { strokes: ['M0 0'] };
      },
      isOnline: () => true
    });

    const result = await store.saveLessonOffline(sampleLesson);
    expect(result.status).toBe('saved');
    expect(result.srtCached).toBe(true);
    expect(result.mediaCached).toBe(true);
    expect(result.strokesWarmed).toBe(warmed.length);
    expect(result.strokesWarmed).toBeGreaterThan(5);
    expect(result.bytesEstimate).toBeGreaterThan(4096);
    expect(result.note).toBeUndefined();

    const summary = store.getOfflineStorageSummary();
    expect(summary.savedCount).toBe(1);
    expect(summary.totalBytes).toBe(result.bytesEstimate);

    // Simulate page reload by instantiating a fresh store over the same storage
    const reloaded = createOfflinePackStore({ cacheStorage, storage });
    expect(reloaded.getOfflinePackStatus(sampleLesson.id).status).toBe('saved');
    expect(reloaded.getOfflineStorageSummary().savedCount).toBe(1);
  });

  test('degrades gracefully to partial status with honest note when remote media is CORS-blocked', async () => {
    const storage = createMemoryStorage();
    const { cacheStorage } = createMemoryCacheStorage();

    const corsBlockedFetch = (async () => {
      throw new TypeError('Failed to fetch (CORS)');
    }) as unknown as typeof fetch;

    const store = createOfflinePackStore({
      cacheStorage,
      storage,
      fetchFn: corsBlockedFetch,
      warmStroke: async () => ({ strokes: ['M0 0'] }),
      isOnline: () => true
    });

    const result = await store.saveLessonOffline(sampleLesson);
    expect(result.status).toBe('partial');
    expect(result.srtCached).toBe(true);
    expect(result.mediaCached).toBe(false);
    expect(result.note).toBe(PARTIAL_STREAM_NOTE);
    expect(store.getOfflineStorageSummary().savedCount).toBe(1);
  });

  test('hydrates cached SRT via resolveLessonForPlayback and supports remove + clearAll', async () => {
    const storage = createMemoryStorage();
    const { cacheStorage } = createMemoryCacheStorage();

    const srtFetch = (async (url: RequestInfo | URL) => {
      const str = String(url);
      if (str.endsWith('.srt')) {
        return new Response('1\n00:00:00,500 --> 00:00:03,000\n谢谢你！', { status: 200 });
      }
      throw new TypeError('Stream offline');
    }) as unknown as typeof fetch;

    const urlOnlyLesson: CuratedLesson = {
      id: 'url_srt_lesson',
      title: 'Classic Film',
      subtitle: 'External SRT',
      level: 'HSK 4',
      category: 'Classic Film',
      videoUrl: 'https://cdn.example.com/film.mp4',
      srtUrl: '/data/classic.srt',
      lineCount: 1
    };

    const store = createOfflinePackStore({
      cacheStorage,
      storage,
      fetchFn: srtFetch,
      warmStroke: async () => ({ strokes: ['M0 0'] }),
      isOnline: () => true
    });

    const saved = await store.saveLessonOffline(urlOnlyLesson);
    expect(saved.status).toBe('partial');
    expect(saved.srtCached).toBe(true);

    // Offline hydration must populate inlineSrt from Cache API without calling fetch
    const hydrated = await store.resolveLessonForPlayback(urlOnlyLesson);
    expect(hydrated.inlineSrt).toContain('谢谢你！');

    // Remove individual lesson pack
    await store.removeLessonOffline(urlOnlyLesson.id);
    expect(store.getOfflinePackStatus(urlOnlyLesson.id).status).toBe('not-saved');
    expect(store.getOfflineStorageSummary().savedCount).toBe(0);

    const cache = await cacheStorage.open('linguaplay-lesson-packs-v1');
    expect(await cache.match(buildPackSrtKey(urlOnlyLesson.id))).toBeUndefined();
    expect(await cache.match(buildPackMediaKey(urlOnlyLesson.id))).toBeUndefined();

    // Re-save then clearAllOfflinePacks
    await store.saveLessonOffline(sampleLesson);
    expect(store.getOfflineStorageSummary().savedCount).toBe(1);
    await store.clearAllOfflinePacks();
    expect(store.getOfflineStorageSummary()).toMatchObject({
      savedCount: 0,
      totalBytes: 0,
      formattedSize: '0 KB'
    });
  });

  test('extractUniqueHanziChars deduplicates and respects cap; formatBytes formats cleanly', () => {
    const chars = extractUniqueHanziChars('你好你好世界今天学习中文汉字', 5);
    expect(chars).toEqual(['你', '好', '世', '界', '今']);
    expect(formatBytes(0)).toBe('0 KB');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2 KB');
    expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
  });
});
