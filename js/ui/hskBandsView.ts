/**
 * PURPOSE: Phase 48 — Isolated UI Renderer for HSK 1–6 & HSK 3.0 Mastery Bands.
 * WHY THIS EXISTS: Keeps Progress HSK band presentation modular, calm, and restylable
 *                  without bloating progressController.ts.
 */

import type { HskBandMetrics, HskSystem } from '../engine/hskBands.ts';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const HSK_COLOR_VARS: Record<number, string> = {
  1: 'var(--token-hsk1)',
  2: 'var(--token-hsk2)',
  3: 'var(--token-hsk3)',
  4: 'var(--token-hsk4)',
  5: 'var(--token-hsk5)',
  6: 'var(--token-hsk6)'
};

export function renderHskBandsCard(bands: HskBandMetrics[], activeSystem: HskSystem): string {
  const totalKnown = bands.reduce((sum, b) => sum + b.known, 0);
  const totalTarget = bands.reduce((sum, b) => sum + b.targetBenchmark, 0);
  const titleLabel = activeSystem === 'hsk3' ? 'HSK 3.0 Bands 1–6' : 'HSK 1–6 Mastery Bands';

  return `
    <section class="study-card-subtle hsk-bands-card" aria-label="HSK 1 to 6 mastery bands">
      <div class="hsk-bands-header">
        <div class="min-w-0">
          <h3 class="study-section-title m-0">${titleLabel}</h3>
          <div class="text-[11px] font-mono tabular-nums text-[var(--text-muted)] mt-0.5">
            ${totalKnown.toLocaleString()} / ${totalTarget.toLocaleString()} known · Tap band to filter Lines
          </div>
        </div>
        <div class="segmented-control hsk-system-toggle shrink-0" role="group" aria-label="HSK standard">
          <button
            type="button"
            class="segmented-btn hsk-system-btn ${activeSystem === 'hsk2' ? 'is-active' : ''}"
            data-hsk-system="hsk2"
            aria-pressed="${activeSystem === 'hsk2'}"
          >HSK 2.0</button>
          <button
            type="button"
            class="segmented-btn hsk-system-btn ${activeSystem === 'hsk3' ? 'is-active' : ''}"
            data-hsk-system="hsk3"
            aria-pressed="${activeSystem === 'hsk3'}"
          >HSK 3.0</button>
        </div>
      </div>

      <div class="hsk-bands-list">
        ${bands
          .map((band) => {
            const barColor = HSK_COLOR_VARS[band.level] || 'var(--accent-primary)';
            const denom = Math.max(1, band.targetBenchmark);
            const knownWidth = Math.min(100, (band.known / denom) * 100);
            const familiarWidth = Math.min(100 - knownWidth, (band.familiar / denom) * 100);
            const learningWidth = Math.min(
              100 - knownWidth - familiarWidth,
              (band.learning / denom) * 100
            );
            const hasActivity = band.known > 0 || band.familiar > 0 || band.learning > 0;
            const detailParts: string[] = [];
            if (band.familiar > 0) detailParts.push(`${band.familiar} familiar`);
            if (band.learning > 0) detailParts.push(`${band.learning} learning`);
            if (band.saved > 0) detailParts.push(`${band.saved} saved`);
            const detailMeta =
              detailParts.length > 0
                ? detailParts.join(' · ')
                : band.encountered > 0
                  ? `${band.encountered} seen`
                  : activeSystem === 'hsk3'
                    ? band.sublabel
                    : 'Not started';

            return `
              <button
                type="button"
                class="hsk-band-row"
                data-hsk-filter="${band.filterKey}"
                data-hsk-band-level="${band.level}"
              >
                <div class="hsk-band-top">
                  <span class="hsk-band-label">
                    <span class="hsk-band-swatch" style="background: ${barColor};" aria-hidden="true"></span>
                    <span>${escapeHtml(band.label)}</span>
                    ${
                      activeSystem === 'hsk3'
                        ? `<span class="hsk-band-sub">${escapeHtml(band.sublabel)}</span>`
                        : ''
                    }
                  </span>
                  <span class="hsk-band-ratio">
                    <strong class="text-[var(--text-primary)]">${band.known.toLocaleString()}</strong>
                    <span>/ ${band.targetBenchmark.toLocaleString()}</span>
                    <span class="hsk-band-pct">${band.knownPercent}%</span>
                  </span>
                </div>
                <div class="hsk-band-track" role="img" aria-label="${escapeHtml(band.label)}: ${band.known} of ${band.targetBenchmark} known (${band.knownPercent}%)">
                  ${
                    hasActivity
                      ? `
                        ${knownWidth > 0 ? `<div class="hsk-band-fill-known" style="width: ${Math.max(2, knownWidth).toFixed(2)}%; background: ${barColor};"></div>` : ''}
                        ${familiarWidth > 0 ? `<div class="hsk-band-fill-familiar" style="width: ${Math.max(1.5, familiarWidth).toFixed(2)}%; background: ${barColor};"></div>` : ''}
                        ${learningWidth > 0 ? `<div class="hsk-band-fill-learning" style="width: ${Math.max(1.5, learningWidth).toFixed(2)}%; background: ${barColor};"></div>` : ''}
                      `
                      : ''
                  }
                </div>
                <div class="hsk-band-meta">${escapeHtml(detailMeta)}</div>
              </button>
            `;
          })
          .join('')}
      </div>
    </section>
  `;
}
