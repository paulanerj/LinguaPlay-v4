/**
 * PURPOSE: Real Acoustic Pitch Tracker (F0) & Chao Tone Accuracy Diagnostics (Phase 13).
 * WHY THIS EXISTS: Extracts fundamental frequency (F0) from live microphone time-domain
 *                  audio via normalized autocorrelation (YIN-inspired), maps it to the
 *                  speaker-independent Chao 5-level pitch scale, overlays it against the
 *                  reference Mandarin tone contour, and computes an honest Tone Match %.
 */

import { MandarinTone, parsePinyinTones } from './toneContour.ts';

export interface PitchSample {
  timeMs: number;
  hz: number | null;
  rms: number;
}

export interface PitchDiagnosticReport {
  voicedFrames: number;
  toneScore: number; // 0..100
  chaoPoints: number[]; // Resampled 1..5 Chao pitch levels across utterance
  feedback: string;
  svgOverlay: string;
}

/**
 * Estimates fundamental frequency (Hz) from a time-domain Float32Array audio buffer.
 * Returns null for silence or unvoiced consonants/noise.
 */
export function detectPitchHz(buffer: Float32Array, sampleRate: number): { hz: number | null; rms: number } {
  const size = buffer.length;
  let sumSq = 0;
  for (let i = 0; i < size; i++) {
    sumSq += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(sumSq / size);

  // Silence gate
  if (rms < 0.015) {
    return { hz: null, rms };
  }

  // Human Mandarin vocal F0 range: 85 Hz (low male) to 420 Hz (high female)
  const minLag = Math.max(16, Math.floor(sampleRate / 420));
  const maxLag = Math.min(Math.floor(size / 2), Math.floor(sampleRate / 85));
  if (maxLag <= minLag) return { hz: null, rms };

  // YIN difference function + cumulative mean normalized difference (CMND)
  const diff = new Float32Array(maxLag + 1);
  for (let tau = 1; tau <= maxLag; tau++) {
    let sum = 0;
    const limit = size - tau;
    for (let i = 0; i < limit; i++) {
      const d = buffer[i] - buffer[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndArr = new Float32Array(maxLag + 1);
  cmndArr[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxLag; tau++) {
    runningSum += diff[tau];
    cmndArr[tau] = runningSum === 0 ? 1 : (diff[tau] * tau) / runningSum;
  }

  // Pick the FIRST local minimum below threshold to prevent octave-halving errors
  let bestLag = -1;
  for (let tau = minLag; tau <= maxLag; tau++) {
    if (cmndArr[tau] < 0.22) {
      while (tau + 1 <= maxLag && cmndArr[tau + 1] < cmndArr[tau]) {
        tau++;
      }
      bestLag = tau;
      break;
    }
  }

  if (bestLag === -1) {
    return { hz: null, rms };
  }

  // Parabolic interpolation around bestLag for sub-sample accuracy
  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const s0 = diff[bestLag - 1];
    const s1 = diff[bestLag];
    const s2 = diff[bestLag + 1];
    const denom = 2 * (s0 - 2 * s1 + s2);
    if (Math.abs(denom) > 1e-6) {
      refinedLag = bestLag + (s0 - s2) / denom;
    }
  }

  const hz = sampleRate / refinedLag;
  if (!Number.isFinite(hz) || hz < 85 || hz > 420) {
    return { hz: null, rms };
  }
  return { hz, rms };
}

/**
 * Generates ideal Chao 5-level pitch curve (1..5) for a sequence of Mandarin tones.
 */
function buildTargetChaoCurve(tones: MandarinTone[], pointCount: number): number[] {
  if (tones.length === 0 || pointCount <= 0) return [];
  const curve: number[] = [];

  for (let i = 0; i < pointCount; i++) {
    const pos = (i / Math.max(1, pointCount - 1)) * tones.length;
    const idx = Math.min(tones.length - 1, Math.floor(pos));
    const localT = Math.min(1, Math.max(0, pos - idx));
    const tone = tones[idx];

    let level = 3.0;
    switch (tone) {
      case 1:
        level = 4.8; // 55 high flat
        break;
      case 2:
        level = 2.6 + localT * 2.2; // 35 rising
        break;
      case 3:
        // 214 dipping contour
        level = localT < 0.55 ? 2.4 - (localT / 0.55) * 1.3 : 1.1 + ((localT - 0.55) / 0.45) * 2.1;
        break;
      case 4:
        level = 4.9 - localT * 3.7; // 51 sharp fall
        break;
      case 5:
      default:
        level = 3.0;
        break;
    }
    curve.push(level);
  }

  return curve;
}

/**
 * Normalizes raw Hz pitch samples into speaker-independent Chao 1..5 levels
 * and evaluates tone contour alignment against the target pinyin.
 */
export function evaluatePitchSamples(
  samples: PitchSample[],
  targetPinyin: string
): PitchDiagnosticReport {
  const voicedHz = samples
    .map((s) => s.hz)
    .filter((hz): hz is number => hz !== null && hz >= 85 && hz <= 420);

  const syllables = parsePinyinTones(targetPinyin);
  const tones = syllables.map((s) => s.tone);

  if (voicedHz.length < 4) {
    return {
      voicedFrames: voicedHz.length,
      toneScore: 0,
      chaoPoints: [],
      feedback: 'Voice signal was too brief or quiet — speak clearly closer to the mic and try again.',
      svgOverlay: ''
    };
  }

  // Median-3 smoothing to suppress octave outliers
  const smoothed: number[] = voicedHz.map((v, i, arr) => {
    const window = [arr[Math.max(0, i - 1)], v, arr[Math.min(arr.length - 1, i + 1)]].sort(
      (a, b) => a - b
    );
    return window[1];
  });

  // Convert Hz to semitones relative to speaker's own 10th–90th percentile vocal span
  const semitones = smoothed.map((hz) => 12 * Math.log2(hz / 100));
  const sortedSt = [...semitones].sort((a, b) => a - b);
  const p10 = sortedSt[Math.floor(sortedSt.length * 0.1)] ?? sortedSt[0];
  const p90 = sortedSt[Math.floor(sortedSt.length * 0.9)] ?? sortedSt[sortedSt.length - 1];
  const span = Math.max(4.5, p90 - p10); // Minimum 4.5 semitones prevents exaggerating flat speech

  // Resample to 28 evenly spaced points
  const RESAMPLE_N = 28;
  const chaoPoints: number[] = [];
  for (let i = 0; i < RESAMPLE_N; i++) {
    const idx = (i / (RESAMPLE_N - 1)) * (semitones.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.min(semitones.length - 1, Math.ceil(idx));
    const frac = idx - lo;
    const st = semitones[lo] * (1 - frac) + semitones[hi] * frac;
    const norm = Math.max(0, Math.min(1, (st - p10) / span));
    chaoPoints.push(1 + norm * 4); // Map 0..1 -> Chao 1..5
  }

  const targetCurve = buildTargetChaoCurve(tones, RESAMPLE_N);
  let mae = 0;
  let slopeMatches = 0;
  for (let i = 0; i < RESAMPLE_N; i++) {
    mae += Math.abs(chaoPoints[i] - (targetCurve[i] ?? 3));
    if (i > 0) {
      const dLearner = chaoPoints[i] - chaoPoints[i - 1];
      const dTarget = (targetCurve[i] ?? 3) - (targetCurve[i - 1] ?? 3);
      if (Math.abs(dTarget) < 0.08 && Math.abs(dLearner) < 0.28) slopeMatches += 1;
      else if (dLearner * dTarget > 0) slopeMatches += 1;
    }
  }
  mae /= RESAMPLE_N;
  const slopeRatio = slopeMatches / Math.max(1, RESAMPLE_N - 1);
  const rawScore = Math.round(Math.max(25, Math.min(99, (1 - mae / 3.4) * 65 + slopeRatio * 35)));

  let feedback = 'Solid contour alignment — compare A/B to refine subtle endings.';
  if (rawScore >= 84) {
    feedback = 'Strong Mandarin tone shape match across your spoken pitch curve.';
  } else if (rawScore < 62) {
    if (tones.includes(3)) {
      feedback = 'Try dipping lower and fuller on the 3rd tone to widen your pitch contrast.';
    } else if (tones.includes(4)) {
      feedback = 'Start higher and drop decisively on the 4th tone for sharper contrast.';
    } else if (tones.includes(2)) {
      feedback = 'Let the 2nd tone rise smoothly from mid to high pitch without flattening.';
    } else {
      feedback = 'Exaggerate high-vs-low pitch contrast slightly — Mandarin tones span a wide range.';
    }
  }

  const svgOverlay = renderPitchComparisonSVG(targetCurve, chaoPoints, syllables.map((s) => s.syllable));

  return {
    voicedFrames: voicedHz.length,
    toneScore: rawScore,
    chaoPoints,
    feedback,
    svgOverlay
  };
}

function renderPitchComparisonSVG(
  targetCurve: number[],
  learnerCurve: number[],
  syllables: string[]
): string {
  const w = 320;
  const h = 88;
  const padX = 14;
  const plotW = w - padX * 2;
  const chaoToY = (lvl: number) => 66 - ((Math.max(1, Math.min(5, lvl)) - 1) / 4) * 52;

  const toPolyline = (pts: number[]) =>
    pts
      .map((val, i) => {
        const x = padX + (i / Math.max(1, pts.length - 1)) * plotW;
        const y = chaoToY(val);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');

  const labels = syllables
    .map((syl, i) => {
      const slotW = plotW / Math.max(1, syllables.length);
      const cx = padX + slotW * i + slotW / 2;
      return `<text x="${cx.toFixed(1)}" y="82" text-anchor="middle" font-size="10" fill="var(--text-muted)" font-family="var(--font-body)">${syl}</text>`;
    })
    .join('');

  return `
    <svg viewBox="0 0 ${w} ${h}" class="w-full h-[88px]" role="img" aria-label="Target vs spoken Mandarin pitch contour">
      <line x1="${padX}" y1="14" x2="${w - padX}" y2="14" stroke="var(--border-subtle)" stroke-dasharray="3 3" />
      <line x1="${padX}" y1="40" x2="${w - padX}" y2="40" stroke="var(--border-subtle)" stroke-dasharray="3 3" />
      <line x1="${padX}" y1="66" x2="${w - padX}" y2="66" stroke="var(--border-subtle)" stroke-dasharray="3 3" />
      ${
        targetCurve.length > 1
          ? `<polyline points="${toPolyline(targetCurve)}" fill="none" stroke="var(--text-muted)" stroke-width="2.2" stroke-dasharray="5 4" stroke-linecap="round" stroke-linejoin="round" opacity="0.75" />`
          : ''
      }
      ${
        learnerCurve.length > 1
          ? `<polyline points="${toPolyline(learnerCurve)}" fill="none" stroke="var(--accent-primary)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />`
          : ''
      }
      ${labels}
    </svg>
  `;
}
