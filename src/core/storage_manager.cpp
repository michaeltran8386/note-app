#include "storage_manager.h"
#include "json/json.hpp"
#include <fstream>
#include <filesystem>
#include <chrono>
#include <random>
#include <cctype>

namespace fs = std::filesystem;
using json = nlohmann::json;

bool StorageManager::IsValidTabId(const std::string& id) {
    // ^(tab|mv)_[A-Za-z0-9_-]{1,80}$ — tab_id đi thẳng vào đường dẫn file, chặn "../" và ký tự đặc biệt.
    size_t prefix = id.rfind("tab_", 0) == 0 ? 4 : (id.rfind("mv_", 0) == 0 ? 3 : 0);
    if (prefix == 0 || id.size() <= prefix || id.size() - prefix > 80) return false;
    for (size_t i = prefix; i < id.size(); ++i) {
        char c = id[i];
        bool ok = (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '_' || c == '-';
        if (!ok) return false;
    }
    return true;
}

// Ghi file tạm rồi đổi tên: mất điện/crash giữa chừng không để lại file rỗng hoặc cụt.
static bool WriteFileAtomic(const std::string& path, const char* data, size_t size) {
    std::string tmp = path + ".tmp";
    std::error_code ec;
    {
        std::ofstream file(tmp, std::ios::binary | std::ios::trunc);
        if (!file.is_open()) return false;
        file.write(data, static_cast<std::streamsize>(size));
        file.flush();
        if (!file) {
            file.close();
            fs::remove(tmp, ec);
            return false;
        }
    }
    fs::rename(tmp, path, ec);
    if (ec) {
        std::error_code ignore;
        fs::remove(tmp, ignore);
        return false;
    }
    return true;
}

void StorageManager::EnsureValidTabs(AppConfig& config) {
    if (config.tabs.empty()) {
        config.tabs.push_back({"tab_default", "Ghi chú mới"});
        config.active_tab_id = "tab_default";
    }
    if (config.active_tab_id.empty() && !config.tabs.empty()) {
        config.active_tab_id = config.tabs[0].first;
    }
}

bool StorageManager::SaveConfig(const std::string& path, const AppConfig& config) {
    try {
        json j;
        j["always_on_top"] = config.always_on_top;
        j["window_x"] = config.window_x;
        j["window_y"] = config.window_y;
        j["window_w"] = config.window_w;
        j["window_h"] = config.window_h;
        j["active_tab_id"] = config.active_tab_id;

        json tabs_arr = json::array();
        for (const auto& tab : config.tabs) {
            tabs_arr.push_back({
                {"id", tab.first},
                {"title", tab.second}
            });
        }
        j["tabs"] = tabs_arr;

        std::string text = j.dump(2);
        return WriteFileAtomic(path, text.data(), text.size());
    } catch (...) {
        return false;
    }
}

bool StorageManager::LoadConfig(const std::string& path, AppConfig& out_config) {
    try {
        if (!fs::exists(path)) {
            EnsureValidTabs(out_config);
            return false;
        }

        std::ifstream file(path, std::ios::binary);
        if (!file.is_open()) return false;
        
        json j;
        file >> j;

        out_config.always_on_top = j.value("always_on_top", false);
        out_config.window_x = j.value("window_x", 100);
        out_config.window_y = j.value("window_y", 100);
        out_config.window_w = j.value("window_w", 480);
        out_config.window_h = j.value("window_h", 650);
        out_config.active_tab_id = j.value("active_tab_id", "");

        out_config.tabs.clear();
        if (j.contains("tabs") && j["tabs"].is_array()) {
            for (const auto& item : j["tabs"]) {
                std::string id = item.value("id", "");
                std::string title = item.value("title", "Ghi chú");
                if (!id.empty()) {
                    out_config.tabs.push_back({id, title});
                }
            }
        }

        EnsureValidTabs(out_config);
        return true;
    } catch (...) {
        EnsureValidTabs(out_config);
        return false;
    }
}

bool StorageManager::SaveNoteMarkdown(const std::string& notes_dir, const std::string& tab_id, const std::string& markdown_content) {
    if (!IsValidTabId(tab_id)) return false;
    try {
        if (!fs::exists(notes_dir)) {
            fs::create_directories(notes_dir);
        }
        std::string file_path = notes_dir + "/" + tab_id + ".md";
        std::error_code ec;
        if (fs::exists(file_path, ec)) {
            auto old_sz = fs::file_size(file_path, ec);
            if (!ec && old_sz > 64 && markdown_content.size() * 2 < old_sz) {
                std::string bak_dir = notes_dir + "/.backup";
                fs::create_directories(bak_dir, ec);
                fs::copy_file(file_path, bak_dir + "/" + tab_id + ".md.bak", fs::copy_options::overwrite_existing, ec);
            }
        }
        return WriteFileAtomic(file_path, markdown_content.data(), markdown_content.size());
    } catch (...) {
        return false;
    }
}

std::string StorageManager::LoadNoteMarkdown(const std::string& notes_dir, const std::string& tab_id) {
    if (!IsValidTabId(tab_id)) return "";
    try {
        std::string file_path = notes_dir + "/" + tab_id + ".md";
        if (!fs::exists(file_path)) return "";
        std::ifstream file(file_path, std::ios::binary);
        if (!file.is_open()) return "";
        return std::string((std::istreambuf_iterator<char>(file)), std::istreambuf_iterator<char>());
    } catch (...) {
        return "";
    }
}

std::string StorageManager::SaveAssetImage(const std::string& assets_dir, const std::vector<uint8_t>& image_bytes, const std::string& raw_ext) {
    std::string ext = raw_ext;
    for (char& c : ext) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    if (ext != "jpg" && ext != "jpeg" && ext != "png" && ext != "gif" && ext != "webp") return "";
    try {
        if (!fs::exists(assets_dir)) {
            fs::create_directories(assets_dir);
        }
        auto now = std::chrono::duration_cast<std::chrono::milliseconds>(
            std::chrono::system_clock::now().time_since_epoch()).count();
        
        static std::mt19937 rng(std::random_device{}());
        std::uniform_int_distribution<int> dist(1000, 9999);
        std::string filename = "img_" + std::to_string(now) + "_" + std::to_string(dist(rng)) + "." + ext;
        std::string full_path = assets_dir + "/" + filename;

        std::ofstream file(full_path, std::ios::binary);
        if (!file.is_open()) return "";
        file.write(reinterpret_cast<const char*>(image_bytes.data()), image_bytes.size());
        
        return full_path;
    } catch (...) {
        return "";
    }
}

bool StorageManager::DeleteNote(const std::string& notes_dir, const std::string& tab_id) {
    if (!IsValidTabId(tab_id)) return false;
    try {
        std::string file_path = notes_dir + "/" + tab_id + ".md";
        if (fs::exists(file_path)) {
            return fs::remove(file_path);
        }
        return true;
    } catch (...) {
        return false;
    }
}

bool StorageManager::MoveNoteToTrash(const std::string& notes_dir, const std::string& tab_id) {
    if (!IsValidTabId(tab_id)) return false;
    try {
        std::string file_path = notes_dir + "/" + tab_id + ".md";
        if (!fs::exists(file_path)) return true;
        std::error_code ec;
        std::string trash_dir = notes_dir + "/.trash";
        fs::create_directories(trash_dir, ec);
        std::string dest_path = trash_dir + "/" + tab_id + ".md";
        fs::copy_file(file_path, dest_path, fs::copy_options::overwrite_existing, ec);
        if (!ec) {
            return fs::remove(file_path, ec);
        }
        return fs::remove(file_path, ec);
    } catch (...) {
        return false;
    }
}

bool StorageManager::RestoreNoteFromTrash(const std::string& notes_dir, const std::string& tab_id) {
    if (!IsValidTabId(tab_id)) return false;
    try {
        std::string trash_path = notes_dir + "/.trash/" + tab_id + ".md";
        std::string dest_path = notes_dir + "/" + tab_id + ".md";
        std::error_code ec;
        if (fs::exists(trash_path, ec)) {
            fs::copy_file(trash_path, dest_path, fs::copy_options::overwrite_existing, ec);
            if (!ec) {
                fs::remove(trash_path, ec);
                return true;
            }
        }
        return fs::exists(dest_path, ec);
    } catch (...) {
        return false;
    }
}

