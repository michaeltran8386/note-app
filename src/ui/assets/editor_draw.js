/**
 * NoteLocal 120Hz Vector Ink & Drawing Canvas Module (Classic IIFE)
 * - Coalesced PointerEvents + Pressure + Quadratic Bezier Smoothing
 * - Tools: Pen, Highlighter, Line, Arrow, Rect, Circle, Stroke Eraser
 * - Grid Modes: Dots / Graph / Solid
 * - AI Sketch-to-Markdown/Mermaid Recognition (Local Ollama & Cloud Vision)
 * - Synced Inline .block-drawing storage via Base64 vector strokes + PNG asset
 */
(function(global) {
    "use strict";

    function utf8ToBase64(str) {
        const bytes = new TextEncoder().encode(str);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) {
            bin += String.fromCharCode(bytes[i]);
        }
        return btoa(bin);
    }

    function base64ToUtf8(b64) {
        if (!b64) return "";
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
            bytes[i] = bin.charCodeAt(i);
        }
        return new TextDecoder().decode(bytes);
    }

    function pointToSegmentDistSq(px, py, ax, ay, bx, by) {
        const dx = bx - ax;
        const dy = by - ay;
        const lenSq = dx * dx + dy * dy;
        if (lenSq === 0) {
            const ex = px - ax;
            const ey = py - ay;
            return ex * ex + ey * ey;
        }
        let t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const projX = ax + t * dx;
        const projY = ay + t * dy;
        const fx = px - projX;
        const fy = py - projY;
        return fx * fx + fy * fy;
    }

    function hitTestStroke(stroke, x, y, radius) {
        if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return false;
        const tol = radius + Math.max(4, (stroke.width || 3) * 0.75);
        const tolSq = tol * tol;

        if (stroke.tool === "rect" && stroke.points.length >= 2) {
            const p0 = stroke.points[0];
            const p1 = stroke.points[stroke.points.length - 1];
            const minX = Math.min(p0.x, p1.x);
            const maxX = Math.max(p0.x, p1.x);
            const minY = Math.min(p0.y, p1.y);
            const maxY = Math.max(p0.y, p1.y);
            const edges = [
                [minX, minY, maxX, minY],
                [maxX, minY, maxX, maxY],
                [maxX, maxY, minX, maxY],
                [minX, maxY, minX, minY]
            ];
            return edges.some(([ax, ay, bx, by]) => pointToSegmentDistSq(x, y, ax, ay, bx, by) <= tolSq);
        }

        if (stroke.tool === "circle" && stroke.points.length >= 2) {
            const p0 = stroke.points[0];
            const p1 = stroke.points[stroke.points.length - 1];
            const cx = (p0.x + p1.x) / 2;
            const cy = (p0.y + p1.y) / 2;
            const rx = Math.max(4, Math.abs(p1.x - p0.x) / 2);
            const ry = Math.max(4, Math.abs(p1.y - p0.y) / 2);
            const normDist = Math.hypot((x - cx) / rx, (y - cy) / ry);
            const edgePx = Math.abs(normDist - 1) * Math.min(rx, ry);
            return edgePx <= tol;
        }

        const pts = stroke.points;
        if (pts.length === 1) {
            const dx = x - pts[0].x;
            const dy = y - pts[0].y;
            return dx * dx + dy * dy <= tolSq;
        }
        for (let i = 1; i < pts.length; i++) {
            if (pointToSegmentDistSq(x, y, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y) <= tolSq) {
                return true;
            }
        }
        return false;
    }

    function drawArrowHead(ctx, fromX, fromY, toX, toY, size) {
        const angle = Math.atan2(toY - fromY, toX - fromX);
        const headLen = Math.max(10, size * 3.4);
        ctx.beginPath();
        ctx.moveTo(toX, toY);
        ctx.lineTo(toX - headLen * Math.cos(angle - Math.PI / 6), toY - headLen * Math.sin(angle - Math.PI / 6));
        ctx.moveTo(toX, toY);
        ctx.lineTo(toX - headLen * Math.cos(angle + Math.PI / 6), toY - headLen * Math.sin(angle + Math.PI / 6));
        ctx.stroke();
    }

    function renderStroke(ctx, stroke) {
        if (!stroke || !Array.isArray(stroke.points) || stroke.points.length === 0) return;
        const pts = stroke.points;
        const tool = stroke.tool || "pen";
        const baseWidth = stroke.width || 3;

        ctx.save();
        ctx.strokeStyle = stroke.color || "#e2e8f0";
        ctx.fillStyle = stroke.color || "#e2e8f0";
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = tool === "highlighter" ? 0.34 : 1;

        if (tool === "line" || tool === "arrow") {
            const p0 = pts[0];
            const p1 = pts[pts.length - 1];
            ctx.lineWidth = baseWidth;
            ctx.beginPath();
            ctx.moveTo(p0.x, p0.y);
            ctx.lineTo(p1.x, p1.y);
            ctx.stroke();
            if (tool === "arrow") {
                drawArrowHead(ctx, p0.x, p0.y, p1.x, p1.y, baseWidth);
            }
            ctx.restore();
            return;
        }

        if (tool === "rect") {
            const p0 = pts[0];
            const p1 = pts[pts.length - 1];
            ctx.lineWidth = baseWidth;
            ctx.strokeRect(p0.x, p0.y, p1.x - p0.x, p1.y - p0.y);
            ctx.restore();
            return;
        }

        if (tool === "circle") {
            const p0 = pts[0];
            const p1 = pts[pts.length - 1];
            const cx = (p0.x + p1.x) / 2;
            const cy = (p0.y + p1.y) / 2;
            const rx = Math.max(1, Math.abs(p1.x - p0.x) / 2);
            const ry = Math.max(1, Math.abs(p1.y - p0.y) / 2);
            ctx.lineWidth = baseWidth;
            ctx.beginPath();
            ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
            return;
        }

        // Pen & Highlighter: smooth Quadratic Bezier midpoint spline
        if (pts.length === 1) {
            ctx.beginPath();
            ctx.arc(pts[0].x, pts[0].y, Math.max(1, baseWidth * 0.5), 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            return;
        }

        const wScale = tool === "highlighter" ? 2.6 : 1;
        if (tool === "highlighter") {
            ctx.lineWidth = baseWidth * wScale;
            ctx.beginPath();
            ctx.moveTo(pts[0].x, pts[0].y);
            for (let i = 1; i < pts.length - 1; i++) {
                const midX = (pts[i].x + pts[i + 1].x) * 0.5;
                const midY = (pts[i].y + pts[i + 1].y) * 0.5;
                ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
            }
            const last = pts[pts.length - 1];
            ctx.lineTo(last.x, last.y);
            ctx.stroke();
        } else {
            let prevX = pts[0].x;
            let prevY = pts[0].y;
            for (let i = 1; i < pts.length - 1; i++) {
                const midX = (pts[i].x + pts[i + 1].x) * 0.5;
                const midY = (pts[i].y + pts[i + 1].y) * 0.5;
                const p = typeof pts[i].p === "number" ? pts[i].p : 0.5;
                ctx.lineWidth = Math.max(1, baseWidth * (0.55 + p * 0.9));
                ctx.beginPath();
                ctx.moveTo(prevX, prevY);
                ctx.quadraticCurveTo(pts[i].x, pts[i].y, midX, midY);
                ctx.stroke();
                prevX = midX;
                prevY = midY;
            }
            const last = pts[pts.length - 1];
            const lp = typeof last.p === "number" ? last.p : 0.5;
            ctx.lineWidth = Math.max(1, baseWidth * (0.55 + lp * 0.9));
            ctx.beginPath();
            ctx.moveTo(prevX, prevY);
            ctx.lineTo(last.x, last.y);
            ctx.stroke();
        }
        ctx.restore();
    }

    function drawBackgroundPattern(ctx, width, height, gridMode, transparentExport) {
        if (!transparentExport) {
            ctx.fillStyle = "#0f172a";
            ctx.fillRect(0, 0, width, height);
        } else {
            ctx.clearRect(0, 0, width, height);
        }
        if (gridMode === "dots") {
            ctx.fillStyle = "rgba(148, 163, 184, 0.28)";
            for (let y = 20; y < height; y += 24) {
                for (let x = 20; x < width; x += 24) {
                    ctx.fillRect(x - 0.8, y - 0.8, 1.8, 1.8);
                }
            }
        } else if (gridMode === "grid") {
            ctx.strokeStyle = "rgba(148, 163, 184, 0.12)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            for (let x = 24; x < width; x += 24) {
                ctx.moveTo(x + 0.5, 0);
                ctx.lineTo(x + 0.5, height);
            }
            for (let y = 24; y < height; y += 24) {
                ctx.moveTo(0, y + 0.5);
                ctx.lineTo(width, y + 0.5);
            }
            ctx.stroke();
        }
    }

    function initNoteLocalDraw(deps) {
        const modal = document.getElementById("draw-modal");
        const canvas = document.getElementById("draw-canvas");
        if (!modal || !canvas || !deps) return;

        const ctx = canvas.getContext("2d");
        const LOGICAL_W = 860;
        const LOGICAL_H = 460;
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = LOGICAL_W * dpr;
        canvas.height = LOGICAL_H * dpr;

        let strokes = [];
        let redoStack = [];
        let activeTool = "pen";
        let activeColor = "#38bdf8";
        let activeWidth = 3;
        let gridMode = "dots";
        let isDrawing = false;
        let activeStroke = null;
        let targetDrawingBlock = null;
        let savedEditorRange = null;

        const btnOpenDraw = document.getElementById("btn-insert-draw");
        const btnCloseDraw = document.getElementById("btn-close-draw");
        const btnCancelDraw = document.getElementById("btn-cancel-draw");
        const btnSaveDraw = document.getElementById("btn-save-draw");
        const btnUndoDraw = document.getElementById("btn-draw-undo");
        const btnRedoDraw = document.getElementById("btn-draw-redo");
        const btnClearDraw = document.getElementById("btn-draw-clear");
        const btnGridToggle = document.getElementById("btn-draw-grid");
        const btnAiRecognize = document.getElementById("btn-draw-ai");
        const statusEl = document.getElementById("draw-ai-status");

        function redrawAll() {
            ctx.save();
            ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
            drawBackgroundPattern(ctx, LOGICAL_W, LOGICAL_H, gridMode, false);
            for (let i = 0; i < strokes.length; i++) {
                renderStroke(ctx, strokes[i]);
            }
            if (activeStroke) {
                renderStroke(ctx, activeStroke);
            }
            ctx.restore();
        }

        function setTool(tool) {
            activeTool = tool;
            modal.querySelectorAll(".draw-tool-btn[data-tool]").forEach(btn => {
                btn.classList.toggle("active", btn.dataset.tool === tool);
            });
            canvas.style.cursor = tool === "eraser" ? "cell" : "crosshair";
        }

        function setColor(color) {
            activeColor = color;
            modal.querySelectorAll(".draw-color-swatch[data-color]").forEach(sw => {
                sw.classList.toggle("active", sw.dataset.color.toLowerCase() === color.toLowerCase());
            });
        }

        function setWidth(w) {
            activeWidth = w;
            modal.querySelectorAll(".draw-width-btn[data-width]").forEach(btn => {
                btn.classList.toggle("active", Number(btn.dataset.width) === w);
            });
        }

        function cycleGridMode() {
            const order = ["dots", "grid", "solid"];
            gridMode = order[(order.indexOf(gridMode) + 1) % order.length];
            if (btnGridToggle) {
                const labels = { dots: "Nền chấm", grid: "Ô vuông", solid: "Nền trơn" };
                btnGridToggle.textContent = labels[gridMode];
            }
            redrawAll();
        }

        function undoStroke() {
            if (strokes.length === 0) return false;
            redoStack.push(strokes.pop());
            redrawAll();
            return true;
        }

        function redoStroke() {
            if (redoStack.length === 0) return false;
            strokes.push(redoStack.pop());
            redrawAll();
            return true;
        }

        function canvasCoords(ev) {
            const rect = canvas.getBoundingClientRect();
            const scaleX = LOGICAL_W / Math.max(1, rect.width);
            const scaleY = LOGICAL_H / Math.max(1, rect.height);
            return {
                x: Math.round(((ev.clientX - rect.left) * scaleX) * 10) / 10,
                y: Math.round(((ev.clientY - rect.top) * scaleY) * 10) / 10,
                p: typeof ev.pressure === "number" && ev.pressure > 0 ? ev.pressure : 0.5
            };
        }

        function applyShapeSnap(p0, p1, shiftKey) {
            if (!shiftKey) return p1;
            const dx = p1.x - p0.x;
            const dy = p1.y - p0.y;
            if (activeTool === "rect" || activeTool === "circle") {
                const side = Math.max(Math.abs(dx), Math.abs(dy));
                return { x: p0.x + (dx >= 0 ? side : -side), y: p0.y + (dy >= 0 ? side : -side), p: p1.p };
            }
            if (activeTool === "line" || activeTool === "arrow") {
                const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
                const len = Math.hypot(dx, dy);
                return { x: p0.x + Math.cos(angle) * len, y: p0.y + Math.sin(angle) * len, p: p1.p };
            }
            return p1;
        }

        function eraseAtPoint(pt) {
            const beforeLen = strokes.length;
            const remain = strokes.filter(s => !hitTestStroke(s, pt.x, pt.y, 10));
            if (remain.length !== beforeLen) {
                strokes = remain;
                redrawAll();
            }
        }

        canvas.addEventListener("pointerdown", (e) => {
            if (e.button !== 0 && e.pointerType === "mouse") return;
            e.preventDefault();
            try { canvas.setPointerCapture(e.pointerId); } catch (_) {}
            isDrawing = true;
            const pt = canvasCoords(e);
            if (activeTool === "eraser") {
                redoStack = [];
                eraseAtPoint(pt);
                return;
            }
            redoStack = [];
            activeStroke = {
                tool: activeTool,
                color: activeColor,
                width: activeWidth,
                points: [pt]
            };
            redrawAll();
        });

        canvas.addEventListener("pointermove", (e) => {
            if (!isDrawing) return;
            const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
            const list = events && events.length > 0 ? events : [e];
            if (activeTool === "eraser") {
                for (let i = 0; i < list.length; i++) {
                    eraseAtPoint(canvasCoords(list[i]));
                }
                return;
            }
            if (!activeStroke) return;
            if (activeTool === "pen" || activeTool === "highlighter") {
                for (let i = 0; i < list.length; i++) {
                    const pt = canvasCoords(list[i]);
                    const prev = activeStroke.points[activeStroke.points.length - 1];
                    if (!prev || Math.hypot(pt.x - prev.x, pt.y - prev.y) >= 1.5) {
                        activeStroke.points.push(pt);
                    }
                }
            } else {
                const rawPt = canvasCoords(list[list.length - 1]);
                const snapped = applyShapeSnap(activeStroke.points[0], rawPt, e.shiftKey);
                activeStroke.points = [activeStroke.points[0], snapped];
            }
            redrawAll();
        });

        function finishStroke(e) {
            if (!isDrawing) return;
            isDrawing = false;
            try { if (e && e.pointerId != null) canvas.releasePointerCapture(e.pointerId); } catch (_) {}
            if (activeStroke && activeStroke.points.length > 0) {
                strokes.push(activeStroke);
                activeStroke = null;
                redrawAll();
            }
        }

        canvas.addEventListener("pointerup", finishStroke);
        canvas.addEventListener("pointercancel", finishStroke);

        function openModal(existingBlock) {
            if (deps.isReadOnly && deps.isReadOnly()) {
                deps.showToast("Tab đang ở chế độ Chỉ xem, không thể chèn bản vẽ.", 2500);
                return;
            }
            targetDrawingBlock = existingBlock || null;
            const sel = window.getSelection();
            if (!targetDrawingBlock && sel && sel.rangeCount > 0 && deps.editor.contains(sel.anchorNode)) {
                savedEditorRange = sel.getRangeAt(0).cloneRange();
            } else {
                savedEditorRange = null;
            }

            strokes = [];
            redoStack = [];
            gridMode = "dots";
            if (existingBlock && existingBlock.dataset.strokesB64) {
                try {
                    const decoded = JSON.parse(base64ToUtf8(existingBlock.dataset.strokesB64));
                    if (Array.isArray(decoded.strokes)) strokes = decoded.strokes;
                    if (decoded.gridMode) gridMode = decoded.gridMode;
                } catch (_) {
                    strokes = [];
                }
            }
            if (btnGridToggle) {
                const labels = { dots: "Nền chấm", grid: "Ô vuông", solid: "Nền trơn" };
                btnGridToggle.textContent = labels[gridMode] || "Nền chấm";
            }
            if (statusEl) statusEl.textContent = "";
            setTool("pen");
            modal.classList.remove("hidden");
            redrawAll();
        }

        function closeModal() {
            isDrawing = false;
            activeStroke = null;
            targetDrawingBlock = null;
            modal.classList.add("hidden");
        }

        function renderPngDataUrl() {
            const off = document.createElement("canvas");
            off.width = LOGICAL_W;
            off.height = LOGICAL_H;
            const octx = off.getContext("2d");
            drawBackgroundPattern(octx, LOGICAL_W, LOGICAL_H, gridMode, false);
            for (let i = 0; i < strokes.length; i++) {
                renderStroke(octx, strokes[i]);
            }
            return off.toDataURL("image/png");
        }

        function createDrawingBlockElement(imgSrc, imgId, strokesB64) {
            const wrap = document.createElement("div");
            wrap.className = "block-drawing";
            wrap.contentEditable = "false";
            wrap.dataset.assetSrc = "";
            wrap.dataset.strokesB64 = strokesB64;

            const bar = document.createElement("div");
            bar.className = "drawing-card-bar";
            const badge = document.createElement("span");
            badge.className = "drawing-card-badge";
            badge.textContent = "Bản vẽ vector";
            const editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "drawing-edit-btn";
            editBtn.title = "Chỉnh sửa bản vẽ";
            editBtn.textContent = "Chỉnh sửa";
            bar.appendChild(badge);
            bar.appendChild(editBtn);

            const img = document.createElement("img");
            img.src = imgSrc;
            img.dataset.imgId = imgId;
            img.className = "drawing-preview-img";
            img.alt = "Bản vẽ vector";
            img.style.width = "100%";

            wrap.appendChild(bar);
            wrap.appendChild(img);
            return { wrap, img };
        }

        function saveDrawingToNote() {
            if (strokes.length === 0) {
                deps.showToast("Canvas đang trống, hãy vẽ ít nhất 1 nét!", 2200);
                return;
            }
            const dataUrl = renderPngDataUrl();
            const payloadJson = JSON.stringify({ v: 1, gridMode: gridMode, strokes: strokes });
            const strokesB64 = utf8ToBase64(payloadJson);
            const imgId = "draw_" + Date.now() + "_" + Math.floor(Math.random() * 10000);

            if (targetDrawingBlock && targetDrawingBlock.parentNode) {
                targetDrawingBlock.dataset.strokesB64 = strokesB64;
                targetDrawingBlock.dataset.assetSrc = "";
                const img = targetDrawingBlock.querySelector("img");
                if (img) {
                    img.dataset.imgId = imgId;
                    img.dataset.assetSrc = "";
                    img.src = dataUrl;
                }
            } else {
                const { wrap } = createDrawingBlockElement(dataUrl, imgId, strokesB64);
                let inserted = false;
                if (savedEditorRange) {
                    const anchorEl = savedEditorRange.startContainer.nodeType === Node.TEXT_NODE
                        ? savedEditorRange.startContainer.parentElement
                        : savedEditorRange.startContainer;
                    const hostBlock = anchorEl?.closest?.("#editor > p, #editor > div:not(.block-code):not(.block-drawing)");
                    if (hostBlock && hostBlock.parentNode === deps.editor) {
                        if (hostBlock.textContent.trim() === "") {
                            hostBlock.replaceWith(wrap);
                        } else {
                            hostBlock.after(wrap);
                        }
                        inserted = true;
                    }
                }
                if (!inserted) {
                    const onlyChild = deps.editor.children.length === 1 ? deps.editor.firstElementChild : null;
                    if (onlyChild && onlyChild.tagName === "P" && onlyChild.textContent.trim() === "") {
                        onlyChild.replaceWith(wrap);
                    } else {
                        deps.editor.appendChild(wrap);
                    }
                }
                if (!wrap.nextElementSibling) {
                    const afterP = document.createElement("p");
                    afterP.innerHTML = "<br>";
                    wrap.after(afterP);
                }
            }

            deps.sendIPC("save_image", {
                img_id: imgId,
                data: dataUrl,
                ext: "png",
                tab_id: deps.getCurrentTabId()
            });
            deps.triggerSave();
            closeModal();
            deps.showToast("Đã lưu bản vẽ vector vào ghi chú!", 2500);
        }

        async function recognizeDrawingWithAI() {
            if (strokes.length === 0) {
                deps.showToast("Hãy vẽ sơ đồ hoặc chữ viết tay trước khi nhờ AI nhận diện!", 2500);
                return;
            }
            const cfg = deps.getAIConfig();
            if (!cfg || cfg.provider === "off") {
                deps.showToast("Trợ lý AI đang tắt. Hãy bật trong Cài đặt để dùng tính năng nhận diện hình vẽ!", 3000);
                return;
            }
            if (statusEl) statusEl.textContent = "AI đang phân tích hình vẽ...";
            if (btnAiRecognize) btnAiRecognize.disabled = true;

            const dataUrl = renderPngDataUrl();
            const url = cfg.provider === "local"
                ? `${cfg.localUrl.replace(/\/+$/, "")}/chat/completions`
                : `${cfg.cloudUrl.replace(/\/+$/, "")}/chat/completions`;
            const model = cfg.provider === "local" ? cfg.localModel : cfg.cloudModel;
            const headers = { "Content-Type": "application/json" };
            if (cfg.provider === "cloud" && cfg.cloudKey) {
                headers["Authorization"] = `Bearer ${cfg.cloudKey}`;
            }

            let timeoutId;
            try {
                const controller = new AbortController();
                timeoutId = setTimeout(() => controller.abort(), 35000);
                const res = await fetch(url, {
                    method: "POST",
                    headers: headers,
                    body: JSON.stringify({
                        model: model,
                        messages: [
                            {
                                role: "system",
                                content: "Bạn là trợ lý OCR và phân tích sơ đồ cho NoteLocal. Nếu hình là sơ đồ khối/luồng, hãy chuyển thành đoạn mã Mermaid ```mermaid ... ``` kèm tóm tắt ngắn bằng tiếng Việt. Nếu là chữ viết tay hoặc phác thảo ghi chú, hãy chép lại sạch sẽ thành văn bản/bullet Markdown."
                            },
                            {
                                role: "user",
                                content: [
                                    { type: "text", text: "Hãy nhận diện và chuyển đổi bản vẽ này thành văn bản hoặc sơ đồ Mermaid:" },
                                    { type: "image_url", image_url: { url: dataUrl } }
                                ]
                            }
                        ],
                        temperature: 0.3
                    }),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);
                if (!res.ok) {
                    const errTxt = await res.text();
                    throw new Error(`HTTP ${res.status}: ${errTxt.slice(0, 120)}`);
                }
                const data = await res.json();
                const content = data.choices?.[0]?.message?.content?.trim();
                if (!content) throw new Error("AI trả về rỗng.");

                // Lưu bản vẽ kèm chèn kết quả AI ngay bên dưới trong note
                saveDrawingToNote();
                const resP = document.createElement("p");
                resP.textContent = content;
                deps.editor.appendChild(resP);
                deps.triggerSave();
                deps.showToast("AI đã nhận diện và chèn nội dung vào ghi chú!", 3200);
            } catch (err) {
                if (statusEl) statusEl.textContent = "Lỗi AI: " + (err.message || err);
                deps.showToast("Lỗi AI nhận diện: " + (err.message || err), 4000);
            } finally {
                clearTimeout(timeoutId);
                if (btnAiRecognize) btnAiRecognize.disabled = false;
            }
        }

        // Toolbar bindings
        modal.querySelectorAll(".draw-tool-btn[data-tool]").forEach(btn => {
            btn.addEventListener("click", () => setTool(btn.dataset.tool));
        });
        modal.querySelectorAll(".draw-color-swatch[data-color]").forEach(sw => {
            sw.addEventListener("click", () => setColor(sw.dataset.color));
        });
        modal.querySelectorAll(".draw-width-btn[data-width]").forEach(btn => {
            btn.addEventListener("click", () => setWidth(Number(btn.dataset.width) || 3));
        });

        btnGridToggle?.addEventListener("click", cycleGridMode);
        btnUndoDraw?.addEventListener("click", undoStroke);
        btnRedoDraw?.addEventListener("click", redoStroke);
        btnClearDraw?.addEventListener("click", () => {
            if (strokes.length === 0) return;
            redoStack = strokes.slice().reverse();
            strokes = [];
            redrawAll();
        });
        btnOpenDraw?.addEventListener("click", () => openModal(null));
        btnCloseDraw?.addEventListener("click", closeModal);
        btnCancelDraw?.addEventListener("click", closeModal);
        btnSaveDraw?.addEventListener("click", saveDrawingToNote);
        btnAiRecognize?.addEventListener("click", recognizeDrawingWithAI);

        modal.addEventListener("keydown", (e) => {
            if (modal.classList.contains("hidden")) return;
            if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                closeModal();
            } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "z" && !e.shiftKey) {
                e.preventDefault();
                e.stopPropagation();
                undoStroke();
            } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === "y" || (e.key.toLowerCase() === "z" && e.shiftKey))) {
                e.preventDefault();
                e.stopPropagation();
                redoStroke();
            }
        });

        // Double-click hoặc bấm "Chỉnh sửa" trên .block-drawing trong #editor
        deps.editor.addEventListener("click", (e) => {
            const editBtn = e.target.closest(".drawing-edit-btn");
            if (editBtn) {
                e.preventDefault();
                e.stopPropagation();
                openModal(editBtn.closest(".block-drawing"));
            }
        });

        deps.editor.addEventListener("dblclick", (e) => {
            const block = e.target.closest(".block-drawing");
            if (block) {
                e.preventDefault();
                e.stopPropagation();
                openModal(block);
            }
        });

        // Hook kiểm thử nội bộ (dùng bởi E2E verification)
        global.__NoteLocalDraw = {
            openModal: openModal,
            closeModal: closeModal,
            setTool: setTool,
            setColor: setColor,
            setWidth: setWidth,
            undo: undoStroke,
            redo: redoStroke,
            saveDrawingToNote: saveDrawingToNote,
            hitTestStroke: hitTestStroke,
            getStrokes: () => strokes.slice(),
            addProgrammaticStroke: (stroke) => {
                redoStack = [];
                strokes.push(stroke);
                redrawAll();
            },
            eraseAt: (x, y) => eraseAtPoint({ x, y })
        };
    }

    global.initNoteLocalDraw = initNoteLocalDraw;
})(window);
