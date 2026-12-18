//! Small helpers shared by the importers and exporters.

use base64::Engine;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};

pub type Result<T> = std::result::Result<T, String>;

// ───────────────────────── text

/// Decodes text whatever its encoding: BOMs (UTF-8 / UTF-16 LE / BE), UTF-8, UTF-16 without
/// a BOM (many zero bytes), and otherwise the Korean code page (CP949), which also reads ASCII.
pub fn decode_text(bytes: &[u8]) -> String {
    if let Some(rest) = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        return String::from_utf8_lossy(rest).into_owned();
    }
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return encoding_rs::UTF_16LE.decode_without_bom_handling(&bytes[2..]).0.into_owned();
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return encoding_rs::UTF_16BE.decode_without_bom_handling(&bytes[2..]).0.into_owned();
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return text.to_string();
    }
    let sample = &bytes[..bytes.len().min(4096)];
    let zeros_odd = sample.iter().skip(1).step_by(2).filter(|b| **b == 0).count();
    let zeros_even = sample.iter().step_by(2).filter(|b| **b == 0).count();
    if sample.len() >= 4 && zeros_odd * 3 > sample.len() / 2 {
        return encoding_rs::UTF_16LE.decode_without_bom_handling(bytes).0.into_owned();
    }
    if sample.len() >= 4 && zeros_even * 3 > sample.len() / 2 {
        return encoding_rs::UTF_16BE.decode_without_bom_handling(bytes).0.into_owned();
    }
    encoding_rs::EUC_KR.decode_without_bom_handling(bytes).0.into_owned()
}

/// Text for XML content / attributes.
pub fn xml_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            // Characters XML 1.0 refuses.
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' => {}
            _ => out.push(c),
        }
    }
    out
}

pub fn html_escape(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            _ => out.push(c),
        }
    }
    out
}

/// Collapses runs of white space into one space (HTML / XML text without xml:space).
pub fn collapse_spaces(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = false;
    for c in text.chars() {
        if c.is_whitespace() && c != '\u{a0}' {
            if !space {
                out.push(' ');
            }
            space = true;
        } else {
            out.push(c);
            space = false;
        }
    }
    out
}

// ───────────────────────── colours

// ───────────────────────── zip

pub struct ZipIn {
    archive: zip::ZipArchive<Cursor<Vec<u8>>>,
}

impl ZipIn {
    pub fn open(bytes: &[u8]) -> Result<Self> {
        zip::ZipArchive::new(Cursor::new(bytes.to_vec()))
            .map(|archive| ZipIn { archive })
            .map_err(|error| format!("not a valid package (zip): {error}"))
    }

    pub fn names(&self) -> Vec<String> {
        self.archive.file_names().map(String::from).collect()
    }

    pub fn has(&self, name: &str) -> bool {
        self.archive.index_for_name(name).is_some()
    }

    pub fn bytes(&mut self, name: &str) -> Option<Vec<u8>> {
        let name = name.trim_start_matches('/');
        let index = self.archive.index_for_name(name).or_else(|| {
            // Some writers differ in case.
            let lower = name.to_ascii_lowercase();
            self.archive.file_names().position(|n| n.to_ascii_lowercase() == lower)
        })?;
        let mut file = self.archive.by_index(index).ok()?;
        let mut out = Vec::with_capacity(file.size() as usize);
        file.read_to_end(&mut out).ok()?;
        Some(out)
    }

    pub fn text(&mut self, name: &str) -> Option<String> {
        self.bytes(name).map(|bytes| decode_text(&bytes))
    }
}

pub struct ZipOut {
    writer: zip::ZipWriter<Cursor<Vec<u8>>>,
}

impl Default for ZipOut {
    fn default() -> Self {
        Self::new()
    }
}

impl ZipOut {
    pub fn new() -> Self {
        ZipOut { writer: zip::ZipWriter::new(Cursor::new(Vec::new())) }
    }

    fn options(stored: bool) -> zip::write::SimpleFileOptions {
        let method = if stored { zip::CompressionMethod::Stored } else { zip::CompressionMethod::Deflated };
        // A fixed time: the same document always gives the same bytes.
        zip::write::SimpleFileOptions::default()
            .compression_method(method)
            .last_modified_time(zip::DateTime::from_date_and_time(2024, 1, 1, 0, 0, 0).unwrap_or_default())
    }

    /// `stored`: no compression (the ODF / EPUB "mimetype" entry must be first and stored).
    pub fn add(&mut self, name: &str, data: &[u8], stored: bool) -> Result<()> {
        self.writer.start_file(name, Self::options(stored)).map_err(|e| e.to_string())?;
        self.writer.write_all(data).map_err(|e| e.to_string())
    }

    pub fn add_text(&mut self, name: &str, text: &str) -> Result<()> {
        self.add(name, text.as_bytes(), false)
    }

    pub fn finish(self) -> Result<Vec<u8>> {
        self.writer.finish().map(|cursor| cursor.into_inner()).map_err(|e| e.to_string())
    }
}

// ───────────────────────── XML (roxmltree)

pub type Node<'a, 'i> = roxmltree::Node<'a, 'i>;

/// First child element with this local name.
pub fn child<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.children().find(|n| n.is_element() && n.tag_name().name() == name)
}

pub fn children<'a, 'i: 'a>(node: Node<'a, 'i>, name: &'a str) -> impl Iterator<Item = Node<'a, 'i>> + 'a {
    node.children().filter(move |n| n.is_element() && n.tag_name().name() == name)
}

/// First descendant element with this local name.
pub fn descendant<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.descendants().find(|n| n.is_element() && n.tag_name().name() == name)
}

/// Attribute by local name, whatever its namespace.
pub fn attr<'a>(node: Node<'a, '_>, name: &str) -> Option<&'a str> {
    node.attributes().find(|a| a.name() == name).map(|a| a.value())
}

/// Attribute value of the first child with this name (OOXML's <w:x w:val="…"/>).
pub fn child_val<'a>(node: Node<'a, '_>, name: &str) -> Option<&'a str> {
    child(node, name).and_then(|c| attr(c, "val"))
}

/// OOXML on/off property: present and not "0"/"false"/"off".
pub fn on_off(node: Node, name: &str) -> Option<bool> {
    child(node, name).map(|c| !matches!(attr(c, "val"), Some("0" | "false" | "off" | "none")))
}

pub fn parse_xml(text: &str) -> Result<roxmltree::Document<'_>> {
    roxmltree::Document::parse_with_options(text, roxmltree::ParsingOptions { allow_dtd: true, nodes_limit: u32::MAX, ..Default::default() })
        .map_err(|error| format!("damaged XML: {error}"))
}

/// Package relationships (id → target, resolved against `base` folder).
pub fn relationships(zip: &mut ZipIn, rels_path: &str, base: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Some(text) = zip.text(rels_path) else { return map };
    let Ok(xml) = parse_xml(&text) else { return map };
    for rel in xml.descendants().filter(|n| n.tag_name().name() == "Relationship") {
        let (Some(id), Some(target)) = (attr(rel, "Id"), attr(rel, "Target")) else { continue };
        let external = attr(rel, "TargetMode") == Some("External");
        let path = if external { target.to_string() } else { resolve_path(base, target) };
        map.insert(id.to_string(), path);
    }
    map
}

/// "word/" + "../media/a.png" → "media/a.png"; absolute "/x" → "x".
pub fn resolve_path(base: &str, target: &str) -> String {
    if let Some(abs) = target.strip_prefix('/') {
        return abs.to_string();
    }
    let mut parts: Vec<&str> = base.split('/').filter(|p| !p.is_empty()).collect();
    for part in target.split('/') {
        match part {
            ".." => {
                parts.pop();
            }
            "." | "" => {}
            _ => parts.push(part),
        }
    }
    parts.join("/")
}

pub fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn unb64(text: &str) -> Result<Vec<u8>> {
    let text = text.trim();
    let text = text.split_once(";base64,").map(|(_, d)| d).unwrap_or(text);
    base64::engine::general_purpose::STANDARD.decode(text).map_err(|e| format!("bad base64: {e}"))
}

pub fn extension(name: &str) -> String {
    name.rsplit_once('.').map(|(_, ext)| ext.to_ascii_lowercase()).unwrap_or_default()
}

/// Mime type of picture bytes.
pub fn image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8]) {
        "image/jpeg"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else if bytes.starts_with(b"BM") {
        "image/bmp"
    } else if bytes.len() > 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.windows(4).take(512).any(|w| w == b"<svg") {
        "image/svg+xml"
    } else {
        "application/octet-stream"
    }
}

pub fn data_url(bytes: &[u8]) -> String {
    format!("data:{};base64,{}", image_mime(bytes), b64(bytes))
}

/// (mime, bytes) of a data: URL.
pub fn parse_data_url(url: &str) -> Option<(String, Vec<u8>)> {
    let rest = url.strip_prefix("data:")?;
    let (head, data) = rest.split_once(',')?;
    let mime = head.split(';').next().unwrap_or("application/octet-stream").to_string();
    if !head.ends_with(";base64") {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(data.trim()).ok()?;
    Some((mime, bytes))
}

pub fn extension_of_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpeg",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        _ => "bin",
    }
}
