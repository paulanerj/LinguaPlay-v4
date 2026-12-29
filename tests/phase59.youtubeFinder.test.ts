/**
 * PURPOSE: Phase 59 — Unit & Contract Tests for Verified YouTube Index, Personal i+1 Ranker,
 *          PG-13 Pedagogy Gate, and Self-Growing Paste & Promote Candidate Validation.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  filterYouTubeIndex,
  validateYouTubeIndexEntry,
  validateYouTubeIndexManifest,
  YouTubeIndexStore,
  type YouTubeIndexEntry
} from '../js/engine/youtubeIndexStore.ts';
import {
  rankYouTubeIndex,
  scoreYouTubeIndexEntry,
  type LearnerVocabSnapshot
} from '../js/engine/youtubeIndexRanker.ts';
import { evaluateYouTubePedagogyGate } from '../js/engine/youtubePedagogyGate.ts';
import {
  buildYouTubeCandidatePayload,
  normalizeCandidateHskBand,
  validateYouTubeCandidatePayload
} from '../js/engine/youtubeCandidateSubmit.ts';

function makeEntry(overrides: Partial<YouTubeIndexEntry> = {}): YouTubeIndexEntry {
  return {
    videoId: 'PcergOJuC1M',
    title: '一周的生活 | Slow Chinese Stories',
    channel: 'Mandarin Click',
    thumbnailUrl: 'https://i.ytimg.com/vi/PcergOJuC1M/hqdefault.jpg',
    durationSec: 327,
    hskBand: 'HSK 2',
    speechPaceCpm: 118,
    hanziPurity: 0.94,
    cueCount: 64,
    captionTrackType: 'manual_zh',
    captionLang: 'zh-Hans',
    fingerprintSource: 'transcript',
    topics: ['daily-life', 'comprehensible-input'],
    pg13Verified: true,
    verdict: 'excellent',
    vocabFingerprint: {
      topLemmas: ['今天', '明天', '老师', '朋友', '学校', '工作', '吃饭', '咖啡', '电影', '天气'],
      uniqueWordCount: 85,
      hskCounts: { '1': 45, '2': 25, '3': 10, '4': 3, '5': 0, '6': 0, other: 2 }
    },
    lastVerifiedAt: '2026-12-29T08:00:00.000Z',
    ...overrides
  };
}

describe('Phase 59: Verified YouTube Index Store & Schema', () => {
  test('validates the live public/data/youtube-index.json manifest (>= 50 verified HSK 1-6 entries)', () => {
    const indexPath = path.resolve(process.cwd(), 'public/data/youtube-index.json');
    expect(fs.existsSync(indexPath)).toBe(true);
    const raw = JSON.parse(fs.readFileSync(indexPath, 'utf8')) as { entries?: unknown[] };
    const manifest = validateYouTubeIndexManifest(raw);
    expect(manifest).not.toBeNull();
    expect(manifest!.entries.length).toBeGreaterThanOrEqual(50);
    expect(manifest!.entries.length).toBe(raw.entries?.length);

    const hskBands = new Set(manifest!.entries.map((e) => e.hskBand));
    expect(hskBands.has('HSK 1')).toBe(true);
    expect(hskBands.has('HSK 2')).toBe(true);
    expect(hskBands.has('HSK 3')).toBe(true);
    expect(hskBands.has('HSK 4')).toBe(true);
    expect(hskBands.has('HSK 5')).toBe(true);
    expect(hskBands.has('HSK 6')).toBe(true);

    for (const entry of manifest!.entries) {
      expect(entry.pg13Verified).toBe(true);
      expect(entry.durationSec).toBeGreaterThanOrEqual(60);
      expect(entry.hanziPurity).toBeGreaterThanOrEqual(0.7);
      expect(entry.vocabFingerprint.topLemmas.length).toBeGreaterThanOrEqual(10);
    }
  });

  test('rejects invalid entries (bad videoId, pg13Verified false, short duration, low purity, empty topics)', () => {
    expect(validateYouTubeIndexEntry(makeEntry())).not.toBeNull();
    expect(validateYouTubeIndexEntry(makeEntry({ videoId: 'bad-id' }))).toBeNull();
    expect(
      validateYouTubeIndexEntry({ ...makeEntry(), pg13Verified: false } as unknown)
    ).toBeNull();
    expect(validateYouTubeIndexEntry(makeEntry({ durationSec: 30 }))).toBeNull();
    expect(validateYouTubeIndexEntry(makeEntry({ hanziPurity: 0.45 }))).toBeNull();
    expect(validateYouTubeIndexEntry(makeEntry({ topics: [] }))).toBeNull();
    expect(
      validateYouTubeIndexEntry(
        makeEntry({
          vocabFingerprint: {
            topLemmas: [],
            uniqueWordCount: 0,
            hskCounts: { '1': 0, '2': 0, '3': 0, '4': 0, '5': 0, '6': 0, other: 0 }
          }
        })
      )
    ).toBeNull();
  });

  test('filters deterministically by search query, HSK range, topic, duration, and manual captions', () => {
    const entries: YouTubeIndexEntry[] = [
      makeEntry({
        videoId: 'VidHsk1Man1',
        title: '早上好日常对话',
        channel: 'Mandarin Click',
        hskBand: 'HSK 1',
        durationSec: 240,
        captionTrackType: 'manual_zh',
        topics: ['daily-life', 'comprehensible-input']
      }),
      makeEntry({
        videoId: 'VidHsk4Aut1',
        title: '台北夜市美食 Vlog',
        channel: 'Miss Lin',
        hskBand: 'HSK 4',
        durationSec: 780,
        captionTrackType: 'auto_zh',
        topics: ['culture-food', 'vlogs']
      }),
      makeEntry({
        videoId: 'VidHsk6Man1',
        title: '国际经济深度访谈',
        channel: 'DW Chinese',
        hskBand: 'HSK 6',
        durationSec: 1500,
        captionTrackType: 'manual_zh',
        topics: ['news-interviews']
      })
    ];

    expect(filterYouTubeIndex(entries, { hskRange: '1-2' }).map((e) => e.videoId)).toEqual([
      'VidHsk1Man1'
    ]);
    expect(filterYouTubeIndex(entries, { hskRange: '3-4' }).map((e) => e.videoId)).toEqual([
      'VidHsk4Aut1'
    ]);
    expect(filterYouTubeIndex(entries, { hskRange: '5-6' }).map((e) => e.videoId)).toEqual([
      'VidHsk6Man1'
    ]);
    expect(filterYouTubeIndex(entries, { captionQuality: 'manual_zh' }).map((e) => e.videoId)).toEqual([
      'VidHsk1Man1',
      'VidHsk6Man1'
    ]);
    expect(filterYouTubeIndex(entries, { duration: 'under10' }).map((e) => e.videoId)).toEqual([
      'VidHsk1Man1'
    ]);
    expect(filterYouTubeIndex(entries, { topic: 'culture-food' }).map((e) => e.videoId)).toEqual([
      'VidHsk4Aut1'
    ]);
    expect(filterYouTubeIndex(entries, { query: '夜市' }).map((e) => e.videoId)).toEqual([
      'VidHsk4Aut1'
    ]);
  });

  test('lazy loader rejects HTML SPA fallback responses cleanly', async () => {
    const store = new YouTubeIndexStore();
    const result = await store.loadIndex({
      forceRefresh: true,
      fetchImpl: (async () =>
        new Response('<!DOCTYPE html><html><body>Fallback</body></html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html' }
        })) as unknown as typeof fetch
    });
    expect(result.entries).toEqual([]);
    expect(result.source).toBe('empty');
  });
});

describe('Phase 59: Personal i+1 YouTube Index Ranker', () => {
  test('scores i+1 sweet spot (75-92% known) above too-hard (<35% known) and prefers manual_zh', () => {
    const snapshot: LearnerVocabSnapshot = {
      knownWords: new Set(['今天', '明天', '老师', '朋友', '学校', '工作', '吃饭', '咖啡']),
      familiarWords: new Set<string>(),
      learningWords: new Set(['电影']),
      encounteredWords: new Set<string>(),
      hasPersonalVocab: true
    };

    const sweetSpotManual = makeEntry({
      videoId: 'SweetSpot01',
      captionTrackType: 'manual_zh',
      vocabFingerprint: {
        topLemmas: ['今天', '明天', '老师', '朋友', '学校', '工作', '吃饭', '咖啡', '电影', '天气'],
        uniqueWordCount: 40,
        hskCounts: { '1': 20, '2': 15, '3': 5, '4': 0, '5': 0, '6': 0, other: 0 }
      }
    });

    const sweetSpotAuto = makeEntry({
      ...sweetSpotManual,
      videoId: 'SweetSpot02',
      captionTrackType: 'auto_zh'
    });

    const tooHard = makeEntry({
      videoId: 'TooHard0001',
      hskBand: 'HSK 6',
      vocabFingerprint: {
        topLemmas: ['癌症', '颁布', '霸道', '摆脱', '包袱', '保卫', '崩溃', '辩护', '博大精深', '残酷'],
        uniqueWordCount: 240,
        hskCounts: { '1': 0, '2': 0, '3': 0, '4': 20, '5': 80, '6': 140, other: 0 }
      }
    });

    const ranked = rankYouTubeIndex([tooHard, sweetSpotAuto, sweetSpotManual], snapshot, 'for-your-level');
    expect(ranked[0].entry.videoId).toBe('SweetSpot01');
    expect(ranked[0].knownPercent).toBeGreaterThanOrEqual(80);
    expect(ranked[0].knownPercent).toBeLessThanOrEqual(86);
    expect(ranked[0].fitLabel).toBe('Great Fit');
    expect(ranked[1].entry.videoId).toBe('SweetSpot02');
    expect(ranked[2].entry.videoId).toBe('TooHard0001');
    expect(ranked[2].fitLabel).toBe('Challenge');
  });

  test('ranks 120 entries in under 10ms deterministically', () => {
    const entries: YouTubeIndexEntry[] = Array.from({ length: 120 }, (_, i) =>
      makeEntry({
        videoId: `PerfVid${String(i).padStart(4, '0')}`,
        hskBand: `HSK ${((i % 6) + 1) as 1 | 2 | 3 | 4 | 5 | 6}`,
        durationSec: 120 + i * 10
      })
    );
    const snapshot: LearnerVocabSnapshot = {
      knownWords: new Set(['今天', '明天', '老师', '朋友', '学校', '工作']),
      familiarWords: new Set<string>(),
      learningWords: new Set(['咖啡']),
      encounteredWords: new Set<string>(),
      hasPersonalVocab: true
    };

    // Warm JIT once before timing steady-state client-side ranking
    rankYouTubeIndex(entries, snapshot, 'for-your-level');

    const t0 = performance.now();
    const ranked = rankYouTubeIndex(entries, snapshot, 'for-your-level');
    const elapsedMs = performance.now() - t0;

    expect(ranked).toHaveLength(120);
    expect(elapsedMs).toBeLessThan(10);
    const firstScore = scoreYouTubeIndexEntry(entries[0], snapshot);
    expect(firstScore.knownPercent).toBeGreaterThanOrEqual(60);
    expect(firstScore.knownPercent).toBeLessThanOrEqual(66);
  });
});

describe('Phase 59: PG-13 & Mandarin Pedagogy Gate', () => {
  const cleanCues = Array.from({ length: 14 }, (_, i) => ({
    startSec: i * 5,
    endSec: i * 5 + 4,
    text: `今天天气非常好，我们一起去北京公园散步聊天第${i + 1}句。`
  }));

  test('passes clean PG-13 Mandarin dialogue >= 60s', () => {
    const res = evaluateYouTubePedagogyGate({
      title: '周末去公园散步 | HSK 2 Mandarin Listening',
      channel: 'Mandarin Click',
      durationSec: 95,
      cues: cleanCues
    });
    expect(res.passed).toBe(true);
    expect(res.pg13Verified).toBe(true);
    expect(res.hanziPurity).toBeGreaterThanOrEqual(0.8);
  });

  test('rejects PG-13 unsafe English and Chinese metadata or transcripts', () => {
    const enBad = evaluateYouTubePedagogyGate({
      title: 'NSFW explicit casino hack video',
      channel: 'Spam Channel',
      durationSec: 120,
      cues: cleanCues
    });
    expect(enBad.passed).toBe(false);
    expect(enBad.pg13Verified).toBe(false);

    const zhBad = evaluateYouTubePedagogyGate({
      title: '中文学习视频',
      channel: 'Normal',
      durationSec: 120,
      cues: [
        ...cleanCues.slice(0, 11),
        { startSec: 60, endSec: 65, text: '点击这里进入赌博平台和博彩网址' }
      ]
    });
    expect(zhBad.passed).toBe(false);
    expect(zhBad.pg13Verified).toBe(false);
  });

  test('rejects music-only clips, short clips (<60s), low Hanzi purity, and garbled ASR loops', () => {
    const music = evaluateYouTubePedagogyGate({
      title: 'Relaxing Lo-Fi Beats Official MV Instrumental',
      channel: 'Beats Studio',
      durationSec: 180,
      cues: cleanCues
    });
    expect(music.passed).toBe(false);

    const tooShort = evaluateYouTubePedagogyGate({
      title: '短对话练习',
      channel: 'Tutor',
      durationSec: 35,
      cues: cleanCues
    });
    expect(tooShort.passed).toBe(false);

    const lowHanzi = evaluateYouTubePedagogyGate({
      title: 'Mostly English Chinese Vlog',
      channel: 'Vlog',
      durationSec: 120,
      cues: Array.from({ length: 12 }, (_, i) => ({
        startSec: i * 8,
        endSec: i * 8 + 6,
        text: `Hello everyone welcome back to my channel today 你好 ${i}`
      }))
    });
    expect(lowHanzi.passed).toBe(false);

    const asrLoop = evaluateYouTubePedagogyGate({
      title: 'Broken ASR Stream',
      channel: 'Channel',
      durationSec: 120,
      cues: Array.from({ length: 12 }, (_, i) => ({
        startSec: i * 8,
        endSec: i * 8 + 6,
        text: '请订阅我的频道点赞关注谢谢大家'
      }))
    });
    expect(asrLoop.passed).toBe(false);
  });
});

describe('Phase 59: Self-Growing Paste & Promote Candidate Contract', () => {
  test('builds and validates clean metadata-only candidate payload and rejects extra keys/transcripts', () => {
    expect(normalizeCandidateHskBand('HSK 1–2')).toBe('HSK 2');
    expect(normalizeCandidateHskBand('HSK 4')).toBe('HSK 4');

    const built = buildYouTubeCandidatePayload({
      videoId: 'dQw4w9WgXcQ',
      title: '北京胡同文化故事',
      channel: 'Slow Mandarin',
      hskBand: 'HSK 3–4',
      captionTrackType: 'manual_zh',
      hanziPurity: 0.91234,
      speechPaceCpm: 142.4,
      submittedBy: 'uid_learner_01'
    });

    expect(built.ok).toBe(true);
    if (built.ok) {
      expect(built.payload.hskBand).toBe('HSK 3');
      expect(built.payload.hanziPurity).toBe(0.9123);
      expect(built.payload.speechPaceCpm).toBe(142);
      expect(validateYouTubeCandidatePayload(built.payload)).toBe(true);

      // Must strictly reject raw transcript blobs or arbitrary extra fields
      expect(
        validateYouTubeCandidatePayload({
          ...built.payload,
          inlineSrt: '1\n00:00:01,000 --> 00:00:03,000\n你好'
        })
      ).toBe(false);
    }

    // Rejects invalid ID and low Hanzi purity
    const badId = buildYouTubeCandidatePayload({
      videoId: '../etc/passwd',
      title: 'Bad',
      channel: 'Bad',
      hskBand: 'HSK 2',
      captionTrackType: 'manual_zh',
      hanziPurity: 0.9,
      speechPaceCpm: 120,
      submittedBy: 'uid_1'
    });
    expect(badId.ok).toBe(false);

    const lowPurity = buildYouTubeCandidatePayload({
      videoId: 'dQw4w9WgXcQ',
      title: 'English Video',
      channel: 'Creator',
      hskBand: 'HSK 2',
      captionTrackType: 'auto_zh',
      hanziPurity: 0.55,
      speechPaceCpm: 120,
      submittedBy: 'uid_1'
    });
    expect(lowPurity.ok).toBe(false);
  });

  test('firebase-blueprint.json and firestore.rules stay synchronized for youtube_index_candidates', () => {
    const blueprint = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
    ) as { entities: Record<string, unknown>; firestore: Record<string, unknown> };
    expect(blueprint.entities.YouTubeIndexCandidate).toBeDefined();
    expect(blueprint.firestore['/youtube_index_candidates/{videoId}']).toBeDefined();

    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('match /youtube_index_candidates/{videoId}');
    expect(rules).toContain('isValidYouTubeVideoId');
    expect(rules).toContain('allow list: if false;');
    expect(rules).toContain('allow delete: if false;');
  });
});
