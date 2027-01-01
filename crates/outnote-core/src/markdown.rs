use std::collections::BTreeSet;

use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};

/// Extract deduplicated, sorted lowercase `#tag` and `#nested/tag` tokens from Markdown.
/// Ignores headings, fenced/indented code blocks, inline code, and URL fragments.
pub fn extract_tags(md: &str) -> Vec<String> {
    let mut tags = BTreeSet::new();
    let mut fence_marker: Option<(char, usize)> = None;

    for raw_line in md.lines() {
        let trimmed_start = raw_line.trim_start();

        // Track fenced code blocks (``` or ~~~)
        if let Some((marker, len)) = fence_marker {
            let count = trimmed_start.chars().take_while(|&c| c == marker).count();
            if count >= len && trimmed_start[count..].trim().is_empty() {
                fence_marker = None;
            }
            continue;
        } else {
            let first = trimmed_start.chars().next();
            if let Some(ch @ ('`' | '~')) = first {
                let count = trimmed_start.chars().take_while(|&c| c == ch).count();
                if count >= 3 {
                    fence_marker = Some((ch, count));
                    continue;
                }
            }
        }

        // Skip indented code blocks (4 spaces or tab)
        if raw_line.starts_with("    ") || raw_line.starts_with('\t') {
            continue;
        }

        // Skip ATX headings (`# Heading`, `## Heading`, etc.)
        let hash_count = trimmed_start.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hash_count)
            && trimmed_start
                .chars()
                .nth(hash_count)
                .map(|c| c.is_whitespace())
                .unwrap_or(false)
        {
            continue;
        }

        // Strip inline code spans and URLs before scanning for #tags
        let sanitized = strip_inline_code(raw_line);
        extract_tags_from_line(&sanitized, &mut tags);
    }

    tags.into_iter().collect()
}

fn strip_inline_code(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '`' {
            let start = i;
            while i < chars.len() && chars[i] == '`' {
                i += 1;
            }
            let tick_len = i - start;
            let mut found_close = None;
            let mut j = i;
            while j < chars.len() {
                if chars[j] == '`' {
                    let close_start = j;
                    while j < chars.len() && chars[j] == '`' {
                        j += 1;
                    }
                    if j - close_start == tick_len {
                        found_close = Some(j);
                        break;
                    }
                } else {
                    j += 1;
                }
            }
            if let Some(end) = found_close {
                out.push(' ');
                i = end;
            } else {
                for _ in 0..tick_len {
                    out.push('`');
                }
            }
        } else {
            out.push(chars[i]);
            i += 1;
        }
    }
    out
}

fn is_tag_char(c: char) -> bool {
    c.is_alphanumeric() || c == '-' || c == '_' || c == '/'
}

fn is_tag_boundary_before(c: char) -> bool {
    c.is_whitespace() || matches!(c, '(' | '[' | '{' | '"' | '\'' | ',' | ';' | ':')
}

/// Returns true for CSS hex color tokens (lowercase, without leading `#`) that should not be treated as tags.
/// Preserves short business acronyms/words (`b2b`, `b2c`, `add`, `bad`, `facade`, `decade`).
pub fn is_hex_color_token(token: &str) -> bool {
    if token.contains('/') {
        return false;
    }
    let bytes = token.as_bytes();
    match bytes.len() {
        3 => {
            bytes.iter().all(|b| b.is_ascii_hexdigit())
                && bytes[0] == bytes[1]
                && bytes[1] == bytes[2]
        }
        6 | 8 => {
            if !bytes.iter().all(|b| b.is_ascii_hexdigit()) {
                return false;
            }
            let has_digit = bytes.iter().any(|b| b.is_ascii_digit());
            let all_same = bytes.iter().all(|&b| b == bytes[0]);
            has_digit || all_same
        }
        _ => false,
    }
}

fn match_bare_url_len(chars: &[char], start: usize) -> Option<usize> {
    let rest: String = chars[start..].iter().take(8).collect();
    let lower = rest.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return None;
    }
    let mut end = start;
    while end < chars.len()
        && !chars[end].is_whitespace()
        && !matches!(chars[end], ')' | ']' | '>' | '"' | '\'')
    {
        end += 1;
    }
    Some(end - start)
}

/// Normalize and validate a user-supplied tag name (without leading `#`).
pub fn normalize_tag_name(raw: &str) -> Option<String> {
    let cleaned = raw
        .trim()
        .trim_start_matches('#')
        .trim_matches('/')
        .to_lowercase();
    if cleaned.is_empty() || cleaned.contains("//") {
        return None;
    }
    let mut chars = cleaned.chars();
    let first = chars.next()?;
    if !first.is_alphabetic() {
        return None;
    }
    if !chars.all(is_tag_char) {
        return None;
    }
    Some(cleaned)
}

/// Rename or merge a `#tag` (and any nested `#tag/sub` descendants) across Markdown prose.
/// Preserves fenced/indented code blocks, ATX headings, inline code spans, and link URLs.
pub fn rename_tag_in_markdown(md: &str, old_tag: &str, new_tag: &str) -> String {
    let Some(old_norm) = normalize_tag_name(old_tag) else {
        return md.to_string();
    };
    let Some(new_norm) = normalize_tag_name(new_tag) else {
        return md.to_string();
    };
    if old_norm == new_norm {
        return md.to_string();
    }

    let old_prefix = format!("{old_norm}/");
    let mut out = String::with_capacity(md.len());
    let mut fence_marker: Option<(char, usize)> = None;

    for raw_seg in md.split_inclusive('\n') {
        let (line_body, line_ending) = if let Some(stripped) = raw_seg.strip_suffix("\r\n") {
            (stripped, "\r\n")
        } else if let Some(stripped) = raw_seg.strip_suffix('\n') {
            (stripped, "\n")
        } else {
            (raw_seg, "")
        };

        let trimmed_start = line_body.trim_start();
        if let Some((marker, len)) = fence_marker {
            let count = trimmed_start.chars().take_while(|&c| c == marker).count();
            if count >= len && trimmed_start[count..].trim().is_empty() {
                fence_marker = None;
            }
            out.push_str(raw_seg);
            continue;
        } else if let Some(ch @ ('`' | '~')) = trimmed_start.chars().next() {
            let count = trimmed_start.chars().take_while(|&c| c == ch).count();
            if count >= 3 {
                fence_marker = Some((ch, count));
                out.push_str(raw_seg);
                continue;
            }
        }

        if line_body.starts_with("    ") || line_body.starts_with('\t') {
            out.push_str(raw_seg);
            continue;
        }

        let hash_count = trimmed_start.chars().take_while(|&c| c == '#').count();
        if (1..=6).contains(&hash_count)
            && trimmed_start
                .chars()
                .nth(hash_count)
                .map(|c| c.is_whitespace())
                .unwrap_or(false)
        {
            out.push_str(raw_seg);
            continue;
        }

        out.push_str(&rename_tags_in_line(
            line_body,
            &old_norm,
            &old_prefix,
            &new_norm,
        ));
        out.push_str(line_ending);
    }

    out
}

fn rename_tags_in_line(line: &str, old_norm: &str, old_prefix: &str, new_norm: &str) -> String {
    let chars: Vec<char> = line.chars().collect();
    let mut out = String::with_capacity(line.len());
    let mut i = 0;

    while i < chars.len() {
        // Preserve inline code spans verbatim
        if chars[i] == '`' {
            let start = i;
            while i < chars.len() && chars[i] == '`' {
                i += 1;
            }
            let tick_len = i - start;
            let mut found_close = None;
            let mut j = i;
            while j < chars.len() {
                if chars[j] == '`' {
                    let close_start = j;
                    while j < chars.len() && chars[j] == '`' {
                        j += 1;
                    }
                    if j - close_start == tick_len {
                        found_close = Some(j);
                        break;
                    }
                } else {
                    j += 1;
                }
            }
            if let Some(end) = found_close {
                for &c in &chars[start..end] {
                    out.push(c);
                }
                i = end;
            } else {
                for &c in &chars[start..i] {
                    out.push(c);
                }
            }
            continue;
        }

        // Preserve Markdown link destinations `](...)` verbatim so URL anchors stay untouched
        if chars[i] == ']' && i + 1 < chars.len() && chars[i + 1] == '(' {
            out.push(']');
            out.push('(');
            i += 2;
            let mut depth = 1usize;
            while i < chars.len() && depth > 0 {
                let c = chars[i];
                if c == '(' {
                    depth += 1;
                } else if c == ')' {
                    depth -= 1;
                }
                out.push(c);
                i += 1;
            }
            continue;
        }

        if chars[i] == '#' {
            let escaped = i > 0 && chars[i - 1] == '\\';
            let prev_ok = i == 0 || is_tag_boundary_before(chars[i - 1]);
            if !escaped && prev_ok && i + 1 < chars.len() && chars[i + 1].is_alphabetic() {
                let start = i + 1;
                let mut end = start;
                while end < chars.len() && is_tag_char(chars[end]) {
                    end += 1;
                }
                let raw: String = chars[start..end].iter().collect();
                let trimmed = raw.trim_end_matches('/');
                let trailing_slashes = &raw[trimmed.len()..];
                let lower = trimmed.to_lowercase();

                if lower == old_norm {
                    out.push('#');
                    out.push_str(new_norm);
                    out.push_str(trailing_slashes);
                    i = end;
                    continue;
                } else if let Some(rest_lower) = lower.strip_prefix(old_prefix) {
                    let suffix_char_len = rest_lower.chars().count();
                    let total_chars = trimmed.chars().count();
                    let orig_suffix: String = trimmed
                        .chars()
                        .skip(total_chars.saturating_sub(suffix_char_len))
                        .collect();
                    out.push('#');
                    out.push_str(new_norm);
                    out.push('/');
                    out.push_str(&orig_suffix);
                    out.push_str(trailing_slashes);
                    i = end;
                    continue;
                }
            }
        }

        out.push(chars[i]);
        i += 1;
    }

    out
}

fn extract_tags_from_line(line: &str, out: &mut BTreeSet<String>) {
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        // Skip Markdown link destinations `](...)` so URL anchors (`#section`) and heading links are ignored.
        if chars[i] == ']' && i + 1 < chars.len() && chars[i + 1] == '(' {
            i += 2;
            let mut depth = 1usize;
            while i < chars.len() && depth > 0 {
                if chars[i] == '(' {
                    depth += 1;
                } else if chars[i] == ')' {
                    depth -= 1;
                }
                i += 1;
            }
            continue;
        }

        // Skip bare URLs (`http://`, `https://`, `mailto:`) including `#fragments`.
        if (chars[i] == 'h' || chars[i] == 'H' || chars[i] == 'm' || chars[i] == 'M')
            && (i == 0 || is_tag_boundary_before(chars[i - 1]))
        {
            if let Some(url_len) = match_bare_url_len(&chars, i) {
                i += url_len;
                continue;
            }
        }

        if chars[i] == '#' {
            let escaped = i > 0 && chars[i - 1] == '\\';
            let prev_ok = i == 0 || is_tag_boundary_before(chars[i - 1]);
            if !escaped && prev_ok && i + 1 < chars.len() {
                // Require first char to be alphabetic so `#123` or `#1` isn't treated as a tag.
                let next = chars[i + 1];
                if next.is_alphabetic() {
                    let start = i + 1;
                    let mut end = start;
                    while end < chars.len() && is_tag_char(chars[end]) {
                        end += 1;
                    }
                    let raw: String = chars[start..end].iter().collect();
                    let cleaned = raw.trim_matches('/').to_lowercase();
                    if !cleaned.is_empty()
                        && !cleaned.contains("//")
                        && cleaned.chars().any(|c| c.is_alphabetic())
                        && !is_hex_color_token(&cleaned)
                    {
                        out.insert(cleaned);
                    }
                    i = end;
                    continue;
                }
            }
        }
        i += 1;
    }
}

/// Generate a concise plain-text excerpt from Markdown, skipping a leading H1 if it matches title.
pub fn generate_excerpt(md: &str, max_chars: usize) -> String {
    generate_excerpt_for_title(md, None, max_chars)
}

pub fn generate_excerpt_for_title(md: &str, title: Option<&str>, max_chars: usize) -> String {
    let cleaned_md: String = md
        .lines()
        .filter(|line| {
            let t = line.trim();
            // Skip Outline native toggle fences (`+++`, `++++`, ...) and callout fences (`:::tip`, `:::`)
            if t.len() >= 3 && t.bytes().all(|b| b == b'+') {
                return false;
            }
            if t == ":::" || matches!(t, ":::info" | ":::tip" | ":::warning" | ":::success") {
                return false;
            }
            true
        })
        .collect::<Vec<_>>()
        .join("\n");
    let options =
        Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS;
    let parser = Parser::new_ext(&cleaned_md, options);

    let mut plain = String::new();
    let mut in_heading_level = None;
    let mut in_attachment_link = false;
    let mut heading_buf = String::new();
    let mut saw_first_block = false;
    let normalized_title = title.map(|t| t.trim().to_lowercase());

    for event in parser {
        match event {
            Event::Start(Tag::Heading { level, .. }) => {
                in_heading_level = Some(level);
                heading_buf.clear();
            }
            Event::End(TagEnd::Heading(level)) => {
                let is_dup_h1 = !saw_first_block
                    && level == pulldown_cmark::HeadingLevel::H1
                    && normalized_title
                        .as_deref()
                        .map(|t| t == heading_buf.trim().to_lowercase())
                        .unwrap_or(false);
                if !is_dup_h1 && !heading_buf.trim().is_empty() {
                    if !plain.is_empty() {
                        plain.push(' ');
                    }
                    plain.push_str(heading_buf.trim());
                    plain.push(' ');
                }
                saw_first_block = true;
                in_heading_level = None;
                heading_buf.clear();
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                in_attachment_link = is_attachment_dest(dest_url.as_ref());
            }
            Event::End(TagEnd::Link) => {
                in_attachment_link = false;
            }
            Event::Text(text) | Event::Code(text) => {
                let cleaned = if in_attachment_link {
                    strip_attachment_byte_suffix(&text)
                } else {
                    text.as_ref()
                };
                if in_heading_level.is_some() {
                    heading_buf.push_str(cleaned);
                } else {
                    plain.push_str(cleaned);
                }
            }
            Event::SoftBreak | Event::HardBreak => {
                if in_heading_level.is_some() {
                    heading_buf.push(' ');
                } else {
                    plain.push(' ');
                }
            }
            Event::End(
                TagEnd::Paragraph
                | TagEnd::Item
                | TagEnd::CodeBlock
                | TagEnd::TableRow
                | TagEnd::TableCell,
            ) => {
                saw_first_block = true;
                plain.push(' ');
            }
            Event::Start(Tag::Image { .. }) => {}
            _ => {}
        }

        if plain.chars().count() > max_chars.saturating_mul(2) {
            break;
        }
    }

    let collapsed: String = plain.split_whitespace().collect::<Vec<_>>().join(" ");
    truncate_chars(&collapsed, max_chars)
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut chars = s.chars();
    let prefix: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        let trimmed = prefix.trim_end();
        format!("{trimmed}…")
    } else {
        prefix
    }
}

fn is_attachment_dest(dest: &str) -> bool {
    let trimmed = dest.trim();
    trimmed.starts_with("/api/attachments.redirect")
        || trimmed.starts_with("_assets/")
        || trimmed.contains("/api/attachments.redirect")
}

fn strip_attachment_byte_suffix(label: &str) -> &str {
    let trimmed = label.trim();
    if let Some((prefix, suffix)) = trimmed.rsplit_once(' ') {
        if !prefix.is_empty()
            && !suffix.is_empty()
            && suffix.len() <= 12
            && suffix.bytes().all(|b| b.is_ascii_digit())
        {
            return prefix.trim_end();
        }
    }
    trimmed
}

/// Extract image/attachment destination URLs referenced in Markdown.
pub fn extract_attachment_refs(md: &str) -> Vec<String> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH;
    let parser = Parser::new_ext(md, options);
    let mut refs = BTreeSet::new();

    for event in parser {
        match event {
            Event::Start(Tag::Image { dest_url, .. }) => {
                let trimmed = dest_url.trim();
                if !trimmed.is_empty() {
                    refs.insert(trimmed.to_string());
                }
            }
            Event::Start(Tag::Link { dest_url, .. }) => {
                let trimmed = dest_url.trim();
                if is_attachment_dest(trimmed) {
                    refs.insert(trimmed.to_string());
                }
            }
            _ => {}
        }
    }

    refs.into_iter().collect()
}

/// Extract the first H1 heading from Markdown, if present.
pub fn extract_first_h1(md: &str) -> Option<String> {
    for line in md.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if let Some(rest) = trimmed.strip_prefix("# ") {
            let title = rest.trim();
            if !title.is_empty() {
                return Some(title.to_string());
            }
        }
        break;
    }
    None
}

/// Produce a clean filesystem/URL-safe slug from a document title.
pub fn slugify(title: &str) -> String {
    let mut out = String::new();
    let mut prev_dash = false;
    for ch in title.chars().flat_map(|c| c.to_lowercase()) {
        if ch.is_ascii_alphanumeric() {
            out.push(ch);
            prev_dash = false;
        } else if !prev_dash && !out.is_empty() {
            out.push('-');
            prev_dash = true;
        }
    }
    let trimmed = out.trim_matches('-').to_string();
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedNoteTask {
    pub line_index: usize,
    pub checked: bool,
    pub text: String,
    pub raw_line: String,
    pub mentioned_user_ids: Vec<String>,
    pub mentioned_names: Vec<String>,
    pub linked_todoist_remote_id: Option<String>,
}

fn parse_task_line_prefix(line: &str) -> Option<(usize, bool, usize)> {
    let bytes = line.as_bytes();
    let mut i = 0;
    while i < bytes.len() && (bytes[i] == b' ' || bytes[i] == b'\t') {
        i += 1;
    }
    if i + 5 > bytes.len() {
        return None;
    }
    if !matches!(bytes[i], b'-' | b'*' | b'+') || bytes[i + 1] != b' ' {
        return None;
    }
    if bytes[i + 2] != b'[' {
        return None;
    }
    let mark = bytes[i + 3];
    if !matches!(mark, b' ' | b'x' | b'X') || bytes[i + 4] != b']' {
        return None;
    }
    let checked = mark != b' ';
    let rest_start = if i + 5 < bytes.len() && bytes[i + 5] == b' ' {
        i + 6
    } else {
        i + 5
    };
    Some((i + 3, checked, rest_start))
}

fn extract_mentions_from_text(text: &str) -> (Vec<String>, Vec<String>) {
    let mut ids = Vec::new();
    let mut names = Vec::new();
    let mut rest = text;
    while let Some(pos) = rest.find("@[") {
        let after = &rest[pos + 2..];
        let Some(close_br) = after.find("](") else {
            break;
        };
        let label = &after[..close_br];
        let after_paren = &after[close_br + 2..];
        let Some(close_paren) = after_paren.find(')') else {
            break;
        };
        let url = &after_paren[..close_paren];
        if let Some(m) = url.strip_prefix("mention://") {
            let parts: Vec<&str> = m.split('/').collect();
            if parts.len() >= 3 && parts[1] == "user" {
                let uid = parts[2].trim();
                if !uid.is_empty() && !ids.iter().any(|x| x == uid) {
                    ids.push(uid.to_string());
                }
                let nm = label.trim();
                if !nm.is_empty() && !names.iter().any(|x| x == nm) {
                    names.push(nm.to_string());
                }
            }
        }
        rest = &after_paren[close_paren + 1..];
    }
    (ids, names)
}

fn extract_todoist_link_id(line: &str) -> Option<String> {
    let marker = "](todoist://task/";
    let idx = line.find(marker)?;
    let rest = &line[idx + marker.len()..];
    let end = rest.find(')')?;
    let id = rest[..end].trim();
    if id.is_empty() {
        None
    } else {
        Some(id.to_string())
    }
}

fn strip_todoist_links(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(open) = rest.find('[') {
        let after_open = &rest[open + 1..];
        if let Some(mid) = after_open.find("](todoist://task/") {
            let after_mid = &after_open[mid + "](todoist://task/".len()..];
            if let Some(close) = after_mid.find(')') {
                out.push_str(&rest[..open]);
                rest = &after_mid[close + 1..];
                continue;
            }
        }
        out.push_str(&rest[..open + 1]);
        rest = after_open;
    }
    out.push_str(rest);
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clean_mention_display(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut rest = text;
    while let Some(pos) = rest.find("@[") {
        out.push_str(&rest[..pos]);
        let after = &rest[pos + 2..];
        if let Some(close_br) = after.find("](") {
            let label = &after[..close_br];
            let after_paren = &after[close_br + 2..];
            if let Some(close_paren) = after_paren.find(')') {
                if after_paren[..close_paren].starts_with("mention://") {
                    out.push('@');
                    out.push_str(label);
                    rest = &after_paren[close_paren + 1..];
                    continue;
                }
            }
        }
        out.push_str("@[");
        rest = after;
    }
    out.push_str(rest);
    out
}

/// Extract all Markdown task items (`- [ ] ...` / `- [x] ...`) outside fenced code blocks.
pub fn extract_note_tasks(md: &str) -> Vec<ParsedNoteTask> {
    let mut out = Vec::new();
    let mut fence_marker: Option<(char, usize)> = None;

    for (idx, line) in md.lines().enumerate() {
        let trimmed_start = line.trim_start();
        if let Some((marker, len)) = fence_marker {
            let count = trimmed_start.chars().take_while(|&c| c == marker).count();
            if count >= len && trimmed_start[count..].trim().is_empty() {
                fence_marker = None;
            }
            continue;
        } else if let Some(ch @ ('`' | '~')) = trimmed_start.chars().next() {
            let count = trimmed_start.chars().take_while(|&c| c == ch).count();
            if count >= 3 {
                fence_marker = Some((ch, count));
                continue;
            }
        }

        if let Some((_box_idx, checked, rest_start)) = parse_task_line_prefix(line) {
            let body = &line[rest_start..];
            let (mentioned_user_ids, mentioned_names) = extract_mentions_from_text(body);
            let linked_todoist_remote_id = extract_todoist_link_id(body);
            let clean_text = strip_todoist_links(&clean_mention_display(body));
            if !clean_text.is_empty() {
                out.push(ParsedNoteTask {
                    line_index: idx,
                    checked,
                    text: clean_text,
                    raw_line: line.to_string(),
                    mentioned_user_ids,
                    mentioned_names,
                    linked_todoist_remote_id,
                });
            }
        }
    }
    out
}

/// Returns `(todoist_remote_id, checked)` for every Markdown task item linked to a Todoist task.
pub fn extract_todoist_task_states(md: &str) -> Vec<(String, bool)> {
    extract_note_tasks(md)
        .into_iter()
        .filter_map(|t| t.linked_todoist_remote_id.map(|id| (id, t.checked)))
        .collect()
}

/// Toggles the checkbox on a specific 0-based line index of a Markdown note.
pub fn toggle_markdown_task_at_line(md: &str, line_index: usize, checked: bool) -> String {
    let eol = if md.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = md.ends_with('\n');
    let mut lines: Vec<String> = md.lines().map(|s| s.to_string()).collect();
    if let Some(line) = lines.get_mut(line_index) {
        if let Some((box_idx, _old, _rest)) = parse_task_line_prefix(line) {
            let mut bytes = line.clone().into_bytes();
            bytes[box_idx] = if checked { b'x' } else { b' ' };
            if let Ok(updated) = String::from_utf8(bytes) {
                *line = updated;
            }
        }
    }
    let mut out = lines.join(eol);
    if trailing_newline && !out.is_empty() {
        out.push_str(eol);
    }
    out
}

/// Updates checkbox state on any line containing `(todoist://task/<remote_id>)`. Returns `(new_md, changed)`.
pub fn update_linked_todoist_checkbox(
    md: &str,
    todoist_remote_id: &str,
    checked: bool,
) -> (String, bool) {
    let needle = format!("](todoist://task/{todoist_remote_id})");
    let eol = if md.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = md.ends_with('\n');
    let mut changed = false;
    let mut lines: Vec<String> = md.lines().map(|s| s.to_string()).collect();
    for line in &mut lines {
        if !line.contains(&needle) {
            continue;
        }
        if let Some((box_idx, old_checked, _rest)) = parse_task_line_prefix(line) {
            if old_checked != checked {
                let mut bytes = line.clone().into_bytes();
                bytes[box_idx] = if checked { b'x' } else { b' ' };
                if let Ok(updated) = String::from_utf8(bytes) {
                    *line = updated;
                    changed = true;
                }
            }
        }
    }
    if !changed {
        return (md.to_string(), false);
    }
    let mut out = lines.join(eol);
    if trailing_newline && !out.is_empty() {
        out.push_str(eol);
    }
    (out, true)
}

/// Appends `[label](todoist://task/<remote_id>)` to a task line if not already linked.
pub fn attach_todoist_link_to_line(
    md: &str,
    line_index: usize,
    badge_label: &str,
    todoist_remote_id: &str,
) -> String {
    let eol = if md.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = md.ends_with('\n');
    let mut lines: Vec<String> = md.lines().map(|s| s.to_string()).collect();
    if let Some(line) = lines.get_mut(line_index) {
        if extract_todoist_link_id(line).is_none() {
            let trimmed = line.trim_end();
            let safe_label = badge_label.replace('[', "(").replace(']', ")");
            *line = format!("{trimmed} [{safe_label}](todoist://task/{todoist_remote_id})");
        }
    }
    let mut out = lines.join(eol);
    if trailing_newline && !out.is_empty() {
        out.push_str(eol);
    }
    out
}

/// Converts a plain bullet list line (`- item`, `* item`, `+ item`) into `- [ ] item`,
/// preserving indentation and leaving existing task lines untouched.
pub fn promote_bullet_to_task_at_line(md: &str, line_index: usize) -> String {
    let eol = if md.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = md.ends_with('\n');
    let mut lines: Vec<String> = md.lines().map(|s| s.to_string()).collect();
    if let Some(line) = lines.get_mut(line_index) {
        if parse_task_line_prefix(line).is_none() {
            let bytes = line.as_bytes();
            let mut i = 0;
            while i < bytes.len() && (bytes[i] == b' ' || bytes[i] == b'\t') {
                i += 1;
            }
            if i + 2 <= bytes.len()
                && matches!(bytes[i], b'-' | b'*' | b'+')
                && bytes[i + 1] == b' '
            {
                let indent = &line[..i];
                let rest = line[i + 2..].trim_start();
                if !rest.is_empty() {
                    *line = format!("{indent}- [ ] {rest}");
                }
            }
        }
    }
    let mut out = lines.join(eol);
    if trailing_newline && !out.is_empty() {
        out.push_str(eol);
    }
    out
}

/// Replaces the text body of a Markdown task line while keeping its indentation and checkbox prefix.
pub fn replace_task_line_body(md: &str, line_index: usize, new_body: &str) -> String {
    let eol = if md.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = md.ends_with('\n');
    let mut lines: Vec<String> = md.lines().map(|s| s.to_string()).collect();
    if let Some(line) = lines.get_mut(line_index) {
        if let Some((_box_idx, _checked, rest_start)) = parse_task_line_prefix(line) {
            let prefix = line[..rest_start].to_string();
            let prefix_spaced = if prefix.ends_with(' ') {
                prefix
            } else {
                format!("{prefix} ")
            };
            *line = format!("{prefix_spaced}{}", new_body.trim());
        }
    }
    let mut out = lines.join(eol);
    if trailing_newline && !out.is_empty() {
        out.push_str(eol);
    }
    out
}

/// Counts Markdown checkboxes outside fenced code blocks as `(completed, total)`.
pub fn count_note_tasks(md: &str) -> (usize, usize) {
    let tasks = extract_note_tasks(md);
    let total = tasks.len();
    let completed = tasks.iter().filter(|t| t.checked).count();
    (completed, total)
}

/// Rewrites `[old](todoist://task/<remote_id>)` → `[new_label](todoist://task/<remote_id>)`.
/// Returns `(new_md, changed)`.
pub fn update_linked_todoist_pill_label(
    md: &str,
    todoist_remote_id: &str,
    new_label: &str,
) -> (String, bool) {
    let needle = format!("](todoist://task/{todoist_remote_id})");
    if !md.contains(&needle) {
        return (md.to_string(), false);
    }
    let safe_label = new_label.replace('[', "(").replace(']', ")");
    let mut out = String::with_capacity(md.len());
    let mut rest = md;
    let mut changed = false;

    while let Some(mid_idx) = rest.find(&needle) {
        let prefix = &rest[..mid_idx];
        if let Some(open_idx) = prefix.rfind('[') {
            let old_label = &prefix[open_idx + 1..];
            if !old_label.contains('\n') {
                out.push_str(&prefix[..open_idx]);
                out.push('[');
                out.push_str(&safe_label);
                out.push_str(&needle);
                if old_label != safe_label {
                    changed = true;
                }
                rest = &rest[mid_idx + needle.len()..];
                continue;
            }
        }
        out.push_str(&rest[..mid_idx + needle.len()]);
        rest = &rest[mid_idx + needle.len()..];
    }
    out.push_str(rest);
    if changed {
        (out, true)
    } else {
        (md.to_string(), false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_tags_handles_nested_and_skips_code_headings_urls() {
        let md = r##"
# Title #heading-tag
## Subheading

Working on #Product/Roadmap and #design-system today!
Also check https://example.com/page#section-anchor, [link](https://example.org/docs#intro), and [jump](#local-heading).
Inline `#not-a-tag` and `#also/skipped` and escaped \#literal should be ignored.
Colors #b80404, #d61d45, #ffffff, #fff, #e0e0e0, #aabbcc80 must be skipped.
Real tags #b2b, #b2c, #facade, #decade, and #q1 must be preserved.

```rust
let comment = "#inside-code-block";
```

~~~
#inside-tilde-fence
~~~

    #indented-code-tag

List item (#q4/launch) and #12345 numeric skip plus #café trailing/slash/ #ops/.
"##;
        let tags = extract_tags(md);
        assert_eq!(
            tags,
            vec![
                "b2b",
                "b2c",
                "café",
                "decade",
                "design-system",
                "facade",
                "ops",
                "product/roadmap",
                "q1",
                "q4/launch"
            ]
        );
    }

    #[test]
    fn generate_excerpt_strips_markdown_and_skips_duplicate_h1() {
        let md = "# Weekly Sync\n\nWe agreed to ship **v1.0** with [offline mode](https://example.com) and `FTS5`.";
        let excerpt = generate_excerpt_for_title(md, Some("Weekly Sync"), 80);
        assert_eq!(
            excerpt,
            "We agreed to ship v1.0 with offline mode and FTS5."
        );
    }

    #[test]
    fn generate_excerpt_separates_headings_from_following_bullets() {
        let md = "# Management\n- Meetings | **Strategy**\n# Mark\n- 5 Hours";
        let excerpt = generate_excerpt_for_title(md, Some("Strategy Doc"), 120);
        assert_eq!(excerpt, "Management Meetings | Strategy Mark 5 Hours");
    }

    #[test]
    fn generate_excerpt_cleans_outline_mentions_and_toggle_fences() {
        let md = "+++\nLaunch Plan\n\nFollow up with @[Alex Rivera](mention://11111111-1111-4111-8111-111111111111/user/u1) today.\n+++\n:::tip\nStay concise.\n:::";
        let excerpt = generate_excerpt_for_title(md, Some("Other"), 160);
        assert_eq!(
            excerpt,
            "Launch Plan Follow up with @Alex Rivera today. Stay concise."
        );
    }

    #[test]
    fn generate_excerpt_truncates_with_ellipsis() {
        let md = "This is a deliberately long paragraph that should be truncated cleanly at a character limit.";
        let excerpt = generate_excerpt(md, 20);
        assert!(excerpt.ends_with('…'));
        assert!(excerpt.chars().count() <= 21);
    }

    #[test]
    fn extract_attachment_refs_finds_local_and_remote_images_and_files() {
        let md = "![shot](_assets/abc.png)\n![resized](_assets/sized.png \" =480x\")\n![remote](/api/attachments.redirect?id=123 \"Diagram =540x320\")\n[Spec.pdf 245760](/api/attachments.redirect?id=456)\n[Handbook.pdf](_assets/doc.pdf)\n![dup](_assets/abc.png)";
        assert_eq!(
            extract_attachment_refs(md),
            vec![
                "/api/attachments.redirect?id=123",
                "/api/attachments.redirect?id=456",
                "_assets/abc.png",
                "_assets/doc.pdf",
                "_assets/sized.png"
            ]
        );
        let excerpt = generate_excerpt("[Spec.pdf 245760](/api/attachments.redirect?id=456)", 80);
        assert_eq!(excerpt, "Spec.pdf");
        // Image size attributes inside Markdown titles must never pollute tag extraction
        assert!(extract_tags("![diagram](_assets/sized.png \" =480x\")").is_empty());
    }

    #[test]
    fn rename_tag_updates_exact_and_nested_tags_safely() {
        let md = concat!(
            "# ops heading\n",
            "Tracked under #ops, #ops/releases, and #options.\n",
            "Inline `#ops` and link [doc](https://example.org/page#ops) stay untouched.\n",
            "```md\n",
            "#ops inside code\n",
            "```\n",
            "Case-insensitive #OPS/Incidents too.\n",
        );
        let renamed = rename_tag_in_markdown(md, "#ops", "operations");
        assert!(renamed.starts_with("# ops heading\n"));
        assert!(renamed.contains("Tracked under #operations, #operations/releases, and #options."));
        assert!(renamed.contains("Inline `#ops` and link [doc](https://example.org/page#ops)"));
        assert!(renamed.contains("```md\n#ops inside code\n```"));
        assert!(renamed.contains("Case-insensitive #operations/Incidents too."));

        // Subtag-only rename should not affect sibling or parent tags
        let sub = rename_tag_in_markdown(
            "Keep #ops and move #ops/releases to #ship/prod.",
            "ops/releases",
            "ship/prod",
        );
        assert_eq!(sub, "Keep #ops and move #ship/prod to #ship/prod.");
    }

    #[test]
    fn slugify_produces_clean_slugs() {
        assert_eq!(slugify("Hello, World! (2026)"), "hello-world-2026");
        assert_eq!(slugify("   "), "untitled");
    }

    #[test]
    fn note_tasks_extract_toggle_and_link_todoist() {
        let md = r#"# Sprint Plan
- [ ] Follow up with @[Alex Rivera](mention://11111111-1111-4111-8111-111111111111/user/u-1)
- [x] Ship release [✓ Ops](todoist://task/t-99)
```md
- [ ] Ignore code fence
```
"#;
        let tasks = extract_note_tasks(md);
        assert_eq!(tasks.len(), 2);
        assert_eq!(tasks[0].line_index, 1);
        assert!(!tasks[0].checked);
        assert_eq!(tasks[0].text, "Follow up with @Alex Rivera");
        assert_eq!(tasks[0].mentioned_user_ids, vec!["u-1"]);
        assert_eq!(tasks[0].mentioned_names, vec!["Alex Rivera"]);
        assert_eq!(tasks[0].linked_todoist_remote_id, None);

        assert_eq!(tasks[1].line_index, 2);
        assert!(tasks[1].checked);
        assert_eq!(tasks[1].text, "Ship release");
        assert_eq!(tasks[1].linked_todoist_remote_id.as_deref(), Some("t-99"));

        let attached = attach_todoist_link_to_line(md, 1, "✓ Team", "t-42");
        assert!(attached.contains("[✓ Team](todoist://task/t-42)"));

        let toggled = toggle_markdown_task_at_line(&attached, 1, true);
        assert!(toggled.contains("- [x] Follow up with @[Alex Rivera]"));

        let (reopened, changed) = update_linked_todoist_checkbox(&toggled, "t-42", false);
        assert!(changed);
        assert!(reopened.contains("- [ ] Follow up with @[Alex Rivera]"));

        let states = extract_todoist_task_states(&reopened);
        assert_eq!(
            states,
            vec![("t-42".to_string(), false), ("t-99".to_string(), true)]
        );
    }

    #[test]
    fn promote_bullet_and_replace_task_body() {
        let md = "  - Call vendor tomorrow p1 >>\n- [x] Done item\n";
        let as_task = promote_bullet_to_task_at_line(md, 0);
        assert!(as_task.starts_with("  - [ ] Call vendor tomorrow p1 >>\n"));
        let already = promote_bullet_to_task_at_line(&as_task, 1);
        assert!(already.contains("- [x] Done item"));

        let cleaned = replace_task_line_body(&as_task, 0, "Call vendor");
        assert!(cleaned.starts_with("  - [ ] Call vendor\n"));
        let linked = attach_todoist_link_to_line(&cleaned, 0, "✓ Ops · Tomorrow", "td-5");
        assert!(linked.starts_with("  - [ ] Call vendor [✓ Ops · Tomorrow](todoist://task/td-5)\n"));

        assert_eq!(count_note_tasks(&linked), (1, 2));
        let (relabelled, changed) =
            update_linked_todoist_pill_label(&linked, "td-5", "✓ Ops · Today");
        assert!(changed);
        assert!(relabelled.contains("[✓ Ops · Today](todoist://task/td-5)"));
        let (_, unchanged) = update_linked_todoist_pill_label(&relabelled, "td-5", "✓ Ops · Today");
        assert!(!unchanged);
    }
}
