import { DestroyRef, Injectable, computed, inject, signal } from '@angular/core';
import {
  CameraTarget,
  CanvasDrawing,
  CanvasStroke,
  CanvasUser,
  LeaderboardEntry,
  ToolMode,
} from './canvas.models';
import { StrokeSpatialGrid, computeStrokeListBounds } from './spatial-guard';
import { I18nService } from '../i18n/i18n.service';

/**
 * Central Signal-driven state store & API client for The Shared Field Canvas Studio.
 *
 * Responsibilities:
 *  - Hydrates initial state from `canvas_api.php?action=bootstrap` (decoding compact
 *    `strokeTuples` for 116k+ stroke performance) and polls incremental deltas every 3s.
 *  - Coordinates the Spatial Territory Guard (`StrokeSpatialGrid`) for optimistic local
 *    drawing, own-only vector erasing, and session undo batches.
 *  - Manages the active drawing session timer (with a 45-second auto-idle pause so
 *    leaving a tab open does not artificially inflate drawing duration).
 *  - Drives Leaderboard Spotlight mode and smooth camera fly-to targets.
 */
@Injectable()
export class CanvasStateService {
  private readonly destroyRef = inject(DestroyRef);
  readonly i18n = inject(I18nService);

  // ---- Core Application State Signals ----
  readonly previewMode = signal<boolean>(false);
  readonly loading = signal<boolean>(true);
  readonly currentUser = signal<CanvasUser | null>(null);
  readonly strokes = signal<CanvasStroke[]>([]);
  readonly drawings = signal<CanvasDrawing[]>([]);
  readonly leaderboard = signal<LeaderboardEntry[]>([]);
  readonly activeDrawing = signal<CanvasDrawing | null>(null);

  // ---- Studio Tool & Camera UI Signals ----
  readonly toolMode = signal<ToolMode>('pan');
  readonly brushColor = signal<string>('#8b5cf6');
  readonly brushSize = signal<number>(6);
  readonly zoom = signal<number>(1);

  // ---- Drawing Session Timer Signals ----
  readonly timerRunning = signal<boolean>(false);
  readonly elapsedSeconds = signal<number>(0);
  readonly autoPausedIdle = signal<boolean>(false);

  // ---- Leaderboard & Spotlight Signals ----
  readonly leaderboardOpen = signal<boolean>(false);
  readonly mobileSheetSnap = signal<'half' | 'full'>('half');
  readonly expandedUserId = signal<number | null>(null);
  readonly spotlightUserId = signal<number | null>(null);
  readonly spotlightDrawingId = signal<number | null>(null);
  readonly spotlightSoloMode = signal<boolean>(false);
  readonly cameraTarget = signal<CameraTarget | null>(null);

  // ---- Modal & Feedback Signals ----
  readonly authModalOpen = signal<boolean>(false);
  readonly publishModalOpen = signal<boolean>(false);
  readonly protectedNotice = signal<string | null>(null);
  readonly toastMessage = signal<string | null>(null);

  /** Fast 256px spatial hash kept synchronized with `strokes()`. */
  readonly spatialGrid = new StrokeSpatialGrid();

  /** Stack of stroke batches painted during the current active session (for Undo). */
  readonly undoStack = signal<CanvasStroke[][]>([]);

  readonly isDrawingSessionActive = computed(() => {
    return this.currentUser() !== null && this.activeDrawing() !== null;
  });

  /** Lookup map from `user_id` -> display name for "Protected artwork by ..." notices. */
  readonly artistNameMap = computed(() => {
    const map = new Map<number, string>();
    for (const entry of this.leaderboard()) {
      map.set(entry.user_id, entry.username);
    }
    for (const d of this.drawings()) {
      if (d.username) map.set(d.user_id, d.username);
    }
    const me = this.currentUser();
    if (me) map.set(me.id, me.username);
    return map;
  });

  /** Groups completed drawings by artist `user_id` for expandable Leaderboard galleries. */
  readonly drawingsByUser = computed(() => {
    const grouped = new Map<number, CanvasDrawing[]>();
    for (const d of this.drawings()) {
      const list = grouped.get(d.user_id) || [];
      list.push(d);
      grouped.set(d.user_id, list);
    }
    return grouped;
  });

  readonly activeSpotlightDrawing = computed(() => {
    const dId = this.spotlightDrawingId();
    if (!dId) return null;
    return this.drawings().find((d) => d.id === dId) ?? null;
  });

  readonly activeSpotlightUserDrawings = computed(() => {
    const uId = this.spotlightUserId();
    if (!uId) return [];
    return this.drawingsByUser().get(uId) ?? [];
  });

  private lastStrokeId = 0;
  private pendingStrokes: CanvasStroke[] = [];
  private lastStrokeActivityAt = 0;
  private isFlushing = false;
  private renderCallback: (() => void) | null = null;
  private noticeTimer: number | null = null;
  private toastTimer: number | null = null;

  /** Registers the `<canvas>` redraw callback owned by `CanvasStudioComponent`. */
  registerRenderCallback(fn: () => void): void {
    this.renderCallback = fn;
  }

  private requestRedraw(): void {
    this.renderCallback?.();
  }

  /**
   * Starts bootstrap loading and background timers:
   *  - 1s timer tick (auto-pauses after 45s without brush input)
   *  - 3s incremental stroke/leaderboard poll (`after_id`)
   *  - 1.2s batch stroke flusher
   */
  async init(isPreview: boolean): Promise<void> {
    this.previewMode.set(isPreview);
    if (!isPreview && typeof window !== 'undefined' && window.innerWidth >= 1024) {
      this.leaderboardOpen.set(true);
    }

    await this.bootstrap();

    const tickId = window.setInterval(() => {
      if (this.isDrawingSessionActive() && this.timerRunning()) {
        const now = Date.now();
        if (this.lastStrokeActivityAt > 0 && now - this.lastStrokeActivityAt > 45000) {
          this.timerRunning.set(false);
          this.autoPausedIdle.set(true);
          return;
        }
        this.elapsedSeconds.update((s) => s + 1);
      }
    }, 1000);

    const syncId = window.setInterval(() => {
      void this.syncIncremental();
    }, 3000);

    const flushId = window.setInterval(() => {
      void this.flushPendingStrokes();
    }, 1200);

    const clearIntervals = (...ids: number[]): void => {
      for (const id of ids) {
        window.clearInterval(id);
      }
    };

    this.destroyRef.onDestroy(() => {
      clearIntervals(tickId, syncId, flushId);
    });
  }

  /** Fetches full initial canvas state, decoding compact `strokeTuples` when provided. */
  async bootstrap(): Promise<void> {
    try {
      const res = await fetch('canvas_api.php?action=bootstrap', { credentials: 'same-origin' });
      const rawText = await res.text();
      let data: any;
      try {
        data = JSON.parse(rawText);
      } catch {
        const snippet = rawText.replace(/<[^>]*>/g, ' ').trim().slice(0, 140);
        this.showToast(`API ${res.status} error: ${snippet || 'Invalid JSON from canvas_api.php'}`);
        return;
      }
      if (!res.ok) {
        this.showToast(data?.error || `Canvas API error (${res.status})`);
        return;
      }
      const {
        user = null,
        drawings = [],
        leaderboard = [],
        lastStrokeId = 0,
        strokeTuples,
        strokes = [],
        activeDrawing = null,
      } = data;

      this.currentUser.set(user ?? null);
      this.drawings.set(drawings ?? []);
      this.leaderboard.set(leaderboard ?? []);
      this.lastStrokeId = lastStrokeId ?? 0;

      // Support compact 9-element tuples [id, user_id, drawing_id, sx, sy, ex, ey, color, size]
      const loadedStrokes: CanvasStroke[] = Array.isArray(strokeTuples)
        ? strokeTuples.map(
            ([id, user_id, drawing_id, start_x, start_y, end_x, end_y, color, size]: [
              number,
              number,
              number,
              number,
              number,
              number,
              number,
              string,
              number,
            ]) => ({
              id,
              user_id,
              drawing_id,
              start_x,
              start_y,
              end_x,
              end_y,
              color,
              size,
            }),
          )
        : (strokes ?? []);
      this.strokes.set(loadedStrokes);
      this.spatialGrid.rebuild(loadedStrokes);

      if (activeDrawing) {
        this.activeDrawing.set(activeDrawing);
        this.elapsedSeconds.set(activeDrawing.active_seconds ?? 0);
        this.timerRunning.set(false);
        if (!this.previewMode()) {
          this.toolMode.set('draw');
        }
      } else {
        this.activeDrawing.set(null);
        this.toolMode.set('pan');
      }

      this.requestRedraw();
    } catch (err) {
      console.error('Bootstrap failed:', err);
      this.showToast(this.i18n.t('state.connectFailed'));
    } finally {
      this.loading.set(false);
    }
  }

  /** Polls only newly added or deleted strokes since `lastStrokeId` plus fresh leaderboard totals. */
  async syncIncremental(): Promise<void> {
    if (this.isFlushing) return;
    try {
      const res = await fetch(`canvas_api.php?action=sync&after_id=${this.lastStrokeId}`, {
        credentials: 'same-origin',
      });
      if (!res.ok) return;
      const {
        deletedIds = [],
        newStrokes: incoming = [],
        lastStrokeId,
        drawings,
        leaderboard,
      } = await res.json();

      const deletedSet = new Set<number>(deletedIds ?? []);
      const safeIncoming: CanvasStroke[] = incoming ?? [];

      let changed = false;
      let current = this.strokes();

      if (deletedSet.size > 0) {
        const filtered = current.filter((s) => s.id <= 0 || !deletedSet.has(s.id));
        if (filtered.length !== current.length) {
          current = filtered;
          changed = true;
        }
      }

      if (safeIncoming.length > 0) {
        const existingIds = new Set(current.map((s) => s.id).filter((id) => id > 0));
        const fresh = safeIncoming.filter((s) => !existingIds.has(s.id));
        if (fresh.length > 0) {
          current = [...current, ...fresh];
          changed = true;
        }
      }

      if (typeof lastStrokeId === 'number' && lastStrokeId > this.lastStrokeId) {
        this.lastStrokeId = lastStrokeId;
      }

      if (changed) {
        this.strokes.set(current);
        this.spatialGrid.rebuild(current);
        this.requestRedraw();
      }

      if (Array.isArray(drawings)) {
        this.drawings.set(drawings);
      }
      if (Array.isArray(leaderboard)) {
        this.leaderboard.set(leaderboard);
      }
    } catch {
      // Transient polling errors are ignored silently until the next 3s tick
    }
  }

  /** Requests a 6-digit OTP verification email bound 1:1 to `email` + `username`. */
  async requestVerificationCode(payload: {
    username: string;
    email: string;
  }): Promise<{
    isNewAccount: boolean;
    username: string;
    devPreviewCode?: string;
  }> {
    const res = await fetch('canvas_api.php?action=request_code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const rawText = await res.text();
    let data: any = {};
    try {
      data = JSON.parse(rawText);
    } catch {
      const snippet = rawText.replace(/<[^>]*>/g, ' ').trim().slice(0, 140);
      throw new Error(`Server ${res.status}: ${snippet || 'Invalid response from canvas_api.php'}`);
    }
    if (!res.ok) {
      throw new Error(data.error || 'Could not send verification code.');
    }
    return data;
  }

  /** Submits the 6-digit OTP code, establishing a PHP session and 90-day remember cookie. */
  async verifyCode(email: string, code: string): Promise<void> {
    const res = await fetch('canvas_api.php?action=verify_code', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code }),
    });
    const data = await res.json();
    if (!res.ok) {
      throw new Error(data.error || 'Verification failed.');
    }
    this.currentUser.set(data.user);
    if (data.activeDrawing) {
      this.activeDrawing.set(data.activeDrawing);
      this.elapsedSeconds.set(data.activeDrawing.active_seconds ?? 0);
      this.toolMode.set('draw');
    }
    this.authModalOpen.set(false);
    this.showToast(this.i18n.t('state.signedInAs', { username: data.user.username }));
  }

  async logout(): Promise<void> {
    await fetch('canvas_api.php?action=logout', { method: 'POST', credentials: 'same-origin' });
    this.currentUser.set(null);
    this.activeDrawing.set(null);
    this.timerRunning.set(false);
    this.toolMode.set('pan');
    this.showToast(this.i18n.t('state.signedOut'));
  }

  /** Opens a new `in_progress` drawing (or resumes an existing draft) and starts the timer. */
  async startDrawingSession(): Promise<void> {
    if (!this.currentUser()) {
      this.authModalOpen.set(true);
      return;
    }
    const res = await fetch('canvas_api.php?action=start_drawing', {
      method: 'POST',
      credentials: 'same-origin',
    });
    const data = await res.json();
    if (!res.ok) {
      this.showToast(data.error || this.i18n.t('state.startFailed'));
      return;
    }
    this.activeDrawing.set(data.drawing);
    this.elapsedSeconds.set(data.drawing.active_seconds ?? 0);
    this.lastStrokeActivityAt = Date.now();
    this.timerRunning.set(true);
    this.autoPausedIdle.set(false);
    this.undoStack.set([]);
    this.toolMode.set('draw');
    this.exitSpotlight();
    this.showToast(this.i18n.t('state.timerStarted'));
  }

  toggleTimerPause(): void {
    if (!this.isDrawingSessionActive()) return;
    if (this.timerRunning()) {
      this.timerRunning.set(false);
    } else {
      this.lastStrokeActivityAt = Date.now();
      this.autoPausedIdle.set(false);
      this.timerRunning.set(true);
    }
  }

  /**
   * Optimistically adds a local stroke segment after verifying via `StrokeSpatialGrid`
   * that it does not come within 4px of another painter's artwork.
   */
  recordLocalSegment(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    batchCollector: CanvasStroke[],
  ): boolean {
    const user = this.currentUser();
    const draft = this.activeDrawing();
    if (!user || !draft) return false;

    const blockingOwnerId = this.spatialGrid.findBlockingOwner(
      ax,
      ay,
      bx,
      by,
      this.brushSize(),
      user.id,
    );
    if (blockingOwnerId !== null) {
      const ownerName = this.artistNameMap().get(blockingOwnerId) || this.i18n.t('state.anotherPainter');
      this.showProtectedNotice(this.i18n.t('state.protectedArtwork', { owner: ownerName }));
      return false;
    }

    this.lastStrokeActivityAt = Date.now();
    if (!this.timerRunning()) {
      this.timerRunning.set(true);
      this.autoPausedIdle.set(false);
    }

    // Negative random IDs distinguish unsaved optimistic segments from MySQL primary keys
    const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const stroke: CanvasStroke = {
      id: -Math.floor(Math.random() * 1000000000) - 1,
      tempId,
      user_id: user.id,
      drawing_id: draft.id,
      start_x: ax,
      start_y: ay,
      end_x: bx,
      end_y: by,
      color: this.brushColor(),
      size: this.brushSize(),
    };

    this.strokes.update((list) => [...list, stroke]);
    this.spatialGrid.insert(stroke);
    this.pendingStrokes.push(stroke);
    batchCollector.push(stroke);

    this.activeDrawing.update((d) =>
      d
        ? {
            ...d,
            stroke_count: d.stroke_count + 1,
          }
        : null,
    );
    return true;
  }

  pushUndoBatch(batch: CanvasStroke[]): void {
    if (batch.length === 0) return;
    this.undoStack.update((stack) => [...stack.slice(-24), batch]);
  }

  async undoLastBatch(): Promise<void> {
    const stack = this.undoStack();
    if (stack.length === 0) {
      this.showToast(this.i18n.t('state.nothingToUndo'));
      return;
    }
    const lastBatch = stack[stack.length - 1];
    this.undoStack.set(stack.slice(0, -1));
    await this.eraseSpecificStrokes(lastBatch);
  }

  async eraseAlongSegment(ax: number, ay: number, bx: number, by: number): Promise<void> {
    const user = this.currentUser();
    const draft = this.activeDrawing();
    if (!user || !draft) return;

    const hits = this.spatialGrid.findErasableOwnStrokes(
      ax,
      ay,
      bx,
      by,
      Math.max(12, this.brushSize() * 1.4),
      user.id,
      draft.id,
    );
    if (hits.length > 0) {
      await this.eraseSpecificStrokes(hits);
    }
  }

  /** Removes strokes locally immediately and soft-deletes persisted IDs on the server. */
  private async eraseSpecificStrokes(targets: CanvasStroke[]): Promise<void> {
    const draft = this.activeDrawing();
    if (!draft || targets.length === 0) return;

    const tempSet = new Set(targets.map((t) => t.tempId).filter(Boolean));
    const idSet = new Set(targets.map((t) => t.id).filter((id) => id > 0));

    const remaining = this.strokes().filter(
      (s) => !(s.tempId && tempSet.has(s.tempId)) && !(s.id > 0 && idSet.has(s.id)),
    );
    this.strokes.set(remaining);
    this.spatialGrid.rebuild(remaining);
    this.pendingStrokes = this.pendingStrokes.filter((p) => !(p.tempId && tempSet.has(p.tempId)));
    this.requestRedraw();

    if (idSet.size > 0) {
      try {
        const res = await fetch('canvas_api.php?action=erase_strokes', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            drawingId: draft.id,
            strokeIds: Array.from(idSet),
          }),
        });
        const data = await res.json();
        if (res.ok && data.drawing) {
          this.activeDrawing.set(data.drawing);
        }
      } catch (err) {
        console.error('Erase sync failed:', err);
      }
    }
  }

  /** Sends queued local segments to `save_strokes` and reconciles temporary IDs with MySQL IDs. */
  async flushPendingStrokes(): Promise<void> {
    if (this.isFlushing || this.pendingStrokes.length === 0) return;
    const draft = this.activeDrawing();
    if (!draft) return;

    this.isFlushing = true;
    const batch = [...this.pendingStrokes];
    this.pendingStrokes = [];

    try {
      const res = await fetch('canvas_api.php?action=save_strokes', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          drawingId: draft.id,
          activeSeconds: this.elapsedSeconds(),
          strokes: batch,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        this.showToast(data.error || this.i18n.t('state.saveFailed'));
        return;
      }

      const saved: CanvasStroke[] = data.savedStrokes ?? [];
      const tempSet = new Set(batch.map((b) => b.tempId).filter(Boolean));
      const updated = this.strokes().filter((s) => !(s.tempId && tempSet.has(s.tempId)));

      let idx = 0;
      for (const s of saved) {
        const orig = batch[idx++];
        if (orig) {
          orig.id = s.id;
        }
        updated.push(s);
        this.lastStrokeId = Math.max(this.lastStrokeId, s.id);
      }

      this.strokes.set(updated);
      this.spatialGrid.rebuild(updated);
      if (data.drawing) {
        this.activeDrawing.set(data.drawing);
      }
      if ((data.rejectedCount ?? 0) > 0) {
        this.showProtectedNotice(this.i18n.t('state.overlapBlocked'));
      }
      this.requestRedraw();
    } catch (err) {
      console.error('Save batch error:', err);
    } finally {
      this.isFlushing = false;
    }
  }

  /** Finalizes the active drawing into a published Leaderboard gallery piece. */
  async finishDrawing(title: string, caption: string): Promise<boolean> {
    const draft = this.activeDrawing();
    if (!draft) return false;

    await this.flushPendingStrokes();

    const res = await fetch('canvas_api.php?action=finish_drawing', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        drawingId: draft.id,
        activeSeconds: Math.max(1, this.elapsedSeconds()),
        title,
        caption,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      this.showToast(data.error || this.i18n.t('state.finishFailed'));
      return false;
    }

    this.activeDrawing.set(null);
    this.timerRunning.set(false);
    this.elapsedSeconds.set(0);
    this.undoStack.set([]);
    this.toolMode.set('pan');
    this.publishModalOpen.set(false);
    this.drawings.set(data.drawings ?? []);
    this.leaderboard.set(data.leaderboard ?? []);
    this.showToast(this.i18n.t('state.published'));
    return true;
  }

  async discardActiveDrawing(): Promise<void> {
    const draft = this.activeDrawing();
    if (!draft) return;

    this.pendingStrokes = [];
    const res = await fetch('canvas_api.php?action=discard_drawing', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drawingId: draft.id }),
    });
    if (res.ok) {
      const remaining = this.strokes().filter((s) => s.drawing_id !== draft.id);
      this.strokes.set(remaining);
      this.spatialGrid.rebuild(remaining);
      this.activeDrawing.set(null);
      this.timerRunning.set(false);
      this.elapsedSeconds.set(0);
      this.undoStack.set([]);
      this.toolMode.set('pan');
      this.requestRedraw();
      this.showToast(this.i18n.t('state.draftDiscarded'));
    }
  }

  async deleteCompletedDrawing(drawingId: number): Promise<void> {
    const res = await fetch('canvas_api.php?action=delete_drawing', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ drawingId }),
    });
    const data = await res.json();
    if (!res.ok) {
      this.showToast(data.error || this.i18n.t('state.deleteFailed'));
      return;
    }
    const remaining = this.strokes().filter((s) => s.drawing_id !== drawingId);
    this.strokes.set(remaining);
    this.spatialGrid.rebuild(remaining);
    this.drawings.set(data.drawings ?? []);
    this.leaderboard.set(data.leaderboard ?? []);
    if (this.spotlightDrawingId() === drawingId) {
      this.exitSpotlight();
    }
    this.requestRedraw();
    this.showToast(this.i18n.t('state.drawingRemoved'));
  }

  async adminBanUser(userId: number): Promise<void> {
    const res = await fetch('canvas_api.php?action=admin_ban', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json();
    if (!res.ok) {
      this.showToast(data.error || this.i18n.t('state.adminFailed'));
      return;
    }
    const remaining = this.strokes().filter((s) => s.user_id !== userId);
    this.strokes.set(remaining);
    this.spatialGrid.rebuild(remaining);
    this.drawings.set(data.drawings ?? []);
    this.leaderboard.set(data.leaderboard ?? []);
    this.exitSpotlight();
    this.requestRedraw();
    this.showToast(this.i18n.t('state.userRemoved'));
  }

  /** Activates Artist Spotlight and signals `CanvasStudioComponent` to fly to the piece. */
  locateDrawing(drawing: CanvasDrawing): void {
    this.spotlightUserId.set(drawing.user_id);
    this.spotlightDrawingId.set(drawing.id);
    this.expandedUserId.set(drawing.user_id);
    this.cameraTarget.set({
      minX: drawing.min_x,
      minY: drawing.min_y,
      maxX: drawing.max_x,
      maxY: drawing.max_y,
      pulse: true,
    });
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      this.mobileSheetSnap.set('half');
    }
    this.requestRedraw();
  }

  locateUserAll(userId: number): void {
    const [firstDrawing] = this.drawingsByUser().get(userId) ?? [];
    if (firstDrawing) {
      this.locateDrawing(firstDrawing);
    }
  }

  stepSpotlightDrawing(delta: number): void {
    const list = this.activeSpotlightUserDrawings();
    if (list.length === 0) return;
    const curId = this.spotlightDrawingId();
    const idx = Math.max(0, list.findIndex((d) => d.id === curId));
    const nextIdx = (idx + delta + list.length) % list.length;
    this.locateDrawing(list[nextIdx]);
  }

  exitSpotlight(): void {
    this.spotlightUserId.set(null);
    this.spotlightDrawingId.set(null);
    this.spotlightSoloMode.set(false);
    this.requestRedraw();
  }

  recenterOverview(): void {
    const bounds = computeStrokeListBounds(this.strokes());
    this.cameraTarget.set(
      bounds ? { ...bounds, pulse: false } : { minX: -300, minY: -200, maxX: 300, maxY: 200, pulse: false },
    );
  }

  formatDuration(totalSec: number): string {
    const s = Math.max(0, Math.floor(totalSec));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  formatInk(ink: number): string {
    const unit = this.i18n.t('state.inkUnit');
    if (ink >= 1000) {
      const formatted = this.i18n.formatNumber(ink / 1000, {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      });
      return `${formatted}k ${unit}`;
    }
    return `${this.i18n.formatNumber(Math.round(ink))} ${unit}`;
  }

  showProtectedNotice(msg: string): void {
    this.protectedNotice.set(msg);
    if (this.noticeTimer) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => this.protectedNotice.set(null), 1800);
  }

  showToast(msg: string): void {
    this.toastMessage.set(msg);
    if (this.toastTimer) window.clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => this.toastMessage.set(null), 3200);
  }
}
