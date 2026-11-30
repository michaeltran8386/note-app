#include "webview_host.h"
#include <iostream>

class EnvironmentCompletedHandler : public ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler {
public:
    using CallbackType = std::function<HRESULT(HRESULT, ICoreWebView2Environment*)>;
    EnvironmentCompletedHandler(CallbackType cb) : m_cb(cb), m_ref(1) {}

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler) {
            *ppv = static_cast<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count = InterlockedDecrement(&m_ref);
        if (count == 0) delete this;
        return count;
    }

    HRESULT STDMETHODCALLTYPE Invoke(HRESULT errorCode, ICoreWebView2Environment* createdEnvironment) override {
        return m_cb(errorCode, createdEnvironment);
    }

private:
    CallbackType m_cb;
    LONG m_ref;
};

class ControllerCompletedHandler : public ICoreWebView2CreateCoreWebView2ControllerCompletedHandler {
public:
    using CallbackType = std::function<HRESULT(HRESULT, ICoreWebView2Controller*)>;
    ControllerCompletedHandler(CallbackType cb) : m_cb(cb), m_ref(1) {}

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_ICoreWebView2CreateCoreWebView2ControllerCompletedHandler) {
            *ppv = static_cast<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count = InterlockedDecrement(&m_ref);
        if (count == 0) delete this;
        return count;
    }

    HRESULT STDMETHODCALLTYPE Invoke(HRESULT errorCode, ICoreWebView2Controller* createdController) override {
        return m_cb(errorCode, createdController);
    }

private:
    CallbackType m_cb;
    LONG m_ref;
};

class WebMessageReceivedHandler : public ICoreWebView2WebMessageReceivedEventHandler {
public:
    using CallbackType = std::function<HRESULT(ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs*)>;
    WebMessageReceivedHandler(CallbackType cb) : m_cb(cb), m_ref(1) {}

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_ICoreWebView2WebMessageReceivedEventHandler) {
            *ppv = static_cast<ICoreWebView2WebMessageReceivedEventHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count = InterlockedDecrement(&m_ref);
        if (count == 0) delete this;
        return count;
    }

    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2* sender, ICoreWebView2WebMessageReceivedEventArgs* args) override {
        return m_cb(sender, args);
    }

private:
    CallbackType m_cb;
    LONG m_ref;
};

class WebResourceRequestedHandler : public ICoreWebView2WebResourceRequestedEventHandler {
public:
    using CallbackType = std::function<HRESULT(ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs*)>;
    WebResourceRequestedHandler(CallbackType cb) : m_cb(cb), m_ref(1) {}

    HRESULT STDMETHODCALLTYPE QueryInterface(REFIID riid, void** ppv) override {
        if (!ppv) return E_POINTER;
        if (riid == IID_IUnknown || riid == IID_ICoreWebView2WebResourceRequestedEventHandler) {
            *ppv = static_cast<ICoreWebView2WebResourceRequestedEventHandler*>(this);
            AddRef();
            return S_OK;
        }
        *ppv = nullptr;
        return E_NOINTERFACE;
    }

    ULONG STDMETHODCALLTYPE AddRef() override { return InterlockedIncrement(&m_ref); }
    ULONG STDMETHODCALLTYPE Release() override {
        ULONG count = InterlockedDecrement(&m_ref);
        if (count == 0) delete this;
        return count;
    }

    HRESULT STDMETHODCALLTYPE Invoke(ICoreWebView2* sender, ICoreWebView2WebResourceRequestedEventArgs* args) override {
        return m_cb(sender, args);
    }

private:
    CallbackType m_cb;
    LONG m_ref;
};

static std::wstring WidenUtf8(const std::string& s) {
    if (s.empty()) return L"";
    int n = MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), nullptr, 0);
    std::wstring w(n, L'\0');
    MultiByteToWideChar(CP_UTF8, 0, s.data(), static_cast<int>(s.size()), w.data(), n);
    return w;
}

WebViewHost::WebViewHost() {}

WebViewHost::~WebViewHost() {
    if (m_controller) {
        m_controller->Close();
        m_controller->Release();
        m_controller = nullptr;
    }
    if (m_webview) {
        m_webview->Release();
        m_webview = nullptr;
    }
    if (m_env) {
        m_env->Release();
        m_env = nullptr;
    }
}

void WebViewHost::RegisterAssetHandler() {
    if (!m_asset_handler || !m_webview) return;
    m_webview->AddWebResourceRequestedFilter(m_asset_filter.c_str(), COREWEBVIEW2_WEB_RESOURCE_CONTEXT_IMAGE);
    auto handler = new WebResourceRequestedHandler(
        [this](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
            std::string uri;
            ICoreWebView2WebResourceRequest* request = nullptr;
            if (SUCCEEDED(args->get_Request(&request)) && request) {
                LPWSTR raw = nullptr;
                if (SUCCEEDED(request->get_Uri(&raw)) && raw) {
                    int len = WideCharToMultiByte(CP_UTF8, 0, raw, -1, nullptr, 0, nullptr, nullptr);
                    if (len > 1) {
                        uri.resize(len - 1);
                        WideCharToMultiByte(CP_UTF8, 0, raw, -1, uri.data(), len, nullptr, nullptr);
                    }
                    CoTaskMemFree(raw);
                }
                request->Release();
            }
            ICoreWebView2Deferral* deferral = nullptr;
            if (FAILED(args->GetDeferral(&deferral)) || !deferral) return S_OK;
            args->AddRef();
            m_asset_handler(uri, [this, args, deferral](int status, const std::string& content_type, const std::string& body) {
                // Không ghi ảnh ra đĩa/cache (B3 D2): no-store.
                std::wstring headers = L"Cache-Control: no-store\r\nX-Content-Type-Options: nosniff";
                if (status == 200) headers += L"\r\nContent-Type: " + WidenUtf8(content_type);
                IStream* stream = nullptr;
                HGLOBAL mem = GlobalAlloc(GMEM_MOVEABLE, body.size() ? body.size() : 1);
                if (mem) {
                    if (void* p = GlobalLock(mem)) {
                        if (!body.empty()) memcpy(p, body.data(), body.size());
                        GlobalUnlock(mem);
                    }
                    if (FAILED(CreateStreamOnHGlobal(mem, TRUE, &stream))) {
                        GlobalFree(mem);
                        stream = nullptr;
                    } else {
                        ULARGE_INTEGER size;
                        size.QuadPart = body.size();
                        stream->SetSize(size);
                    }
                }
                ICoreWebView2WebResourceResponse* response = nullptr;
                if (m_env && stream) {
                    m_env->CreateWebResourceResponse(stream, status, status == 200 ? L"OK" : L"Not Found", headers.c_str(), &response);
                }
                if (response) {
                    args->put_Response(response);
                    response->Release();
                }
                if (stream) stream->Release();
                deferral->Complete();
                deferral->Release();
                args->Release();
            });
            return S_OK;
        });
    EventRegistrationToken token;
    m_webview->add_WebResourceRequested(handler, &token);
    handler->Release();
}

bool WebViewHost::Initialize(HWND hwnd, const std::wstring& base_dir, const std::wstring& initial_url, std::function<void(const std::string&)> on_message) {
    m_hwnd = hwnd;
    m_on_message = on_message;

    auto envHandler = new EnvironmentCompletedHandler(
        [this, base_dir, initial_url](HRESULT result, ICoreWebView2Environment* env) -> HRESULT {
            if (FAILED(result) || !env) {
                std::cerr << "Failed to create CoreWebView2Environment: " << result << std::endl;
                return result;
            }
            m_env = env;
            m_env->AddRef();

            auto ctrlHandler = new ControllerCompletedHandler(
                [this, base_dir, initial_url](HRESULT result, ICoreWebView2Controller* controller) -> HRESULT {
                    if (FAILED(result) || !controller) {
                        std::cerr << "Failed to create CoreWebView2Controller: " << result << std::endl;
                        return result;
                    }

                    m_controller = controller;
                    m_controller->AddRef();
                    m_controller->get_CoreWebView2(&m_webview);

                    if (m_webview) {
                        // Ánh xạ virtual host notelocal.app tới thư mục gốc dự án
                        // Giúp load ảnh assets/ và UI an toàn, không bị chặn CORS hay file:// policy
                        ICoreWebView2_3* webview3 = nullptr;
                        HRESULT hr3 = m_webview->QueryInterface(IID_ICoreWebView2_3, (void**)&webview3);
                        if (SUCCEEDED(hr3) && webview3) {
                            webview3->SetVirtualHostNameToFolderMapping(
                                L"notelocal.app",
                                base_dir.c_str(),
                                COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_ALLOW
                            );
                            webview3->Release();
                        }

                        EventRegistrationToken token;
                        auto msgHandler = new WebMessageReceivedHandler(
                            [this](ICoreWebView2* sender, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
                                // Origin-Scoped IPC Trust (hoc tu Notion ipcTrust.ts):
                                // Chi cho phep khung noi bo https://notelocal.app/ gui thong diep IPC toi C++ Host.
                                LPWSTR sourceRaw = nullptr;
                                args->get_Source(&sourceRaw);
                                bool trustedOrigin = false;
                                if (sourceRaw) {
                                    std::wstring src(sourceRaw);
                                    for (auto& ch : src) ch = static_cast<wchar_t>(towlower(ch));
                                    if (src.rfind(L"https://notelocal.app/", 0) == 0) {
                                        trustedOrigin = true;
                                    }
                                    CoTaskMemFree(sourceRaw);
                                }
                                if (!trustedOrigin) {
                                    return S_OK;
                                }

                                LPWSTR messageRaw = nullptr;
                                args->TryGetWebMessageAsString(&messageRaw);
                                if (messageRaw) {
                                    int len = WideCharToMultiByte(CP_UTF8, 0, messageRaw, -1, nullptr, 0, nullptr, nullptr);
                                    std::string msg(len - 1, 0);
                                    WideCharToMultiByte(CP_UTF8, 0, messageRaw, -1, &msg[0], len, nullptr, nullptr);
                                    CoTaskMemFree(messageRaw);

                                    if (m_on_message) {
                                        m_on_message(msg);
                                    }
                                }
                                return S_OK;
                            }
                        );

                        m_webview->add_WebMessageReceived(msgHandler, &token);
                        msgHandler->Release();
                        RegisterAssetHandler();

                        RECT bounds;
                        GetClientRect(m_hwnd, &bounds);
                        m_controller->put_Bounds(bounds);

                        ICoreWebView2Settings* settings = nullptr;
                        m_webview->get_Settings(&settings);
                        if (settings) {
                            settings->put_IsScriptEnabled(TRUE);
                            settings->put_AreDefaultContextMenusEnabled(FALSE);
                            settings->put_IsStatusBarEnabled(FALSE);
                            settings->put_AreDevToolsEnabled(TRUE);
                            settings->put_IsZoomControlEnabled(FALSE);
                            settings->Release();
                        }

                        m_webview->Navigate(initial_url.c_str());
                    }

                    return S_OK;
                }
            );

            env->CreateCoreWebView2Controller(m_hwnd, ctrlHandler);
            ctrlHandler->Release();

            return S_OK;
        }
    );

    HRESULT hr = CreateCoreWebView2EnvironmentWithOptions(nullptr, nullptr, nullptr, envHandler);
    envHandler->Release();

    return SUCCEEDED(hr);
}

void WebViewHost::PostWebMessage(const std::string& json_message) {
    if (!m_webview) return;
    int len = MultiByteToWideChar(CP_UTF8, 0, json_message.c_str(), -1, nullptr, 0);
    std::wstring wmsg(len - 1, 0);
    MultiByteToWideChar(CP_UTF8, 0, json_message.c_str(), -1, &wmsg[0], len);
    m_webview->PostWebMessageAsJson(wmsg.c_str());
}

void WebViewHost::Resize(int width, int height) {
    if (m_controller) {
        RECT bounds = {0, 0, width, height};
        m_controller->put_Bounds(bounds);
    }
}

void WebViewHost::SetFocus() {
    if (m_controller) {
        m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
    }
}
