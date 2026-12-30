/**
 * PURPOSE: Phase 64 — Minimal Type-Safe Chrome Extension API Shim.
 * WHY THIS EXISTS: Keeps extension source 100% strictly typed under repo-wide tsc without
 *                  requiring @types/chrome, while degrading safely in Jest/Node environments.
 */

export interface ChromeStorageAreaLike {
  get(keys: string | string[] | null): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface ChromeRuntimeLike {
  getURL(path: string): string;
  onMessage?: {
    addListener(
      listener: (
        message: unknown,
        sender: unknown,
        sendResponse: (response?: unknown) => void
      ) => boolean | void
    ): void;
  };
}

export interface ChromeTabsLike {
  query(queryInfo: { active?: boolean; currentWindow?: boolean }): Promise<Array<{ id?: number; url?: string }>>;
  sendMessage(tabId: number, message: unknown): Promise<unknown>;
  create(createProperties: { url: string }): Promise<unknown>;
}

export interface ChromeApiLike {
  storage?: {
    local?: ChromeStorageAreaLike;
    onChanged?: {
      addListener(
        listener: (changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void
      ): void;
    };
  };
  runtime?: ChromeRuntimeLike;
  tabs?: ChromeTabsLike;
}

export function getChromeApi(): ChromeApiLike | null {
  if (typeof globalThis === 'undefined') return null;
  const candidate = (globalThis as unknown as { chrome?: ChromeApiLike }).chrome;
  return candidate && typeof candidate === 'object' ? candidate : null;
}
