/**
 * PURPOSE: Shared Pure Utility Library (Zero DOM).
 * WHY THIS EXISTS: Consolidates repeated HTML escaping, timestamp formatting, numeric clamping,
 *                  debouncing, and safe localStorage helpers across js/engine/ and js/ui/
 *                  into a single tested source of truth.
 */

export const HANZI_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/;
export const HANZI_GLOBAL_RE = /[\u4e00-\u9fff\u3400-\u4dbf]/g;
export const SINGLE_HANZI_RE = /^[\u4e00-\u9fff\u3400-\u4dbf]$/;

export function isHanziChar(ch: string): boolean {
  return typeof ch === 'string' && SINGLE_HANZI_RE.test(ch);
}

export function containsHanzi(text: string): boolean {
  return typeof text === 'string' && HANZI_RE.test(text);
}

export function extractHanziChars(text: string): string[] {
  if (typeof text !== 'string' || !text) return [];
  return text.match(HANZI_GLOBAL_RE) || [];
}

export function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

/**
 * Formats seconds as m:ss (or h:mm:ss when >= 1 hour).
 */
export function formatClockTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Formats seconds as SRT timestamp HH:MM:SS,mmm.
 */
export function formatSrtTimestamp(totalSeconds: number): string {
  const safe = Number.isFinite(totalSeconds) ? Math.max(0, totalSeconds) : 0;
  const totalMs = Math.round(safe * 1000);
  const ms = totalMs % 1000;
  const totalWhole = Math.floor(totalMs / 1000);
  const s = totalWhole % 60;
  const m = Math.floor((totalWhole % 3600) / 60);
  const h = Math.floor(totalWhole / 3600);
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

export interface DebouncedFunction<T extends (...args: never[]) => void> {
  (...args: Parameters<T>): void;
  cancel(): void;
}

export function debounce<T extends (...args: never[]) => void>(
  fn: T,
  delayMs: number
): DebouncedFunction<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const wrapped = ((...args: Parameters<T>) => {
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, Math.max(0, delayMs));
  }) as DebouncedFunction<T>;

  wrapped.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  return wrapped;
}

function getSafeLocalStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readStorageString(key: string): string | null {
  const storage = getSafeLocalStorage();
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStorageString(key: string, value: string): boolean {
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    storage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStorageKey(key: string): boolean {
  const storage = getSafeLocalStorage();
  if (!storage) return false;
  try {
    storage.removeItem(key);
    return true;
  } catch {
    return false;
  }
}

export function readStorageJson<T>(key: string, fallback: T): T {
  const raw = readStorageString(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function writeStorageJson(key: string, value: unknown): boolean {
  try {
    return writeStorageString(key, JSON.stringify(value));
  } catch {
    return false;
  }
}
