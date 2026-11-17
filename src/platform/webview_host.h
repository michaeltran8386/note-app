#pragma once
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <objbase.h>
#include <string>
#include <functional>
#include "WebView2.h"

class WebViewHost {
public:
    WebViewHost();
    ~WebViewHost();

    bool Initialize(HWND hwnd, const std::wstring& base_dir, const std::wstring& initial_url, std::function<void(const std::string&)> on_message);
    void PostWebMessage(const std::string& json_message);
    void Resize(int width, int height);
    void SetFocus();

    // B4.5: request ảnh khớp filter (vd "https://host/api/assets/*") do native trả (token không vào WebView). Gọi trước Initialize.
    // Không dùng được cho host ảo notelocal.app (WebView2 không phát WebResourceRequested cho host đó).
    // handler nhận URI; respond(status, content_type, body) phải được gọi đúng một lần, trên UI thread.
    using Respond = std::function<void(int status, const std::string& content_type, const std::string& body)>;
    void SetAssetHandler(const std::wstring& filter, std::function<void(const std::string& uri, Respond respond)> handler) {
        m_asset_filter = filter;
        m_asset_handler = std::move(handler);
    }

private:
    void RegisterAssetHandler();
    ICoreWebView2Environment* m_env{nullptr};
    std::wstring m_asset_filter;
    std::function<void(const std::string&, Respond)> m_asset_handler;
    HWND m_hwnd{nullptr};
    ICoreWebView2Controller* m_controller{nullptr};
    ICoreWebView2* m_webview{nullptr};
    std::function<void(const std::string&)> m_on_message;
};
