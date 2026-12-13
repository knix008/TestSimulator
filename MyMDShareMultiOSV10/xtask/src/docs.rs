//! `cargo xtask docs`: the Markdown documents as standalone HTML pages.
//!
//!   doc/UsersGuide.md      → docs/UsersGuide.html
//!   doc/UsersGuide.en.md   → docs/UsersGuide.en.html
//!   doc/Tutorial.md        → docs/Tutorial.html     (placeholder until `cargo xtask tutorial docs`)
//!   doc/Tutorial.en.md     → docs/Tutorial.en.html
//!   doc/images/            → docs/images/           (copied: the pictures of both documents)
//!
//! doc/ holds the sources (Markdown and pictures); docs/ is what the program shows and installs. The
//! web build (`cargo xtask web`) copies docs/ into dist/docs/; the installer carries it as resources.
//!
//! A small Markdown converter of its own (headings, paragraphs, nested lists, tables, fenced code,
//! blockquotes, rules, images, links, inline code, bold, italic) with a table of contents from the
//! h2/h3 headings, light and dark colours (prefers-color-scheme) and a Korean font stack.
use crate::util::{self, root};
use anyhow::{Context, Result};
use fancy_regex::{Captures, Regex};
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::LazyLock;

struct PageInfo {
    input: &'static str,
    output: &'static str,
    lang: &'static str,
    other: &'static str,
    other_label: &'static str,
    title: &'static str,
}

const PAGES: [PageInfo; 4] = [
    PageInfo { input: "doc/UsersGuide.md", output: "UsersGuide.html", lang: "ko", other: "UsersGuide.en.html", other_label: "English", title: "MyMDShare 사용 설명서" },
    PageInfo { input: "doc/UsersGuide.en.md", output: "UsersGuide.en.html", lang: "en", other: "UsersGuide.html", other_label: "한국어", title: "MyMDShare User's Guide" },
    PageInfo { input: "doc/Tutorial.md", output: "Tutorial.html", lang: "ko", other: "Tutorial.en.html", other_label: "English", title: "MyMDShare 튜토리얼" },
    PageInfo { input: "doc/Tutorial.en.md", output: "Tutorial.en.html", lang: "en", other: "Tutorial.html", other_label: "한국어", title: "MyMDShare Tutorial" },
];

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).expect("a valid pattern")
}

macro_rules! regex {
    ($name:ident, $pattern:expr) => {
        static $name: LazyLock<Regex> = LazyLock::new(|| re($pattern));
    };
}

regex!(TAG, r"<[^>]+>");
regex!(NOT_SLUG, r"[^\p{L}\p{N}\s_-]");
regex!(SPACE, r"\s");
regex!(EXTERNAL, r"(?i)^(?:[a-z][a-z0-9+.-]*:|//|#)");
regex!(CODE_SPAN, r"(`+)([\s\S]*?[^`])\1(?!`)");
regex!(AUTOLINK, r"<((?:https?://|mailto:)[^\s>]+)>");
regex!(IMAGE, r#"!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)"#);
regex!(LINK, r#"\[([^\]]+)\]\(\s*<?([^)\s>]+)>?(?:\s+"([^"]*)")?\s*\)"#);
regex!(BOLD_STAR, r"\*\*([^*]+?)\*\*");
regex!(BOLD_UNDER, r"__([^_]+?)__");
// JavaScript's \w (no u flag) is ASCII only: Hangul next to * or _ still counts as "not a word".
regex!(EM_STAR, r"(^|[^*A-Za-z0-9_])\*(?!\s)([^*]+?)\*(?![A-Za-z0-9_])");
regex!(EM_UNDER, r"(^|[^A-Za-z0-9_])_(?!\s)([^_]+?)_(?![A-Za-z0-9_])");
regex!(DEL, r"~~([^~]+)~~");
regex!(HARD_BREAK, r"(?: {2,}|\\)\n");
regex!(SLOT, "\u{0}(\\d+)\u{0}");
regex!(LIST_ITEM, r"^(\s*)([-*+]|\d{1,9}[.)])(\s+)(.*)$");
regex!(RULE, r"^ {0,3}([-*_])(?:\s*\1){2,}\s*$");
regex!(HEADING_START, r"^ {0,3}#{1,6}(\s|$)");
regex!(FENCE_START, r"^ {0,3}(```|~~~)");
regex!(FENCE, r"^ {0,3}(```+|~~~+)\s*([A-Za-z0-9_+-]*)");
regex!(HEADING, r"^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$");
regex!(QUOTE, r"^ {0,3}>");
regex!(QUOTE_MARK, r"^ {0,3}> ?");
regex!(SEPARATOR_CELL, r"^:?-{1,}:?$");
regex!(ENTITY, r"(?i)&[a-z#0-9]+;");
regex!(DIGIT, r"\d");
regex!(FIRST_PARAGRAPH, r"^<p>([\s\S]*?)</p>");
regex!(TOC_LINK, r"<a [^>]*>|</a>");

fn is_match(r: &Regex, text: &str) -> bool {
    r.is_match(text).unwrap_or(false)
}

fn caps<'t>(r: &Regex, text: &'t str) -> Option<Captures<'t>> {
    r.captures(text).ok().flatten()
}

fn group<'t>(c: &Captures<'t>, i: usize) -> Option<&'t str> {
    c.get(i).map(|m| m.as_str())
}

fn replace(r: &Regex, text: &str, f: impl Fn(&Captures) -> String) -> String {
    r.replace_all(text, |c: &Captures| f(c)).into_owned()
}

pub fn escape_html(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            c => out.push(c),
        }
    }
    out
}

/// GitHub-style heading anchors: lower case, punctuation dropped, spaces → hyphens.
pub fn slugify(text: &str) -> String {
    let lower = text.trim().to_lowercase();
    let no_tags = TAG.replace_all(&lower, "").into_owned();
    let kept = NOT_SLUG.replace_all(&no_tags, "").into_owned();
    SPACE.replace_all(&kept, "-").into_owned()
}

// ───────────────────────── paths and URLs

/// A path with "." and ".." worked out (nothing on disk is consulted).
fn lexical(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for c in path.components() {
        match c {
            Component::ParentDir => {
                out.pop();
            }
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    out
}

fn same_part(a: &std::ffi::OsStr, b: &std::ffi::OsStr) -> bool {
    if cfg!(windows) {
        a.to_string_lossy().eq_ignore_ascii_case(&b.to_string_lossy())
    } else {
        a == b
    }
}

/// `to` relative to the folder `from`, with forward slashes.
fn relative(from: &Path, to: &Path) -> String {
    let a: Vec<_> = from.components().collect();
    let b: Vec<_> = to.components().collect();
    let mut i = 0;
    while i < a.len() && i < b.len() && same_part(a[i].as_os_str(), b[i].as_os_str()) {
        i += 1;
    }
    let mut parts: Vec<String> = std::iter::repeat("..".to_string()).take(a.len() - i).collect();
    parts.extend(b[i..].iter().map(|c| c.as_os_str().to_string_lossy().into_owned()));
    parts.join("/")
}

fn decode_uri(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let (Some(h), Some(l)) = ((b[i + 1] as char).to_digit(16), (b[i + 2] as char).to_digit(16)) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// JavaScript's encodeURI.
fn encode_uri(s: &str) -> String {
    let mut out = String::new();
    for &byte in s.as_bytes() {
        let c = byte as char;
        if c.is_ascii_alphanumeric() || ";,/?:@&=+$-_.!~*'()#".contains(c) {
            out.push(c);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

struct Ctx<'a> {
    source: PathBuf,
    docs_dir: &'a Path,
    md_to_html: &'a [(PathBuf, &'static str)],
    ids: HashSet<String>,
    toc: Vec<(usize, String, String)>,
    title: String,
}

/// A relative link or picture path of the Markdown file rewritten so it works from docs/:
/// doc/images/… → images/… (docs/images/ is a copy), the other documents → their HTML page.
fn rewrite_url(url: &str, ctx: &Ctx) -> String {
    if url.is_empty() || is_match(&EXTERNAL, url) {
        return url.to_string();
    }
    let mut parts = url.split('#');
    let target = parts.next().unwrap_or("");
    let hash = parts.next().unwrap_or("");
    if target.is_empty() {
        return url.to_string();
    }
    let absolute = lexical(&ctx.source.parent().unwrap_or(Path::new("")).join(decode_uri(target)));
    let page = ctx.md_to_html.iter().find(|(md, _)| relative(md, &absolute).is_empty() && relative(&absolute, md).is_empty()).map(|(_, html)| *html);
    let doc_dir = ctx.docs_dir.parent().unwrap_or(Path::new("")).join("doc");
    let resolved = match page {
        Some(html) => ctx.docs_dir.join(html),
        None if !relative(&doc_dir, &absolute).starts_with("..") => ctx.docs_dir.join(relative(&doc_dir, &absolute)),
        None => absolute,
    };
    let rel = relative(ctx.docs_dir, &resolved);
    encode_uri(&rel) + &if hash.is_empty() { String::new() } else { format!("#{hash}") }
}

// ───────────────────────── inline Markdown

fn inline(text: &str, ctx: &Ctx) -> String {
    let slots = std::cell::RefCell::new(Vec::<String>::new());
    let keep = |html: String| {
        let mut s = slots.borrow_mut();
        s.push(html);
        format!("\u{0}{}\u{0}", s.len() - 1)
    };
    // Code spans first: nothing inside them is Markdown.
    let s = replace(&CODE_SPAN, text, |c| keep(format!("<code>{}</code>", escape_html(group(c, 2).unwrap_or("").trim()))));
    // Autolinks <https://…> and <mail@host>.
    let s = replace(&AUTOLINK, &s, |c| {
        let url = escape_html(group(c, 1).unwrap_or(""));
        keep(format!("<a href=\"{url}\">{url}</a>"))
    });
    // Images and links (the link text is Markdown itself).
    let s = replace(&IMAGE, &s, |c| {
        let title = group(c, 3).filter(|t| !t.is_empty()).map(|t| format!(" title=\"{}\"", escape_html(t))).unwrap_or_default();
        keep(format!("<img src=\"{}\" alt=\"{}\" loading=\"lazy\"{title} />", escape_html(&rewrite_url(group(c, 2).unwrap_or(""), ctx)), escape_html(group(c, 1).unwrap_or(""))))
    });
    let s = replace(&LINK, &s, |c| {
        let title = group(c, 3).filter(|t| !t.is_empty()).map(|t| format!(" title=\"{}\"", escape_html(t))).unwrap_or_default();
        keep(format!("<a href=\"{}\"{title}>{}</a>", escape_html(&rewrite_url(group(c, 2).unwrap_or(""), ctx)), inline(group(c, 1).unwrap_or(""), ctx)))
    });
    let s = escape_html(&s);
    let s = replace(&BOLD_STAR, &s, |c| format!("<strong>{}</strong>", group(c, 1).unwrap_or("")));
    let s = replace(&BOLD_UNDER, &s, |c| format!("<strong>{}</strong>", group(c, 1).unwrap_or("")));
    let s = replace(&EM_STAR, &s, |c| format!("{}<em>{}</em>", group(c, 1).unwrap_or(""), group(c, 2).unwrap_or("")));
    let s = replace(&EM_UNDER, &s, |c| format!("{}<em>{}</em>", group(c, 1).unwrap_or(""), group(c, 2).unwrap_or("")));
    let s = replace(&DEL, &s, |c| format!("<del>{}</del>", group(c, 1).unwrap_or("")));
    // Hard line breaks: two trailing spaces or a backslash.
    let s = HARD_BREAK.replace_all(&s, "<br />\n").into_owned();
    let slots = slots.borrow();
    replace(&SLOT, &s, |c| group(c, 1).and_then(|n| n.parse::<usize>().ok()).and_then(|n| slots.get(n).cloned()).unwrap_or_else(|| "undefined".into()))
}

// ───────────────────────── blocks

fn indent_of(line: &str) -> usize {
    let mut width = 0;
    for ch in line.chars() {
        match ch {
            ' ' => width += 1,
            '\t' => width += 4 - (width % 4),
            _ => break,
        }
    }
    width
}

fn dedent(line: &str, amount: usize) -> String {
    let mut removed = 0;
    let mut index = 0;
    let bytes = line.as_bytes();
    while index < bytes.len() && removed < amount && (bytes[index] == b' ' || bytes[index] == b'\t') {
        removed += if bytes[index] == b'\t' { 4 - (removed % 4) } else { 1 };
        index += 1;
    }
    line[index..].to_string()
}

fn blank(line: &str) -> bool {
    line.trim().is_empty()
}

fn split_row(line: &str) -> Vec<String> {
    let mut row = line.trim();
    if let Some(r) = row.strip_prefix('|') {
        row = r;
    }
    if row.ends_with('|') && !row.ends_with("\\|") {
        row = &row[..row.len() - 1];
    }
    let chars: Vec<char> = row.chars().collect();
    let mut cells = Vec::new();
    let mut cell = String::new();
    let mut in_code = false;
    let mut i = 0;
    while i < chars.len() {
        let ch = chars[i];
        if ch == '\\' && chars.get(i + 1) == Some(&'|') {
            cell.push('|');
            i += 2;
            continue;
        }
        if ch == '`' {
            in_code = !in_code;
        }
        if ch == '|' && !in_code {
            cells.push(cell.trim().to_string());
            cell.clear();
            i += 1;
            continue;
        }
        cell.push(ch);
        i += 1;
    }
    cells.push(cell.trim().to_string());
    cells
}

fn is_table_separator(line: &str) -> bool {
    line.contains('|') && split_row(line).iter().all(|c| is_match(&SEPARATOR_CELL, c))
}

fn is_rule(line: &str) -> bool {
    is_match(&RULE, line)
}
fn is_heading(line: &str) -> bool {
    is_match(&HEADING_START, line)
}
fn is_fence(line: &str) -> bool {
    is_match(&FENCE_START, line)
}
fn is_quote(line: &str) -> bool {
    is_match(&QUOTE, line)
}
fn is_list_item(line: &str) -> bool {
    is_match(&LIST_ITEM, line)
}
fn ordered(marker: &str) -> bool {
    is_match(&DIGIT, marker)
}

/// JavaScript's parseInt of a list marker ("3." → 3).
fn parse_int(marker: &str) -> Option<i64> {
    let digits: String = marker.chars().take_while(|c| c.is_ascii_digit()).collect();
    digits.parse().ok()
}

struct Item {
    lines: Vec<String>,
    content_indent: usize,
    start: Option<i64>,
}

fn render_blocks(lines: &[String], ctx: &mut Ctx) -> String {
    let mut out: Vec<String> = Vec::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i].as_str();
        if blank(line) {
            i += 1;
            continue;
        }

        // Fenced code.
        if let Some(fence) = caps(&FENCE, line) {
            let close = group(&fence, 1).unwrap_or("").to_string();
            let lang = group(&fence, 2).unwrap_or("").to_string();
            let mut code = Vec::new();
            i += 1;
            while i < lines.len() && !lines[i].trim().starts_with(&close) {
                code.push(lines[i].clone());
                i += 1;
            }
            i += 1;
            let class = if lang.is_empty() { String::new() } else { format!(" class=\"language-{}\"", escape_html(&lang)) };
            out.push(format!("<pre><code{class}>{}</code></pre>", escape_html(&code.join("\n"))));
            continue;
        }

        // Heading.
        if let Some(heading) = caps(&HEADING, line) {
            let level = group(&heading, 1).unwrap_or("").len();
            let html = inline(group(&heading, 2).unwrap_or(""), ctx);
            let plain = TAG.replace_all(&html, "").into_owned();
            let base = slugify(&ENTITY.replace_all(&plain, ""));
            let mut id = if base.is_empty() { "section".to_string() } else { base.clone() };
            let mut n = 1;
            while ctx.ids.contains(&id) {
                id = format!("{base}-{n}");
                n += 1;
            }
            ctx.ids.insert(id.clone());
            if level == 1 && ctx.title.is_empty() {
                // Back to plain text: page() escapes the title once more for <title>.
                ctx.title = plain.replace("&#39;", "'").replace("&quot;", "\"").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
            }
            if level == 2 || level == 3 {
                ctx.toc.push((level, id.clone(), html.clone()));
            }
            let anchor = if level >= 2 { format!(" <a class=\"anchor\" href=\"#{id}\" aria-hidden=\"true\">#</a>") } else { String::new() };
            out.push(format!("<h{level} id=\"{id}\">{html}{anchor}</h{level}>"));
            i += 1;
            continue;
        }

        if is_rule(line) {
            out.push("<hr />".into());
            i += 1;
            continue;
        }

        // Blockquote.
        if is_quote(line) {
            let mut quoted = Vec::new();
            while i < lines.len() && !blank(&lines[i]) && (is_quote(&lines[i]) || !quoted.is_empty()) {
                if !is_quote(&lines[i]) && (is_heading(&lines[i]) || is_fence(&lines[i]) || is_list_item(&lines[i])) {
                    break;
                }
                quoted.push(QUOTE_MARK.replace(&lines[i], "").into_owned());
                i += 1;
            }
            let inner = render_blocks(&quoted, ctx);
            out.push(format!("<blockquote>{inner}</blockquote>"));
            continue;
        }

        // Table.
        if line.contains('|') && i + 1 < lines.len() && is_table_separator(&lines[i + 1]) {
            let head = split_row(line);
            let align: Vec<&str> = split_row(&lines[i + 1])
                .iter()
                .map(|c| if c.starts_with(':') && c.ends_with(':') { "center" } else if c.ends_with(':') { "right" } else if c.starts_with(':') { "left" } else { "" })
                .collect();
            i += 2;
            let mut rows = Vec::new();
            while i < lines.len() && !blank(&lines[i]) && lines[i].contains('|') {
                rows.push(split_row(&lines[i]));
                i += 1;
            }
            let cell = |tag: &str, text: &str, index: usize, ctx: &Ctx| {
                let style = align.get(index).filter(|a| !a.is_empty()).map(|a| format!(" style=\"text-align:{a}\"")).unwrap_or_default();
                format!("<{tag}{style}>{}</{tag}>", inline(text, ctx))
            };
            let thead: String = head.iter().enumerate().map(|(index, text)| cell("th", text, index, ctx)).collect();
            let tbody: String = rows.iter().map(|row| format!("<tr>{}</tr>", (0..head.len()).map(|index| cell("td", row.get(index).map(String::as_str).unwrap_or(""), index, ctx)).collect::<String>())).collect();
            out.push(format!("<div class=\"table-wrap\"><table><thead><tr>{thead}</tr></thead><tbody>{tbody}</tbody></table></div>"));
            continue;
        }

        // List.
        if let Some(first) = caps(&LIST_ITEM, line) {
            let base = indent_of(group(&first, 1).unwrap_or(""));
            let is_ordered = ordered(group(&first, 2).unwrap_or(""));
            let mut items: Vec<Item> = Vec::new();
            let mut loose = false;
            while i < lines.len() {
                let row = lines[i].as_str();
                let item = caps(&LIST_ITEM, row);
                if let Some(item) = item.as_ref().filter(|it| indent_of(group(it, 1).unwrap_or("")) <= base + 1 && ordered(group(it, 2).unwrap_or("")) == is_ordered) {
                    let marker = group(item, 2).unwrap_or("");
                    let content_indent = indent_of(group(item, 1).unwrap_or("")) + marker.chars().count() + group(item, 3).unwrap_or("").chars().count().min(4);
                    items.push(Item { lines: vec![group(item, 4).unwrap_or("").to_string()], content_indent, start: parse_int(marker) });
                    i += 1;
                    continue;
                }
                if blank(row) {
                    // A blank line continues the list only when indented content (or another item) follows.
                    let mut next = i + 1;
                    while next < lines.len() && blank(&lines[next]) {
                        next += 1;
                    }
                    let following = lines.get(next);
                    let same_list = following.and_then(|f| caps(&LIST_ITEM, f)).is_some_and(|ni| indent_of(group(&ni, 1).unwrap_or("")) <= base + 1 && ordered(group(&ni, 2).unwrap_or("")) == is_ordered);
                    if let Some(following) = following {
                        if indent_of(following) > base + 1 || same_list {
                            let current = items.last_mut().unwrap();
                            if indent_of(following) >= current.content_indent || same_list {
                                loose = loose || same_list || indent_of(following) >= current.content_indent;
                            }
                            current.lines.push(String::new());
                            i += 1;
                            continue;
                        }
                    }
                    break;
                }
                let next_is_separator = lines.get(i + 1).is_some_and(|l| is_table_separator(l));
                if indent_of(row) > base + 1 || (item.is_none() && !is_heading(row) && !is_fence(row) && !is_rule(row) && !is_quote(row) && !(row.contains('|') && next_is_separator)) {
                    // Indented content belongs to the item; an unindented plain line is a lazy continuation.
                    let current = items.last_mut().unwrap();
                    let text = if indent_of(row) > base + 1 { dedent(row, current.content_indent) } else { row.trim().to_string() };
                    current.lines.push(text);
                    i += 1;
                    continue;
                }
                break;
            }
            let tag = if is_ordered { "ol" } else { "ul" };
            let start_attr = match items.first().and_then(|it| it.start) {
                Some(n) if is_ordered && n != 1 => format!(" start=\"{n}\""),
                None if is_ordered => " start=\"NaN\"".into(),
                _ => String::new(),
            };
            let mut body = String::new();
            for item in &items {
                let mut html = render_blocks(&item.lines, ctx);
                if !loose {
                    html = FIRST_PARAGRAPH.replace(&html, "$1").into_owned();
                }
                body.push_str(&format!("<li>{html}</li>"));
            }
            out.push(format!("<{tag}{start_attr}>{body}</{tag}>"));
            continue;
        }

        // Paragraph.
        let mut para: Vec<String> = Vec::new();
        while i < lines.len()
            && !blank(&lines[i])
            && !is_heading(&lines[i])
            && !is_fence(&lines[i])
            && !is_rule(&lines[i])
            && !is_quote(&lines[i])
            && !(!para.is_empty() && is_list_item(&lines[i]))
            && !(lines[i].contains('|') && lines.get(i + 1).is_some_and(|l| is_table_separator(l)))
        {
            para.push(lines[i].trim_start().to_string());
            i += 1;
        }
        if para.is_empty() {
            para.push(lines[i].clone());
            i += 1;
        }
        out.push(format!("<p>{}</p>", inline(&para.join("\n"), ctx)));
    }
    out.join("\n")
}

/// Markdown → (html, toc, title). `source` is the Markdown file's path (for relative links).
fn markdown_to_html(markdown: &str, source: &Path, docs_dir: &Path, md_to_html: &[(PathBuf, &'static str)]) -> (String, Vec<(usize, String, String)>, String) {
    let mut ctx = Ctx { source: source.to_path_buf(), docs_dir, md_to_html, ids: HashSet::new(), toc: Vec::new(), title: String::new() };
    let text = markdown.strip_prefix('\u{feff}').unwrap_or(markdown).replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<String> = text.split('\n').map(String::from).collect();
    let html = render_blocks(&lines, &mut ctx);
    (html, ctx.toc, ctx.title)
}

// ───────────────────────── page

const CSS: &str = include_str!("docs.css");

/// The flag of `language` (src/flags.js: the 한국어 / English button shows the other language's flag).
fn language_flag(language: &str) -> Result<String> {
    let flags = std::fs::read_to_string(root().join("src").join("flags.js"))?;
    let name = if language == "ko" { "korea" } else { "unitedKingdom" };
    let start = flags.find(&format!("const {name} = `")).with_context(|| format!("src/flags.js has no {name}"))? + format!("const {name} = `").len();
    let end = flags[start..].find('`').context("src/flags.js: unterminated flag")? + start;
    Ok(flags[start..end].replace("\r\n", "\n"))
}

fn page(info: &PageInfo, title: &str, html: &str, toc: &[(usize, String, String)], version: &str) -> Result<String> {
    let (lang, contents) = (info.lang, if info.lang == "ko" { "목차" } else { "Contents" });
    let toc_html = if toc.is_empty() {
        "<nav class=\"toc\" aria-hidden=\"true\"></nav>".to_string()
    } else {
        let items: String = toc.iter().map(|(level, id, html)| format!("<li class=\"h{level}\"><a href=\"#{id}\">{}</a></li>", TOC_LINK.replace_all(html, ""))).collect();
        format!("<nav class=\"toc\" aria-label=\"{contents}\"><p class=\"toc-title\">{contents}</p><ul>{items}</ul></nav>")
    };
    let other_lang = if lang == "ko" { "en" } else { "ko" };
    let switch = format!("<a class=\"lang\" href=\"{}\" hreflang=\"{other_lang}\">{}<span>{}</span></a>", escape_html(info.other), language_flag(other_lang)?, escape_html(info.other_label));
    let v = escape_html(version);
    Ok(format!(
        "<!doctype html>\n<html lang=\"{lang}\">\n<head>\n<meta charset=\"utf-8\" />\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\" />\n<meta name=\"generator\" content=\"MyMDShare cargo xtask docs\" />\n<title>{}</title>\n<style>{CSS}</style>\n</head>\n<body>\n<header class=\"topbar\"><span class=\"brand\">MyMDShare <small>v{v}</small></span><span class=\"grow\"></span>{switch}</header>\n<div class=\"layout\">\n{toc_html}\n<main>\n{html}\n</main>\n</div>\n<footer>MyMDShare v{v} · © SHKWON (knix008@naver.com)</footer>\n</body>\n</html>\n",
        escape_html(title)
    ))
}

fn placeholder(info: &PageInfo) -> String {
    if info.lang == "ko" {
        format!("# {}\n\n튜토리얼 문서는 아직 만들어지지 않았습니다.\n\n`cargo xtask tutorial docs`를 실행하면 튜토리얼의 각 단계를 캡처해 이 문서(`doc/Tutorial.md`)와 그림을 만들고 이 페이지도 다시 만듭니다.\n\n사용법은 [사용 설명서](UsersGuide.md)를 보세요.\n", info.title)
    } else {
        format!("# {}\n\nThe tutorial document has not been generated yet.\n\nRun `cargo xtask tutorial docs` to capture every tutorial step into this document (`doc/Tutorial.en.md`) and its pictures; it rebuilds this page too.\n\nSee the [User's guide](UsersGuide.en.md) for how to use MyMDShare.\n", info.title)
    }
}

/// Writes the four pages (and copies the pictures), saying what it made; returns the pages.
pub fn build() -> Result<Vec<PathBuf>> {
    build_with(true)
}

/// As build(); `report`: print a line per page.
pub fn build_with(report: bool) -> Result<Vec<PathBuf>> {
    let root = root();
    let docs_dir = root.join("docs");
    std::fs::create_dir_all(&docs_dir)?;
    let version = util::version()?;
    let md_to_html: Vec<(PathBuf, &'static str)> = PAGES.iter().map(|p| (lexical(&root.join(p.input)), p.output)).collect();
    // The pictures: docs/images/ is a fresh copy of doc/images/.
    let images = docs_dir.join("images");
    if images.exists() {
        std::fs::remove_dir_all(&images).context("removing docs/images")?;
    }
    let source_images = root.join("doc").join("images");
    let copied = if source_images.exists() { util::copy_dir(&source_images, &images, &|_| false)? } else { std::fs::create_dir_all(&images)?; 0 };
    if report {
        println!("  docs/images/  ({copied} pictures) ← doc/images/");
    }
    let mut written = Vec::new();
    for info in &PAGES {
        let input = root.join(info.input);
        let exists = input.exists();
        let markdown = if exists { std::fs::read_to_string(&input).with_context(|| format!("reading {}", info.input))? } else { placeholder(info) };
        let (html, toc, title) = markdown_to_html(&markdown, &lexical(&input), &docs_dir, &md_to_html);
        let output = docs_dir.join(info.output);
        std::fs::write(&output, page(info, if title.is_empty() { info.title } else { &title }, &html, &toc, &version)?)?;
        if report {
            println!("  docs/{}  ({:.1} KB) ← {}", info.output, std::fs::metadata(&output)?.len() as f64 / 1024.0, if exists { info.input.to_string() } else { format!("no {} → placeholder page", info.input) });
        }
        written.push(output);
    }
    Ok(written)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn html(md: &str) -> String {
        let root = root();
        markdown_to_html(md, &root.join("doc").join("UsersGuide.md"), &root.join("docs"), &[]).0
    }

    #[test]
    fn slugs_like_github() {
        assert_eq!(slugify("1. 시작하기 (Start)"), "1-시작하기-start");
        assert_eq!(slugify("  Hello, World!  "), "hello-world");
    }

    #[test]
    fn inline_markup() {
        assert_eq!(html("**굵게** *기울임* `a<b` ~~x~~"), "<p><strong>굵게</strong> <em>기울임</em> <code>a&lt;b</code> <del>x</del></p>");
        assert_eq!(html("snake_case_name stays"), "<p>snake_case_name stays</p>");
        assert_eq!(html("[link](https://example.com \"t\")"), "<p><a href=\"https://example.com\" title=\"t\">link</a></p>");
        assert_eq!(html("![pic](images/ko/tutorial/01-a.jpg)"), "<p><img src=\"images/ko/tutorial/01-a.jpg\" alt=\"pic\" loading=\"lazy\" /></p>");
    }

    #[test]
    fn blocks() {
        assert_eq!(html("# T\n\n## A b\n## A b"), "<h1 id=\"t\">T</h1>\n<h2 id=\"a-b\">A b <a class=\"anchor\" href=\"#a-b\" aria-hidden=\"true\">#</a></h2>\n<h2 id=\"a-b-1\">A b <a class=\"anchor\" href=\"#a-b-1\" aria-hidden=\"true\">#</a></h2>");
        assert_eq!(html("- a\n- b\n  - c"), "<ul><li>a</li><li>b\n<ul><li>c</li></ul></li></ul>");
        assert_eq!(html("3. x\n4. y"), "<ol start=\"3\"><li>x</li><li>y</li></ol>");
        assert_eq!(html("| a | b |\n|:-|-:|\n| 1 | 2 |"), "<div class=\"table-wrap\"><table><thead><tr><th style=\"text-align:left\">a</th><th style=\"text-align:right\">b</th></tr></thead><tbody><tr><td style=\"text-align:left\">1</td><td style=\"text-align:right\">2</td></tr></tbody></table></div>");
        assert_eq!(html("```js\nx<1\n```"), "<pre><code class=\"language-js\">x&lt;1</code></pre>");
        assert_eq!(html("> q\n\n---"), "<blockquote><p>q</p></blockquote>\n<hr />");
    }

    #[test]
    fn urls() {
        assert_eq!(encode_uri("a b/한"), "a%20b/%ED%95%9C");
        assert_eq!(decode_uri("a%20b"), "a b");
        assert_eq!(relative(Path::new("/x/docs"), Path::new("/x/docs/tutorial/i.png")), "tutorial/i.png");
        assert_eq!(relative(Path::new("/x/docs"), Path::new("/x/README.md")), "../README.md");
    }
}
