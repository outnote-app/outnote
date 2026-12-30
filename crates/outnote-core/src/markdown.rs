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

fn extract_tags_from_line(line: &str, out: &mut BTreeSet<String>) {
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0;

    while i < chars.len() {
        if chars[i] == '#' {
            let prev_ok = i == 0 || is_tag_boundary_before(chars[i - 1]);
            // Make sure we're not inside a markdown link destination like `(https://example.com#frag)`
            // or preceded directly by `:` / `/` / alphanumeric / `=` / `?` / `&`.
            if prev_ok && i + 1 < chars.len() {
                // Skip hex color codes preceded by `:`? Those have `:` before, wait CSS `#fff` isn't a tag if only preceded by space —
                // require first char to be alphabetic so `#123` or `#1` isn't treated as a tag.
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
            Event::Text(text) | Event::Code(text) => {
                if in_heading_level.is_some() {
                    heading_buf.push_str(&text);
                } else {
                    plain.push_str(&text);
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

/// Extract image/attachment destination URLs referenced in Markdown.
pub fn extract_attachment_refs(md: &str) -> Vec<String> {
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH;
    let parser = Parser::new_ext(md, options);
    let mut refs = BTreeSet::new();

    for event in parser {
        if let Event::Start(Tag::Image { dest_url, .. }) = event {
            let trimmed = dest_url.trim();
            if !trimmed.is_empty() {
                refs.insert(trimmed.to_string());
            }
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extract_tags_handles_nested_and_skips_code_headings_urls() {
        let md = r##"
# Title #heading-tag
## Subheading

Working on #Product/Roadmap and #design-system today!
Also check https://example.com/page#section-anchor and [link](https://example.org/docs#intro).
Inline `#not-a-tag` and `#also/skipped` should be ignored.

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
                "café",
                "design-system",
                "ops",
                "product/roadmap",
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
    fn extract_attachment_refs_finds_local_and_remote_images() {
        let md = "![shot](_assets/abc.png)\n![remote](/api/attachments.redirect?id=123)\n![dup](_assets/abc.png)";
        assert_eq!(
            extract_attachment_refs(md),
            vec!["/api/attachments.redirect?id=123", "_assets/abc.png"]
        );
    }

    #[test]
    fn slugify_produces_clean_slugs() {
        assert_eq!(slugify("Hello, World! (2026)"), "hello-world-2026");
        assert_eq!(slugify("   "), "untitled");
    }
}
