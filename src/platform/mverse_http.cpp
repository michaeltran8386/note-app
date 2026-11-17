#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <winhttp.h>
#include <vector>
#include "platform/mverse_http.h"

namespace mverse {

static std::wstring Widen(const std::string& s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

namespace {
struct Handle {
    HINTERNET h{nullptr};
    explicit Handle(HINTERNET v) : h(v) {}
    ~Handle() { if (h) WinHttpCloseHandle(h); }
    Handle(const Handle&) = delete;
    Handle& operator=(const Handle&) = delete;
};
}  // namespace

ApiResult Request(const BaseUrl& base, const std::string& token, const std::string& method,
                  const std::string& path_and_query, const std::string& json_body, const std::string& content_type) {
    RawResponse r = Fetch(base, token, method, path_and_query, json_body, content_type, 4 * 1024 * 1024);
    return ParseResponse(r.status, r.body);
}

RawResponse Fetch(const BaseUrl& base, const std::string& token, const std::string& method,
                  const std::string& path_and_query, const std::string& json_body, const std::string& content_type,
                  size_t max_bytes) {
    const RawResponse kFail{};
    bool loopback = base.host == "127.0.0.1" || base.host == "localhost" || base.host == "::1";
    // Loopback không đi qua proxy hệ thống.
    Handle session(WinHttpOpen(L"NoteLocal/1.0", loopback ? WINHTTP_ACCESS_TYPE_NO_PROXY : WINHTTP_ACCESS_TYPE_DEFAULT_PROXY,
                               WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
    if (!session.h) return kFail;
    // Body lớn (ảnh tới 10 MiB qua Tailscale) cần thời gian gửi dài hơn.
    const int send_ms = json_body.size() > 64 * 1024 ? 60000 : 5000;
    WinHttpSetTimeouts(session.h, 5000, 5000, send_ms, send_ms > 5000 ? 60000 : 10000);

    std::string host = base.host.find(':') != std::string::npos ? "[" + base.host + "]" : base.host;  // IPv6 literal
    Handle connect(WinHttpConnect(session.h, Widen(host).c_str(), static_cast<INTERNET_PORT>(base.port), 0));
    if (!connect.h) return kFail;

    std::wstring path = Widen(base.base_path + path_and_query);
    Handle request(WinHttpOpenRequest(connect.h, Widen(method).c_str(), path.c_str(), nullptr, WINHTTP_NO_REFERER,
                                      WINHTTP_DEFAULT_ACCEPT_TYPES, base.secure ? WINHTTP_FLAG_SECURE : 0));
    if (!request.h) return kFail;

    DWORD redirect = WINHTTP_OPTION_REDIRECT_POLICY_NEVER;
    WinHttpSetOption(request.h, WINHTTP_OPTION_REDIRECT_POLICY, &redirect, sizeof(redirect));

    std::wstring headers = L"Accept: application/json\r\nAuthorization: Bearer " + Widen(token) + L"\r\n";
    if (!json_body.empty()) headers += L"Content-Type: " + Widen(content_type) + L"\r\n";

    BOOL sent = WinHttpSendRequest(request.h, headers.c_str(), static_cast<DWORD>(headers.size()),
                                   json_body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<char*>(json_body.data()),
                                   static_cast<DWORD>(json_body.size()), static_cast<DWORD>(json_body.size()), 0);
    SecureZeroMemory(headers.data(), headers.size() * sizeof(wchar_t));
    if (!sent || !WinHttpReceiveResponse(request.h, nullptr)) return kFail;

    DWORD status = 0, size = sizeof(status);
    WinHttpQueryHeaders(request.h, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_HEADER_NAME_BY_INDEX,
                        &status, &size, WINHTTP_NO_HEADER_INDEX);

    std::string body;
    for (;;) {
        DWORD available = 0;
        if (!WinHttpQueryDataAvailable(request.h, &available)) return kFail;
        if (available == 0) break;
        if (body.size() + available > max_bytes) return kFail;
        std::vector<char> chunk(available);
        DWORD read = 0;
        if (!WinHttpReadData(request.h, chunk.data(), available, &read)) return kFail;
        body.append(chunk.data(), read);
    }
    RawResponse out;
    out.status = static_cast<int>(status);
    out.body = std::move(body);
    DWORD ct_size = 0;
    WinHttpQueryHeaders(request.h, WINHTTP_QUERY_CONTENT_TYPE, WINHTTP_HEADER_NAME_BY_INDEX, nullptr, &ct_size,
                        WINHTTP_NO_HEADER_INDEX);
    if (ct_size > 0 && ct_size < 512) {
        std::wstring ct(ct_size / sizeof(wchar_t), L'\0');
        if (WinHttpQueryHeaders(request.h, WINHTTP_QUERY_CONTENT_TYPE, WINHTTP_HEADER_NAME_BY_INDEX, ct.data(), &ct_size,
                                WINHTTP_NO_HEADER_INDEX)) {
            for (size_t i = 0; i < ct_size / sizeof(wchar_t); ++i) out.content_type += static_cast<char>(ct[i] < 128 ? ct[i] : '?');
        }
    }
    return out;
}

}  // namespace mverse
