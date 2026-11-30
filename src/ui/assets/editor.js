(function() {
    let currentTabId = "tab_default";
    let tabs = [{ id: "tab_default", title: "Ghi chú mới" }];
    let isPinned = false;
    let saveTimeout = null;
    let pendingImages = [];
    let selectedImage = null;
    const recentlyClosedTabs = [];

    // Theme Dark/Light (bảng màu theo hub-web globals.css)
    function applyTheme(theme) {
        const next = theme === "light" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", next);
        try { localStorage.setItem("notelocal_theme", next); } catch (_) {}
        return next;
    }
    function toggleTheme() {
        const cur = document.documentElement.getAttribute("data-theme") === "light" ? "light" : "dark";
        const next = applyTheme(cur === "light" ? "dark" : "light");
        if (typeof showToast === "function") {
            showToast(next === "light" ? "Đã chuyển sang Giao diện Sáng" : "Đã chuyển sang Giao diện Tối", 2000);
        }
        return next;
    }
    try {
        applyTheme(localStorage.getItem("notelocal_theme") || "dark");
    } catch (_) {
        applyTheme("dark");
    }
    window.toggleNoteLocalTheme = toggleTheme;

    const editorContainer = document.getElementById("editor-container");
    const editor = document.getElementById("editor");
    window.addEventListener("contextmenu", (e) => {
        // Table có menu riêng; editor & input/textarea dùng #editor-context-menu
        if (e.target.closest("table, #table-context-menu, #editor, #editor-container, input, textarea")) return;
        e.preventDefault();
    });

    function collapseCaret(element) {
        element.focus();
        const range = document.createRange();
        range.selectNodeContents(element);
        range.collapse(true);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        selection.collapse(range.startContainer, range.startOffset);
    }
    const tabsList = document.getElementById("tabs-list");
    const btnAddTab = document.getElementById("btn-add-tab");
    const btnPin = document.getElementById("btn-pin");
    const renameModal = document.getElementById("rename-modal");
    const renameInput = document.getElementById("rename-input");
    const btnCancelRename = document.getElementById("btn-cancel-rename");
    const btnConfirmRename = document.getElementById("btn-confirm-rename");
    const resizerBox = document.getElementById("image-resizer-box");
    const resizerHandle = document.querySelector(".resizer-handle.br");
    const sizePills = document.querySelectorAll(".size-pill");
    let renamingTabId = null;

    // Các phần tử UI mới: Tìm tab, Cài đặt, Lightbox ảnh, Toast
    const btnSearchTab = document.getElementById("btn-search-tab");
    const tabSearchModal = document.getElementById("tab-search-modal");
    const tabSearchInput = document.getElementById("tab-search-input");
    const tabSearchResults = document.getElementById("tab-search-results");

    const btnExportUrl = document.getElementById("btn-export-url");

    // Modal Hẹn giờ nhắc việc
    const reminderModal = document.getElementById("reminder-modal");
    const reminderDateInput = document.getElementById("reminder-date-input");
    const reminderTimeInput = document.getElementById("reminder-time-input");
    const btnCloseReminder = document.getElementById("btn-close-reminder");
    const btnCancelReminder = document.getElementById("btn-cancel-reminder");
    const btnConfirmReminder = document.getElementById("btn-confirm-reminder");
    const btnDeleteReminder = document.getElementById("btn-delete-reminder");
    const presetChips = document.querySelectorAll(".preset-chip");
    let currentEditingBadge = null;
    let currentEditingItem = null;

    const btnSettings = document.getElementById("btn-settings");
    const settingsModal = document.getElementById("settings-modal");
    const btnCloseSettings = document.getElementById("btn-close-settings");
    const btnSaveSettings = document.getElementById("btn-save-settings");
    const txturlServiceInput = document.getElementById("txturl-service-input");

    const imageLightboxModal = document.getElementById("image-lightbox-modal");
    const lightboxImg = document.getElementById("lightbox-img");
    const btnCloseLightbox = document.getElementById("btn-close-lightbox");

    const toast = document.getElementById("toast");
    let toastTimeout = null;

    // Các phần tử Bảng biểu (Table) Office-style
    const btnInsertTable = document.getElementById("btn-insert-table");
    const tablePickerPopover = document.getElementById("table-picker-popover");
    const tableGridPicker = document.getElementById("table-grid-picker");
    const tableGridLabel = document.getElementById("table-grid-label");
    const tableContextMenu = document.getElementById("table-context-menu");
    let contextMenuTargetCell = null;

    function showToast(message, duration = 3000) {
        toast.textContent = message;
        toast.classList.remove("hidden");
        if (toastTimeout) clearTimeout(toastTimeout);
        toastTimeout = setTimeout(() => {
            toast.classList.add("hidden");
        }, duration);
    }

    function escapeHtml(str) {
        if (!str) return "";
        return String(str)
            .replace(/&/g, "&amp;")
            .replace(/</g, "&lt;")
            .replace(/>/g, "&gt;")
            .replace(/"/g, "&quot;")
            .replace(/'/g, "&#039;");
    }

    // Gửi thông điệp tới C++ Host (Hỗ trợ cả Windows WebView2 và macOS WKWebView)
    function sendIPC(action, payload) {
        const jsonStr = JSON.stringify({ action: action, payload: payload });
        if (window.chrome && window.chrome.webview) {
            window.chrome.webview.postMessage(jsonStr);
        } else if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.noteLocal) {
            window.webkit.messageHandlers.noteLocal.postMessage(jsonStr);
        } else {
            console.log("IPC Mock:", action, payload);
        }
    }

    // Nhận thông điệp từ Windows WebView2
    if (window.chrome && window.chrome.webview) {
        window.chrome.webview.addEventListener("message", function(e) {
            try {
                const msg = (typeof e.data === "string") ? JSON.parse(e.data) : e.data;
                handleIPC(msg.action, msg.payload);
            } catch (err) {
                console.error("Windows IPC Parse Error:", err);
            }
        });
    }

    // Nhận thông điệp từ macOS WKWebView
    window.__onMacIPCMessage = function(jsonStr) {
        try {
            const msg = (typeof jsonStr === "string") ? JSON.parse(jsonStr) : jsonStr;
            handleIPC(msg.action, msg.payload);
        } catch (err) {
            console.error("macOS IPC Parse Error:", err);
        }
    };

    function handleIPC(action, payload) {
        if (action === "init_state") {
            const diskTabs = payload.tabs || [{ id: "tab_default", title: "Ghi chú mới" }];
            const roList = Array.from(readonlyTabs.values()).map(r => ({ id: r.id, title: r.displayTitle }));
            tabs = [...diskTabs, ...roList];
            if (!isReadOnlyTab(currentTabId)) {
                currentTabId = payload.active_tab_id || tabs[0].id;
            }
            isPinned = payload.always_on_top || false;
            btnPin.classList.toggle("pinned", isPinned);

            renderTabs();
            if (isReadOnlyTab(currentTabId)) {
                const ro = readonlyTabs.get(currentTabId);
                if (ro) {
                    applyReadOnlyMode(true, ro.fileTitle);
                    editor.innerHTML = ro.content_html || "<p><br></p>";
                }
            } else {
                applyReadOnlyMode(false);
                editor.innerHTML = payload.content_html || "<p><br></p>";
            }
            setupCheckboxListeners();
            setupAllTables();
            setupAllLinks();
            if (typeof updateEditorStats === "function") updateEditorStats();
            hideImageResizer();
            applyMverseView(payload);
        } else if (action === "open_external_file_result") {
            openReadOnlyFileTab(payload);
        } else if (action === "open_external_file_error") {
            showToast(payload.error || "Không mở được tệp tin.", 3000);
        } else if (action === "sync_tabs") {
            const diskTabs = payload.tabs || [];
            const roList = Array.from(readonlyTabs.values()).map(r => ({ id: r.id, title: r.displayTitle }));
            tabs = [...diskTabs, ...roList];
            if (!isReadOnlyTab(currentTabId) && !tabs.some(t => t.id === currentTabId)) {
                currentTabId = payload.active_tab_id || (tabs[0] ? tabs[0].id : "tab_default");
                sendIPC("switch_tab", { tab_id: currentTabId });
            }
            renderTabs();
        } else if (action === "sync_note_content") {
            if (payload.tab_id === currentTabId && !isReadOnlyTab(currentTabId) && !isGlobalComposing && (Date.now() - lastLocalEditAt > 900)) {
                const nextHtml = payload.content_html || "<p><br></p>";
                if (editor.innerHTML !== nextHtml) {
                    editor.innerHTML = nextHtml;
                    setupCheckboxListeners();
                    setupAllTables();
                    setupAllLinks();
                }
            }
        } else if (action === "mverse_list_result") {
            renderMverseNotes(payload);
        } else if (action === "mverse_import_list_result") {
            renderImportList(payload);
        } else if (action === "mverse_import_result") {
            handleImportResult(payload);
        } else if (action === "mverse_import_done") {
            handleImportDone(payload);
        } else if (action === "mverse_error") {
            showToast("Không tạo được note M-VERSE: " + mverseErrorText(payload.error_code), 6000);
        } else if (action === "image_saved") {
            const imgId = payload.img_id;
            // Ảnh M-VERSE ("/api/assets/<uuid>") hiện qua host ảnh native (B4.5); ảnh local qua notelocal.app.
            const fullUrl = (payload.path || "").startsWith("/api/assets/")
                ? "https://mverse-asset.invalid" + payload.path : "https://notelocal.app/" + payload.path;

            let img = null;
            if (imgId) {
                img = editor.querySelector(`img[data-img-id="${imgId}"]`);
            }
            if (!img && pendingImages.length > 0) {
                img = pendingImages.shift();
            }

            if (!payload.path) {
                // Native không lưu được ảnh: gỡ ảnh tạm (data URL) để không ghi base64 vào ghi chú.
                if (img && img.parentNode) (img.closest(".image-wrapper") || img).remove();
                showToast(isMverseTab(currentTabId) ? "Không tải được ảnh lên M-VERSE." : "Không lưu được ảnh vào ổ đĩa.", 5000);
                return;
            }
            if (img && img.parentNode) {
                img.dataset.assetSrc = payload.path;
                img.src = fullUrl;
                const drawBlock = img.closest(".block-drawing");
                if (drawBlock) {
                    drawBlock.dataset.assetSrc = payload.path;
                }
            } else if (!img) {
                const added = insertImage(fullUrl);
                if (added) added.dataset.assetSrc = payload.path;
            }
            triggerSave();
        } else if (action === "mverse_status") {
            updateMverseStatus(payload);
        } else if (action === "save_result") {
            if (isMverseTab(payload.tab_id)) {
                handleMverseSaveResult(payload);
            } else if (!payload.ok) {
                showToast("⚠ Chưa lưu được ghi chú vào ổ đĩa! Hãy sao chép nội dung để tránh mất.", 8000);
            }
        } else if (action === "update_pin") {
            isPinned = payload.always_on_top;
            btnPin.classList.toggle("pinned", isPinned);
        } else if (action === "web_share_completed") {
            btnExportUrl.classList.remove("loading");
            if (payload.success) {
                // Không ghi đè toast nếu shorten_url_result đang chạy
            } else {
                console.warn("Snapshot local warning:", payload.error_message);
            }
        } else if (action === "shorten_url_result") {
            if (payload.short_url && payload.short_url !== payload.long_url && payload.short_url.startsWith("http")) {
                latestShortShareUrl = payload.short_url;
                if (shareShortUrlInput) {
                    shareShortUrlInput.value = payload.short_url;
                    shareShortUrlInput.focus();
                    shareShortUrlInput.select();
                }
                if (navigator.clipboard) {
                    try { navigator.clipboard.writeText(payload.short_url); } catch (e) {}
                }
                sendIPC("copy_to_clipboard", { text: payload.short_url });
                showToast("Đã rút gọn & sao chép link vào Clipboard!", 3500);
            } else {
                if (shareShortUrlInput) {
                    shareShortUrlInput.value = payload.long_url || latestFullShareUrl;
                }
                if (navigator.clipboard) {
                    try { navigator.clipboard.writeText(shareShortUrlInput.value); } catch (e) {}
                }
                sendIPC("copy_to_clipboard", { text: shareShortUrlInput.value });
                showToast("Đã tạo & sao chép link chia sẻ vào Clipboard!", 3500);
            }
        } else if (action === "system_health_result") {
            const setTxt = (id, val) => {
                const el = document.getElementById(id);
                if (el) el.textContent = String(val);
            };
            setTxt("health-ram", `${payload.ram_mb ?? 0} MB`);
            setTxt("health-tabs", payload.tabs_count ?? 0);
            setTxt("health-indexed", payload.indexed_count ?? 0);
            setTxt("health-backups", payload.backup_count ?? 0);
            setTxt("health-trash", payload.trash_count ?? 0);
            const updatedEl = document.getElementById("health-updated-at");
            if (updatedEl) {
                updatedEl.textContent = `Cập nhật lúc ${new Date().toLocaleTimeString()} • Khôi phục tab vừa xóa: Ctrl + Shift + T`;
            }
        } else if (action === "resolve_url_result") {
            const reqId = payload.req_id;
            if (reqId && pendingUrlResolvers[reqId]) {
                pendingUrlResolvers[reqId](payload.resolved_url || payload.short_url);
                delete pendingUrlResolvers[reqId];
            }
        } else if (action === "reminder_triggered") {
            showToast("🔔 Nhắc việc: " + (payload.text || ""), 5000);
            const badges = editor.querySelectorAll(".reminder-badge");
            badges.forEach(function(b) {
                if (b.dataset.display === payload.display_time || b.textContent.includes(payload.display_time)) {
                    b.classList.add("overdue");
                }
            });
        } else if (action === "notification_clicked") {
            editor.focus();
            const overdue = editor.querySelector(".reminder-badge.overdue, .reminder-badge");
            if (overdue) {
                overdue.scrollIntoView({ behavior: "smooth", block: "center" });
            }
        } else if (action === "search_notes_result") {
            if (!tabSearchModal || tabSearchModal.classList.contains("hidden")) return;
            const currentQ = (tabSearchInput?.value || "").trim().toLowerCase();
            const respQ = (payload.query || "").trim().toLowerCase();
            if (currentQ !== respQ || !currentQ) return;
            const results = Array.isArray(payload.results) ? payload.results : [];
            if (results.length > 0 && typeof renderFullTextSearchResults === "function") {
                renderFullTextSearchResults(results);
            }
        }
    }

    function serializeListNode(listNode, indentLevel = 0) {
        const listLines = [];
        const indent = "  ".repeat(indentLevel);
        const isOl = listNode.tagName === "OL";
        let num = 1;

        Array.from(listNode.children).forEach(child => {
            if (child.tagName === "LI") {
                let text = "";
                let subLists = [];
                Array.from(child.childNodes).forEach(c => {
                    if (c.nodeType === Node.TEXT_NODE) {
                        text += c.textContent;
                    } else if (c.nodeType === Node.ELEMENT_NODE) {
                        if (c.tagName === "UL" || c.tagName === "OL") {
                            subLists.push(c);
                        } else if (c.classList && (c.classList.contains("note-link-wrap") || c.classList.contains("link-card"))) {
                            const title = c.dataset.title || c.querySelector(".note-link, .link-card-title")?.textContent?.trim() || "";
                            const url = c.dataset.url || "";
                            text += `[${title || url}](${url})`;
                        } else {
                            text += c.textContent;
                        }
                    }
                });

                text = text.trim();
                if (text || subLists.length > 0) {
                    const prefix = isOl ? `${num++}. ` : "- ";
                    if (text) listLines.push(`${indent}${prefix}${text}`);
                }

                subLists.forEach(sub => {
                    listLines.push(...serializeListNode(sub, indentLevel + 1));
                });
            }
        });
        return listLines;
    }

    // Helper chuyển đổi giữa DOM và Markdown cho Code Block (.block-code) và Bản vẽ (.block-drawing)
    function extractCodeBlockText(codeEl) {
        if (!codeEl) return "";
        const clone = codeEl.cloneNode(true);
        clone.querySelectorAll("br").forEach(br => br.replaceWith("\n"));
        clone.querySelectorAll("div, p").forEach(el => {
            if (el.previousSibling) el.before("\n");
        });
        return (clone.textContent || "").replace(/\r\n/g, "\n").replace(/\u00a0/g, " ").replace(/\n+$/g, "");
    }

    function createCodeBlockElement(lang = "text", initialCode = "") {
        const cleanLang = (lang || "text").trim() || "text";
        const wrap = document.createElement("div");
        wrap.className = "block-code";
        wrap.contentEditable = "false";
        wrap.dataset.lang = cleanLang;

        const header = document.createElement("div");
        header.className = "code-header";

        const badge = document.createElement("span");
        badge.className = "code-lang-badge";
        badge.title = "Nhấn để đổi ngôn ngữ";
        badge.textContent = cleanLang;

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "code-copy-btn";
        copyBtn.title = "Sao chép mã";
        copyBtn.textContent = "Copy";

        header.appendChild(badge);
        header.appendChild(copyBtn);

        const pre = document.createElement("pre");
        pre.dataset.lang = cleanLang;
        const code = document.createElement("code");
        code.contentEditable = "true";
        code.spellcheck = false;
        if (initialCode && initialCode.length > 0) {
            code.textContent = initialCode;
        } else {
            code.innerHTML = "<br>";
        }
        pre.appendChild(code);

        wrap.appendChild(header);
        wrap.appendChild(pre);
        return wrap;
    }

    function serializeCodeBlockNode(node) {
        const pre = node.tagName && node.tagName.toUpperCase() === "PRE" ? node : node.querySelector("pre");
        const lang = (node.dataset && node.dataset.lang) || (pre && pre.dataset && pre.dataset.lang) || "";
        const codeEl = (pre && pre.querySelector("code")) || pre || node;
        const body = extractCodeBlockText(codeEl);
        return "```" + lang + "\n" + body + "\n```";
    }

    function serializeDrawingBlockNode(node) {
        const img = node.querySelector("img");
        let assetSrc = (node.dataset && node.dataset.assetSrc) || (img && img.dataset && img.dataset.assetSrc) || "";
        if (!assetSrc && img && img.src && img.src.includes("assets/")) {
            assetSrc = img.src.substring(img.src.indexOf("assets/"));
        }
        if (!assetSrc) return "";
        const width = (img && img.style && img.style.width) ? img.style.width : "100%";
        const strokesB64 = (node.dataset && node.dataset.strokesB64) ? node.dataset.strokesB64.replace(/[^A-Za-z0-9+/=]/g, "") : "";
        return strokesB64
            ? `![drawing|${width}|${strokesB64}](${assetSrc})`
            : `![drawing|${width}](${assetSrc})`;
    }

    function createToggleBlockElement(title = "", bodyHtml = "<p><br></p>", isOpen = true) {
        const wrap = document.createElement("div");
        wrap.className = "block-toggle" + (isOpen ? " open" : "");
        wrap.contentEditable = "false";
        wrap.dataset.open = isOpen ? "true" : "false";

        const header = document.createElement("div");
        header.className = "toggle-header";

        const arrowBtn = document.createElement("button");
        arrowBtn.type = "button";
        arrowBtn.className = "toggle-arrow-btn";
        arrowBtn.title = "Đóng/Mở nội dung";
        arrowBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");
        const icon = document.createElement("span");
        icon.className = "toggle-arrow-icon";
        icon.innerHTML = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3.5 2.25L9.5 6L3.5 9.75Z" fill="currentColor"/></svg>';
        arrowBtn.appendChild(icon);

        const summary = document.createElement("div");
        summary.className = "toggle-summary";
        summary.contentEditable = "true";
        summary.dataset.placeholder = "Tiêu đề mục thu gọn...";
        if (title && title.trim()) {
            summary.textContent = title.trim();
        } else {
            summary.innerHTML = "<br>";
        }

        header.appendChild(arrowBtn);
        header.appendChild(summary);

        const body = document.createElement("div");
        body.className = "toggle-body";
        body.contentEditable = "true";
        body.dataset.placeholder = "Viết nội dung bên trong...";
        body.innerHTML = bodyHtml && bodyHtml.trim() ? bodyHtml : "<p><br></p>";

        wrap.appendChild(header);
        wrap.appendChild(body);
        return wrap;
    }
    window.createToggleBlockElement = createToggleBlockElement;

    function serializeInlineHtmlToMarkdown(el) {
        if (!el) return "";
        let out = "";
        el.childNodes.forEach(child => {
            if (child.nodeType === Node.TEXT_NODE) {
                out += child.textContent;
            } else if (child.nodeType === Node.ELEMENT_NODE) {
                const t = child.tagName.toUpperCase();
                if (t === "BR") return;
                const inner = serializeInlineHtmlToMarkdown(child);
                if (t === "STRONG" || t === "B") out += `**${inner}**`;
                else if (t === "EM" || t === "I") out += `*${inner}*`;
                else if (t === "DEL" || t === "S" || t === "STRIKE") out += `~~${inner}~~`;
                else if (t === "CODE") out += `\`${inner}\``;
                else out += inner;
            }
        });
        return out;
    }

    function serializeToggleBlockNode(node) {
        const isOpen = node.classList.contains("open") || node.dataset.open === "true";
        const summary = node.querySelector(":scope > .toggle-header > .toggle-summary") || node.querySelector(".toggle-summary");
        const body = node.querySelector(":scope > .toggle-body") || node.querySelector(".toggle-body");
        const title = summary ? serializeInlineHtmlToMarkdown(summary).replace(/\r?\n/g, " ").trim() : "";
        let bodyLines = body ? serializeNodeListToMarkdown(body.childNodes) : [];
        while (bodyLines.length > 0 && bodyLines[bodyLines.length - 1] === "") {
            bodyLines.pop();
        }
        const state = isOpen ? "open" : "closed";
        const bodyMd = bodyLines.join("\n").trimEnd();
        return bodyMd
            ? `:::toggle [${state}] ${title}\n${bodyMd}\n:::`
            : `:::toggle [${state}] ${title}\n:::`;
    }

    function serializeNodeListToMarkdown(nodeList) {
        const lines = [];
        const children = Array.from(nodeList);
        for (const node of children) {
            if (node.nodeType === Node.TEXT_NODE) {
                const txt = node.textContent.trim();
                if (txt) lines.push(txt);
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                const tag = node.tagName.toUpperCase();

                // 0.0. Toggle, Code Block & Drawing Canvas
                if (node.classList && node.classList.contains("block-toggle")) {
                    lines.push(serializeToggleBlockNode(node));
                } else if ((node.classList && node.classList.contains("block-code")) || tag === "PRE") {
                    lines.push(serializeCodeBlockNode(node));
                } else if (node.classList && node.classList.contains("block-drawing")) {
                    const drawMd = serializeDrawingBlockNode(node);
                    if (drawMd) lines.push(drawMd);
                }
                // 0.1 Bố cục đa cột (Multi-column Layout kiểu Notion)
                else if (node.classList && node.classList.contains("block-columns")) {
                    lines.push(node.outerHTML);
                }
                // 0.2 Hộp lưu ý (Callout)
                else if (node.classList && node.classList.contains("block-callout")) {
                    const calloutSpan = node.querySelector(".callout-text");
                    const txt = calloutSpan
                        ? serializeInlineHtmlToMarkdown(calloutSpan).trim()
                        : node.textContent.replace(/^[💡ℹ️⚠️📌🔥✨]\s*/, "").trim();
                    lines.push(`> [!NOTE]\n> ${txt}`);
                }
                // 0. Bảng biểu (Table hoặc .table-wrapper) - Phải kiểm tra TRƯỚC các thẻ DIV / P
                else if (tag === "TABLE" || (node.classList && node.classList.contains("table-wrapper")) || (node.querySelector && node.querySelector("table.note-table"))) {
                    const tbl = (tag === "TABLE") ? node : node.querySelector("table.note-table");
                    if (tbl) {
                        lines.push(serializeTableToCleanHtml(tbl));
                    }
                }
                // 0.5. Link Bookmark (.note-link-wrap hoặc .link-card)
                else if (node.classList && (node.classList.contains("note-link-wrap") || node.querySelector(".note-link-wrap") || node.classList.contains("link-card") || node.querySelector(".link-card"))) {
                    const wrap = node.classList.contains("note-link-wrap") ? node : (node.querySelector(".note-link-wrap") || node.querySelector(".link-card") || node);
                    const title = wrap.dataset.title || wrap.querySelector(".note-link, .link-card-title")?.textContent?.trim() || "";
                    const url = wrap.dataset.url || "";
                    if (url) {
                        lines.push(`[${title || url}](${url})`);
                    }
                }
                // 0.8. Danh sách (UL / OL / LI)
                else if (tag === "UL" || tag === "OL") {
                    lines.push(...serializeListNode(node, 0));
                }
                else if (tag === "LI") {
                    const txt = node.textContent.trim();
                    if (txt) lines.push(`- ${txt}`);
                }
                // 1. To-Do Item
                else if (node.classList && node.classList.contains("todo-item")) {
                    const cb = node.querySelector(".todo-check");
                    const span = node.querySelector(".todo-text");
                    const mark = (cb && cb.checked) ? "x" : " ";
                    let text = span ? span.textContent.trim() : "";
                    const badge = node.querySelector(".reminder-badge");
                    if (badge && badge.dataset.display) {
                        text = text.replace(/@\d{1,2}:\d{2}.*$/, "").trim();
                        text += ` @${badge.dataset.display}`;
                    }
                    lines.push(`- [${mark}] ${text}`);
                }
                // 2. Headings
                else if (tag === "H1") {
                    lines.push(`# ${serializeInlineHtmlToMarkdown(node).trim()}`);
                } else if (tag === "H2") {
                    lines.push(`## ${serializeInlineHtmlToMarkdown(node).trim()}`);
                } else if (tag === "H3") {
                    lines.push(`### ${serializeInlineHtmlToMarkdown(node).trim()}`);
                }
                // 3. Blockquote
                else if (tag === "BLOCKQUOTE") {
                    lines.push(`> ${serializeInlineHtmlToMarkdown(node).trim()}`);
                }
                // 4. HR
                else if (tag === "HR") {
                    lines.push("---");
                }
                // 5. Image trực tiếp
                else if (tag === "IMG") {
                    const assetSrc = node.dataset.assetSrc || (node.src.includes("assets/") ? node.src.substring(node.src.indexOf("assets/")) : node.src);
                    let label = "image|30%";
                    if (node.style.width && node.style.width !== "100%") {
                        label = `image|${node.style.width}`;
                    }
                    lines.push(`![${label}](${assetSrc})`);
                }
                // 6. Paragraph hoặc Div
                else if (tag === "P" || tag === "DIV") {
                    const noteLink = node.querySelector(".note-link-wrap, .link-card");
                    const img = node.querySelector("img");
                    const todo = node.querySelector(".todo-item");

                    if (noteLink) {
                        const title = noteLink.dataset.title || noteLink.querySelector(".note-link, .link-card-title")?.textContent?.trim() || "";
                        const url = noteLink.dataset.url || "";
                        if (url) {
                            lines.push(`[${title || url}](${url})`);
                        }
                    } else if (img) {
                        const assetSrc = img.dataset.assetSrc || (img.src.includes("assets/") ? img.src.substring(img.src.indexOf("assets/")) : img.src);
                        let label = "image|30%";
                        if (img.style.width && img.style.width !== "100%") {
                            label = `image|${img.style.width}`;
                        }
                        lines.push(`![${label}](${assetSrc})`);
                    } else if (todo) {
                        const cb = todo.querySelector(".todo-check");
                        const span = todo.querySelector(".todo-text");
                        const mark = (cb && cb.checked) ? "x" : " ";
                        let text = span ? span.textContent.trim() : "";
                        const badge = todo.querySelector(".reminder-badge");
                        if (badge && badge.dataset.display) {
                            text = text.replace(/@\d{1,2}:\d{2}.*$/, "").trim();
                            text += ` @${badge.dataset.display}`;
                        }
                        lines.push(`- [${mark}] ${text}`);
                    } else {
                        const clean = serializeInlineHtmlToMarkdown(node).trim();
                        if (clean) {
                            lines.push(clean);
                        } else if (node.querySelector("br")) {
                            lines.push("");
                        }
                    }
                }
            }
        }
        return lines;
    }

    // Tuần tự hóa DOM sang Markdown chuẩn xác 100% không làm xáo trộn thứ tự
    function serializeEditorToMarkdown() {
        return serializeNodeListToMarkdown(editor.childNodes).join("\n");
    }
    window.serializeEditorToMarkdown = serializeEditorToMarkdown;

    // Global IME Composition Listener (Bảo vệ gõ Tiếng Việt Telex/VNI không bị nhảy ký tự)
    let isGlobalComposing = false;
    let lastLocalEditAt = 0;
    editor.addEventListener("input", () => { lastLocalEditAt = Date.now(); });
    editor.addEventListener("compositionstart", () => { isGlobalComposing = true; lastLocalEditAt = Date.now(); });
    editor.addEventListener("compositionend", () => {
        isGlobalComposing = false;
        lastLocalEditAt = Date.now();
        triggerSave();
    });

    // Tự động lưu ghi chú với debounce 300ms (hoàn toàn an toàn trước IME tiếng Việt)
    // Tab M-VERSE ("mv_<uuid>"): nội dung chỉ từ API, native lưu bằng PATCH (B3.4).
    // Chỉ lưu khi đã tải thành công và chưa xung đột (D7, D8).
    const isMverseTab = (id) => typeof id === "string" && id.startsWith("mv_");
    const isReadOnlyTab = (id) => typeof id === "string" && id.startsWith("ro_");
    const readonlyTabs = new Map();
    const readonlyBanner = document.getElementById("readonly-banner");
    const readonlyBannerText = document.getElementById("readonly-banner-text");
    const btnCopyReadOnlyToNote = document.getElementById("btn-copy-readonly-to-note");
    const btnOpenFile = document.getElementById("btn-open-file");

    function applyReadOnlyMode(enabled, fileTitle) {
        editor.contentEditable = enabled ? "false" : "true";
        if (readonlyBanner) {
            readonlyBanner.classList.toggle("hidden", !enabled);
        }
        if (enabled && readonlyBannerText) {
            readonlyBannerText.textContent = `🔒 Chế độ chỉ xem: ${fileTitle || "Tệp ngoài"}`;
        }
        const gutter = document.getElementById("block-gutter-controls");
        if (enabled && gutter) gutter.classList.add("hidden");
    }

    function openReadOnlyFileTab(payload) {
        const roId = "ro_" + Date.now() + "_" + Math.floor(Math.random() * 1000);
        const fileTitle = payload.title || "Tệp chỉ xem";
        const displayTitle = "🔒 " + fileTitle;
        const roObj = {
            id: roId,
            fileTitle: fileTitle,
            displayTitle: displayTitle,
            path: payload.path || "",
            markdown: payload.markdown || "",
            content_html: payload.content_html || "<p><br></p>"
        };
        readonlyTabs.set(roId, roObj);
        tabs.push({ id: roId, title: displayTitle });
        currentTabId = roId;
        renderTabs();
        applyReadOnlyMode(true, fileTitle);
        editor.innerHTML = roObj.content_html;
        setupCheckboxListeners();
        setupAllTables();
        setupAllLinks();
        hideImageResizer();
    }
    window.openReadOnlyFileTab = openReadOnlyFileTab;

    let mvState = { loaded: false, conflict: false, unsaved: false };
    const canSaveCurrent = () => !isReadOnlyTab(currentTabId) && (!isMverseTab(currentTabId) || (mvState.loaded && !mvState.conflict));

    // Rời tab M-VERSE còn thay đổi chưa lưu/xung đột: hỏi trước (mở lại sẽ tải bản trên máy chủ).
    function confirmLeaveMverse(message) {
        if (!isMverseTab(currentTabId) || !(mvState.unsaved || mvState.conflict)) return true;
        return confirm(message || "Note M-VERSE này còn thay đổi CHƯA lưu lên máy chủ. Rời tab thì lần mở sau sẽ hiện bản trên máy chủ. Tiếp tục?");
    }

    function flushCurrentSave() {
        if (saveTimeout) {
            clearTimeout(saveTimeout);
            saveTimeout = null;
        }
        if (!canSaveCurrent()) return;
        if (isMverseTab(currentTabId)) setMverseBar("Đang lưu lên M-VERSE…", false);
        sendIPC("save_note", {
            tab_id: currentTabId,
            html: editor.innerHTML,
            markdown: serializeEditorToMarkdown()
        });
    }

    function triggerSave() {
        if (isGlobalComposing) return;
        if (!canSaveCurrent()) return;
        if (saveTimeout) clearTimeout(saveTimeout);
        saveTimeout = setTimeout(function() {
            saveTimeout = null;
            if (isMverseTab(currentTabId)) setMverseBar("Đang lưu lên M-VERSE…", false);
            const md = serializeEditorToMarkdown();
            sendIPC("save_note", {
                tab_id: currentTabId,
                html: editor.innerHTML,
                markdown: md
            });
        }, 300);
    }

    // Render danh sách Tabs
    function renderTabs() {
        tabsList.innerHTML = "";
        tabs.forEach(function(tab) {
            const tabEl = document.createElement("div");
            tabEl.className = "tab-item" + (tab.id === currentTabId ? " active" : "") + (isMverseTab(tab.id) ? " tab-mverse" : "");
            if (isMverseTab(tab.id)) tabEl.title = "Note M-VERSE";
            tabEl.dataset.id = tab.id;

            const titleEl = document.createElement("span");
            titleEl.className = "tab-title";
            titleEl.textContent = tab.title;
            tabEl.appendChild(titleEl);

            const closeEl = document.createElement("span");
            closeEl.className = "tab-close";
            closeEl.textContent = "×";
            closeEl.title = "Đóng";
            tabEl.appendChild(closeEl);

            tabEl.addEventListener("click", function(e) {
                if (e.target === closeEl) return;
                switchTab(tab.id);
            });

            tabEl.addEventListener("dblclick", function() {
                if (isMverseTab(tab.id) && (tab.id !== currentTabId || !canSaveCurrent())) {
                    showToast("Mở note M-VERSE (đã tải xong, không xung đột) rồi mới đổi tên.", 3500);
                    return;
                }
                openRenameModal(tab.id, tab.title);
            });

            closeEl.addEventListener("click", function(e) {
                e.stopPropagation();
                closeTab(tab.id);
            });

            tabsList.appendChild(tabEl);
        });
    }

    function switchTab(newTabId) {
        if (currentTabId === newTabId) return;
        if (!confirmLeaveMverse()) return;
        hideImageResizer();
        flushCurrentSave();

        currentTabId = newTabId;
        renderTabs();
        if (isReadOnlyTab(newTabId)) {
            const ro = readonlyTabs.get(newTabId);
            if (ro) {
                applyReadOnlyMode(true, ro.fileTitle);
                editor.innerHTML = ro.content_html;
                setupCheckboxListeners();
                setupAllTables();
                setupAllLinks();
            }
            return;
        }
        applyReadOnlyMode(false);
        if (isMverseTab(newTabId)) showMverseLoading();
        sendIPC("switch_tab", { tab_id: currentTabId });
    }

    function closeTab(tabId) {
        if (tabId === currentTabId && !confirmLeaveMverse()) return;
        hideImageResizer();
        if (tabId === currentTabId && isMverseTab(tabId)) flushCurrentSave();
        if (saveTimeout) {
            clearTimeout(saveTimeout);
            saveTimeout = null;
        }
        if (isReadOnlyTab(tabId)) {
            readonlyTabs.delete(tabId);
        } else {
            const closing = tabs.find(t => t.id === tabId);
            if (closing && !isMverseTab(tabId)) {
                recentlyClosedTabs.push({ id: closing.id, title: closing.title || "Ghi chú mới" });
                if (recentlyClosedTabs.length > 20) recentlyClosedTabs.shift();
            }
            sendIPC("delete_tab", { tab_id: tabId });
        }
        tabs = tabs.filter(t => t.id !== tabId);
        if (tabs.length === 0) {
            const freshId = "tab_" + Date.now();
            tabs.push({ id: freshId, title: "Ghi chú mới" });
            sendIPC("create_tab", { id: freshId, title: "Ghi chú mới" });
        }
        if (currentTabId === tabId) {
            currentTabId = tabs[0].id;
            if (isReadOnlyTab(currentTabId)) {
                const ro = readonlyTabs.get(currentTabId);
                if (ro) {
                    applyReadOnlyMode(true, ro.fileTitle);
                    editor.innerHTML = ro.content_html;
                    setupCheckboxListeners();
                    setupAllTables();
                    setupAllLinks();
                }
            } else {
                applyReadOnlyMode(false);
                sendIPC("switch_tab", { tab_id: currentTabId });
            }
        }
        renderTabs();
    }

    function restoreLastClosedTab() {
        if (recentlyClosedTabs.length === 0) {
            showToast("Không có tab nào vừa đóng để khôi phục.", 2000);
            return false;
        }
        const last = recentlyClosedTabs.pop();
        if (!last || !last.id) return false;
        sendIPC("restore_tab", { tab_id: last.id, title: last.title });
        showToast(`Đã khôi phục tab: ${last.title}`, 2500);
        return true;
    }

    // Modal đổi tên Tab
    function openRenameModal(tabId, currentTitle) {
        renamingTabId = tabId;
        renameInput.value = currentTitle;
        renameModal.classList.remove("hidden");
        renameInput.focus();
        renameInput.select();
    }

    function closeRenameModal() {
        renameModal.classList.add("hidden");
        renamingTabId = null;
    }

    btnConfirmRename.addEventListener("click", function() {
        const newName = renameInput.value.trim();
        if (newName && renamingTabId) {
            const tab = tabs.find(t => t.id === renamingTabId);
            if (tab) {
                tab.title = newName;
                renderTabs();
                sendIPC("rename_tab", { tab_id: renamingTabId, title: newName });
            }
        }
        closeRenameModal();
    });

    btnCancelRename.addEventListener("click", closeRenameModal);
    renameInput.addEventListener("keydown", function(e) {
        if (e.key === "Enter") btnConfirmRename.click();
        if (e.key === "Escape") closeRenameModal();
    });

    // Thêm Tab mới
    btnAddTab.addEventListener("click", function() {
        hideImageResizer();
        const newId = "tab_" + Date.now();
        const newTitle = "Ghi chú " + (tabs.length + 1);
        tabs.push({ id: newId, title: newTitle });
        sendIPC("create_tab", { id: newId, title: newTitle });
        switchTab(newId);
    });

    // Pin Always on Top
    btnPin.addEventListener("click", function() {
        isPinned = !isPinned;
        btnPin.classList.toggle("pinned", isPinned);
        sendIPC("toggle_pin", { always_on_top: isPinned });
    });

    // ==========================================
    // PARSER NHẮC HẸN (REMINDER PARSER IN JS)
    // ==========================================
    function parseReminderScheduleJs(text) {
        if (!text) return null;
        const now = new Date();
        
        // Pattern 1: @HH:mm dd/MM(/YYYY)? (e.g., @15:30 15/11 or @15:30 15/11/2026)
        let match = text.match(/@([0-1]?[0-9]|2[0-3]):([0-5][0-9])\s+([0-3]?[0-9])\/([0-1]?[0-9])(?:\/([0-9]{4}))?/);
        if (match) {
            const hh = parseInt(match[1]);
            const min = parseInt(match[2]);
            const dd = parseInt(match[3]);
            const mm = parseInt(match[4]);
            const yyyy = match[5] ? parseInt(match[5]) : now.getFullYear();
            const d = new Date(yyyy, mm - 1, dd, hh, min, 0);
            const display = `${String(hh).padStart(2, "0")}:${String(min).padStart(2, "0")} ${String(dd).padStart(2, "0")}/${String(mm).padStart(2, "0")}/${yyyy}`;
            const cleanText = text.replace(match[0], "").trim();
            return {
                epochSec: Math.floor(d.getTime() / 1000),
                displayStr: display,
                cleanText: cleanText
            };
        }
        
        // Pattern 2: @dd/MM(/YYYY)? HH:mm (e.g., @15/11 15:30)
        match = text.match(/@([0-3]?[0-9])\/([0-1]?[0-9])(?:\/([0-9]{4}))?\s+([0-1]?[0-9]|2[0-3]):([0-5][0-9])/);
        if (match) {
            const dd = parseInt(match[1]);
            const mm = parseInt(match[2]);
            const yyyy = match[3] ? parseInt(match[3]) : now.getFullYear();
            const hh = parseInt(match[4]);
            const min = parseInt(match[5]);
            const d = new Date(yyyy, mm - 1, dd, hh, min, 0);
            const display = `${String(hh).padStart(2, "0")}:${String(min).padStart(2, "0")} ${String(dd).padStart(2, "0")}/${String(mm).padStart(2, "0")}/${yyyy}`;
            const cleanText = text.replace(match[0], "").trim();
            return {
                epochSec: Math.floor(d.getTime() / 1000),
                displayStr: display,
                cleanText: cleanText
            };
        }

        // Pattern 3: @(tomorrow|mai|today|homnay) HH:mm
        match = text.match(/@(tomorrow|mai|today|homnay)\s+([0-1]?[0-9]|2[0-3]):([0-5][0-9])/i);
        if (match) {
            const kw = match[1].toLowerCase();
            const hh = parseInt(match[2]);
            const min = parseInt(match[3]);
            const d = new Date(now);
            if (kw === "tomorrow" || kw === "mai") {
                d.setDate(d.getDate() + 1);
            }
            d.setHours(hh, min, 0, 0);
            const display = `${String(hh).padStart(2, "0")}:${String(min).padStart(2, "0")} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
            const cleanText = text.replace(match[0], "").trim();
            return {
                epochSec: Math.floor(d.getTime() / 1000),
                displayStr: display,
                cleanText: cleanText
            };
        }

        // Pattern 4: @HH:mm (e.g., @15:30)
        match = text.match(/@([0-1]?[0-9]|2[0-3]):([0-5][0-9])/);
        if (match) {
            const hh = parseInt(match[1]);
            const min = parseInt(match[2]);
            const d = new Date(now);
            d.setHours(hh, min, 0, 0);
            if (d.getTime() < now.getTime()) {
                d.setDate(d.getDate() + 1);
            }
            const display = `${String(hh).padStart(2, "0")}:${String(min).padStart(2, "0")} ${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
            const cleanText = text.replace(match[0], "").trim();
            return {
                epochSec: Math.floor(d.getTime() / 1000),
                displayStr: display,
                cleanText: cleanText
            };
        }

        return null;
    }

    function checkAndApplyReminder(item) {
        if (!item) return false;
        const span = item.querySelector(".todo-text");
        if (!span) return false;
        const text = span.textContent;
        const remData = parseReminderScheduleJs(text);
        if (remData) {
            span.textContent = remData.cleanText;
            let badge = item.querySelector(".reminder-badge");
            if (!badge) {
                badge = document.createElement("span");
                badge.className = "reminder-badge";
                const remBtn = item.querySelector(".todo-reminder-btn");
                if (remBtn) item.insertBefore(badge, remBtn);
                else item.appendChild(badge);
            }
            badge.dataset.display = remData.displayStr;
            badge.dataset.timestamp = String(remData.epochSec);
            badge.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:2px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> ${remData.displayStr}`;
            badge.classList.remove("overdue");

            const index = Array.from(editor.querySelectorAll(".todo-item")).indexOf(item);
            const itemId = currentTabId + "_line_" + (index + 1);
            sendIPC("schedule_reminder", {
                note_id: currentTabId,
                item_id: itemId,
                text: remData.cleanText,
                target_timestamp: remData.epochSec,
                display_time: remData.displayStr
            });
            setupReminderBadgeListeners();
            triggerSave();
            showToast("Đã lên lịch nhắc: " + remData.displayStr, 2500);
            return true;
        }
        return false;
    }

    // Xử lý Checkbox Tick, Reminder Buttons & Badges
    function setupCheckboxListeners() {
        const todoItems = editor.querySelectorAll(".todo-item");
        todoItems.forEach(function(item, index) {
            const cb = item.querySelector(".todo-check");
            if (cb) {
                item.classList.toggle("checked", cb.checked);
                const badge = item.querySelector(".reminder-badge");
                if (badge) badge.classList.toggle("completed", cb.checked);

                cb.onchange = function() {
                    item.classList.toggle("checked", cb.checked);
                    const b = item.querySelector(".reminder-badge");
                    if (b) {
                        b.classList.toggle("completed", cb.checked);
                        if (cb.checked) {
                            const itemId = currentTabId + "_line_" + (index + 1);
                            sendIPC("cancel_reminder", { note_id: currentTabId, item_id: itemId });
                        }
                    }
                    triggerSave();
                };
            }

            // Gắn nút Hẹn giờ (⏱) cho từng To-Do item
            let remBtn = item.querySelector(".todo-reminder-btn");
            if (!remBtn) {
                remBtn = document.createElement("button");
                remBtn.type = "button";
                remBtn.className = "todo-reminder-btn";
                remBtn.title = "Hẹn giờ nhắc việc";
                remBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;
                item.appendChild(remBtn);
            }
            remBtn.onclick = function(e) {
                e.stopPropagation();
                const badge = item.querySelector(".reminder-badge");
                openReminderModal(badge, item);
            };
        });
        setupReminderBadgeListeners();
    }

    function setupReminderBadgeListeners() {
        const badges = editor.querySelectorAll(".reminder-badge");
        badges.forEach(function(badge) {
            badge.onclick = function(e) {
                e.stopPropagation();
                const item = badge.closest(".todo-item");
                openReminderModal(badge, item);
            };
        });
    }

    function openReminderModal(badge, item) {
        currentEditingBadge = badge || (item ? item.querySelector(".reminder-badge") : null);
        currentEditingItem = item || (badge ? badge.closest(".todo-item") : null);

        const now = new Date();
        now.setMinutes(now.getMinutes() + 15);

        const yyyy = now.getFullYear();
        const mm = String(now.getMonth() + 1).padStart(2, "0");
        const dd = String(now.getDate()).padStart(2, "0");
        const hh = String(now.getHours()).padStart(2, "0");
        const min = String(now.getMinutes()).padStart(2, "0");

        if (currentEditingBadge && currentEditingBadge.dataset.display) {
            const parts = currentEditingBadge.dataset.display.split(" ");
            if (parts.length === 2) {
                reminderTimeInput.value = parts[0];
                const dateParts = parts[1].split("/");
                if (dateParts.length >= 2) {
                    const d = dateParts[0].padStart(2, "0");
                    const m = dateParts[1].padStart(2, "0");
                    const y = dateParts[2] || String(yyyy);
                    reminderDateInput.value = `${y}-${m}-${d}`;
                }
            } else {
                reminderDateInput.value = `${yyyy}-${mm}-${dd}`;
                reminderTimeInput.value = `${hh}:${min}`;
            }
            if (btnDeleteReminder) btnDeleteReminder.style.display = "inline-block";
        } else {
            reminderDateInput.value = `${yyyy}-${mm}-${dd}`;
            reminderTimeInput.value = `${hh}:${min}`;
            if (btnDeleteReminder) btnDeleteReminder.style.display = "none";
        }

        reminderModal.classList.remove("hidden");
        reminderTimeInput.focus();
    }

    function closeReminderModal() {
        reminderModal.classList.add("hidden");
        currentEditingBadge = null;
        currentEditingItem = null;
    }

    if (btnCloseReminder) btnCloseReminder.onclick = closeReminderModal;
    if (btnCancelReminder) btnCancelReminder.onclick = closeReminderModal;

    presetChips.forEach(function(chip) {
        chip.onclick = function() {
            const preset = chip.dataset.preset;
            const target = new Date();
            if (preset === "1m") {
                target.setMinutes(target.getMinutes() + 1);
            } else if (preset === "15m") {
                target.setMinutes(target.getMinutes() + 15);
            } else if (preset === "1h") {
                target.setHours(target.getHours() + 1);
            } else if (preset === "tomorrow") {
                target.setDate(target.getDate() + 1);
                target.setHours(9, 0, 0, 0);
            }
            const yyyy = target.getFullYear();
            const mm = String(target.getMonth() + 1).padStart(2, "0");
            const dd = String(target.getDate()).padStart(2, "0");
            const hh = String(target.getHours()).padStart(2, "0");
            const min = String(target.getMinutes()).padStart(2, "0");
            reminderDateInput.value = `${yyyy}-${mm}-${dd}`;
            reminderTimeInput.value = `${hh}:${min}`;
        };
    });

    if (btnConfirmReminder) {
        btnConfirmReminder.onclick = function() {
            const dateVal = reminderDateInput.value;
            const timeVal = reminderTimeInput.value;
            if (!dateVal || !timeVal || !currentEditingItem) {
                closeReminderModal();
                return;
            }

            const [yyyy, mm, dd] = dateVal.split("-");
            const [hh, min] = timeVal.split(":");
            const displayStr = `${hh}:${min} ${dd}/${mm}/${yyyy}`;
            const targetDate = new Date(parseInt(yyyy), parseInt(mm) - 1, parseInt(dd), parseInt(hh), parseInt(min));
            const epochSec = Math.floor(targetDate.getTime() / 1000);

            if (!currentEditingBadge) {
                currentEditingBadge = currentEditingItem.querySelector(".reminder-badge");
            }
            if (!currentEditingBadge) {
                currentEditingBadge = document.createElement("span");
                currentEditingBadge.className = "reminder-badge";
                const remBtn = currentEditingItem.querySelector(".todo-reminder-btn");
                if (remBtn) {
                    currentEditingItem.insertBefore(currentEditingBadge, remBtn);
                } else {
                    currentEditingItem.appendChild(currentEditingBadge);
                }
                setupReminderBadgeListeners();
            }

            currentEditingBadge.dataset.display = displayStr;
            currentEditingBadge.dataset.timestamp = String(epochSec);
            currentEditingBadge.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:2px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> ${displayStr}`;
            currentEditingBadge.classList.remove("overdue");

            const todoTextSpan = currentEditingItem.querySelector(".todo-text");
            const taskText = todoTextSpan ? todoTextSpan.textContent.trim() : "";
            const index = Array.from(editor.querySelectorAll(".todo-item")).indexOf(currentEditingItem);
            const itemId = currentTabId + "_line_" + (index + 1);

            sendIPC("schedule_reminder", {
                note_id: currentTabId,
                item_id: itemId,
                text: taskText,
                target_timestamp: epochSec,
                display_time: displayStr
            });

            closeReminderModal();
            triggerSave();
            showToast("Đã đặt nhắc hẹn: " + displayStr, 2500);
        };
    }

    if (btnDeleteReminder) {
        btnDeleteReminder.onclick = function() {
            if (!currentEditingBadge && currentEditingItem) {
                currentEditingBadge = currentEditingItem.querySelector(".reminder-badge");
            }
            if (currentEditingBadge) {
                currentEditingBadge.remove();
            }
            if (currentEditingItem) {
                const index = Array.from(editor.querySelectorAll(".todo-item")).indexOf(currentEditingItem);
                const itemId = currentTabId + "_line_" + (index + 1);
                sendIPC("cancel_reminder", { note_id: currentTabId, item_id: itemId });
            }
            closeReminderModal();
            triggerSave();
            showToast("Đã xóa nhắc việc!", 2000);
        };
    }

    function exitListItem(li) {
        const list = li.parentElement;
        const tail = list.cloneNode(false);
        while (li.nextSibling) tail.appendChild(li.nextSibling);
        const p = document.createElement("p");
        p.innerHTML = "<br>";
        list.after(p);
        if (tail.children.length) p.after(tail);
        li.remove();
        if (!list.children.length) list.remove();
        collapseCaret(p);
    }

    function expandMarkdownBlock(range) {
        if (!range.collapsed) return false;
        const node = range.startContainer;
        const element = node.nodeType === Node.TEXT_NODE ? node.parentElement : node;
        if (element.closest("li, .todo-item, pre, code, table, .toggle-summary")) return false;
        let block = element.closest("#editor > p, #editor > div:not(.block-toggle), .toggle-body > p, .toggle-body > div");
        if (!block && node.parentNode !== editor) return false;
        const prefix = range.cloneRange();
        if (block) prefix.selectNodeContents(block);
        else prefix.selectNodeContents(node);
        prefix.setEnd(range.startContainer, range.startOffset);
        const marker = prefix.toString().replace(/\u00a0/g, " ");
        const match = /^(?:([-*]) |(\[\]|\[ \]|- \[ \]) |(#{1,3}) |(!> )|(>> )|(>) |(---|\*\*\*)|(1\.) |```([a-zA-Z0-9_+-]*) )$/.exec(marker);
        if (!match) return false;
        prefix.deleteContents();
        if (!block) {
            block = document.createElement("p");
            node.before(block);
            block.appendChild(node);
        }
        let replacement, caret;
        if (match[9] !== undefined) {
            replacement = createCodeBlockElement(match[9] || "text", block.textContent.trim());
            caret = replacement.querySelector("code");
            block.replaceWith(replacement);
            if (!replacement.nextElementSibling) {
                const afterP = document.createElement("p");
                afterP.innerHTML = "<br>";
                replacement.after(afterP);
            }
            if (caret) collapseCaret(caret);
            return true;
        } else if (match[4]) {
            replacement = document.createElement("div");
            replacement.className = "block-callout";
            replacement.style.cssText = "background:rgba(56,189,248,0.08); border-left:3px solid #38bdf8; border-radius:6px; padding:10px 14px; margin:8px 0; font-size:14px; color:#e2e8f0; display:flex; align-items:center; gap:8px;";
            const iconBtn = document.createElement("button");
            iconBtn.type = "button";
            iconBtn.className = "callout-icon-btn";
            iconBtn.title = "Đổi biểu tượng";
            iconBtn.textContent = "💡";
            const textSpan = document.createElement("span");
            textSpan.className = "callout-text";
            textSpan.contentEditable = "true";
            while (block.firstChild) textSpan.appendChild(block.firstChild);
            if (!textSpan.firstChild) textSpan.innerHTML = "<br>";
            replacement.appendChild(iconBtn);
            replacement.appendChild(textSpan);
            block.replaceWith(replacement);
            collapseCaret(textSpan);
            return true;
        } else if (match[5]) {
            const summaryText = block.textContent.trim();
            replacement = createToggleBlockElement(summaryText, "<p><br></p>", true);
            block.replaceWith(replacement);
            if (!replacement.nextElementSibling && replacement.parentNode === editor) {
                const afterP = document.createElement("p");
                afterP.innerHTML = "<br>";
                replacement.after(afterP);
            }
            caret = replacement.querySelector(".toggle-summary");
            if (caret) collapseCaret(caret);
            return true;
        } else if (match[1] || match[8]) {
            replacement = document.createElement(match[8] ? "ol" : "ul");
            caret = replacement.appendChild(document.createElement("li"));
        } else if (match[2]) {
            const todo = createTodoElement("");
            replacement = todo.div;
            caret = todo.span;
        } else if (match[7]) {
            replacement = document.createElement("hr");
            caret = document.createElement("p");
        } else {
            replacement = document.createElement(match[3] ? `h${match[3].length}` : "blockquote");
            caret = replacement;
        }
        while (block.firstChild) caret.appendChild(block.firstChild);
        if (!caret.firstChild) caret.innerHTML = "<br>";
        const previous = block.previousElementSibling;
        if ((match[1] || match[8]) && previous?.tagName === replacement.tagName) {
            previous.appendChild(caret);
            block.remove();
        } else {
            block.replaceWith(replacement);
        }
        if (match[7]) replacement.after(caret);
        collapseCaret(caret);
        return true;
    }

    function expandInlineMarkdown(range) {
        if (!range || !range.collapsed) return false;
        const node = range.startContainer;
        if (!node || node.nodeType !== Node.TEXT_NODE) return false;
        const el = node.parentElement;
        if (!el || el.closest("pre, code, .block-code")) return false;
        const offset = range.startOffset;
        const before = node.textContent.slice(0, offset).replace(/\u00a0/g, " ");
        if (!before.endsWith(" ")) return false;

        const rules = [
            { re: /`([^`\n]+)` $/, tag: "code", cls: "inline-code" },
            { re: /\*\*([^\*\n]+)\*\* $/, tag: "strong" },
            { re: /~~([^~\n]+)~~ $/, tag: "del" },
            { re: /(?:^|[^\*])\*([^\*\s][^\*\n]*?[^\*\s]|[^\*\s])\* $/, tag: "em", preservePrefix: true }
        ];
        for (const r of rules) {
            const m = r.re.exec(before);
            if (!m) continue;
            const fullMatch = m[0];
            const innerText = m[1];
            let startIdx = m.index;
            if (r.preservePrefix && fullMatch[0] !== "*") {
                startIdx += 1;
            }
            const replaceRange = document.createRange();
            replaceRange.setStart(node, startIdx);
            replaceRange.setEnd(node, offset);
            replaceRange.deleteContents();

            const formatted = document.createElement(r.tag);
            if (r.cls) formatted.className = r.cls;
            formatted.textContent = innerText;
            const spaceNode = document.createTextNode("\u00a0");
            replaceRange.insertNode(spaceNode);
            replaceRange.insertNode(formatted);

            const sel = window.getSelection();
            const nextRange = document.createRange();
            nextRange.setStart(spaceNode, 1);
            nextRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nextRange);
            return true;
        }
        return false;
    }

    // Chèn Todo Item mới
    function createTodoElement(text) {
        const div = document.createElement("div");
        div.className = "todo-item";
        div.contentEditable = "false";

        const cb = document.createElement("input");
        cb.type = "checkbox";
        cb.className = "todo-check";

        const span = document.createElement("span");
        span.className = "todo-text";
        span.contentEditable = "true";
        span.textContent = text || "";

        const remBtn = document.createElement("button");
        remBtn.type = "button";
        remBtn.className = "todo-reminder-btn";
        remBtn.title = "Hẹn giờ nhắc việc";
        remBtn.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`;

        div.appendChild(cb);
        div.appendChild(span);
        div.appendChild(remBtn);

        cb.onchange = function() {
            div.classList.toggle("checked", cb.checked);
            const badge = div.querySelector(".reminder-badge");
            if (badge) badge.classList.toggle("completed", cb.checked);
            triggerSave();
        };

        remBtn.onclick = function(e) {
            e.stopPropagation();
            const badge = div.querySelector(".reminder-badge");
            openReminderModal(badge, div);
        };

        // Phân tích cú pháp @reminder nếu có sẵn trong text
        const remData = parseReminderScheduleJs(span.textContent);
        if (remData) {
            span.textContent = remData.cleanText;
            const badge = document.createElement("span");
            badge.className = "reminder-badge";
            badge.dataset.display = remData.displayStr;
            badge.dataset.timestamp = String(remData.epochSec);
            badge.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right:2px"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg> ${remData.displayStr}`;
            div.insertBefore(badge, remBtn);
            setupReminderBadgeListeners();
        }

        return { div, cb, span, remBtn };
    }

    function insertTodoAtCaret(text) {
        const { div } = createTodoElement(text);
        div.dataset.newTodo = "";
        document.execCommand("insertHTML", false, div.outerHTML);
        const inserted = editor.querySelector(".todo-item[data-new-todo]");
        if (inserted) {
            inserted.removeAttribute("data-new-todo");
            setupCheckboxListeners();
            collapseCaret(inserted.querySelector(".todo-text"));
        }
    }

    // Tự động nhận diện cú pháp Markdown trực tiếp khi gõ (Headings, Links, Checkbox, HR, Quote)
    editor.addEventListener("input", function(e) {
        hideImageResizer();
        if (e.isComposing) return;
        const sel = window.getSelection();
        if (!sel.rangeCount) return;
        const range = sel.getRangeAt(0);

        if (expandMarkdownBlock(range) || expandInlineMarkdown(range)) {
            triggerSave();
            return;
        }
        const node = range.startContainer;
        if (node && node.nodeType === Node.TEXT_NODE) {
            const text = node.textContent;

            // 2. Tự động nhận diện đường dẫn link khi gõ URL hoặc cú pháp Markdown
            // Cú pháp A: [tiêu đề](url) hoặc [tiêu đề]<url>
            const syntaxMatch = text.match(/(?:^|\s)\[([^\]]*)\][<\(](https?:\/\/[^\s>\)]+)[>\)]/);
            // Cú pháp B: gõ trực tiếp link https://... hoặc http://... rồi gõ dấu cách
            const urlMatch = text.match(/(?:^|\s)(https?:\/\/[^\s<>]+)\s+/);
            // Cú pháp C: tương thích ngược > [tiêu đề]<url> hoặc >https://...
            const legacyMatch = text.match(/^>\s*(?:\[([^\]]*)\][<\(]([^>\)]+)[>\)]|(https?:\/\/[^\s<>]+)\s*)/);

            if (syntaxMatch || urlMatch || legacyMatch) {
                let title = "";
                let url = "";
                if (syntaxMatch) {
                    title = syntaxMatch[1].trim() || syntaxMatch[2].trim();
                    url = syntaxMatch[2].trim();
                } else if (urlMatch) {
                    url = urlMatch[1].trim();
                    title = getDomainOrTitleFromUrl(url);
                } else if (legacyMatch) {
                    if (legacyMatch[1] || legacyMatch[2]) {
                        title = (legacyMatch[1] || "").trim() || (legacyMatch[2] || "").trim();
                        url = (legacyMatch[2] || "").trim();
                    } else {
                        url = legacyMatch[3].trim();
                        title = getDomainOrTitleFromUrl(url);
                    }
                }

                const linkEl = createLinkElement(title, url);
                const tableCell = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest("th, td");
                if (tableCell) {
                    tableCell.innerHTML = "";
                    tableCell.appendChild(linkEl);
                    tableCell.appendChild(document.createTextNode(" "));

                    const newRange = document.createRange();
                    newRange.selectNodeContents(tableCell);
                    newRange.collapse(false);
                    sel.removeAllRanges();
                    sel.addRange(newRange);

                    setupAllLinks();
                    triggerSave();
                    return;
                }

                const parentBlock = (node.parentNode && node.parentNode !== editor) ? node.parentNode : null;

                const p = document.createElement("p");
                p.appendChild(linkEl);
                p.appendChild(document.createTextNode(" "));

                if (parentBlock) {
                    parentBlock.replaceWith(p);
                } else {
                    node.replaceWith(p);
                }

                const newRange = document.createRange();
                newRange.selectNodeContents(p);
                newRange.collapse(false);
                sel.removeAllRanges();
                sel.addRange(newRange);

                setupAllLinks();
                triggerSave();
                return;
            }

            // Tự động nhận diện @... khi gõ trong .todo-text kết thúc bằng khoảng trắng
            const parentTodo = node.parentElement?.closest(".todo-item");
            if (parentTodo && (text.endsWith(" ") || text.endsWith("\u00A0"))) {
                if (checkAndApplyReminder(parentTodo)) {
                    return;
                }
            }
        }

        setupCheckboxListeners();
        triggerSave();
    });

    // Xử lý phím Backspace & Enter trong Headings, Blockquotes, Checkboxes và Link
    editor.addEventListener("keydown", function(e) {
        const sel = window.getSelection();
        if (!sel.rangeCount || e.isComposing || e.defaultPrevented) return;
        const range = sel.getRangeAt(0);

        // -1. Xử lý phím trong Code Block (.block-code code) hoặc Enter sau ```lang
        const codeEl = range.startContainer.nodeType === Node.TEXT_NODE
            ? range.startContainer.parentElement?.closest(".block-code code")
            : range.startContainer.closest?.(".block-code code");
        if (codeEl) {
            const blockCode = codeEl.closest(".block-code");
            if (e.key === "Tab") {
                e.preventDefault();
                document.execCommand("insertText", false, "  ");
                triggerSave();
                return;
            }
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey || e.shiftKey)) {
                e.preventDefault();
                const nextP = document.createElement("p");
                nextP.innerHTML = "<br>";
                blockCode?.after(nextP);
                collapseCaret(nextP);
                triggerSave();
                return;
            }
            if (e.key === "Enter") {
                e.preventDefault();
                document.execCommand("insertText", false, "\n");
                triggerSave();
                return;
            }
            if (e.key === "Backspace" && extractCodeBlockText(codeEl) === "") {
                e.preventDefault();
                const p = document.createElement("p");
                p.innerHTML = "<br>";
                blockCode?.replaceWith(p);
                collapseCaret(p);
                triggerSave();
                return;
            }
            return;
        }

        // -0.5. Xử lý phím trong Toggle Block (.toggle-summary & .toggle-body)
        const startNodeEl = range.startContainer.nodeType === Node.TEXT_NODE
            ? range.startContainer.parentElement
            : range.startContainer;
        const toggleSummaryEl = startNodeEl?.closest?.(".toggle-summary");
        if (toggleSummaryEl) {
            const toggleBlock = toggleSummaryEl.closest(".block-toggle");
            const toggleBodyEl = toggleBlock?.querySelector(":scope > .toggle-body") || toggleBlock?.querySelector(".toggle-body");
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey || e.shiftKey)) {
                e.preventDefault();
                const nextP = document.createElement("p");
                nextP.innerHTML = "<br>";
                toggleBlock?.after(nextP);
                collapseCaret(nextP);
                triggerSave();
                return;
            }
            if (e.key === "Enter") {
                e.preventDefault();
                if (toggleBlock) {
                    toggleBlock.classList.add("open");
                    toggleBlock.dataset.open = "true";
                    const btn = toggleBlock.querySelector(":scope > .toggle-header > .toggle-arrow-btn");
                    if (btn) btn.setAttribute("aria-expanded", "true");
                }
                if (toggleBodyEl) {
                    if (!toggleBodyEl.firstChild) toggleBodyEl.innerHTML = "<p><br></p>";
                    const targetEl = toggleBodyEl.querySelector("p, li, div") || toggleBodyEl;
                    collapseCaret(targetEl);
                }
                triggerSave();
                return;
            }
            if (e.key === "Backspace" && toggleSummaryEl.textContent.trim() === "" && (!toggleBodyEl || toggleBodyEl.textContent.trim() === "")) {
                e.preventDefault();
                const p = document.createElement("p");
                p.innerHTML = "<br>";
                toggleBlock?.replaceWith(p);
                collapseCaret(p);
                triggerSave();
                return;
            }
            return;
        }

        const toggleBodyActive = startNodeEl?.closest?.(".toggle-body");
        if (toggleBodyActive) {
            const toggleBlock = toggleBodyActive.closest(".block-toggle");
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                const nextP = document.createElement("p");
                nextP.innerHTML = "<br>";
                toggleBlock?.after(nextP);
                collapseCaret(nextP);
                triggerSave();
                return;
            }
            if (e.key === "Enter" && !e.shiftKey && range.collapsed) {
                const lineBlock = startNodeEl?.closest?.(".toggle-body > p, .toggle-body > div");
                if (lineBlock && !lineBlock.nextElementSibling && lineBlock.textContent.trim() === "" && toggleBodyActive.children.length > 1) {
                    e.preventDefault();
                    lineBlock.remove();
                    let nextOut = toggleBlock?.nextElementSibling;
                    if (!nextOut || nextOut.tagName !== "P" || nextOut.textContent.trim() !== "") {
                        nextOut = document.createElement("p");
                        nextOut.innerHTML = "<br>";
                        toggleBlock?.after(nextOut);
                    }
                    collapseCaret(nextOut);
                    triggerSave();
                    return;
                }
            }
            if (e.key === "Backspace" && range.collapsed && toggleBodyActive.textContent.trim() === "") {
                const summaryEl = toggleBlock?.querySelector(":scope > .toggle-header > .toggle-summary");
                if (summaryEl) {
                    e.preventDefault();
                    const r = document.createRange();
                    r.selectNodeContents(summaryEl);
                    r.collapse(false);
                    sel.removeAllRanges();
                    sel.addRange(r);
                    return;
                }
            }
        }

        // -0.4. Điều hướng ArrowUp / ArrowDown mượt mà xuyên qua ranh giới contenteditable="false" của .block-toggle
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.shiftKey && !e.altKey && range.collapsed) {
            const placeCaretAt = (el, atEnd) => {
                if (!el) return false;
                el.focus();
                const r = document.createRange();
                r.selectNodeContents(el);
                r.collapse(!atEnd);
                sel.removeAllRanges();
                sel.addRange(r);
                return true;
            };
            const isAtEdge = (containerEl, atEnd) => {
                if (!containerEl) return false;
                const probe = document.createRange();
                probe.selectNodeContents(containerEl);
                if (atEnd) {
                    probe.setStart(range.startContainer, range.startOffset);
                } else {
                    probe.setEnd(range.startContainer, range.startOffset);
                }
                return probe.toString().replace(/\u00a0/g, " ").trim().length === 0;
            };

            if (toggleSummaryEl) {
                const tb = toggleSummaryEl.closest(".block-toggle");
                const tBody = tb?.querySelector(":scope > .toggle-body");
                if (e.key === "ArrowDown" && isAtEdge(toggleSummaryEl, true)) {
                    e.preventDefault();
                    if (tb?.classList.contains("open") && tBody) {
                        placeCaretAt(tBody.querySelector("p, li, div") || tBody, false);
                    } else if (tb?.nextElementSibling) {
                        placeCaretAt(tb.nextElementSibling, false);
                    }
                    return;
                }
                if (e.key === "ArrowUp" && isAtEdge(toggleSummaryEl, false) && tb?.previousElementSibling) {
                    e.preventDefault();
                    const prev = tb.previousElementSibling;
                    if (prev.classList?.contains("block-toggle")) {
                        const prevTarget = prev.classList.contains("open")
                            ? (prev.querySelector(":scope > .toggle-body > :last-child") || prev.querySelector(":scope > .toggle-body"))
                            : prev.querySelector(":scope > .toggle-header > .toggle-summary");
                        placeCaretAt(prevTarget, true);
                    } else {
                        placeCaretAt(prev, true);
                    }
                    return;
                }
            } else if (toggleBodyActive) {
                const tb = toggleBodyActive.closest(".block-toggle");
                const tSummary = tb?.querySelector(":scope > .toggle-header > .toggle-summary");
                if (e.key === "ArrowUp" && isAtEdge(toggleBodyActive, false) && tSummary) {
                    e.preventDefault();
                    placeCaretAt(tSummary, true);
                    return;
                }
                if (e.key === "ArrowDown" && isAtEdge(toggleBodyActive, true)) {
                    e.preventDefault();
                    if (tb?.nextElementSibling) {
                        placeCaretAt(tb.nextElementSibling, false);
                    } else {
                        const nextP = document.createElement("p");
                        nextP.innerHTML = "<br>";
                        tb?.after(nextP);
                        placeCaretAt(nextP, false);
                    }
                    return;
                }
            } else {
                const topBlk = startNodeEl?.closest?.("#editor > *");
                if (e.key === "ArrowDown" && topBlk?.nextElementSibling?.classList?.contains("block-toggle") && isAtEdge(topBlk, true)) {
                    e.preventDefault();
                    placeCaretAt(topBlk.nextElementSibling.querySelector(":scope > .toggle-header > .toggle-summary"), false);
                    return;
                }
                if (e.key === "ArrowUp" && topBlk?.previousElementSibling?.classList?.contains("block-toggle") && isAtEdge(topBlk, false)) {
                    e.preventDefault();
                    const prevTb = topBlk.previousElementSibling;
                    const target = prevTb.classList.contains("open")
                        ? (prevTb.querySelector(":scope > .toggle-body > :last-child") || prevTb.querySelector(":scope > .toggle-body"))
                        : prevTb.querySelector(":scope > .toggle-header > .toggle-summary");
                    placeCaretAt(target, true);
                    return;
                }
            }
        }

        if (e.key === "Enter" && !e.shiftKey) {
            const startEl = range.startContainer.nodeType === Node.TEXT_NODE
                ? range.startContainer.parentElement
                : range.startContainer;
            const curBlock = startEl?.closest?.("#editor > p, #editor > div:not(.block-toggle)");
            const curText = (curBlock ? curBlock.textContent : range.startContainer.textContent || "").trim();
            const toggleEnterMatch = /^>>(?:\s+(.*))?$/.exec(curText);
            if (toggleEnterMatch && (!curBlock || (!curBlock.classList.contains("block-code") && !curBlock.classList.contains("todo-item") && !curBlock.closest(".block-toggle")))) {
                e.preventDefault();
                const tb = createToggleBlockElement(toggleEnterMatch[1] || "", "<p><br></p>", true);
                if (curBlock) {
                    curBlock.replaceWith(tb);
                } else {
                    const p = document.createElement("p");
                    range.startContainer.before(p);
                    range.startContainer.remove();
                    p.replaceWith(tb);
                }
                if (!tb.nextElementSibling && tb.parentNode === editor) {
                    const afterP = document.createElement("p");
                    afterP.innerHTML = "<br>";
                    tb.after(afterP);
                }
                const targetFocus = toggleEnterMatch[1] ? tb.querySelector(".toggle-body p, .toggle-body") : tb.querySelector(".toggle-summary");
                if (targetFocus) collapseCaret(targetFocus);
                triggerSave();
                return;
            }
            const fenceMatch = /^```([a-zA-Z0-9_+-]*)$/.exec(curText);
            if (fenceMatch && (!curBlock || (!curBlock.classList.contains("block-code") && !curBlock.classList.contains("todo-item")))) {
                e.preventDefault();
                const cb = createCodeBlockElement(fenceMatch[1] || "text", "");
                if (curBlock) {
                    curBlock.replaceWith(cb);
                } else {
                    const p = document.createElement("p");
                    range.startContainer.before(p);
                    range.startContainer.remove();
                    p.replaceWith(cb);
                }
                if (!cb.nextElementSibling) {
                    const afterP = document.createElement("p");
                    afterP.innerHTML = "<br>";
                    cb.after(afterP);
                }
                collapseCaret(cb.querySelector("code"));
                triggerSave();
                return;
            }
        }

        // 0. Xử lý phím Enter, Backspace, Tab trong danh sách LI (Bullet & Numbered Lists)
        const li = range.startContainer.parentElement?.closest("li") ||
                   (range.startContainer.tagName === "LI" ? range.startContainer : null);

        if (li) {
            const parentList = li.closest("ul, ol");

            // 0.1. Phím Enter trong LI
            if (e.key === "Enter") {
                e.preventDefault();
                const isLiEmpty = (li.textContent.trim() === "" || li.innerHTML === "<br>" || li.innerHTML === "");

                if (isLiEmpty) {
                    exitListItem(li);
                    triggerSave();
                    return;
                } else {
                    // Tạo li tiếp theo bên dưới và tách nội dung nếu con trỏ ở giữa
                    range.deleteContents();
                    const afterRange = document.createRange();
                    afterRange.setStart(range.startContainer, range.startOffset);
                    afterRange.setEnd(li, li.childNodes.length);
                    const afterFrag = afterRange.extractContents();

                    const newLi = document.createElement("li");
                    if (afterFrag.textContent.trim() === "" && afterFrag.childNodes.length === 0) {
                        newLi.innerHTML = "<br>";
                    } else {
                        newLi.appendChild(afterFrag);
                    }

                    li.parentNode.insertBefore(newLi, li.nextSibling);

                    const newRange = document.createRange();
                    newRange.setStart(newLi, 0);
                    newRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(newRange);
                    triggerSave();
                    return;
                }
            }

            // 0.2. Phím Backspace ở đầu LI
            if (e.key === "Backspace") {
                const before = range.cloneRange();
                before.selectNodeContents(li);
                before.setEnd(range.startContainer, range.startOffset);
                const isAtStart = range.collapsed && before.toString() === "";

                if (isAtStart) {
                    e.preventDefault();
                    const hasText = li.textContent.trim().length > 0;

                    if (!hasText) {
                        exitListItem(li);
                    } else {
                        // LI có text nhưng ấn Backspace ở đầu: chuyển thành <p> thường
                        const p = document.createElement("p");
                        while (li.firstChild) {
                            p.appendChild(li.firstChild);
                        }
                        if (li.nextElementSibling) {
                            const nextList = document.createElement(parentList ? parentList.tagName.toLowerCase() : "ul");
                            while (li.nextSibling) {
                                nextList.appendChild(li.nextSibling);
                            }
                            li.remove();
                            if (parentList && parentList.parentNode) {
                                parentList.parentNode.insertBefore(p, parentList.nextSibling);
                                parentList.parentNode.insertBefore(nextList, p.nextSibling);
                            }
                        } else {
                            li.remove();
                            if (parentList && parentList.children.length === 0) {
                                parentList.replaceWith(p);
                            } else if (parentList && parentList.parentNode) {
                                parentList.parentNode.insertBefore(p, parentList.nextSibling);
                            }
                        }
                        const newRange = document.createRange();
                        newRange.setStart(p, 0);
                        newRange.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(newRange);
                    }
                    triggerSave();
                    return;
                }
            }

            // 0.3. Phím Tab / Shift + Tab trong LI: Thụt dòng (Indent / Outdent)
            if (e.key === "Tab") {
                e.preventDefault();
                if (!parentList) return;

                if (e.shiftKey) {
                    // Outdent: Lùi cấp
                    const parentLi = parentList.parentElement?.closest("li");
                    if (parentLi) {
                        const grandParentList = parentLi.closest("ul, ol");
                        if (grandParentList) {
                            grandParentList.insertBefore(li, parentLi.nextSibling);
                            if (parentList.children.length === 0) {
                                parentList.remove();
                            }
                            const newRange = document.createRange();
                            newRange.setStart(li, 0);
                            newRange.collapse(true);
                            sel.removeAllRanges();
                            sel.addRange(newRange);
                            triggerSave();
                            return;
                        }
                    }
                } else {
                    // Indent: Thụt cấp con
                    const prevLi = li.previousElementSibling;
                    if (prevLi) {
                        let subList = prevLi.querySelector("ul, ol");
                        if (!subList) {
                            subList = document.createElement(parentList.tagName.toLowerCase());
                            prevLi.appendChild(subList);
                        }
                        subList.appendChild(li);

                        const newRange = document.createRange();
                        newRange.setStart(li, 0);
                        newRange.collapse(true);
                        sel.removeAllRanges();
                        sel.addRange(newRange);
                        triggerSave();
                        return;
                    }
                }
            }
        }

        // 1. Phím Enter trong Headings (H1, H2, H3): tạo đoạn văn bản <p> mới bên dưới
        const heading = range.startContainer.parentElement?.closest("h1, h2, h3") ||
                        (range.startContainer.tagName && /^H[1-3]$/.test(range.startContainer.tagName) ? range.startContainer : null);

        if (heading && e.key === "Enter") {
            e.preventDefault();
            const p = document.createElement("p");
            p.innerHTML = "<br>";
            if (heading.nextSibling) {
                heading.parentNode.insertBefore(p, heading.nextSibling);
            } else {
                heading.parentNode.appendChild(p);
            }
            const newRange = document.createRange();
            newRange.setStart(p, 0);
            newRange.collapse(true);
            sel.removeAllRanges();
            sel.addRange(newRange);
            triggerSave();
            return;
        }

        // Phím Backspace ở đầu dòng (hoặc khi rỗng) trong Heading / Quote / Callout / To-Do -> hạ cấp về <p> giữ nguyên chữ
        const isAtBlockStart = (containerEl) => {
            if (!containerEl || !range.collapsed) return false;
            try {
                const probe = document.createRange();
                probe.selectNodeContents(containerEl);
                probe.setEnd(range.startContainer, range.startOffset);
                return probe.toString().replace(/\u00a0/g, " ").length === 0;
            } catch (_) {
                return false;
            }
        };

        const unwrapBlockToParagraph = (blockEl, contentSourceEl) => {
            const p = document.createElement("p");
            const src = contentSourceEl || blockEl;
            while (src.firstChild) p.appendChild(src.firstChild);
            if (!p.firstChild) p.innerHTML = "<br>";
            blockEl.replaceWith(p);
            const nr = document.createRange();
            nr.setStart(p, 0);
            nr.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nr);
            triggerSave();
        };

        if (heading && e.key === "Backspace" && (heading.textContent.trim() === "" || heading.innerHTML === "<br>" || isAtBlockStart(heading))) {
            e.preventDefault();
            unwrapBlockToParagraph(heading);
            return;
        }

        // 2. Phím Enter trong Blockquote hoặc Backspace ở đầu Blockquote -> hạ cấp về <p> giữ nguyên chữ
        const bq = range.startContainer.parentElement?.closest("blockquote") ||
                   (range.startContainer.tagName === "BLOCKQUOTE" ? range.startContainer : null);

        if (bq && range.collapsed && ((e.key === "Enter" && (bq.textContent.trim() === "" || bq.innerHTML === "<br>")) || (e.key === "Backspace" && (bq.textContent.trim() === "" || isAtBlockStart(bq))))) {
            e.preventDefault();
            unwrapBlockToParagraph(bq);
            return;
        }

        // 2.5. Backspace ở đầu Callout hoặc To-Do -> hạ cấp về <p> giữ nguyên chữ
        const calloutEl = range.startContainer.parentElement?.closest(".block-callout");
        if (calloutEl && e.key === "Backspace" && range.collapsed) {
            const calloutSpan = calloutEl.querySelector(".callout-text") || calloutEl;
            if (calloutSpan.textContent.trim() === "" || isAtBlockStart(calloutSpan)) {
                e.preventDefault();
                unwrapBlockToParagraph(calloutEl, calloutSpan);
                return;
            }
        }
        const todoEl = range.startContainer.parentElement?.closest(".todo-item");
        if (todoEl && e.key === "Backspace" && range.collapsed) {
            const todoSpan = todoEl.querySelector(".todo-text");
            if (todoSpan && (todoSpan.textContent.trim() === "" || isAtBlockStart(todoSpan))) {
                e.preventDefault();
                unwrapBlockToParagraph(todoEl, todoSpan);
                return;
            }
        }

        // 3. Phím Enter khi vừa gõ xong link URL trên dòng
        if (e.key === "Enter") {
            const node = range.startContainer;
            if (node && node.nodeType === Node.TEXT_NODE) {
                const text = node.textContent.trim();
                const urlMatch = text.match(/^(?:>\s*)?(https?:\/\/[^\s<>]+)$/);
                const syntaxMatch = text.match(/^(?:>\s*)?\[([^\]]*)\][<\(](https?:\/\/[^\s>\)]+)[>\)]$/);
                if (urlMatch || syntaxMatch) {
                    e.preventDefault();
                    let url = "";
                    let title = "";
                    if (syntaxMatch) {
                        title = syntaxMatch[1].trim() || syntaxMatch[2].trim();
                        url = syntaxMatch[2].trim();
                    } else {
                        url = urlMatch[1];
                        title = getDomainOrTitleFromUrl(url);
                    }
                    const linkEl = createLinkElement(title, url);
                    const tableCell = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest("th, td");
                    if (tableCell) {
                        tableCell.innerHTML = "";
                        tableCell.appendChild(linkEl);
                        tableCell.appendChild(document.createTextNode(" "));

                        const newRange = document.createRange();
                        newRange.selectNodeContents(tableCell);
                        newRange.collapse(false);
                        sel.removeAllRanges();
                        sel.addRange(newRange);

                        setupAllLinks();
                        triggerSave();
                        return;
                    }

                    const parentBlock = (node.parentNode && node.parentNode !== editor) ? node.parentNode : null;

                    const p = document.createElement("p");
                    p.appendChild(linkEl);

                    const nextP = document.createElement("p");
                    nextP.innerHTML = "<br>";

                    if (parentBlock) {
                        parentBlock.replaceWith(p);
                    } else {
                        node.replaceWith(p);
                    }
                    p.parentNode.insertBefore(nextP, p.nextSibling);

                    const newRange = document.createRange();
                    newRange.setStart(nextP, 0);
                    newRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(newRange);

                    setupAllLinks();
                    triggerSave();
                    return;
                }
            }
        }

        // 4. Todo item: Backspace xóa và Enter tạo todo tiếp theo
        const todoText = range.startContainer.parentElement?.closest(".todo-text") ||
                         (range.startContainer.classList?.contains("todo-text") ? range.startContainer : null);

        if (todoText) {
            const todoItem = todoText.closest(".todo-item");

            // Phím Backspace: xóa ô checkbox nếu text rỗng
            if (e.key === "Backspace") {
                const before = range.cloneRange();
                before.selectNodeContents(todoText);
                before.setEnd(range.startContainer, range.startOffset);
                if (range.collapsed && before.toString() === "") {
                    e.preventDefault();
                    const p = document.createElement("p");
                    p.textContent = todoText.textContent;
                    if (!p.textContent) p.innerHTML = "<br>";
                    todoItem.replaceWith(p);

                    const newRange = document.createRange();
                    newRange.setStart(p, 0);
                    newRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(newRange);

                    triggerSave();
                    return;
                }
            }

            // Phím Enter: tạo todo tiếp theo hoặc thoát todo
            if (e.key === "Enter") {
                e.preventDefault();
                range.deleteContents();
                if (todoText.textContent.trim() === "") {
                    const p = document.createElement("p");
                    p.innerHTML = "<br>";
                    todoItem.replaceWith(p);
                    const newRange = document.createRange();
                    newRange.setStart(p, 0);
                    newRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(newRange);
                } else {
                    const after = range.cloneRange();
                    after.setEnd(todoText, todoText.childNodes.length);
                    const tail = after.extractContents();
                    const { div, span } = createTodoElement("");
                    span.appendChild(tail);
                    if (!todoText.textContent) todoText.innerHTML = "<br>";
                    checkAndApplyReminder(todoItem);
                    if (todoItem.nextSibling) {
                        todoItem.parentNode.insertBefore(div, todoItem.nextSibling);
                    } else {
                        todoItem.parentNode.appendChild(div);
                    }
                    const newRange = document.createRange();
                    newRange.setStart(span, 0);
                    newRange.collapse(true);
                    sel.removeAllRanges();
                    sel.addRange(newRange);
                }
                triggerSave();
                return;
            }
        }
    });

    // ==========================================
    // TÍNH NĂNG RESIZE ẢNH TƯƠNG TÁC
    // ==========================================

    function updateResizerPosition() {
        if (!selectedImage || !selectedImage.parentNode) {
            hideImageResizer();
            return;
        }

        const imgRect = selectedImage.getBoundingClientRect();
        const containerRect = editorContainer.getBoundingClientRect();

        const top = imgRect.top - containerRect.top + editorContainer.scrollTop;
        const left = imgRect.left - containerRect.left + editorContainer.scrollLeft;

        resizerBox.style.top = top + "px";
        resizerBox.style.left = left + "px";
        resizerBox.style.width = imgRect.width + "px";
        resizerBox.style.height = imgRect.height + "px";
        resizerBox.classList.remove("hidden");

        // Cập nhật trạng thái active của các nút kích thước
        const currentW = selectedImage.style.width || "100%";
        sizePills.forEach(pill => {
            pill.classList.toggle("active", pill.dataset.width === currentW);
        });
    }

    function selectImage(img) {
        selectedImage = img;
        updateResizerPosition();
    }

    function hideImageResizer() {
        selectedImage = null;
        resizerBox.classList.add("hidden");
    }

    // Click chọn ảnh để hiển thị khung resize
    editor.addEventListener("click", function(e) {
        if (e.target.tagName === "IMG" && e.target.classList.contains("note-image")) {
            e.stopPropagation();
            selectImage(e.target);
        } else {
            hideImageResizer();
        }
    });

    // Double-click vào ảnh để phóng to toàn màn hình xem ảnh gốc rõ nét (Lightbox)
    function openLightbox(src) {
        if (!src) return;
        hideImageResizer();
        lightboxImg.src = src;
        imageLightboxModal.classList.remove("hidden");
    }

    function closeLightbox() {
        imageLightboxModal.classList.add("hidden");
        lightboxImg.src = "";
    }

    editor.addEventListener("dblclick", function(e) {
        if (e.target.tagName === "IMG" && e.target.classList.contains("note-image")) {
            e.stopPropagation();
            openLightbox(e.target.src);
        }
    });

    btnCloseLightbox.addEventListener("click", closeLightbox);
    imageLightboxModal.addEventListener("click", function(e) {
        if (e.target !== lightboxImg) {
            closeLightbox();
        }
    });

    // Kéo thả góc để resize ảnh mượt mà
    let isResizing = false;
    let startX = 0;
    let startWidth = 0;

    resizerHandle.addEventListener("pointerdown", function(e) {
        if (!selectedImage) return;
        e.preventDefault();
        e.stopPropagation();
        isResizing = true;
        startX = e.clientX;
        startWidth = selectedImage.getBoundingClientRect().width;
        resizerHandle.setPointerCapture(e.pointerId);
    });

    window.addEventListener("pointermove", function(e) {
        if (!isResizing || !selectedImage) return;
        const deltaX = e.clientX - startX;
        const containerWidth = editor.getBoundingClientRect().width;
        const newWidth = Math.max(60, Math.min(containerWidth, startWidth + deltaX));
        
        selectedImage.style.width = Math.round(newWidth) + "px";
        updateResizerPosition();
    });

    window.addEventListener("pointerup", function(e) {
        if (isResizing) {
            isResizing = false;
            triggerSave();
        }
    });

    // Nút chỉnh nhanh: 30%, 60%, Vừa khung (100%)
    sizePills.forEach(pill => {
        pill.addEventListener("click", function(e) {
            e.stopPropagation();
            if (!selectedImage) return;
            const w = pill.dataset.width;
            selectedImage.style.width = w;
            updateResizerPosition();
            triggerSave();
        });
    });

    // Tự động cập nhật vị trí khung resize khi cuộn hoặc thay đổi kích thước cửa sổ
    editorContainer.addEventListener("scroll", function() {
        if (selectedImage) updateResizerPosition();
    });

    window.addEventListener("resize", function() {
        if (selectedImage) updateResizerPosition();
    });

    // Nén ảnh clipboard qua Canvas: giảm kích thước từ 20MB xuống ~150KB giúp máy không bị giật lag
    function compressClipboardImage(file, callback) {
        const img = new Image();
        const objectUrl = URL.createObjectURL(file);
        img.onload = function() {
            URL.revokeObjectURL(objectUrl);
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");

            const MAX_WIDTH = 1440;
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (w > MAX_WIDTH) {
                h = Math.round((h * MAX_WIDTH) / w);
                w = MAX_WIDTH;
            }
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(img, 0, 0, w, h);

            // JPEG 0.85: Hình ảnh rất sắc nét, đọc rõ chữ nhưng dung lượng siêu nhẹ
            const compressedDataUrl = canvas.toDataURL("image/jpeg", 0.85);
            callback(compressedDataUrl);
        };
        img.onerror = function() {
            URL.revokeObjectURL(objectUrl);
            const reader = new FileReader();
            reader.onload = function(evt) {
                callback(evt.target.result);
            };
            reader.readAsDataURL(file);
        };
        img.src = objectUrl;
    }

    // Chèn ảnh vào vị trí con trỏ theo khối chuẩn
    function insertImage(src, imgId) {
        editor.focus();
        const img = document.createElement("img");
        img.src = src;
        img.className = "note-image";
        img.style.width = "30%";
        img.alt = "";
        if (imgId) {
            img.dataset.imgId = imgId;
        }

        const wrapper = document.createElement("p");
        wrapper.className = "image-wrapper";
        wrapper.appendChild(img);

        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0 && editor.contains(sel.anchorNode)) {
            const range = sel.getRangeAt(0);
            range.deleteContents();

            // Tìm block chứa con trỏ hiện tại
            let currentBlock = sel.anchorNode;
            while (currentBlock && currentBlock.parentNode !== editor && currentBlock !== editor) {
                currentBlock = currentBlock.parentNode;
            }

            if (currentBlock && currentBlock !== editor) {
                if (currentBlock.textContent.trim() === "") {
                    currentBlock.replaceWith(wrapper);
                } else {
                    currentBlock.parentNode.insertBefore(wrapper, currentBlock.nextSibling);
                }
            } else {
                range.insertNode(wrapper);
            }
        } else {
            editor.appendChild(wrapper);
        }

        // Tạo sẵn một dòng mới bên dưới ảnh để gõ tiếp
        const p = document.createElement("p");
        p.innerHTML = "<br>";
        if (wrapper.nextSibling) {
            wrapper.parentNode.insertBefore(p, wrapper.nextSibling);
        } else {
            wrapper.parentNode.appendChild(p);
        }

        try {
            const newRange = document.createRange();
            newRange.setStart(p, 0);
            newRange.collapse(true);
            const newSel = window.getSelection();
            newSel.removeAllRanges();
            newSel.addRange(newRange);
        } catch (err) {}

        triggerSave();
        return img;
    }

    // Xử lý dán ảnh Ctrl+V và dán văn bản thuần Ctrl+Shift+V
    let forcePlainPasteOnce = false;
    document.addEventListener("paste", function(e) {
        const clipboardData = e.clipboardData || window.clipboardData;
        if (!clipboardData) return;

        if (forcePlainPasteOnce) {
            forcePlainPasteOnce = false;
            const plain = clipboardData.getData("text/plain") || clipboardData.getData("text") || "";
            if (plain && (document.activeElement === editor || editor.contains(document.activeElement))) {
                e.preventDefault();
                e.stopPropagation();
                document.execCommand("insertText", false, plain);
                triggerSave();
                if (typeof updateEditorStats === "function") updateEditorStats();
                showToast("Đã dán văn bản thuần!", 1500);
                return;
            }
        }

        let imageFile = null;

        if (clipboardData.items) {
            for (let i = 0; i < clipboardData.items.length; i++) {
                const item = clipboardData.items[i];
                if (item.type && item.type.startsWith("image/")) {
                    imageFile = item.getAsFile();
                    break;
                }
            }
        }

        if (!imageFile && clipboardData.files && clipboardData.files.length > 0) {
            for (let i = 0; i < clipboardData.files.length; i++) {
                const file = clipboardData.files[i];
                if (file.type && file.type.startsWith("image/")) {
                    imageFile = file;
                    break;
                }
            }
        }

        if (imageFile) {
            e.preventDefault();
            e.stopPropagation();

            compressClipboardImage(imageFile, function(dataUrl) {
                if (!dataUrl) return;

                const imgId = "img_" + Date.now() + "_" + Math.floor(Math.random() * 10000);
                const img = insertImage(dataUrl, imgId);

                // Tab M-VERSE: native tải ảnh lên /api/assets thay vì ghi vào assets/ local.
                sendIPC("save_image", {
                    img_id: imgId,
                    data: dataUrl,
                    ext: "jpg",
                    tab_id: currentTabId
                });
            });
            return;
        }

        // Helper: Trích xuất tên miền hoặc hostname làm tiêu đề hiển thị ngắn gọn
        function getDomainOrTitleFromUrl(rawUrl) {
            try {
                const u = new URL(rawUrl);
                let host = u.hostname.replace(/^www\./i, "");
                return host || rawUrl;
            } catch (e) {
                return rawUrl;
            }
        }

        // Helper: Trích xuất danh sách các URL hợp lệ từ văn bản dán vào (hỗ trợ nhiều dòng)
        function extractUrlsFromText(text) {
            if (!text) return [];
            const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
            const results = [];

            for (const line of lines) {
                // Cú pháp A: > [title]<url> hoặc [title](url)
                const m1 = line.match(/^>?\s*\[([^\]]*)\][<\(]([^>\)]+)[>\)]/i);
                if (m1) {
                    let title = (m1[1] || "").trim();
                    let url = (m1[2] || "").trim();
                    if (!title) title = getDomainOrTitleFromUrl(url);
                    results.push({ title, url });
                    continue;
                }

                // Cú pháp B: > <url> hoặc <url>
                const m2 = line.match(/^>?\s*<([^>]+)>/i);
                if (m2 && /^https?:\/\/\S+$/i.test(m2[1].trim())) {
                    const url = m2[1].trim();
                    results.push({ title: getDomainOrTitleFromUrl(url), url });
                    continue;
                }

                // Cú pháp C: > https://... hoặc https://...
                const m3 = line.match(/^>?\s*(https?:\/\/\S+)$/i);
                if (m3) {
                    const url = m3[1].trim();
                    results.push({ title: getDomainOrTitleFromUrl(url), url });
                    continue;
                }
            }
            return results;
        }

        // Xử lý dán URL liên kết (đơn lẻ hoặc nhiều link cùng lúc)
        const pastedText = clipboardData.getData("text");
        if (pastedText) {
            const trimmedPaste = pastedText.trim();
            const sel = window.getSelection();
            if (sel.rangeCount > 0) {
                const range = sel.getRangeAt(0);
                const node = range.startContainer;

                // Kiểm tra xem vị trí con trỏ có tiền tố '>' không
                let hasPrefixArrow = false;
                let textBeforeCursor = "";
                let containerBlock = null;

                if (node.nodeType === Node.TEXT_NODE) {
                    textBeforeCursor = node.textContent.substring(0, range.startOffset).trim();
                    containerBlock = (node.parentElement && node.parentElement !== editor) ? (node.parentElement.closest("p, div, blockquote") || node.parentElement) : null;
                } else if (node.nodeType === Node.ELEMENT_NODE) {
                    containerBlock = (node !== editor) ? (node.closest("p, div, blockquote") || node) : null;
                    textBeforeCursor = containerBlock ? containerBlock.textContent.trim() : "";
                }

                if (textBeforeCursor === ">" || textBeforeCursor.endsWith(">") || (containerBlock && containerBlock.tagName === "BLOCKQUOTE")) {
                    hasPrefixArrow = true;
                }

                const extracted = extractUrlsFromText(trimmedPaste);
                const tableCell = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest("th, td");

                // Xử lý dán bảng GFM Markdown Pipe Table (| Col 1 | Col 2 |) kèm hỗ trợ <br> xuống dòng trong ô
                if (!tableCell && trimmedPaste.startsWith("|")) {
                    const mdLines = trimmedPaste.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
                    if (mdLines.length >= 2 && mdLines[0].startsWith("|") && mdLines[0].endsWith("|") && /^\|[\s:-]+\|/.test(mdLines[1]) && mdLines[1].includes("---")) {
                        e.preventDefault();
                        e.stopPropagation();

                        const splitPipeRow = (row) => {
                            const inner = row.slice(1, row.endsWith("|") ? -1 : row.length);
                            return inner.split("|").map(c => c.trim());
                        };
                        const formatCell = (raw) => {
                            return escapeHtml(raw).replace(/&lt;br\s*\/?&gt;/gi, "<br>") || "<br>";
                        };

                        const headers = splitPipeRow(mdLines[0]);
                        const colCount = Math.max(1, headers.length);
                        const dataRows = mdLines.slice(2).filter(l => l.startsWith("|")).map(splitPipeRow);

                        const wrapper = createTableElement(1 + dataRows.length, colCount);
                        const tbl = wrapper.querySelector("table.note-table");
                        const ths = tbl.querySelectorAll("thead th");
                        headers.forEach((h, idx) => {
                            if (ths[idx]) {
                                const resizer = ths[idx].querySelector(".col-resizer");
                                ths[idx].innerHTML = formatCell(h);
                                if (resizer) ths[idx].appendChild(resizer);
                            }
                        });
                        const tbodyTrs = tbl.querySelectorAll("tbody tr");
                        dataRows.forEach((cells, rIdx) => {
                            const tr = tbodyTrs[rIdx];
                            if (!tr) return;
                            const tds = tr.querySelectorAll("td");
                            for (let c = 0; c < colCount; c++) {
                                if (tds[c]) {
                                    tds[c].innerHTML = formatCell(cells[c] || "");
                                }
                            }
                        });

                        const targetBlock = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest("p, div, h1, h2, h3, blockquote");
                        const afterP = document.createElement("p");
                        afterP.innerHTML = "<br>";
                        if (targetBlock && targetBlock !== editor && !targetBlock.textContent.trim()) {
                            targetBlock.replaceWith(wrapper);
                            wrapper.after(afterP);
                        } else if (targetBlock && targetBlock !== editor) {
                            targetBlock.after(wrapper);
                            wrapper.after(afterP);
                        } else {
                            editor.appendChild(wrapper);
                            wrapper.after(afterP);
                        }

                        setupAllTables();
                        setupAllLinks();
                        triggerSave();
                        showToast("Đã chuyển bảng Markdown thành bảng NoteLocal!", 2500);
                        return;
                    }
                }

                // Điều kiện kích hoạt chèn link bookmark:
                // 1. Dán nhiều link cùng lúc (extracted.length >= 2)
                // 2. Dán vào ô Table và có link (tableCell && extracted.length >= 1)
                // 3. Có tiền tố '>' trước con trỏ và có link (hasPrefixArrow && extracted.length >= 1)
                // 4. Chuỗi dán bắt đầu bằng cú pháp bookmark '> ' (trimmedPaste.startsWith(">") && extracted.length >= 1)
                const shouldHandleAsLinks = (extracted.length >= 2) || 
                                           (tableCell && extracted.length >= 1) || 
                                           (hasPrefixArrow && extracted.length >= 1) || 
                                           (trimmedPaste.startsWith(">") && extracted.length >= 1);

                if (shouldHandleAsLinks) {
                    e.preventDefault();
                    e.stopPropagation();

                    // TRƯỜNG HỢP 1: DÁN VÀO TRONG BẢNG (TABLE) - ĐIỀN DỌC THEO CÁC HÀNG
                    if (tableCell) {
                        let curTr = tableCell.closest("tr");
                        const tableEl = curTr ? curTr.closest("table") : null;
                        const colIndex = curTr ? Array.from(curTr.children).indexOf(tableCell) : 0;
                        const colCount = curTr ? curTr.children.length : 1;
                        let lastCell = tableCell;

                        extracted.forEach(function(item, idx) {
                            if (idx === 0) {
                                tableCell.innerHTML = "";
                                tableCell.appendChild(createLinkElement(item.title, item.url));
                                tableCell.appendChild(document.createTextNode(" "));
                                lastCell = tableCell;
                            } else {
                                let nextTr = curTr ? curTr.nextElementSibling : null;
                                if (!nextTr && tableEl) {
                                    // Tự động thêm hàng mới nếu hết hàng
                                    const tbody = tableEl.querySelector("tbody") || tableEl;
                                    nextTr = document.createElement("tr");
                                    for (let c = 0; c < colCount; c++) {
                                        const td = document.createElement("td");
                                        td.setAttribute("contenteditable", "true");
                                        td.innerHTML = "<br>";
                                        nextTr.appendChild(td);
                                    }
                                    tbody.appendChild(nextTr);
                                }
                                if (nextTr) {
                                    curTr = nextTr;
                                    const targetTd = curTr.children[colIndex] || curTr.firstElementChild;
                                    if (targetTd) {
                                        targetTd.innerHTML = "";
                                        targetTd.appendChild(createLinkElement(item.title, item.url));
                                        targetTd.appendChild(document.createTextNode(" "));
                                        lastCell = targetTd;
                                    }
                                }
                            }
                        });

                        const newRange = document.createRange();
                        newRange.selectNodeContents(lastCell);
                        newRange.collapse(false);
                        sel.removeAllRanges();
                        sel.addRange(newRange);

                        setupAllLinks();
                        setupAllTables();
                        triggerSave();
                        if (extracted.length > 1) {
                            showToast("Đã điền " + extracted.length + " liên kết vào bảng!", 2500);
                        }
                        return;
                    }

                    // TRƯỜNG HỢP 2: DÁN VÀO TRÌNH SOẠN THẢO THƯỜNG - TỰ TÁCH THÀNH DANH SÁCH LINK
                    const createdPs = [];
                    extracted.forEach(function(item) {
                        const p = document.createElement("p");
                        p.appendChild(createLinkElement(item.title, item.url));
                        p.appendChild(document.createTextNode(" "));
                        createdPs.push(p);
                    });

                    if (containerBlock && containerBlock !== editor && (containerBlock.textContent.trim() === ">" || containerBlock.textContent.trim() === "> " || containerBlock.tagName === "BLOCKQUOTE")) {
                        containerBlock.replaceWith(createdPs[0]);
                        let prev = createdPs[0];
                        for (let k = 1; k < createdPs.length; k++) {
                            prev.parentNode.insertBefore(createdPs[k], prev.nextSibling);
                            prev = createdPs[k];
                        }
                    } else if (node.nodeType === Node.TEXT_NODE && (textBeforeCursor === ">" || textBeforeCursor === "> ")) {
                        node.textContent = node.textContent.substring(range.startOffset);
                        let anchor = (containerBlock && containerBlock !== editor) ? containerBlock : node;
                        for (let k = 0; k < createdPs.length; k++) {
                            anchor.parentNode.insertBefore(createdPs[k], anchor);
                        }
                        if (containerBlock && !containerBlock.textContent.trim()) {
                            containerBlock.remove();
                        }
                    } else {
                        const targetBlock = (node.nodeType === Node.TEXT_NODE ? node.parentElement : node)?.closest("p, div, h1, h2, h3, blockquote");
                        if (targetBlock && targetBlock !== editor && !targetBlock.textContent.trim()) {
                            targetBlock.replaceWith(createdPs[0]);
                            let prev = createdPs[0];
                            for (let k = 1; k < createdPs.length; k++) {
                                prev.parentNode.insertBefore(createdPs[k], prev.nextSibling);
                                prev = createdPs[k];
                            }
                        } else if (targetBlock && targetBlock !== editor) {
                            let prev = targetBlock;
                            for (let k = 0; k < createdPs.length; k++) {
                                targetBlock.parentNode.insertBefore(createdPs[k], prev.nextSibling);
                                prev = createdPs[k];
                            }
                        } else {
                            range.deleteContents();
                            for (let k = 0; k < createdPs.length; k++) {
                                range.insertNode(createdPs[k]);
                            }
                        }
                    }

                    const lastP = createdPs[createdPs.length - 1];
                    const newRange = document.createRange();
                    newRange.selectNodeContents(lastP);
                    newRange.collapse(false);
                    sel.removeAllRanges();
                    sel.addRange(newRange);

                    setupAllLinks();
                    triggerSave();
                    if (extracted.length > 1) {
                        showToast("Đã chèn " + extracted.length + " liên kết bookmark gọn gàng!", 3000);
                    }
                    return;
                }
            }
        }
    });

    // ==========================================
    // TÌM KIẾM TAB NHANH (Ctrl + /)
    // ==========================================
    let searchSelectedIndex = 0;
    let filteredTabs = [];

    function openTabSearchModal() {
        tabSearchInput.value = "";
        tabSearchModal.classList.remove("hidden");
        tabSearchInput.focus();
        renderTabSearchResults("");
    }

    function closeTabSearchModal() {
        tabSearchModal.classList.add("hidden");
    }

    function renderSearchList(itemsList) {
        filteredTabs = itemsList.map(r => ({ id: r.tab_id || r.id, title: r.title, snippet: r.snippet || "", match_type: r.match_type || "" }));
        searchSelectedIndex = 0;
        tabSearchResults.innerHTML = "";

        if (filteredTabs.length === 0) {
            const empty = document.createElement("div");
            empty.className = "search-result-item";
            empty.textContent = "Không tìm thấy ghi chú nào phù hợp";
            empty.style.color = "var(--text-subtle)";
            empty.style.pointerEvents = "none";
            tabSearchResults.appendChild(empty);
            return;
        }

        filteredTabs.forEach((tab, idx) => {
            const item = document.createElement("div");
            item.className = "search-result-item" + (idx === searchSelectedIndex ? " active" : "");

            const mainCol = document.createElement("div");
            mainCol.className = "search-result-main";

            const titleSpan = document.createElement("span");
            titleSpan.className = "search-result-title";
            titleSpan.textContent = tab.title;
            mainCol.appendChild(titleSpan);

            if (tab.snippet) {
                const snip = document.createElement("span");
                snip.className = "search-result-snippet";
                snip.textContent = tab.snippet;
                mainCol.appendChild(snip);
            }
            item.appendChild(mainCol);

            if (tab.id === currentTabId) {
                const tag = document.createElement("span");
                tag.className = "search-result-tag";
                tag.textContent = "Đang mở";
                item.appendChild(tag);
            } else if (tab.match_type && tab.match_type !== "title") {
                const tag = document.createElement("span");
                tag.className = "search-result-tag";
                tag.textContent = tab.match_type === "todo" ? "To-Do" : (tab.match_type === "hashtag" ? "#Tag" : "Nội dung");
                item.appendChild(tag);
            }

            item.addEventListener("click", () => {
                switchTab(tab.id);
                closeTabSearchModal();
            });

            tabSearchResults.appendChild(item);
        });
    }

    function renderFullTextSearchResults(results) {
        renderSearchList(results);
    }

    function renderTabSearchResults(query) {
        const qRaw = query.trim();
        const q = qRaw.toLowerCase();
        const titleMatches = tabs.filter(t => t.title.toLowerCase().includes(q));
        renderSearchList(titleMatches);
        if (qRaw.length > 0) {
            sendIPC("search_notes", { query: qRaw });
        }
    }

    function updateSearchSelectionUI() {
        const items = tabSearchResults.querySelectorAll(".search-result-item");
        items.forEach((item, idx) => {
            item.classList.toggle("active", idx === searchSelectedIndex);
            if (idx === searchSelectedIndex) {
                item.scrollIntoView({ block: "nearest" });
            }
        });
    }

    tabSearchInput.addEventListener("input", (e) => {
        renderTabSearchResults(e.target.value);
    });

    tabSearchInput.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") {
            e.preventDefault();
            if (filteredTabs.length > 0) {
                searchSelectedIndex = (searchSelectedIndex + 1) % filteredTabs.length;
                updateSearchSelectionUI();
            }
        } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (filteredTabs.length > 0) {
                searchSelectedIndex = (searchSelectedIndex - 1 + filteredTabs.length) % filteredTabs.length;
                updateSearchSelectionUI();
            }
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (filteredTabs[searchSelectedIndex]) {
                switchTab(filteredTabs[searchSelectedIndex].id);
                closeTabSearchModal();
            }
        } else if (e.key === "Escape") {
            closeTabSearchModal();
        }
    });

    btnSearchTab.addEventListener("click", openTabSearchModal);

    // ==========================================
    // CYCLE TAB (Ctrl + Tab / Ctrl + Shift + Tab)
    // ==========================================
    function cycleTab(forward = true) {
        if (tabs.length <= 1) return;
        const currentIndex = tabs.findIndex(t => t.id === currentTabId);
        if (currentIndex === -1) return;
        const nextIndex = forward 
            ? (currentIndex + 1) % tabs.length 
            : (currentIndex - 1 + tabs.length) % tabs.length;
        switchTab(tabs[nextIndex].id);
    }

    // ==========================================
    // CÀI ĐẶT (SETTINGS MODAL & AI CONFIG)
    // ==========================================
    const aiRadioLocal = document.getElementById("ai-radio-local");
    const aiRadioCloud = document.getElementById("ai-radio-cloud");
    const aiRadioOff = document.getElementById("ai-radio-off");
    const aiConfigLocal = document.getElementById("ai-config-local");
    const aiConfigCloud = document.getElementById("ai-config-cloud");
    const aiLocalUrl = document.getElementById("ai-local-url");
    const aiLocalModel = document.getElementById("ai-local-model");
    const btnTestLocalAi = document.getElementById("btn-test-local-ai");
    const testLocalResult = document.getElementById("test-local-result");
    const aiCloudUrl = document.getElementById("ai-cloud-url");
    const aiCloudKey = document.getElementById("ai-cloud-key");
    const aiCloudModel = document.getElementById("ai-cloud-model");
    const btnTestCloudAi = document.getElementById("btn-test-cloud-ai");
    const testCloudResult = document.getElementById("test-cloud-result");

    function getAIConfig() {
        try {
            const raw = localStorage.getItem("note_local_ai_config");
            const parsed = raw ? JSON.parse(raw) : {};
            return {
                provider: parsed.provider || "local",
                localUrl: parsed.localUrl || "http://localhost:11434/v1",
                localModel: parsed.localModel || "llama3.2",
                cloudUrl: parsed.cloudUrl || "https://generativelanguage.googleapis.com/v1beta/openai/",
                cloudKey: parsed.cloudKey || "",
                cloudModel: parsed.cloudModel === "gemini-1.5-flash" &&
                    (!parsed.cloudUrl || parsed.cloudUrl.startsWith("https://generativelanguage.googleapis.com/"))
                    ? "gemini-2.5-flash" : parsed.cloudModel || "gemini-2.5-flash"
            };
        } catch (e) {
            return {
                provider: "local",
                localUrl: "http://localhost:11434/v1",
                localModel: "llama3.2",
                cloudUrl: "https://generativelanguage.googleapis.com/v1beta/openai/",
                cloudKey: "",
                cloudModel: "gemini-2.5-flash"
            };
        }
    }

    // Modern Settings Tabs Navigation
    const settingsTabBtns = document.querySelectorAll(".settings-tab-btn");
    const settingsTabPanes = document.querySelectorAll(".settings-tab-pane");

    settingsTabBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            const tab = btn.dataset.tab;
            settingsTabBtns.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            settingsTabPanes.forEach(pane => {
                if (pane.id === `tab-pane-${tab}`) {
                    pane.classList.remove("hidden");
                } else {
                    pane.classList.add("hidden");
                }
            });
            if (tab === "health") {
                sendIPC("get_system_health", {});
            }
        });
    });

    document.getElementById("btn-refresh-health")?.addEventListener("click", () => {
        sendIPC("get_system_health", {});
    });

    // 3 Visual Choice Cards for AI Provider
    const aiModeCards = document.querySelectorAll(".ai-mode-card");
    function selectAIMode(mode) {
        aiModeCards.forEach(card => {
            if (card.dataset.mode === mode) {
                card.classList.add("selected");
            } else {
                card.classList.remove("selected");
            }
        });
        if (aiRadioLocal) aiRadioLocal.checked = (mode === "local");
        if (aiRadioCloud) aiRadioCloud.checked = (mode === "cloud");
        if (aiRadioOff) aiRadioOff.checked = (mode === "off");

        if (mode === "local") {
            aiConfigLocal?.classList.remove("hidden");
            aiConfigCloud?.classList.add("hidden");
        } else if (mode === "cloud") {
            aiConfigLocal?.classList.add("hidden");
            aiConfigCloud?.classList.remove("hidden");
        } else {
            aiConfigLocal?.classList.add("hidden");
            aiConfigCloud?.classList.add("hidden");
        }
    }

    aiModeCards.forEach(card => {
        card.addEventListener("click", () => {
            selectAIMode(card.dataset.mode);
        });
    });

    // Quick Chips for Local AI Model
    document.querySelectorAll(".preset-pill").forEach(pill => {
        pill.addEventListener("click", () => {
            const m = pill.dataset.model;
            if (aiLocalModel) aiLocalModel.value = m;
        });
    });

    // Cloud Provider Preset Buttons
    const cloudPresetBtns = document.querySelectorAll(".cloud-preset-btn");
    const cloudProviders = {
        gemini: {
            url: "https://generativelanguage.googleapis.com/v1beta/openai/",
            model: "gemini-2.5-flash"
        },
        deepseek: {
            url: "https://api.deepseek.com/v1",
            model: "deepseek-chat"
        },
        openai: {
            url: "https://api.openai.com/v1",
            model: "gpt-4o-mini"
        },
        groq: {
            url: "https://api.groq.com/openai/v1",
            model: "llama-3.3-70b-versatile"
        }
    };

    cloudPresetBtns.forEach(btn => {
        btn.addEventListener("click", () => {
            cloudPresetBtns.forEach(b => b.classList.remove("active"));
            btn.classList.add("active");
            const prov = btn.dataset.provider;
            if (cloudProviders[prov]) {
                if (aiCloudUrl) aiCloudUrl.value = cloudProviders[prov].url;
                if (aiCloudModel) aiCloudModel.value = cloudProviders[prov].model;
            }
        });
    });

    aiCloudKey?.addEventListener("input", () => {
        const key = aiCloudKey.value.trim();
        let provider;
        if (key.startsWith("AQ.") || key.startsWith("AIzaSy")) provider = "gemini";
        else if (key.startsWith("gsk_")) provider = "groq";
        else if (key.startsWith("sk-") && !key.startsWith("sk-ant")) {
            provider = document.querySelector('.cloud-preset-btn.active')?.dataset.provider === "deepseek"
                ? "deepseek" : "openai";
        }
        if (provider) {
            selectAIMode("cloud");
            document.querySelector(`.cloud-preset-btn[data-provider="${provider}"]`)?.click();
        }
    });

    // Password Visibility Toggle for Cloud API Key
    const btnToggleKey = document.getElementById("btn-toggle-key-visibility");
    if (btnToggleKey && aiCloudKey) {
        btnToggleKey.addEventListener("click", () => {
            const isPass = aiCloudKey.type === "password";
            aiCloudKey.type = isPass ? "text" : "password";
            btnToggleKey.innerHTML = isPass
                ? `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-eye-off"><path d="M9.88 9.88a3 3 0 1 0 4.24 4.24"/><path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68"/><path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61"/><line x1="2" x2="22" y1="2" y2="22"/></svg>`
                : `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-eye"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;
        });
    }

    function openSettingsModal() {
        txturlServiceInput.value = localStorage.getItem("note_local_txturl_service") || "https://michaeltran8386.github.io/note-app/";
        const aiCfg = getAIConfig();
        selectAIMode(aiCfg.provider || "local");

        if (aiLocalUrl) aiLocalUrl.value = aiCfg.localUrl;
        if (aiLocalModel) aiLocalModel.value = aiCfg.localModel;
        if (aiCloudUrl) aiCloudUrl.value = aiCfg.cloudUrl;
        if (aiCloudKey) aiCloudKey.value = aiCfg.cloudKey;
        if (aiCloudModel) aiCloudModel.value = aiCfg.cloudModel;
        cloudPresetBtns.forEach(btn => {
            btn.classList.toggle("active", cloudProviders[btn.dataset.provider]?.url.replace(/\/+$/, "") ===
                aiCfg.cloudUrl.replace(/\/+$/, ""));
        });
        if (testLocalResult) testLocalResult.textContent = "";
        if (testCloudResult) testCloudResult.textContent = "";

        // Reset to first tab (AI) on open
        settingsTabBtns[0]?.click();

        settingsModal.classList.remove("hidden");
    }

    function closeSettingsModal() {
        settingsModal.classList.add("hidden");
    }

    // ===== Kết nối M-VERSE (B3.2): token chỉ đi xuống native một lần, native không gửi lại =====
    const mverseUrlInput = document.getElementById("mverse-url-input");
    const mverseTokenInput = document.getElementById("mverse-token-input");
    const mverseStatus = document.getElementById("mverse-status");
    const btnMverseConnect = document.getElementById("btn-mverse-connect");
    const btnMverseDisconnect = document.getElementById("btn-mverse-disconnect");
    const MVERSE_ERRORS = {
        INVALID_URL: "Địa chỉ không hợp lệ (máy khác phải dùng https).",
        INVALID_TOKEN: "Token không đúng định dạng mvt_….",
        NETWORK_ERROR: "Không kết nối được máy chủ M-VERSE.",
        SERVER_UNAVAILABLE: "Máy chủ M-VERSE đang không phản hồi.",
        UNAUTHENTICATED: "Token sai hoặc đã bị thu hồi.",
        RATE_LIMITED: "Xác thực sai quá nhiều lần, hãy thử lại sau ít phút.",
        TOKEN_SCOPE_FORBIDDEN: "Token không có quyền dùng Note API.",
        NOT_CONFIGURED: "Chưa kết nối M-VERSE (Cài đặt → M-VERSE).",
        NOT_FOUND: "Note không còn trên M-VERSE.",
        INVALID_TAB_ID: "Tab M-VERSE không hợp lệ.",
        NOT_LOADED: "Note chưa tải xong từ máy chủ.",
        VALIDATION_ERROR: "Máy chủ từ chối dữ liệu (tên 1–200 ký tự, nội dung tối đa 1 MiB).",
        SAVE_FAILED: "Không lưu được thông tin kết nối trên máy này.",
        REMOVE_FAILED: "Không xóa được thông tin kết nối.",
        BAD_RESPONSE: "Máy chủ trả về dữ liệu không đúng (sai địa chỉ?).",
        INVALID_TAB: "Tab không phải note local hợp lệ.",
        INVALID_UTF8: "File note có ký tự hỏng mã hóa; không gửi để tránh làm sai nội dung.",
        TOO_LARGE: "Note lớn hơn 1 MiB.",
        BUSY: "Đang nhập một lượt khác, hãy chờ xong.",
        NOTHING_SELECTED: "Chưa chọn note local nào.",
        ASSET_READ_FAILED: "Không đọc được một file ảnh của note; note chưa được tạo.",
        ASSET_TOO_LARGE: "Có ảnh lớn hơn 10 MiB; note chưa được tạo.",
    };

    function mverseErrorText(code) {
        return MVERSE_ERRORS[code] || ("Lỗi: " + code);
    }

    // ===== Note M-VERSE (B3.3–B3.4): danh sách, mở, tạo, lưu qua native =====
    const mverseBar = document.getElementById("mverse-bar");
    const mverseBarText = document.getElementById("mverse-bar-text");
    const btnMverseRetry = document.getElementById("btn-mverse-retry");
    const mverseNotesModal = document.getElementById("mverse-notes-modal");
    const mverseNotesList = document.getElementById("mverse-notes-list");
    const mverseNotesStatus = document.getElementById("mverse-notes-status");

    function setMverseBar(text, isError, showRetry) {
        mverseBar.classList.remove("hidden");
        mverseBar.classList.toggle("error", !!isError);
        mverseBarText.textContent = text;
        btnMverseRetry.classList.toggle("hidden", !showRetry);
    }

    function showMverseLoading() {
        mvState = { loaded: false, conflict: false, unsaved: false };
        editor.innerHTML = "";
        editor.contentEditable = "false";
        setMverseBar("Đang tải note từ M-VERSE…", false);
    }

    function applyMverseView(p) {
        const mv = p.source === "mverse";
        mvState = { loaded: mv && !p.loading && !p.load_error, conflict: false, unsaved: false };
        editor.contentEditable = (!mv || mvState.loaded) ? "true" : "false";
        if (!mv) {
            mverseBar.classList.add("hidden");
            return;
        }
        if (!mvState.loaded) {
            // Ô bảng/khối tự đặt contenteditable=true; tắt hết khi chưa tải được (không bao giờ lưu nội dung rỗng — D8).
            editor.querySelectorAll('[contenteditable="true"]').forEach((el) => el.setAttribute("contenteditable", "false"));
        }
        if (p.loading) setMverseBar("Đang tải note từ M-VERSE…", false);
        else if (p.load_error) setMverseBar("Không tải được note: " + mverseErrorText(p.load_error) + " Note đang chỉ đọc, không lưu gì.", true);
        else setMverseBar("Note M-VERSE — tự lưu lên máy chủ khi bạn gõ.", false);
    }

    // Kết quả lưu của native (chỉ báo "Đã lưu" khi máy chủ đã nhận — D6).
    function handleMverseSaveResult(p) {
        if (p.tab_id !== currentTabId) {
            if (!p.ok) showToast("Một note M-VERSE ở tab khác chưa lưu được: " + mverseErrorText(p.error_code), 6000);
            return;
        }
        if (p.ok) {
            mvState.unsaved = false;
            setMverseBar(p.pending ? "Đang lưu lên M-VERSE…" : "✓ Đã lưu lên M-VERSE.", false);
        } else if (p.error_code === "VERSION_CONFLICT") {
            mvState.conflict = true;
            if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
            setMverseBar("Note đã được sửa ở nơi khác (Hub/iPhone). Thay đổi ở đây CHƯA lưu và tự lưu đã dừng. Sao chép phần cần giữ rồi bấm Tải lại.", true);
        } else {
            mvState.unsaved = true;
            setMverseBar("Chưa lưu: " + mverseErrorText(p.error_code) + " Nội dung vẫn còn ở đây.", true, true);
        }
    }

    function formatMverseTime(iso) {
        const d = new Date(iso);
        return isNaN(d) ? "" : d.toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" });
    }

    function renderMverseNotes(p) {
        mverseNotesList.innerHTML = "";
        if (!p.ok) {
            mverseNotesStatus.textContent = mverseErrorText(p.error_code);
            return;
        }
        mverseNotesStatus.textContent = p.items.length ? "" : "Chưa có note nào trên M-VERSE.";
        p.items.forEach((item) => {
            const row = document.createElement("div");
            row.className = "search-result-item";
            row.tabIndex = 0;
            const title = document.createElement("span");
            title.textContent = item.title;
            const time = document.createElement("span");
            time.className = "mverse-note-time";
            time.textContent = formatMverseTime(item.updated_at);
            row.append(title, time);
            const open = () => openMverseNote(item.id, item.title);
            row.addEventListener("click", open);
            row.addEventListener("keydown", (e) => { if (e.key === "Enter") open(); });
            mverseNotesList.appendChild(row);
        });
    }

    function openMverseNote(noteId, title) {
        mverseNotesModal.classList.add("hidden");
        if (!confirmLeaveMverse()) return;
        const tabId = "mv_" + noteId;
        hideImageResizer();
        flushCurrentSave();
        if (!tabs.some((t) => t.id === tabId)) tabs.push({ id: tabId, title: title });
        currentTabId = tabId;
        renderTabs();
        showMverseLoading();
        sendIPC("mverse_open", { note_id: noteId, title: title });
    }

    document.getElementById("btn-mverse-notes")?.addEventListener("click", () => {
        mverseNotesList.innerHTML = "";
        mverseNotesStatus.textContent = "Đang tải danh sách…";
        mverseNotesModal.classList.remove("hidden");
        sendIPC("mverse_list", {});
    });
    // ===== Nhập note local lên M-VERSE (B4.2–B4.3) — native đọc file/ảnh và gửi; JS chỉ chọn và hiện kết quả =====
    const mverseImportModal = document.getElementById("mverse-import-modal");
    const mverseImportList = document.getElementById("mverse-import-list");
    const mverseImportStatus = document.getElementById("mverse-import-status");
    const btnMverseImportRun = document.getElementById("btn-mverse-import-run");
    const IMPORT_LABELS = {
        ready: "",
        imported: "✓ Đã nhập",
        already: "Đã nhập trước đó (không tạo bản mới)",
    };

    function importStateText(status, errorCode, images, missing) {
        if (status === "failed") return "Lỗi: " + mverseErrorText(errorCode);
        if (status === "ready") return images ? images + " ảnh" : "";
        const text = IMPORT_LABELS[status] ?? status;
        // Ảnh không còn file trên máy: note vẫn nhập, chỗ ảnh đó giữ đường dẫn cũ (không hiện được trên Hub).
        return missing ? text + " — thiếu " + missing + " ảnh trên máy này" : text;
    }

    function setImportRowState(row, status, errorCode, noteId, missing) {
        const state = row.querySelector(".mverse-import-state");
        state.textContent = importStateText(status, errorCode, Number(row.dataset.images || 0), missing || 0);
        state.classList.toggle("error", status === "failed");
        row.querySelector(".mverse-import-open")?.remove();
        if ((status === "imported" || status === "already") && noteId) {
            const open = document.createElement("button");
            open.className = "btn-secondary mverse-import-open";
            open.textContent = "Mở";
            open.addEventListener("click", () => {
                mverseImportModal.classList.add("hidden");
                openMverseNote(noteId, row.dataset.title);
            });
            row.appendChild(open);
        }
        const cb = row.querySelector("input");
        if (status !== "ready") cb.checked = false;
        cb.disabled = status !== "ready" && status !== "failed";  // lỗi thì chọn lại để thử lần nữa
    }

    function renderImportList(p) {
        mverseImportList.innerHTML = "";
        mverseImportStatus.textContent = p.items.length ? "Chọn note cần nhập." : "Không có note local nào.";
        p.items.forEach((item) => {
            const row = document.createElement("div");
            row.className = "search-result-item mverse-import-row";
            row.dataset.tabId = item.tab_id;
            row.dataset.title = item.title;
            row.dataset.images = String(item.images || 0);
            const label = document.createElement("label");
            const cb = document.createElement("input");
            cb.type = "checkbox";
            const title = document.createElement("span");
            title.textContent = item.title;
            label.append(cb, title);
            const state = document.createElement("span");
            state.className = "mverse-import-state";
            row.append(label, state);
            mverseImportList.appendChild(row);
            setImportRowState(row, item.status, item.error_code, "");
        });
        btnMverseImportRun.disabled = false;
    }

    function importRow(tabId) {
        return Array.from(mverseImportList.querySelectorAll(".mverse-import-row")).find((r) => r.dataset.tabId === tabId);
    }

    function handleImportResult(p) {
        const row = importRow(p.tab_id);
        if (row) setImportRowState(row, p.status, p.error_code, p.note_id, p.missing_images);
    }

    function handleImportDone(p) {
        btnMverseImportRun.disabled = false;
        mverseImportStatus.textContent = p.ok ? "Đã xử lý xong." : mverseErrorText(p.error_code);
    }

    document.getElementById("btn-mverse-import")?.addEventListener("click", () => {
        mverseNotesModal.classList.add("hidden");
        if (!isMverseTab(currentTabId)) flushCurrentSave();  // nhập đúng bản vừa gõ của tab local đang mở
        mverseImportList.innerHTML = "";
        mverseImportStatus.textContent = "Đang đọc danh sách note local…";
        btnMverseImportRun.disabled = true;
        mverseImportModal.classList.remove("hidden");
        sendIPC("mverse_import_list", {});
    });
    document.getElementById("btn-close-mverse-import")?.addEventListener("click", () => mverseImportModal.classList.add("hidden"));
    btnMverseImportRun?.addEventListener("click", () => {
        const ids = Array.from(mverseImportList.querySelectorAll(".mverse-import-row"))
            .filter((r) => r.querySelector("input").checked).map((r) => r.dataset.tabId);
        if (!ids.length) {
            mverseImportStatus.textContent = "Chưa chọn note nào.";
            return;
        }
        if (!isMverseTab(currentTabId)) flushCurrentSave();
        btnMverseImportRun.disabled = true;
        mverseImportStatus.textContent = "Đang nhập…";
        ids.forEach((id) => {
            const state = importRow(id).querySelector(".mverse-import-state");
            state.textContent = "Đang gửi…";
            state.classList.remove("error");
        });
        sendIPC("mverse_import", { tab_ids: ids });
    });
    document.getElementById("btn-close-mverse-notes")?.addEventListener("click", () => mverseNotesModal.classList.add("hidden"));
    document.getElementById("btn-mverse-create")?.addEventListener("click", () => {
        mverseNotesModal.classList.add("hidden");
        if (!confirmLeaveMverse()) return;
        hideImageResizer();
        flushCurrentSave();
        showToast("Đang tạo note M-VERSE…", 2500);
        sendIPC("mverse_create", {});
    });
    document.getElementById("btn-mverse-reload")?.addEventListener("click", () => {
        if (!isMverseTab(currentTabId)) return;
        if (!confirmLeaveMverse("Tải lại sẽ BỎ các thay đổi chưa lưu ở đây và hiện bản trên máy chủ. Tiếp tục?")) return;
        if (saveTimeout) { clearTimeout(saveTimeout); saveTimeout = null; }
        showMverseLoading();
        sendIPC("switch_tab", { tab_id: currentTabId });
    });
    btnMverseRetry?.addEventListener("click", () => {
        if (isMverseTab(currentTabId)) flushCurrentSave();
    });

    function updateMverseStatus(p) {
        if (!mverseStatus) return;
        btnMverseConnect.disabled = false;
        if (p.url) mverseUrlInput.value = p.url;
        if (p.connected) mverseTokenInput.value = "";
        const err = p.error_code ? (MVERSE_ERRORS[p.error_code] || ("Lỗi: " + p.error_code)) : "";
        let text;
        if (p.connected) text = "✓ Đã kết nối M-VERSE.";
        else if (p.configured) text = "Đã lưu kết nối nhưng chưa dùng được. " + err;
        else text = err ? err : "Chưa kết nối M-VERSE.";
        mverseStatus.textContent = text;
    }

    btnMverseConnect?.addEventListener("click", () => {
        btnMverseConnect.disabled = true;
        mverseStatus.textContent = "Đang kiểm tra kết nối…";
        sendIPC("mverse_connect", { url: mverseUrlInput.value.trim(), token: mverseTokenInput.value.trim() });
    });
    btnMverseDisconnect?.addEventListener("click", () => {
        if (!confirm("Ngắt kết nối và xóa token M-VERSE khỏi máy này?")) return;
        sendIPC("mverse_disconnect", {});
    });
    document.querySelector('.settings-tab-btn[data-tab="mverse"]')?.addEventListener("click", () => {
        mverseStatus.textContent = "Đang kiểm tra kết nối…";
        sendIPC("mverse_get_status", {});
    });

    btnSettings.addEventListener("click", openSettingsModal);
    btnCloseSettings.addEventListener("click", closeSettingsModal);
    btnSaveSettings.addEventListener("click", () => {
        const service = txturlServiceInput.value.trim() || "https://michaeltran8386.github.io/note-app/";
        localStorage.setItem("note_local_txturl_service", service);

        const selectedProvider = document.querySelector(".ai-mode-card.selected")?.dataset.mode || "local";
        selectAIMode(selectedProvider);
        const aiCfg = {
            provider: selectedProvider,
            localUrl: aiLocalUrl?.value.trim() || "http://localhost:11434/v1",
            localModel: aiLocalModel?.value.trim() || "llama3.2",
            cloudUrl: aiCloudUrl?.value.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/",
            cloudKey: aiCloudKey?.value.trim() || "",
            cloudModel: aiCloudModel?.value.trim() || "gemini-2.5-flash"
        };
        localStorage.setItem("note_local_ai_config", JSON.stringify(aiCfg));

        closeSettingsModal();
        showToast("Đã lưu cài đặt và cấu hình AI thành công!");
    });

    // Test Local AI
    btnTestLocalAi?.addEventListener("click", async () => {
        if (!testLocalResult) return;
        testLocalResult.className = "test-result";
        testLocalResult.textContent = "Đang kiểm tra kết nối...";
        const url = (aiLocalUrl?.value.trim() || "http://localhost:11434/v1").replace(/\/+$/, "");
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(`${url}/models`, { method: "GET", signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
                testLocalResult.className = "test-result success";
                testLocalResult.textContent = "✓ Kết nối Ollama thành công!";
            } else {
                testLocalResult.className = "test-result error";
                testLocalResult.textContent = `✗ HTTP ${res.status}`;
            }
        } catch (e) {
            testLocalResult.className = "test-result error";
            testLocalResult.textContent = "✗ Không kết nối được. Hãy chạy 'ollama run <model>'";
        }
    });

    // Test Cloud AI
    btnTestCloudAi?.addEventListener("click", async () => {
        if (!testCloudResult) return;
        testCloudResult.className = "test-result";
        testCloudResult.textContent = "Đang kiểm tra API Key...";
        const url = (aiCloudUrl?.value.trim() || "https://generativelanguage.googleapis.com/v1beta/openai/").replace(/\/+$/, "");
        const key = aiCloudKey?.value.trim() || "";
        const model = aiCloudModel?.value.trim() || "gemini-2.5-flash";
        if (!key) {
            testCloudResult.className = "test-result error";
            testCloudResult.textContent = "✗ Vui lòng nhập API Key";
            return;
        }
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 6000);
            const res = await fetch(`${url}/chat/completions`, {
                method: "POST",
                headers: {
                    "Content-Type": "application/json",
                    "Authorization": `Bearer ${key}`
                },
                body: JSON.stringify({
                    model: model,
                    messages: [{ role: "user", content: "ping" }],
                    max_tokens: 5
                }),
                signal: controller.signal
            });
            clearTimeout(timeoutId);
            if (res.ok) {
                testCloudResult.className = "test-result success";
                testCloudResult.textContent = "✓ API Key hợp lệ và sẵn sàng!";
            } else {
                const errJson = await res.json().catch(() => ({}));
                testCloudResult.className = "test-result error";
                testCloudResult.textContent = `✗ Lỗi ${res.status}: ${errJson.error?.message || res.statusText}`;
            }
        } catch (e) {
            testCloudResult.className = "test-result error";
            testCloudResult.textContent = "✗ Lỗi kết nối mạng: " + (e.message || e);
        }
    });

    // ==========================================
    // GLOBAL KEYBOARD SHORTCUTS
    // ==========================================
    window.addEventListener("keydown", function(e) {
        // Ctrl + / : Tìm kiếm tab nhanh
        if (e.ctrlKey && (e.key === "/" || e.code === "Slash")) {
            e.preventDefault();
            if (tabSearchModal.classList.contains("hidden")) {
                openTabSearchModal();
            } else {
                closeTabSearchModal();
            }
            return;
        }

        // Ctrl + Tab / Ctrl + Shift + Tab : Chuyển tiếp / cycle tab
        if (e.ctrlKey && e.key === "Tab") {
            e.preventDefault();
            cycleTab(!e.shiftKey);
            return;
        }

        // Ctrl + N : Tạo tab mới
        if (e.ctrlKey && (e.key === "n" || e.key === "N")) {
            e.preventDefault();
            btnAddTab.click();
            return;
        }

        // Ctrl + Shift + T : Khôi phục tab vừa đóng từ Thùng rác
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "t" || e.key === "T")) {
            e.preventDefault();
            restoreLastClosedTab();
            return;
        }

        // Ctrl + W : Đóng tab hiện tại
        if ((e.ctrlKey || e.metaKey) && (e.key === "w" || e.key === "W")) {
            e.preventDefault();
            if (currentTabId && typeof closeTab === "function") {
                closeTab(currentTabId);
            }
            return;
        }

        // Ctrl + O : Mở file ngoài ở chế độ Chỉ xem
        if ((e.ctrlKey || e.metaKey) && (e.key === "o" || e.key === "O")) {
            e.preventDefault();
            sendIPC("open_external_file", {});
            return;
        }

        // Ctrl + Z / Ctrl + Y / Ctrl + Shift + Z : Block-level Undo / Redo (nhường Canvas vẽ khi modal vẽ đang mở)
        const drawModalEl = document.getElementById("draw-modal");
        const isDrawModalOpen = drawModalEl && !drawModalEl.classList.contains("hidden");
        if (isDrawModalOpen && (e.ctrlKey || e.metaKey)) {
            const k = e.key.toLowerCase();
            if (k === "z" && !e.shiftKey && window.__NoteLocalDraw?.undo) {
                e.preventDefault();
                window.__NoteLocalDraw.undo();
                return;
            }
            if ((k === "y" || (k === "z" && e.shiftKey)) && window.__NoteLocalDraw?.redo) {
                e.preventDefault();
                window.__NoteLocalDraw.redo();
                return;
            }
        }
        if (!isDrawModalOpen && (e.ctrlKey || e.metaKey) && !isGlobalComposing) {
            const k = e.key.toLowerCase();
            if (k === "z" && !e.shiftKey && typeof performBlockUndo === "function" && performBlockUndo()) {
                e.preventDefault();
                return;
            }
            if ((k === "y" || (k === "z" && e.shiftKey)) && typeof performBlockRedo === "function" && performBlockRedo()) {
                e.preventDefault();
                return;
            }
        }

        // Ctrl + L : Đổi giao diện Sáng / Tối (Dark / Light mode)
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "l" || e.key === "L")) {
            e.preventDefault();
            toggleTheme();
            return;
        }

        // Ctrl + Shift + ArrowUp / ArrowDown : Di chuyển dòng/khối lên xuống bằng bàn phím
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            const activeEl = document.activeElement;
            if (activeEl === editor || editor.contains(activeEl)) {
                e.preventDefault();
                if (typeof moveCurrentBlock === "function") {
                    moveCurrentBlock(e.key === "ArrowUp" ? -1 : 1);
                }
                return;
            }
        }

        // Ctrl + Shift + V : Đánh dấu dán văn bản thuần (strip HTML)
        if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "v" || e.key === "V")) {
            forcePlainPasteOnce = true;
            setTimeout(() => { forcePlainPasteOnce = false; }, 500);
            return;
        }

        // Ctrl + E : Bật/tắt Inline Code cho đoạn đang chọn
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "e" || e.key === "E")) {
            const activeEl = document.activeElement;
            if (activeEl === editor || editor.contains(activeEl)) {
                e.preventDefault();
                if (typeof toggleInlineCodeSelection === "function") {
                    toggleInlineCodeSelection();
                }
                return;
            }
        }

        // Ctrl + K : Gắn / sửa liên kết cho đoạn đang chọn
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "k" || e.key === "K")) {
            const activeEl = document.activeElement;
            if (activeEl === editor || editor.contains(activeEl)) {
                e.preventDefault();
                if (typeof openQuickLinkAtSelection === "function") {
                    openQuickLinkAtSelection();
                }
                return;
            }
        }

        // Ctrl + F / Ctrl + H : Tìm kiếm & Thay thế trong ghi chú
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "f" || e.key === "F" || e.key === "h" || e.key === "H")) {
            e.preventDefault();
            if (typeof openFindReplaceBar === "function") {
                openFindReplaceBar(e.key === "h" || e.key === "H");
            }
            return;
        }

        // Ctrl + D : Nhân bản block hiện tại (Notion style)
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (e.key === "d" || e.key === "D")) {
            const activeEl = document.activeElement;
            if (activeEl === editor || editor.contains(activeEl)) {
                e.preventDefault();
                const sel = window.getSelection();
                const anchor = sel && sel.rangeCount > 0
                    ? (sel.anchorNode.nodeType === Node.TEXT_NODE ? sel.anchorNode.parentElement : sel.anchorNode)
                    : null;
                const blk = anchor?.closest?.("#editor li, #editor > *, .block-column > *");
                if (blk && blk !== editor) {
                    recordBlockUndoSnapshot();
                    const clone = blk.cloneNode(true);
                    blk.after(clone);
                    setupCheckboxListeners();
                    collapseCaret(clone);
                    triggerSave();
                }
                return;
            }
        }

        // Ctrl + J : Bật/Tắt trợ lý AI (Notion AI)
        if (e.ctrlKey && (e.key === "j" || e.key === "J")) {
            e.preventDefault();
            if (typeof toggleAIPromptBar === "function") {
                toggleAIPromptBar();
            }
            return;
        }

        // Escape: Đóng các modal đang mở
        if (e.key === "Escape") {
            const findBar = document.getElementById("find-replace-bar");
            if (findBar && !findBar.classList.contains("hidden")) {
                findBar.classList.add("hidden");
                editor.focus();
            } else if (isDrawModalOpen && window.__NoteLocalDraw?.closeModal) {
                window.__NoteLocalDraw.closeModal();
            } else if (typeof closeAIPromptBar === "function" && document.getElementById("ai-prompt-bar") && !document.getElementById("ai-prompt-bar").classList.contains("hidden")) {
                closeAIPromptBar();
            } else if (typeof closeSlashMenu === "function" && document.getElementById("slash-menu") && !document.getElementById("slash-menu").classList.contains("hidden")) {
                closeSlashMenu();
            } else if (typeof hideBubbleToolbar === "function" && document.getElementById("bubble-toolbar") && !document.getElementById("bubble-toolbar").classList.contains("hidden")) {
                hideBubbleToolbar();
            } else if (document.getElementById("block-menu-popover") && !document.getElementById("block-menu-popover").classList.contains("hidden")) {
                document.getElementById("block-menu-popover").classList.add("hidden");
            } else if (sharePopover && !sharePopover.classList.contains("hidden")) {
                closeSharePopover();
            } else if (!imageLightboxModal.classList.contains("hidden")) {
                closeLightbox();
            } else if (!tabSearchModal.classList.contains("hidden")) {
                closeTabSearchModal();
            } else if (!settingsModal.classList.contains("hidden")) {
                closeSettingsModal();
            } else if (!renameModal.classList.contains("hidden")) {
                closeRenameModal();
            }
        }
    });

    // ==========================================
    // XỬ LÝ ẢNH TỰ ĐỘNG CHUYỂN THÀNH DATA URL KHI CHIA SẺ
    // ==========================================
    function compressImageViaCanvas(imgNode) {
        try {
            const canvas = document.createElement("canvas");
            const ctx = canvas.getContext("2d");
            let w = imgNode.naturalWidth || imgNode.width || 800;
            let h = imgNode.naturalHeight || imgNode.height || 600;
            const maxDim = 360;
            if (w > maxDim || h > maxDim) {
                if (w > h) {
                    h = Math.round((h * maxDim) / w);
                    w = maxDim;
                } else {
                    w = Math.round((w * maxDim) / h);
                    h = maxDim;
                }
            }
            canvas.width = w;
            canvas.height = h;
            ctx.drawImage(imgNode, 0, 0, w, h);
            return canvas.toDataURL("image/jpeg", 0.45);
        } catch (err) {
            console.warn("Canvas compression fallback:", err);
            return imgNode.src;
        }
    }

    async function getImageShareSrc(imgNode) {
        // 1. Nếu là URL web công khai (không phải notelocal.app)
        if (imgNode.src && imgNode.src.startsWith("http") && !imgNode.src.includes("notelocal.app")) {
            return imgNode.src;
        }
        // 2. Nếu đã là Data URL trực tiếp
        if (imgNode.src && imgNode.src.startsWith("data:image/")) {
            if (imgNode.src.length > 80000) {
                return compressImageViaCanvas(imgNode);
            }
            return imgNode.src;
        }
        // 3. Nếu là ảnh nội bộ https://notelocal.app/assets/xxx.png
        return compressImageViaCanvas(imgNode);
    }

    async function getNoteMarkdown() {
        let lines = [];
        const children = Array.from(editor.childNodes);
        for (const node of children) {
            if (node.nodeType === Node.TEXT_NODE) {
                const txt = node.textContent.trim();
                if (txt) lines.push(txt);
            } else if (node.nodeType === Node.ELEMENT_NODE) {
                const tag = node.tagName.toUpperCase();

                // 0.0 Toggle, Code Block & Drawing Canvas
                if (node.classList && node.classList.contains("block-toggle")) {
                    lines.push(serializeToggleBlockNode(node));
                } else if ((node.classList && node.classList.contains("block-code")) || tag === "PRE") {
                    lines.push(serializeCodeBlockNode(node));
                } else if (node.classList && node.classList.contains("block-drawing")) {
                    const drawMd = serializeDrawingBlockNode(node);
                    if (drawMd) lines.push(drawMd);
                }
                // 0.1 Bố cục đa cột (Multi-column Layout kiểu Notion)
                else if (node.classList && node.classList.contains("block-columns")) {
                    lines.push(node.outerHTML);
                }
                // 0.2 Hộp lưu ý (Callout)
                else if (node.classList && node.classList.contains("block-callout")) {
                    const calloutSpan = node.querySelector(".callout-text");
                    const txt = calloutSpan
                        ? serializeInlineHtmlToMarkdown(calloutSpan).trim()
                        : node.textContent.replace(/^[💡ℹ️⚠️📌🔥✨]\s*/, "").trim();
                    lines.push(`> [!NOTE]\n> ${txt}`);
                }
                // 0. Bảng biểu (Table hoặc .table-wrapper) - Phải kiểm tra TRƯỚC các thẻ DIV / P
                else if (tag === "TABLE" || (node.classList && node.classList.contains("table-wrapper")) || (node.querySelector && node.querySelector("table.note-table"))) {
                    const tbl = (tag === "TABLE") ? node : node.querySelector("table.note-table");
                    if (tbl) {
                        lines.push(serializeTableToCleanHtml(tbl));
                    }
                } else if (node.classList && (node.classList.contains("note-link-wrap") || node.querySelector(".note-link-wrap") || node.classList.contains("link-card") || node.querySelector(".link-card"))) {
                    const wrap = node.classList.contains("note-link-wrap") ? node : (node.querySelector(".note-link-wrap") || node.querySelector(".link-card") || node);
                    const title = wrap.dataset.title || wrap.querySelector(".note-link, .link-card-title")?.textContent?.trim() || "";
                    const url = wrap.dataset.url || "";
                    if (url) {
                        lines.push(`[${title || url}](${url})`);
                    }
                } else if (tag === "UL" || tag === "OL") {
                    lines.push(...serializeListNode(node, 0));
                } else if (tag === "LI") {
                    const txt = node.textContent.trim();
                    if (txt) lines.push(`- ${txt}`);
                } else if (node.classList.contains("todo-item")) {
                    const cb = node.querySelector(".todo-check");
                    const span = node.querySelector(".todo-text");
                    const mark = (cb && cb.checked) ? "x" : " ";
                    let text = span ? span.textContent.trim() : "";
                    const badge = node.querySelector(".reminder-badge");
                    if (badge && badge.dataset.display) {
                        text += ` @${badge.dataset.display}`;
                    }
                    lines.push(`- [${mark}] ${text}`);
                } else if (tag === "H1") {
                    lines.push(`# ${node.textContent.trim()}`);
                } else if (tag === "H2") {
                    lines.push(`## ${node.textContent.trim()}`);
                } else if (tag === "H3") {
                    lines.push(`### ${node.textContent.trim()}`);
                } else if (tag === "BLOCKQUOTE") {
                    lines.push(`> ${node.textContent.trim()}`);
                } else if (tag === "HR") {
                    lines.push("---");
                } else if (tag === "IMG") {
                    const src = await getImageShareSrc(node);
                    let label = "image|30%";
                    if (node.style.width && node.style.width !== "100%") {
                        label = `image|${node.style.width}`;
                    }
                    lines.push(`![${label}](${src})`);
                } else if (tag === "P" || tag === "DIV") {
                    let subtext = "";
                    let hasSub = false;
                    for (const child of Array.from(node.childNodes)) {
                        if (child.nodeType === Node.ELEMENT_NODE) {
                            if (child.classList && (child.classList.contains("note-link-wrap") || child.classList.contains("link-card"))) {
                                hasSub = true;
                                const title = child.dataset.title || child.querySelector(".note-link, .link-card-title")?.textContent?.trim() || "";
                                const url = child.dataset.url || "";
                                if (url) {
                                    lines.push(`[${title || url}](${url})`);
                                }
                            } else if (child.classList && child.classList.contains("todo-item")) {
                                hasSub = true;
                                const cb = child.querySelector(".todo-check");
                                const span = child.querySelector(".todo-text");
                                const mark = (cb && cb.checked) ? "x" : " ";
                                let text = span ? span.textContent.trim() : "";
                                const badge = child.querySelector(".reminder-badge");
                                if (badge && badge.dataset.display) {
                                    text += ` @${badge.dataset.display}`;
                                }
                                lines.push(`- [${mark}] ${text}`);
                            } else if (child.tagName === "IMG") {
                                hasSub = true;
                                const src = await getImageShareSrc(child);
                                let label = "image|30%";
                                if (child.style.width && child.style.width !== "100%") {
                                    label = `image|${child.style.width}`;
                                }
                                lines.push(`![${label}](${src})`);
                            } else {
                                subtext += child.textContent;
                            }
                        } else if (child.nodeType === Node.TEXT_NODE) {
                            subtext += child.textContent;
                        }
                    }
                    if (!hasSub) {
                        const clean = node.textContent.trim();
                        if (clean) lines.push(clean);
                    } else if (subtext.trim()) {
                        lines.push(subtext.trim());
                    }
                }
            }
        }
        return lines.join("\n\n");
    }

    // ==========================================
    // MÃ HÓA CLEAN TEXT URL & RÚT GỌN LINK
    // ==========================================
    async function compressToTxtUrl(text) {
        if (!text) text = "";
        if (window.CompressionStream) {
            const stream = new CompressionStream("deflate-raw");
            const writer = stream.writable.getWriter();
            writer.write(new TextEncoder().encode(text));
            writer.close();
            const buf = await new Response(stream.readable).arrayBuffer();
            const bytes = new Uint8Array(buf);
            let binary = "";
            for (const b of bytes) binary += String.fromCharCode(b);
            return btoa(binary)
                .replace(/\+/g, "-")
                .replace(/\//g, "_")
                .replace(/=/g, "");
        } else {
            return btoa(unescape(encodeURIComponent(text)))
                .replace(/\+/g, "-")
                .replace(/\//g, "_")
                .replace(/=/g, "");
        }
    }

    async function decompressFromTxtUrl(b64url) {
        if (!b64url) return "";
        try {
            const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
            const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
            const bytes = Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));

            if (window.DecompressionStream) {
                const stream = new DecompressionStream("deflate-raw");
                const writer = stream.writable.getWriter();
                writer.write(bytes);
                writer.close();
                return new TextDecoder().decode(
                    await new Response(stream.readable).arrayBuffer()
                );
            } else {
                return decodeURIComponent(escape(atob(padded)));
            }
        } catch (e) {
            try {
                const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/");
                const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
                return decodeURIComponent(escape(atob(padded)));
            } catch (err) {
                console.error("Decompress failed:", err);
                return "";
            }
        }
    }

    async function shortenUrl(longUrl) {
        // 1. Thử TinyURL API
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(`https://tinyurl.com/api-create.php?url=${encodeURIComponent(longUrl)}`, {
                signal: controller.signal
            });
            clearTimeout(timeoutId);
            if (res.ok) {
                const short = (await res.text()).trim();
                if (short.startsWith("http")) return short;
            }
        } catch (e) {
            console.warn("TinyURL shortener failed, trying is.gd:", e);
        }

        // 2. Thử is.gd API làm dự phòng
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 4000);
            const res = await fetch(`https://is.gd/create.php?format=simple&url=${encodeURIComponent(longUrl)}`, {
                signal: controller.signal
            });
            clearTimeout(timeoutId);
            if (res.ok) {
                const short = (await res.text()).trim();
                if (short.startsWith("http")) return short;
            }
        } catch (e) {
            console.warn("is.gd shortener failed:", e);
        }

        // 3. Fallback trả về link gốc nếu ngoại tuyến
        return longUrl;
    }

    // ==========================================
    // POPOVER CHIA SẺ & HỢP NHẤT (SHARE & MERGE)
    // ==========================================
    const sharePopover = document.getElementById("share-popover");
    const shareShortUrlInput = document.getElementById("share-short-url-input");
    const btnCopyShortUrl = document.getElementById("btn-copy-short-url");
    const linkCopyFullUrl = document.getElementById("link-copy-full-url");
    const importUpdateUrlInput = document.getElementById("import-update-url-input");
    const btnApplyUpdateCurrent = document.getElementById("btn-apply-update-current");
    const btnApplyUpdateNew = document.getElementById("btn-apply-update-new");

    let latestFullShareUrl = "";
    let latestShortShareUrl = "";

    function closeTablePicker() {
        if (tablePickerPopover) tablePickerPopover.classList.add("hidden");
    }

    function closeSharePopover() {
        if (sharePopover) sharePopover.classList.add("hidden");
    }

    btnExportUrl.addEventListener("click", async function(e) {
        e.stopPropagation();
        closeTablePicker();
        closeLinkEditPopover();

        // Mở popover chia sẻ
        if (sharePopover) {
            sharePopover.classList.remove("hidden");
        }
        if (shareShortUrlInput) {
            shareShortUrlInput.value = "Đang tạo link...";
        }

        try {
            const activeTab = tabs.find(t => t.id === currentTabId);
            const title = (activeTab && activeTab.title && activeTab.title !== "Ghi chú mới") ? activeTab.title : "";
            const mdContent = await getNoteMarkdown();

            // Nén bằng deflate-raw base64url
            const hash = await compressToTxtUrl(mdContent);
            const serviceBase = localStorage.getItem("note_local_txturl_service") || "https://michaeltran8386.github.io/note-app/";
            const cleanBase = serviceBase.endsWith("/") ? serviceBase : (serviceBase + "/");
            latestFullShareUrl = `${cleanBase}#${hash}`;
            latestShortShareUrl = latestFullShareUrl;

            if (shareShortUrlInput) {
                shareShortUrlInput.value = latestFullShareUrl;
                shareShortUrlInput.focus();
                shareShortUrlInput.select();
            }

            // Tự động sao chép link vào Clipboard ngay lập tức
            if (navigator.clipboard && navigator.clipboard.writeText) {
                try {
                    await navigator.clipboard.writeText(latestFullShareUrl);
                } catch (e) {}
            }
            sendIPC("copy_to_clipboard", { text: latestFullShareUrl });

            // Thông báo người dùng link đã được copy thành công
            if (latestFullShareUrl.length <= 2000) {
                showToast("Đã sao chép link Web vào Clipboard! Đang rút gọn...", 2500);
                sendIPC("shorten_url", { url: latestFullShareUrl });
            } else {
                showToast("Đã sao chép link chia sẻ vào Clipboard!", 3500);
            }

            // Thu thập ảnh và gửi snapshot local
            const imgNodes = editor.querySelectorAll("img");
            const imagePaths = [];
            imgNodes.forEach(function(img) {
                const assetSrc = img.dataset.assetSrc || img.getAttribute("src");
                if (assetSrc && assetSrc.includes("assets/")) {
                    const rel = assetSrc.substring(assetSrc.indexOf("assets/"));
                    imagePaths.push(rel);
                }
            });

            sendIPC("publish_web_share", {
                note_id: currentTabId,
                title: title,
                markdown_content: mdContent,
                referenced_images: imagePaths,
                public_url: latestFullShareUrl
            });
        } catch (err) {
            console.error("Lỗi chia sẻ:", err);
            if (shareShortUrlInput) shareShortUrlInput.value = "Lỗi tạo link";
            showToast("Lỗi khi tạo link: " + err.message, 3500);
        }
    });

    if (btnCopyShortUrl) {
        btnCopyShortUrl.addEventListener("click", async function() {
            const val = shareShortUrlInput.value;
            if (val && !val.startsWith("Đang") && !val.startsWith("Lỗi")) {
                if (navigator.clipboard) await navigator.clipboard.writeText(val);
                sendIPC("copy_to_clipboard", { text: val });
                showToast("Đã sao chép link rút gọn!", 2500);
            }
        });
    }

    if (linkCopyFullUrl) {
        linkCopyFullUrl.addEventListener("click", async function(e) {
            e.preventDefault();
            if (latestFullShareUrl) {
                if (navigator.clipboard) await navigator.clipboard.writeText(latestFullShareUrl);
                sendIPC("copy_to_clipboard", { text: latestFullShareUrl });
                showToast("Đã sao chép link đầy đủ (Offline Hash)!", 2500);
            }
        });
    }

    const pendingUrlResolvers = {};
    let urlResolverSeq = 0;

    function resolveShortUrlViaIPC(shortUrl) {
        return new Promise(resolve => {
            const reqId = "res_" + (++urlResolverSeq) + "_" + Date.now();
            pendingUrlResolvers[reqId] = resolve;
            sendIPC("resolve_url", { url: shortUrl, req_id: reqId });
            setTimeout(() => {
                if (pendingUrlResolvers[reqId]) {
                    delete pendingUrlResolvers[reqId];
                    resolve(shortUrl);
                }
            }, 4000);
        });
    }

    // Helper: Trích xuất Markdown từ link chia sẻ hoặc link rút gọn
    async function extractMarkdownFromUrl(inputUrl) {
        let raw = (inputUrl || "").trim();
        if (!raw) return null;

        // Nếu là link rút gọn TinyURL / is.gd -> theo dấu chuyển hướng qua C++ native
        if (raw.includes("tinyurl.com") || raw.includes("is.gd")) {
            showToast("Đang kết nối link rút gọn...", 2000);
            raw = await resolveShortUrlViaIPC(raw);
        }

        let encodedData = "";
        // 1. Kiểm tra query param ?p= hoặc ?data=
        if (raw.includes("?")) {
            try {
                const parsedUrl = new URL(raw);
                encodedData = parsedUrl.searchParams.get("p") || parsedUrl.searchParams.get("data") || "";
            } catch (e) {}
        }
        // 2. Nếu chưa có, lấy phần sau dấu #
        if (!encodedData && raw.includes("#")) {
            encodedData = raw.split("#")[1];
        }
        // 3. Nếu người dùng dán chuỗi hash thô
        if (!encodedData && !raw.startsWith("http")) {
            encodedData = raw;
        }

        if (!encodedData) return null;

        const md = await decompressFromTxtUrl(encodedData);
        return md;
    }

    async function handleApplyUpdate(mode) {
        const inputVal = importUpdateUrlInput.value.trim();
        if (!inputVal) {
            showToast("Vui lòng dán link bản sửa vào ô nhập!", 2500);
            return;
        }

        const lines = inputVal.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
        if (lines.length === 0) return;

        showToast(lines.length > 1 ? `Đang giải mã và nhập ${lines.length} ghi chú...` : "Đang giải mã bản chỉnh sửa...", 2500);
        
        let successCount = 0;
        for (let i = 0; i < lines.length; i++) {
            const urlItem = lines[i];
            try {
                const md = await extractMarkdownFromUrl(urlItem);
                if (!md) continue;

                // Trích xuất tiêu đề từ dòng đầu tiên có #
                let title = "";
                for (const line of md.split("\n")) {
                    const m = line.match(/^#+\s+(.*\S)/);
                    if (m) {
                        title = m[1].trim();
                        break;
                    }
                }

                const targetMode = (mode === "current" && i === 0) ? "current" : "new_tab";
                sendIPC("import_shared_note", {
                    mode: targetMode,
                    markdown: md,
                    title: title || (lines.length > 1 ? `Ghi chú ${i + 1}` : "Ghi chú chia sẻ")
                });
                successCount++;
            } catch (err) {
                console.warn("Import failed for item:", urlItem, err);
            }
        }

        closeSharePopover();
        importUpdateUrlInput.value = "";
        if (successCount === 0) {
            showToast("Không thể giải mã dữ liệu từ link!", 3000);
        } else if (successCount === 1) {
            showToast(mode === "new_tab" ? "Đã tạo Tab mới từ bản chia sẻ!" : "Đã cập nhật thành công vào Tab hiện tại!", 3500);
        } else {
            showToast(`Đã nhập thành công ${successCount} ghi chú thành các tab!`, 4000);
        }
    }

    if (btnApplyUpdateCurrent) {
        btnApplyUpdateCurrent.addEventListener("click", () => handleApplyUpdate("current"));
    }
    if (btnApplyUpdateNew) {
        btnApplyUpdateNew.addEventListener("click", () => handleApplyUpdate("new_tab"));
    }

    // Đóng popover khi click ra ngoài
    document.addEventListener("click", function(e) {
        if (sharePopover && !sharePopover.classList.contains("hidden")) {
            if (!sharePopover.contains(e.target) && !e.target.closest("#btn-export-url")) {
                closeSharePopover();
            }
        }
    });

    // ==========================================
    // TÍNH NĂNG BẢNG BIỂU (TABLE) PHONG CÁCH OFFICE
    // ==========================================

    function serializeTableToCleanHtml(tableEl) {
        const clone = tableEl.cloneNode(true);
        // Xóa các thanh kéo resizer và nút thao tác nhanh
        clone.querySelectorAll(".col-resizer, .tbl-btn-add-col, .tbl-btn-add-row").forEach(el => el.remove());
        clone.removeAttribute("contenteditable");
        clone.querySelectorAll("*").forEach(el => {
            el.removeAttribute("contenteditable");
            el.classList.remove("resizing");
        });
        // Loại bỏ thead và thuộc tính ead nếu có từ dữ liệu cũ
        clone.querySelectorAll("thead").forEach(th => {
            const tbody = clone.querySelector("tbody") || clone;
            while (th.firstChild) {
                tbody.insertBefore(th.firstChild, tbody.firstChild);
            }
            th.remove();
        });
        clone.querySelectorAll("th[ead]").forEach(th => th.removeAttribute("ead"));
        // Tự động chuẩn hóa link trong ô bảng: biến .note-link-wrap thành <a> sạch, loại bỏ button pencil
        clone.querySelectorAll(".note-link-wrap").forEach(wrap => {
            const url = wrap.dataset.url || "";
            const title = wrap.dataset.title || wrap.querySelector(".note-link")?.textContent?.trim() || url;
            const a = document.createElement("a");
            a.className = "note-link";
            a.href = url;
            a.textContent = title;
            wrap.replaceWith(a);
        });
        clone.querySelectorAll(".note-link-edit-btn, button, svg").forEach(el => el.remove());
        // Chuẩn hóa các khối thẻ p, div bên trong ô cell td, th thành <br> để giữ đúng xuống dòng
        clone.querySelectorAll("td, th").forEach(cell => {
            const hasBlockChildren = Array.from(cell.children).some(el => el.tagName === "P" || el.tagName === "DIV");
            if (hasBlockChildren) {
                const frag = document.createDocumentFragment();
                Array.from(cell.childNodes).forEach(child => {
                    if (child.nodeType === Node.ELEMENT_NODE && (child.tagName === "P" || child.tagName === "DIV")) {
                        if (frag.childNodes.length > 0 && frag.lastChild.nodeName !== "BR") {
                            frag.appendChild(document.createElement("br"));
                        }
                        while (child.firstChild) {
                            frag.appendChild(child.firstChild);
                        }
                    } else {
                        frag.appendChild(child);
                    }
                });
                cell.innerHTML = "";
                cell.appendChild(frag);
            }
        });
        // Tự động chuẩn hóa và bảo vệ cấu trúc hàng: nếu tr có phần tử con không phải td hoặc th
        clone.querySelectorAll("tr").forEach(tr => {
            const children = Array.from(tr.childNodes);
            children.forEach(child => {
                if (child.nodeType === Node.TEXT_NODE) {
                    if (!child.textContent.trim()) {
                        child.remove();
                    } else {
                        const td = document.createElement("td");
                        td.textContent = child.textContent;
                        tr.insertBefore(td, child);
                        child.remove();
                    }
                } else if (child.nodeType === Node.ELEMENT_NODE && child.tagName !== "TD" && child.tagName !== "TH") {
                    const td = document.createElement("td");
                    tr.insertBefore(td, child);
                    if (child.tagName === "P" || child.tagName === "DIV") {
                        while (child.firstChild) {
                            td.appendChild(child.firstChild);
                        }
                        child.remove();
                    } else {
                        td.appendChild(child);
                    }
                }
            });
        });
        if (!clone.classList.contains("note-table")) {
            clone.classList.add("note-table");
        }
        return clone.outerHTML.replace(/\n\s*/g, " ").trim();
    }

    function createTableElement(rows, cols) {
        const wrapper = document.createElement("div");
        wrapper.className = "table-wrapper";
        wrapper.setAttribute("contenteditable", "false");

        const table = document.createElement("table");
        table.className = "note-table";

        // Tạo colgroup
        const colgroup = document.createElement("colgroup");
        const defaultWidth = Math.max(90, Math.min(180, Math.floor(480 / cols)));
        for (let c = 0; c < cols; c++) {
            const col = document.createElement("col");
            col.style.width = defaultWidth + "px";
            colgroup.appendChild(col);
        }
        table.appendChild(colgroup);

        // Tạo thead
        const thead = document.createElement("thead");
        const headTr = document.createElement("tr");
        for (let c = 0; c < cols; c++) {
            const th = document.createElement("th");
            th.setAttribute("contenteditable", "true");
            th.textContent = "Cột " + (c + 1);
            headTr.appendChild(th);
        }
        thead.appendChild(headTr);
        table.appendChild(thead);

        // Tạo tbody
        const tbody = document.createElement("tbody");
        for (let r = 0; r < rows; r++) {
            const tr = document.createElement("tr");
            for (let c = 0; c < cols; c++) {
                const td = document.createElement("td");
                td.setAttribute("contenteditable", "true");
                tr.appendChild(td);
            }
            tbody.appendChild(tr);
        }
        table.appendChild(tbody);
        wrapper.appendChild(table);

        return wrapper;
    }

    function insertTable(rows, cols) {
        const wrapper = createTableElement(rows, cols);

        // Vị trí chèn
        const sel = window.getSelection();
        let inserted = false;
        if (sel && sel.rangeCount > 0) {
            const range = sel.getRangeAt(0);
            if (editor.contains(range.commonAncestorContainer)) {
                let node = range.commonAncestorContainer;
                if (node.nodeType === Node.TEXT_NODE) node = node.parentNode;
                
                while (node && node.parentNode !== editor) {
                    node = node.parentNode;
                }

                if (node && node.parentNode === editor) {
                    if (node.tagName === "P" && (!node.textContent.trim() || node.innerHTML === "<br>")) {
                        editor.replaceChild(wrapper, node);
                    } else {
                        node.parentNode.insertBefore(wrapper, node.nextSibling);
                    }
                    inserted = true;
                }
            }
        }

        if (!inserted) {
            editor.appendChild(wrapper);
        }

        // Luôn tạo dòng văn bản dưới bảng để tiếp tục soạn thảo
        const afterP = document.createElement("p");
        afterP.innerHTML = "<br>";
        if (wrapper.nextSibling) {
            editor.insertBefore(afterP, wrapper.nextSibling);
        } else {
            editor.appendChild(afterP);
        }

        setupTableWrapper(wrapper);

        // Focus vào ô đầu tiên
        const firstTh = wrapper.querySelector("th");
        if (firstTh) {
            firstTh.focus();
        }

        triggerSave();
    }

    function appendColumn(table) {
        return insertColumn(table, undefined, true);
    }

    function insertColumn(table, colIndex, isRight) {
        const colgroup = table.querySelector("colgroup");
        const theadTr = table.querySelector("thead tr");
        const tbodyRows = table.querySelectorAll("tbody tr");

        const newCol = document.createElement("col");
        newCol.style.width = "120px";

        const newTh = document.createElement("th");
        newTh.setAttribute("contenteditable", "true");
        newTh.textContent = "Cột " + ((theadTr ? theadTr.children.length : 0) + 1);

        if (colIndex === undefined || colIndex < 0) {
            if (colgroup) colgroup.appendChild(newCol);
            if (theadTr) theadTr.appendChild(newTh);
            tbodyRows.forEach(tr => {
                const td = document.createElement("td");
                td.setAttribute("contenteditable", "true");
                tr.appendChild(td);
            });
        } else {
            const insertPos = isRight ? colIndex + 1 : colIndex;
            if (colgroup) {
                if (insertPos < colgroup.children.length) {
                    colgroup.insertBefore(newCol, colgroup.children[insertPos]);
                } else {
                    colgroup.appendChild(newCol);
                }
            }
            if (theadTr) {
                if (insertPos < theadTr.children.length) {
                    theadTr.insertBefore(newTh, theadTr.children[insertPos]);
                } else {
                    theadTr.appendChild(newTh);
                }
            }
            tbodyRows.forEach(tr => {
                const td = document.createElement("td");
                td.setAttribute("contenteditable", "true");
                if (insertPos < tr.children.length) {
                    tr.insertBefore(td, tr.children[insertPos]);
                } else {
                    tr.appendChild(td);
                }
            });
        }

        const wrapper = table.closest(".table-wrapper");
        if (wrapper) setupTableWrapper(wrapper);
        triggerSave();
        return newTh;
    }

    function appendRow(table) {
        return insertRow(table, undefined, true);
    }

    function insertRow(table, rowIndex, isBelow) {
        const tbody = table.querySelector("tbody");
        if (!tbody) return null;

        const numCols = table.querySelectorAll("thead th").length || (tbody.rows[0] ? tbody.rows[0].cells.length : 3);
        const tr = document.createElement("tr");
        for (let c = 0; c < numCols; c++) {
            const td = document.createElement("td");
            td.setAttribute("contenteditable", "true");
            tr.appendChild(td);
        }

        if (rowIndex === undefined || rowIndex < 0) {
            tbody.appendChild(tr);
        } else {
            const targetRow = table.rows[rowIndex];
            if (targetRow && targetRow.parentNode) {
                if (isBelow) {
                    targetRow.parentNode.insertBefore(tr, targetRow.nextSibling);
                } else {
                    targetRow.parentNode.insertBefore(tr, targetRow);
                }
            } else {
                tbody.appendChild(tr);
            }
        }

        const wrapper = table.closest(".table-wrapper");
        if (wrapper) setupTableWrapper(wrapper);
        triggerSave();
        return tr;
    }

    function deleteColumn(table, colIndex) {
        const colgroup = table.querySelector("colgroup");
        const theadTr = table.querySelector("thead tr");
        const tbodyRows = table.querySelectorAll("tbody tr");

        if (theadTr && theadTr.children.length <= 1) {
            showToast("Bảng cần ít nhất 1 cột!");
            return;
        }

        if (colgroup && colgroup.children[colIndex]) {
            colgroup.children[colIndex].remove();
        }
        if (theadTr && theadTr.children[colIndex]) {
            theadTr.children[colIndex].remove();
        }
        tbodyRows.forEach(tr => {
            if (tr.children[colIndex]) {
                tr.children[colIndex].remove();
            }
        });

        const wrapper = table.closest(".table-wrapper");
        if (wrapper) setupTableWrapper(wrapper);
        triggerSave();
    }

    function deleteRow(table, rowIndex) {
        const tbody = table.querySelector("tbody");
        if (!tbody) return;

        if (tbody.rows.length <= 1) {
            showToast("Bảng cần ít nhất 1 hàng dữ liệu!");
            return;
        }

        const targetRow = table.rows[rowIndex];
        if (targetRow && targetRow.parentNode === tbody) {
            targetRow.remove();
            triggerSave();
        }
    }

    function deleteTable(table) {
        const wrapper = table.closest(".table-wrapper");
        if (wrapper) {
            wrapper.remove();
        } else {
            table.remove();
        }
        triggerSave();
    }

    function setupTableWrapper(wrapper) {
        const table = wrapper.querySelector("table.note-table");
        if (!table) return;

        // 1. Đảm bảo colgroup
        let colgroup = table.querySelector("colgroup");
        const headThs = table.querySelectorAll("thead th");
        if (!colgroup && headThs.length > 0) {
            colgroup = document.createElement("colgroup");
            headThs.forEach(() => {
                const col = document.createElement("col");
                col.style.width = "120px";
                colgroup.appendChild(col);
            });
            table.insertBefore(colgroup, table.firstChild);
        }

        // 2. Nút thêm cột nhanh (+)
        let btnAddCol = wrapper.querySelector(".tbl-btn-add-col");
        if (!btnAddCol) {
            btnAddCol = document.createElement("button");
            btnAddCol.type = "button";
            btnAddCol.className = "tbl-btn-add-col";
            btnAddCol.title = "Thêm cột mới";
            btnAddCol.textContent = "+";
            btnAddCol.setAttribute("contenteditable", "false");
            wrapper.appendChild(btnAddCol);
        }
        btnAddCol.onclick = function(e) {
            e.preventDefault();
            e.stopPropagation();
            appendColumn(table);
        };

        // 3. Nút thêm hàng nhanh (+)
        let btnAddRow = wrapper.querySelector(".tbl-btn-add-row");
        if (!btnAddRow) {
            btnAddRow = document.createElement("button");
            btnAddRow.type = "button";
            btnAddRow.className = "tbl-btn-add-row";
            btnAddRow.title = "Thêm hàng mới";
            btnAddRow.textContent = "+";
            btnAddRow.setAttribute("contenteditable", "false");
            wrapper.appendChild(btnAddRow);
        }
        btnAddRow.onclick = function(e) {
            e.preventDefault();
            e.stopPropagation();
            appendRow(table);
        };

        // 4. Cột Resizer trên từng <th>
        headThs.forEach((th) => {
            th.setAttribute("contenteditable", "true");
            let resizer = th.querySelector(".col-resizer");
            if (!resizer) {
                resizer = document.createElement("div");
                resizer.className = "col-resizer";
                resizer.setAttribute("contenteditable", "false");
                th.appendChild(resizer);
            }

            resizer.onpointerdown = function(e) {
                e.preventDefault();
                e.stopPropagation();
                const colIndex = th.cellIndex;
                const cols = table.querySelectorAll("colgroup col");
                const targetCol = cols[colIndex];
                if (!targetCol) return;

                const startX = e.clientX;
                const startWidth = th.getBoundingClientRect().width;
                resizer.setPointerCapture(e.pointerId);
                resizer.classList.add("resizing");

                function onPointerMove(moveEvent) {
                    const dx = moveEvent.clientX - startX;
                    const newWidth = Math.max(45, Math.round(startWidth + dx));
                    targetCol.style.width = newWidth + "px";
                }

                function onPointerUp(upEvent) {
                    resizer.classList.remove("resizing");
                    resizer.removeEventListener("pointermove", onPointerMove);
                    resizer.removeEventListener("pointerup", onPointerUp);
                    try { resizer.releasePointerCapture(e.pointerId); } catch (_) {}
                    triggerSave();
                }

                resizer.addEventListener("pointermove", onPointerMove);
                resizer.addEventListener("pointerup", onPointerUp);
            };
        });

        // 5. Thiết lập contenteditable cho các ô <td>
        table.querySelectorAll("tbody td").forEach(td => {
            td.setAttribute("contenteditable", "true");
        });

        // 6. Điều hướng phím Tab / Shift+Tab giữa các ô (Office style)
        table.onkeydown = function(e) {
            if (e.key === "Tab") {
                const activeCell = document.activeElement;
                if (!activeCell || (activeCell.tagName !== "TH" && activeCell.tagName !== "TD")) return;
                e.preventDefault();

                const allCells = Array.from(table.querySelectorAll("th, td"));
                const currentIndex = allCells.indexOf(activeCell);

                if (!e.shiftKey) {
                    if (currentIndex < allCells.length - 1) {
                        allCells[currentIndex + 1].focus();
                    } else {
                        // Đang ở ô cuối cùng -> Tự động thêm dòng mới và nhảy vào ô đầu
                        const newRow = appendRow(table);
                        if (newRow && newRow.cells && newRow.cells[0]) {
                            newRow.cells[0].focus();
                        }
                    }
                } else {
                    if (currentIndex > 0) {
                        allCells[currentIndex - 1].focus();
                    }
                }
            }
        };

        // 7. Chuột phải hiển thị Context Menu
        table.oncontextmenu = function(e) {
            const cell = e.target.closest("th, td");
            if (!cell) return;
            e.preventDefault();
            e.stopPropagation();
            contextMenuTargetCell = cell;

            const x = Math.min(window.innerWidth - 185, e.clientX);
            const y = Math.min(window.innerHeight - 260, e.clientY);
            tableContextMenu.style.left = x + "px";
            tableContextMenu.style.top = y + "px";
            tableContextMenu.classList.remove("hidden");
        };

        // 8. Tự động lưu khi sửa dữ liệu ô
        table.oninput = function() {
            triggerSave();
        };
    }

    function setupAllTables() {
        const wrappers = editor.querySelectorAll(".table-wrapper");
        wrappers.forEach(w => setupTableWrapper(w));

        const bareTables = editor.querySelectorAll("table.note-table");
        bareTables.forEach(t => {
            if (!t.closest(".table-wrapper")) {
                const wrapper = document.createElement("div");
                wrapper.className = "table-wrapper";
                wrapper.setAttribute("contenteditable", "false");
                t.parentNode.insertBefore(wrapper, t);
                wrapper.appendChild(t);
                setupTableWrapper(wrapper);
            }
        });
    }

    function initTableControls() {
        // Xây dựng 6x6 grid picker
        if (!tableGridPicker) return;
        tableGridPicker.innerHTML = "";
        for (let r = 1; r <= 6; r++) {
            for (let c = 1; c <= 6; c++) {
                const cell = document.createElement("div");
                cell.className = "grid-cell";
                cell.dataset.r = r;
                cell.dataset.c = c;
                cell.addEventListener("mouseenter", () => highlightGrid(r, c));
                cell.addEventListener("click", (e) => {
                    e.stopPropagation();
                    insertTable(r, c);
                    tablePickerPopover.classList.add("hidden");
                });
                tableGridPicker.appendChild(cell);
            }
        }

        function highlightGrid(maxR, maxC) {
            tableGridLabel.textContent = `${maxC} x ${maxR} (${maxC} cột, ${maxR} hàng)`;
            const cells = tableGridPicker.querySelectorAll(".grid-cell");
            cells.forEach(cell => {
                const r = parseInt(cell.dataset.r);
                const c = parseInt(cell.dataset.c);
                if (r <= maxR && c <= maxC) {
                    cell.classList.add("active");
                } else {
                    cell.classList.remove("active");
                }
            });
        }

        const presetBtns = tablePickerPopover.querySelectorAll(".tbl-preset-btn");
        presetBtns.forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.stopPropagation();
                const r = parseInt(btn.dataset.rows);
                const c = parseInt(btn.dataset.cols);
                insertTable(r, c);
                tablePickerPopover.classList.add("hidden");
            });
        });

        btnInsertTable.addEventListener("click", (e) => {
            e.stopPropagation();
            const isHidden = tablePickerPopover.classList.contains("hidden");
            if (isHidden) {
                highlightGrid(2, 2);
                const rect = btnInsertTable.getBoundingClientRect();
                tablePickerPopover.style.top = (rect.bottom + 6) + "px";
                tablePickerPopover.style.right = Math.max(8, window.innerWidth - rect.right) + "px";
                tablePickerPopover.classList.remove("hidden");
            } else {
                tablePickerPopover.classList.add("hidden");
            }
        });

        // Xử lý các thao tác trong Context Menu
        tableContextMenu.addEventListener("click", (e) => {
            const item = e.target.closest(".table-menu-item");
            if (!item || !contextMenuTargetCell) return;
            e.stopPropagation();

            const action = item.dataset.action;
            const cell = contextMenuTargetCell;
            const table = cell.closest("table");
            if (!table) return;

            const colIndex = cell.cellIndex;
            const tr = cell.closest("tr");
            const rowIndex = tr ? tr.rowIndex : -1;

            if (action === "insert-row-above") {
                insertRow(table, rowIndex, false);
            } else if (action === "insert-row-below") {
                insertRow(table, rowIndex, true);
            } else if (action === "insert-col-left") {
                insertColumn(table, colIndex, false);
            } else if (action === "insert-col-right") {
                insertColumn(table, colIndex, true);
            } else if (action === "delete-row") {
                deleteRow(table, rowIndex);
            } else if (action === "delete-col") {
                deleteColumn(table, colIndex);
            } else if (action === "delete-table") {
                deleteTable(table);
            }

            tableContextMenu.classList.add("hidden");
            contextMenuTargetCell = null;
        });

        // Đóng popover và context menu khi click ra ngoài
        document.addEventListener("click", (e) => {
            if (tablePickerPopover && !tablePickerPopover.contains(e.target) && e.target !== btnInsertTable) {
                tablePickerPopover.classList.add("hidden");
            }
            if (tableContextMenu && !tableContextMenu.contains(e.target)) {
                tableContextMenu.classList.add("hidden");
                contextMenuTargetCell = null;
            }
        });

        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") {
                if (tablePickerPopover) tablePickerPopover.classList.add("hidden");
                if (tableContextMenu) tableContextMenu.classList.add("hidden");
                contextMenuTargetCell = null;
            }
        });
    }

    // ==========================================
    // MINIMAL LINK (> [hiển thị]<link url> hoặc >https://...)
    // ==========================================
    let currentEditingCard = null;
    const linkEditPopover = document.getElementById("link-edit-popover");
    const linkInputTitle = document.getElementById("link-input-title");
    const linkInputUrl = document.getElementById("link-input-url");
    const btnSaveLink = document.getElementById("btn-save-link");
    const btnCancelLink = document.getElementById("btn-cancel-link");
    const btnDeleteLink = document.getElementById("btn-delete-link");

    function createLinkElement(title, url) {
        title = (title || "").trim();
        url = (url || "").trim();
        if (!title) title = url;

        const wrap = document.createElement("span");
        wrap.className = "note-link-wrap";
        wrap.setAttribute("contenteditable", "false");
        wrap.dataset.title = title;
        wrap.dataset.url = url;

        const a = document.createElement("a");
        a.className = "note-link";
        a.textContent = title;
        a.title = "Nhấp để mở: " + url;

        const editBtn = document.createElement("button");
        editBtn.type = "button";
        editBtn.className = "note-link-edit-btn";
        editBtn.title = "Chỉnh sửa liên kết";

        const editSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        editSvg.setAttribute("class", "lucide-pencil");
        editSvg.setAttribute("width", "12");
        editSvg.setAttribute("height", "12");
        editSvg.setAttribute("viewBox", "0 0 24 24");
        editSvg.setAttribute("fill", "none");
        editSvg.setAttribute("stroke", "currentColor");
        editSvg.setAttribute("stroke-width", "2");
        editSvg.setAttribute("stroke-linecap", "round");
        editSvg.setAttribute("stroke-linejoin", "round");
        editSvg.innerHTML = '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path><path d="m15 5 4 4"></path>';
        editBtn.appendChild(editSvg);

        wrap.appendChild(a);
        wrap.appendChild(editBtn);

        bindLinkEvents(wrap);
        return wrap;
    }

    function bindLinkEvents(wrap) {
        if (!wrap) return;

        let editBtn = wrap.querySelector(".note-link-edit-btn");
        if (!editBtn) {
            editBtn = document.createElement("button");
            editBtn.type = "button";
            editBtn.className = "note-link-edit-btn";
            editBtn.title = "Chỉnh sửa liên kết";
            const editSvg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
            editSvg.setAttribute("class", "lucide-pencil");
            editSvg.setAttribute("width", "12");
            editSvg.setAttribute("height", "12");
            editSvg.setAttribute("viewBox", "0 0 24 24");
            editSvg.setAttribute("fill", "none");
            editSvg.setAttribute("stroke", "currentColor");
            editSvg.setAttribute("stroke-width", "2");
            editSvg.setAttribute("stroke-linecap", "round");
            editSvg.setAttribute("stroke-linejoin", "round");
            editSvg.innerHTML = '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"></path><path d="m15 5 4 4"></path>';
            editBtn.appendChild(editSvg);
            wrap.appendChild(editBtn);
        }

        if (wrap._boundEvents) return;
        wrap._boundEvents = true;

        const a = wrap.querySelector(".note-link");
        if (a) {
            a.addEventListener("click", function(e) {
                e.stopPropagation();
                e.preventDefault();
                const url = wrap.dataset.url;
                if (url) {
                    sendIPC("open_url", { url });
                }
            });
        }

        editBtn.addEventListener("click", function(e) {
            e.stopPropagation();
            e.preventDefault();
            openLinkEditPopover(wrap);
        });
    }

    function setupAllLinks() {
        // Tự động nâng cấp các link thuần trong bảng hoặc nội dung thành note-link-wrap có nút cây bút
        const plainLinks = editor.querySelectorAll("a.note-link");
        plainLinks.forEach(a => {
            if (!a.closest(".note-link-wrap") && !a.closest(".link-card")) {
                const url = a.getAttribute("href") || a.textContent.trim();
                const title = a.textContent.trim() || url;
                const wrap = createLinkElement(title, url);
                a.replaceWith(wrap);
            }
        });
        const wraps = editor.querySelectorAll(".note-link-wrap, .link-card");
        wraps.forEach(bindLinkEvents);
    }

    function openLinkEditPopover(wrap) {
        currentEditingCard = wrap;
        linkInputTitle.value = wrap.dataset.title || "";
        linkInputUrl.value = wrap.dataset.url || "";
        linkEditPopover.classList.remove("hidden");

        const rect = wrap.getBoundingClientRect();
        const top = Math.min(rect.bottom + 6, window.innerHeight - 170);
        const left = Math.min(Math.max(rect.left, 10), Math.max(10, window.innerWidth - 310));
        linkEditPopover.style.top = `${top}px`;
        linkEditPopover.style.left = `${left}px`;

        linkInputTitle.focus();
        linkInputTitle.select();
    }

    let savedLinkRange = null;

    function closeLinkEditPopover() {
        if (linkEditPopover) linkEditPopover.classList.add("hidden");
        currentEditingCard = null;
        savedLinkRange = null;
    }

    function saveCurrentLink() {
        const newTitle = linkInputTitle.value.trim();
        let newUrl = linkInputUrl.value.trim();
        if (!newUrl) {
            showToast("Vui lòng nhập đường dẫn URL!", 2000);
            return;
        }
        if (!/^https?:\/\//i.test(newUrl) && !/^mailto:/i.test(newUrl) && !/^tel:/i.test(newUrl)) {
            newUrl = "https://" + newUrl;
        }
        const displayTitle = newTitle || newUrl;

        if (!currentEditingCard && savedLinkRange) {
            const linkEl = createLinkElement(displayTitle, newUrl);
            const sel = window.getSelection();
            try {
                savedLinkRange.deleteContents();
                savedLinkRange.insertNode(linkEl);
                const nr = document.createRange();
                nr.setStartAfter(linkEl);
                nr.collapse(true);
                sel.removeAllRanges();
                sel.addRange(nr);
            } catch (_) {
                editor.appendChild(linkEl);
            }
            setupAllLinks();
            closeLinkEditPopover();
            triggerSave();
            return;
        }

        if (!currentEditingCard) return;

        currentEditingCard.dataset.title = displayTitle;
        currentEditingCard.dataset.url = newUrl;

        const a = currentEditingCard.querySelector(".note-link");
        if (a) {
            a.textContent = displayTitle;
            a.title = "Nhấp để mở: " + newUrl;
        }

        closeLinkEditPopover();
        triggerSave();
    }

    function initLinkControls() {
        if (btnSaveLink) {
            btnSaveLink.addEventListener("click", (e) => {
                e.stopPropagation();
                saveCurrentLink();
            });
        }
        if (btnCancelLink) {
            btnCancelLink.addEventListener("click", (e) => {
                e.stopPropagation();
                closeLinkEditPopover();
            });
        }
        if (btnDeleteLink) {
            btnDeleteLink.addEventListener("click", (e) => {
                e.stopPropagation();
                if (currentEditingCard) {
                    currentEditingCard.remove();
                    closeLinkEditPopover();
                    triggerSave();
                }
            });
        }
        [linkInputTitle, linkInputUrl].forEach(input => {
            input?.addEventListener("keydown", function(e) {
                if (e.key === "Enter") {
                    e.preventDefault();
                    saveCurrentLink();
                } else if (e.key === "Escape") {
                    e.preventDefault();
                    closeLinkEditPopover();
                }
            });
        });

        document.addEventListener("click", function(e) {
            if (linkEditPopover && !linkEditPopover.classList.contains("hidden")) {
                if (!linkEditPopover.contains(e.target) && !e.target.closest(".note-link-edit-btn")) {
                    closeLinkEditPopover();
                }
            }
        });

        document.addEventListener("keydown", function(e) {
            if (e.key === "Escape") {
                if (linkEditPopover && !linkEditPopover.classList.contains("hidden")) {
                    closeLinkEditPopover();
                }
            }
        });
    }

    // ==========================================
    // MINI-NOTION UX: FLOATING BUBBLE TOOLBAR
    // ==========================================
    function initBubbleToolbar() {
        const bubbleToolbar = document.getElementById("bubble-toolbar");
        if (!bubbleToolbar) return;

        hideBubbleToolbar = function() {
            bubbleToolbar.classList.add("hidden");
        };

        function updateBubblePosition() {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed || sel.rangeCount === 0) {
                hideBubbleToolbar();
                return;
            }

            const range = sel.getRangeAt(0);
            if (!editor.contains(range.commonAncestorContainer)) {
                hideBubbleToolbar();
                return;
            }

            const text = sel.toString().trim();
            if (!text) {
                hideBubbleToolbar();
                return;
            }

            const rect = range.getBoundingClientRect();
            const tbWidth = 270;
            const tbHeight = 36;
            const margin = 8;

            let top = rect.top - tbHeight - margin;
            let left = rect.left + (rect.width / 2) - (tbWidth / 2);

            if (top < 45) {
                top = rect.bottom + margin;
            }
            if (left < 10) left = 10;
            if (left + tbWidth > window.innerWidth - 10) {
                left = window.innerWidth - tbWidth - 10;
            }

            bubbleToolbar.style.top = `${top}px`;
            bubbleToolbar.style.left = `${left}px`;
            bubbleToolbar.classList.remove("hidden");
        }

        document.addEventListener("selectionchange", () => {
            const sel = window.getSelection();
            if (!sel || sel.isCollapsed) {
                hideBubbleToolbar();
            }
        });

        editor.addEventListener("mouseup", () => {
            setTimeout(updateBubblePosition, 50);
        });

        editor.addEventListener("keyup", (e) => {
            if (e.shiftKey || (e.ctrlKey && e.key.toLowerCase() === "a")) {
                setTimeout(updateBubblePosition, 30);
            }
        });

        bubbleToolbar.addEventListener("mousedown", (e) => {
            e.preventDefault();
        });

        bubbleToolbar.querySelectorAll(".bubble-btn").forEach(btn => {
            btn.addEventListener("click", (e) => {
                e.preventDefault();
                e.stopPropagation();
                const cmd = btn.dataset.command;

                if (cmd === "bold") {
                    document.execCommand("bold");
                    triggerSave();
                } else if (cmd === "italic") {
                    document.execCommand("italic");
                    triggerSave();
                } else if (cmd === "strike") {
                    document.execCommand("strikeThrough");
                    triggerSave();
                } else if (cmd === "todo") {
                    const sel = window.getSelection();
                    const text = sel ? sel.toString().trim() : "";
                    insertTodoAtCaret(text);
                    triggerSave();
                    hideBubbleToolbar();
                } else if (cmd === "bullet") {
                    const sel = window.getSelection();
                    const text = sel ? sel.toString().trim() : "";
                    const bulletHtml = `<ul><li>${escapeHtml(text) || "<br>"}</li></ul>`;
                    document.execCommand("insertHTML", false, bulletHtml);
                    triggerSave();
                    hideBubbleToolbar();
                } else if (cmd === "link") {
                    const sel = window.getSelection();
                    const text = sel ? sel.toString().trim() : "";
                    if (text.startsWith("http://") || text.startsWith("https://")) {
                        const linkEl = createLinkElement(text, text);
                        insertNodeAtCaret(linkEl);
                    } else {
                        // Mở popup link-edit-popover mượt mà, không dùng prompt() gây đơ
                        if (linkEditPopover && linkInputTitle && linkInputUrl) {
                            linkInputTitle.value = text;
                            linkInputUrl.value = "https://";
                            const rect = btn.getBoundingClientRect();
                            linkEditPopover.style.top = `${rect.bottom + 8}px`;
                            linkEditPopover.style.left = `${Math.max(10, rect.left - 80)}px`;
                            linkEditPopover.classList.remove("hidden");
                            currentEditingCard = null;
                            setTimeout(() => linkInputUrl.focus(), 50);
                        }
                    }
                    hideBubbleToolbar();
                    triggerSave();
                } else if (cmd === "ai") {
                    const sel = window.getSelection();
                    const text = sel ? sel.toString().trim() : "";
                    hideBubbleToolbar();
                    if (typeof toggleAIPromptBar === "function") {
                        toggleAIPromptBar(text);
                    }
                }
            });
        });
    }

    // ==========================================
    // MINI-NOTION UX: SLASH COMMAND MENU (/)
    // ==========================================
    function initSlashMenu() {
        const slashMenu = document.getElementById("slash-menu");
        const slashList = document.getElementById("slash-list");
        if (!slashMenu || !slashList) return;

        let isSlashOpen = false;
        let slashQuery = "";

        const allItems = [
            { id: "text", title: "Văn bản thường", desc: "Đoạn văn bản bình thường", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-type"><polyline points="4 7 4 4 20 4 20 7"/><line x1="9" x2="15" y1="20" y2="20"/><line x1="12" x2="12" y1="4" y2="20"/></svg>`, keywords: ["text", "p"] },
            { id: "todo", title: "Việc cần làm", desc: "Ô To-Do checkbox hoàn thành", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-check-square"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="m9 12 2 2 4-4"/></svg>`, keywords: ["todo", "task", "check"] },
            { id: "bullet", title: "Gạch đầu dòng", desc: "Danh sách chấm tròn", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-list"><line x1="8" x2="21" y1="6" y2="6"/><line x1="8" x2="21" y1="12" y2="12"/><line x1="8" x2="21" y1="18" y2="18"/><line x1="3" x2="3.01" y1="6" y2="6"/><line x1="3" x2="3.01" y1="12" y2="12"/><line x1="3" x2="3.01" y1="18" y2="18"/></svg>`, keywords: ["bullet", "ul", "list"] },
            { id: "number", title: "Danh sách số", desc: "Danh sách 1, 2, 3 tăng dần", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-list-ordered"><line x1="10" x2="21" y1="6" y2="6"/><line x1="10" x2="21" y1="12" y2="12"/><line x1="10" x2="21" y1="18" y2="18"/><path d="M4 6h1v4"/><path d="M4 10h2"/><path d="M6 18H4c0-1 2-2 2-3s-1-1.5-2-1"/></svg>`, keywords: ["number", "ol"] },
            { id: "h1", title: "Tiêu đề lớn", desc: "Tiêu đề chính cấp 1", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-heading-1"><path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="m17 12 3-2v8"/></svg>`, keywords: ["h1", "heading"] },
            { id: "h2", title: "Tiêu đề vừa", desc: "Tiêu đề phân mục cấp 2", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-heading-2"><path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M21 18h-4c0-4 4-3 4-6 0-1.5-2-2.5-4-1"/></svg>`, keywords: ["h2", "heading"] },
            { id: "h3", title: "Tiêu đề nhỏ", desc: "Tiêu đề phụ cấp 3 (###)", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h8"/><path d="M4 18V6"/><path d="M12 18V6"/><path d="M17.5 10.5c1.7-1 3.5 0 3.5 1.5a2 2 0 0 1-2 2"/><path d="M17 17.5c2 1.5 4 .3 4-1.5a2 2 0 0 0-2-2"/></svg>`, keywords: ["h3", "heading", "sub"] },
            { id: "table", title: "Bảng biểu", desc: "Chèn bảng dữ liệu", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-table"><rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M3 15h18"/><path d="M9 3v18"/><path d="M15 3v18"/></svg>`, keywords: ["table", "bang", "grid"] },
            { id: "code", title: "Khối mã (Code)", desc: "Đoạn mã nguồn có Copy nhanh", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg>`, keywords: ["code", "ma", "pre", "snippet", "```"] },
            { id: "draw", title: "Bảng vẽ Vector", desc: "Vẽ sơ đồ, viết tay mượt 120Hz", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/></svg>`, keywords: ["draw", "ve", "sketch", "canvas", "ink"] },
            { id: "quote", title: "Trích dẫn", desc: "Khối trích dẫn viền đứng", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-quote"><path d="M3 21c3 0 7-1 7-8V5c0-1.25-.756-2.017-2-2H4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/><path d="M15 21c3 0 7-1 7-8V5c0-1.25-.757-2.017-2-2h-4c-1.25 0-2 .75-2 1.972V11c0 1.25.75 2 2 2 1 0 1 0 1 1v1c0 1-1 2-2 2s-1 .008-1 1.031V20c0 1 0 1 1 1z"/></svg>`, keywords: ["quote"] },
            { id: "callout", title: "Hộp nổi bật", desc: "Khối ghi chú viền màu nổi bật", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-lightbulb"><path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/></svg>`, keywords: ["callout", "box"] },
            { id: "toggle", title: "Danh sách thu gọn (Toggle)", desc: "Ẩn/hiện nội dung bên trong (>> + Space)", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 6 6 6-6 6"/></svg>`, keywords: ["toggle", "collapse", "accordion", "thu gon", ">>"] },
            { id: "divider", title: "Đường phân cách", desc: "Vạch ngang chia phần", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-minus"><line x1="5" x2="19" y1="12" y2="12"/></svg>`, keywords: ["divider", "hr", "line"] },
            { id: "ai", title: "Trí tuệ nhân tạo (AI)", desc: "Nhờ AI viết tiếp, tóm tắt...", icon: `<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-sparkles"><path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3Z"/></svg>`, keywords: ["ai", "ask", "prompt"] }
        ];

        closeSlashMenu = function() {
            slashMenu.classList.add("hidden");
            isSlashOpen = false;
            slashQuery = "";
        };

        function renderSlashItems(items) {
            slashList.innerHTML = "";
            if (items.length === 0) {
                slashList.innerHTML = `<div class="slash-item" style="color:var(--text-muted); cursor:default; padding: 8px;">Không tìm thấy lệnh</div>`;
                return;
            }
            items.forEach((it, idx) => {
                const el = document.createElement("div");
                el.className = `slash-item ${idx === 0 ? "active" : ""} ${it.id === "ai" ? "slash-ai-item" : ""}`;
                el.dataset.command = it.id;
                el.innerHTML = `
                    <span class="slash-icon">${it.icon}</span>
                    <div class="slash-info">
                        <span class="slash-title">${it.title}</span>
                        <span class="slash-desc">${it.desc}</span>
                    </div>
                `;
                el.addEventListener("click", () => {
                    executeSlashCommand(it.id);
                });
                slashList.appendChild(el);
            });
        }

        function filterSlashItems(query) {
            if (!query) return allItems;
            const q = query.toLowerCase().trim();
            return allItems.filter(it => 
                it.id.toLowerCase().includes(q) ||
                it.title.toLowerCase().includes(q) ||
                it.keywords.some(k => k.toLowerCase().includes(q))
            );
        }

        function openSlashMenuAtCaret() {
            const sel = window.getSelection();
            if (!sel || sel.rangeCount === 0) return;
            const range = sel.getRangeAt(0);
            const rect = range.getBoundingClientRect();

            let top = rect.bottom + 6;
            let left = rect.left;
            if (top + 280 > window.innerHeight) {
                top = Math.max(10, rect.top - 280 - 6);
            }
            if (left + 230 > window.innerWidth - 10) {
                left = window.innerWidth - 240;
            }

            slashMenu.style.top = `${top}px`;
            slashMenu.style.left = `${left}px`;
            renderSlashItems(allItems);
            slashMenu.classList.remove("hidden");
            isSlashOpen = true;
            slashQuery = "";
        }

        function executeSlashCommand(cmd) {
            closeSlashMenu();

            // Xóa dấu / và query đã gõ trên dòng hiện tại bằng Range để không mất vị trí caret
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                const node = sel.anchorNode;
                if (node && node.nodeType === Node.TEXT_NODE) {
                    const text = node.textContent;
                    const slashIdx = text.lastIndexOf("/");
                    if (slashIdx !== -1) {
                        try {
                            const range = document.createRange();
                            range.setStart(node, slashIdx);
                            range.setEnd(node, sel.anchorOffset);
                            range.deleteContents();
                            sel.removeAllRanges();
                            sel.addRange(range);
                        } catch (err) {
                            node.textContent = text.substring(0, slashIdx);
                        }
                    }
                }
            }

            editor.focus();

            if (cmd === "text") {
                document.execCommand("formatBlock", false, "p");
            } else if (cmd === "todo") {
                insertTodoAtCaret("");
            } else if (cmd === "bullet") {
                const bulletHtml = `<ul><li><br></li></ul>`;
                document.execCommand("insertHTML", false, bulletHtml);
            } else if (cmd === "number") {
                const numHtml = `<ol><li><br></li></ol>`;
                document.execCommand("insertHTML", false, numHtml);
            } else if (cmd === "h1") {
                document.execCommand("formatBlock", false, "h1");
            } else if (cmd === "h2") {
                document.execCommand("formatBlock", false, "h2");
            } else if (cmd === "h3") {
                document.execCommand("formatBlock", false, "h3");
            } else if (cmd === "table") {
                insertTable(3, 3);
            } else if (cmd === "code") {
                const cb = createCodeBlockElement("text", "");
                const s = window.getSelection();
                const anchorEl = s && s.rangeCount > 0
                    ? (s.anchorNode.nodeType === Node.TEXT_NODE ? s.anchorNode.parentElement : s.anchorNode)
                    : null;
                const hostBlock = anchorEl?.closest?.("#editor > p, #editor > div:not(.block-code):not(.block-drawing)");
                if (hostBlock && hostBlock.parentNode === editor) {
                    hostBlock.replaceWith(cb);
                } else {
                    editor.appendChild(cb);
                }
                if (!cb.nextElementSibling) {
                    const afterP = document.createElement("p");
                    afterP.innerHTML = "<br>";
                    cb.after(afterP);
                }
                collapseCaret(cb.querySelector("code"));
            } else if (cmd === "draw") {
                if (window.__NoteLocalDraw && typeof window.__NoteLocalDraw.openModal === "function") {
                    window.__NoteLocalDraw.openModal(null);
                }
            } else if (cmd === "quote") {
                document.execCommand("formatBlock", false, "blockquote");
            } else if (cmd === "callout") {
                const calloutHtml = `<blockquote style="border-left: 3px solid #f59e0b; background: rgba(245, 158, 11, 0.08); padding: 6px 12px; border-radius: 4px; font-style: normal; margin: 6px 0;">Ghi chú nổi bật...</blockquote><p><br></p>`;
                document.execCommand("insertHTML", false, calloutHtml);
            } else if (cmd === "toggle") {
                const tb = createToggleBlockElement("", "<p><br></p>", true);
                const s = window.getSelection();
                const anchorEl = s && s.rangeCount > 0
                    ? (s.anchorNode.nodeType === Node.TEXT_NODE ? s.anchorNode.parentElement : s.anchorNode)
                    : null;
                const hostBlock = anchorEl?.closest?.("#editor > p, #editor > div:not(.block-code):not(.block-drawing):not(.block-toggle)");
                if (hostBlock && hostBlock.parentNode === editor) {
                    hostBlock.replaceWith(tb);
                } else {
                    editor.appendChild(tb);
                }
                if (!tb.nextElementSibling && tb.parentNode === editor) {
                    const afterP = document.createElement("p");
                    afterP.innerHTML = "<br>";
                    tb.after(afterP);
                }
                collapseCaret(tb.querySelector(".toggle-summary"));
            } else if (cmd === "divider") {
                document.execCommand("insertHorizontalRule");
                document.execCommand("insertHTML", false, "<p><br></p>");
            } else if (cmd === "ai") {
                if (typeof toggleAIPromptBar === "function") {
                    toggleAIPromptBar();
                }
            }
            triggerSave();
        }

        editor.addEventListener("keydown", (e) => {
            if (isSlashOpen) {
                const activeItem = slashList.querySelector(".slash-item.active");
                const items = Array.from(slashList.querySelectorAll(".slash-item:not([style*='cursor:default'])"));
                if (e.key === "ArrowDown") {
                    e.preventDefault();
                    if (items.length > 0) {
                        let nextIdx = (items.indexOf(activeItem) + 1) % items.length;
                        items.forEach(el => el.classList.remove("active"));
                        items[nextIdx]?.classList.add("active");
                        items[nextIdx]?.scrollIntoView({ block: "nearest" });
                    }
                    return;
                }
                if (e.key === "ArrowUp") {
                    e.preventDefault();
                    if (items.length > 0) {
                        let prevIdx = (items.indexOf(activeItem) - 1 + items.length) % items.length;
                        items.forEach(el => el.classList.remove("active"));
                        items[prevIdx]?.classList.add("active");
                        items[prevIdx]?.scrollIntoView({ block: "nearest" });
                    }
                    return;
                }
                if (e.key === "Enter") {
                    e.preventDefault();
                    if (activeItem && activeItem.dataset.command) {
                        executeSlashCommand(activeItem.dataset.command);
                    }
                    return;
                }
                if (e.key === "Escape") {
                    e.preventDefault();
                    closeSlashMenu();
                    return;
                }
                if (e.key === "Backspace") {
                    if (slashQuery.length > 0) {
                        slashQuery = slashQuery.slice(0, -1);
                        renderSlashItems(filterSlashItems(slashQuery));
                    } else {
                        closeSlashMenu();
                    }
                    return;
                }
            }

            if (e.key === "/" && !e.ctrlKey && !e.metaKey && !isSlashOpen) {
                const sel = window.getSelection();
                if (sel && sel.isCollapsed) {
                    const node = sel.anchorNode;
                    const offset = sel.anchorOffset;
                    const isAtStart = (offset === 0) || (node && node.textContent && (node.textContent.trim() === "" || node.textContent[offset - 1] === " "));
                    if (isAtStart) {
                        setTimeout(openSlashMenuAtCaret, 20);
                    }
                }
            }
        });

        editor.addEventListener("input", (e) => {
            if (isSlashOpen) {
                const sel = window.getSelection();
                if (sel && sel.anchorNode && sel.anchorNode.nodeType === Node.TEXT_NODE) {
                    const txt = sel.anchorNode.textContent;
                    const sIdx = txt.lastIndexOf("/");
                    if (sIdx !== -1) {
                        slashQuery = txt.substring(sIdx + 1, sel.anchorOffset).trim();
                        renderSlashItems(filterSlashItems(slashQuery));
                    } else {
                        closeSlashMenu();
                    }
                }
            }
        });

        document.addEventListener("click", (e) => {
            if (isSlashOpen && !slashMenu.contains(e.target)) {
                closeSlashMenu();
            }
        });
    }

    // ==========================================
    // MINI-NOTION UX: BLOCK HANDLES & CONTEXT MENU
    // ==========================================
    // NOTION-STYLE BLOCK INTERACTION ENGINE
    // Pointer Events, Closest-Edge Detection, Multi-Column & Gutter
    // ==========================================
    function initBlockHandles() {
        const gutter = document.getElementById("block-gutter-controls") || document.getElementById("block-drag-handle");
        const addBtn = document.getElementById("block-add-btn");
        const handle = document.getElementById("block-drag-handle");
        const popover = document.getElementById("block-menu-popover");
        const editorContainer = document.getElementById("editor-container");
        if (!editorContainer) return;

        let currentHoverBlock = null;
        let isDragging = false;
        let draggedBlock = null;
        let dropTarget = null;
        let dropEdge = "bottom"; // "top" | "bottom" | "left" | "right"
        let ghostEl = null;

        const dropLine = document.createElement("div");
        dropLine.className = "block-drop-line hidden";
        editorContainer.appendChild(dropLine);

        const dropLineV = document.createElement("div");
        dropLineV.className = "block-drop-line-v hidden";
        editorContainer.appendChild(dropLineV);

        function clearDrag() {
            isDragging = false;
            if (draggedBlock) draggedBlock.classList.remove("block-dragging");
            draggedBlock = null;
            dropTarget = null;
            if (ghostEl) { ghostEl.remove(); ghostEl = null; }
            dropLine.classList.add("hidden");
            dropLineV.classList.add("hidden");
        }

        // Helper: get top block element (including individual <li> lines and .toggle-body lines)
        function getTopBlock(el) {
            if (!el || el === editor) return null;
            const li = el.closest("#editor li, .block-column li, .toggle-body li");
            if (li) return li;
            const innerToggle = el.closest(".toggle-body > *");
            if (innerToggle) return innerToggle;
            return el.closest("#editor > *, .block-column > *");
        }

        function cleanupEmptyLists() {
            editor.querySelectorAll("ul, ol").forEach(list => {
                if (list.children.length === 0) list.remove();
            });
        }

        function replaceListItemWithBlock(li, newBlock) {
            const parentList = li.closest("ul, ol");
            if (!parentList || !parentList.parentNode) {
                li.replaceWith(newBlock);
                return;
            }
            const listTag = parentList.tagName.toLowerCase();
            if (!li.previousElementSibling && !li.nextElementSibling) {
                parentList.replaceWith(newBlock);
            } else if (!li.previousElementSibling) {
                li.remove();
                parentList.parentNode.insertBefore(newBlock, parentList);
            } else if (!li.nextElementSibling) {
                li.remove();
                parentList.parentNode.insertBefore(newBlock, parentList.nextSibling);
            } else {
                const afterList = document.createElement(listTag);
                while (li.nextSibling) {
                    afterList.appendChild(li.nextSibling);
                }
                li.remove();
                parentList.parentNode.insertBefore(newBlock, parentList.nextSibling);
                parentList.parentNode.insertBefore(afterList, newBlock.nextSibling);
            }
        }

        // Quick Add Button [+]
        if (addBtn) {
            addBtn.addEventListener("click", (e) => {
                e.stopPropagation();
                if (!currentHoverBlock) return;
                recordBlockUndoSnapshot();
                const isLi = currentHoverBlock.tagName === "LI";
                const newEl = document.createElement(isLi ? "li" : "p");
                newEl.innerHTML = "<br>";
                currentHoverBlock.after(newEl);

                // Focus caret into new block
                const range = document.createRange();
                const sel = window.getSelection();
                range.setStart(newEl, 0);
                range.collapse(true);
                sel.removeAllRanges();
                sel.addRange(range);

                if (gutter) gutter.classList.add("hidden");
                triggerSave();
            });
        }

        // Pointer-Driven Dragging on [⋮⋮]
        if (handle) {
            let startX = 0, startY = 0;
            let pointerDown = false;

            handle.addEventListener("pointerdown", (e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                pointerDown = true;
                startX = e.clientX;
                startY = e.clientY;
                handle.setPointerCapture(e.pointerId);
            });

            handle.addEventListener("pointermove", (e) => {
                if (!pointerDown) return;
                const dx = e.clientX - startX;
                const dy = e.clientY - startY;

                if (!isDragging && (Math.abs(dx) > 3 || Math.abs(dy) > 3)) {
                    if (!currentHoverBlock) return;
                    isDragging = true;
                    draggedBlock = currentHoverBlock;
                    if (popover) popover.classList.add("hidden");
                    draggedBlock.classList.add("block-dragging");

                    // Floating ghost preview
                    ghostEl = draggedBlock.cloneNode(true);
                    ghostEl.style.cssText = `position:fixed; pointer-events:none; z-index:999999; opacity:0.85; max-width:380px; max-height:70px; overflow:hidden; border-radius:6px; box-shadow:0 8px 24px rgba(0,0,0,0.6); background:#18181b; border:1px solid #38bdf8; padding:6px 10px; transform:translate(${e.clientX + 14}px, ${e.clientY + 14}px);`;
                    document.body.appendChild(ghostEl);
                }

                if (isDragging && ghostEl) {
                    ghostEl.style.transform = `translate(${e.clientX + 14}px, ${e.clientY + 14}px)`;

                    // Probe drop target beneath ghost (fallback into editor body X when pointer is over left gutter)
                    ghostEl.style.display = "none";
                    const containerRect = editorContainer.getBoundingClientRect();
                    const probeX = Math.max(e.clientX, containerRect.left + 68);
                    const probed = document.elementFromPoint(probeX, e.clientY);
                    ghostEl.style.display = "";

                    let target = getTopBlock(probed);
                    let forceTopEdge = false;
                    if (!target && editor.firstElementChild) {
                        const firstRect = editor.firstElementChild.getBoundingClientRect();
                        if (e.clientY <= firstRect.top + 8) {
                            target = editor.firstElementChild;
                            forceTopEdge = true;
                        }
                    }
                    if (!target || target === draggedBlock || target.contains(draggedBlock)) {
                        dropTarget = null;
                        dropLine.classList.add("hidden");
                        dropLineV.classList.add("hidden");
                        return;
                    }

                    dropTarget = target;
                    const rect = target.getBoundingClientRect();

                    // Chỉ chia cột ngang khi kéo hẳn sang mép PHẢI (hoặc giữ Alt ở mép trái) và không nằm trong toggle/list.
                    // Kéo dọc thông thường ở phía lề trái [⋮⋮] luôn sắp xếp trên/dưới (top/bottom), không bao giờ tự chia đôi dòng.
                    const allowColumns = !forceTopEdge &&
                        !target.closest(".toggle-body") &&
                        target.tagName !== "LI" &&
                        draggedBlock.tagName !== "LI";
                    const rightZone = Math.min(48, rect.width * 0.16);
                    if (allowColumns && e.clientX > rect.right - rightZone) {
                        dropEdge = "right";
                    } else if (allowColumns && e.altKey && e.clientX < rect.left + 32) {
                        dropEdge = "left";
                    } else if (forceTopEdge || e.clientY < rect.top + rect.height / 2) {
                        dropEdge = "top";
                    } else {
                        dropEdge = "bottom";
                    }

                    if (dropEdge === "top" || dropEdge === "bottom") {
                        dropLineV.classList.add("hidden");
                        const y = (dropEdge === "bottom" ? rect.bottom : rect.top) - containerRect.top + editorContainer.scrollTop;
                        dropLine.style.top = `${y}px`;
                        dropLine.style.left = `${rect.left - containerRect.left + editorContainer.scrollLeft}px`;
                        dropLine.style.width = `${rect.width}px`;
                        dropLine.classList.remove("hidden");
                    } else {
                        dropLine.classList.add("hidden");
                        const x = (dropEdge === "left" ? rect.left : rect.right) - containerRect.left + editorContainer.scrollLeft;
                        dropLineV.style.left = `${x}px`;
                        dropLineV.style.top = `${rect.top - containerRect.top + editorContainer.scrollTop}px`;
                        dropLineV.style.height = `${rect.height}px`;
                        dropLineV.classList.remove("hidden");
                    }
                }
            });

            handle.addEventListener("pointerup", (e) => {
                if (!pointerDown) return;
                pointerDown = false;
                try { handle.releasePointerCapture(e.pointerId); } catch (_) {}

                if (isDragging) {
                    if (dropTarget && draggedBlock && dropTarget !== draggedBlock) {
                        recordBlockUndoSnapshot();
                        const srcList = draggedBlock.tagName === "LI" ? draggedBlock.closest("ul, ol") : null;
                        let nodeToInsert = draggedBlock;

                        if (dropEdge === "top" || dropEdge === "bottom") {
                            if (draggedBlock.tagName === "LI" && dropTarget.tagName !== "LI") {
                                const wrap = document.createElement(srcList ? srcList.tagName.toLowerCase() : "ul");
                                wrap.appendChild(draggedBlock);
                                nodeToInsert = wrap;
                            }
                            if (draggedBlock.tagName !== "LI" && dropTarget.tagName === "LI") {
                                const targetList = dropTarget.closest("ul, ol");
                                if (targetList && targetList.parentNode) {
                                    if (dropEdge === "top" && !dropTarget.previousElementSibling) {
                                        targetList.parentNode.insertBefore(nodeToInsert, targetList);
                                    } else if (dropEdge === "bottom" && !dropTarget.nextElementSibling) {
                                        targetList.parentNode.insertBefore(nodeToInsert, targetList.nextSibling);
                                    } else {
                                        const afterList = document.createElement(targetList.tagName.toLowerCase());
                                        let cur = dropEdge === "top" ? dropTarget : dropTarget.nextElementSibling;
                                        while (cur) {
                                            const nxt = cur.nextElementSibling;
                                            afterList.appendChild(cur);
                                            cur = nxt;
                                        }
                                        targetList.parentNode.insertBefore(nodeToInsert, targetList.nextSibling);
                                        if (afterList.children.length > 0) {
                                            targetList.parentNode.insertBefore(afterList, nodeToInsert.nextSibling);
                                        }
                                    }
                                }
                            } else if (dropEdge === "top") {
                                dropTarget.parentNode.insertBefore(nodeToInsert, dropTarget);
                            } else {
                                dropTarget.parentNode.insertBefore(nodeToInsert, dropTarget.nextSibling);
                            }
                        } else if (dropEdge === "left" || dropEdge === "right") {
                            if (draggedBlock.tagName === "LI") {
                                const wrap = document.createElement(srcList ? srcList.tagName.toLowerCase() : "ul");
                                wrap.appendChild(draggedBlock);
                                nodeToInsert = wrap;
                            }
                            const actualDropTarget = dropTarget.tagName === "LI" ? (dropTarget.closest("ul, ol") || dropTarget) : dropTarget;
                            // Multi-column grouping
                            const inCol = actualDropTarget.closest(".block-column");
                            if (inCol && inCol.parentElement?.classList.contains("block-columns")) {
                                const newCol = document.createElement("div");
                                newCol.className = "block-column";
                                newCol.appendChild(nodeToInsert);
                                if (dropEdge === "left") {
                                    inCol.parentElement.insertBefore(newCol, inCol);
                                } else {
                                    inCol.parentElement.insertBefore(newCol, inCol.nextSibling);
                                }
                            } else {
                                const cols = document.createElement("div");
                                cols.className = "block-columns";
                                const col1 = document.createElement("div");
                                col1.className = "block-column";
                                const col2 = document.createElement("div");
                                col2.className = "block-column";
                                actualDropTarget.replaceWith(cols);
                                if (dropEdge === "left") {
                                    col1.appendChild(nodeToInsert);
                                    col2.appendChild(actualDropTarget);
                                } else {
                                    col1.appendChild(actualDropTarget);
                                    col2.appendChild(nodeToInsert);
                                }
                                cols.appendChild(col1);
                                cols.appendChild(col2);
                            }
                        }

                        cleanupEmptyLists();

                        // Clean up any empty columns and unwrap 1-column containers (Notion behavior)
                        document.querySelectorAll(".block-columns").forEach(c => {
                            c.querySelectorAll(".block-column").forEach(col => {
                                if (col.children.length === 0) col.remove();
                            });
                            const cols = c.querySelectorAll(".block-column");
                            if (cols.length === 0) {
                                c.remove();
                            } else if (cols.length === 1) {
                                const remaining = Array.from(cols[0].childNodes);
                                remaining.forEach(node => c.parentNode.insertBefore(node, c));
                                c.remove();
                            }
                        });

                        setupCheckboxListeners();
                        triggerSave();
                    }
                    clearDrag();
                } else {
                    // Quick click: toggle context popover
                    if (popover && currentHoverBlock) {
                        popover.__targetBlock = currentHoverBlock;
                        const rect = handle.getBoundingClientRect();
                        popover.style.top = `${rect.bottom + 4}px`;
                        popover.style.left = `${rect.left}px`;
                        popover.classList.toggle("hidden");
                    }
                }
            });

            handle.addEventListener("pointercancel", clearDrag);
        }

        // Proximity Gutter Tracking on mousemove
        editorContainer.addEventListener("mousemove", (e) => {
            if (isDragging) return;
            if (popover && !popover.classList.contains("hidden")) return;
            if (gutter && (e.target === gutter || gutter.contains(e.target))) return;

            const containerRect = editorContainer.getBoundingClientRect();
            let target = getTopBlock(e.target);
            // Left gutter proximity (inside 54px left margin of #editor-container)
            if (!target && e.clientX - containerRect.left < 56) {
                const probed = document.elementFromPoint(containerRect.left + 64, e.clientY);
                target = getTopBlock(probed);
            }

            if (target && target !== editor) {
                currentHoverBlock = target;
                if (popover) popover.__targetBlock = target;
                const rect = target.getBoundingClientRect();
                if (gutter) {
                    const tag = target.tagName ? target.tagName.toUpperCase() : "";
                    let yOffset = 3;
                    if (tag === "H1") yOffset = 6;
                    else if (tag === "H2") yOffset = 4;
                    else if (target.classList && (target.classList.contains("block-callout") || target.classList.contains("block-toggle"))) yOffset = 10;

                    const anchorEl = (tag === "LI" && target.closest("ul, ol")) ? target.closest("ul, ol") : target;
                    const anchorRect = anchorEl.getBoundingClientRect();
                    const topPos = rect.top - containerRect.top + editorContainer.scrollTop + yOffset;
                    const leftPos = Math.max(8, anchorRect.left - containerRect.left + editorContainer.scrollLeft - 44);
                    gutter.style.top = `${topPos}px`;
                    gutter.style.left = `${leftPos}px`;
                    gutter.classList.remove("hidden");
                }
            } else {
                if (gutter) gutter.classList.add("hidden");
            }
        });

        // Click vào vùng trống bên dưới khối cuối cùng để gõ tiếp mượt mà (Notion UX)
        editorContainer.addEventListener("mousedown", (e) => {
            if (e.button !== 0) return;
            if (e.target !== editorContainer && e.target !== editor) return;
            const last = editor.lastElementChild;
            if (!last) return;
            const lastRect = last.getBoundingClientRect();
            if (e.clientY > lastRect.bottom + 4) {
                const tag = last.tagName ? last.tagName.toUpperCase() : "";
                const needsNewPara = tag === "TABLE" || tag === "HR" ||
                    last.classList.contains("table-wrapper") ||
                    last.classList.contains("block-columns") ||
                    last.classList.contains("block-code") ||
                    last.classList.contains("block-drawing") ||
                    last.classList.contains("block-toggle") ||
                    last.classList.contains("block-callout") ||
                    last.classList.contains("block-todo") ||
                    last.textContent.trim() !== "";
                if (needsNewPara) {
                    const p = document.createElement("p");
                    p.innerHTML = "<br>";
                    editor.appendChild(p);
                    collapseCaret(p);
                    triggerSave();
                } else {
                    collapseCaret(last);
                }
            }
        });

        editorContainer.addEventListener("mouseleave", () => {
            if (!isDragging && popover && popover.classList.contains("hidden")) {
                if (gutter) gutter.classList.add("hidden");
            }
        });

        // Popover Block Transformations
        if (popover) {
            popover.querySelectorAll(".block-menu-item").forEach(item => {
                item.addEventListener("click", (e) => {
                    e.stopPropagation();
                    const targetBlock = popover.__targetBlock || currentHoverBlock;
                    if (!targetBlock) return;
                    recordBlockUndoSnapshot();
                    const action = item.dataset.action;
                    const text = targetBlock.innerText || "";

                    const replaceTarget = (newEl) => {
                        if (targetBlock.tagName === "LI") {
                            replaceListItemWithBlock(targetBlock, newEl);
                        } else {
                            targetBlock.replaceWith(newEl);
                        }
                    };

                    if (action === "delete") {
                        targetBlock.remove();
                        cleanupEmptyLists();
                        triggerSave();
                    } else if (action === "duplicate") {
                        const clone = targetBlock.cloneNode(true);
                        targetBlock.after(clone);
                        setupCheckboxListeners();
                        triggerSave();
                    } else if (action === "turn-todo") {
                        const { div: newEl } = createTodoElement(text);
                        replaceTarget(newEl);
                        setupCheckboxListeners();
                        triggerSave();
                    } else if (action === "turn-bullet") {
                        if (targetBlock.tagName !== "LI") {
                            const ul = document.createElement("ul");
                            ul.innerHTML = `<li>${escapeHtml(text) || "<br>"}</li>`;
                            targetBlock.replaceWith(ul);
                            triggerSave();
                        }
                    } else if (action === "turn-h1") {
                        const h1 = document.createElement("h1");
                        h1.innerHTML = escapeHtml(text) || "<br>";
                        replaceTarget(h1);
                        triggerSave();
                    } else if (action === "turn-h3") {
                        const h3 = document.createElement("h3");
                        h3.innerHTML = escapeHtml(text) || "<br>";
                        replaceTarget(h3);
                        triggerSave();
                    } else if (action === "turn-callout") {
                        const callout = document.createElement("div");
                        callout.className = "block-callout";
                        callout.style.cssText = "background:rgba(56,189,248,0.08); border-left:3px solid #38bdf8; border-radius:6px; padding:10px 14px; margin:8px 0; font-size:14px; color:#e2e8f0; display:flex; align-items:center; gap:8px;";
                        callout.innerHTML = `<span>💡</span><span class="callout-text">${escapeHtml(text) || "Ghi chú lưu ý..."}</span>`;
                        replaceTarget(callout);
                        triggerSave();
                    } else if (action === "turn-toggle") {
                        const tb = createToggleBlockElement(text.trim(), "<p><br></p>", true);
                        replaceTarget(tb);
                        collapseCaret(tb.querySelector(".toggle-body p, .toggle-body"));
                        triggerSave();
                    } else if (action === "turn-code") {
                        const cb = createCodeBlockElement("text", text);
                        replaceTarget(cb);
                        collapseCaret(cb.querySelector("code"));
                        triggerSave();
                    } else if (action === "turn-quote") {
                        const bq = document.createElement("blockquote");
                        bq.innerHTML = escapeHtml(text) || "<br>";
                        replaceTarget(bq);
                        triggerSave();
                    } else if (action === "turn-text") {
                        if (targetBlock.classList && targetBlock.classList.contains("block-toggle")) {
                            const sum = targetBlock.querySelector(":scope > .toggle-header > .toggle-summary");
                            const body = targetBlock.querySelector(":scope > .toggle-body");
                            const frag = document.createDocumentFragment();
                            const headP = document.createElement("p");
                            headP.innerHTML = sum ? sum.innerHTML : "<br>";
                            frag.appendChild(headP);
                            if (body) {
                                Array.from(body.childNodes).forEach(ch => {
                                    if (ch.nodeType === Node.ELEMENT_NODE) {
                                        frag.appendChild(ch);
                                    } else if (ch.nodeType === Node.TEXT_NODE && ch.textContent.trim()) {
                                        const lp = document.createElement("p");
                                        lp.textContent = ch.textContent.trim();
                                        frag.appendChild(lp);
                                    }
                                });
                            }
                            targetBlock.replaceWith(frag);
                            collapseCaret(headP);
                            triggerSave();
                        } else {
                            const p = document.createElement("p");
                            p.innerHTML = escapeHtml(text) || "<br>";
                            replaceTarget(p);
                            triggerSave();
                        }
                    }
                    popover.classList.add("hidden");
                    popover.__targetBlock = null;
                    if (gutter) gutter.classList.add("hidden");
                });
            });

            document.addEventListener("click", (e) => {
                if (!popover.contains(e.target) && (!gutter || !gutter.contains(e.target))) {
                    popover.classList.add("hidden");
                }
            });

            document.addEventListener("keydown", (e) => {
                if (e.key === "Escape" && !popover.classList.contains("hidden")) {
                    popover.classList.add("hidden");
                }
            });
        }
    }

    // ==========================================
    // MINI-NOTION AI: LOCAL (OLLAMA) & CLOUD AI
    // ==========================================
    function initAIIntegration() {
        const aiPromptBar = document.getElementById("ai-prompt-bar");
        const aiPromptInput = document.getElementById("ai-prompt-input");
        const btnRunAi = document.getElementById("btn-run-ai");
        const btnCloseAiBar = document.getElementById("btn-close-ai-bar");
        const aiStatusRow = document.getElementById("ai-status-row");
        const aiStatusText = document.getElementById("ai-status-text");
        const aiProviderBadge = document.getElementById("ai-provider-badge");
        if (!aiPromptBar) return;

        let activeContextText = "";
        let savedAIRange = null;

        toggleAIPromptBar = function(context = "") {
            activeContextText = context || "";
            const sel = window.getSelection();
            if (sel && sel.rangeCount > 0) {
                savedAIRange = sel.getRangeAt(0).cloneRange();
            } else {
                savedAIRange = null;
            }

            const cfg = getAIConfig();
            if (aiProviderBadge) {
                if (cfg.provider === "local") {
                    aiProviderBadge.textContent = `Local AI (${cfg.localModel})`;
                } else if (cfg.provider === "cloud") {
                    aiProviderBadge.textContent = `Cloud AI (${cfg.cloudModel})`;
                } else {
                    aiProviderBadge.textContent = `AI (Đang tắt)`;
                }
            }
            if (aiPromptBar.classList.contains("hidden")) {
                aiPromptBar.classList.remove("hidden");
                aiPromptInput?.focus();
            } else {
                closeAIPromptBar();
            }
        };

        closeAIPromptBar = function() {
            aiPromptBar.classList.add("hidden");
            if (aiStatusRow) aiStatusRow.classList.add("hidden");
            if (aiPromptInput) aiPromptInput.value = "";
            activeContextText = "";
            savedAIRange = null;
        };

        btnCloseAiBar?.addEventListener("click", closeAIPromptBar);

        // Preset Chips
        aiPromptBar.querySelectorAll(".ai-chip").forEach(chip => {
            chip.addEventListener("click", () => {
                const preset = chip.dataset.preset;
                let prompt = "";
                if (preset === "continue") {
                    prompt = "Hãy viết tiếp đoạn văn bản này một cách tự nhiên, mạch lạc:";
                } else if (preset === "summarize") {
                    prompt = "Hãy tóm tắt ngắn gọn các ý chính trong 3-5 gạch đầu dòng:";
                } else if (preset === "fix") {
                    prompt = "Hãy sửa các lỗi chính tả, ngữ pháp và trau chuốt câu từ mượt mà hơn:";
                } else if (preset === "translate") {
                    prompt = "Hãy dịch đoạn văn này sang tiếng Anh (hoặc tiếng Việt nếu là tiếng Anh):";
                }
                if (aiPromptInput) {
                    aiPromptInput.value = prompt;
                    executeAIPrompt(prompt);
                }
            });
        });

        btnRunAi?.addEventListener("click", () => {
            const prompt = aiPromptInput?.value.trim();
            if (prompt) executeAIPrompt(prompt);
        });

        aiPromptInput?.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                const prompt = aiPromptInput.value.trim();
                if (prompt) executeAIPrompt(prompt);
            }
        });

        async function executeAIPrompt(userPrompt) {
            const cfg = getAIConfig();
            if (cfg.provider === "off") {
                showToast("Trợ lý AI đang tắt. Hãy vào Cài đặt để bật Local AI hoặc Cloud AI!");
                return;
            }

            if (aiStatusRow && aiStatusText) {
                aiStatusRow.classList.remove("hidden");
                aiStatusText.textContent = cfg.provider === "local" ? "Ollama đang tạo phản hồi..." : "Cloud AI đang tạo phản hồi...";
            }
            if (btnRunAi) btnRunAi.disabled = true;

            const url = cfg.provider === "local"
                ? `${cfg.localUrl.replace(/\/+$/, "")}/chat/completions`
                : `${cfg.cloudUrl.replace(/\/+$/, "")}/chat/completions`;

            const model = cfg.provider === "local" ? cfg.localModel : cfg.cloudModel;
            const messages = [
                { role: "system", content: "Bạn là trợ lý AI thông minh cho NoteLocal. Hãy trả lời trực tiếp, súc tích bằng tiếng Việt hoặc ngôn ngữ phù hợp, định dạng văn bản rõ ràng." }
            ];

            if (activeContextText && activeContextText.trim()) {
                messages.push({
                    role: "user",
                    content: `Văn bản ngữ cảnh:\n"""\n${activeContextText.trim()}\n"""\n\nYêu cầu: ${userPrompt}`
                });
            } else {
                messages.push({ role: "user", content: userPrompt });
            }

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
                        messages: messages,
                        temperature: 0.7
                    }),
                    signal: controller.signal
                });
                clearTimeout(timeoutId);

                if (!res.ok) {
                    const errText = await res.text();
                    let message = errText || res.statusText;
                    try {
                        const error = JSON.parse(errText);
                        message = error.error?.message || error.message || message;
                    } catch (_) { /* Plain-text API errors are valid too. */ }
                    throw new Error(`HTTP ${res.status}: ${message}`);
                }

                const data = await res.json();
                const content = data.choices?.[0]?.message?.content || "";
                if (!content) {
                    throw new Error("Phản hồi AI rỗng.");
                }

                insertAITextIntoEditor(content);
                closeAIPromptBar();
                showToast("Trợ lý AI đã phản hồi xong!");
            } catch (err) {
                console.error("AI Error:", err);
                let msg = err.message || err;
                if (err.name === "AbortError") {
                    msg = "Hết thời gian chờ phản hồi (35s).";
                } else if (cfg.provider === "local" && err instanceof TypeError) {
                    msg = "Không kết nối được Ollama. Hãy đảm bảo đã chạy: ollama run " + cfg.localModel;
                }
                showToast("Lỗi AI: " + msg);
                if (aiStatusRow) aiStatusRow.classList.add("hidden");
            } finally {
                clearTimeout(timeoutId);
                if (btnRunAi) btnRunAi.disabled = false;
            }
        }

        function insertAITextIntoEditor(text) {
            editor.focus();
            if (savedAIRange) {
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(savedAIRange);
            }
            const formatted = text.replace(/\n\n/g, "</p><p>").replace(/\n/g, "<br>");
            document.execCommand("insertHTML", false, `<p>${formatted}</p>`);
            triggerSave();
        }
    }

    // ==========================================
    // EDITOR CONTEXT MENU (Chuột phải sau Ctrl+A / bôi đen / input)
    // ==========================================
    function initEditorContextMenu() {
        const ctxMenu = document.getElementById("editor-context-menu");
        if (!ctxMenu) return;

        let savedRange = null;
        let targetInput = null;
        let inputSelStart = 0;
        let inputSelEnd = 0;

        function hideCtxMenu() {
            ctxMenu.classList.add("hidden");
        }

        function setItemDisabled(action, disabled) {
            const el = ctxMenu.querySelector(`[data-action="${action}"]`);
            if (el) el.classList.toggle("disabled", !!disabled);
        }

        document.addEventListener("contextmenu", (e) => {
            if (e.target.closest("table, #table-context-menu, #mverse-token-input, #mverse-url-input")) return;
            const inInput = e.target.closest("input, textarea");
            const inEditor = e.target.closest("#editor, #editor-container");
            if (!inInput && !inEditor) return;

            e.preventDefault();
            e.stopPropagation();

            // Đóng các menu khác nếu đang mở
            if (tableContextMenu) tableContextMenu.classList.add("hidden");
            const blockPopover = document.getElementById("block-menu-popover");
            if (blockPopover) blockPopover.classList.add("hidden");

            let hasSelection = false;

            if (inInput) {
                targetInput = inInput;
                savedRange = null;
                inputSelStart = inInput.selectionStart || 0;
                inputSelEnd = inInput.selectionEnd || 0;
                hasSelection = inputSelEnd > inputSelStart;
                ctxMenu.querySelectorAll('[data-editor-only="true"]').forEach(el => {
                    el.style.display = "none";
                });
            } else {
                targetInput = null;
                const sel = window.getSelection();
                if (sel && sel.rangeCount > 0 && editor.contains(sel.getRangeAt(0).commonAncestorContainer)) {
                    savedRange = sel.getRangeAt(0).cloneRange();
                    hasSelection = !sel.isCollapsed && sel.toString().length > 0;
                } else {
                    savedRange = null;
                    hasSelection = false;
                }
                ctxMenu.querySelectorAll('[data-editor-only="true"]').forEach(el => {
                    el.style.display = "";
                });
            }

            setItemDisabled("copy", !hasSelection);
            setItemDisabled("cut", !hasSelection || (targetInput && targetInput.readOnly));
            setItemDisabled("paste", !!(targetInput && targetInput.readOnly));
            setItemDisabled("bold", !hasSelection);
            setItemDisabled("italic", !hasSelection);
            setItemDisabled("ask-ai", !hasSelection);
            setItemDisabled("delete", !hasSelection || (targetInput && targetInput.readOnly));

            ctxMenu.classList.remove("hidden");
            const menuW = ctxMenu.offsetWidth || 215;
            const menuH = ctxMenu.offsetHeight || 260;
            const x = Math.min(window.innerWidth - menuW - 8, Math.max(8, e.clientX));
            const y = Math.min(window.innerHeight - menuH - 8, Math.max(8, e.clientY));
            ctxMenu.style.left = `${x}px`;
            ctxMenu.style.top = `${y}px`;
        });

        // Giữ nguyên vùng chọn (Ctrl+A / bôi đen) khi nhấn chuột vào menu
        ctxMenu.addEventListener("mousedown", (e) => {
            e.preventDefault();
        });

        ctxMenu.addEventListener("click", async (e) => {
            const item = e.target.closest(".table-menu-item");
            if (!item || item.classList.contains("disabled")) return;
            e.stopPropagation();

            const action = item.dataset.action;
            hideCtxMenu();

            if (targetInput) {
                targetInput.focus();
                targetInput.setSelectionRange(inputSelStart, inputSelEnd);
                const selectedText = targetInput.value.slice(inputSelStart, inputSelEnd);

                if (action === "copy") {
                    if (selectedText) {
                        try { await navigator.clipboard.writeText(selectedText); } catch (_) {}
                        sendIPC("copy_to_clipboard", { text: selectedText });
                        showToast("Đã sao chép");
                    }
                } else if (action === "cut") {
                    if (selectedText && !targetInput.readOnly) {
                        try { await navigator.clipboard.writeText(selectedText); } catch (_) {}
                        sendIPC("copy_to_clipboard", { text: selectedText });
                        targetInput.setRangeText("", inputSelStart, inputSelEnd, "start");
                        targetInput.dispatchEvent(new Event("input", { bubbles: true }));
                    }
                } else if (action === "paste") {
                    if (!targetInput.readOnly) {
                        try {
                            const clip = await navigator.clipboard.readText();
                            if (clip) {
                                targetInput.setRangeText(clip, inputSelStart, inputSelEnd, "end");
                                targetInput.dispatchEvent(new Event("input", { bubbles: true }));
                            }
                        } catch (_) {
                            document.execCommand("paste");
                        }
                    }
                } else if (action === "select-all") {
                    targetInput.select();
                } else if (action === "delete") {
                    if (!targetInput.readOnly) {
                        targetInput.setRangeText("", inputSelStart, inputSelEnd, "start");
                        targetInput.dispatchEvent(new Event("input", { bubbles: true }));
                    }
                }
                return;
            }

            // Vùng soạn thảo #editor
            editor.focus();
            const sel = window.getSelection();
            if (savedRange) {
                sel.removeAllRanges();
                sel.addRange(savedRange);
            }
            const selectedText = sel ? sel.toString() : "";

            if (action === "copy") {
                if (selectedText) {
                    try { await navigator.clipboard.writeText(selectedText); } catch (_) {}
                    document.execCommand("copy");
                    sendIPC("copy_to_clipboard", { text: selectedText });
                    showToast("Đã sao chép");
                }
            } else if (action === "cut") {
                if (selectedText) {
                    try { await navigator.clipboard.writeText(selectedText); } catch (_) {}
                    document.execCommand("cut");
                    sendIPC("copy_to_clipboard", { text: selectedText });
                    triggerSave();
                }
            } else if (action === "paste") {
                try {
                    const clip = await navigator.clipboard.readText();
                    if (clip) {
                        document.execCommand("insertText", false, clip);
                        triggerSave();
                    }
                } catch (_) {
                    document.execCommand("paste");
                    triggerSave();
                }
            } else if (action === "select-all") {
                document.execCommand("selectAll");
            } else if (action === "bold") {
                document.execCommand("bold");
                triggerSave();
            } else if (action === "italic") {
                document.execCommand("italic");
                triggerSave();
            } else if (action === "ask-ai") {
                const aiBtn = document.querySelector('#bubble-toolbar [data-command="ai"]');
                if (aiBtn) aiBtn.click();
            } else if (action === "delete") {
                document.execCommand("delete");
                triggerSave();
            }
        });

        document.addEventListener("click", (e) => {
            if (!ctxMenu.contains(e.target)) hideCtxMenu();
        });
        document.addEventListener("keydown", (e) => {
            if (e.key === "Escape") hideCtxMenu();
        });
        if (editorContainer) {
            editorContainer.addEventListener("scroll", hideCtxMenu);
        }
    }

    // ==========================================
    // BLOCK-LEVEL UNDO / REDO STACK (Kéo thả, /turn, Bảng)
    // ==========================================
    const blockUndoStack = [];
    const blockRedoStack = [];
    const MAX_BLOCK_UNDO = 40;

    function recordBlockUndoSnapshot() {
        if (!editor) return;
        const html = editor.innerHTML;
        if (blockUndoStack.length > 0 && blockUndoStack[blockUndoStack.length - 1] === html) return;
        blockUndoStack.push(html);
        if (blockUndoStack.length > MAX_BLOCK_UNDO) blockUndoStack.shift();
        blockRedoStack.length = 0;
    }

    function applyBlockSnapshot(html) {
        editor.innerHTML = html;
        setupCheckboxListeners();
        setupAllTables();
        setupAllLinks();
        triggerSave();
    }

    function performBlockUndo() {
        if (blockUndoStack.length === 0) return false;
        blockRedoStack.push(editor.innerHTML);
        const prevHtml = blockUndoStack.pop();
        applyBlockSnapshot(prevHtml);
        showToast("Đã hoàn tác thao tác khối", 1000);
        return true;
    }

    function performBlockRedo() {
        if (blockRedoStack.length === 0) return false;
        blockUndoStack.push(editor.innerHTML);
        const nextHtml = blockRedoStack.pop();
        applyBlockSnapshot(nextHtml);
        showToast("Đã làm lại thao tác khối", 1000);
        return true;
    }

    // Khởi tạo mở file View-Only (Nút mở file, Lưu thành ghi chú mới & Kéo thả file)
    if (btnOpenFile) {
        btnOpenFile.addEventListener("click", () => {
            sendIPC("open_external_file", {});
        });
    }
    if (btnCopyReadOnlyToNote) {
        btnCopyReadOnlyToNote.addEventListener("click", () => {
            const ro = readonlyTabs.get(currentTabId);
            if (!ro) return;
            const newId = "tab_" + Date.now();
            const cleanTitle = ro.fileTitle.replace(/\.[^.]+$/, "") || "Ghi chú mới";
            tabs.push({ id: newId, title: cleanTitle });
            sendIPC("create_tab", { id: newId, title: cleanTitle });
            sendIPC("save_note", {
                tab_id: newId,
                html: ro.content_html,
                markdown: ro.markdown
            });
            switchTab(newId);
            showToast(`Đã sao chép "${cleanTitle}" thành ghi chú mới!`, 2500);
        });
    }
    if (editorContainer) {
        editorContainer.addEventListener("dragover", (e) => {
            if (e.dataTransfer && Array.from(e.dataTransfer.types || []).includes("Files")) {
                e.preventDefault();
            }
        });
        editorContainer.addEventListener("drop", (e) => {
            const files = e.dataTransfer ? Array.from(e.dataTransfer.files || []) : [];
            const file = files.find(f => /\.(md|markdown|txt|log|json|csv|ini|xml|yml|yaml)$/i.test(f.name));
            if (!file) return;
            e.preventDefault();
            e.stopPropagation();
            if (file.size > 5 * 1024 * 1024) {
                showToast("Tệp tin quá lớn (> 5MB).", 3000);
                return;
            }
            const reader = new FileReader();
            reader.onload = () => {
                const text = String(reader.result || "");
                const ext = (file.name.split(".").pop() || "").toLowerCase();
                let html = "";
                if (ext === "md" || ext === "markdown") {
                    html = text.split(/\r?\n/).map(line => `<p>${escapeHtml(line) || "<br>"}</p>`).join("");
                } else {
                    html = `<pre class="readonly-pre">${escapeHtml(text)}</pre>`;
                }
                openReadOnlyFileTab({
                    title: file.name,
                    path: file.name,
                    markdown: text,
                    content_html: html
                });
            };
            reader.readAsText(file);
        });
    }

    function initCodeBlockControls() {
        const LANGS = ["text", "javascript", "typescript", "python", "cpp", "html", "css", "json", "bash", "sql", "markdown"];
        editor.addEventListener("click", (e) => {
            const copyBtn = e.target.closest(".code-copy-btn");
            if (copyBtn) {
                e.preventDefault();
                e.stopPropagation();
                const block = copyBtn.closest(".block-code");
                const codeEl = block?.querySelector("code") || block?.querySelector("pre");
                const txt = extractCodeBlockText(codeEl);
                if (navigator.clipboard) {
                    try { navigator.clipboard.writeText(txt); } catch (_) {}
                }
                sendIPC("copy_to_clipboard", { text: txt });
                copyBtn.textContent = "Đã chép ✓";
                copyBtn.classList.add("copied");
                showToast("Đã sao chép đoạn mã!", 2000);
                setTimeout(() => {
                    copyBtn.textContent = "Copy";
                    copyBtn.classList.remove("copied");
                }, 1500);
                return;
            }

            const badge = e.target.closest(".code-lang-badge");
            if (badge) {
                e.preventDefault();
                e.stopPropagation();
                const header = badge.closest(".code-header");
                const block = badge.closest(".block-code");
                if (!header || !block || header.querySelector(".code-lang-select")) return;
                const cur = (block.dataset.lang || badge.textContent || "text").trim().toLowerCase();
                const sel = document.createElement("select");
                sel.className = "code-lang-select";
                const opts = LANGS.includes(cur) ? LANGS : [cur, ...LANGS];
                opts.forEach(lang => {
                    const opt = document.createElement("option");
                    opt.value = lang;
                    opt.textContent = lang;
                    if (lang === cur) opt.selected = true;
                    sel.appendChild(opt);
                });
                badge.style.display = "none";
                header.insertBefore(sel, badge.nextSibling);
                sel.focus();
                const commit = () => {
                    const nextLang = sel.value || "text";
                    block.dataset.lang = nextLang;
                    const pre = block.querySelector("pre");
                    if (pre) pre.dataset.lang = nextLang;
                    badge.textContent = nextLang;
                    badge.style.display = "";
                    sel.remove();
                    triggerSave();
                };
                sel.addEventListener("change", commit);
                sel.addEventListener("blur", commit);
            }
        });
    }

    // Khởi tạo các bộ điều khiển
    if (typeof window.initNoteLocalZoom === "function") {
        window.initNoteLocalZoom(showToast);
    }
    if (typeof window.initNoteLocalDraw === "function") {
        window.initNoteLocalDraw({
            editor: editor,
            sendIPC: sendIPC,
            triggerSave: triggerSave,
            showToast: showToast,
            getAIConfig: getAIConfig,
            getCurrentTabId: () => currentTabId,
            isReadOnly: () => isReadOnlyTab(currentTabId)
        });
    }
    function initToggleBlockControls() {
        const CALLOUT_ICONS = ["💡", "📌", "✨", "⚠️", "🔥"];
        editor.addEventListener("click", (e) => {
            const calloutBtn = e.target.closest(".callout-icon-btn");
            if (calloutBtn) {
                e.preventDefault();
                e.stopPropagation();
                if (isReadOnlyTab(currentTabId)) return;
                const cur = calloutBtn.textContent.trim();
                const idx = CALLOUT_ICONS.indexOf(cur);
                calloutBtn.textContent = CALLOUT_ICONS[(idx + 1) % CALLOUT_ICONS.length];
                triggerSave();
                return;
            }
            const arrowBtn = e.target.closest(".toggle-arrow-btn");
            if (arrowBtn) {
                e.preventDefault();
                e.stopPropagation();
                const block = arrowBtn.closest(".block-toggle");
                if (!block) return;
                const willOpen = !block.classList.contains("open");
                block.classList.toggle("open", willOpen);
                block.dataset.open = willOpen ? "true" : "false";
                arrowBtn.setAttribute("aria-expanded", willOpen ? "true" : "false");
                if (!isReadOnlyTab(currentTabId)) {
                    triggerSave();
                }
                return;
            }
            const blockToggle = e.target.closest(".block-toggle");
            if (blockToggle && !e.target.closest(".toggle-summary, .toggle-body") && !isReadOnlyTab(currentTabId)) {
                const target = e.target.closest(".toggle-header")
                    ? blockToggle.querySelector(":scope > .toggle-header > .toggle-summary")
                    : (blockToggle.classList.contains("open")
                        ? (blockToggle.querySelector(":scope > .toggle-body > :last-child") || blockToggle.querySelector(":scope > .toggle-body"))
                        : blockToggle.querySelector(":scope > .toggle-header > .toggle-summary"));
                if (target) collapseCaret(target);
            }
        });
    }

    // ==========================================
    // NOTION PLAIN-TEXT & EDITOR UTILITIES (Ctrl+Shift+↑/↓, Ctrl+E, Ctrl+K, Ctrl+F/H, Stats)
    // ==========================================
    let statsTimer = null;
    function updateEditorStats() {
        const statsEl = document.getElementById("editor-stats-bar");
        if (!statsEl) return;
        const raw = (editor.innerText || "").replace(/\u00a0/g, " ");
        const trimmed = raw.trim();
        const words = trimmed ? trimmed.split(/\s+/).length : 0;
        const chars = raw.replace(/\r?\n/g, "").length;
        statsEl.textContent = `${words} từ • ${chars} ký tự`;
    }
    editor.addEventListener("input", () => {
        clearTimeout(statsTimer);
        statsTimer = setTimeout(updateEditorStats, 120);
    });

    function moveCurrentBlock(direction) {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return false;
        const anchor = sel.anchorNode.nodeType === Node.TEXT_NODE ? sel.anchorNode.parentElement : sel.anchorNode;
        const blk = anchor?.closest?.("#editor li, .toggle-body > *, #editor > *, .block-column > *");
        if (!blk || blk === editor) return false;
        const sibling = direction < 0 ? blk.previousElementSibling : blk.nextElementSibling;
        if (!sibling) return false;

        recordBlockUndoSnapshot();
        if (direction < 0) sibling.before(blk);
        else sibling.after(blk);

        const targetFocus = blk.querySelector?.(".toggle-summary, code, .todo-text, .callout-text") || blk;
        collapseCaret(targetFocus);
        triggerSave();
        return true;
    }

    function toggleInlineCodeSelection() {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return false;
        const range = sel.getRangeAt(0);
        const startEl = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
        if (!startEl || startEl.closest(".block-code, pre")) return false;

        const existingCode = startEl.closest("code.inline-code");
        if (existingCode && editor.contains(existingCode)) {
            const textNode = document.createTextNode(existingCode.textContent || "");
            existingCode.replaceWith(textNode);
            const nr = document.createRange();
            nr.selectNodeContents(textNode);
            sel.removeAllRanges();
            sel.addRange(nr);
            triggerSave();
            return true;
        }
        if (range.collapsed) return false;
        const selectedText = range.toString();
        if (!selectedText) return false;
        const codeEl = document.createElement("code");
        codeEl.className = "inline-code";
        codeEl.textContent = selectedText;
        range.deleteContents();
        range.insertNode(codeEl);
        const nr = document.createRange();
        nr.setStartAfter(codeEl);
        nr.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nr);
        triggerSave();
        return true;
    }

    function openQuickLinkAtSelection() {
        const sel = window.getSelection();
        if (!sel || !sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        const startEl = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
        const wrap = startEl?.closest?.(".note-link-wrap");
        if (wrap) {
            openLinkEditPopover(wrap);
            return;
        }
        if (!linkEditPopover || !linkInputTitle || !linkInputUrl) return;
        savedLinkRange = range.cloneRange();
        currentEditingCard = null;
        const txt = sel.toString().trim();
        linkInputTitle.value = txt;
        linkInputUrl.value = /^https?:\/\//i.test(txt) ? txt : "https://";
        const rect = range.getBoundingClientRect();
        const top = Math.min((rect.bottom || 120) + 8, window.innerHeight - 170);
        const left = Math.min(Math.max(rect.left || 40, 10), Math.max(10, window.innerWidth - 310));
        linkEditPopover.style.top = `${top}px`;
        linkEditPopover.style.left = `${left}px`;
        linkEditPopover.classList.remove("hidden");
        setTimeout(() => {
            linkInputUrl.focus();
            linkInputUrl.select();
        }, 30);
    }

    let openFindReplaceBar = null;
    function initFindReplaceBar() {
        const bar = document.getElementById("find-replace-bar");
        const findInput = document.getElementById("find-input");
        const replaceRow = document.getElementById("replace-row");
        const replaceInput = document.getElementById("replace-input");
        const countEl = document.getElementById("find-count");
        const btnPrev = document.getElementById("btn-find-prev");
        const btnNext = document.getElementById("btn-find-next");
        const btnToggleReplace = document.getElementById("btn-toggle-replace");
        const btnClose = document.getElementById("btn-close-find");
        const btnReplaceOne = document.getElementById("btn-replace-one");
        const btnReplaceAll = document.getElementById("btn-replace-all");
        if (!bar || !findInput) return;

        let matches = [];
        let activeIdx = -1;

        function collectMatches(query) {
            matches = [];
            if (!query) {
                activeIdx = -1;
                if (countEl) countEl.textContent = "0/0";
                return;
            }
            const qLower = query.toLowerCase();
            const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT, null);
            let node;
            while ((node = walker.nextNode())) {
                if (!node.nodeValue) continue;
                const valLower = node.nodeValue.toLowerCase();
                let pos = 0;
                while ((pos = valLower.indexOf(qLower, pos)) !== -1) {
                    matches.push({ node, start: pos, end: pos + query.length });
                    pos += query.length;
                }
            }
            if (matches.length === 0) {
                activeIdx = -1;
                if (countEl) countEl.textContent = "0/0";
            } else {
                if (activeIdx < 0 || activeIdx >= matches.length) activeIdx = 0;
                selectMatch(activeIdx);
            }
        }

        function selectMatch(idx) {
            if (matches.length === 0) return;
            activeIdx = (idx + matches.length) % matches.length;
            const m = matches[activeIdx];
            if (countEl) countEl.textContent = `${activeIdx + 1}/${matches.length}`;
            try {
                const r = document.createRange();
                r.setStart(m.node, m.start);
                r.setEnd(m.node, m.end);
                const sel = window.getSelection();
                sel.removeAllRanges();
                sel.addRange(r);
                const parentEl = m.node.parentElement;
                parentEl?.scrollIntoView?.({ block: "nearest" });
            } catch (_) {}
        }

        openFindReplaceBar = function(withReplace = false) {
            bar.classList.remove("hidden");
            if (replaceRow) replaceRow.classList.toggle("hidden", !withReplace);
            const sel = window.getSelection();
            const selText = sel && !sel.isCollapsed ? sel.toString().trim() : "";
            if (selText && !selText.includes("\n")) {
                findInput.value = selText;
            }
            collectMatches(findInput.value);
            if (withReplace && findInput.value && replaceInput) {
                replaceInput.focus();
                replaceInput.select();
            } else {
                findInput.focus();
                findInput.select();
            }
        };

        findInput.addEventListener("input", () => {
            activeIdx = 0;
            collectMatches(findInput.value);
        });
        findInput.addEventListener("keydown", (e) => {
            if (e.key === "Enter") {
                e.preventDefault();
                selectMatch(e.shiftKey ? activeIdx - 1 : activeIdx + 1);
            } else if (e.key === "Escape") {
                e.preventDefault();
                bar.classList.add("hidden");
                editor.focus();
            }
        });
        btnPrev?.addEventListener("click", () => selectMatch(activeIdx - 1));
        btnNext?.addEventListener("click", () => selectMatch(activeIdx + 1));
        btnToggleReplace?.addEventListener("click", () => replaceRow?.classList.toggle("hidden"));
        btnClose?.addEventListener("click", () => {
            bar.classList.add("hidden");
            editor.focus();
        });

        btnReplaceOne?.addEventListener("click", () => {
            const q = findInput.value;
            if (!q || matches.length === 0 || activeIdx < 0) return;
            const m = matches[activeIdx];
            const rep = replaceInput ? replaceInput.value : "";
            const val = m.node.nodeValue;
            m.node.nodeValue = val.slice(0, m.start) + rep + val.slice(m.end);
            triggerSave();
            updateEditorStats();
            collectMatches(q);
        });

        btnReplaceAll?.addEventListener("click", () => {
            const q = findInput.value;
            if (!q) return;
            collectMatches(q);
            if (matches.length === 0) return;
            const rep = replaceInput ? replaceInput.value : "";
            const total = matches.length;
            for (let i = matches.length - 1; i >= 0; i--) {
                const m = matches[i];
                const val = m.node.nodeValue;
                m.node.nodeValue = val.slice(0, m.start) + rep + val.slice(m.end);
            }
            triggerSave();
            updateEditorStats();
            collectMatches(q);
            showToast(`Đã thay thế ${total} vị trí!`, 2000);
        });
    }

    initCodeBlockControls();
    initToggleBlockControls();
    initFindReplaceBar();
    updateEditorStats();
    initTableControls();
    initEditorContextMenu();
    initLinkControls();
    initBubbleToolbar();
    initSlashMenu();
    initBlockHandles();
    initAIIntegration();

    // Khởi tạo ban đầu
    sendIPC("request_init", {});
})();
