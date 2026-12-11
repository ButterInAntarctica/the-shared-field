import { Injectable, computed, signal } from '@angular/core';
import { SUPPORTED_LOCALES, SupportedLocale, TRANSLATIONS } from './translations';

const STORAGE_KEY = 'sf_locale';

@Injectable({ providedIn: 'root' })
export class I18nService {
  readonly locales = SUPPORTED_LOCALES;
  readonly locale = signal<SupportedLocale>(this.detectInitialLocale());

  readonly intlTag = computed(() => {
    const active = this.locale();
    return this.locales.find((item) => item.code === active)?.intlTag ?? 'en-US';
  });

  constructor() {
    this.syncDocumentLang(this.locale());
  }

  private detectInitialLocale(): SupportedLocale {
    if (typeof window !== 'undefined') {
      try {
        const storage = window.localStorage;
        const stored = typeof storage?.getItem === 'function' ? storage.getItem(STORAGE_KEY) : null;
        if (stored === 'en' || stored === 'es' || stored === 'de') {
          return stored;
        }
      } catch {
        // Ignore storage errors in restricted contexts
      }

      const browserLang = window.navigator?.language?.toLowerCase() ?? '';
      if (browserLang.startsWith('es')) return 'es';
      if (browserLang.startsWith('de')) return 'de';
    }
    return 'en';
  }

  private syncDocumentLang(lang: SupportedLocale): void {
    if (typeof document !== 'undefined' && document.documentElement) {
      document.documentElement.lang = lang;
    }
  }

  setLocale(lang: SupportedLocale): void {
    this.locale.set(lang);
    this.syncDocumentLang(lang);
    if (typeof window !== 'undefined') {
      try {
        const storage = window.localStorage;
        if (typeof storage?.setItem === 'function') {
          storage.setItem(STORAGE_KEY, lang);
        }
      } catch {
        // Ignore storage errors in restricted contexts
      }
    }
  }

  t(key: string, params?: Record<string, string | number>): string {
    const activeDict = TRANSLATIONS[this.locale()] ?? TRANSLATIONS.en;
    let template = activeDict[key] ?? TRANSLATIONS.en[key] ?? key;
    if (params) {
      for (const [paramKey, paramValue] of Object.entries(params)) {
        template = template.replaceAll(`{{${paramKey}}}`, String(paramValue));
      }
    }
    return template;
  }

  formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(this.intlTag(), options).format(value);
  }
}
