import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { I18nService } from './i18n.service';
import { TRANSLATIONS } from './translations';

describe('I18nService', () => {
  let service: I18nService;
  const store = new Map<string, string>();
  const originalLocalStorage = window.localStorage;

  beforeEach(() => {
    store.clear();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val);
        },
        removeItem: (key: string) => {
          store.delete(key);
        },
      },
    });
    TestBed.configureTestingModule({});
    service = TestBed.inject(I18nService);
    service.setLocale('en');
  });

  afterEach(() => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: originalLocalStorage,
    });
  });

  it('provides complete translation keys across English, Spanish, and German', () => {
    const enKeys = Object.keys(TRANSLATIONS.en).sort();
    expect(Object.keys(TRANSLATIONS.es).sort()).toEqual(enKeys);
    expect(Object.keys(TRANSLATIONS.de).sort()).toEqual(enKeys);
  });

  it('switches locales dynamically, persists choice, and updates document lang', () => {
    service.setLocale('es');
    expect(document.documentElement.lang).toBe('es');
    expect(store.get('sf_locale')).toBe('es');
    expect(service.t('topbar.leaderboard')).toBe('Clasificación');

    service.setLocale('de');
    expect(document.documentElement.lang).toBe('de');
    expect(store.get('sf_locale')).toBe('de');
    expect(service.t('topbar.leaderboard')).toBe('Bestenliste');
  });

  it('interpolates named template parameters and falls back cleanly on unknown keys', () => {
    service.setLocale('de');
    expect(service.t('state.signedInAs', { username: 'Daniel' })).toBe('Angemeldet als Daniel!');
    expect(service.t('nonexistent.translation.key')).toBe('nonexistent.translation.key');
  });

  it('formats numbers according to active locale', () => {
    service.setLocale('en');
    expect(service.formatNumber(1234.5)).toBe('1,234.5');

    service.setLocale('de');
    expect(service.formatNumber(1234.5)).toBe('1.234,5');
  });
});
