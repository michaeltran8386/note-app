#pragma once
#include <string>
#include <vector>
#include <unordered_map>

struct SearchHit {
    std::string tab_id;
    std::string title;
    std::string snippet;
    std::string match_type; // "title" | "todo" | "hashtag" | "content"
    int score{0};
};

class SearchIndex {
public:
    static SearchIndex& Instance();

    void Clear();
    void IndexNote(const std::string& tab_id, const std::string& title, const std::string& markdown);
    void UpdateTitle(const std::string& tab_id, const std::string& title);
    void RemoveNote(const std::string& tab_id);
    void LoadAllFromDirectory(const std::string& notes_dir, const std::vector<std::pair<std::string, std::string>>& tabs);

    std::vector<SearchHit> Search(const std::string& query, size_t max_results = 20) const;
    size_t GetIndexedCount() const { return m_docs.size(); }

private:
    SearchIndex() = default;

    struct IndexedDoc {
        std::string tab_id;
        std::string title;
        std::string title_lower;
        std::string markdown;
        std::string markdown_lower;
    };

    std::unordered_map<std::string, IndexedDoc> m_docs;
    static std::string ToLowerAscii(const std::string& s);
    static std::string ExtractSnippet(const std::string& raw, size_t match_pos, size_t query_len);
};
