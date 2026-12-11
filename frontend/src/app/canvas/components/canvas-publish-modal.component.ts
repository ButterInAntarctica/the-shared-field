import { Component, inject, signal } from '@angular/core';
import { CanvasStateService } from '../canvas-state.service';

/**
 * Finish & Publish Artwork Dialog (`<app-canvas-publish-modal>`).
 * Summarizes the active session's elapsed time, stroke count, and ink distance,
 * collects an optional title and viewer note, and commits the drawing as a
 * completed entry on the Leaderboard.
 */
@Component({
  selector: 'app-canvas-publish-modal',
  standalone: true,
  template: `
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/35 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Finish and publish drawing"
      (click)="state.publishModalOpen.set(false)"
    >
      <div
        class="ds-studio-glass rounded-3xl p-6 w-full max-w-md bg-white/95 shadow-2xl"
        (click)="$event.stopPropagation()"
      >
        <div class="flex items-center justify-between mb-3">
          <span class="text-xs font-bold uppercase tracking-wider text-violet-600">Finish &amp; Publish</span>
          <button
            type="button"
            (click)="state.publishModalOpen.set(false)"
            class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 font-bold text-sm cursor-pointer"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        <h2 class="text-xl font-extrabold text-slate-800 mb-1">Name Your Artwork</h2>
        <p class="text-xs text-slate-500 mb-4">
          Completed pieces are locked on the field so visitors can locate them from the leaderboard and view your time spent.
        </p>

        @if (state.activeDrawing(); as draft) {
          <div class="grid grid-cols-3 gap-2 mb-4">
            <div class="rounded-2xl bg-violet-50/80 border border-violet-100 p-2.5 text-center">
              <div class="text-[10px] font-semibold uppercase text-violet-500">Time</div>
              <div class="text-sm font-mono font-bold text-slate-800">{{ state.formatDuration(state.elapsedSeconds()) }}</div>
            </div>
            <div class="rounded-2xl bg-teal-50/80 border border-teal-100 p-2.5 text-center">
              <div class="text-[10px] font-semibold uppercase text-teal-600">Strokes</div>
              <div class="text-sm font-mono font-bold text-slate-800">{{ draft.stroke_count }}</div>
            </div>
            <div class="rounded-2xl bg-emerald-50/80 border border-emerald-100 p-2.5 text-center">
              <div class="text-[10px] font-semibold uppercase text-emerald-600">Ink</div>
              <div class="text-sm font-mono font-bold text-slate-800">{{ state.formatInk(draft.ink_length) }}</div>
            </div>
          </div>
        }

        <div class="space-y-3 mb-5">
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-drawing-title">
              Title <span class="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="ds-drawing-title"
              type="text"
              maxlength="80"
              [value]="title()"
              (input)="title.set($any($event.target).value)"
              placeholder="e.g., Starry Lighthouse"
              class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-drawing-caption">
              Note for viewers <span class="font-normal text-slate-400">(optional)</span>
            </label>
            <input
              id="ds-drawing-caption"
              type="text"
              maxlength="140"
              [value]="caption()"
              (input)="caption.set($any($event.target).value)"
              placeholder="e.g., Sketched on mobile!"
              class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-violet-500"
            />
          </div>
        </div>

        @if (errorMsg()) {
          <p class="text-xs font-semibold text-rose-600 mb-3">{{ errorMsg() }}</p>
        }

        <div class="flex items-center gap-2">
          <button
            type="button"
            (click)="state.publishModalOpen.set(false)"
            class="flex-1 min-h-[44px] rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
          >
            Keep Painting
          </button>
          <button
            type="button"
            [disabled]="submitting()"
            (click)="publish()"
            class="flex-1 min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-xs font-bold shadow-md cursor-pointer"
          >
            {{ submitting() ? 'Publishing...' : 'Publish to Leaderboard' }}
          </button>
        </div>
      </div>
    </div>
  `,
})
export class CanvasPublishModalComponent {
  readonly state = inject(CanvasStateService);
  readonly title = signal<string>('');
  readonly caption = signal<string>('');
  readonly submitting = signal<boolean>(false);
  readonly errorMsg = signal<string | null>(null);

  async publish(): Promise<void> {
    this.errorMsg.set(null);
    this.submitting.set(true);
    try {
      const ok = await this.state.finishDrawing(this.title(), this.caption());
      if (!ok) {
        this.errorMsg.set('Paint at least 3 strokes before publishing.');
      }
    } finally {
      this.submitting.set(false);
    }
  }
}
