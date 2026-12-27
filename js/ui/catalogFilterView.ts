/**
 * PURPOSE: Phase 55 — Isolated Curated Library Search & Multi-Dimensional Filter Bar UI.
 * WHY THIS EXISTS: Keeps scalable 100+ catalog discovery (instant search, format tabs,
 *                  HSK 1–6 band filters, and Full Subtitles Only toggle) cleanly separated
 *                  from catalog filtering logic in js/engine/catalogRegistry.ts.
 */

import {
  CatalogFilterCriteria,
  CatalogHskBand,
  CatalogMediaFormat
} from '../engine/catalogRegistry.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';

export interface CatalogFilterRenderParams {
  state: Required<CatalogFilterCriteria>;
  formatCounts: Record<'all' | CatalogMediaFormat, number>;
  resultCount: number;
  totalCount: number;
}

const FORMAT_ITEMS: Array<{ key: 'all' | CatalogMediaFormat; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'film', label: 'Classic Film' },
  { key: 'short', label: 'Short' },
  { key: 'podcast', label: 'Podcast' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'scene', label: 'Scenes' }
];

const HSK_ITEMS: Array<{ key: CatalogHskBand; label: string }> = [
  { key: 'all', label: 'All HSK' },
  { key: '1-2', label: 'HSK 1–2' },
  { key: '3-4', label: 'HSK 3–4' },
  { key: '5-6', label: 'HSK 5–6' }
];

export function renderCatalogFilterBar(params: CatalogFilterRenderParams): string {
  const { state, formatCounts, resultCount, totalCount } = params;
  const hasActiveFilter =
    Boolean(state.query.trim()) ||
    state.format !== 'all' ||
    state.hskBand !== 'all' ||
    state.fullSubtitlesOnly;

  const formatButtons = FORMAT_ITEMS.filter(
    (item) => item.key === 'all' || (formatCounts[item.key] || 0) > 0
  )
    .map((item) => {
      const active = state.format === item.key;
      const count = formatCounts[item.key] || 0;
      return `
        <button
          type="button"
          class="catalog-filter-tab ${active ? 'is-active' : ''}"
          data-library-filter="${item.key}"
          aria-pressed="${active}"
        >
          <span>${item.label}</span>
          <span class="catalog-filter-count tabular-nums">${count}</span>
        </button>
      `;
    })
    .join('');

  const hskButtons = HSK_ITEMS.map((item) => {
    const active = state.hskBand === item.key;
    return `
      <button
        type="button"
        class="catalog-hsk-btn ${active ? 'is-active' : ''}"
        data-catalog-hsk="${item.key}"
        aria-pressed="${active}"
      >
        ${item.label}
      </button>
    `;
  }).join('');

  const clearBtnHtml = state.query.trim()
    ? `
      <button
        id="btn-clear-catalog-search"
        type="button"
        class="catalog-search-clear"
        aria-label="Clear catalog search"
      >
        ×
      </button>
    `
    : '';

  const summaryHtml = hasActiveFilter
    ? `<span class="catalog-filter-summary tabular-nums">${resultCount} of ${totalCount}</span>`
    : '';

  return `
    <div class="catalog-filter-shell">
      <div class="catalog-search-row">
        <div class="catalog-search-wrap">
          <svg
            class="catalog-search-icon"
            width="15"
            height="15"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8" />
            <path d="m21 21-4.3-4.3" />
          </svg>
          <input
            id="catalog-search-input"
            type="search"
            class="catalog-search-input"
            placeholder="Search films, scenes, or topics…"
            value="${escapeHtml(state.query)}"
            autocomplete="off"
            aria-label="Search curated catalog"
          />
          ${clearBtnHtml}
        </div>
        ${summaryHtml}
      </div>

      <div class="catalog-format-row" role="group" aria-label="Filter by format">
        ${formatButtons}
      </div>

      <div class="catalog-secondary-row">
        <div class="catalog-hsk-group" role="group" aria-label="Filter by HSK level">
          ${hskButtons}
        </div>
        <label class="catalog-fullsubs-toggle" for="toggle-full-subtitles-only">
          <input
            id="toggle-full-subtitles-only"
            type="checkbox"
            class="studio-switch-input"
            ${state.fullSubtitlesOnly ? 'checked' : ''}
            aria-label="Show full subtitles only"
          />
          <span class="studio-switch-track" aria-hidden="true">
            <span class="studio-switch-thumb"></span>
          </span>
          <span class="catalog-fullsubs-label">Full Subtitles Only</span>
        </label>
      </div>
    </div>
  `;
}

export function renderCatalogEmptyState(): string {
  return `
    <div class="catalog-empty-state" role="status">
      <p class="text-sm font-medium text-[var(--text-primary)] m-0">No lessons match your filters</p>
      <p class="text-xs text-[var(--text-muted)] m-0 max-w-[36ch] leading-relaxed">
        Try clearing your search term, broadening the HSK band, or turning off Full Subtitles Only.
      </p>
      <button id="btn-reset-catalog-filters" type="button" class="studio-btn text-xs min-h-[44px] px-4">
        Reset Filters
      </button>
    </div>
  `;
}
