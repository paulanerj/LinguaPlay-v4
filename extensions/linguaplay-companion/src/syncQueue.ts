/**
 * PURPOSE: Phase 64 — Companion Extension Settings, Local Card Queue & PWA Sync Handoff Encoder.
 * WHY THIS EXISTS: Persists extension preferences and captured FSRS vocabulary cards in
 *                  `chrome.storage.local` and encodes them into a URL-safe Base64URL `#lp-import=`
 *                  payload (or portable JSON export) to sync seamlessly into the LinguaPlay PWA.
 */

import { getChromeApi } from './chromeApi.ts';

export type PinyinDisplayMode = 'off' | 'hover' | 'always';

export interface CompanionSettings {
  enabled: boolean;
  autoPauseOnHover: boolean;
  pinyinMode: PinyinDisplayMode;
  appOrigin: string;
}

export interface CapturedCompanionCard {
  token: string;
  pinyin: string;
  meaning: string;
  sentence: string;
  platformName: string;
  pageTitle: string;
  timestampSec: number;
  capturedAt: number;
}

export const DEFAULT_COMPANION_SETTINGS: CompanionSettings = {
  enabled: true,
  autoPauseOnHover: true,
  pinyinMode: 'hover',
  appOrigin: 'http://localhost:3000'
};

const STORAGE_SETTINGS_KEY = 'lp_companion_settings_v1';
const STORAGE_QUEUE_KEY = 'lp_companion_queue_v1';
const MAX_QUEUE_CARDS = 200;
const MAX_CARDS_PER_URL_SYNC = 25;

export function normalizeAppOrigin(raw: string): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return DEFAULT_COMPANION_SETTINGS.appOrigin;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    }
  } catch {
    // Try prepending https:// when user omits protocol
    try {
      const withHttps = new URL(`https://${trimmed}`);
      return `${withHttps.origin}${withHttps.pathname.replace(/\/+$/, '')}`;
    } catch {
      return DEFAULT_COMPANION_SETTINGS.appOrigin;
    }
  }
  return DEFAULT_COMPANION_SETTINGS.appOrigin;
}

/**
 * UTF-8 safe Base64URL encoder (works in browser extension & Node/Jest).
 */
export function encodeBase64UrlUtf8(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  const b64 =
    typeof btoa === 'function'
      ? btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Builds the sanitized `#lp-import=<base64url>` handoff URL for syncing queued cards into LinguaPlay PWA.
 */
export function buildSyncHandoffUrl(
  appOrigin: string,
  cards: readonly CapturedCompanionCard[]
): string {
  const base = normalizeAppOrigin(appOrigin);
  const batch = cards.slice(0, MAX_CARDS_PER_URL_SYNC).map((c) => ({
    token: String(c.token || '').slice(0, 64),
    pinyin: String(c.pinyin || '').slice(0, 200),
    meaning: String(c.meaning || '').slice(0, 600),
    sentence: String(c.sentence || '').slice(0, 600),
    platformName: String(c.platformName || 'Streaming').slice(0, 48),
    pageTitle: String(c.pageTitle || '').slice(0, 100),
    timestampSec: Math.max(0, Math.min(86400, Math.round(Number(c.timestampSec) || 0)))
  }));
  const payload = JSON.stringify({
    v: 1,
    source: 'linguaplay-companion',
    cards: batch
  });
  return `${base}/#lp-import=${encodeBase64UrlUtf8(payload)}`;
}

export function exportQueueToJson(cards: readonly CapturedCompanionCard[]): string {
  return JSON.stringify(
    {
      v: 1,
      source: 'linguaplay-companion',
      exportedAt: new Date().toISOString(),
      cards
    },
    null,
    2
  );
}

export async function loadCompanionSettings(): Promise<CompanionSettings> {
  const api = getChromeApi();
  if (!api?.storage?.local) return { ...DEFAULT_COMPANION_SETTINGS };
  try {
    const res = await api.storage.local.get(STORAGE_SETTINGS_KEY);
    const saved = res[STORAGE_SETTINGS_KEY] as Partial<CompanionSettings> | undefined;
    if (!saved || typeof saved !== 'object') return { ...DEFAULT_COMPANION_SETTINGS };
    return {
      enabled: typeof saved.enabled === 'boolean' ? saved.enabled : DEFAULT_COMPANION_SETTINGS.enabled,
      autoPauseOnHover:
        typeof saved.autoPauseOnHover === 'boolean'
          ? saved.autoPauseOnHover
          : DEFAULT_COMPANION_SETTINGS.autoPauseOnHover,
      pinyinMode:
        saved.pinyinMode === 'off' || saved.pinyinMode === 'hover' || saved.pinyinMode === 'always'
          ? saved.pinyinMode
          : DEFAULT_COMPANION_SETTINGS.pinyinMode,
      appOrigin: normalizeAppOrigin(saved.appOrigin || DEFAULT_COMPANION_SETTINGS.appOrigin)
    };
  } catch {
    return { ...DEFAULT_COMPANION_SETTINGS };
  }
}

export async function saveCompanionSettings(
  patch: Partial<CompanionSettings>
): Promise<CompanionSettings> {
  const current = await loadCompanionSettings();
  const next: CompanionSettings = {
    ...current,
    ...patch,
    appOrigin: normalizeAppOrigin(patch.appOrigin ?? current.appOrigin)
  };
  const api = getChromeApi();
  if (api?.storage?.local) {
    try {
      await api.storage.local.set({ [STORAGE_SETTINGS_KEY]: next });
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
  return next;
}

export async function loadCapturedQueue(): Promise<CapturedCompanionCard[]> {
  const api = getChromeApi();
  if (!api?.storage?.local) return [];
  try {
    const res = await api.storage.local.get(STORAGE_QUEUE_KEY);
    const raw = res[STORAGE_QUEUE_KEY];
    return Array.isArray(raw) ? (raw as CapturedCompanionCard[]) : [];
  } catch {
    return [];
  }
}

export async function enqueueCapturedCard(
  card: Omit<CapturedCompanionCard, 'capturedAt'>
): Promise<{ queue: CapturedCompanionCard[]; added: boolean }> {
  const token = String(card.token || '').trim().slice(0, 64);
  const existing = await loadCapturedQueue();
  if (!token) return { queue: existing, added: false };

  const deduped = existing.filter((c) => c.token !== token);
  const nextCard: CapturedCompanionCard = {
    ...card,
    token,
    capturedAt: Date.now()
  };
  const queue = [nextCard, ...deduped].slice(0, MAX_QUEUE_CARDS);

  const api = getChromeApi();
  if (api?.storage?.local) {
    try {
      await api.storage.local.set({ [STORAGE_QUEUE_KEY]: queue });
    } catch {
      // Ignore storage quota errors
    }
  }
  return { queue, added: true };
}

export async function clearCapturedQueue(): Promise<void> {
  const api = getChromeApi();
  if (api?.storage?.local) {
    try {
      await api.storage.local.set({ [STORAGE_QUEUE_KEY]: [] });
    } catch {
      // Ignore storage errors
    }
  }
}
