#include "test_framework.h"
#include "platform/secret_store.h"
#include <filesystem>
#include <fstream>
#include <iterator>
#include <iostream>

void test_round_trip_and_ciphertext() {
    std::wstring path = std::filesystem::absolute(L"test_secret_dir\\mverse.bin").wstring();
    std::string secret = R"({"url":"http://127.0.0.1:8080","token":"mvt_SECRETVALUEabcdefghijklmnopqrstuvwxyz0123"})";

    ASSERT_TRUE(secret_store::Save(path, secret));
    std::ifstream raw(std::filesystem::path(path), std::ios::binary);
    std::string bytes((std::istreambuf_iterator<char>(raw)), std::istreambuf_iterator<char>());
    raw.close();
    ASSERT_TRUE(bytes.find("mvt_") == std::string::npos);  // không lưu dạng rõ
    ASSERT_TRUE(bytes.find("127.0.0.1") == std::string::npos);
    ASSERT_FALSE(std::filesystem::exists(path + L".tmp"));

    std::string loaded;
    ASSERT_TRUE(secret_store::Load(path, loaded));
    ASSERT_STR_EQ(loaded.c_str(), secret.c_str());

    // Dữ liệu bị sửa thì không giải mã được.
    {
        std::fstream f(std::filesystem::path(path), std::ios::binary | std::ios::in | std::ios::out);
        f.seekp(static_cast<std::streamoff>(bytes.size() / 2));
        f.put(static_cast<char>(bytes[bytes.size() / 2] ^ 0x5A));
    }
    ASSERT_FALSE(secret_store::Load(path, loaded));

    ASSERT_TRUE(secret_store::Remove(path));
    ASSERT_FALSE(std::filesystem::exists(path));
    ASSERT_TRUE(secret_store::Remove(path));
    ASSERT_FALSE(secret_store::Load(path, loaded));
    std::filesystem::remove_all("test_secret_dir");
}

void test_default_path_outside_app_dir() {
    std::wstring p = secret_store::DefaultPath();
    ASSERT_FALSE(p.empty());
    ASSERT_TRUE(p.find(L"\\NoteLocal\\mverse.bin") != std::wstring::npos);
}

int main() {
    std::cout << "Running Secret Store Tests..." << std::endl;
    test_round_trip_and_ciphertext();
    test_default_path_outside_app_dir();
    return test_framework_report();
}
