/**
 * PURPOSE: v0.6.1 — Pure Startup Auto-Load Preference Engine (Zero DOM).
 * WHY THIS EXISTS: Allows returning learners to toggle whether Princess Iron Fan (1941)
 *                  auto-loads on startup or opens to a calm Welcome Stage Overlay, persisted
 *                  in localStorage and round-tripped through Portable JSON Backups.
 */

import { readStorageString, writeStorageString } from './sharedUtils.ts';

export const DEMO_STARTUP_STORAGE_KEY = 'linguaplay_autoload_demo_v1';

type DemoStartupListener = (enabled: boolean) => void;

const listeners = new Set<DemoStartupListener>();

/**
 * Returns true by default (auto-load Princess Iron Fan on startup).
 * Returns false only when explicitly disabled ('0' or 'false').
 */
export function getAutoloadDemoPreference(): boolean {
  const raw = readStorageString(DEMO_STARTUP_STORAGE_KEY);
  if (raw === null) return true;
  const normalized = raw.trim().toLowerCase();
  return normalized !== '0' && normalized !== 'false';
}

export function setAutoloadDemoPreference(enabled: boolean): void {
  const next = Boolean(enabled);
  writeStorageString(DEMO_STARTUP_STORAGE_KEY, next ? '1' : '0');
  listeners.forEach((fn) => {
    try {
      fn(next);
    } catch {
      // Ignore subscriber errors
    }
  });
}

export function subscribeAutoloadDemoPreference(listener: DemoStartupListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
