#include "search_index.h"
#include "storage_manager.h"
#include <algorithm>
#include <cctype>

SearchIndex& SearchIndex::Instance() {
    static SearchIndex inst;
    return inst;
}

std::string SearchIndex::ToLowerAscii(const std::string& s) {
    std::string out = s;
    for (char& c : out) {
        c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    }
    return out;
}

std::string SearchIndex::ExtractSnippet(const std::string& raw, size_t match_pos, size_t query_len) {
    if (raw.empty()) return "";
    size_t start = (match_pos > 36) ? (match_pos - 36) : 0;
    // Align to UTF-8 lead byte if in middle of multibyte char
    while (start > 0 && (static_cast<unsigned char>(raw[start]) & 0xC0) == 0x80) {
        --start;
    }
    size_t end = std::min(raw.size(), match_pos + query_len + 54);
    while (end < raw.size() && (static_cast<unsigned char>(raw[end]) & 0xC0) == 0x80) {
        ++end;
    }
    std::string snip = raw.substr(start, end - start);
    for (char& c : snip) {
        if (c == '\n' || c == '\r' || c == '\t') c = ' ';
    }
    if (start > 0) snip = "..." + snip;
    if (end < raw.size()) snip += "...";
    return snip;
}

void SearchIndex::Clear() {
    m_docs.clear();
}

void SearchIndex::IndexNote(const std::string& tab_id, const std::string& title, const std::string& markdown) {
    if (tab_id.empty()) return;
    IndexedDoc doc;
    doc.tab_id = tab_id;
    doc.title = title;
    doc.title_lower = ToLowerAscii(title);
    doc.markdown = markdown;
    doc.markdown_lower = ToLowerAscii(markdown);
    m_docs[tab_id] = std::move(doc);
}

void SearchIndex::UpdateTitle(const std::string& tab_id, const std::string& title) {
    auto it = m_docs.find(tab_id);
    if (it != m_docs.end()) {
        it->second.title = title;
        it->second.title_lower = ToLowerAscii(title);
    }
}

void SearchIndex::RemoveNote(const std::string& tab_id) {
    m_docs.erase(tab_id);
}

void SearchIndex::LoadAllFromDirectory(const std::string& notes_dir, const std::vector<std::pair<std::string, std::string>>& tabs) {
    m_docs.clear();
    for (const auto& tab : tabs) {
        std::string md = StorageManager::LoadNoteMarkdown(notes_dir, tab.first);
        IndexNote(tab.first, tab.second, md);
    }
}

std::vector<SearchHit> SearchIndex::Search(const std::string& query, size_t max_results) const {
    std::vector<SearchHit> hits;
    std::string q = ToLowerAscii(query);
    // Trim whitespace
    size_t first = q.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return hits;
    size_t last = q.find_last_not_of(" \t\r\n");
    q = q.substr(first, last - first + 1);
    if (q.empty()) return hits;

    for (const auto& kv : m_docs) {
        const auto& doc = kv.second;
        int score = 0;
        std::string match_type = "content";
        std::string snippet = "";

        size_t title_pos = doc.title_lower.find(q);
        size_t body_pos = doc.markdown_lower.find(q);

        if (title_pos != std::string::npos) {
            score += 100;
            match_type = "title";
        }
        if (body_pos != std::string::npos) {
            score += 50;
            // Check if match is inside a todo line or hashtag
            size_t line_start = doc.markdown_lower.rfind('\n', body_pos);
            line_start = (line_start == std::string::npos) ? 0 : line_start + 1;
            std::string line_prefix = doc.markdown_lower.substr(line_start, 6);
            if (line_prefix.rfind("- [ ] ", 0) == 0 || line_prefix.rfind("- [x] ", 0) == 0) {
                score += 20;
                if (match_type != "title") match_type = "todo";
            } else if (q[0] == '#') {
                score += 15;
                if (match_type != "title") match_type = "hashtag";
            }
            snippet = ExtractSnippet(doc.markdown, body_pos, q.size());
        }

        if (score > 0) {
            hits.push_back({doc.tab_id, doc.title, snippet, match_type, score});
        }
    }

    std::sort(hits.begin(), hits.end(), [](const SearchHit& a, const SearchHit& b) {
        if (a.score != b.score) return a.score > b.score;
        return a.title < b.title;
    });

    if (hits.size() > max_results) {
        hits.resize(max_results);
    }
    return hits;
}
