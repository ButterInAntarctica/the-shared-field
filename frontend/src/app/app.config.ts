import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';

/**
 * Root Angular application configuration.
 * Angular 22 defaults to zoneless change detection driven directly by Signals,
 * keeping high-frequency canvas pointer interactions free of Zone.js overhead.
 */
export const appConfig: ApplicationConfig = {
  providers: [provideBrowserGlobalErrorListeners()],
};
