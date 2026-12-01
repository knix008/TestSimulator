//! Markdown for the user's guide: HTML (GitHub flavour: tables, strikethrough, task lists) with ids
//! on the headings, and the outline (headings with their line). The HTML is safe to show: raw HTML
//! in the source is written as text, and links or pictures with a script address lose it.
use pulldown_cmark::{html, CowStr, Event, HeadingLevel, Options, Parser, Tag, TagEnd};
use serde::Serialize;
use std::collections::HashMap;

fn options() -> Options {
    Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH | Options::ENABLE_TASKLISTS
}

/// A slug for a heading id ("Hello, World!" → "hello-world"); keeps Korean letters.
pub fn slugify(text: &str) -> String {
    let lower = text.trim().to_lowercase();
    // Tags out first ("<b>x</b>" → "x").
    let mut plain = String::new();
    let mut in_tag = false;
    for c in lower.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => plain.push(c),
            _ => {}
        }
    }
    let kept: String = plain.chars().filter(|c| c.is_alphanumeric() || c.is_whitespace() || *c == '-').collect();
    let mut slug = String::new();
    for c in kept.chars() {
        let c = if c.is_whitespace() { '-' } else { c };
        if c == '-' && slug.ends_with('-') {
            continue;
        }
        slug.push(c);
    }
    let slug = slug.trim_matches('-').to_string();
    if slug.is_empty() {
        "section".into()
    } else {
        slug
    }
}

fn safe_url(url: &str) -> bool {
    let lower: String = url.trim().chars().filter(|c| !c.is_whitespace() && !c.is_control()).collect::<String>().to_lowercase();
    !(lower.starts_with("javascript:") || lower.starts_with("vbscript:") || (lower.starts_with("data:") && !lower.starts_with("data:image/")))
}

fn level_number(level: HeadingLevel) -> usize {
    match level {
        HeadingLevel::H1 => 1,
        HeadingLevel::H2 => 2,
        HeadingLevel::H3 => 3,
        HeadingLevel::H4 => 4,
        HeadingLevel::H5 => 5,
        HeadingLevel::H6 => 6,
    }
}

/// Markdown → HTML: headings get ids (slugs, numbered when repeated); raw HTML becomes text.
pub fn to_html(source: &str) -> String {
    let events: Vec<Event> = Parser::new_ext(source, options()).collect();
    // The text of each heading, for its id.
    let mut ids: HashMap<String, usize> = HashMap::new();
    let mut out: Vec<Event> = Vec::with_capacity(events.len());
    let mut i = 0;
    while i < events.len() {
        match &events[i] {
            Event::Start(Tag::Heading { level, id, classes, attrs }) => {
                let mut text = String::new();
                let mut k = i + 1;
                while k < events.len() && !matches!(events[k], Event::End(TagEnd::Heading(_))) {
                    if let Event::Text(t) | Event::Code(t) = &events[k] {
                        text.push_str(t);
                    }
                    k += 1;
                }
                let base = slugify(&text);
                let n = ids.entry(base.clone()).or_insert(0);
                let slug = if *n == 0 { base.clone() } else { format!("{base}-{n}") };
                *n += 1;
                out.push(Event::Start(Tag::Heading { level: *level, id: Some(id.clone().unwrap_or(CowStr::from(slug))), classes: classes.clone(), attrs: attrs.clone() }));
            }
            Event::Html(h) | Event::InlineHtml(h) => out.push(Event::Text(h.clone())),
            Event::Start(Tag::Link { link_type, dest_url, title, id }) => {
                let dest = if safe_url(dest_url) { dest_url.clone() } else { CowStr::from("") };
                out.push(Event::Start(Tag::Link { link_type: *link_type, dest_url: dest, title: title.clone(), id: id.clone() }));
            }
            Event::Start(Tag::Image { link_type, dest_url, title, id }) => {
                let dest = if safe_url(dest_url) { dest_url.clone() } else { CowStr::from("") };
                out.push(Event::Start(Tag::Image { link_type: *link_type, dest_url: dest, title: title.clone(), id: id.clone() }));
            }
            e => out.push(e.clone()),
        }
        i += 1;
    }
    let mut html_out = String::with_capacity(source.len() * 3 / 2);
    html::push_html(&mut html_out, out.into_iter());
    html_out
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Heading {
    pub level: usize,
    pub text: String,
    pub line: usize,
}

/// The headings (ATX and Setext, not in code) with their plain text and first line (1-based).
pub fn outline(source: &str) -> Vec<Heading> {
    let mut list = Vec::new();
    let mut current: Option<(usize, String, usize)> = None;
    for (event, range) in Parser::new_ext(source, options()).into_offset_iter() {
        match event {
            Event::Start(Tag::Heading { level, .. }) => {
                let line = source[..range.start].matches('\n').count() + 1;
                current = Some((level_number(level), String::new(), line));
            }
            Event::Text(t) | Event::Code(t) => {
                if let Some((_, text, _)) = current.as_mut() {
                    text.push_str(&t);
                }
            }
            Event::End(TagEnd::Heading(_)) => {
                if let Some((level, text, line)) = current.take() {
                    list.push(Heading { level, text: text.trim().to_string(), line });
                }
            }
            _ => {}
        }
    }
    list
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn html_with_heading_ids_tables_and_no_raw_html() {
        let html = to_html("# Hello, World!\n\n## 시작 화면\n\n## Hello, World!\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n<script>alert(1)</script>\n\n[x](javascript:alert(1)) ![p](images/a.webp) ~~old~~");
        assert!(html.contains("<h1 id=\"hello-world\">Hello, World!</h1>"), "{html}");
        assert!(html.contains("<h2 id=\"시작-화면\">"), "{html}");
        assert!(html.contains("<h2 id=\"hello-world-1\">"), "{html}");
        assert!(html.contains("<table>") && html.contains("<td>2</td>"));
        assert!(!html.contains("<script>") && html.contains("&lt;script&gt;"));
        assert!(!html.contains("javascript:"));
        assert!(html.contains("<img src=\"images/a.webp\" alt=\"p\""));
        assert!(html.contains("<del>old</del>"));
    }

    #[test]
    fn outline_and_slugs() {
        let o = outline("# One\n\ntext\n\n```\n# not a heading\n```\n\nTwo **bold**\n---\n\n### `code` three\n");
        assert_eq!(o, vec![Heading { level: 1, text: "One".into(), line: 1 }, Heading { level: 2, text: "Two bold".into(), line: 9 }, Heading { level: 3, text: "code three".into(), line: 12 }]);
        assert_eq!(slugify("  Hello,   World! "), "hello-world");
        assert_eq!(slugify("!!!"), "section");
        assert_eq!(slugify("<b>Bold</b> 한글"), "bold-한글");
    }
}
