#include "core/mverse_api.h"
#include <cctype>

namespace mverse {

static bool IsTokenChar(char c) {
    return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
}

bool IsValidToken(const std::string& token) {
    if (token.size() != 47 || token.rfind("mvt_", 0) != 0) return false;
    for (size_t i = 4; i < token.size(); ++i) {
        if (!IsTokenChar(token[i])) return false;
    }
    return true;
}

bool ParseBaseUrl(const std::string& url, BaseUrl& out) {
    BaseUrl r;
    std::string rest;
    if (url.rfind("https://", 0) == 0) {
        r.secure = true;
        rest = url.substr(8);
    } else if (url.rfind("http://", 0) == 0) {
        rest = url.substr(7);
    } else {
        return false;
    }
    if (url.size() > 300) return false;
    for (char c : url) {
        if (static_cast<unsigned char>(c) <= 0x20 || c == '?' || c == '#' || c == '@' || c == '\\') return false;
    }

    size_t slash = rest.find('/');
    std::string authority = rest.substr(0, slash);
    r.base_path = slash == std::string::npos ? "" : rest.substr(slash);
    while (!r.base_path.empty() && r.base_path.back() == '/') r.base_path.pop_back();

    std::string port_str;
    if (!authority.empty() && authority[0] == '[') {
        size_t close = authority.find(']');
        if (close == std::string::npos) return false;
        r.host = authority.substr(1, close - 1);
        std::string after = authority.substr(close + 1);
        if (!after.empty()) {
            if (after[0] != ':') return false;
            port_str = after.substr(1);
        }
    } else {
        size_t colon = authority.find(':');
        r.host = authority.substr(0, colon);
        if (colon != std::string::npos) port_str = authority.substr(colon + 1);
    }
    if (r.host.empty()) return false;
    for (char& c : r.host) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));

    if (port_str.empty()) {
        r.port = r.secure ? 443 : 80;
    } else {
        if (port_str.size() > 5) return false;
        for (char c : port_str) {
            if (c < '0' || c > '9') return false;
        }
        r.port = std::stoi(port_str);
        if (r.port < 1 || r.port > 65535) return false;
    }

    bool loopback = r.host == "127.0.0.1" || r.host == "localhost" || r.host == "::1";
    if (!r.secure && !loopback) return false;
    out = r;
    return true;
}

ApiResult ParseResponse(int status, const std::string& body) {
    ApiResult r;
    if (status == 0) {
        r.error_code = "NETWORK_ERROR";
        return r;
    }
    nlohmann::json j = nlohmann::json::parse(body, nullptr, false);
    bool envelope = j.is_object() && j.contains("code") && j["code"].is_string();
    if (status == 200 && envelope && j["code"] == "OK" && j.contains("data") && !j["data"].is_null()) {
        r.ok = true;
        r.data = j["data"];
        return r;
    }
    if (envelope && j["code"] != "OK") {
        r.error_code = j["code"].get<std::string>();
    } else if (status >= 500 || !envelope) {
        // Ví dụ 502 từ proxy khi backend tắt, hoặc trang HTML lạ: coi như không kết nối được máy chủ M-VERSE.
        r.error_code = status >= 500 ? "SERVER_UNAVAILABLE" : "BAD_RESPONSE";
    } else {
        r.error_code = "BAD_RESPONSE";
    }
    return r;
}

bool IsNoteId(const std::string& id) {
    if (id.size() != 36) return false;
    for (size_t i = 0; i < id.size(); ++i) {
        char c = id[i];
        if (i == 8 || i == 13 || i == 18 || i == 23) {
            if (c != '-') return false;
        } else if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) {
            return false;
        }
    }
    return true;
}

std::string NoteIdFromTab(const std::string& tab_id) {
    if (tab_id.rfind("mv_", 0) != 0) return "";
    std::string id = tab_id.substr(3);
    return IsNoteId(id) ? id : "";
}

static bool Str(const nlohmann::json& j, const char* key, std::string& out) {
    if (!j.contains(key) || !j[key].is_string()) return false;
    out = j[key].get<std::string>();
    return true;
}

std::vector<NoteSummary> ParseNoteList(const nlohmann::json& data) {
    std::vector<NoteSummary> out;
    if (!data.is_object() || !data.contains("items") || !data["items"].is_array()) return out;
    for (const auto& item : data["items"]) {
        NoteSummary s;
        if (!item.is_object() || !Str(item, "id", s.id) || !IsNoteId(s.id) || !Str(item, "title", s.title)) continue;
        Str(item, "updated_at", s.updated_at);
        out.push_back(std::move(s));
    }
    return out;
}

bool ParseNote(const nlohmann::json& data, Note& out) {
    Note n;
    if (!data.is_object() || !Str(data, "id", n.id) || !IsNoteId(n.id) || !Str(data, "title", n.title) ||
        !Str(data, "content", n.content) || !data.contains("version") || !data["version"].is_number_integer()) {
        return false;
    }
    n.version = data["version"].get<int64_t>();
    if (n.version < 1) return false;
    out = std::move(n);
    return true;
}

nlohmann::json PatchRequest::Body() const {
    nlohmann::json body = {{"version", version}};
    if (content) body["content"] = *content;
    if (title) body["title"] = *title;
    return body;
}

bool SaveTracker::Loaded(const std::string& id, int64_t version) {
    State& s = notes_[id];
    if (s.in_flight) return false;
    s = State{};
    s.version = version;
    return true;
}

SaveTracker::Queue SaveTracker::Set(const std::string& id, std::optional<std::string> State::*field,
                                    const std::string& value) {
    auto it = notes_.find(id);
    if (it == notes_.end() || it->second.version < 1) return Queue::NotLoaded;
    if (it->second.conflict) return Queue::Conflict;
    it->second.*field = value;
    return Queue::Ok;
}

SaveTracker::Queue SaveTracker::SetContent(const std::string& id, const std::string& content) {
    return Set(id, &State::content, content);
}

SaveTracker::Queue SaveTracker::SetTitle(const std::string& id, const std::string& title) {
    return Set(id, &State::title, title);
}

std::optional<PatchRequest> SaveTracker::TakeNext(const std::string& id) {
    auto it = notes_.find(id);
    if (it == notes_.end()) return std::nullopt;
    State& s = it->second;
    if (s.in_flight || s.conflict || s.version < 1 || (!s.content && !s.title)) return std::nullopt;
    PatchRequest req{id, s.version, std::move(s.content), std::move(s.title)};
    s.content.reset();
    s.title.reset();
    s.in_flight = true;
    return req;
}

SaveTracker::Result SaveTracker::Finish(const PatchRequest& req, bool ok, const std::string& error_code,
                                        int64_t new_version) {
    State& s = notes_[req.note_id];
    s.in_flight = false;
    if (ok) {
        s.version = new_version;
        return (s.content || s.title) ? Result::SavedMorePending : Result::Saved;
    }
    if (error_code == "VERSION_CONFLICT") {
        s.conflict = true;
        s.content.reset();
        s.title.reset();
        return Result::Conflict;
    }
    // Giữ phần chưa lưu; bản sửa mới hơn (nếu có) thắng bản vừa gửi lỗi.
    if (!s.content) s.content = req.content;
    if (!s.title) s.title = req.title;
    return Result::Failed;
}

bool SaveTracker::InFlight(const std::string& id) const {
    auto it = notes_.find(id);
    return it != notes_.end() && it->second.in_flight;
}

bool SaveTracker::HasUnsaved() const {
    for (const auto& [id, s] : notes_) {
        if (s.in_flight || s.conflict || s.content || s.title) return true;
    }
    return false;
}

}  // namespace mverse
