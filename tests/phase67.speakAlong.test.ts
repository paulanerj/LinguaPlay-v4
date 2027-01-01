import { formatDictEntry, getDisplayPinyin } from '../js/engine/dictionaryFormatter.ts';
import {
  computeToneSandhi,
  getAlternateSpokenReadings,
  resolveSpokenPinyin
} from '../js/engine/spokenPinyinEngine.ts';
import {
  SpeakAlongCoach,
  scoreSpokenLine,
  type SpeechInputProvider,
  type SpeechSessionResult
} from '../js/engine/speakAlongCoach.ts';

describe('Phase 67 — Spoken Mandarin Pinyin Priority & Tone-Sandhi Engine', () => {
  test('ranks everyday spoken Mandarin readings ahead of rare/literary CC-CEDICT entries', () => {
    const shuoEntry = {
      pinyin: 'shuì',
      meaning: 'to persuade | to speak; to talk; to say; to explain | variant of 說|说[shuo1]',
      pos: 'unknown'
    };
    expect(getDisplayPinyin(shuoEntry, '说')).toBe('shuō');
    const formattedShuo = formatDictEntry(shuoEntry, '说');
    expect(formattedShuo.displayPinyin).toBe('shuō');
    expect(formattedShuo.primaryMeanings[0]).toMatch(/to speak/i);
    expect(formattedShuo.alternateReadings).toContain('shuì (persuade)');

    // Core everyday polyphonic Mandarin characters
    const expectedMap: Record<string, { raw: string; spoken: string }> = {
      说: { raw: 'shuì', spoken: 'shuō' },
      还: { raw: 'Huán', spoken: 'hái' },
      长: { raw: 'zhǎng', spoken: 'cháng' },
      了: { raw: 'liǎo', spoken: 'le' },
      得: { raw: 'dé', spoken: 'de' },
      着: { raw: 'zhāo', spoken: 'zhe' },
      行: { raw: 'háng', spoken: 'xíng' },
      重: { raw: 'chóng', spoken: 'zhòng' },
      都: { raw: 'Dū', spoken: 'dōu' },
      发: { raw: 'fà', spoken: 'fā' },
      会: { raw: 'kuài', spoken: 'huì' },
      看: { raw: 'kān', spoken: 'kàn' },
      为: { raw: 'wéi', spoken: 'wèi' },
      和: { raw: 'huò', spoken: 'hé' },
      给: { raw: 'jǐ', spoken: 'gěi' },
      没: { raw: 'mò', spoken: 'méi' },
      要: { raw: 'yāo', spoken: 'yào' },
      干: { raw: 'gān', spoken: 'gàn' },
      把: { raw: 'bà', spoken: 'bǎ' },
      乐: { raw: 'Lè', spoken: 'lè' },
      觉: { raw: 'jiào', spoken: 'jué' },
      只: { raw: 'zhī', spoken: 'zhǐ' },
      好: { raw: 'hào', spoken: 'hǎo' },
      少: { raw: 'shào', spoken: 'shǎo' },
      地: { raw: 'dì', spoken: 'de' }
    };

    for (const [hanzi, { raw, spoken }] of Object.entries(expectedMap)) {
      expect(resolveSpokenPinyin(hanzi, raw)).toBe(spoken);
    }

    expect(getAlternateSpokenReadings('还').length).toBeGreaterThan(0);
  });

  test('computes deterministic 3rd-tone, 不, and 一 tone-sandhi rules', () => {
    // 3rd + 3rd tone sandhi
    const nihao = computeToneSandhi('你好', 'nǐ hǎo');
    expect(nihao.hasSandhi).toBe(true);
    expect(nihao.spokenPinyin).toBe('ní hǎo');
    expect(nihao.ruleLabel).toContain('3rd-tone');

    expect(computeToneSandhi('很好', 'hěn hǎo').spokenPinyin).toBe('hén hǎo');
    expect(computeToneSandhi('所以', 'suǒ yǐ').spokenPinyin).toBe('suó yǐ');

    // 不 (bù -> bú before 4th tone)
    const budui = computeToneSandhi('不对', 'bù duì');
    expect(budui.hasSandhi).toBe(true);
    expect(budui.spokenPinyin).toBe('bú duì');

    expect(computeToneSandhi('不是', 'bù shì').spokenPinyin).toBe('bú shì');
    expect(computeToneSandhi('不好', 'bù hǎo').hasSandhi).toBe(false);

    // 一 (yī -> yí before 4th tone; yī -> yì before 1st/2nd/3rd tone)
    const yige = computeToneSandhi('一个', 'yī gè');
    expect(yige.hasSandhi).toBe(true);
    expect(yige.spokenPinyin).toBe('yí gè');

    const yitian = computeToneSandhi('一天', 'yī tiān');
    expect(yitian.hasSandhi).toBe(true);
    expect(yitian.spokenPinyin).toBe('yì tiān');

    // Ordinals & non-sandhi phrases stay untouched
    expect(computeToneSandhi('第一', 'dì yī').hasSandhi).toBe(false);
    expect(computeToneSandhi('中国', 'zhōng guó').hasSandhi).toBe(false);
  });
});

describe('Phase 67 — Speak-Along Shadowing Coach Engine', () => {
  const sampleTokens = [
    { token: '你好', pinyin: 'nǐ hǎo' },
    { token: '朋友', pinyin: 'péng you' }
  ];

  test('scores syllable-level match, close, and retry states accurately', () => {
    const perfect = scoreSpokenLine(sampleTokens, '你好朋友', 90);
    expect(perfect.clarityPercent).toBeGreaterThanOrEqual(95);
    expect(perfect.syllables.every((s) => s.status === 'match')).toBe(true);
    expect(perfect.syllables[0].spokenPinyin).toBe('ní');
    expect(perfect.retryTokens).toEqual([]);

    // Partial recognition with a homophone/near syllable and missing syllable
    const partial = scoreSpokenLine(
      sampleTokens,
      '你好棚',
      undefined,
      (ch) => (ch === '棚' ? 'péng' : '')
    );
    expect(partial.matchedCount).toBe(2);
    expect(partial.closeCount).toBe(1);
    expect(partial.retryCount).toBe(1);
    expect(partial.clarityPercent).toBeGreaterThan(55);
    expect(partial.clarityPercent).toBeLessThan(85);
    expect(partial.retryTokens).toContain('朋友');

    // Pinyin input with wrong tone marks -> 'close'
    const wrongTonePinyin = scoreSpokenLine(sampleTokens, 'nī hǎo pēng you');
    expect(wrongTonePinyin.syllables[0].status).toBe('close');
    expect(wrongTonePinyin.syllables[1].status).toBe('match');
  });

  test('handles graceful mic-denied fallback and revokes Object URLs without leaks', async () => {
    const revoked: string[] = [];
    let nextResult: SpeechSessionResult = {
      recognizedText: '你好朋友',
      audioBlob: null,
      audioUrl: 'blob:linguaplay-clip-1',
      pitchScore: 88,
      pitchFeedback: 'Strong contour.',
      recognitionSupported: true,
      micDenied: false,
      fallbackReason: null
    };

    const mockProvider: SpeechInputProvider = {
      isRecordingSupported: () => true,
      isRecognitionSupported: () => true,
      start: async (opts) => {
        if (!nextResult.micDenied) {
          opts?.onInterimTranscript?.('你好');
        }
      },
      stop: async () => nextResult,
      cancel: () => {}
    };

    const coach = new SpeakAlongCoach({
      provider: mockProvider,
      revokeObjectUrl: (url) => revoked.push(url)
    });

    coach.setTargetLine({
      id: 1,
      text: '你好朋友',
      translation: 'Hello friend',
      start: 0,
      end: 2,
      tokens: sampleTokens
    });

    // Recording 1 -> produces blob:linguaplay-clip-1
    await coach.startRecording();
    expect(coach.getSnapshot().status).toBe('recording');
    expect(coach.getSnapshot().interimTranscript).toBe('你好');
    const score1 = await coach.stopRecording();
    expect(score1?.clarityPercent).toBeGreaterThanOrEqual(90);
    expect(coach.getSnapshot().recordedAudioUrl).toBe('blob:linguaplay-clip-1');

    // Recording 2 -> must revoke clip 1 before/when starting next recording
    nextResult = {
      ...nextResult,
      audioUrl: 'blob:linguaplay-clip-2'
    };
    await coach.startRecording();
    expect(revoked).toContain('blob:linguaplay-clip-1');
    await coach.stopRecording();
    expect(coach.getSnapshot().recordedAudioUrl).toBe('blob:linguaplay-clip-2');

    // Dispose -> must revoke clip 2 cleanly
    coach.dispose();
    expect(revoked).toContain('blob:linguaplay-clip-2');
    expect(coach.getSnapshot().recordedAudioUrl).toBeNull();

    // Graceful mic-denied fallback
    nextResult = {
      recognizedText: '',
      audioBlob: null,
      audioUrl: null,
      pitchScore: null,
      pitchFeedback: null,
      recognitionSupported: false,
      micDenied: true,
      fallbackReason: 'Microphone permission was declined.'
    };
    await coach.startRecording();
    const deniedScore = await coach.stopRecording();
    expect(deniedScore).toBeNull();
    expect(coach.getSnapshot().status).toBe('fallback');
    expect(coach.getSnapshot().micDenied).toBe(true);
    expect(coach.getSnapshot().fallbackMessage).toContain('declined');
  });
});
