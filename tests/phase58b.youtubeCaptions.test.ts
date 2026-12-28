/**
 * Phase 58B Unit Tests — Pure YouTube Caption Parser, Serverless /api/youtube-inspect Route,
 * and Vercel CaptionFetchProvider.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  cleanCaptionText,
  decodeHtmlEntities,
  formatCuesToSrt,
  isAllowedYouTubeCaptionUrl,
  isValidYouTubeId,
  normalizeMonotonicCues,
  pairBilingualCues,
  parseYouTubeCaptionPayload,
  parseYouTubeJson3Captions,
  parseYouTubeXmlCaptions,
  selectBestEnglishTrack,
  selectBestMandarinTrack,
  type YouTubeCaptionTrackMeta
} from '../js/engine/youtubeCaptionParser.ts';
import handler, {
  inspectYouTubeVideo,
  type VercelLikeRequest,
  type VercelLikeResponse
} from '../api/youtube-inspect.ts';
import { createVercelCaptionFetchProvider } from '../js/engine/youtubePreExam.ts';

describe('Phase 58B: YouTube ID & Caption Host Validation', () => {
  test('isValidYouTubeId enforces strict 11-character alphanumeric/dash/underscore format', () => {
    expect(isValidYouTubeId('PcergOJuC1M')).toBe(true);
    expect(isValidYouTubeId('dQw4w9WgXcQ')).toBe(true);
    expect(isValidYouTubeId('ab_cd-12345')).toBe(true);

    expect(isValidYouTubeId('')).toBe(false);
    expect(isValidYouTubeId('short123')).toBe(false);
    expect(isValidYouTubeId('too_long_video_id_123')).toBe(false);
    expect(isValidYouTubeId('../etc/pass')).toBe(false);
    expect(isValidYouTubeId('https://youtu.be/PcergOJuC1M')).toBe(false);
    expect(isValidYouTubeId('PcergOJuC1M&x=1')).toBe(false);
    expect(isValidYouTubeId(null)).toBe(false);
  });

  test('isAllowedYouTubeCaptionUrl restricts caption fetches to HTTPS allowlisted YouTube hosts', () => {
    expect(
      isAllowedYouTubeCaptionUrl('https://www.youtube.com/api/timedtext?v=PcergOJuC1M&lang=zh-Hans')
    ).toBe(true);
    expect(isAllowedYouTubeCaptionUrl('https://m.youtube.com/api/timedtext?v=PcergOJuC1M')).toBe(true);
    expect(isAllowedYouTubeCaptionUrl('https://video.google.com/timedtext?v=PcergOJuC1M')).toBe(true);

    expect(isAllowedYouTubeCaptionUrl('http://www.youtube.com/api/timedtext?v=PcergOJuC1M')).toBe(false);
    expect(isAllowedYouTubeCaptionUrl('https://169.254.169.254/latest/meta-data/')).toBe(false);
    expect(isAllowedYouTubeCaptionUrl('https://localhost:3000/secret')).toBe(false);
    expect(isAllowedYouTubeCaptionUrl('https://evil.example.com/api/timedtext')).toBe(false);
    expect(isAllowedYouTubeCaptionUrl('not-a-url')).toBe(false);
  });
});

describe('Phase 58B: Pure XML & JSON3 Caption Parsing and Bilingual Alignment', () => {
  test('decodeHtmlEntities and cleanCaptionText handle single/double encoding and inline tags', () => {
    expect(decodeHtmlEntities('It&#39;s &amp; &quot;quoted&quot;')).toBe('It\'s & "quoted"');
    expect(decodeHtmlEntities('YouTube&amp;#39;s double-encoded &amp;amp; text')).toBe(
      "YouTube's double-encoded & text"
    );
    expect(cleanCaptionText('<i>你好</i>\n  世界\u200b&amp;#39;s')).toBe("你好 世界's");
  });

  test('parseYouTubeXmlCaptions parses classic <text start dur> and srv3 <p t d> cleanly', () => {
    const classicXml = `<?xml version="1.0" encoding="utf-8" ?>
      <transcript>
        <text start="5.5" dur="2.2">她的爸爸和妈妈都是老师。</text>
        <text start="1.0" dur="3.5">王小姐住在北京 &amp;amp; 上海&#39;s 郊区。</text>
        <text start="9.0" dur="0">   </text>
      </transcript>`;

    const cues = parseYouTubeXmlCaptions(classicXml);
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual({
      startSec: 1,
      endSec: 4.5,
      text: "王小姐住在北京 & 上海's 郊区。"
    });
    expect(cues[1]).toEqual({
      startSec: 5.5,
      endSec: 7.7,
      text: '她的爸爸和妈妈都是老师。'
    });

    const srv3Xml = `<timedtext format="3"><body>
      <p t="1200" d="2800"><s>今天</s><s>天气很舒服。</s></p>
      <p t="4500" d="2000"><s>我们去散步吧。</s></p>
    </body></timedtext>`;

    const srv3Cues = parseYouTubeXmlCaptions(srv3Xml);
    expect(srv3Cues).toHaveLength(2);
    expect(srv3Cues[0]).toEqual({ startSec: 1.2, endSec: 4.0, text: '今天 天气很舒服。' });
    expect(srv3Cues[1]).toEqual({ startSec: 4.5, endSec: 6.5, text: '我们去散步吧。' });
  });

  test('parseYouTubeJson3Captions parses JSON3 events and auto-detect works via parseYouTubeCaptionPayload', () => {
    const json3 = JSON.stringify({
      events: [
        { tStartMs: 0, dDurationMs: 1000, segs: [{ utf8: '\n' }] },
        { tStartMs: 1500, dDurationMs: 3200, segs: [{ utf8: '大家好，' }, { utf8: '欢迎来到中文课堂。' }] },
        { tStartMs: 5000, dDurationMs: 2500, segs: [{ utf8: '今天我们学习生词。' }] }
      ]
    });

    const cues = parseYouTubeJson3Captions(json3);
    expect(cues).toHaveLength(2);
    expect(cues[0].text).toBe('大家好，欢迎来到中文课堂。');
    expect(cues[0].startSec).toBe(1.5);
    expect(cues[0].endSec).toBe(4.7);

    expect(parseYouTubeCaptionPayload(json3)).toEqual(cues);
    expect(parseYouTubeJson3Captions('{not-valid-json')).toEqual([]);
  });

  test('normalizeMonotonicCues enforces non-decreasing starts and positive durations', () => {
    const normalized = normalizeMonotonicCues([
      { startSec: 5, endSec: 5, text: '第二句' },
      { startSec: 1, endSec: 0.5, text: '第一句' }
    ]);
    expect(normalized).toHaveLength(2);
    expect(normalized[0].startSec).toBe(1);
    expect(normalized[0].endSec).toBeGreaterThan(normalized[0].startSec);
    expect(normalized[1].startSec).toBe(5);
    expect(normalized[1].endSec).toBeGreaterThan(normalized[1].startSec);
  });

  test('selectBestMandarinTrack strictly prioritizes manual zh tracks over ASR', () => {
    const tracks: YouTubeCaptionTrackMeta[] = [
      { baseUrl: 'https://www.youtube.com/api/timedtext?lang=en', languageCode: 'en' },
      { baseUrl: 'https://www.youtube.com/api/timedtext?lang=zh-Hans&kind=asr', languageCode: 'zh-Hans', kind: 'asr' },
      { baseUrl: 'https://www.youtube.com/api/timedtext?lang=zh-Hant', languageCode: 'zh-Hant' },
      { baseUrl: 'https://www.youtube.com/api/timedtext?lang=zh-Hans', languageCode: 'zh-Hans' }
    ];

    const manualPick = selectBestMandarinTrack(tracks);
    expect(manualPick?.source).toBe('manual-zh');
    expect(manualPick?.track.languageCode).toBe('zh-Hans');

    // Manual zh-Hant beats auto zh-Hans ASR
    const hantOverAsr = selectBestMandarinTrack(tracks.slice(0, 3));
    expect(hantOverAsr?.source).toBe('manual-zh');
    expect(hantOverAsr?.track.languageCode).toBe('zh-Hant');

    // Falls back to ASR when only auto-generated Mandarin exists
    const asrOnly = selectBestMandarinTrack(tracks.slice(0, 2));
    expect(asrOnly?.source).toBe('auto-zh');
    expect(asrOnly?.track.languageCode).toBe('zh-Hans');

    // Returns null when no Mandarin track exists
    expect(selectBestMandarinTrack([tracks[0]])).toBeNull();

    // English selector prefers manual over ASR
    const enPick = selectBestEnglishTrack([
      { baseUrl: 'https://www.youtube.com/api/timedtext?lang=en&kind=asr', languageCode: 'en', kind: 'asr' },
      { baseUrl: 'https://www.youtube.com/api/timedtext?lang=en-US', languageCode: 'en-US' }
    ]);
    expect(enPick?.languageCode).toBe('en-US');
  });

  test('pairBilingualCues aligns English glosses within 1.5s window and formats clean bilingual SRT', () => {
    const zh = [
      { startSec: 1.0, endSec: 4.0, text: '王小姐二十五岁，住在北京。' },
      { startSec: 10.0, endSec: 13.0, text: '今天天气很舒服。' }
    ];
    const en = [
      { startSec: 1.2, endSec: 3.9, text: 'Ms. Wang is 25 and lives in Beijing.' },
      { startSec: 25.0, endSec: 28.0, text: 'Far outside alignment window.' }
    ];

    const paired = pairBilingualCues(zh, en, 1.5);
    expect(paired[0].en).toBe('Ms. Wang is 25 and lives in Beijing.');
    expect(paired[1].en).toBeUndefined();

    const srt = formatCuesToSrt(paired);
    expect(srt).toContain('1\n00:00:01,000 --> 00:00:04,000\n王小姐二十五岁，住在北京。\nMs. Wang is 25 and lives in Beijing.');
    expect(srt).toContain('2\n00:00:10,000 --> 00:00:13,000\n今天天气很舒服。');
    expect(srt).not.toContain('Far outside alignment window.');
  });
});

describe('Phase 58B: Vercel Serverless /api/youtube-inspect Handler & Inspect Routine', () => {
  function createMockRes() {
    let statusCode = 200;
    const headers: Record<string, string> = {};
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

    return {
      res,
      get statusCode() {
        return statusCode;
      },
      get headers() {
        return headers;
      },
      get body() {
        return body;
      }
    };
  }

  test('handler rejects non-GET with 405 and invalid video IDs with 400 + nosniff header', async () => {
    const postMock = createMockRes();
    await handler({ method: 'POST', query: { v: 'PcergOJuC1M' } } as VercelLikeRequest, postMock.res);
    expect(postMock.statusCode).toBe(405);
    expect(postMock.headers['allow']).toBe('GET');
    expect(postMock.headers['x-content-type-options']).toBe('nosniff');

    const badIdMock = createMockRes();
    await handler({ method: 'GET', query: { v: '../bad-id' } }, badIdMock.res);
    expect(badIdMock.statusCode).toBe(400);
    expect(badIdMock.headers['x-content-type-options']).toBe('nosniff');
    expect((badIdMock.body as { ok: boolean }).ok).toBe(false);
  });

  test('inspectYouTubeVideo extracts manual Mandarin + English bilingual SRT via Innertube', async () => {
    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/oembed')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ title: '一周的生活', author_name: 'Mandarin Click' })
        } as unknown as Response;
      }
      if (url.includes('/youtubei/v1/player')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            playabilityStatus: { playableInEmbed: true },
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  {
                    baseUrl: 'https://www.youtube.com/api/timedtext?v=PcergOJuC1M&lang=zh-Hans&kind=asr',
                    languageCode: 'zh-Hans',
                    kind: 'asr'
                  },
                  {
                    baseUrl: 'https://www.youtube.com/api/timedtext?v=PcergOJuC1M&lang=zh-Hans',
                    languageCode: 'zh-Hans'
                  },
                  {
                    baseUrl: 'https://www.youtube.com/api/timedtext?v=PcergOJuC1M&lang=en',
                    languageCode: 'en'
                  }
                ]
              }
            }
          })
        } as unknown as Response;
      }
      if (url.includes('lang=zh-Hans') && !url.includes('kind=asr')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              events: [
                { tStartMs: 1000, dDurationMs: 3000, segs: [{ utf8: '王小姐住在北京。' }] },
                { tStartMs: 5000, dDurationMs: 2500, segs: [{ utf8: '她的爸爸和妈妈都是老师。' }] }
              ]
            })
        } as unknown as Response;
      }
      if (url.includes('lang=en')) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              events: [
                { tStartMs: 1100, dDurationMs: 2800, segs: [{ utf8: 'Ms. Wang lives in Beijing.' }] },
                { tStartMs: 5100, dDurationMs: 2400, segs: [{ utf8: 'Her parents are both teachers.' }] }
              ]
            })
        } as unknown as Response;
      }
      return { ok: false, status: 404, text: async () => '' } as unknown as Response;
    }) as typeof fetch;

    const result = await inspectYouTubeVideo('PcergOJuC1M', { fetchImpl: mockFetch });
    expect(result.ok).toBe(true);
    expect(result.videoId).toBe('PcergOJuC1M');
    expect(result.title).toBe('一周的生活');
    expect(result.authorName).toBe('Mandarin Click');
    expect(result.embeddable).toBe(true);
    expect(result.captionSource).toBe('manual-zh');
    expect(result.hasEnglishTrack).toBe(true);
    expect(result.availableLanguages).toEqual(expect.arrayContaining(['zh-Hans', 'en']));
    expect(result.srt).toContain('王小姐住在北京。');
    expect(result.srt).toContain('Ms. Wang lives in Beijing.');
  });

  test('inspectYouTubeVideo ignores untrusted caption hosts and degrades gracefully on upstream failure', async () => {
    const evilFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes('/oembed')) {
        return { ok: true, status: 200, json: async () => ({ title: 'Test' }) } as unknown as Response;
      }
      if (url.includes('/youtubei/v1/player')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            captions: {
              playerCaptionsTracklistRenderer: {
                captionTracks: [
                  { baseUrl: 'https://169.254.169.254/latest/meta-data/', languageCode: 'zh-Hans' }
                ]
              }
            }
          })
        } as unknown as Response;
      }
      return { ok: false, status: 404, text: async () => '' } as unknown as Response;
    }) as typeof fetch;

    const blockedRes = await inspectYouTubeVideo('PcergOJuC1M', { fetchImpl: evilFetch });
    expect(blockedRes.ok).toBe(true);
    expect(blockedRes.captionSource).toBe('none');
    expect(blockedRes.srt).toBeNull();

    // Total network outage never throws — returns clean structured fallback
    const offlineFetch = (async () => {
      throw new Error('ECONNRESET');
    }) as typeof fetch;
    const offlineRes = await inspectYouTubeVideo('PcergOJuC1M', { fetchImpl: offlineFetch });
    expect(offlineRes.ok).toBe(true);
    expect(offlineRes.captionSource).toBe('none');
    expect(offlineRes.srt).toBeNull();
  });

  test('vercel.json & vite.config.ts exclude /api/ from SPA rewrite and PWA navigateFallback', () => {
    const vercelCfg = JSON.parse(fs.readFileSync(path.resolve(process.cwd(), 'vercel.json'), 'utf8'));
    const spaRewrite = vercelCfg.rewrites.find((r: { destination: string }) => r.destination === '/index.html');
    expect(spaRewrite.source).toContain('api/');

    const viteCfgText = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    expect(viteCfgText).toContain('/^\\/api\\//');
  });
});

describe('Phase 58B: Client createVercelCaptionFetchProvider', () => {
  test('returns structured manual-zh and auto-zh results with bilingual flag', async () => {
    const manualProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json; charset=utf-8' },
          json: async () => ({
            ok: true,
            videoId: 'PcergOJuC1M',
            title: '一周的生活',
            authorName: 'Mandarin Click',
            embeddable: true,
            captionSource: 'manual-zh',
            hasEnglishTrack: true,
            srt: '1\n00:00:01,000 --> 00:00:03,000\n你好\nHello\n',
            availableLanguages: ['zh-Hans', 'en']
          })
        }) as unknown as Response) as typeof fetch
    });

    const manual = await manualProvider.fetchCaptions('PcergOJuC1M');
    expect(manual).not.toBeNull();
    expect(manual?.source).toBe('youtube-manual');
    expect(manual?.captionSource).toBe('manual-zh');
    expect(manual?.hasEnglishTrack).toBe(true);
    expect(manual?.srtText).toContain('你好');

    const autoProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({
            ok: true,
            videoId: 'PcergOJuC1M',
            captionSource: 'auto-zh',
            hasEnglishTrack: false,
            srt: '1\n00:00:01,000 --> 00:00:03,000\n大家好\n'
          })
        }) as unknown as Response) as typeof fetch
    });

    const auto = await autoProvider.fetchCaptions('PcergOJuC1M');
    expect(auto?.source).toBe('youtube-auto');
    expect(auto?.captionSource).toBe('auto-zh');
    expect(auto?.hasEnglishTrack).toBe(false);
  });

  test('degrades silently to null on none, 404, static HTML preview, aborted signal, or network error', async () => {
    // 1. captionSource: 'none'
    const noneProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          headers: { get: () => 'application/json' },
          json: async () => ({ ok: true, captionSource: 'none', srt: null })
        }) as unknown as Response) as typeof fetch
    });
    expect(await noneProvider.fetchCaptions('PcergOJuC1M')).toBeNull();

    // 2. 404 local dev/serverless absent
    const notFoundProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () =>
        ({
          ok: false,
          status: 404,
          headers: { get: () => 'text/plain' }
        }) as unknown as Response) as typeof fetch
    });
    expect(await notFoundProvider.fetchCaptions('PcergOJuC1M')).toBeNull();

    // 3. Static Vite preview returning 200 text/html SPA fallback
    const htmlProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          headers: { get: () => 'text/html; charset=utf-8' },
          json: async () => {
            throw new Error('Unexpected token <');
          }
        }) as unknown as Response) as typeof fetch
    });
    expect(await htmlProvider.fetchCaptions('PcergOJuC1M')).toBeNull();

    // 4. Pre-aborted AbortSignal & invalid ID skip fetch completely
    let called = false;
    const guardProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () => {
        called = true;
        throw new Error('should not be called');
      }) as typeof fetch
    });
    const ac = new AbortController();
    ac.abort();
    expect(await guardProvider.fetchCaptions('PcergOJuC1M', ac.signal)).toBeNull();
    expect(await guardProvider.fetchCaptions('bad-id')).toBeNull();
    expect(called).toBe(false);

    // 5. Network failure
    const offlineProvider = createVercelCaptionFetchProvider({
      fetchImpl: (async () => {
        throw new Error('Network offline');
      }) as typeof fetch
    });
    expect(await offlineProvider.fetchCaptions('PcergOJuC1M')).toBeNull();
  });
});
