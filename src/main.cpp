#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <commdlg.h>
#include <psapi.h>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <vector>
#include "core/storage_manager.h"
#include "core/markdown_engine.h"
#include "core/reminder_manager.h"
#include "core/share_service.h"
#include "core/search_index.h"
#include "platform/window_controller.h"
#include "platform/webview_host.h"
#include "platform/ipc_message.h"
#include "platform/notification_service.h"
#include "platform/mverse_http.h"
#include "platform/secret_store.h"
#include <winhttp.h>
#include <sstream>
#include <iomanip>
#include <thread>
#include <functional>
#include <set>
#include <atomic>
#include <algorithm>

namespace fs = std::filesystem;

static std::string ShortenUrlWithTinyUrl(const std::string& long_url) {
    if (long_url.length() > 2000) {
        return long_url;
    }

    HINTERNET hSession = WinHttpOpen(L"NoteLocal/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession) return long_url;

    HINTERNET hConnect = WinHttpConnect(hSession, L"tinyurl.com", INTERNET_DEFAULT_HTTPS_PORT, 0);
    if (!hConnect) {
        WinHttpCloseHandle(hSession);
        return long_url;
    }

    std::ostringstream escaped;
    for (char c : long_url) {
        if (isalnum((unsigned char)c) || c == '-' || c == '_' || c == '.' || c == '~') {
            escaped << c;
        } else {
            escaped << '%' << std::uppercase << std::hex << std::setw(2) << std::setfill('0') << (int)(unsigned char)c;
        }
    }

    std::wstring path = L"/api-create.php?url=";
    std::string esc_str = escaped.str();
    int len = MultiByteToWideChar(CP_UTF8, 0, esc_str.c_str(), -1, nullptr, 0);
    if (len > 0) {
        std::wstring wesc(len - 1, 0);
        MultiByteToWideChar(CP_UTF8, 0, esc_str.c_str(), -1, &wesc[0], len);
        path += wesc;
    }

    HINTERNET hRequest = WinHttpOpenRequest(hConnect, L"GET", path.c_str(), NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, WINHTTP_FLAG_SECURE);
    if (!hRequest) {
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return long_url;
    }

    WinHttpSetTimeouts(hRequest, 3000, 3000, 4000, 4000);

    std::string response;
    if (WinHttpSendRequest(hRequest, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(hRequest, NULL)) {
        DWORD dwSize = 0;
        DWORD dwDownloaded = 0;
        do {
            dwSize = 0;
            if (WinHttpQueryDataAvailable(hRequest, &dwSize) && dwSize > 0) {
                std::vector<char> buffer(dwSize + 1, 0);
                if (WinHttpReadData(hRequest, buffer.data(), dwSize, &dwDownloaded)) {
                    response.append(buffer.data(), dwDownloaded);
                }
            }
        } while (dwSize > 0);
    }

    WinHttpCloseHandle(hRequest);
    WinHttpCloseHandle(hConnect);
    WinHttpCloseHandle(hSession);

    while (!response.empty() && (response.back() == '\r' || response.back() == '\n' || response.back() == ' ')) {
        response.pop_back();
    }

    if (response.rfind("http", 0) == 0) {
        return response;
    }
    return long_url;
}

static std::string ResolveRedirectUrl(const std::string& short_url) {
    HINTERNET hSession = WinHttpOpen(L"NoteLocal/1.0", WINHTTP_ACCESS_TYPE_DEFAULT_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0);
    if (!hSession) return short_url;

    URL_COMPONENTSW urlCompW = {};
    urlCompW.dwStructSize = sizeof(urlCompW);
    wchar_t hostW[256] = {};
    wchar_t pathW[2048] = {};
    urlCompW.lpszHostName = hostW;
    urlCompW.dwHostNameLength = 256;
    urlCompW.lpszUrlPath = pathW;
    urlCompW.dwUrlPathLength = 2048;

    std::wstring wUrl(short_url.begin(), short_url.end());
    if (!WinHttpCrackUrl(wUrl.c_str(), 0, 0, &urlCompW)) {
        WinHttpCloseHandle(hSession);
        return short_url;
    }

    INTERNET_PORT port = (urlCompW.nScheme == INTERNET_SCHEME_HTTP) ? INTERNET_DEFAULT_HTTP_PORT : INTERNET_DEFAULT_HTTPS_PORT;
    DWORD flags = (urlCompW.nScheme == INTERNET_SCHEME_HTTPS) ? WINHTTP_FLAG_SECURE : 0;

    HINTERNET hConnect = WinHttpConnect(hSession, hostW, port, 0);
    if (!hConnect) {
        WinHttpCloseHandle(hSession);
        return short_url;
    }

    HINTERNET hRequest = WinHttpOpenRequest(hConnect, L"GET", pathW, NULL, WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, flags);
    if (!hRequest) {
        WinHttpCloseHandle(hConnect);
        WinHttpCloseHandle(hSession);
        return short_url;
    }

    DWORD redirectPolicy = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(hRequest, WINHTTP_OPTION_REDIRECT_POLICY, &redirectPolicy, sizeof(redirectPolicy));
    WinHttpSetTimeouts(hRequest, 3000, 3000, 3000, 3000);

    std::string finalUrl = short_url;
    if (WinHttpSendRequest(hRequest, WINHTTP_NO_ADDITIONAL_HEADERS, 0, WINHTTP_NO_REQUEST_DATA, 0, 0, 0) &&
        WinHttpReceiveResponse(hRequest, NULL)) {
        DWORD dwStatusCode = 0;
        DWORD dwSize = sizeof(dwStatusCode);
        WinHttpQueryHeaders(hRequest, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX, &dwStatusCode, &dwSize, WINHTTP_NO_HEADER_INDEX);

        if (dwStatusCode == 301 || dwStatusCode == 302 || dwStatusCode == 307 || dwStatusCode == 308) {
            DWORD dwHeaderSize = 0;
            WinHttpQueryHeaders(hRequest, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX, NULL, &dwHeaderSize, WINHTTP_NO_HEADER_INDEX);
            if (GetLastError() == ERROR_INSUFFICIENT_BUFFER && dwHeaderSize > 0) {
                std::vector<wchar_t> headerBuf(dwHeaderSize / sizeof(wchar_t) + 1, 0);
                if (WinHttpQueryHeaders(hRequest, WINHTTP_QUERY_LOCATION, WINHTTP_HEADER_NAME_BY_INDEX, headerBuf.data(), &dwHeaderSize, WINHTTP_NO_HEADER_INDEX)) {
                    int len = WideCharToMultiByte(CP_UTF8, 0, headerBuf.data(), -1, nullptr, 0, nullptr, nullptr);
                    if (len > 0) {
                        std::string loc(len - 1, 0);
                        WideCharToMultiByte(CP_UTF8, 0, headerBuf.data(), -1, &loc[0], len, nullptr, nullptr);
                        finalUrl = loc;
                    }
                }
            }
        }
    }

    WinHttpCloseHandle(hRequest);
    WinHttpCloseHandle(hConnect);
    WinHttpCloseHandle(hSession);

    return finalUrl;
}

#define TIMER_REMINDER_ID 1001
#define TIMER_SYNC_ID 1002
#define HOTKEY_QUICK_SHOW_ID 2001
#define WM_TRAY_NOTIFICATION (WM_APP + 101)
#define WM_POST_WEBVIEW_MESSAGE (WM_APP + 102)
#define WM_RUN_ON_UI (WM_APP + 103)

static AppConfig g_config;
static WebViewHost g_webview;
static HWND g_hwnd = nullptr;
static std::string g_base_dir;
static fs::file_time_type g_config_mtime{};
static bool g_has_config_mtime = false;
static fs::file_time_type g_active_note_mtime{};
static bool g_has_note_mtime = false;

static bool GetFileMtime(const std::string& path, fs::file_time_type& out) {
    std::error_code ec;
    if (!fs::exists(path, ec)) return false;
    auto t = fs::last_write_time(path, ec);
    if (ec) return false;
    out = t;
    return true;
}

static void RecordLocalConfigWrite() {
    g_has_config_mtime = GetFileMtime(g_base_dir + "/config.json", g_config_mtime);
}

static void RecordLocalNoteWrite(const std::string& tab_id) {
    if (tab_id == g_config.active_tab_id) {
        g_has_note_mtime = GetFileMtime(g_base_dir + "/notes/" + tab_id + ".md", g_active_note_mtime);
    }
}

static void MergeDiskTabsIntoConfig() {
    fs::file_time_type disk_mt{};
    if (GetFileMtime(g_base_dir + "/config.json", disk_mt) && (!g_has_config_mtime || disk_mt != g_config_mtime)) {
        AppConfig disk_cfg;
        if (StorageManager::LoadConfig(g_base_dir + "/config.json", disk_cfg)) {
            g_config.tabs = disk_cfg.tabs;
        }
    }
}

void PostWebMessageSafe(const std::string& serialized_msg) {
    if (!g_hwnd) return;
    std::string* pStr = new std::string(serialized_msg);
    if (!PostMessage(g_hwnd, WM_POST_WEBVIEW_MESSAGE, 0, (LPARAM)pStr)) {
        delete pStr;
    }
}

// ===== Kết nối M-VERSE (B3.2) =====
// URL + token chỉ nằm ở native, mã hóa DPAPI ngoài g_base_dir; không bao giờ gửi token ngược lên WebView.
struct MverseConn {
    mverse::BaseUrl base;
    std::string url;
    std::string token;
};

static bool LoadMverseConn(MverseConn& out) {
    std::string raw;
    if (!secret_store::Load(secret_store::DefaultPath(), raw)) return false;
    nlohmann::json j = nlohmann::json::parse(raw, nullptr, false);
    SecureZeroMemory(raw.data(), raw.size());
    if (!j.is_object() || !j.contains("url") || !j["url"].is_string() || !j.contains("token") || !j["token"].is_string()) {
        return false;
    }
    out.url = j["url"].get<std::string>();
    out.token = j["token"].get<std::string>();
    return mverse::ParseBaseUrl(out.url, out.base) && mverse::IsValidToken(out.token);
}

static void PostMverseStatus(bool configured, bool connected, const std::string& url, const std::string& error_code) {
    PostWebMessageSafe(IPCBridge::Serialize("mverse_status", {
        {"configured", configured}, {"connected", connected}, {"url", url}, {"error_code", error_code}}));
}

// Thread nền gọi API xong thì chạy phần cập nhật g_config/WebView trên UI thread.
static void RunOnUi(std::function<void()> fn) {
    auto* p = new std::function<void()>(std::move(fn));
    if (!g_hwnd || !PostMessage(g_hwnd, WM_RUN_ON_UI, 0, (LPARAM)p)) delete p;
}

static bool IsMverseTab(const std::string& tab_id) { return tab_id.rfind("mv_", 0) == 0; }
// Một lượt nhập note local (B4.2) tại một thời điểm.
static std::atomic<bool> g_importing{false};

// Chỉ dùng trên UI thread. Version + hàng đợi lưu note M-VERSE trong RAM; không lưu ra đĩa.
static mverse::SaveTracker g_mv_saves;
// Note vừa GET xong trong lúc PATCH còn bay: tải lại sau khi lưu xong (nội dung GET có thể cũ).
static std::set<std::string> g_mv_reload_after_save;
// Tăng mỗi lần gửi init_state: phản hồi API về muộn cho tab cũ thì bỏ.
static uint64_t g_view_seq = 0;
static std::wstring g_startup_file;
void SendInitState();

static std::string EscapeHtmlText(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (char c : s) {
        if (c == '&') out += "&amp;";
        else if (c == '<') out += "&lt;";
        else if (c == '>') out += "&gt;";
        else if (c == '"') out += "&quot;";
        else out += c;
    }
    return out;
}

static void OpenExternalFileViewOnly(const fs::path& file_path) {
    std::error_code ec;
    if (!fs::exists(file_path, ec) || !fs::is_regular_file(file_path, ec)) {
        PostWebMessageSafe(IPCBridge::Serialize("open_external_file_error", {{"error", "Không tìm thấy tệp tin."}}));
        return;
    }
    auto fsize = fs::file_size(file_path, ec);
    if (ec || fsize > 5 * 1024 * 1024) {
        PostWebMessageSafe(IPCBridge::Serialize("open_external_file_error", {{"error", "Tệp tin quá lớn (> 5MB)."}}));
        return;
    }
    std::ifstream ifs(file_path, std::ios::binary);
    if (!ifs.is_open()) {
        PostWebMessageSafe(IPCBridge::Serialize("open_external_file_error", {{"error", "Không thể đọc tệp tin."}}));
        return;
    }
    std::string raw((std::istreambuf_iterator<char>(ifs)), std::istreambuf_iterator<char>());
    std::string ext = file_path.extension().string();
    std::transform(ext.begin(), ext.end(), ext.begin(), ::tolower);

    std::string html;
    if (ext == ".md" || ext == ".markdown") {
        html = MarkdownEngine::ParseToHtml(raw);
    } else {
        html = "<pre class=\"readonly-pre\">" + EscapeHtmlText(raw) + "</pre>";
    }

    auto u8_to_str = [](const auto& u) { return std::string(u.begin(), u.end()); };
    nlohmann::json reply;
    reply["title"] = u8_to_str(file_path.filename().u8string());
    reply["path"] = u8_to_str(file_path.u8string());
    reply["markdown"] = raw;
    reply["content_html"] = html;
    PostWebMessageSafe(IPCBridge::Serialize("open_external_file_result", reply));
}

// Gửi PATCH kế tiếp của note (nếu có) trên thread nền; kết quả báo save_result (B3 D5, D6, D7).
static void PumpMverseSave(const std::string& note_id) {
    auto next = g_mv_saves.TakeNext(note_id);
    if (!next) return;
    std::thread([req = *next]() {
        MverseConn conn;
        mverse::ApiResult r;
        if (!LoadMverseConn(conn)) {
            r.error_code = "NOT_CONFIGURED";
        } else {
            r = mverse::Request(conn.base, conn.token, "PATCH", "/api/notes/" + req.note_id, req.Body().dump());
        }
        mverse::Note note;
        bool ok = r.ok && mverse::ParseNote(r.data, note);
        std::string err = ok ? "" : (r.ok ? "BAD_RESPONSE" : r.error_code);
        RunOnUi([req, ok, err, note]() {
            auto res = g_mv_saves.Finish(req, ok, err, note.version);
            const std::string tab_id = mverse::TabIdForNote(req.note_id);
            g_webview.PostWebMessage(IPCBridge::Serialize("save_result", {
                {"tab_id", tab_id}, {"ok", ok}, {"error_code", err},
                {"pending", res == mverse::SaveTracker::Result::SavedMorePending},
                {"version", ok ? note.version : 0}}));
            if (res == mverse::SaveTracker::Result::SavedMorePending) {
                PumpMverseSave(req.note_id);
            } else if (g_mv_reload_after_save.erase(req.note_id) && g_config.active_tab_id == tab_id) {
                SendInitState();
            }
        });
    }).detach();
}

static nlohmann::json TabsJson() {
    nlohmann::json arr = nlohmann::json::array();
    for (const auto& tab : g_config.tabs) arr.push_back({{"id", tab.first}, {"title", tab.second}});
    return arr;
}

// Note M-VERSE: nội dung chỉ lấy từ API, không đọc/ghi notes/ (B3 D2). Tải lỗi → load_error, UI chỉ đọc (D8).
static void SendMverseInitState(nlohmann::json payload) {
    const std::string tab_id = g_config.active_tab_id;
    const std::string note_id = mverse::NoteIdFromTab(tab_id);
    payload["source"] = "mverse";
    payload["content_html"] = "";
    payload["loading"] = !note_id.empty();
    if (note_id.empty()) payload["load_error"] = "INVALID_TAB_ID";
    g_webview.PostWebMessage(IPCBridge::Serialize("init_state", payload));
    if (note_id.empty()) return;

    const uint64_t seq = g_view_seq;
    std::thread([payload, tab_id, note_id, seq]() mutable {
        MverseConn conn;
        mverse::Note note;
        std::string err;
        if (!LoadMverseConn(conn)) {
            err = "NOT_CONFIGURED";
        } else {
            auto r = mverse::Request(conn.base, conn.token, "GET", "/api/notes/" + note_id);
            if (!r.ok) err = r.error_code;
            else if (!mverse::ParseNote(r.data, note) || note.id != note_id) err = "BAD_RESPONSE";
        }
        RunOnUi([payload, tab_id, note_id, seq, note, err]() mutable {
            if (seq != g_view_seq) return;
            payload["loading"] = false;
            if (!err.empty()) {
                payload["load_error"] = err;
            } else {
                if (!g_mv_saves.Loaded(note_id, note.version)) {
                    g_mv_reload_after_save.insert(note_id);  // giữ trạng thái "đang tải"
                    return;
                }
                for (auto& tab : g_config.tabs) {
                    if (tab.first == tab_id && tab.second != note.title) {
                        tab.second = note.title;  // tiêu đề theo máy chủ
                        StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
                    }
                }
                payload["tabs"] = TabsJson();
                payload["content_html"] = mverse::AssetSrcForView(MarkdownEngine::ParseToHtml(note.content));
                payload["version"] = note.version;
            }
            g_webview.PostWebMessage(IPCBridge::Serialize("init_state", payload));
        });
    }).detach();
}

void SendInitState() {
    ++g_view_seq;
    nlohmann::json payload;
    payload["tabs"] = TabsJson();
    payload["active_tab_id"] = g_config.active_tab_id;
    payload["always_on_top"] = g_config.always_on_top;
    if (IsMverseTab(g_config.active_tab_id)) {
        SendMverseInitState(payload);
        return;
    }

    std::string md =StorageManager::LoadNoteMarkdown(g_base_dir + "/notes", g_config.active_tab_id);
    std::string html = MarkdownEngine::ParseToHtml(md);

    // Đồng bộ lại danh sách nhắc hẹn từ Markdown vào bộ nhớ
    ReminderManager::Instance().SyncNoteReminders(g_config.active_tab_id, md);

    payload["content_html"] = html;

    std::string msg = IPCBridge::Serialize("init_state", payload);
    g_webview.PostWebMessage(msg);
}

// Mở (hoặc thêm) tab cho note M-VERSE rồi tải nội dung.
static void OpenMverseTab(const std::string& note_id, const std::string& title) {
    const std::string tab_id = mverse::TabIdForNote(note_id);
    bool exists = false;
    for (const auto& tab : g_config.tabs) exists = exists || tab.first == tab_id;
    // Tiêu đề tạm (được thay bằng tiêu đề máy chủ khi tải xong); không cắt chuỗi UTF-8 giữa ký tự.
    if (!exists) g_config.tabs.push_back({tab_id, title.empty() || title.size() > 800 ? "Note M-VERSE" : title});
    g_config.active_tab_id = tab_id;
    StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
    SendInitState();
}

void HandleWebMessage(const std::string& raw_json) {
    IPCMessage msg;
    if (!IPCBridge::Parse(raw_json, msg)) return;

    // tab_id (và id của create_tab) đi vào đường dẫn file và config.json: từ chối giá trị lạ ngay tại cửa IPC.
    auto bad_id = [&](const char* key) {
        return msg.payload.is_object() && msg.payload.contains(key) &&
               (!msg.payload[key].is_string() || !StorageManager::IsValidTabId(msg.payload[key].get<std::string>()));
    };
    if (bad_id("tab_id") || ((msg.action == Actions::CREATE_TAB || msg.action == "create_tab") && bad_id("id"))) {
        if (msg.action == Actions::SAVE_NOTE || msg.action == "save_note") {
            PostWebMessageSafe(IPCBridge::Serialize("save_result", {{"tab_id", ""}, {"ok", false}, {"error_code", "INVALID_TAB_ID"}}));
        }
        return;
    }

    if (msg.action == "request_init") {
        SendInitState();
        if (!g_startup_file.empty()) {
            fs::path p(g_startup_file);
            g_startup_file.clear();
            OpenExternalFileViewOnly(p);
        }
    } else if (msg.action == "open_external_file") {
        std::string req_path = msg.payload.value("path", "");
        if (!req_path.empty()) {
            int wlen = MultiByteToWideChar(CP_UTF8, 0, req_path.c_str(), -1, nullptr, 0);
            std::wstring wpath(wlen > 0 ? wlen - 1 : 0, 0);
            if (wlen > 0) MultiByteToWideChar(CP_UTF8, 0, req_path.c_str(), -1, &wpath[0], wlen);
            OpenExternalFileViewOnly(fs::path(wpath));
        } else {
            wchar_t file_buf[MAX_PATH] = {0};
            OPENFILENAMEW ofn = {};
            ofn.lStructSize = sizeof(ofn);
            ofn.hwndOwner = g_hwnd;
            ofn.lpstrFilter = L"Tệp văn bản & Markdown (*.md;*.txt;*.log;*.json;*.csv)\0*.md;*.markdown;*.txt;*.log;*.json;*.csv\0Tất cả tệp (*.*)\0*.*\0";
            ofn.lpstrFile = file_buf;
            ofn.nMaxFile = MAX_PATH;
            ofn.Flags = OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR;
            if (GetOpenFileNameW(&ofn)) {
                OpenExternalFileViewOnly(fs::path(file_buf));
            }
        }
    } else if (msg.action == Actions::SAVE_NOTE || msg.action == "save_note") {
        std::string tab_id = msg.payload.value("tab_id", g_config.active_tab_id);
        std::string html = msg.payload.value("html", "");

        std::string md = "";
        if (msg.payload.contains("markdown") && msg.payload["markdown"].is_string() && !msg.payload["markdown"].get<std::string>().empty()) {
            md = msg.payload["markdown"].get<std::string>();
        } else {
            md = MarkdownEngine::SerializeToMarkdown("", html);
        }
        if (IsMverseTab(tab_id)) {
            // Note M-VERSE lưu qua PATCH, không bao giờ ghi xuống notes/ (D2). Chưa tải được → không lưu (D8).
            std::string note_id = mverse::NoteIdFromTab(tab_id);
            md = mverse::AssetSrcForSave(md);  // B4.5: giữ tham chiếu /api/assets/<uuid> như trên máy chủ
            auto q = g_mv_saves.SetContent(note_id, md);
            if (q != mverse::SaveTracker::Queue::Ok) {
                g_webview.PostWebMessage(IPCBridge::Serialize("save_result", {{"tab_id", tab_id}, {"ok", false},
                    {"error_code", q == mverse::SaveTracker::Queue::Conflict ? "VERSION_CONFLICT" : "NOT_LOADED"}}));
                return;
            }
            PumpMverseSave(note_id);
            return;
        }
        bool saved = StorageManager::SaveNoteMarkdown(g_base_dir + "/notes", tab_id, md);
        if (saved) RecordLocalNoteWrite(tab_id);
        // Báo kết quả để UI hiện lỗi khi không ghi được (trước đây thất bại im lặng).
        g_webview.PostWebMessage(IPCBridge::Serialize("save_result",
            {{"tab_id", tab_id}, {"ok", saved}, {"error_code", saved ? "" : "WRITE_FAILED"}}));
        if (!saved) return;

        // Cập nhật lại reminder scheduler và chỉ mục tìm kiếm tức thì theo nội dung vừa lưu
        ReminderManager::Instance().SyncNoteReminders(tab_id, md);
        std::string cur_title = tab_id;
        for (const auto& tab : g_config.tabs) {
            if (tab.first == tab_id) { cur_title = tab.second; break; }
        }
        SearchIndex::Instance().IndexNote(tab_id, cur_title, md);
    } else if (msg.action == "search_notes") {
        std::string q = msg.payload.value("query", "");
        auto hits = SearchIndex::Instance().Search(q, 20);
        nlohmann::json arr = nlohmann::json::array();
        for (const auto& h : hits) {
            arr.push_back({
                {"tab_id", h.tab_id},
                {"title", h.title},
                {"snippet", h.snippet},
                {"match_type", h.match_type}
            });
        }
        g_webview.PostWebMessage(IPCBridge::Serialize("search_notes_result", {{"query", q}, {"results", arr}}));
    } else if (msg.action == Actions::SWITCH_TAB || msg.action == "switch_tab") {
        std::string new_tab_id = msg.payload.value("tab_id", "");
        if (!new_tab_id.empty()) {
            MergeDiskTabsIntoConfig();
            g_config.active_tab_id = new_tab_id;
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            RecordLocalConfigWrite();
            g_has_note_mtime = GetFileMtime(g_base_dir + "/notes/" + new_tab_id + ".md", g_active_note_mtime);
            SendInitState();
        }
    } else if (msg.action == Actions::CREATE_TAB || msg.action == "create_tab") {
        std::string id = msg.payload.value("id", "");
        std::string title = msg.payload.value("title", "Ghi chú mới");
        if (!id.empty() && !IsMverseTab(id)) {  // tab M-VERSE chỉ do native tạo (mverse_open/mverse_create)
            MergeDiskTabsIntoConfig();
            g_config.tabs.push_back({id, title});
            g_config.active_tab_id = id;
            StorageManager::SaveNoteMarkdown(g_base_dir + "/notes", id, "");
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            RecordLocalConfigWrite();
            RecordLocalNoteWrite(id);
            SearchIndex::Instance().IndexNote(id, title, "");
        }
    } else if (msg.action == Actions::RENAME_TAB || msg.action == "rename_tab") {
        std::string id = msg.payload.value("tab_id", "");
        std::string title = msg.payload.value("title", "");
        if (IsMverseTab(id) && !title.empty()) {
            // Đổi tên note M-VERSE = PATCH title; tên tab chỉ đổi khi đã xếp hàng lưu được.
            std::string note_id = mverse::NoteIdFromTab(id);
            auto q = g_mv_saves.SetTitle(note_id, title);
            if (q != mverse::SaveTracker::Queue::Ok) {
                g_webview.PostWebMessage(IPCBridge::Serialize("save_result", {{"tab_id", id}, {"ok", false},
                    {"error_code", q == mverse::SaveTracker::Queue::Conflict ? "VERSION_CONFLICT" : "NOT_LOADED"}}));
                return;
            }
            for (auto& tab : g_config.tabs) {
                if (tab.first == id) tab.second = title;
            }
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            RecordLocalConfigWrite();
            PumpMverseSave(note_id);
        } else if (!id.empty() && !title.empty()) {
            MergeDiskTabsIntoConfig();
            for (auto& tab : g_config.tabs) {
                if (tab.first == id) {
                    tab.second = title;
                    break;
                }
            }
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            RecordLocalConfigWrite();
            SearchIndex::Instance().UpdateTitle(id, title);
        }
    } else if (msg.action == Actions::DELETE_TAB || msg.action == "delete_tab") {
        std::string id = msg.payload.value("tab_id", "");
        if (!id.empty()) {
            if (IsMverseTab(id)) {
                // Chỉ đóng tab; note vẫn còn trên M-VERSE (xóa thuộc B5). Lần lưu đang bay vẫn chạy nốt.
            } else {
                StorageManager::MoveNoteToTrash(g_base_dir + "/notes", id);
                ReminderManager::Instance().RemoveNoteReminders(id);
                SearchIndex::Instance().RemoveNote(id);
            }
            MergeDiskTabsIntoConfig();
            auto it = std::remove_if(g_config.tabs.begin(), g_config.tabs.end(),
                                     [&](const std::pair<std::string, std::string>& t) { return t.first == id; });
            g_config.tabs.erase(it, g_config.tabs.end());
            StorageManager::EnsureValidTabs(g_config);
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            RecordLocalConfigWrite();
        }
    } else if (msg.action == "restore_tab") {
        std::string id = msg.payload.value("tab_id", "");
        std::string title = msg.payload.value("title", "Ghi chú khôi phục");
        if (!id.empty() && !IsMverseTab(id) && StorageManager::IsValidTabId(id)) {
            StorageManager::RestoreNoteFromTrash(g_base_dir + "/notes", id);
            MergeDiskTabsIntoConfig();
            bool exists = false;
            for (const auto& t : g_config.tabs) {
                if (t.first == id) { exists = true; break; }
            }
            if (!exists) {
                g_config.tabs.push_back({id, title});
            }
            g_config.active_tab_id = id;
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            RecordLocalConfigWrite();
            std::string restored_md = StorageManager::LoadNoteMarkdown(g_base_dir + "/notes", id);
            SearchIndex::Instance().IndexNote(id, title, restored_md);
            g_has_note_mtime = GetFileMtime(g_base_dir + "/notes/" + id + ".md", g_active_note_mtime);
            SendInitState();
        }
    } else if (msg.action == "get_system_health") {
        PROCESS_MEMORY_COUNTERS pmc{};
        double ram_mb = 0.0;
        if (K32GetProcessMemoryInfo(GetCurrentProcess(), &pmc, sizeof(pmc))) {
            ram_mb = std::round((pmc.WorkingSetSize / (1024.0 * 1024.0)) * 10.0) / 10.0;
        }
        auto count_files = [](const std::string& dir) -> int {
            std::error_code ec;
            if (!fs::exists(dir, ec)) return 0;
            int cnt = 0;
            for (const auto& _ : fs::directory_iterator(dir, ec)) { (void)_; ++cnt; }
            return cnt;
        };
        g_webview.PostWebMessage(IPCBridge::Serialize("system_health_result", {
            {"ram_mb", ram_mb},
            {"tabs_count", static_cast<int>(g_config.tabs.size())},
            {"indexed_count", static_cast<int>(SearchIndex::Instance().GetIndexedCount())},
            {"backup_count", count_files(g_base_dir + "/notes/.backup")},
            {"trash_count", count_files(g_base_dir + "/notes/.trash")}
        }));
    } else if (msg.action == "import_shared_note") {
        std::string mode = msg.payload.value("mode", "current");
        std::string md = msg.payload.value("markdown", "");
        std::string title = msg.payload.value("title", "Ghi chú chia sẻ");
        if (title.empty()) title = "Ghi chú chia sẻ";

        // Đang ở tab M-VERSE thì luôn nhập vào tab local mới, không ghi notes/mv_*.md.
        if (mode == "new_tab" || IsMverseTab(g_config.active_tab_id)) {
            static uint32_t s_import_seq = 0;
            auto now_ms = std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::system_clock::now().time_since_epoch()).count();
            std::string new_id = "tab_" + std::to_string(now_ms) + "_" + std::to_string(++s_import_seq);
            g_config.tabs.push_back({new_id, title});
            g_config.active_tab_id = new_id;
            StorageManager::SaveNoteMarkdown(g_base_dir + "/notes", new_id, md);
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            SendInitState();
        } else {
            StorageManager::SaveNoteMarkdown(g_base_dir + "/notes", g_config.active_tab_id, md);
            for (auto& tab : g_config.tabs) {
                if (tab.first == g_config.active_tab_id && (tab.second == "Ghi chú mới" || tab.second.empty())) {
                    tab.second = title;
                    StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
                    break;
                }
            }
            SendInitState();
        }
    } else if (msg.action == "shorten_url") {
        std::string long_url = msg.payload.value("url", "");
        std::thread([long_url]() {
            std::string short_url = ShortenUrlWithTinyUrl(long_url);
            nlohmann::json reply;
            reply["short_url"] = short_url;
            reply["long_url"] = long_url;
            PostWebMessageSafe(IPCBridge::Serialize("shorten_url_result", reply));
        }).detach();
    } else if (msg.action == "resolve_url") {
        std::string short_url = msg.payload.value("url", "");
        std::string req_id = msg.payload.value("req_id", "");
        std::thread([short_url, req_id]() {
            std::string resolved_url = ResolveRedirectUrl(short_url);
            nlohmann::json reply;
            reply["short_url"] = short_url;
            reply["resolved_url"] = resolved_url;
            reply["req_id"] = req_id;
            PostWebMessageSafe(IPCBridge::Serialize("resolve_url_result", reply));
        }).detach();
    } else if (msg.action == "mverse_get_status") {
        std::thread([]() {
            MverseConn conn;
            if (!LoadMverseConn(conn)) {
                PostMverseStatus(false, false, "", "");
                return;
            }
            auto r = mverse::Ping(conn.base, conn.token);
            PostMverseStatus(true, r.ok, conn.url, r.error_code);
        }).detach();
    } else if (msg.action == "mverse_connect") {
        auto str = [&](const char* key) {
            return msg.payload.is_object() && msg.payload.contains(key) && msg.payload[key].is_string()
                       ? msg.payload[key].get<std::string>() : std::string();
        };
        std::string url = str("url");
        std::string token = str("token");
        while (!url.empty() && url.back() == '/') url.pop_back();
        MverseConn existing;
        bool configured = LoadMverseConn(existing);
        mverse::BaseUrl base;
        if (!mverse::ParseBaseUrl(url, base)) {
            PostMverseStatus(configured, false, url, "INVALID_URL");
        } else if (!mverse::IsValidToken(token)) {
            PostMverseStatus(configured, false, url, "INVALID_TOKEN");
        } else {
            // Chỉ lưu sau khi máy chủ xác nhận token đọc được Note API.
            std::thread([base, url, token, configured]() {
                auto r = mverse::Ping(base, token);
                if (!r.ok) {
                    PostMverseStatus(configured, false, url, r.error_code);
                    return;
                }
                std::string secret = nlohmann::json{{"url", url}, {"token", token}}.dump();
                bool saved = secret_store::Save(secret_store::DefaultPath(), secret);
                SecureZeroMemory(secret.data(), secret.size());
                PostMverseStatus(saved, saved, url, saved ? "" : "SAVE_FAILED");
            }).detach();
        }
    } else if (msg.action == "mverse_list") {
        std::thread([]() {
            MverseConn conn;
            nlohmann::json reply = {{"ok", false}, {"error_code", "NOT_CONFIGURED"}, {"items", nlohmann::json::array()}};
            if (LoadMverseConn(conn)) {
                auto r = mverse::Request(conn.base, conn.token, "GET", "/api/notes?limit=100");
                reply["ok"] = r.ok;
                reply["error_code"] = r.error_code;
                for (const auto& n : mverse::ParseNoteList(r.data)) {
                    reply["items"].push_back({{"id", n.id}, {"title", n.title}, {"updated_at", n.updated_at}});
                }
            }
            PostWebMessageSafe(IPCBridge::Serialize("mverse_list_result", reply));
        }).detach();
    } else if (msg.action == "mverse_open") {
        std::string note_id = msg.payload.value("note_id", "");
        std::string title = msg.payload.value("title", "");
        if (mverse::IsNoteId(note_id)) OpenMverseTab(note_id, title);
    } else if (msg.action == "mverse_create") {
        std::thread([]() {
            MverseConn conn;
            if (!LoadMverseConn(conn)) {
                PostWebMessageSafe(IPCBridge::Serialize("mverse_error", {{"op", "create"}, {"error_code", "NOT_CONFIGURED"}}));
                return;
            }
            nlohmann::json body = {{"title", "Ghi chú M-VERSE"}, {"content", ""}};
            auto r = mverse::Request(conn.base, conn.token, "POST", "/api/notes", body.dump());
            mverse::Note note;
            if (!r.ok || !mverse::ParseNote(r.data, note)) {
                PostWebMessageSafe(IPCBridge::Serialize("mverse_error",
                    {{"op", "create"}, {"error_code", r.ok ? "BAD_RESPONSE" : r.error_code}}));
                return;
            }
            RunOnUi([note]() { OpenMverseTab(note.id, note.title); });
        }).detach();
    } else if (msg.action == "mverse_import_list") {
        // B4.2–B4.3: chỉ tab local; đọc file note ở thread nền, chỉ đọc (không ghi notes/, assets/, config.json).
        std::vector<std::pair<std::string, std::string>> tabs;
        for (const auto& tab : g_config.tabs) {
            if (tab.first.rfind("tab_", 0) == 0) tabs.push_back(tab);
        }
        std::thread([tabs, notes_dir = g_base_dir + "/notes"]() {
            nlohmann::json items = nlohmann::json::array();
            for (const auto& tab : tabs) {
                std::string md = StorageManager::LoadNoteMarkdown(notes_dir, tab.first);
                auto check = mverse::CheckImportable(tab.first, md);
                items.push_back({{"tab_id", tab.first}, {"title", tab.second},
                                 {"status", check ? mverse::ImportStatusName(check->status) : "ready"},
                                 {"error_code", check ? check->error_code : ""},
                                 {"images", static_cast<int>(mverse::FindAssetRefs(md).size())}});
            }
            PostWebMessageSafe(IPCBridge::Serialize("mverse_import_list_result", {{"items", items}}));
        }).detach();
    } else if (msg.action == "mverse_import") {
        // Tuần tự từng note trên một thread nền; không hàng đợi ra đĩa (DEC-04). Chỉ nhận tab local đang có.
        std::vector<std::pair<std::string, std::string>> picked;
        if (msg.payload.contains("tab_ids") && msg.payload["tab_ids"].is_array()) {
            for (const auto& v : msg.payload["tab_ids"]) {
                if (!v.is_string()) continue;
                std::string id = v.get<std::string>();
                for (const auto& tab : g_config.tabs) {
                    bool seen = std::any_of(picked.begin(), picked.end(), [&](const auto& p) { return p.first == id; });
                    if (tab.first == id && id.rfind("tab_", 0) == 0 && !seen) picked.push_back(tab);
                }
            }
        }
        if (picked.empty() || g_importing.exchange(true)) {
            PostWebMessageSafe(IPCBridge::Serialize("mverse_import_done",
                {{"ok", false}, {"error_code", picked.empty() ? "NOTHING_SELECTED" : "BUSY"}}));
        } else {
            std::thread([picked, notes_dir = g_base_dir + "/notes", assets_dir = g_base_dir + "/assets"]() {
                MverseConn conn;
                bool configured = LoadMverseConn(conn);
                // Tên ảnh đã qua FindAssetRefs (img_<số>_<số>.<đuôi>) nên không thể thoát khỏi assets/.
                auto read_asset = [&assets_dir](const std::string& name) {
                    mverse::AssetFile f;
                    std::error_code ec;
                    fs::path p = fs::u8path(assets_dir) / name;
                    auto st = fs::symlink_status(p, ec);
                    if (ec || st.type() == fs::file_type::not_found) return f;  // ảnh thiếu
                    if (st.type() != fs::file_type::regular) { f.error_code = "ASSET_READ_FAILED"; return f; }
                    auto size = fs::file_size(p, ec);
                    if (ec) { f.error_code = "ASSET_READ_FAILED"; return f; }
                    if (size > mverse::kMaxAssetBytes) { f.error_code = "ASSET_TOO_LARGE"; return f; }
                    std::ifstream in(p, std::ios::binary);
                    f.bytes.assign(std::istreambuf_iterator<char>(in), std::istreambuf_iterator<char>());
                    if (!in.good() && !in.eof()) { f.error_code = "ASSET_READ_FAILED"; return f; }
                    f.found = true;
                    return f;
                };
                auto upload = [&conn](const std::string& mime, const std::string& bytes) {
                    return mverse::Request(conn.base, conn.token, "POST", "/api/assets", bytes, mime);
                };
                auto create = [&conn](const std::string& body) {
                    return mverse::Request(conn.base, conn.token, "POST", "/api/notes", body);
                };
                for (const auto& tab : picked) {
                    if (!configured) break;
                    auto outcome = mverse::ImportNote(tab.first, tab.second,
                        StorageManager::LoadNoteMarkdown(notes_dir, tab.first), read_asset, upload, create);
                    PostWebMessageSafe(IPCBridge::Serialize("mverse_import_result", {
                        {"tab_id", tab.first}, {"status", mverse::ImportStatusName(outcome.status)},
                        {"note_id", outcome.note_id}, {"error_code", outcome.error_code},
                        {"missing_images", outcome.missing_images}}));
                }
                g_importing = false;
                PostWebMessageSafe(IPCBridge::Serialize("mverse_import_done",
                    {{"ok", configured}, {"error_code", configured ? "" : "NOT_CONFIGURED"}}));
            }).detach();
        }
    } else if (msg.action == "mverse_disconnect") {
        bool removed = secret_store::Remove(secret_store::DefaultPath());
        PostMverseStatus(!removed, false, "", removed ? "" : "REMOVE_FAILED");
    } else if (msg.action == Actions::SAVE_IMAGE || msg.action == "save_image") {
        std::string b64 = msg.payload.value("data", "");
        std::string ext = msg.payload.value("ext", "png");
        std::string img_id = msg.payload.value("img_id", "");
        if (!b64.empty() && IsMverseTab(msg.payload.value("tab_id", ""))) {
            // Note M-VERSE: tải ảnh lên /api/assets bằng token (thread nền); không ghi gì vào assets/ local.
            std::thread([b64, img_id]() {
                size_t semi = b64.find(';');
                std::string mime = b64.rfind("data:", 0) == 0 && semi != std::string::npos ? b64.substr(5, semi - 5) : "image/jpeg";
                auto bytes = IPCBridge::DecodeBase64(b64);
                std::string path;
                MverseConn conn;
                if (!bytes.empty() && bytes.size() <= mverse::kMaxAssetBytes && LoadMverseConn(conn)) {
                    auto r = mverse::Request(conn.base, conn.token, "POST", "/api/assets", std::string(bytes.begin(), bytes.end()), mime);
                    if (r.ok && r.data.is_object() && r.data.contains("asset") && r.data["asset"].is_object() &&
                        r.data["asset"].value("id", "") != "" && mverse::IsNoteId(r.data["asset"].value("id", ""))) {
                        path = "/api/assets/" + r.data["asset"].value("id", "");
                    }
                }
                PostWebMessageSafe(IPCBridge::Serialize("image_saved", {{"path", path}, {"img_id", img_id}}));
            }).detach();
        } else if (!b64.empty()) {
            auto bytes = IPCBridge::DecodeBase64(b64);
            std::string saved_path = StorageManager::SaveAssetImage(g_base_dir + "/assets", bytes, ext);
            // Lưu thất bại (ext lạ, lỗi ghi): path rỗng để UI gỡ ảnh tạm và báo lỗi.
            std::string rel_str = saved_path.empty() ? "" : fs::relative(saved_path, g_base_dir).generic_string();

            nlohmann::json reply;
            reply["path"] = rel_str;
            reply["img_id"] = img_id;
            g_webview.PostWebMessage(IPCBridge::Serialize("image_saved", reply));
        }
    } else if (msg.action == Actions::TOGGLE_PIN || msg.action == "toggle_pin") {
        bool pin = msg.payload.value("always_on_top", false);
        g_config.always_on_top = pin;
        WindowController::SetAlwaysOnTop(g_hwnd, pin);
        StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);

        nlohmann::json reply;
        reply["always_on_top"] = pin;
        g_webview.PostWebMessage(IPCBridge::Serialize("update_pin", reply));
    } else if (msg.action == Actions::COPY_TO_CLIPBOARD || msg.action == "copy_to_clipboard") {
        std::string text = msg.payload.value("text", "");
        if (!text.empty() && OpenClipboard(g_hwnd)) {
            EmptyClipboard();
            int len = MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, nullptr, 0);
            HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, len * sizeof(wchar_t));
            if (hMem) {
                wchar_t* pMem = (wchar_t*)GlobalLock(hMem);
                if (pMem) {
                    MultiByteToWideChar(CP_UTF8, 0, text.c_str(), -1, pMem, len);
                    GlobalUnlock(hMem);
                    SetClipboardData(CF_UNICODETEXT, hMem);
                }
            }
            CloseClipboard();
        }
    } else if (msg.action == Actions::OPEN_URL || msg.action == "open_url") {
        std::string url = msg.payload.value("url", "");
        if (!url.empty()) {
            int len = MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, nullptr, 0);
            std::wstring wurl(len - 1, 0);
            MultiByteToWideChar(CP_UTF8, 0, url.c_str(), -1, &wurl[0], len);
            ShellExecuteW(nullptr, L"open", wurl.c_str(), nullptr, nullptr, SW_SHOWNORMAL);
        }
    } else if (msg.action == Actions::SCHEDULE_REMINDER || msg.action == "schedule_reminder") {
        std::string note_id = msg.payload.value("note_id", g_config.active_tab_id);
        std::string item_id = msg.payload.value("item_id", "");
        std::string text = msg.payload.value("text", "");
        int64_t timestamp = msg.payload.value("target_timestamp", 0LL);
        std::string display_time = msg.payload.value("display_time", "");

        // Note M-VERSE không có reminder native (B3 D9; reminder thuộc C3).
        if (!item_id.empty() && timestamp > 0 && !IsMverseTab(note_id)) {
            ReminderManager::Instance().AddOrUpdateReminder(note_id, item_id, text, timestamp, display_time);
        }
    } else if (msg.action == Actions::CANCEL_REMINDER || msg.action == "cancel_reminder") {
        std::string note_id = msg.payload.value("note_id", g_config.active_tab_id);
        std::string item_id = msg.payload.value("item_id", "");
        if (!item_id.empty()) {
            ReminderManager::Instance().CancelReminder(note_id, item_id);
        }
    } else if (msg.action == Actions::PUBLISH_WEB_SHARE || msg.action == "publish_web_share") {
        std::string note_id = msg.payload.value("note_id", g_config.active_tab_id);
        std::string title = msg.payload.value("title", "");
        std::string md = msg.payload.value("markdown_content", "");
        std::string client_public_url = msg.payload.value("public_url", "");
        
        std::vector<std::string> image_paths;
        if (msg.payload.contains("referenced_images") && msg.payload["referenced_images"].is_array()) {
            for (const auto& item : msg.payload["referenced_images"]) {
                if (item.is_string()) {
                    image_paths.push_back(item.get<std::string>());
                } else if (item.is_object() && item.contains("local_path")) {
                    image_paths.push_back(item["local_path"].get<std::string>());
                }
            }
        }

        ShareResult res = ShareService::Instance().PublishNote(note_id, title, md, image_paths, g_base_dir);
        if (!client_public_url.empty()) {
            res.public_url = client_public_url;
            res.success = true;
        }
        
        // Tự động sao chép public URL vào clipboard
        if (res.success && !res.public_url.empty() && OpenClipboard(g_hwnd)) {
            EmptyClipboard();
            int len = MultiByteToWideChar(CP_UTF8, 0, res.public_url.c_str(), -1, nullptr, 0);
            HGLOBAL hMem = GlobalAlloc(GMEM_MOVEABLE, len * sizeof(wchar_t));
            if (hMem) {
                wchar_t* pMem = (wchar_t*)GlobalLock(hMem);
                if (pMem) {
                    MultiByteToWideChar(CP_UTF8, 0, res.public_url.c_str(), -1, pMem, len);
                    GlobalUnlock(hMem);
                    SetClipboardData(CF_UNICODETEXT, hMem);
                }
            }
            CloseClipboard();
        }

        nlohmann::json reply;
        reply["success"] = res.success;
        reply["share_id"] = res.share_id;
        reply["public_url"] = res.public_url;
        reply["error_message"] = res.error_message;
        g_webview.PostWebMessage(IPCBridge::Serialize(Actions::WEB_SHARE_COMPLETED, reply));
    }
}

LRESULT CALLBACK WndProc(HWND hwnd, UINT msg, WPARAM wParam, LPARAM lParam) {
    switch (msg) {
        case WM_POST_WEBVIEW_MESSAGE: {
            std::string* pStr = reinterpret_cast<std::string*>(lParam);
            if (pStr) {
                g_webview.PostWebMessage(*pStr);
                delete pStr;
            }
            return 0;
        }
        case WM_RUN_ON_UI: {
            auto* fn = reinterpret_cast<std::function<void()>*>(lParam);
            if (fn) {
                (*fn)();
                delete fn;
            }
            return 0;
        }
        case WM_GETMINMAXINFO: {
            LPMINMAXINFO mmi = (LPMINMAXINFO)lParam;
            mmi->ptMinTrackSize.x = 280; // Giới hạn chiều rộng tối thiểu 280px
            mmi->ptMinTrackSize.y = 200; // Giới hạn chiều cao tối thiểu 200px
            return 0;
        }
        case WM_SIZE: {
            int w = LOWORD(lParam);
            int h = HIWORD(lParam);
            g_webview.Resize(w, h);
            return 0;
        }
        case WM_SETFOCUS: {
            g_webview.SetFocus();
            return 0;
        }
        case WM_TIMER: {
            if (wParam == TIMER_REMINDER_ID) {
                // Kiểm tra các nhắc hẹn đã đến hạn
                auto due = ReminderManager::Instance().CheckDueReminders();
                for (const auto& item : due) {
                    std::wstring wtitle = L"Nhắc việc Note Local";
                    int len = MultiByteToWideChar(CP_UTF8, 0, item.text.c_str(), -1, nullptr, 0);
                    std::wstring wmsg(len > 1 ? len - 1 : 0, 0);
                    if (len > 1) {
                        MultiByteToWideChar(CP_UTF8, 0, item.text.c_str(), -1, &wmsg[0], len);
                    }

                    // 1. Kích hoạt Windows Action Center Toast Notification
                    NotificationService::Instance().ShowNotification(wtitle, wmsg, item.note_id, item.item_id);

                    // 2. Phát âm thanh chuông báo Windows
                    MessageBeep(MB_ICONASTERISK);

                    // 3. Flash taskbar nếu cửa sổ đang ẩn hoặc unfocused
                    FLASHWINFO fi = { sizeof(FLASHWINFO), hwnd, FLASHW_ALL | FLASHW_TIMERNOFG, 4, 0 };
                    FlashWindowEx(&fi);

                    // 4. Bắn thông điệp sang WebView2 để cập nhật giao diện & hiện Toast
                    nlohmann::json reply;
                    reply["note_id"] = item.note_id;
                    reply["item_id"] = item.item_id;
                    reply["text"] = item.text;
                    reply["display_time"] = item.display_time;
                    g_webview.PostWebMessage(IPCBridge::Serialize(Actions::REMINDER_TRIGGERED, reply));
                }
            } else if (wParam == TIMER_SYNC_ID) {
                // Đồng bộ tab & nội dung giữa nhiều cửa sổ NoteLocal (trên các Virtual Desktop khác nhau)
                fs::file_time_type disk_cfg_mt{};
                if (GetFileMtime(g_base_dir + "/config.json", disk_cfg_mt) &&
                    (!g_has_config_mtime || disk_cfg_mt != g_config_mtime)) {
                    g_config_mtime = disk_cfg_mt;
                    g_has_config_mtime = true;
                    AppConfig disk_cfg;
                    if (StorageManager::LoadConfig(g_base_dir + "/config.json", disk_cfg)) {
                        std::string my_tab = g_config.active_tab_id;
                        g_config.tabs = disk_cfg.tabs;
                        bool still_exists = false;
                        for (const auto& t : g_config.tabs) {
                            if (t.first == my_tab) { still_exists = true; break; }
                        }
                        if (!still_exists) {
                            g_config.active_tab_id = disk_cfg.active_tab_id;
                            g_has_note_mtime = false;
                        }
                        SearchIndex::Instance().LoadAllFromDirectory(g_base_dir + "/notes", g_config.tabs);
                        g_webview.PostWebMessage(IPCBridge::Serialize("sync_tabs", {
                            {"tabs", TabsJson()},
                            {"active_tab_id", g_config.active_tab_id}
                        }));
                    }
                }

                if (!g_config.active_tab_id.empty() && !IsMverseTab(g_config.active_tab_id)) {
                    std::string note_path = g_base_dir + "/notes/" + g_config.active_tab_id + ".md";
                    fs::file_time_type disk_note_mt{};
                    if (GetFileMtime(note_path, disk_note_mt) &&
                        (!g_has_note_mtime || disk_note_mt != g_active_note_mtime)) {
                        g_active_note_mtime = disk_note_mt;
                        g_has_note_mtime = true;
                        std::string md = StorageManager::LoadNoteMarkdown(g_base_dir + "/notes", g_config.active_tab_id);
                        std::string cur_title = g_config.active_tab_id;
                        for (const auto& t : g_config.tabs) {
                            if (t.first == g_config.active_tab_id) { cur_title = t.second; break; }
                        }
                        SearchIndex::Instance().IndexNote(g_config.active_tab_id, cur_title, md);
                        g_webview.PostWebMessage(IPCBridge::Serialize("sync_note_content", {
                            {"tab_id", g_config.active_tab_id},
                            {"content_html", MarkdownEngine::ParseToHtml(md)}
                        }));
                    }
                }
            }
            return 0;
        }
        case WM_TRAY_NOTIFICATION: {
            if (lParam == NIN_BALLOONUSERCLICK || lParam == WM_LBUTTONUP) {
                // Người dùng nhấp vào thông báo hoặc icon khay hệ thống -> khôi phục cửa sổ
                ShowWindow(hwnd, SW_RESTORE);
                SetForegroundWindow(hwnd);

                if (lParam == NIN_BALLOONUSERCLICK) {
                    std::string target_note = NotificationService::Instance().GetLastNoteId();
                    std::string target_item = NotificationService::Instance().GetLastItemId();
                    if (!target_note.empty() && target_note != g_config.active_tab_id) {
                        g_config.active_tab_id = target_note;
                        StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
                        SendInitState();
                    }

                    nlohmann::json payload;
                    payload["note_id"] = target_note;
                    payload["item_id"] = target_item;
                    g_webview.PostWebMessage(IPCBridge::Serialize(Actions::NOTIFICATION_CLICKED, payload));
                    NotificationService::Instance().ClearLastItem();
                }
            }
            return 0;
        }
        case WM_CLOSE: {
            // D11. shortcut: không thấy được 300 ms debounce còn nằm trong JS (gõ rồi đóng ngay), cần thì hỏi JS trước khi đóng.
            if (g_mv_saves.HasUnsaved() &&
                MessageBoxW(hwnd, L"Có note M-VERSE chưa lưu lên máy chủ (đang lưu, lỗi kết nối hoặc bị sửa ở nơi khác).\n\nThoát và bỏ các thay đổi đó?",
                            L"NoteLocal", MB_YESNO | MB_ICONWARNING | MB_DEFBUTTON2) != IDYES) {
                return 0;
            }
            RECT r;
            if (GetWindowRect(hwnd, &r)) {
                g_config.window_x = r.left;
                g_config.window_y = r.top;
                g_config.window_w = r.right - r.left;
                g_config.window_h = r.bottom - r.top;
            }
            StorageManager::SaveConfig(g_base_dir + "/config.json", g_config);
            DestroyWindow(hwnd);
            return 0;
        }
        case WM_HOTKEY: {
            if (wParam == HOTKEY_QUICK_SHOW_ID) {
                if (IsIconic(hwnd)) {
                    ShowWindow(hwnd, SW_RESTORE);
                } else {
                    ShowWindow(hwnd, SW_SHOW);
                }
                SetForegroundWindow(hwnd);
                g_webview.SetFocus();
            }
            return 0;
        }
        case WM_DESTROY: {
            UnregisterHotKey(hwnd, HOTKEY_QUICK_SHOW_ID);
            KillTimer(hwnd, TIMER_REMINDER_ID);
            KillTimer(hwnd, TIMER_SYNC_ID);
            NotificationService::Instance().RemoveTrayIcon();
            PostQuitMessage(0);
            return 0;
        }
    }
    return DefWindowProcW(hwnd, msg, wParam, lParam);
}

int WINAPI WinMain(HINSTANCE hInstance, HINSTANCE hPrevInstance, LPSTR lpCmdLine, int nCmdShow) {
    CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);

    // Đăng ký AppUserModelID để Windows 10/11 Action Center hỗ trợ Toast thông báo đầy đủ
    SetCurrentProcessExplicitAppUserModelID(L"MichaelTran.NoteLocal.App.1");

    wchar_t exe_path[MAX_PATH];
    GetModuleFileNameW(nullptr, exe_path, MAX_PATH);
    fs::path app_dir = fs::path(exe_path).parent_path();
    while (!fs::exists(app_dir / "src") && app_dir.has_parent_path() && app_dir != app_dir.parent_path()) {
        app_dir = app_dir.parent_path();
    }
    wchar_t override_buf[MAX_PATH * 4]{};
    DWORD override_len = GetEnvironmentVariableW(L"NOTELOCAL_DATA_DIR", override_buf, MAX_PATH * 4);
    if (override_len > 0 && override_len < MAX_PATH * 4) {
        app_dir = fs::path(override_buf);
        fs::create_directories(app_dir);
    }
    g_base_dir = app_dir.generic_string();

    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    if (argv) {
        if (argc >= 2 && argv[1] && argv[1][0] != L'-') {
            g_startup_file = argv[1];
        }
        LocalFree(argv);
    }

    StorageManager::LoadConfig(g_base_dir + "/config.json", g_config);
    RecordLocalConfigWrite();
    g_has_note_mtime = GetFileMtime(g_base_dir + "/notes/" + g_config.active_tab_id + ".md", g_active_note_mtime);
    SearchIndex::Instance().LoadAllFromDirectory(g_base_dir + "/notes", g_config.tabs);

    const wchar_t CLASS_NAME[] = L"NoteLocalWindowClass";
    HICON hIcon = LoadIconW(hInstance, MAKEINTRESOURCEW(101));
    HICON hIconSm = (HICON)LoadImageW(hInstance, MAKEINTRESOURCEW(101), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR);

    WNDCLASSW wc = {};
    wc.lpfnWndProc = WndProc;
    wc.hInstance = hInstance;
    wc.lpszClassName = CLASS_NAME;
    wc.hCursor = LoadCursor(nullptr, IDC_ARROW);
    wc.hbrBackground = (HBRUSH)(COLOR_WINDOW + 1);
    wc.hIcon = hIcon;
    RegisterClassW(&wc);

    g_hwnd = CreateWindowExW(
        0, CLASS_NAME, L"Note Local - Windows 11",
        WS_OVERLAPPEDWINDOW,
        g_config.window_x, g_config.window_y,
        g_config.window_w, g_config.window_h,
        nullptr, nullptr, hInstance, nullptr
    );

    if (!g_hwnd) return 1;

    if (hIcon) SendMessageW(g_hwnd, WM_SETICON, ICON_BIG, (LPARAM)hIcon);
    if (hIconSm) SendMessageW(g_hwnd, WM_SETICON, ICON_SMALL, (LPARAM)hIconSm);

    WindowController::ApplyWindows11Styling(g_hwnd);
    if (g_config.always_on_top) {
        WindowController::SetAlwaysOnTop(g_hwnd, true);
    }

    // Khởi tạo NotificationService và Timer định thời 3s (kiểm tra nhắc hẹn chính xác)
    NotificationService::Instance().Init(g_hwnd, WM_TRAY_NOTIFICATION, hIconSm);
    SetTimer(g_hwnd, TIMER_REMINDER_ID, 3000, nullptr);
    SetTimer(g_hwnd, TIMER_SYNC_ID, 1200, nullptr);
    RegisterHotKey(g_hwnd, HOTKEY_QUICK_SHOW_ID, MOD_CONTROL | MOD_SHIFT | MOD_NOREPEAT, VK_SPACE);

    ShowWindow(g_hwnd, nCmdShow);
    UpdateWindow(g_hwnd);

    fs::path base_path = fs::absolute(app_dir);
    std::wstring base_dir_w = base_path.wstring();
    std::wstring initial_url = L"https://notelocal.app/src/ui/assets/index.html";

    // B4.5: ảnh /api/assets/<uuid> trong note M-VERSE do native tải kèm token; WebView chỉ nhận bytes ảnh.
    const std::string asset_filter = mverse::kAssetViewPrefix + "*";
    g_webview.SetAssetHandler(std::wstring(asset_filter.begin(), asset_filter.end()), [](const std::string& uri, WebViewHost::Respond respond) {
        std::string id = mverse::AssetIdFromUrl(uri);
        if (id.empty()) { respond(404, "", ""); return; }
        std::thread([id, respond]() {
            int status = 404;
            std::string type, body;
            MverseConn conn;
            if (LoadMverseConn(conn)) {
                auto r = mverse::Fetch(conn.base, conn.token, "GET", "/api/assets/" + id, "", "", mverse::kMaxAssetBytes);
                type = mverse::ServableImageType(r.content_type);
                if (r.status == 200 && !type.empty()) { status = 200; body = std::move(r.body); }
            }
            RunOnUi([respond, status, type, body]() { respond(status, status == 200 ? type : "", status == 200 ? body : ""); });
        }).detach();
    });

    if (!g_webview.Initialize(g_hwnd, base_dir_w, initial_url, HandleWebMessage)) {
        MessageBoxW(g_hwnd, L"Không thể khởi tạo WebView2 Runtime!", L"Lỗi", MB_OK | MB_ICONERROR);
        return 1;
    }

    MSG msg = {};
    while (GetMessageW(&msg, nullptr, 0, 0)) {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }

    CoUninitialize();
    return 0;
}
