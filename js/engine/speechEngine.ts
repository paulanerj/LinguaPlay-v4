/**
 * PURPOSE: Mandarin TTS Voice & Speech Rate Studio Engine (Phase 35).
 * WHY THIS EXISTS: Gives learners native voice selection (Mainland/Taiwan/Enhanced voices),
 *                  independent Mandarin TTS speech rate (0.7x–1.15x), and an Auto-Speak on
 *                  Word Tap toggle persisted across sessions.
 */

export interface SpeechPreferences {
  voiceURI: string;
  rate: number;
  autoSpeakOnTap: boolean;
}

export interface MandarinVoiceOption {
  voiceURI: string;
  name: string;
  lang: string;
  localService: boolean;
}

const STORAGE_KEY = 'linguaplay_speech_prefs_v1';

const DEFAULT_PREFS: SpeechPreferences = {
  voiceURI: '',
  rate: 0.95,
  autoSpeakOnTap: true
};

class SpeechEngine {
  private prefs: SpeechPreferences = { ...DEFAULT_PREFS };
  private voices: SpeechSynthesisVoice[] = [];
  private listeners: Array<() => void> = [];

  constructor() {
    this.loadPrefs();
    this.initVoices();
  }

  private loadPrefs() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<SpeechPreferences>;
      this.prefs = {
        voiceURI: typeof parsed.voiceURI === 'string' ? parsed.voiceURI : '',
        rate:
          typeof parsed.rate === 'number' && parsed.rate >= 0.5 && parsed.rate <= 1.5
            ? parsed.rate
            : DEFAULT_PREFS.rate,
        autoSpeakOnTap:
          typeof parsed.autoSpeakOnTap === 'boolean'
            ? parsed.autoSpeakOnTap
            : DEFAULT_PREFS.autoSpeakOnTap
      };
    } catch {
      this.prefs = { ...DEFAULT_PREFS };
    }
  }

  private savePrefs() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.prefs));
    } catch {
      // Ignore storage quota errors
    }
    this.notify();
  }

  private notify() {
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  private initVoices() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const refresh = () => {
      const all = window.speechSynthesis.getVoices() || [];
      this.voices = all;
      this.notify();
    };
    refresh();
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', refresh);
    } else {
      window.speechSynthesis.onvoiceschanged = refresh;
    }
  }

  getPreferences(): SpeechPreferences {
    return { ...this.prefs };
  }

  setVoiceURI(voiceURI: string) {
    this.prefs.voiceURI = voiceURI || '';
    this.savePrefs();
  }

  setRate(rate: number) {
    const clamped = Math.max(0.55, Math.min(1.4, Math.round(rate * 100) / 100));
    this.prefs.rate = clamped;
    this.savePrefs();
  }

  setAutoSpeakOnTap(enabled: boolean) {
    this.prefs.autoSpeakOnTap = Boolean(enabled);
    this.savePrefs();
  }

  getMandarinVoices(): MandarinVoiceOption[] {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && this.voices.length === 0) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }

    const rankVoice = (v: SpeechSynthesisVoice): number => {
      const lang = (v.lang || '').toLowerCase();
      const name = (v.name || '').toLowerCase();
      let score = 0;
      if (lang === 'zh-cn' || lang === 'zh_cn') score += 40;
      else if (lang.startsWith('zh-hans') || lang.startsWith('cmn')) score += 36;
      else if (lang === 'zh-tw' || lang === 'zh_tw') score += 28;
      else if (lang.startsWith('zh')) score += 20;
      if (/natural|neural|enhanced|premium|tingting|xiaoxiao|yunxi|meijia|sinji|google/.test(name)) {
        score += 12;
      }
      return score;
    };

    return this.voices
      .filter((v) => /^(zh|cmn)/i.test(v.lang || '') || /chinese|mandarin|普通话|中文/i.test(v.name || ''))
      .sort((a, b) => rankVoice(b) - rankVoice(a) || a.name.localeCompare(b.name))
      .map((v) => ({
        voiceURI: v.voiceURI,
        name: v.name,
        lang: v.lang,
        localService: v.localService
      }));
  }

  private resolveVoice(): SpeechSynthesisVoice | null {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
    if (this.voices.length === 0) {
      this.voices = window.speechSynthesis.getVoices() || [];
    }
    if (this.prefs.voiceURI) {
      const exact = this.voices.find((v) => v.voiceURI === this.prefs.voiceURI);
      if (exact) return exact;
    }
    const candidates = this.getMandarinVoices();
    if (candidates.length > 0) {
      return this.voices.find((v) => v.voiceURI === candidates[0].voiceURI) || null;
    }
    return null;
  }

  speak(text: string, rateOverride?: number) {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    const chosenVoice = this.resolveVoice();
    if (chosenVoice) {
      utterance.voice = chosenVoice;
      utterance.lang = chosenVoice.lang || 'zh-CN';
    } else {
      utterance.lang = 'zh-CN';
    }
    utterance.rate = rateOverride !== undefined ? rateOverride : this.prefs.rate;
    window.speechSynthesis.speak(utterance);
  }
}

export const speechEngine = new SpeechEngine();
