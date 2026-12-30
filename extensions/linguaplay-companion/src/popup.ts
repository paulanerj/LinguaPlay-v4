/**
 * PURPOSE: Phase 64 — LinguaPlay Companion Popup Controller.
 * WHY THIS EXISTS: Displays active detected platform status, lets learners toggle the overlay,
 *                  Auto-Pause on Hover, Pinyin mode, and LinguaPlay PWA URL, and triggers 1-tap
 *                  Base64URL `#lp-import=` sync or JSON export of captured FSRS cards.
 */

import { resolveStreamingAdapter } from './adapters/registry.ts';
import { getChromeApi } from './chromeApi.ts';
import {
  buildSyncHandoffUrl,
  clearCapturedQueue,
  exportQueueToJson,
  loadCapturedQueue,
  loadCompanionSettings,
  normalizeAppOrigin,
  saveCompanionSettings,
  type CapturedCompanionCard,
  type PinyinDisplayMode
} from './syncQueue.ts';

async function initPopup() {
  const badgeEl = document.getElementById('lp-platform-badge');
  const enabledEl = document.getElementById('toggle-enabled') as HTMLInputElement | null;
  const autoPauseEl = document.getElementById('toggle-autopause') as HTMLInputElement | null;
  const appOriginEl = document.getElementById('input-app-origin') as HTMLInputElement | null;
  const queueCountEl = document.getElementById('lp-queue-count');
  const clearBtn = document.getElementById('btn-clear-queue') as HTMLButtonElement | null;
  const syncBtn = document.getElementById('btn-sync-app') as HTMLButtonElement | null;
  const exportBtn = document.getElementById('btn-export-json') as HTMLButtonElement | null;
  const statusEl = document.getElementById('lp-popup-status');
  const pinyinBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-pinyin-mode]'));

  let currentSettings = await loadCompanionSettings();
  let currentQueue: CapturedCompanionCard[] = await loadCapturedQueue();

  const renderSettings = () => {
    if (enabledEl) enabledEl.checked = currentSettings.enabled;
    if (autoPauseEl) autoPauseEl.checked = currentSettings.autoPauseOnHover;
    if (appOriginEl) appOriginEl.value = currentSettings.appOrigin;
    pinyinBtns.forEach((btn) => {
      const active = btn.dataset.pinyinMode === currentSettings.pinyinMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  };

  const renderQueue = () => {
    const count = currentQueue.length;
    if (queueCountEl) {
      queueCountEl.textContent =
        count === 1 ? '1 card ready to sync' : `${count} cards ready to sync`;
    }
    if (syncBtn) syncBtn.disabled = count === 0;
    if (exportBtn) exportBtn.disabled = count === 0;
    if (clearBtn) clearBtn.hidden = count === 0;
  };

  const detectActiveTabPlatform = async () => {
    const api = getChromeApi();
    if (!api?.tabs || !badgeEl) return;
    try {
      const tabs = await api.tabs.query({ active: true, currentWindow: true });
      const activeTab = tabs[0];
      if (activeTab?.id !== undefined) {
        try {
          const resp = (await api.tabs.sendMessage(activeTab.id, {
            type: 'LP_GET_STATUS'
          })) as { active?: boolean; platformName?: string } | undefined;
          if (resp?.active && resp.platformName) {
            badgeEl.textContent = resp.platformName;
            badgeEl.classList.remove('is-idle');
            return;
          }
        } catch {
          // Content script may not be active on chrome:// or non-video tabs
        }
      }

      if (activeTab?.url) {
        const parsed = new URL(activeTab.url);
        const adapter = resolveStreamingAdapter(parsed.hostname, parsed.pathname, false);
        if (adapter) {
          badgeEl.textContent = adapter.name;
          badgeEl.classList.remove('is-idle');
          return;
        }
      }

      badgeEl.textContent = 'No active player';
      badgeEl.classList.add('is-idle');
    } catch {
      badgeEl.textContent = 'Ready';
    }
  };

  enabledEl?.addEventListener('change', async () => {
    currentSettings = await saveCompanionSettings({ enabled: enabledEl.checked });
    renderSettings();
  });

  autoPauseEl?.addEventListener('change', async () => {
    currentSettings = await saveCompanionSettings({ autoPauseOnHover: autoPauseEl.checked });
    renderSettings();
  });

  pinyinBtns.forEach((btn) => {
    btn.addEventListener('click', async () => {
      const mode = btn.dataset.pinyinMode as PinyinDisplayMode | undefined;
      if (!mode) return;
      currentSettings = await saveCompanionSettings({ pinyinMode: mode });
      renderSettings();
    });
  });

  appOriginEl?.addEventListener('change', async () => {
    const normalized = normalizeAppOrigin(appOriginEl.value);
    currentSettings = await saveCompanionSettings({ appOrigin: normalized });
    renderSettings();
    if (statusEl) statusEl.textContent = 'Saved LinguaPlay App URL.';
  });

  syncBtn?.addEventListener('click', async () => {
    if (currentQueue.length === 0) return;
    const targetOrigin = normalizeAppOrigin(appOriginEl?.value || currentSettings.appOrigin);
    currentSettings = await saveCompanionSettings({ appOrigin: targetOrigin });
    const handoffUrl = buildSyncHandoffUrl(targetOrigin, currentQueue);

    const api = getChromeApi();
    if (api?.tabs?.create) {
      await api.tabs.create({ url: handoffUrl });
    } else if (typeof window !== 'undefined') {
      window.location.href = handoffUrl;
    }

    await clearCapturedQueue();
    currentQueue = [];
    renderQueue();
    if (statusEl) statusEl.textContent = 'Opened LinguaPlay App to import cards.';
  });

  exportBtn?.addEventListener('click', () => {
    if (currentQueue.length === 0) return;
    const json = exportQueueToJson(currentQueue);
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `linguaplay-companion-cards-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (statusEl) statusEl.textContent = `Exported ${currentQueue.length} cards to JSON.`;
  });

  clearBtn?.addEventListener('click', async () => {
    await clearCapturedQueue();
    currentQueue = [];
    renderQueue();
    if (statusEl) statusEl.textContent = 'Cleared captured card queue.';
  });

  renderSettings();
  renderQueue();
  await detectActiveTabPlatform();
}

if (typeof document !== 'undefined') {
  document.addEventListener('DOMContentLoaded', () => {
    void initPopup();
  });
}
