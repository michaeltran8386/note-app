#pragma once
// Phần thuần (không mạng) của kết nối M-VERSE: kiểm tra URL/token, hiểu envelope trả về.
// Transport WinHTTP nằm ở platform/mverse_http.*; token lưu DPAPI ở platform/secret_store.*.
#include <string>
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

}  // namespace mverse
