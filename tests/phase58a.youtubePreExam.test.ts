import fs from 'node:fs';
import path from 'node:path';
import type { Subtitle } from '../js/state.ts';
import type { WordStatus } from '../js/engine/wordStatusStore.ts';
import {
  analyzeStudyFit,
  classifySpeechPace,
  type StudyFitDependencies
} from '../js/engine/studyFitAnalyzer.ts';
import {
  buildYouTubeOEmbedUrl,
  checkYouTubeEmbeddability,
  getCaptionFetchProvider,
  noopCaptionFetchProvider,
  setCaptionFetchProvider,
  type CaptionFetchProvider
} from '../js/engine/youtubePreExam.ts';
import { validateCatalogManifest } from '../js/engine/catalogRegistry.ts';
import { auditSubtitleSrt } from '../scripts/content-factory/quality-gate.mjs';

let nextCueId = 1;
function makeCue(start: number, end: number, text: string, translation = ''): Subtitle {
  return { id: nextCueId++, start, end, text, translation };
}

function createDeps(
  tokenMap: Record<string, string[]>,
  statuses: Record<string, WordStatus>,
  hskMap: Record<string, number> = {}
): StudyFitDependencies {
  return {
    segment: (text: string) => tokenMap[text] || Array.from(text),
    getWordStatus: (token: string) => statuses[token] ?? 0,
    hasUserProgress: () => true,
    getEntryHsk: (token: string) => hskMap[token],
    isNonLexical: () => false
  };
}

describe('Phase 58A: Pure Study Fit Pre-Examination Engine (Zero-DOM)', () => {
  test('verdict: Comfortable Review (>= 95% known)', () => {
    const cues = [
      makeCue(0, 4, '我喜欢喝茶。'),
      makeCue(4, 8, '今天天气很好。'),
      makeCue(8, 12, '我们去学校学习。')
    ];
    const tokenMap: Record<string, string[]> = {
      '我喜欢喝茶。': ['我', '喜欢', '喝', '茶'],
      '今天天气很好。': ['今天', '天气', '很', '好'],
      '我们去学校学习。': ['我们', '去', '学校', '学习']
    };
    const statuses: Record<string, WordStatus> = {
      我: 3,
      喜欢: 3,
      喝: 3,
      茶: 3,
      今天: 3,
      天气: 3,
      很: 3,
      好: 3,
      我们: 3,
      去: 3,
      学校: 3,
      学习: 3
    };

    const report = analyzeStudyFit(cues, { deps: createDeps(tokenMap, statuses) });
    expect(report.verdict).toBe('Comfortable Review');
    expect(report.knownPercent).toBe(100);
    expect(report.newUniqueWords).toBe(0);
    expect(report.iPlusOneCount).toBe(0);
    expect(report.totalLines).toBe(3);
    expect(report.hanziPurityPercent).toBe(100);
    expect(report.warning).toBeNull();
  });

  test('verdict: i+1 Sweet Spot (70%–94% known with i+1 lines)', () => {
    const cues = [
      makeCue(0, 4, '我们今天去参观博物馆。'),
      makeCue(4, 8, '老师介绍中国历史。'),
      makeCue(8, 12, '大家觉得非常有趣。')
    ];
    const tokenMap: Record<string, string[]> = {
      '我们今天去参观博物馆。': ['我们', '今天', '去', '参观', '博物馆'],
      '老师介绍中国历史。': ['老师', '介绍', '中国', '历史'],
      '大家觉得非常有趣。': ['大家', '觉得', '非常', '有趣']
    };
    // 10 known out of 13 total tokens (~77%), each line has exactly 1 unknown token -> 3 i+1 lines
    const statuses: Record<string, WordStatus> = {
      我们: 3,
      今天: 3,
      去: 3,
      参观: 3,
      老师: 3,
      中国: 3,
      历史: 3,
      大家: 3,
      觉得: 3,
      非常: 3
    };

    const report = analyzeStudyFit(cues, { deps: createDeps(tokenMap, statuses) });
    expect(report.verdict).toBe('i+1 Sweet Spot');
    expect(report.knownPercent).toBe(77);
    expect(report.iPlusOneCount).toBe(3);
    expect(report.newUniqueWords).toBe(3);
    expect(report.warning).toBeNull();
  });

  test('verdict: Stretch Challenge (< 70% known and low i+1 density)', () => {
    const cues = [
      makeCue(0, 4, '辩论策略涉及复杂逻辑。'),
      makeCue(4, 8, '哲学体系包含深刻背景。')
    ];
    const tokenMap: Record<string, string[]> = {
      '辩论策略涉及复杂逻辑。': ['辩论', '策略', '涉及', '复杂', '逻辑'],
      '哲学体系包含深刻背景。': ['哲学', '体系', '包含', '深刻', '背景']
    };
    const statuses: Record<string, WordStatus> = {
      复杂: 3
    };

    const report = analyzeStudyFit(cues, { deps: createDeps(tokenMap, statuses) });
    expect(report.verdict).toBe('Stretch Challenge');
    expect(report.knownPercent).toBe(10);
    expect(report.newUniqueWords).toBe(9);
    expect(report.iPlusOneCount).toBe(0);
    expect(report.warning).toBeNull();
  });

  test('verdict: Not Mandarin (< 60% Hanzi purity triggers warning)', () => {
    const cues = [
      makeCue(0, 4, 'Hello everyone welcome to the Mandarin channel.'),
      makeCue(4, 8, 'Today we review basic tones and pronunciation 你好.')
    ];
    const report = analyzeStudyFit(cues, {
      deps: createDeps({}, {})
    });

    expect(report.verdict).toBe('Not Mandarin');
    expect(report.hanziPurityPercent).toBeLessThan(60);
    expect(report.warning).toMatch(/60%/);
  });

  test('estimates HSK 1–2, HSK 3–4, and HSK 5–6 bands deterministically', () => {
    const hsk12Cues = [makeCue(0, 5, '我你他今天明天天气朋友学校喜欢学习')];
    const hsk12 = analyzeStudyFit(hsk12Cues, {
      deps: createDeps(
        {
          我你他今天明天天气朋友学校喜欢学习: [
            '我',
            '你',
            '他',
            '今天',
            '明天',
            '天气',
            '朋友',
            '学校',
            '喜欢',
            '学习'
          ]
        },
        {}
      )
    });
    expect(hsk12.estimatedHskBand).toBe('HSK 1–2');
    expect(hsk12.hskDistribution.hsk12).toBe(100);

    const hsk34Cues = [makeCue(0, 5, '决定影响经验解决办法按时按照保证报名抱歉')];
    const hsk34 = analyzeStudyFit(hsk34Cues, {
      deps: createDeps(
        {
          决定影响经验解决办法按时按照保证报名抱歉: [
            '决定',
            '影响',
            '经验',
            '解决',
            '办法',
            '按时',
            '按照',
            '保证',
            '报名',
            '抱歉'
          ]
        },
        {}
      )
    });
    expect(hsk34.estimatedHskBand).toBe('HSK 3–4');
    expect(hsk34.hskDistribution.hsk34).toBe(100);

    const hsk56Cues = [makeCue(0, 5, '安慰把握办理包含宝贵爱不释手安宁昂贵奥秘悲惨')];
    const hsk56 = analyzeStudyFit(hsk56Cues, {
      deps: createDeps(
        {
          安慰把握办理包含宝贵爱不释手安宁昂贵奥秘悲惨: [
            '安慰',
            '把握',
            '办理',
            '包含',
            '宝贵',
            '爱不释手',
            '安宁',
            '昂贵',
            '奥秘',
            '悲惨'
          ]
        },
        {}
      )
    });
    expect(hsk56.estimatedHskBand).toBe('HSK 5–6');
    expect(hsk56.hskDistribution.hsk56).toBe(100);
  });

  test('computes speech pace (Slow < 140, Natural 140–210, Fast > 210) and merges overlapping cue intervals', () => {
    expect(classifySpeechPace(95)).toBe('Slow');
    expect(classifySpeechPace(139)).toBe('Slow');
    expect(classifySpeechPace(140)).toBe('Natural');
    expect(classifySpeechPace(210)).toBe('Natural');
    expect(classifySpeechPace(211)).toBe('Fast');

    // 10 Hanzi in 6 seconds = 100 chars/min (Slow)
    const slow = analyzeStudyFit([makeCue(0, 6, '今天北京天气非常舒服。')], {
      deps: createDeps({ '今天北京天气非常舒服。': ['今天', '北京', '天气', '非常', '舒服'] }, {})
    });
    expect(slow.charsPerMin).toBe(100);
    expect(slow.paceLabel).toBe('Slow');

    // 18 Hanzi in 6 seconds = 180 chars/min (Natural)
    const natural = analyzeStudyFit(
      [makeCue(0, 4, '今天我们一起去北京吃好吃的饭菜。'), makeCue(3, 6, '非常开心。')],
      {
        deps: createDeps({}, {})
      }
    );
    // Merged interval is [0, 6] = 6s, 19 Hanzi -> 190 cpm (Natural)
    expect(natural.charsPerMin).toBe(190);
    expect(natural.paceLabel).toBe('Natural');

    // 23 Hanzi in 6 seconds = 230 chars/min (Fast)
    const fast = analyzeStudyFit(
      [makeCue(0, 6, '今天早上我坐地铁去公司开会讨论新产品发布计划书。')],
      {
        deps: createDeps({}, {})
      }
    );
    expect(fast.charsPerMin).toBe(230);
    expect(fast.paceLabel).toBe('Fast');
  });

  test('excludes Ignored (status === 4) tokens from comprehension totals', () => {
    const cues = [makeCue(0, 4, '我认识玛丽。')];
    const report = analyzeStudyFit(cues, {
      deps: createDeps(
        { '我认识玛丽。': ['我', '认识', '玛丽'] },
        { 我: 3, 认识: 3, 玛丽: 4 }
      )
    });
    expect(report.totalLexicalTokens).toBe(2);
    expect(report.knownPercent).toBe(100);
    expect(report.verdict).toBe('Comfortable Review');
  });
});

describe('Phase 58A: Live YouTube oEmbed Pre-Check & CaptionFetchProvider Seam', () => {
  afterEach(() => {
    setCaptionFetchProvider(null);
  });

  test('buildYouTubeOEmbedUrl builds canonical watch URL query', () => {
    expect(buildYouTubeOEmbedUrl('PcergOJuC1M')).toBe(
      'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DPcergOJuC1M&format=json'
    );
  });

  test('returns embeddable ok with title, authorName, and thumbnailUrl on HTTP 200', async () => {
    const mockFetch = (async () =>
      ({
        ok: true,
        status: 200,
        json: async () => ({
          title: '一周的生活 | Slow Chinese Stories',
          author_name: 'Mandarin Click',
          thumbnail_url: 'https://i.ytimg.com/vi/PcergOJuC1M/hqdefault.jpg'
        })
      }) as unknown as Response) as typeof fetch;

    const res = await checkYouTubeEmbeddability('https://youtu.be/PcergOJuC1M?t=12s', {
      fetchImpl: mockFetch
    });

    expect(res.embeddable).toBe('ok');
    expect(res.videoId).toBe('PcergOJuC1M');
    expect(res.title).toBe('一周的生活 | Slow Chinese Stories');
    expect(res.authorName).toBe('Mandarin Click');
    expect(res.thumbnailUrl).toBe('https://i.ytimg.com/vi/PcergOJuC1M/hqdefault.jpg');
    expect(res.statusCode).toBe(200);
  });

  test('returns embeddable blocked on HTTP 401 and HTTP 403', async () => {
    for (const status of [401, 403, 404]) {
      const mockFetch = (async () =>
        ({
          ok: false,
          status
        }) as unknown as Response) as typeof fetch;

      const res = await checkYouTubeEmbeddability('PcergOJuC1M', { fetchImpl: mockFetch });
      expect(res.embeddable).toBe('blocked');
      expect(res.videoId).toBe('PcergOJuC1M');
      expect(res.statusCode).toBe(status);
      expect(res.reason).toBeTruthy();
    }
  });

  test('falls back cleanly to offline on network failure or abort timeout', async () => {
    const failingFetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;

    const res = await checkYouTubeEmbeddability('PcergOJuC1M', { fetchImpl: failingFetch });
    expect(res.embeddable).toBe('offline');
    expect(res.videoId).toBe('PcergOJuC1M');
    expect(res.reason).toMatch(/Offline/i);
  });

  test('rejects invalid YouTube URLs immediately without calling fetch', async () => {
    let called = false;
    const mockFetch = (async () => {
      called = true;
      throw new Error('should not be called');
    }) as typeof fetch;

    const res = await checkYouTubeEmbeddability('https://example.com/not-youtube', {
      fetchImpl: mockFetch
    });
    expect(called).toBe(false);
    expect(res.embeddable).toBe('blocked');
    expect(res.videoId).toBe('');
  });

  test('CaptionFetchProvider defaults to noop returning null and supports Phase 58B plug-in', async () => {
    expect(getCaptionFetchProvider()).toBe(noopCaptionFetchProvider);
    expect(await getCaptionFetchProvider().fetchCaptions('PcergOJuC1M')).toBeNull();

    const customProvider: CaptionFetchProvider = {
      name: 'phase58b-mock',
      async fetchCaptions(videoId: string) {
        return {
          srtText: `1\n00:00:01,000 --> 00:00:03,000\n你好 ${videoId}`,
          language: 'zh-Hans',
          source: 'youtube-manual'
        };
      }
    };
    setCaptionFetchProvider(customProvider);
    const fetched = await getCaptionFetchProvider().fetchCaptions('PcergOJuC1M');
    expect(fetched?.source).toBe('youtube-manual');
    expect(fetched?.srtText).toContain('PcergOJuC1M');

    setCaptionFetchProvider(null);
    expect(getCaptionFetchProvider()).toBe(noopCaptionFetchProvider);
  });

  test('curated YouTube pack in public/data/catalog.json passes quality-gate.mjs with full bilingual SRTs', () => {
    const catalogPath = path.resolve(process.cwd(), 'public/data/catalog.json');
    const manifest = validateCatalogManifest(JSON.parse(fs.readFileSync(catalogPath, 'utf8')))!;
    const ytEntries = manifest.entries.filter((e) => e.format === 'youtube');

    expect(ytEntries.length).toBeGreaterThanOrEqual(4);
    for (const entry of ytEntries) {
      expect(entry.youtubeVideoId).toMatch(/^[A-Za-z0-9_-]{11}$/);
      expect(entry.subtitleCoverage).toBe('full');
      expect(entry.srtPath).toBe(`/data/subtitles/${entry.id}.srt`);

      const absSrt = path.resolve(process.cwd(), 'public', entry.srtPath!.replace(/^\/+/, ''));
      expect(fs.existsSync(absSrt)).toBe(true);
      const srtText = fs.readFileSync(absSrt, 'utf8');
      const audit = auditSubtitleSrt(srtText, {
        durationSec: entry.durationSec,
        minHanziRatio: 0.8,
        minFullLineCount: 20,
        minCoverageRatio: 0.65
      });
      expect(audit.passed).toBe(true);
      expect(audit.hanziRatio).toBeGreaterThanOrEqual(0.8);
      expect(audit.recommendedCoverage).toBe('full');
    }
  });
});
