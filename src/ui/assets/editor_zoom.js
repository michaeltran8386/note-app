// Editor Content-Only Zoom Module (keeps Topbar fixed at 100%)
(function() {
    window.initNoteLocalZoom = function(notifyFn) {
        const MIN_ZOOM = 0.7;
        const MAX_ZOOM = 2.0;
        const STEP = 0.1;
        let currentZoom = parseFloat(localStorage.getItem("notelocal_editor_zoom") || "1");
        if (Number.isNaN(currentZoom) || currentZoom < MIN_ZOOM || currentZoom > MAX_ZOOM) {
            currentZoom = 1.0;
        }

        function applyZoom(val, announce) {
            currentZoom = Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, val)) * 10) / 10;
            document.documentElement.style.setProperty("--editor-zoom", String(currentZoom));
            try { localStorage.setItem("notelocal_editor_zoom", String(currentZoom)); } catch (_) {}
            if (announce && typeof notifyFn === "function") {
                notifyFn(`Cỡ chữ nội dung: ${Math.round(currentZoom * 100)}%`, 1200);
            }
        }

        applyZoom(currentZoom, false);

        window.addEventListener("wheel", (e) => {
            if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const delta = e.deltaY < 0 ? STEP : -STEP;
                applyZoom(currentZoom + delta, true);
            }
        }, { passive: false });

        window.addEventListener("keydown", (e) => {
            if (!(e.ctrlKey || e.metaKey)) return;
            if (e.key === "=" || e.key === "+" || e.code === "NumpadAdd") {
                e.preventDefault();
                applyZoom(currentZoom + STEP, true);
            } else if (e.key === "-" || e.key === "_" || e.code === "NumpadSubtract") {
                e.preventDefault();
                applyZoom(currentZoom - STEP, true);
            } else if (e.key === "0" || e.code === "Numpad0") {
                e.preventDefault();
                applyZoom(1.0, true);
            }
        });
    };
})();
