/**
 * PURPOSE: Phase 64 — LinguaPlay Companion Content Script Entrypoint (Manifest V3).
 * WHY THIS EXISTS: Detects the active streaming site (20 Tier 1 platforms + Tier 2 universal
 *                  HTML5 <video> fallback), loads the compact packaged Mandarin lexicon, mounts
 *                  the read-only Shadow-DOM subtitle overlay, and syncs live status with Popup.
 */

import { resolveStreamingAdapter } from './adapters/registry.ts';
import type { StreamingSiteAdapter } from './adapters/types.ts';
import { getChromeApi } from './chromeApi.ts';
import { FALLBACK_COMPACT_LEXICON, type CompactLexiconMap } from './lexicon.ts';
import { CompanionShadowOverlay } from './overlay.ts';
import {
  enqueueCapturedCard,
  loadCompanionSettings,
  saveCompanionSettings,
  type CompanionSettings
} from './syncQueue.ts';

let activeAdapter: StreamingSiteAdapter | null = null;
let overlay: CompanionShadowOverlay | null = null;
let stopObserving: (() => void) | null = null;

async function loadPackagedLexicon(): Promise<CompactLexiconMap> {
  const api = getChromeApi();
  if (!api?.runtime?.getURL) return FALLBACK_COMPACT_LEXICON;
  try {
    const url = api.runtime.getURL('data/lexicon-compact.json');
    const res = await fetch(url);
    if (!res.ok) return FALLBACK_COMPACT_LEXICON;
    const json = (await res.json()) as CompactLexiconMap;
    return json && typeof json === 'object' ? { ...FALLBACK_COMPACT_LEXICON, ...json } : FALLBACK_COMPACT_LEXICON;
  } catch {
    return FALLBACK_COMPACT_LEXICON;
  }
}

async function bootCompanion() {
  const hasVideo = Boolean(document.querySelector('video'));
  const adapter = resolveStreamingAdapter(
    window.location.hostname,
    window.location.pathname,
    hasVideo
  );
  if (!adapter) return;

  activeAdapter = adapter;
  const settings: CompanionSettings = await loadCompanionSettings();

  overlay = new CompanionShadowOverlay(settings, {
    getVideo: () => adapter.findVideoElement(document),
    onCaptureCard: async (card) => {
      await enqueueCapturedCard({
        ...card,
        platformName: adapter.name,
        pageTitle: document.title || adapter.name
      });
    },
    onTogglePinyinMode: (nextMode) => {
      void saveCompanionSettings({ pinyinMode: nextMode });
    }
  });

  overlay.mount(document);
  stopObserving = adapter.observeSubtitleCues((cue) => {
    overlay?.renderCue(cue);
  }, document);

  // Hydrate full compact CC-CEDICT lexicon non-blockingly
  void loadPackagedLexicon().then((lex) => {
    overlay?.setLexicon(lex);
  });

  const api = getChromeApi();
  api?.storage?.onChanged?.addListener((changes, areaName) => {
    if (areaName !== 'local') return;
    if (changes['lp_companion_settings_v1']?.newValue) {
      overlay?.updateSettings(changes['lp_companion_settings_v1'].newValue as CompanionSettings);
    }
  });

  api?.runtime?.onMessage?.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message !== 'object') return;
    const msg = message as { type?: string };
    if (msg.type === 'LP_GET_STATUS') {
      sendResponse({
        active: true,
        platformId: activeAdapter?.id || null,
        platformName: activeAdapter?.name || 'Not detected',
        tier: activeAdapter?.tier || 2,
        hasVideo: Boolean(activeAdapter?.findVideoElement(document))
      });
      return true;
    }
    return undefined;
  });

  window.addEventListener('beforeunload', () => {
    stopObserving?.();
    activeAdapter?.cleanup();
    overlay?.destroy();
  });
}

if (typeof document !== 'undefined' && typeof window !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => void bootCompanion(), { once: true });
  } else {
    void bootCompanion();
  }
}
