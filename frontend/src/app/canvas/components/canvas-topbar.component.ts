import { Component, inject } from '@angular/core';
import { CanvasStateService } from '../canvas-state.service';

/**
 * Floating frosted-glass top header bar (`<app-canvas-topbar>`).
 * Displays navigation back to the main portfolio, live zoom percentage,
 * active drawing session timer (or painter identity / sign-in trigger),
 * and the Leaderboard drawer/bottom-sheet toggle button.
 */
@Component({
  selector: 'app-canvas-topbar',
  standalone: true,
  template: `
    <header class="fixed top-3 inset-x-3 z-30 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
      <!-- Left: Back to Portfolio & Title -->
      <div class="ds-studio-glass rounded-2xl px-3 py-2 flex items-center gap-2.5 pointer-events-auto">
        <a
          href="index.php"
          class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/80 hover:bg-violet-50 text-xs font-semibold text-slate-700 hover:text-violet-700 border border-slate-200/80 transition-colors"
          aria-label="Return to Portfolio"
        >
          <span aria-hidden="true">←</span>
          <span class="hidden sm:inline">Portfolio</span>
        </a>

        <div class="flex items-center gap-2 pr-1">
          <span class="text-sm sm:text-base font-extrabold tracking-tight text-slate-800">
            The Shared Field
          </span>
          <span class="hidden md:inline-block px-2 py-0.5 rounded-lg bg-slate-100/90 text-[11px] font-mono text-slate-500">
            {{ Math.round(state.zoom() * 100) }}%
          </span>
        </div>
      </div>

      <!-- Right: Active Timer / User Identity + Leaderboard Toggle -->
      <div class="flex flex-wrap items-center gap-2 pointer-events-auto">
        @if (state.isDrawingSessionActive()) {
          <div class="ds-studio-glass rounded-2xl px-3 py-1.5 flex items-center gap-2 border-violet-300/70">
            <span
              class="w-2.5 h-2.5 rounded-full"
              [class.bg-emerald-500]="state.timerRunning()"
              [class.animate-pulse]="state.timerRunning()"
              [class.bg-amber-400]="!state.timerRunning()"
            ></span>
            <span class="text-xs font-mono font-bold text-slate-800">
              {{ state.formatDuration(state.elapsedSeconds()) }}
            </span>
            <button
              type="button"
              (click)="state.toggleTimerPause()"
              class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-semibold text-slate-700 cursor-pointer"
              [title]="state.autoPausedIdle() ? 'Auto-paused after idle — click to resume' : 'Pause or resume timer'"
            >
              {{ state.timerRunning() ? 'Pause' : 'Resume' }}
            </button>
            <button
              type="button"
              (click)="state.publishModalOpen.set(true)"
              class="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold shadow-sm cursor-pointer"
            >
              Finish ✓
            </button>
          </div>
        } @else if (state.currentUser(); as user) {
          <div class="ds-studio-glass rounded-2xl px-3 py-1.5 flex items-center gap-2">
            <span
              class="w-2.5 h-2.5 rounded-full shrink-0"
              [style.background-color]="user.badge_color"
            ></span>
            <span class="text-xs font-bold text-slate-800 max-w-[110px] truncate">{{ user.username }}</span>
            <button
              type="button"
              (click)="state.logout()"
              class="text-[11px] font-semibold text-slate-400 hover:text-rose-600 cursor-pointer px-1"
              title="Sign out"
            >
              Sign Out
            </button>
          </div>
        } @else {
          <button
            type="button"
            (click)="state.authModalOpen.set(true)"
            class="ds-studio-glass rounded-2xl px-3.5 py-2 text-xs font-bold text-violet-700 hover:bg-white transition-colors cursor-pointer"
          >
            Sign In to Paint
          </button>
        }

        <button
          type="button"
          (click)="state.leaderboardOpen.set(!state.leaderboardOpen())"
          class="ds-studio-glass rounded-2xl px-3.5 py-2 flex items-center gap-1.5 text-xs font-bold transition-all cursor-pointer"
          [class.ring-2]="state.leaderboardOpen()"
          [class.ring-violet-400]="state.leaderboardOpen()"
          [class.text-violet-700]="state.leaderboardOpen()"
          [class.text-slate-700]="!state.leaderboardOpen()"
          [attr.aria-expanded]="state.leaderboardOpen()"
          aria-label="Toggle painter leaderboard"
        >
          <span aria-hidden="true">🏆</span>
          <span>Leaderboard</span>
          <span class="px-1.5 py-0.5 rounded-full bg-violet-100 text-violet-700 text-[10px] font-mono">
            {{ state.leaderboard().length }}
          </span>
        </button>
      </div>
    </header>
  `,
})
export class CanvasTopbarComponent {
  readonly state = inject(CanvasStateService);
  protected readonly Math = Math;
}
