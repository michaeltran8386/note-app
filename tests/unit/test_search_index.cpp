#include <iostream>
#include <cassert>
#include "core/search_index.h"

int main() {
    std::cout << "[TEST] Running SearchIndex Full-Text Search Unit Tests..." << std::endl;
    auto& idx = SearchIndex::Instance();
    idx.Clear();

    idx.IndexNote("tab_1", "Kế hoạch Sprint", "# Sprint 12\n- [ ] Triển khai FTS5 #backend\nGhi chú chi tiết về API.");
    idx.IndexNote("tab_2", "Ghi chú họp", "Hôm nay thảo luận về hiệu năng WebView2 và tối ưu RAM.");
    assert(idx.GetIndexedCount() == 2);

    // 1. Search by content keyword
    auto h1 = idx.Search("WebView2");
    assert(h1.size() == 1);
    assert(h1[0].tab_id == "tab_2");
    assert(h1[0].match_type == "content");
    assert(h1[0].snippet.find("WebView2") != std::string::npos);

    // 2. Search by todo / hashtag
    auto h2 = idx.Search("fts5");
    assert(h2.size() == 1);
    assert(h2[0].tab_id == "tab_1");
    assert(h2[0].match_type == "todo");

    // 3. Title priority over body
    auto h3 = idx.Search("Sprint");
    assert(h3.size() == 1);
    assert(h3[0].match_type == "title");

    // 4. Remove note
    idx.RemoveNote("tab_1");
    assert(idx.GetIndexedCount() == 1);
    assert(idx.Search("fts5").empty());

    std::cout << "[SUCCESS] All SearchIndex tests passed!\n";
    return 0;
}
