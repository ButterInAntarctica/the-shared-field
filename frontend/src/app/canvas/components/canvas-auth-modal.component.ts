import { Component, inject, signal } from '@angular/core';
import { CanvasStateService } from '../canvas-state.service';
import { I18nService } from '../../i18n/i18n.service';
import { TranslatePipe } from '../../i18n/translate.pipe';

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
  imports: [TranslatePipe],
  template: `
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-sm overflow-y-auto"
      role="dialog"
      aria-modal="true"
      [attr.aria-label]="'auth.dialogAria' | translate"
      (click)="state.authModalOpen.set(false)"
    >
      <div
        class="ds-studio-glass rounded-3xl p-6 w-full max-w-md bg-white/95 shadow-2xl my-auto"
        (click)="$event.stopPropagation()"
      >
        <div class="flex items-center justify-between mb-3">
          <span class="text-xs font-bold uppercase tracking-wider text-violet-600">
            {{ (step() === 1 ? 'auth.step1Badge' : 'auth.step2Badge') | translate }}
          </span>
          <button
            type="button"
            (click)="state.authModalOpen.set(false)"
            class="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-500 text-sm font-bold cursor-pointer"
            [attr.aria-label]="'auth.closeAria' | translate"
          >
            ✕
          </button>
        </div>

        @if (step() === 1) {
          <h2 class="text-xl font-extrabold text-slate-800 mb-1">{{ 'auth.step1Title' | translate }}</h2>
          <p class="text-xs text-slate-500 mb-4 leading-relaxed">
            {{ 'auth.step1Desc' | translate }}
          </p>

          <div class="space-y-3 mb-5">
            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-auth-email">{{ 'auth.emailLabel' | translate }}</label>
              <input
                id="ds-auth-email"
                type="email"
                autocomplete="email"
                [value]="email()"
                (input)="email.set($any($event.target).value)"
                [placeholder]="'auth.emailPlaceholder' | translate"
                class="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-800 focus:outline-none focus:border-violet-500"
              />
            </div>

            <div>
              <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-auth-name">
                {{ 'auth.nameLabel' | translate }} <span class="font-normal text-slate-400">{{ 'auth.nameHint' | translate }}</span>
              </label>
              <input
                id="ds-auth-name"
                type="text"
                maxlength="20"
                [value]="username()"
                (input)="username.set($any($event.target).value)"
                (keydown.enter)="sendCode()"
                [placeholder]="'auth.namePlaceholder' | translate"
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
            {{ (submitting() ? 'auth.sendingCode' : 'auth.sendCode') | translate }}
          </button>
        } @else {
          <h2 class="text-xl font-extrabold text-slate-800 mb-1">{{ 'auth.step2Title' | translate }}</h2>
          <p class="text-xs text-slate-500 mb-4">
            {{ 'auth.step2Desc' | translate: { email: email(), username: boundUsername() } }}
          </p>

          @if (devPreviewCode()) {
            <div class="mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
              <strong>{{ 'auth.devModeLabel' | translate }}</strong> {{ 'auth.devModeHint' | translate }}
              <span class="font-mono font-extrabold text-sm ml-1">{{ devPreviewCode() }}</span>
            </div>
          }

          <div class="mb-4">
            <label class="block text-xs font-bold text-slate-700 mb-1" for="ds-auth-code">{{ 'auth.codeLabel' | translate }}</label>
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
              {{ 'auth.back' | translate }}
            </button>
            <button
              type="button"
              [disabled]="submitting()"
              (click)="confirmCode()"
              class="flex-1 min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-sm font-bold shadow-md cursor-pointer"
            >
              {{ (submitting() ? 'auth.verifying' : 'auth.verifyAndPaint') | translate }}
            </button>
          </div>
        }
      </div>
    </div>
  `,
})
export class CanvasAuthModalComponent {
  readonly state = inject(CanvasStateService);
  private readonly i18n = inject(I18nService);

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
      this.errorMsg.set(this.i18n.t('auth.errMissingEmail'));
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
      this.errorMsg.set(err instanceof Error ? err.message : this.i18n.t('auth.errSendFailed'));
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
      this.errorMsg.set(err instanceof Error ? err.message : this.i18n.t('auth.errVerifyFailed'));
    } finally {
      this.submitting.set(false);
    }
  }
}
