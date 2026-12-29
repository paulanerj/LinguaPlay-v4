/**
 * PURPOSE: Phase 60 (v1.0.0) — Freeze, Dedupe & Hardening Unit Tests.
 * WHY THIS EXISTS: Locks in data honesty (fingerprintSource + client transcript upgrade),
 *                  Firestore duplicate permission-denied handling, storage QuotaExceededError
 *                  resilience, deduplicated Hanzi/YouTube validators, and /api/youtube-inspect
 *                  error-boundary headers.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  applyTranscriptUpgradeToEntry,
  buildTranscriptUpgradeFromCues,
  validateYouTubeIndexEntry,
  validateYouTubeIndexManifest,
  YouTubeIndexStore,
  type YouTubeIndexEntry
} from '../js/engine/youtubeIndexStore.ts';
import {
  CANDIDATE_LIMITS,
  submitYouTubeIndexCandidate
} from '../js/engine/youtubeCandidateSubmit.ts';
import {
  containsHanzi,
  extractHanziChars,
  HANZI_RE,
  isHanziChar,
  writeStorageJson
} from '../js/engine/sharedUtils.ts';
import { isValidYouTubeVideoId, YOUTUBE_VIDEO_ID_RE } from '../js/engine/youtubeUrlParser.ts';
import { isValidYouTubeId, YOUTUBE_ID_RE } from '../js/engine/youtubeCaptionParser.ts';
import { SubtitleCacheStore } from '../js/engine/subtitleCacheStore.ts';
import { mediaCardStore } from '../js/engine/mediaCardStore.ts';
import { OfflinePackStore } from '../js/engine/offlinePackStore.ts';
import inspectHandler, { type VercelLikeResponse } from '../api/youtube-inspect.ts';

function makeBaseEntry(overrides: Partial<YouTubeIndexEntry> = {}): YouTubeIndexEntry {
  return {
    videoId: 'AbCdEfGhIj1',
    title: '日常北京生活散步 Vlog',
    channel: 'Slow Mandarin',
    thumbnailUrl: 'https://i.ytimg.com/vi/AbCdEfGhIj1/hqdefault.jpg',
    durationSec: 420,
    hskBand: 'HSK 2',
    speechPaceCpm: 120,
    hanziPurity: 0.88,
    cueCount: 40,
    captionTrackType: 'auto_zh',
    captionLang: 'zh-Hans',
    fingerprintSource: 'metadata_estimated',
    topics: ['daily-life', 'vlogs'],
    pg13Verified: true,
    verdict: 'good',
    vocabFingerprint: {
      topLemmas: ['今天', '明天', '朋友', '学校', '工作', '吃饭', '咖啡', '电影', '天气', '公园'],
      uniqueWordCount: 60,
      hskCounts: { '1': 30, '2': 20, '3': 8, '4': 2, '5': 0, '6': 0, other: 0 }
    },
    lastVerifiedAt: '2026-12-29T08:00:00.000Z',
    ...overrides
  };
}

describe('Phase 60: YouTube Index Data Honesty & Client Transcript Upgrade', () => {
  test('public/data/youtube-index.json carries explicit fingerprintSource on every entry', () => {
    const indexPath = path.resolve(process.cwd(), 'public/data/youtube-index.json');
    const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { entries?: Array<Record<string, unknown>> };
    const manifest = validateYouTubeIndexManifest(raw);
    expect(manifest).not.toBeNull();
    expect(manifest!.entries.length).toBeGreaterThanOrEqual(50);

    let transcriptCount = 0;
    let estimatedCount = 0;
    for (const entry of manifest!.entries) {
      expect(['transcript', 'metadata_estimated']).toContain(entry.fingerprintSource);
      if (entry.fingerprintSource === 'transcript') transcriptCount += 1;
      if (entry.fingerprintSource === 'metadata_estimated') estimatedCount += 1;
    }
    expect(transcriptCount).toBeGreaterThanOrEqual(4);
    expect(transcriptCount + estimatedCount).toBe(manifest!.entries.length);
  });

  test('validateYouTubeIndexEntry defaults legacy entries without fingerprintSource to metadata_estimated', () => {
    const legacy = { ...makeBaseEntry() } as Record<string, unknown>;
    delete legacy.fingerprintSource;
    const validated = validateYouTubeIndexEntry(legacy);
    expect(validated).not.toBeNull();
    expect(validated!.fingerprintSource).toBe('metadata_estimated');

    const explicitTranscript = validateYouTubeIndexEntry(
      makeBaseEntry({ fingerprintSource: 'transcript' })
    );
    expect(explicitTranscript!.fingerprintSource).toBe('transcript');
  });

  test('buildTranscriptUpgradeFromCues and upgradeEntryFromTranscript upgrade estimated entry to transcript', async () => {
    const cues = [
      { text: '今天天气很好，我和朋友一起去公园散步。' },
      { text: '我们在咖啡馆喝茶聊天，非常开心。' },
      { text: '明天早上我要去学校学习中文。' }
    ];

    const upgrade = buildTranscriptUpgradeFromCues('AbCdEfGhIj1', cues);
    expect(upgrade).not.toBeNull();
    expect(upgrade!.fingerprintSource).toBe('transcript');
    expect(upgrade!.hanziPurity).toBeGreaterThanOrEqual(0.8);
    expect(upgrade!.cueCount).toBe(3);
    expect(upgrade!.vocabFingerprint.topLemmas.length).toBeGreaterThan(0);

    const base = makeBaseEntry({ fingerprintSource: 'metadata_estimated' });
    const merged = applyTranscriptUpgradeToEntry(base, upgrade!);
    expect(merged.fingerprintSource).toBe('transcript');
    expect(merged.cueCount).toBe(3);
    expect(merged.vocabFingerprint.topLemmas).toEqual(upgrade!.vocabFingerprint.topLemmas);

    const store = new YouTubeIndexStore();
    const manifestPayload = {
      version: 1,
      generatedAt: '2026-12-29T08:00:00.000Z',
      entryCount: 1,
      entries: [base]
    };
    const loaded = await store.loadIndex({
      forceRefresh: true,
      fetchImpl: (async () =>
        new Response(JSON.stringify(manifestPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })) as unknown as typeof fetch
    });
    expect(loaded.entries[0].fingerprintSource).toBe('metadata_estimated');

    const upgraded = await store.upgradeEntryFromTranscript('AbCdEfGhIj1', cues);
    expect(upgraded).not.toBeNull();
    expect(upgraded!.fingerprintSource).toBe('transcript');

    const cachedAfter = store.getCachedEntries();
    expect(cachedAfter[0].fingerprintSource).toBe('transcript');
  });
});

describe('Phase 60: Candidate Submission Duplicate Permission-Denied Resilience', () => {
  const validInput = {
    videoId: 'dQw4w9WgXcQ',
    title: '北京胡同文化',
    channel: 'Slow Mandarin',
    hskBand: 'HSK 3',
    captionTrackType: 'manual_zh' as const,
    hanziPurity: 0.92,
    speechPaceCpm: 130
  };

  test('catches Firestore permission-denied cleanly as friendly alreadyQueued status', async () => {
    const errWithCode = Object.assign(new Error('Missing or insufficient permissions.'), {
      code: 'permission-denied'
    });
    const res = await submitYouTubeIndexCandidate(validInput, {
      user: { uid: 'uid_verified_1', emailVerified: true },
      writeDoc: async () => {
        throw errWithCode;
      }
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.videoId).toBe('dQw4w9WgXcQ');
      expect(res.alreadyQueued).toBe(true);
      expect(res.message).toBe('Already in the review queue — thanks!');
    }
  });

  test('returns clean error for signed-out or unverified users and succeeds on normal write', async () => {
    const signedOut = await submitYouTubeIndexCandidate(validInput, { user: null });
    expect(signedOut.ok).toBe(false);

    const unverified = await submitYouTubeIndexCandidate(validInput, {
      user: { uid: 'uid_2', emailVerified: false }
    });
    expect(unverified.ok).toBe(false);

    const okRes = await submitYouTubeIndexCandidate(validInput, {
      user: { uid: 'uid_3', emailVerified: true },
      writeDoc: async () => {}
    });
    expect(okRes).toEqual({ ok: true, videoId: 'dQw4w9WgXcQ' });
  });
});

describe('Phase 60: Storage QuotaExceededError & Private-Browsing Guards', () => {
  test('writeStorageJson returns false cleanly when localStorage throws QuotaExceededError', () => {
    const origWindow = (globalThis as unknown as { window?: unknown }).window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: () => null,
          setItem: () => {
            const e = new Error('QuotaExceededError');
            e.name = 'QuotaExceededError';
            throw e;
          },
          removeItem: () => {}
        }
      }
    });

    try {
      expect(writeStorageJson('test_key', { hello: 'world' })).toBe(false);
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: origWindow
      });
    }
  });

  test('mediaCardStore falls back to lean payload without throwing when first setItem hits quota', () => {
    const origWindow = (globalThis as unknown as { window?: unknown }).window;
    const storeMap = new Map<string, string>();
    let setCalls = 0;

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => storeMap.get(k) ?? null,
          setItem: (k: string, v: string) => {
            setCalls += 1;
            if (v.includes('HUGE_THUMBNAIL_DATA')) {
              const e = new Error('QuotaExceededError');
              e.name = 'QuotaExceededError';
              throw e;
            }
            storeMap.set(k, v);
          },
          removeItem: (k: string) => storeMap.delete(k)
        }
      }
    });

    try {
      const card = mediaCardStore.upsertCard({
        token: '朋友',
        pinyin: 'péngyou',
        meaning: 'friend',
        sentence: '他是我的好朋友。',
        translation: 'He is my good friend.',
        clipStart: 10,
        clipEnd: 14,
        lessonTitle: 'Princess Iron Fan',
        thumbnailDataUrl: 'data:image/jpeg;base64,HUGE_THUMBNAIL_DATA'
      });
      expect(card.token).toBe('朋友');
      expect(setCalls).toBeGreaterThanOrEqual(2);
      const savedRaw = storeMap.get('linguaplay_media_cards_v2') || '';
      expect(savedRaw).toContain('朋友');
      expect(savedRaw).not.toContain('HUGE_THUMBNAIL_DATA');
    } finally {
      Object.defineProperty(globalThis, 'window', {
        configurable: true,
        value: origWindow
      });
    }
  });

  test('subtitleCacheStore.putCachedSubtitle resolves false cleanly when IndexedDB is unavailable', async () => {
    const cache = new SubtitleCacheStore({ openTimeoutMs: 50, txTimeoutMs: 50 });
    const ok = await cache.putCachedSubtitle('yt:AbCdEfGhIj1', '1\n00:00:01,000 --> 00:00:03,000\n你好');
    expect(ok).toBe(false);
    // Memory cache still holds the entry for the active session
    const hit = await cache.getCachedSubtitle('yt:AbCdEfGhIj1');
    expect(hit).toContain('你好');
  });

  test('OfflinePackStore.saveLessonOffline handles Cache API QuotaExceededError gracefully', async () => {
    const memStorage = new Map<string, string>();
    const store = new OfflinePackStore({
      cacheStorage: {
        open: async () => ({
          put: async () => {
            const e = new Error('QuotaExceededError');
            e.name = 'QuotaExceededError';
            throw e;
          },
          match: async () => undefined,
          delete: async () => false
        }),
        delete: async () => false
      },
      storage: {
        getItem: (k: string) => memStorage.get(k) ?? null,
        setItem: (k: string, v: string) => {
          memStorage.set(k, v);
        }
      },
      fetchFn: (async () =>
        new Response('mock-mp4-bytes', {
          status: 200,
          headers: { 'Content-Type': 'video/mp4' }
        })) as unknown as typeof fetch,
      warmStroke: async () => null
    });

    const result = await store.saveLessonOffline({
      id: 'quota_test_lesson',
      title: 'Quota Test',
      subtitle: 'Quota Resilience',
      level: 'HSK 1',
      category: 'Short',
      videoUrl: 'https://example.com/test.mp4',
      srtUrl: '/data/subtitles/test.srt',
      inlineSrt: '1\n00:00:01,000 --> 00:00:03,000\n你好世界',
      lineCount: 1
    });
    expect(result.lessonId).toBe('quota_test_lesson');
    expect(result.mediaCached).toBe(false);
    expect(result.srtCached).toBe(false);
    expect(result.note).toBeTruthy();
  });
});

describe('Phase 60: Deduplicated Hanzi & YouTube ID Validators + API Error Boundary', () => {
  test('sharedUtils Hanzi helpers and canonical YouTube ID validators stay strictly consistent', () => {
    expect(HANZI_RE.test('你好')).toBe(true);
    expect(HANZI_RE.test('hello')).toBe(false);
    expect(isHanziChar('好')).toBe(true);
    expect(isHanziChar('你好')).toBe(false);
    expect(isHanziChar('a')).toBe(false);
    expect(containsHanzi('Hello 世界')).toBe(true);
    expect(extractHanziChars('A你B好123')).toEqual(['你', '好']);

    expect(YOUTUBE_ID_RE.source).toBe(YOUTUBE_VIDEO_ID_RE.source);
    expect(CANDIDATE_LIMITS.VIDEO_ID_RE.source).toBe(YOUTUBE_VIDEO_ID_RE.source);
    expect(isValidYouTubeId('dQw4w9WgXcQ')).toBe(true);
    expect(isValidYouTubeVideoId('dQw4w9WgXcQ')).toBe(true);
    expect(isValidYouTubeId('../etc/pass')).toBe(false);
    expect(isValidYouTubeVideoId('../etc/pass')).toBe(false);
  });

  test('/api/youtube-inspect returns hardened headers, 405 on POST, and 400 on invalid video ID', async () => {
    const createMockRes = () => {
      const headers: Record<string, string> = {};
      let statusCode = 200;
      let body: unknown = null;
      const res: VercelLikeResponse = {
        status(code: number) {
          statusCode = code;
          return res;
        },
        setHeader(name: string, value: string) {
          headers[name.toLowerCase()] = value;
        },
        json(payload: unknown) {
          body = payload;
        }
      };
      return { res, getResult: () => ({ statusCode, headers, body }) };
    };

    const postMock = createMockRes();
    await inspectHandler({ method: 'POST', query: { v: 'dQw4w9WgXcQ' } }, postMock.res);
    const postOut = postMock.getResult();
    expect(postOut.statusCode).toBe(405);
    expect(postOut.headers['allow']).toBe('GET');
    expect(postOut.headers['cache-control']).toBe('no-store');
    expect(postOut.headers['x-content-type-options']).toBe('nosniff');

    const badIdMock = createMockRes();
    await inspectHandler({ method: 'GET', query: { v: 'not-valid' } }, badIdMock.res);
    const badOut = badIdMock.getResult();
    expect(badOut.statusCode).toBe(400);
    expect(badOut.headers['cache-control']).toBe('no-store');
    expect((badOut.body as { ok: boolean }).ok).toBe(false);
  });
});
