/**
 * PURPOSE: Phase 59 — Self-Growing "Paste & Promote" YouTube Index Candidate Builder & Firestore Writer.
 * WHY THIS EXISTS: Strictly validates and shapes candidate metadata (zero raw transcripts or blobs)
 *                  matching firebase-blueprint.json and firestore.rules verbatim, then writes to
 *                  youtube_index_candidates/{videoId} when an authenticated learner suggests a
 *                  verified video for the shared index.
 */

import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebaseClient.ts';
import {
  YOUTUBE_HSK_BANDS,
  type YouTubeCaptionTrackType,
  type YouTubeHskBand
} from './youtubeIndexStore.ts';
import { YOUTUBE_VIDEO_ID_RE } from './youtubeUrlParser.ts';

export const CANDIDATE_LIMITS = {
  VIDEO_ID_RE: YOUTUBE_VIDEO_ID_RE,
  UID_RE: /^[a-zA-Z0-9_-]{1,128}$/,
  TITLE_MAX: 160,
  CHANNEL_MAX: 120,
  PACE_MAX: 600
} as const;

export interface YouTubeIndexCandidateInput {
  videoId: string;
  title: string;
  channel: string;
  hskBand: string;
  captionTrackType: YouTubeCaptionTrackType;
  hanziPurity: number;
  speechPaceCpm: number;
  submittedBy: string;
}

export interface YouTubeIndexCandidatePayload {
  videoId: string;
  title: string;
  channel: string;
  hskBand: YouTubeHskBand;
  captionTrackType: YouTubeCaptionTrackType;
  hanziPurity: number;
  speechPaceCpm: number;
  submittedBy: string;
}

const HSK_BAND_SET = new Set<string>(YOUTUBE_HSK_BANDS);

/**
 * Normalizes estimated HSK range labels (e.g. "HSK 1–2", "HSK 3-4", "HSK 5") into
 * a canonical YouTubeHskBand ("HSK 1" .. "HSK 6").
 */
export function normalizeCandidateHskBand(raw: string): YouTubeHskBand {
  const clean = String(raw || '').trim();
  if (HSK_BAND_SET.has(clean)) return clean as YouTubeHskBand;
  if (/1/.test(clean) && !/3|4|5|6/.test(clean)) return /2/.test(clean) ? 'HSK 2' : 'HSK 1';
  if (/2/.test(clean) && !/4|5|6/.test(clean)) return 'HSK 2';
  if (/3/.test(clean)) return 'HSK 3';
  if (/4/.test(clean)) return 'HSK 4';
  if (/5/.test(clean)) return 'HSK 5';
  if (/6/.test(clean)) return 'HSK 6';
  return 'HSK 3';
}

/**
 * Builds a strictly sanitized candidate payload adhering to firebase-blueprint.json limits.
 * Never includes raw transcripts, arbitrary blobs, or PII.
 */
export function buildYouTubeCandidatePayload(
  input: YouTubeIndexCandidateInput
): { ok: true; payload: YouTubeIndexCandidatePayload } | { ok: false; error: string } {
  const videoId = String(input.videoId || '').trim();
  if (!CANDIDATE_LIMITS.VIDEO_ID_RE.test(videoId)) {
    return { ok: false, error: 'Invalid 11-character YouTube video ID.' };
  }

  const submittedBy = String(input.submittedBy || '').trim();
  if (!CANDIDATE_LIMITS.UID_RE.test(submittedBy)) {
    return { ok: false, error: 'Sign in with a verified account to suggest videos.' };
  }

  const title = String(input.title || '').trim().slice(0, CANDIDATE_LIMITS.TITLE_MAX);
  if (!title) {
    return { ok: false, error: 'Video title is required.' };
  }

  const channel = String(input.channel || 'YouTube Creator')
    .trim()
    .slice(0, CANDIDATE_LIMITS.CHANNEL_MAX);
  if (!channel) {
    return { ok: false, error: 'Channel name is required.' };
  }

  const captionTrackType: YouTubeCaptionTrackType =
    input.captionTrackType === 'manual_zh' ? 'manual_zh' : 'auto_zh';

  const hanziPurity = Number(input.hanziPurity);
  if (!Number.isFinite(hanziPurity) || hanziPurity < 0.7 || hanziPurity > 1) {
    return { ok: false, error: 'Mandarin Hanzi purity must be between 70% and 100%.' };
  }

  const speechPaceCpm = Math.round(Number(input.speechPaceCpm));
  if (!Number.isFinite(speechPaceCpm) || speechPaceCpm < 0 || speechPaceCpm > CANDIDATE_LIMITS.PACE_MAX) {
    return { ok: false, error: 'Speech pace is out of valid range.' };
  }

  const hskBand = normalizeCandidateHskBand(input.hskBand);

  return {
    ok: true,
    payload: {
      videoId,
      title,
      channel,
      hskBand,
      captionTrackType,
      hanziPurity: Number(hanziPurity.toFixed(4)),
      speechPaceCpm,
      submittedBy
    }
  };
}

/**
 * Validates an already-constructed candidate payload against all blueprint constraints.
 */
export function validateYouTubeCandidatePayload(payload: unknown): payload is YouTubeIndexCandidatePayload {
  if (!payload || typeof payload !== 'object') return false;
  const p = payload as Record<string, unknown>;
  const allowedKeys = new Set([
    'videoId',
    'title',
    'channel',
    'hskBand',
    'captionTrackType',
    'hanziPurity',
    'speechPaceCpm',
    'submittedBy'
  ]);
  const keys = Object.keys(p);
  if (keys.length !== allowedKeys.size || keys.some((k) => !allowedKeys.has(k))) {
    return false;
  }
  return (
    typeof p.videoId === 'string' &&
    CANDIDATE_LIMITS.VIDEO_ID_RE.test(p.videoId) &&
    typeof p.title === 'string' &&
    p.title.length >= 1 &&
    p.title.length <= CANDIDATE_LIMITS.TITLE_MAX &&
    typeof p.channel === 'string' &&
    p.channel.length >= 1 &&
    p.channel.length <= CANDIDATE_LIMITS.CHANNEL_MAX &&
    typeof p.hskBand === 'string' &&
    HSK_BAND_SET.has(p.hskBand) &&
    (p.captionTrackType === 'manual_zh' || p.captionTrackType === 'auto_zh') &&
    typeof p.hanziPurity === 'number' &&
    Number.isFinite(p.hanziPurity) &&
    p.hanziPurity >= 0.7 &&
    p.hanziPurity <= 1 &&
    typeof p.speechPaceCpm === 'number' &&
    Number.isInteger(p.speechPaceCpm) &&
    p.speechPaceCpm >= 0 &&
    p.speechPaceCpm <= CANDIDATE_LIMITS.PACE_MAX &&
    typeof p.submittedBy === 'string' &&
    CANDIDATE_LIMITS.UID_RE.test(p.submittedBy)
  );
}

export interface SubmitYouTubeCandidateDeps {
  user?: { uid?: string | null; emailVerified?: boolean } | null;
  writeDoc?: (videoId: string, data: Record<string, unknown>) => Promise<void>;
}

export type SubmitYouTubeCandidateResult =
  | { ok: true; videoId: string; alreadyQueued?: boolean; message?: string }
  | { ok: false; error: string };

function isFirestorePermissionDenied(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object' && 'code' in err) {
    const code = String((err as { code?: unknown }).code || '');
    if (code === 'permission-denied' || code === 'firestore/permission-denied') {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /permission[-_\s]?denied|missing or insufficient permissions/i.test(msg);
}

/**
 * Submits a verified YouTube video candidate to Firestore `youtube_index_candidates/{videoId}`.
 * Because Firestore rules allow create-only (update: if false) to prevent overwriting existing
 * submissions, a duplicate video ID triggers `permission-denied` — caught and surfaced as a
 * friendly non-error confirmation.
 */
export async function submitYouTubeIndexCandidate(
  input: Omit<YouTubeIndexCandidateInput, 'submittedBy'>,
  deps: SubmitYouTubeCandidateDeps = {}
): Promise<SubmitYouTubeCandidateResult> {
  const user = deps.user !== undefined ? deps.user : auth.currentUser;
  if (!user || !user.uid) {
    return { ok: false, error: 'Sign in with Google to suggest videos for the shared index.' };
  }
  if (!user.emailVerified) {
    return { ok: false, error: 'A verified Google account is required to suggest videos.' };
  }

  const built = buildYouTubeCandidatePayload({
    ...input,
    submittedBy: user.uid
  });
  if (!built.ok) {
    return { ok: false, error: (built as { ok: false; error: string }).error };
  }

  const path = `youtube_index_candidates/${built.payload.videoId}`;
  try {
    if (deps.writeDoc) {
      await deps.writeDoc(built.payload.videoId, { ...built.payload });
    } else {
      await setDoc(doc(db, 'youtube_index_candidates', built.payload.videoId), {
        ...built.payload,
        submittedAt: serverTimestamp()
      });
    }
    return { ok: true, videoId: built.payload.videoId };
  } catch (err) {
    if (isFirestorePermissionDenied(err)) {
      return {
        ok: true,
        videoId: built.payload.videoId,
        alreadyQueued: true,
        message: 'Already in the review queue — thanks!'
      };
    }
    try {
      handleFirestoreError(err, OperationType.WRITE, path);
    } catch {
      // Structured error logged
    }
    return { ok: false, error: 'Network unavailable — try suggesting again when online.' };
  }
}
