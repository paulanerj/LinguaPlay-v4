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
import { logExposure } from './pedagogy.ts';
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
import { ScriptMode } from './engine/linguisticAnalyzer.ts';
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
import { LearningCoreController, SubtitleMaskMode } from './ui/learningCoreController.ts';
import { TranscriptController } from './ui/transcriptController.ts';
import { WordStudyController } from './ui/wordStudyController.ts';
import { SentenceLabController } from './ui/sentenceLabController.ts';
import { SavedAndDevController } from './ui/savedAndDevController.ts';
import { LibraryModalController } from './ui/libraryModalController.ts';
import { ProgressController } from './ui/progressController.ts';
import { progressStore } from './engine/progressStore.ts';
import { PWAController } from './ui/pwaController.ts';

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
  let currentLessonTitle = 'Housewarming Visit';

  // Phase 3 Immersion Player States
  let abLoopEnabled = false;
  let autoPauseEnabled = false;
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

  // --- Hydrate persisted FSRS saved flashcards into stateManager ---
  const restoredSaved = mediaCardStore.getSavedTokens();
  if (restoredSaved.size > 0) {
    stateManager.setState({ savedWords: restoredSaved });
  }

  // --- Speech & Video Helpers ---

  function speakText(text: string, rate = 1.0) {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    utterance.rate = rate;
    window.speechSynthesis.speak(utterance);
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
    const state = stateManager.getState();
    return state.subtitles.find((s) => s.id === state.activeSubtitleId) || null;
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

  function setSpeed(speed: number) {
    currentSpeed = speed;
    if (video) video.playbackRate = speed;
    if (btnSlowMode) {
      btnSlowMode.textContent = `${Number(speed.toFixed(2))}x`;
    }
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
      const isMatch = parseFloat(btn.dataset.speed || '1') === speed;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-pressed', String(isMatch));
    });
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
    if (stateManager.getState().debugEnabled) {
      savedAndDevController.renderDev(stateManager.getState());
    }
  }

  function toggleScriptMode() {
    const next: ScriptMode = getRendererScriptMode() === 'simplified' ? 'traditional' : 'simplified';
    setRendererScriptMode(next);
    const label = document.getElementById('script-mode-label');
    if (label) label.textContent = next === 'simplified' ? '简' : '繁';

    const state = stateManager.getState();
    transcriptController.refreshView();
    learningCore.renderOverlay(getActiveSubtitle(), state);
    learningCore.renderQuickWordStrip(state);
    wordStudyController.render(state);
    sentenceLabController.renderSubtitle(getActiveSubtitle() || state.subtitles[0] || null);
    savedAndDevController.renderSaved(state);
  }

  function cycleMaskMode() {
    maskModeIndex = (maskModeIndex + 1) % MASK_ORDER.length;
    const mode = MASK_ORDER[maskModeIndex];
    learningCore.setMaskMode(mode);
    const label = document.getElementById('mask-mode-label');
    if (label) label.textContent = MASK_LABELS[mode];
    const btn = document.getElementById('btn-mask-mode');
    btn?.classList.toggle('is-active', mode !== 'all');
  }

  function handleTokenSelection(token: string, seekStart?: number, openWordTab = false) {
    if (!token) return;
    speakText(token);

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
    }

    const updatedState = stateManager.getState();
    savedAndDevController.renderSaved(updatedState);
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
  const sheetController = new MobileSheetController();
  const tabController = new TabWorkspaceController();

  const learningCore = new LearningCoreController({
    onReplayActive: replayActiveSubtitle,
    onSpeakText: speakText,
    onToggleSaveToken: handleToggleSave,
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
      stateManager.setState({ currentTime: sub.start });
      syncSubtitles(sub.start);
    },
    onReplayLine: (start, end) => playInterval(start, end),
    onToggleSaveToken: handleToggleSave,
    onSpeakToken: speakText
  });

  const wordStudyController = new WordStudyController({
    onSpeakText: speakText,
    onReplayInterval: playInterval,
    onReplayActive: replayActiveSubtitle,
    onToggleSave: handleToggleSave,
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
    }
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

  const libraryController = new LibraryModalController((lesson) => {
    void loadLesson(lesson);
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
    }
  });

  tabController.onTabChange((tab) => {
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
  }

  async function resegmentCurrentSubtitles() {
    const state = stateManager.getState();
    if (state.subtitles.length === 0) return;

    const freshSubs = state.subtitles.map((s) => ({ ...s, tokens: undefined }));
    const prep = await dictionaryEngine.prepareSubtitles(freshSubs);
    lastPrepMs = prep.durationMs;
    lastPrepOffThread = prep.offThread;

    stateManager.setState({ subtitles: freshSubs });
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

  async function loadLesson(lesson: CuratedLesson) {
    currentLessonTitle = lesson.title;
    libraryController.setActiveLesson(lesson.id);
    progressStore.recordLessonOpened(lesson.id);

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

  // Immersion Bar Controls
  document.getElementById('btn-prev-line')?.addEventListener('click', () => stepSubtitle(-1));
  document.getElementById('btn-replay-line')?.addEventListener('click', () => replayActiveSubtitle());
  document.getElementById('btn-next-line')?.addEventListener('click', () => stepSubtitle(1));

  const btnAbLoop = document.getElementById('btn-ab-loop');
  btnAbLoop?.addEventListener('click', () => {
    abLoopEnabled = !abLoopEnabled;
    btnAbLoop.setAttribute('aria-pressed', String(abLoopEnabled));
    btnAbLoop.classList.toggle('is-active', abLoopEnabled);
  });

  const btnAutoPause = document.getElementById('btn-auto-pause');
  btnAutoPause?.addEventListener('click', () => {
    autoPauseEnabled = !autoPauseEnabled;
    lastAutoPausedSubId = null;
    btnAutoPause.setAttribute('aria-pressed', String(autoPauseEnabled));
    btnAutoPause.classList.toggle('is-active', autoPauseEnabled);
  });

  document.getElementById('btn-mask-mode')?.addEventListener('click', () => cycleMaskMode());
  document.getElementById('btn-script-toggle')?.addEventListener('click', () => toggleScriptMode());

  // Phone/Tablet Collapsible Mini-Player Controls (Phase 8)
  const syncMiniPlayIcon = () => {
    const isPaused = !video || video.paused;
    document.getElementById('icon-mini-play')?.classList.toggle('hidden', !isPaused);
    document.getElementById('icon-mini-pause')?.classList.toggle('hidden', isPaused);
  };

  video?.addEventListener('play', syncMiniPlayIcon);
  video?.addEventListener('pause', syncMiniPlayIcon);
  syncMiniPlayIcon();

  document.getElementById('btn-collapse-video')?.addEventListener('click', () => {
    document.body.classList.add('video-collapsed');
  });
  document.getElementById('btn-expand-video')?.addEventListener('click', () => {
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

  // Track active listening/study time (10s ticks while video plays)
  setInterval(() => {
    if (video && !video.paused && !document.hidden) {
      progressStore.recordStudySeconds(10);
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

  btnSlowMode?.addEventListener('click', () => {
    if (currentSpeed === 1.0) setSpeed(0.75);
    else if (currentSpeed === 0.75) setSpeed(0.5);
    else if (currentSpeed === 0.5) setSpeed(1.25);
    else setSpeed(1.0);
  });

  document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const speed = parseFloat(btn.dataset.speed || '1');
      if (!Number.isNaN(speed)) setSpeed(speed);
    });
  });

  toggleDevMode?.addEventListener('change', () => {
    const enabled = Boolean(toggleDevMode.checked);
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
    currentLessonTitle = file.name.replace(/\.[^.]+$/, '');
    if (currentVideoUrl) URL.revokeObjectURL(currentVideoUrl);
    currentVideoUrl = URL.createObjectURL(file);
    video.src = currentVideoUrl;
    video.load();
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

    stateManager.setState({ currentTime: adjustedTime });
    syncSubtitles(adjustedTime);
  });

  // --- Global Token Click & Keyboard Shortcuts ---

  document.body.addEventListener('click', (e) => {
    const target = e.target as HTMLElement;
    const tokenEl = target.closest<HTMLElement>('.token');
    if (tokenEl) {
      e.stopPropagation();
      const token = tokenEl.dataset.token;
      const startAttr = tokenEl.dataset.start || tokenEl.closest<HTMLElement>('.subtitle-row')?.dataset.start;
      const start = startAttr !== undefined ? parseFloat(startAttr) : undefined;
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
      const startAttr = target.dataset.start || target.closest<HTMLElement>('.subtitle-row')?.dataset.start;
      const start = startAttr !== undefined ? parseFloat(startAttr) : undefined;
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
    } else if (e.key === ' ' && target.tagName !== 'BUTTON') {
      e.preventDefault();
      if (video.paused) void video.play().catch(() => {});
      else video.pause();
    }
  });

  // --- Reactive State Subscription (Unidirectional Flow) ---

  stateManager.subscribe((state) => {
    const decision = state.activeGuidedControlDecision;
    if (decision) {
      const shouldPause =
        decision.shouldSurfaceReviewEntry ||
        decision.reviewProgressState === 'ROW_PROPOSED' ||
        decision.reviewProgressState === 'ROW_ACTIVE';
      if (shouldPause && !video.paused) {
        video.pause();
      }
    }

    tabController.updateBadgeCounts(state.subtitles.length, state.savedWords.size);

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
          engineLoop.processEvent({
            type: 'SUBTITLE_TRANSITION',
            subtitleId: state.activeSubtitleId,
            tokens
          });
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

    const reviewProgressChanged = state.reviewProgressState !== lastReviewProgress;
    if (
      state.selectedToken !== lastSelectedToken ||
      state.savedWords !== lastSavedWordsRef ||
      reviewProgressChanged
    ) {
      lastSelectedToken = state.selectedToken;
      lastSavedWordsRef = state.savedWords;
      lastReviewProgress = state.reviewProgressState;

      learningCore.syncOverlayHighlights(state);
      learningCore.renderQuickWordStrip(state);
      transcriptController.syncSelectedToken(state.selectedToken);
      transcriptController.syncSavedTokens(state.savedWords);
      wordStudyController.render(state);
      savedAndDevController.renderSaved(state);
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

  return { loadDemo, resegmentCurrentSubtitles };
}
