/**
 * PURPOSE: Phase 18 — Categorized Studio Settings Drawer Controller.
 * WHY THIS EXISTS: Organizes studio preferences into 3 crisp categories (Playback, Display, Media & App)
 *                  inside a thumb-friendly mobile bottom sheet and an anchored desktop studio popover.
 */

import { soundEffects } from './soundEffects.ts';

export type SettingsCategoryTab = 'playback' | 'display' | 'media';

export class MobileSheetController {
  private backdrop: HTMLElement | null;
  private sheet: HTMLElement | null;
  private openBtn: HTMLElement | null;
  private closeBtn: HTMLElement | null;
  private isOpen = false;
  private activeTab: SettingsCategoryTab = 'playback';

  constructor() {
    this.backdrop = document.getElementById('mobile-sheet-backdrop');
    this.sheet = document.getElementById('mobile-sheet');
    this.openBtn = document.getElementById('btn-open-sheet');
    this.closeBtn = document.getElementById('btn-close-sheet');

    this.openBtn?.addEventListener('click', () => this.toggle());
    this.closeBtn?.addEventListener('click', () => this.close());
    this.backdrop?.addEventListener('click', () => this.close());

    this.sheet?.querySelectorAll<HTMLButtonElement>('[data-settings-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tab = btn.dataset.settingsTab as SettingsCategoryTab | undefined;
        if (tab) this.selectTab(tab);
      });
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.isOpen) {
        this.close();
      }
    });

    this.selectTab('playback');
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
