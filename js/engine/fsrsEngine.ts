/**
 * PURPOSE: Deterministic FSRS (Free Spaced Repetition Scheduler) Engine (Phase 6).
 * WHY THIS EXISTS: Schedules optimal vocabulary review intervals based on stability,
 *                  difficulty, and recall ratings (Again / Hard / Good / Easy).
 */

export type FSRSRating = 1 | 2 | 3 | 4; // 1=Again, 2=Hard, 3=Good, 4=Easy
export type FSRSState = 'new' | 'learning' | 'review' | 'relearning';

export interface FSRSCard {
  state: FSRSState;
  stability: number; // days until retrievability drops to 90%
  difficulty: number; // 1..10
  reps: number;
  lapses: number;
  lastReviewAt: number | null;
  dueAt: number;
}

const MS_PER_MINUTE = 60 * 1000;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Calibrated FSRS default weights (compact deterministic subset)
const INIT_STABILITY: Record<FSRSRating, number> = {
  1: 0.4,
  2: 1.2,
  3: 3.2,
  4: 7.5
};

const INIT_DIFFICULTY: Record<FSRSRating, number> = {
  1: 7.2,
  2: 6.1,
  3: 5.0,
  4: 3.6
};

export function createNewFSRSCard(now: number = Date.now()): FSRSCard {
  return {
    state: 'new',
    stability: 0,
    difficulty: 5.0,
    reps: 0,
    lapses: 0,
    lastReviewAt: null,
    dueAt: now
  };
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function computeRetrievability(elapsedDays: number, stability: number): number {
  if (stability <= 0) return 0;
  return Math.pow(1 + elapsedDays / (9 * stability), -1);
}

export interface ReviewScheduleResult {
  card: FSRSCard;
  intervalLabel: string;
}

export function scheduleFSRSReview(
  card: FSRSCard,
  rating: FSRSRating,
  now: number = Date.now()
): ReviewScheduleResult {
  const next: FSRSCard = { ...card, lastReviewAt: now };

  if (card.state === 'new' || card.reps === 0) {
    next.reps = 1;
    next.difficulty = INIT_DIFFICULTY[rating];
    next.stability = INIT_STABILITY[rating];

    if (rating === 1) {
      next.state = 'learning';
      next.lapses += 1;
      next.dueAt = now + 5 * MS_PER_MINUTE;
      return { card: next, intervalLabel: '5m' };
    }
    if (rating === 2) {
      next.state = 'learning';
      next.dueAt = now + 12 * 60 * MS_PER_MINUTE;
      return { card: next, intervalLabel: '12h' };
    }
    next.state = 'review';
    const days = Math.max(1, Math.round(next.stability));
    next.dueAt = now + days * MS_PER_DAY;
    return { card: next, intervalLabel: formatIntervalDays(days) };
  }

  const elapsedDays = card.lastReviewAt
    ? Math.max(0, (now - card.lastReviewAt) / MS_PER_DAY)
    : 1;
  const retrievability = computeRetrievability(elapsedDays, Math.max(0.4, card.stability));

  // Update difficulty with mean reversion toward 5.0
  const deltaD = -(rating - 3) * 0.72;
  next.difficulty = clamp(card.difficulty * 0.92 + 5.0 * 0.08 + deltaD, 1.0, 10.0);
  next.reps = card.reps + 1;

  if (rating === 1) {
    next.state = 'relearning';
    next.lapses = card.lapses + 1;
    next.stability = Math.max(0.5, card.stability * 0.35);
    next.dueAt = now + 10 * MS_PER_MINUTE;
    return { card: next, intervalLabel: '10m' };
  }

  const hardPenalty = rating === 2 ? 0.75 : 1.0;
  const easyBonus = rating === 4 ? 1.35 : 1.0;
  const gain =
    1 +
    Math.exp(0.9) *
      (11 - next.difficulty) *
      Math.pow(Math.max(0.5, card.stability), -0.18) *
      (Math.exp(0.8 * (1 - retrievability)) - 1) *
      hardPenalty *
      easyBonus;

  next.stability = clamp(card.stability * Math.max(1.15, gain), 1, 3650);
  next.state = 'review';

  const days = Math.max(1, Math.round(next.stability));
  next.dueAt = now + days * MS_PER_DAY;
  return { card: next, intervalLabel: formatIntervalDays(days) };
}

export function previewAllRatings(
  card: FSRSCard,
  now: number = Date.now()
): Record<FSRSRating, string> {
  return {
    1: scheduleFSRSReview(card, 1, now).intervalLabel,
    2: scheduleFSRSReview(card, 2, now).intervalLabel,
    3: scheduleFSRSReview(card, 3, now).intervalLabel,
    4: scheduleFSRSReview(card, 4, now).intervalLabel
  };
}

export function formatIntervalDays(days: number): string {
  if (days < 1) return '<1d';
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.round(days / 30)}mo`;
  return `${(days / 365).toFixed(1)}y`;
}

export function isCardDue(card: FSRSCard, now: number = Date.now()): boolean {
  return card.dueAt <= now;
}
