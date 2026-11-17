#pragma once
// Phần thuần (không mạng) của kết nối M-VERSE: kiểm tra URL/token, hiểu envelope trả về.
// Transport WinHTTP nằm ở platform/mverse_http.*; token lưu DPAPI ở platform/secret_store.*.
#include <cstdint>
#include <functional>
#include <map>
#include <optional>
#include <string>
#include <vector>
#include "json/json.hpp"

namespace mverse {

struct BaseUrl {
    bool secure{false};
    std::string host;      // không có [] với IPv6
    int port{0};
    std::string base_path; // "" hoặc "/prefix" không có "/" cuối
};

// http chỉ cho loopback (127.0.0.1, localhost, ::1); địa chỉ khác bắt buộc https để token không đi rõ qua mạng.
bool ParseBaseUrl(const std::string& url, BaseUrl& out);
bool IsValidToken(const std::string& token);  // ^mvt_[A-Za-z0-9_-]{43}$

struct ApiResult {
    bool ok{false};
    std::string error_code;  // "" khi ok; NETWORK_ERROR / UNAUTHENTICATED / VERSION_CONFLICT / NOT_FOUND / ...
    nlohmann::json data;
    nlohmann::json details;  // danh sách details của envelope lỗi (null nếu không có)
};

// status = 0 nghĩa là lỗi mạng (không có phản hồi HTTP).
ApiResult ParseResponse(int status, const std::string& body);

// ===== Note M-VERSE trong NoteLocal (B3.3): tab "mv_<uuid>" =====
// id note đi vào đường dẫn URL nên chỉ nhận UUID dạng backend sinh (8-4-4-4-12, hex thường).
bool IsNoteId(const std::string& id);
inline std::string TabIdForNote(const std::string& note_id) { return "mv_" + note_id; }
// "" nếu tab không phải tab M-VERSE hợp lệ.
std::string NoteIdFromTab(const std::string& tab_id);

struct NoteSummary {
    std::string id, title, updated_at;
};
// Bỏ qua phần tử sai dạng thay vì để cả danh sách hỏng.
std::vector<NoteSummary> ParseNoteList(const nlohmann::json& data);

struct Note {
    std::string id, title, content;
    int64_t version{0};
};
bool ParseNote(const nlohmann::json& data, Note& out);

// ===== Lưu note M-VERSE (B3.4) — chỉ dùng trên một thread (UI thread) =====
// Mỗi note tối đa một PATCH đang gửi; sửa trong lúc chờ thì gộp, gửi bản mới nhất sau (B3 D5).
// 409 → dừng lưu note đó tới khi tải lại (D7). Lỗi khác → giữ phần chưa lưu để gửi lại.
struct PatchRequest {
    std::string note_id;
    int64_t version{0};
    std::optional<std::string> content, title;
    nlohmann::json Body() const;
};

class SaveTracker {
public:
    enum class Queue { Ok, NotLoaded, Conflict };
    enum class Result { Saved, SavedMorePending, Conflict, Failed };

    // Đã tải note từ máy chủ. Trả false (không đổi gì) khi đang có PATCH bay: nội dung GET có thể cũ hơn.
    // Ngược lại xóa phần chưa lưu/xung đột cũ (người dùng đã chọn tải lại).
    bool Loaded(const std::string& id, int64_t version);
    Queue SetContent(const std::string& id, const std::string& content);
    Queue SetTitle(const std::string& id, const std::string& title);
    // Lấy request kế tiếp nếu note không có PATCH đang bay và còn phần chưa gửi.
    std::optional<PatchRequest> TakeNext(const std::string& id);
    Result Finish(const PatchRequest& req, bool ok, const std::string& error_code, int64_t new_version);
    bool InFlight(const std::string& id) const;
    // Có thay đổi chưa được máy chủ xác nhận (đang gửi, chờ gửi, lỗi, xung đột).
    bool HasUnsaved() const;

private:
    struct State {
        int64_t version{0};
        bool in_flight{false};
        bool conflict{false};
        std::optional<std::string> content, title;
    };
    std::map<std::string, State> notes_;
    Queue Set(const std::string& id, std::optional<std::string> State::*field, const std::string& value);
};

// ===== Nhập note local lên M-VERSE (B4.2–B4.3) — thuần, không đọc file, không mạng =====
bool IsValidUtf8(const std::string& s);
// Tiêu đề hợp lệ cho backend: bỏ khoảng trắng đầu/cuối, tối đa 200 ký tự; rỗng/lỗi mã hóa → "Ghi chú NoteLocal".
std::string ImportTitle(const std::string& tab_title);

enum class ImportStatus { Imported, Already, Failed };
struct ImportOutcome {
    ImportStatus status{ImportStatus::Failed};
    std::string note_id;     // Imported/Already (rỗng nếu máy chủ trả id lạ)
    std::string error_code;  // Failed: INVALID_TAB / INVALID_UTF8 / TOO_LARGE / ASSET_* / lỗi API
    int missing_images{0};   // ảnh được tham chiếu nhưng không có file: giữ nguyên đường dẫn cũ
};
const char* ImportStatusName(ImportStatus s);
// nullopt: gửi được. Ngược lại: kết quả cuối, không gửi gì lên máy chủ.
std::optional<ImportOutcome> CheckImportable(const std::string& tab_id, const std::string& content);
// content gửi nguyên byte; source chống nhập trùng ở backend (B4.1).
nlohmann::json ImportBody(const std::string& tab_id, const std::string& title, const std::string& content);
ImportOutcome ParseImportResult(const ApiResult& r);

// Ảnh NoteLocal trong note (B4 E6): chỉ "assets/img_<số>_<số>.<jpg|jpeg|png|gif|webp>" nằm trong "(…)" (Markdown)
// hoặc trong thuộc tính "…"/'…' (khối cột/bảng HTML), kể cả dạng "https://notelocal.app/assets/…". Tên không trùng, theo thứ tự.
std::vector<std::string> FindAssetRefs(const std::string& content);
std::string AssetMime(const std::string& name);  // "" nếu đuôi không hỗ trợ
// Đổi đúng các tham chiếu FindAssetRefs có id trong `ids` thành "/api/assets/<id>"; mọi byte khác giữ nguyên.
std::string RewriteAssetRefs(const std::string& content, const std::map<std::string, std::string>& ids);

constexpr size_t kMaxAssetBytes = 10 * 1024 * 1024;

// B4.5: tab mv_ hiện ảnh qua host riêng (host ảo notelocal.app không phát WebResourceRequested);
// native chặn host này, tải GET /api/assets/<uuid> bằng token. ".invalid" không bao giờ ra Internet.
inline const std::string kAssetViewPrefix = "https://mverse-asset.invalid/api/assets/";
// "<kAssetViewPrefix><uuid thường>" → uuid; "" nếu URL khác mẫu.
std::string AssetIdFromUrl(const std::string& url);
// HTML hiển thị: src="/api/assets/ → src="<kAssetViewPrefix> (không đụng data-asset-src).
std::string AssetSrcForView(const std::string& html);
// Markdown từ WebView trước khi PATCH: đổi ngược để nội dung lưu vẫn là /api/assets/<uuid>.
std::string AssetSrcForSave(const std::string& md);
// Chỉ trả ảnh về WebView khi máy chủ báo đúng một trong 4 loại ảnh (bỏ "; charset=…").
std::string ServableImageType(const std::string& content_type);
struct AssetFile {
    bool found{false};       // false + error_code rỗng: không có file (ảnh thiếu)
    std::string bytes;
    std::string error_code;  // đọc lỗi → không tạo note
};
// Một note: tải mọi ảnh trước, đổi tham chiếu, rồi mới tạo note (E7). Ảnh lỗi → không tạo note.
ImportOutcome ImportNote(const std::string& tab_id, const std::string& tab_title, const std::string& content,
                         const std::function<AssetFile(const std::string& name)>& read_asset,
                         const std::function<ApiResult(const std::string& mime, const std::string& bytes)>& upload,
                         const std::function<ApiResult(const std::string& body)>& create_note);

}  // namespace mverse
