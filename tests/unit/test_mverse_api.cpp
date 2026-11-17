#include "test_framework.h"
#include "core/mverse_api.h"
#include <iostream>
#include <map>
#include <string>
#include <vector>

using namespace mverse;

void test_base_url() {
    BaseUrl u;
    ASSERT_TRUE(ParseBaseUrl("http://127.0.0.1:8080", u));
    ASSERT_FALSE(u.secure);
    ASSERT_STR_EQ(u.host.c_str(), "127.0.0.1");
    ASSERT_EQ(u.port, 8080);
    ASSERT_STR_EQ(u.base_path.c_str(), "");

    ASSERT_TRUE(ParseBaseUrl("https://May-Tinh.tail1234.ts.net/", u));
    ASSERT_TRUE(u.secure);
    ASSERT_STR_EQ(u.host.c_str(), "may-tinh.tail1234.ts.net");
    ASSERT_EQ(u.port, 443);

    ASSERT_TRUE(ParseBaseUrl("http://localhost:3030/mverse//", u));
    ASSERT_STR_EQ(u.base_path.c_str(), "/mverse");
    ASSERT_TRUE(ParseBaseUrl("http://[::1]:8080", u));
    ASSERT_STR_EQ(u.host.c_str(), "::1");

    // http ra ngoài máy (token đi rõ) và URL lạ đều bị từ chối.
    for (const char* bad : {"http://192.168.1.5:8080", "http://may.ts.net", "ftp://127.0.0.1", "127.0.0.1:8080",
                            "https://", "https://user@host", "https://host:0", "https://host:70000",
                            "https://host:80a", "https://host/a?b", "https://ho st", "http://127.0.0.1.evil.com"}) {
        ASSERT_FALSE(ParseBaseUrl(bad, u));
    }
}

void test_token_format() {
    std::string good = "mvt_" + std::string(43, 'A');
    ASSERT_TRUE(IsValidToken(good));
    ASSERT_TRUE(IsValidToken("mvt_abcDEF0123456789-_abcDEF0123456789-_abcdefg"));
    ASSERT_FALSE(IsValidToken(""));
    ASSERT_FALSE(IsValidToken("mvt_" + std::string(42, 'A')));
    ASSERT_FALSE(IsValidToken("mvx_" + std::string(43, 'A')));
    ASSERT_FALSE(IsValidToken("mvt_" + std::string(42, 'A') + "="));
    ASSERT_FALSE(IsValidToken(" mvt_" + std::string(42, 'A')));
}

void test_parse_response() {
    auto ok = ParseResponse(200, R"({"code":"OK","message":"Thành công","details":null,"data":{"items":[]}})");
    ASSERT_TRUE(ok.ok);
    ASSERT_TRUE(ok.data["items"].is_array());

    auto conflict = ParseResponse(409, R"({"code":"VERSION_CONFLICT","message":"x","details":null,"data":null})");
    ASSERT_FALSE(conflict.ok);
    ASSERT_STR_EQ(conflict.error_code.c_str(), "VERSION_CONFLICT");

    ASSERT_STR_EQ(ParseResponse(401, R"({"code":"UNAUTHENTICATED","data":null})").error_code.c_str(), "UNAUTHENTICATED");
    ASSERT_STR_EQ(ParseResponse(0, "").error_code.c_str(), "NETWORK_ERROR");
    ASSERT_STR_EQ(ParseResponse(502, "Bad Gateway").error_code.c_str(), "SERVER_UNAVAILABLE");
    ASSERT_STR_EQ(ParseResponse(200, "<html>").error_code.c_str(), "BAD_RESPONSE");
    ASSERT_STR_EQ(ParseResponse(200, R"({"code":"OK","data":null})").error_code.c_str(), "BAD_RESPONSE");
}

void test_note_ids() {
    const std::string id = "9b2a02a6-6a45-4331-bece-dcd8ab5aed11";
    ASSERT_TRUE(IsNoteId(id));
    ASSERT_FALSE(IsNoteId("9B2A02A6-6A45-4331-BECE-DCD8AB5AED11"));
    ASSERT_FALSE(IsNoteId("../settings"));
    ASSERT_FALSE(IsNoteId("9b2a02a6-6a45-4331-bece-dcd8ab5aed1"));
    ASSERT_FALSE(IsNoteId("9b2a02a6-6a45-4331-bece-dcd8ab5aed11?x"));
    ASSERT_FALSE(IsNoteId("9b2a02a6x6a45-4331-bece-dcd8ab5aed11"));
    ASSERT_STR_EQ(TabIdForNote(id).c_str(), ("mv_" + id).c_str());
    ASSERT_STR_EQ(NoteIdFromTab("mv_" + id).c_str(), id.c_str());
    ASSERT_STR_EQ(NoteIdFromTab("tab_" + id).c_str(), "");
    ASSERT_STR_EQ(NoteIdFromTab("mv_abc").c_str(), "");
}

void test_parse_notes() {
    auto list = ParseNoteList(nlohmann::json::parse(R"({"items":[
        {"id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":"Việc","updated_at":"2026-11-17T01:00:00Z"},
        {"id":"../x","title":"xấu"},
        {"id":"0b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":5},
        "rác"
    ],"has_more":false})"));
    ASSERT_EQ(static_cast<int>(list.size()), 1);
    ASSERT_STR_EQ(list[0].title.c_str(), "Việc");
    ASSERT_STR_EQ(list[0].updated_at.c_str(), "2026-11-17T01:00:00Z");
    ASSERT_EQ(static_cast<int>(ParseNoteList(nlohmann::json::array()).size()), 0);

    Note n;
    ASSERT_TRUE(ParseNote(nlohmann::json::parse(
        R"({"id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":"T","content":"a\n- [ ] b","version":3})"), n));
    ASSERT_STR_EQ(n.content.c_str(), "a\n- [ ] b");
    ASSERT_EQ(static_cast<int>(n.version), 3);
    ASSERT_FALSE(ParseNote(nlohmann::json::parse(
        R"({"id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":"T","version":3})"), n));  // thiếu content
    ASSERT_FALSE(ParseNote(nlohmann::json::parse(
        R"({"id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":"T","content":"","version":"3"})"), n));
    ASSERT_FALSE(ParseNote(nlohmann::json::parse(
        R"({"id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":"T","content":"","version":0})"), n));
}

void test_save_tracker() {
    const std::string id = "9b2a02a6-6a45-4331-bece-dcd8ab5aed11";
    SaveTracker t;
    ASSERT_TRUE(t.SetContent(id, "x") == SaveTracker::Queue::NotLoaded);  // chưa tải → không lưu (D8)
    ASSERT_FALSE(t.HasUnsaved());
    ASSERT_TRUE(t.Loaded(id, 3));
    ASSERT_FALSE(t.TakeNext(id).has_value());  // không có gì để gửi

    // Gộp: hai lần sửa trước khi gửi → một request, bản mới nhất.
    t.SetContent(id, "a");
    t.SetContent(id, "ab");
    auto r1 = t.TakeNext(id);
    ASSERT_TRUE(r1.has_value());
    ASSERT_STR_EQ(r1->Body().dump().c_str(), R"({"content":"ab","version":3})");
    ASSERT_TRUE(t.InFlight(id));
    ASSERT_TRUE(t.HasUnsaved());

    // Một request mỗi note: sửa trong lúc chờ thì xếp hàng.
    t.SetContent(id, "abc");
    t.SetTitle(id, "Tên");
    ASSERT_FALSE(t.TakeNext(id).has_value());
    ASSERT_FALSE(t.Loaded(id, 2));  // GET về muộn không ghi đè trạng thái khi đang gửi
    ASSERT_TRUE(t.Finish(*r1, true, "", 4) == SaveTracker::Result::SavedMorePending);
    auto r2 = t.TakeNext(id);
    ASSERT_STR_EQ(r2->Body().dump().c_str(), R"({"content":"abc","title":"Tên","version":4})");

    // Lỗi mạng: giữ lại để gửi lại; bản sửa mới hơn thắng.
    t.SetContent(id, "abcd");
    ASSERT_TRUE(t.Finish(*r2, false, "NETWORK_ERROR", 0) == SaveTracker::Result::Failed);
    ASSERT_TRUE(t.HasUnsaved());
    auto r3 = t.TakeNext(id);
    ASSERT_STR_EQ(r3->Body().dump().c_str(), R"({"content":"abcd","title":"Tên","version":4})");
    ASSERT_TRUE(t.Finish(*r3, true, "", 5) == SaveTracker::Result::Saved);
    ASSERT_FALSE(t.HasUnsaved());

    // 409: dừng lưu note đó tới khi tải lại.
    t.SetContent(id, "z");
    auto r4 = t.TakeNext(id);
    ASSERT_TRUE(t.Finish(*r4, false, "VERSION_CONFLICT", 0) == SaveTracker::Result::Conflict);
    ASSERT_TRUE(t.SetContent(id, "zz") == SaveTracker::Queue::Conflict);
    ASSERT_FALSE(t.TakeNext(id).has_value());
    ASSERT_TRUE(t.HasUnsaved());
    ASSERT_TRUE(t.Loaded(id, 7));  // người dùng chọn tải lại
    ASSERT_FALSE(t.HasUnsaved());
    ASSERT_TRUE(t.SetContent(id, "mới") == SaveTracker::Queue::Ok);
    ASSERT_EQ(static_cast<int>(t.TakeNext(id)->version), 7);
}

void test_import_checks() {
    ASSERT_TRUE(IsValidUtf8("Tiếng Việt 👨‍👩‍👧"));
    ASSERT_TRUE(IsValidUtf8(""));
    ASSERT_FALSE(IsValidUtf8("\xC3"));              // cụt
    ASSERT_FALSE(IsValidUtf8("\xC0\xAF"));          // overlong
    ASSERT_FALSE(IsValidUtf8("\xED\xA0\x80"));      // surrogate
    ASSERT_FALSE(IsValidUtf8("\xF4\x90\x80\x80"));  // > U+10FFFF
    ASSERT_FALSE(IsValidUtf8("\xFF"));

    ASSERT_STR_EQ(ImportTitle("  Việc nhà \t").c_str(), "Việc nhà");
    ASSERT_STR_EQ(ImportTitle("   ").c_str(), "Ghi chú NoteLocal");
    ASSERT_STR_EQ(ImportTitle("\xFF").c_str(), "Ghi chú NoteLocal");
    std::string long_title;
    for (int i = 0; i < 250; ++i) long_title += "ệ";
    std::string cut = ImportTitle(long_title);
    ASSERT_EQ(static_cast<int>(cut.size()), 200 * 3);  // 200 ký tự, không cắt giữa ký tự
    ASSERT_TRUE(IsValidUtf8(cut));

    ASSERT_FALSE(CheckImportable("tab_1731800000000", "chữ").has_value());
    ASSERT_FALSE(CheckImportable("tab_1", "").has_value());
    ASSERT_FALSE(CheckImportable("tab_1", "![image](assets/img_1_2.jpg)").has_value());  // B4.3: có ảnh vẫn nhập
    ASSERT_STR_EQ(CheckImportable("mv_9b2a02a6-6a45-4331-bece-dcd8ab5aed11", "x")->error_code.c_str(), "INVALID_TAB");
    ASSERT_STR_EQ(CheckImportable("tab_../x", "x")->error_code.c_str(), "INVALID_TAB");
    ASSERT_STR_EQ(CheckImportable("tab_1", "\xC3")->error_code.c_str(), "INVALID_UTF8");
    ASSERT_STR_EQ(CheckImportable("tab_1", std::string(1024 * 1024 + 1, 'a'))->error_code.c_str(), "TOO_LARGE");
    ASSERT_FALSE(CheckImportable("tab_1", std::string(1024 * 1024, 'a')).has_value());

    // Nội dung đi nguyên byte; nguồn là tab local.
    ASSERT_STR_EQ(ImportBody("tab_1", "T", "a\r\n- [ ] b").dump().c_str(),
                  R"({"content":"a\r\n- [ ] b","source":{"kind":"notelocal_import","ref":"tab_1"},"title":"T"})");
}

void test_import_results() {
    const std::string id = "9b2a02a6-6a45-4331-bece-dcd8ab5aed11";
    auto ok = ParseImportResult(ParseResponse(200,
        R"({"code":"OK","data":{"id":")" + id + R"(","title":"T","content":"","version":1}})"));
    ASSERT_TRUE(ok.status == ImportStatus::Imported);
    ASSERT_STR_EQ(ok.note_id.c_str(), id.c_str());

    auto dup = ParseImportResult(ParseResponse(409, R"({"code":"ALREADY_IMPORTED","message":"x","data":null,
        "details":[{"field":"source.ref","code":"ALREADY_IMPORTED","message":"x","note_id":")" + id + R"("}]})"));
    ASSERT_TRUE(dup.status == ImportStatus::Already);
    ASSERT_STR_EQ(dup.note_id.c_str(), id.c_str());

    auto bad_dup = ParseImportResult(ParseResponse(409, R"({"code":"ALREADY_IMPORTED","data":null,
        "details":[{"note_id":"../x"}]})"));
    ASSERT_TRUE(bad_dup.status == ImportStatus::Already);
    ASSERT_STR_EQ(bad_dup.note_id.c_str(), "");  // id lạ không được dùng để mở tab

    auto net = ParseImportResult(ParseResponse(0, ""));
    ASSERT_TRUE(net.status == ImportStatus::Failed);
    ASSERT_STR_EQ(net.error_code.c_str(), "NETWORK_ERROR");
    auto broken = ParseImportResult(ParseResponse(200, R"({"code":"OK","data":{"id":"x"}})"));
    ASSERT_STR_EQ(broken.error_code.c_str(), "BAD_RESPONSE");
    ASSERT_STR_EQ(ImportStatusName(ImportStatus::Already), "already");
}

static const char* kCols =
    "<div class=\"block-columns\"><div class=\"block-col\"><p class=\"image-wrapper\">"
    "<img src=\"https://notelocal.app/assets/img_1731800000000_1234.png\" data-asset-src=\"assets/img_1731800000000_1234.png\""
    " style=\"width: 50%;\" class=\"note-image\"></p></div></div>";

void test_asset_refs() {
    const std::string md = std::string("Ảnh\n![image|50%](assets/img_1731800000000_1234.png)\n") + kCols +
        "\n![image](assets/img_2_3.jpg)\n"
        "chữ assets/img_9_9.png không phải ảnh\n"            // không nằm trong ( ) hay " "
        "![x](assets/khac.png)\n"                             // tên không theo mẫu NoteLocal
        "![x](assets/img_4_5.svg)\n"                          // đuôi không hỗ trợ
        "![x](assets/../img_6_7.png)\n"
        "![x](https://example.com/assets/img_8_8.png)\n"      // ảnh web
        "![x](/api/assets/9b2a02a6-6a45-4331-bece-dcd8ab5aed11)\n";
    auto refs = FindAssetRefs(md);
    ASSERT_EQ(static_cast<int>(refs.size()), 2);
    ASSERT_STR_EQ(refs[0].c_str(), "img_1731800000000_1234.png");
    ASSERT_STR_EQ(refs[1].c_str(), "img_2_3.jpg");
    ASSERT_STR_EQ(AssetMime("img_1_2.jpg").c_str(), "image/jpeg");
    ASSERT_STR_EQ(AssetMime("img_1_2.jpeg").c_str(), "image/jpeg");
    ASSERT_STR_EQ(AssetMime("img_1_2.webp").c_str(), "image/webp");
    ASSERT_STR_EQ(AssetMime("img_1_2.svg").c_str(), "");

    const std::string a = "11111111-1111-4111-8111-111111111111";
    std::string out = RewriteAssetRefs(md, {{"img_1731800000000_1234.png", a}});
    std::string want = md;
    for (const char* from : {"(assets/img_1731800000000_1234.png)", "\"https://notelocal.app/assets/img_1731800000000_1234.png\"",
                             "\"assets/img_1731800000000_1234.png\""}) {
        std::string f = from;
        std::string t = std::string(1, f.front()) + "/api/assets/" + a + std::string(1, f.back());
        want.replace(want.find(f), f.size(), t);
    }
    ASSERT_STR_EQ(out.c_str(), want.c_str());  // ảnh không có id (thiếu file) và mọi thứ khác giữ nguyên byte
}

struct FakeServer {
    std::map<std::string, AssetFile> files;
    std::vector<std::string> uploads, bodies;
    ApiResult upload_reply, create_reply;
    int next_id = 1;

    ImportOutcome Run(const std::string& content) {
        return ImportNote("tab_1", "  Tên ", content,
            [&](const std::string& name) { return files.count(name) ? files[name] : AssetFile{}; },
            [&](const std::string& mime, const std::string& bytes) {
                uploads.push_back(mime + ":" + bytes);
                if (!upload_reply.error_code.empty()) return upload_reply;
                std::string id = "11111111-1111-4111-8111-11111111111" + std::to_string(next_id++);
                return ParseResponse(200, R"({"code":"OK","data":{"asset":{"id":")" + id + R"("},"created":true}})");
            },
            [&](const std::string& body) { bodies.push_back(body); return create_reply; });
    }
};

void test_import_note() {
    const std::string note_ok = R"({"code":"OK","data":{"id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11","title":"T","content":"","version":1}})";
    const std::string md = "![image|50%](assets/img_1_1.png)\n![image](assets/img_2_2.jpg)\n![image](assets/img_3_3.png)\n";

    FakeServer ok;
    ok.files["img_1_1.png"] = {true, "PNG1", ""};
    ok.files["img_2_2.jpg"] = {true, "JPG2", ""};  // img_3_3.png: thiếu file
    ok.create_reply = ParseResponse(200, note_ok);
    auto r = ok.Run(md);
    ASSERT_TRUE(r.status == ImportStatus::Imported);
    ASSERT_EQ(r.missing_images, 1);
    ASSERT_EQ(static_cast<int>(ok.uploads.size()), 2);
    ASSERT_STR_EQ(ok.uploads[0].c_str(), "image/png:PNG1");
    ASSERT_STR_EQ(ok.uploads[1].c_str(), "image/jpeg:JPG2");
    auto body = nlohmann::json::parse(ok.bodies.at(0));
    ASSERT_STR_EQ(body["content"].get<std::string>().c_str(),
        "![image|50%](/api/assets/11111111-1111-4111-8111-111111111111)\n"
        "![image](/api/assets/11111111-1111-4111-8111-111111111112)\n![image](assets/img_3_3.png)\n");
    ASSERT_STR_EQ(body["title"].get<std::string>().c_str(), "Tên");
    ASSERT_STR_EQ(body["source"]["ref"].get<std::string>().c_str(), "tab_1");

    // Ảnh dùng hai lần (cột: src + data-asset-src) chỉ tải một lần.
    FakeServer cols;
    cols.files["img_1731800000000_1234.png"] = {true, "P", ""};
    cols.create_reply = ParseResponse(200, note_ok);
    ASSERT_TRUE(cols.Run(kCols).status == ImportStatus::Imported);
    ASSERT_EQ(static_cast<int>(cols.uploads.size()), 1);
    ASSERT_TRUE(cols.bodies.at(0).find("notelocal.app") == std::string::npos);

    // Tải ảnh lỗi → không tạo note (E7).
    FakeServer up;
    up.files["img_1_1.png"] = {true, "x", ""};
    up.upload_reply = ParseResponse(422, R"({"code":"VALIDATION_ERROR","data":null})");
    auto f = up.Run(md);
    ASSERT_TRUE(f.status == ImportStatus::Failed);
    ASSERT_STR_EQ(f.error_code.c_str(), "VALIDATION_ERROR");
    ASSERT_TRUE(up.bodies.empty());

    FakeServer rd;
    rd.files["img_1_1.png"] = {false, "", "ASSET_READ_FAILED"};
    ASSERT_STR_EQ(rd.Run(md).error_code.c_str(), "ASSET_READ_FAILED");
    ASSERT_TRUE(rd.uploads.empty() && rd.bodies.empty());

    FakeServer big;
    big.files["img_1_1.png"] = {true, std::string(10 * 1024 * 1024 + 1, 'x'), ""};
    ASSERT_STR_EQ(big.Run(md).error_code.c_str(), "ASSET_TOO_LARGE");
    ASSERT_TRUE(big.uploads.empty() && big.bodies.empty());

    // Nhập lại: máy chủ báo đã nhập; ảnh trùng được backend dùng lại (SHA-256).
    FakeServer dup;
    dup.create_reply = ParseResponse(409, R"({"code":"ALREADY_IMPORTED","data":null,"details":[{"note_id":"9b2a02a6-6a45-4331-bece-dcd8ab5aed11"}]})");
    auto d = dup.Run("chữ");
    ASSERT_TRUE(d.status == ImportStatus::Already);
    ASSERT_STR_EQ(d.note_id.c_str(), "9b2a02a6-6a45-4331-bece-dcd8ab5aed11");

    FakeServer badtab;
    auto t = ImportNote("mv_x", "T", "x", [](const std::string&) { return AssetFile{}; },
        [](const std::string&, const std::string&) { return ApiResult{}; }, [](const std::string&) { return ApiResult{}; });
    ASSERT_STR_EQ(t.error_code.c_str(), "INVALID_TAB");
}

void test_asset_urls() {
    const std::string id = "9b2a02a6-6a45-4331-bece-dcd8ab5aed11";
    const std::string view = "https://mverse-asset.invalid/api/assets/";
    ASSERT_STR_EQ(AssetIdFromUrl(view + id).c_str(), id.c_str());
    for (const std::string& bad : std::vector<std::string>{view + id + "?x=1", view + id + "/",
                                  "http://mverse-asset.invalid/api/assets/" + id, "https://evil.app/api/assets/" + id,
                                  "https://notelocal.app/api/assets/" + id, "https://mverse-asset.invalid/api/notes/" + id,
                                  view + "../config.json", view + "9B2A02A6-6A45-4331-BECE-DCD8AB5AED11",
                                  "https://mverse-asset.invalid.evil/api/assets/" + id, std::string("")}) {
        ASSERT_STR_EQ(AssetIdFromUrl(bad).c_str(), "");
    }

    // Mở tab mv_: src ảnh /api/assets/ trỏ sang host ảnh (data-asset-src giữ nguyên); lưu: đổi ngược, nội dung như cũ.
    const std::string html = "<p class=\"image-wrapper\"><img src=\"/api/assets/" + id + "\" data-asset-src=\"/api/assets/" + id +
        "\" class=\"note-image\"></p><div class=\"block-columns\"><img src=\"/api/assets/" + id + "\" data-asset-src=\"/api/assets/" + id +
        "\"></div><p>src=&quot;/api/assets/x</p>";
    const std::string shown = AssetSrcForView(html);
    ASSERT_STR_EQ(shown.c_str(), ("<p class=\"image-wrapper\"><img src=\"" + view + id + "\" data-asset-src=\"/api/assets/" + id +
        "\" class=\"note-image\"></p><div class=\"block-columns\"><img src=\"" + view + id + "\" data-asset-src=\"/api/assets/" + id +
        "\"></div><p>src=&quot;/api/assets/x</p>").c_str());
    const std::string cols_md = "![image|50%](/api/assets/" + id + ")\n<div class=\"block-columns\"><img src=\"" + view + id +
        "\" data-asset-src=\"/api/assets/" + id + "\"></div>\n";
    ASSERT_STR_EQ(AssetSrcForSave(cols_md).c_str(), ("![image|50%](/api/assets/" + id + ")\n<div class=\"block-columns\"><img src=\"/api/assets/" +
        id + "\" data-asset-src=\"/api/assets/" + id + "\"></div>\n").c_str());
    ASSERT_STR_EQ(AssetSrcForSave("không có ảnh\r\n").c_str(), "không có ảnh\r\n");
    ASSERT_STR_EQ(ServableImageType("image/png").c_str(), "image/png");
    ASSERT_STR_EQ(ServableImageType("Image/JPEG; charset=binary").c_str(), "image/jpeg");
    ASSERT_STR_EQ(ServableImageType("text/html").c_str(), "");
    ASSERT_STR_EQ(ServableImageType("image/svg+xml").c_str(), "");
    ASSERT_STR_EQ(ServableImageType("application/json").c_str(), "");
}

int main() {
    std::cout << "Running M-VERSE API Tests..." << std::endl;
    test_base_url();
    test_token_format();
    test_parse_response();
    test_note_ids();
    test_parse_notes();
    test_save_tracker();
    test_import_checks();
    test_import_results();
    test_asset_refs();
    test_import_note();
    test_asset_urls();
    return test_framework_report();
}
