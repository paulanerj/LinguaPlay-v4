/**
 * PURPOSE: Phase 64 — Unit & Security Contract Tests for LinguaPlay Companion Extension & PWA Bridge.
 * COVERS:
 *   1. StreamingSiteAdapter hostname matching across all 20 Tier 1 named streaming platforms + spoof rejection + Tier 2 universal HTML5 <video> fallback
 *   2. Cue text cleaning, greedy longest-match Mandarin tokenization, tone detection & HSK tagging
 *   3. Sync queue Base64URL handoff round-trip (`buildSyncHandoffUrl` -> `parseExtensionImportHash`)
 *   4. PWA `extensionBridge.ts` XSS/HTML sanitization, `firestore.rules` field clamping, malformed-hash rejection & `mediaCardStore` deduplication
 */

import { TIER1_PLATFORM_CONFIGS } from '../extensions/linguaplay-companion/src/adapters/platformConfigs.ts';
import {
  cleanObservedCueText,
  matchesHostPattern,
  resolveStreamingAdapter
} from '../extensions/linguaplay-companion/src/adapters/registry.ts';
import {
  detectPrimaryTone,
  FALLBACK_COMPACT_LEXICON,
  tokenizeCue
} from '../extensions/linguaplay-companion/src/lexicon.ts';
import {
  buildSyncHandoffUrl,
  encodeBase64UrlUtf8,
  type CapturedCompanionCard
} from '../extensions/linguaplay-companion/src/syncQueue.ts';
import {
  EXTENSION_CARD_LIMITS,
  importExtensionCardsFromHash,
  parseExtensionImportHash,
  stripUnsafeMarkup,
  type MediaCardStoreLike
} from '../js/engine/extensionBridge.ts';
import type { MediaFlashcard } from '../js/engine/mediaCardStore.ts';

function createMemoryCardStore(): MediaCardStoreLike & { cards: Map<string, MediaFlashcard> } {
  const cards = new Map<string, MediaFlashcard>();
  return {
    cards,
    getCard(token: string) {
      return cards.get(token);
    },
    upsertCard(input) {
      const card: MediaFlashcard = {
        ...input,
        createdAt: Date.now(),
        fsrs: {
          state: 'new',
          stability: 0,
          difficulty: 0,
          reps: 0,
          lapses: 0,
          lastReviewAt: null,
          dueAt: Date.now()
        }
      };
      cards.set(card.token, card);
      return card;
    }
  };
}

describe('Phase 64 — Multi-Platform Streaming Adapter Registry (20 Tier 1 + Tier 2 Fallback)', () => {
  test('registers exactly 20 dedicated Tier 1 streaming platforms', () => {
    expect(TIER1_PLATFORM_CONFIGS.length).toBe(20);
  });

  const platformSamples: Array<[host: string, path: string, expectedId: string]> = [
    ['www.netflix.com', '/watch/81234567', 'netflix'],
    ['www.disneyplus.com', '/video/abc', 'disneyplus'],
    ['www.viki.com', '/videos/12345v', 'viki'],
    ['www.iq.com', '/play/12345', 'iqiyi'],
    ['www.iqiyi.com', '/v_19rr.html', 'iqiyi'],
    ['www.bilibili.com', '/video/BV1xx411c7mD', 'bilibili'],
    ['www.bilibili.tv', '/en/play/12345', 'bilibili-tv'],
    ['www.youtube.com', '/watch?v=dQw4w9WgXcQ', 'youtube'],
    ['wetv.vip', '/en/play/12345', 'wetv'],
    ['v.qq.com', '/x/cover/abc.html', 'wetv'],
    ['v.youku.com', '/v_show/id_123.html', 'youku'],
    ['www.primevideo.com', '/detail/0ABC', 'primevideo'],
    ['www.amazon.com', '/gp/video/detail/0ABC', 'primevideo'],
    ['tv.apple.com', '/us/episode/demo', 'appletv'],
    ['w.mgtv.com', '/b/12345/67890.html', 'mangotv'],
    ['www.crunchyroll.com', '/watch/G12345', 'crunchyroll'],
    ['www.viu.com', '/ott/sg/en/vod/123', 'viu'],
    ['app.plex.tv', '/desktop/', 'plex'],
    ['jellyfin.myhome.local', '/web/index.html', 'jellyfin'],
    ['www.ted.com', '/talks/demo', 'ted'],
    ['www.coursera.org', '/learn/mandarin/lecture/abc', 'coursera'],
    ['player.vimeo.com', '/video/123456', 'vimeo'],
    ['www.dramaboxapp.com', '/video/123', 'dramabox']
  ];

  test.each(platformSamples)(
    'matches %s%s to Tier 1 adapter "%s"',
    (host, path, expectedId) => {
      const adapter = resolveStreamingAdapter(host, path, false);
      expect(adapter).not.toBeNull();
      expect(adapter!.id).toBe(expectedId);
      expect(adapter!.tier).toBe(1);
    }
  );

  test('rejects spoofed hostnames and non-video Amazon paths', () => {
    expect(matchesHostPattern('evilnetflix.com', '/', '*.netflix.com')).toBe(false);
    expect(resolveStreamingAdapter('evilnetflix.com', '/watch', false)).toBeNull();
    expect(resolveStreamingAdapter('www.amazon.com', '/dp/B0012345', false)).toBeNull();
  });

  test('activates Tier 2 universal HTML5 <video> fallback when a non-listed page has a video element', () => {
    expect(resolveStreamingAdapter('opencourse.example.edu', '/lesson1', false)).toBeNull();
    const fallback = resolveStreamingAdapter('opencourse.example.edu', '/lesson1', true);
    expect(fallback).not.toBeNull();
    expect(fallback!.id).toBe('universal-html5');
    expect(fallback!.tier).toBe(2);
  });
});

describe('Phase 64 — Shadow-DOM Cue Cleaning & Mandarin Tokenization', () => {
  test('strips WebVTT formatting tags cleanly without mangling Mandarin', () => {
    const cleaned = cleanObservedCueText('<c.colorE5E5E5>今天我们一起看电影！</c>\r\n  <i>很好</i>  ');
    expect(cleaned).toBe('今天我们一起看电影！\n很好');
  });

  test('segments Mandarin cues with greedy longest-match, tone classification, and HSK badges', () => {
    const segments = tokenizeCue('今天朋友决定一起旅行！', FALLBACK_COMPACT_LEXICON);
    const hanziWords = segments.filter((s) => s.isHanzi).map((s) => s.text);
    expect(hanziWords).toEqual(['今天', '朋友', '决定', '一起', '旅行']);

    const jintian = segments.find((s) => s.text === '今天')!;
    expect(jintian.pinyin).toBe('jīn tiān');
    expect(jintian.tone).toBe(1);
    expect(jintian.hsk).toBe(1);

    const jueding = segments.find((s) => s.text === '决定')!;
    expect(jueding.tone).toBe(2);
    expect(jueding.hsk).toBe(3);

    const punct = segments[segments.length - 1];
    expect(punct.isHanzi).toBe(false);
    expect(punct.text).toBe('！');
  });

  test('detects tones 1 through 5 accurately from tone-marked pinyin', () => {
    expect(detectPrimaryTone('mā')).toBe(1);
    expect(detectPrimaryTone('má')).toBe(2);
    expect(detectPrimaryTone('mǎ')).toBe(3);
    expect(detectPrimaryTone('mà')).toBe(4);
    expect(detectPrimaryTone('ma')).toBe(5);
  });
});

describe('Phase 64 — PWA Extension Bridge (#lp-import=) Sanitization, Clamping & Deduplication', () => {
  const sampleCards: CapturedCompanionCard[] = [
    {
      token: '决定',
      pinyin: 'jué dìng',
      meaning: 'to decide; decision',
      sentence: '我们决定明天去旅行。',
      platformName: 'Netflix',
      pageTitle: 'Three-Body · Episode 1',
      timestampSec: 142,
      capturedAt: 1700000000000
    },
    {
      token: '旅行',
      pinyin: 'lǚ xíng',
      meaning: 'to travel; journey',
      sentence: '我喜欢和朋友一起旅行。',
      platformName: 'Netflix',
      pageTitle: 'Three-Body · Episode 1',
      timestampSec: 155,
      capturedAt: 1700000001000
    }
  ];

  test('round-trips UTF-8 Mandarin cards from buildSyncHandoffUrl into parseExtensionImportHash', () => {
    const url = buildSyncHandoffUrl('https://linguaplay.vercel.app', sampleCards);
    const hash = url.slice(url.indexOf('#'));
    const parsed = parseExtensionImportHash(hash);

    expect(parsed.ok).toBe(true);
    if (!('cards' in parsed)) throw new Error('Expected parsed cards');
    expect(parsed.cards.length).toBe(2);
    expect(parsed.cards[0].token).toBe('决定');
    expect(parsed.cards[0].lessonTitle).toBe('Netflix · Three-Body · Episode 1');
    expect(parsed.cards[0].clipStart).toBe(142);
    expect(parsed.platforms).toEqual(['Netflix']);
  });

  test('strips XSS/HTML/script markup and clamps all fields to firestore.rules limits', () => {
    expect(stripUnsafeMarkup('<script>alert(1)</script><b>决定</b> javascript:void(0)', 64)).toBe(
      '决定 void(0)'
    );

    const maliciousPayload = JSON.stringify({
      v: 1,
      cards: [
        {
          token: '<img src=x onerror=alert(1)>习惯',
          pinyin: '<b>xí guàn</b> ' + 'a'.repeat(300),
          meaning: '<script>evil()</script>habit; ' + 'm'.repeat(800),
          sentence: '<div>这是一个好习惯。</div>' + '句'.repeat(700),
          platformName: '<b>Bilibili</b>',
          pageTitle: 'Test ' + 'T'.repeat(200),
          timestampSec: 999_999
        },
        {
          token: '<script>alert(1)</script>',
          pinyin: 'evil',
          meaning: 'no hanzi here'
        }
      ]
    });

    const hash = `#lp-import=${encodeBase64UrlUtf8(maliciousPayload)}`;
    const parsed = parseExtensionImportHash(hash);
    expect(parsed.ok).toBe(true);
    if (!('cards' in parsed)) throw new Error('Expected valid sanitized card');

    expect(parsed.cards.length).toBe(1);
    expect(parsed.rejectedCount).toBe(1);

    const card = parsed.cards[0];
    expect(card.token).toBe('习惯');
    expect(card.token).not.toMatch(/[<>]/);
    expect(card.pinyin.length).toBeLessThanOrEqual(EXTENSION_CARD_LIMITS.pinyinMax);
    expect(card.meaning).not.toContain('evil()');
    expect(card.meaning.length).toBeLessThanOrEqual(EXTENSION_CARD_LIMITS.meaningMax);
    expect(card.sentence.length).toBeLessThanOrEqual(EXTENSION_CARD_LIMITS.sentenceMax);
    expect(card.lessonTitle.length).toBeLessThanOrEqual(EXTENSION_CARD_LIMITS.lessonTitleMax);
    expect(card.clipStart).toBe(EXTENSION_CARD_LIMITS.clipMaxSec);
  });

  test('rejects malformed, non-JSON, empty, or oversized hashes cleanly', () => {
    expect(parseExtensionImportHash('#other-hash=123').ok).toBe(false);
    expect(parseExtensionImportHash('#lp-import=!!!not-base64!!!').ok).toBe(false);
    expect(parseExtensionImportHash(`#lp-import=${encodeBase64UrlUtf8('not json')}`).ok).toBe(false);
    expect(parseExtensionImportHash(`#lp-import=${encodeBase64UrlUtf8('{"cards":[]}')}`).ok).toBe(false);
    expect(parseExtensionImportHash(`#lp-import=${'A'.repeat(70_000)}`).ok).toBe(false);
  });

  test('deduplicates against mediaCardStore without overwriting existing cards', () => {
    const store = createMemoryCardStore();
    const url = buildSyncHandoffUrl('http://localhost:3000', sampleCards);
    const hash = url.slice(url.indexOf('#'));

    const first = importExtensionCardsFromHash(hash, store);
    expect(first.ok).toBe(true);
    expect(first.importedCount).toBe(2);
    expect(first.skippedDuplicateCount).toBe(0);
    expect(store.cards.size).toBe(2);

    // Second import with identical hash skips both existing cards cleanly
    const second = importExtensionCardsFromHash(hash, store);
    expect(second.ok).toBe(true);
    expect(second.importedCount).toBe(0);
    expect(second.skippedDuplicateCount).toBe(2);
    expect(store.cards.size).toBe(2);
  });
});
