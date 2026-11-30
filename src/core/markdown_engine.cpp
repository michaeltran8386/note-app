#include "markdown_engine.h"
#include <sstream>
#include <regex>
#include <ctime>
#include <iomanip>
#include <iostream>
#include <algorithm>

static std::string UnescapeHtml(const std::string& input) {
    std::string s = input;
    auto replace_all = [&](const std::string& from, const std::string& to) {
        size_t start_pos = 0;
        while ((start_pos = s.find(from, start_pos)) != std::string::npos) {
            s.replace(start_pos, from.length(), to);
            start_pos += to.length();
        }
    };
    replace_all("&nbsp;", " ");
    replace_all("&lt;", "<");
    replace_all("&gt;", ">");
    replace_all("&amp;", "&");
    replace_all("&quot;", "\"");
    return s;
}

static std::string EscapeHtml(const std::string& input) {
    std::string s;
    s.reserve(input.size());
    for (char c : input) {
        switch (c) {
            case '&':  s.append("&amp;"); break;
            case '<':  s.append("&lt;"); break;
            case '>':  s.append("&gt;"); break;
            case '"':  s.append("&quot;"); break;
            case '\'': s.append("&#39;"); break;
            default:   s.push_back(c); break;
        }
    }
    return s;
}

static std::string StripHtmlTags(const std::string& html) {
    std::regex tag_regex("<[^>]*>");
    return std::regex_replace(html, tag_regex, "");
}

// Render inline Notion Markdown (**bold**, *italic*, ~~strike~~, `code`) sau khi da EscapeHtml (chong XSS 100%)
static std::string RenderInlineMarkdown(const std::string& raw_text) {
    std::string esc = EscapeHtml(raw_text);
    std::string out;
    out.reserve(esc.size() + 16);
    size_t i = 0;
    const size_t n = esc.size();
    while (i < n) {
        if (esc[i] == '`') {
            size_t close = esc.find('`', i + 1);
            if (close != std::string::npos && close > i + 1) {
                out.append("<code class=\"inline-code\">");
                out.append(esc, i + 1, close - i - 1);
                out.append("</code>");
                i = close + 1;
                continue;
            }
        }
        if (i + 1 < n && esc[i] == '*' && esc[i + 1] == '*') {
            size_t close = esc.find("**", i + 2);
            if (close != std::string::npos && close > i + 2) {
                out.append("<strong>");
                out.append(esc, i + 2, close - i - 2);
                out.append("</strong>");
                i = close + 2;
                continue;
            }
        }
        if (i + 1 < n && esc[i] == '~' && esc[i + 1] == '~') {
            size_t close = esc.find("~~", i + 2);
            if (close != std::string::npos && close > i + 2) {
                out.append("<del>");
                out.append(esc, i + 2, close - i - 2);
                out.append("</del>");
                i = close + 2;
                continue;
            }
        }
        if (esc[i] == '*' && (i + 1 < n) && esc[i + 1] != ' ' && esc[i + 1] != '*') {
            size_t close = esc.find('*', i + 1);
            if (close != std::string::npos && close > i + 1 && esc[close - 1] != ' ') {
                out.append("<em>");
                out.append(esc, i + 1, close - i - 1);
                out.append("</em>");
                i = close + 1;
                continue;
            }
        }
        out.push_back(esc[i]);
        i++;
    }
    return out;
}

static std::string SerializeInlineHtml(const std::string& inner_html) {
    std::string s = inner_html;
    s = std::regex_replace(s, std::regex("<(strong|b)(?:\\s[^>]*)?>([\\s\\S]*?)</\\1>", std::regex::icase), "**$2**");
    s = std::regex_replace(s, std::regex("<(em|i)(?:\\s[^>]*)?>([\\s\\S]*?)</\\1>", std::regex::icase), "*$2*");
    s = std::regex_replace(s, std::regex("<(del|s|strike)(?:\\s[^>]*)?>([\\s\\S]*?)</\\1>", std::regex::icase), "~~$2~~");
    s = std::regex_replace(s, std::regex("<code(?:\\s[^>]*)?>([\\s\\S]*?)</code>", std::regex::icase), "`$1`");
    return UnescapeHtml(StripHtmlTags(s));
}

static std::string Trim(const std::string& str) {
    size_t first = str.find_first_not_of(" \t\r\n");
    if (first == std::string::npos) return "";
    size_t last = str.find_last_not_of(" \t\r\n");
    return str.substr(first, (last - first + 1));
}

bool MarkdownEngine::ParseReminderSchedule(const std::string& input_text, 
                                          ReminderSchedule& out_reminder, 
                                          std::string& out_clean_text, 
                                          int64_t now_epoch) {
    if (now_epoch <= 0) {
        now_epoch = static_cast<int64_t>(std::time(nullptr));
    }
    std::time_t current_time = static_cast<std::time_t>(now_epoch);
    std::tm now_tm{};
#ifdef _WIN32
    localtime_s(&now_tm, &current_time);
#else
    localtime_r(&current_time, &now_tm);
#endif

    // Regex 1: @HH:mm dd/MM(/YYYY)?  (e.g., @14:30 15/11 or @14:30 15/11/2026)
    std::regex r1("@([0-1]?[0-9]|2[0-3]):([0-5][0-9])\\s+([0-3]?[0-9])/([0-1]?[0-9])(?:/([0-9]{4}))?");
    std::smatch m;
    if (std::regex_search(input_text, m, r1)) {
        int hour = std::stoi(m[1].str());
        int minute = std::stoi(m[2].str());
        int day = std::stoi(m[3].str());
        int month = std::stoi(m[4].str());
        int year = m[5].matched ? std::stoi(m[5].str()) : (now_tm.tm_year + 1900);

        std::tm target = now_tm;
        target.tm_year = year - 1900;
        target.tm_mon = month - 1;
        target.tm_mday = day;
        target.tm_hour = hour;
        target.tm_min = minute;
        target.tm_sec = 0;
        target.tm_isdst = -1;

        std::time_t target_t = std::mktime(&target);
        if (target_t != -1) {
            out_reminder.target_timestamp = static_cast<int64_t>(target_t);
            std::ostringstream ss;
            ss << std::setfill('0') << std::setw(2) << hour << ":"
               << std::setw(2) << minute << " "
               << std::setw(2) << day << "/"
               << std::setw(2) << month << "/"
               << year;
            out_reminder.display_datetime = ss.str();
            out_reminder.status = (target_t < current_time) ? ReminderStatus::OVERDUE : ReminderStatus::PENDING;

            out_clean_text = input_text;
            out_clean_text.erase(m.position(), m.length());
            out_clean_text = Trim(out_clean_text);
            return true;
        }
    }

    // Regex 2: @dd/MM(/YYYY)? HH:mm (e.g., @15/11 14:30 or @15/11/2026 14:30)
    std::regex r2("@([0-3]?[0-9])/([0-1]?[0-9])(?:/([0-9]{4}))?\\s+([0-1]?[0-9]|2[0-3]):([0-5][0-9])");
    if (std::regex_search(input_text, m, r2)) {
        int day = std::stoi(m[1].str());
        int month = std::stoi(m[2].str());
        int year = m[3].matched ? std::stoi(m[3].str()) : (now_tm.tm_year + 1900);
        int hour = std::stoi(m[4].str());
        int minute = std::stoi(m[5].str());

        std::tm target = now_tm;
        target.tm_year = year - 1900;
        target.tm_mon = month - 1;
        target.tm_mday = day;
        target.tm_hour = hour;
        target.tm_min = minute;
        target.tm_sec = 0;
        target.tm_isdst = -1;

        std::time_t target_t = std::mktime(&target);
        if (target_t != -1) {
            out_reminder.target_timestamp = static_cast<int64_t>(target_t);
            std::ostringstream ss;
            ss << std::setfill('0') << std::setw(2) << hour << ":"
               << std::setw(2) << minute << " "
               << std::setw(2) << day << "/"
               << std::setw(2) << month << "/"
               << year;
            out_reminder.display_datetime = ss.str();
            out_reminder.status = (target_t < current_time) ? ReminderStatus::OVERDUE : ReminderStatus::PENDING;

            out_clean_text = input_text;
            out_clean_text.erase(m.position(), m.length());
            out_clean_text = Trim(out_clean_text);
            return true;
        }
    }

    // Regex 3: @(tomorrow|mai) HH:mm or @(today|homnay) HH:mm
    std::regex r3("@(tomorrow|mai|today|homnay)\\s+([0-1]?[0-9]|2[0-3]):([0-5][0-9])", std::regex::icase);
    if (std::regex_search(input_text, m, r3)) {
        std::string keyword = m[1].str();
        int hour = std::stoi(m[2].str());
        int minute = std::stoi(m[3].str());

        std::tm target = now_tm;
        if (keyword == "tomorrow" || keyword == "mai") {
            target.tm_mday += 1;
        }
        target.tm_hour = hour;
        target.tm_min = minute;
        target.tm_sec = 0;
        target.tm_isdst = -1;

        std::time_t target_t = std::mktime(&target);
        if (target_t != -1) {
            out_reminder.target_timestamp = static_cast<int64_t>(target_t);
            std::ostringstream ss;
            ss << std::setfill('0') << std::setw(2) << hour << ":"
               << std::setw(2) << minute << " "
               << std::setw(2) << target.tm_mday << "/"
               << std::setw(2) << (target.tm_mon + 1) << "/"
               << (target.tm_year + 1900);
            out_reminder.display_datetime = ss.str();
            out_reminder.status = (target_t < current_time) ? ReminderStatus::OVERDUE : ReminderStatus::PENDING;

            out_clean_text = input_text;
            out_clean_text.erase(m.position(), m.length());
            out_clean_text = Trim(out_clean_text);
            return true;
        }
    }

    // Regex 4: @HH:mm (defaults to today; if time has passed, moves to tomorrow)
    std::regex r4("@([0-1]?[0-9]|2[0-3]):([0-5][0-9])");
    if (std::regex_search(input_text, m, r4)) {
        int hour = std::stoi(m[1].str());
        int minute = std::stoi(m[2].str());

        std::tm target = now_tm;
        target.tm_hour = hour;
        target.tm_min = minute;
        target.tm_sec = 0;
        target.tm_isdst = -1;

        std::time_t target_t = std::mktime(&target);
        if (target_t < current_time) {
            target.tm_mday += 1;
            target_t = std::mktime(&target);
        }

        if (target_t != -1) {
            out_reminder.target_timestamp = static_cast<int64_t>(target_t);
            std::ostringstream ss;
            ss << std::setfill('0') << std::setw(2) << hour << ":"
               << std::setw(2) << minute << " "
               << std::setw(2) << target.tm_mday << "/"
               << std::setw(2) << (target.tm_mon + 1) << "/"
               << (target.tm_year + 1900);
            out_reminder.display_datetime = ss.str();
            out_reminder.status = ReminderStatus::PENDING;

            out_clean_text = input_text;
            out_clean_text.erase(m.position(), m.length());
            out_clean_text = Trim(out_clean_text);
            return true;
        }
    }

    out_clean_text = input_text;
    return false;
}

static std::string ExtractBalancedDiv(const std::string& html, size_t start_pos, size_t& out_end) {
    size_t pos = start_pos;
    int depth = 0;
    while (pos < html.size()) {
        size_t next_open = html.find("<div", pos);
        size_t next_close = html.find("</div>", pos);
        if (next_close == std::string::npos) {
            out_end = html.size();
            return html.substr(start_pos);
        }
        if (next_open != std::string::npos && next_open < next_close) {
            char after = (next_open + 4 < html.size()) ? html[next_open + 4] : '\0';
            if (after == ' ' || after == '>' || after == '\t' || after == '\n' || after == '\r') {
                depth++;
            }
            pos = next_open + 4;
        } else {
            depth--;
            pos = next_close + 6;
            if (depth <= 0) {
                out_end = pos;
                return html.substr(start_pos, out_end - start_pos);
            }
        }
    }
    out_end = html.size();
    return html.substr(start_pos);
}

std::string MarkdownEngine::SerializeToMarkdown(const std::string& title, const std::string& body_html) {
    std::ostringstream md;

    // Tiền xử lý: loại bỏ các container wrapper div và nút helper runtime để thẻ table và các block đứng độc lập
    std::string clean_html = body_html;
    // Chuyển từng .block-toggle (có div con lồng nhau) thành thẻ phẳng <notetoggle> trước khi chạy block_regex
    {
        std::regex toggle_open_r("<div[^>]*class=[\"'][^\"']*\\bblock-toggle\\b[^\"']*[\"'][^>]*>", std::regex::icase);
        std::smatch tm;
        std::string rebuilt;
        size_t cursor = 0;
        while (std::regex_search(clean_html.cbegin() + cursor, clean_html.cend(), tm, toggle_open_r)) {
            size_t match_start = cursor + static_cast<size_t>(tm.position());
            rebuilt.append(clean_html, cursor, match_start - cursor);
            size_t block_end = match_start;
            std::string block_html = ExtractBalancedDiv(clean_html, match_start, block_end);

            std::string open_tag = tm[0].str();
            bool is_open = (open_tag.find("data-open=\"false\"") == std::string::npos &&
                            open_tag.find("data-open='false'") == std::string::npos &&
                            (open_tag.find("data-open=\"true\"") != std::string::npos || open_tag.find(" open") != std::string::npos));

            std::string t_title;
            std::regex sum_r("<div[^>]*class=[\"'][^\"']*\\btoggle-summary\\b[^\"']*[\"'][^>]*>", std::regex::icase);
            std::smatch sm;
            if (std::regex_search(block_html, sm, sum_r)) {
                size_t sum_end = 0;
                std::string sum_div = ExtractBalancedDiv(block_html, static_cast<size_t>(sm.position()), sum_end);
                size_t gt = sum_div.find('>');
                if (gt != std::string::npos && sum_div.size() >= gt + 7) {
                    std::string sum_inner = sum_div.substr(gt + 1, sum_div.size() - gt - 7);
                    t_title = Trim(UnescapeHtml(StripHtmlTags(sum_inner)));
                }
            }

            std::string t_body_md;
            std::regex body_r("<div[^>]*class=[\"'][^\"']*\\btoggle-body\\b[^\"']*[\"'][^>]*>", std::regex::icase);
            std::smatch bm;
            if (std::regex_search(block_html, bm, body_r)) {
                size_t body_end = 0;
                std::string body_div = ExtractBalancedDiv(block_html, static_cast<size_t>(bm.position()), body_end);
                size_t gt = body_div.find('>');
                if (gt != std::string::npos && body_div.size() >= gt + 7) {
                    std::string body_inner = body_div.substr(gt + 1, body_div.size() - gt - 7);
                    t_body_md = SerializeToMarkdown("", body_inner);
                    while (!t_body_md.empty() && (t_body_md.back() == '\n' || t_body_md.back() == '\r')) {
                        t_body_md.pop_back();
                    }
                }
            }

            rebuilt += "<notetoggle data-open=\"" + std::string(is_open ? "open" : "closed") + "\" data-title=\"" + EscapeHtml(t_title) + "\">" + EscapeHtml(t_body_md) + "</notetoggle>";
            cursor = block_end;
        }
        rebuilt.append(clean_html, cursor, clean_html.size() - cursor);
        clean_html = std::move(rebuilt);
    }

    clean_html = std::regex_replace(clean_html, std::regex("<div[^>]*class=[\"'][^\"']*table-wrapper[^\"']*[\"'][^>]*>", std::regex::icase), "");
    clean_html = std::regex_replace(clean_html, std::regex("<div[^>]*class=[\"'][^\"']*col-resizer[^\"']*[\"'][^>]*></div>", std::regex::icase), "");
    clean_html = std::regex_replace(clean_html, std::regex("<button[^>]*class=[\"'][^\"']*tbl-btn-add-[^\"']*[\"'][^>]*>.*?</button>", std::regex::icase), "");
    clean_html = std::regex_replace(clean_html, std::regex("<div[^>]*class=[\"'][^\"']*code-header[^\"']*[\"'][^>]*>[\\s\\S]*?</div>", std::regex::icase), "");
    clean_html = std::regex_replace(clean_html, std::regex("<div[^>]*class=[\"'][^\"']*block-code[^\"']*[\"'][^>]*>", std::regex::icase), "");
    clean_html = std::regex_replace(clean_html, std::regex("<div[^>]*class=[\"'][^\"']*drawing-card-bar[^\"']*[\"'][^>]*>[\\s\\S]*?</div>", std::regex::icase), "");

    // Phân tích các khối dòng theo thứ tự: notetoggle, table, pre/code, ul, ol, li, h1-h3, blockquote, hr, img, p, div
    std::regex block_regex("<(notetoggle|table|pre|ul|ol|li|p|div|h1|h2|h3|blockquote)([^>]*)>([\\s\\S]*?)</\\1>|<(img|hr)([^>]*)>", std::regex::icase);
    std::sregex_iterator begin(clean_html.begin(), clean_html.end(), block_regex);
    std::sregex_iterator end;

    if (begin == end) {
        std::string raw = UnescapeHtml(StripHtmlTags(clean_html));
        return Trim(raw);
    }

    for (std::sregex_iterator i = begin; i != end; ++i) {
        std::smatch match = *i;
        std::string tag_name = match[1].matched ? match[1].str() : match[4].str();
        std::string tag_attrs = match[2].matched ? match[2].str() : match[5].str();
        std::string inner = match[3].matched ? match[3].str() : "";

        std::string tag_lower = tag_name;
        std::transform(tag_lower.begin(), tag_lower.end(), tag_lower.begin(), ::tolower);

        // 0.01. Toggle Block (<notetoggle>)
        if (tag_lower == "notetoggle") {
            std::string state = "open";
            std::regex open_r("data-open=[\"']([^\"']*)[\"']", std::regex::icase);
            std::regex title_r("data-title=[\"']([^\"']*)[\"']", std::regex::icase);
            std::smatch om, tm;
            if (std::regex_search(tag_attrs, om, open_r)) {
                state = (om[1].str() == "closed") ? "closed" : "open";
            }
            std::string t_title = "";
            if (std::regex_search(tag_attrs, tm, title_r)) {
                t_title = UnescapeHtml(tm[1].str());
            }
            std::string t_body = UnescapeHtml(inner);
            md << ":::toggle [" << state << "] " << t_title << "\n";
            if (!t_body.empty()) {
                md << t_body << "\n";
            }
            md << ":::\n";
            continue;
        }

        // 0.02. Callout Block (.block-callout)
        if (tag_attrs.find("block-callout") != std::string::npos) {
            std::string body = inner;
            body = std::regex_replace(body, std::regex("<button[^>]*class=[\"'][^\"']*callout-icon-btn[^\"']*[\"'][^>]*>[\\s\\S]*?</button>", std::regex::icase), "");
            std::string clean_txt = Trim(SerializeInlineHtml(body));
            md << "> [!NOTE]\n> " << clean_txt << "\n";
            continue;
        }

        // 0.05. Drawing Canvas Block (.block-drawing)
        if (tag_attrs.find("block-drawing") != std::string::npos) {
            std::regex asset_attr_regex("data-asset-src=[\"']([^\"']+)[\"']", std::regex::icase);
            std::regex strokes_attr_regex("data-strokes-b64=[\"']([^\"']*)[\"']", std::regex::icase);
            std::regex style_w_regex("width:\\s*([^;\"'\\s]+)", std::regex::icase);
            std::smatch am, sm, wm;
            std::string asset_src = "";
            std::string draw_ctx = tag_attrs + " " + inner;
            if (std::regex_search(draw_ctx, am, asset_attr_regex)) asset_src = am[1].str();
            std::string strokes_b64 = "";
            if (std::regex_search(tag_attrs, sm, strokes_attr_regex)) strokes_b64 = sm[1].str();
            std::string width_val = "100%";
            if (std::regex_search(inner, wm, style_w_regex)) width_val = wm[1].str();
            if (!asset_src.empty()) {
                if (!strokes_b64.empty()) {
                    md << "![drawing|" << width_val << "|" << strokes_b64 << "](" << asset_src << ")\n";
                } else {
                    md << "![drawing|" << width_val << "](" << asset_src << ")\n";
                }
            }
            continue;
        }

        // 0.1. Code Block (.block-code hoặc <pre>)
        if (tag_lower == "pre" || tag_attrs.find("block-code") != std::string::npos) {
            std::string lang = "";
            std::regex lang_r(R"(data-lang=[\"']([^\"']*)[\"'])", std::regex::icase);
            std::smatch lm;
            if (std::regex_search(tag_attrs, lm, lang_r)) lang = lm[1].str();
            std::string code_body = inner;
            std::regex pre_code_r("<code[^>]*>([\\s\\S]*?)</code>", std::regex::icase);
            std::smatch cm;
            if (std::regex_search(code_body, cm, pre_code_r)) {
                code_body = cm[1].str();
            }
            code_body = std::regex_replace(code_body, std::regex("<br\\s*/?>", std::regex::icase), "\n");
            code_body = std::regex_replace(code_body, std::regex("</(div|p)>", std::regex::icase), "\n");
            code_body = UnescapeHtml(StripHtmlTags(code_body));
            while (!code_body.empty() && (code_body.back() == '\n' || code_body.back() == '\r')) code_body.pop_back();
            md << "```" << lang << "\n" << code_body << "\n```\n";
            continue;
        }

        // 0. Bảng biểu (Table)
        if (tag_lower == "table") {
            std::string tbl = "<table" + tag_attrs + ">" + inner + "</table>";
            tbl = std::regex_replace(tbl, std::regex("contenteditable=[\"'][^\"']*[\"']", std::regex::icase), "");
            tbl = std::regex_replace(tbl, std::regex("<div[^>]*class=[\"'][^\"']*(col-resizer|tbl-btn-add-col|tbl-btn-add-row)[^\"']*[\"'][^>]*></div>", std::regex::icase), "");
            tbl = std::regex_replace(tbl, std::regex("<button[^>]*class=[\"'][^\"']*note-link-edit-btn[^\"']*[\"'][^>]*>[\\s\\S]*?</button>", std::regex::icase), "");
            tbl = std::regex_replace(tbl, std::regex("<span[^>]*class=[\"'][^\"']*note-link-wrap[^\"']*[\"'][^>]*data-title=[\"']([^\"']*)[\"'][^>]*data-url=[\"']([^\"']*)[\"'][^>]*>[\\s\\S]*?</span>", std::regex::icase), "<a class=\"note-link\" href=\"$2\">$1</a>");
            tbl = std::regex_replace(tbl, std::regex("<span[^>]*class=[\"'][^\"']*note-link-wrap[^\"']*[\"'][^>]*data-url=[\"']([^\"']*)[\"'][^>]*data-title=[\"']([^\"']*)[\"'][^>]*>[\\s\\S]*?</span>", std::regex::icase), "<a class=\"note-link\" href=\"$1\">$2</a>");
            md << Trim(tbl) << "\n";
            continue;
        }

        // 0.5. Link Bookmark ([hiển thị](link url))
        if (tag_attrs.find("note-link-wrap") != std::string::npos || inner.find("note-link-wrap") != std::string::npos ||
            tag_attrs.find("link-card") != std::string::npos || inner.find("link-card") != std::string::npos) {
            std::regex title_regex(R"(data-title=[\"']([^\"']*)[\"'])", std::regex::icase);
            std::regex url_regex(R"(data-url=[\"']([^\"']*)[\"'])", std::regex::icase);
            std::smatch tm, um;
            std::string card_search = tag_attrs + " " + inner;
            std::string card_title = "";
            std::string card_url = "";
            if (std::regex_search(card_search, tm, title_regex)) card_title = tm[1].str();
            if (std::regex_search(card_search, um, url_regex)) card_url = um[1].str();

            if (!card_url.empty()) {
                if (card_title.empty()) card_title = card_url;
                md << "[" << UnescapeHtml(card_title) << "](" << UnescapeHtml(card_url) << ")\n";
                continue;
            }
        }

        // 0.6. Danh sách không thứ tự (ul / bullet list)
        if (tag_lower == "ul") {
            std::regex li_regex("<li[^>]*>([\\s\\S]*?)</li>", std::regex::icase);
            std::sregex_iterator li_it(inner.begin(), inner.end(), li_regex);
            std::sregex_iterator li_end;
            for (; li_it != li_end; ++li_it) {
                std::string li_inner = (*li_it)[1].str();
                std::string li_text = SerializeInlineHtml(li_inner);
                if (!Trim(li_text).empty()) {
                    md << "- " << Trim(li_text) << "\n";
                }
            }
            continue;
        }

        // 0.7. Danh sách có thứ tự (ol / numbered list)
        if (tag_lower == "ol") {
            std::regex li_regex("<li[^>]*>([\\s\\S]*?)</li>", std::regex::icase);
            std::sregex_iterator li_it(inner.begin(), inner.end(), li_regex);
            std::sregex_iterator li_end;
            int num = 1;
            for (; li_it != li_end; ++li_it) {
                std::string li_inner = (*li_it)[1].str();
                std::string li_text = SerializeInlineHtml(li_inner);
                if (!Trim(li_text).empty()) {
                    md << std::to_string(num++) << ". " << Trim(li_text) << "\n";
                }
            }
            continue;
        }

        // 0.8. Thẻ li đứng riêng lẻ
        if (tag_lower == "li") {
            std::string li_text = SerializeInlineHtml(inner);
            if (!Trim(li_text).empty()) {
                md << "- " << Trim(li_text) << "\n";
            }
            continue;
        }

        // 1. Headings
        if (tag_lower == "h1") {
            md << "# " << Trim(SerializeInlineHtml(inner)) << "\n";
            continue;
        }
        if (tag_lower == "h2") {
            md << "## " << Trim(SerializeInlineHtml(inner)) << "\n";
            continue;
        }
        if (tag_lower == "h3") {
            md << "### " << Trim(SerializeInlineHtml(inner)) << "\n";
            continue;
        }
        if (tag_lower == "blockquote") {
            md << "> " << Trim(SerializeInlineHtml(inner)) << "\n";
            continue;
        }
        if (tag_lower == "hr") {
            md << "---\n";
            continue;
        }

        // 2. Thẻ <img> độc lập
        if (tag_lower == "img") {
            std::regex src_regex("src=[\"']([^\"']+)[\"']", std::regex::icase);
            std::smatch src_match;
            std::string src = "";
            if (std::regex_search(tag_attrs, src_match, src_regex)) {
                src = src_match[1].str();
            }
            std::regex asset_attr_regex("data-asset-src=[\"']([^\"']+)[\"']", std::regex::icase);
            std::smatch asset_match;
            if (std::regex_search(tag_attrs, asset_match, asset_attr_regex)) {
                src = asset_match[1].str();
            }

            std::string prefix = "https://notelocal.app/";
            if (src.rfind(prefix, 0) == 0) {
                src = src.substr(prefix.length());
            } else if (src.rfind("/assets/", 0) == 0) {
                src = src.substr(1);
            }

            std::string width_val = "";
            std::regex style_w_regex("width:\\s*([^;\"'\\s]+)", std::regex::icase);
            std::smatch w_match;
            if (std::regex_search(tag_attrs, w_match, style_w_regex)) {
                width_val = w_match[1].str();
            }

            if (!width_val.empty() && width_val != "100%") {
                md << "![image|" << width_val << "](" << src << ")\n";
            } else {
                md << "![image](" << src << ")\n";
            }
            continue;
        }

        // 3. Kiểm tra xem bên trong <p> hoặc <div> có <img> không
        std::regex img_regex("<img([^>]*)src=[\"']([^\"']+)[\"']([^>]*)>", std::regex::icase);
        std::smatch img_match;
        if (std::regex_search(inner, img_match, img_regex)) {
            std::string before_src = img_match[1].str();
            std::string src = img_match[2].str();
            std::string after_src = img_match[3].str();
            std::string all_attrs = before_src + " " + after_src;

            std::regex asset_attr_regex("data-asset-src=[\"']([^\"']+)[\"']", std::regex::icase);
            std::smatch asset_match;
            if (std::regex_search(all_attrs, asset_match, asset_attr_regex)) {
                src = asset_match[1].str();
            }

            std::string prefix = "https://notelocal.app/";
            if (src.rfind(prefix, 0) == 0) {
                src = src.substr(prefix.length());
            } else if (src.rfind("/assets/", 0) == 0) {
                src = src.substr(1);
            }

            std::string width_val = "";
            std::regex style_w_regex("width:\\s*([^;\"'\\s]+)", std::regex::icase);
            std::smatch w_match;
            if (std::regex_search(all_attrs, w_match, style_w_regex)) {
                width_val = w_match[1].str();
            }

            if (!width_val.empty() && width_val != "100%") {
                md << "![image|" << width_val << "](" << src << ")\n";
            } else {
                md << "![image](" << src << ")\n";
            }
            continue;
        }

        // 4. Kiểm tra xem có chứa checkbox <input type="checkbox"
        std::regex check_regex("<input[^>]*type=[\"']checkbox[\"']([^>]*)>", std::regex::icase);
        std::smatch check_match;
        if (std::regex_search(inner, check_match, check_regex)) {
            std::string check_attrs = check_match[1].str();
            bool is_checked = (check_attrs.find("checked") != std::string::npos);
            
            // Trích xuất reminder badge nếu có trong inner
            std::string reminder_token = "";
            std::regex badge_regex("class=[\"'][^\"']*reminder-badge[^\"']*[\"'][^>]*data-display=[\"']([^\"']+)[\"']", std::regex::icase);
            std::smatch badge_match;
            if (std::regex_search(inner, badge_match, badge_regex)) {
                reminder_token = " @" + badge_match[1].str();
            }

            // Trích xuất văn bản task: Ưu tiên lấy từ <span class="todo-text">...</span>
            std::regex todo_text_regex("<span[^>]*class=[\"'][^\"']*todo-text[^\"']*[\"'][^>]*>(.*?)</span>", std::regex::icase);
            std::smatch text_match;
            std::string text = "";
            if (std::regex_search(inner, text_match, todo_text_regex)) {
                text = UnescapeHtml(StripHtmlTags(text_match[1].str()));
            } else {
                // Loại bỏ button và badge trước khi strip tags để không dính text thừa
                std::string clean_inner = std::regex_replace(inner, std::regex("<(span|button)[^>]*class=[\"'][^\"']*(reminder-badge|todo-reminder-btn)[^\"']*[\"'][^>]*>.*?</\\1>", std::regex::icase), "");
                text = UnescapeHtml(StripHtmlTags(clean_inner));
            }
            text = Trim(text);
            
            // Tránh lặp lại token reminder nếu trong text đã có
            ReminderSchedule dummy;
            std::string clean_body;
            if (ParseReminderSchedule(text, dummy, clean_body)) {
                text = clean_body;
            }

            md << (is_checked ? "- [x] " : "- [ ] ") << text << reminder_token << "\n";
            continue;
        }

        // 5. Dòng text thường
        std::string text = SerializeInlineHtml(inner);
        if (inner.find("<br") != std::string::npos && Trim(text).empty()) {
            md << "\n";
        } else {
            md << Trim(text) << "\n";
        }
    }

    return md.str();
}

std::string MarkdownEngine::ParseToHtml(const std::string& markdown_text) {
    std::istringstream stream(markdown_text);
    std::ostringstream html;
    std::string line;

    while (std::getline(stream, line)) {
        if (!line.empty() && line.back() == '\r') {
            line.pop_back();
        }

        std::string trimmed = Trim(line);
        if (trimmed.empty()) {
            html << "<p><br></p>";
            continue;
        }

        // 0.0.0. Toggle Block (:::toggle [open|closed] Tiêu đề ... :::)
        if (trimmed.rfind(":::toggle", 0) == 0) {
            std::string rest = Trim(trimmed.substr(9));
            bool is_open = true;
            if (rest.rfind("[closed]", 0) == 0) {
                is_open = false;
                rest = Trim(rest.substr(8));
            } else if (rest.rfind("[open]", 0) == 0) {
                is_open = true;
                rest = Trim(rest.substr(6));
            }

            std::ostringstream inner_buf;
            bool first_inner = true;
            bool in_fence = false;
            while (std::getline(stream, line)) {
                if (!line.empty() && line.back() == '\r') line.pop_back();
                std::string tline = Trim(line);
                if (tline.rfind("```", 0) == 0) in_fence = !in_fence;
                if (!in_fence && tline == ":::") break;
                if (!first_inner) inner_buf << "\n";
                inner_buf << line;
                first_inner = false;
            }
            std::string inner_md = inner_buf.str();
            std::string body_html = Trim(inner_md).empty() ? "<p><br></p>" : ParseToHtml(inner_md);
            std::string safe_title = EscapeHtml(rest);
            std::string state_attr = is_open ? "true" : "false";
            std::string state_class = is_open ? " open" : "";

            html << "<div class=\"block-toggle" << state_class << "\" contenteditable=\"false\" data-open=\"" << state_attr << "\">"
                 << "<div class=\"toggle-header\">"
                 << "<button type=\"button\" class=\"toggle-arrow-btn\" title=\"Đóng/Mở nội dung\" aria-expanded=\"" << state_attr << "\">"
                 << "<span class=\"toggle-arrow-icon\"><svg viewBox=\"0 0 12 12\" aria-hidden=\"true\"><path d=\"M3.5 2.25L9.5 6L3.5 9.75Z\" fill=\"currentColor\"/></svg></span></button>"
                 << "<div class=\"toggle-summary\" contenteditable=\"true\" data-placeholder=\"Tiêu đề mục thu gọn...\">"
                 << (safe_title.empty() ? "<br>" : safe_title) << "</div>"
                 << "</div>"
                 << "<div class=\"toggle-body\" contenteditable=\"true\" data-placeholder=\"Viết nội dung bên trong...\">"
                 << body_html
                 << "</div>"
                 << "</div>";
            continue;
        }

        // 0.0. Fenced Code Block (```lang ... ```)
        if (trimmed.rfind("```", 0) == 0) {
            std::string lang = Trim(trimmed.substr(3));
            if (lang.empty()) lang = "text";
            std::ostringstream code_buf;
            bool first_line = true;
            while (std::getline(stream, line)) {
                if (!line.empty() && line.back() == '\r') line.pop_back();
                if (Trim(line).rfind("```", 0) == 0) break;
                if (!first_line) code_buf << "\n";
                code_buf << line;
                first_line = false;
            }
            std::string safe_lang = EscapeHtml(lang);
            std::string safe_code = EscapeHtml(code_buf.str());
            html << "<div class=\"block-code\" contenteditable=\"false\" data-lang=\"" << safe_lang << "\">"
                 << "<div class=\"code-header\">"
                 << "<span class=\"code-lang-badge\">" << safe_lang << "</span>"
                 << "<button type=\"button\" class=\"code-copy-btn\" title=\"Sao chép mã\">Copy</button>"
                 << "</div>"
                 << "<pre data-lang=\"" << safe_lang << "\"><code contenteditable=\"true\" spellcheck=\"false\">" << (safe_code.empty() ? "<br>" : safe_code) << "</code></pre>"
                 << "</div>";
            continue;
        }

        // 0.1. HTML Table Block (<table...)
        if (trimmed.rfind("<table", 0) == 0 || trimmed.rfind("<div class=\"table-wrapper\"", 0) == 0) {
            std::string table_block = trimmed;
            while (table_block.find("</table>") == std::string::npos && std::getline(stream, line)) {
                if (!line.empty() && line.back() == '\r') line.pop_back();
                table_block += " " + Trim(line);
            }

            // Trích xuất thẻ table chính
            std::regex extract_tbl("<table[^>]*>[\\s\\S]*?</table>", std::regex::icase);
            std::smatch tbl_m;
            std::string table_tag = table_block;
            if (std::regex_search(table_block, tbl_m, extract_tbl)) {
                table_tag = tbl_m[0].str();
            }

            // Dọn dẹp các thẻ lỗi/hỏng cấu trúc table nếu có
            table_tag = std::regex_replace(table_tag, std::regex("<th\\s+ead=\"\"[^>]*>.*?</th>", std::regex::icase), "");
            table_tag = std::regex_replace(table_tag, std::regex("<th\\s+contenteditable=\"true\"\\s*ead=\"\"[^>]*>.*?</th>", std::regex::icase), "");
            table_tag = std::regex_replace(table_tag, std::regex("</?thead[^>]*>", std::regex::icase), "");

            // Sửa lỗi nếu có thẻ p nằm trực tiếp trong tr để đảm bảo cấu trúc table luôn hợp lệ
            table_tag = std::regex_replace(table_tag, std::regex("<p><br\\s*/?></p>", std::regex::icase), "");
            table_tag = std::regex_replace(table_tag, std::regex("<tr>\\s*<p>", std::regex::icase), "<tr><td>");
            table_tag = std::regex_replace(table_tag, std::regex("</p>\\s*<td>", std::regex::icase), "</td><td>");
            table_tag = std::regex_replace(table_tag, std::regex("</p>\\s*</tr>", std::regex::icase), "</td></tr>");

            // Đảm bảo th và td có contenteditable="true" (sử dụng ranh giới từ để không chạm vào thẻ khác)
            table_tag = std::regex_replace(table_tag, std::regex("<th(?=[\\s>])(?![^>]*contenteditable)", std::regex::icase), "<th contenteditable=\"true\"");
            table_tag = std::regex_replace(table_tag, std::regex("<td(?=[\\s>])(?![^>]*contenteditable)", std::regex::icase), "<td contenteditable=\"true\"");

            // Đảm bảo th có thanh kéo col-resizer
            if (table_tag.find("col-resizer") == std::string::npos) {
                table_tag = std::regex_replace(table_tag, std::regex("</th>", std::regex::icase), "<div class=\"col-resizer\" contenteditable=\"false\"></div></th>");
            }

            html << "<div class=\"table-wrapper\" contenteditable=\"false\">" << table_tag;
            html << "<button type=\"button\" class=\"tbl-btn-add-col\" title=\"Thêm cột mới\">+</button>";
            html << "<button type=\"button\" class=\"tbl-btn-add-row\" title=\"Thêm hàng mới\">+</button>";
            html << "</div>";
            continue;
        }

        // 0.2. GFM Markdown Pipe Table: | Cột 1 | Cột 2 | ...
        if (trimmed.length() >= 3 && trimmed.front() == '|' && trimmed.back() == '|') {
            std::vector<std::string> tbl_lines;
            tbl_lines.push_back(trimmed);
            while (stream.peek() != EOF) {
                std::streampos pos = stream.tellg();
                std::string nline;
                if (!std::getline(stream, nline)) break;
                if (!nline.empty() && nline.back() == '\r') nline.pop_back();
                std::string ntrimmed = Trim(nline);
                if (ntrimmed.length() >= 3 && ntrimmed.front() == '|' && ntrimmed.back() == '|') {
                    tbl_lines.push_back(ntrimmed);
                } else {
                    stream.seekg(pos);
                    break;
                }
            }

            if (tbl_lines.size() >= 2 && tbl_lines[1].find("---") != std::string::npos) {
                auto split_pipe = [](const std::string& row) -> std::vector<std::string> {
                    std::vector<std::string> cells;
                    std::string cur = "";
                    for (size_t idx = 1; idx < row.length(); ++idx) {
                        if (row[idx] == '|') {
                            cells.push_back(Trim(cur));
                            cur = "";
                        } else {
                            cur += row[idx];
                        }
                    }
                    return cells;
                };

                auto format_cell_html = [](const std::string& raw) -> std::string {
                    std::string safe = EscapeHtml(raw);
                    safe = std::regex_replace(safe, std::regex("&lt;br\\s*/?&gt;", std::regex::icase), "<br>");
                    return safe;
                };

                auto headers = split_pipe(tbl_lines[0]);
                html << "<div class=\"table-wrapper\" contenteditable=\"false\"><table class=\"note-table\">";
                html << "<colgroup>";
                for (size_t c = 0; c < headers.size(); ++c) {
                    html << "<col style=\"width: 120px;\">";
                }
                html << "</colgroup>";
                html << "<thead><tr>";
                for (const auto& h : headers) {
                    html << "<th contenteditable=\"true\">" << format_cell_html(h) << "<div class=\"col-resizer\" contenteditable=\"false\"></div></th>";
                }
                html << "</tr></thead><tbody>";
                for (size_t r = 2; r < tbl_lines.size(); ++r) {
                    auto cells = split_pipe(tbl_lines[r]);
                    html << "<tr>";
                    for (size_t c = 0; c < headers.size(); ++c) {
                        std::string val = (c < cells.size()) ? cells[c] : "";
                        html << "<td contenteditable=\"true\">" << format_cell_html(val) << "</td>";
                    }
                    html << "</tr>";
                }
                html << "</tbody></table>";
                html << "<button type=\"button\" class=\"tbl-btn-add-col\" title=\"Thêm cột mới\">+</button>";
                html << "<button type=\"button\" class=\"tbl-btn-add-row\" title=\"Thêm hàng mới\">+</button>";
                html << "</div>";
                continue;
            }
        }

        // 0.3. Link HTML directly (<span class="note-link-wrap"...)
        if (trimmed.rfind("<p><span class=\"note-link-wrap\"", 0) == 0 || trimmed.rfind("<span class=\"note-link-wrap\"", 0) == 0 || trimmed.rfind("<div class=\"link-card\"", 0) == 0) {
            html << trimmed;
            continue;
        }

        // 0.4. Link standalone: [title](url) hoặc http(s)://...
        std::regex standalone_link_r(R"(^(?:\[([^\]]*)\]\((https?:\/\/[^\s\)]+)\)|(https?:\/\/[^\s]+))$)", std::regex::icase);
        std::smatch slm;
        if (std::regex_match(trimmed, slm, standalone_link_r)) {
            std::string title = "";
            std::string url = "";
            if (slm[1].matched && slm[2].matched) {
                title = slm[1].str();
                url = slm[2].str();
            } else if (slm[3].matched) {
                url = slm[3].str();
                title = url;
            }
            title = Trim(title);
            url = Trim(url);
            if (title.empty()) title = url;
            if (!url.empty()) {
                std::string safe_title = EscapeHtml(title);
                std::string safe_url = EscapeHtml(url);
                html << "<p><span class=\"note-link-wrap\" contenteditable=\"false\" data-title=\"" << safe_title 
                     << "\" data-url=\"" << safe_url << "\">"
                     << "<a class=\"note-link\" title=\"Nhấp để mở: " << safe_url << "\">"
                     << safe_title << "</a>"
                     << "<button type=\"button\" class=\"note-link-edit-btn\" title=\"Chỉnh sửa liên kết\">"
                     << "<svg class=\"lucide-pencil\" xmlns=\"http://www.w3.org/2000/svg\" width=\"12\" height=\"12\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z\"></path><path d=\"m15 5 4 4\"></path></svg>"
                     << "</button></span></p>";
                continue;
            }
        }

        // Headings: #, ##, ###
        if (trimmed.rfind("### ", 0) == 0) {
            html << "<h3>" << RenderInlineMarkdown(trimmed.substr(4)) << "</h3>";
            continue;
        }
        if (trimmed.rfind("## ", 0) == 0) {
            html << "<h2>" << RenderInlineMarkdown(trimmed.substr(3)) << "</h2>";
            continue;
        }
        if (trimmed.rfind("# ", 0) == 0) {
            html << "<h1>" << RenderInlineMarkdown(trimmed.substr(2)) << "</h1>";
            continue;
        }

        // Notion Callout shortcut: !> text
        if (trimmed.rfind("!> ", 0) == 0) {
            std::string callout_text = Trim(trimmed.substr(3));
            html << "<div class=\"block-callout\" style=\"background:rgba(56,189,248,0.08); border-left:3px solid #38bdf8; border-radius:6px; padding:10px 14px; margin:8px 0; font-size:14px; color:#e2e8f0; display:flex; align-items:center; gap:8px;\">"
                 << "<button type=\"button\" class=\"callout-icon-btn\" title=\"Đổi biểu tượng\">💡</button><span class=\"callout-text\" contenteditable=\"true\">" << RenderInlineMarkdown(callout_text.empty() ? "Ghi chú lưu ý..." : callout_text) << "</span></div>";
            continue;
        }

        // Blockquotes & Legacy Link Bookmarks: >
        if (trimmed.rfind(">", 0) == 0) {
            std::string bq_content = Trim(trimmed.substr(1));
            // Tương thích ngược: chỉ chuyển thành bookmark nếu toàn bộ nội dung dòng trích dẫn là một link
            std::regex legacy_link_r(R"(^(?:\[([^\]]*)\][<\(]([^>\)]+)[>\)]|<([^>]+)>|(https?:\/\/[^\s]+))$)", std::regex::icase);
            std::smatch lm;
            if (std::regex_match(bq_content, lm, legacy_link_r)) {
                std::string title = "";
                std::string url = "";
                if (lm[1].matched && lm[2].matched) {
                    title = lm[1].str();
                    url = lm[2].str();
                } else if (lm[3].matched) {
                    url = lm[3].str();
                    title = url;
                } else if (lm[4].matched) {
                    url = lm[4].str();
                    title = url;
                }
                title = Trim(title);
                url = Trim(url);
                if (title.empty()) title = url;
                if (!url.empty()) {
                    std::string safe_title = EscapeHtml(title);
                    std::string safe_url = EscapeHtml(url);
                    html << "<p><span class=\"note-link-wrap\" contenteditable=\"false\" data-title=\"" << safe_title 
                         << "\" data-url=\"" << safe_url << "\">"
                         << "<a class=\"note-link\" title=\"Nhấp để mở: " << safe_url << "\">"
                         << safe_title << "</a>"
                         << "<button type=\"button\" class=\"note-link-edit-btn\" title=\"Chỉnh sửa liên kết\">"
                         << "<svg class=\"lucide-pencil\" xmlns=\"http://www.w3.org/2000/svg\" width=\"12\" height=\"12\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><path d=\"M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z\"></path><path d=\"m15 5 4 4\"></path></svg>"
                         << "</button></span></p>";
                    continue;
                }
            }

            // GitHub-style Callout: > [!NOTE]\n> text
            if (bq_content == "[!NOTE]" || bq_content == "[!TIP]" || bq_content == "[!IMPORTANT]" || bq_content == "[!WARNING]") {
                std::string callout_text = "";
                if (stream.peek() != EOF) {
                    std::streampos pos = stream.tellg();
                    std::string nline;
                    if (std::getline(stream, nline)) {
                        if (!nline.empty() && nline.back() == '\r') nline.pop_back();
                        std::string ntrimmed = Trim(nline);
                        if (ntrimmed.rfind(">", 0) == 0) {
                            callout_text = Trim(ntrimmed.substr(1));
                        } else {
                            stream.seekg(pos);
                        }
                    }
                }
                html << "<div class=\"block-callout\" style=\"background:rgba(56,189,248,0.08); border-left:3px solid #38bdf8; border-radius:6px; padding:10px 14px; margin:8px 0; font-size:14px; color:#e2e8f0; display:flex; align-items:center; gap:8px;\">"
                     << "<button type=\"button\" class=\"callout-icon-btn\" title=\"Đổi biểu tượng\">💡</button><span class=\"callout-text\" contenteditable=\"true\">" << RenderInlineMarkdown(callout_text.empty() ? "Ghi chú lưu ý..." : callout_text) << "</span></div>";
                continue;
            }

            // Normal Blockquote
            html << "<blockquote>" << RenderInlineMarkdown(bq_content) << "</blockquote>";
            continue;
        }

        // Horizontal rule: --- or ***
        if (trimmed == "---" || trimmed == "***") {
            html << "<hr>";
            continue;
        }

        // Todo Checked
        if (trimmed.rfind("- [x] ", 0) == 0 || trimmed.rfind("- [X] ", 0) == 0) {
            std::string text = trimmed.substr(6);
            ReminderSchedule reminder;
            std::string clean_text;
            std::string badge_html = "";
            if (ParseReminderSchedule(text, reminder, clean_text)) {
                text = clean_text;
                badge_html = " <span class=\"reminder-badge completed\" data-timestamp=\"" + 
                             std::to_string(reminder.target_timestamp) + "\" data-display=\"" + 
                             reminder.display_datetime + "\">⏱ " + 
                             reminder.display_datetime + "</span>";
            }
            html << "<div class=\"todo-item\"><input type=\"checkbox\" class=\"todo-check\" checked><span class=\"todo-text\" contenteditable=\"true\">"
                 << EscapeHtml(text) << "</span>" << badge_html << "<button type=\"button\" class=\"todo-reminder-btn\" title=\"Hẹn giờ nhắc việc\"><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"13\" height=\"13\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><polyline points=\"12 6 12 12 16 14\"/></svg></button></div>";
            continue;
        }

        // Todo Unchecked
        if (trimmed.rfind("- [ ] ", 0) == 0) {
            std::string text = trimmed.substr(6);
            ReminderSchedule reminder;
            std::string clean_text;
            std::string badge_html = "";
            if (ParseReminderSchedule(text, reminder, clean_text)) {
                text = clean_text;
                std::string overdue_class = (reminder.status == ReminderStatus::OVERDUE) ? " overdue" : "";
                badge_html = " <span class=\"reminder-badge" + overdue_class + "\" data-timestamp=\"" + 
                             std::to_string(reminder.target_timestamp) + "\" data-display=\"" + 
                             reminder.display_datetime + "\">⏱ " + 
                             reminder.display_datetime + "</span>";
            }
            html << "<div class=\"todo-item\"><input type=\"checkbox\" class=\"todo-check\"><span class=\"todo-text\" contenteditable=\"true\">"
                 << EscapeHtml(text) << "</span>" << badge_html << "<button type=\"button\" class=\"todo-reminder-btn\" title=\"Hẹn giờ nhắc việc\"><svg xmlns=\"http://www.w3.org/2000/svg\" width=\"13\" height=\"13\" viewBox=\"0 0 24 24\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\" stroke-linejoin=\"round\"><circle cx=\"12\" cy=\"12\" r=\"10\"/><polyline points=\"12 6 12 12 16 14\"/></svg></button></div>";
            continue;
        }

        // Bullet List (- or *)
        if ((trimmed.rfind("- ", 0) == 0 || trimmed.rfind("* ", 0) == 0) &&
            trimmed.rfind("- [", 0) != 0 && trimmed.rfind("* [", 0) != 0) {
            std::string text = Trim(trimmed.substr(2));
            html << "<ul><li>" << RenderInlineMarkdown(text) << "</li></ul>";
            continue;
        }

        // Numbered List (1. , 2. )
        std::regex num_list_regex(R"(^([0-9]+)\.\s+(.*)$)");
        std::smatch nlm;
        if (std::regex_match(trimmed, nlm, num_list_regex)) {
            std::string text = Trim(nlm[2].str());
            html << "<ol><li>" << RenderInlineMarkdown(text) << "</li></ol>";
            continue;
        }

        // Image ![image|300px](path) & Drawing ![drawing|width|b64](path)
        std::regex md_img_regex("!\\[([^\\]]*)\\]\\(([^\\)]+)\\)");
        std::smatch img_match;
        if (std::regex_match(trimmed, img_match, md_img_regex)) {
            std::string label = img_match[1].str();
            std::string src = img_match[2].str();
            std::string render_src = src;
            if (src.rfind("assets/", 0) == 0) {
                render_src = "https://notelocal.app/" + src;
            }

            if (label == "drawing" || label.rfind("drawing|", 0) == 0) {
                std::string width_spec = "100%";
                std::string strokes_b64 = "";
                size_t p1 = label.find('|');
                if (p1 != std::string::npos) {
                    size_t p2 = label.find('|', p1 + 1);
                    std::string spec = (p2 == std::string::npos) ? label.substr(p1 + 1) : label.substr(p1 + 1, p2 - p1 - 1);
                    if (!spec.empty()) {
                        if (spec.find('%') == std::string::npos && spec.find("px") == std::string::npos) spec += "px";
                        width_spec = spec;
                    }
                    if (p2 != std::string::npos) {
                        std::string raw_b64 = label.substr(p2 + 1);
                        for (char c : raw_b64) {
                            if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '+' || c == '/' || c == '=') {
                                strokes_b64.push_back(c);
                            }
                        }
                    }
                }
                html << "<div class=\"block-drawing\" contenteditable=\"false\" data-asset-src=\"" << EscapeHtml(src) << "\" data-strokes-b64=\"" << strokes_b64 << "\">"
                     << "<div class=\"drawing-card-bar\"><span class=\"drawing-card-badge\">Bản vẽ vector</span>"
                     << "<button type=\"button\" class=\"drawing-edit-btn\" title=\"Chỉnh sửa bản vẽ\">Chỉnh sửa</button></div>"
                     << "<img src=\"" << EscapeHtml(render_src) << "\" data-asset-src=\"" << EscapeHtml(src) << "\" style=\"width: " << EscapeHtml(width_spec) << ";\" class=\"drawing-preview-img\" alt=\"Bản vẽ vector\">"
                     << "</div>";
                continue;
            }

            std::string width_spec = "30%";
            size_t pipe_pos = label.find('|');
            if (pipe_pos != std::string::npos) {
                std::string spec = label.substr(pipe_pos + 1);
                if (!spec.empty()) {
                    if (spec.find('%') == std::string::npos && spec.find("px") == std::string::npos) {
                        spec += "px";
                    }
                    width_spec = spec;
                }
            }

            std::string style_attr = " style=\"width: " + EscapeHtml(width_spec) + ";\"";
            html << "<p class=\"image-wrapper\"><img src=\"" << EscapeHtml(render_src) << "\" data-asset-src=\"" << EscapeHtml(src) << "\"" << style_attr << " class=\"note-image\"></p>";
            continue;
        }

        // Bố cục nhiều cột: editor lưu outerHTML nguyên dòng; đưa thẳng ra (không bọc <p>, tránh lồng HTML sai).
        // Chỉ khớp đúng khối editor tự sinh; mọi HTML khác bị escape bên dưới. CSP trong index.html chặn script.
        if (trimmed.rfind("<div class=\"block-columns\"", 0) == 0) {
            html << trimmed;
            continue;
        }

        // Paragraph thường: văn bản người dùng, luôn escape (chống XSS khi mở lại note).
        html << "<p>" << RenderInlineMarkdown(trimmed) << "</p>";
    }

    std::string res = html.str();
    res = std::regex_replace(res, std::regex(R"(</ul>\s*<ul>)", std::regex::icase), "");
    res = std::regex_replace(res, std::regex(R"(</ol>\s*<ol>)", std::regex::icase), "");
    return res;
}

std::vector<TodoItem> MarkdownEngine::ExtractTodos(const std::string& markdown_text, const std::string& note_id) {
    std::vector<TodoItem> list;
    std::istringstream stream(markdown_text);
    std::string line;
    int line_idx = 1;

    while (std::getline(stream, line)) {
        std::string trimmed = Trim(line);
        bool is_checked = false;
        std::string body;

        if (trimmed.rfind("- [x] ", 0) == 0 || trimmed.rfind("- [X] ", 0) == 0) {
            is_checked = true;
            body = trimmed.substr(6);
        } else if (trimmed.rfind("- [ ] ", 0) == 0) {
            is_checked = false;
            body = trimmed.substr(6);
        } else {
            line_idx++;
            continue;
        }

        TodoItem item;
        item.id = (note_id.empty() ? "note" : note_id) + "_line_" + std::to_string(line_idx);
        item.note_id = note_id;
        item.line_number = line_idx;
        item.is_checked = is_checked;

        ReminderSchedule rem;
        std::string clean;
        if (ParseReminderSchedule(body, rem, clean)) {
            item.text = clean;
            item.reminder = rem;
        } else {
            item.text = body;
        }

        list.push_back(item);
        line_idx++;
    }
    return list;
}
