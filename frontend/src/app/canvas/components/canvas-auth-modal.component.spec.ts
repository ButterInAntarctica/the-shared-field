import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CanvasStateService } from '../canvas-state.service';
import { I18nService } from '../../i18n/i18n.service';
import { CanvasAuthModalComponent } from './canvas-auth-modal.component';

describe('CanvasAuthModalComponent', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [CanvasAuthModalComponent],
      providers: [CanvasStateService],
    });
    TestBed.inject(I18nService).setLocale('en');
  });

  it('shows validation error when submitting without an email address', async () => {
    const fixture = TestBed.createComponent(CanvasAuthModalComponent);
    fixture.detectChanges();

    await fixture.componentInstance.sendCode();
    fixture.detectChanges();

    expect(fixture.componentInstance.errorMsg()).toBe('Please enter your email address.');
    expect(fixture.nativeElement.textContent).toContain('Please enter your email address.');
  });

  it('advances to step 2 with boundUsername and devPreviewCode on successful code request', async () => {
    const fixture = TestBed.createComponent(CanvasAuthModalComponent);
    const state = TestBed.inject(CanvasStateService);
    const spy = vi.spyOn(state, 'requestVerificationCode').mockResolvedValueOnce({
      isNewAccount: true,
      username: 'StarryAlex',
      devPreviewCode: '654321',
    });

    const component = fixture.componentInstance;
    component.email.set('alex@example.com');
    component.username.set('StarryAlex');
    await component.sendCode();
    fixture.detectChanges();

    expect(spy).toHaveBeenCalledWith({ username: 'StarryAlex', email: 'alex@example.com' });
    expect(component.step()).toBe(2);
    expect(component.boundUsername()).toBe('StarryAlex');
    expect(fixture.nativeElement.textContent).toContain('654321');
  });
});
