#include "test_framework.h"
#include "core/mverse_api.h"
#include <iostream>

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

int main() {
    std::cout << "Running M-VERSE API Tests..." << std::endl;
    test_base_url();
    test_token_format();
    test_parse_response();
    test_note_ids();
    test_parse_notes();
    return test_framework_report();
}
