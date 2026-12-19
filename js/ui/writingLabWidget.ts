/**
 * PURPOSE: Interactive Tianzige (田字格) Character Writing & Stroke-Order Lab Widget (Phase 12).
 * WHY THIS EXISTS: Lets phone, tablet, and desktop learners inspect character radicals,
 *                  watch animated stroke order, and practice tracing Hanzi with finger/stylus.
 */

import { analyzeCharacter, CharacterAnalysis } from '../engine/characterBreakdown.ts';

interface Point {
  x: number;
  y: number;
}

export class WritingLabWidget {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private currentAnalysis: CharacterAnalysis | null = null;
  private userStrokes: Point[][] = [];
  private activeStroke: Point[] | null = null;
  private showGuide = true;
  private animRaf: number | null = null;
  private onStrokeCountChange: ((count: number) => void) | null = null;

  mount(
    canvas: HTMLCanvasElement,
    char: string,
    onStrokeCountChange?: (count: number) => void
  ) {
    this.stopAnimation();
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.currentAnalysis = analyzeCharacter(char);
    this.userStrokes = [];
    this.activeStroke = null;
    this.onStrokeCountChange = onStrokeCountChange || null;

    this.setupHiDpi();
    this.bindPointerEvents(canvas);
    this.redraw();
  }

  private setupHiDpi() {
    if (!this.canvas || !this.ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const logicalSize = 216;
    this.canvas.width = logicalSize * dpr;
    this.canvas.height = logicalSize * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  private bindPointerEvents(canvas: HTMLCanvasElement) {
    const getPos = (e: PointerEvent): Point => {
      const rect = canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) / rect.width) * 216,
        y: ((e.clientY - rect.top) / rect.height) * 216
      };
    };

    canvas.onpointerdown = (e: PointerEvent) => {
      e.preventDefault();
      this.stopAnimation();
      try {
        canvas.setPointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      const pt = getPos(e);
      this.activeStroke = [pt];
      this.userStrokes.push(this.activeStroke);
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
      this.activeStroke = null;
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
      this.onStrokeCountChange?.(this.userStrokes.length);
      this.redraw();
    };

    canvas.onpointerup = finishStroke;
    canvas.onpointercancel = finishStroke;
  }

  toggleGuide(): boolean {
    this.showGuide = !this.showGuide;
    this.redraw();
    return this.showGuide;
  }

  isGuideVisible(): boolean {
    return this.showGuide;
  }

  undo() {
    this.stopAnimation();
    this.userStrokes.pop();
    this.onStrokeCountChange?.(this.userStrokes.length);
    this.redraw();
  }

  clear() {
    this.stopAnimation();
    this.userStrokes = [];
    this.onStrokeCountChange?.(0);
    this.redraw();
  }

  stopAnimation() {
    if (this.animRaf !== null) {
      cancelAnimationFrame(this.animRaf);
      this.animRaf = null;
    }
  }

  playStrokeAnimation() {
    if (!this.currentAnalysis || this.currentAnalysis.strokePaths.length === 0) return;
    this.stopAnimation();

    const paths = this.currentAnalysis.strokePaths;
    const msPerStroke = 420;
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const strokeIdx = Math.floor(elapsed / msPerStroke);
      const localProgress = Math.min(1, (elapsed % msPerStroke) / msPerStroke);

      this.redraw(strokeIdx, localProgress);

      if (strokeIdx < paths.length) {
        this.animRaf = requestAnimationFrame(step);
      } else {
        this.animRaf = null;
        setTimeout(() => this.redraw(), 500);
      }
    };

    this.animRaf = requestAnimationFrame(step);
  }

  private drawTianzigeGrid(ctx: CanvasRenderingContext2D, size: number) {
    ctx.clearRect(0, 0, size, size);

    // Subtle traditional Tianzige (田字格) calligraphy guide lines
    ctx.save();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);

    // Crosshairs
    ctx.beginPath();
    ctx.moveTo(size / 2, 6);
    ctx.lineTo(size / 2, size - 6);
    ctx.moveTo(6, size / 2);
    ctx.lineTo(size - 6, size / 2);
    ctx.stroke();

    // Diagonals
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.beginPath();
    ctx.moveTo(6, 6);
    ctx.lineTo(size - 6, size - 6);
    ctx.moveTo(size - 6, 6);
    ctx.lineTo(6, size - 6);
    ctx.stroke();
    ctx.restore();
  }

  private redraw(animStrokeIdx?: number, animProgress?: number) {
    if (!this.ctx || !this.currentAnalysis) return;
    const ctx = this.ctx;
    const size = 216;

    this.drawTianzigeGrid(ctx, size);

    // Faint character guide silhouette
    if (this.showGuide) {
      ctx.save();
      ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
      ctx.font = '500 154px "Noto Sans SC", "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(this.currentAnalysis.char, size / 2, size / 2 + 6);
      ctx.restore();
    }

    // Animated stroke-order preview overlay (if running)
    if (animStrokeIdx !== undefined && this.currentAnalysis.strokePaths.length > 0) {
      const paths = this.currentAnalysis.strokePaths;
      const scale = size / 100;

      paths.forEach((pts, idx) => {
        if (idx > animStrokeIdx) return;
        const isCurrent = idx === animStrokeIdx;
        const prog = isCurrent ? (animProgress ?? 1) : 1;

        ctx.save();
        ctx.strokeStyle = isCurrent ? '#38bdf8' : 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = isCurrent ? 7 : 5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';

        this.drawPartialPolyline(ctx, pts, scale, prog);
        ctx.restore();

        if (isCurrent && pts.length > 0) {
          // Stroke number dot at start of active stroke
          const [sx, sy] = pts[0];
          ctx.save();
          ctx.fillStyle = '#38bdf8';
          ctx.beginPath();
          ctx.arc(sx * scale, sy * scale, 8, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#0b0f17';
          ctx.font = '700 9px monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(String(idx + 1), sx * scale, sy * scale + 0.5);
          ctx.restore();
        }
      });
    }

    // User's drawn ink strokes
    const isDark = document.documentElement.classList.contains('dark');
    ctx.save();
    ctx.strokeStyle = isDark ? '#f8fafc' : '#0f172a';
    ctx.lineWidth = 7.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const stroke of this.userStrokes) {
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
    pts: Array<[number, number]>,
    scale: number,
    progress: number
  ) {
    if (pts.length < 2) return;
    const segLens: number[] = [];
    let totalLen = 0;
    for (let i = 1; i < pts.length; i++) {
      const len = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      segLens.push(len);
      totalLen += len;
    }

    let remaining = totalLen * progress;
    ctx.beginPath();
    ctx.moveTo(pts[0][0] * scale, pts[0][1] * scale);
    for (let i = 1; i < pts.length; i++) {
      const seg = segLens[i - 1];
      if (remaining >= seg) {
        ctx.lineTo(pts[i][0] * scale, pts[i][1] * scale);
        remaining -= seg;
      } else {
        const t = seg > 0 ? remaining / seg : 0;
        const x = pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t;
        const y = pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t;
        ctx.lineTo(x * scale, y * scale);
        break;
      }
    }
    ctx.stroke();
  }
}
