/**
 * Application Bootstrap & Custom Element Registration
 *
 * Instead of running as a full-page Angular router SPA, the Canvas Studio is
 * packaged via `@angular/elements` as a standalone Web Component (`<ds-canvas-studio>`).
 * This allows `canvas.php` (hosted on Apache/PHP) to mount the interactive Angular
 * application cleanly with a single `<script type="module">` tag.
 */

import { createApplication } from '@angular/platform-browser';
import { createCustomElement } from '@angular/elements';
import { appConfig } from './app/app.config';
import { CanvasStudioComponent } from './app/canvas/canvas-studio.component';

createApplication(appConfig)
  .then((appRef) => {
    // Guard against duplicate registration if the script is ever evaluated twice
    if (document.querySelector('ds-canvas-studio') && !customElements.get('ds-canvas-studio')) {
      const CanvasStudioElement = createCustomElement(CanvasStudioComponent, {
        injector: appRef.injector,
      });
      customElements.define('ds-canvas-studio', CanvasStudioElement);
    }
  })
  .catch((err) => console.error('Failed to initialize Canvas Studio Angular Element:', err));
