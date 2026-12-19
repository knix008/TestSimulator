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

/// "#rrggbb" from "RRGGBB", "#RGB", "rgb(r, g, b)" or a few colour names; empty when unknown / auto.
pub fn normalize_color(value: &str) -> String {
    let v = value.trim().to_ascii_lowercase();
    if v.is_empty() || v == "auto" || v == "transparent" || v == "none" || v == "inherit" {
        return String::new();
    }
    let hex = v.trim_start_matches('#');
    if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        return format!("#{hex}");
    }
    if hex.len() == 3 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
        let mut out = String::from("#");
        for c in hex.chars() {
            out.push(c);
            out.push(c);
        }
        return out;
    }
    if let Some(inner) = v.strip_prefix("rgba(").or_else(|| v.strip_prefix("rgb(")) {
        let parts: Vec<f32> = inner.trim_end_matches(')').split(',').filter_map(|p| p.trim().parse().ok()).collect();
        if parts.len() >= 3 {
            if parts.len() == 4 && parts[3] == 0.0 {
                return String::new();
            }
            return format!("#{:02x}{:02x}{:02x}", parts[0] as u8, parts[1] as u8, parts[2] as u8);
        }
    }
    named_color(&v).map(String::from).unwrap_or_default()
}

pub fn named_color(name: &str) -> Option<&'static str> {
    Some(match name {
        "black" => "#000000",
        "white" => "#ffffff",
        "red" => "#ff0000",
        "darkred" => "#8b0000",
        "green" => "#008000",
        "darkgreen" => "#006400",
        "lime" => "#00ff00",
        "blue" => "#0000ff",
        "darkblue" => "#00008b",
        "navy" => "#000080",
        "yellow" => "#ffff00",
        "darkyellow" => "#808000",
        "olive" => "#808000",
        "cyan" | "aqua" => "#00ffff",
        "darkcyan" | "teal" => "#008080",
        "magenta" | "fuchsia" => "#ff00ff",
        "darkmagenta" | "purple" => "#800080",
        "gray" | "grey" | "darkgray" | "darkgrey" => "#808080",
        "lightgray" | "lightgrey" | "silver" => "#c0c0c0",
        "orange" => "#ffa500",
        "brown" => "#a52a2a",
        "pink" => "#ffc0cb",
        _ => return None,
    })
}

/// The DOCX layout's highlight names → colour.
pub fn highlight_color(name: &str) -> String {
    named_color(&name.to_ascii_lowercase()).map(String::from).unwrap_or_else(|| normalize_color(name))
}

/// The nearest of the DOCX layout's 16 highlight names for a colour (the DOCX layout only knows these for w:highlight).
pub fn nearest_highlight(color: &str) -> &'static str {
    const NAMES: [(&str, (u8, u8, u8)); 15] = [
        ("yellow", (255, 255, 0)),
        ("green", (0, 255, 0)),
        ("cyan", (0, 255, 255)),
        ("magenta", (255, 0, 255)),
        ("blue", (0, 0, 255)),
        ("red", (255, 0, 0)),
        ("darkBlue", (0, 0, 128)),
        ("darkCyan", (0, 128, 128)),
        ("darkGreen", (0, 128, 0)),
        ("darkMagenta", (128, 0, 128)),
        ("darkRed", (128, 0, 0)),
        ("darkYellow", (128, 128, 0)),
        ("darkGray", (128, 128, 128)),
        ("lightGray", (192, 192, 192)),
        ("black", (0, 0, 0)),
    ];
    let Some((r, g, b)) = rgb(color) else { return "yellow" };
    NAMES
        .iter()
        .min_by_key(|(_, (nr, ng, nb))| {
            let d = |a: u8, b: u8| (i32::from(a) - i32::from(b)).pow(2);
            d(r, *nr) + d(g, *ng) + d(b, *nb)
        })
        .map(|(name, _)| *name)
        .unwrap_or("yellow")
}

pub fn rgb(color: &str) -> Option<(u8, u8, u8)> {
    let hex = color.trim_start_matches('#');
    if hex.len() != 6 {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    Some((p(0)?, p(2)?, p(4)?))
}

/// "rrggbb" (no #, upper case) for OOXML attributes.
pub fn ooxml_color(color: &str) -> String {
    color.trim_start_matches('#').to_ascii_uppercase()
}

// ───────────────────────── lengths

pub const PT_PER_MM: f32 = 72.0 / 25.4;
pub fn mm_to_pt(mm: f32) -> f32 {
    mm * PT_PER_MM
}
pub fn pt_to_mm(pt: f32) -> f32 {
    pt / PT_PER_MM
}
pub fn twips_to_pt(twips: f32) -> f32 {
    twips / 20.0
}
pub fn pt_to_twips(pt: f32) -> i64 {
    (pt * 20.0).round() as i64
}
pub fn mm_to_twips(mm: f32) -> i64 {
    pt_to_twips(mm_to_pt(mm))
}
pub fn emu_to_pt(emu: f64) -> f32 {
    (emu / 12700.0) as f32
}
pub fn pt_to_emu(pt: f32) -> i64 {
    (f64::from(pt) * 12700.0).round() as i64
}

/// A CSS / ODF length ("12pt", "1.5cm", "20px", "0.5in", "10mm", "2em") in points.
pub fn parse_length(value: &str) -> Option<f32> {
    let v = value.trim().to_ascii_lowercase();
    let split = v.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == '+')).unwrap_or(v.len());
    let number: f32 = v[..split].parse().ok()?;
    let unit = v[split..].trim();
    Some(match unit {
        "pt" => number,
        "px" | "" => number * 0.75,
        "in" => number * 72.0,
        "cm" => number * 72.0 / 2.54,
        "mm" => number * PT_PER_MM,
        "pc" => number * 12.0,
        "em" | "rem" => number * 12.0,
        "%" => return None,
        _ => return None,
    })
}

/// Rounds for stable output (two decimals).
pub fn round2(value: f32) -> f32 {
    (value * 100.0).round() / 100.0
}

/// The DOCX layout's single line, in ems of the font, measured in the DOCX layout: the font's own height, and a third
/// more for an East Asian font (Malgun Gothic 1.73, where 1.15 em was assumed for every font).
/// A line spacing of m is m of these. The editor has the same table (src/editor/format.js).
pub const WORD_LINES: &[(&str, f32)] = &[
    ("malgun gothic", 1.73),
    ("맑은 고딕", 1.73),
    ("segoe ui", 1.33),
    ("arial", 1.15),
    ("helvetica", 1.15),
    ("calibri", 1.22),
    ("cambria", 1.17),
    ("georgia", 1.14),
    ("times new roman", 1.15),
    ("verdana", 1.22),
    ("tahoma", 1.21),
    ("consolas", 1.17),
    ("courier new", 1.14),
    ("batang", 1.3),
    ("바탕", 1.3),
    ("gulim", 1.3),
    ("굴림", 1.3),
    ("dotum", 1.3),
    ("돋움", 1.3),
    ("gungsuh", 1.3),
    ("궁서", 1.3),
    ("candara", 1.22),
    ("constantia", 1.22),
    ("corbel", 1.22),
    ("franklin gothic medium", 1.14),
    ("gabriola", 1.7),
    ("impact", 1.22),
    ("lucida console", 1.0),
    ("palatino linotype", 1.35),
    ("trebuchet ms", 1.16),
    ("comic sans ms", 1.39),
    ("ink free", 1.24),
    ("gadugi", 1.33),
    ("sylfaen", 1.32),
    ("segoe print", 1.77),
    ("sitka text", 1.25),
    ("bahnschrift", 1.2),
    ("ms gothic", 1.3),
    ("yu gothic", 1.67),
    ("simsun", 1.3),
    ("microsoft yahei", 1.71),
    ("microsoft jhenghei", 1.73),
    ("meiryo", 1.95),
    ("nanumgothic", 1.5),
    ("nanum gothic", 1.5),
    ("나눔고딕", 1.5),
    ("noto sans kr", 1.88),
];

/// The line of a font the DOCX layout cannot find: it sets the text in Cambria, 1.17 em (measured).
pub const MISSING_FONT_LINE: f32 = 1.17;

/// The DOCX layout's line for Hangul in a font without it (the East Asian font it falls back to, measured:
/// Malgun Gothic's for Times New Roman and Chinese and Japanese fonts, a 1.3 em one for the others).
pub fn hangul_fallback_line(font: &str) -> f32 {
    let name = font.trim().trim_matches(|c| c == '\'' || c == '"').to_lowercase();
    if ["times new roman", "ms gothic", "yu gothic", "microsoft yahei", "microsoft jhenghei", "meiryo"].contains(&name.as_str()) {
        1.73
    } else {
        1.3
    }
}

/// A Korean (East Asian) font: Hangul in it is its own.
pub fn east_asian_font(font: &str) -> bool {
    let name = font.to_lowercase();
    ["malgun", "맑은", "batang", "바탕", "gulim", "굴림", "dotum", "돋움", "gungsuh", "궁서", "nanum", "나눔", "noto sans kr", "noto serif kr", "cjk", "apple sd gothic", "simsun"].iter().any(|n| name.contains(n))
}

/// Text with Hangul in it.
pub fn has_hangul(text: &str) -> bool {
    text.chars().any(|c| matches!(c, '\u{AC00}'..='\u{D7A3}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}'))
}

/// The DOCX layout's single line of `font` in ems (`""`: the default, Malgun Gothic; a font not in the
/// table: a missing font's, 1.17; the editor measures those it has, format.js measuredFont).
pub fn word_line(font: &str) -> f32 {
    let name = font.trim().trim_matches(|c| c == '\'' || c == '"').to_lowercase();
    let name = if name.is_empty() { "malgun gothic".to_string() } else { name };
    WORD_LINES.iter().find(|(n, _)| *n == name).map_or(MISSING_FONT_LINE, |(_, v)| *v)
}

// ───────────────────────── pictures

pub fn image_mime(bytes: &[u8], name: &str) -> &'static str {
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
    } else if bytes.len() > 12 && &bytes[4..12] == b"ftypavif" {
        "image/avif"
    } else if bytes.starts_with(&[0x49, 0x49, 0x2A, 0]) || bytes.starts_with(&[0x4D, 0x4D, 0, 0x2A]) {
        "image/tiff"
    } else if bytes.starts_with(&[0xD7, 0xCD, 0xC6, 0x9A]) || name.ends_with(".wmf") {
        "image/wmf"
    } else if (bytes.len() > 44 && &bytes[40..44] == b" EMF") || name.ends_with(".emf") {
        "image/emf"
    } else if name.ends_with(".svg") || bytes.windows(4).take(512).any(|w| w == b"<svg") {
        "image/svg+xml"
    } else {
        "application/octet-stream"
    }
}

pub fn data_url(bytes: &[u8], name: &str) -> String {
    format!("data:{};base64,{}", image_mime(bytes, name), base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// The same with the bytes packed, for a file that is only kept (not shown).
pub fn packed_url(bytes: &[u8], name: &str) -> String {
    use std::io::Write;
    let mut z = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::fast());
    match z.write_all(bytes).and_then(|()| z.finish()) {
        Ok(data) if data.len() < bytes.len() => format!("data:{};deflate;base64,{}", image_mime(bytes, name), base64::engine::general_purpose::STANDARD.encode(data)),
        _ => data_url(bytes, name),
    }
}

/// (mime, bytes) of a data: URL.
pub fn parse_data_url(url: &str) -> Option<(String, Vec<u8>)> {
    let rest = url.strip_prefix("data:")?;
    let (head, data) = rest.split_once(',')?;
    let mime = head.split(';').next().unwrap_or("application/octet-stream").to_string();
    let bytes = if head.ends_with(";base64") {
        let data = base64::engine::general_purpose::STANDARD.decode(data.trim()).ok()?;
        if head.contains(";deflate;") {
            let mut plain = Vec::new();
            std::io::Read::read_to_end(&mut std::io::Read::take(flate2::read::DeflateDecoder::new(&data[..]), 1 << 30), &mut plain).ok()?;
            plain
        } else {
            data
        }
    } else {
        percent_decode(data).into_bytes()
    };
    Some((mime, bytes))
}

pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(value) = u8::from_str_radix(&text[i + 1..i + 3], 16) {
                out.push(value);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

pub fn extension_of_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" => "jpeg",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/tiff" => "tiff",
        "image/avif" => "avif",
        "image/wmf" => "wmf",
        "image/emf" => "emf",
        _ => "bin",
    }
}

/// Natural size (px) of PNG, JPEG, GIF, BMP and WebP pictures.
pub fn image_size(bytes: &[u8]) -> Option<(u32, u32)> {
    let be32 = |i: usize| bytes.get(i..i + 4).map(|b| u32::from_be_bytes([b[0], b[1], b[2], b[3]]));
    let le16 = |i: usize| bytes.get(i..i + 2).map(|b| u32::from(u16::from_le_bytes([b[0], b[1]])));
    let le32 = |i: usize| bytes.get(i..i + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]]));
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        return Some((be32(16)?, be32(20)?));
    }
    if bytes.starts_with(b"GIF8") {
        return Some((le16(6)?, le16(8)?));
    }
    if bytes.starts_with(b"BM") {
        return Some((le32(18)?, le32(22)?.min(i32::MAX as u32)));
    }
    if bytes.len() > 30 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        return match &bytes[12..16] {
            b"VP8X" => Some((1 + (le32(24)? & 0xFFFFFF), 1 + (le32(27)? & 0xFFFFFF))),
            b"VP8L" => {
                let b = le32(21)?;
                Some((1 + (b & 0x3FFF), 1 + ((b >> 14) & 0x3FFF)))
            }
            _ => Some((le16(26)? & 0x3FFF, le16(28)? & 0x3FFF)),
        };
    }
    if bytes.starts_with(&[0xFF, 0xD8]) {
        let mut i = 2;
        while i + 9 < bytes.len() {
            if bytes[i] != 0xFF {
                i += 1;
                continue;
            }
            let marker = bytes[i + 1];
            let length = usize::from(u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]));
            if (0xC0..=0xCF).contains(&marker) && marker != 0xC4 && marker != 0xC8 && marker != 0xCC {
                let h = u32::from(u16::from_be_bytes([bytes[i + 5], bytes[i + 6]]));
                let w = u32::from(u16::from_be_bytes([bytes[i + 7], bytes[i + 8]]));
                return Some((w, h));
            }
            i += 2 + length;
        }
    }
    None
}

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

/// Roman numerals for list numbers.
pub fn roman(mut n: u32) -> String {
    const TABLE: [(u32, &str); 13] =
        [(1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")];
    let mut out = String::new();
    for (value, text) in TABLE {
        while n >= value {
            out.push_str(text);
            n -= value;
        }
    }
    out
}

/// a, b, … z, aa, ab …
pub fn alpha(n: u32) -> String {
    let mut n = n.max(1);
    let mut out = Vec::new();
    while n > 0 {
        n -= 1;
        out.push((b'a' + (n % 26) as u8) as char);
        n /= 26;
    }
    out.iter().rev().collect()
}

/// The marker text of a list item (number formats, bullets).
pub fn list_marker(format: &str, ordered: bool, n: u32) -> String {
    if crate::pagex::bullet_picture(format).is_some() {
        return "•".into();
    }
    // A number with text of its own round it, or a bullet of the user's own (pagex::list_parts).
    if let (base, Some(text)) = crate::pagex::list_parts(format) {
        return if ordered {
            let own = text.rfind('%').and_then(|at| text[at + 1..].chars().next()).and_then(|c| c.to_digit(10)).unwrap_or(1).max(1) as usize - 1;
            let mut counts = vec![1; own + 1];
            counts[own] = n.max(1);
            crate::pagex::marker(text, own, &counts, |_| base)
        } else {
            text.to_string()
        };
    }
    if ordered && !matches!(format, "lower-alpha" | "upper-alpha" | "lower-roman" | "upper-roman" | "decimal-leading-zero" | "hangul" | "circled" | "decimal" | "") {
        let text = crate::pagex::number(format, n);
        return if format.starts_with("circled") || format == "none" || text.is_empty() { text } else { format!("{text}.") };
    }
    if !ordered {
        return match format {
            "circle" => "◦",
            "square" => "▪",
            "dash" => "–",
            "arrow" => "➢",
            "check" => "✓",
            _ => "•",
        }
        .to_string();
    }
    match format {
        "lower-alpha" => format!("{}.", alpha(n)),
        "upper-alpha" => format!("{}.", alpha(n).to_uppercase()),
        "lower-roman" => format!("{}.", roman(n)),
        "upper-roman" => format!("{}.", roman(n).to_uppercase()),
        "decimal-leading-zero" => format!("{n:02}."),
        "hangul" => format!("{}.", "가나다라마바사아자차카타파하".chars().nth(((n - 1) % 14) as usize).unwrap_or('가')),
        "circled" => char::from_u32(0x2460 + (n.clamp(1, 20) - 1)).map(String::from).unwrap_or_default(),
        _ => format!("{n}."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_korean_code_page_and_utf16() {
        let (cp949, _, _) = encoding_rs::EUC_KR.encode("안녕하세요 hello");
        assert_eq!(decode_text(&cp949), "안녕하세요 hello");
        let mut utf16 = vec![0xFF, 0xFE];
        for unit in "가나 abc".encode_utf16() {
            utf16.extend_from_slice(&unit.to_le_bytes());
        }
        assert_eq!(decode_text(&utf16), "가나 abc");
        assert_eq!(decode_text("\u{feff}x".as_bytes()), "x");
    }

    #[test]
    fn colours_and_lengths() {
        assert_eq!(normalize_color("FF0000"), "#ff0000");
        assert_eq!(normalize_color("rgb(0, 128, 255)"), "#0080ff");
        assert_eq!(normalize_color("#abc"), "#aabbcc");
        assert_eq!(normalize_color("auto"), "");
        assert_eq!(nearest_highlight("#fefe10"), "yellow");
        assert!((parse_length("1in").unwrap() - 72.0).abs() < 0.01);
        assert!((parse_length("2.54cm").unwrap() - 72.0).abs() < 0.01);
        assert!((parse_length("16px").unwrap() - 12.0).abs() < 0.01);
    }

    #[test]
    fn paths_and_markers() {
        assert_eq!(resolve_path("word", "media/a.png"), "word/media/a.png");
        assert_eq!(resolve_path("ppt/slides", "../media/b.png"), "ppt/media/b.png");
        assert_eq!(list_marker("upper-roman", true, 4), "IV.");
        assert_eq!(list_marker("lower-alpha", true, 28), "ab.");
        assert_eq!(list_marker("disc", false, 1), "•");
    }

    #[test]
    fn word_lines_are_the_editors() {
        // The editor's table (src/editor/format.js WORD_LINES) is this one: the page and the
        // exported web page set lines alike.
        let js = include_str!("../../../src/editor/format.js");
        let table = js.split("export const WORD_LINES = {").nth(1).and_then(|rest| rest.split("};").next()).expect("WORD_LINES in format.js");
        let mut theirs: Vec<(String, f32)> = table
            .lines()
            .filter_map(|line| line.trim().trim_end_matches(',').split_once(':'))
            .map(|(name, value)| (name.trim().trim_matches('\'').to_string(), value.trim().parse::<f32>().unwrap()))
            .collect();
        let mut ours: Vec<(String, f32)> = WORD_LINES.iter().map(|(n, v)| (n.to_string(), *v)).collect();
        theirs.sort_by(|a, b| a.0.cmp(&b.0));
        ours.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(ours, theirs);
        assert_eq!(word_line(""), 1.73);
        assert_eq!(word_line("'Calibri'"), 1.22);
        assert_eq!(word_line("Unknown Sans"), MISSING_FONT_LINE);
        let js_missing = js.split("export const MISSING_FONT_LINE = ").nth(1).and_then(|rest| rest.split(';').next()).expect("MISSING_FONT_LINE in format.js");
        assert_eq!(js_missing.trim().parse::<f32>().unwrap(), MISSING_FONT_LINE);
    }
}
