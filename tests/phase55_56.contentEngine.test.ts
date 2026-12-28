import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CATALOG_CACHE_STORAGE_KEY,
  CatalogEntry,
  computeFormatCounts,
  filterCatalog,
  loadVerifiedCatalog,
  validateCatalogManifest
} from '../js/engine/catalogRegistry.ts';
import { SubtitleCacheStore } from '../js/engine/subtitleCacheStore.ts';
import {
  auditSubtitleSrt,
  computeHanziRatio,
  detectRepetitionLoops,
  parseSrtStrict,
  publishToCatalog
} from '../scripts/content-factory/quality-gate.mjs';
import {
  formatBilingualSrt,
  stitchChunkCues
} from '../scripts/content-factory/transcribe-media.mjs';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true
  });
  Object.defineProperty(globalThis, 'window', {
    value: { localStorage: mockStorage },
    configurable: true,
    writable: true
  });
  return mockStorage;
}

describe('Phase 55: Verified Catalog Registry & Deterministic Filtering', () => {
  const catalogJsonPath = path.resolve(process.cwd(), 'public/data/catalog.json');
  const rawCatalog = JSON.parse(fs.readFileSync(catalogJsonPath, 'utf8'));

  beforeEach(() => {
    installMemoryLocalStorage();
  });

  test('public/data/catalog.json passes strict manifest validation with all 5 Classic Films', () => {
    const manifest = validateCatalogManifest(rawCatalog);
    expect(manifest).not.toBeNull();
    expect(manifest!.entries.length).toBeGreaterThanOrEqual(11);

    const films = manifest!.entries.filter((e) => e.format === 'film');
    expect(films.map((f) => f.id)).toEqual(
      expect.arrayContaining([
        'princess_iron_fan',
        'street_angel',
        'spring_in_a_small_town',
        'shizijietou',
        'song_at_midnight'
      ])
    );

    const pif = films.find((f) => f.id === 'princess_iron_fan');
    expect(pif?.subtitleCoverage).toBe('full');
    expect(pif?.lineCount).toBe(341);

    const aiClassicIds = ['street_angel', 'spring_in_a_small_town', 'shizijietou', 'song_at_midnight'];
    for (const id of aiClassicIds) {
      const film = films.find((f) => f.id === id);
      expect(film?.subtitleCoverage).toBe('full');
      expect(film?.subtitleSource).toBe('ai-transcribed');
      expect(film?.lineCount).toBeGreaterThanOrEqual(450);
      expect(film?.srtPath).toBe(`/data/subtitles/${id}.srt`);
    }
  });

  test('filterCatalog supports English, Hanzi, tags, format, HSK 1–6 bands, and Full Subtitles Only', () => {
    const manifest = validateCatalogManifest(rawCatalog)!;
    const entries: CatalogEntry[] = manifest.entries;

    // English query
    const smallTown = filterCatalog(entries, { query: 'Small Town' });
    expect(smallTown.map((e) => e.id)).toEqual(['spring_in_a_small_town']);

    // Hanzi query
    const hanziHit = filterCatalog(entries, { query: '马路天使' });
    expect(hanziHit.map((e) => e.id)).toEqual(['street_angel']);

    // Format filter
    const films = filterCatalog(entries, { format: 'film' });
    expect(films).toHaveLength(9);

    // Full Subtitles Only + Classic Film returns all 9 promoted full-subtitle films
    const fullFilms = filterCatalog(entries, { format: 'film', fullSubtitlesOnly: true });
    expect(fullFilms.map((e) => e.id)).toEqual(
      expect.arrayContaining([
        'princess_iron_fan',
        'street_angel',
        'spring_in_a_small_town',
        'shizijietou',
        'song_at_midnight',
        'children_of_troubled_times',
        'plunder_of_peach_and_plum',
        'crows_and_sparrows',
        'spring_river_flows_east_1'
      ])
    );
    expect(fullFilms).toHaveLength(9);

    // And Full Subtitles Only still filters out any starter-only entry cleanly
    const withStarterFixture: CatalogEntry[] = [
      ...films,
      { ...films[0], id: 'draft_starter_film', subtitleCoverage: 'starter' }
    ];
    const filteredWithFixture = filterCatalog(withStarterFixture, {
      format: 'film',
      fullSubtitlesOnly: true
    });
    expect(filteredWithFixture.some((e) => e.id === 'draft_starter_film')).toBe(false);
    expect(filteredWithFixture).toHaveLength(9);

    // HSK 1–2 band returns beginner-accessible lessons
    const hsk12 = filterCatalog(entries, { hskBand: '1-2' });
    expect(hsk12.length).toBeGreaterThan(0);
    expect(hsk12.every((e) => e.hskMin <= 2)).toBe(true);

    // HSK 5–6 band returns advanced lessons (e.g. classic films & startup standup)
    const hsk56 = filterCatalog(entries, { hskBand: '5-6' });
    expect(hsk56.length).toBeGreaterThan(0);
    expect(hsk56.every((e) => e.hskMax >= 5)).toBe(true);

    const counts = computeFormatCounts(entries);
    expect(counts.all).toBe(entries.length);
    expect(counts.film).toBe(9);
    expect(counts.short).toBe(4);
    expect(counts.podcast).toBe(3);
    expect(counts.youtube).toBe(4);
    expect(counts.scene).toBeGreaterThanOrEqual(5);
  });

  test('loadVerifiedCatalog caches network manifest and falls back cleanly to cache then baseline', async () => {
    const fallbackBaseline = validateCatalogManifest(rawCatalog)!.entries.slice(0, 2);

    const mockFetch = (async () =>
      ({
        ok: true,
        headers: { get: () => 'application/json; charset=utf-8' },
        json: async () => rawCatalog
      }) as unknown as Response) as typeof fetch;

    const netRes = await loadVerifiedCatalog({
      fetchImpl: mockFetch,
      baselineEntries: fallbackBaseline
    });
    expect(netRes.source).toBe('network');
    expect(netRes.entries.length).toBe(rawCatalog.entries.length);
    expect(globalThis.localStorage.getItem(CATALOG_CACHE_STORAGE_KEY)).toBeTruthy();

    // Offline / HTML proxy response falls back to localStorage cached manifest
    const htmlFetch = (async () =>
      ({
        ok: true,
        headers: { get: () => 'text/html' },
        json: async () => {
          throw new Error('not json');
        }
      }) as unknown as Response) as typeof fetch;

    const cacheRes = await loadVerifiedCatalog({
      fetchImpl: htmlFetch,
      baselineEntries: fallbackBaseline
    });
    expect(cacheRes.source).toBe('cache');
    expect(cacheRes.entries.length).toBe(rawCatalog.entries.length);

    // With empty storage and failing fetch, falls back to built-in baseline
    globalThis.localStorage.clear();
    const failFetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;

    const baseRes = await loadVerifiedCatalog({
      fetchImpl: failFetch,
      baselineEntries: fallbackBaseline
    });
    expect(baseRes.source).toBe('baseline');
    expect(baseRes.entries.length).toBe(fallbackBaseline.length);
  });
});

describe('Phase 55: Lazy Subtitle Cache Store (Zero-DOM)', () => {
  const sampleSrt = `1
00:00:01,000 --> 00:00:03,500
你好，世界！
Hello, world!
`;

  test('returns inlineSrt immediately without touching the network', async () => {
    let fetchCalls = 0;
    const store = new SubtitleCacheStore({
      fetchImpl: (async () => {
        fetchCalls += 1;
        throw new Error('should not fetch');
      }) as typeof fetch,
      retryDelaysMs: [1]
    });

    const res = await store.resolveSubtitle({
      id: 'princess_iron_fan',
      srtPath: '/data/subtitles/princess_iron_fan.srt',
      inlineSrt: sampleSrt
    });

    expect(res.source).toBe('inline');
    expect(res.srtText).toBe(sampleSrt);
    expect(fetchCalls).toBe(0);
  });

  test('lazily fetches srtPath once and serves subsequent requests from cache', async () => {
    let fetchCalls = 0;
    const store = new SubtitleCacheStore({
      fetchImpl: (async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          headers: { get: () => 'text/plain; charset=utf-8' },
          text: async () => sampleSrt
        } as unknown as Response;
      }) as typeof fetch,
      retryDelaysMs: [1]
    });

    const first = await store.resolveSubtitle({
      id: 'street_angel',
      srtPath: '/data/subtitles/street_angel.srt'
    });
    expect(first.source).toBe('network');
    expect(first.srtText).toBe(sampleSrt);
    expect(fetchCalls).toBe(1);

    const second = await store.resolveSubtitle({
      id: 'street_angel',
      srtPath: '/data/subtitles/street_angel.srt'
    });
    expect(second.source).toBe('memory');
    expect(second.srtText).toBe(sampleSrt);
    expect(fetchCalls).toBe(1);
  });

  test('rejects HTML SPA proxy responses and returns clean miss when offline', async () => {
    const store = new SubtitleCacheStore({
      fetchImpl: (async () =>
        ({
          ok: true,
          status: 200,
          headers: { get: () => 'text/html; charset=utf-8' },
          text: async () => '<!doctype html><html><body>SPA</body></html>'
        }) as unknown as Response) as typeof fetch,
      retryDelaysMs: [1]
    });

    const res = await store.resolveSubtitle({
      id: 'missing_film',
      srtPath: '/data/subtitles/missing_film.srt'
    });
    expect(res.source).toBe('miss');
    expect(res.srtText).toBeNull();
  });
});

describe('Phase 56: AI Content Factory Quality Gate & Chunk Stitcher', () => {
  test('approves real full bilingual Princess Iron Fan .srt as full coverage', () => {
    const pifPath = path.resolve(process.cwd(), 'public/data/subtitles/princess_iron_fan.srt');
    const pifText = fs.readFileSync(pifPath, 'utf8');
    const audit = auditSubtitleSrt(pifText, { durationSec: 4120 });

    expect(audit.passed).toBe(true);
    expect(audit.lineCount).toBe(341);
    expect(audit.hanziRatio).toBeGreaterThanOrEqual(0.95);
    expect(audit.coverageRatio).toBeGreaterThanOrEqual(0.7);
    expect(audit.recommendedCoverage).toBe('full');
  });

  test('approves all 4 AI-transcribed full bilingual classic films as full coverage', () => {
    const targets = [
      { id: 'street_angel', durationSec: 5429, minLines: 500 },
      { id: 'spring_in_a_small_town', durationSec: 5596, minLines: 800 },
      { id: 'shizijietou', durationSec: 6328, minLines: 700 },
      { id: 'song_at_midnight', durationSec: 7087, minLines: 450 }
    ];

    for (const target of targets) {
      const srtPath = path.resolve(process.cwd(), `public/data/subtitles/${target.id}.srt`);
      const srtText = fs.readFileSync(srtPath, 'utf8');
      const audit = auditSubtitleSrt(srtText, { durationSec: target.durationSec });

      expect(audit.passed).toBe(true);
      expect(audit.lineCount).toBeGreaterThanOrEqual(target.minLines);
      expect(audit.hanziRatio).toBeGreaterThanOrEqual(0.95);
      expect(audit.coverageRatio).toBeGreaterThanOrEqual(0.95);
      expect(audit.repetitionLoops).toHaveLength(0);
      expect(audit.recommendedCoverage).toBe('full');
    }
  });

  test('v0.8.0 Wave 1: approves all 3 Classic Shorts and 3 HSK 1-3 Modern Mandarin Podcasts with posters & full SRTs', () => {
    const catalogJsonPath = path.resolve(process.cwd(), 'public/data/catalog.json');
    const manifest = validateCatalogManifest(JSON.parse(fs.readFileSync(catalogJsonPath, 'utf8')))!;

    const wave1Targets = [
      { id: 'where_is_mama', format: 'short', durationSec: 902, minLines: 60 },
      { id: 'fishing_child', format: 'short', durationSec: 1345, minLines: 80 },
      { id: 'conceited_general', format: 'short', durationSec: 1418, minLines: 50 },
      { id: 'modern_mandarin_ep1', format: 'podcast', durationSec: 518, minLines: 40 },
      { id: 'modern_mandarin_ep2', format: 'podcast', durationSec: 467, minLines: 40 },
      { id: 'modern_mandarin_ep3', format: 'podcast', durationSec: 627, minLines: 70 }
    ];

    for (const target of wave1Targets) {
      const entry = manifest.entries.find((e) => e.id === target.id);
      expect(entry).toBeDefined();
      expect(entry?.format).toBe(target.format);
      expect(entry?.subtitleCoverage).toBe('full');
      expect(entry?.subtitleSource).toBe('ai-transcribed');
      expect(entry?.streamStatus).toBe('verified');
      expect(entry?.coverImage).toBe(`/posters/${target.id}.jpg`);

      const posterDiskPath = path.resolve(process.cwd(), `public/posters/${target.id}.jpg`);
      expect(fs.existsSync(posterDiskPath)).toBe(true);

      const srtPath = path.resolve(process.cwd(), `public/data/subtitles/${target.id}.srt`);
      const srtText = fs.readFileSync(srtPath, 'utf8');
      const minFullLineCount = Math.min(50, Math.max(15, Math.floor(target.durationSec / 25)));
      const audit = auditSubtitleSrt(srtText, {
        durationSec: target.durationSec,
        minFullLineCount
      });

      expect(audit.passed).toBe(true);
      expect(audit.lineCount).toBeGreaterThanOrEqual(target.minLines);
      expect(audit.hanziRatio).toBeGreaterThanOrEqual(0.8);
      expect(audit.coverageRatio).toBeGreaterThanOrEqual(0.7);
      expect(audit.repetitionLoops).toHaveLength(0);
      expect(audit.recommendedCoverage).toBe('full');
    }

    // Zero untranscribed starter stubs published in catalog.json
    expect(manifest.entries.every((e) => e.subtitleCoverage === 'full')).toBe(true);
  });

  test('v0.8.1 Wave 2 + v0.9.0 YouTube Pack: approves all 5 promoted Classic Films & Short with posters, full SRTs, and 26 total full entries', () => {
    const catalogJsonPath = path.resolve(process.cwd(), 'public/data/catalog.json');
    const manifest = validateCatalogManifest(JSON.parse(fs.readFileSync(catalogJsonPath, 'utf8')))!;
    expect(manifest.entries).toHaveLength(26);

    const wave2Targets = [
      { id: 'little_carp_dragon_gate', format: 'short', durationSec: 1091, minLines: 150 },
      { id: 'children_of_troubled_times', format: 'film', durationSec: 5360, minLines: 400 },
      { id: 'plunder_of_peach_and_plum', format: 'film', durationSec: 6167, minLines: 450 },
      { id: 'crows_and_sparrows', format: 'film', durationSec: 6673, minLines: 1000 },
      { id: 'spring_river_flows_east_1', format: 'film', durationSec: 5766, minLines: 500 }
    ];

    for (const target of wave2Targets) {
      const entry = manifest.entries.find((e) => e.id === target.id);
      expect(entry).toBeDefined();
      expect(entry?.format).toBe(target.format);
      expect(entry?.subtitleCoverage).toBe('full');
      expect(entry?.subtitleSource).toBe('ai-transcribed');
      expect(entry?.streamStatus).toBe('verified');
      expect(entry?.coverImage).toBe(`/posters/${target.id}.jpg`);

      const posterDiskPath = path.resolve(process.cwd(), `public/posters/${target.id}.jpg`);
      expect(fs.existsSync(posterDiskPath)).toBe(true);

      const srtPath = path.resolve(process.cwd(), `public/data/subtitles/${target.id}.srt`);
      const srtText = fs.readFileSync(srtPath, 'utf8');
      const minFullLineCount =
        target.durationSec < 1500
          ? Math.min(50, Math.max(15, Math.floor(target.durationSec / 25)))
          : 50;
      const audit = auditSubtitleSrt(srtText, {
        durationSec: target.durationSec,
        minFullLineCount
      });

      expect(audit.passed).toBe(true);
      expect(audit.lineCount).toBeGreaterThanOrEqual(target.minLines);
      expect(audit.hanziRatio).toBeGreaterThanOrEqual(0.8);
      expect(audit.coverageRatio).toBeGreaterThanOrEqual(0.7);
      expect(audit.repetitionLoops).toHaveLength(0);
      expect(audit.recommendedCoverage).toBe('full');
    }

    // Zero untranscribed starter stubs published in catalog.json
    expect(manifest.entries.every((e) => e.subtitleCoverage === 'full')).toBe(true);
  });

  test('v0.8.0 Production PWA: vercel.json configures immutable caching, UTF-8 subtitles, fresh SW, and static-safe SPA fallback', () => {
    const vercelPath = path.resolve(process.cwd(), 'vercel.json');
    const vercelCfg = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));

    expect(vercelCfg.buildCommand).toBe('npm run build');
    expect(vercelCfg.outputDirectory).toBe('dist');
    expect(Array.isArray(vercelCfg.headers)).toBe(true);
    expect(Array.isArray(vercelCfg.rewrites)).toBe(true);

    const sources = vercelCfg.headers.map((h: { source: string }) => h.source);
    expect(sources).toEqual(
      expect.arrayContaining([
        '/assets/(.*)',
        '/posters/(.*)',
        '/data/subtitles/(.*)',
        '/sw.js',
        '/manifest.webmanifest'
      ])
    );

    const spaRewrite = vercelCfg.rewrites.find((r: { destination: string }) => r.destination === '/index.html');
    expect(spaRewrite).toBeDefined();
    expect(spaRewrite.source).toContain('api/');
    expect(spaRewrite.source).toContain('assets/');
    expect(spaRewrite.source).toContain('data/');
    expect(spaRewrite.source).toContain('posters/');
  });

  test('honestly classifies a short opening-scene .srt as starter coverage', () => {
    const starterPath = path.resolve(process.cwd(), 'public/data/street_angel_starter.srt');
    const starterText = fs.readFileSync(starterPath, 'utf8');
    const audit = auditSubtitleSrt(starterText, { durationSec: 5429 });

    expect(audit.passed).toBe(true);
    expect(audit.lineCount).toBe(16);
    expect(audit.recommendedCoverage).toBe('starter');
  });

  test('rejects English-only .asr.srt tracks with low Hanzi purity', () => {
    const englishOnlySrt = `1
00:00:01,000 --> 00:00:03,000
Hello everyone, welcome to the old town.

2
00:00:04,000 --> 00:00:06,500
Let us begin our walk down the street.
`;
    const audit = auditSubtitleSrt(englishOnlySrt, { durationSec: 10 });
    expect(audit.passed).toBe(false);
    expect(audit.hanziRatio).toBe(0);
    expect(audit.reasons.some((r: string) => r.includes('Hanzi purity too low'))).toBe(true);
  });

  test('rejects ASR hallucination repetition loops (>= 5 identical consecutive lines)', () => {
    const loopLines = Array.from({ length: 6 }, (_, i) => {
      const start = `00:00:${String(i * 3 + 1).padStart(2, '0')},000`;
      const end = `00:00:${String(i * 3 + 3).padStart(2, '0')},000`;
      return `${i + 1}\n${start} --> ${end}\n谢谢观看请订阅`;
    }).join('\n\n');

    const { cues } = parseSrtStrict(loopLines);
    expect(computeHanziRatio(cues)).toBe(1);
    expect(detectRepetitionLoops(cues, 5)).toHaveLength(1);

    const audit = auditSubtitleSrt(loopLines, { durationSec: 30 });
    expect(audit.passed).toBe(false);
    expect(audit.reasons.some((r: string) => r.includes('ASR repetition loop'))).toBe(true);
  });

  test('rejects non-monotonic or inverted timestamps', () => {
    const brokenTimestamps = `1
00:00:10,000 --> 00:00:12,000
我们先走吧。

2
00:00:08,000 --> 00:00:07,000
时间倒流了。
`;
    const audit = auditSubtitleSrt(brokenTimestamps, { durationSec: 20 });
    expect(audit.passed).toBe(false);
    expect(audit.timestampErrors.length).toBeGreaterThanOrEqual(2);
  });

  test('stitchChunkCues deduplicates overlap windows and formats valid bilingual SRT', () => {
    const stitched = stitchChunkCues(
      [
        {
          offsetSec: 0,
          cues: [
            { startSec: 1.0, endSec: 3.5, zh: '今天天气真好。', en: 'The weather is lovely today.' },
            { startSec: 597.0, endSec: 601.0, zh: '我们快迟到了！', en: 'We are about to be late!' }
          ]
        },
        {
          offsetSec: 600,
          cues: [
            // Overlap duplicate from chunk 0 boundary
            { startSec: 0.2, endSec: 2.5, zh: '我们快迟到了', en: 'We are about to be late!' },
            { startSec: 12.0, endSec: 15.2, zh: '快点跑吧。', en: 'Run faster.' }
          ]
        }
      ],
      8
    );

    expect(stitched).toHaveLength(3);
    expect(stitched[2].startSec).toBe(612);
    expect(stitched[2].endSec).toBe(615.2);

    const srt = formatBilingualSrt(stitched);
    const parsed = parseSrtStrict(srt);
    expect(parsed.syntaxErrors).toHaveLength(0);
    expect(parsed.timestampErrors).toHaveLength(0);
    expect(parsed.cues).toHaveLength(3);
    expect(parsed.cues[0].secondaryLine).toBe('The weather is lovely today.');
  });

  test('publishToCatalog atomically updates temp catalog copy and blocks failed audits', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'linguaplay-catalog-'));
    const tmpCatalogPath = path.join(tmpDir, 'catalog.json');
    fs.copyFileSync(path.resolve(process.cwd(), 'public/data/catalog.json'), tmpCatalogPath);

    try {
      expect(() =>
        publishToCatalog({
          catalogPath: tmpCatalogPath,
          entryId: 'street_angel',
          srtPath: '/data/subtitles/street_angel.srt',
          audit: { passed: false, reasons: ['Hanzi purity too low'], lineCount: 0, recommendedCoverage: 'starter' }
        })
      ).toThrow(/Refusing to publish/);

      const updated = publishToCatalog({
        catalogPath: tmpCatalogPath,
        entryId: 'street_angel',
        srtPath: '/data/subtitles/street_angel.srt',
        audit: { passed: true, reasons: [], lineCount: 412, recommendedCoverage: 'full' },
        subtitleSource: 'ai-transcribed'
      });

      expect(updated.subtitleCoverage).toBe('full');
      expect(updated.lineCount).toBe(412);
      expect(updated.subtitleSource).toBe('ai-transcribed');

      const reloaded = JSON.parse(fs.readFileSync(tmpCatalogPath, 'utf8'));
      const found = reloaded.entries.find((e: { id: string }) => e.id === 'street_angel');
      expect(found.lineCount).toBe(412);
      expect(found.subtitleCoverage).toBe('full');
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
