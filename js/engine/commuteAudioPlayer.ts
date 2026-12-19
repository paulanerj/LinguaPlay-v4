/**
 * PURPOSE: Hands-Free Commute Audio Review Engine (Phase 16).
 * WHY THIS EXISTS: Loops through saved FSRS cards or active lesson lines completely hands-free:
 *                  Mandarin prompt -> active recall pause -> English meaning -> Mandarin repeat,
 *                  with screen wake-lock support for walking or commuting.
 */

export type CommutePhase = 'idle' | 'mandarin-prompt' | 'recall-pause' | 'english-reveal' | 'mandarin-repeat';

export interface CommuteAudioItem {
  id: string;
  hanzi: string;
  pinyin: string;
  meaning: string;
  sentence?: string;
  translation?: string;
  sourceLabel?: string;
}

export interface CommutePlayerSnapshot {
  isPlaying: boolean;
  phase: CommutePhase;
  currentIndex: number;
  total: number;
  speed: number;
  recallPauseMs: number;
  currentItem: CommuteAudioItem | null;
}

export class CommuteAudioPlayer {
  private queue: CommuteAudioItem[] = [];
  private currentIndex = 0;
  private isPlaying = false;
  private phase: CommutePhase = 'idle';
  private speed = 0.9;
  private recallPauseMs = 2400;
  private runToken = 0;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private wakeLock: { release?: () => Promise<void> } | null = null;
  private listeners: Array<(snap: CommutePlayerSnapshot) => void> = [];

  subscribe(fn: (snap: CommutePlayerSnapshot) => void): () => void {
    this.listeners.push(fn);
    fn(this.getSnapshot());
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  getSnapshot(): CommutePlayerSnapshot {
    return {
      isPlaying: this.isPlaying,
      phase: this.phase,
      currentIndex: this.currentIndex,
      total: this.queue.length,
      speed: this.speed,
      recallPauseMs: this.recallPauseMs,
      currentItem: this.queue[this.currentIndex] || null
    };
  }

  private emit() {
    const snap = this.getSnapshot();
    this.listeners.forEach((fn) => fn(snap));
  }

  setQueue(items: CommuteAudioItem[]) {
    const sameFirst = items[0]?.id === this.queue[0]?.id && items.length === this.queue.length;
    this.queue = items;
    if (!sameFirst) {
      this.currentIndex = 0;
    } else if (this.currentIndex >= this.queue.length) {
      this.currentIndex = Math.max(0, this.queue.length - 1);
    }
    this.emit();
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.emit();
  }

  setRecallPauseMs(ms: number) {
    this.recallPauseMs = ms;
    this.emit();
  }

  private clearPending() {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private async requestWakeLock() {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release?: () => Promise<void> }> };
      };
      if (nav.wakeLock) {
        this.wakeLock = await nav.wakeLock.request('screen');
      }
    } catch {
      // Optional enhancement; ignore if denied or unsupported
    }
  }

  private releaseWakeLock() {
    if (this.wakeLock?.release) {
      void this.wakeLock.release().catch(() => {});
      this.wakeLock = null;
    }
  }

  private speakAsync(text: string, lang: string, rate: number, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      if (token !== this.runToken || !this.isPlaying) {
        resolve(false);
        return;
      }
      if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
        this.pendingTimer = setTimeout(() => resolve(token === this.runToken && this.isPlaying), 1200);
        return;
      }

      window.speechSynthesis.cancel();
      const utt = new SpeechSynthesisUtterance(text);
      utt.lang = lang;
      utt.rate = rate;

      let settled = false;
      const done = (ok: boolean) => {
        if (settled) return;
        settled = true;
        resolve(ok && token === this.runToken && this.isPlaying);
      };

      utt.onend = () => done(true);
      utt.onerror = () => done(true);

      // Guard timeout so a stalled mobile TTS engine never freezes the loop
      this.pendingTimer = setTimeout(() => done(true), 12000);
      window.speechSynthesis.speak(utt);
    });
  }

  private waitAsync(ms: number, token: number): Promise<boolean> {
    return new Promise((resolve) => {
      this.pendingTimer = setTimeout(() => {
        resolve(token === this.runToken && this.isPlaying);
      }, ms);
    });
  }

  private async runCycle(token: number) {
    while (token === this.runToken && this.isPlaying && this.queue.length > 0) {
      const item = this.queue[this.currentIndex];
      if (!item) break;

      // Step 1: Mandarin prompt
      this.phase = 'mandarin-prompt';
      this.emit();
      const promptText = item.sentence && item.sentence !== item.hanzi
        ? `${item.hanzi}。${item.sentence}`
        : item.hanzi;
      if (!(await this.speakAsync(promptText, 'zh-CN', this.speed, token))) break;

      // Step 2: Active recall silence window
      this.phase = 'recall-pause';
      this.emit();
      if (!(await this.waitAsync(this.recallPauseMs, token))) break;

      // Step 3: English meaning reveal
      this.phase = 'english-reveal';
      this.emit();
      const englishGloss = item.translation || item.meaning;
      if (englishGloss) {
        if (!(await this.speakAsync(englishGloss, 'en-US', 1.0, token))) break;
      }

      // Step 4: Mandarin reinforcement repeat
      this.phase = 'mandarin-repeat';
      this.emit();
      if (!(await this.waitAsync(450, token))) break;
      if (!(await this.speakAsync(item.hanzi, 'zh-CN', this.speed, token))) break;
      if (!(await this.waitAsync(850, token))) break;

      // Advance cleanly (loop around seamlessly)
      this.currentIndex = (this.currentIndex + 1) % this.queue.length;
      this.emit();
    }
  }

  play() {
    if (this.queue.length === 0) return;
    this.runToken++;
    this.isPlaying = true;
    void this.requestWakeLock();
    this.emit();
    void this.runCycle(this.runToken);
  }

  pause() {
    this.runToken++;
    this.isPlaying = false;
    this.phase = 'idle';
    this.clearPending();
    this.releaseWakeLock();
    this.emit();
  }

  toggle() {
    if (this.isPlaying) this.pause();
    else this.play();
  }

  next() {
    if (this.queue.length === 0) return;
    const wasPlaying = this.isPlaying;
    this.clearPending();
    this.runToken++;
    this.currentIndex = (this.currentIndex + 1) % this.queue.length;
    this.emit();
    if (wasPlaying) {
      void this.runCycle(this.runToken);
    }
  }

  prev() {
    if (this.queue.length === 0) return;
    const wasPlaying = this.isPlaying;
    this.clearPending();
    this.runToken++;
    this.currentIndex = (this.currentIndex - 1 + this.queue.length) % this.queue.length;
    this.emit();
    if (wasPlaying) {
      void this.runCycle(this.runToken);
    }
  }
}

export const commuteAudioPlayer = new CommuteAudioPlayer();
