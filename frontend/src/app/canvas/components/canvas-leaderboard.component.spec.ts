import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { CanvasStateService } from '../canvas-state.service';
import { I18nService } from '../../i18n/i18n.service';
import { CanvasLeaderboardComponent } from './canvas-leaderboard.component';

describe('CanvasLeaderboardComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CanvasLeaderboardComponent],
      providers: [CanvasStateService],
    });
    TestBed.inject(I18nService).setLocale('en');
  });

  it('filters displayed painters by searchTerm and computes topInk via destructuring', () => {
    const fixture = TestBed.createComponent(CanvasLeaderboardComponent);
    const state = TestBed.inject(CanvasStateService);

    state.leaderboardOpen.set(true);
    state.leaderboard.set([
      {
        rank: 1,
        user_id: 1,
        username: 'StarryAlex',
        badge_color: '#8b5cf6',
        drawing_count: 2,
        total_ink: 2400,
        total_strokes: 40,
        total_seconds: 120,
      },
      {
        rank: 2,
        user_id: 2,
        username: 'PixelMina',
        badge_color: '#10b981',
        drawing_count: 1,
        total_ink: 1200,
        total_strokes: 20,
        total_seconds: 60,
      },
    ]);
    fixture.detectChanges();

    const component = fixture.componentInstance;
    expect(component.topInk()).toBe(2400);
    expect(fixture.nativeElement.textContent).toContain('StarryAlex');
    expect(fixture.nativeElement.textContent).toContain('PixelMina');

    const input = fixture.nativeElement.querySelector('input[type="search"]') as HTMLInputElement;
    input.value = 'mina';
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    expect(component.filteredEntries().map((e) => e.username)).toEqual(['PixelMina']);
    expect(fixture.nativeElement.textContent).not.toContain('StarryAlex');
    expect(fixture.nativeElement.textContent).toContain('PixelMina');
  });
});
