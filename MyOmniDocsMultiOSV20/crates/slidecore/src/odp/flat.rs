//! Flat OpenDocument presentations (.fodp): the files of a package as one XML document, and back.

use super::NS;
use crate::util::{self, attr, children, Result, ZipOut};
use std::fmt::Write;

/// What lies between an element's start and end tags, with the tags (empty when it is not there).
fn piece<'a>(xml: &'a str, name: &str) -> &'a str {
    let (open, close) = (format!("<{name}"), format!("</{name}>"));
    let Some(a) = xml.find(&open) else { return "" };
    match xml[a..].find(&close) {
        Some(b) => &xml[a..a + b + close.len()],
        None => "",
    }
}

fn inside<'a>(xml: &'a str, name: &str) -> &'a str {
    let p = piece(xml, name);
    match (p.find('>'), p.rfind("</")) {
        (Some(a), Some(b)) if a < b => &p[a + 1..b],
        _ => "",
    }
}

/// Puts `data` into every element that names `href`, which no longer names it.
fn put_in(xml: &str, href: &str, data: &str) -> String {
    let name = format!(r#" xlink:href="{href}""#);
    let mut out = String::with_capacity(xml.len() + data.len());
    let mut rest = xml;
    while let Some(i) = rest.find(&name) {
        let Some(end) = rest[i..].find('>').map(|e| i + e) else { break };
        let start = rest[..i].rfind('<').unwrap_or(0);
        out.push_str(&rest[..i]);
        if rest[..end].ends_with('/') {
            let tag = rest[start + 1..].split([' ', '/', '>']).next().unwrap_or("");
            let _ = write!(out, "{}>{data}</{tag}>", &rest[i + name.len()..end - 1]);
        } else {
            let _ = write!(out, "{}>{data}", &rest[i + name.len()..end]);
        }
        rest = &rest[end + 1..];
    }
    out.push_str(rest);
    out
}

/// `files`: path, media type, bytes; `objects`: embedded objects' media types and contents ("Object N").
pub fn pack(content: &str, styles: &str, meta: &str, files: &[(String, String, Vec<u8>)], objects: &[(&'static str, String)]) -> String {
    let head = content.find("<office:document-content").and_then(|a| content[a..].find('>').map(|b| &content[a + "<office:document-content".len()..a + b])).unwrap_or(NS);
    let mut doc = format!(
        r#"<?xml version="1.0" encoding="UTF-8"?><office:document{head} office:mimetype="application/vnd.oasis.opendocument.presentation">{}{}<office:automatic-styles>{}{}</office:automatic-styles>{}{}</office:document>"#,
        piece(meta, "office:meta"),
        piece(styles, "office:styles"),
        inside(styles, "office:automatic-styles"),
        inside(content, "office:automatic-styles"),
        piece(styles, "office:master-styles"),
        piece(content, "office:body")
    );
    for (path, mime, bytes) in files {
        if mime.starts_with("image/") || path.starts_with("Pictures/") {
            doc = put_in(&doc, path, &format!("<office:binary-data>{}</office:binary-data>", util::b64_encode(bytes)));
        }
    }
    for (i, (kind, xml)) in objects.iter().enumerate() {
        let body = xml.split_once("?>").map_or(xml.as_str(), |v| v.1);
        let body = if kind.ends_with("chart") {
            body.replacen("<office:document-content", &format!(r#"<office:document office:mimetype="{kind}""#), 1).replace("</office:document-content>", "</office:document>")
        } else {
            body.to_string()
        };
        doc = put_in(&doc, &format!("./Object {}", i + 1), &body);
    }
    doc
}

/// The document as a package: its pictures and charts as files that the document names.
pub fn unpack(text: &str) -> Result<Vec<u8>> {
    let mut zip = ZipOut::new();
    let mut edits: Vec<(std::ops::Range<usize>, usize, String)> = Vec::new();
    {
        let doc = util::parse_xml(text)?;
        let root = doc.root_element();
        let spaces: Vec<(String, String)> = root.namespaces().filter_map(|n| Some((n.name()?.to_string(), n.uri().to_string()))).collect();
        for (i, n) in doc.descendants().filter(|n| n.tag_name().name() == "binary-data").enumerate() {
            let Some(p) = n.parent() else { continue };
            let Ok(bytes) = util::b64_decode(&n.text().unwrap_or("").split_whitespace().collect::<String>()) else { continue };
            let path = format!("Pictures/flat{}.{}", i + 1, util::extension_of_mime(util::image_mime(&bytes, "")));
            zip.add(&path, &bytes, true)?;
            edits.push((n.range(), tag_end(text, p.range().start), format!(r#" xlink:href="{path}""#)));
        }
        let mut count = 0;
        for o in doc.descendants().filter(|n| n.tag_name().name() == "object") {
            let Some(inner) = children(o, "document").next() else { continue };
            // A picture inside an object's document would be cut twice.
            edits.retain(|e| !inner.range().contains(&e.0.start));
            count += 1;
            let path = format!("Object flat{count}");
            let mut xml = text[inner.range()].to_string();
            let at = tag_end(&xml, 0);
            let mut add = String::new();
            for (name, uri) in &spaces {
                if !xml[..at].contains(&format!("xmlns:{name}=")) {
                    let _ = write!(add, r#" xmlns:{name}="{}""#, util::esc(uri));
                }
            }
            xml.insert_str(at, &add);
            zip.text(&format!("{path}/content.xml"), &xml)?;
            edits.push((inner.range(), tag_end(text, o.range().start), format!(r#" xlink:href="./{path}""#)));
        }
        // A fill or a picture that names a file of its own already keeps only the new name.
        edits.retain(|e| {
            let tag = text[..e.1].rfind('<').unwrap_or(0);
            !text[tag..e.1].contains("xlink:href=")
        });
        let _ = attr(root, "mimetype");
    }
    edits.sort_by_key(|e| std::cmp::Reverse(e.0.start));
    let mut out = text.to_string();
    for (cut, at, add) in edits {
        out.replace_range(cut, "");
        out.insert_str(at, &add);
    }
    zip.text("content.xml", &out)?;
    zip.finish()
}

/// Where attributes can be added to the start tag at `start`.
fn tag_end(text: &str, start: usize) -> usize {
    let mut quote = None;
    for (i, c) in text[start..].char_indices() {
        match (quote, c) {
            (Some(q), c) if q == c => quote = None,
            (None, '"' | '\'') => quote = Some(c),
            (None, '>') => return if text[..start + i].ends_with('/') { start + i - 1 } else { start + i },
            _ => {}
        }
    }
    text.len()
}
