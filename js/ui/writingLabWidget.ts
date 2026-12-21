/**
 * PURPOSE: Interactive Tianzige (田字格) Character Writing & 9,000-Char Stroke-Order Lab (Phases 12 & 23).
 * WHY THIS EXISTS: Renders real calligraphic Hanzi vector strokes (hanzi-writer-data),
 *                  radical color highlighting, animated stroke-order playback, and
 *                  stroke-by-stroke accuracy grading with directional hints.
 */

import { analyzeCharacter, CharacterAnalysis } from '../engine/characterBreakdown.ts';
import { HanziStrokeData, loadHanziStrokeData } from '../engine/hanziStrokeLoader.ts';
import { soundEffects } from './soundEffects.ts';

interface Point {
  x: number;
  y: number;
}

export interface WritingLabUpdate {
  char: string;
  drawn: number;
  total: number;
  quizMode: boolean;
  status: 'loading' | 'ready' | 'correct' | 'mistake' | 'complete' | 'free';
  feedback: string;
  hasVectorData: boolean;
  hasRadicalStrokes: boolean;
}

const LOGICAL_SIZE = 216;
const PAD = 12;
const MMH_SCALE = (LOGICAL_SIZE - PAD * 2) / 1024;
const MMH_Y_OFFSET = PAD + 900 * MMH_SCALE;

function mmhToCanvas(pt: [number, number]): Point {
  return {
    x: PAD + pt[0] * MMH_SCALE,
    y: MMH_Y_OFFSET - pt[1] * MMH_SCALE
  };
}

function polylineLength(pts: Point[]): number {
  let total = 0;
  for (let i = 1; i < pts.length; i++) {
    total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return total;
}

function samplePolyline(pts: Point[], count: number): Point[] {
  if (pts.length === 0) return [];
  if (pts.length === 1 || count <= 1) return [pts[0]];

  const totalLen = polylineLength(pts);
  if (totalLen < 0.001) return Array.from({ length: count }, () => pts[0]);

  const out: Point[] = [];
  for (let s = 0; s < count; s++) {
    const targetDist = (s / (count - 1)) * totalLen;
    let accum = 0;
    let placed = false;
    for (let i = 1; i < pts.length; i++) {
      const seg = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      if (accum + seg >= targetDist) {
        const t = seg > 0 ? (targetDist - accum) / seg : 0;
        out.push({
          x: pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t,
          y: pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t
        });
        placed = true;
        break;
      }
      accum += seg;
    }
    if (!placed) out.push(pts[pts.length - 1]);
  }
  return out;
}

export class WritingLabWidget {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private currentAnalysis: CharacterAnalysis | null = null;
  private strokeData: HanziStrokeData | null = null;
  private path2dCache: Path2D[] = [];
  private canvasMedians: Point[][] = [];

  private userStrokes: Point[][] = [];
  private activeStroke: Point[] | null = null;
  private completedQuizStrokes = 0;
  private mistakesOnCurrentStroke = 0;

  private showGuide = true;
  private highlightRadical = true;
  private quizMode = true;

  private animRaf: number | null = null;
  private hintStrokeIdx: number | null = null;
  private hintTimer: ReturnType<typeof setTimeout> | null = null;
  private mountGeneration = 0;
  private onUpdate: ((update: WritingLabUpdate) => void) | null = null;

  mount(
    canvas: HTMLCanvasElement,
    char: string,
    onUpdate?: (update: WritingLabUpdate) => void
  ) {
    this.stopAnimation();
    this.clearHintTimer();
    const gen = ++this.mountGeneration;

    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.currentAnalysis = analyzeCharacter(char);
    this.strokeData = null;
    this.path2dCache = [];
    this.canvasMedians = [];
    this.userStrokes = [];
    this.activeStroke = null;
    this.completedQuizStrokes = 0;
    this.mistakesOnCurrentStroke = 0;
    this.onUpdate = onUpdate || null;

    this.setupHiDpi();
    this.bindPointerEvents(canvas);
    this.redraw();

    this.emitUpdate(
      'loading',
      `Loading stroke order for ${char}…`
    );

    void loadHanziStrokeData(char).then((data) => {
      if (gen !== this.mountGeneration) return;
      this.strokeData = data;
      this.path2dCache =
        data && typeof Path2D !== 'undefined'
          ? data.strokes.map((d) => new Path2D(d))
          : [];
      this.canvasMedians = data
        ? data.medians.map((poly) => poly.map(mmhToCanvas))
        : [];

      this.redraw();

      if (data && this.canvasMedians.length > 0) {
        const modeMsg = this.quizMode
          ? 'Start at the blue dot to draw stroke 1.'
          : 'Free trace enabled — draw naturally over the guide.';
        this.emitUpdate('ready', modeMsg);
      } else {
        this.emitUpdate('free', 'Free trace mode — trace naturally inside the grid.');
      }
    });
  }

  private emitUpdate(status: WritingLabUpdate['status'], feedback: string) {
    if (!this.onUpdate || !this.currentAnalysis) return;
    const total = this.getTotalStrokeCount();
    const drawn = this.isGuidedQuizActive()
      ? this.completedQuizStrokes
      : this.userStrokes.length;

    this.onUpdate({
      char: this.currentAnalysis.char,
      drawn,
      total,
      quizMode: this.isGuidedQuizActive(),
      status,
      feedback,
      hasVectorData: this.canvasMedians.length > 0,
      hasRadicalStrokes: (this.strokeData?.radStrokes.length || 0) > 0
    });
  }

  private isGuidedQuizActive(): boolean {
    return this.quizMode && this.canvasMedians.length > 0;
  }

  getTotalStrokeCount(): number {
    if (this.canvasMedians.length > 0) return this.canvasMedians.length;
    return this.currentAnalysis?.strokesCount || 0;
  }

  hasAnimatableStrokes(): boolean {
    return this.canvasMedians.length > 0 || (this.currentAnalysis?.strokePaths.length || 0) > 0;
  }

  private setupHiDpi() {
    if (!this.canvas || !this.ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = LOGICAL_SIZE * dpr;
    this.canvas.height = LOGICAL_SIZE * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private bindPointerEvents(canvas: HTMLCanvasElement) {
    const getPos = (e: PointerEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * LOGICAL_SIZE,
        y: ((e.clientY - rect.top) / rect.height) * LOGICAL_SIZE
      };
    };

    canvas.onpointerdown = (e: PointerEvent) => {
      e.preventDefault();
      this.stopAnimation();
      this.clearHintTimer();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      if (this.isGuidedQuizActive() && this.completedQuizStrokes >= this.canvasMedians.length) {
        // Restart cleanly when user begins drawing again after completing the character
        this.completedQuizStrokes = 0;
        this.mistakesOnCurrentStroke = 0;
      }

      const pt = getPos(e);
      this.activeStroke = [pt];
      if (!this.isGuidedQuizActive()) {
        this.userStrokes.push(this.activeStroke);
      }
      this.redraw();
    };

    canvas.onpointermove = (e: PointerEvent) => {
      if (!this.activeStroke) return;
      e.preventDefault();
      const pt = getPos(e);
      const last = this.activeStroke[this.activeStroke.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 1.5) {
        this.activeStroke.push(pt);
        this.redraw();
      }
    };

    const finishStroke = (e: PointerEvent) => {
      if (!this.activeStroke) return;
      const drawnStroke = this.activeStroke;
      this.activeStroke = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }

      if (this.isGuidedQuizActive()) {
        this.gradeQuizStroke(drawnStroke);
      } else {
        soundEffects.play('tap', true);
        this.emitUpdate('free', `${this.userStrokes.length} stroke${this.userStrokes.length === 1 ? '' : 's'} drawn.`);
      }
      this.redraw();
    };

    canvas.onpointerup = finishStroke;
    canvas.onpointercancel = finishStroke;
  }

  private gradeQuizStroke(drawn: Point[]) {
    const idx = this.completedQuizStrokes;
    const target = this.canvasMedians[idx];
    if (!target || target.length < 2) return;

    const drawnLen = polylineLength(drawn);
    const targetLen = polylineLength(target);

    if (drawnLen < 6 && targetLen > 18) {
      this.handleStrokeMistake(idx, 'Draw a slightly longer stroke from the blue dot.');
      return;
    }

    const userStart = drawn[0];
    const userEnd = drawn[drawn.length - 1];
    const targetStart = target[0];
    const targetEnd = target[target.length - 1];

    const startDist = Math.hypot(userStart.x - targetStart.x, userStart.y - targetStart.y);
    const endDist = Math.hypot(userEnd.x - targetEnd.x, userEnd.y - targetEnd.y);

    // Direction alignment cosine
    const uDx = userEnd.x - userStart.x;
    const uDy = userEnd.y - userStart.y;
    const tDx = targetEnd.x - targetStart.x;
    const tDy = targetEnd.y - targetStart.y;
    const uMag = Math.hypot(uDx, uDy) || 1;
    const tMag = Math.hypot(tDx, tDy) || 1;
    const cosSim = (uDx * tDx + uDy * tDy) / (uMag * tMag);

    // Average point-wise deviation across 6 evenly sampled points
    const uSamples = samplePolyline(drawn, 6);
    const tSamples = samplePolyline(target, 6);
    let meanErr = 0;
    for (let i = 0; i < 6; i++) {
      meanErr += Math.hypot(uSamples[i].x - tSamples[i].x, uSamples[i].y - tSamples[i].y);
    }
    meanErr /= 6;

    // Generous finger-friendly tolerance on mobile touchscreens
    const isShortDot = targetLen < 26;
    const maxStartDist = isShortDot ? 48 : 54;
    const maxEndDist = isShortDot ? 54 : 62;
    const maxMeanErr = isShortDot ? 44 : 48;
    const minCos = isShortDot ? -0.15 : 0.25;

    const passed =
      startDist <= maxStartDist &&
      endDist <= maxEndDist &&
      meanErr <= maxMeanErr &&
      cosSim >= minCos;

    if (passed) {
      this.completedQuizStrokes += 1;
      this.mistakesOnCurrentStroke = 0;
      const total = this.canvasMedians.length;

      if (this.completedQuizStrokes >= total) {
        soundEffects.play('success', true);
        this.emitUpdate(
          'complete',
          `Character complete (${total}/${total}) — draw again or switch character.`
        );
      } else {
        soundEffects.play('tap', true);
        this.emitUpdate(
          'correct',
          `Stroke ${idx + 1} accurate! Next: stroke ${idx + 2} of ${total}.`
        );
      }
      return;
    }

    // Specific helpful hint
    let hintMsg = `Stroke ${idx + 1}: start at the blue dot and follow the arrow.`;
    if (cosSim < 0.1 && startDist > 42) {
      hintMsg = `Reverse direction — start at the blue dot for stroke ${idx + 1}.`;
    } else if (startDist > maxStartDist) {
      hintMsg = `Start closer to the blue dot for stroke ${idx + 1}.`;
    } else if (endDist > maxEndDist) {
      hintMsg = `Finish stroke ${idx + 1} closer to the highlighted path.`;
    }
    this.handleStrokeMistake(idx, hintMsg);
  }

  private handleStrokeMistake(strokeIdx: number, message: string) {
    this.mistakesOnCurrentStroke += 1;
    soundEffects.play('error', true);
    this.flashStrokeHint(strokeIdx, this.mistakesOnCurrentStroke >= 2 ? 1200 : 750);
    this.emitUpdate('mistake', message);
  }

  private clearHintTimer() {
    if (this.hintTimer !== null) {
      clearTimeout(this.hintTimer);
      this.hintTimer = null;
    }
    this.hintStrokeIdx = null;
  }

  private flashStrokeHint(strokeIdx: number, durationMs = 950) {
    this.clearHintTimer();
    this.hintStrokeIdx = strokeIdx;
    this.redraw();
    this.hintTimer = setTimeout(() => {
      this.hintStrokeIdx = null;
      this.hintTimer = null;
      this.redraw();
    }, durationMs);
  }

  showHint() {
    if (this.canvasMedians.length === 0) return;
    const idx = Math.min(this.completedQuizStrokes, this.canvasMedians.length - 1);
    soundEffects.play('step', true);
    this.flashStrokeHint(idx, 1200);
    this.emitUpdate('ready', `Hint: follow the glowing path for stroke ${idx + 1}.`);
  }

  toggleGuide(): boolean {
    this.showGuide = !this.showGuide;
    this.redraw();
    return this.showGuide;
  }

  setGuideVisible(visible: boolean) {
    this.showGuide = visible;
    this.redraw();
  }

  isGuideVisible(): boolean {
    return this.showGuide;
  }

  toggleRadicalHighlight(): boolean {
    this.highlightRadical = !this.highlightRadical;
    this.redraw();
    return this.highlightRadical;
  }

  isRadicalHighlighted(): boolean {
    return this.highlightRadical;
  }

  toggleQuizMode(): boolean {
    this.quizMode = !this.quizMode;
    this.stopAnimation();
    this.clearHintTimer();
    this.userStrokes = [];
    this.completedQuizStrokes = 0;
    this.mistakesOnCurrentStroke = 0;
    this.redraw();
    if (this.isGuidedQuizActive()) {
      this.emitUpdate('ready', 'Quiz mode: follow the blue dot stroke by stroke.');
    } else {
      this.emitUpdate('free', 'Free trace mode: practice freely over the guide.');
    }
    return this.quizMode;
  }

  isQuizMode(): boolean {
    return this.quizMode;
  }

  undo() {
    this.stopAnimation();
    this.clearHintTimer();
    if (this.isGuidedQuizActive()) {
      this.completedQuizStrokes = Math.max(0, this.completedQuizStrokes - 1);
      this.mistakesOnCurrentStroke = 0;
      this.emitUpdate(
        'ready',
        `Back to stroke ${this.completedQuizStrokes + 1} of ${this.canvasMedians.length}.`
      );
    } else {
      this.userStrokes.pop();
      this.emitUpdate('free', `${this.userStrokes.length} drawn.`);
    }
    this.redraw();
  }

  clear() {
    this.stopAnimation();
    this.clearHintTimer();
    this.userStrokes = [];
    this.completedQuizStrokes = 0;
    this.mistakesOnCurrentStroke = 0;
    this.redraw();
    this.emitUpdate(
      this.isGuidedQuizActive() ? 'ready' : 'free',
      this.isGuidedQuizActive() ? 'Cleared — start at stroke 1.' : 'Canvas cleared.'
    );
  }

  stopAnimation() {
    if (this.animRaf !== null) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = null;
    }
  }

  playStrokeAnimation() {
    if (this.canvasMedians.length === 0) return;
    this.stopAnimation();
    this.clearHintTimer();

    const total = this.canvasMedians.length;
    const msPerStroke = 440;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const strokeIdx = Math.floor(elapsed / msPerStroke);
      const localProgress = Math.min(1, (elapsed % msPerStroke) / msPerStroke);

      this.redraw(strokeIdx, localProgress);

      if (strokeIdx < total) {
        this.animRaf = requestAnimationFrame(step);
      } else {
        this.animRaf = null;
        setTimeout(() => this.redraw(), 520);
      }
    };

    this.animRaf = requestAnimationFrame(step);
  }

  private drawTianzigeGrid(ctx: CanvasRenderingContext2D, size: number) {
    ctx.clearRect(0, 0, size, size);

    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.24)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    ctx.beginPath();
    ctx.moveTo(size / 2, 6);
    ctx.lineTo(size / 2, size - 6);
    ctx.moveTo(6, size / 2);
    ctx.lineTo(size - 6, size / 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
    ctx.beginPath();
    ctx.moveTo(6, 6);
    ctx.lineTo(size - 6, size - 6);
    ctx.moveTo(size - 6, 6);
    ctx.lineTo(6, size - 6);
    ctx.stroke();
    ctx.restore();
  }

  private drawVectorStrokeFill(
    ctx: CanvasRenderingContext2D,
    strokeIndex: number,
    fillStyle: string
  ) {
    const p2d = this.path2dCache[strokeIndex];
    if (!p2d) return;
    ctx.save();
    ctx.translate(PAD, MMH_Y_OFFSET);
    ctx.scale(MMH_SCALE, -MMH_SCALE);
    ctx.fillStyle = fillStyle;
    ctx.fill(p2d);
    ctx.restore();
  }

  private drawAnimatedVectorStroke(
    ctx: CanvasRenderingContext2D,
    strokeIndex: number,
    progress: number,
    color: string
  ) {
    const median = this.canvasMedians[strokeIndex];
    if (!median || median.length < 2) return;
    const p2d = this.path2dCache[strokeIndex];

    ctx.save();
    if (p2d) {
      // Clip animated ink inside the true calligraphic brush silhouette
      ctx.save();
      ctx.translate(PAD, MMH_Y_OFFSET);
      ctx.scale(MMH_SCALE, -MMH_SCALE);
      ctx.clip(p2d);
      ctx.restore();

      ctx.strokeStyle = color;
      ctx.lineWidth = 34;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      this.drawPartialPolyline(ctx, median, progress);
    } else {
      ctx.strokeStyle = color;
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      this.drawPartialPolyline(ctx, median, progress);
    }
    ctx.restore();
  }

  private drawStartDotAndDirection(
    ctx: CanvasRenderingContext2D,
    median: Point[],
    strokeNumber: number
  ) {
    if (median.length < 2) return;
    const start = median[0];
    const next = median[1];
    const dx = next.x - start.x;
    const dy = next.y - start.y;
    const dist = Math.hypot(dx, dy) || 1;
    const arrowLen = Math.min(20, Math.max(12, dist * 0.65));
    const ux = dx / dist;
    const uy = dy / dist;
    const tipX = start.x + ux * arrowLen;
    const tipY = start.y + uy * arrowLen;

    // Direction shaft
    ctx.save();
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.82)';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.lineTo(tipX, tipY);
    ctx.stroke();

    // Small arrowhead
    const headLen = 5.5;
    const angle = Math.atan2(uy, ux);
    ctx.beginPath();
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - headLen * Math.cos(angle - Math.PI / 6), tipY - headLen * Math.sin(angle - Math.PI / 6));
    ctx.moveTo(tipX, tipY);
    ctx.lineTo(tipX - headLen * Math.cos(angle + Math.PI / 6), tipY - headLen * Math.sin(angle + Math.PI / 6));
    ctx.stroke();

    // Numbered start dot
    ctx.fillStyle = '#38bdf8';
    ctx.beginPath();
    ctx.arc(start.x, start.y, 7.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#0b0f17';
    ctx.font = '700 9px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(strokeNumber), start.x, start.y + 0.5);
    ctx.restore();
  }

  private redraw(animStrokeIdx?: number, animProgress?: number) {
    if (!this.ctx || !this.currentAnalysis) return;
    const ctx = this.ctx;
    const isDark = document.documentElement.classList.contains('dark');
    const inkColor = isDark ? '#f8fafc' : '#0f172a';
    const radicalInkColor = isDark ? '#7dd3fc' : '#0284c7';
    const radSet = new Set(this.strokeData?.radStrokes || []);

    this.drawTianzigeGrid(ctx, LOGICAL_SIZE);

    // 1. Background character guide silhouette (true calligraphic strokes or font fallback)
    if (this.showGuide) {
      if (this.path2dCache.length > 0) {
        for (let i = 0; i < this.path2dCache.length; i++) {
          const isRad = this.highlightRadical && radSet.has(i);
          const fill = isRad
            ? isDark
              ? 'rgba(56, 189, 248, 0.36)'
              : 'rgba(2, 132, 199, 0.28)'
            : isDark
            ? 'rgba(148, 163, 184, 0.22)'
            : 'rgba(100, 116, 139, 0.2)';
          this.drawVectorStrokeFill(ctx, i, fill);
        }
      } else {
        ctx.save();
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
        ctx.font = '500 154px "Noto Sans SC", "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(this.currentAnalysis.char, LOGICAL_SIZE / 2, LOGICAL_SIZE / 2 + 6);
        ctx.restore();
      }
    }

    // 2. Animated stroke-order playback layer
    if (animStrokeIdx !== undefined && this.canvasMedians.length > 0) {
      for (let idx = 0; idx <= Math.min(animStrokeIdx, this.canvasMedians.length - 1); idx++) {
        const isCurrent = idx === animStrokeIdx;
        const isRad = this.highlightRadical && radSet.has(idx);
        if (!isCurrent) {
          if (this.path2dCache[idx]) {
            this.drawVectorStrokeFill(
              ctx,
              idx,
              isRad ? 'rgba(56, 189, 248, 0.72)' : 'rgba(148, 163, 184, 0.62)'
            );
          } else {
            ctx.save();
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
            ctx.lineWidth = 5;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            this.drawPartialPolyline(ctx, this.canvasMedians[idx], 1);
            ctx.restore();
          }
        } else {
          this.drawAnimatedVectorStroke(ctx, idx, animProgress ?? 1, '#38bdf8');
          this.drawStartDotAndDirection(ctx, this.canvasMedians[idx], idx + 1);
        }
      }
      return;
    }

    // 3. Quiz mode completed strokes (snapped to calligraphic vector ink!)
    if (this.isGuidedQuizActive()) {
      for (let i = 0; i < this.completedQuizStrokes; i++) {
        const isRad = this.highlightRadical && radSet.has(i);
        if (this.path2dCache[i]) {
          this.drawVectorStrokeFill(ctx, i, isRad ? radicalInkColor : inkColor);
        } else {
          ctx.save();
          ctx.strokeStyle = isRad ? radicalInkColor : inkColor;
          ctx.lineWidth = 7.5;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          this.drawPartialPolyline(ctx, this.canvasMedians[i], 1);
          ctx.restore();
        }
      }

      // Hint flash overlay (on mistake or Hint button)
      if (this.hintStrokeIdx !== null && this.hintStrokeIdx < this.canvasMedians.length) {
        if (this.path2dCache[this.hintStrokeIdx]) {
          this.drawVectorStrokeFill(ctx, this.hintStrokeIdx, 'rgba(251, 191, 36, 0.78)');
        } else {
          ctx.save();
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.85)';
          ctx.lineWidth = 7;
          ctx.lineCap = 'round';
          ctx.lineJoin = 'round';
          this.drawPartialPolyline(ctx, this.canvasMedians[this.hintStrokeIdx], 1);
          ctx.restore();
        }
      }

      // Next expected stroke directional start-dot
      if (this.completedQuizStrokes < this.canvasMedians.length) {
        this.drawStartDotAndDirection(
          ctx,
          this.canvasMedians[this.completedQuizStrokes],
          this.completedQuizStrokes + 1
        );
      }
    }

    // 4. Live ink stroke(s) being drawn right now (or Free Trace strokes)
    const strokesToDraw = this.isGuidedQuizActive()
      ? this.activeStroke
        ? [this.activeStroke]
        : []
      : this.userStrokes;

    ctx.save();
    ctx.strokeStyle = this.isGuidedQuizActive() ? '#38bdf8' : inkColor;
    ctx.lineWidth = 7.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const stroke of strokesToDraw) {
      if (stroke.length === 0) continue;
      ctx.beginPath();
      ctx.moveTo(stroke[0].x, stroke[0].y);
      if (stroke.length === 1) {
        ctx.lineTo(stroke[0].x + 0.5, stroke[0].y + 0.5);
      } else {
        for (let i = 1; i < stroke.length; i++) {
          const prev = stroke[i - 1];
          const curr = stroke[i];
          const midX = (prev.x + curr.x) / 2;
          const midY = (prev.y + curr.y) / 2;
          ctx.quadraticCurveTo(prev.x, prev.y, midX, midY);
        }
        const last = stroke[stroke.length - 1];
        ctx.lineTo(last.x, last.y);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawPartialPolyline(
    ctx: CanvasRenderingContext2D,
    pts: Point[],
    progress: number
  ) {
    if (pts.length < 2) return;
    const segLens: number[] = [];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
      segLens.push(len);
      totalLen += len;
    }

    let remaining = totalLen * progress;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      const seg = segLens[i - 1];
      if (remaining >= seg) {
        ctx.lineTo(pts[i].x, pts[i].y);
        remaining -= seg;
      } else {
        const t = seg > 0 ? remaining / seg : 0;
        const x = pts[i - 1].x + (pts[i].x - pts[i - 1].x) * t;
        const y = pts[i - 1].y + (pts[i].y - pts[i - 1].y) * t;
        ctx.lineTo(x, y);
        break;
      }
    }
    ctx.stroke();
  }
}
