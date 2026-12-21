/**
 * PURPOSE: Phase 51 — Pure Subtitle Timing Offset & Two-Point Linear Drift Engine (Zero DOM).
 * WHY THIS EXISTS: Computes deterministic constant offset and two-point linear drift alignment
 *                  as a pure projection over immutable raw cues so RC-1 core sync stays untouched
 *                  and repeated nudges or resets never accumulate floating-point drift.
 */

export const MIN_OFFSET_MS = -120_000;
export const MAX_OFFSET_MS = 120_000;
export const MIN_DRIFT_SCALE = 0.8;
export const MAX_DRIFT_SCALE = 1.25;
export const MIN_CUE_DURATION_SEC = 0.1;
export const SUBTITLE_SYNC_STORAGE_KEY = 'linguaplay_subtitle_sync_v1';

export interface TimingCueLike {
  id: number;
  start: number;
  end: number;
  text: string;
}

export interface TimingAnchor {
  cueIndex: number;
  cueId: number;
  rawStart: number;
  targetTime: number;
  previewText: string;
}

export interface SubtitleTimingConfig {
  offsetMs: number;
  scale: number;
  anchorA?: TimingAnchor;
  anchorB?: TimingAnchor;
}

export interface TwoPointAlignmentResult {
  ok: boolean;
  scale: number;
  offsetMs: number;
  reason?: string;
}

function roundToMsSec(sec: number): number {
  return Math.round(sec * 1000) / 1000;
}

export function createDefaultTimingConfig(): SubtitleTimingConfig {
  return { offsetMs: 0, scale: 1 };
}

export function clampOffsetMs(offsetMs: number): number {
  if (!Number.isFinite(offsetMs)) return 0;
  return Math.max(MIN_OFFSET_MS, Math.min(MAX_OFFSET_MS, Math.round(offsetMs)));
}

export function clampScale(scale: number): number {
  if (!Number.isFinite(scale) || scale <= 0) return 1;
  const clamped = Math.max(MIN_DRIFT_SCALE, Math.min(MAX_DRIFT_SCALE, scale));
  return Math.round(clamped * 1_000_000) / 1_000_000;
}

export function isIdentityTimingConfig(config?: SubtitleTimingConfig | null): boolean {
  if (!config) return true;
  const offset = clampOffsetMs(config.offsetMs);
  const scale = Number.isFinite(config.scale) ? config.scale : 1;
  return offset === 0 && Math.abs(scale - 1) < 1e-6;
}

export function formatOffsetMs(offsetMs: number): string {
  const rounded = clampOffsetMs(offsetMs);
  if (rounded === 0) return '0ms';
  return `${rounded > 0 ? '+' : ''}${rounded}ms`;
}

export function formatTimingSummary(config?: SubtitleTimingConfig | null): string {
  if (!config || isIdentityTimingConfig(config)) return '0ms';
  const offsetText = formatOffsetMs(config.offsetMs);
  if (Math.abs((config.scale ?? 1) - 1) < 1e-4) {
    return offsetText;
  }
  return `${config.scale.toFixed(4)}× · ${offsetText}`;
}

/**
 * Computes exact linear drift scale + offset from two cue anchors:
 *   actualTime = rawStart * scale + offsetSec
 * Accepts anchors in any chronological order and validates safe bounds.
 */
export function computeTwoPointAlignment(
  anchorA: Pick<TimingAnchor, 'rawStart' | 'targetTime'>,
  anchorB: Pick<TimingAnchor, 'rawStart' | 'targetTime'>
): TwoPointAlignmentResult {
  if (
    !Number.isFinite(anchorA.rawStart) ||
    !Number.isFinite(anchorA.targetTime) ||
    !Number.isFinite(anchorB.rawStart) ||
    !Number.isFinite(anchorB.targetTime)
  ) {
    return { ok: false, scale: 1, offsetMs: 0, reason: 'Invalid anchor timestamps.' };
  }

  const first = anchorA.rawStart <= anchorB.rawStart ? anchorA : anchorB;
  const second = anchorA.rawStart <= anchorB.rawStart ? anchorB : anchorA;

  const rawSpan = second.rawStart - first.rawStart;
  if (rawSpan < 1) {
    return {
      ok: false,
      scale: 1,
      offsetMs: 0,
      reason: 'Pick two lines at least 1 second apart.'
    };
  }

  const actualSpan = second.targetTime - first.targetTime;
  if (actualSpan <= 0.1) {
    return {
      ok: false,
      scale: 1,
      offsetMs: 0,
      reason: 'Anchor B video time must be later than Anchor A.'
    };
  }

  const rawScale = actualSpan / rawSpan;
  if (rawScale < MIN_DRIFT_SCALE || rawScale > MAX_DRIFT_SCALE) {
    return {
      ok: false,
      scale: 1,
      offsetMs: 0,
      reason: `Computed stretch (${rawScale.toFixed(3)}×) is outside safe bounds (0.80×–1.25×).`
    };
  }

  const scale = clampScale(rawScale);
  const offsetSec = first.targetTime - first.rawStart * scale;
  const offsetMs = clampOffsetMs(Math.round(offsetSec * 1000));

  return { ok: true, scale, offsetMs };
}

/**
 * Pure projection: maps immutable rawCues + timingConfig -> aligned cue array.
 * - Never mutates rawCues.
 * - Guarantees start >= 0 and end >= start + MIN_CUE_DURATION_SEC.
 * - Guarantees exact identity timestamps when offsetMs === 0 && scale === 1.
 * - Preserves deterministic monotonic start ordering across all cues.
 */
export function applySubtitleTimingTransform<T extends TimingCueLike>(
  rawCues: readonly T[],
  config?: SubtitleTimingConfig | null
): T[] {
  if (!Array.isArray(rawCues) || rawCues.length === 0) return [];

  if (isIdentityTimingConfig(config)) {
    return rawCues.map((cue) => ({ ...cue }));
  }

  const offsetSec = clampOffsetMs(config!.offsetMs) / 1000;
  const scale = clampScale(config!.scale ?? 1);

  let prevStart = 0;
  return rawCues.map((cue, index) => {
    const rawDuration = Math.max(MIN_CUE_DURATION_SEC, cue.end - cue.start);
    const projectedStartRaw = roundToMsSec(Math.max(0, cue.start * scale + offsetSec));
    const start = index === 0 ? projectedStartRaw : Math.max(prevStart, projectedStartRaw);
    prevStart = start;

    const projectedEndRaw = roundToMsSec(Math.max(0, cue.end * scale + offsetSec));
    const minEnd = roundToMsSec(start + Math.max(MIN_CUE_DURATION_SEC, rawDuration * scale));
    const end = projectedEndRaw >= start + MIN_CUE_DURATION_SEC ? projectedEndRaw : minEnd;

    return {
      ...cue,
      start,
      end
    };
  });
}

function sanitizeConfig(raw: unknown): SubtitleTimingConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<SubtitleTimingConfig>;
  const offsetMs = clampOffsetMs(Number(obj.offsetMs ?? 0));
  const scale = clampScale(Number(obj.scale ?? 1));
  const clean: SubtitleTimingConfig = { offsetMs, scale };
  if (
    obj.anchorA &&
    typeof obj.anchorA === 'object' &&
    Number.isFinite(obj.anchorA.rawStart) &&
    Number.isFinite(obj.anchorA.targetTime)
  ) {
    clean.anchorA = {
      cueIndex: Number(obj.anchorA.cueIndex) || 0,
      cueId: Number(obj.anchorA.cueId) || 0,
      rawStart: Number(obj.anchorA.rawStart),
      targetTime: Number(obj.anchorA.targetTime),
      previewText: String(obj.anchorA.previewText || '').slice(0, 48)
    };
  }
  if (
    obj.anchorB &&
    typeof obj.anchorB === 'object' &&
    Number.isFinite(obj.anchorB.rawStart) &&
    Number.isFinite(obj.anchorB.targetTime)
  ) {
    clean.anchorB = {
      cueIndex: Number(obj.anchorB.cueIndex) || 0,
      cueId: Number(obj.anchorB.cueId) || 0,
      rawStart: Number(obj.anchorB.rawStart),
      targetTime: Number(obj.anchorB.targetTime),
      previewText: String(obj.anchorB.previewText || '').slice(0, 48)
    };
  }
  return isIdentityTimingConfig(clean) ? null : clean;
}

class SubtitleTimingStore {
  private configs: Record<string, SubtitleTimingConfig> = {};
  private listeners: Array<() => void> = [];

  constructor() {
    this.load();
  }

  private load() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(SUBTITLE_SYNC_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [lessonId, cfg] of Object.entries(parsed)) {
          const clean = sanitizeConfig(cfg);
          if (clean) this.configs[lessonId] = clean;
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private persist() {
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(SUBTITLE_SYNC_STORAGE_KEY, JSON.stringify(this.configs));
      } catch {
        // Ignore quota errors
      }
    }
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  get(lessonId: string): SubtitleTimingConfig {
    const found = lessonId ? this.configs[lessonId] : undefined;
    return found ? { ...found } : createDefaultTimingConfig();
  }

  set(lessonId: string, config: SubtitleTimingConfig) {
    if (!lessonId) return;
    const clean = sanitizeConfig(config);
    if (!clean) {
      if (this.configs[lessonId]) {
        delete this.configs[lessonId];
        this.persist();
      }
      return;
    }
    this.configs[lessonId] = clean;
    this.persist();
  }

  reset(lessonId: string) {
    if (!lessonId || !this.configs[lessonId]) return;
    delete this.configs[lessonId];
    this.persist();
  }

  exportMap(): Record<string, SubtitleTimingConfig> {
    const out: Record<string, SubtitleTimingConfig> = {};
    for (const [id, cfg] of Object.entries(this.configs)) {
      out[id] = { ...cfg };
    }
    return out;
  }

  importMap(map: Record<string, SubtitleTimingConfig>) {
    if (!map || typeof map !== 'object') return;
    let changed = false;
    for (const [lessonId, cfg] of Object.entries(map)) {
      const clean = sanitizeConfig(cfg);
      if (clean) {
        this.configs[lessonId] = clean;
        changed = true;
      }
    }
    if (changed) {
      this.persist();
    }
  }
}

export const subtitleTimingStore = new SubtitleTimingStore();
