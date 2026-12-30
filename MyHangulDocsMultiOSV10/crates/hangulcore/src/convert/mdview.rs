//! Markdown documents as HTML for the Markdown editor's preview, for printing and for web pages. The answer holds nothing that could
//! run: of HTML in the text only plain marks and pictures are kept, links lead to known places.
use super::mdext::{anchor, events};
use pulldown_cmark::{Alignment, BlockQuoteKind, CodeBlockKind, Event, HeadingLevel, Tag, TagEnd};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fmt::Write;

/// Marks that may stand in the text, and those of them that hold blocks.
const MARKS: [&str; 62] = ["br", "hr", "wbr", "kbd", "sub", "sup", "u", "s", "b", "i", "em", "strong", "mark", "small", "big", "ins", "del", "strike", "p", "div", "center", "details", "summary", "span", "font", "figure", "figcaption", "img", "q", "cite",
    "abbr", "code", "var", "samp", "tt", "dfn", "time", "a", "ruby", "rt", "rp", "dl", "dt", "dd", "ul", "ol", "li", "table", "caption", "thead", "tbody", "tfoot", "tr", "th", "td", "pre", "blockquote", "h1", "h2", "h3", "h4", "h5"];
const HOLD: [&str; 11] = ["div", "center", "details", "figure", "table", "dl", "ul", "ol", "blockquote", "pre", "figcaption"];
/// The looks a mark may ask for: colours, sizes and sides, never an address.
fn looks(css: &str) -> String {
    const KNOWN: [&str; 14] = ["color", "background-color", "background", "font-size", "font-weight", "font-style", "font-family", "text-align", "text-decoration", "line-height", "width", "border", "padding", "vertical-align"];
    let mut o = String::new();
    for (k, v) in css.split(';').filter_map(|d| d.split_once(':')) {
        let (k, v) = (k.trim().to_lowercase(), v.trim());
        let low = v.to_lowercase();
        if v.is_empty() || !KNOWN.contains(&k.as_str()) || low.contains("url") || low.contains("expression") || !v.chars().all(|c| c.is_alphanumeric() || " #%.,()-_+".contains(c)) { continue }
        if !o.is_empty() { o.push(';') }
        let _ = write!(o, "{k}:{v}");
    }
    o
}

pub fn esc(t: &str) -> String {
    let mut o = String::with_capacity(t.len() + 8);
    for c in t.chars() {
        match c { '&' => o += "&amp;", '<' => o += "&lt;", '>' => o += "&gt;", '"' => o += "&quot;", '\'' => o += "&#39;", '\0' => o.push('\u{fffd}'), c => o.push(c) }
    }
    o
}
/// A link that may be followed, or nothing.
fn safe(u: &str) -> Option<&str> {
    let u = u.trim();
    let plain: String = u.chars().filter(|c| !c.is_control() && !c.is_whitespace()).collect::<String>().to_lowercase();
    match plain.find([':', '/', '#', '?']) {
        Some(i) if plain.as_bytes()[i] == b':' => ["http", "https", "mailto", "tel"].contains(&&plain[..i]).then_some(u),
        _ => Some(u),
    }
}
/// Where a picture may come from: a file beside the text, the web, or the text itself.
fn picture(u: &str) -> Option<&str> {
    let u = u.trim();
    let low = u.to_lowercase();
    if low.starts_with("data:") { return (low.starts_with("data:image/")).then_some(u); }
    // C:\… is a file, not a kind of address.
    if low.len() > 2 && low.as_bytes()[1] == b':' && low.as_bytes()[0].is_ascii_alphabetic() { return Some(u); }
    match low.find([':', '/', '#', '?']) { Some(i) if low.as_bytes()[i] == b':' => ["http", "https"].contains(&&low[..i]).then_some(u), _ => Some(u) }
}
fn width(t: &str) -> Option<String> {
    let t = t.trim();
    let n: String = t.chars().take_while(char::is_ascii_digit).collect();
    if n.is_empty() || n.len() > 4 || n.trim_start_matches('0').is_empty() { return None; }
    match &t[n.len()..] { "" | "px" => Some(format!("{n}px")), "%" => Some(format!("{n}%")), _ => None }
}

/// `name="value"` pairs of a mark; the names in small letters, the values as they are meant.
fn attributes(mut t: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    loop {
        t = t.trim_start_matches(|c: char| c.is_whitespace() || c == '/');
        let n = t.find(|c: char| c.is_whitespace() || "=/>".contains(c)).unwrap_or(t.len());
        if n == 0 { return out; }
        let name = t[..n].to_lowercase();
        t = t[n..].trim_start();
        let mut value = String::new();
        if let Some(r) = t.strip_prefix('=') {
            let r = r.trim_start();
            let (v, rest) = match r.chars().next() {
                Some(q @ ('"' | '\'')) => { let e = r[1..].find(q).map_or(r.len(), |i| i + 1); (&r[1..e], r.get(e + 1..).unwrap_or("")) }
                _ => r.split_at(r.find(char::is_whitespace).unwrap_or(r.len())),
            };
            value = v.replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&amp;", "&");
            t = rest;
        }
        out.push((name, value));
    }
}
/// The end of the mark that begins here; `>` within quotes does not count.
fn mark_end(t: &str) -> Option<usize> {
    let mut quote = None;
    for (i, c) in t.char_indices() {
        match (quote, c) { (None, '"' | '\'') => quote = Some(c), (Some(q), c) if q == c => quote = None, (None, '>') => return Some(i), _ => {} }
    }
    None
}

struct Page<'a> {
    text: &'a str,
    plain: bool,
    out: String,
    lines: Vec<usize>,
    /// How many UTF-16 units lie before each line: the page counts in them.
    units: Vec<usize>,
    heads: Vec<Value>,
    names: HashMap<String, usize>,
    notes: Vec<String>,
    /// HTML marks that were opened in the text and not closed yet.
    open: Vec<String>,
    comment: bool,
    pictures: usize,
}
impl Page<'_> {
    fn line(&self, at: usize) -> usize { self.lines.partition_point(|l| *l <= at) - 1 }
    fn unit(&self, at: usize) -> usize { let l = self.line(at); self.units[l] + self.text[self.lines[l]..at].encode_utf16().count() }
    fn note(&mut self, name: &str) -> usize { self.notes.iter().position(|n| n == name).unwrap_or_else(|| { self.notes.push(name.into()); self.notes.len() - 1 }) + 1 }
    /// Words of the text; addresses in them become links.
    fn words(&mut self, t: &str, linked: bool) {
        let mut rest = t;
        while !linked {
            let Some(i) = ["https://", "http://"].iter().filter_map(|p| rest.find(p)).min() else { break };
            let from = &rest[i..];
            let mut n = from.find(|c: char| c.is_whitespace() || "<>\"'`|".contains(c)).unwrap_or(from.len());
            // A full stop or a bracket after the address is not a part of it.
            while let Some(c) = from[..n].chars().last().filter(|c| ".,;:!?)]}*_~。、".contains(*c)) {
                if c == ')' && from[..n].matches('(').count() >= from[..n].matches(')').count() { break }
                n -= c.len_utf8();
            }
            self.out += &esc(&rest[..i]);
            if n > 8 { let u = esc(&from[..n]); let _ = write!(self.out, "<a href=\"{u}\">{u}</a>"); } else { self.out += &esc(&from[..n]) }
            rest = &from[n..];
        }
        self.out += &esc(rest);
    }
    fn image(&mut self, src: &str, alt: &str, title: &str, wide: Option<String>, side: &str, at: (usize, usize)) {
        self.pictures += 1;
        let Some(src) = picture(src) else { self.out += &esc(alt); return };
        let _ = write!(self.out, "<img data-src=\"{}\" alt=\"{}\"", esc(src), esc(alt));
        if !title.is_empty() { let _ = write!(self.out, " title=\"{}\"", esc(title)); }
        if let Some(w) = wide { let _ = write!(self.out, " style=\"width:{w}\""); }
        if ["left", "right", "center"].contains(&side) { let _ = write!(self.out, " class=\"pic-{side}\""); }
        if !self.plain { let _ = write!(self.out, " data-at=\"{},{}\"", self.unit(at.0), self.unit(at.1)); }
        self.out.push('>');
    }
    /// HTML within the text: marks that are known, everything else as the letters it is made of.
    fn html(&mut self, t: &str, at: usize) {
        let mut i = 0;
        while i < t.len() {
            if self.comment { match t[i..].find("-->") { Some(e) => { self.comment = false; i += e + 3; continue } None => return } }
            let Some(o) = t[i..].find('<') else { self.out += &esc(&t[i..]); return };
            self.out += &esc(&t[i..i + o]);
            i += o;
            let s = &t[i..];
            if s.starts_with("<!--") { self.comment = true; i += 4; continue; }
            let shut = s.starts_with("</");
            let name: String = s[if shut { 2 } else { 1 }..].chars().take_while(char::is_ascii_alphanumeric).collect::<String>().to_lowercase();
            let end = mark_end(s);
            let (Some(e), true) = (end, MARKS.contains(&name.as_str())) else { self.out += "&lt;"; i += 1; continue };
            let had = if shut { vec![] } else { attributes(&s[1 + name.len()..e]) };
            let get = |k: &str| had.iter().find(|a| a.0 == k).map_or("", |a| a.1.as_str());
            if shut {
                if let Some(p) = self.open.iter().rposition(|n| *n == name) { for n in self.open.drain(p..).rev() { let _ = write!(self.out, "</{n}>"); } }
            } else if name == "img" {
                self.image(get("src"), get("alt"), get("title"), width(get("width")), &get("align").to_lowercase(), (at + i, at + i + e + 1));
            } else if ["br", "hr", "wbr"].contains(&name.as_str()) {
                let _ = write!(self.out, "<{name}>");
            } else {
                let _ = write!(self.out, "<{name}");
                let side = get("align").to_lowercase();
                let mut css = looks(get("style"));
                let mut add = |s: String| { if !css.is_empty() { css.push(';') } css += &s };
                if ["left", "right", "center"].contains(&side.as_str()) { add(format!("text-align:{side}")) }
                if name == "font" {
                    let ink = looks(&format!("color:{}", get("color")));
                    if !ink.is_empty() { add(ink) }
                    if let Some(n) = get("size").parse::<usize>().ok().filter(|n| (1..=7).contains(n)) { add(format!("font-size:{}", ["0.63em", "0.82em", "1em", "1.13em", "1.5em", "2em", "3em"][n - 1])) }
                }
                if !css.is_empty() { let _ = write!(self.out, " style=\"{}\"", esc(&css)); }
                if !get("title").is_empty() { let _ = write!(self.out, " title=\"{}\"", esc(get("title"))); }
                if name == "a" { if let Some(u) = safe(get("href")).filter(|u| !u.is_empty()) { let _ = write!(self.out, " href=\"{}\"", esc(u)); } }
                for k in ["colspan", "rowspan", "start"] { if let Ok(n) = get(k).parse::<u16>() { let _ = write!(self.out, " {k}=\"{n}\""); } }
                if name == "details" && had.iter().any(|a| a.0 == "open") { self.out += " open"; }
                self.out.push('>');
                self.open.push(name);
            }
            i += e + 1;
        }
    }
    fn close(&mut self) { for n in std::mem::take(&mut self.open).iter().rev() { let _ = write!(self.out, "</{n}>"); } }
}

/// `plain`: for printing and for files, without what the preview needs to find its way back.
/// `korean`: the language of the words the program itself puts in.
pub fn render(text: &str, plain: bool, korean: bool) -> Value {
    let mut lines = vec![0];
    let mut units = vec![0];
    for (i, _) in text.match_indices('\n') { units.push(units[units.len() - 1] + text[lines[lines.len() - 1]..=i].encode_utf16().count()); lines.push(i + 1); }
    let mut p = Page { text, plain, out: String::with_capacity(text.len() * 2), lines, units, heads: vec![], names: HashMap::new(), notes: vec![], open: vec![], comment: false, pictures: 0 };
    let (mut depth, mut wrapped, mut linked, mut meta) = (0usize, false, 0usize, false);
    let mut code: Option<(String, String)> = None;
    let mut head: Option<(usize, String)> = None;
    let mut image: Option<(String, String, String, (usize, usize))> = None;
    let mut sides: Vec<Alignment> = vec![];
    let (mut cell, mut top, mut dead) = (0, false, vec![]);
    let (mut tasks, mut done, mut links, mut tables) = (0, 0, 0, 0);
    for (e, r) in events(text) {
        let begins = matches!(e, Event::Start(_));
        let ends = matches!(e, Event::End(_));
        if !ends && depth == 0 && !plain && !wrapped {
            let last = r.end.saturating_sub(1).max(r.start);
            let _ = write!(p.out, "<div class=\"block\" data-line=\"{}\" data-last=\"{}\">", p.line(r.start), p.line(last));
            wrapped = true;
        }
        if begins { depth += 1 }
        match e {
            Event::Start(t) => match t {
                Tag::Paragraph => p.out += "<p>",
                Tag::Heading { level, .. } => { let _ = write!(p.out, "<h{}", level as usize); head = Some((p.out.len(), String::new())); p.out.push('>') }
                Tag::BlockQuote(kind) => p.out += &match kind {
                    None => "<blockquote>".to_string(),
                    Some(k) => { let (c, name) = match k { BlockQuoteKind::Note => ("note", if korean { "참고" } else { "Note" }), BlockQuoteKind::Tip => ("tip", if korean { "팁" } else { "Tip" }), BlockQuoteKind::Important => ("important", if korean { "중요" } else { "Important" }), BlockQuoteKind::Warning => ("warning", if korean { "주의" } else { "Warning" }), BlockQuoteKind::Caution => ("caution", if korean { "위험" } else { "Caution" }) }; format!("<blockquote class=\"{c}\"><p class=\"kind\">{name}</p>") }
                },
                Tag::CodeBlock(k) => code = Some((match k { CodeBlockKind::Fenced(l) => l.split([' ', ',']).next().unwrap_or("").to_lowercase(), CodeBlockKind::Indented => String::new() }, String::new())),
                Tag::List(None) => p.out += "<ul>",
                Tag::List(Some(1)) => p.out += "<ol>",
                Tag::List(Some(n)) => { let _ = write!(p.out, "<ol start=\"{n}\">"); }
                Tag::Item => p.out += "<li>",
                Tag::FootnoteDefinition(n) => { let i = p.note(&n); let _ = write!(p.out, "<div class=\"foot\" id=\"foot-{i}\"><sup>{i}</sup>"); }
                Tag::Table(a) => { tables += 1; sides = a; p.out += "<table>" }
                Tag::TableHead => { cell = 0; top = true; let l = p.line(r.start); p.out += "<thead>"; if plain { p.out += "<tr>" } else { let _ = write!(p.out, "<tr data-row=\"{l}\">"); } }
                Tag::TableRow => { cell = 0; let l = p.line(r.start); if plain { p.out += "<tr>" } else { let _ = write!(p.out, "<tr data-row=\"{l}\">"); } }
                Tag::TableCell => { let s = match sides.get(cell) { Some(Alignment::Left) => " style=\"text-align:left\"", Some(Alignment::Center) => " style=\"text-align:center\"", Some(Alignment::Right) => " style=\"text-align:right\"", _ => "" }; let _ = write!(p.out, "<{}{s}>", if top { "th" } else { "td" }); cell += 1 }
                Tag::Emphasis => p.out += "<em>",
                Tag::Strong => p.out += "<strong>",
                Tag::Strikethrough => p.out += "<del>",
                Tag::Superscript => p.out += "<sup>",
                Tag::Subscript => p.out += "<sub>",
                Tag::DefinitionList => p.out += "<dl>",
                Tag::DefinitionListTitle => p.out += "<dt>",
                Tag::DefinitionListDefinition => p.out += "<dd>",
                Tag::Link { dest_url, title, .. } => {
                    links += 1; linked += 1;
                    let to = safe(&dest_url);
                    dead.push(to.is_none());
                    if let Some(u) = to { let _ = write!(p.out, "<a href=\"{}\"", esc(u)); if !title.is_empty() { let _ = write!(p.out, " title=\"{}\"", esc(&title)); } p.out.push('>') }
                }
                Tag::Image { dest_url, title, .. } => image = Some((dest_url.to_string(), title.to_string(), String::new(), (r.start, r.end))),
                Tag::MetadataBlock(_) => meta = true,
                _ => {}
            },
            Event::End(t) => match t {
                TagEnd::Paragraph => p.out += "</p>\n",
                TagEnd::Heading(l) => {
                    if let Some((at, words)) = head.take() {
                        let base = anchor(&words);
                        let n = p.names.entry(base.clone()).or_insert(0);
                        let id = if *n == 0 { base } else { format!("{base}-{n}") };
                        *n += 1;
                        p.out.insert_str(at, &format!(" id=\"{}\"", esc(&id)));
                        let level = match l { HeadingLevel::H1 => 1, HeadingLevel::H2 => 2, HeadingLevel::H3 => 3, HeadingLevel::H4 => 4, HeadingLevel::H5 => 5, HeadingLevel::H6 => 6 };
                        let _ = writeln!(p.out, "</h{level}>");
                        let line = p.line(r.start);
                        p.heads.push(json!([level, words, id, line]));
                    }
                }
                TagEnd::BlockQuote(_) => p.out += "</blockquote>\n",
                TagEnd::CodeBlock => if let Some((l, t)) = code.take() { let _ = writeln!(p.out, "<pre{}><code>{}</code></pre>", if l.is_empty() { String::new() } else { format!(" data-language=\"{}\"", esc(&l)) }, colours(&l, &t)); },
                TagEnd::List(true) => p.out += "</ol>\n",
                TagEnd::List(false) => p.out += "</ul>\n",
                TagEnd::Item => p.out += "</li>\n",
                TagEnd::FootnoteDefinition => p.out += "</div>\n",
                TagEnd::Table => p.out += "</tbody></table>\n",
                TagEnd::TableHead => { top = false; p.out += "</tr></thead><tbody>" }
                TagEnd::TableRow => p.out += "</tr>",
                TagEnd::TableCell => p.out += if top { "</th>" } else { "</td>" },
                TagEnd::Emphasis => p.out += "</em>",
                TagEnd::Strong => p.out += "</strong>",
                TagEnd::Strikethrough => p.out += "</del>",
                TagEnd::Superscript => p.out += "</sup>",
                TagEnd::Subscript => p.out += "</sub>",
                TagEnd::DefinitionList => p.out += "</dl>\n",
                TagEnd::DefinitionListTitle => p.out += "</dt>",
                TagEnd::DefinitionListDefinition => p.out += "</dd>",
                TagEnd::Link => { linked -= 1; if dead.pop() == Some(false) { p.out += "</a>" } }
                TagEnd::Image => if let Some((src, title, alt, at)) = image.take() { p.image(&src, &alt, &title, None, "", at) },
                TagEnd::MetadataBlock(_) => meta = false,
                _ => {}
            },
            Event::Text(t) => {
                if let Some(h) = &mut head { h.1 += &t }
                if meta {} else if let Some(c) = &mut code { c.1 += &t } else if let Some(i) = &mut image { i.2 += &t } else { let within = linked > 0 || p.open.iter().any(|n| n == "a"); p.words(&t, within) }
            }
            Event::Code(t) => { if let Some(h) = &mut head { h.1 += &t } if let Some(i) = &mut image { i.2 += &t } else { let _ = write!(p.out, "<code>{}</code>", esc(&t)); } }
            Event::Html(t) | Event::InlineHtml(t) => if image.is_none() { p.html(&t, r.start) },
            Event::SoftBreak => if let Some(i) = &mut image { i.2.push(' ') } else { p.out.push('\n') },
            Event::HardBreak => p.out += "<br>\n",
            Event::Rule => p.out += "<hr>\n",
            Event::FootnoteReference(n) => { let i = p.note(&n); let _ = write!(p.out, "<sup><a href=\"#foot-{i}\">{i}</a></sup>"); }
            Event::TaskListMarker(on) => {
                tasks += 1; done += usize::from(on);
                if plain { p.out += if on { "☑ " } else { "☐ " } } else { let _ = write!(p.out, "<input type=\"checkbox\" data-task=\"{}\"{}> ", p.unit(r.start), if on { " checked" } else { "" }); }
            }
            Event::InlineMath(t) => { if let Some(h) = &mut head { h.1 += &t } if let Some(i) = &mut image { i.2 += &t } else { p.out += &super::mathml::to_mathml(&t, false) } }
            Event::DisplayMath(t) => { if let Some(i) = &mut image { i.2 += &t } else { p.out += &super::mathml::to_mathml(&t, true) } }
        }
        if ends { depth -= 1 }
        // A mark that holds blocks goes on over the blocks that follow.
        if depth == 0 && !begins && !p.open.iter().any(|n| HOLD.contains(&n.as_str())) { p.close(); if wrapped { p.out += "</div>\n"; wrapped = false } }
    }
    p.close();
    if wrapped { p.out += "</div>\n" }
    json!({ "html": p.out, "heads": p.heads, "count": { "lines": p.lines.len(), "words": text.split_whitespace().count(), "letters": text.chars().filter(|c| !c.is_whitespace()).count(), "characters": text.chars().filter(|c| *c != '\n').count(), "tasks": tasks, "done": done, "links": links, "pictures": p.pictures, "tables": tables } })
}

/// Colours for the code of the usual languages: remarks, texts, numbers and words of the language.
fn colours(language: &str, t: &str) -> String {
    const WORDS: &str = "abstract and as async await bool boolean break byte case catch char class const constexpr continue crate def default del delete do double elif else end enum except export extends extern false False final finally float fn for from func function go if impl implements import in include int interface is lambda let long loop match mod module move mut namespace new nil None not null nullptr operator or override package pass private protected pub public raise ref return self short signed static string struct super switch template then this throw trait true True try type typedef typeof undefined union unsafe unsigned until use using var virtual void where while with yield select insert update create table into values group order by join on set echo exit local fi done esac";
    if language.is_empty() || ["text", "txt", "plain"].contains(&language) { return esc(t); }
    let words: HashSet<&str> = WORDS.split(' ').collect();
    let hash = ["python", "py", "sh", "bash", "shell", "yaml", "yml", "toml", "ruby", "rb", "r", "perl", "make", "makefile", "dockerfile", "powershell", "ps1", "ini", "conf"].contains(&language);
    let line = if hash { "#" } else if ["sql", "lua", "haskell"].contains(&language) { "--" } else if ["html", "xml", "css", "json"].contains(&language) { "\0" } else { "//" };
    let mut o = String::with_capacity(t.len() * 2);
    let put = |o: &mut String, c: &str, w: &str| { let _ = write!(o, "<i class=\"{c}\">{}</i>", esc(w)); };
    let mut i = 0;
    while i < t.len() {
        let s = &t[i..];
        let Some(c) = s.chars().next() else { break };
        let n = if s.starts_with(line) { let n = s.find('\n').unwrap_or(s.len()); put(&mut o, "rem", &s[..n]); n }
            else if !hash && s.starts_with("/*") { let n = s.find("*/").map_or(s.len(), |e| e + 2); put(&mut o, "rem", &s[..n]); n }
            else if s.starts_with("<!--") { let n = s.find("-->").map_or(s.len(), |e| e + 3); put(&mut o, "rem", &s[..n]); n }
            else if c == '"' || c == '\'' || c == '`' {
                let (mut n, mut skip) = (s.len(), false);
                for (k, x) in s.char_indices().skip(1) { if skip { skip = false } else if x == '\\' { skip = true } else if x == c { n = k + 1; break } else if x == '\n' && c != '`' { n = 0; break } }
                if n == 0 || (n == s.len() && !s[1..].ends_with(c)) { o += &esc(&s[..1]); 1 } else { put(&mut o, "str", &s[..n]); n }
            }
            else if c.is_alphabetic() || c == '_' { let n = s.find(|x: char| !x.is_alphanumeric() && x != '_').unwrap_or(s.len()); let w = &s[..n]; if words.contains(w) || (language == "sql" && words.contains(w.to_lowercase().as_str())) { put(&mut o, "key", w) } else { o += &esc(w) } n }
            else if c.is_ascii_digit() { let n = s.find(|x: char| !x.is_ascii_alphanumeric() && x != '.' && x != '_').unwrap_or(s.len()); put(&mut o, "num", &s[..n]); n }
            else { o += &esc(&s[..c.len_utf8()]); c.len_utf8() };
        i += n;
    }
    o
}
