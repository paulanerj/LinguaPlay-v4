/**
 * Phase 62 (v1.2.0) — Podcast RSS Subscriber & Music-to-Lyrics (.lrc) Studio Unit Tests
 * Covers:
 *  1. api/rss-proxy.ts (SSRF/network protections, 405/no-store, RSS 2.0/Atom/<podcast:transcript>, XXE strip)
 *  2. js/engine/audioMetadataParser.ts (ID3v2.3 UTF-16 & ID3v2.4 UTF-8 TIT2/TPE1/TALB/USLT/SYLT + malformed safety)
 *  3. js/engine/lyricAlignerEngine.ts (section header strip, stamp, undo, ±250ms nudge, auto-estimate, LRC/SRT round-trip)
 *  4. api/lyrics-lookup.ts (Mandarin + synced + duration ranking, query sanitization, 400/405/502 + no-store)
 *  5. js/engine/podcastRssEngine.ts & podcastLibraryStore.ts (3-tier transcript waterfall & persistence fallback)
 */

import rssHandler, {
  fetchAndParsePodcastFeed,
  parseItunesDuration,
  parsePodcastFeedXml
} from '../api/rss-proxy.ts';
import lyricsHandler, {
  lookupLyricsOnLrclib,
  rankLyricsCandidates,
  sanitizeLyricsQueryParam,
  type LyricsCandidate
} from '../api/lyrics-lookup.ts';
import type { VercelLikeRequest, VercelLikeResponse } from '../api/youtube-inspect.ts';
import { parseMp3Id3Metadata } from '../js/engine/audioMetadataParser.ts';
import { parseLrcToCues } from '../js/engine/lrcParser.ts';
import {
  adjustLineTimestamp,
  analyzeLyricsStudyFit,
  autoEstimateTimestamps,
  createLyricAlignerSession,
  exportLrc,
  exportSrt,
  parsePlainLyricsLines,
  stampLine,
  undoLastStamp
} from '../js/engine/lyricAlignerEngine.ts';
import {
  buildDraftSrtFromShowNotes,
  classifyEpisodeTranscriptTier,
  convertTranscriptPayloadToSrt,
  detectMandarinShowNotes,
  resolveEpisodeTranscript,
  type PodcastEpisode
} from '../js/engine/podcastRssEngine.ts';
import { PodcastLibraryStore } from '../js/engine/podcastLibraryStore.ts';

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res: VercelLikeResponse = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
    }
  };
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body as Record<string, unknown>,
    getHeader: (name: string) => headers[name.toLowerCase()]
  };
}

function encodeSyncsafe32(val: number): [number, number, number, number] {
  return [
    (val >> 21) & 0x7f,
    (val >> 14) & 0x7f,
    (val >> 7) & 0x7f,
    val & 0x7f
  ];
}

function encodeBigEndian32(val: number): [number, number, number, number] {
  return [
    (val >>> 24) & 0xff,
    (val >>> 16) & 0xff,
    (val >>> 8) & 0xff,
    val & 0xff
  ];
}

function encodeUtf16LeWithBom(str: string): Uint8Array {
  const out = new Uint8Array(2 + str.length * 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    out[2 + i * 2] = code & 0xff;
    out[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  return out;
}

function buildSyntheticId3Tag(
  version: 3 | 4,
  frames: Array<{ id: string; payload: Uint8Array }>
): Uint8Array {
  const frameChunks: Uint8Array[] = frames.map(({ id, payload }) => {
    const header = new Uint8Array(10);
    for (let i = 0; i < 4; i++) header[i] = id.charCodeAt(i);
    const sizeBytes = version === 4 ? encodeSyncsafe32(payload.length) : encodeBigEndian32(payload.length);
    header[4] = sizeBytes[0];
    header[5] = sizeBytes[1];
    header[6] = sizeBytes[2];
    header[7] = sizeBytes[3];
    const combined = new Uint8Array(10 + payload.length);
    combined.set(header, 0);
    combined.set(payload, 10);
    return combined;
  });

  const bodyLen = frameChunks.reduce((acc, c) => acc + c.length, 0);
  const tag = new Uint8Array(10 + bodyLen);
  tag[0] = 0x49; // I
  tag[1] = 0x44; // D
  tag[2] = 0x33; // 3
  tag[3] = version;
  tag[4] = 0;
  tag[5] = 0;
  const tagSizeBytes = encodeSyncsafe32(bodyLen);
  tag[6] = tagSizeBytes[0];
  tag[7] = tagSizeBytes[1];
  tag[8] = tagSizeBytes[2];
  tag[9] = tagSizeBytes[3];

  let offset = 10;
  for (const chunk of frameChunks) {
    tag.set(chunk, offset);
    offset += chunk.length;
  }
  return tag;
}

describe('Phase 62 — api/rss-proxy.ts security & RSS/Atom parser', () => {
  test('blocks non-HTTPS, localhost, RFC1918, cloud metadata, private DNS, and loopback redirects', async () => {
    const blockedUrls = [
      'http://example.com/feed.xml',
      'https://localhost/feed.xml',
      'https://127.0.0.1/feed.xml',
      'https://10.0.0.5/feed.xml',
      'https://192.168.1.1/feed.xml',
      'https://169.254.169.254/latest/meta-data/'
    ];

    for (const badUrl of blockedUrls) {
      const res = await fetchAndParsePodcastFeed(badUrl, {
        lookupIp: async () => ['93.184.216.34']
      });
      expect(res.ok).toBe(false);
      if ('statusCode' in res) expect(res.statusCode).toBe(400);
    }

    // DNS resolving to private IP must be rejected
    const privateDns = await fetchAndParsePodcastFeed('https://podcasts.example.org/rss.xml', {
      lookupIp: async () => ['10.20.30.40']
    });
    expect(privateDns.ok).toBe(false);
    if ('statusCode' in privateDns) expect(privateDns.statusCode).toBe(400);

    // Redirect to loopback must be blocked
    const redirectFetch = (async () =>
      ({
        status: 302,
        ok: false,
        headers: new Headers({ location: 'http://127.0.0.1/internal' })
      }) as unknown as Response) as typeof fetch;

    const redirectRes = await fetchAndParsePodcastFeed('https://podcasts.example.org/rss.xml', {
      fetchImpl: redirectFetch,
      lookupIp: async () => ['93.184.216.34']
    });
    expect(redirectRes.ok).toBe(false);
    if ('statusCode' in redirectRes) expect(redirectRes.statusCode).toBe(400);
  });

  test('rejects non-GET methods with 405 and Cache-Control: no-store', async () => {
    const mock = createMockRes();
    const req: VercelLikeRequest = { method: 'POST', query: { url: 'https://example.org/feed.xml' } };
    await rssHandler(req, mock.res);
    expect(mock.getStatus()).toBe(405);
    expect(mock.getHeader('cache-control')).toBe('no-store');
    expect(mock.getHeader('allow')).toBe('GET');
  });

  test('parses RSS 2.0 with <podcast:transcript>, iTunes duration, and strips DOCTYPE/scripts', () => {
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
      <!DOCTYPE rss [<!ENTITY xxe "blocked">]>
      <rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0">
        <channel>
          <title>慢速中文播客</title>
          <itunes:author>小美</itunes:author>
          <description><![CDATA[<p>每天听十分钟中文。<script>alert(1)</script></p>]]></description>
          <itunes:image href="https://cdn.example.org/cover.jpg" />
          <item>
            <guid>ep-001</guid>
            <title>第一集：在北京喝咖啡</title>
            <pubDate>Mon, 10 Nov 2025 08:00:00 GMT</pubDate>
            <itunes:duration>12:30</itunes:duration>
            <enclosure url="https://cdn.example.org/ep1.mp3" type="audio/mpeg" length="12345" />
            <podcast:transcript url="https://cdn.example.org/ep1.vtt" type="text/vtt" />
            <description><![CDATA[今天我们聊聊在北京咖啡馆点单的常用句子。]]></description>
          </item>
        </channel>
      </rss>`;

    const parsed = parsePodcastFeedXml(xml, 'https://example.org/rss.xml');
    expect(parsed.title).toBe('慢速中文播客');
    expect(parsed.author).toBe('小美');
    expect(parsed.description).not.toContain('alert(1)');
    expect(parsed.artworkUrl).toBe('https://cdn.example.org/cover.jpg');
    expect(parsed.episodes).toHaveLength(1);
    expect(parsed.episodes[0].durationSec).toBe(750);
    expect(parsed.episodes[0].audioUrl).toBe('https://cdn.example.org/ep1.mp3');
    expect(parsed.episodes[0].transcriptUrl).toBe('https://cdn.example.org/ep1.vtt');
    expect(parseItunesDuration('01:02:03')).toBe(3723);
  });

  test('parses Atom podcast feeds with link rel="enclosure"', () => {
    const atom = `<?xml version="1.0" encoding="utf-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>中文故事电台</title>
        <author><name>阿明</name></author>
        <entry>
          <id>atom-1</id>
          <title>雨夜书店</title>
          <link rel="enclosure" type="audio/mpeg" href="https://cdn.example.org/story1.mp3" />
          <summary>下雨的晚上，小王走进了一家旧书店。</summary>
        </entry>
      </feed>`;

    const parsed = parsePodcastFeedXml(atom, 'https://example.org/atom.xml');
    expect(parsed.title).toBe('中文故事电台');
    expect(parsed.episodes).toHaveLength(1);
    expect(parsed.episodes[0].audioUrl).toBe('https://cdn.example.org/story1.mp3');
  });
});

describe('Phase 62 — audioMetadataParser.ts pure DataView ID3v2 reader', () => {
  test('parses ID3v2.3 UTF-16LE with BOM (TIT2, TPE1, TALB, USLT)', () => {
    const utf16TextFrame = (str: string) => {
      const encoded = encodeUtf16LeWithBom(str);
      const out = new Uint8Array(1 + encoded.length);
      out[0] = 1; // UTF-16 with BOM
      out.set(encoded, 1);
      return out;
    };

    const lyricsEncoded = encodeUtf16LeWithBom('对这个世界如果你有太多的抱怨\n跌倒了就不敢继续往前走');
    const usltPayload = new Uint8Array(1 + 3 + 2 + lyricsEncoded.length);
    usltPayload[0] = 1; // UTF-16
    usltPayload[1] = 0x7a; // z
    usltPayload[2] = 0x68; // h
    usltPayload[3] = 0x6f; // o
    usltPayload[4] = 0x00; // empty descriptor UTF-16 null terminator
    usltPayload[5] = 0x00;
    usltPayload.set(lyricsEncoded, 6);

    const mp3 = buildSyntheticId3Tag(3, [
      { id: 'TIT2', payload: utf16TextFrame('稻香') },
      { id: 'TPE1', payload: utf16TextFrame('周杰伦') },
      { id: 'TALB', payload: utf16TextFrame('魔杰座') },
      { id: 'USLT', payload: usltPayload }
    ]);

    const meta = parseMp3Id3Metadata(mp3);
    expect(meta.hasId3Tag).toBe(true);
    expect(meta.id3Version).toBe('2.3.0');
    expect(meta.title).toBe('稻香');
    expect(meta.artist).toBe('周杰伦');
    expect(meta.album).toBe('魔杰座');
    expect(meta.unsyncedLyrics).toContain('对这个世界如果你有太多的抱怨');
  });

  test('parses ID3v2.4 UTF-8 (TIT2, TPE1, SYLT synced lyrics to .lrc)', () => {
    const utf8Encoder = new TextEncoder();
    const utf8Frame = (str: string) => {
      const b = utf8Encoder.encode(str);
      const out = new Uint8Array(1 + b.length);
      out[0] = 3; // UTF-8
      out.set(b, 1);
      return out;
    };

    // Build SYLT frame with 2 lines at 12500ms and 18200ms
    const l1 = utf8Encoder.encode('月亮代表我的心');
    const l2 = utf8Encoder.encode('你问我爱你有多深');
    const sylt = new Uint8Array(7 + l1.length + 1 + 4 + l2.length + 1 + 4);
    sylt[0] = 3; // UTF-8
    sylt[1] = 0x7a;
    sylt[2] = 0x68;
    sylt[3] = 0x6f;
    sylt[4] = 2; // ms timestamp format
    sylt[5] = 1; // lyrics
    sylt[6] = 0; // empty descriptor null terminator
    let p = 7;
    sylt.set(l1, p);
    p += l1.length;
    sylt[p++] = 0;
    const t1 = encodeBigEndian32(12500);
    sylt.set(t1, p);
    p += 4;
    sylt.set(l2, p);
    p += l2.length;
    sylt[p++] = 0;
    const t2 = encodeBigEndian32(18200);
    sylt.set(t2, p);

    const mp3 = buildSyntheticId3Tag(4, [
      { id: 'TIT2', payload: utf8Frame('月亮代表我的心') },
      { id: 'TPE1', payload: utf8Frame('邓丽君') },
      { id: 'SYLT', payload: sylt }
    ]);

    const meta = parseMp3Id3Metadata(mp3);
    expect(meta.hasId3Tag).toBe(true);
    expect(meta.id3Version).toBe('2.4.0');
    expect(meta.title).toBe('月亮代表我的心');
    expect(meta.artist).toBe('邓丽君');
    expect(meta.syncedLyricsLrc).toContain('[00:12.50]月亮代表我的心');
    expect(meta.syncedLyricsLrc).toContain('[00:18.20]你问我爱你有多深');
  });

  test('safely handles malformed, truncated, or non-ID3 buffers without throwing', () => {
    expect(parseMp3Id3Metadata(new Uint8Array([]))).toEqual({ hasId3Tag: false });
    expect(parseMp3Id3Metadata(new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toEqual({ hasId3Tag: false });
    // Corrupt ID3 header claiming huge size
    const truncated = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x54, 0x49]);
    const res = parseMp3Id3Metadata(truncated);
    expect(res.hasId3Tag).toBe(true);
    expect(res.title).toBeUndefined();
  });
});

describe('Phase 62 — lyricAlignerEngine.ts Tap-to-Sync & LRC/SRT round-trip', () => {
  test('strips section headers, stamps/undoes/nudges lines, and round-trips through lrcParser', () => {
    const raw = `
      [Intro]
      [Verse 1]
      对这个世界如果你有太多的抱怨
      [副歌]
      跌倒了就不敢继续往前走
      Chorus:
      为什么人要这么的脆弱堕落
    `;
    const lines = parsePlainLyricsLines(raw);
    expect(lines).toEqual([
      '对这个世界如果你有太多的抱怨',
      '跌倒了就不敢继续往前走',
      '为什么人要这么的脆弱堕落'
    ]);

    let session = createLyricAlignerSession(raw, { title: '稻香', artist: '周杰伦' });
    session = stampLine(session, 12.4);
    session = stampLine(session, 16.8);
    expect(session.activeIndex).toBe(2);

    // Undo second stamp & re-stamp cleanly
    session = undoLastStamp(session);
    expect(session.activeIndex).toBe(1);
    expect(session.lines[1].timestampSec).toBeNull();

    session = stampLine(session, 17.0);
    session = stampLine(session, 21.5);
    session = adjustLineTimestamp(session, 1, -250);
    expect(session.lines[1].timestampSec).toBe(16.75);

    const lrc = exportLrc(session);
    expect(lrc).toContain('[ti:稻香]');
    expect(lrc).toContain('[ar:周杰伦]');
    expect(lrc).toContain('[00:12.40]对这个世界如果你有太多的抱怨');
    expect(lrc).toContain('[00:16.75]跌倒了就不敢继续往前走');

    // Deterministic round-trip through Phase 50 lrcParser
    const parsedBack = parseLrcToCues(lrc);
    expect(parsedBack.cues).toHaveLength(3);
    expect(parsedBack.cues[0].start).toBe(12.4);
    expect(parsedBack.cues[1].start).toBe(16.75);
    expect(parsedBack.metadata.title).toBe('稻香');

    const { srt, lineCount } = exportSrt(session);
    expect(lineCount).toBe(3);
    expect(srt).toContain('00:00:12,400 --> 00:00:16,750');
  });

  test('autoEstimateTimestamps distributes timestamps monotonically and analyzes Study Fit', () => {
    const session = createLyricAlignerSession(
      '你问我爱你有多深\n我爱你有几分\n我的情也真\n我的爱也真\n月亮代表我的心',
      { title: '月亮代表我的心' }
    );
    const estimated = autoEstimateTimestamps(session, 180);
    expect(estimated.lines.every((l) => l.timestampSec !== null)).toBe(true);
    for (let i = 1; i < estimated.lines.length; i++) {
      expect(estimated.lines[i].timestampSec!).toBeGreaterThan(estimated.lines[i - 1].timestampSec!);
    }

    const fit = analyzeLyricsStudyFit(estimated, {
      durationSec: 180,
      deps: {
        segment: (text) => Array.from(text),
        getWordStatus: (tok) => (tok === '月' || tok === '亮' ? 0 : 3),
        hasUserProgress: () => true,
        getEntryHsk: () => 2,
        isNonLexical: () => false
      }
    });
    expect(fit).not.toBeNull();
    expect(fit!.hanziPurityPercent).toBe(100);
    expect(fit!.knownPercent).toBeGreaterThan(75);
  });
});

describe('Phase 62 — api/lyrics-lookup.ts LRCLIB proxy & ranking', () => {
  test('sanitizes query params and prioritizes Mandarin synced .lrc + closest duration', () => {
    expect(sanitizeLyricsQueryParam('  周杰伦\u0000<script>\t稻香  ')).toBe('周杰伦 script 稻香');

    const candidates: LyricsCandidate[] = [
      {
        id: 1,
        trackName: 'Rice Field (English Cover)',
        artistName: 'Cover Artist',
        albumName: '',
        durationSec: 223,
        syncedLyrics: '[00:10.00]If you have too many complaints',
        plainLyrics: null,
        hasSynced: true,
        hanziCount: 0,
        isMandarin: false
      },
      {
        id: 2,
        trackName: '稻香',
        artistName: '周杰伦',
        albumName: '魔杰座',
        durationSec: 223,
        syncedLyrics: null,
        plainLyrics: '对这个世界如果你有太多的抱怨\n跌倒了就不敢继续往前走',
        hasSynced: false,
        hanziCount: 25,
        isMandarin: true
      },
      {
        id: 3,
        trackName: '稻香 (Live)',
        artistName: '周杰伦',
        albumName: 'Live',
        durationSec: 290,
        syncedLyrics: '[00:12.00]对这个世界如果你有太多的抱怨',
        plainLyrics: null,
        hasSynced: true,
        hanziCount: 14,
        isMandarin: true
      },
      {
        id: 4,
        trackName: '稻香',
        artistName: '周杰伦',
        albumName: '魔杰座',
        durationSec: 223,
        syncedLyrics: '[00:12.40]对这个世界如果你有太多的抱怨\n[00:16.20]跌倒了就不敢继续往前走',
        plainLyrics: null,
        hasSynced: true,
        hanziCount: 25,
        isMandarin: true
      }
    ];

    const ranked = rankLyricsCandidates(candidates, 223);
    expect(ranked[0].id).toBe(4); // Mandarin + Synced + exact duration
    expect(ranked[1].id).toBe(3); // Mandarin + Synced + farther duration
    expect(ranked[2].id).toBe(2); // Mandarin + Plain
    expect(ranked[3].id).toBe(1); // Non-Mandarin
  });

  test('returns 400 on missing query, 405 on POST, and 502 on upstream error with no-store', async () => {
    const postMock = createMockRes();
    await lyricsHandler({ method: 'POST', query: { q: '稻香' } }, postMock.res);
    expect(postMock.getStatus()).toBe(405);
    expect(postMock.getHeader('cache-control')).toBe('no-store');

    const emptyMock = createMockRes();
    await lyricsHandler({ method: 'GET', query: {} }, emptyMock.res);
    expect(emptyMock.getStatus()).toBe(400);
    expect(emptyMock.getHeader('cache-control')).toBe('no-store');

    const failLookup = await lookupLyricsOnLrclib(
      { track: '稻香' },
      {
        fetchImpl: (async () => ({ ok: false, status: 503 }) as unknown as Response) as typeof fetch
      }
    );
    expect(failLookup.ok).toBe(false);
    if ('statusCode' in failLookup) expect(failLookup.statusCode).toBe(502);
  });
});

describe('Phase 62 — podcastRssEngine 3-tier waterfall & podcastLibraryStore persistence', () => {
  test('resolves Tier 1 <podcast:transcript> VTT -> Tier 2 Mandarin show notes -> Tier 3 audio-only', async () => {
    const epTier1: PodcastEpisode = {
      guid: 'test-tier1-ep',
      title: '第一集',
      audioUrl: 'https://cdn.example.org/1.mp3',
      durationSec: 120,
      description: 'Short note',
      transcriptUrl: 'https://cdn.example.org/1.vtt',
      transcriptType: 'text/vtt'
    };

    expect(classifyEpisodeTranscriptTier(epTier1)).toBe('transcript');

    const vttPayload = `WEBVTT\n\n00:01.000 --> 00:04.500\n大家好，欢迎收听慢速中文。\n\n00:05.000 --> 00:09.000\n今天我们一起练习点咖啡。`;
    const tier1Res = await resolveEpisodeTranscript(epTier1, {
      skipCache: true,
      fetchImpl: (async () =>
        ({
          ok: true,
          json: async () => ({ ok: true, contentType: 'text/vtt', content: vttPayload })
        }) as unknown as Response) as typeof fetch
    });
    expect(tier1Res.tier).toBe('transcript');
    expect(tier1Res.lineCount).toBe(2);
    expect(tier1Res.srt).toContain('00:00:01,000 --> 00:00:04,500');

    // Tier 2: Mandarin Show Notes
    const epTier2: PodcastEpisode = {
      guid: 'test-tier2-ep',
      title: '第二集',
      audioUrl: 'https://cdn.example.org/2.mp3',
      durationSec: 180,
      description:
        '大家好，欢迎来到今天的中文播客。今天我们聊聊在北京坐地铁的日常体验，还会学三个很实用的词。Follow us https://example.org'
    };
    expect(detectMandarinShowNotes(epTier2.description)).toBe(true);
    expect(classifyEpisodeTranscriptTier(epTier2)).toBe('show_notes');
    const tier2Res = await resolveEpisodeTranscript(epTier2, { skipCache: true });
    expect(tier2Res.tier).toBe('show_notes');
    expect(tier2Res.lineCount).toBeGreaterThanOrEqual(2);
    expect(buildDraftSrtFromShowNotes(epTier2.description, 180).srt).toContain('-->');

    // Tier 3: Audio Only
    const epTier3: PodcastEpisode = {
      guid: 'test-tier3-ep',
      title: 'Episode 3',
      audioUrl: 'https://cdn.example.org/3.mp3',
      durationSec: 90,
      description: 'Weekly Q&A in English and Chinese.'
    };
    expect(classifyEpisodeTranscriptTier(epTier3)).toBe('audio_only');
    const tier3Res = await resolveEpisodeTranscript(epTier3, { skipCache: true });
    expect(tier3Res.tier).toBe('audio_only');
    expect(tier3Res.srt).toBe('');

    // Podcasting 2.0 JSON transcript support
    const jsonConv = convertTranscriptPayloadToSrt(
      JSON.stringify({ segments: [{ startTime: 2.5, endTime: 6.0, body: '欢迎来到中文课堂。' }] }),
      'application/json'
    );
    expect(jsonConv.lineCount).toBe(1);
    expect(jsonConv.srt).toContain('00:00:02,500 --> 00:00:06,000');
  });

  test('PodcastLibraryStore persists subscriptions, bookmarks, played flags, and transcripts without IndexedDB', async () => {
    const store = new PodcastLibraryStore();
    await store.init();
    await store.upsertFeed({
      feedUrl: 'https://feeds.example.org/slow-chinese.xml',
      title: 'Slow Chinese',
      author: 'Mei',
      description: 'Slow Mandarin',
      language: 'zh',
      episodes: [
        {
          guid: 'ep-1',
          title: 'Episode 1',
          audioUrl: 'https://cdn.example.org/ep1.mp3',
          description: '大家好'
        }
      ]
    });

    expect(store.isSubscribed('https://feeds.example.org/slow-chinese.xml')).toBe(true);
    const bookmarked = await store.toggleBookmark('https://feeds.example.org/slow-chinese.xml', 'ep-1');
    expect(bookmarked).toBe(true);
    await store.markPlayed('https://feeds.example.org/slow-chinese.xml', 'ep-1');
    await store.saveEpisodeTranscript(
      'https://feeds.example.org/slow-chinese.xml',
      'ep-1',
      '1\n00:00:00,000 --> 00:00:03,000\n大家好'
    );

    const saved = store.getFeed('https://feeds.example.org/slow-chinese.xml');
    expect(saved?.bookmarkedGuids).toContain('ep-1');
    expect(saved?.playedGuids).toContain('ep-1');
    expect(store.getEpisodeTranscript('https://feeds.example.org/slow-chinese.xml', 'ep-1')).toContain('大家好');

    await store.removeFeed('https://feeds.example.org/slow-chinese.xml');
    expect(store.isSubscribed('https://feeds.example.org/slow-chinese.xml')).toBe(false);
  });
});
