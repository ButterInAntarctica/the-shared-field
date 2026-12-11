import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasDrawing, CanvasStroke, CanvasUser } from './canvas.models';
import { CanvasStateService } from './canvas-state.service';
import { I18nService } from '../i18n/i18n.service';

const mockUser: CanvasUser = {
  id: 42,
  username: 'Daniel',
  badge_color: '#8b5cf6',
  role: 'painter',
};

const mockDrawing: CanvasDrawing = {
  id: 7,
  user_id: 42,
  username: 'Daniel',
  title: 'Nebula Study',
  caption: 'First test piece',
  status: 'in_progress',
  active_seconds: 15,
  stroke_count: 0,
  ink_length: 0,
  min_x: 0,
  min_y: 0,
  max_x: 100,
  max_y: 100,
};

describe('CanvasStateService', () => {
  let service: CanvasStateService;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({}),
      json: async () => ({}),
    });
    vi.stubGlobal('fetch', fetchMock);

    TestBed.configureTestingModule({
      providers: [CanvasStateService],
    });
    TestBed.inject(I18nService).setLocale('en');
    service = TestBed.inject(CanvasStateService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('initializes with default explore state and inactive session', () => {
    expect(service.toolMode()).toBe('pan');
    expect(service.brushSize()).toBe(6);
    expect(service.zoom()).toBe(1);
    expect(service.isDrawingSessionActive()).toBe(false);
  });

  it('activates drawing session only when both currentUser and activeDrawing exist', () => {
    service.currentUser.set(mockUser);
    expect(service.isDrawingSessionActive()).toBe(false);

    service.activeDrawing.set(mockDrawing);
    expect(service.isDrawingSessionActive()).toBe(true);
  });

  it('decodes compact strokeTuples during bootstrap and populates spatialGrid', async () => {
    fetchMock.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () =>
        JSON.stringify({
          user: mockUser,
          drawings: [mockDrawing],
          leaderboard: [],
          lastStrokeId: 9,
          strokeTuples: [[9, 99, 5, 10, 20, 60, 20, '#10b981', 8]],
          activeDrawing: mockDrawing,
        }),
    });

    await service.bootstrap();

    expect(service.loading()).toBe(false);
    expect(service.currentUser()?.username).toBe('Daniel');
    expect(service.strokes()).toHaveLength(1);
    expect(service.strokes()[0]).toMatchObject({
      id: 9,
      user_id: 99,
      drawing_id: 5,
      start_x: 10,
      start_y: 20,
      end_x: 60,
      end_y: 20,
      color: '#10b981',
      size: 8,
    });
    expect(service.toolMode()).toBe('draw');
    expect(service.spatialGrid.findBlockingOwner(10, 20, 60, 20, 6, 42)).toBe(99);
  });

  it('blocks foreign overlap in recordLocalSegment and records valid own strokes', () => {
    service.currentUser.set(mockUser);
    service.activeDrawing.set({ ...mockDrawing });
    service.spatialGrid.insert({
      id: 50,
      user_id: 99,
      drawing_id: 1,
      start_x: 0,
      start_y: 0,
      end_x: 50,
      end_y: 0,
      color: '#000000',
      size: 6,
    });
    service.leaderboard.set([
      {
        rank: 1,
        user_id: 99,
        username: 'RivalArtist',
        badge_color: '#ef4444',
        drawing_count: 1,
        total_ink: 50,
        total_strokes: 1,
        total_seconds: 10,
      },
    ]);

    const batch: CanvasStroke[] = [];
    const blocked = service.recordLocalSegment(0, 2, 50, 2, batch);
    expect(blocked).toBe(false);
    expect(service.protectedNotice()).toContain('RivalArtist');
    expect(batch).toHaveLength(0);

    const allowed = service.recordLocalSegment(300, 300, 340, 320, batch);
    expect(allowed).toBe(true);
    expect(batch).toHaveLength(1);
    expect(service.strokes()).toHaveLength(1);
    expect(service.activeDrawing()?.stroke_count).toBe(1);
  });

  it('supports undo batching and computes camera bounds in recenterOverview', async () => {
    service.currentUser.set(mockUser);
    service.activeDrawing.set({ ...mockDrawing });

    const batch: CanvasStroke[] = [];
    service.recordLocalSegment(10, 20, 80, 90, batch);
    service.pushUndoBatch(batch);

    service.recenterOverview();
    expect(service.cameraTarget()).toEqual({
      minX: 10,
      minY: 20,
      maxX: 80,
      maxY: 90,
      pulse: false,
    });

    await service.undoLastBatch();
    expect(service.strokes()).toHaveLength(0);

    service.recenterOverview();
    expect(service.cameraTarget()).toEqual({
      minX: -300,
      minY: -200,
      maxX: 300,
      maxY: 200,
      pulse: false,
    });
  });

  it('formats durations and ink counts cleanly', () => {
    expect(service.formatDuration(65)).toBe('01:05');
    expect(service.formatDuration(3661)).toBe('1:01:01');
    expect(service.formatInk(450)).toBe('450 ink');
    expect(service.formatInk(1850)).toBe('1.9k ink');
  });
});
