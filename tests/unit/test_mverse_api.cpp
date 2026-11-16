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

int main() {
    std::cout << "Running M-VERSE API Tests..." << std::endl;
    test_base_url();
    test_token_format();
    test_parse_response();
    return test_framework_report();
}
