import { TestBed } from '@angular/core/testing';
import { describe, expect, it, beforeEach } from 'vitest';
import { CanvasStateService } from '../canvas-state.service';
import { CanvasTopbarComponent } from './canvas-topbar.component';

describe('CanvasTopbarComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CanvasTopbarComponent],
      providers: [CanvasStateService],
    });
  });

  it('renders title and Sign In button when logged out', () => {
    const fixture = TestBed.createComponent(CanvasTopbarComponent);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('The Shared Field');
    expect(text).toContain('Sign In to Paint');
    expect(text).toContain('100%');
  });

  it('toggles leaderboardOpen when the Leaderboard button is clicked', () => {
    const fixture = TestBed.createComponent(CanvasTopbarComponent);
    fixture.detectChanges();
    const state = TestBed.inject(CanvasStateService);

    expect(state.leaderboardOpen()).toBe(false);
    const toggleBtn = fixture.nativeElement.querySelector(
      '[aria-label="Toggle painter leaderboard"]',
    ) as HTMLButtonElement;
    toggleBtn.click();
    fixture.detectChanges();

    expect(state.leaderboardOpen()).toBe(true);
  });

  it('shows Pause/Resume and Finish controls during an active drawing session', () => {
    const fixture = TestBed.createComponent(CanvasTopbarComponent);
    const state = TestBed.inject(CanvasStateService);

    state.currentUser.set({ id: 1, username: 'Daniel', badge_color: '#8b5cf6', role: 'painter' });
    state.activeDrawing.set({
      id: 2,
      user_id: 1,
      title: 'Draft',
      caption: '',
      status: 'in_progress',
      active_seconds: 12,
      stroke_count: 0,
      ink_length: 0,
      min_x: 0,
      min_y: 0,
      max_x: 10,
      max_y: 10,
    });
    state.elapsedSeconds.set(75);
    state.timerRunning.set(true);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('01:15');
    expect(text).toContain('Pause');
    expect(text).toContain('Finish');
  });
});
