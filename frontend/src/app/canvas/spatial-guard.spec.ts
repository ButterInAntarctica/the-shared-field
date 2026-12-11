import { describe, it, expect } from 'vitest';
import { CanvasStroke } from './canvas.models';
import {
  OVERLAP_MARGIN_PX,
  StrokeSpatialGrid,
  computeStrokeBounds,
  computeStrokeListBounds,
  distSegmentsSq,
} from './spatial-guard';

function makeStroke(overrides: Partial<CanvasStroke> = {}): CanvasStroke {
  return {
    id: 1,
    user_id: 10,
    drawing_id: 100,
    start_x: 0,
    start_y: 0,
    end_x: 40,
    end_y: 0,
    color: '#8b5cf6',
    size: 6,
    ...overrides,
  };
}

describe('distSegmentsSq', () => {
  it('returns 0 for intersecting line segments', () => {
    expect(distSegmentsSq(0, 0, 10, 10, 0, 10, 10, 0)).toBe(0);
  });

  it('returns exact squared distance for separated parallel segments', () => {
    expect(distSegmentsSq(0, 0, 20, 0, 0, 5, 20, 5)).toBe(25);
  });
});

describe('computeStrokeBounds', () => {
  it('returns null when called with zero strokes', () => {
    expect(computeStrokeBounds()).toBeNull();
  });

  it('computes combined min/max bounds across multiple strokes', () => {
    const bounds = computeStrokeBounds(
      makeStroke({ id: 1, start_x: 10, start_y: -5, end_x: 50, end_y: 25 }),
      makeStroke({ id: 2, start_x: -20, start_y: 15, end_x: 30, end_y: 80 }),
    );
    expect(bounds).toEqual({ minX: -20, minY: -5, maxX: 50, maxY: 80 });
  });
});

describe('StrokeSpatialGrid', () => {
  it('blocks overlapping strokes from another painter within OVERLAP_MARGIN_PX', () => {
    const grid = new StrokeSpatialGrid();
    grid.insert(makeStroke({ id: 1, user_id: 7, start_x: 0, start_y: 0, end_x: 60, end_y: 0, size: 6 }));

    // Distance 4px < (3 + 3 + OVERLAP_MARGIN_PX) => blocked
    const blocker = grid.findBlockingOwner(0, OVERLAP_MARGIN_PX, 60, OVERLAP_MARGIN_PX, 6, 99);
    expect(blocker).toBe(7);
  });

  it('allows strokes by the same user and ignores ERASER strokes', () => {
    const grid = new StrokeSpatialGrid();
    grid.insertMany(
      makeStroke({ id: 1, user_id: 7, start_x: 0, start_y: 0, end_x: 60, end_y: 0 }),
      makeStroke({ id: 2, user_id: 8, start_x: 0, start_y: 20, end_x: 60, end_y: 20, color: 'ERASER' }),
    );

    expect(grid.findBlockingOwner(0, 0, 60, 0, 6, 7)).toBeNull();
    expect(grid.findBlockingOwner(0, 20, 60, 20, 6, 7)).toBeNull();
  });

  it('deduplicates positive stroke IDs while indexing negative temp IDs', () => {
    const grid = new StrokeSpatialGrid();
    grid.insertMany(
      makeStroke({ id: 5, user_id: 2, start_x: 0, start_y: 0, end_x: 20, end_y: 0 }),
      makeStroke({ id: 5, user_id: 2, start_x: 500, start_y: 500, end_x: 520, end_y: 500 }),
      makeStroke({ id: -1, user_id: 2, start_x: 200, start_y: 200, end_x: 220, end_y: 200 }),
    );

    // Duplicate id 5 at (500, 500) should have been ignored
    expect(grid.findBlockingOwner(500, 500, 520, 500, 6, 99)).toBeNull();
    // Negative temp id at (200, 200) should be indexed
    expect(grid.findBlockingOwner(200, 200, 220, 200, 6, 99)).toBe(2);
  });

  it('finds only own strokes inside active drawing when erasing', () => {
    const grid = new StrokeSpatialGrid();
    grid.rebuild([
      makeStroke({ id: 1, user_id: 10, drawing_id: 100, start_x: 0, start_y: 0, end_x: 40, end_y: 0 }),
      makeStroke({ id: 2, user_id: 10, drawing_id: 999, start_x: 0, start_y: 2, end_x: 40, end_y: 2 }),
      makeStroke({ id: 3, user_id: 20, drawing_id: 100, start_x: 0, start_y: 3, end_x: 40, end_y: 3 }),
    ]);

    const hits = grid.findErasableOwnStrokes(10, -2, 10, 5, 12, 10, 100);
    expect(hits.map((s) => s.id)).toEqual([1]);
  });

  it('rebuilds and computes bounds safely for 80,000+ strokes without exceeding call stack', () => {
    const count = 80000;
    const bulk: CanvasStroke[] = new Array(count);
    for (let i = 0; i < count; i++) {
      bulk[i] = makeStroke({
        id: i + 1,
        user_id: (i % 5) + 1,
        start_x: i,
        start_y: 0,
        end_x: i + 1,
        end_y: 10,
      });
    }

    const grid = new StrokeSpatialGrid();
    expect(() => grid.rebuild(bulk)).not.toThrow();
    expect(computeStrokeListBounds(bulk)).toEqual({
      minX: 0,
      minY: 0,
      maxX: count,
      maxY: 10,
    });
  });
});
