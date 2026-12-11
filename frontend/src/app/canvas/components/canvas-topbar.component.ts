import { Component, inject } from '@angular/core';
import { CanvasStateService } from '../canvas-state.service';
import { I18nService } from '../../i18n/i18n.service';
import { TranslatePipe } from '../../i18n/translate.pipe';

/**
 * Floating frosted-glass top header bar (`<app-canvas-topbar>`).
 * Displays navigation back to the main portfolio, live zoom percentage,
 * language switcher (EN / ES / DE), active drawing session timer (or painter
 * identity / sign-in trigger), and the Leaderboard drawer/bottom-sheet toggle button.
 */
@Component({
  selector: 'app-canvas-topbar',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <header class="fixed top-3 inset-x-3 z-30 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
      <!-- Left: Back to Portfolio & Title -->
      <div class="ds-studio-glass rounded-2xl px-3 py-2 flex items-center gap-2.5 pointer-events-auto">
        <a
          href="index.php"
          class="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/80 hover:bg-violet-50 text-xs font-semibold text-slate-700 hover:text-violet-700 border border-slate-200/80 transition-colors"
          [attr.aria-label]="'topbar.backAria' | translate"
        >
          <span aria-hidden="true">←</span>
          <span class="hidden sm:inline">{{ 'topbar.portfolio' | translate }}</span>
        </a>

        <div class="flex items-center gap-2 pr-1">
          <span class="text-sm sm:text-base font-extrabold tracking-tight text-slate-800">
            {{ 'topbar.title' | translate }}
          </span>
          <span class="hidden md:inline-block px-2 py-0.5 rounded-lg bg-slate-100/90 text-[11px] font-mono text-slate-500">
            {{ Math.round(state.zoom() * 100) }}%
          </span>
        </div>
      </div>

      <!-- Right: Language Switcher + Active Timer / User Identity + Leaderboard Toggle -->
      <div class="flex flex-wrap items-center gap-2 pointer-events-auto">
        <div
          class="ds-studio-glass rounded-2xl p-1 flex items-center gap-0.5"
          role="group"
          [attr.aria-label]="'topbar.languageGroupAria' | translate"
        >
          @for (lang of i18n.locales; track lang.code) {
            <button
              type="button"
              (click)="i18n.setLocale(lang.code)"
              class="px-2 py-1 rounded-xl text-[11px] font-bold transition-colors cursor-pointer"
              [class.bg-violet-600]="i18n.locale() === lang.code"
              [class.text-white]="i18n.locale() === lang.code"
              [class.text-slate-600]="i18n.locale() !== lang.code"
              [class.hover:bg-white/70]="i18n.locale() !== lang.code"
              [attr.aria-pressed]="i18n.locale() === lang.code"
              [title]="lang.nativeName"
            >
              {{ lang.label }}
            </button>
          }
        </div>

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
              [title]="(state.autoPausedIdle() ? 'topbar.timerAutoPausedTitle' : 'topbar.timerTitle') | translate"
            >
              {{ (state.timerRunning() ? 'topbar.pause' : 'topbar.resume') | translate }}
            </button>
            <button
              type="button"
              (click)="state.publishModalOpen.set(true)"
              class="px-2.5 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 text-white text-[11px] font-bold shadow-sm cursor-pointer"
            >
              {{ 'topbar.finish' | translate }}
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
              [title]="'topbar.signOutTitle' | translate"
            >
              {{ 'topbar.signOut' | translate }}
            </button>
          </div>
        } @else {
          <button
            type="button"
            (click)="state.authModalOpen.set(true)"
            class="ds-studio-glass rounded-2xl px-3.5 py-2 text-xs font-bold text-violet-700 hover:bg-white transition-colors cursor-pointer"
          >
            {{ 'topbar.signInToPaint' | translate }}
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
          [attr.aria-label]="'topbar.leaderboardAria' | translate"
        >
          <span aria-hidden="true">🏆</span>
          <span>{{ 'topbar.leaderboard' | translate }}</span>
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
  readonly i18n = inject(I18nService);
  protected readonly Math = Math;
}
