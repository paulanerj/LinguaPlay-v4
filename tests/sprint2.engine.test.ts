/**
 * Sprint 2 Engine Unit Tests:
 *  - Phase 48: Full HSK 1–6 & HSK 3.0 Mastery Bands (hskBands.ts)
 *  - Phase 51: Subtitle Timing Offset & Two-Point Linear Drift Alignment (subtitleTimingOffset.ts)
 */

import {
  computeHskBands,
  getHskWordsByLevel,
  matchesHskTranscriptFilter,
  resolveTokenHskLevel
} from '../js/engine/hskBands.ts';
import {
  applySubtitleTimingTransform,
  clampOffsetMs,
  computeTwoPointAlignment,
  createDefaultTimingConfig,
  formatOffsetMs,
  MAX_OFFSET_MS,
  MIN_OFFSET_MS
} from '../js/engine/subtitleTimingOffset.ts';

describe('Phase 48: HSK 1–6 & HSK 3.0 Mastery Band Engine', () => {
  test('returns all 6 bands with zero known on fresh profile', () => {
    const bands = computeHskBands({ wordStatuses: {} });
    expect(bands).toHaveLength(6);
    expect(bands.map((b) => b.level)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(bands.map((b) => b.filterKey)).toEqual([
      'hsk12',
      'hsk12',
      'hsk34',
      'hsk34',
      'hsk56',
      'hsk56'
    ]);
    for (const band of bands) {
      expect(band.known).toBe(0);
      expect(band.familiar).toBe(0);
      expect(band.learning).toBe(0);
      expect(band.mastered).toBe(0);
      expect(band.knownPercent).toBe(0);
    }
  });

  test('aggregates HSK 1–6 Known, Familiar, Learning, Saved, and Mastered accurately', () => {
    const bands = computeHskBands({
      wordStatuses: {
        你好: 3, // HSK 1 Known
        学习: 2, // HSK 1 Familiar
        因为: 1, // HSK 2 Learning
        决定: 3, // HSK 3 Known
        地道: 3, // HSK 4 Known
        安慰: 3, // HSK 5 Known
        彻底: 2, // HSK 5 Familiar
        爱不释手: 3, // HSK 6 Known
        奥秘: 1 // HSK 6 Learning
      },
      savedCardTokens: ['你好', '安慰', '奥秘'],
      masteredCardTokens: ['学习']
    });

    const byLevel = new Map(bands.map((b) => [b.level, b]));
    expect(byLevel.get(1)?.known).toBe(1);
    expect(byLevel.get(1)?.familiar).toBe(1);
    expect(byLevel.get(1)?.saved).toBe(1);
    expect(byLevel.get(1)?.mastered).toBe(2); // 你好 (known) + 学习 (mastered card)

    expect(byLevel.get(2)?.learning).toBe(1);
    expect(byLevel.get(3)?.known).toBe(1);
    expect(byLevel.get(4)?.known).toBe(1);

    expect(byLevel.get(5)?.known).toBe(1);
    expect(byLevel.get(5)?.familiar).toBe(1);
    expect(byLevel.get(5)?.saved).toBe(1);

    expect(byLevel.get(6)?.known).toBe(1);
    expect(byLevel.get(6)?.learning).toBe(1);
    expect(byLevel.get(6)?.saved).toBe(1);
  });

  test('strictly excludes Ignored (status 4) words from all HSK band counts', () => {
    const bands = computeHskBands({
      wordStatuses: {
        你好: 4, // Ignored HSK 1
        安慰: 4, // Ignored HSK 5
        爱不释手: 3 // Known HSK 6
      },
      encounteredTokens: ['你好', '安慰', '爱不释手'],
      savedCardTokens: ['你好', '安慰'],
      masteredCardTokens: ['你好']
    });

    const hsk1 = bands.find((b) => b.level === 1)!;
    const hsk5 = bands.find((b) => b.level === 5)!;
    const hsk6 = bands.find((b) => b.level === 6)!;

    expect(hsk1.known).toBe(0);
    expect(hsk1.encountered).toBe(0);
    expect(hsk1.saved).toBe(0);
    expect(hsk1.mastered).toBe(0);

    expect(hsk5.known).toBe(0);
    expect(hsk5.encountered).toBe(0);
    expect(hsk5.saved).toBe(0);

    expect(hsk6.known).toBe(1);
    expect(hsk6.mastered).toBe(1);
  });

  test('resolves HSK 5–6 words and transcript filter groups deterministically', () => {
    expect(resolveTokenHskLevel('安慰')).toBe(5);
    expect(resolveTokenHskLevel('爱不释手')).toBe(6);
    expect(resolveTokenHskLevel('自定义词', 5)).toBe(5);

    expect(matchesHskTranscriptFilter('你好', 'hsk12')).toBe(true);
    expect(matchesHskTranscriptFilter('你好', 'hsk56')).toBe(false);
    expect(matchesHskTranscriptFilter('安慰', 'hsk56')).toBe(true);
    expect(matchesHskTranscriptFilter('爱不释手', 'hsk56')).toBe(true);
    expect(getHskWordsByLevel(5).length).toBeGreaterThan(50);
    expect(getHskWordsByLevel(6).length).toBeGreaterThan(50);
  });

  test('supports HSK 3.0 Band 1–6 projection with HSK 3.0 benchmarks', () => {
    const bands3 = computeHskBands({
      wordStatuses: { 你好: 3, 安慰: 3 },
      system: 'hsk3'
    });
    expect(bands3).toHaveLength(6);
    expect(bands3[0].label).toBe('Band 1');
    expect(bands3[0].targetBenchmark).toBe(500);
    expect(bands3[4].label).toBe('Band 5');
    expect(bands3[4].known).toBe(1);
  });
});

describe('Phase 51: Subtitle Timing Offset & Two-Point Drift Alignment Engine', () => {
  const rawCues = [
    { id: 1, start: 1.0, end: 3.0, text: '你好' },
    { id: 2, start: 10.0, end: 13.5, text: '我们一起学习中文' },
    { id: 3, start: 100.0, end: 104.0, text: '今天天气很好' }
  ];

  test('clamps offset safely and prevents negative start timestamps', () => {
    expect(clampOffsetMs(999_999)).toBe(MAX_OFFSET_MS);
    expect(clampOffsetMs(-999_999)).toBe(MIN_OFFSET_MS);
    expect(formatOffsetMs(0)).toBe('0ms');
    expect(formatOffsetMs(200)).toBe('+200ms');
    expect(formatOffsetMs(-500)).toBe('-500ms');

    const shiftedBack = applySubtitleTimingTransform(rawCues, {
      offsetMs: -5000,
      scale: 1
    });

    expect(shiftedBack[0].start).toBe(0);
    expect(shiftedBack[0].end).toBeGreaterThanOrEqual(0.1);
    expect(shiftedBack[1].start).toBe(5.0);
    expect(shiftedBack[1].end).toBe(8.5);
    expect(shiftedBack[2].start).toBe(95.0);
    expect(shiftedBack[2].end).toBe(99.0);
  });

  test('computes deterministic two-point linear drift alignment and projects cues accurately', () => {
    // True linear drift: scale = 1.05, offset = +2.0s
    // Raw 10.0s -> 12.5s; Raw 100.0s -> 107.0s
    const align = computeTwoPointAlignment(
      { rawStart: 10.0, targetTime: 12.5 },
      { rawStart: 100.0, targetTime: 107.0 }
    );

    expect(align.ok).toBe(true);
    expect(align.scale).toBeCloseTo(1.05, 5);
    expect(align.offsetMs).toBe(2000);

    // Works identically even if anchors are supplied in reverse order
    const reversed = computeTwoPointAlignment(
      { rawStart: 100.0, targetTime: 107.0 },
      { rawStart: 10.0, targetTime: 12.5 }
    );
    expect(reversed).toEqual(align);

    const aligned = applySubtitleTimingTransform(rawCues, {
      offsetMs: align.offsetMs,
      scale: align.scale
    });

    expect(aligned[0].start).toBeCloseTo(3.05, 3);
    expect(aligned[1].start).toBeCloseTo(12.5, 3);
    expect(aligned[2].start).toBeCloseTo(107.0, 3);
    // Deterministic monotonic ordering preserved
    expect(aligned[0].start).toBeLessThanOrEqual(aligned[1].start);
    expect(aligned[1].start).toBeLessThanOrEqual(aligned[2].start);
  });

  test('rejects invalid or unsafe two-point anchors gracefully', () => {
    const tooClose = computeTwoPointAlignment(
      { rawStart: 10.0, targetTime: 10.5 },
      { rawStart: 10.2, targetTime: 11.0 }
    );
    expect(tooClose.ok).toBe(false);

    const outOfRange = computeTwoPointAlignment(
      { rawStart: 10.0, targetTime: 10.0 },
      { rawStart: 20.0, targetTime: 60.0 }
    );
    expect(outOfRange.ok).toBe(false);
  });

  test('is 100% non-mutating and bit-for-bit idempotent on repeated nudges and reset', () => {
    const snapshotBefore = JSON.stringify(rawCues);

    // Apply repeated nudges (+100ms 7 times, then -700ms back to 0)
    let offsetMs = 0;
    for (let i = 0; i < 7; i++) {
      offsetMs += 100;
      applySubtitleTimingTransform(rawCues, { offsetMs, scale: 1 });
    }
    const resetResult = applySubtitleTimingTransform(rawCues, createDefaultTimingConfig());

    expect(JSON.stringify(rawCues)).toBe(snapshotBefore);
    expect(resetResult).toEqual(rawCues);
  });
});
