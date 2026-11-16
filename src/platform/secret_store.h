#pragma once
// Lưu bí mật (URL + token M-VERSE) mã hóa DPAPI theo user Windows, NGOÀI thư mục dữ liệu NoteLocal
// (g_base_dir được WebView đọc qua https://notelocal.app/ nên tuyệt đối không đặt bí mật ở đó).
#include <string>

namespace secret_store {

// %LOCALAPPDATA%\NoteLocal\mverse.bin; chuỗi rỗng nếu không lấy được thư mục.
std::wstring DefaultPath();

bool Save(const std::wstring& path, const std::string& plaintext);
bool Load(const std::wstring& path, std::string& plaintext);
bool Remove(const std::wstring& path);  // true nếu đã xóa hoặc không tồn tại

}  // namespace secret_store
