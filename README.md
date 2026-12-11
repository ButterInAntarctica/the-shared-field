# The Shared Field — Collaborative Spatial Drawing Studio

[![Frontend CI](https://github.com/ButterInAntarctica/the-shared-field/actions/workflows/ci.yml/badge.svg)](https://github.com/ButterInAntarctica/the-shared-field/actions/workflows/ci.yml)

**The Shared Field** is a collaborative, infinite-canvas drawing application built with **Angular 22** (Signals, Standalone Components, Angular Elements), **TypeScript**, **Vitest**, and a **PHP / MySQL** backend. Painters claim a persistent artist identity via 2-step email verification, draw on a shared world-space canvas protected from overlap by a spatial hash grid, and publish finished pieces to a live leaderboard.

---

## Key Features

- **Infinite Pan & Zoom Canvas (`<app-canvas-studio>`)**: Smooth HiDPI (`devicePixelRatio`) rendering, mouse wheel zoom, desktop keyboard shortcuts (`B`, `E`, `H`, `L`, `Ctrl/Cmd+Z`), and multi-touch pinch-zoom + two-finger pan on mobile.
- **Spatial Territory Guard (`StrokeSpatialGrid`)**: Indexes strokes into `256×256` world-space buckets to prevent drawing over another painter's artwork while keeping own-stroke vector erasing fast.
- **Live Sync, Undo & Session Timer (`CanvasStateService`)**: Polls incremental deltas (`after_id`), supports compact 9-element `strokeTuples`, queues stroke batches, auto-pauses the drawing timer after 45 seconds of inactivity, and tracks session undo batches.
- **2-Step Verified Email Authentication**: Binds email addresses 1:1 to a painter name with 6-digit OTP verification (`canvas_api.php`).
- **Responsive Mobile & Desktop UI**: Desktop right drawer and mobile snap bottom sheet (`44dvh` / `78dvh`) for the Leaderboard, spotlight camera fly-to tours, floating bottom thumb dock with safe-area padding, and toast/notice banners.
- **Runtime Internationalization (EN / ES / DE)**: Live topbar language switcher translating UI controls, placeholders, accessibility labels, modals, notices, and localized numbers (`Intl.NumberFormat`) across **English**, **Spanish**, and **German**.

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Angular 22 (`@angular/core`, `@angular/elements`), TypeScript 6, RxJS, Tailwind-style utility classes |
| **Testing** | Vitest 4, `jsdom`, Angular `TestBed` (`@angular/build:unit-test`) |
| **Backend** | PHP (`auth.php`, `canvas.php`, `canvas_api.php`, `canvas_schema.php`), MySQL |
| **CI/CD** | GitHub Actions (`.github/workflows/ci.yml`) |

---

## Project Structure

```text
angular_app_codebase/
├── .github/
│   └── workflows/
│       └── ci.yml                       # Automated test & build CI on push / PR
├── backend/
│   ├── auth.php                         # Session & authentication helpers
│   ├── canvas.php                       # Host PHP entry page mounting <ds-canvas-studio>
│   ├── canvas_api.php                   # JSON API (bootstrap, sync, strokes, OTP, publish)
│   ├── canvas_schema.php                # Database schema setup helper
│   ├── db.example.php                   # Template database config (copy to db.php)
│   ├── mail_config.example.php          # Template SMTP config (copy to mail_config.php)
│   └── sql/
│       ├── reassign_legacy_leaderboard.sql
│       └── upgrade_paintingMDB.sql
├── frontend/
│   ├── angular.json                     # Build, serve, and Vitest unit-test config
│   ├── package.json
│   ├── tsconfig.json / tsconfig.app.json / tsconfig.spec.json
│   └── src/
│       ├── main.ts                      # Registers <ds-canvas-studio> Angular Element
│       ├── styles.css
│       └── app/
│           ├── app.config.ts
│           ├── i18n/
│           │   ├── translations.ts      # EN / ES / DE dictionaries
│           │   ├── i18n.service.ts      # Signal-driven locale state & Intl formatting
│           │   ├── i18n.service.spec.ts
│           │   └── translate.pipe.ts    # Standalone template translation pipe
│           └── canvas/
│               ├── canvas.models.ts     # Strong TypeScript interfaces & union types
│               ├── spatial-guard.ts     # Spatial hash grid, segment math & bounds helpers
│               ├── spatial-guard.spec.ts
│               ├── canvas-state.service.ts
│               ├── canvas-state.service.spec.ts
│               ├── canvas-studio.component.ts / .html / .css
│               └── components/
│                   ├── canvas-topbar.component.ts (+ .spec.ts)
│                   ├── canvas-dock.component.ts (+ .spec.ts)
│                   ├── canvas-leaderboard.component.ts (+ .spec.ts)
│                   ├── canvas-auth-modal.component.ts (+ .spec.ts)
│                   └── canvas-publish-modal.component.ts
├── .gitignore
└── README.md
```

---

## Local Setup & Running

### 1. Frontend Setup
```bash
cd frontend
npm install
```
*(On Windows PowerShell, if `npm.ps1` is blocked by execution policy, use `npm.cmd` instead of `npm`.)*

- **Development server:**
  ```bash
  npm start
  ```
- **Production Angular Elements bundle** (outputs to `frontend/dist/canvas-bundle`):
  ```bash
  npm run build
  ```

### 2. Backend Setup (PHP / MySQL)
1. Copy `backend/db.example.php` → `backend/db.php` and fill in your MySQL credentials.
2. Copy `backend/mail_config.example.php` → `backend/mail_config.php` and fill in your SMTP settings (or leave blank in local dev mode to use the in-modal preview OTP banner).
3. Apply the SQL scripts in `backend/sql/` (`upgrade_paintingMDB.sql`, `reassign_legacy_leaderboard.sql`) and serve `backend/` via PHP/Apache/Nginx.

---

## Automated Testing

The project uses **Vitest** with **jsdom** via Angular 22's `@angular/build:unit-test` runner:

```bash
cd frontend
npm test -- --watch=false
```

Current test coverage includes **7 test files (27 passing tests)**:
- `spatial-guard.spec.ts`: segment distance math, `computeStrokeBounds`, overlap blocking, `ERASER` ignore behavior, ID deduplication, and own-stroke erasing.
- `canvas-state.service.spec.ts`: initial signal state, `strokeTuples` decoding during `bootstrap()`, overlap blocking, undo batching, `recenterOverview()`, and duration/ink formatting.
- `i18n.service.spec.ts`: key parity across `en`/`es`/`de`, locale switching & `localStorage` persistence, `{{param}}` interpolation, and `Intl.NumberFormat` localization.
- `canvas-topbar.component.spec.ts`, `canvas-dock.component.spec.ts`, `canvas-leaderboard.component.spec.ts`, and `canvas-auth-modal.component.spec.ts`: UI rendering, search filtering, modal validation, active session controls, and live `EN` → `ES` → `DE` switching.

---

## Internationalization (i18n)

Because the app boots as an Angular Element (`<ds-canvas-studio>`) inside PHP pages, translations run dynamically via `I18nService` and `TranslatePipe`:
- Supported locales: **English (`en`)**, **Spanish (`es`)**, and **German (`de`)**.
- Click **`EN` | `ES` | `DE`** in the topbar to switch languages without reloading.
- Selected preferences persist in `localStorage` (`sf_locale`) and sync `document.documentElement.lang` plus localized `Intl.NumberFormat` output.

---

## Modern JavaScript & TypeScript Highlights

- **TypeScript Interfaces & Unions (`canvas.models.ts`)**: `CanvasUser`, `CanvasStroke`, `CanvasDrawing`, `LeaderboardEntry`, `ToolMode`, `CameraTarget`, and `StrokeBounds`.
- **Array Prototype Methods**: `.map()`, `.filter()`, `.find()`, `.findIndex()`, `.slice()`, and `Array.from()` across leaderboard filtering, tuple decoding, undo stack management, and stroke sync.
- **Destructuring & Rest Parameters**:
  - Tuple array destructuring (`([id, user_id, ...]) => ...`) and object destructuring with defaults in `CanvasStateService.bootstrap()` and `syncIncremental()`.
  - Rest parameters (`...strokes`, `...ids`, `...targets`) and `[first, ...remaining]` destructuring in `computeStrokeBounds()`, `StrokeSpatialGrid.insertMany()`, `clearIntervals()`, and `eraseSpecificStrokes()`.
  - Parameter & array destructuring in `CanvasStudioComponent.measurePinch()` and `CanvasLeaderboardComponent.topInk`.
