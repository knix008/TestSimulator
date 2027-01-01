//! Comments in the files: replies and resolved threads in the parts and attributes the formats have
//! for them (.docx: commentsExtended; .odt: resolved and parent-name on the annotations), ranges
//! that go over several paragraphs, and the proofreading signs, which are comments with a sign.

use crate::model::*;
use crate::util::{self, attr, children, xml_escape as esc, Node};
use std::collections::{HashMap, HashSet};

/// The proofreading signs: name, character. (src/editor/proofsigns.js has the same list.)
pub const SIGNS: [(&str, &str); 16] = [
    ("space", "∨"),
    ("close", "⌒"),
    ("change", "≈"),
    ("insert", "‸"),
    ("delete", "∅"),
    ("break", "↵"),
    ("join", "∽"),
    ("blank", "≡"),
    ("swap", "⇆"),
    ("indent", "→"),
    ("outdent", "←"),
    ("up", "↑"),
    ("down", "↓"),
    ("keep", "∴"),
    ("ask", "?"),
    ("good", "☆"),
];

/// A comment's text with its sign in front, as other programs show it: "[∨] note".
pub fn signed_text(c: &Comment) -> String {
    match SIGNS.iter().find(|(name, _)| *name == c.sign) {
        Some((_, mark)) => format!("[{mark}] {}", c.text).trim_end().to_string(),
        None => c.text.clone(),
    }
}

/// The text with the replies as lines under it, for the formats that know no replies.
pub fn flat_text(c: &Comment) -> String {
    let mut out = signed_text(c);
    for r in &c.replies {
        out.push_str(&format!("\n↳ {}: {}", r.author, r.text.replace('\n', " ")));
    }
    out
}

/// After reading: the signs, and replies that are lines of the text, back to what they are.
pub fn fold(doc: &mut Document) {
    for c in &mut doc.comments {
        if c.sign.is_empty() {
            if let Some((name, rest)) = SIGNS.iter().find_map(|(name, mark)| c.text.strip_prefix(&format!("[{mark}]")).map(|rest| (*name, rest.trim_start().to_string()))) {
                c.sign = name.into();
                c.text = rest;
            }
        }
        if c.replies.is_empty() && c.text.contains("\n↳ ") {
            let mut lines = c.text.split("\n↳ ");
            let text = lines.next().unwrap_or("").to_string();
            c.replies = lines
                .map(|line| {
                    let (author, text) = line.split_once(": ").unwrap_or(("", line));
                    Comment { author: author.trim_end_matches(':').into(), text: text.into(), ..Default::default() }
                })
                .collect();
            c.text = text;
        }
    }
}

fn initials(author: &str) -> String {
    author.split_whitespace().filter_map(|w| w.chars().next()).collect()
}

fn date_or(date: &str, zone: bool) -> String {
    let d = if date.is_empty() { "2024-01-01T00:00:00" } else { date.trim_end_matches('Z') };
    if zone && !d.contains('+') { format!("{d}Z") } else { d.to_string() }
}

// ───────────────────────── .docx

/// The comments with their replies in one list, each with its number in the file: a thread's first
/// comment, then its replies. (number, parent's number, comment).
fn threads(doc: &Document) -> Vec<(u32, Option<u32>, &Comment)> {
    let mut out: Vec<(u32, Option<u32>, &Comment)> = Vec::new();
    for c in &doc.comments {
        let first = out.len() as u32;
        out.push((first, None, c));
        for r in &c.replies {
            out.push((out.len() as u32, Some(first), r));
        }
    }
    out
}

/// Each thread's number by the comment's id.
pub fn docx_numbers(doc: &Document) -> HashMap<String, u32> {
    threads(doc).into_iter().filter(|(_, parent, _)| parent.is_none()).map(|(n, _, c)| (c.id.clone(), n)).collect()
}

/// The paragraph id a comment's entry in the extended part names.
fn para_id(number: u32) -> String {
    format!("{:08X}", 0x2A00_0001 + number)
}

/// comments.xml. `ns`: the namespace declarations of the parts.
pub fn docx_comments(doc: &Document, ns: &str) -> Option<String> {
    if doc.comments.is_empty() {
        return None;
    }
    let mut out = format!(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:comments {ns}>"#);
    for (n, _, c) in threads(doc) {
        out.push_str(&format!(r#"<w:comment w:id="{n}" w:author="{}" w:date="{}" w:initials="{}">"#, esc(&c.author), esc(&date_or(&c.date, true)), esc(&initials(&c.author))));
        let text = signed_text(c);
        let lines: Vec<&str> = text.split('\n').collect();
        for (k, line) in lines.iter().enumerate() {
            // The last paragraph carries the id the extended part refers to.
            let id = if k + 1 == lines.len() { format!(r#" w14:paraId="{}""#, para_id(n)) } else { String::new() };
            let mark = if k == 0 { "<w:r><w:annotationRef/></w:r>" } else { "" };
            out.push_str(&format!(r#"<w:p{id}>{mark}<w:r><w:t xml:space="preserve">{}</w:t></w:r></w:p>"#, esc(line)));
        }
        out.push_str("</w:comment>");
    }
    out.push_str("</w:comments>");
    Some(out)
}

pub const EXTENDED_TYPE: &str = "application/vnd.openxmlformats-officedocument.wordprocessingml.commentsExtended+xml";
pub const EXTENDED_REL: &str = "http://schemas.microsoft.com/office/2011/relationships/commentsExtended";

/// commentsExtended.xml: which comment answers which, and the resolved ones.
pub fn docx_extended(doc: &Document) -> String {
    let mut out = String::from(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">"#);
    let mut done = false;
    for (n, parent, c) in threads(doc) {
        if parent.is_none() {
            done = c.done;
        }
        let parent = parent.map(|p| format!(r#" w15:paraIdParent="{}""#, para_id(p))).unwrap_or_default();
        out.push_str(&format!(r#"<w15:commentEx w15:paraId="{}"{parent} w15:done="{}"/>"#, para_id(n), u8::from(done)));
    }
    out.push_str("</w15:commentsEx>");
    out
}

pub fn docx_range_start(n: u32) -> String {
    format!(r#"<w:commentRangeStart w:id="{n}"/>"#)
}

pub fn docx_range_end(n: u32) -> String {
    format!(r#"<w:commentRangeEnd w:id="{n}"/><w:r><w:rPr><w:rStyle w:val="CommentReference"/></w:rPr><w:commentReference w:id="{n}"/></w:r>"#)
}

/// The written body: a range over several paragraphs starts once and ends once, and the replies
/// cover the same text as the comment they answer.
pub fn docx_ranges(doc: &Document, body: String) -> String {
    let mut out = body;
    for c in threads(doc).iter().filter(|t| t.1.is_none()) {
        let n = c.0;
        let replies: Vec<u32> = (0..c.2.replies.len() as u32).map(|k| n + 1 + k).collect();
        let starts: String = std::iter::once(n).chain(replies.iter().copied()).map(docx_range_start).collect();
        let ends: String = std::iter::once(n).chain(replies.iter().copied()).map(docx_range_end).collect();
        out = once(&out, &docx_range_start(n), &starts, true);
        out = once(&out, &docx_range_end(n), &ends, false);
    }
    out
}

/// `text` with only the first (or last) of the `find`s left, written as `put`.
fn once(text: &str, find: &str, put: &str, first: bool) -> String {
    let count = text.matches(find).count();
    if count == 0 || (count == 1 && find == put) {
        return text.to_string();
    }
    let keep = if first { 0 } else { count - 1 };
    let mut out = String::with_capacity(text.len() + put.len());
    for (k, piece) in text.split(find).enumerate() {
        if k > 0 && k - 1 == keep {
            out.push_str(put);
        }
        out.push_str(piece);
    }
    out
}

// ───────────────────────── .rtf

pub fn rtf_start(n: usize) -> String {
    format!("{{\\*\\atrfstart {n}}}")
}

pub fn rtf_end(n: usize) -> String {
    format!("{{\\*\\atrfend {n}}}")
}

/// The ranges of the comments in the text of an .rtf: one for each comment, though it goes over
/// several paragraphs, with the comment and its answers after it. An answer is a comment over the
/// same text that says how many comments before it its thread begins.
pub fn rtf_ranges(doc: &Document, body: String, encode: fn(&str) -> String) -> String {
    let mut out = body;
    let mut next = doc.comments.len();
    for (n, c) in doc.comments.iter().enumerate() {
        let numbers: Vec<usize> = std::iter::once(n).chain(next..next + c.replies.len()).collect();
        next += c.replies.len();
        let starts: String = numbers.iter().map(|n| rtf_start(*n)).collect();
        let mut ends: String = numbers.iter().rev().map(|n| rtf_end(*n)).collect();
        for (k, (number, one)) in numbers.iter().zip(std::iter::once(c).chain(&c.replies)).enumerate() {
            let date = crate::export::doc::dttm(&one.date);
            ends.push_str(&format!(
                "{{\\*\\atnid {}}}{{\\*\\atnauthor {}}}\\chatn{{\\*\\annotation{{\\*\\atnref {number}}}{}{}{}\\pard\\plain {}}}",
                encode(&initials(&one.author)),
                encode(&one.author),
                if date == 0 { String::new() } else { format!("{{\\*\\atndate {date}}}") },
                if k == 0 { String::new() } else { format!("{{\\*\\atnparent -{k}}}") },
                // (A word of ours: others pass over it.)
                if k == 0 && c.done { "{\\*\\atnresolved 1}" } else { "" },
                signed_text(one).split('\n').map(encode).collect::<Vec<_>>().join("\\par ")
            ));
        }
        out = once(&out, &rtf_start(n), &starts, true);
        out = once(&out, &rtf_end(n), &ends, false);
    }
    out
}

// ───────────────────────── .docx and .odt, reading

/// What the extended part says of the comments of a .docx: which is a reply to which thread's first
/// comment, and the resolved ones (ids as in comments.xml).
#[derive(Default)]
pub struct DocxThreads {
    pub parent: HashMap<String, String>,
    done: HashSet<String>,
}

impl DocxThreads {
    pub fn read(comments: &str, extended: &str) -> DocxThreads {
        let mut out = DocxThreads::default();
        let (Ok(comments), Ok(extended)) = (util::parse_xml(comments), util::parse_xml(extended)) else { return out };
        let mut by_paragraph: HashMap<String, String> = HashMap::new();
        for c in children(comments.root_element(), "comment") {
            for p in c.descendants().filter(|n| n.tag_name().name() == "p") {
                if let (Some(para), Some(id)) = (attr(p, "paraId"), attr(c, "id")) {
                    by_paragraph.insert(para.to_ascii_uppercase(), id.to_string());
                }
            }
        }
        let id_of = |node: Node, name: &str| attr(node, name).and_then(|p| by_paragraph.get(&p.to_ascii_uppercase())).cloned();
        for entry in children(extended.root_element(), "commentEx") {
            let Some(id) = id_of(entry, "paraId") else { continue };
            if attr(entry, "done").is_some_and(|v| v == "1" || v == "true") {
                out.done.insert(id.clone());
            }
            if let Some(parent) = id_of(entry, "paraIdParent").filter(|p| *p != id) {
                out.parent.insert(id, parent);
            }
        }
        // A reply to a reply belongs to the thread's first comment.
        let ids: Vec<String> = out.parent.keys().cloned().collect();
        for id in ids {
            let mut root = out.parent[&id].clone();
            for _ in 0..64 {
                match out.parent.get(&root) {
                    Some(next) if *next != id => root = next.clone(),
                    _ => break,
                }
            }
            out.parent.insert(id, root);
        }
        out
    }

    /// The comment a text belongs to when the range with this id is open.
    pub fn root(&self, id: &str) -> String {
        self.parent.get(id).cloned().unwrap_or_else(|| id.to_string())
    }

    /// The flat list of the file as threads.
    pub fn fold(&self, list: Vec<Comment>) -> Vec<Comment> {
        let mut out: Vec<Comment> = Vec::new();
        let mut replies: Vec<Comment> = Vec::new();
        for mut c in list {
            c.done = self.done.contains(&c.id);
            if self.parent.contains_key(&c.id) { replies.push(c) } else { out.push(c) }
        }
        for mut r in replies {
            let parent = self.root(&r.id);
            r.done = false;
            match out.iter_mut().find(|c| c.id == parent) {
                Some(c) => {
                    // (A reply has no id of its own: the list has its order.)
                    r.id.clear();
                    c.replies.push(r);
                }
                None => out.push(r),
            }
        }
        out
    }
}

/// A comment with a place but no range marks the text before its reference.
pub fn mark_before(out: &mut [Inline], id: &str) {
    if let Some(Inline::Text(run)) = out.iter_mut().rev().find(|i| matches!(i, Inline::Text(r) if !r.text.trim().is_empty())) {
        if run.marks.comment.is_empty() {
            run.marks.comment = id.to_string();
        }
    }
}

// ───────────────────────── .odt

fn paragraphs(text: &str) -> String {
    text.split('\n').map(|line| format!("<text:p>{}</text:p>", esc(line))).collect()
}

/// A comment's annotation and, after it, its replies'.
pub fn odt_start(c: &Comment) -> String {
    let resolved = if c.done { r#" loext:resolved="true""# } else { "" };
    let mut out = format!(
        r#"<office:annotation office:name="{}"{resolved}><dc:creator>{}</dc:creator><dc:date>{}</dc:date>{}</office:annotation>"#,
        esc(&c.id),
        esc(&c.author),
        esc(&date_or(&c.date, false)),
        paragraphs(&signed_text(c))
    );
    for (k, r) in c.replies.iter().enumerate() {
        out.push_str(&format!(
            r#"<office:annotation office:name="{0}.{1}" loext:parent-name="{0}"{resolved}><dc:creator>{2}</dc:creator><dc:date>{3}</dc:date>{4}</office:annotation>"#,
            esc(&c.id),
            k + 1,
            esc(&r.author),
            esc(&date_or(&r.date, false)),
            paragraphs(&r.text)
        ));
    }
    out
}

pub fn odt_end(c: &Comment) -> String {
    let mut out = format!(r#"<office:annotation-end office:name="{}"/>"#, esc(&c.id));
    for k in 0..c.replies.len() {
        out.push_str(&format!(r#"<office:annotation-end office:name="{}.{}"/>"#, esc(&c.id), k + 1));
    }
    out
}

/// The written body: a range over several paragraphs starts once and ends once.
pub fn odt_ranges(doc: &Document, body: String) -> String {
    let mut out = body;
    for c in &doc.comments {
        let (start, end) = (odt_start(c), odt_end(c));
        out = once(&out, &start, &start, true);
        out = once(&out, &end, &end, false);
    }
    out
}

/// The annotations met so far, and those whose range is open.
#[derive(Default)]
pub struct OdtThreads {
    names: HashMap<String, String>,
    open: Vec<String>,
}

impl OdtThreads {
    pub fn open(&self) -> Option<&String> {
        self.open.last()
    }

    /// Reads an annotation; `before`: the text read so far, marked when the comment has no range.
    pub fn start(&mut self, node: Node, comments: &mut Vec<Comment>, before: &mut [Inline]) {
        let part = |name: &str| node.children().find(|n| n.tag_name().name() == name).and_then(|n| n.text()).unwrap_or("").to_string();
        let mut lines: Vec<String> = Vec::new();
        for p in node.descendants().filter(|n| n.tag_name().name() == "p") {
            lines.push(p.descendants().filter(|n| n.is_text()).filter_map(|t| t.text()).collect());
        }
        let mut c = Comment { author: part("creator"), date: part("date"), text: lines.join("\n"), done: attr(node, "resolved") == Some("true"), ..Default::default() };
        if let Some(parent) = attr(node, "parent-name").and_then(|p| self.names.get(p)).cloned() {
            if let Some(thread) = comments.iter_mut().find(|t| t.id == parent) {
                c.done = false;
                thread.replies.push(c);
                if let Some(name) = attr(node, "name") {
                    self.names.insert(name.into(), parent);
                }
                return;
            }
        }
        c.id = format!("c{}", comments.len() + 1);
        match attr(node, "name") {
            Some(name) => {
                self.names.insert(name.into(), c.id.clone());
                self.open.push(c.id.clone());
            }
            None => mark_before(before, &c.id),
        }
        comments.push(c);
    }

    /// A range ends (a reply's ends nothing: it has its thread's).
    pub fn end(&mut self, name: Option<&str>) {
        match name.map(|n| (n, self.names.get(n))) {
            Some((name, Some(id))) => {
                let own = self.names.iter().filter(|(_, v)| *v == id).map(|(k, _)| k.as_str()).min_by_key(|k| k.len()) == Some(name);
                if own {
                    let id = id.clone();
                    self.open.retain(|o| *o != id);
                }
            }
            _ => {
                self.open.pop();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ranges_start_and_end_once() {
        let doc = Document { comments: vec![Comment { id: "a".into(), replies: vec![Comment::default()], ..Default::default() }], ..Document::new() };
        let piece = format!("{}x{}", docx_range_start(0), docx_range_end(0));
        let out = docx_ranges(&doc, format!("<p>{piece}</p><p>{piece}</p>"));
        assert_eq!(out.matches("commentRangeStart").count(), 2);
        assert_eq!(out.matches("commentRangeEnd").count(), 2);
        assert!(out.starts_with("<p><w:commentRangeStart w:id=\"0\"/><w:commentRangeStart w:id=\"1\"/>x</p><p>x"), "{out}");
    }

    #[test]
    fn signs_and_replies_come_back_from_plain_text() {
        let c = Comment { id: "1".into(), sign: "space".into(), text: "두 칸".into(), replies: vec![Comment { author: "Kim".into(), text: "Yes: done".into(), ..Default::default() }], ..Default::default() };
        let mut doc = Document { comments: vec![Comment { id: "1".into(), text: flat_text(&c), ..Default::default() }], ..Document::new() };
        fold(&mut doc);
        assert_eq!(doc.comments, vec![c]);
    }
}
