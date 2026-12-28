/**
 * PURPOSE: Phase 58A + 58B — Isolated Study Fit Pre-Examination, YouTube Embed & Caption Status View.
 * WHY THIS EXISTS: Renders a calm, Zero-Pill, WCAG AA-calibrated Study Fit Card, live YouTube
 *                  oEmbed availability feedback, and the Phase 58B auto-caption fetch bar inside
 *                  Library -> + Create before a learner commits to creating or watching a lesson.
 */

import type { StudyFitReport, StudyFitVerdict } from '../engine/studyFitAnalyzer.ts';
import type { YouTubePreExamResult } from '../engine/youtubePreExam.ts';
import { escapeHtml, formatClockTime } from '../engine/sharedUtils.ts';

export type YouTubePreviewCheckState =
  | { kind: 'idle' }
  | { kind: 'invalid' }
  | { kind: 'checking'; videoId: string; thumbnailUrl: string; startSeconds?: number }
  | { kind: 'resolved'; result: YouTubePreExamResult; startSeconds?: number };

export type YouTubeCaptionFetchStatus =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | {
      kind: 'loaded';
      source: 'youtube-manual' | 'youtube-auto' | 'custom-provider';
      hasEnglishTrack?: boolean;
    }
  | { kind: 'unavailable' };

function verdictClassName(verdict: StudyFitVerdict): string {
  switch (verdict) {
    case 'i+1 Sweet Spot':
      return 'is-sweet-spot';
    case 'Comfortable Review':
      return 'is-review';
    case 'Stretch Challenge':
      return 'is-stretch';
    case 'Not Mandarin':
      return 'is-warning';
  }
}

/**
 * Renders the live YouTube embeddability & metadata preview box inside Library -> + Create -> YouTube.
 */
export function renderYouTubePreExamPreview(state: YouTubePreviewCheckState): string {
  if (state.kind === 'idle') return '';

  if (state.kind === 'invalid') {
    return `
      <div class="youtube-url-meta">
        <span class="text-xs font-medium text-[var(--status-danger)]">Invalid YouTube URL or Video ID</span>
        <span class="text-[11px] text-[var(--text-muted)]">Paste a youtube.com, youtu.be, /shorts/, /embed/ link, or 11-character ID.</span>
      </div>
    `;
  }

  if (state.kind === 'checking') {
    const startBadge =
      state.startSeconds && state.startSeconds > 0
        ? ` · Start at ${formatClockTime(state.startSeconds)}`
        : '';
    return `
      <img
        src="${escapeHtml(state.thumbnailUrl)}"
        alt="YouTube video thumbnail"
        class="youtube-url-thumb"
        loading="lazy"
        referrerpolicy="no-referrer"
      />
      <div class="youtube-url-meta">
        <span class="youtube-preexam-status is-checking" data-youtube-embed-status="checking">Checking embed availability…</span>
        <span class="text-[11px] font-mono text-[var(--text-muted)] truncate" data-youtube-preview-id="${escapeHtml(state.videoId)}">ID: ${escapeHtml(state.videoId)}${escapeHtml(startBadge)}</span>
      </div>
    `;
  }

  const { result, startSeconds } = state;
  const startBadge =
    startSeconds && startSeconds > 0 ? ` · Start at ${formatClockTime(startSeconds)}` : '';
  const thumb = result.thumbnailUrl || `https://i.ytimg.com/vi/${result.videoId}/hqdefault.jpg`;

  if (result.embeddable === 'ok') {
    const channelPart = result.authorName ? ` · ${escapeHtml(result.authorName)}` : '';
    const titlePart = result.title
      ? `<span class="text-xs font-semibold text-[var(--text-primary)] truncate">${escapeHtml(result.title)}</span>`
      : '';
    return `
      <img
        src="${escapeHtml(thumb)}"
        alt="YouTube video thumbnail"
        class="youtube-url-thumb"
        loading="lazy"
        referrerpolicy="no-referrer"
      />
      <div class="youtube-url-meta">
        <span class="youtube-preexam-status is-ok" data-youtube-embed-status="ok">Embeddable ✓${channelPart}</span>
        ${titlePart}
        <span class="text-[11px] font-mono text-[var(--text-muted)] truncate" data-youtube-preview-id="${escapeHtml(result.videoId)}">ID: ${escapeHtml(result.videoId)}${escapeHtml(startBadge)}</span>
      </div>
    `;
  }

  if (result.embeddable === 'blocked') {
    return `
      <img
        src="${escapeHtml(thumb)}"
        alt="YouTube video thumbnail"
        class="youtube-url-thumb"
        loading="lazy"
        referrerpolicy="no-referrer"
      />
      <div class="youtube-url-meta">
        <span class="youtube-preexam-status is-blocked" data-youtube-embed-status="blocked">Embed unavailable — choose another video</span>
        <span class="text-[11px] font-mono text-[var(--text-muted)] truncate" data-youtube-preview-id="${escapeHtml(result.videoId)}">ID: ${escapeHtml(result.videoId)}${escapeHtml(startBadge)}</span>
      </div>
    `;
  }

  return `
    <img
      src="${escapeHtml(thumb)}"
      alt="YouTube video thumbnail"
      class="youtube-url-thumb"
      loading="lazy"
      referrerpolicy="no-referrer"
    />
    <div class="youtube-url-meta">
      <span class="youtube-preexam-status is-offline" data-youtube-embed-status="offline">Offline — embed check skipped</span>
      <span class="text-[11px] font-mono text-[var(--text-muted)] truncate" data-youtube-preview-id="${escapeHtml(result.videoId)}">ID: ${escapeHtml(result.videoId)}${escapeHtml(startBadge)}</span>
    </div>
  `;
}

/**
 * Renders the Phase 58B "Fetch Mandarin Captions" action button and quiet 1-line status bar.
 */
export function renderYouTubeCaptionBar(params: {
  canFetch: boolean;
  status: YouTubeCaptionFetchStatus;
}): string {
  if (!params.canFetch) return '';

  const isLoading = params.status.kind === 'loading';
  let statusText = '';
  let statusClass = 'is-muted';

  if (params.status.kind === 'loading') {
    statusText = 'Checking Mandarin captions…';
    statusClass = 'is-muted';
  } else if (params.status.kind === 'loaded') {
    const baseLabel =
      params.status.source === 'youtube-manual'
        ? 'Manual Mandarin captions loaded'
        : params.status.source === 'youtube-auto'
          ? 'Auto-generated Mandarin captions loaded'
          : 'Mandarin captions loaded';
    statusText = params.status.hasEnglishTrack ? `${baseLabel} · Bilingual` : baseLabel;
    statusClass = 'is-ok';
  } else if (params.status.kind === 'unavailable') {
    statusText = 'No auto-captions available — paste or drop an .srt below';
    statusClass = 'is-muted';
  }

  const statusHtml = statusText
    ? `<span id="youtube-caption-fetch-status" class="youtube-caption-status ${statusClass}" data-caption-fetch-status="${escapeHtml(params.status.kind)}" aria-live="polite">${escapeHtml(statusText)}</span>`
    : `<span id="youtube-caption-fetch-status" class="youtube-caption-status is-muted hidden" data-caption-fetch-status="idle" aria-live="polite"></span>`;

  return `
    <button
      id="btn-fetch-youtube-captions"
      type="button"
      class="studio-btn text-xs py-1 px-2.5 min-h-[34px] shrink-0"
      ${isLoading ? 'disabled aria-busy="true"' : ''}
    >
      ${isLoading ? 'Fetching captions…' : 'Fetch Mandarin Captions'}
    </button>
    ${statusHtml}
  `;
}

/**
 * Renders the compact, Zero-Pill Study Fit Card from a deterministic StudyFitReport.
 */
export function renderStudyFitCard(report: StudyFitReport | null): string {
  if (!report || report.totalLines === 0) return '';

  const toneClass = verdictClassName(report.verdict);
  const paceBit =
    report.charsPerMin > 0
      ? `${report.charsPerMin} chars/min (${report.paceLabel})`
      : 'Untimed pace';

  const personalBits: string[] = [];
  if (report.verdict !== 'Not Mandarin') {
    personalBits.push(`${report.knownPercent}% Known`);
    personalBits.push(`${report.iPlusOneCount} i+1 ${report.iPlusOneCount === 1 ? 'line' : 'lines'}`);
    if (report.newUniqueWords > 0) {
      personalBits.push(`${report.newUniqueWords} new`);
    }
  } else {
    personalBits.push(`${report.totalLines} ${report.totalLines === 1 ? 'line' : 'lines'}`);
  }

  const metricBits: string[] = [];
  if (report.verdict !== 'Not Mandarin') {
    metricBits.push(report.estimatedHskBand);
    metricBits.push(paceBit);
  }
  metricBits.push(`${report.hanziPurityPercent}% Hanzi`);

  const warningHtml = report.warning
    ? `<p class="study-fit-warning" role="alert">${escapeHtml(report.warning)}</p>`
    : '';

  return `
    <div
      id="study-fit-card"
      class="study-fit-card ${toneClass}"
      data-study-fit-verdict="${escapeHtml(report.verdict)}"
      aria-live="polite"
    >
      <div class="study-fit-header">
        <span class="study-fit-verdict">${escapeHtml(report.verdict)}</span>
        <span class="study-fit-match tabular-nums">${escapeHtml(personalBits.join(' · '))}</span>
      </div>
      <div class="study-fit-metrics tabular-nums">
        ${escapeHtml(metricBits.join(' · '))}
      </div>
      ${warningHtml}
    </div>
  `;
}
