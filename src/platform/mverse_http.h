#pragma once
// Gọi Note API M-VERSE bằng WinHTTP (chạy trên thread nền; hàm chặn tới khi xong hoặc timeout).
#include <string>
#include "core/mverse_api.h"

namespace mverse {

// path_and_query bắt đầu bằng "/api/...". Không theo redirect (tránh gửi token tới host khác).
// Trả về ParseResponse(status, body); lỗi mạng/timeout/phản hồi quá 4 MiB → NETWORK_ERROR.
ApiResult Request(const BaseUrl& base, const std::string& token, const std::string& method,
                  const std::string& path_and_query, const std::string& json_body = "");

// GET /api/notes?limit=1: kiểm tra URL, token và quyền đọc note.
inline ApiResult Ping(const BaseUrl& base, const std::string& token) {
    return Request(base, token, "GET", "/api/notes?limit=1");
}

}  // namespace mverse
