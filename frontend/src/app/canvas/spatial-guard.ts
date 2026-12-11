import { CanvasStroke } from './canvas.models';

/** World-space grid bucket size in pixels (256x256 balances lookup speed vs. bucket density). */
const CELL_SIZE = 256;

/** Minimum clear buffer (in world pixels) enforced around another painter's brush strokes. */
export const OVERLAP_MARGIN_PX = 4;

/** Computes squared Euclidean distance from point `p` to line segment `ab`. */
function distPointToSegSq(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const ux = px - ax;
    const uy = py - ay;
    return ux * ux + uy * uy;
  }
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  const rx = px - projX;
  const ry = py - projY;
  return rx * rx + ry * ry;
}

/** 2D cross-product orientation test used for segment intersection checks. */
function orient(ax: number, ay: number, bx: number, by: number, cx: number, cy: number): number {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  // Fast bounding-box rejection before computing cross products
  if (
    Math.max(ax, bx) < Math.min(cx, dx) ||
    Math.max(cx, dx) < Math.min(ax, bx) ||
    Math.max(ay, by) < Math.min(cy, dy) ||
    Math.max(cy, dy) < Math.min(ay, by)
  ) {
    return false;
  }
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  return ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0));
}

/**
 * Returns the minimum squared distance between two line segments `ab` and `cd`.
 * Comparing squared distances avoids expensive `Math.sqrt` calls in hot pointer loops.
 */
export function distSegmentsSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  if (segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy)) {
    return 0;
  }
  return Math.min(
    distPointToSegSq(ax, ay, cx, cy, dx, dy),
    distPointToSegSq(bx, by, cx, cy, dx, dy),
    distPointToSegSq(cx, cy, ax, ay, bx, by),
    distPointToSegSq(dx, dy, ax, ay, bx, by),
  );
}

/** Axis-aligned bounding box in world coordinates. */
export interface StrokeBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Computes the combined world-space bounding box across a stroke array without
 * spreading elements onto the function call stack (safe for 100,000+ strokes).
 * Returns `null` when the list is empty.
 */
export function computeStrokeListBounds(strokes: readonly CanvasStroke[]): StrokeBounds | null {
  const [first] = strokes;
  if (!first) return null;

  let minX = Math.min(first.start_x, first.end_x);
  let minY = Math.min(first.start_y, first.end_y);
  let maxX = Math.max(first.start_x, first.end_x);
  let maxY = Math.max(first.start_y, first.end_y);

  for (const { start_x, start_y, end_x, end_y } of strokes) {
    minX = Math.min(minX, start_x, end_x);
    minY = Math.min(minY, start_y, end_y);
    maxX = Math.max(maxX, start_x, end_x);
    maxY = Math.max(maxY, start_y, end_y);
  }
  return { minX, minY, maxX, maxY };
}

/**
 * Computes the combined world-space bounding box across variadic stroke arguments.
 * Returns `null` when called with zero strokes.
 */
export function computeStrokeBounds(...strokes: CanvasStroke[]): StrokeBounds | null {
  return computeStrokeListBounds(strokes);
}

/**
 * Spatial hash grid indexing active strokes into 256x256px buckets.
 * Keeps client-side overlap checks and own-stroke erasing effectively O(1)
 * even when the shared field holds 100,000+ historical strokes.
 */
export class StrokeSpatialGrid {
  private readonly cells = new Map<string, CanvasStroke[]>();
  private readonly seenIds = new Set<number>();

  clear(): void {
    this.cells.clear();
    this.seenIds.clear();
  }

  rebuild(strokes: readonly CanvasStroke[]): void {
    this.clear();
    for (const stroke of strokes) {
      this.insert(stroke);
    }
  }

  /** Indexes small variadic batches of strokes into overlapping 256x256px grid buckets. */
  insertMany(...strokes: CanvasStroke[]): void {
    for (const stroke of strokes) {
      this.insert(stroke);
    }
  }

  insert(stroke: CanvasStroke): void {
    const { id, start_x, start_y, end_x, end_y, size } = stroke;
    // Deduplicate persisted strokes by server ID while still indexing unsaved negative temp IDs
    if (id > 0) {
      if (this.seenIds.has(id)) return;
      this.seenIds.add(id);
    }
    const pad = size * 0.5 + OVERLAP_MARGIN_PX + 2;
    const minCx = Math.floor((Math.min(start_x, end_x) - pad) / CELL_SIZE);
    const maxCx = Math.floor((Math.max(start_x, end_x) + pad) / CELL_SIZE);
    const minCy = Math.floor((Math.min(start_y, end_y) - pad) / CELL_SIZE);
    const maxCy = Math.floor((Math.max(start_y, end_y) + pad) / CELL_SIZE);

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const key = `${cx},${cy}`;
        let list = this.cells.get(key);
        if (!list) {
          list = [];
          this.cells.set(key, list);
        }
        list.push(stroke);
      }
    }
  }

  private queryBox(minX: number, minY: number, maxX: number, maxY: number): CanvasStroke[] {
    const minCx = Math.floor(minX / CELL_SIZE);
    const maxCx = Math.floor(maxX / CELL_SIZE);
    const minCy = Math.floor(minY / CELL_SIZE);
    const maxCy = Math.floor(maxY / CELL_SIZE);
    const results: CanvasStroke[] = [];
    const seen = new Set<CanvasStroke>();

    for (let cx = minCx; cx <= maxCx; cx++) {
      for (let cy = minCy; cy <= maxCy; cy++) {
        const list = this.cells.get(`${cx},${cy}`);
        if (!list) continue;
        for (const s of list) {
          if (!seen.has(s)) {
            seen.add(s);
            results.push(s);
          }
        }
      }
    }
    return results;
  }

  /**
   * Spatial Territory Guard:
   * Returns the colliding foreign `user_id` if the proposed segment comes within
   * `(radius1 + radius2 + OVERLAP_MARGIN_PX)` of any non-ERASER stroke owned by
   * a different user. Legacy `'ERASER'` strokes are ignored so erased regions
   * stay open for new artists to paint in.
   */
  findBlockingOwner(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    brushSize: number,
    currentUserId: number,
  ): number | null {
    const r1 = brushSize * 0.5;
    const pad = r1 + 25 + OVERLAP_MARGIN_PX;
    const candidates = this.queryBox(
      Math.min(ax, bx) - pad,
      Math.min(ay, by) - pad,
      Math.max(ax, bx) + pad,
      Math.max(ay, by) + pad,
    );

    for (const other of candidates) {
      const { user_id, color, size, start_x, start_y, end_x, end_y } = other;
      if (user_id === currentUserId || color === 'ERASER') continue;
      const r2 = size * 0.5;
      const minDist = r1 + r2 + OVERLAP_MARGIN_PX;
      const dSq = distSegmentsSq(ax, ay, bx, by, start_x, start_y, end_x, end_y);
      if (dSq < minDist * minDist) {
        return user_id;
      }
    }
    return null;
  }

  /**
   * Own-Strokes-Only Vector Eraser:
   * Matches ONLY strokes owned by `currentUserId` inside their active `in_progress`
   * drawing. Completed artwork and other painters' lines can never be erased.
   */
  findErasableOwnStrokes(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    eraserSize: number,
    currentUserId: number,
    activeDrawingId: number,
  ): CanvasStroke[] {
    const r1 = Math.max(6, eraserSize * 0.5);
    const pad = r1 + 24;
    const candidates = this.queryBox(
      Math.min(ax, bx) - pad,
      Math.min(ay, by) - pad,
      Math.max(ax, bx) + pad,
      Math.max(ay, by) + pad,
    );

    const hits: CanvasStroke[] = [];
    for (const s of candidates) {
      const { user_id, drawing_id, size, start_x, start_y, end_x, end_y } = s;
      if (user_id !== currentUserId || drawing_id !== activeDrawingId) continue;
      const r2 = size * 0.5;
      const hitDist = r1 + r2;
      if (distSegmentsSq(ax, ay, bx, by, start_x, start_y, end_x, end_y) <= hitDist * hitDist) {
        hits.push(s);
      }
    }
    return hits;
  }
}
