import {
  AfterViewInit,
  Component,
  DestroyRef,
  ElementRef,
  OnInit,
  ViewEncapsulation,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CanvasDrawing, CanvasStroke } from './canvas.models';
import { CanvasStateService } from './canvas-state.service';
import { CanvasTopbarComponent } from './components/canvas-topbar.component';
import { CanvasLeaderboardComponent } from './components/canvas-leaderboard.component';
import { CanvasDockComponent } from './components/canvas-dock.component';
import { CanvasAuthModalComponent } from './components/canvas-auth-modal.component';
import { CanvasPublishModalComponent } from './components/canvas-publish-modal.component';
import { TranslatePipe } from '../i18n/translate.pipe';

interface PointerPoint {
  x: number;
  y: number;
}

/**
 * Root Canvas Studio component (`<ds-canvas-studio>`).
 *
 * Architecture highlights:
 *  - Hosts two stacked HiDPI `<canvas>` layers (`#gridCanvas` + `#paintCanvas`)
 *    driven directly via `requestAnimationFrame` for 60–120fps drawing without
 *    triggering Angular template diffing on every pointer move.
 *  - Implements a unified `PointerEvent` gesture state machine:
 *      * 1 pointer  -> draw / own-only erase (active session) or pan (explore/pan mode)
 *      * 2 pointers -> simultaneous pinch-to-zoom + two-finger pan at all times
 *  - Supports `?preview=1` Autonomous Gallery Tour mode for embedding inside the
 *    main portfolio iframe without UI chrome.
 */
@Component({
  selector: 'app-canvas-studio',
  standalone: true,
  imports: [
    CanvasTopbarComponent,
    CanvasLeaderboardComponent,
    CanvasDockComponent,
    CanvasAuthModalComponent,
    CanvasPublishModalComponent,
    TranslatePipe,
  ],
  providers: [CanvasStateService],
  templateUrl: './canvas-studio.component.html',
  styleUrl: './canvas-studio.component.css',
  encapsulation: ViewEncapsulation.None,
})
export class CanvasStudioComponent implements OnInit, AfterViewInit {
  readonly state = inject(CanvasStateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('paintCanvas');
  readonly gridCanvasRef = viewChild<ElementRef<HTMLCanvasElement>>('gridCanvas');
  readonly previewTourDrawing = signal<CanvasDrawing | null>(null);

  readonly spotlightIndex = computed(() => {
    const list = this.state.activeSpotlightUserDrawings();
    const id = this.state.spotlightDrawingId();
    const idx = list.findIndex((d) => d.id === id);
    return idx >= 0 ? idx + 1 : 1;
  });

  readonly canvasCursor = computed(() => {
    if (this.state.previewMode()) return 'default';
    if (this.isPanning) return 'grabbing';
    const mode = this.state.toolMode();
    if (mode === 'draw') return 'crosshair';
    if (mode === 'eraser') return 'cell';
    return 'grab';
  });

  // ---- World-space camera state ----
  private cameraX = -320;
  private cameraY = -200;
  private zoomLevel = 1;
  private dpr = 1;
  private viewWidth = 1024;
  private viewHeight = 768;

  // ---- Multi-touch / PointerEvent gesture tracking ----
  private readonly activePointers = new Map<number, PointerPoint>();
  private isPanning = false;
  private isStrokeActive = false;
  private strokeStartedAt = 0;
  private currentBatch: CanvasStroke[] = [];
  private lastWorldX = 0;
  private lastWorldY = 0;
  private prevPinchDist = 0;
  private prevPinchMidX = 0;
  private prevPinchMidY = 0;

  // ---- Camera fly-to animation, target reticle & preview tour ----
  private animFrameId: number | null = null;
  private pulseBox: { minX: number; minY: number; maxX: number; maxY: number; start: number } | null = null;
  private tourIndex = 0;
  private hasInitialFramed = false;

  constructor() {
    this.state.registerRenderCallback(() => this.draw());

    // Fly camera whenever a leaderboard artist/drawing or "Fit Field" sets `cameraTarget`
    effect(() => {
      const target = this.state.cameraTarget();
      if (target) {
        const { minX, minY, maxX, maxY, pulse } = target;
        this.flyToBox(minX, minY, maxX, maxY, pulse);
        queueMicrotask(() => this.state.cameraTarget.set(null));
      }
    });

    // Redraw immediately when spotlight filter or solo mode toggles
    effect(() => {
      this.state.spotlightUserId();
      this.state.spotlightDrawingId();
      this.state.spotlightSoloMode();
      queueMicrotask(() => this.draw());
    });

    // Frame the newest completed artwork once initial bootstrap data arrives
    effect(() => {
      const [first] = this.state.drawings();
      if (!this.hasInitialFramed && !this.state.loading()) {
        this.hasInitialFramed = true;
        if (first) {
          const { min_x, min_y, max_x, max_y } = first;
          this.snapToBox(min_x, min_y, max_x, max_y);
          if (this.state.previewMode()) {
            this.previewTourDrawing.set(first);
          }
        } else if (this.state.strokes().length > 0) {
          this.state.recenterOverview();
        }
      }
    });
  }

  ngOnInit(): void {
    // Remove static HTML loading indicator placed inside <ds-canvas-studio> in canvas.php
    document.getElementById('ds-canvas-fallback')?.remove();
  }

  ngAfterViewInit(): void {
    const isPreview =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('preview') === '1';

    this.resizeCanvas();
    const onResize = () => this.resizeCanvas();
    window.addEventListener('resize', onResize, { passive: true });

    // Desktop keyboard shortcuts (ignored when typing inside modal inputs)
    const onKeyDown = (e: KeyboardEvent) => {
      if (this.state.previewMode() || this.state.authModalOpen() || this.state.publishModalOpen()) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const key = e.key.toLowerCase();
      if (key === 'l') {
        this.state.leaderboardOpen.update((v) => !v);
      } else if (key === 'escape' && this.state.spotlightUserId()) {
        this.state.exitSpotlight();
      } else if (this.state.isDrawingSessionActive()) {
        if (key === 'b') this.state.toolMode.set('draw');
        else if (key === 'e') this.state.toolMode.set('eraser');
        else if (key === 'h' || key === ' ') this.state.toolMode.set('pan');
        else if ((e.metaKey || e.ctrlKey) && key === 'z') {
          e.preventDefault();
          void this.state.undoLastBatch();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);

    void this.state.init(isPreview);

    // Autonomous Gallery Tour: cycles smoothly through completed artworks every 5.2s in ?preview=1
    let tourTimer: number | null = null;
    if (isPreview) {
      tourTimer = window.setInterval(() => {
        const list = this.state.drawings();
        if (list.length === 0) return;
        this.tourIndex = (this.tourIndex + 1) % list.length;
        const next = list[this.tourIndex];
        this.previewTourDrawing.set(next);
        this.flyToBox(next.min_x, next.min_y, next.max_x, next.max_y, false);
      }, 5200);
    }

    this.destroyRef.onDestroy(() => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('keydown', onKeyDown);
      if (tourTimer !== null) window.clearInterval(tourTimer);
      if (this.animFrameId !== null) window.cancelAnimationFrame(this.animFrameId);
    });
  }

  /** Computes distance and midpoint between two active touch/pointer coordinates. */
  private measurePinch(
    { x: x1, y: y1 }: PointerPoint,
    { x: x2, y: y2 }: PointerPoint,
  ): { dist: number; midX: number; midY: number } {
    return {
      dist: Math.hypot(x2 - x1, y2 - y1),
      midX: (x1 + x2) * 0.5,
      midY: (y1 + y2) * 0.5,
    };
  }

  /** Scales both canvas backing buffers by `devicePixelRatio` (capped at 2.5x for performance). */
  private resizeCanvas(): void {
    const canvas = this.canvasRef()?.nativeElement;
    const grid = this.gridCanvasRef()?.nativeElement;
    if (!canvas) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.viewWidth = window.innerWidth;
    this.viewHeight = window.innerHeight;
    canvas.width = Math.floor(this.viewWidth * this.dpr);
    canvas.height = Math.floor(this.viewHeight * this.dpr);
    if (grid) {
      grid.width = canvas.width;
      grid.height = canvas.height;
    }
    this.draw();
  }

  onPointerDown(e: PointerEvent): void {
    if (this.state.previewMode()) return;
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;

    canvas.setPointerCapture(e.pointerId);
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Interrupt automated camera fly-to if the user grabs the canvas
    if (this.animFrameId !== null) {
      window.cancelAnimationFrame(this.animFrameId);
      this.animFrameId = null;
    }

    // 2+ active pointers -> enter simultaneous pinch-zoom + two-finger pan
    if (this.activePointers.size >= 2) {
      // Cancel accidental micro-dot if the 2nd finger landed within 85ms of the 1st finger
      if (this.isStrokeActive && Date.now() - this.strokeStartedAt < 85 && this.currentBatch.length <= 2) {
        this.isStrokeActive = false;
        if (this.currentBatch.length > 0) {
          this.state.pushUndoBatch(this.currentBatch);
          void this.state.undoLastBatch();
          this.currentBatch = [];
        }
      }
      this.isStrokeActive = false;
      this.isPanning = true;
      const [p1, p2] = Array.from(this.activePointers.values());
      const { dist, midX, midY } = this.measurePinch(p1, p2);
      this.prevPinchDist = dist;
      this.prevPinchMidX = midX;
      this.prevPinchMidY = midY;
      return;
    }

    // Single-pointer interaction
    const mode = this.state.toolMode();
    if (mode === 'pan' || !this.state.isDrawingSessionActive()) {
      this.isPanning = true;
      this.prevPinchMidX = e.clientX;
      this.prevPinchMidY = e.clientY;
      return;
    }

    const worldX = e.clientX / this.zoomLevel + this.cameraX;
    const worldY = e.clientY / this.zoomLevel + this.cameraY;
    this.lastWorldX = worldX;
    this.lastWorldY = worldY;
    this.isStrokeActive = true;
    this.strokeStartedAt = Date.now();
    this.currentBatch = [];

    if (mode === 'draw') {
      this.state.recordLocalSegment(worldX, worldY, worldX + 0.01, worldY + 0.01, this.currentBatch);
      this.draw();
    } else if (mode === 'eraser') {
      void this.state.eraseAlongSegment(worldX, worldY, worldX, worldY);
    }
  }

  onPointerMove(e: PointerEvent): void {
    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

    // Simultaneous 2-finger pinch + pan anchored under the pinch midpoint
    if (this.activePointers.size >= 2) {
      const [p1, p2] = Array.from(this.activePointers.values());
      const { dist, midX, midY } = this.measurePinch(p1, p2);

      const prevZoom = this.zoomLevel;
      if (this.prevPinchDist > 8 && dist > 8) {
        const scaleFactor = dist / this.prevPinchDist;
        this.zoomLevel = Math.min(6, Math.max(0.12, prevZoom * scaleFactor));
      }

      const worldBeforeX = this.prevPinchMidX / prevZoom + this.cameraX;
      const worldBeforeY = this.prevPinchMidY / prevZoom + this.cameraY;
      this.cameraX = worldBeforeX - midX / this.zoomLevel;
      this.cameraY = worldBeforeY - midY / this.zoomLevel;

      this.prevPinchDist = dist;
      this.prevPinchMidX = midX;
      this.prevPinchMidY = midY;
      this.state.zoom.set(this.zoomLevel);
      this.draw();
      return;
    }

    if (this.isPanning) {
      const dx = e.clientX - this.prevPinchMidX;
      const dy = e.clientY - this.prevPinchMidY;
      this.cameraX -= dx / this.zoomLevel;
      this.cameraY -= dy / this.zoomLevel;
      this.prevPinchMidX = e.clientX;
      this.prevPinchMidY = e.clientY;
      this.draw();
      return;
    }

    if (!this.isStrokeActive) return;
    const worldX = e.clientX / this.zoomLevel + this.cameraX;
    const worldY = e.clientY / this.zoomLevel + this.cameraY;

    if (this.state.toolMode() === 'draw') {
      // Skip tiny sub-pixel jitter to keep stroke arrays lean
      const dist = Math.hypot(worldX - this.lastWorldX, worldY - this.lastWorldY);
      if (dist < 1.2) return;
      this.state.recordLocalSegment(this.lastWorldX, this.lastWorldY, worldX, worldY, this.currentBatch);
      this.lastWorldX = worldX;
      this.lastWorldY = worldY;
      this.draw();
    } else if (this.state.toolMode() === 'eraser') {
      void this.state.eraseAlongSegment(this.lastWorldX, this.lastWorldY, worldX, worldY);
      this.lastWorldX = worldX;
      this.lastWorldY = worldY;
    }
  }

  onPointerUp(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);

    // Transition smoothly back to 1-finger pan if one finger lifts during a pinch
    if (this.activePointers.size === 1 && this.isPanning) {
      const remaining = Array.from(this.activePointers.values())[0];
      this.prevPinchMidX = remaining.x;
      this.prevPinchMidY = remaining.y;
      return;
    }

    if (this.activePointers.size === 0) {
      if (this.isStrokeActive && this.currentBatch.length > 0) {
        this.state.pushUndoBatch(this.currentBatch);
        this.currentBatch = [];
        void this.state.flushPendingStrokes();
      }
      this.isStrokeActive = false;
      this.isPanning = false;
    }
  }

  onWheel(e: WheelEvent): void {
    if (this.state.previewMode()) return;
    e.preventDefault();

    const prevZoom = this.zoomLevel;
    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    this.zoomLevel = Math.min(6, Math.max(0.12, prevZoom * factor));

    // Anchor zoom under the mouse cursor
    const worldX = e.clientX / prevZoom + this.cameraX;
    const worldY = e.clientY / prevZoom + this.cameraY;
    this.cameraX = worldX - e.clientX / this.zoomLevel;
    this.cameraY = worldY - e.clientY / this.zoomLevel;
    this.state.zoom.set(this.zoomLevel);
    this.draw();
  }

  /**
   * Computes camera origin & zoom to frame a drawing's bounding box cleanly inside
   * the unobscured viewport (accounting for the open right drawer on desktop or
   * the open bottom sheet on mobile).
   */
  private computeFramedCamera(minX: number, minY: number, maxX: number, maxY: number): {
    camX: number;
    camY: number;
    zoom: number;
  } {
    const boxW = Math.max(120, maxX - minX);
    const boxH = Math.max(120, maxY - minY);
    const centerX = (minX + maxX) * 0.5;
    const centerY = (minY + maxY) * 0.5;

    let availW = this.viewWidth;
    let availH = this.viewHeight;
    let offsetCenterX = this.viewWidth * 0.5;
    let offsetCenterY = this.viewHeight * 0.5;

    if (!this.state.previewMode() && this.state.leaderboardOpen()) {
      if (this.viewWidth >= 768) {
        availW = Math.max(300, this.viewWidth - 340);
        offsetCenterX = availW * 0.5;
      } else {
        availH = Math.max(220, this.viewHeight * 0.52);
        offsetCenterY = availH * 0.52;
      }
    }

    const padding = this.state.previewMode() ? 0.76 : 0.65;
    const targetZoom = Math.min(
      3.0,
      Math.max(0.25, Math.min((availW * padding) / boxW, (availH * padding) / boxH)),
    );

    return {
      camX: centerX - offsetCenterX / targetZoom,
      camY: centerY - offsetCenterY / targetZoom,
      zoom: targetZoom,
    };
  }

  private snapToBox(minX: number, minY: number, maxX: number, maxY: number): void {
    const framed = this.computeFramedCamera(minX, minY, maxX, maxY);
    this.cameraX = framed.camX;
    this.cameraY = framed.camY;
    this.zoomLevel = framed.zoom;
    this.state.zoom.set(this.zoomLevel);
    this.draw();
  }

  private flyToBox(minX: number, minY: number, maxX: number, maxY: number, pulse: boolean): void {
    const target = this.computeFramedCamera(minX, minY, maxX, maxY);
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (pulse) {
      this.pulseBox = { minX, minY, maxX, maxY, start: performance.now() };
    }

    if (reduced) {
      this.cameraX = target.camX;
      this.cameraY = target.camY;
      this.zoomLevel = target.zoom;
      this.state.zoom.set(this.zoomLevel);
      this.draw();
      return;
    }

    if (this.animFrameId !== null) {
      window.cancelAnimationFrame(this.animFrameId);
    }

    const startX = this.cameraX;
    const startY = this.cameraY;
    const startZoom = this.zoomLevel;
    const startAt = performance.now();
    const duration = 680;

    const step = (now: number) => {
      const t = Math.min(1, (now - startAt) / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      this.cameraX = startX + (target.camX - startX) * ease;
      this.cameraY = startY + (target.camY - startY) * ease;
      this.zoomLevel = startZoom + (target.zoom - startZoom) * ease;
      this.state.zoom.set(this.zoomLevel);
      this.draw();

      const pulseActive = this.pulseBox && now - this.pulseBox.start < 1800;
      if (t < 1 || pulseActive) {
        this.animFrameId = window.requestAnimationFrame(step);
      } else {
        this.pulseBox = null;
        this.animFrameId = null;
        this.draw();
      }
    };

    this.animFrameId = window.requestAnimationFrame(step);
  }

  /** Renders the background grid layer and all viewport-visible paint strokes. */
  private draw(): void {
    const canvas = this.canvasRef()?.nativeElement;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    this.drawBackgroundGrid();

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);

    ctx.scale(this.zoomLevel, this.zoomLevel);
    ctx.translate(-this.cameraX, -this.cameraY);

    const spotDrawingId = this.state.spotlightDrawingId();
    const spotUserId = this.state.spotlightUserId();
    const soloMode = this.state.spotlightSoloMode();
    const hasSpotlight = spotDrawingId !== null || spotUserId !== null;

    const viewMinX = this.cameraX - 60;
    const viewMinY = this.cameraY - 60;
    const viewMaxX = this.cameraX + this.viewWidth / this.zoomLevel + 60;
    const viewMaxY = this.cameraY + this.viewHeight / this.zoomLevel + 60;

    const list = this.state.strokes();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const s of list) {
      // Viewport culling skips off-screen strokes for smooth panning across 116k+ segments
      if (
        Math.max(s.start_x, s.end_x) < viewMinX ||
        Math.min(s.start_x, s.end_x) > viewMaxX ||
        Math.max(s.start_y, s.end_y) < viewMinY ||
        Math.min(s.start_y, s.end_y) > viewMaxY
      ) {
        continue;
      }

      const matchesSpotlight =
        !hasSpotlight ||
        (spotDrawingId !== null ? s.drawing_id === spotDrawingId : s.user_id === spotUserId);

      if (hasSpotlight && !matchesSpotlight && soloMode) {
        continue;
      }

      ctx.globalAlpha = matchesSpotlight ? 1 : 0.12;
      if (s.color === 'ERASER') {
        // Legacy v1 strokes are drawn in ascending ID order onto #paintCanvas alone
        ctx.globalCompositeOperation = 'destination-out';
        ctx.strokeStyle = 'rgba(0,0,0,1)';
      } else {
        ctx.globalCompositeOperation = 'source-over';
        ctx.strokeStyle = s.color;
      }
      ctx.lineWidth = s.size;
      ctx.beginPath();
      ctx.moveTo(s.start_x, s.start_y);
      ctx.lineTo(s.end_x, s.end_y);
      ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';

    // Animated dashed target reticle when locating a drawing from the leaderboard
    if (this.pulseBox) {
      const elapsed = performance.now() - this.pulseBox.start;
      if (elapsed < 1800) {
        const progress = elapsed / 1800;
        const alpha = Math.max(0, 1 - progress);
        const pad = 18 + Math.sin(progress * Math.PI * 3) * 6;
        ctx.save();
        ctx.globalAlpha = alpha * 0.75;
        ctx.strokeStyle = '#8b5cf6';
        ctx.lineWidth = 2.5 / this.zoomLevel;
        ctx.setLineDash([8 / this.zoomLevel, 6 / this.zoomLevel]);
        ctx.strokeRect(
          this.pulseBox.minX - pad,
          this.pulseBox.minY - pad,
          Math.max(40, this.pulseBox.maxX - this.pulseBox.minX) + pad * 2,
          Math.max(40, this.pulseBox.maxY - this.pulseBox.minY) + pad * 2,
        );
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawBackgroundGrid(): void {
    const grid = this.gridCanvasRef()?.nativeElement;
    if (!grid) return;
    const ctx = grid.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.viewWidth, this.viewHeight);
    ctx.scale(this.zoomLevel, this.zoomLevel);
    ctx.translate(-this.cameraX, -this.cameraY);

    const step = 80;
    const minX = Math.floor(this.cameraX / step) * step;
    const minY = Math.floor(this.cameraY / step) * step;
    const maxX = this.cameraX + this.viewWidth / this.zoomLevel + step;
    const maxY = this.cameraY + this.viewHeight / this.zoomLevel + step;

    ctx.strokeStyle = 'rgba(148, 163, 184, 0.12)';
    ctx.lineWidth = 1 / this.zoomLevel;
    ctx.beginPath();
    for (let x = minX; x <= maxX; x += step) {
      ctx.moveTo(x, minY);
      ctx.lineTo(x, maxY);
    }
    for (let y = minY; y <= maxY; y += step) {
      ctx.moveTo(minX, y);
      ctx.lineTo(maxX, y);
    }
    ctx.stroke();
    ctx.restore();
  }
}
