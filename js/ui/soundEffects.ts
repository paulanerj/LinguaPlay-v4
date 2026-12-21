/**
 * PURPOSE: Tactile Web Audio UI Sound Effects Synthesizer & Delegated Engine.
 * WHY THIS EXISTS: Gives every UI interaction crisp, subtle, low-latency audio feedback
 *                  without external MP3 downloads, with safe iOS Safari AudioContext unlock,
 *                  anti-double-trigger debouncing, and a persisted Settings toggle.
 */

export type SoundEffectType =
  | 'tap'
  | 'wordTap'
  | 'tab'
  | 'toggleOn'
  | 'toggleOff'
  | 'sheetOpen'
  | 'sheetClose'
  | 'save'
  | 'unsave'
  | 'flip'
  | 'step'
  | 'success'
  | 'error';

const STORAGE_KEY = 'linguaplay_sfx_enabled';

type AudioCtxCtor = typeof AudioContext;

class SoundEffectsEngine {
  private ctx: AudioContext | null = null;
  private enabled = true;
  private delegated = false;
  private lastPlayedAt = 0;
  private lastSemanticAt = 0;

  constructor() {
    this.enabled = this.readSavedPreference();
  }

  private readSavedPreference(): boolean {
    try {
      if (typeof localStorage === 'undefined') return true;
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw === null ? true : raw === 'true';
    } catch {
      return true;
    }
  }

  isEnabled(): boolean {
    return this.enabled;
  }

  setEnabled(enabled: boolean) {
    this.enabled = enabled;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, String(enabled));
      }
    } catch {
      // Ignore storage quota errors
    }
    if (enabled) {
      this.play('toggleOn', true);
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const win = window as Window & { webkitAudioContext?: AudioCtxCtor };
      const Ctor = window.AudioContext || win.webkitAudioContext;
      if (!Ctor) return null;
      try {
        this.ctx = new Ctor();
      } catch {
        return null;
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private tone(
    ctx: AudioContext,
    startTime: number,
    freqStart: number,
    freqEnd: number,
    durationSec: number,
    peakGain: number,
    wave: OscillatorType = 'sine'
  ) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.setValueAtTime(freqStart, startTime);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(40, freqEnd), startTime + durationSec);
    }

    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.008, durationSec * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + durationSec);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + durationSec + 0.01);
  }

  /**
   * Play a tactile micro-sound. Semantic calls (`isSemantic = true`) override generic
   * delegated clicks occurring in the same user gesture tick so no control ever double-beeps.
   */
  play(type: SoundEffectType, isSemantic = false) {
    if (!this.enabled) return;

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!isSemantic && nowMs - this.lastSemanticAt < 45) return;
    if (!isSemantic && nowMs - this.lastPlayedAt < 28) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    this.lastPlayedAt = nowMs;
    if (isSemantic) {
      this.lastSemanticAt = nowMs;
    }

    const t = ctx.currentTime;

    switch (type) {
      case 'tap':
        this.tone(ctx, t, 640, 420, 0.032, 0.035, 'triangle');
        break;

      case 'wordTap':
        this.tone(ctx, t, 740, 880, 0.042, 0.036, 'sine');
        break;

      case 'tab':
        this.tone(ctx, t, 500, 660, 0.038, 0.038, 'sine');
        break;

      case 'toggleOn':
        this.tone(ctx, t, 520, 520, 0.03, 0.036, 'sine');
        this.tone(ctx, t + 0.026, 760, 820, 0.045, 0.04, 'sine');
        break;

      case 'toggleOff':
        this.tone(ctx, t, 620, 410, 0.048, 0.034, 'sine');
        break;

      case 'sheetOpen':
        this.tone(ctx, t, 392, 523, 0.06, 0.032, 'sine');
        this.tone(ctx, t + 0.032, 523, 659, 0.065, 0.028, 'sine');
        break;

      case 'sheetClose':
        this.tone(ctx, t, 494, 330, 0.06, 0.03, 'sine');
        break;

      case 'save':
        this.tone(ctx, t, 587.3, 587.3, 0.06, 0.042, 'sine');
        this.tone(ctx, t + 0.055, 880, 932, 0.095, 0.045, 'sine');
        break;

      case 'unsave':
        this.tone(ctx, t, 466, 330, 0.065, 0.034, 'triangle');
        break;

      case 'flip':
        this.tone(ctx, t, 300, 680, 0.045, 0.036, 'triangle');
        this.tone(ctx, t + 0.028, 720, 560, 0.032, 0.022, 'sine');
        break;

      case 'step':
        this.tone(ctx, t, 460, 560, 0.026, 0.032, 'triangle');
        break;

      case 'success':
        this.tone(ctx, t, 523.25, 523.25, 0.065, 0.042, 'sine');
        this.tone(ctx, t + 0.055, 659.25, 659.25, 0.07, 0.042, 'sine');
        this.tone(ctx, t + 0.11, 783.99, 800, 0.11, 0.045, 'sine');
        break;

      case 'error':
        this.tone(ctx, t, 220, 175, 0.07, 0.044, 'triangle');
        this.tone(ctx, t + 0.065, 175, 145, 0.08, 0.038, 'triangle');
        break;
    }
  }

  /**
   * Attaches lightweight global delegation so every button, tab, switch, filter,
   * lesson card, and transcript row receives subtle tactile sound feedback automatically.
   */
  attachGlobalDelegation() {
    if (this.delegated || typeof document === 'undefined') return;
    this.delegated = true;

    // Safely unlock AudioContext on first iOS Safari touch/pointer gesture
    const unlock = () => {
      if (this.enabled) {
        this.ensureContext();
      }
    };
    document.addEventListener('pointerdown', unlock, { passive: true, once: true });
    document.addEventListener('touchstart', unlock, { passive: true, once: true });

    // Delegated click handler (capture = false so semantic controller handlers set lastSemanticAt first)
    document.addEventListener('click', (e) => {
      if (!this.enabled) return;
      const target = e.target as HTMLElement | null;
      if (!target || !target.closest) return;

      // Token tap
      if (target.closest('.token')) {
        this.play('wordTap');
        return;
      }

      // Tabs & segmented controls
      if (
        target.closest('.workspace-tab-btn') ||
        target.closest('.mobile-tab-btn') ||
        target.closest('.segmented-btn') ||
        target.closest('[role="tab"]')
      ) {
        this.play('tab');
        return;
      }

      // Role="switch" buttons (e.g. Loop / Auto-Pause)
      const roleSwitch = target.closest<HTMLElement>('[role="switch"]');
      if (roleSwitch) {
        const isChecked = roleSwitch.getAttribute('aria-checked') === 'true';
        this.play(isChecked ? 'toggleOn' : 'toggleOff');
        return;
      }

      // Transport / step controls
      if (
        target.closest('#btn-prev-line') ||
        target.closest('#btn-next-line') ||
        target.closest('#btn-replay-line') ||
        target.closest('#btn-cinema-back-5') ||
        target.closest('#btn-cinema-fwd-5') ||
        target.closest('.replay-btn') ||
        target.closest('[data-overlay-replay]')
      ) {
        this.play('step');
        return;
      }

      // All remaining buttons, filter tabs, lesson cards, transcript rows
      if (
        target.closest('button') ||
        target.closest('.lesson-art-card') ||
        target.closest('.lesson-hero-card') ||
        target.closest('.library-lesson-card') ||
        target.closest('.transcript-row')
      ) {
        this.play('tap');
      }
    });

    // Checkbox switches & select dropdowns
    document.addEventListener('change', (e) => {
      if (!this.enabled) return;
      const target = e.target as HTMLInputElement | HTMLSelectElement | null;
      if (!target) return;
      if (target.tagName === 'INPUT' && target.type === 'checkbox') {
        if (target.id === 'toggle-ui-sfx') return; // Handled directly by setEnabled
        this.play(target.checked ? 'toggleOn' : 'toggleOff', true);
      } else if (target.tagName === 'SELECT') {
        this.play('tap');
      }
    });
  }
}

export const soundEffects = new SoundEffectsEngine();
