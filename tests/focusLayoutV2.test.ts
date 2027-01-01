import {
  DEFAULT_FOCUS_LAYOUT_PREFS,
  detectPinyinTone,
  FOCUS_LAYOUT_PREFS_KEY,
  FocusLayoutController,
  isLongSubtitleCue,
  nextViewLock,
  normalizeFocusLayoutPrefs,
  resolveScriptBalanceScales,
  SCRIPT_BALANCE_PRESETS,
  shouldDockSubtitles
} from '../js/ui/focusLayoutController';
import type { MediaPlaybackAdapter } from '../js/engine/mediaPlaybackAdapter';

function createFakeAdapter(initiallyPaused: boolean): {
  adapter: MediaPlaybackAdapter;
  getPaused: () => boolean;
  playCount: () => number;
  pauseCount: () => number;
} {
  let paused = initiallyPaused;
  let plays = 0;
  let pauses = 0;
  const adapter: MediaPlaybackAdapter = {
    getKind: () => 'video',
    getCurrentTime: () => 12,
    seekTo: () => {},
    getDuration: () => 120,
    isPaused: () => paused,
    getPlaybackRate: () => 1,
    setPlaybackRate: () => {},
    getVolume: () => 1,
    setVolume: () => {},
    isMuted: () => false,
    setMuted: () => {},
    play: async () => {
      paused = false;
      plays++;
    },
    pause: () => {
      paused = true;
      pauses++;
    },
    canCaptureFrame: () => true,
    canCacheOffline: () => true
  };
  return {
    adapter,
    getPaused: () => paused,
    playCount: () => plays,
    pauseCount: () => pauses
  };
}

const memoryStore = new Map<string, string>();
const mockLocalStorage: Storage = {
  get length() {
    return memoryStore.size;
  },
  clear: () => memoryStore.clear(),
  getItem: (key: string) => (memoryStore.has(key) ? memoryStore.get(key)! : null),
  key: (index: number) => Array.from(memoryStore.keys())[index] ?? null,
  removeItem: (key: string) => {
    memoryStore.delete(key);
  },
  setItem: (key: string, value: string) => {
    memoryStore.set(key, String(value));
  }
};

describe('Branch ui-focus-v2 — FocusLayoutController & helpers', () => {
  beforeAll(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      value: mockLocalStorage,
      configurable: true,
      writable: true
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: mockLocalStorage,
        dispatchEvent: () => true
      },
      configurable: true,
      writable: true
    });
  });

  beforeEach(() => {
    memoryStore.clear();
  });

  test('normalizeFocusLayoutPrefs enforces confirmed defaults and sanitizes bad fields', () => {
    const def = normalizeFocusLayoutPrefs(null);
    expect(def).toEqual(DEFAULT_FOCUS_LAYOUT_PREFS);
    expect(def.layout).toBe('focus-v2');
    expect(def.viewLock).toBe('split');
    expect(def.pinyinMode).toBe('unknown');
    expect(def.englishVisible).toBe(true);
    expect(def.subtitleStyle).toBe('chips');
    expect(def.karaokeMode).toBe(false);
    expect(def.zenMode).toBe(false);

    const sanitized = normalizeFocusLayoutPrefs({
      layout: 'invalid',
      viewLock: 'unknown-view',
      pinyinMode: 'bogus',
      englishVisible: 'nope',
      subtitleStyle: 'chips',
      karaokeMode: true,
      zenMode: 'bad'
    });
    expect(sanitized.layout).toBe('focus-v2');
    expect(sanitized.viewLock).toBe('split');
    expect(sanitized.pinyinMode).toBe('unknown');
    expect(sanitized.englishVisible).toBe(true);
    expect(sanitized.subtitleStyle).toBe('chips');
    expect(sanitized.karaokeMode).toBe(true);
    expect(sanitized.zenMode).toBe(false);
  });

  test('nextViewLock cycles Split -> Focus -> Lines -> Split cleanly and isLongSubtitleCue detects long lines', () => {
    expect(nextViewLock('split')).toBe('focus');
    expect(nextViewLock('focus')).toBe('lines');
    expect(nextViewLock('lines')).toBe('split');

    expect(isLongSubtitleCue('你好吗？')).toBe(false);
    expect(isLongSubtitleCue('片名：铁扇公主')).toBe(false);
    expect(isLongSubtitleCue('今天天气真舒服，我们一起去北京公园散步聊天看风景吧！')).toBe(true);
  });

  test('detectPinyinTone identifies tones 1 through 5 accurately', () => {
    expect(detectPinyinTone('mā')).toBe(1);
    expect(detectPinyinTone('gōng fū')).toBe(1);
    expect(detectPinyinTone('nán')).toBe(2);
    expect(detectPinyinTone('xué xí')).toBe(2);
    expect(detectPinyinTone('nǐ hǎo')).toBe(3);
    expect(detectPinyinTone('hěn')).toBe(3);
    expect(detectPinyinTone('shì')).toBe(4);
    expect(detectPinyinTone('zài jiàn')).toBe(4);
    expect(detectPinyinTone('de')).toBe(5);
    expect(detectPinyinTone('ma')).toBe(5);
    expect(detectPinyinTone('')).toBe(5);
  });

  test('shouldDockSubtitles docks in Focus v2 and during YouTube playback in Classic', () => {
    expect(shouldDockSubtitles('focus-v2', false)).toBe(true);
    expect(shouldDockSubtitles('focus-v2', true)).toBe(true);
    expect(shouldDockSubtitles('classic', true)).toBe(true);
    expect(shouldDockSubtitles('classic', false)).toBe(false);
  });

  test('FocusLayoutController persists layout, viewLock, pinyin, English, chips/clean, karaoke & zen toggles', () => {
    const ctrl = new FocusLayoutController();
    expect(ctrl.isFocusV2()).toBe(true);
    expect(ctrl.isDocked()).toBe(true);
    expect(ctrl.getPrefs().viewLock).toBe('split');

    expect(ctrl.cycleViewLock()).toBe('focus');
    expect(ctrl.cycleViewLock()).toBe('lines');
    ctrl.setPinyinMode('all');
    ctrl.setEnglishVisible(false);
    ctrl.setSubtitleStyle('clean');
    ctrl.setKaraokeMode(true);
    ctrl.setZenMode(true);
    ctrl.setLayout('classic');

    expect(ctrl.isFocusV2()).toBe(false);
    expect(ctrl.isDocked()).toBe(false);

    // Classic still docks when YouTube is active
    ctrl.setYouTubeActive(true);
    expect(ctrl.isDocked()).toBe(true);

    // Fresh instance reloads persisted preferences cleanly
    const reloaded = new FocusLayoutController();
    expect(reloaded.getPrefs()).toEqual({
      layout: 'classic',
      viewLock: 'lines',
      pinyinMode: 'all',
      scriptBalance: 'speaking',
      scriptBalanceFineTune: 0,
      englishVisible: false,
      subtitleStyle: 'clean',
      karaokeMode: true,
      zenMode: true
    });
    expect(localStorage.getItem(FOCUS_LAYOUT_PREFS_KEY)).toContain('"viewLock":"lines"');
  });

  test('Script Balance presets, fine-tune clamping, and persistence behave deterministically', () => {
    expect(SCRIPT_BALANCE_PRESETS.speaking.pinyinScale).toBe(1.28);
    expect(SCRIPT_BALANCE_PRESETS.speaking.hanziScale).toBe(0.86);
    expect(resolveScriptBalanceScales('balanced', 0)).toEqual({ pinyinScale: 1, hanziScale: 1 });
    expect(resolveScriptBalanceScales('reading', 0)).toEqual({ pinyinScale: 0.85, hanziScale: 1.12 });
    expect(resolveScriptBalanceScales('speaking', 99).pinyinScale).toBeLessThanOrEqual(1.44);
    expect(resolveScriptBalanceScales('reading', -99).pinyinScale).toBeGreaterThanOrEqual(0.72);

    const ctrl = new FocusLayoutController();
    expect(ctrl.getPrefs().scriptBalance).toBe('speaking');
    ctrl.setScriptBalance('reading');
    ctrl.setScriptBalanceFineTune(2);
    const reloaded = new FocusLayoutController();
    expect(reloaded.getPrefs().scriptBalance).toBe('reading');
    expect(reloaded.getPrefs().scriptBalanceFineTune).toBe(2);
    // Selecting a new preset resets fine-tune back to 0
    reloaded.setScriptBalance('balanced');
    expect(reloaded.getPrefs().scriptBalance).toBe('balanced');
    expect(reloaded.getPrefs().scriptBalanceFineTune).toBe(0);
  });

  test('Lower-third Word Sheet auto-pauses playing video and auto-resumes on close', () => {
    const ctrl = new FocusLayoutController();
    const media = createFakeAdapter(false);

    expect(ctrl.notifyWordSheetOpened(media.adapter)).toBe(true);
    expect(media.getPaused()).toBe(true);
    expect(media.pauseCount()).toBe(1);
    expect(ctrl.wasPausedByWordSheet()).toBe(true);

    expect(ctrl.notifyWordSheetClosed(media.adapter)).toBe(true);
    expect(media.getPaused()).toBe(false);
    expect(media.playCount()).toBe(1);
    expect(ctrl.wasPausedByWordSheet()).toBe(false);
  });

  test('Lower-third Word Sheet does NOT auto-resume if video was already paused before tap', () => {
    const ctrl = new FocusLayoutController();
    const media = createFakeAdapter(true);

    expect(ctrl.notifyWordSheetOpened(media.adapter)).toBe(false);
    expect(media.pauseCount()).toBe(0);
    expect(ctrl.wasPausedByWordSheet()).toBe(false);

    expect(ctrl.notifyWordSheetClosed(media.adapter)).toBe(false);
    expect(media.getPaused()).toBe(true);
    expect(media.playCount()).toBe(0);
  });

  test('Lower-third Word Sheet does NOT auto-pause in Classic mode', () => {
    const ctrl = new FocusLayoutController();
    ctrl.setLayout('classic');
    const media = createFakeAdapter(false);

    expect(ctrl.notifyWordSheetOpened(media.adapter)).toBe(false);
    expect(media.getPaused()).toBe(false);
    expect(ctrl.notifyWordSheetClosed(media.adapter)).toBe(false);
  });

  test('Phase 66B: capturePlaybackStateBeforeWordTap preserves wasPlayingBeforeInspect across word swaps', () => {
    const ctrl = new FocusLayoutController();
    const media = createFakeAdapter(false);

    // 1. Capture while playing BEFORE frozen uiBindings.ts pauses video
    expect(ctrl.capturePlaybackStateBeforeWordTap(media.adapter, false)).toBe(true);
    media.adapter.pause(); // simulates frozen uiBindings.ts synchronous pause
    expect(ctrl.notifyWordSheetOpened(media.adapter)).toBe(true);
    expect(ctrl.wasPausedByWordSheet()).toBe(true);

    // 2. Swapping to a second word while Word Card is open MUST preserve wasPlayingBeforeInspect
    expect(ctrl.capturePlaybackStateBeforeWordTap(media.adapter, true)).toBe(true);
    expect(ctrl.wasPausedByWordSheet()).toBe(true);

    // 3. Dismissing resumes playback cleanly
    expect(ctrl.notifyWordSheetClosed(media.adapter)).toBe(true);
    expect(media.getPaused()).toBe(false);
    expect(media.playCount()).toBe(1);
    expect(ctrl.wasPausedByWordSheet()).toBe(false);
  });

  test('Phase 66B: Single Active Overlay coordinator closes all other overlays cleanly', () => {
    const ctrl = new FocusLayoutController();
    const closed: string[] = [];
    ctrl.registerOverlay('word-sheet', () => closed.push('word-sheet'));
    ctrl.registerOverlay('options-sheet', () => closed.push('options-sheet'));
    ctrl.registerOverlay('library', () => closed.push('library'));
    ctrl.registerOverlay('reading-studio', () => closed.push('reading-studio'));

    ctrl.notifyOverlayOpened('options-sheet');
    expect(closed).toEqual(['word-sheet', 'library', 'reading-studio']);

    closed.length = 0;
    ctrl.closeAllOverlays();
    expect(closed).toEqual(['word-sheet', 'options-sheet', 'library', 'reading-studio']);
  });
});
