import {
  clamp,
  debounce,
  escapeHtml,
  formatClockTime,
  formatSrtTimestamp,
  readStorageJson,
  readStorageString,
  writeStorageJson,
  writeStorageString
} from '../js/engine/sharedUtils.ts';
import {
  getActiveMediaAdapter,
  HtmlMediaLike,
  HtmlMediaPlaybackAdapter,
  MAX_PLAYBACK_RATE,
  MIN_PLAYBACK_RATE,
  setActiveMediaAdapter
} from '../js/engine/mediaPlaybackAdapter.ts';
import { progressStore } from '../js/engine/progressStore.ts';
import { mediaCardStore } from '../js/engine/mediaCardStore.ts';
import { wordStatusStore } from '../js/engine/wordStatusStore.ts';
import { wordNotesStore } from '../js/engine/wordNotesStore.ts';
import { bookmarkStore } from '../js/engine/bookmarkStore.ts';
import { toneStatsStore } from '../js/engine/toneStatsStore.ts';
import { customLessonStore } from '../js/engine/customLessonStore.ts';
import { subtitleTimingStore } from '../js/engine/subtitleTimingOffset.ts';

function createMockMedia(overrides: Partial<HtmlMediaLike> = {}): HtmlMediaLike & {
  playCalls: number;
  pauseCalls: number;
  _paused: boolean;
} {
  const media = {
    currentTime: 0,
    duration: 120,
    _paused: true,
    get paused() {
      return this._paused;
    },
    playbackRate: 1,
    muted: false,
    volume: 1,
    playCalls: 0,
    pauseCalls: 0,
    play() {
      this.playCalls += 1;
      this._paused = false;
      return Promise.resolve();
    },
    pause() {
      this.pauseCalls += 1;
      this._paused = true;
    },
    ...overrides
  };
  return media;
}

function clearAllLearnerStores() {
  progressStore.resetAll();
  mediaCardStore.clearAll();
  wordStatusStore.restoreSnapshot({});
  wordNotesStore.clearAll();
  bookmarkStore.clearAll();
  toneStatsStore.reset();
  customLessonStore.clearAll();
  subtitleTimingStore.clearAll();
}

describe('Sprint 6 — Shared Utilities (sharedUtils.ts)', () => {
  test('escapeHtml escapes all five HTML metacharacters cleanly', () => {
    expect(escapeHtml(`<span class="x" data-a='y'>A & B</span>`)).toBe(
      '&lt;span class=&quot;x&quot; data-a=&#39;y&#39;&gt;A &amp; B&lt;/span&gt;'
    );
    expect(escapeHtml('你好，世界')).toBe('你好，世界');
  });

  test('clamp, formatClockTime, and formatSrtTimestamp handle bounds and edge inputs', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(42, 0, 10)).toBe(10);

    expect(formatClockTime(-5)).toBe('0:00');
    expect(formatClockTime(Number.NaN)).toBe('0:00');
    expect(formatClockTime(65.9)).toBe('1:05');
    expect(formatClockTime(3661)).toBe('1:01:01');

    expect(formatSrtTimestamp(0)).toBe('00:00:00,000');
    expect(formatSrtTimestamp(-2)).toBe('00:00:00,000');
    expect(formatSrtTimestamp(3723.456)).toBe('01:02:03,456');
  });

  test('debounce coalesces rapid invocations and safe storage helpers handle missing window gracefully', async () => {
    const calls: string[] = [];
    const fn = debounce((val: string) => calls.push(val), 25);
    fn('a');
    fn('b');
    fn('c');
    expect(calls).toEqual([]);
    await new Promise((r) => setTimeout(r, 45));
    expect(calls).toEqual(['c']);

    // Verify cancel prevents invocation
    fn('cancelled');
    fn.cancel();
    await new Promise((r) => setTimeout(r, 45));
    expect(calls).toEqual(['c']);

    // In Node Jest environment without localStorage, helpers fail safely without throwing
    expect(readStorageString('nonexistent_key')).toBeNull();
    expect(readStorageJson('nonexistent_key', null)).toBeNull();
    expect(typeof writeStorageString('nonexistent_key', 'val')).toBe('boolean');
    expect(typeof writeStorageJson('nonexistent_key', { ok: true })).toBe('boolean');
  });
});

describe('Sprint 6 — Portable JSON Backup Round-Trip Integrity', () => {
  beforeEach(() => {
    clearAllLearnerStores();
  });

  afterAll(() => {
    clearAllLearnerStores();
  });

  test('export -> clear ALL stores -> import restores identical state across all 8 learner stores', () => {
    // 1. Seed progressStore (goals, activity including wordsMastered/drillsCompleted, lessonProgress, completedLessonIds)
    progressStore.setDailyGoals(25, 18);
    progressStore.recordReview();
    progressStore.recordWordInspect();
    progressStore.recordStudySeconds(95);
    progressStore.recordCharsImmersed(42);
    progressStore.recordWordsMastered(3);
    progressStore.recordDrillCompleted();
    progressStore.recordLessonOpened('iron_fan_1941');
    progressStore.recordLessonProgress('iron_fan_1941', 124.5, 600);
    progressStore.recordLessonProgress('housewarming_visit', 295, 300);

    // 2. Seed mediaCardStore
    mediaCardStore.upsertCard({
      token: '学习',
      pinyin: 'xué xí',
      meaning: 'to study; to learn',
      sentence: '我每天学习中文。',
      translation: 'I study Chinese every day.',
      clipStart: 12.2,
      clipEnd: 15.8,
      lessonTitle: 'Housewarming Visit',
      note: 'Study + practice'
    });

    // 3. Seed wordStatusStore
    wordStatusStore.setStatus('学习', 3);
    wordStatusStore.setStatus('习惯', 1);
    wordStatusStore.setStatus('朋友', 2);
    wordStatusStore.setStatus('啊', 4);

    // 4. Seed wordNotesStore
    wordNotesStore.setNote('习惯', 'xi2 guan4 — habit (remember 习 from 学习)');

    // 5. Seed bookmarkStore
    bookmarkStore.add({
      lessonId: 'iron_fan_1941',
      lessonTitle: 'Princess Iron Fan',
      subtitleId: 7,
      start: 44.1,
      end: 47.9,
      text: '快把芭蕉扇借给我！',
      translation: 'Quickly lend me the banana-leaf fan!',
      note: 'Great 把 construction example'
    });

    // 6. Seed toneStatsStore
    toneStatsStore.recordAttempt('2-4', true);
    toneStatsStore.recordAttempt('2-4', false);
    toneStatsStore.recordAttempt('3-3', true);

    // 7. Seed customLessonStore (audio podcast with transient blob URL + standard video script)
    const audioLesson = customLessonStore.createLesson({
      title: 'Beijing Morning Commute Podcast',
      level: 'HSK 3',
      category: 'Audio Podcast',
      rawInput: '[00:01.00]早上好，欢迎收听今天的播客。 | Good morning, welcome to today’s podcast.\n[00:05.50]我们聊聊北京的咖啡馆。 | Let’s chat about cafes in Beijing.',
      mediaKind: 'audio',
      audioFileName: 'commute_ep1.mp3',
      durationSec: 420,
      mediaUrl: 'blob:https://example.local/ephemeral-audio-id'
    });

    // 8. Seed subtitleTimingStore
    subtitleTimingStore.set('iron_fan_1941', {
      offsetMs: -350,
      scale: 1.0012,
      anchorA: { cueIndex: 0, cueId: 1, rawStart: 5.0, targetTime: 4.65, previewText: '第一句' },
      anchorB: { cueIndex: 20, cueId: 21, rawStart: 105.0, targetTime: 104.77, previewText: '第二十一句' }
    });

    // Capture snapshots BEFORE export
    const expectedProgress = progressStore.getSnapshot();
    const expectedCards = mediaCardStore.getAllCards();
    const expectedStatuses = wordStatusStore.exportMap();
    const expectedNotes = wordNotesStore.exportMap();
    const expectedBookmarks = bookmarkStore.getAll();
    const expectedTones = toneStatsStore.exportMap();
    const expectedSync = subtitleTimingStore.exportMap();

    // Export JSON
    const backupJson = progressStore.exportBackupJSON();

    // Clear ALL 8 stores completely
    clearAllLearnerStores();
    expect(progressStore.getSnapshot().completedLessonIds).toEqual([]);
    expect(Object.keys(progressStore.getSnapshot().lessonProgress)).toHaveLength(0);
    expect(mediaCardStore.getAllCards()).toHaveLength(0);
    expect(Object.keys(wordStatusStore.exportMap())).toHaveLength(0);
    expect(Object.keys(wordNotesStore.exportMap())).toHaveLength(0);
    expect(bookmarkStore.getAll()).toHaveLength(0);
    expect(Object.keys(toneStatsStore.exportMap())).toHaveLength(0);
    expect(customLessonStore.getAll()).toHaveLength(0);
    expect(Object.keys(subtitleTimingStore.exportMap())).toHaveLength(0);

    // Import JSON back
    const result = progressStore.importBackupJSON(backupJson);
    expect(result.importedCards).toBe(1);
    expect(result.importedDays).toBeGreaterThanOrEqual(1);

    // Assert deep restoration across ALL 8 stores
    const restoredProgress = progressStore.getSnapshot();
    expect(restoredProgress.dailyGoalReviews).toBe(expectedProgress.dailyGoalReviews);
    expect(restoredProgress.dailyGoalMinutes).toBe(expectedProgress.dailyGoalMinutes);
    expect(restoredProgress.lastActiveDate).toBe(expectedProgress.lastActiveDate);
    expect(restoredProgress.completedLessonIds).toEqual(expectedProgress.completedLessonIds);
    expect(restoredProgress.lessonProgress).toEqual(expectedProgress.lessonProgress);
    expect(restoredProgress.activityByDate).toEqual(expectedProgress.activityByDate);

    expect(mediaCardStore.getAllCards()).toEqual(expectedCards);
    expect(wordStatusStore.exportMap()).toEqual(expectedStatuses);
    expect(wordNotesStore.exportMap()).toEqual(expectedNotes);
    expect(bookmarkStore.getAll()).toEqual(expectedBookmarks);
    expect(toneStatsStore.exportMap()).toEqual(expectedTones);
    expect(subtitleTimingStore.exportMap()).toEqual(expectedSync);

    const restoredLessons = customLessonStore.getAll();
    expect(restoredLessons).toHaveLength(1);
    expect(restoredLessons[0].id).toBe(audioLesson.id);
    expect(restoredLessons[0].mediaKind).toBe('audio');
    expect(restoredLessons[0].audioFileName).toBe('commute_ep1.mp3');
    expect(restoredLessons[0].durationSec).toBe(420);
    // Ephemeral blob: URLs must be stripped on restore so audio lessons don't bind dead URLs cross-device
    expect(restoredLessons[0].videoUrl).toBe('');
  });

  test('importBackupJSON handles legacy minimal v1 backups gracefully and rejects unknown versions', () => {
    const legacyV1 = JSON.stringify({
      version: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      progress: {
        dailyGoalReviews: 9999, // clamped to 500
        dailyGoalMinutes: 0, // clamped to 1
        activityByDate: {
          '2026-01-01': {
            date: '2026-01-01',
            reviews: 8,
            wordsInspected: 12,
            studySeconds: 300,
            lessonsOpened: 1
          }
        }
      },
      mediaCards: []
    });

    const summary = progressStore.importBackupJSON(legacyV1);
    expect(summary.importedDays).toBe(1);
    expect(summary.importedCards).toBe(0);

    const snap = progressStore.getSnapshot();
    expect(snap.dailyGoalReviews).toBe(500);
    expect(snap.dailyGoalMinutes).toBe(1);
    expect(snap.activityByDate['2026-01-01'].wordsMastered).toBe(0);
    expect(snap.activityByDate['2026-01-01'].drillsCompleted).toBe(0);

    expect(() => progressStore.importBackupJSON(JSON.stringify({ version: 99 }))).toThrow(
      /Unrecognized LinguaPlay backup/
    );
  });
});

describe('Sprint 6 — MediaPlaybackAdapter Seam (Pre-Phase 54)', () => {
  afterEach(() => {
    setActiveMediaAdapter(null);
  });

  test('HtmlMediaPlaybackAdapter enforces safe bounds on seekTo, playbackRate, and volume/mute', () => {
    const mock = createMockMedia({ duration: 90, currentTime: 10 });
    const adapter = new HtmlMediaPlaybackAdapter(mock, 'video');

    expect(adapter.getKind()).toBe('video');
    expect(adapter.isPaused()).toBe(true);
    expect(adapter.getCurrentTime()).toBe(10);
    expect(adapter.getDuration()).toBe(90);

    // Play / Pause
    void adapter.play();
    expect(mock.playCalls).toBe(1);
    expect(adapter.isPaused()).toBe(false);
    adapter.pause();
    expect(mock.pauseCalls).toBe(1);
    expect(adapter.isPaused()).toBe(true);

    // Safe seek bounds
    adapter.seekTo(-15);
    expect(adapter.getCurrentTime()).toBe(0);
    adapter.seekTo(250);
    expect(adapter.getCurrentTime()).toBe(90);
    adapter.seekTo(42.5);
    expect(adapter.getCurrentTime()).toBe(42.5);
    adapter.seekTo(Number.NaN);
    expect(adapter.getCurrentTime()).toBe(42.5);

    // Rate clamping
    adapter.setPlaybackRate(0.05);
    expect(adapter.getPlaybackRate()).toBe(MIN_PLAYBACK_RATE);
    adapter.setPlaybackRate(12);
    expect(adapter.getPlaybackRate()).toBe(MAX_PLAYBACK_RATE);
    adapter.setPlaybackRate(1.25);
    expect(adapter.getPlaybackRate()).toBe(1.25);
    adapter.setPlaybackRate(Number.POSITIVE_INFINITY);
    expect(adapter.getPlaybackRate()).toBe(1.25);

    // Volume clamping + mute synchronization
    adapter.setVolume(0);
    expect(adapter.getVolume()).toBe(0);
    expect(adapter.isMuted()).toBe(true);
    adapter.setVolume(0.75);
    expect(adapter.getVolume()).toBe(0.75);
    expect(adapter.isMuted()).toBe(false);
    adapter.setVolume(2.5);
    expect(adapter.getVolume()).toBe(1);
    adapter.setMuted(true);
    expect(adapter.isMuted()).toBe(true);
  });

  test('HtmlMediaPlaybackAdapter reports video vs audio capability flags and updates active registry', () => {
    const mock = createMockMedia({ duration: 0 });
    const adapter = new HtmlMediaPlaybackAdapter(mock, 'video');

    expect(adapter.canCaptureFrame()).toBe(true);
    expect(adapter.canCacheOffline()).toBe(true);

    adapter.setKind('audio');
    expect(adapter.getKind()).toBe('audio');
    expect(adapter.canCaptureFrame()).toBe(false);
    expect(adapter.canCacheOffline()).toBe(true);

    // When duration is unknown (0), positive seekTo still works without clamping to 0
    adapter.seekTo(18.5);
    expect(adapter.getCurrentTime()).toBe(18.5);
    adapter.seekTo(-4);
    expect(adapter.getCurrentTime()).toBe(0);

    setActiveMediaAdapter(adapter);
    expect(getActiveMediaAdapter()).toBe(adapter);
  });
});
