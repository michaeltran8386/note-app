#pragma once
// Phần thuần (không mạng) của kết nối M-VERSE: kiểm tra URL/token, hiểu envelope trả về.
// Transport WinHTTP nằm ở platform/mverse_http.*; token lưu DPAPI ở platform/secret_store.*.
#include <cstdint>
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

}  // namespace mverse
