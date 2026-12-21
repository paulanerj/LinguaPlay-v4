import fs from 'node:fs';
import path from 'node:path';
import { parseSRT } from '../js/subtitleParser.ts';
import { TokenTrie } from '../js/tokenTrie.ts';
import {
  detectGrammarPatterns,
  detectToneSandhi,
  formatScriptText
} from '../js/engine/linguisticAnalyzer.ts';
import {
  createNewFSRSCard,
  isCardDue,
  previewAllRatings,
  scheduleFSRSReview
} from '../js/engine/fsrsEngine.ts';
import { parsePinyinTones, renderToneContourSVG } from '../js/engine/toneContour.ts';
import { detectPitchHz, evaluatePitchSamples } from '../js/engine/pitchTracker.ts';
import { buildTonePairDrillQueue, gradeDictation } from '../js/engine/dictationGrader.ts';
import { buildSrtFromPastedInput } from '../js/engine/customLessonStore.ts';
import { analyzeCharacter } from '../js/engine/characterBreakdown.ts';
import { formatDictEntry } from '../js/engine/dictionaryFormatter.ts';
import { computeVocabImportDiff, parseVocabImportText } from '../js/engine/vocabImporter.ts';
import { wordStatusStore } from '../js/engine/wordStatusStore.ts';
import { dictionaryEngine } from '../js/dictionaryEngine.ts';

describe('LinguaPlay Core Engines', () => {
  beforeAll(async () => {
    await dictionaryEngine.initialize();
  });
  describe('Subtitle Parser (SRT / WebVTT / Bilingual)', () => {
    test('parses standard SRT with timestamps and preserves monotonic IDs', () => {
      const srt = [
        '1',
        '00:00:01,500 --> 00:00:04,250',
        '你好，今天天气真好。',
        '',
        '2',
        '00:00:05,000 --> 00:00:08,000',
        '我们去公园散步吧。'
      ].join('\n');

      const subs = parseSRT(srt);
      expect(subs).toHaveLength(2);
      expect(subs[0]).toEqual({
        id: 1,
        start: 1.5,
        end: 4.25,
        text: '你好，今天天气真好。'
      });
      expect(subs[1].id).toBe(2);
      expect(subs[1].start).toBe(5);
      expect(subs[1].end).toBe(8);
    });

    test('parses bilingual WebVTT cues and separates Chinese text from English translation', () => {
      const vtt = [
        'WEBVTT',
        '',
        '00:01.000 --> 00:03.500',
        '<i>早上好！</i>',
        'Good morning!'
      ].join('\n');

      const subs = parseSRT(vtt);
      expect(subs).toHaveLength(1);
      expect(subs[0].text).toBe('早上好！');
      expect(subs[0].translation).toBe('Good morning!');
    });

    test('parses bundled Princess Iron Fan (1941) bilingual SRT film track cleanly', () => {
      const srtPath = path.resolve(process.cwd(), 'public/data/princess_iron_fan_bilingual.srt');
      const raw = fs.readFileSync(srtPath, 'utf8');
      const subs = parseSRT(raw);

      expect(subs).toHaveLength(341);
      expect(subs[0].text).toContain('铁扇公主');
      expect(subs[0].translation).toContain('Princess Iron Fan');
      expect(subs.every((s) => Boolean(s.text) && Boolean(s.translation))).toBe(true);
    });
  });

  describe('TokenTrie Max-Match Segmentation', () => {
    test('performs deterministic longest-match segmentation', () => {
      const trie = new TokenTrie();
      ['今天', '天气', '很好', '天', '气'].forEach((w) => trie.insert(w));

      expect(trie.segment('今天天气很好。')).toEqual(['今天', '天气', '很好', '。']);
    });
  });

  describe('Mandarin Linguistic Analyzer', () => {
    test('converts Simplified to Traditional characters accurately', () => {
      expect(formatScriptText('学习汉语很方便', 'traditional')).toBe('學習漢語很方便');
      expect(formatScriptText('学习汉语', 'simplified')).toBe('学习汉语');
    });

    test('detects 3rd-tone, 不, and 一 sandhi rules', () => {
      expect(detectToneSandhi('你好', 'nǐ hǎo')?.spokenPinyin).toBe('ní hǎo');
      expect(detectToneSandhi('不用', 'bù yòng')?.spokenPinyin).toBe('bú yòng');
      expect(detectToneSandhi('一起', 'yī qǐ')?.spokenPinyin).toBe('yì qǐ');
      expect(detectToneSandhi('一定', 'yī dìng')?.spokenPinyin).toBe('yí dìng');
    });

    test('detects structural grammar patterns', () => {
      const matches = detectGrammarPatterns('虽然今天有点冷，但是风景太美了。');
      const patterns = matches.map((m) => m.pattern);
      expect(patterns).toContain('虽然……但是……');
      expect(patterns).toContain('太 + Adj + 了');
    });
  });

  describe('Tone Contours & Character Breakdown', () => {
    test('parses tone diacritics and renders Chao tone SVG', () => {
      const tones = parsePinyinTones('kā fēi').map((s) => s.tone);
      expect(tones).toEqual([1, 1]);

      const svg = renderToneContourSVG('nǐ hǎo');
      expect(svg).toContain('<svg');
      expect(svg).toContain('nǐ');
    });

    test('returns radical and component breakdown for characters', () => {
      const analysis = analyzeCharacter('好');
      expect(analysis.char).toBe('好');
      expect(analysis.radical).toBeTruthy();
      expect(analysis.components.length).toBeGreaterThan(0);
    });
  });

  describe('FSRS Spaced Repetition Scheduler', () => {
    test('schedules increasing intervals for Good/Easy and short relearning for Again', () => {
      const t0 = 1_700_000_000_000;
      const card = createNewFSRSCard(t0);
      expect(isCardDue(card, t0)).toBe(true);

      const again = scheduleFSRSReview(card, 1, t0);
      expect(again.card.state).toBe('learning');
      expect(again.intervalLabel).toBe('5m');

      const good = scheduleFSRSReview(card, 3, t0);
      expect(good.card.state).toBe('review');
      expect(good.card.dueAt).toBeGreaterThan(t0);

      const previews = previewAllRatings(good.card, good.card.dueAt);
      expect(previews[1]).toBe('10m');
      expect(previews[4]).toBeTruthy();
    });
  });

  describe('Acoustic YIN F0 Pitch Tracker', () => {
    test('recovers synthetic 200Hz sine wave F0 accurately', () => {
      const sampleRate = 44100;
      const buf = new Float32Array(1024);
      for (let i = 0; i < buf.length; i++) {
        buf[i] = 0.4 * Math.sin((2 * Math.PI * 200 * i) / sampleRate);
      }

      const res = detectPitchHz(buf, sampleRate);
      expect(res.hz).not.toBeNull();
      expect(Math.abs((res.hz as number) - 200)).toBeLessThan(3);
    });

    test('evaluates voiced pitch samples against target pinyin and renders overlay SVG', () => {
      const samples = Array.from({ length: 12 }, (_, i) => ({
        timeMs: i * 40,
        hz: 260 - i * 10, // falling pitch matching 4th tone
        rms: 0.1
      }));

      const report = evaluatePitchSamples(samples, 'qù');
      expect(report.voicedFrames).toBe(12);
      expect(report.toneScore).toBeGreaterThanOrEqual(60);
      expect(report.svgOverlay).toContain('<svg');
    });
  });

  describe('Dictation Grader, Tone-Pair Drills & Custom Paste-to-SRT', () => {
    test('grades Hanzi, numbered pinyin, tone-mismatch, and toneless pinyin fairly', () => {
      const sub = { id: 1, start: 0, end: 3, text: '你好', tokens: ['你好'] };

      const hanziResult = gradeDictation(sub, '你好');
      expect(hanziResult.isComplete).toBe(true);
      expect(hanziResult.accuracyPercent).toBe(100);

      const exactNumbered = gradeDictation(sub, 'ni3 hao3');
      expect(exactNumbered.isComplete).toBe(true);
      expect(exactNumbered.exactCount).toBe(1);

      const wrongTone = gradeDictation(sub, 'ni1 hao3');
      expect(wrongTone.isComplete).toBe(false);
      expect(wrongTone.toneMismatchCount).toBe(1);

      const toneless = gradeDictation(sub, 'nihao');
      expect(toneless.isComplete).toBe(true);

      const emptyResult = gradeDictation(sub, '');
      expect(emptyResult.isComplete).toBe(false);
      expect(emptyResult.missingCount).toBeGreaterThan(0);
    });

    test('builds deterministic tone-pair drill queue with 4 unique choices per item', () => {
      const queue = buildTonePairDrillQueue([]);
      expect(queue.length).toBeGreaterThanOrEqual(10);
      for (const item of queue) {
        expect(item.options).toHaveLength(4);
        expect(item.options.some((o) => o.key === item.pairKey)).toBe(true);
      }
    });

    test('auto-times pasted plain bilingual dialogue into parseable SRT', () => {
      const raw = [
        '你好！今天天气真好。 | Hello! The weather is great today.',
        '我们一起喝咖啡吧。 | Let us get coffee together.'
      ].join('\n');

      const { srt, lineCount } = buildSrtFromPastedInput(raw);
      expect(lineCount).toBe(2);

      const parsed = parseSRT(srt);
      expect(parsed).toHaveLength(2);
      expect(parsed[0].text).toBe('你好！今天天气真好。');
      expect(parsed[0].translation).toBe('Hello! The weather is great today.');
      expect(parsed[1].start).toBeGreaterThan(parsed[0].end);
    });
  });

  describe('Dictionary Formatter Parenthetical Cleaning (Sprint 1B)', () => {
    test('strips verbose CC-CEDICT leading parentheticals and surfaces concise register tags', () => {
      const formatted = formatDictEntry(
        {
          pinyin: 'zé',
          meaning:
            '(literary) (conjunction used to express contrast with a previous clause) but; then; standard; norm; rule',
          hsk: 4
        },
        '则'
      );

      expect(formatted.primarySummary).toBe('but; then');
      expect(formatted.registerTags).toEqual(expect.arrayContaining(['Literary', 'Conjunction']));
      expect(formatted.posLabel).toBe('Conjunction');
      expect(formatted.notes.some((n) => /contrast with a previous clause/i.test(n))).toBe(true);
    });

    test('extracts colloquial/figurative register tags and strips verbose usage notes', () => {
      const coll = formatDictEntry(
        {
          pinyin: 'gē men r',
          meaning: '(coll.) buddy; (fig.) close partner'
        },
        '哥们儿'
      );
      expect(coll.primarySummary).toBe('buddy; close partner');
      expect(coll.registerTags).toEqual(expect.arrayContaining(['Colloquial', 'Figurative']));

      const verbose = formatDictEntry(
        {
          pinyin: 'suǒ',
          meaning: '(used before a verb to form a nominal phrase) that which; place'
        },
        '所'
      );
      expect(verbose.primarySummary).toBe('that which; place');
      expect(verbose.notes.some((n) => /used before a verb/i.test(n))).toBe(true);
    });
  });

  describe('Bulk Vocabulary Importer (Phase 45)', () => {
    test('parses Pleco flashcard exports with categories and simplified[traditional] headwords', () => {
      const pleco = [
        '// HSK 1 Essentials',
        '你好[你好]\tni3 hao3\thello',
        '谢谢[謝謝]\txie4 xie5\tthank you',
        '学习[學習]\txue2 xi2\tto study',
        '// Empty Section',
        'not-chinese-line'
      ].join('\n');

      const res = parseVocabImportText(pleco);
      expect(res.detectedFormat).toBe('pleco');
      expect(res.tokens).toEqual(['你好', '谢谢', '学习']);
      expect(res.ignoredLines).toBe(3);
    });

    test('parses Skritter / Hack Chinese CSV and TSV exports while ignoring headers and metadata', () => {
      const csv = [
        'word,pinyin,definition,hsk',
        '"朋友","peng2 you5","friend, companion",1',
        '"天气","tian1 qi4","weather",1',
        'invalid,row,without,hanzi'
      ].join('\n');

      const res = parseVocabImportText(csv);
      expect(res.detectedFormat).toBe('tabular');
      expect(res.tokens).toEqual(['朋友', '天气']);
      expect(res.ignoredLines).toBe(2);
    });

    test('parses plain newline/comma/Chinese-comma Hanzi lists with deduplication', () => {
      const plain = '你好，谢谢, 你好\n学习; 工作、朋友\n12345';
      const res = parseVocabImportText(plain);
      expect(res.detectedFormat).toBe('plain');
      expect(res.tokens).toEqual(['你好', '谢谢', '学习', '工作', '朋友']);
      expect(res.ignoredLines).toBe(1);
    });

    test('computes accurate diff preview with skip-same-or-higher and optional overwrite', () => {
      const existing = { 你好: 3, 学习: 1, 朋友: 2 } as const;
      const diffDefault = computeVocabImportDiff(
        ['你好', '学习', '朋友', '天气', '天气'],
        1,
        { ...existing },
        false,
        2
      );
      expect(diffDefault.newCount).toBe(1); // 天气
      expect(diffDefault.upgradeCount).toBe(0);
      expect(diffDefault.skippedSameOrHigher).toBe(3); // 你好(3), 学习(1), 朋友(2)
      expect(diffDefault.ignoredCount).toBe(2);

      const diffOverwrite = computeVocabImportDiff(
        ['你好', '学习', '朋友', '天气'],
        1,
        { ...existing },
        true,
        0
      );
      expect(diffOverwrite.toApply).toEqual(['你好', '朋友', '天气']);
      expect(diffOverwrite.newCount).toBe(1);
      expect(diffOverwrite.upgradeCount).toBe(2);
      expect(diffOverwrite.skippedSameOrHigher).toBe(1); // 学习 already 1
    });

    test('applies bulk statuses atomically and restores exact snapshot on Undo', () => {
      const baseline = wordStatusStore.exportMap();
      wordStatusStore.restoreSnapshot({ 你好: 2 });

      const batch = wordStatusStore.batchApplyStatuses(['你好', '天气', '朋友'], 3, false);
      expect(batch.applied).toBe(3);
      expect(wordStatusStore.getStatus('你好')).toBe(3);
      expect(wordStatusStore.getStatus('天气')).toBe(3);
      expect(wordStatusStore.getStatus('朋友')).toBe(3);

      wordStatusStore.restoreSnapshot(batch.previousSnapshot);
      expect(wordStatusStore.getStatus('你好')).toBe(2);
      expect(wordStatusStore.getStatus('天气')).toBe(0);
      expect(wordStatusStore.getStatus('朋友')).toBe(0);

      // Restore original test environment state
      wordStatusStore.restoreSnapshot(baseline);
    });
  });
});
