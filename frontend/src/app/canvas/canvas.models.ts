/**
 * Domain models shared across the Angular Canvas Studio UI, state store,
 * spatial collision guard, and PHP backend (`canvas_api.php`).
 */

/** Authenticated painter profile (emails are never exposed to clients). */
export interface CanvasUser {
  id: number;
  username: string;
  badge_color: string;
  role: 'painter' | 'admin';
  created_at?: string;
}

/**
 * Individual line segment painted on the infinite canvas.
 * Legacy v1 strokes may carry `color === 'ERASER'` and are rendered in source order
 * using `destination-out`; new v2 painters use vector soft-deletion instead.
 */
export interface CanvasStroke {
  id: number;
  user_id: number;
  drawing_id: number;
  start_x: number;
  start_y: number;
  end_x: number;
  end_y: number;
  color: string;
  size: number;
  /** Client-only identifier assigned before the stroke is persisted to MySQL. */
  tempId?: string;
}

/**
 * Explicit drawing session owned by a single painter.
 * Starts as `in_progress` when the user clicks "+ Start New Drawing", tracks active
 * painting time + bounding box, and becomes `completed` upon "Finish & Publish".
 */
export interface CanvasDrawing {
  id: number;
  user_id: number;
  username?: string;
  badge_color?: string;
  title: string;
  caption: string;
  status: 'in_progress' | 'completed' | 'deleted';
  active_seconds: number;
  stroke_count: number;
  ink_length: number;
  top_colors?: string[];
  min_x: number;
  min_y: number;
  max_x: number;
  max_y: number;
  created_at?: string;
  completed_at?: string;
}

/** Aggregated leaderboard row ranked by total `ink_length` across completed drawings. */
export interface LeaderboardEntry {
  rank: number;
  user_id: number;
  username: string;
  badge_color: string;
  drawing_count: number;
  total_ink: number;
  total_strokes: number;
  total_seconds: number;
  last_published_at?: string;
}

/** Active brush interaction mode inside the canvas studio. */
export type ToolMode = 'draw' | 'pan' | 'eraser';

/** Target world bounding box used by the camera fly-to animation when locating artwork. */
export interface CameraTarget {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  pulse: boolean;
}
