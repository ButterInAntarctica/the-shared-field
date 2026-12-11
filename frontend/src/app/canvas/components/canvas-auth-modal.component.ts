import { Component, inject, signal } from '@angular/core';
import { CanvasStateService } from '../canvas-state.service';

/**
 * 2-Step Verified Email Authentication Modal (`<app-canvas-auth-modal>`).
 *
 * Replaces the legacy shared password gate:
 *  - Step 1: Collects Email + Painter Name (enforced 1:1 permanently on the server).
 *            Note: No hidden honeypot `<input>` is rendered, as browser autofill can
 *            mistakenly populate hidden text inputs next to email fields.
 *  - Step 2: Verifies the 6-digit OTP emailed via Hostinger SMTP (or shown in a
 *            local dev banner when running on localhost with empty SMTP credentials).
 */
@Component({
  selector: 'app-canvas-auth-modal',
  standalone: true,
  template: `
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Painter account verification"
      (click)="state.authModalOpen.set(false)"
    >
      <div
        class="ds-studio-glass rounded-3xl p-6 w-full max-w-md bg-white/95 shadow-2xl my-auto"
        (click)="$event.stopPropagation()"
      >
        <div class="flex items-center justify-between mb-3">
          <span class="text-xs font-bold uppercase tracking-wider text-violet-600">
            {{ step() === 1 ? 'Step 1 of 2 • Painter Identity' : 'Step 2 of 2 • Verify Code' }}
          </span>
          <button
            type="button"
            (click)="state.authModalOpen.set(false)"
            class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 text-sm font-bold cursor-pointer"
            aria-label="Close"
          >
            ✕
          </button>
        </div>

        @if (step() === 1) {
          <h2 class="text-xl font-extrabold text-slate-800 mb-1">Claim Your Painter Name</h2>
          <p class="text-xs text-slate-500 mb-4 leading-relaxed">
            Each email is permanently bound <strong>1:1</strong> to one painter name to prevent impersonation &amp; spam. Your email is <strong>never</strong> shown publicly.
          </p>

          <div class="space-y-3 mb-5">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-auth-email">Email Address</label>
              <input
                id="ds-auth-email"
                type="email"
                autocomplete="email"
                [value]="email()"
                (input)="email.set($any($event.target).value)"
                placeholder="you@example.com"
                class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-auth-name">
                Painter Name <span class="font-normal text-slate-400">(for leaderboard)</span>
              </label>
              <input
                id="ds-auth-name"
                type="text"
                maxlength="20"
                [value]="username()"
                (input)="username.set($any($event.target).value)"
                (keydown.enter)="sendCode()"
                placeholder="e.g., StarryAlex"
                class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-violet-500"
              />
            </div>
          </div>

          @if (errorMsg()) {
            <p class="text-xs font-semibold text-rose-600 mb-3">{{ errorMsg() }}</p>
          }

          <button
            type="button"
            [disabled]="submitting()"
            (click)="sendCode()"
            class="w-full min-h-[44px] rounded-2xl bg-violet-600 hover:bg-violet-700 disabled:opacity-60 text-white text-sm font-bold shadow-md cursor-pointer"
          >
            {{ submitting() ? 'Sending Verification Code...' : 'Send 6-Digit Code' }}
          </button>
        } @else {
          <h2 class="text-xl font-extrabold text-slate-800 mb-1">Check Your Inbox</h2>
          <p class="text-xs text-slate-500 mb-4">
            We sent a 6-digit code to <strong class="text-slate-700">{{ email() }}</strong> for painter
            <strong class="text-violet-700">{{ boundUsername() }}</strong>.
          </p>

          @if (devPreviewCode()) {
            <div class="mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <strong>Local Dev Mode (SMTP unconfigured):</strong> Use verification code
              <span class="font-mono font-extrabold text-sm ml-1">{{ devPreviewCode() }}</span>
            </div>
          }

          <div class="mb-4">
            <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-auth-code">6-Digit Code</label>
            <input
              id="ds-auth-code"
              type="text"
              inputmode="numeric"
              autocomplete="one-time-code"
              maxlength="6"
              [value]="code()"
              (input)="code.set($any($event.target).value)"
              (keydown.enter)="confirmCode()"
              placeholder="123456"
              class="w-full px-4 py-3 rounded-xl bg-white border border-slate-200 text-center text-xl font-mono font-bold tracking-[0.35em] text-slate-800 focus:outline-none focus:border-violet-500"
            />
          </div>

          @if (errorMsg()) {
            <p class="text-xs font-semibold text-rose-600 mb-3">{{ errorMsg() }}</p>
          }

          <div class="flex items-center gap-2">
            <button
              type="button"
              (click)="backToStep1()"
              class="min-h-[44px] px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
            >
              Back
            </button>
            <button
              type="button"
              [disabled]="submitting()"
              (click)="confirmCode()"
              class="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold shadow-md cursor-pointer"
            >
              {{ submitting() ? 'Verifying...' : 'Verify & Start Painting' }}
            </button>
          </div>
        }
      </div>
    </div>
  `,
})
export class CanvasAuthModalComponent {
  readonly state = inject(CanvasStateService);

  readonly step = signal<1 | 2>(1);
  readonly email = signal<string>('');
  readonly username = signal<string>('');
  readonly code = signal<string>('');
  readonly boundUsername = signal<string>('');
  readonly devPreviewCode = signal<string | null>(null);

  readonly submitting = signal<boolean>(false);
  readonly errorMsg = signal<string | null>(null);

  async sendCode(): Promise<void> {
    if (this.submitting()) return;
    this.errorMsg.set(null);
    if (!this.email().trim()) {
      this.errorMsg.set('Please enter your email address.');
      return;
    }

    this.submitting.set(true);
    try {
      const res = await this.state.requestVerificationCode({
        username: this.username(),
        email: this.email(),
      });
      this.boundUsername.set(res.username);
      this.devPreviewCode.set(res.devPreviewCode ?? null);
      this.step.set(2);
    } catch (err: unknown) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      this.submitting.set(false);
    }
  }

  backToStep1(): void {
    this.step.set(1);
    this.errorMsg.set(null);
  }

  async confirmCode(): Promise<void> {
    if (this.submitting()) return;
    this.errorMsg.set(null);
    this.submitting.set(true);
    try {
      await this.state.verifyCode(this.email(), this.code());
    } catch (err: unknown) {
      this.errorMsg.set(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      this.submitting.set(false);
    }
  }
}
