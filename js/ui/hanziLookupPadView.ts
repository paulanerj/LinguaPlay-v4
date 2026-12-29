/**
 * PURPOSE: Phase 49 — Isolated Handwriting Canvas & Radical Lookup Pad View inside Word Study.
 * WHY THIS EXISTS: Gives learners a calm, touch-safe Tianzige drawing canvas and Kangxi
 *                  radical + stroke-count filter inside #pane-word (Zero Video Jump) so they
 *                  can look up unknown Hanzi without knowing pinyin.
 */

import {
  HandwritingCandidate,
  hanziLookupEngine,
  StrokePoint,
  StrokePolyline
} from '../engine/hanziLookupEngine.ts';
import { loadAllCachedHanziStrokes } from '../engine/hanziStrokeLoader.ts';
import { escapeHtml } from '../engine/sharedUtils.ts';
import { soundEffects } from './soundEffects.ts';

export type HanziPadMode = 'draw' | 'radical';

export interface HanziLookupPadCallbacks {
  onLookupCharacter: (char: string) => void;
  onAppendToSearch: (char: string) => void;
}

export class HanziLookupPadView {
  private host: HTMLElement | null;
  private triggerBtn: HTMLElement | null;
  private callbacks: HanziLookupPadCallbacks;

  private isOpen = false;
  private mode: HanziPadMode = 'draw';
  private appendToSearch = false;
  private hydratedIdb = false;

  // Draw state (normalized [0..1] polylines)
  private strokes: StrokePolyline[] = [];
  private activeStroke: StrokePolyline | null = null;
  private activePointerId: number | null = null;
  private candidates: HandwritingCandidate[] = [];

  // Radical filter state
  private selectedRadical = '氵';
  private selectedStrokeCount: number | null = null;

  constructor(
    host: HTMLElement | null,
    triggerBtn: HTMLElement | null,
    callbacks: HanziLookupPadCallbacks,
    options?: { bindTriggerClick?: boolean }
  ) {
    this.host = host;
    this.triggerBtn = triggerBtn;
    this.callbacks = callbacks;

    if (options?.bindTriggerClick !== false) {
      this.triggerBtn?.addEventListener('click', () => this.toggle());
    }

    this.host?.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;

      if (target.closest('#btn-hanzi-pad-close')) {
        this.close();
        return;
      }

      const modeBtn = target.closest<HTMLElement>('[data-hanzi-pad-mode]');
      if (modeBtn?.dataset.hanziPadMode) {
        const nextMode = modeBtn.dataset.hanziPadMode as HanziPadMode;
        if (nextMode !== this.mode) {
          this.mode = nextMode;
          soundEffects.play('tab', true);
          this.render();
        }
        return;
      }

      if (target.closest('#btn-hanzi-pad-append')) {
        this.appendToSearch = !this.appendToSearch;
        soundEffects.play(this.appendToSearch ? 'toggleOn' : 'toggleOff', true);
        this.render();
        return;
      }

      if (target.closest('#btn-hanzi-draw-undo')) {
        if (this.strokes.length > 0) {
          this.strokes = this.strokes.slice(0, -1);
          soundEffects.play('tap', true);
          this.recomputeCandidates();
          this.renderDrawUpdates();
        }
        return;
      }

      if (target.closest('#btn-hanzi-draw-clear')) {
        this.strokes = [];
        this.activeStroke = null;
        this.candidates = [];
        soundEffects.play('tap', true);
        this.renderDrawUpdates();
        return;
      }

      const radBtn = target.closest<HTMLElement>('[data-hanzi-radical]');
      if (radBtn?.dataset.hanziRadical) {
        this.selectedRadical = radBtn.dataset.hanziRadical;
        this.selectedStrokeCount = null;
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const strokeFilterBtn = target.closest<HTMLElement>('[data-hanzi-stroke-filter]');
      if (strokeFilterBtn?.dataset.hanziStrokeFilter !== undefined) {
        const raw = strokeFilterBtn.dataset.hanziStrokeFilter;
        this.selectedStrokeCount = raw === 'all' ? null : Number(raw);
        soundEffects.play('tap', true);
        this.render();
        return;
      }

      const pickBtn = target.closest<HTMLElement>('[data-hanzi-candidate]');
      if (pickBtn?.dataset.hanziCandidate) {
        const ch = pickBtn.dataset.hanziCandidate;
        soundEffects.play('tap', true);
        if (this.appendToSearch) {
          this.callbacks.onAppendToSearch(ch);
          // Clear strokes cleanly so the learner can immediately draw the next character
          if (this.mode === 'draw') {
            this.strokes = [];
            this.candidates = [];
            this.renderDrawUpdates();
          }
        } else {
          this.callbacks.onLookupCharacter(ch);
          if (typeof window !== 'undefined' && window.innerWidth < 768) {
            this.close();
          }
        }
      }
    });
  }

  toggle() {
    if (this.isOpen) this.close();
    else this.open();
  }

  open(initialMode?: HanziPadMode) {
    if (!this.host) return;
    if (initialMode) this.mode = initialMode;
    this.isOpen = true;
    this.host.classList.remove('hidden');
    this.triggerBtn?.classList.add('is-active');
    this.triggerBtn?.setAttribute('aria-expanded', 'true');
    soundEffects.play('sheetOpen', true);
    this.render();

    if (!this.hydratedIdb) {
      this.hydratedIdb = true;
      void loadAllCachedHanziStrokes().then((cached) => {
        if (cached.length === 0) return;
        const added = hanziLookupEngine.registerExternalStrokeTemplates(
          cached.map((c) => ({
            char: c.char,
            medians: c.medians,
            coordinateSpace: 'mmah-yup'
          }))
        );
        if (added > 0 && this.isOpen && this.mode === 'draw' && this.strokes.length > 0) {
          this.recomputeCandidates();
          this.renderDrawUpdates();
        }
      });
    }
  }

  close() {
    if (!this.isOpen || !this.host) return;
    this.isOpen = false;
    this.host.classList.add('hidden');
    this.triggerBtn?.classList.remove('is-active');
    this.triggerBtn?.setAttribute('aria-expanded', 'false');
    soundEffects.play('sheetClose', true);
  }

  private recomputeCandidates() {
    this.candidates =
      this.strokes.length > 0
        ? hanziLookupEngine.matchHandwritingStrokes(this.strokes, { limit: 12, strokeTolerance: 1 })
        : [];
  }

  private renderCandidateStripHtml(): string {
    if (this.candidates.length === 0) {
      return `<span class="hanzi-pad-placeholder">Draw a character on the grid below to see matches…</span>`;
    }
    return this.candidates
      .map(
        (cand) => `
          <button
            type="button"
            class="hanzi-candidate-chip"
            data-hanzi-candidate="${escapeHtml(cand.char)}"
            aria-label="Look up ${escapeHtml(cand.char)}"
          >
            <span class="hanzi-candidate-glyph">${escapeHtml(cand.char)}</span>
            ${cand.hsk ? `<span class="hanzi-candidate-hsk">H${cand.hsk}</span>` : ''}
          </button>
        `
      )
      .join('');
  }

  private renderDrawUpdates() {
    const strip = document.getElementById('hanzi-draw-candidates');
    if (strip) {
      strip.innerHTML = this.renderCandidateStripHtml();
    }
    const counter = document.getElementById('hanzi-draw-stroke-counter');
    if (counter) {
      const n = this.strokes.length;
      counter.textContent = `${n} ${n === 1 ? 'stroke' : 'strokes'}`;
    }
    const undoBtn = document.getElementById('btn-hanzi-draw-undo') as HTMLButtonElement | null;
    if (undoBtn) undoBtn.disabled = this.strokes.length === 0;
    const clearBtn = document.getElementById('btn-hanzi-draw-clear') as HTMLButtonElement | null;
    if (clearBtn) clearBtn.disabled = this.strokes.length === 0;

    this.redrawCanvas();
  }

  private bindCanvasEvents(canvas: HTMLCanvasElement) {
    if (canvas.dataset.padCanvasBound === 'true') return;
    canvas.dataset.padCanvasBound = 'true';
    const getNormPoint = (e: PointerEvent): StrokePoint => {
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
      return [x, y];
    };

    canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore capture failure in synthetic test environments
      }
      this.activePointerId = e.pointerId;
      this.activeStroke = [getNormPoint(e)];
      this.redrawCanvas();
    });

    canvas.addEventListener('pointermove', (e) => {
      if (!this.activeStroke || this.activePointerId !== e.pointerId) return;
      e.preventDefault();
      const pt = getNormPoint(e);
      const prev = this.activeStroke[this.activeStroke.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 0.012) {
        this.activeStroke.push(pt);
        this.redrawCanvas();
      }
    });

    const finishStroke = (e: PointerEvent) => {
      if (!this.activeStroke || this.activePointerId !== e.pointerId) return;
      e.preventDefault();
      const endPt = getNormPoint(e);
      const last = this.activeStroke[this.activeStroke.length - 1];
      if (!last || Math.hypot(endPt[0] - last[0], endPt[1] - last[1]) >= 0.004) {
        this.activeStroke.push(endPt);
      }

      // Ensure single-tap dot still registers as a 2-point micro stroke
      if (this.activeStroke.length === 1) {
        const [x, y] = this.activeStroke[0];
        this.activeStroke.push([Math.min(1, x + 0.015), Math.min(1, y + 0.015)]);
      }

      this.strokes.push(this.activeStroke);
      this.activeStroke = null;
      this.activePointerId = null;

      this.recomputeCandidates();
      this.renderDrawUpdates();
    };

    canvas.addEventListener('pointerup', finishStroke);
    canvas.addEventListener('pointercancel', finishStroke);
  }

  private redrawCanvas() {
    const canvas = document.getElementById('hanzi-lookup-canvas') as HTMLCanvasElement | null;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cssSize = 220;
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);
    const targetW = Math.round(cssSize * dpr);
    if (canvas.width !== targetW || canvas.height !== targetW) {
      canvas.width = targetW;
      canvas.height = targetW;
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const styles = getComputedStyle(document.documentElement);
    const guideColor = styles.getPropertyValue('--border-strong').trim() || 'rgba(148,163,184,0.3)';
    const inkColor = styles.getPropertyValue('--text-primary').trim() || '#f1f5f9';
    const activeColor = styles.getPropertyValue('--accent-primary').trim() || '#38bdf8';

    // Draw subtle Tianzige (田字格) guide
    ctx.strokeStyle = guideColor;
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(cssSize / 2, 8);
    ctx.lineTo(cssSize / 2, cssSize - 8);
    ctx.moveTo(8, cssSize / 2);
    ctx.lineTo(cssSize - 8, cssSize / 2);
    ctx.stroke();

    ctx.globalAlpha = 0.45;
    ctx.beginPath();
    ctx.moveTo(10, 10);
    ctx.lineTo(cssSize - 10, cssSize - 10);
    ctx.moveTo(cssSize - 10, 10);
    ctx.lineTo(10, cssSize - 10);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.setLineDash([]);

    const drawStroke = (poly: StrokePolyline, color: string) => {
      if (poly.length < 2) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(poly[0][0] * cssSize, poly[0][1] * cssSize);
      for (let i = 1; i < poly.length; i++) {
        ctx.lineTo(poly[i][0] * cssSize, poly[i][1] * cssSize);
      }
      ctx.stroke();
    };

    for (let i = 0; i < this.strokes.length; i++) {
      drawStroke(this.strokes[i], inkColor);
    }
    if (this.activeStroke) {
      drawStroke(this.activeStroke, activeColor);
    }

    ctx.restore();
  }

  private renderDrawPaneHtml(): string {
    const strokeCount = this.strokes.length;
    return `
      <div class="hanzi-pad-draw-body">
        <div
          id="hanzi-draw-candidates"
          class="hanzi-candidate-strip"
          role="listbox"
          aria-label="Handwriting lookup candidates"
        >
          ${this.renderCandidateStripHtml()}
        </div>

        <div class="hanzi-canvas-stage">
          <canvas
            id="hanzi-lookup-canvas"
            class="hanzi-lookup-canvas"
            width="220"
            height="220"
            aria-label="Handwriting lookup canvas"
          ></canvas>
        </div>

        <div class="hanzi-draw-toolbar">
          <span id="hanzi-draw-stroke-counter" class="text-xs font-mono tabular-nums text-[var(--text-muted)]">
            ${strokeCount} ${strokeCount === 1 ? 'stroke' : 'strokes'}
          </span>
          <div class="flex items-center gap-1.5">
            <button
              id="btn-hanzi-draw-undo"
              type="button"
              class="studio-btn text-xs py-1 px-2.5 min-h-[36px]"
              ${strokeCount === 0 ? 'disabled' : ''}
            >
              Undo
            </button>
            <button
              id="btn-hanzi-draw-clear"
              type="button"
              class="studio-btn studio-btn-ghost text-xs py-1 px-2.5 min-h-[36px]"
              ${strokeCount === 0 ? 'disabled' : ''}
            >
              Clear
            </button>
          </div>
        </div>
      </div>
    `;
  }

  private renderRadicalPaneHtml(): string {
    const groups = hanziLookupEngine.getRadicalGroups();
    const lookup = hanziLookupEngine.lookupByRadical({
      radical: this.selectedRadical,
      totalStrokes: this.selectedStrokeCount,
      limit: 48
    });

    const groupsHtml = groups
      .map(
        (grp) => `
          <div class="hanzi-rad-group">
            <div class="hanzi-rad-group-label">${escapeHtml(grp.label)}</div>
            <div class="hanzi-rad-grid">
              ${grp.radicals
                .map((r) => {
                  const active = r.radical === this.selectedRadical;
                  return `
                    <button
                      type="button"
                      class="hanzi-rad-btn ${active ? 'is-active' : ''}"
                      data-hanzi-radical="${escapeHtml(r.radical)}"
                      aria-pressed="${active}"
                      title="${escapeHtml(r.radical)} — ${escapeHtml(r.meaning)}"
                    >
                      <span class="hanzi-rad-glyph">${escapeHtml(r.radical)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </div>
        `
      )
      .join('');

    const strokeChipsHtml = `
      <div class="hanzi-stroke-filter-row" role="group" aria-label="Filter by total strokes">
        <button
          type="button"
          class="hanzi-stroke-chip ${this.selectedStrokeCount === null ? 'is-active' : ''}"
          data-hanzi-stroke-filter="all"
          aria-pressed="${this.selectedStrokeCount === null}"
        >
          All
        </button>
        ${lookup.availableStrokeCounts
          .map(
            (n) => `
              <button
                type="button"
                class="hanzi-stroke-chip ${this.selectedStrokeCount === n ? 'is-active' : ''}"
                data-hanzi-stroke-filter="${n}"
                aria-pressed="${this.selectedStrokeCount === n}"
              >
                ${n}
              </button>
            `
          )
          .join('')}
      </div>
    `;

    const matchesHtml =
      lookup.candidates.length === 0
        ? `<div class="text-xs text-[var(--text-muted)] py-3 text-center">No characters match this stroke filter.</div>`
        : `
          <div class="hanzi-rad-results-grid" role="listbox" aria-label="Matching Hanzi characters">
            ${lookup.candidates
              .map(
                (entry) => `
                  <button
                    type="button"
                    class="hanzi-candidate-chip"
                    data-hanzi-candidate="${escapeHtml(entry.char)}"
                    aria-label="Look up ${escapeHtml(entry.char)} (${entry.strokesCount} strokes)"
                  >
                    <span class="hanzi-candidate-glyph">${escapeHtml(entry.char)}</span>
                    <span class="hanzi-candidate-hsk">${entry.hsk ? `H${entry.hsk}` : `${entry.strokesCount}s`}</span>
                  </button>
                `
              )
              .join('')}
          </div>
        `;

    return `
      <div class="hanzi-pad-radical-body">
        <div class="hanzi-rad-picker studio-scroll">${groupsHtml}</div>
        <div class="hanzi-rad-results-wrap">
          <div class="flex items-center justify-between gap-2 mb-1.5">
            <span class="text-xs font-medium text-[var(--text-primary)]">
              Radical <strong class="font-[var(--font-cjk)] text-sm text-[var(--accent-primary)]">${escapeHtml(this.selectedRadical)}</strong>
              ${lookup.radical ? `<span class="text-[var(--text-muted)] font-normal">(${escapeHtml(lookup.radical.meaning)})</span>` : ''}
            </span>
            <span class="text-[11px] font-mono tabular-nums text-[var(--text-muted)]">
              ${lookup.candidates.length} chars
            </span>
          </div>
          ${strokeChipsHtml}
          ${matchesHtml}
        </div>
      </div>
    `;
  }

  private render() {
    if (!this.host || !this.isOpen) return;

    this.host.innerHTML = `
      <div class="hanzi-lookup-pad" id="hanzi-lookup-pad">
        <div class="hanzi-pad-header">
          <div class="segmented-control grid grid-cols-2 flex-1 max-w-[200px]" role="group" aria-label="Hanzi lookup method">
            <button type="button" class="segmented-btn py-1.5 text-xs ${this.mode === 'draw' ? 'is-active' : ''}" data-hanzi-pad-mode="draw" aria-pressed="${this.mode === 'draw'}">
              Draw
            </button>
            <button type="button" class="segmented-btn py-1.5 text-xs ${this.mode === 'radical' ? 'is-active' : ''}" data-hanzi-pad-mode="radical" aria-pressed="${this.mode === 'radical'}">
              Radical
            </button>
          </div>

          <div class="flex items-center gap-1.5">
            <button
              id="btn-hanzi-pad-append"
              type="button"
              class="studio-btn studio-btn-ghost text-[11px] py-1 px-2 min-h-[34px] ${this.appendToSearch ? 'is-active' : ''}"
              aria-pressed="${this.appendToSearch}"
              title="Append tapped characters to the dictionary search bar to build compound words"
            >
              ${this.appendToSearch ? 'Build: On' : 'Build Word'}
            </button>
            <button
              id="btn-hanzi-pad-close"
              type="button"
              class="studio-icon-btn w-[34px] h-[34px]"
              aria-label="Close handwriting and radical lookup pad"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M18 6 6 18" /><path d="m6 6 12 12" />
              </svg>
            </button>
          </div>
        </div>

        ${this.mode === 'draw' ? this.renderDrawPaneHtml() : this.renderRadicalPaneHtml()}
      </div>
    `;

    if (this.mode === 'draw') {
      const canvas = document.getElementById('hanzi-lookup-canvas') as HTMLCanvasElement | null;
      if (canvas) {
        this.bindCanvasEvents(canvas);
        this.redrawCanvas();
      }
    }
  }
}
