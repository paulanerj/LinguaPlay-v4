/**
 * PURPOSE: Phase 64 — Isolated Shadow-DOM Interactive Subtitle Overlay & Word Lookup Popover.
 * WHY THIS EXISTS: Renders clickable/hoverable Mandarin tokens with tone-colored Pinyin,
 *                  instant CC-CEDICT glosses, HSK badges, Auto-Pause on Hover, keyboard study
 *                  shortcuts (A/S/Space/E), and 1-tap "Send to LinguaPlay FSRS" capture inside
 *                  an isolated Shadow DOM so host site CSS (Netflix, Disney+, Bilibili, etc.)
 *                  never collides with LinguaPlay UI.
 */

import { COMPANION_SHADOW_HOST_ID } from './adapters/registry.ts';
import type { ObservedCue } from './adapters/types.ts';
import {
  FALLBACK_COMPACT_LEXICON,
  tokenizeCue,
  type CompactLexiconMap,
  type TokenizedSegment
} from './lexicon.ts';
import type { CompanionSettings, PinyinDisplayMode } from './syncQueue.ts';

export interface OverlayCapturePayload {
  token: string;
  pinyin: string;
  meaning: string;
  sentence: string;
  timestampSec: number;
}

export interface CompanionOverlayCallbacks {
  getVideo: () => HTMLVideoElement | null;
  onCaptureCard: (card: OverlayCapturePayload) => Promise<void> | void;
  onTogglePinyinMode: (next: PinyinDisplayMode) => void;
}

const SHADOW_STYLES = `
  :host {
    all: initial;
    position: fixed;
    left: 0;
    right: 0;
    bottom: 68px;
    z-index: 2147483640;
    pointer-events: none;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Noto Sans SC", sans-serif;
    display: flex;
    flex-direction: column;
    align-items: center;
    padding: 0 16px;
    box-sizing: border-box;
  }

  .lp-bar-wrap {
    pointer-events: auto;
    position: relative;
    max-width: min(92vw, 860px);
    background: rgba(12, 16, 24, 0.88);
    backdrop-filter: blur(10px);
    -webkit-backdrop-filter: blur(10px);
    border: 1px solid rgba(255, 255, 255, 0.14);
    border-radius: 14px;
    padding: 10px 16px;
    color: #f8fafc;
    box-shadow: 0 14px 36px rgba(0, 0, 0, 0.45);
    text-align: center;
    transition: opacity 140ms ease;
  }

  .lp-bar-wrap.is-hidden {
    display: none;
  }

  .lp-tokens {
    display: inline-flex;
    flex-wrap: wrap;
    justify-content: center;
    align-items: flex-end;
    gap: 2px 4px;
    line-height: 1.35;
  }

  .lp-token {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    padding: 2px 4px;
    border-radius: 6px;
    cursor: pointer;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    transition: background 120ms ease;
  }

  .lp-token:hover,
  .lp-token.is-active {
    background: rgba(59, 130, 246, 0.28);
  }

  .lp-py {
    font-size: 12px;
    font-weight: 500;
    line-height: 1.15;
    min-height: 14px;
    opacity: 0;
    transition: opacity 120ms ease;
  }

  .lp-bar-wrap[data-pinyin="always"] .lp-py {
    opacity: 0.96;
  }

  .lp-bar-wrap[data-pinyin="hover"] .lp-token:hover .lp-py,
  .lp-bar-wrap[data-pinyin="hover"] .lp-token.is-active .lp-py {
    opacity: 0.98;
  }

  .lp-bar-wrap[data-pinyin="off"] .lp-py {
    display: none;
  }

  .lp-hz {
    font-size: 24px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }

  .lp-punct {
    font-size: 22px;
    opacity: 0.85;
    padding: 0 1px 2px;
  }

  .tone-1 { color: #fca5a5; }
  .tone-2 { color: #fcd34d; }
  .tone-3 { color: #6ee7b7; }
  .tone-4 { color: #93c5fd; }
  .tone-5 { color: #cbd5e1; }

  .lp-popover {
    pointer-events: auto;
    margin-bottom: 10px;
    width: min(92vw, 360px);
    background: rgba(15, 23, 42, 0.96);
    border: 1px solid rgba(148, 163, 184, 0.26);
    border-radius: 12px;
    padding: 12px 14px;
    color: #f8fafc;
    box-shadow: 0 16px 38px rgba(0, 0, 0, 0.55);
    text-align: left;
  }

  .lp-popover.is-hidden {
    display: none;
  }

  .lp-pop-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }

  .lp-pop-word {
    font-size: 22px;
    font-weight: 700;
  }

  .lp-pop-py {
    font-size: 14px;
    font-weight: 600;
    margin-left: 8px;
  }

  .lp-pop-hsk {
    font-size: 11px;
    font-weight: 700;
    color: #93c5fd;
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }

  .lp-pop-meaning {
    margin: 6px 0 10px;
    font-size: 13px;
    line-height: 1.45;
    color: #cbd5e1;
  }

  .lp-pop-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }

  .lp-pop-btn {
    border: none;
    border-radius: 8px;
    background: #2563eb;
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
    padding: 7px 11px;
    cursor: pointer;
  }

  .lp-pop-btn:hover {
    background: #1d4ed8;
  }

  .lp-pop-hint {
    font-size: 11px;
    color: #94a3b8;
  }

  .lp-toast {
    pointer-events: none;
    margin-bottom: 8px;
    padding: 6px 12px;
    border-radius: 999px;
    background: rgba(16, 185, 129, 0.92);
    color: #ffffff;
    font-size: 12px;
    font-weight: 600;
  }

  .lp-toast.is-hidden {
    display: none;
  }
`;

export class CompanionShadowOverlay {
  private hostEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private popoverEl: HTMLDivElement | null = null;
  private barEl: HTMLDivElement | null = null;
  private tokensEl: HTMLDivElement | null = null;
  private toastEl: HTMLDivElement | null = null;

  private lexicon: CompactLexiconMap = FALLBACK_COMPACT_LEXICON;
  private settings: CompanionSettings;
  private callbacks: CompanionOverlayCallbacks;
  private currentCue: ObservedCue | null = null;
  private currentSegments: TokenizedSegment[] = [];
  private selectedSegment: TokenizedSegment | null = null;
  private pausedByHover = false;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private keydownHandler: ((e: KeyboardEvent) => void) | null = null;

  constructor(settings: CompanionSettings, callbacks: CompanionOverlayCallbacks) {
    this.settings = { ...settings };
    this.callbacks = callbacks;
  }

  public setLexicon(map: CompactLexiconMap) {
    this.lexicon = map;
    if (this.currentCue) {
      this.renderCue(this.currentCue);
    }
  }

  public updateSettings(next: CompanionSettings) {
    this.settings = { ...next };
    if (!this.settings.enabled) {
      this.resumeIfPausedByHover();
      this.hidePopover();
    }
    this.syncVisibility();
  }

  public mount(doc: Document = document) {
    if (this.hostEl) return;

    const existing = doc.getElementById(COMPANION_SHADOW_HOST_ID);
    if (existing) existing.remove();

    const host = doc.createElement('div');
    host.id = COMPANION_SHADOW_HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });

    const style = doc.createElement('style');
    style.textContent = SHADOW_STYLES;
    shadow.appendChild(style);

    const toast = doc.createElement('div');
    toast.className = 'lp-toast is-hidden';
    toast.setAttribute('role', 'status');
    shadow.appendChild(toast);

    const popover = doc.createElement('div');
    popover.className = 'lp-popover is-hidden';
    popover.setAttribute('role', 'dialog');
    popover.setAttribute('aria-label', 'Mandarin word lookup');
    shadow.appendChild(popover);

    const bar = doc.createElement('div');
    bar.className = 'lp-bar-wrap is-hidden';
    bar.dataset.pinyin = this.settings.pinyinMode;

    const tokens = doc.createElement('div');
    tokens.className = 'lp-tokens';
    bar.appendChild(tokens);
    shadow.appendChild(bar);

    const onEnterOverlay = () => {
      if (!this.settings.enabled || !this.settings.autoPauseOnHover) return;
      const video = this.callbacks.getVideo();
      if (video && !video.paused) {
        video.pause();
        this.pausedByHover = true;
      }
    };

    const onLeaveOverlay = () => {
      this.resumeIfPausedByHover();
    };

    bar.addEventListener('mouseenter', onEnterOverlay);
    bar.addEventListener('mouseleave', onLeaveOverlay);
    popover.addEventListener('mouseenter', onEnterOverlay);
    popover.addEventListener('mouseleave', onLeaveOverlay);

    this.keydownHandler = (e: KeyboardEvent) => this.handleKeydown(e);
    doc.addEventListener('keydown', this.keydownHandler);

    (doc.body || doc.documentElement).appendChild(host);

    this.hostEl = host;
    this.shadow = shadow;
    this.toastEl = toast;
    this.popoverEl = popover;
    this.barEl = bar;
    this.tokensEl = tokens;
    this.syncVisibility();
  }

  public renderCue(cue: ObservedCue) {
    this.currentCue = cue;
    this.currentSegments = tokenizeCue(cue.text, this.lexicon);
    this.selectedSegment = null;
    this.hidePopover();

    if (!this.tokensEl || !this.barEl) return;
    this.tokensEl.textContent = '';

    for (let i = 0; i < this.currentSegments.length; i++) {
      const seg = this.currentSegments[i];
      if (!seg.isHanzi) {
        const span = document.createElement('span');
        span.className = 'lp-punct';
        span.textContent = seg.text;
        this.tokensEl.appendChild(span);
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lp-token';
      btn.dataset.tokenIndex = String(i);

      const py = document.createElement('span');
      py.className = `lp-py tone-${seg.tone}`;
      py.textContent = seg.pinyin || ' ';
      btn.appendChild(py);

      const hz = document.createElement('span');
      hz.className = 'lp-hz';
      hz.textContent = seg.text;
      btn.appendChild(hz);

      const select = () => this.selectSegment(seg, btn);
      btn.addEventListener('mouseenter', select);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        select();
      });

      this.tokensEl.appendChild(btn);
    }

    this.syncVisibility();
  }

  private selectSegment(seg: TokenizedSegment, btnEl?: HTMLElement) {
    this.selectedSegment = seg;
    if (this.tokensEl) {
      this.tokensEl.querySelectorAll('.lp-token.is-active').forEach((el) => {
        el.classList.remove('is-active');
      });
    }
    btnEl?.classList.add('is-active');
    this.renderPopover(seg);
  }

  private renderPopover(seg: TokenizedSegment) {
    if (!this.popoverEl) return;
    this.popoverEl.textContent = '';

    const head = document.createElement('div');
    head.className = 'lp-pop-head';

    const left = document.createElement('div');
    const wordSpan = document.createElement('span');
    wordSpan.className = 'lp-pop-word';
    wordSpan.textContent = seg.text;
    left.appendChild(wordSpan);

    if (seg.pinyin) {
      const pySpan = document.createElement('span');
      pySpan.className = `lp-pop-py tone-${seg.tone}`;
      pySpan.textContent = seg.pinyin;
      left.appendChild(pySpan);
    }
    head.appendChild(left);

    if (seg.hsk) {
      const hskSpan = document.createElement('span');
      hskSpan.className = 'lp-pop-hsk';
      hskSpan.textContent = `HSK ${seg.hsk}`;
      head.appendChild(hskSpan);
    }
    this.popoverEl.appendChild(head);

    const meaning = document.createElement('p');
    meaning.className = 'lp-pop-meaning';
    meaning.textContent = seg.meaning || 'Definition unavailable in compact lexicon';
    this.popoverEl.appendChild(meaning);

    const footer = document.createElement('div');
    footer.className = 'lp-pop-footer';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'lp-pop-btn';
    saveBtn.textContent = '+ Send to LinguaPlay FSRS';
    saveBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      void this.captureSelectedSegment();
    });
    footer.appendChild(saveBtn);

    const hint = document.createElement('span');
    hint.className = 'lp-pop-hint';
    hint.textContent = 'A repeat · S pinyin · E save';
    footer.appendChild(hint);

    this.popoverEl.appendChild(footer);
    this.popoverEl.classList.remove('is-hidden');
  }

  private hidePopover() {
    this.popoverEl?.classList.add('is-hidden');
  }

  public showToast(message: string) {
    if (!this.toastEl) return;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastEl.textContent = message;
    this.toastEl.classList.remove('is-hidden');
    this.toastTimer = setTimeout(() => {
      this.toastEl?.classList.add('is-hidden');
    }, 2200);
  }

  private async captureSelectedSegment() {
    const seg = this.selectedSegment || this.currentSegments.find((s) => s.isHanzi);
    if (!seg || !this.currentCue) return;
    const video = this.callbacks.getVideo();
    const timestampSec =
      video && Number.isFinite(video.currentTime)
        ? Math.round(video.currentTime)
        : Math.round(this.currentCue.startSec || 0);

    await this.callbacks.onCaptureCard({
      token: seg.text,
      pinyin: seg.pinyin,
      meaning: seg.meaning,
      sentence: this.currentCue.text,
      timestampSec
    });
    this.showToast(`Captured “${seg.text}” for LinguaPlay FSRS`);
  }

  private handleKeydown(e: KeyboardEvent) {
    if (!this.settings.enabled || !this.currentCue) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.isContentEditable)
    ) {
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    const key = e.key.toLowerCase();
    if (key === 'a') {
      const video = this.callbacks.getVideo();
      if (video && Number.isFinite(this.currentCue.startSec)) {
        e.preventDefault();
        video.currentTime = Math.max(0, this.currentCue.startSec - 0.15);
        void video.play().catch(() => {});
        this.showToast('Repeating current cue');
      }
      return;
    }

    if (key === 's') {
      e.preventDefault();
      const order: PinyinDisplayMode[] = ['always', 'hover', 'off'];
      const next = order[(order.indexOf(this.settings.pinyinMode) + 1) % order.length];
      this.settings = { ...this.settings, pinyinMode: next };
      this.syncVisibility();
      this.callbacks.onTogglePinyinMode(next);
      this.showToast(`Pinyin: ${next}`);
      return;
    }

    if (key === 'e') {
      e.preventDefault();
      void this.captureSelectedSegment();
      return;
    }

    if (e.code === 'Space' && this.pausedByHover) {
      const video = this.callbacks.getVideo();
      if (video) {
        e.preventDefault();
        if (video.paused) {
          this.pausedByHover = false;
          void video.play().catch(() => {});
        } else {
          video.pause();
        }
      }
    }
  }

  private resumeIfPausedByHover() {
    if (!this.pausedByHover) return;
    this.pausedByHover = false;
    const video = this.callbacks.getVideo();
    if (video && video.paused) {
      void video.play().catch(() => {});
    }
  }

  private syncVisibility() {
    if (!this.barEl) return;
    this.barEl.dataset.pinyin = this.settings.pinyinMode;
    const shouldShow = this.settings.enabled && this.currentSegments.some((s) => s.isHanzi);
    this.barEl.classList.toggle('is-hidden', !shouldShow);
  }

  public getShadowRoot(): ShadowRoot | null {
    return this.shadow;
  }

  public destroy() {
    this.resumeIfPausedByHover();
    if (this.toastTimer) clearTimeout(this.toastTimer);
    if (this.keydownHandler) {
      document.removeEventListener('keydown', this.keydownHandler);
      this.keydownHandler = null;
    }
    this.hostEl?.remove();
    this.hostEl = null;
    this.shadow = null;
  }
}
