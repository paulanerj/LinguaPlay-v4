/**
 * PURPOSE: Phase 67 — Speak-Along Shadowing Coach Engine (Zero DOM, Strictly Lazy-Loaded).
 * WHY THIS EXISTS: Provides a deterministic shadowing state machine, mockable SpeechInputProvider
 *                  (browser MediaRecorder + Web SpeechRecognition zh-CN + acoustic pitchTracker.ts
 *                  with calm mic-denied/unsupported fallbacks), syllable-level alignment & scoring,
 *                  and leak-free Object URL lifecycle management.
 */

import { detectPitchHz, evaluatePitchSamples, type PitchSample } from './pitchTracker.ts';
import { computeToneSandhi, type ToneSandhiResult } from './spokenPinyinEngine.ts';
import { detectSyllableTone, type MandarinTone } from './toneContour.ts';
import { extractHanziChars } from './sharedUtils.ts';

export type SyllableStatus = 'match' | 'close' | 'retry';

export type SpeakCoachStatus =
  | 'idle'
  | 'listening-native'
  | 'recording'
  | 'evaluating'
  | 'feedback'
  | 'comparing'
  | 'fallback';

export interface SpeakTargetToken {
  token: string;
  pinyin: string;
}

export interface ScoredSyllable {
  hanzi: string;
  citationPinyin: string;
  spokenPinyin: string;
  tone: MandarinTone;
  status: SyllableStatus;
  tokenIndex: number;
}

export interface SpokenLineScore {
  clarityPercent: number;
  syllables: ScoredSyllable[];
  matchedCount: number;
  closeCount: number;
  retryCount: number;
  retryTokens: string[];
  summary: string;
  pitchScore: number | null;
}

export interface SpeechSessionOptions {
  lang?: string;
  targetPinyin?: string;
  onInterimTranscript?: (text: string) => void;
}

export interface SpeechSessionResult {
  recognizedText: string;
  audioBlob: Blob | null;
  audioUrl: string | null;
  pitchScore: number | null;
  pitchFeedback: string | null;
  recognitionSupported: boolean;
  micDenied: boolean;
  fallbackReason: string | null;
}

export interface SpeechInputProvider {
  isRecordingSupported(): boolean;
  isRecognitionSupported(): boolean;
  start(options?: SpeechSessionOptions): Promise<void>;
  stop(): Promise<SpeechSessionResult>;
  cancel(): void;
}

export interface SpeakCoachTargetLine {
  id: number;
  text: string;
  translation: string;
  start: number;
  end: number;
  tokens: SpeakTargetToken[];
  sandhi: ToneSandhiResult;
}

export interface SpeakCoachSnapshot {
  status: SpeakCoachStatus;
  speed: 0.75 | 1.0;
  targetLine: SpeakCoachTargetLine | null;
  interimTranscript: string;
  recognizedText: string;
  recordedAudioUrl: string | null;
  score: SpokenLineScore | null;
  pitchFeedback: string | null;
  fallbackMessage: string | null;
  micDenied: boolean;
  recognitionSupported: boolean;
  recordingSupported: boolean;
}

const TONE_STRIP_MAP: Record<string, string> = {
  ā: 'a', á: 'a', ǎ: 'a', à: 'a',
  ē: 'e', é: 'e', ě: 'e', è: 'e',
  ī: 'i', í: 'i', ǐ: 'i', ì: 'i',
  ō: 'o', ó: 'o', ǒ: 'o', ò: 'o',
  ū: 'u', ú: 'u', ǔ: 'u', ù: 'u',
  ǖ: 'ü', ǘ: 'ü', ǚ: 'ü', ǜ: 'ü'
};

/**
 * Strips Mandarin tone diacritics and numeric tone suffixes from a pinyin syllable.
 */
export function stripPinyinTone(syllable: string): string {
  return (syllable || '')
    .toLowerCase()
    .replace(/[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/g, (ch) => TONE_STRIP_MAP[ch] || ch)
    .replace(/[1-5]$/g, '')
    .replace(/v/g, 'ü')
    .replace(/[^a-zü]/g, '');
}

interface ExpandedTargetSyllable {
  hanzi: string;
  citationPinyin: string;
  spokenPinyin: string;
  basePinyin: string;
  tone: MandarinTone;
  tokenIndex: number;
  parentToken: string;
}

/**
 * Expands subtitle tokens into per-character syllables with citation & spoken tone-sandhi pinyin.
 */
export function expandTargetTokensToSyllables(
  targetTokens: SpeakTargetToken[]
): { syllables: ExpandedTargetSyllable[]; sandhi: ToneSandhiResult } {
  const rawChars: Array<{ hanzi: string; citationPinyin: string; tokenIndex: number; parentToken: string }> = [];

  targetTokens.forEach((item, tokenIndex) => {
    const hanziChars = extractHanziChars(item.token);
    if (hanziChars.length === 0) return;
    const pyParts = (item.pinyin || '')
      .trim()
      .split(/[\s']+/)
      .filter(Boolean);

    hanziChars.forEach((ch, idx) => {
      rawChars.push({
        hanzi: ch,
        citationPinyin: pyParts[idx] || pyParts[0] || '',
        tokenIndex,
        parentToken: item.token
      });
    });
  });

  if (rawChars.length === 0) {
    return {
      syllables: [],
      sandhi: { hasSandhi: false, spokenPinyin: '' }
    };
  }

  const fullHanzi = rawChars.map((c) => c.hanzi).join('');
  const fullCitationPinyin = rawChars.map((c) => c.citationPinyin || '·').join(' ');
  const sandhi = computeToneSandhi(fullHanzi, fullCitationPinyin);
  const spokenParts = sandhi.spokenPinyin.split(/\s+/);

  const syllables: ExpandedTargetSyllable[] = rawChars.map((c, idx) => {
    const spokenPinyin = spokenParts[idx] && spokenParts[idx] !== '·' ? spokenParts[idx] : c.citationPinyin;
    return {
      hanzi: c.hanzi,
      citationPinyin: c.citationPinyin,
      spokenPinyin,
      basePinyin: stripPinyinTone(spokenPinyin || c.citationPinyin),
      tone: detectSyllableTone(spokenPinyin || c.citationPinyin),
      tokenIndex: c.tokenIndex,
      parentToken: c.parentToken
    };
  });

  return { syllables, sandhi };
}

/**
 * Longest-common-subsequence indices for resilient Hanzi alignment.
 */
function computeLcsMatchedIndices(target: string[], spoken: string[]): Set<number> {
  const m = target.length;
  const n = spoken.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (target[i] === spoken[j]) {
        dp[i][j] = 1 + dp[i + 1][j + 1];
      } else {
        dp[i][j] = Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
  }

  const matched = new Set<number>();
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (target[i] === spoken[j]) {
      matched.add(i);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return matched;
}

function isNearPinyinMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  // Common Mandarin learner confusions (zh/z, ch/c, sh/s, n/ng, j/q/x)
  const norm = (s: string) =>
    s
      .replace(/^zh/, 'z')
      .replace(/^ch/, 'c')
      .replace(/^sh/, 's')
      .replace(/ng$/, 'n');
  return norm(a) === norm(b);
}

/**
 * Aligns recognized Mandarin Hanzi or Pinyin transcript against target subtitle tokens,
 * returning per-syllable match/close/retry diagnostics and an encouraging clarity score (0–100%).
 */
export function scoreSpokenLine(
  targetTokens: SpeakTargetToken[],
  recognizedText: string,
  pitchScore?: number | null,
  lookupPinyin?: (hanzi: string) => string
): SpokenLineScore {
  const { syllables } = expandTargetTokensToSyllables(targetTokens);
  const cleanPitch =
    typeof pitchScore === 'number' && Number.isFinite(pitchScore) && pitchScore > 0
      ? Math.max(0, Math.min(100, Math.round(pitchScore)))
      : null;

  if (syllables.length === 0) {
    return {
      clarityPercent: 0,
      syllables: [],
      matchedCount: 0,
      closeCount: 0,
      retryCount: 0,
      retryTokens: [],
      summary: 'Select a Mandarin subtitle line to practice speaking.',
      pitchScore: cleanPitch
    };
  }

  const trimmed = (recognizedText || '').trim();
  const spokenHanzi = extractHanziChars(trimmed);
  const isPinyinInput = spokenHanzi.length === 0 && /[a-zA-Zāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/.test(trimmed);

  const scored: ScoredSyllable[] = [];

  if (spokenHanzi.length > 0) {
    const targetChars = syllables.map((s) => s.hanzi);
    const lcsMatched = computeLcsMatchedIndices(targetChars, spokenHanzi);
    const spokenPinyins = spokenHanzi.map((ch) =>
      lookupPinyin ? stripPinyinTone(lookupPinyin(ch)) : ''
    );

    syllables.forEach((syl, idx) => {
      let status: SyllableStatus = 'retry';
      if (lcsMatched.has(idx)) {
        // Exact Hanzi match; flag as 'close' only if acoustic pitch tracker strongly flags tone drift
        status = cleanPitch !== null && cleanPitch < 50 ? 'close' : 'match';
      } else {
        // Check nearby window for homophone / near-syllable match
        const ratioPos = Math.round((idx / Math.max(1, syllables.length)) * spokenHanzi.length);
        const startWin = Math.max(0, ratioPos - 2);
        const endWin = Math.min(spokenHanzi.length - 1, ratioPos + 2);
        for (let k = startWin; k <= endWin; k++) {
          const spBase = spokenPinyins[k];
          if (spBase && syl.basePinyin && isNearPinyinMatch(spBase, syl.basePinyin)) {
            status = 'close';
            break;
          }
        }
      }

      scored.push({
        hanzi: syl.hanzi,
        citationPinyin: syl.citationPinyin,
        spokenPinyin: syl.spokenPinyin,
        tone: syl.tone,
        status,
        tokenIndex: syl.tokenIndex
      });
    });
  } else if (isPinyinInput) {
    const spokenSyllables = trimmed
      .toLowerCase()
      .split(/[\s',.!?;:，。！？；：]+/)
      .filter(Boolean);
    const spokenBases = spokenSyllables.map(stripPinyinTone);
    const targetBases = syllables.map((s) => s.basePinyin);
    const lcsBaseMatched = computeLcsMatchedIndices(targetBases, spokenBases);

    syllables.forEach((syl, idx) => {
      let status: SyllableStatus = 'retry';
      const alignedSpoken = spokenSyllables[idx] || '';
      const targetSpokenLower = (syl.spokenPinyin || syl.citationPinyin).toLowerCase();
      const targetCitationLower = syl.citationPinyin.toLowerCase();

      if (
        alignedSpoken &&
        (alignedSpoken === targetSpokenLower || alignedSpoken === targetCitationLower)
      ) {
        status = cleanPitch !== null && cleanPitch < 50 ? 'close' : 'match';
      } else if (lcsBaseMatched.has(idx)) {
        // Base syllable matched; verify whether tone mark was explicitly provided and matched
        const matchingSpoken = spokenSyllables.find((s) => stripPinyinTone(s) === syl.basePinyin) || '';
        const spokenTone = detectSyllableTone(matchingSpoken);
        const hasToneMark = /[āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ1-4]/.test(matchingSpoken);
        if (!hasToneMark || spokenTone === syl.tone) {
          status = 'match';
        } else {
          status = 'close';
        }
      } else {
        const nearby = spokenBases.slice(Math.max(0, idx - 1), Math.min(spokenBases.length, idx + 2));
        if (nearby.some((b) => isNearPinyinMatch(b, syl.basePinyin))) {
          status = 'close';
        }
      }

      scored.push({
        hanzi: syl.hanzi,
        citationPinyin: syl.citationPinyin,
        spokenPinyin: syl.spokenPinyin,
        tone: syl.tone,
        status,
        tokenIndex: syl.tokenIndex
      });
    });
  } else {
    // Empty recognition transcript (e.g., mic silent or browser lacked speech recognition)
    syllables.forEach((syl) => {
      scored.push({
        hanzi: syl.hanzi,
        citationPinyin: syl.citationPinyin,
        spokenPinyin: syl.spokenPinyin,
        tone: syl.tone,
        status: cleanPitch !== null && cleanPitch >= 72 ? 'close' : 'retry',
        tokenIndex: syl.tokenIndex
      });
    });
  }

  let matchedCount = 0;
  let closeCount = 0;
  let retryCount = 0;
  const weakTokens: string[] = [];

  scored.forEach((s, idx) => {
    if (s.status === 'match') matchedCount++;
    else if (s.status === 'close') closeCount++;
    else retryCount++;

    if (s.status !== 'match') {
      const parent = syllables[idx]?.parentToken || s.hanzi;
      if (parent && !weakTokens.includes(parent)) {
        weakTokens.push(parent);
      }
    }
  });

  const textScore = ((matchedCount + closeCount * 0.65) / syllables.length) * 100;
  const blended =
    cleanPitch !== null && trimmed.length > 0
      ? textScore * 0.8 + cleanPitch * 0.2
      : trimmed.length === 0 && cleanPitch !== null
        ? cleanPitch
        : textScore;
  const clarityPercent = Math.max(0, Math.min(100, Math.round(blended)));

  let summary = '';
  if (!trimmed && cleanPitch !== null) {
    summary = `${clarityPercent}% tone contour match · Play Native → Me to compare by ear.`;
  } else if (!trimmed) {
    summary = 'No speech detected — tap Speak and read the line aloud clearly.';
  } else if (clarityPercent >= 90 && weakTokens.length === 0) {
    summary = `${clarityPercent}% clear · Crisp Mandarin tones and natural rhythm.`;
  } else if (clarityPercent >= 75) {
    const focus = weakTokens.slice(0, 2).join('、');
    summary = focus
      ? `${clarityPercent}% clear · Check tones on: ${focus}`
      : `${clarityPercent}% clear · Strong delivery — compare Native → Me to polish.`;
  } else {
    const focus = weakTokens.slice(0, 3).join('、');
    summary = focus
      ? `${clarityPercent}% clear · Practice: ${focus} (try 0.75× Native)`
      : `${clarityPercent}% clear · Listen at 0.75× and repeat once more.`;
  }

  return {
    clarityPercent,
    syllables: scored,
    matchedCount,
    closeCount,
    retryCount,
    retryTokens: weakTokens.slice(0, 3),
    summary,
    pitchScore: cleanPitch
  };
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal?: boolean;
    0?: { transcript?: string };
  }>;
}

function getSpeechRecognitionCtor(): (new () => SpeechRecognitionLike) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as Record<string, unknown>;
  const ctor = (win.SpeechRecognition || win.webkitSpeechRecognition) as
    | (new () => SpeechRecognitionLike)
    | undefined;
  return typeof ctor === 'function' ? ctor : null;
}

/**
 * Production browser SpeechInputProvider combining MediaRecorder (for Native vs. Me playback),
 * Web SpeechRecognition (zh-CN), and pitchTracker.ts acoustic F0 contour analysis.
 */
export class BrowserSpeechInputProvider implements SpeechInputProvider {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private recognition: SpeechRecognitionLike | null = null;
  private audioCtx: AudioContext | null = null;
  private pitchTimer: ReturnType<typeof setInterval> | null = null;
  private pitchSamples: PitchSample[] = [];
  private targetPinyin = '';
  private recognizedText = '';
  private micDenied = false;
  private fallbackReason: string | null = null;

  isRecordingSupported(): boolean {
    return (
      typeof navigator !== 'undefined' &&
      Boolean(navigator.mediaDevices?.getUserMedia) &&
      typeof MediaRecorder !== 'undefined'
    );
  }

  isRecognitionSupported(): boolean {
    return getSpeechRecognitionCtor() !== null;
  }

  async start(options?: SpeechSessionOptions): Promise<void> {
    this.cleanupResources();
    this.chunks = [];
    this.pitchSamples = [];
    this.recognizedText = '';
    this.micDenied = false;
    this.fallbackReason = null;
    this.targetPinyin = options?.targetPinyin || '';

    // 1. Request microphone for recording + live F0 pitch contour sampling
    if (this.isRecordingSupported()) {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        try {
          this.recorder = new MediaRecorder(this.stream);
          this.recorder.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) this.chunks.push(ev.data);
          };
          this.recorder.start();
        } catch {
          this.recorder = null;
        }

        // Start lightweight acoustic pitch sampling via pitchTracker.ts
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
          if (AudioCtx && this.stream) {
            this.audioCtx = new AudioCtx();
            const source = this.audioCtx.createMediaStreamSource(this.stream);
            const analyser = this.audioCtx.createAnalyser();
            analyser.fftSize = 2048;
            source.connect(analyser);
            const buf = new Float32Array(analyser.fftSize);
            const startedAt = Date.now();
            this.pitchTimer = setInterval(() => {
              if (!this.audioCtx) return;
              analyser.getFloatTimeDomainData(buf);
              const { hz, rms } = detectPitchHz(buf, this.audioCtx.sampleRate);
              this.pitchSamples.push({ timeMs: Date.now() - startedAt, hz, rms });
            }, 65);
          }
        } catch {
          // Pitch tracker is optional enhancement; never fails recording
        }
      } catch (err) {
        const name = err instanceof Error ? err.name : '';
        this.micDenied = name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError';
        this.fallbackReason = this.micDenied
          ? 'Microphone permission was declined. Allow mic access to record, or use Play Native (0.75× / 1.0×) to practice listening and repeating.'
          : 'No microphone was detected on this device. You can still use Play Native (0.75× / 1.0×) to shadow aloud.';
        return;
      }
    } else {
      this.fallbackReason =
        'Audio recording is unavailable in this browser. Practice with Play Native (0.75× / 1.0×) and shadow aloud.';
    }

    // 2. Start Web SpeechRecognition (zh-CN) when available
    const RecCtor = getSpeechRecognitionCtor();
    if (RecCtor) {
      try {
        const rec = new RecCtor();
        rec.lang = options?.lang || 'zh-CN';
        rec.continuous = true;
        rec.interimResults = true;
        rec.maxAlternatives = 1;
        rec.onresult = (event) => {
          let combined = '';
          for (let i = 0; i < event.results.length; i++) {
            const seg = event.results[i]?.[0]?.transcript || '';
            combined += seg;
          }
          this.recognizedText = combined.trim();
          options?.onInterimTranscript?.(this.recognizedText);
        };
        rec.onerror = (ev) => {
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            this.micDenied = true;
            this.fallbackReason =
              'Speech recognition permission was declined. You can still record and compare Native → Me audio.';
          }
        };
        rec.start();
        this.recognition = rec;
      } catch {
        this.recognition = null;
      }
    } else if (!this.fallbackReason) {
      this.fallbackReason =
        'Live Mandarin speech recognition is not supported in this browser — your voice clip is still recorded for Native → Me comparison.';
    }
  }

  async stop(): Promise<SpeechSessionResult> {
    if (this.recognition) {
      try {
        this.recognition.stop();
      } catch {
        // ignore stop error
      }
      this.recognition = null;
    }

    let audioBlob: Blob | null = null;
    let audioUrl: string | null = null;

    if (this.recorder && this.recorder.state !== 'inactive') {
      audioBlob = await new Promise<Blob | null>((resolve) => {
        const rec = this.recorder;
        if (!rec) {
          resolve(null);
          return;
        }
        const finalize = () => {
          if (this.chunks.length > 0) {
            resolve(new Blob(this.chunks, { type: rec.mimeType || 'audio/webm' }));
          } else {
            resolve(null);
          }
        };
        rec.onstop = finalize;
        try {
          rec.stop();
        } catch {
          finalize();
        }
      });
      if (audioBlob && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
        audioUrl = URL.createObjectURL(audioBlob);
      }
    }

    let pitchScore: number | null = null;
    let pitchFeedback: string | null = null;
    if (this.pitchSamples.length >= 4 && this.targetPinyin) {
      const report = evaluatePitchSamples(this.pitchSamples, this.targetPinyin);
      if (report.voicedFrames >= 4 && report.toneScore > 0) {
        pitchScore = report.toneScore;
        pitchFeedback = report.feedback;
      }
    }

    const result: SpeechSessionResult = {
      recognizedText: this.recognizedText,
      audioBlob,
      audioUrl,
      pitchScore,
      pitchFeedback,
      recognitionSupported: this.isRecognitionSupported(),
      micDenied: this.micDenied,
      fallbackReason: this.fallbackReason
    };

    this.cleanupResources();
    return result;
  }

  cancel(): void {
    if (this.recognition) {
      try {
        this.recognition.abort();
      } catch {
        // ignore
      }
      this.recognition = null;
    }
    if (this.recorder && this.recorder.state !== 'inactive') {
      try {
        this.recorder.stop();
      } catch {
        // ignore
      }
    }
    this.cleanupResources();
  }

  private cleanupResources() {
    if (this.pitchTimer) {
      clearInterval(this.pitchTimer);
      this.pitchTimer = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      this.stream = null;
    }
    this.recorder = null;
  }
}

export interface SpeakAlongCoachOptions {
  provider?: SpeechInputProvider;
  revokeObjectUrl?: (url: string) => void;
  lookupPinyin?: (hanzi: string) => string;
}

/**
 * Pure zero-DOM Speak-Along Shadowing Coach state machine.
 */
export class SpeakAlongCoach {
  private provider: SpeechInputProvider;
  private revokeObjectUrl: (url: string) => void;
  private lookupPinyin?: (hanzi: string) => string;
  private listeners = new Set<(snapshot: SpeakCoachSnapshot) => void>();

  private status: SpeakCoachStatus = 'idle';
  private speed: 0.75 | 1.0 = 1.0;
  private targetLine: SpeakCoachTargetLine | null = null;
  private interimTranscript = '';
  private recognizedText = '';
  private recordedAudioUrl: string | null = null;
  private score: SpokenLineScore | null = null;
  private pitchFeedback: string | null = null;
  private fallbackMessage: string | null = null;
  private micDenied = false;

  constructor(options?: SpeakAlongCoachOptions) {
    this.provider = options?.provider ?? new BrowserSpeechInputProvider();
    this.revokeObjectUrl =
      options?.revokeObjectUrl ??
      ((url: string) => {
        if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      });
    this.lookupPinyin = options?.lookupPinyin;
  }

  setProvider(provider: SpeechInputProvider) {
    this.provider.cancel();
    this.provider = provider;
    this.emit();
  }

  subscribe(listener: (snapshot: SpeakCoachSnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): SpeakCoachSnapshot {
    return {
      status: this.status,
      speed: this.speed,
      targetLine: this.targetLine,
      interimTranscript: this.interimTranscript,
      recognizedText: this.recognizedText,
      recordedAudioUrl: this.recordedAudioUrl,
      score: this.score,
      pitchFeedback: this.pitchFeedback,
      fallbackMessage: this.fallbackMessage,
      micDenied: this.micDenied,
      recognitionSupported: this.provider.isRecognitionSupported(),
      recordingSupported: this.provider.isRecordingSupported()
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  private revokeRecordedAudio() {
    if (this.recordedAudioUrl) {
      try {
        this.revokeObjectUrl(this.recordedAudioUrl);
      } catch {
        // Ignore revoke error in non-browser test envs
      }
      this.recordedAudioUrl = null;
    }
  }

  setSpeed(speed: 0.75 | 1.0) {
    if (this.speed === speed) return;
    this.speed = speed;
    this.emit();
  }

  toggleSpeed(): 0.75 | 1.0 {
    const next: 0.75 | 1.0 = this.speed === 1.0 ? 0.75 : 1.0;
    this.setSpeed(next);
    return next;
  }

  setStatus(status: SpeakCoachStatus) {
    this.status = status;
    this.emit();
  }

  setTargetLine(line: {
    id: number;
    text: string;
    translation: string;
    start: number;
    end: number;
    tokens: SpeakTargetToken[];
  }) {
    this.provider.cancel();
    this.revokeRecordedAudio();
    const { sandhi } = expandTargetTokensToSyllables(line.tokens);
    this.targetLine = {
      ...line,
      sandhi
    };
    this.status = 'idle';
    this.interimTranscript = '';
    this.recognizedText = '';
    this.score = null;
    this.pitchFeedback = null;
    this.fallbackMessage = null;
    this.micDenied = false;
    this.emit();
  }

  async startRecording(): Promise<void> {
    if (!this.targetLine) return;
    this.revokeRecordedAudio();
    this.interimTranscript = '';
    this.recognizedText = '';
    this.score = null;
    this.pitchFeedback = null;
    this.fallbackMessage = null;
    this.micDenied = false;
    this.status = 'recording';
    this.emit();

    const targetPinyin = this.targetLine.sandhi.spokenPinyin || this.targetLine.tokens.map((t) => t.pinyin).join(' ');

    try {
      await this.provider.start({
        lang: 'zh-CN',
        targetPinyin,
        onInterimTranscript: (interim) => {
          this.interimTranscript = interim;
          this.emit();
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Microphone unavailable.';
      this.micDenied = /denied|notallowed|permission/i.test(msg);
      this.fallbackMessage = this.micDenied
        ? 'Microphone permission was declined. Allow mic access to record, or continue with Listen & Repeat at 0.75× / 1.0×.'
        : msg;
      this.status = 'fallback';
      this.emit();
    }
  }

  async stopRecording(): Promise<SpokenLineScore | null> {
    if (this.status !== 'recording') return this.score;
    this.status = 'evaluating';
    this.emit();

    try {
      const result = await this.provider.stop();
      this.revokeRecordedAudio();
      this.recordedAudioUrl = result.audioUrl;
      this.recognizedText = result.recognizedText || this.interimTranscript;
      this.pitchFeedback = result.pitchFeedback;
      this.micDenied = result.micDenied;
      this.fallbackMessage = result.fallbackReason;

      if (result.micDenied && !this.recognizedText && !this.recordedAudioUrl) {
        this.status = 'fallback';
        this.score = null;
        this.emit();
        return null;
      }

      if (this.targetLine) {
        this.score = scoreSpokenLine(
          this.targetLine.tokens,
          this.recognizedText,
          result.pitchScore,
          this.lookupPinyin
        );
      }

      this.status = result.fallbackReason && !this.recognizedText && !this.recordedAudioUrl ? 'fallback' : 'feedback';
      this.emit();
      return this.score;
    } catch (err) {
      this.fallbackMessage =
        err instanceof Error
          ? err.message
          : 'Could not process recording. Practice with Play Native (0.75× / 1.0×) and try again.';
      this.status = 'fallback';
      this.emit();
      return null;
    }
  }

  dispose() {
    this.provider.cancel();
    this.revokeRecordedAudio();
    this.status = 'idle';
    this.interimTranscript = '';
    this.recognizedText = '';
    this.score = null;
    this.pitchFeedback = null;
    this.fallbackMessage = null;
    this.emit();
  }
}
