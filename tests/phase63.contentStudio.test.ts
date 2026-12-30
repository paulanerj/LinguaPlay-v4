/**
 * PURPOSE: Phase 63 — Unit & Contract Tests for Parametric AI Content Studio.
 * COVERS:
 *   1. parametricBriefEngine (FSRS/Learning target word selection, HSK auto-inference, PG-13 enforcement)
 *   2. contentTestGate (4/4 pass, <80% vocab fail, <85% Hanzi/missing English fail, PG-13 safety fail)
 *   3. parametricGenerator (offline composer across all 4 formats + LRC round-trip, auto-repair loop <= 2 passes, graceful no_api_key fallback)
 *   4. api/content-generate.ts (POST-only 405, >16KB 413, schema validation 400, no_api_key graceful 200, mocked Gemini Interactions API success)
 *   5. vocabSongSynth (MusicGenerationProvider seam + safe headless start/stop/mute lifecycle)
 */

import handler, {
  generateWithGemini,
  validateContentGeneratePayload,
  type ContentGenerateRequest,
  type GeminiClientLike
} from '../api/content-generate.ts';
import type { VercelLikeResponse } from '../api/youtube-inspect.ts';
import {
  evaluateContentTestGate,
  type GeneratedContentDraft
} from '../js/engine/contentTestGate.ts';
import { parseLrcToCues } from '../js/engine/lrcParser.ts';
import {
  buildContentBrief,
  inferLearnerHskLevel,
  sanitizeTargetWords,
  selectWeakTargetWords,
  type ContentFormat,
  type HskLevelNumber
} from '../js/engine/parametricBriefEngine.ts';
import {
  composeOfflineMandarinDraft,
  draftToLrc,
  draftToReadingDocument,
  generateParametricContent
} from '../js/engine/parametricGenerator.ts';
import {
  getMusicGenerationProvider,
  noopMusicGenerationProvider,
  setMusicGenerationProvider,
  VocabSongSynth
} from '../js/engine/vocabSongSynth.ts';
import { wordStatusStore, type WordStatus } from '../js/engine/wordStatusStore.ts';

function createMockRes(): {
  res: VercelLikeResponse;
  statusCode: number;
  headers: Record<string, string>;
  body: unknown;
} {
  const state: {
    statusCode: number;
    headers: Record<string, string>;
    body: unknown;
    res: VercelLikeResponse;
  } = {
    statusCode: 200,
    headers: {},
    body: null,
    res: null as unknown as VercelLikeResponse
  };

  state.res = {
    status(code: number) {
      state.statusCode = code;
      return state.res;
    },
    setHeader(name: string, value: string) {
      state.headers[name.toLowerCase()] = value;
      return state.res;
    },
    json(payload: unknown) {
      state.body = payload;
    }
  };

  return state;
}

describe('Phase 63 — Parametric Brief Engine', () => {
  test('sanitizeTargetWords cleans punctuation, removes duplicates, and caps at 12', () => {
    const cleaned = sanitizeTargetWords(
      ' 朋友, 咖啡!! 朋友, hello123, 准备、决定; 明白 | 帮忙\n习惯 经验 影响 解决 办法 环境 关心 变化 印象 ',
      12
    );
    expect(cleaned.length).toBe(12);
    expect(cleaned[0]).toBe('朋友');
    expect(cleaned).not.toContain('hello123');
    expect(new Set(cleaned).size).toBe(cleaned.length);
  });

  test('selectWeakTargetWords prioritizes due FSRS and Learning words before topping up', () => {
    const wordMap: Record<string, WordStatus> = {
      习惯: 1,
      决定: 2,
      朋友: 3
    };
    const picked = selectWeakTargetWords({
      limit: 6,
      hskLevel: 2,
      wordMap,
      dueCardTokens: ['咖啡', '准备'],
      weakCardTokens: ['经验']
    });
    expect(picked.source).toBe('fsrs-weak');
    expect(picked.words.slice(0, 5)).toEqual(['咖啡', '准备', '经验', '习惯', '决定']);
    expect(picked.words).not.toContain('朋友'); // Already Known (3)
  });

  test('inferLearnerHskLevel defaults to HSK 2 on fresh profile and scales with known HSK words', () => {
    expect(inferLearnerHskLevel({})).toBe(2);

    const hsk1Words = wordStatusStore.getHskPresetWords(1);
    const hsk2Words = wordStatusStore.getHskPresetWords(2);
    const map: Record<string, WordStatus> = {};
    for (const w of [...hsk1Words, ...hsk2Words]) {
      map[w] = 3;
    }
    expect(inferLearnerHskLevel(map)).toBeGreaterThanOrEqual(3);
  });

  test('buildContentBrief enforces pg13Enforced=true and validates inputs', () => {
    const brief = buildContentBrief({
      format: 'song',
      hskTarget: 2,
      length: 'short',
      targetWords: ['朋友', '咖啡', '准备', '决定', '开心']
    });
    expect(brief.pg13Enforced).toBe(true);
    expect(brief.format).toBe('song');
    expect(brief.setting).toBe('upbeat-pop');
    expect(brief.resolvedHsk).toBe(2);
    expect(brief.targetWords).toEqual(['朋友', '咖啡', '准备', '决定', '开心']);
  });
});

describe('Phase 63 — Automated 4-Check Content Quality Test Gate', () => {
  const sampleBrief = buildContentBrief({
    format: 'story',
    hskTarget: 2,
    length: 'short',
    setting: 'cafe',
    targetWords: ['朋友', '咖啡', '准备', '决定', '明白']
  });

  test('passes 4/4 checks on a clean, HSK-matched, PG-13 draft with >= 80% target coverage', () => {
    const draft = composeOfflineMandarinDraft(sampleBrief);
    const report = evaluateContentTestGate(draft, sampleBrief);
    expect(report.passed).toBe(true);
    expect(report.passedCount).toBe(4);
    expect(report.coveragePercent).toBe(100);
    expect(report.missWords).toEqual([]);
    expect(report.checks.every((c) => c.passed)).toBe(true);
  });

  test('fails vocab_coverage when fewer than 80% of target words appear verbatim', () => {
    const draft: GeneratedContentDraft = {
      title: '今天的咖啡馆',
      format: 'story',
      lines: [
        { zh: '今天天气很好，我去公园散步。', en: 'The weather was nice today, so I walked in the park.' },
        { zh: '我的朋友也在那里看书。', en: 'My friend was also reading there.' },
        { zh: '我们聊了很多日常的小事情。', en: 'We chatted about many everyday things.' },
        { zh: '下午一起回家，心里非常开心。', en: 'We went home together in the afternoon feeling happy.' },
        { zh: '明天我们打算继续练习中文。', en: 'Tomorrow we plan to keep practicing Chinese.' }
      ]
    };
    const report = evaluateContentTestGate(draft, sampleBrief);
    expect(report.passed).toBe(false);
    const vocabCheck = report.checks.find((c) => c.id === 'vocab_coverage')!;
    expect(vocabCheck.passed).toBe(false);
    expect(report.hitWords).toEqual(['朋友']);
    expect(report.missWords).toEqual(['咖啡', '准备', '决定', '明白']);
  });

  test('fails linguistic_purity when Hanzi purity < 85% or English translation is missing', () => {
    const draft: GeneratedContentDraft = {
      title: 'Mixed English Draft',
      format: 'story',
      lines: [
        { zh: 'Today my 朋友 drank 咖啡 at the cafe very happily.', en: 'Mixed line 1.' },
        { zh: 'We are 准备 to make a 决定 right now in English.', en: '' },
        { zh: 'Finally I 明白 everything clearly today.', en: 'Mixed line 3.' },
        { zh: 'This has too much English text to pass purity.', en: 'Mixed line 4.' },
        { zh: 'Another English heavy line with 中文.', en: 'Mixed line 5.' }
      ]
    };
    const report = evaluateContentTestGate(draft, sampleBrief);
    expect(report.passed).toBe(false);
    const purityCheck = report.checks.find((c) => c.id === 'linguistic_purity')!;
    expect(purityCheck.passed).toBe(false);
    expect(purityCheck.detail).toMatch(/missing English|Hanzi purity/i);
  });

  test('fails pg13_safety when unsafe or restricted content appears', () => {
    const cleanDraft = composeOfflineMandarinDraft(sampleBrief);
    const unsafeDraft: GeneratedContentDraft = {
      ...cleanDraft,
      lines: cleanDraft.lines.map((line, i) =>
        i === 0 ? { ...line, zh: `${line.zh}不要提暴力血腥和赌博。`, en: `${line.en} Explicit casino content.` } : line
      )
    };
    const report = evaluateContentTestGate(unsafeDraft, sampleBrief);
    expect(report.passed).toBe(false);
    const safetyCheck = report.checks.find((c) => c.id === 'pg13_safety')!;
    expect(safetyCheck.passed).toBe(false);
  });
});

describe('Phase 63 — Dual-Mode Generator, Auto-Repair & Offline Composer', () => {
  const formats: ContentFormat[] = ['story', 'dialogue', 'micro_news', 'song'];
  const hskLevels: HskLevelNumber[] = [1, 2, 3, 4, 5, 6];

  test.each(formats)(
    'deterministic offline composer passes 4/4 checks for format "%s"',
    async (format) => {
      const brief = buildContentBrief({
        format,
        hskTarget: 2,
        length: 'medium',
        targetWords: ['朋友', '咖啡', '准备', '决定', '明白', '开心']
      });
      const res = await generateParametricContent(brief, { mode: 'offline' });
      expect(res.source).toBe('offline-composer');
      expect(res.report.passed).toBe(true);
      expect(res.report.passedCount).toBe(4);
      expect(res.report.coveragePercent).toBe(100);
      expect(res.srt.length).toBeGreaterThan(20);
      expect(res.lrc.length).toBeGreaterThan(20);

      if (format === 'song') {
        expect(res.draft.bpm).toBeGreaterThanOrEqual(80);
        const parsed = parseLrcToCues(draftToLrc(res.draft));
        expect(parsed.cues.length).toBe(res.draft.lines.length);
        expect(parsed.cues[0].text.length).toBeGreaterThan(0);
      }

      if (format === 'story') {
        const doc = draftToReadingDocument(res.draft, brief, res.report);
        expect(doc.chapters.length).toBe(1);
        expect(doc.chapters[0].paragraphs.length).toBe(res.draft.lines.length);
        expect(doc.stats.hanziCount).toBeGreaterThan(20);
      }
    }
  );

  test.each(hskLevels)('offline composer passes 4/4 checks at HSK %i', async (level) => {
    const brief = buildContentBrief({
      format: 'story',
      hskTarget: level,
      length: 'short'
    });
    const res = await generateParametricContent(brief, { mode: 'offline' });
    expect(res.report.passed).toBe(true);
    expect(res.report.passedCount).toBe(4);
  });

  test('auto-repair loop feeds failing reasons back and upgrades a failing draft to 4/4 pass within <= 2 attempts', async () => {
    const brief = buildContentBrief({
      format: 'story',
      hskTarget: 2,
      length: 'short',
      targetWords: ['朋友', '咖啡', '准备', '决定', '明白']
    });

    const receivedFeedback: string[][] = [];
    let callCount = 0;

    const res = await generateParametricContent(brief, {
      mode: 'auto',
      maxRepairs: 2,
      liveGenerator: async (b, repairFeedback) => {
        callCount += 1;
        receivedFeedback.push([...repairFeedback]);
        if (callCount === 1) {
          // First attempt misses 4 of 5 target words -> fails check 1
          return {
            title: '公园散步',
            format: 'story',
            lines: [
              { zh: '今天天气很好，我和朋友去散步。', en: 'The weather was nice today, so my friend and I went for a walk.' },
              { zh: '公园里有很多人在看书。', en: 'Many people were reading in the park.' },
              { zh: '我们聊得很开心。', en: 'We chatted happily.' },
              { zh: '太阳慢慢下山了。', en: 'The sun slowly went down.' },
              { zh: '晚上回家休息。', en: 'In the evening we went home to rest.' }
            ]
          };
        }
        // Second attempt (repair #1) fixes all missing words cleanly
        return composeOfflineMandarinDraft(b);
      }
    });

    expect(callCount).toBe(2);
    expect(receivedFeedback[0]).toEqual([]);
    expect(receivedFeedback[1].length).toBeGreaterThan(0);
    expect(receivedFeedback[1].join(' ')).toContain('Target Vocabulary Coverage');
    expect(res.source).toBe('live-ai');
    expect(res.report.passed).toBe(true);
    expect(res.report.repairAttempts).toBe(1);
  });

  test('falls back smoothly to offline-composer when /api/content-generate reports no_api_key', async () => {
    const brief = buildContentBrief({
      format: 'dialogue',
      hskTarget: 2,
      length: 'short',
      targetWords: ['朋友', '咖啡', '准备', '决定', '明白']
    });

    const mockFetch = (async () => ({
      ok: true,
      status: 200,
      headers: { get: () => 'application/json' },
      json: async () => ({ ok: true, available: false, reason: 'no_api_key' })
    })) as unknown as typeof fetch;

    const res = await generateParametricContent(brief, {
      mode: 'auto',
      fetchImpl: mockFetch
    });

    expect(res.source).toBe('offline-composer');
    expect(res.fallbackReason).toBe('no_api_key');
    expect(res.report.passed).toBe(true);
    expect(res.report.passedCount).toBe(4);
  });
});

describe('Phase 63 — Hardened Serverless Route (/api/content-generate)', () => {
  const validBrief = buildContentBrief({
    format: 'story',
    hskTarget: 2,
    length: 'short',
    targetWords: ['朋友', '咖啡', '准备', '决定', '明白']
  });

  test('rejects non-POST methods with 405, Allow: POST, and no-store', async () => {
    const mock = createMockRes();
    await handler({ method: 'GET' } as ContentGenerateRequest, mock.res);
    expect(mock.statusCode).toBe(405);
    expect(mock.headers['allow']).toBe('POST');
    expect(mock.headers['cache-control']).toBe('no-store');
    expect(mock.headers['x-content-type-options']).toBe('nosniff');
  });

  test('rejects payloads > 16 KB with 413', async () => {
    const mock = createMockRes();
    await handler(
      {
        method: 'POST',
        body: { brief: validBrief, padding: 'x'.repeat(20_000) }
      } as ContentGenerateRequest,
      mock.res
    );
    expect(mock.statusCode).toBe(413);
  });

  test('rejects invalid schema payloads with 400', async () => {
    const bad = validateContentGeneratePayload({
      brief: {
        format: 'story',
        resolvedHsk: 2,
        length: 'short',
        setting: 'cafe',
        targetWords: ['english-only'],
        pg13Enforced: true
      }
    });
    expect(bad.ok).toBe(false);
    if ('statusCode' in bad) {
      expect(bad.statusCode).toBe(400);
    }

    const mock = createMockRes();
    await handler(
      { method: 'POST', body: { brief: { format: 'invalid' } } } as ContentGenerateRequest,
      mock.res
    );
    expect(mock.statusCode).toBe(400);
  });

  test('returns graceful 200 { ok: true, available: false, reason: no_api_key } when GEMINI_API_KEY is unset', async () => {
    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const mock = createMockRes();
      await handler(
        { method: 'POST', body: { brief: validBrief, repairFeedback: [] } } as ContentGenerateRequest,
        mock.res
      );
      expect(mock.statusCode).toBe(200);
      expect(mock.headers['cache-control']).toBe('no-store');
      expect(mock.body).toEqual({ ok: true, available: false, reason: 'no_api_key' });
    } finally {
      if (prevKey !== undefined) process.env.GEMINI_API_KEY = prevKey;
    }
  });

  test('generateWithGemini invokes gemini-helium with store: false and parses structured JSON draft', async () => {
    const draftPayload = composeOfflineMandarinDraft(validBrief);
    let capturedParams: Record<string, unknown> | null = null;

    const fakeClient: GeminiClientLike = {
      interactions: {
        async create(params: Record<string, unknown>) {
          capturedParams = params;
          return { output_text: JSON.stringify(draftPayload) };
        }
      }
    };

    const validated = validateContentGeneratePayload({
      brief: validBrief,
      repairFeedback: []
    });
    expect(validated.ok).toBe(true);
    if (!('payload' in validated)) throw new Error('Expected valid payload');

    const res = await generateWithGemini(validated.payload, { client: fakeClient });
    expect(res.ok).toBe(true);
    if ('available' in res && res.available) {
      expect(res.draft.title).toBe(draftPayload.title);
      expect(res.draft.lines.length).toBe(draftPayload.lines.length);
    } else {
      throw new Error('Expected available Gemini draft');
    }

    expect(capturedParams).not.toBeNull();
    expect(capturedParams!['model']).toBe('gemini-helium');
    expect(capturedParams!['store']).toBe(false);
    expect((capturedParams!['response_format'] as Record<string, unknown>)['mime_type']).toBe(
      'application/json'
    );
  });
});

describe('Phase 63 — Vocab Song Synth & MusicGenerationProvider Seam', () => {
  afterEach(() => {
    setMusicGenerationProvider(null);
  });

  test('supports pluggable MusicGenerationProvider seam', async () => {
    expect(getMusicGenerationProvider()).toBe(noopMusicGenerationProvider);
    const defaultRes = await getMusicGenerationProvider().generateBackingTrack({
      title: 'Test Song',
      bpm: 96,
      setting: 'upbeat-pop',
      durationSec: 24,
      lyricsPrompt: '朋友'
    });
    expect(defaultRes.available).toBe(false);

    setMusicGenerationProvider({
      name: 'lyria-mock',
      async generateBackingTrack() {
        return { available: true, audioUrl: 'https://example.com/track.mp3', providerName: 'lyria-mock' };
      }
    });
    const customRes = await getMusicGenerationProvider().generateBackingTrack({
      title: 'Test Song',
      bpm: 96,
      setting: 'upbeat-pop',
      durationSec: 24,
      lyricsPrompt: '朋友'
    });
    expect(customRes.available).toBe(true);
    expect(customRes.providerName).toBe('lyria-mock');
  });

  test('VocabSongSynth starts, mutes, emits first line, and stops cleanly without AudioContext', () => {
    const synth = new VocabSongSynth();
    const emitted: number[] = [];
    synth.start(
      [
        { zh: '听着节拍记朋友。', en: 'Follow the beat and remember friend.', startSec: 0, endSec: 3 },
        { zh: '今天一起喝咖啡。', en: 'Drink coffee together today.', startSec: 3, endSec: 6 }
      ],
      96,
      {
        onLineChange: (idx) => emitted.push(idx)
      }
    );

    expect(synth.isPlaying()).toBe(true);
    expect(emitted).toEqual([0]);

    synth.setMuted(true);
    expect(synth.isMuted()).toBe(true);

    synth.stop();
    expect(synth.isPlaying()).toBe(false);
  });
});
