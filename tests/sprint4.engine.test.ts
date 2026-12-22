/**
 * Sprint 4 Engine Unit Tests:
 *  - Phase 46: Rich Anki Media Package Exporter (ankiBundleExporter.ts)
 *  - Phase 49: Hanzi Radical + Stroke-Count Lookup & Handwriting Matcher (hanziLookupEngine.ts)
 */

import {
  buildAnkiMediaBundle,
  crc32,
  filterCardsForAnkiScope,
  parseStoreZipEntries
} from '../js/engine/ankiBundleExporter.ts';
import { createNewFSRSCard } from '../js/engine/fsrsEngine.ts';
import {
  createHanziLookupEngine,
  StrokePolyline
} from '../js/engine/hanziLookupEngine.ts';
import type { MediaFlashcard } from '../js/engine/mediaCardStore.ts';

// Minimal valid base64 payload representing a JPEG SOI + payload + EOI
const SAMPLE_JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0xff, 0xd9]);
const SAMPLE_JPEG_B64 = Buffer.from(SAMPLE_JPEG_BYTES).toString('base64');
const SAMPLE_THUMBNAIL_URL = `data:image/jpeg;base64,${SAMPLE_JPEG_B64}`;

function makeCard(overrides: Partial<MediaFlashcard> = {}): MediaFlashcard {
  const now = Date.now();
  return {
    token: '你好',
    pinyin: 'nǐ hǎo',
    meaning: '(greeting) hello; hi\twith tab\nand newline',
    sentence: '你好！请问去地铁站怎么走？',
    translation: 'Hello! Excuse me, how do I get to the subway station?',
    clipStart: 65,
    clipEnd: 69,
    lessonTitle: 'Morning Coffee & Commute',
    thumbnailDataUrl: SAMPLE_THUMBNAIL_URL,
    note: 'Remember 3rd + 3rd tone\nbecomes 2nd + 3rd\t<important>',
    createdAt: now,
    fsrs: createNewFSRSCard(now),
    ...overrides
  };
}

describe('Phase 46: Rich Anki Media Package Exporter', () => {
  test('packages valid store-mode ZIP with verified CRC-32, TSV, README, and matching media JPEGs', () => {
    const cards: MediaFlashcard[] = [
      makeCard(),
      makeCard({
        token: '安慰',
        pinyin: 'ān wèi',
        meaning: 'to comfort; to console',
        sentence: '朋友一直在安慰我。',
        translation: 'My friend kept comforting me.',
        clipStart: 12,
        clipEnd: 16,
        lessonTitle: 'Beijing Morning Podcast',
        thumbnailDataUrl: undefined,
        note: undefined
      })
    ];

    const bundle = buildAnkiMediaBundle(cards, {
      getNote: (tok) => (tok === '安慰' ? 'Anwei = peaceful heart' : '')
    });

    expect(bundle.preview.cardCount).toBe(2);
    expect(bundle.preview.imageCount).toBe(1);
    expect(bundle.preview.cardsWithNotes).toBe(2);
    expect(bundle.preview.cardsWithSandhi).toBe(1);
    expect(bundle.preview.hskTagCounts).toEqual({ HSK1: 1, HSK5: 1 });

    // Parse back the binary ZIP and validate every entry's header + CRC-32 checksum
    const zipEntries = parseStoreZipEntries(bundle.zipBytes);
    const entryNames = zipEntries.map((e) => e.name);
    expect(entryNames).toContain('linguaplay_deck.tsv');
    expect(entryNames).toContain('README_ANKI_IMPORT.txt');

    const mediaEntries = zipEntries.filter((e) => e.name.startsWith('media/'));
    expect(mediaEntries).toHaveLength(1);
    expect(Array.from(mediaEntries[0].data)).toEqual(Array.from(SAMPLE_JPEG_BYTES));

    for (const entry of zipEntries) {
      expect(entry.compressionMethod).toBe(0);
      expect(entry.compressedSize).toBe(entry.data.length);
      expect(entry.uncompressedSize).toBe(entry.data.length);
      expect(entry.crc32).toBe(crc32(entry.data));
    }

    // Verify every <img src="..."> inside linguaplay_deck.tsv matches an exact media/ file
    const tsvText = new TextDecoder().decode(
      zipEntries.find((e) => e.name === 'linguaplay_deck.tsv')!.data
    );
    const lines = tsvText.trim().split('\n');
    expect(lines[0]).toBe('#separator:tab');
    expect(lines[1]).toBe('#html:true');
    expect(lines[2]).toBe('#tags column:10');

    const dataRows = lines.filter((l) => !l.startsWith('#'));
    expect(dataRows).toHaveLength(2);

    // Every data row must strictly contain 10 tab-separated columns (zero tab/newline breakage)
    for (const row of dataRows) {
      const cols = row.split('\t');
      expect(cols).toHaveLength(10);
    }

    const row1Cols = dataRows[0].split('\t');
    expect(row1Cols[0]).toBe('你好');
    expect(row1Cols[2]).toBe('ní hǎo'); // Spoken 3rd+3rd tone sandhi
    expect(row1Cols[6]).toContain('<br>');
    expect(row1Cols[6]).toContain('&lt;important&gt;');
    const imgMatch = row1Cols[7].match(/^<img src="(lp_[a-f0-9]+\.jpg)">$/);
    expect(imgMatch).not.toBeNull();
    expect(entryNames).toContain(`media/${imgMatch![1]}`);
    expect(row1Cols[8]).toBe('Morning Coffee &amp; Commute @ 01:05');
    expect(row1Cols[9]).toContain('linguaplay');
    expect(row1Cols[9]).toContain('HSK1');

    // Card without thumbnail must have blank Frame Image column (no broken <img> tag)
    const row2Cols = dataRows[1].split('\t');
    expect(row2Cols[0]).toBe('安慰');
    expect(row2Cols[2]).toBe('');
    expect(row2Cols[6]).toBe('Anwei = peaceful heart');
    expect(row2Cols[7]).toBe('');
    expect(row2Cols[9]).toContain('HSK5');
  });

  test('filters deck scopes cleanly (all, due_learning, current_lesson)', () => {
    const now = Date.now();
    const dueCard = makeCard({ token: '你好', lessonTitle: 'Lesson A' });
    const masteredCard = makeCard({
      token: '学习',
      lessonTitle: 'Lesson B',
      fsrs: {
        ...createNewFSRSCard(now),
        state: 'review',
        stability: 12,
        dueAt: now + 10 * 24 * 60 * 60 * 1000
      }
    });

    const all = [dueCard, masteredCard];
    expect(filterCardsForAnkiScope(all, 'all', { now })).toHaveLength(2);
    expect(filterCardsForAnkiScope(all, 'due_learning', { now }).map((c) => c.token)).toEqual(['你好']);
    expect(
      filterCardsForAnkiScope(all, 'current_lesson', { currentLessonTitle: 'Lesson B', now }).map(
        (c) => c.token
      )
    ).toEqual(['学习']);
  });
});

describe('Phase 49: Hanzi Radical + Stroke-Count Lookup & Handwriting Engine', () => {
  const engine = createHanziLookupEngine();

  test('provides grouped Kangxi radicals and deterministic HSK-ranked radical/stroke lookup', () => {
    const groups = engine.getRadicalGroups();
    expect(groups.length).toBeGreaterThanOrEqual(4);
    const allRadicals = groups.flatMap((g) => g.radicals.map((r) => r.radical));
    for (const coreRad of ['氵', '木', '心', '口', '女']) {
      expect(allRadicals).toContain(coreRad);
    }

    const waterLookup = engine.lookupByRadical({ radical: '氵' });
    expect(waterLookup.radical?.radical).toBe('氵');
    expect(waterLookup.candidates.length).toBeGreaterThan(20);
    expect(waterLookup.candidates.map((c) => c.char)).toContain('没');
    expect(waterLookup.availableStrokeCounts.length).toBeGreaterThan(3);

    // Filter by total strokes (e.g. 没 = 7 strokes under 氵)
    const water7 = engine.lookupByRadical({ radical: '氵', totalStrokes: 7 });
    expect(water7.candidates.length).toBeGreaterThan(0);
    expect(water7.candidates.every((c) => c.strokesCount === 7)).toBe(true);
    expect(water7.candidates.map((c) => c.char)).toContain('没');

    // Verify deterministic HSK ranking: HSK 1/2 entries appear before unranked/HSK 6 entries
    const mouthLookup = engine.lookupByRadical({ radical: '口' });
    const hskVals = mouthLookup.candidates.map((c) => c.hsk ?? 99);
    for (let i = 1; i < hskVals.length; i++) {
      expect(hskVals[i]).toBeGreaterThanOrEqual(hskVals[i - 1]);
    }
  });

  test('matches drawn strokes accurately for core test characters (一, 人, 大, 木, 中, 水, 心, 火)', () => {
    const drawnSamples: Record<string, StrokePolyline[]> = {
      一: [[[0.18, 0.52], [0.5, 0.51], [0.84, 0.49]]],
      人: [
        [[0.51, 0.16], [0.39, 0.54], [0.16, 0.85]],
        [[0.47, 0.46], [0.84, 0.85]]
      ],
      大: [
        [[0.16, 0.42], [0.84, 0.41]],
        [[0.5, 0.14], [0.43, 0.56], [0.16, 0.86]],
        [[0.49, 0.47], [0.85, 0.85]]
      ],
      木: [
        [[0.17, 0.39], [0.83, 0.38]],
        [[0.5, 0.13], [0.5, 0.87]],
        [[0.48, 0.41], [0.17, 0.81]],
        [[0.52, 0.41], [0.83, 0.81]]
      ],
      中: [
        [[0.21, 0.33], [0.24, 0.62]],
        [[0.21, 0.33], [0.79, 0.33], [0.76, 0.6]],
        [[0.24, 0.58], [0.76, 0.58]],
        [[0.5, 0.13], [0.5, 0.89]]
      ],
      水: [
        [[0.5, 0.14], [0.5, 0.87], [0.38, 0.77]],
        [[0.19, 0.45], [0.38, 0.45], [0.17, 0.78]],
        [[0.79, 0.29], [0.56, 0.48]],
        [[0.54, 0.47], [0.85, 0.8]]
      ],
      心: [
        [[0.22, 0.53], [0.15, 0.72]],
        [[0.33, 0.47], [0.43, 0.76], [0.72, 0.78], [0.78, 0.62]],
        [[0.48, 0.31], [0.56, 0.46]],
        [[0.74, 0.45], [0.87, 0.62]]
      ],
      火: [
        [[0.24, 0.39], [0.18, 0.56]],
        [[0.77, 0.35], [0.62, 0.5]],
        [[0.5, 0.15], [0.46, 0.58], [0.16, 0.86]],
        [[0.48, 0.52], [0.84, 0.86]]
      ]
    };

    for (const [expectedChar, strokes] of Object.entries(drawnSamples)) {
      const results = engine.matchHandwritingStrokes(strokes, { limit: 12 });
      expect(results.length).toBeGreaterThan(0);
      const top3 = results.slice(0, 3).map((r) => r.char);
      expect(top3).toContain(expectedChar);
      // Must be deterministic on repeated calls
      expect(engine.matchHandwritingStrokes(strokes, { limit: 12 })).toEqual(results);
    }
  });

  test('supports external Make-Me-a-Hanzi median registration cleanly', () => {
    const fresh = createHanziLookupEngine();
    const before = fresh.getTemplateCount();
    const added = fresh.registerExternalStrokeTemplates([
      {
        char: '永',
        coordinateSpace: 'mmah-yup',
        medians: [
          [[460, 820], [540, 740]],
          [[280, 620], [520, 620], [520, 100], [420, 180]],
          [[160, 440], [360, 440], [160, 180]],
          [[780, 560], [560, 380]],
          [[540, 400], [840, 140]]
        ]
      }
    ]);
    expect(added).toBe(1);
    expect(fresh.getTemplateCount()).toBe(before + 1);
  });
});
