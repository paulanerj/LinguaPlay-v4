/**
 * PURPOSE: Phase 18 — Categorized Studio Settings Drawer Controller.
 * WHY THIS EXISTS: Organizes studio preferences into 3 crisp categories (Playback, Display, Media & App)
 *                  inside a thumb-friendly mobile bottom sheet and an anchored desktop studio popover.
 */

import { cloudSyncEngine, CloudSyncState } from '../engine/cloudSyncEngine.ts';
import { soundEffects } from './soundEffects.ts';
import { focusLayoutController } from './focusLayoutController.ts';

export type SettingsCategoryTab = 'playback' | 'display' | 'media';

export class MobileSheetController {
  private backdrop: HTMLElement | null;
  private sheet: HTMLElement | null;
  private openBtn: HTMLElement | null;
  private closeBtn: HTMLElement | null;
  private cloudSyncSubtextEl: HTMLElement | null;
  private cloudSyncBtn: HTMLButtonElement | null;
  private isOpen = false;
  private activeTab: SettingsCategoryTab = 'playback';

  constructor() {
    this.backdrop = document.getElementById('mobile-sheet-backdrop');
    this.sheet = document.getElementById('mobile-sheet');
    this.openBtn = document.getElementById('btn-open-sheet');
    this.closeBtn = document.getElementById('btn-close-sheet');
    this.cloudSyncSubtextEl = document.getElementById('settings-cloud-sync-subtext');
    this.cloudSyncBtn = document.getElementById('btn-settings-cloud-sync') as HTMLButtonElement | null;

    this.openBtn?.addEventListener('click', () => this.toggle());
    this.closeBtn?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', () => this.close());

    this.sheet?.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.settingsTab as SettingsCategoryTab | undefined;
        if (tab) this.selectTab(tab);
      });
    });

    this.cloudSyncBtn?.addEventListener('pointerenter', () => {
      cloudSyncEngine.preloadRuntime();
    }, { once: true });
    this.cloudSyncBtn?.addEventListener('focus', () => {
      cloudSyncEngine.preloadRuntime();
    }, { once: true });
    this.cloudSyncBtn?.addEventListener('click', () => {
      const state = cloudSyncEngine.getState();
      if (!state.user) {
        void cloudSyncEngine.signIn();
        return;
      }
      this.close();
      const progressTab =
        document.querySelector<HTMLButtonElement>('#tab-progress') ||
        document.querySelector<HTMLButtonElement>('#mobile-tab-progress');
      progressTab?.click();
    });

    try {
      cloudSyncEngine.subscribe((state) => {
        this.renderCloudSyncShortcut(state);
      });
      this.renderCloudSyncShortcut(cloudSyncEngine.getState());
    } catch (err) {
      console.warn('[CloudSync] Non-fatal settings shortcut error:', err);
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    // Phase 64: Lazy Companion Extension import bridge (0.00 kB executed unless #lp-import= is present)
    const checkExtensionImportHash = () => {
      try {
        if (typeof window !== 'undefined' && window.location.hash.startsWith('#lp-import=')) {
          void import('./extensionImportToast.ts')
            .then(({ processExtensionImportHashIfPresent }) => {
              processExtensionImportHashIfPresent();
            })
            .catch((err) => {
              console.warn('[ExtensionBridge] Non-fatal import error:', err);
            });
        }
      } catch (err) {
        console.warn('[ExtensionBridge] Non-fatal hash check error:', err);
      }
    };
    checkExtensionImportHash();
    window.addEventListener('hashchange', checkExtensionImportHash);

    try {
      focusLayoutController.mount();
      focusLayoutController.registerOverlay('options-sheet', () => this.close());
    } catch (err) {
      console.warn('[FocusLayout] Non-fatal mount error:', err);
    }
    this.selectTab('playback');
  }

  private renderCloudSyncShortcut(state: CloudSyncState) {
    if (!this.cloudSyncSubtextEl || !this.cloudSyncBtn) return;

    if (state.user) {
      const email = state.user.email || state.user.displayName || 'Signed in';
      const statusLabel =
        state.status === 'syncing'
          ? 'Syncing…'
          : state.status === 'offline'
            ? 'Offline'
            : state.status === 'error'
              ? 'Check Sync'
              : 'Synced';
      this.cloudSyncSubtextEl.textContent = `${email} · ${statusLabel}`;
      this.cloudSyncBtn.textContent = statusLabel === 'Synced' ? 'Synced' : 'Open Sync';
      this.cloudSyncBtn.disabled = false;
      return;
    }

    this.cloudSyncSubtextEl.textContent =
      state.errorMessage || 'Sync progress & cards across devices';
    this.cloudSyncBtn.textContent =
      state.status === 'syncing' ? 'Signing in…' : 'Sign in with Google';
    this.cloudSyncBtn.disabled = state.status === 'syncing';
  }

  selectTab(tab: SettingsCategoryTab) {
    this.activeTab = tab;
    this.sheet?.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      const active = btn.dataset.settingsTab === tab;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    });
    this.sheet?.querySelectorAll<HTMLElement>('[data-settings-pane]').forEach((pane) => {
      const active = pane.dataset.settingsPane === tab;
      pane.classList.toggle('hidden', !active);
    });
  }

  getActiveTab(): SettingsCategoryTab {
    return this.activeTab;
  }

  open(initialTab?: SettingsCategoryTab) {
    if (initialTab) this.selectTab(initialTab);
    focusLayoutController.notifyOverlayOpened('options-sheet');
    if (!this.isOpen) soundEffects.play('sheetOpen', true);
    this.isOpen = true;
    this.backdrop?.classList.add('is-open');
    this.sheet?.classList.add('is-open');
    this.sheet?.setAttribute('aria-hidden', 'false');
    this.openBtn?.setAttribute('aria-expanded', 'true');
  }

  close() {
    if (this.isOpen) soundEffects.play('sheetClose', true);
    this.isOpen = false;
    this.backdrop?.classList.remove('is-open');
    this.sheet?.classList.remove('is-open');
    this.sheet?.setAttribute('aria-hidden', 'true');
    this.openBtn?.setAttribute('aria-expanded', 'false');
  }

  toggle(initialTab?: SettingsCategoryTab) {
    if (this.isOpen) this.close();
    else this.open(initialTab);
  }
}
