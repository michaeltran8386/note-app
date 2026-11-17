#include "core/mverse_api.h"
#include <algorithm>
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
        if (j.contains("details")) r.details = j["details"];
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


bool IsValidUtf8(const std::string& s) {
    size_t i = 0;
    while (i < s.size()) {
        unsigned char c = static_cast<unsigned char>(s[i]);
        size_t len;
        uint32_t cp;
        if (c < 0x80) { ++i; continue; }
        if (c >= 0xC2 && c <= 0xDF) { len = 2; cp = c & 0x1F; }
        else if (c >= 0xE0 && c <= 0xEF) { len = 3; cp = c & 0x0F; }
        else if (c >= 0xF0 && c <= 0xF4) { len = 4; cp = c & 0x07; }
        else return false;
        if (i + len > s.size()) return false;
        for (size_t k = 1; k < len; ++k) {
            unsigned char cc = static_cast<unsigned char>(s[i + k]);
            if ((cc & 0xC0) != 0x80) return false;
            cp = (cp << 6) | (cc & 0x3F);
        }
        if ((len == 3 && cp < 0x800) || (len == 4 && (cp < 0x10000 || cp > 0x10FFFF)) || (cp >= 0xD800 && cp <= 0xDFFF)) {
            return false;
        }
        i += len;
    }
    return true;
}

std::string ImportTitle(const std::string& tab_title) {
    const std::string fallback = "Ghi chú NoteLocal";
    if (!IsValidUtf8(tab_title)) return fallback;
    size_t b = tab_title.find_first_not_of(" \t\r\n");
    if (b == std::string::npos) return fallback;
    size_t e = tab_title.find_last_not_of(" \t\r\n");
    std::string t = tab_title.substr(b, e - b + 1);
    size_t chars = 0, pos = 0;
    for (; pos < t.size(); ++pos) {
        if ((static_cast<unsigned char>(t[pos]) & 0xC0) != 0x80 && ++chars > 200) break;
    }
    return t.substr(0, pos);
}

const char* ImportStatusName(ImportStatus s) {
    switch (s) {
        case ImportStatus::Imported: return "imported";
        case ImportStatus::Already: return "already";
        default: return "failed";
    }
}

std::optional<ImportOutcome> CheckImportable(const std::string& tab_id, const std::string& content) {
    ImportOutcome o;
    bool tab_ok = tab_id.rfind("tab_", 0) == 0 && tab_id.size() > 4 && tab_id.size() <= 84;
    for (size_t i = 4; tab_ok && i < tab_id.size(); ++i) tab_ok = IsTokenChar(tab_id[i]);
    if (!tab_ok) o.error_code = "INVALID_TAB";
    else if (content.size() > 1024 * 1024) o.error_code = "TOO_LARGE";
    else if (!IsValidUtf8(content)) o.error_code = "INVALID_UTF8";
    else return std::nullopt;
    return o;
}

nlohmann::json ImportBody(const std::string& tab_id, const std::string& title, const std::string& content) {
    return {{"title", title}, {"content", content}, {"source", {{"kind", "notelocal_import"}, {"ref", tab_id}}}};
}

ImportOutcome ParseImportResult(const ApiResult& r) {
    ImportOutcome o;
    if (r.ok) {
        Note n;
        if (ParseNote(r.data, n)) {
            o.status = ImportStatus::Imported;
            o.note_id = n.id;
        } else {
            o.error_code = "BAD_RESPONSE";
        }
        return o;
    }
    if (r.error_code == "ALREADY_IMPORTED") {
        o.status = ImportStatus::Already;
        if (r.details.is_array() && !r.details.empty() && r.details[0].is_object()) {
            std::string id;
            if (Str(r.details[0], "note_id", id) && IsNoteId(id)) o.note_id = id;
        }
        return o;
    }
    o.error_code = r.error_code;
    return o;
}


std::string AssetMime(const std::string& name) {
    size_t dot = name.rfind('.');
    std::string ext = dot == std::string::npos ? "" : name.substr(dot + 1);
    if (ext == "jpg" || ext == "jpeg") return "image/jpeg";
    if (ext == "png" || ext == "gif" || ext == "webp") return "image/" + ext;
    return "";
}

namespace {
struct RefSpan {
    size_t start, end;  // [start, end) bị thay, không gồm dấu bao
    std::string name;
};

// Duyệt mọi "assets/img_…" có dấu bao hợp lệ ở hai đầu.
std::vector<RefSpan> ScanAssetRefs(const std::string& s) {
    static const std::string kHost = "https://notelocal.app/";
    std::vector<RefSpan> out;
    for (size_t p = s.find("assets/img_"); p != std::string::npos; p = s.find("assets/img_", p + 1)) {
        size_t start = p;
        if (start >= kHost.size() && s.compare(start - kHost.size(), kHost.size(), kHost) == 0) start -= kHost.size();
        if (start == 0) continue;
        char open = s[start - 1];
        char close = open == '(' ? ')' : open;
        if (open != '(' && open != '"' && open != '\'') continue;
        size_t i = p + 11;  // sau "assets/img_"
        auto digits = [&]() { size_t b = i; while (i < s.size() && s[i] >= '0' && s[i] <= '9') ++i; return i > b; };
        if (!digits() || i >= s.size() || s[i++] != '_' || !digits() || i >= s.size() || s[i++] != '.') continue;
        size_t ext_b = i;
        while (i < s.size() && s[i] >= 'a' && s[i] <= 'z') ++i;
        if (i >= s.size() || s[i] != close || i == ext_b) continue;
        std::string name = s.substr(p + 7, i - p - 7);
        if (AssetMime(name).empty()) continue;
        out.push_back({start, i, name});
    }
    return out;
}
}  // namespace

std::vector<std::string> FindAssetRefs(const std::string& content) {
    std::vector<std::string> names;
    for (const auto& r : ScanAssetRefs(content)) {
        if (std::find(names.begin(), names.end(), r.name) == names.end()) names.push_back(r.name);
    }
    return names;
}

std::string RewriteAssetRefs(const std::string& content, const std::map<std::string, std::string>& ids) {
    std::string out;
    size_t last = 0;
    for (const auto& r : ScanAssetRefs(content)) {
        auto it = ids.find(r.name);
        if (it == ids.end()) continue;
        out.append(content, last, r.start - last);
        out += "/api/assets/" + it->second;
        last = r.end;
    }
    out.append(content, last, std::string::npos);
    return out;
}

ImportOutcome ImportNote(const std::string& tab_id, const std::string& tab_title, const std::string& content,
                         const std::function<AssetFile(const std::string& name)>& read_asset,
                         const std::function<ApiResult(const std::string& mime, const std::string& bytes)>& upload,
                         const std::function<ApiResult(const std::string& body)>& create_note) {
    if (auto pre = CheckImportable(tab_id, content)) return *pre;
    ImportOutcome fail;
    std::map<std::string, std::string> ids;
    int missing = 0;
    for (const auto& name : FindAssetRefs(content)) {
        AssetFile f = read_asset(name);
        if (!f.error_code.empty()) { fail.error_code = f.error_code; return fail; }
        if (!f.found) { ++missing; continue; }
        if (f.bytes.size() > kMaxAssetBytes) { fail.error_code = "ASSET_TOO_LARGE"; return fail; }
        ApiResult r = upload(AssetMime(name), f.bytes);
        std::string id;
        bool ok = r.ok && r.data.is_object() && r.data.contains("asset") && r.data["asset"].is_object() &&
                  Str(r.data["asset"], "id", id) && IsNoteId(id);
        if (!ok) { fail.error_code = r.ok ? "BAD_RESPONSE" : r.error_code; return fail; }
        ids[name] = id;
    }
    std::string rewritten = RewriteAssetRefs(content, ids);
    if (rewritten.size() > 1024 * 1024) { fail.error_code = "TOO_LARGE"; return fail; }
    ImportOutcome o = ParseImportResult(create_note(ImportBody(tab_id, ImportTitle(tab_title), rewritten).dump()));
    o.missing_images = missing;
    return o;
}


std::string AssetIdFromUrl(const std::string& url) {
    const std::string& p = kAssetViewPrefix;
    if (url.size() != p.size() + 36 || url.compare(0, p.size(), p) != 0) return "";
    std::string id = url.substr(p.size());
    return IsNoteId(id) ? id : "";
}

static std::string ReplaceSrc(const std::string& s, const std::string& from, const std::string& to) {
    const std::string attr = "src=\"";
    std::string out;
    size_t pos = 0;
    for (size_t p = s.find(attr + from); p != std::string::npos; p = s.find(attr + from, p + 1)) {
        if (p > 0 && s[p - 1] == '-') continue;  // data-asset-src giữ nguyên
        out.append(s, pos, p - pos).append(attr).append(to);
        pos = p + attr.size() + from.size();
    }
    return out.append(s, pos, std::string::npos);
}

std::string AssetSrcForView(const std::string& html) { return ReplaceSrc(html, "/api/assets/", kAssetViewPrefix); }
std::string AssetSrcForSave(const std::string& md) { return ReplaceSrc(md, kAssetViewPrefix, "/api/assets/"); }

std::string ServableImageType(const std::string& content_type) {
    std::string t = content_type.substr(0, content_type.find(';'));
    while (!t.empty() && t.back() == ' ') t.pop_back();
    for (char& c : t) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return (t == "image/jpeg" || t == "image/png" || t == "image/gif" || t == "image/webp") ? t : "";
}

}  // namespace mverse
