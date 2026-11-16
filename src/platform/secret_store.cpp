#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <wincrypt.h>
#include <shlobj.h>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <vector>
#include "platform/secret_store.h"

namespace fs = std::filesystem;

namespace secret_store {

// Entropy cố định: dữ liệu chỉ giải mã được bởi đúng ứng dụng này + đúng user Windows.
static const char kEntropy[] = "NoteLocal.mverse.v1";

std::wstring DefaultPath() {
    PWSTR base = nullptr;
    if (FAILED(SHGetKnownFolderPath(FOLDERID_LocalAppData, 0, nullptr, &base))) return L"";
    std::wstring path = std::wstring(base) + L"\\NoteLocal\\mverse.bin";
    CoTaskMemFree(base);
    return path;
}

bool Save(const std::wstring& path, const std::string& plaintext) {
    DATA_BLOB in{static_cast<DWORD>(plaintext.size()), reinterpret_cast<BYTE*>(const_cast<char*>(plaintext.data()))};
    DATA_BLOB entropy{sizeof(kEntropy) - 1, reinterpret_cast<BYTE*>(const_cast<char*>(kEntropy))};
    DATA_BLOB out{};
    if (!CryptProtectData(&in, L"NoteLocal M-VERSE", &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &out)) {
        return false;
    }
    std::vector<char> cipher(reinterpret_cast<char*>(out.pbData), reinterpret_cast<char*>(out.pbData) + out.cbData);
    LocalFree(out.pbData);

    std::error_code ec;
    fs::path target(path);
    fs::create_directories(target.parent_path(), ec);
    fs::path tmp = target;
    tmp += L".tmp";
    {
        std::ofstream file(tmp, std::ios::binary | std::ios::trunc);
        if (!file.is_open()) return false;
        file.write(cipher.data(), static_cast<std::streamsize>(cipher.size()));
        file.flush();
        if (!file) {
            file.close();
            fs::remove(tmp, ec);
            return false;
        }
    }
    fs::rename(tmp, target, ec);
    if (ec) {
        std::error_code ignore;
        fs::remove(tmp, ignore);
        return false;
    }
    return true;
}

bool Load(const std::wstring& path, std::string& plaintext) {
    std::ifstream file(fs::path(path), std::ios::binary);
    if (!file.is_open()) return false;
    std::vector<char> cipher((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    if (cipher.empty()) return false;

    DATA_BLOB in{static_cast<DWORD>(cipher.size()), reinterpret_cast<BYTE*>(cipher.data())};
    DATA_BLOB entropy{sizeof(kEntropy) - 1, reinterpret_cast<BYTE*>(const_cast<char*>(kEntropy))};
    DATA_BLOB out{};
    if (!CryptUnprotectData(&in, nullptr, &entropy, nullptr, nullptr, CRYPTPROTECT_UI_FORBIDDEN, &out)) return false;
    plaintext.assign(reinterpret_cast<char*>(out.pbData), out.cbData);
    SecureZeroMemory(out.pbData, out.cbData);
    LocalFree(out.pbData);
    return true;
}

bool Remove(const std::wstring& path) {
    std::error_code ec;
    fs::remove(fs::path(path), ec);
    return !ec;
}

}  // namespace secret_store
