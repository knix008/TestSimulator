//! Shared helpers: XML, zip packages, pictures, colours, lengths.

use base64::Engine;
use std::collections::HashMap;
use std::io::{Cursor, Read, Write};

pub type Result<T> = std::result::Result<T, String>;

// ───────────────────────── base64

pub fn b64_encode(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

pub fn b64_decode(text: &str) -> Result<Vec<u8>> {
    let text = text.trim();
    // A data URL is accepted as well.
    let text = text.split_once(";base64,").map(|(_, d)| d).unwrap_or(text);
    base64::engine::general_purpose::STANDARD.decode(text).map_err(|e| format!("bad base64: {e}"))
}

// ───────────────────────── XML text

pub fn esc(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for c in text.chars() {
        match c {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            '\u{0}'..='\u{8}' | '\u{b}' | '\u{c}' | '\u{e}'..='\u{1f}' | '\u{fffe}' | '\u{ffff}' => {}
            _ => out.push(c),
        }
    }
    out
}

pub type Node<'a, 'i> = roxmltree::Node<'a, 'i>;

pub fn child<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.children().find(|n| n.is_element() && n.tag_name().name() == name)
}

pub fn children<'a, 'i: 'a>(node: Node<'a, 'i>, name: &'a str) -> impl Iterator<Item = Node<'a, 'i>> + 'a {
    node.children().filter(move |n| n.is_element() && n.tag_name().name() == name)
}

pub fn elements<'a, 'i: 'a>(node: Node<'a, 'i>) -> impl Iterator<Item = Node<'a, 'i>> + 'a {
    node.children().filter(|n| n.is_element())
}

pub fn descendant<'a, 'i>(node: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    node.descendants().find(|n| n.is_element() && n.tag_name().name() == name)
}

/// A path of child names: `path(n, &["spPr", "xfrm", "off"])`.
pub fn path<'a, 'i>(node: Node<'a, 'i>, names: &[&str]) -> Option<Node<'a, 'i>> {
    let mut n = node;
    for name in names {
        n = child(n, name)?;
    }
    Some(n)
}

/// Attribute by local name, whatever its namespace.
pub fn attr<'a>(node: Node<'a, '_>, name: &str) -> Option<&'a str> {
    node.attributes().find(|a| a.name() == name).map(|a| a.value())
}

/// Attribute with a namespace prefix match (e.g. "id" in the relationships namespace).
pub fn attr_ns<'a>(node: Node<'a, '_>, ns_part: &str, name: &str) -> Option<&'a str> {
    node.attributes().find(|a| a.name() == name && a.namespace().is_some_and(|n| n.contains(ns_part))).map(|a| a.value())
}

pub fn attr_f(node: Node, name: &str) -> Option<f64> {
    attr(node, name).and_then(|v| v.trim().parse().ok())
}

pub fn attr_bool(node: Node, name: &str) -> Option<bool> {
    attr(node, name).map(|v| matches!(v, "1" | "true" | "on"))
}

pub fn parse_xml(text: &str) -> Result<roxmltree::Document<'_>> {
    roxmltree::Document::parse_with_options(text, roxmltree::ParsingOptions { allow_dtd: true, nodes_limit: u32::MAX, ..Default::default() })
        .map_err(|error| format!("damaged XML: {error}"))
}

/// The text of every descendant text node.
pub fn all_text(node: Node) -> String {
    node.descendants().filter(|n| n.is_text()).filter_map(|n| n.text()).collect()
}

// ───────────────────────── zip

pub struct ZipIn {
    archive: zip::ZipArchive<Cursor<Vec<u8>>>,
}

impl ZipIn {
    pub fn open(bytes: &[u8]) -> Result<Self> {
        zip::ZipArchive::new(Cursor::new(bytes.to_vec())).map(|archive| ZipIn { archive }).map_err(|error| format!("not a valid package (zip): {error}"))
    }

    pub fn names(&self) -> Vec<String> {
        self.archive.file_names().map(String::from).collect()
    }

    pub fn has(&self, name: &str) -> bool {
        self.archive.index_for_name(name.trim_start_matches('/')).is_some()
    }

    pub fn bytes(&mut self, name: &str) -> Option<Vec<u8>> {
        let name = name.trim_start_matches('/');
        let index = self.archive.index_for_name(name).or_else(|| {
            let lower = name.to_ascii_lowercase();
            self.archive.file_names().position(|n| n.to_ascii_lowercase() == lower)
        })?;
        let mut file = self.archive.by_index(index).ok()?;
        let mut out = Vec::with_capacity(file.size() as usize);
        file.read_to_end(&mut out).ok()?;
        Some(out)
    }

    pub fn text(&mut self, name: &str) -> Option<String> {
        self.bytes(name).map(|b| {
            let b = b.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&b);
            String::from_utf8_lossy(b).into_owned()
        })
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
        zip::write::SimpleFileOptions::default()
            .compression_method(method)
            .last_modified_time(zip::DateTime::from_date_and_time(2024, 1, 1, 0, 0, 0).unwrap_or_default())
    }

    pub fn add(&mut self, name: &str, data: &[u8], stored: bool) -> Result<()> {
        self.writer.start_file(name, Self::options(stored)).map_err(|e| e.to_string())?;
        self.writer.write_all(data).map_err(|e| e.to_string())
    }

    pub fn text(&mut self, name: &str, text: &str) -> Result<()> {
        self.add(name, text.as_bytes(), false)
    }

    pub fn finish(self) -> Result<Vec<u8>> {
        self.writer.finish().map(|c| c.into_inner()).map_err(|e| e.to_string())
    }
}

/// Package relationships of a part: id → (target resolved against `base`, type, external).
pub fn relationships(zip: &mut ZipIn, part: &str) -> HashMap<String, Rel> {
    let (base, file) = part.rsplit_once('/').unwrap_or(("", part));
    let rels_path = if base.is_empty() { format!("_rels/{file}.rels") } else { format!("{base}/_rels/{file}.rels") };
    let mut map = HashMap::new();
    let Some(text) = zip.text(&rels_path) else { return map };
    let Ok(xml) = parse_xml(&text) else { return map };
    for rel in xml.descendants().filter(|n| n.tag_name().name() == "Relationship") {
        let (Some(id), Some(target)) = (attr(rel, "Id"), attr(rel, "Target")) else { continue };
        let external = attr(rel, "TargetMode") == Some("External");
        let target = if external { target.to_string() } else { resolve_path(base, target) };
        let kind = attr(rel, "Type").unwrap_or("").rsplit('/').next().unwrap_or("").to_string();
        map.insert(id.to_string(), Rel { target, kind, external });
    }
    map
}

#[derive(Clone, Debug)]
pub struct Rel {
    pub target: String,
    pub kind: String,
    pub external: bool,
}

pub fn rel_of_kind(rels: &HashMap<String, Rel>, kind: &str) -> Option<String> {
    let mut found: Vec<&Rel> = rels.values().filter(|r| r.kind == kind).collect();
    found.sort_by(|a, b| a.target.cmp(&b.target));
    found.first().map(|r| r.target.clone())
}

pub fn resolve_path(base: &str, target: &str) -> String {
    let target = percent_decode(target);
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

pub fn percent_decode(text: &str) -> String {
    if !text.contains('%') {
        return text.to_string();
    }
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&text[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// ───────────────────────── pictures

pub fn image_mime(bytes: &[u8], name: &str) -> &'static str {
    let name = name.to_ascii_lowercase();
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
    } else if bytes.starts_with(&[0x49, 0x49, 0x2A, 0]) || bytes.starts_with(&[0x4D, 0x4D, 0, 0x2A]) {
        "image/tiff"
    } else if bytes.starts_with(&[0xD7, 0xCD, 0xC6, 0x9A]) || bytes.starts_with(&[1, 0, 9, 0]) || name.ends_with(".wmf") {
        "image/x-wmf"
    } else if (bytes.len() > 44 && &bytes[40..44] == b" EMF") || name.ends_with(".emf") {
        "image/x-emf"
    } else if crate::pict::is(bytes) {
        "image/x-pict"
    } else if name.ends_with(".svg") || bytes.windows(4).take(512).any(|w| w == b"<svg") {
        "image/svg+xml"
    } else {
        "application/octet-stream"
    }
}

pub fn data_url(bytes: &[u8], name: &str) -> String {
    format!("data:{};base64,{}", image_mime(bytes, name), b64_encode(bytes))
}

/// (mime, bytes) of a data: URL.
pub fn parse_data_url(url: &str) -> Option<(String, Vec<u8>)> {
    let rest = url.strip_prefix("data:")?;
    let (head, data) = rest.split_once(',')?;
    let mime = head.split(';').next().unwrap_or("application/octet-stream").to_string();
    let bytes = if head.ends_with(";base64") { base64::engine::general_purpose::STANDARD.decode(data.trim()).ok()? } else { percent_decode(data).into_bytes() };
    Some((mime, bytes))
}

const CARRIED: &str = "<!--file:";

/// A picture as a data URL a page can show: recorded drawings (WMF, EMF) become SVG that carries the
/// file itself along (see `picture_file`), old bitmaps become PNG.
pub fn picture_url(bytes: &[u8], name: &str) -> String {
    let pict = if crate::pict::is(bytes) { crate::pict::svg(bytes).map(|s| (s.into_bytes(), "picture.svg".to_string())) } else { None };
    match pict.or_else(|| docscore::picconv::shown(bytes, name)) {
        Some((mut made, as_name)) if as_name.ends_with(".svg") => {
            made.extend_from_slice(format!("{CARRIED}{}-->", docscore::util::packed_url(bytes, name)).as_bytes());
            data_url(&made, &as_name)
        }
        Some((made, as_name)) => data_url(&made, &as_name),
        None => data_url(bytes, name),
    }
}

/// A bitmap or a scan as PNG.
pub fn dots(bytes: &[u8]) -> Option<Vec<u8>> {
    docscore::picconv::shown(bytes, "picture").filter(|p| p.1.ends_with(".png")).map(|p| p.0).or_else(|| docscore::picconv::bmp(bytes))
}

/// The picture file to write for a data URL: the one a shown drawing carries, else its own bytes.
pub fn picture_file(url: &str) -> Option<(String, Vec<u8>)> {
    let (mime, bytes) = parse_data_url(url)?;
    if mime == "image/svg+xml" {
        let mark = CARRIED.as_bytes();
        if let Some(at) = bytes.windows(mark.len()).rposition(|w| w == mark) {
            let rest = String::from_utf8_lossy(&bytes[at + mark.len()..]);
            if let Some((_, file)) = rest.split_once("-->").and_then(|(u, _)| docscore::util::parse_data_url(u)) {
                return Some((image_mime(&file, "").to_string(), file));
            }
        }
    }
    Some((mime, bytes))
}

pub fn extension_of_mime(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/jpeg" | "image/jpg" => "jpeg",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        "image/webp" => "webp",
        "image/svg+xml" => "svg",
        "image/tiff" => "tiff",
        "image/x-wmf" | "image/wmf" => "wmf",
        "image/x-emf" | "image/emf" => "emf",
        "image/x-pict" | "image/pict" => "pct",
        _ => "bin",
    }
}

// ───────────────────────── colours

pub fn rgb(color: &str) -> Option<(u8, u8, u8)> {
    let hex = color.trim().trim_start_matches('#');
    if hex.len() == 3 {
        let p = |i: usize| u8::from_str_radix(&hex[i..i + 1], 16).ok().map(|v| v * 17);
        return Some((p(0)?, p(1)?, p(2)?));
    }
    if hex.len() < 6 || !hex.is_char_boundary(6) {
        return None;
    }
    let p = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).ok();
    Some((p(0)?, p(2)?, p(4)?))
}

pub fn hex(r: f64, g: f64, b: f64) -> String {
    let c = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", c(r), c(g), c(b))
}

/// "#rrggbb" in lower case, "" when not a colour.
pub fn norm_color(value: &str) -> String {
    match rgb(value) {
        Some((r, g, b)) => format!("#{r:02x}{g:02x}{b:02x}"),
        None => String::new(),
    }
}

/// "RRGGBB" for OOXML.
pub fn ooxml_color(color: &str) -> String {
    let c = norm_color(color);
    if c.is_empty() {
        "000000".into()
    } else {
        c[1..].to_ascii_uppercase()
    }
}

pub fn rgb_f(color: &str) -> (f64, f64, f64) {
    let (r, g, b) = rgb(color).unwrap_or((0, 0, 0));
    (f64::from(r) / 255.0, f64::from(g) / 255.0, f64::from(b) / 255.0)
}

pub fn to_hsl(r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let l = (max + min) / 2.0;
    if (max - min).abs() < 1e-12 {
        return (0.0, 0.0, l);
    }
    let d = max - min;
    let s = if l > 0.5 { d / (2.0 - max - min) } else { d / (max + min) };
    let h = if max == r {
        (g - b) / d + if g < b { 6.0 } else { 0.0 }
    } else if max == g {
        (b - r) / d + 2.0
    } else {
        (r - g) / d + 4.0
    };
    (h / 6.0, s, l)
}

pub fn from_hsl(h: f64, s: f64, l: f64) -> (f64, f64, f64) {
    if s <= 0.0 {
        return (l, l, l);
    }
    let q = if l < 0.5 { l * (1.0 + s) } else { l + s - l * s };
    let p = 2.0 * l - q;
    let f = |mut t: f64| {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            p + (q - p) * 6.0 * t
        } else if t < 0.5 {
            q
        } else if t < 2.0 / 3.0 {
            p + (q - p) * (2.0 / 3.0 - t) * 6.0
        } else {
            p
        }
    };
    (f(h + 1.0 / 3.0), f(h), f(h - 1.0 / 3.0))
}

/// Applies DrawingML colour transforms (values in 1/1000 %: 75000 = 75 %).
/// Returns the colour and the alpha (1 = opaque).
pub fn apply_mods(color: &str, mods: &[(String, f64)]) -> (String, f64) {
    let (mut r, mut g, mut b) = rgb_f(color);
    let mut alpha = 1.0;
    // Gamma helpers for tint / shade (DrawingML works in linear light for these).
    let lin = |v: f64| if v <= 0.04045 { v / 12.92 } else { ((v + 0.055) / 1.055).powf(2.4) };
    let gam = |v: f64| if v <= 0.0031308 { v * 12.92 } else { 1.055 * v.powf(1.0 / 2.4) - 0.055 };
    for (name, value) in mods {
        let v = value / 100_000.0;
        match name.as_str() {
            "lumMod" | "lumOff" | "satMod" | "satOff" | "hueMod" | "hueOff" | "hue" | "sat" | "lum" => {
                let (mut h, mut s, mut l) = to_hsl(r, g, b);
                match name.as_str() {
                    "lumMod" => l *= v,
                    "lumOff" => l += v,
                    "satMod" => s *= v,
                    "satOff" => s += v,
                    "lum" => l = v,
                    "sat" => s = v,
                    "hue" => h = value / 60000.0 / 360.0,
                    "hueOff" => h += value / 60000.0 / 360.0,
                    "hueMod" => h *= v,
                    _ => {}
                }
                let h = h.rem_euclid(1.0);
                (r, g, b) = from_hsl(h, s.clamp(0.0, 1.0), l.clamp(0.0, 1.0));
            }
            "tint" => {
                let t = |c: f64| gam(lin(c) * v + (1.0 - v));
                (r, g, b) = (t(r), t(g), t(b));
            }
            "shade" => {
                let t = |c: f64| gam(lin(c) * v);
                (r, g, b) = (t(r), t(g), t(b));
            }
            "alpha" => alpha = v.clamp(0.0, 1.0),
            "alphaMod" => alpha = (alpha * v).clamp(0.0, 1.0),
            "alphaOff" => alpha = (alpha + v).clamp(0.0, 1.0),
            "inv" => (r, g, b) = (1.0 - r, 1.0 - g, 1.0 - b),
            "gray" => {
                let y = 0.299 * r + 0.587 * g + 0.114 * b;
                (r, g, b) = (y, y, y);
            }
            "comp" => {
                let (h, s, l) = to_hsl(r, g, b);
                (r, g, b) = from_hsl((h + 0.5).rem_euclid(1.0), s, l);
            }
            "red" => r = v,
            "green" => g = v,
            "blue" => b = v,
            "redMod" => r *= v,
            "greenMod" => g *= v,
            "blueMod" => b *= v,
            "redOff" => r += v,
            "greenOff" => g += v,
            "blueOff" => b += v,
            _ => {}
        }
    }
    (hex(r, g, b), alpha)
}

/// A scheme reference: "accent1" or "accent1 lumMod 75000 lumOff 25000".
pub fn parse_scheme(scheme: &str) -> (String, Vec<(String, f64)>) {
    let mut parts = scheme.split_whitespace();
    let slot = parts.next().unwrap_or("").to_string();
    let rest: Vec<&str> = parts.collect();
    let mods = rest.chunks(2).filter(|c| c.len() == 2).filter_map(|c| c[1].parse().ok().map(|v| (c[0].to_string(), v))).collect();
    (slot, mods)
}

pub fn format_scheme(slot: &str, mods: &[(String, f64)]) -> String {
    let mut s = slot.to_string();
    for (n, v) in mods {
        if n == "alpha" {
            continue;
        }
        s.push_str(&format!(" {n} {}", *v as i64));
    }
    s
}

/// The relative luminance (0 dark … 1 light).
pub fn luminance(color: &str) -> f64 {
    let (r, g, b) = rgb_f(color);
    0.2126 * r + 0.7152 * g + 0.0722 * b
}

/// Mixes two colours (t = 0 → a, 1 → b).
pub fn mix(a: &str, b: &str, t: f64) -> String {
    let (r1, g1, b1) = rgb_f(a);
    let (r2, g2, b2) = rgb_f(b);
    hex(r1 + (r2 - r1) * t, g1 + (g2 - g1) * t, b1 + (b2 - b1) * t)
}

// ───────────────────────── lengths

pub const EMU_PER_PT: f64 = 12700.0;

pub fn emu_to_pt(emu: f64) -> f64 {
    round2(emu / EMU_PER_PT)
}

pub fn pt_to_emu(pt: f64) -> i64 {
    (pt * EMU_PER_PT).round() as i64
}

pub fn round2(v: f64) -> f64 {
    let r = (v * 100.0).round() / 100.0;
    if r == 0.0 {
        0.0
    } else {
        r
    }
}

/// A number for XML (no trailing zeros).
pub fn fmt(v: f64) -> String {
    let r = round_to(v, 4);
    let s = format!("{r:.4}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s == "-0" {
        "0".into()
    } else {
        s.to_string()
    }
}

fn round_to(v: f64, digits: i32) -> f64 {
    let m = 10f64.powi(digits);
    (v * m).round() / m
}

/// An ODF / CSS length ("2.5cm", "12pt", "1in", "10mm", "20px") in points.
pub fn parse_length(value: &str) -> Option<f64> {
    let v = value.trim().to_ascii_lowercase();
    let split = v.find(|c: char| !(c.is_ascii_digit() || c == '.' || c == '-' || c == '+' || c == 'e')).unwrap_or(v.len());
    let number: f64 = v[..split].parse().ok()?;
    Some(match v[split..].trim() {
        "pt" => number,
        "px" => number * 0.75,
        "in" | "inch" => number * 72.0,
        "cm" => number * 72.0 / 2.54,
        "mm" => number * 72.0 / 25.4,
        "pc" => number * 12.0,
        "" => number,
        _ => return None,
    })
}

/// "12.34cm" for ODF.
pub fn cm(pt: f64) -> String {
    format!("{}cm", fmt(pt * 2.54 / 72.0))
}

/// Text with Hangul in it.
pub fn has_hangul(text: &str) -> bool {
    text.chars().any(|c| matches!(c, '\u{AC00}'..='\u{D7A3}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}'))
}

/// Text with CJK characters (Hangul, Kana, Han).
pub fn has_cjk(text: &str) -> bool {
    text.chars().any(|c| matches!(c, '\u{AC00}'..='\u{D7A3}' | '\u{1100}'..='\u{11FF}' | '\u{3130}'..='\u{318F}' | '\u{3040}'..='\u{30FF}' | '\u{4E00}'..='\u{9FFF}'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn colour_transforms() {
        // 50 % luminance of pure blue stays blue-ish but darker.
        let (c, a) = apply_mods("#4472c4", &[("lumMod".into(), 75000.0)]);
        assert_eq!(c, "#2f5597");
        assert_eq!(a, 1.0);
        let (c, _) = apply_mods("#4472c4", &[("lumMod".into(), 20000.0), ("lumOff".into(), 80000.0)]);
        assert_eq!(c, "#dae3f3");
        let (_, a) = apply_mods("#000000", &[("alpha".into(), 50000.0)]);
        assert!((a - 0.5).abs() < 1e-9);
        let (c, _) = apply_mods("#ff0000", &[("shade".into(), 50000.0)]);
        assert_ne!(c, "#ff0000");
        let (c, _) = apply_mods("#000000", &[("tint".into(), 0.0)]);
        assert_eq!(c, "#ffffff");
    }

    #[test]
    fn scheme_strings() {
        let (slot, mods) = parse_scheme("accent1 lumMod 75000 lumOff 25000");
        assert_eq!(slot, "accent1");
        assert_eq!(mods.len(), 2);
        assert_eq!(format_scheme(&slot, &mods), "accent1 lumMod 75000 lumOff 25000");
    }

    #[test]
    fn lengths_and_paths() {
        assert!((parse_length("2.54cm").unwrap() - 72.0).abs() < 1e-6);
        assert_eq!(fmt(1.50), "1.5");
        assert_eq!(fmt(-0.00001), "0");
        assert_eq!(resolve_path("ppt/slides", "../media/image1.png"), "ppt/media/image1.png");
        assert_eq!(norm_color("FFAA00"), "#ffaa00");
    }
}
