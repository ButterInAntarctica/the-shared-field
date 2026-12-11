<?php
/**
 * Entry Shell for The Shared Field (canvas.php)
 *
 * Serves two roles:
 *  1. Forwards any `?action=...` AJAX calls directly to `canvas_api.php` (preserving
 *     backwards compatibility with any bookmarks or legacy fetch URLs).
 *  2. Renders the lightweight HTML5 host page that mounts the Angular Elements
 *     Web Component `<ds-canvas-studio>`, with automatic `filemtime` cache-busting
 *     and a visible fallback error banner if JS fails to load.
 */

if (isset($_GET['action'])) {
    require __DIR__ . '/canvas_api.php';
    exit();
}
$angularVersion = @filemtime(__DIR__ . '/assets/angular/main.js') ?: '1';
?>
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover">
    <title>The Shared Field | Collaborative Painting App</title>
    <link rel="icon" href="/favicon.ico" sizes="48x48">
    <link rel="icon" href="/favicon.svg" type="image/svg+xml">
    <link rel="apple-touch-icon" href="/apple-touch-icon.png">
    <!-- Tailwind Play CDN matches the portfolio's light pastel glassmorphism theme -->
    <script src="https://cdn.tailwindcss.com"></script>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
        html, body {
            margin: 0;
            padding: 0;
            width: 100%;
            height: 100%;
            overflow: hidden;
            /* Prevents mobile pull-to-refresh from interrupting downward canvas strokes */
            overscroll-behavior: none;
            font-family: 'Inter', -apple-system, BlinkMacSystemFont, sans-serif;
            background-color: #fdfbfb;
            color: #334155;
        }
        *:focus-visible {
            outline: 2px solid #8b5cf6;
            outline-offset: 3px;
            border-radius: 6px;
        }
        #ds-canvas-fallback {
            position: fixed;
            inset: 0;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 24px;
            text-align: center;
            color: #475569;
            font-size: 14px;
            font-weight: 600;
            z-index: 5;
        }
    </style>
</head>
<body>
    <!-- Angular Elements Custom Element Root (fallback div is removed by CanvasStudioComponent.ngOnInit) -->
    <ds-canvas-studio>
        <div id="ds-canvas-fallback">Loading The Shared Field...</div>
    </ds-canvas-studio>

    <!-- Surface uncaught module/load errors visibly instead of failing with a silent white page -->
    <script>
        window.addEventListener('error', function (e) {
            var fb = document.getElementById('ds-canvas-fallback');
            if (fb && !customElements.get('ds-canvas-studio')) {
                fb.textContent = 'Canvas studio error: ' + (e.message || 'Could not load script.');
                fb.style.color = '#dc2626';
            }
        });
    </script>
    <script type="module" src="assets/angular/main.js?v=<?php echo $angularVersion; ?>" onerror="var fb=document.getElementById('ds-canvas-fallback');if(fb){fb.textContent='Failed to load assets/angular/main.js — ensure assets/angular/ was uploaded.';fb.style.color='#dc2626';}"></script>
</body>
</html>
