import { Component, inject, signal } from '@angular/core';
import { CanvasStateService } from '../canvas-state.service';
import { TranslatePipe } from '../../i18n/translate.pipe';

/**
 * Thumb-friendly bottom floating dock (`<app-canvas-dock>`).
 *
 * Uses `env(safe-area-inset-bottom)` so mobile browser gesture bars never overlap
 * buttons. Switches between:
 *  - Explore Mode: "+ Start New Drawing" (or "Verify Email to Paint") + "Fit Field"
 *  - Active Drawing Mode: Draw / My Eraser / Pan pills, quick swatches + color picker,
 *    brush size slider (1–40px), Undo, Finish, and inline Discard confirmation.
 */
@Component({
  selector: 'app-canvas-dock',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <div
      class="fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pointer-events-none"
      style="padding-bottom: max(14px, env(safe-area-inset-bottom));"
    >
      <div class="ds-studio-glass rounded-3xl px-3 py-2.5 flex flex-wrap items-center justify-center gap-2 max-w-[96vw] pointer-events-auto">
        @if (!state.isDrawingSessionActive()) {
          <!-- Explore Mode Controls -->
          @if (state.currentUser()) {
            <button
              type="button"
              (click)="state.startDrawingSession()"
              class="min-h-[44px] px-4 py-2 rounded-2xl bg-violet-600 hover:bg-violet-700 text-white text-xs sm:text-sm font-bold shadow-md hover:shadow-lg transition-all cursor-pointer flex items-center gap-2"
            >
              <span>{{ 'dock.startNewDrawing' | translate }}</span>
            </button>
          } @else {
            <button
              type="button"
              (click)="state.authModalOpen.set(true)"
              class="min-h-[44px] px-4 py-2 rounded-2xl bg-violet-600 hover:bg-violet-700 text-white text-xs sm:text-sm font-bold shadow-md transition-all cursor-pointer"
            >
              {{ 'dock.verifyToPaint' | translate }}
            </button>
          }

          <button
            type="button"
            (click)="state.recenterOverview()"
            class="min-h-[44px] px-3.5 py-2 rounded-2xl bg-white/85 hover:bg-white text-slate-700 text-xs font-semibold border border-slate-200/80 cursor-pointer"
          >
            {{ 'dock.fitField' | translate }}
          </button>

          <span class="hidden sm:inline text-[11px] text-slate-500 px-2">
            {{ 'dock.exploreHint' | translate }}
          </span>
        } @else {
          <!-- Active Drawing Mode Studio Tools -->
          <div class="flex items-center gap-1 bg-slate-100/90 p-1 rounded-2xl">
            <button
              type="button"
              (click)="state.toolMode.set('draw')"
              class="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer"
              [class.bg-violet-600]="state.toolMode() === 'draw'"
              [class.text-white]="state.toolMode() === 'draw'"
              [class.shadow-sm]="state.toolMode() === 'draw'"
              [class.text-slate-600]="state.toolMode() !== 'draw'"
            >
              {{ 'dock.draw' | translate }}
            </button>
            <button
              type="button"
              (click)="state.toolMode.set('eraser')"
              class="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer"
              [class.bg-amber-500]="state.toolMode() === 'eraser'"
              [class.text-white]="state.toolMode() === 'eraser'"
              [class.shadow-sm]="state.toolMode() === 'eraser'"
              [class.text-slate-600]="state.toolMode() !== 'eraser'"
              [title]="'dock.eraserTitle' | translate"
            >
              {{ 'dock.myEraser' | translate }}
            </button>
            <button
              type="button"
              (click)="state.toolMode.set('pan')"
              class="min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer"
              [class.bg-teal-600]="state.toolMode() === 'pan'"
              [class.text-white]="state.toolMode() === 'pan'"
              [class.shadow-sm]="state.toolMode() === 'pan'"
              [class.text-slate-600]="state.toolMode() !== 'pan'"
            >
              {{ 'dock.pan' | translate }}
            </button>
          </div>

          <!-- Quick Color Swatches + Custom Color Picker -->
          <div class="flex items-center gap-1.5 px-1">
            @for (hex of swatches; track hex) {
              <button
                type="button"
                (click)="selectColor(hex)"
                class="w-7 h-7 rounded-full border-2 transition-transform cursor-pointer shrink-0"
                [style.background-color]="hex"
                [class.border-slate-900]="state.brushColor().toLowerCase() === hex && state.toolMode() === 'draw'"
                [class.scale-110]="state.brushColor().toLowerCase() === hex && state.toolMode() === 'draw'"
                [class.border-white]="state.brushColor().toLowerCase() !== hex"
                [attr.aria-label]="'dock.selectColorAria' | translate: { hex }"
              ></button>
            }
            <label class="relative w-7 h-7 rounded-full overflow-hidden border-2 border-white shadow-sm cursor-pointer shrink-0" [title]="'dock.customColorTitle' | translate">
              <input
                type="color"
                [value]="state.brushColor()"
                (input)="onCustomColor($event)"
                class="absolute inset-0 w-10 h-10 -m-1.5 cursor-pointer"
                [attr.aria-label]="'dock.customColorAria' | translate"
              />
            </label>
          </div>

          <!-- Brush Size Slider -->
          <label class="flex items-center gap-2 px-2 text-xs font-semibold text-slate-600">
            <span class="hidden sm:inline">{{ 'dock.size' | translate }}</span>
            <input
              type="range"
              min="1"
              max="40"
              [value]="state.brushSize()"
              (input)="onSizeChange($event)"
              class="w-20 sm:w-24 accent-violet-600 cursor-pointer"
              [attr.aria-label]="'dock.brushSizeAria' | translate"
            />
            <span class="font-mono text-[11px] w-7 text-slate-700">{{ state.brushSize() }}px</span>
          </label>

          <!-- Undo & Finish / Discard -->
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              (click)="state.undoLastBatch()"
              class="min-h-[38px] px-3 py-1.5 rounded-xl bg-white/90 hover:bg-slate-100 border border-slate-200 text-xs font-semibold text-slate-700 cursor-pointer"
              [title]="'dock.undoTitle' | translate"
            >
              {{ 'dock.undo' | translate }}
            </button>

            <button
              type="button"
              (click)="state.publishModalOpen.set(true)"
              class="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer"
            >
              {{ 'dock.finish' | translate }}
            </button>

            @if (!confirmDiscard()) {
              <button
                type="button"
                (click)="confirmDiscard.set(true)"
                class="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 text-xs font-semibold cursor-pointer"
                [title]="'dock.discardTitle' | translate"
              >
                ✕
              </button>
            } @else {
              <button
                type="button"
                (click)="doDiscard()"
                class="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer"
              >
                {{ 'dock.discardConfirm' | translate }}
              </button>
              <button
                type="button"
                (click)="confirmDiscard.set(false)"
                class="min-h-[38px] px-2 py-1.5 rounded-xl bg-slate-200 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                {{ 'dock.keep' | translate }}
              </button>
            }
          </div>
        }
      </div>
    </div>
  `,
})
export class CanvasDockComponent {
  readonly state = inject(CanvasStateService);
  readonly confirmDiscard = signal<boolean>(false);

  readonly swatches = ['#8b5cf6', '#14b8a6', '#10b981', '#2563eb', '#ec4899', '#f59e0b', '#1e293b'];

  selectColor(hex: string): void {
    this.state.brushColor.set(hex);
    if (this.state.toolMode() === 'eraser') {
      this.state.toolMode.set('draw');
    }
  }

  onCustomColor(e: Event): void {
    const val = (e.target as HTMLInputElement).value;
    this.selectColor(val);
  }

  onSizeChange(e: Event): void {
    const val = parseInt((e.target as HTMLInputElement).value, 10);
    if (!Number.isNaN(val)) {
      this.state.brushSize.set(Math.min(40, Math.max(1, val)));
    }
  }

  async doDiscard(): Promise<void> {
    this.confirmDiscard.set(false);
    await this.state.discardActiveDrawing();
  }
}
