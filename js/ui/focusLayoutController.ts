/**
 * PURPOSE: Branch ui-focus-v2 — Reversible Focus v2 Layout Controller, Active Subtitle Dock,
 *          Unified Options Sheet Sync, & Lower-Third Word Sheet Auto-Pause/Resume Lifecycle.
 * WHY THIS EXISTS: Consolidates 7 competing mobile bars into 6 high-legibility rows, docks
 *                  interactive Hanzi/Pinyin chips cleanly below #video-surface on mobile & desktop
 *                  (plus YouTube in Classic mode), and lets learners flip Focus v2 <-> Classic
 *                  in one tap with Zero Video Jump (<= 1px) and zero edits to RC-1 frozen core.
 */

import { Subtitle } from '../state.ts';
import {
  getActiveMediaAdapter,
  MediaPlaybackAdapter,
  subscribeActiveMediaAdapter
} from '../engine/mediaPlaybackAdapter.ts';
import { wordStatusStore } from '../engine/wordStatusStore.ts';
import { readStorageJson, writeStorageJson } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export type LayoutMode = 'focus-v2' | 'classic';
export type FocusPinyinMode = 'all' | 'unknown' | 'off';
export type FocusSubtitleStyle = 'chips' | 'clean';
export type FocusViewLock = 'split' | 'focus' | 'lines';
export type ScriptBalanceMode = 'speaking' | 'balanced' | 'reading';
export type FocusOverlayId =
  | 'word-sheet'
  | 'options-sheet'
  | 'library'
  | 'reading-studio'
  | 'speak-along';

export const SCRIPT_BALANCE_PRESETS: Record<
  ScriptBalanceMode,
  { pinyinScale: number; hanziScale: number; label: string }
> = {
  speaking: { pinyinScale: 1.28, hanziScale: 0.86, label: 'Pinyin+ (50/50)' },
  balanced: { pinyinScale: 1.0, hanziScale: 1.0, label: 'Balanced' },
  reading: { pinyinScale: 0.85, hanziScale: 1.12, label: 'Hanzi+' }
};

export function resolveScriptBalanceScales(
  mode: ScriptBalanceMode,
  fineTune = 0
): { pinyinScale: number; hanziScale: number } {
  const base = SCRIPT_BALANCE_PRESETS[mode] || SCRIPT_BALANCE_PRESETS.speaking;
  const clampedStep = Math.max(-2, Math.min(2, Math.round(Number(fineTune) || 0)));
  const pinyinScale = Number(
    Math.max(0.72, Math.min(1.44, base.pinyinScale + clampedStep * 0.06)).toFixed(3)
  );
  const hanziScale = Number(
    Math.max(0.78, Math.min(1.22, base.hanziScale - clampedStep * 0.03)).toFixed(3)
  );
  return { pinyinScale, hanziScale };
}

export const VIEW_LOCK_CYCLE: readonly FocusViewLock[] = ['split', 'focus', 'lines'] as const;

export const VIEW_LOCK_LABELS: Record<FocusViewLock, string> = {
  split: 'Split',
  focus: 'Focus',
  lines: 'Lines'
};

export interface FocusLayoutPrefs {
  layout: LayoutMode;
  viewLock: FocusViewLock;
  pinyinMode: FocusPinyinMode;
  scriptBalance: ScriptBalanceMode;
  scriptBalanceFineTune: number;
  englishVisible: boolean;
  subtitleStyle: FocusSubtitleStyle;
  karaokeMode: boolean;
  zenMode: boolean;
}

export const FOCUS_LAYOUT_PREFS_KEY = 'linguaplay_focus_layout_v2';

export const DEFAULT_FOCUS_LAYOUT_PREFS: FocusLayoutPrefs = {
  layout: 'focus-v2',
  viewLock: 'split',
  pinyinMode: 'unknown',
  scriptBalance: 'speaking',
  scriptBalanceFineTune: 0,
  englishVisible: true,
  subtitleStyle: 'chips',
  karaokeMode: false,
  zenMode: false
};

const TONE_1_RE = /[āēīōūǖĀĒĪŌŪǕ]/;
const TONE_2_RE = /[áéíóúǘÁÉÍÓÚǗ]/;
const TONE_3_RE = /[ǎěǐǒǔǚǍĚǏǑǓǙ]/;
const TONE_4_RE = /[àèìòùǜÀÈÌÒÙǛ]/;

/**
 * Normalizes persisted preference JSON with safe defaults for every field.
 */
export function normalizeFocusLayoutPrefs(raw: unknown): FocusLayoutPrefs {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const layout: LayoutMode =
    input.layout === 'classic' || input.layout === 'focus-v2'
      ? input.layout
      : DEFAULT_FOCUS_LAYOUT_PREFS.layout;
  const viewLock: FocusViewLock =
    input.viewLock === 'split' || input.viewLock === 'focus' || input.viewLock === 'lines'
      ? input.viewLock
      : DEFAULT_FOCUS_LAYOUT_PREFS.viewLock;
  const pinyinMode: FocusPinyinMode =
    input.pinyinMode === 'all' || input.pinyinMode === 'unknown' || input.pinyinMode === 'off'
      ? input.pinyinMode
      : DEFAULT_FOCUS_LAYOUT_PREFS.pinyinMode;
  const scriptBalance: ScriptBalanceMode =
    input.scriptBalance === 'speaking' ||
    input.scriptBalance === 'balanced' ||
    input.scriptBalance === 'reading'
      ? input.scriptBalance
      : DEFAULT_FOCUS_LAYOUT_PREFS.scriptBalance;
  const scriptBalanceFineTune =
    typeof input.scriptBalanceFineTune === 'number' && Number.isFinite(input.scriptBalanceFineTune)
      ? Math.max(-2, Math.min(2, Math.round(input.scriptBalanceFineTune)))
      : DEFAULT_FOCUS_LAYOUT_PREFS.scriptBalanceFineTune;
  const englishVisible =
    typeof input.englishVisible === 'boolean'
      ? input.englishVisible
      : DEFAULT_FOCUS_LAYOUT_PREFS.englishVisible;
  const subtitleStyle: FocusSubtitleStyle =
    input.subtitleStyle === 'clean' || input.subtitleStyle === 'chips'
      ? input.subtitleStyle
      : DEFAULT_FOCUS_LAYOUT_PREFS.subtitleStyle;
  const karaokeMode =
    typeof input.karaokeMode === 'boolean'
      ? input.karaokeMode
      : DEFAULT_FOCUS_LAYOUT_PREFS.karaokeMode;
  const zenMode =
    typeof input.zenMode === 'boolean' ? input.zenMode : DEFAULT_FOCUS_LAYOUT_PREFS.zenMode;

  return {
    layout,
    viewLock,
    pinyinMode,
    scriptBalance,
    scriptBalanceFineTune,
    englishVisible,
    subtitleStyle,
    karaokeMode,
    zenMode
  };
}

/**
 * Cycles View Lock cleanly: Split -> Focus -> Lines -> Split.
 */
export function nextViewLock(current: FocusViewLock): FocusViewLock {
  const idx = VIEW_LOCK_CYCLE.indexOf(current);
  return VIEW_LOCK_CYCLE[(idx + 1) % VIEW_LOCK_CYCLE.length];
}

/**
 * Returns true when a subtitle cue is unusually long and should subtly compact
 * inside the locked 118px Active Subtitle Dock to avoid excess wrapping.
 */
export function isLongSubtitleCue(text: string): boolean {
  const compact = String(text || '').replace(/\s+/g, '');
  return compact.length >= 18;
}

/**
 * Detects the primary Mandarin tone (1-4, or 5 neutral) from a tone-marked pinyin syllable/word.
 */
export function detectPinyinTone(pinyin: string): 1 | 2 | 3 | 4 | 5 {
  const firstSyllable = String(pinyin || '').trim().split(/\s+/)[0] || '';
  if (TONE_1_RE.test(firstSyllable)) return 1;
  if (TONE_2_RE.test(firstSyllable)) return 2;
  if (TONE_3_RE.test(firstSyllable)) return 3;
  if (TONE_4_RE.test(firstSyllable)) return 4;
  return 5;
}

/**
 * Subtitles dock cleanly below #video-surface in Focus v2 (mobile & desktop)
 * and whenever YouTube playback is active (preventing YouTube caption collision even in Classic).
 */
export function shouldDockSubtitles(layout: LayoutMode, isYouTubeActive: boolean): boolean {
  return layout === 'focus-v2' || isYouTubeActive;
}

/**
 * Formats the Vite-injected build stamp (version · branch · sha · UTC build time)
 * with safe fallbacks for non-Vite environments like Jest.
 */
export function getBuildStampText(): string {
  const version = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '1.6.0';
  const branch = typeof __GIT_BRANCH__ !== 'undefined' ? __GIT_BRANCH__ : 'local';
  const sha = typeof __GIT_SHA__ !== 'undefined' ? __GIT_SHA__ : 'nogit';
  const buildTime = typeof __BUILD_TIME__ !== 'undefined' ? __BUILD_TIME__ : 'dev';
  return `LinguaPlay v${version} · ${branch} · ${sha} · ${buildTime}`;
}

export class FocusLayoutController {
  private prefs: FocusLayoutPrefs = { ...DEFAULT_FOCUS_LAYOUT_PREFS };
  private mounted = false;
  private isYouTubeActive = false;
  private pausedByWordSheet = false;
  private wordSheetDismissHandler: (() => void) | null = null;
  private overlayClosers = new Map<FocusOverlayId, () => void>();
  private titleObserver: MutationObserver | null = null;
  private cinemaActionObserver: MutationObserver | null = null;
  private listeners = new Set<(prefs: FocusLayoutPrefs) => void>();

  constructor() {
    this.prefs = normalizeFocusLayoutPrefs(
      readStorageJson<Partial<FocusLayoutPrefs>>(FOCUS_LAYOUT_PREFS_KEY, DEFAULT_FOCUS_LAYOUT_PREFS)
    );
  }

  getPrefs(): FocusLayoutPrefs {
    return { ...this.prefs };
  }

  isFocusV2(): boolean {
    return this.prefs.layout === 'focus-v2';
  }

  isDocked(): boolean {
    return shouldDockSubtitles(this.prefs.layout, this.isYouTubeActive);
  }

  subscribe(listener: (prefs: FocusLayoutPrefs) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emitChange(layoutChanged = false) {
    const snapshot = this.getPrefs();
    this.listeners.forEach((fn) => fn(snapshot));
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('linguaplay:focus-prefs-changed', {
          detail: snapshot
        })
      );
      if (layoutChanged) {
        window.dispatchEvent(
          new CustomEvent('linguaplay:layout-changed', {
            detail: { layout: snapshot.layout }
          })
        );
      }
    }
  }

  private persist() {
    writeStorageJson(FOCUS_LAYOUT_PREFS_KEY, this.prefs);
  }

  updatePrefs(patch: Partial<FocusLayoutPrefs>) {
    const prevLayout = this.prefs.layout;
    const prevViewLock = this.prefs.viewLock;
    this.prefs = normalizeFocusLayoutPrefs({ ...this.prefs, ...patch });
    this.persist();
    this.applyDomState();
    this.emitChange(prevLayout !== this.prefs.layout || prevViewLock !== this.prefs.viewLock);
  }

  setLayout(layout: LayoutMode) {
    if (this.prefs.layout === layout) return;
    soundEffects.play('toggleOn', true);
    this.updatePrefs({ layout });
  }

  setViewLock(viewLock: FocusViewLock) {
    if (this.prefs.viewLock === viewLock) return;
    soundEffects.play('toggleOn', true);
    this.updatePrefs({ viewLock });
  }

  cycleViewLock(): FocusViewLock {
    const next = nextViewLock(this.prefs.viewLock);
    this.setViewLock(next);
    return next;
  }

  setPinyinMode(pinyinMode: FocusPinyinMode) {
    if (this.prefs.pinyinMode === pinyinMode) return;
    this.updatePrefs({ pinyinMode });
  }

  setScriptBalance(scriptBalance: ScriptBalanceMode) {
    if (this.prefs.scriptBalance === scriptBalance && this.prefs.scriptBalanceFineTune === 0) return;
    this.updatePrefs({ scriptBalance, scriptBalanceFineTune: 0 });
  }

  setScriptBalanceFineTune(offset: number) {
    const clamped = Math.max(-2, Math.min(2, Math.round(Number(offset) || 0)));
    if (this.prefs.scriptBalanceFineTune === clamped) return;
    this.updatePrefs({ scriptBalanceFineTune: clamped });
  }

  setEnglishVisible(englishVisible: boolean) {
    if (this.prefs.englishVisible === englishVisible) return;
    this.updatePrefs({ englishVisible });
  }

  setSubtitleStyle(subtitleStyle: FocusSubtitleStyle) {
    if (this.prefs.subtitleStyle === subtitleStyle) return;
    this.updatePrefs({ subtitleStyle });
  }

  setKaraokeMode(karaokeMode: boolean) {
    if (this.prefs.karaokeMode === karaokeMode) return;
    soundEffects.play(karaokeMode ? 'toggleOn' : 'toggleOff', true);
    this.updatePrefs({ karaokeMode });
  }

  setZenMode(zenMode: boolean) {
    if (this.prefs.zenMode === zenMode) return;
    soundEffects.play(zenMode ? 'toggleOn' : 'toggleOff', true);
    this.updatePrefs({ zenMode });
  }

  setYouTubeActive(active: boolean) {
    if (this.isYouTubeActive === active) return;
    this.isYouTubeActive = active;
    this.applyDomState();
  }

  registerWordSheetDismissHandler(handler: () => void) {
    this.wordSheetDismissHandler = handler;
    this.registerOverlay('word-sheet', handler);
  }

  /**
   * Registers a modal/sheet overlay so opening any overlay automatically closes all others
   * and switching bottom tabs cleanly dismisses any open overlay.
   */
  registerOverlay(id: FocusOverlayId, closeFn: () => void) {
    this.overlayClosers.set(id, closeFn);
  }

  notifyOverlayOpened(id: FocusOverlayId) {
    this.closeAllOverlays(id);
  }

  closeAllOverlays(exceptId?: FocusOverlayId) {
    this.overlayClosers.forEach((closeFn, id) => {
      if (id === exceptId) return;
      try {
        closeFn();
      } catch {
        // Non-fatal overlay close guard
      }
    });
  }

  /**
   * Captures whether media was playing BEFORE frozen uiBindings.ts synchronously pauses <video>
   * on word click. Swapping to another word while the Word Card is already open preserves
   * the existing wasPlayingBeforeInspect state so dismissal still resumes deterministically.
   */
  capturePlaybackStateBeforeWordTap(
    adapterOverride?: MediaPlaybackAdapter | null,
    isSheetAlreadyOpen = false
  ): boolean {
    if (!this.isFocusV2()) return false;
    if (isSheetAlreadyOpen) {
      return this.pausedByWordSheet;
    }
    const adapter = adapterOverride ?? getActiveMediaAdapter();
    this.pausedByWordSheet = Boolean(adapter && !adapter.isPaused());
    return this.pausedByWordSheet;
  }

  /**
   * Auto-pause playback when the learner taps a word to open the lower-third Word Sheet in Focus v2.
   */
  notifyWordSheetOpened(adapterOverride?: MediaPlaybackAdapter | null): boolean {
    if (!this.isFocusV2()) return false;
    const adapter = adapterOverride ?? getActiveMediaAdapter();
    if (adapter && !adapter.isPaused()) {
      adapter.pause();
      this.pausedByWordSheet = true;
      this.syncTransportPlayIcon(adapter);
      return true;
    }
    return this.pausedByWordSheet;
  }

  /**
   * Auto-resume playback when the lower-third Word Sheet closes, if the sheet itself caused the pause.
   */
  notifyWordSheetClosed(adapterOverride?: MediaPlaybackAdapter | null): boolean {
    if (!this.pausedByWordSheet) return false;
    this.pausedByWordSheet = false;
    const adapter = adapterOverride ?? getActiveMediaAdapter();
    if (!adapter || !adapter.isPaused()) return false;
    const res = adapter.play();
    if (res && typeof (res as Promise<void>).catch === 'function') {
      void (res as Promise<void>).catch(() => {});
    }
    this.syncTransportPlayIcon(adapter);
    return true;
  }

  wasPausedByWordSheet(): boolean {
    return this.pausedByWordSheet;
  }

  clearWordSheetPauseFlag() {
    this.pausedByWordSheet = false;
  }

  /**
   * Decorates rendered subtitle tokens with tone-color metadata and known-word status
   * for crisp 15px tone-colored Pinyin and Unknown-Only Pinyin filtering.
   */
  decorateSubtitleTokens(root: ParentNode | null) {
    if (!root) return;
    const containers = root.querySelectorAll<HTMLElement>('.token-container');
    for (let i = 0; i < containers.length; i++) {
      const box = containers[i];
      const tokEl = box.querySelector<HTMLElement>('.token');
      const token = tokEl?.dataset.token || '';
      const isKnown = token ? wordStatusStore.isKnownOrIgnored(token) : false;
      box.classList.toggle('is-known-word', isKnown);

      const pyEl = box.querySelector<HTMLElement>('.pinyin');
      if (pyEl) {
        const tone = detectPinyinTone(pyEl.textContent || '');
        pyEl.dataset.tone = String(tone);
      }
    }
  }

  /**
   * Updates the Active Subtitle Dock empty state, silence-gap dimming (zero flicker),
   * long-cue compact density class, and dimmed previous cue for Focus / Karaoke view.
   */
  updateActiveSubtitleContext(
    activeSubtitle: Subtitle | null,
    allSubtitles: Subtitle[],
    options?: { holdingGap?: boolean }
  ) {
    if (typeof document === 'undefined') return;
    const dock = document.getElementById('active-subtitle-dock');
    const prevEl = document.getElementById('subtitle-dock-prev');
    const emptyEl = document.getElementById('subtitle-dock-empty');
    const holdingGap = Boolean(options?.holdingGap && !activeSubtitle);

    if (dock) {
      dock.classList.toggle('is-empty', !activeSubtitle && !holdingGap);
      dock.classList.toggle('is-holding-gap', holdingGap);
      if (activeSubtitle) {
        dock.classList.toggle('is-long-cue', isLongSubtitleCue(activeSubtitle.text));
      } else if (!holdingGap) {
        dock.classList.remove('is-long-cue');
      }
    }
    if (emptyEl) {
      emptyEl.classList.toggle('hidden', Boolean(activeSubtitle) || holdingGap);
    }

    if (prevEl) {
      if (holdingGap) {
        return;
      }
      if (!activeSubtitle || allSubtitles.length === 0) {
        prevEl.textContent = '';
        prevEl.classList.add('is-blank');
        return;
      }
      const idx = allSubtitles.findIndex((s) => s.id === activeSubtitle.id);
      const prevSub = idx > 0 ? allSubtitles[idx - 1] : null;
      prevEl.textContent = prevSub ? prevSub.text : '';
      prevEl.classList.toggle('is-blank', !prevSub);
    }
  }

  mount() {
    if (this.mounted || typeof document === 'undefined') return;
    this.mounted = true;

    const safeRun = (label: string, fn: () => void) => {
      try {
        fn();
      } catch (err) {
        console.warn(`[FocusLayout] ${label} failed:`, err);
      }
    };

    // Reload fresh prefs in case localStorage was seeded prior to boot (e.g., E2E tests)
    safeRun('loadPrefs', () => {
      this.prefs = normalizeFocusLayoutPrefs(
        readStorageJson<Partial<FocusLayoutPrefs>>(FOCUS_LAYOUT_PREFS_KEY, DEFAULT_FOCUS_LAYOUT_PREFS)
      );
    });

    safeRun('detectAdapter', () => {
      const activeAdapter = getActiveMediaAdapter();
      this.isYouTubeActive = activeAdapter?.getKind() === 'youtube';
    });

    safeRun('applyDomState', () => this.applyDomState());
    safeRun('renderBuildStamp', () => this.renderBuildStamp());
    safeRun('bindControls', () => this.bindControls());
    safeRun('bindPlaybackSync', () => this.bindPlaybackSync());
    safeRun('bindTitleAndStatsSync', () => this.bindTitleAndStatsSync());
    safeRun('bindWordSheetOutsideDismiss', () => this.bindWordSheetOutsideDismiss());

    safeRun('subscribeAdapter', () => {
      subscribeActiveMediaAdapter((adapter) => {
        this.setYouTubeActive(adapter?.getKind() === 'youtube');
        this.syncTransportPlayIcon(adapter);
      });
    });

    safeRun('subscribeWordStatus', () => {
      wordStatusStore.subscribe(() => {
        this.decorateSubtitleTokens(document.getElementById('subtitle-display'));
      });
    });

    safeRun('bindTabSwitchOverlayClose', () => {
      window.addEventListener('linguaplay:active-tab-changed', () => {
        this.closeAllOverlays();
      });
    });
  }

  private applyDomState() {
    if (typeof document === 'undefined') return;
    const body = document.body;
    const isFocus = this.prefs.layout === 'focus-v2';
    const docked = shouldDockSubtitles(this.prefs.layout, this.isYouTubeActive);

    body.classList.toggle('ui-focus-v2', isFocus);
    body.classList.toggle('focus-dock-active', docked);
    body.classList.toggle('focus-view-split', isFocus && this.prefs.viewLock === 'split');
    body.classList.toggle('focus-view-focus', isFocus && this.prefs.viewLock === 'focus');
    body.classList.toggle('focus-view-lines', isFocus && this.prefs.viewLock === 'lines');
    body.classList.toggle('focus-pinyin-all', this.prefs.pinyinMode === 'all');
    body.classList.toggle('focus-pinyin-unknown', this.prefs.pinyinMode === 'unknown');
    body.classList.toggle('focus-pinyin-off', this.prefs.pinyinMode === 'off');
    body.classList.toggle('focus-english-off', !this.prefs.englishVisible);
    body.classList.toggle('focus-style-chips', this.prefs.subtitleStyle === 'chips');
    body.classList.toggle('focus-style-clean', this.prefs.subtitleStyle === 'clean');
    body.classList.toggle('focus-karaoke', this.prefs.karaokeMode);
    body.classList.toggle('focus-zen', this.prefs.zenMode);

    // Apply Hanzi / Pinyin Visual Balance CSS custom properties on documentElement
    const root = document.documentElement;
    const { pinyinScale, hanziScale } = resolveScriptBalanceScales(
      this.prefs.scriptBalance,
      this.prefs.scriptBalanceFineTune
    );
    root.dataset.scriptBalance = this.prefs.scriptBalance;
    root.style.setProperty('--lp-pinyin-scale', String(pinyinScale));
    root.style.setProperty('--lp-hanzi-scale', String(hanziScale));

    this.syncSubtitleDockPlacement(docked);
    this.syncOptionControlsUI();
    this.syncTopBarTitle();
  }

  private syncSubtitleDockPlacement(docked: boolean) {
    const subDisplay = document.getElementById('subtitle-display');
    const dock = document.getElementById('active-subtitle-dock');
    const dockSlot = document.getElementById('active-subtitle-dock-slot');
    const videoSurface = document.getElementById('video-surface');

    if (dock) {
      const dockVisible = docked && !(this.prefs.layout === 'focus-v2' && this.prefs.viewLock === 'lines');
      dock.classList.toggle('is-active', dockVisible);
      dock.setAttribute('aria-hidden', String(!dockVisible));
    }

    if (!subDisplay) return;
    if (docked && dockSlot) {
      if (subDisplay.parentElement !== dockSlot) {
        dockSlot.appendChild(subDisplay);
      }
    } else if (videoSurface) {
      if (subDisplay.parentElement !== videoSurface) {
        videoSurface.appendChild(subDisplay);
      }
    }
    this.decorateSubtitleTokens(subDisplay);
  }

  private syncOptionControlsUI() {
    document.querySelectorAll<HTMLButtonElement>('[data-focus-layout]').forEach((btn) => {
      const active = btn.dataset.focusLayout === this.prefs.layout;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    document.querySelectorAll<HTMLButtonElement>('[data-focus-view-lock]').forEach((btn) => {
      const active = btn.dataset.focusViewLock === this.prefs.viewLock;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const cycleBtn = document.getElementById('btn-view-lock-cycle');
    if (cycleBtn) {
      const label = VIEW_LOCK_LABELS[this.prefs.viewLock];
      const nextLabel = VIEW_LOCK_LABELS[nextViewLock(this.prefs.viewLock)];
      cycleBtn.dataset.viewLock = this.prefs.viewLock;
      cycleBtn.classList.toggle('is-active', this.prefs.viewLock !== 'split');
      cycleBtn.setAttribute('aria-label', `View Lock: ${label}. Tap for ${nextLabel}`);
      cycleBtn.setAttribute('title', `View Lock: ${label} (tap to switch to ${nextLabel})`);
      const labelEl = document.getElementById('view-lock-cycle-label');
      if (labelEl) labelEl.textContent = label;
    }

    document.querySelectorAll<HTMLButtonElement>('[data-focus-pinyin]').forEach((btn) => {
      const active = btn.dataset.focusPinyin === this.prefs.pinyinMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    document.querySelectorAll<HTMLButtonElement>('[data-script-balance]').forEach((btn) => {
      const active = btn.dataset.scriptBalance === this.prefs.scriptBalance;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const balanceSlider = document.getElementById(
      'input-script-balance-finetune'
    ) as HTMLInputElement | null;
    if (balanceSlider) {
      balanceSlider.value = String(this.prefs.scriptBalanceFineTune);
    }

    const balanceReadout = document.getElementById('script-balance-readout');
    if (balanceReadout) {
      const baseLabel = SCRIPT_BALANCE_PRESETS[this.prefs.scriptBalance].label;
      const ft = this.prefs.scriptBalanceFineTune;
      balanceReadout.textContent =
        ft === 0 ? baseLabel : `${baseLabel} (${ft > 0 ? `+${ft}` : ft})`;
    }

    document.querySelectorAll<HTMLButtonElement>('[data-focus-english]').forEach((btn) => {
      const wantOn = btn.dataset.focusEnglish === 'on';
      const active = wantOn === this.prefs.englishVisible;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    document.querySelectorAll<HTMLButtonElement>('[data-focus-sub-style]').forEach((btn) => {
      const active = btn.dataset.focusSubStyle === this.prefs.subtitleStyle;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const karaokeToggle = document.getElementById('toggle-focus-karaoke') as HTMLInputElement | null;
    if (karaokeToggle) karaokeToggle.checked = this.prefs.karaokeMode;

    const zenToggle = document.getElementById('toggle-focus-zen') as HTMLInputElement | null;
    if (zenToggle) zenToggle.checked = this.prefs.zenMode;

    const dockKaraokeBtn = document.getElementById('btn-dock-karaoke');
    if (dockKaraokeBtn) {
      const karaokeActive = this.prefs.karaokeMode || this.prefs.viewLock === 'focus';
      dockKaraokeBtn.classList.toggle('is-active', karaokeActive);
      dockKaraokeBtn.setAttribute('aria-pressed', String(karaokeActive));
      dockKaraokeBtn.setAttribute(
        'aria-label',
        karaokeActive ? 'Exit 2-Line Karaoke Focus' : 'Expand 2-Line Karaoke Focus'
      );
    }
  }

  private bindControls() {
    document.querySelectorAll<HTMLButtonElement>('[data-focus-layout]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.focusLayout as LayoutMode | undefined;
        if (val === 'focus-v2' || val === 'classic') {
          this.setLayout(val);
        }
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-focus-view-lock]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.focusViewLock as FocusViewLock | undefined;
        if (val === 'split' || val === 'focus' || val === 'lines') {
          this.setViewLock(val);
        }
      });
    });

    document.getElementById('btn-view-lock-cycle')?.addEventListener('click', () => {
      this.cycleViewLock();
    });

    document.querySelectorAll<HTMLButtonElement>('[data-focus-pinyin]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.focusPinyin as FocusPinyinMode | undefined;
        if (val === 'all' || val === 'unknown' || val === 'off') {
          this.setPinyinMode(val);
        }
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-script-balance]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.scriptBalance as ScriptBalanceMode | undefined;
        if (val === 'speaking' || val === 'balanced' || val === 'reading') {
          this.setScriptBalance(val);
        }
      });
    });

    document.getElementById('input-script-balance-finetune')?.addEventListener('input', (e) => {
      const val = Number((e.target as HTMLInputElement).value);
      this.setScriptBalanceFineTune(val);
    });

    document.querySelectorAll<HTMLButtonElement>('[data-focus-english]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.focusEnglish;
        if (val === 'on' || val === 'off') {
          this.setEnglishVisible(val === 'on');
        }
      });
    });

    document.querySelectorAll<HTMLButtonElement>('[data-focus-sub-style]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const val = btn.dataset.focusSubStyle as FocusSubtitleStyle | undefined;
        if (val === 'chips' || val === 'clean') {
          this.setSubtitleStyle(val);
        }
      });
    });

    document.getElementById('toggle-focus-karaoke')?.addEventListener('change', (e) => {
      this.setKaraokeMode((e.target as HTMLInputElement).checked);
    });

    document.getElementById('toggle-focus-zen')?.addEventListener('change', (e) => {
      this.setZenMode((e.target as HTMLInputElement).checked);
    });

    document.getElementById('btn-dock-karaoke')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.prefs.viewLock === 'focus') {
        this.setViewLock('split');
      } else {
        this.setViewLock('focus');
      }
    });

    // Phase 67: Strictly lazy-loaded 1-tap Speak-Along Shadowing Coach
    document.getElementById('btn-dock-speak')?.addEventListener('click', (e) => {
      e.stopPropagation();
      void import('./speakAlongView.ts').then(({ speakAlongView }) => {
        speakAlongView.open();
      });
    });

    // Focus v2 dedicated 1-tap mobile Library button
    document.getElementById('btn-focus-library-mobile')?.addEventListener('click', () => {
      const target =
        document.getElementById('btn-open-library-mobile') ||
        document.getElementById('btn-open-library');
      target?.click();
    });

    // Options Sheet -> Studios & Content 1-tap quick jumps (Library · YouTube · Podcasts · AI Studio · Read)
    document.querySelectorAll<HTMLButtonElement>('[data-studio-jump]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dest = btn.dataset.studioJump;
        if (!dest) return;
        document.getElementById('btn-close-sheet')?.click();
        if (dest === 'read') {
          const readBtn =
            document.getElementById('btn-open-reading-studio') ||
            document.getElementById('btn-open-reading-studio-mobile');
          readBtn?.click();
          return;
        }
        const libBtn =
          document.getElementById('btn-open-library') ||
          document.getElementById('btn-open-library-mobile');
        libBtn?.click();
        const tabBtn = document.querySelector<HTMLButtonElement>(
          `#library-modal [data-library-view="${dest}"]`
        );
        tabBtn?.click();
      });
    });

    // Unified 5-button transport bar Play / Pause button
    document.getElementById('btn-transport-play')?.addEventListener('click', () => {
      const adapter = getActiveMediaAdapter();
      if (!adapter) return;
      this.pausedByWordSheet = false;
      if (adapter.isPaused()) {
        const res = adapter.play();
        if (res && typeof (res as Promise<void>).catch === 'function') {
          void (res as Promise<void>).catch(() => {});
        }
      } else {
        adapter.pause();
      }
      this.syncTransportPlayIcon(adapter);
    });

    // Unified Options Sheet -> A-B Segment Loop & Skip Silent Gaps proxies
    const cinemaAb = document.getElementById('btn-cinema-ab');
    const sheetAb = document.getElementById('btn-sheet-ab-segment');
    sheetAb?.addEventListener('click', () => {
      cinemaAb?.click();
      this.syncCinemaActionMirrors();
    });

    const cinemaSkip = document.getElementById('btn-cinema-skip-gaps');
    const sheetSkip = document.getElementById('btn-sheet-skip-gaps');
    sheetSkip?.addEventListener('click', () => {
      cinemaSkip?.click();
      this.syncCinemaActionMirrors();
    });

    if (typeof MutationObserver !== 'undefined' && (cinemaAb || cinemaSkip)) {
      this.cinemaActionObserver = new MutationObserver(() => this.syncCinemaActionMirrors());
      if (cinemaAb) {
        this.cinemaActionObserver.observe(cinemaAb, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true
        });
      }
      if (cinemaSkip) {
        this.cinemaActionObserver.observe(cinemaSkip, {
          attributes: true,
          childList: true,
          characterData: true,
          subtree: true
        });
      }
    }
    this.syncCinemaActionMirrors();

    // Unified Options Sheet -> Quick Search Transcript & i+1 Filter actions
    const openTranscriptToolbarAction = (action: 'search' | 'iplus1') => {
      document.getElementById('btn-close-sheet')?.click();
      const linesTab =
        document.querySelector<HTMLButtonElement>('#mobile-tab-bar [data-tab="transcript"]') ||
        document.querySelector<HTMLButtonElement>('#tab-transcript');
      if (linesTab && linesTab.getAttribute('aria-selected') !== 'true') {
        linesTab.click();
      }
      const toolbar = document.querySelector<HTMLElement>('.transcript-toolbar');
      toolbar?.classList.add('is-focus-drawer-open');
      if (action === 'search') {
        const drawer = document.getElementById('transcript-search-drawer');
        if (drawer?.classList.contains('hidden')) {
          document.getElementById('btn-toggle-transcript-search')?.click();
        } else {
          document.getElementById('transcript-search')?.focus();
        }
      } else {
        document.querySelector<HTMLButtonElement>('[data-transcript-filter="iplus1"]')?.click();
      }
    };

    document.getElementById('btn-sheet-search-transcript')?.addEventListener('click', () => {
      openTranscriptToolbarAction('search');
    });

    document.getElementById('btn-sheet-iplus1-filter')?.addEventListener('click', () => {
      openTranscriptToolbarAction('iplus1');
    });

    // When search drawer closes, collapse toolbar reveal class cleanly in Focus v2
    document.getElementById('btn-toggle-transcript-search')?.addEventListener('click', () => {
      setTimeout(() => {
        const searchOpen = !document
          .getElementById('transcript-search-drawer')
          ?.classList.contains('hidden');
        const viewOpen = !document
          .getElementById('transcript-view-drawer')
          ?.classList.contains('hidden');
        const toolbar = document.querySelector<HTMLElement>('.transcript-toolbar');
        toolbar?.classList.toggle('is-focus-drawer-open', searchOpen || viewOpen);
      }, 0);
    });
  }

  private syncCinemaActionMirrors() {
    const cinemaAb = document.getElementById('btn-cinema-ab');
    const sheetAb = document.getElementById('btn-sheet-ab-segment');
    if (cinemaAb && sheetAb) {
      const active = cinemaAb.classList.contains('is-active');
      const partial = cinemaAb.classList.contains('is-partial');
      sheetAb.classList.toggle('is-active', active);
      sheetAb.classList.toggle('is-partial', partial);
      sheetAb.setAttribute('aria-pressed', String(active || partial));
      const label = sheetAb.querySelector<HTMLElement>('[data-sheet-ab-status]');
      if (label) {
        label.textContent = active ? 'Looping A–B' : partial ? 'Set B Point' : 'Off';
      }
    }

    const cinemaSkip = document.getElementById('btn-cinema-skip-gaps');
    const sheetSkip = document.getElementById('btn-sheet-skip-gaps');
    if (cinemaSkip && sheetSkip) {
      const active = cinemaSkip.classList.contains('is-active');
      sheetSkip.classList.toggle('is-active', active);
      sheetSkip.setAttribute('aria-checked', String(active));
      sheetSkip.setAttribute('aria-pressed', String(active));
    }
  }

  private bindPlaybackSync() {
    const video = document.querySelector<HTMLVideoElement>('video');
    const isWordSheetOpen = () =>
      Boolean(document.getElementById('mobile-word-sheet')?.classList.contains('is-open'));
    const onPlay = () => {
      if (!isWordSheetOpen()) {
        this.pausedByWordSheet = false;
      }
      this.syncTransportPlayIcon(getActiveMediaAdapter());
    };
    const onPause = () => {
      this.syncTransportPlayIcon(getActiveMediaAdapter());
    };
    video?.addEventListener('play', onPlay);
    video?.addEventListener('pause', onPause);
    video?.addEventListener('ended', onPause);

    window.addEventListener('linguaplay:adapter-state', () => {
      const adapter = getActiveMediaAdapter();
      if (adapter && !adapter.isPaused() && !isWordSheetOpen()) {
        this.pausedByWordSheet = false;
      }
      this.syncTransportPlayIcon(adapter);
    });

    this.syncTransportPlayIcon(getActiveMediaAdapter());
  }

  private syncTransportPlayIcon(adapter: MediaPlaybackAdapter | null) {
    if (typeof document === 'undefined') return;
    const paused = !adapter || adapter.isPaused();
    const btn = document.getElementById('btn-transport-play');
    if (btn) {
      btn.setAttribute('aria-label', paused ? 'Play video' : 'Pause video');
    }
    document.getElementById('icon-transport-play')?.classList.toggle('hidden', !paused);
    document.getElementById('icon-transport-pause')?.classList.toggle('hidden', paused);
  }

  private bindTitleAndStatsSync() {
    const stageTitle = document.getElementById('cinema-stage-title');
    if (stageTitle && typeof MutationObserver !== 'undefined') {
      this.titleObserver = new MutationObserver(() => this.syncTopBarTitle());
      this.titleObserver.observe(stageTitle, {
        childList: true,
        characterData: true,
        subtree: true
      });
    }
    this.syncTopBarTitle();

    const statsReadout = document.getElementById('sheet-lesson-stats-readout');
    const syncStatsText = (summary: string) => {
      if (statsReadout && summary) {
        statsReadout.textContent = summary;
      }
    };
    const initialMeta = document.getElementById('transcript-meta')?.textContent?.trim() || '';
    if (initialMeta) syncStatsText(initialMeta);

    window.addEventListener('linguaplay:transcript-stats', (e: Event) => {
      const detail = (e as CustomEvent<{ summary?: string }>).detail;
      if (detail?.summary) syncStatsText(detail.summary);
    });
  }

  private syncTopBarTitle() {
    const stageTitle = document.getElementById('cinema-stage-title')?.textContent?.trim() || 'Lesson Library';
    const topbarTitleEl = document.getElementById('mobile-topbar-lesson-title');
    if (topbarTitleEl) {
      topbarTitleEl.textContent = stageTitle;
    }
  }

  private renderBuildStamp() {
    const el = document.getElementById('sheet-build-stamp');
    if (!el) return;
    el.textContent = getBuildStampText();
  }

  private bindWordSheetOutsideDismiss() {
    const backdrop = document.getElementById('mobile-word-sheet-backdrop');
    backdrop?.addEventListener('click', (e) => {
      const sheet = document.getElementById('mobile-word-sheet');
      if (!sheet || !sheet.classList.contains('is-open')) return;

      // Allow tapping another word token underneath the dimmed backdrop to swap words seamlessly
      // while preserving wasPlayingBeforeInspect state; tapping any non-word area closes the card.
      if (typeof document.elementsFromPoint === 'function') {
        const underneath = document.elementsFromPoint(e.clientX, e.clientY);
        for (let i = 0; i < underneath.length; i++) {
          const el = underneath[i];
          if (!(el instanceof HTMLElement) || el === backdrop) continue;
          const tok =
            el.closest<HTMLElement>('.token[data-token]') ||
            el.closest<HTMLElement>('.token-container')?.querySelector<HTMLElement>('.token[data-token]');
          if (tok && tok.closest('#subtitle-display, #transcript-panel, #active-subtitle-dock-slot')) {
            tok.click();
            return;
          }
          break;
        }
      }

      this.wordSheetDismissHandler?.();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      const sheet = document.getElementById('mobile-word-sheet');
      if (sheet?.classList.contains('is-open')) {
        this.wordSheetDismissHandler?.();
      }
    });

    document.addEventListener('click', (e) => {
      const sheet = document.getElementById('mobile-word-sheet');
      if (!sheet || !sheet.classList.contains('is-open')) return;
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (
        target.closest('#mobile-word-sheet') ||
        target.closest('#mobile-word-sheet-backdrop') ||
        target.closest('.token') ||
        target.closest('.token-container')
      ) {
        return;
      }
      this.wordSheetDismissHandler?.();
    });
  }
}

export const focusLayoutController = new FocusLayoutController();
