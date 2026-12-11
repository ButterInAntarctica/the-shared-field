import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { CanvasStateService } from '../canvas-state.service';
import { I18nService } from '../../i18n/i18n.service';
import { CanvasDockComponent } from './canvas-dock.component';

describe('CanvasDockComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CanvasDockComponent],
      providers: [CanvasStateService],
    });
    TestBed.inject(I18nService).setLocale('en');
  });

  it('shows Verify Email to Paint when signed out and opens auth modal on click', () => {
    const fixture = TestBed.createComponent(CanvasDockComponent);
    const state = TestBed.inject(CanvasStateService);
    fixture.detectChanges();

    const btn = Array.from(fixture.nativeElement.querySelectorAll('button')).find((b) =>
      (b as HTMLButtonElement).textContent?.includes('Verify Email to Paint'),
    ) as HTMLButtonElement;
    expect(btn).toBeTruthy();

    btn.click();
    expect(state.authModalOpen()).toBe(true);
  });

  it('renders Draw, My Eraser, and Pan controls during an active session', () => {
    const fixture = TestBed.createComponent(CanvasDockComponent);
    const state = TestBed.inject(CanvasStateService);
    state.currentUser.set({ id: 1, username: 'Daniel', badge_color: '#8b5cf6', role: 'painter' });
    state.activeDrawing.set({
      id: 3,
      user_id: 1,
      title: 'Sketch',
      caption: '',
      status: 'in_progress',
      active_seconds: 0,
      stroke_count: 0,
      ink_length: 0,
      min_x: 0,
      min_y: 0,
      max_x: 10,
      max_y: 10,
    });
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Draw');
    expect(text).toContain('My Eraser');
    expect(text).toContain('Pan');
    expect(text).toContain('Undo');
  });
});
