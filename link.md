# Liên Kết Thư Mục Gốc Các Nguồn Tham Khảo (Reference Sources)

Tài liệu này tổng hợp các đường dẫn thư mục gốc dùng để phân tích kiến trúc và đối chiếu tính năng cho **NoteLocal**.

---

## 1. Notion (Kiến trúc Block, Drag & Drop, Micro-Transactions)

| Hạng mục | Đường dẫn thư mục gốc | Mô tả |
| :--- | :--- | :--- |
| **Tài liệu REA Notion trong Repo** | [docs/notion_outputs_reference](file:///e:/02_Projects/NOTE_LOCAL/docs/notion_outputs_reference) | Bộ báo cáo phân tích đảo ngược Notion Desktop v7.43.2 (`01_...` đến `05_...`, `notion_package.json`). |
| **Dự án Nghiên cứu & Tái dựng Notion (M-Note)** | [E:/02_Projects/notion](file:///E:/02_Projects/notion) | Báo cáo REA đầy đủ (`README.md`), bằng chứng IPC (`evidence/`), và bản tái dựng TypeScript + Electron 45.5.0 (`src/`, `release/M-Note/M-Note.exe`). |
| **Thư mục cài đặt Notion Desktop** | [Programs/Notion](file:///C:/Users/MICHAEL/AppData/Local/Programs/Notion) | Bộ cài Electron & `resources/app.asar` gốc của Notion trên máy. |
| **Dữ liệu & SQLite của Notion** | [AppData/Roaming/Notion](file:///C:/Users/MICHAEL/AppData/Roaming/Notion) | Thư mục chứa `notion.db` và cache cục bộ của Notion Desktop. |

---

## 2. Microsoft OneNote (Full-Text Search, Quick Capture, Backup & Hybrid WebView)

| Hạng mục | Đường dẫn thư mục gốc | Mô tả |
| :--- | :--- | :--- |
| **Thư mục cài đặt OneNote (Office16)** | [Office16](file:///C:/Program%20Files/Microsoft%20Office/root/Office16) | Chứa `ONENOTE.EXE`, `onmain.DLL` (engine `Jot`), `onenotecapture.exe`, `onenotecapture.bundle` (Hermes v99), `OFFICEJS_ONENOTE.DLL`. |
| **Thư mục phụ OneNote Printer/SendTo** | [Office16/OneNote](file:///C:/Program%20Files/Microsoft%20Office/root/Office16/OneNote) | Driver & cấu hình Send to OneNote. |
| **Dữ liệu & Chỉ mục OneNote cục bộ** | [OneNote/16.0](file:///C:/Users/MICHAEL/AppData/Local/Microsoft/OneNote/16.0) | Chứa `MasterIndex/Master.db`, `FullTextSearchIndex/*.db` (SQLite FTS4), `cache/` và `Backup/`. |

---

## 3. Thư mục Gốc Dự Án NoteLocal

| Hạng mục | Đường dẫn thư mục gốc | Mô tả |
| :--- | :--- | :--- |
| **Mã nguồn C++ Core & Platform** | [src](file:///e:/02_Projects/NOTE_LOCAL/src) | Lõi `src/core/`, tầng Windows/macOS `src/platform/`, giao diện `src/ui/assets/`. |
| **Bản đồ Ngữ cảnh Nhanh cho AI** | [AI_FAST_CONTEXT.md](file:///e:/02_Projects/NOTE_LOCAL/AI_FAST_CONTEXT.md) | Tài liệu tổng quan kiến trúc & lệnh build/test nhanh của NoteLocal. |
| **Kiểm thử & Công cụ E2E** | [tools](file:///e:/02_Projects/NOTE_LOCAL/tools) | Script kiểm thử CDP WebView2 cô lập (`verify_notion_interactions.mjs`). |
