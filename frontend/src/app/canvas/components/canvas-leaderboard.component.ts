import { Component, computed, inject, signal } from '@angular/core';
import { CanvasDrawing, LeaderboardEntry } from '../canvas.models';
import { CanvasStateService } from '../canvas-state.service';
import { I18nService } from '../../i18n/i18n.service';
import { TranslatePipe } from '../../i18n/translate.pipe';

/**
 * Responsive Painter Leaderboard (`<app-canvas-leaderboard>`).
 *
 * Layout:
 *  - Desktop (`>= 768px`): Collapsible frosted right drawer (`w-80`).
 *  - Mobile (`< 768px`): Snap bottom sheet (`44dvh` half-view so the located
 *    artwork remains visible above the sheet, expandable to `78dvh`).
 *
 * Interactions:
 *  - Ranks painters by total ink drawn across completed sessions.
 *  - Clicking a painter expands their completed drawings gallery and flies the
 *    camera straight to their artwork (`Locate ⌖`).
 *  - Supports owner deletion and admin moderation (`Ban & Hide`).
 */
@Component({
  selector: 'app-canvas-leaderboard',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @if (state.leaderboardOpen()) {
      <aside
        class="fixed z-30 ds-studio-glass flex flex-col overflow-hidden transition-all duration-300
               inset-x-3 bottom-20 rounded-3xl
               md:inset-x-auto md:top-20 md:bottom-24 md:right-4 md:w-80 md:rounded-3xl"
        [style.max-height]="isMobileHalf() ? '44dvh' : '78dvh'"
        [attr.aria-label]="'leaderboard.asideAria' | translate"
      >
        <!-- Header -->
        <div class="px-4 py-3 border-b border-slate-200/70 flex items-center justify-between gap-2 shrink-0">
          <div class="flex items-center gap-2">
            <span aria-hidden="true">🏆</span>
            <h2 class="text-sm font-extrabold text-slate-800 tracking-tight">{{ 'leaderboard.topPainters' | translate }}</h2>
          </div>

          <div class="flex items-center gap-1.5">
            <!-- Mobile snap height toggle -->
            <button
              type="button"
              (click)="toggleMobileSnap()"
              class="md:hidden px-2 py-1 rounded-lg bg-white/90 border border-slate-200 text-[11px] font-semibold text-slate-600 cursor-pointer"
            >
              {{ (state.mobileSheetSnap() === 'half' ? 'leaderboard.expand' : 'leaderboard.compact') | translate }}
            </button>
            <button
              type="button"
              (click)="state.leaderboardOpen.set(false)"
              class="w-7 h-7 rounded-full bg-white/90 hover:bg-slate-100 border border-slate-200/80 text-slate-500 text-xs font-bold cursor-pointer"
              [attr.aria-label]="'leaderboard.closeAria' | translate"
            >
              ✕
            </button>
          </div>
        </div>

        <!-- Search Input -->
        <div class="px-3.5 py-2 border-b border-slate-200/50 shrink-0">
          <input
            type="search"
            [value]="searchTerm()"
            (input)="searchTerm.set($any($event.target).value)"
            [placeholder]="'leaderboard.searchPlaceholder' | translate"
            class="w-full px-3 py-1.5 rounded-xl bg-white/85 border border-slate-200/80 text-xs text-slate-700 placeholder:text-slate-400 focus:outline-none focus:border-violet-400"
            [attr.aria-label]="'leaderboard.searchAria' | translate"
          />
        </div>

        <!-- Ranked Painters & Expandable Galleries -->
        <div class="flex-1 overflow-y-auto p-2.5 space-y-2">
          @for (entry of filteredEntries(); track entry.user_id) {
            <div
              class="rounded-2xl bg-white/75 border transition-all overflow-hidden"
              [class.border-violet-400]="state.spotlightUserId() === entry.user_id"
              [class.shadow-md]="state.spotlightUserId() === entry.user_id"
              [class.border-white]="state.spotlightUserId() !== entry.user_id"
            >
              <!-- Painter Row Button -->
              <button
                type="button"
                (click)="onSelectPainter(entry)"
                class="w-full p-3 text-left hover:bg-violet-50/50 transition-colors cursor-pointer"
                [attr.aria-expanded]="state.expandedUserId() === entry.user_id"
              >
                <div class="flex items-center justify-between gap-2 mb-1.5">
                  <div class="flex items-center gap-2 min-w-0">
                    <span
                      class="w-6 h-6 rounded-lg text-[11px] font-extrabold flex items-center justify-center shrink-0"
                      [class.bg-gradient-to-br]="entry.rank === 1"
                      [class.from-violet-500]="entry.rank === 1"
                      [class.to-emerald-400]="entry.rank === 1"
                      [class.text-white]="entry.rank <= 3"
                      [class.bg-teal-500]="entry.rank === 2"
                      [class.bg-purple-400]="entry.rank === 3"
                      [class.bg-slate-200/80]="entry.rank > 3"
                      [class.text-slate-700]="entry.rank > 3"
                    >
                      {{ entry.rank }}
                    </span>
                    <span
                      class="w-2.5 h-2.5 rounded-full shrink-0 border border-white shadow-sm"
                      [style.background-color]="entry.badge_color"
                    ></span>
                    <span class="text-xs font-bold text-slate-800 truncate">{{ entry.username }}</span>
                    @if (state.currentUser()?.id === entry.user_id) {
                      <span class="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 text-[9px] font-bold uppercase">
                        {{ 'leaderboard.you' | translate }}
                      </span>
                    }
                  </div>

                  <span class="text-[11px] font-mono font-bold text-violet-700 shrink-0">
                    {{ state.formatInk(entry.total_ink) }}
                  </span>
                </div>

                <!-- Proportional Progress Bar -->
                <div class="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden mb-1.5">
                  <div
                    class="h-full rounded-full bg-gradient-to-r from-violet-500 via-teal-400 to-emerald-400 transition-all duration-500"
                    [style.width.%]="barPercent(entry.total_ink)"
                  ></div>
                </div>

                <div class="flex items-center justify-between text-[10px] text-slate-500 font-medium">
                  <span>
                    {{ entry.drawing_count }} {{ (entry.drawing_count === 1 ? 'leaderboard.drawingSingular' : 'leaderboard.drawingPlural') | translate }}
                    @if (entry.total_seconds > 0) {
                      <span> • ⏱ {{ state.formatDuration(entry.total_seconds) }}</span>
                    }
                  </span>
                  <span class="text-violet-600 font-semibold">
                    {{ (state.expandedUserId() === entry.user_id ? 'leaderboard.hideArt' : 'leaderboard.viewArt') | translate }}
                  </span>
                </div>
              </button>

              <!-- Expanded Gallery of Completed Drawings by This Painter -->
              @if (state.expandedUserId() === entry.user_id) {
                <div class="px-2.5 pb-2.5 pt-1 border-t border-slate-200/60 bg-slate-50/60 space-y-1.5">
                  @for (d of drawingsFor(entry.user_id); track d.id) {
                    <div
                      class="rounded-xl p-2 bg-white/90 border transition-all"
                      [class.border-violet-400]="state.spotlightDrawingId() === d.id"
                      [class.border-slate-200/80]="state.spotlightDrawingId() !== d.id"
                    >
                      <div class="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          (click)="state.locateDrawing(d)"
                          class="flex-1 text-left cursor-pointer min-w-0"
                        >
                          <div class="text-xs font-bold text-slate-800 truncate">"{{ d.title }}"</div>
                          @if (d.caption) {
                            <div class="text-[10px] text-slate-500 truncate">{{ d.caption }}</div>
                          }
                          <div class="flex flex-wrap items-center gap-1.5 mt-1 text-[10px] font-mono text-slate-500">
                            @if (d.active_seconds > 0) {
                              <span>⏱ {{ state.formatDuration(d.active_seconds) }}</span>
                            }
                            <span>{{ state.formatInk(d.ink_length) }}</span>
                            @if (d.top_colors && d.top_colors.length > 0) {
                              <span class="inline-flex items-center gap-0.5 ml-1">
                                @for (c of d.top_colors; track c) {
                                  <span
                                    class="w-2.5 h-2.5 rounded-full border border-white shadow-sm"
                                    [style.background-color]="c"
                                  ></span>
                                }
                              </span>
                            }
                          </div>
                        </button>

                        <div class="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            (click)="state.locateDrawing(d)"
                            class="px-2 py-1 rounded-lg bg-violet-100 hover:bg-violet-200 text-violet-700 text-[10px] font-bold cursor-pointer"
                            [title]="'leaderboard.locateTitle' | translate"
                          >
                            {{ 'leaderboard.locate' | translate }}
                          </button>
                          @if (canDelete(d)) {
                            <button
                              type="button"
                              (click)="confirmDeleteDrawing(d)"
                              class="px-1.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-bold cursor-pointer"
                              [title]="'leaderboard.deleteTitle' | translate"
                            >
                              🗑
                            </button>
                          }
                        </div>
                      </div>
                    </div>
                  }

                  @if (state.currentUser()?.role === 'admin' && state.currentUser()?.id !== entry.user_id) {
                    <button
                      type="button"
                      (click)="banUser(entry)"
                      class="w-full mt-1 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-bold cursor-pointer"
                    >
                      {{ 'leaderboard.banUser' | translate: { username: entry.username } }}
                    </button>
                  }
                </div>
              }
            </div>
          } @empty {
            <div class="p-6 text-center text-xs text-slate-500">
              {{ 'leaderboard.empty' | translate }}
            </div>
          }
        </div>
      </aside>
    }
  `,
})
export class CanvasLeaderboardComponent {
  readonly state = inject(CanvasStateService);
  private readonly i18n = inject(I18nService);
  readonly searchTerm = signal<string>('');

  readonly topInk = computed(() => {
    const [leader] = this.state.leaderboard();
    return leader ? Math.max(1, leader.total_ink) : 1;
  });

  readonly filteredEntries = computed(() => {
    const q = this.searchTerm().trim().toLowerCase();
    const list = this.state.leaderboard();
    if (!q) return list;
    return list.filter((e) => e.username.toLowerCase().includes(q));
  });

  isMobileHalf(): boolean {
    return typeof window !== 'undefined' && window.innerWidth < 768 && this.state.mobileSheetSnap() === 'half';
  }

  toggleMobileSnap(): void {
    this.state.mobileSheetSnap.update((m) => (m === 'half' ? 'full' : 'half'));
  }

  barPercent(ink: number): number {
    return Math.max(6, Math.min(100, (ink / this.topInk()) * 100));
  }

  drawingsFor(userId: number): CanvasDrawing[] {
    return this.state.drawingsByUser().get(userId) ?? [];
  }

  onSelectPainter(entry: LeaderboardEntry): void {
    const curExpanded = this.state.expandedUserId();
    if (curExpanded === entry.user_id) {
      this.state.expandedUserId.set(null);
      return;
    }
    this.state.expandedUserId.set(entry.user_id);
    this.state.locateUserAll(entry.user_id);
  }

  canDelete(d: CanvasDrawing): boolean {
    const u = this.state.currentUser();
    if (!u) return false;
    return u.id === d.user_id || u.role === 'admin';
  }

  async confirmDeleteDrawing(d: CanvasDrawing): Promise<void> {
    if (window.confirm(this.i18n.t('leaderboard.confirmDelete', { title: d.title }))) {
      await this.state.deleteCompletedDrawing(d.id);
    }
  }

  async banUser(entry: LeaderboardEntry): Promise<void> {
    if (window.confirm(this.i18n.t('leaderboard.confirmBan', { username: entry.username }))) {
      await this.state.adminBanUser(entry.user_id);
    }
  }
}
