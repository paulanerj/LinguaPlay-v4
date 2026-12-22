import { stateManager, AppState } from './state.ts';
import { timeAuthority } from './timeAuthority.ts';
import { learningMemory } from './learningMemory.ts';
import { attentionEngine } from './attentionEngine.ts';
import { cognitiveSelectors } from './cognitiveSelectors.ts';
import { cognitiveInference } from './cognitiveInference.ts';
import { reinforcementPlanner } from './reinforcementPlanner.ts';
import { computeCognitiveAttentionAdvice } from './cognitiveAttention.ts';
import { computeSubtitlePriority } from './subtitleCognitivePriority.ts';
import { cognitiveOrchestrator } from './cognitiveOrchestrator.ts';
import { buildReviewQueue } from './reviewQueue.ts';
import { guidedLearningController } from './guidedLearningController.ts';
import { sessionScheduler } from './sessionScheduler.ts';
import { dictionaryEngine } from './dictionaryEngine.ts';
import { syncSubtitles } from './subtitleSync.ts';
import { getActiveMediaAdapter } from './engine/mediaPlaybackAdapter.ts';

export type EngineEvent =
  | { type: 'SUBTITLE_TRANSITION', subtitleId: number | null, tokens: string[] }
  | { type: 'TOKEN_CLICK', token: string }
  | { type: 'TOKEN_SAVE', token: string }
  | { type: 'REVIEW_ACCEPT' }
  | { type: 'REVIEW_DECLINE' }
  | { type: 'REVIEW_RESOLVE' }
  | { type: 'REVIEW_GOT_IT', token: string }
  | { type: 'REVIEW_STILL_LEARNING', token: string }
  | { type: 'REVIEW_SKIP' };

const MAX_REVIEW_SCAN_WINDOW = 400;

export class EngineLoop {
  processEvent(event: EngineEvent) {
    const now = timeAuthority.getNow();
    const state = stateManager.peekState();
    const pendingState: Partial<AppState> = {};

    // 1. Handle Event & Mutate Memory/Pending State (coalesced with pipeline update)
    switch (event.type) {
      case 'SUBTITLE_TRANSITION': {
        if (state.activeSubtitleId !== event.subtitleId) {
          pendingState.activeSubtitleId = event.subtitleId;
        }
        if (event.subtitleId !== null && event.tokens.length > 0) {
          let newTokensSeen = 0;
          const lexicalTokens: string[] = [];
          for (let i = 0; i < event.tokens.length; i++) {
            const token = event.tokens[i];
            const lookup = dictionaryEngine.getEntry(token);
            if (lookup.truthStatus !== 'NON_LEXICAL') {
              const record = learningMemory.getRecord(token);
              if (!record || record.encounterCount === 0) {
                newTokensSeen++;
              }
              lexicalTokens.push(token);
            }
          }
          if (lexicalTokens.length > 0) {
            learningMemory.recordEncountersBatch(lexicalTokens, now);
          }

          if (newTokensSeen > 0) {
            const metrics = state.sessionMetrics || {
              tokensSeen: 0,
              tokensReviewed: 0,
              rescueTokensResolved: 0,
              sessionStartTime: now
            };
            pendingState.sessionMetrics = {
              ...metrics,
              tokensSeen: metrics.tokensSeen + newTokensSeen
            };
          }
        }
        break;
      }
      case 'TOKEN_CLICK': {
        learningMemory.recordReview(event.token, now);
        attentionEngine.markTokenReviewed(event.token);

        const profile = cognitiveSelectors.getProfile(event.token, now);
        const candidates = cognitiveSelectors.getReinforcementCandidates(now);
        const candidate = candidates.find((c) => c.token === event.token);

        const metrics = state.sessionMetrics || {
          tokensSeen: 0,
          tokensReviewed: 0,
          rescueTokensResolved: 0,
          sessionStartTime: now
        };
        const rescueResolved = candidate && candidate.reinforcementClass === 'RESCUE' ? 1 : 0;

        pendingState.selectedToken = event.token;
        pendingState.selectedTokenLearningProfile = profile;
        pendingState.selectedTokenReinforcementClass = candidate ? candidate.reinforcementClass : null;
        pendingState.sessionMetrics = {
          ...metrics,
          tokensReviewed: metrics.tokensReviewed + 1,
          rescueTokensResolved: metrics.rescueTokensResolved + rescueResolved
        };
        break;
      }
      case 'TOKEN_SAVE': {
        learningMemory.recordSave(event.token, now);
        const newSaved = new Set(state.savedWords);
        if (newSaved.has(event.token)) {
          newSaved.delete(event.token);
        } else {
          newSaved.add(event.token);
        }
        pendingState.savedWords = newSaved;
        break;
      }
      case 'REVIEW_ACCEPT':
        if (state.reviewEntryState === 'SURFACED') {
          pendingState.reviewEntryState = 'ACCEPTED';
        }
        break;
      case 'REVIEW_DECLINE':
        if (state.reviewEntryState === 'SURFACED') {
          const history = state.controlHistory || {
            lastDeclinedReviewPressure: null,
            lastDeclinedTimestamp: null,
            consecutiveDowngrades: 0,
            lastProposedReviewSubtitleId: null
          };
          pendingState.reviewEntryState = 'DECLINED';
          pendingState.controlHistory = {
            ...history,
            lastDeclinedReviewPressure: state.activeOrchestrationDecision?.reviewPressureScore || null,
            lastDeclinedTimestamp: now
          };
        }
        break;
      case 'REVIEW_RESOLVE':
        if (state.reviewProgressState === 'ROW_ACTIVE') {
          pendingState.reviewProgressState = 'ROW_RESOLVED';
        }
        break;
      case 'REVIEW_GOT_IT': {
        learningMemory.recordReview(event.token, now);
        if (state.reviewProgressState === 'ROW_ACTIVE') {
          const candidate = cognitiveSelectors
            .getReinforcementCandidates(now)
            .find((c) => c.token === event.token);
          const rescueResolved = candidate && candidate.reinforcementClass === 'RESCUE' ? 1 : 0;
          const metrics = state.sessionMetrics || {
            tokensSeen: 0,
            tokensReviewed: 0,
            rescueTokensResolved: 0,
            sessionStartTime: now
          };
          pendingState.reviewProgressState = 'ROW_RESOLVED';
          pendingState.sessionMetrics = {
            ...metrics,
            tokensReviewed: metrics.tokensReviewed + 1,
            rescueTokensResolved: metrics.rescueTokensResolved + rescueResolved
          };
        }
        break;
      }
      case 'REVIEW_STILL_LEARNING': {
        learningMemory.recordEncounter(event.token, now);
        if (state.reviewProgressState === 'ROW_ACTIVE') {
          const candidate = cognitiveSelectors
            .getReinforcementCandidates(now)
            .find((c) => c.token === event.token);
          const rescueResolved = candidate && candidate.reinforcementClass === 'RESCUE' ? 1 : 0;
          const metrics = state.sessionMetrics || {
            tokensSeen: 0,
            tokensReviewed: 0,
            rescueTokensResolved: 0,
            sessionStartTime: now
          };
          pendingState.reviewProgressState = 'ROW_RESOLVED';
          pendingState.sessionMetrics = {
            ...metrics,
            tokensReviewed: metrics.tokensReviewed + 1,
            rescueTokensResolved: metrics.rescueTokensResolved + rescueResolved
          };
        }
        break;
      }
      case 'REVIEW_SKIP':
        if (state.reviewProgressState === 'ROW_ACTIVE') {
          pendingState.reviewProgressState = 'ROW_RESOLVED';
        }
        break;
    }

    // 2. Run Pipeline once and commit all changes in a single setState()
    this.runPipeline(now, pendingState);
  }

  runPipeline(now: number = timeAuthority.getNow(), pendingState: Partial<AppState> = {}) {
    const baseState = stateManager.peekState();
    const activeSubtitleId =
      pendingState.activeSubtitleId !== undefined
        ? pendingState.activeSubtitleId
        : baseState.activeSubtitleId;
    const savedWords = pendingState.savedWords ?? baseState.savedWords;
    const subtitles = baseState.subtitles;

    if (activeSubtitleId === null) {
      stateManager.setState({
        ...pendingState,
        activeCognitiveAttentionAdvice: null,
        activeSubtitleCognitivePriority: null
      });
      return;
    }

    let activeIdx = -1;
    for (let i = 0; i < subtitles.length; i++) {
      if (subtitles[i].id === activeSubtitleId) {
        activeIdx = i;
        break;
      }
    }
    const activeSub = activeIdx >= 0 ? subtitles[activeIdx] : undefined;
    const tokens = activeSub?.tokens || [];

    const baselineTarget = attentionEngine.getNextTargetToken(tokens, savedWords);

    // Compute profiles, reinforcement candidates, and O(1) lookup map ONCE per pipeline pass
    const allProfiles = cognitiveInference.deriveAllProfiles(now);
    const reinforcementCandidates = reinforcementPlanner.planReinforcement(now, allProfiles);
    const candidateMap = new Map(reinforcementCandidates.map((c) => [c.token, c]));

    const advice = computeCognitiveAttentionAdvice(tokens, baselineTarget, reinforcementCandidates);
    const priority = computeSubtitlePriority(
      activeSubtitleId,
      tokens,
      reinforcementCandidates,
      candidateMap
    );

    // For very long tracks (3,000+ lines), scan a bounded deterministic window around the active line
    let scanSubtitles = subtitles;
    if (subtitles.length > MAX_REVIEW_SCAN_WINDOW) {
      const half = MAX_REVIEW_SCAN_WINDOW >> 1;
      const start = Math.max(0, Math.min(subtitles.length - MAX_REVIEW_SCAN_WINDOW, (activeIdx >= 0 ? activeIdx : 0) - half));
      scanSubtitles = subtitles.slice(start, start + MAX_REVIEW_SCAN_WINDOW);
    }

    const reviewCandidates = cognitiveSelectors.getReviewCandidates(
      scanSubtitles,
      now,
      reinforcementCandidates,
      candidateMap
    );

    sessionScheduler.recordSubtitleTransition(priority.priorityScore, priority.rescueCount, null);

    const reviewQueue = buildReviewQueue(
      reviewCandidates,
      reinforcementCandidates,
      sessionScheduler.getState().recentlySurfacedSubtitleId,
      now,
      candidateMap
    );

    const orchestrationDecision = cognitiveOrchestrator.orchestrate(
      activeSubtitleId,
      tokens,
      baselineTarget,
      advice.shouldOverride ? advice.advisedTarget : null,
      allProfiles,
      reinforcementCandidates,
      priority,
      reviewCandidates,
      now,
      reviewQueue,
      candidateMap
    );

    const snapshot = cognitiveOrchestrator.generateSnapshot(
      activeSubtitleId,
      orchestrationDecision,
      reinforcementCandidates,
      reviewQueue
    );

    const currentEntryState =
      pendingState.reviewEntryState ?? baseState.reviewEntryState ?? 'NOT_AVAILABLE';
    const currentProgressState =
      pendingState.reviewProgressState ?? baseState.reviewProgressState ?? 'IDLE';
    const history = pendingState.controlHistory ?? baseState.controlHistory ?? {
      lastDeclinedReviewPressure: null,
      lastDeclinedTimestamp: null,
      consecutiveDowngrades: 0,
      lastProposedReviewSubtitleId: null
    };

    const guidedControlDecision = guidedLearningController.deriveControlDecision(
      activeSubtitleId,
      orchestrationDecision,
      snapshot,
      reviewQueue,
      currentEntryState,
      currentProgressState,
      history,
      now
    );

    const lastAttentionTarget = orchestrationDecision.advisedTarget || baselineTarget;

    stateManager.setState({
      ...pendingState,
      activeCognitiveAttentionAdvice: advice,
      activeSubtitleCognitivePriority: priority,
      topReviewCandidates: reviewCandidates,
      activeCognitiveMode: orchestrationDecision.mode,
      activeFocusStrategy: orchestrationDecision.focusStrategy,
      activeOrchestrationDecision: orchestrationDecision,
      sessionCognitiveSnapshot: snapshot,
      reviewQueuePreview: reviewQueue,
      activeGuidedControlDecision: guidedControlDecision,
      activeGuidedControlMode: guidedControlDecision.controlMode,
      activeSessionPhase: guidedControlDecision.sessionPhase,
      reviewEntryState: guidedControlDecision.reviewEntryState,
      reviewProgressState: guidedControlDecision.reviewProgressState,
      proposedReviewSubtitleId: guidedControlDecision.proposedReviewSubtitleId,
      lastAttentionTarget
    });
  }
}

export const engineLoop = new EngineLoop();

/**
 * Phase 54 — RC-1 Clock Bridge for External Media Adapters (YouTube).
 * Reads adapter.getCurrentTime() as the sole read-only temporal authority
 * and feeds frozen syncSubtitles(currentTime) directly without independent subtitle timers.
 */
let bridgeRafId: number | null = null;
let bridgeIntervalId: ReturnType<typeof setInterval> | null = null;
let bridgeTickCallback: ((time: number, duration: number) => void) | null = null;
let activeExternalIntervalEnd: number | null = null;

export function syncFromActiveMediaAdapter(): number | null {
  const adapter = getActiveMediaAdapter();
  if (!adapter || adapter.getKind() !== 'youtube') return null;

  const currentTime = adapter.getCurrentTime();
  if (!Number.isFinite(currentTime)) return null;

  if (
    activeExternalIntervalEnd !== null &&
    !adapter.isPaused() &&
    currentTime >= activeExternalIntervalEnd
  ) {
    adapter.pause();
    activeExternalIntervalEnd = null;
  }

  stateManager.updateCurrentTime(currentTime);
  syncSubtitles(currentTime);
  return currentTime;
}

export function startMediaAdapterClockBridge(
  onTick?: (time: number, duration: number) => void
): void {
  stopMediaAdapterClockBridge();
  bridgeTickCallback = onTick || null;

  const tick = () => {
    const adapter = getActiveMediaAdapter();
    if (!adapter || adapter.getKind() !== 'youtube') {
      stopMediaAdapterClockBridge();
      return;
    }

    const t = syncFromActiveMediaAdapter();
    if (t !== null && bridgeTickCallback) {
      bridgeTickCallback(t, adapter.getDuration());
    }
  };

  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    const loop = () => {
      const adapter = getActiveMediaAdapter();
      if (!adapter || adapter.getKind() !== 'youtube') {
        bridgeRafId = null;
        return;
      }
      tick();
      bridgeRafId = window.requestAnimationFrame(loop);
    };
    bridgeRafId = window.requestAnimationFrame(loop);
  } else {
    bridgeIntervalId = setInterval(tick, 120);
  }
}

export function stopMediaAdapterClockBridge(): void {
  if (bridgeRafId !== null && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(bridgeRafId);
  }
  bridgeRafId = null;
  if (bridgeIntervalId !== null) {
    clearInterval(bridgeIntervalId);
    bridgeIntervalId = null;
  }
  bridgeTickCallback = null;
  activeExternalIntervalEnd = null;
}

export function seekActiveExternalAdapter(
  startSeconds: number,
  options: { end?: number; play?: boolean } = {}
): boolean {
  const adapter = getActiveMediaAdapter();
  if (!adapter || adapter.getKind() !== 'youtube') return false;

  const target = Number.isFinite(startSeconds) && startSeconds >= 0 ? startSeconds : 0;
  activeExternalIntervalEnd =
    typeof options.end === 'number' && Number.isFinite(options.end) && options.end > target
      ? options.end
      : null;

  adapter.seekTo(target);
  stateManager.updateCurrentTime(target);
  syncSubtitles(target);
  if (options.play) {
    void adapter.play();
  }
  return true;
}

export function pauseActiveExternalAdapter(): boolean {
  const adapter = getActiveMediaAdapter();
  if (!adapter || adapter.getKind() !== 'youtube') return false;
  activeExternalIntervalEnd = null;
  adapter.pause();
  return true;
}

