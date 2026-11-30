#include "test_framework.h"
#include "core/storage_manager.h"
#include <filesystem>
#include <iostream>

void test_storage_config_and_utf8() {
    std::string cfg_path = "test_config.json";
    AppConfig cfg;
    cfg.always_on_top = true;
    cfg.window_w = 520;
    cfg.window_h = 700;
    cfg.active_tab_id = "tab_work";
    cfg.tabs.push_back({"tab_work", "Công việc hôm nay 📌"});
    cfg.tabs.push_back({"tab_todo", "Việc cần làm"});

    ASSERT_TRUE(StorageManager::SaveConfig(cfg_path, cfg));

    AppConfig loaded;
    ASSERT_TRUE(StorageManager::LoadConfig(cfg_path, loaded));
    ASSERT_TRUE(loaded.always_on_top);
    ASSERT_EQ(loaded.window_w, 520);
    ASSERT_EQ(loaded.window_h, 700);
    ASSERT_EQ(loaded.tabs.size(), 2);
    ASSERT_STR_EQ(loaded.tabs[0].second.c_str(), "Công việc hôm nay 📌");
    ASSERT_STR_EQ(loaded.tabs[1].second.c_str(), "Việc cần làm");

    std::filesystem::remove(cfg_path);
}

void test_storage_fallback_on_empty_tabs() {
    AppConfig empty_cfg;
    StorageManager::EnsureValidTabs(empty_cfg);
    ASSERT_EQ(empty_cfg.tabs.size(), 1);
    ASSERT_STR_EQ(empty_cfg.tabs[0].second.c_str(), "Ghi chú mới");
    ASSERT_STR_EQ(empty_cfg.active_tab_id.c_str(), "tab_default");
}

void test_save_and_load_markdown() {
    std::string notes_dir = "test_notes";
    std::string tab_id = "tab_test_01";
    std::string content = "# Ghi chú thử nghiệm\n- [ ] Task 1\n- [x] Task 2\nTiếng Việt có dấu.";

    ASSERT_TRUE(StorageManager::SaveNoteMarkdown(notes_dir, tab_id, content));

    std::string read_back = StorageManager::LoadNoteMarkdown(notes_dir, tab_id);
    ASSERT_STR_EQ(read_back.c_str(), content.c_str());

    ASSERT_TRUE(StorageManager::DeleteNote(notes_dir, tab_id));
    ASSERT_STR_EQ(StorageManager::LoadNoteMarkdown(notes_dir, tab_id).c_str(), "");

    std::filesystem::remove_all(notes_dir);
}

void test_save_asset_image() {
    std::string assets_dir = "test_assets";
    std::vector<uint8_t> dummy_png = {0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4};

    std::string saved_path = StorageManager::SaveAssetImage(assets_dir, dummy_png, "png");
    ASSERT_FALSE(saved_path.empty());
    ASSERT_TRUE(std::filesystem::exists(saved_path));

    std::filesystem::remove_all(assets_dir);
}

void test_rejects_unsafe_tab_ids_and_ext() {
    // B3.1: tab_id đi vào đường dẫn file; chặn path traversal.
    std::string notes_dir = "test_notes_guard";
    ASSERT_TRUE(StorageManager::IsValidTabId("tab_default"));
    ASSERT_TRUE(StorageManager::IsValidTabId("tab_1731744000000_3"));
    ASSERT_TRUE(StorageManager::IsValidTabId("mv_0f8a3c2e-1b2d-4c5e-8f90-123456789abc"));
    for (const char* bad : {"", "tab_", "../x", "tab_../../evil", "tab_a/b", "tab_a\\b", "tab_a.b", "note_1",
                            "TAB_1", "tab_ x", "tab_ộ"}) {
        ASSERT_FALSE(StorageManager::IsValidTabId(bad));
        ASSERT_FALSE(StorageManager::SaveNoteMarkdown(notes_dir, bad, "x"));
        ASSERT_FALSE(StorageManager::DeleteNote(notes_dir, bad));
        ASSERT_STR_EQ(StorageManager::LoadNoteMarkdown(notes_dir, bad).c_str(), "");
    }
    ASSERT_FALSE(StorageManager::IsValidTabId("tab_" + std::string(81, 'a')));
    ASSERT_FALSE(std::filesystem::exists("evil.md"));

    std::vector<uint8_t> bytes = {1, 2, 3};
    ASSERT_TRUE(StorageManager::SaveAssetImage("test_assets_guard", bytes, "exe").empty());
    ASSERT_TRUE(StorageManager::SaveAssetImage("test_assets_guard", bytes, "jpg/../../x").empty());
    ASSERT_FALSE(StorageManager::SaveAssetImage("test_assets_guard", bytes, "JPG").empty());
    std::filesystem::remove_all(notes_dir);
    std::filesystem::remove_all("test_assets_guard");
}

void test_atomic_overwrite_leaves_no_tmp() {
    std::string notes_dir = "test_notes_atomic";
    ASSERT_TRUE(StorageManager::SaveNoteMarkdown(notes_dir, "tab_atomic", "bản dài ban đầu có nhiều chữ hơn"));
    ASSERT_TRUE(StorageManager::SaveNoteMarkdown(notes_dir, "tab_atomic", "ngắn"));
    ASSERT_STR_EQ(StorageManager::LoadNoteMarkdown(notes_dir, "tab_atomic").c_str(), "ngắn");
    ASSERT_FALSE(std::filesystem::exists(notes_dir + "/tab_atomic.md.tmp"));

    AppConfig cfg;
    StorageManager::EnsureValidTabs(cfg);
    ASSERT_TRUE(StorageManager::SaveConfig(notes_dir + "/config.json", cfg));
    ASSERT_TRUE(StorageManager::SaveConfig(notes_dir + "/config.json", cfg));
    ASSERT_FALSE(std::filesystem::exists(notes_dir + "/config.json.tmp"));
    std::filesystem::remove_all(notes_dir);
}

void test_move_to_trash_and_restore() {
    std::string notes_dir = "test_notes_trash";
    std::filesystem::remove_all(notes_dir);
    ASSERT_TRUE(StorageManager::SaveNoteMarkdown(notes_dir, "tab_trash_1", "Nội dung cần khôi phục"));
    ASSERT_TRUE(StorageManager::MoveNoteToTrash(notes_dir, "tab_trash_1"));
    ASSERT_FALSE(std::filesystem::exists(notes_dir + "/tab_trash_1.md"));
    ASSERT_TRUE(std::filesystem::exists(notes_dir + "/.trash/tab_trash_1.md"));
    ASSERT_TRUE(StorageManager::RestoreNoteFromTrash(notes_dir, "tab_trash_1"));
    ASSERT_TRUE(std::filesystem::exists(notes_dir + "/tab_trash_1.md"));
    ASSERT_FALSE(std::filesystem::exists(notes_dir + "/.trash/tab_trash_1.md"));
    ASSERT_STR_EQ(StorageManager::LoadNoteMarkdown(notes_dir, "tab_trash_1").c_str(), "Nội dung cần khôi phục");
    std::filesystem::remove_all(notes_dir);
}

int main() {
    std::cout << "Running Storage Manager Tests..." << std::endl;
    test_rejects_unsafe_tab_ids_and_ext();
    test_atomic_overwrite_leaves_no_tmp();
    test_move_to_trash_and_restore();
    test_storage_config_and_utf8();
    test_storage_fallback_on_empty_tabs();
    test_save_and_load_markdown();
    test_save_asset_image();
    return test_framework_report();
}

