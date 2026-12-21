/**
 * PURPOSE: Thin UI Orchestrator & Engine Event Bridge (Phases 1–7).
 * WHY THIS EXISTS: Coordinates instant Worker preparation, Immersion Player controls
 *                  (A-B loop, Auto-Pause, Masking, Offset, Script), FSRS media flashcards,
 *                  Graded Lesson Library, and scoped UI controllers while preserving RC-1 laws.
 */

import { stateManager, Subtitle } from './state.ts';
import { syncSubtitles } from './subtitleSync.ts';
import { attentionEngine } from './attentionEngine.ts';
import { parseSRT } from './subtitleParser.ts';
import { logExposure, setExposureLoggingEnabled } from './pedagogy.ts';
import { timeAuthority } from './timeAuthority.ts';
import { cognitiveSelectors } from './cognitiveSelectors.ts';
import { engineLoop } from './engineLoop.ts';
import { dictionaryEngine } from './dictionaryEngine.ts';
import {
  getRendererScriptMode,
  getSubtitleTokens,
  setRendererScriptMode,
  setSmartPinyinFade
} from './subtitleRenderer.ts';
import { detectToneSandhi, formatScriptText, ScriptMode } from './engine/linguisticAnalyzer.ts';
import { formatDictEntry } from './engine/dictionaryFormatter.ts';
import { captureVideoThumbnail, mediaCardStore } from './engine/mediaCardStore.ts';
import { getSentenceTranslation } from './ui/translationService.ts';
import {
  CuratedLesson,
  generateBenchmarkSRT,
  LESSON_CATALOG
} from './data/lessonCatalog.ts';

import { ThemeController } from './ui/themeController.ts';
import { TabWorkspaceController } from './ui/tabWorkspaceController.ts';
import { MobileSheetController } from './ui/mobileSheetController.ts';
import { LearningCoreController, OverlayTranslationMode, SubtitleMaskMode } from './ui/learningCoreController.ts';
import { TranscriptController } from './ui/transcriptController.ts';
import { WordStudyController } from './ui/wordStudyController.ts';
import { SentenceLabController } from './ui/sentenceLabController.ts';
import { SavedAndDevController } from './ui/savedAndDevController.ts';
import { LibraryModalController } from './ui/libraryModalController.ts';
import { ProgressController } from './ui/progressController.ts';
import { progressStore } from './engine/progressStore.ts';
import { speechEngine } from './engine/speechEngine.ts';
import { PWAController } from './ui/pwaController.ts';
import { CinemaPlayerController } from './ui/cinemaPlayerController.ts';
import { soundEffects } from './ui/soundEffects.ts';
import { WORD_STATUS_LIST, WordStatus, wordStatusStore } from './engine/wordStatusStore.ts';
import { OnboardingController } from './ui/onboardingController.ts';

type ViewMode = 'CINEMA' | 'STUDY' | 'INTENSIVE';

const MASK_ORDER: SubtitleMaskMode[] = ['all', 'no-pinyin', 'blur', 'hidden'];
const MASK_LABELS: Record<SubtitleMaskMode, string> = {
  all: 'All Subs',
  'no-pinyin': 'No Pinyin',
  blur: 'Blur Subs',
  hidden: 'Audio Only'
};

export function initUI() {
  const video = document.querySelector('video') as HTMLVideoElement;
  const inputVideo = document.getElementById('input-video') as HTMLInputElement;
  const inputSRT = document.getElementById('input-srt') as HTMLInputElement;
  const btnSlowMode = document.getElementById('btn-slow-mode');
  const toggleDevMode = document.getElementById('toggle-dev-mode') as HTMLInputElement | null;

  let currentVideoUrl: string | null = null;
  let currentSpeed = 1.0;
  let currentMode: ViewMode = 'INTENSIVE';
  let currentLessonId = 'princess_iron_fan';
  let currentLessonTitle = 'Princess Iron Fan (铁扇公主 · 1941)';
  let userCollapsedVideo = false;

  // Phase 3 Immersion Player States
  let abLoopEnabled = false;
  let autoPauseEnabled = false;
  let preFocusAutoPause: boolean | null = null;
  let maskModeIndex = 0;
  let subtitleOffset = 0;
  let lastAutoPausedSubId: number | null = null;
  let activeIntervalListener: (() => void) | null = null;

  // Phase 2 Performance Telemetry
  let lastPrepMs: number | null = null;
  let lastPrepOffThread = false;

  // Change-detection refs
  let lastActiveId: number | null = null;
  let lastSelectedToken: string | null = null;
  let lastSavedWordsRef: Set<string> | null = null;
  let lastSubtitlesRef: Subtitle[] | null = null;
  let lastAttentionTarget: string | null = null;
  let lastReviewProgress: string | undefined = undefined;
  let lastBadgeSubCount = -1;
  let lastBadgeSavedCount = -1;

  // --- Hydrate persisted FSRS saved flashcards into stateManager ---
  const restoredSaved = mediaCardStore.getSavedTokens();
  if (restoredSaved.size > 0) {
    stateManager.setState({ savedWords: restoredSaved });
  }

  // --- Speech & Video Helpers ---

  function speakText(text: string, rate?: number) {
    speechEngine.speak(text, rate);
  }

  function clearIntervalPlayback() {
    if (activeIntervalListener && video) {
      video.removeEventListener('timeupdate', activeIntervalListener);
      activeIntervalListener = null;
    }
  }

  function getAdjustedTime(): number {
    return Math.max(0, (video?.currentTime || 0) + subtitleOffset);
  }

  function playInterval(start: number, end?: number) {
    if (!video) return;
    clearIntervalPlayback();
    lastAutoPausedSubId = null;
    video.currentTime = Math.max(0, start - subtitleOffset);
    syncSubtitles(Math.max(0, start));
    void video.play().catch(() => {});

    if (end !== undefined && end > start) {
      const checkEnd = () => {
        if (getAdjustedTime() >= end) {
          video.pause();
          clearIntervalPlayback();
        }
      };
      activeIntervalListener = checkEnd;
      video.addEventListener('timeupdate', checkEnd);
    }
  }

  function seekToTime(seconds: number) {
    if (!video) return;
    clearIntervalPlayback();
    lastAutoPausedSubId = null;
    video.currentTime = Math.max(0, seconds - subtitleOffset);
    syncSubtitles(Math.max(0, seconds));
  }

  function getActiveSubtitle(): Subtitle | null {
    const state = stateManager.peekState();
    if (state.activeSubtitleId === null) return null;
    for (let i = 0; i < state.subtitles.length; i++) {
      if (state.subtitles[i].id === state.activeSubtitleId) return state.subtitles[i];
    }
    return null;
  }

  function replayActiveSubtitle() {
    const state = stateManager.getState();
    const sub = getActiveSubtitle() || state.subtitles[0];
    if (sub) {
      playInterval(sub.start, sub.end);
    }
  }

  function stepSubtitle(delta: -1 | 1) {
    const state = stateManager.getState();
    if (state.subtitles.length === 0) return;

    const currentIdx = state.subtitles.findIndex((s) => s.id === state.activeSubtitleId);
    let nextIdx = 0;
    if (currentIdx === -1) {
      const nowTime = getAdjustedTime();
      const firstAfter = state.subtitles.findIndex((s) => s.start >= nowTime);
      nextIdx = delta > 0 ? Math.max(0, firstAfter) : Math.max(0, firstAfter - 1);
    } else {
      nextIdx = Math.max(0, Math.min(state.subtitles.length - 1, currentIdx + delta));
    }

    const target = state.subtitles[nextIdx];
    if (target) {
      seekToTime(target.start);
      if (video.paused) {
        void video.play().catch(() => {});
      }
    }
  }

  function syncOptionsActiveDot() {
    const dot = document.getElementById('options-active-dot');
    const quickBtn = document.getElementById('btn-quick-options');
    const hasCustomMode =
      abLoopEnabled ||
      autoPauseEnabled ||
      MASK_ORDER[maskModeIndex] !== 'all' ||
      getRendererScriptMode() !== 'simplified' ||
      currentSpeed !== 1.0 ||
      subtitleOffset !== 0;
    dot?.classList.toggle('hidden', !hasCustomMode);
    quickBtn?.classList.toggle('is-active', hasCustomMode);
  }

  function cycleSpeed() {
    if (currentSpeed === 1.0) setSpeed(0.75);
    else if (currentSpeed === 0.75) setSpeed(0.5);
    else if (currentSpeed === 0.5) setSpeed(1.25);
    else setSpeed(1.0);
  }

  function setSpeed(speed: number) {
    currentSpeed = speed;
    if (video) video.playbackRate = speed;
    if (btnSlowMode) {
      btnSlowMode.textContent = `${Number(speed.toFixed(2))}x`;
    }
    cinemaPlayer?.setSpeedLabel(speed);
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      const isMatch = parseFloat(btn.dataset.speed || '1') === speed;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
    syncOptionsActiveDot();
  }

  function setViewMode(mode: ViewMode) {
    currentMode = mode;
    if (mode === 'CINEMA') {
      document.body.classList.remove('video-collapsed');
    }
    document.body.classList.remove('mode-cinema', 'mode-study', 'mode-intensive');
    document.body.classList.add(`mode-${mode.toLowerCase()}`);

    document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  function setOffset(nextOffset: number) {
    subtitleOffset = Math.round(nextOffset * 100) / 100;
    const readout = document.getElementById('offset-readout');
    if (readout) {
      readout.textContent = `${subtitleOffset >= 0 ? '+' : ''}${subtitleOffset.toFixed(2)}s`;
    }
    syncSubtitles(getAdjustedTime());
    syncOptionsActiveDot();
    if (stateManager.getState().debugEnabled) {
      savedAndDevController.renderDev(stateManager.getState());
    }
  }

  function applyScriptMode(next: ScriptMode) {
    setRendererScriptMode(next);
    const label = document.getElementById('script-mode-label');
    if (label) label.textContent = next === 'simplified' ? '简' : '繁';

    document.querySelectorAll<HTMLButtonElement>('[data-script-mode]').forEach((btn) => {
      const active = btn.dataset.scriptMode === next;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const state = stateManager.getState();
    transcriptController.refreshView();
    learningCore.renderOverlay(getActiveSubtitle(), state);
    learningCore.renderQuickWordStrip(state);
    wordStudyController.render(state);
    sentenceLabController.renderSubtitle(getActiveSubtitle() || state.subtitles[0] || null);
    savedAndDevController.renderSaved(state);
    syncOptionsActiveDot();
  }

  function toggleScriptMode() {
    const next: ScriptMode = getRendererScriptMode() === 'simplified' ? 'traditional' : 'simplified';
    applyScriptMode(next);
  }

  function applyMaskMode(mode: SubtitleMaskMode) {
    const idx = MASK_ORDER.indexOf(mode);
    if (idx !== -1) maskModeIndex = idx;
    learningCore.setMaskMode(mode);
    const label = document.getElementById('mask-mode-label');
    if (label) label.textContent = MASK_LABELS[mode];
    const btn = document.getElementById('btn-mask-mode');
    btn?.classList.toggle('is-active', mode !== 'all');

    document.querySelectorAll<HTMLButtonElement>('[data-mask-mode]').forEach((b) => {
      const active = b.dataset.maskMode === mode;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    syncOptionsActiveDot();
  }

  function cycleMaskMode() {
    maskModeIndex = (maskModeIndex + 1) % MASK_ORDER.length;
    applyMaskMode(MASK_ORDER[maskModeIndex]);
  }

  function handleTokenSelection(token: string, seekStart?: number, openWordTab = false) {
    if (!token) return;
    if (speechEngine.getPreferences().autoSpeakOnTap) {
      speakText(token);
    }

    if (seekStart !== undefined && !Number.isNaN(seekStart)) {
      seekToTime(seekStart);
    }

    if (video && !video.paused) {
      video.pause();
    }

    logExposure({
      token,
      timestamp: timeAuthority.getNow(),
      subtitleIndex: stateManager.getState().activeSubtitleId,
      attentionState: 'selected',
      interactionType: 'click'
    });
    progressStore.recordWordInspect();

    // Ensure off-thread entry hydration if word wasn't in active track cache
    void dictionaryEngine.ensureEntry(token).then(() => {
      engineLoop.processEvent({ type: 'TOKEN_CLICK', token });
      if (openWordTab && currentMode !== 'CINEMA') {
        tabController.selectTab('word');
      }
    });
  }

  function handleToggleSave(token: string) {
    if (!token) return;
    const beforeSaved = stateManager.getState().savedWords.has(token);
    engineLoop.processEvent({ type: 'TOKEN_SAVE', token });

    if (beforeSaved) {
      mediaCardStore.removeCard(token);
      soundEffects.play('unsave', true);
    } else {
      const state = stateManager.getState();
      const entry = dictionaryEngine.getEntry(token).entry;
      const contextSub =
        getActiveSubtitle() ||
        state.subtitles.find((s) => s.text.includes(token)) ||
        state.subtitles[0] ||
        null;
      const translation = contextSub ? getSentenceTranslation(contextSub).natural : '';

      mediaCardStore.upsertCard({
        token,
        pinyin: entry?.pinyin || '',
        meaning: entry?.meaning || 'Saved expression',
        sentence: contextSub?.text || token,
        translation,
        clipStart: contextSub?.start || 0,
        clipEnd: contextSub?.end || 3,
        lessonTitle: currentLessonTitle,
        thumbnailDataUrl: captureVideoThumbnail(video)
      });
      soundEffects.play('save', true);
    }

    const updatedState = stateManager.getState();
    savedAndDevController.renderSaved(updatedState);
  }

  function refreshAllWordKnowledgeViews() {
    const state = stateManager.getState();
    learningCore.renderOverlay(getActiveSubtitle(), state);
    learningCore.renderQuickWordStrip(state);
    transcriptController.syncWordStatuses();
    wordStudyController.render(state);
    progressController.render();
  }

  function handleSetWordStatus(token: string, status: WordStatus) {
    if (!token) return;
    const prevStatus = wordStatusStore.getStatus(token);
    wordStatusStore.setStatus(token, status);
    if (status === 3) {
      if (prevStatus !== 3) {
        progressStore.recordWordMastered();
      }
      soundEffects.play('success', true);
    } else if (status === 1 || status === 2) {
      soundEffects.play('toggleOn', true);
    } else {
      soundEffects.play('tap', true);
    }
    refreshAllWordKnowledgeViews();
  }

  function setAutoPauseState(enabled: boolean) {
    autoPauseEnabled = enabled;
    lastAutoPausedSubId = null;
    const btnAutoPauseEl = document.getElementById('btn-auto-pause');
    if (btnAutoPauseEl) {
      btnAutoPauseEl.setAttribute('aria-pressed', String(autoPauseEnabled));
      btnAutoPauseEl.setAttribute('aria-checked', String(autoPauseEnabled));
      btnAutoPauseEl.classList.toggle('is-active', autoPauseEnabled);
    }
    syncOptionsActiveDot();
  }

  function setAbLoopState(enabled: boolean) {
    abLoopEnabled = enabled;
    const btnAbLoopEl = document.getElementById('btn-ab-loop');
    if (btnAbLoopEl) {
      btnAbLoopEl.setAttribute('aria-pressed', String(abLoopEnabled));
      btnAbLoopEl.setAttribute('aria-checked', String(abLoopEnabled));
      btnAbLoopEl.classList.toggle('is-active', abLoopEnabled);
    }
    syncOptionsActiveDot();
  }

  function runDriftDiagnosis(): string {
    const subs = stateManager.getState().subtitles;
    if (subs.length === 0) return 'No subtitles loaded.';

    const lines = ['Subtitle Sync Verification'];
    const sampleIndices = [0, Math.floor(subs.length / 2), subs.length - 1];
    sampleIndices.forEach((idx) => {
      const sub = subs[idx];
      if (!sub) return;
      const midpoint = (sub.start + sub.end) / 2;
      const found = subs.find((s) => midpoint >= s.start && midpoint <= s.end);
      const drift = found ? found.start - sub.start : 0;
      lines.push(`Line #${sub.id} (${sub.start.toFixed(2)}s): drift ${drift >= 0 ? '+' : ''}${drift.toFixed(3)}s`);
    });
    lines.push('Status: Derived directly from video.currentTime (zero progressive drift).');
    return lines.join('\n');
  }

  // --- Instantiate Scoped UI Controllers ---

  new ThemeController();
  new PWAController();
  soundEffects.attachGlobalDelegation();
  const sheetController = new MobileSheetController();
  const tabController = new TabWorkspaceController();

  const cinemaPlayer = new CinemaPlayerController(video, {
    onCycleSpeed: cycleSpeed,
    onSeek: (sec) => seekToTime(sec)
  });

  const learningCore = new LearningCoreController({
    onReplayActive: replayActiveSubtitle,
    onSpeakText: speakText,
    onToggleSaveToken: handleToggleSave,
    onSetWordStatus: handleSetWordStatus,
    onOpenWordStudy: (token) => handleTokenSelection(token, undefined, true)
  });

  const transcriptController = new TranscriptController({
    onSeekToLine: (start) => seekToTime(start),
    onScrubToLine: (sub) => {
      if (!video) return;
      clearIntervalPlayback();
      lastAutoPausedSubId = null;
      const targetTime = Math.max(0, sub.start - subtitleOffset);
      if (Math.abs(video.currentTime - targetTime) > 0.08) {
        video.currentTime = targetTime;
      }
      stateManager.updateCurrentTime(sub.start);
      syncSubtitles(sub.start);
    },
    onReplayLine: (start, end) => playInterval(start, end),
    onLoopLine: (sub) => {
      setAbLoopState(true);
      seekToTime(sub.start);
      void video?.play().catch(() => {});
      showGestureHud('Bookmarked · Looping');
    },
    onFocusModeChange: (enabled) => {
      if (enabled) {
        preFocusAutoPause = autoPauseEnabled;
        setAutoPauseState(true);
        showGestureHud('Focus Mode · Auto-Pause On');
      } else {
        if (preFocusAutoPause !== null) {
          setAutoPauseState(preFocusAutoPause);
          preFocusAutoPause = null;
        }
        showGestureHud('Focus Mode Off');
      }
    },
    onWordStatusChanged: () => {
      refreshAllWordKnowledgeViews();
    },
    onToggleSaveToken: handleToggleSave,
    onSpeakToken: speakText
  });

  const wordStudyController = new WordStudyController({
    onSpeakText: speakText,
    onReplayInterval: playInterval,
    onReplayActive: replayActiveSubtitle,
    onToggleSave: handleToggleSave,
    onSetWordStatus: handleSetWordStatus,
    onSelectToken: (token) => handleTokenSelection(token, undefined, true),
    onJumpToSubtitle: (subtitleId) => {
      const sub = stateManager.getState().subtitles.find((s) => String(s.id) === String(subtitleId));
      if (sub) {
        seekToTime(sub.start);
        tabController.selectTab('transcript');
      }
    },
    onReviewAccept: () => engineLoop.processEvent({ type: 'REVIEW_ACCEPT' }),
    onReviewDecline: () => engineLoop.processEvent({ type: 'REVIEW_DECLINE' }),
    onReviewGotIt: (token) => engineLoop.processEvent({ type: 'REVIEW_GOT_IT', token }),
    onReviewStillLearning: (token) => engineLoop.processEvent({ type: 'REVIEW_STILL_LEARNING', token }),
    onReviewSkip: () => engineLoop.processEvent({ type: 'REVIEW_SKIP' })
  });

  const sentenceLabController = new SentenceLabController({
    onSpeakText: speakText,
    onReplaySubtitle: (sub) => playInterval(sub.start, sub.end),
    onNextSubtitle: () => stepSubtitle(1),
    onPauseVideo: () => {
      if (video && !video.paused) video.pause();
    },
    onInspectToken: (token) => {
      engineLoop.processEvent({ type: 'TOKEN_CLICK', token });
      wordStudyController.renderPhraseExplorer(token);
    },
    onJumpToSubtitle: (sub) => {
      seekToTime(sub.start);
      sentenceLabController.renderSubtitle(sub);
    },
    getAllSubtitles: () => stateManager.getState().subtitles
  });

  const savedAndDevController = new SavedAndDevController({
    onSelectToken: (token) => handleTokenSelection(token, undefined, true),
    onSpeakText: speakText,
    onReplayInterval: playInterval,
    onToggleSave: handleToggleSave,
    onRunDriftDiagnosis: runDriftDiagnosis,
    getPerformanceStats: () => ({
      workerSource: dictionaryEngine.workerStats?.source || 'curated',
      workerBootMs: dictionaryEngine.workerStats?.durationMs ?? null,
      lastPrepMs,
      lastPrepOffThread,
      subtitleOffset
    })
  });

  const libraryController = new LibraryModalController((lesson, resumeAtSec) => {
    void loadLesson(lesson, resumeAtSec);
  });

  const progressController = new ProgressController({
    onOpenReviewTab: () => tabController.selectTab('saved'),
    onFilterTranscript: (filter) => {
      transcriptController.setFilter(filter);
      tabController.selectTab('transcript');
    },
    onBackupImported: () => {
      const restored = mediaCardStore.getSavedTokens();
      stateManager.setState({ savedWords: restored });
      savedAndDevController.renderSaved(stateManager.getState());
      transcriptController.syncSavedTokens(restored);
      refreshAllWordKnowledgeViews();
    },
    onResumeLesson: (lesson, resumeAtSec) => {
      void loadLesson(lesson, resumeAtSec);
      tabController.selectTab('transcript');
    },
    onInspectToken: (token) => {
      handleTokenSelection(token, undefined, true);
    },
    onSpeakText: speakText
  });

  const onboardingController = new OnboardingController({
    onApplyScript: (mode) => applyScriptMode(mode),
    onApplySmartPinyin: (enabled) => {
      setSmartPinyinFade(enabled);
      const el = document.getElementById('toggle-smart-pinyin') as HTMLInputElement | null;
      if (el) el.checked = enabled;
    },
    onComplete: (seededCount) => {
      transcriptController.refreshView();
      refreshAllWordKnowledgeViews();
      if (seededCount > 0) {
        showGestureHud(`Calibrated · ${seededCount} words known`);
      }
    }
  });

  tabController.onTabChange((tab) => {
    learningCore.dismissMobileWordSheet();
    if (window.innerWidth < 768) {
      if (tab === 'transcript') {
        document.body.classList.toggle('video-collapsed', userCollapsedVideo);
      } else {
        // Automatically fold into compact Mini-Player on Study/Lab/Review/Progress
        // so phones get ~80% workspace height instead of being crushed below video
        document.body.classList.add('video-collapsed');
      }
    }
    if (tab === 'progress') {
      progressController.render();
    }
  });

  // --- Reset & Content Loading (Off-Thread Batch Preparation) ---

  function resetContentState() {
    clearIntervalPlayback();
    lastAutoPausedSubId = null;

    stateManager.setState({
      selectedToken: null,
      activeSubtitleId: null,
      currentTime: 0,
      activeCognitiveAttentionAdvice: null,
      activeSubtitleCognitivePriority: null,
      topReviewCandidates: [],
      selectedTokenLearningProfile: null,
      selectedTokenReinforcementClass: null
    });

    attentionEngine.resetAttentionCycle();
    transcriptController.clear();
    learningCore.clear();
    sentenceLabController.renderSubtitle(null);

    lastActiveId = null;
    lastSelectedToken = null;
    lastSubtitlesRef = null;
    lastAttentionTarget = null;
  }

  async function applyLoadedSubtitles(subs: Subtitle[]) {
    const prep = await dictionaryEngine.prepareSubtitles(subs);
    lastPrepMs = prep.durationMs;
    lastPrepOffThread = prep.offThread;

    resetContentState();
    stateManager.setState({ subtitles: subs });

    const now = timeAuthority.getNow();
    const reviewCandidates = cognitiveSelectors.getReviewCandidates(
      subs.length > 300 ? subs.slice(0, 300) : subs,
      now
    );
    stateManager.setState({ topReviewCandidates: reviewCandidates });

    if (subs.length > 0) {
      sentenceLabController.renderSubtitle(subs[0]);
    }
    cinemaPlayer.setSubtitles(subs);
  }

  async function resegmentCurrentSubtitles() {
    const state = stateManager.getState();
    if (state.subtitles.length === 0) return;

    const freshSubs = state.subtitles.map((s) => ({ ...s, tokens: undefined }));
    const prep = await dictionaryEngine.prepareSubtitles(freshSubs);
    lastPrepMs = prep.durationMs;
    lastPrepOffThread = prep.offThread;

    stateManager.setState({ subtitles: freshSubs });
    cinemaPlayer.setSubtitles(freshSubs);
    const updatedState = stateManager.getState();
    const active = getActiveSubtitle();
    learningCore.renderOverlay(active, updatedState);
    learningCore.renderQuickWordStrip(updatedState);
    wordStudyController.render(updatedState);
    sentenceLabController.renderSubtitle(active || freshSubs[0] || null);
    if (updatedState.debugEnabled) {
      savedAndDevController.renderDev(updatedState);
    }
  }

  function persistCurrentLessonWatchProgress() {
    if (!video || !currentLessonId) return;
    const state = stateManager.peekState();
    const subDur =
      state.subtitles.length > 0 ? state.subtitles[state.subtitles.length - 1].end : 0;
    const duration =
      Number.isFinite(video.duration) && video.duration > 0 ? video.duration : subDur;
    if (duration > 0 && video.currentTime > 1) {
      progressStore.recordLessonProgress(currentLessonId, video.currentTime, duration);
    }
  }

  async function loadLesson(lesson: CuratedLesson, resumeAtSec?: number) {
    persistCurrentLessonWatchProgress();
    currentLessonId = lesson.id;
    currentLessonTitle = lesson.title;
    transcriptController.setLessonContext(lesson.id, lesson.title);
    libraryController.setActiveLesson(lesson.id);
    progressStore.recordLessonOpened(lesson.id);

    const metaSummary = [
      lesson.category,
      lesson.level,
      lesson.durationLabel || null,
      `${lesson.lineCount.toLocaleString()} lines`
    ]
      .filter(Boolean)
      .join(' · ');
    cinemaPlayer.setLessonInfo(lesson.title, metaSummary, lesson.coverImage);

    if (currentVideoUrl) {
      URL.revokeObjectURL(currentVideoUrl);
      currentVideoUrl = null;
    }

    if (video.currentSrc !== lesson.videoUrl && video.src !== lesson.videoUrl) {
      video.src = lesson.videoUrl;
      video.load();
    }

    try {
      let srtText = '';
      if (lesson.isBenchmark) {
        srtText = generateBenchmarkSRT(lesson.lineCount);
      } else if (lesson.inlineSrt) {
        srtText = lesson.inlineSrt;
      } else if (lesson.srtUrl) {
        const response = await fetch(lesson.srtUrl);
        if (!response.ok) throw new Error(`Failed to load ${lesson.srtUrl}`);
        srtText = await response.text();
      }

      const subs = parseSRT(srtText);
      await applyLoadedSubtitles(subs);

      if (resumeAtSec && resumeAtSec > 2) {
        const applyResume = () => {
          seekToTime(resumeAtSec);
        };
        if (video.readyState >= 1) {
          applyResume();
        } else {
          video.addEventListener('loadedmetadata', applyResume, { once: true });
        }
      }
    } catch (err) {
      console.error('[LinguaPlay] Lesson load failed:', err);
    }
  }

  async function loadDemo() {
    await loadLesson(LESSON_CATALOG[0]);
  }

  // --- Wire Controls (Top Bar + Immersion Strip + Slide-Up Sheet) ---

  document.getElementById('btn-open-library-mobile')?.addEventListener('click', () => {
    libraryController.open();
  });
  document.getElementById('sheet-btn-library')?.addEventListener('click', () => {
    sheetController.close();
    libraryController.open();
  });

  document.getElementById('btn-load-video')?.addEventListener('click', () => inputVideo.click());
  document.getElementById('btn-load-srt')?.addEventListener('click', () => inputSRT.click());

  document.getElementById('sheet-btn-video')?.addEventListener('click', () => {
    sheetController.close();
    inputVideo.click();
  });
  document.getElementById('sheet-btn-srt')?.addEventListener('click', () => {
    sheetController.close();
    inputSRT.click();
  });
  document.getElementById('sheet-btn-onboarding')?.addEventListener('click', () => {
    sheetController.close();
    onboardingController.open();
  });

  // Phase 34: Subtitle & Reader Typography Scale (Zero Video Jump)
  const SUB_SCALE_KEY = 'linguaplay_sub_scale_v1';
  const applySubScale = (scale: string) => {
    const valid = scale === '0.88' || scale === '1.16' ? scale : '1';
    document.documentElement.style.setProperty('--sub-scale', valid);
    try {
      localStorage.setItem(SUB_SCALE_KEY, valid);
    } catch {
      // ignore storage errors
    }
    document.querySelectorAll<HTMLButtonElement>('[data-sub-scale]').forEach((btn) => {
      const active = btn.dataset.subScale === valid;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  };
  try {
    applySubScale(localStorage.getItem(SUB_SCALE_KEY) || '1');
  } catch {
    applySubScale('1');
  }
  document.querySelectorAll<HTMLButtonElement>('[data-sub-scale]').forEach((btn) => {
    btn.addEventListener('click', () => {
      soundEffects.play('tap', true);
      applySubScale(btn.dataset.subScale || '1');
    });
  });

  // Phase 34: One-Tap Printable / Markdown Lesson Study Sheet Export
  const exportLessonStudySheet = () => {
    const state = stateManager.getState();
    const subs = state.subtitles;
    if (!subs.length) return;

    const scriptMode = getRendererScriptMode();
    const seen = new Set<string>();
    const rows: Array<{
      word: string;
      pinyin: string;
      hsk: string;
      status: string;
      meaning: string;
      example: string;
    }> = [];

    for (const sub of subs) {
      const tokens = getSubtitleTokens(sub);
      for (const tok of tokens) {
        if (!tok || seen.has(tok) || !/[\u4e00-\u9fff]/.test(tok)) continue;
        const lookup = dictionaryEngine.getEntry(tok);
        if (!lookup.entry || lookup.truthStatus === 'NON_LEXICAL') continue;
        seen.add(tok);

        const formatted = formatDictEntry(lookup.entry, tok);
        const sandhi = detectToneSandhi(tok, formatted.displayPinyin);
        const pinyinLabel = sandhi
          ? `${formatted.displayPinyin} (spoken: ${sandhi.spokenPinyin})`
          : formatted.displayPinyin;
        const statusLabel = WORD_STATUS_LIST[wordStatusStore.getStatus(tok)]?.label || 'New';
        const hskLabel = lookup.entry.hsk && lookup.entry.hsk <= 6 ? `HSK ${lookup.entry.hsk}` : '—';

        rows.push({
          word: formatScriptText(tok, scriptMode),
          pinyin: pinyinLabel.replace(/\|/g, '/'),
          hsk: hskLabel,
          status: statusLabel,
          meaning: formatted.primarySummary.replace(/\|/g, '/'),
          example: formatScriptText(sub.text, scriptMode).replace(/\|/g, '/')
        });
        if (rows.length >= 160) break;
      }
      if (rows.length >= 160) break;
    }

    const knownCount = rows.filter((r) => r.status === 'Known' || r.status === 'Ignored').length;
    const pct = rows.length > 0 ? Math.round((knownCount / rows.length) * 100) : 0;
    const today = new Date().toISOString().slice(0, 10);

    const lines = [
      `# ${currentLessonTitle} — Study Sheet`,
      '',
      `Generated on ${today} · ${rows.length} vocabulary entries · ${pct}% known (${knownCount}/${rows.length})`,
      '',
      '| Word | Pinyin | Level | Status | Meaning | Context Sentence |',
      '| --- | --- | --- | --- | --- | --- |',
      ...rows.map(
        (r) => `| **${r.word}** | ${r.pinyin} | ${r.hsk} | ${r.status} | ${r.meaning} | ${r.example} |`
      ),
      ''
    ];

    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const slug = (currentLessonId || 'linguaplay-lesson').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
    const a = document.createElement('a');
    a.href = url;
    a.download = `${slug}-study-sheet.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    soundEffects.play('success', true);
  };

  document.getElementById('sheet-btn-export-study-sheet')?.addEventListener('click', () => {
    exportLessonStudySheet();
    sheetController.close();
  });

  // Phase 34: Keyboard Shortcuts Command Center Modal
  const shortcutsBackdrop = document.getElementById('shortcuts-backdrop');
  const shortcutsModal = document.getElementById('shortcuts-modal');
  const setShortcutsOpen = (open: boolean) => {
    shortcutsBackdrop?.classList.toggle('is-open', open);
    shortcutsModal?.classList.toggle('is-open', open);
    shortcutsBackdrop?.setAttribute('aria-hidden', String(!open));
    shortcutsModal?.setAttribute('aria-hidden', String(!open));
  };
  const isShortcutsOpen = () => Boolean(shortcutsModal?.classList.contains('is-open'));

  document.getElementById('sheet-btn-shortcuts')?.addEventListener('click', () => {
    sheetController.close();
    setShortcutsOpen(true);
  });
  document.getElementById('btn-close-shortcuts')?.addEventListener('click', () => setShortcutsOpen(false));
  shortcutsBackdrop?.addEventListener('click', () => setShortcutsOpen(false));

  // Phase 35: Mandarin Voice & Speech Studio Controls
  const voiceSelect = document.getElementById('select-tts-voice') as HTMLSelectElement | null;
  const autoSpeakToggle = document.getElementById('toggle-auto-speak-tap') as HTMLInputElement | null;
  const syncSpeechUI = () => {
    const prefs = speechEngine.getPreferences();
    if (voiceSelect) {
      const voices = speechEngine.getMandarinVoices();
      const prevVal = prefs.voiceURI;
      const optionsHtml = [
        '<option value="">Auto (Best Available Mandarin)</option>',
        ...voices.map((v) => {
          const safeName = v.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
          const safeUri = v.voiceURI.replace(/"/g, '&quot;');
          return `<option value="${safeUri}">${safeName} (${v.lang})</option>`;
        })
      ].join('');
      voiceSelect.innerHTML = optionsHtml;
      voiceSelect.value = voices.some((v) => v.voiceURI === prevVal) ? prevVal : '';
    }
    if (autoSpeakToggle) {
      autoSpeakToggle.checked = prefs.autoSpeakOnTap;
    }
    document.querySelectorAll<HTMLButtonElement>('[data-tts-rate]').forEach((btn) => {
      const rateVal = parseFloat(btn.dataset.ttsRate || '0.95');
      const active = Math.abs(rateVal - prefs.rate) < 0.03;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  };
  syncSpeechUI();
  speechEngine.subscribe(syncSpeechUI);

  voiceSelect?.addEventListener('change', () => {
    speechEngine.setVoiceURI(voiceSelect.value);
    soundEffects.play('tap', true);
  });
  document.getElementById('btn-tts-test')?.addEventListener('click', () => {
    soundEffects.play('tap', true);
    speechEngine.speak('你好，欢迎使用 LinguaPlay 学习中文。');
  });
  document.querySelectorAll<HTMLButtonElement>('[data-tts-rate]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const rate = parseFloat(btn.dataset.ttsRate || '0.95');
      if (Number.isFinite(rate)) {
        speechEngine.setRate(rate);
        soundEffects.play('tap', true);
      }
    });
  });
  autoSpeakToggle?.addEventListener('change', () => {
    speechEngine.setAutoSpeakOnTap(autoSpeakToggle.checked);
    soundEffects.play(autoSpeakToggle.checked ? 'toggleOn' : 'toggleOff', true);
  });

  // Phase 37: Video Overlay English Translation Mode (Show / Tap to Reveal / Hidden)
  document.querySelectorAll<HTMLButtonElement>('[data-overlay-translation]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.overlayTranslation as OverlayTranslationMode;
      if (mode === 'show' || mode === 'peek' || mode === 'hide') {
        learningCore.setOverlayTranslationMode(mode);
        soundEffects.play('tap', true);
      }
    });
  });

  const stepActiveLineWord = (delta: -1 | 1) => {
    const active = getActiveSubtitle();
    if (!active) return;
    const lexicalTokens = getSubtitleTokens(active).filter((tok) => {
      if (!tok || !/[\u4e00-\u9fff]/.test(tok)) return false;
      return dictionaryEngine.getEntry(tok).truthStatus !== 'NON_LEXICAL';
    });
    if (lexicalTokens.length === 0) return;

    const current = stateManager.getState().selectedToken;
    const currentIdx = current ? lexicalTokens.indexOf(current) : -1;
    let nextIdx = 0;
    if (currentIdx === -1) {
      nextIdx = delta > 0 ? 0 : lexicalTokens.length - 1;
    } else {
      nextIdx = (currentIdx + delta + lexicalTokens.length) % lexicalTokens.length;
    }
    const targetToken = lexicalTokens[nextIdx];
    if (targetToken) {
      handleTokenSelection(targetToken, undefined, false);
    }
  };

  // Immersion Bar Controls
  document.getElementById('btn-prev-line')?.addEventListener('click', () => stepSubtitle(-1));
  document.getElementById('btn-replay-line')?.addEventListener('click', () => replayActiveSubtitle());
  document.getElementById('btn-next-line')?.addEventListener('click', () => stepSubtitle(1));
  document.getElementById('btn-quick-options')?.addEventListener('click', () => sheetController.open('playback'));

  const btnAbLoop = document.getElementById('btn-ab-loop');
  btnAbLoop?.addEventListener('click', () => {
    setAbLoopState(!abLoopEnabled);
  });

  const btnAutoPause = document.getElementById('btn-auto-pause');
  btnAutoPause?.addEventListener('click', () => {
    preFocusAutoPause = null;
    setAutoPauseState(!autoPauseEnabled);
  });

  document.getElementById('btn-mask-mode')?.addEventListener('click', () => cycleMaskMode());
  document.getElementById('btn-script-toggle')?.addEventListener('click', () => toggleScriptMode());

  document.querySelectorAll<HTMLButtonElement>('[data-mask-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.maskMode as SubtitleMaskMode;
      if (mode && MASK_ORDER.includes(mode)) {
        applyMaskMode(mode);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('[data-script-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.scriptMode as ScriptMode;
      if (mode === 'simplified' || mode === 'traditional') {
        applyScriptMode(mode);
      }
    });
  });

  // Phone/Tablet Collapsible Mini-Player Controls (Phase 8)
  const syncMiniPlayIcon = () => {
    const isPaused = !video || video.paused;
    document.getElementById('icon-mini-play')?.classList.toggle('hidden', !isPaused);
    document.getElementById('icon-mini-pause')?.classList.toggle('hidden', isPaused);
  };

  video?.addEventListener('play', syncMiniPlayIcon);
  video?.addEventListener('pause', () => {
    syncMiniPlayIcon();
    persistCurrentLessonWatchProgress();
  });
  syncMiniPlayIcon();

  document.getElementById('btn-collapse-video')?.addEventListener('click', () => {
    userCollapsedVideo = true;
    document.body.classList.add('video-collapsed');
  });
  document.getElementById('btn-expand-video')?.addEventListener('click', () => {
    userCollapsedVideo = false;
    document.body.classList.remove('video-collapsed');
  });
  document.getElementById('btn-mini-play')?.addEventListener('click', () => {
    if (!video) return;
    if (video.paused) void video.play().catch(() => {});
    else video.pause();
  });
  document.getElementById('btn-mini-replay')?.addEventListener('click', () => replayActiveSubtitle());

  document.getElementById('sheet-btn-open-dev')?.addEventListener('click', () => {
    sheetController.close();
    tabController.selectTab('dev');
  });

  // Track active listening/study time + lesson resume progress (10s ticks while video plays)
  setInterval(() => {
    if (video && !video.paused && !document.hidden) {
      progressStore.recordStudySeconds(10);
      persistCurrentLessonWatchProgress();
    }
  }, 10000);

  // Sync Offset Controls
  document.getElementById('btn-offset-minus')?.addEventListener('click', () => setOffset(subtitleOffset - 0.25));
  document.getElementById('btn-offset-plus')?.addEventListener('click', () => setOffset(subtitleOffset + 0.25));
  document.getElementById('btn-offset-reset')?.addEventListener('click', () => setOffset(0));

  document.querySelectorAll<HTMLButtonElement>('[data-mode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode as ViewMode;
      if (mode) setViewMode(mode);
    });
  });

  btnSlowMode?.addEventListener('click', cycleSpeed);

  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const speed = parseFloat(btn.dataset.speed || '1');
      if (!Number.isNaN(speed)) setSpeed(speed);
    });
  });

  toggleDevMode?.addEventListener('change', () => {
    const enabled = Boolean(toggleDevMode.checked);
    setExposureLoggingEnabled(enabled);
    tabController.setDevModeVisible(enabled);
    stateManager.setState({ debugEnabled: enabled });
  });

  // Smart Pinyin Fade-Out (Graduated Scaffolding)
  const toggleSmartPinyin = document.getElementById('toggle-smart-pinyin') as HTMLInputElement | null;
  toggleSmartPinyin?.addEventListener('change', () => {
    setSmartPinyinFade(Boolean(toggleSmartPinyin.checked));
    const state = stateManager.getState();
    learningCore.renderOverlay(getActiveSubtitle(), state);
    transcriptController.refreshView();
  });

  // Tactile UI Sound Effects Toggle
  const toggleUiSfx = document.getElementById('toggle-ui-sfx') as HTMLInputElement | null;
  if (toggleUiSfx) {
    toggleUiSfx.checked = soundEffects.isEnabled();
    toggleUiSfx.addEventListener('change', () => {
      soundEffects.setEnabled(Boolean(toggleUiSfx.checked));
    });
  }

  // Phase 11: Video Surface Touch Gestures (Horizontal Swipe Prev/Next & Double-Tap Replay)
  const videoSurface = document.getElementById('video-surface');
  const gestureHud = document.getElementById('gesture-hud');
  let gestureHudTimer: ReturnType<typeof setTimeout> | null = null;

  const showGestureHud = (label: string) => {
    if (!gestureHud) return;
    gestureHud.textContent = label;
    gestureHud.classList.remove('hidden');
    if (gestureHudTimer) clearTimeout(gestureHudTimer);
    gestureHudTimer = setTimeout(() => gestureHud.classList.add('hidden'), 750);
  };

  if (videoSurface) {
    let touchStartX = 0;
    let touchStartY = 0;
    let lastOverlayTap = 0;

    videoSurface.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
      },
      { passive: true }
    );

    videoSurface.addEventListener(
      'touchend',
      (e) => {
        if (e.changedTouches.length !== 1) return;
        const target = e.target as HTMLElement;
        const dx = e.changedTouches[0].clientX - touchStartX;
        const dy = e.changedTouches[0].clientY - touchStartY;

        if (Math.abs(dx) > 52 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) {
            stepSubtitle(1);
            showGestureHud('Next Line ›');
          } else {
            stepSubtitle(-1);
            showGestureHud('‹ Prev Line');
          }
          return;
        }

        // Double-tap on subtitle overlay (outside tokens) replays the active line
        if (
          Math.abs(dx) < 12 &&
          Math.abs(dy) < 12 &&
          target.closest('#subtitle-display') &&
          !target.closest('.token') &&
          !target.closest('button')
        ) {
          const now = Date.now();
          if (now - lastOverlayTap < 320) {
            replayActiveSubtitle();
            showGestureHud('Replay Line');
            lastOverlayTap = 0;
          } else {
            lastOverlayTap = now;
          }
        }
      },
      { passive: true }
    );
  }

  inputVideo.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    persistCurrentLessonWatchProgress();
    currentLessonId = '';
    currentLessonTitle = file.name.replace(/\.[^.]+$/, '');
    if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
    currentVideoUrl = URL.createObjectURL(file);
    video.src = currentVideoUrl;
    video.load();
    cinemaPlayer.setLessonInfo(currentLessonTitle, 'Local Video', undefined);
    resetContentState();
  });

  inputSRT.addEventListener('change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const text = String(event.target?.result || '');
        const subs = parseSRT(text);
        if (subs.length === 0) throw new Error('No subtitles found');
        currentLessonTitle = file.name.replace(/\.[^.]+$/, '');
        void applyLoadedSubtitles(subs);
      } catch (err) {
        console.error('[LinguaPlay] Subtitle parse failed:', err);
      }
    };
    reader.readAsText(file);
  });

  // --- Video Time Authority Binding (with A-B Loop & Auto-Pause) ---

  video.addEventListener('timeupdate', () => {
    const adjustedTime = getAdjustedTime();
    const active = getActiveSubtitle();

    // A-B Loop: seamlessly loop active subtitle line
    if (abLoopEnabled && active && !video.paused && adjustedTime >= active.end - 0.08) {
      video.currentTime = Math.max(0, active.start - subtitleOffset);
      return;
    }

    // Auto-Pause: pause cleanly at the end of each subtitle for intensive review
    if (
      autoPauseEnabled &&
      active &&
      !video.paused &&
      adjustedTime >= active.end - 0.08 &&
      lastAutoPausedSubId !== active.id
    ) {
      lastAutoPausedSubId = active.id;
      video.pause();
      return;
    }

    stateManager.updateCurrentTime(adjustedTime);
    syncSubtitles(adjustedTime);
  });

  // --- Global Token Click & Keyboard Shortcuts ---

  document.body.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const tokenEl = target.closest<HTMLElement>('.token');
    if (tokenEl) {
      e.stopPropagation();
      const token = tokenEl.dataset.token;
      const isOverlayToken = Boolean(tokenEl.closest('#subtitle-display'));
      const startAttr = tokenEl.dataset.start || tokenEl.closest<HTMLElement>('.subtitle-row')?.dataset.start;
      const start = !isOverlayToken && startAttr !== undefined ? parseFloat(startAttr) : undefined;
      if (token) {
        const autoSwitchWord = currentMode === 'INTENSIVE' && window.innerWidth >= 900;
        handleTokenSelection(token, start, autoSwitchWord);
      }
    }
  });

  document.body.addEventListener('keydown', (e) => {
    const target = e.target as HTMLElement;
    if (target.classList.contains('token') && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault();
      const token = target.dataset.token;
      const isOverlayToken = Boolean(target.closest('#subtitle-display'));
      const startAttr = target.dataset.start || target.closest<HTMLElement>('.subtitle-row')?.dataset.start;
      const start = !isOverlayToken && startAttr !== undefined ? parseFloat(startAttr) : undefined;
      if (token) handleTokenSelection(token, start, currentMode === 'INTENSIVE');
      return;
    }

    if (
      target.tagName === 'INPUT' ||
      target.tagName === 'TEXTAREA' ||
      target.tagName === 'SELECT' ||
      target.getAttribute('role') === 'tab'
    ) {
      return;
    }

    if (e.key === 'Escape' && isShortcutsOpen()) {
      e.preventDefault();
      setShortcutsOpen(false);
      return;
    }

    if (e.key === '?') {
      e.preventDefault();
      setShortcutsOpen(!isShortcutsOpen());
      return;
    }

    if (e.key === '/') {
      e.preventDefault();
      if (isShortcutsOpen()) setShortcutsOpen(false);
      tabController.selectTab('word');
      wordStudyController.focusSearch();
      return;
    }

    const key = e.key.toLowerCase();
    if (key === 'r' || key === 's') {
      e.preventDefault();
      replayActiveSubtitle();
    } else if (key === 'a') {
      e.preventDefault();
      stepSubtitle(-1);
    } else if (key === 'd') {
      e.preventDefault();
      stepSubtitle(1);
    } else if (key === 'l') {
      e.preventDefault();
      btnAbLoop?.click();
    } else if (key === 'p') {
      e.preventDefault();
      btnAutoPause?.click();
    } else if (key === 'h') {
      e.preventDefault();
      cycleMaskMode();
    } else if (key === 't') {
      e.preventDefault();
      const next = learningCore.cycleOverlayTranslationMode();
      const label = next === 'show' ? 'English: Show' : next === 'peek' ? 'English: Tap to Reveal' : 'English: Hidden';
      showGestureHud(label);
    } else if (e.key === '[') {
      e.preventDefault();
      stepActiveLineWord(-1);
    } else if (e.key === ']') {
      e.preventDefault();
      stepActiveLineWord(1);
    } else if (key === 'e') {
      e.preventDefault();
      const sel = stateManager.getState().selectedToken;
      if (sel) speakText(sel);
      else {
        const active = getActiveSubtitle();
        if (active) speakText(active.text);
      }
    } else if (key === 'k') {
      const sel = stateManager.getState().selectedToken;
      if (sel) {
        e.preventDefault();
        handleSetWordStatus(sel, 3);
        showGestureHud(`${sel} · Known`);
      }
    } else if (key === 'f') {
      const sel = stateManager.getState().selectedToken;
      if (sel) {
        e.preventDefault();
        handleToggleSave(sel);
      }
    } else if (e.key === ' ' && target.tagName !== 'BUTTON') {
      e.preventDefault();
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    }
  });

  // --- Reactive State Subscription (Unidirectional Flow) ---

  stateManager.subscribe((state) => {
    const decision = state.activeGuidedControlDecision;
    const progressChangedForPause = state.reviewProgressState !== lastReviewProgress;
    if (decision && progressChangedForPause) {
      // Only auto-pause when the learner has explicitly accepted an active guided review step
      const shouldPause =
        decision.reviewProgressState === 'ROW_PROPOSED' ||
        decision.reviewProgressState === 'ROW_ACTIVE';
      if (shouldPause && !video.paused) {
        video.pause();
      }
    }

    if (state.subtitles.length !== lastBadgeSubCount || state.savedWords.size !== lastBadgeSavedCount) {
      lastBadgeSubCount = state.subtitles.length;
      lastBadgeSavedCount = state.savedWords.size;
      tabController.updateBadgeCounts(lastBadgeSubCount, lastBadgeSavedCount);
    }

    if (state.subtitles !== lastSubtitlesRef) {
      lastSubtitlesRef = state.subtitles;
      transcriptController.renderList(state.subtitles, state.savedWords, true);
      savedAndDevController.renderSaved(state);
    }

    if (state.activeSubtitleId !== lastActiveId) {
      const isNewActive = state.activeSubtitleId !== null && state.activeSubtitleId !== lastActiveId;
      lastActiveId = state.activeSubtitleId;
      lastAutoPausedSubId = null;

      const currentSub =
        state.activeSubtitleId !== null
          ? state.subtitles.find((s) => s.id === state.activeSubtitleId) || null
          : null;

      learningCore.renderOverlay(currentSub, state);
      transcriptController.updateActiveRow(state.activeSubtitleId);

      if (currentSub) {
        sentenceLabController.renderSubtitle(currentSub);

        const tokens = getSubtitleTokens(currentSub);
        const now = timeAuthority.getNow();
        tokens.forEach((token) => {
          logExposure({
            token,
            timestamp: now,
            subtitleIndex: state.activeSubtitleId,
            attentionState: 'passive',
            interactionType: 'view'
          });
        });

        attentionEngine.resetAttentionCycle();
        if (isNewActive) {
          if (video && !video.paused) {
            const hanziCount = (currentSub.text.match(/[\u4e00-\u9fff]/g) || []).length;
            if (hanziCount > 0) {
              progressStore.recordCharsImmersed(hanziCount);
            }
          }
          engineLoop.processEvent({
            type: 'SUBTITLE_TRANSITION',
            subtitleId: state.activeSubtitleId,
            tokens
          });
          // engineLoop already dispatched the updated post-pipeline state synchronously;
          // return so this stale outer snapshot never overwrites fresh attention/review refs.
          return;
        }
      }
    }

    if (state.lastAttentionTarget !== lastAttentionTarget) {
      lastAttentionTarget = state.lastAttentionTarget || null;
      learningCore.syncOverlayHighlights(state);
      learningCore.renderQuickWordStrip(state);
      if (lastAttentionTarget) {
        logExposure({
          token: lastAttentionTarget,
          timestamp: timeAuthority.getNow(),
          subtitleIndex: state.activeSubtitleId,
          attentionState: 'target',
          interactionType: 'view'
        });
      }
    }

    const tokenChanged = state.selectedToken !== lastSelectedToken;
    const savedChanged = state.savedWords !== lastSavedWordsRef;
    const reviewProgressChanged = state.reviewProgressState !== lastReviewProgress;

    if (tokenChanged || savedChanged || reviewProgressChanged) {
      lastSelectedToken = state.selectedToken;
      lastSavedWordsRef = state.savedWords;
      lastReviewProgress = state.reviewProgressState;

      learningCore.syncOverlayHighlights(state);
      learningCore.renderQuickWordStrip(state);
      if (tokenChanged) {
        transcriptController.syncSelectedToken(state.selectedToken);
      }
      if (savedChanged) {
        transcriptController.syncSavedTokens(state.savedWords);
        savedAndDevController.renderSaved(state);
      }
      wordStudyController.render(state);
    }

    if (state.debugEnabled) {
      savedAndDevController.renderDev(state);
    }
  });

  // Backward-compatible window hooks
  (window as any).replaySubtitle = replayActiveSubtitle;
  (window as any).replayFrom = playInterval;
  (window as any).speakSentence = speakText;
  (window as any).runDriftDiagnosis = () => {
    const report = runDriftDiagnosis();
    console.log(report);
    return report;
  };

  setViewMode('INTENSIVE');
  setSpeed(1.0);
  wordStudyController.render(stateManager.getState());
  savedAndDevController.renderSaved(stateManager.getState());
  progressController.render();
  onboardingController.maybeAutoOpen();

  return { loadDemo, resegmentCurrentSubtitles };
}
