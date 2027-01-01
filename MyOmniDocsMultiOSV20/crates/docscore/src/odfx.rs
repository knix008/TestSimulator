//! The finer formatting (fmtx.rs, pagex.rs, objx.rs) in OpenDocument files: as OpenDocument's own
//! properties, for every program that reads them, and whole as JSON in an `omd:x` attribute beside them,
//! which gives exactly the same back (other programs drop it when they save; the properties are read then).

use crate::cellborders;
use crate::graphics::NS_OMD;
use crate::model::*;
use crate::objx::{CellX, ImageX, TableX};
use crate::pagex::{list_parts, LineNumbers, LookX, NoteLook, NumLevel, PageX, Watermark};
use crate::util::{self, attr, child, children, round2, xml_escape as esc, Node};
use serde::{de::DeserializeOwned, Serialize};

/// ` omd:x="{…}"`.
pub fn rider<T: Serialize>(value: &T) -> String {
    format!(r#" omd:x="{}""#, esc(&serde_json::to_string(value).unwrap_or_default()))
}

/// A named style whole (odfstyles.rs).
pub fn spec_rider(s: &StyleSpec) -> String {
    format!(r#" omd:spec="{}""#, esc(&serde_json::to_string(s).unwrap_or_default()))
}

pub fn ridden_spec(node: Node) -> Option<StyleSpec> {
    serde_json::from_str(node.attribute((NS_OMD, "spec"))?).ok()
}

pub fn own(node: Node, name: &str) -> Option<String> {
    node.attribute((NS_OMD, name)).map(String::from)
}

pub fn ridden<T: DeserializeOwned>(node: Node) -> Option<T> {
    serde_json::from_str(node.attribute((NS_OMD, "x"))?).ok()
}

fn pt(node: Node, name: &str) -> Option<f32> {
    attr(node, name).and_then(util::parse_length).map(|v| (v * 10.0).round() / 10.0)
}

fn percent(value: &str) -> Option<f32> {
    value.trim().strip_suffix('%')?.trim().parse().ok()
}

/// A border attribute as the model writes borders ("" none).
fn line_of(value: Option<&str>) -> String {
    value.and_then(cellborders::parts).map(|(w, s, c)| cellborders::line(w, s, &c)).unwrap_or_default()
}

// ───────────────────────── letters

/// The text properties `Marks::x` adds; `size`: the size of the text round it (pt).
pub fn char_props(m: &Marks, size: f32) -> String {
    let x = &m.x;
    let mut out = String::new();
    if x.is_empty() {
        return out;
    }
    if x.scale > 0.0 {
        out.push_str(&format!(r#" style:text-scale="{}%""#, x.scale.round()));
    }
    if x.rise != 0.0 && !m.sup && !m.sub {
        let size = if m.size > 0.0 { m.size } else { size };
        out.push_str(&format!(r#" style:text-position="{}% 100%""#, round2(x.rise / size * 100.0)));
    }
    let mark = match x.emphasis.as_str() {
        "dot" => "dot above",
        "under-dot" => "dot below",
        "circle" => "disc above",
        "open-dot" | "open-circle" => "circle above",
        "sesame" => "accent above",
        _ => "",
    };
    if !mark.is_empty() {
        out.push_str(&format!(r#" style:text-emphasize="{mark}""#));
    }
    if x.double_strike {
        out.push_str(r#" style:text-line-through-type="double""#);
    }
    if x.hidden {
        out.push_str(r#" text:display="none""#);
    }
    if cellborders::parts(&x.border).is_some() {
        out.push_str(&format!(r#" fo:border="{}" fo:padding="1pt""#, esc(&x.border)));
    }
    if !x.lang.is_empty() {
        let (language, country) = match x.lang.split_once('-') {
            _ if x.lang == "zxx" => ("zxx", "none"),
            Some(pair) => pair,
            None => (x.lang.as_str(), "none"),
        };
        for kind in ["", "-asian"] {
            let ns = if kind.is_empty() { "fo" } else { "style" };
            out.push_str(&format!(r#" {ns}:language{kind}="{}" {ns}:country{kind}="{}""#, esc(language), esc(country)));
        }
    }
    out + &rider(x)
}

/// Reads them back from `<style:text-properties>` (the marks beside them are read already).
pub fn read_char(node: Node, m: &mut Marks) {
    if let Some(x) = ridden(node) {
        m.x = x;
        if m.x.rise != 0.0 {
            (m.sup, m.sub) = (false, false);
        }
        return;
    }
    let x = &mut m.x;
    x.scale = attr(node, "text-scale").and_then(percent).filter(|v| (v - 100.0).abs() > 0.5).unwrap_or(0.0);
    if let Some((by, size)) = attr(node, "text-position").and_then(|p| p.trim().split_once(' ')) {
        if let (Some(by), Some(size)) = (percent(by), percent(size)) {
            if size > 99.0 {
                x.rise = (by / 100.0 * if m.size > 0.0 { m.size } else { 11.0 } * 2.0).round() / 2.0;
                (m.sup, m.sub) = (false, false);
            }
        }
    }
    if let Some(e) = attr(node, "text-emphasize") {
        x.emphasis = match (e.split(' ').next().unwrap_or(""), e.contains("below")) {
            ("dot", true) => "under-dot",
            ("dot", _) => "dot",
            ("disc", _) => "circle",
            ("circle", _) => "open-circle",
            ("accent", _) => "sesame",
            _ => "",
        }
        .into();
    }
    if m.strike && attr(node, "text-line-through-type") == Some("double") {
        x.double_strike = true;
    }
    x.hidden = attr(node, "display") == Some("none");
    x.border = line_of(attr(node, "border"));
    if !m.underline.is_empty() {
        x.line_color = util::normalize_color(attr(node, "text-underline-color").filter(|c| *c != "font-color").unwrap_or(""));
    }
    let font = |name: &str| attr(node, name).map(|f| f.trim_matches(['\'', '"']).to_string()).unwrap_or_default();
    let asian = Some(font("font-family-asian")).filter(|f| !f.is_empty()).unwrap_or_else(|| font("font-name-asian"));
    if !asian.is_empty() && asian != m.font && !m.font.is_empty() {
        x.asian_font = asian;
    }
    match (attr(node, "language"), attr(node, "country")) {
        (Some("zxx" | "none"), _) => x.lang = "zxx".into(),
        // (The usual languages of a document say nothing about this text.)
        (Some(l), c) if !matches!(l, "en" | "ko") => x.lang = c.filter(|c| *c != "none").map_or(l.to_string(), |c| format!("{l}-{c}")),
        _ => {}
    }
}

// ───────────────────────── paragraphs

/// The paragraph properties `Paragraph::x` adds. `uncounted`: its section has no line numbers (others have).
pub fn para_props(p: &Paragraph, uncounted: bool) -> String {
    let x = &p.x;
    let mut out = String::new();
    if p.align == "distribute" || p.align == "divide" {
        out.push_str(r#" fo:text-align="justify" fo:text-align-last="justify""#);
    }
    match x.line() {
        Some((true, v)) => out.push_str(&format!(r#" fo:line-height="{}pt""#, round2(v))),
        Some((false, v)) => out.push_str(&format!(r#" style:line-height-at-least="{}pt""#, round2(v))),
        None => {}
    }
    if x.has_borders() {
        for (side, b) in ["top", "right", "bottom", "left"].iter().zip(&x.borders) {
            out.push_str(&format!(r#" fo:border-{side}="{}""#, if cellborders::parts(b).is_some() { esc(b) } else { "none".into() }));
        }
        out.push_str(&format!(r#" fo:padding="{}pt""#, round2(if x.padding > 0.0 { x.padding } else { 4.0 })));
    }
    if x.no_line_numbers || uncounted {
        out.push_str(r#" text:number-lines="false""#);
    }
    if x.widows {
        out.push_str(r#" fo:orphans="0" fo:widows="0""#);
    }
    if x.contextual {
        out.push_str(r#" style:contextual-spacing="true""#);
    }
    match x.valign.as_str() {
        "center" => out.push_str(r#" style:vertical-align="middle""#),
        "top" | "bottom" => out.push_str(&format!(r#" style:vertical-align="{}""#, x.valign)),
        _ => {}
    }
    if !x.is_empty() || uncounted {
        out.push_str(&rider(x));
    }
    out
}

/// The tab stops and the drop cap of a paragraph: what stands in its `<style:paragraph-properties>`.
pub fn tabs_and_cap(p: &Paragraph) -> String {
    let mut out = String::new();
    if !p.tabs.is_empty() {
        out.push_str("<style:tab-stops>");
        for t in &p.tabs {
            let kind = match t.kind.as_str() {
                "center" | "right" => format!(r#" style:type="{}""#, t.kind),
                "decimal" => r#" style:type="char" style:char=".""#.into(),
                _ => String::new(),
            };
            let leader = match t.leader.as_str() {
                "dot" => r#" style:leader-style="dotted" style:leader-text=".""#,
                "hyphen" => r#" style:leader-style="dash" style:leader-text="-""#,
                "underscore" => r#" style:leader-style="solid" style:leader-text="_""#,
                _ => "",
            };
            out.push_str(&format!(r#"<style:tab-stop style:position="{}pt"{kind}{leader}/>"#, round2(t.pos)));
        }
        out.push_str("</style:tab-stops>");
    }
    if p.drop_cap > 1 {
        out.push_str(&format!(r#"<style:drop-cap style:lines="{}" style:length="1" style:distance="2pt"/>"#, p.drop_cap));
    }
    out
}

/// Reads them back: the tab stops, the lines of the drop cap.
pub fn read_tabs_and_cap(node: Node, p: &mut Paragraph) {
    let inside = |name: &'static str| node.children().find(move |n| n.tag_name().name() == name);
    if let Some(tabs) = inside("tab-stops") {
        for t in tabs.children().filter(|n| n.tag_name().name() == "tab-stop") {
            let Some(pos) = pt(t, "position") else { continue };
            let kind = match attr(t, "type") {
                Some("center") => "center",
                Some("right") => "right",
                Some("char") => "decimal",
                _ => "left",
            };
            let leader = match (attr(t, "leader-style").unwrap_or("none"), attr(t, "leader-text")) {
                ("none", _) => "",
                (_, Some("_")) | ("solid", None) => "underscore",
                (_, Some("-")) | ("dash", None) => "hyphen",
                _ => "dot",
            };
            p.tabs.push(crate::model::TabStop { pos, kind: kind.into(), leader: leader.into() });
        }
    }
    if let Some(lines) = inside("drop-cap").and_then(|c| attr(c, "lines")).and_then(|v| v.parse::<u8>().ok()).filter(|n| *n > 1) {
        p.drop_cap = lines.min(10);
    }
}

/// The kind of index a table of contents is by its label, and what its source says.
pub fn index_kind(levels: u8, label: &str) -> (&'static str, String) {
    match label {
        "" => ("table-of-content", format!(r#"text:outline-level="{levels}""#)),
        crate::export::INDEX => ("alphabetical-index", String::new()),
        crate::citation::BIBLIOGRAPHY => ("bibliography", String::new()),
        crate::export::AUTHORITIES => ("user-index", r#"text:index-name="Table of Authorities""#.into()),
        "Figure" | "그림" => ("illustration-index", format!(r#"text:caption-sequence-name="{}" text:caption-sequence-format="text""#, esc(label))),
        _ => ("table-index", format!(r#"text:caption-sequence-name="{}" text:caption-sequence-format="text""#, esc(label))),
    }
}

/// Reads it back: the levels and the label of an index (None: another element).
pub fn index_of(node: Node) -> Option<(u8, String)> {
    let source = node.children().find(|n| n.tag_name().name().ends_with("-source"));
    let name = |usual: &str| source.and_then(|s| attr(s, "caption-sequence-name")).filter(|n| !n.is_empty()).unwrap_or(usual).to_string();
    Some(match node.tag_name().name() {
        "table-of-content" => (source.and_then(|s| attr(s, "outline-level")).and_then(|v| v.parse().ok()).unwrap_or(3).clamp(1, 9), String::new()),
        "alphabetical-index" => (3, crate::export::INDEX.into()),
        "bibliography" => (3, crate::citation::BIBLIOGRAPHY.into()),
        "user-index" => (3, crate::export::AUTHORITIES.into()),
        "illustration-index" => (3, name("Figure")),
        "table-index" => (3, name("Table")),
        _ => return None,
    })
}

/// Reads them back from `<style:paragraph-properties>`: into the paragraph `p` (only its x, border and align).
pub fn read_para(node: Node, p: &mut Paragraph) {
    if attr(node, "text-align") == Some("justify") && attr(node, "text-align-last") == Some("justify") {
        p.align = "distribute".into();
    }
    if let Some(x) = ridden(node) {
        p.x = x;
        if p.x.has_borders() {
            p.border.clear();
        }
        return;
    }
    if own(node, "grid").is_none() {
        if let Some(v) = attr(node, "line-height").filter(|v| !v.contains('%')).and_then(util::parse_length) {
            (p.x.line_rule, p.x.line_pt) = ("exact".into(), round2(v));
        } else if let Some(v) = pt(node, "line-height-at-least").filter(|v| *v > 0.0) {
            (p.x.line_rule, p.x.line_pt) = ("atLeast".into(), v);
        }
    }
    if attr(node, "border").is_none() {
        let sides = ["border-top", "border-right", "border-bottom", "border-left"].map(|n| line_of(attr(node, n))).to_vec();
        if sides.iter().any(|s| !s.is_empty()) {
            let space = pt(node, "padding").or_else(|| pt(node, "padding-bottom")).unwrap_or(4.0);
            p.border.clear();
            // (Three points is what this program writes round a line on all sides.)
            crate::fmtx::set_borders(p, sides, if (space - 3.0).abs() < 0.2 { 4.0 } else { space });
        }
    }
    p.x.no_line_numbers = attr(node, "number-lines") == Some("false");
    p.x.widows = attr(node, "orphans") == Some("0") && attr(node, "widows") == Some("0");
    p.x.contextual = attr(node, "contextual-spacing") == Some("true");
    p.x.valign = match attr(node, "vertical-align") {
        Some("middle") => "center",
        Some("top") => "top",
        Some("bottom") => "bottom",
        _ => "",
    }
    .into();
}

// ───────────────────────── numbers

/// OpenDocument's names of the number formats (the letters and figures themselves).
const FORMATS: [(&str, &str); 13] = [
    ("decimal", "1"),
    ("lower-alpha", "a"),
    ("upper-alpha", "A"),
    ("lower-roman", "i"),
    ("upper-roman", "I"),
    ("decimal-leading-zero", "01, 02, 03, ..."),
    ("hangul", "가, 나, 다, ..."),
    ("hangul-jamo", "ㄱ, ㄴ, ㄷ, ..."),
    ("circled", "①, ②, ③, ..."),
    ("circled-hangul", "㉮, ㉯, ㉰, ..."),
    ("korean-digital", "일, 이, 삼, ..."),
    ("hanja", "一, 二, 三, ..."),
    ("heavenly-stem-hanja", "甲, 乙, 丙, ..."),
];

pub fn num_format(format: &str) -> &'static str {
    match format {
        "none" => "",
        "heavenly-stem" => "甲, 乙, 丙, ...",
        "circled-alpha" => "a",
        _ => FORMATS.iter().find(|(own, _)| *own == format).map_or("1", |(_, odf)| *odf),
    }
}

pub fn own_format(odf: &str) -> &'static str {
    let first = |s: &str| s.split(',').next().unwrap_or("").trim().to_string();
    if odf.is_empty() {
        return "none";
    }
    FORMATS.iter().find(|(_, f)| *f == odf || (f.contains(',') && first(f) == first(odf))).map_or("decimal", |(own, _)| *own)
}

/// The attributes of a level whose number reads `text` ("%1.%2)"): what stands before and after the
/// numbers, how many levels show, and the whole text as newer programs write it.
fn level_text(text: &str, level: usize) -> String {
    let numbers: Vec<(usize, usize)> = text.char_indices().filter(|(i, c)| *c == '%' && text[i + 1..].starts_with(|d: char| d.is_ascii_digit() && d != '0')).map(|(i, _)| (i, text[i + 1..i + 2].parse().unwrap_or(1))).collect();
    let (before, after) = match (numbers.first(), numbers.last()) {
        (Some(a), Some(b)) => (&text[..a.0], &text[b.0 + 2..]),
        _ => (text, ""),
    };
    let mut whole = text.to_string();
    for (i, n) in numbers.iter().rev() {
        whole.replace_range(*i..*i + 2, &format!("%{n}%"));
    }
    let levels = numbers.iter().map(|(_, n)| n).min().map_or(1, |least| (level + 1).saturating_sub(*least) + 1);
    let show = if levels > 1 { format!(r#" text:display-levels="{levels}""#) } else { String::new() };
    format!(r#" style:num-prefix="{}" style:num-suffix="{}"{show} loext:num-list-format="{}""#, esc(before), esc(after), esc(&whole))
}

/// The text round a level's number ("%1.%2)"), from what its file says.
fn text_of(node: Node, level: usize) -> String {
    if let Some(list) = node.attributes().find(|a| a.name() == "num-list-format").map(|a| a.value()) {
        // "%1%.%2%" → "%1.%2"
        let mut out = String::new();
        let mut rest = list;
        while let Some(at) = rest.find('%') {
            out.push_str(&rest[..at]);
            let tail = &rest[at + 1..];
            match tail.find('%').and_then(|end| Some((tail[..end].parse::<usize>().ok()?, end))) {
                Some((n, end)) => {
                    out.push_str(&format!("%{n}"));
                    rest = &tail[end + 1..];
                }
                None => {
                    out.push('%');
                    rest = tail;
                }
            }
        }
        return out + rest;
    }
    let shown: usize = attr(node, "display-levels").and_then(|v| v.parse().ok()).unwrap_or(1).clamp(1, level + 1);
    let numbers: Vec<String> = (level + 2 - shown..=level + 1).map(|n| format!("%{n}")).collect();
    format!("{}{}{}", attr(node, "num-prefix").unwrap_or(""), numbers.join("."), attr(node, "num-suffix").unwrap_or(""))
}

/// A level of a list style.
pub fn list_level(level: usize, ordered: bool, format: &str, start: u32, props: &str) -> String {
    let n = level + 1;
    let (base, text) = list_parts(format);
    let ride = format!(r#" omd:format="{}""#, esc(format));
    if ordered {
        let text = text.map_or_else(|| if base.starts_with("circled") { format!("%{n}") } else { format!("%{n}.") }, String::from);
        let start = if start > 1 { format!(r#" text:start-value="{start}""#) } else { String::new() };
        return format!(r#"<text:list-level-style-number text:level="{n}"{} style:num-format="{}"{start}{ride}>{props}</text:list-level-style-number>"#, level_text(&text, level), num_format(base));
    }
    if let Some((mime, data)) = crate::pagex::bullet_picture(format).and_then(|p| p.strip_prefix("data:")?.split_once(";base64,")) {
        let props = props.replacen("<style:list-level-properties", r#"<style:list-level-properties fo:width="10pt" fo:height="10pt" style:vertical-pos="middle" style:vertical-rel="line""#, 1);
        return format!(r#"<text:list-level-style-image text:level="{n}" omd:mime="{mime}">{props}<office:binary-data>{data}</office:binary-data></text:list-level-style-image>"#);
    }
    let bullet = match base {
        "bullet" => text.unwrap_or("•"),
        "circle" => "◦",
        "square" => "▪",
        "dash" => "–",
        "arrow" => "➢",
        "check" => "✓",
        _ => "•",
    };
    format!(r#"<text:list-level-style-bullet text:level="{n}" text:bullet-char="{}"{ride}>{props}</text:list-level-style-bullet>"#, esc(bullet))
}

/// The format of a level read from a file, with the text round its number or its own bullet.
pub fn level_format(node: Node, level: usize, ordered: bool) -> String {
    if let Some(f) = own(node, "format").filter(|f| !f.is_empty()) {
        return f;
    }
    if !ordered {
        let sign = attr(node, "bullet-char").unwrap_or("•");
        return match sign {
            "◦" | "○" | "o" => "circle".into(),
            "▪" | "■" | "\u{F0A7}" => "square".into(),
            "–" | "-" => "dash".into(),
            "➢" | "►" | "→" | "\u{F0D8}" => "arrow".into(),
            "✓" | "✔" | "\u{F0FC}" => "check".into(),
            "•" | "●" | "·" | "" => "disc".into(),
            other if other.chars().any(|c| (0xE000..0xF900).contains(&(c as u32))) => "disc".into(),
            other => format!("bullet:{other}"),
        };
    }
    let base = own_format(attr(node, "num-format").unwrap_or("1"));
    let text = text_of(node, level);
    let n = level + 1;
    if text == format!("%{n}.") || text == format!("%{n}") { base.to_string() } else { format!("{base}:{text}") }
}

/// `<text:outline-style>`: the numbers of the headings.
fn outline_xml(levels: &[NumLevel]) -> String {
    if levels.is_empty() {
        return String::new();
    }
    let mut out = String::from(r#"<text:outline-style style:name="Outline">"#);
    for k in 0..10 {
        let usual = NumLevel::default();
        let l = levels.get(k).unwrap_or(&usual);
        let format = if l.text.is_empty() { r#" style:num-format="""#.to_string() } else { format!(r#"{} style:num-format="{}""#, level_text(&l.text, k), num_format(&l.format)) };
        let start = if l.start > 1 { format!(r#" text:start-value="{}""#, l.start) } else { String::new() };
        out.push_str(&format!(
            r#"<text:outline-level-style text:level="{}"{format}{start}><style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="space"/></style:list-level-properties></text:outline-level-style>"#,
            k + 1
        ));
    }
    out + "</text:outline-style>"
}

fn read_outline(node: Node) -> Vec<NumLevel> {
    let mut out: Vec<NumLevel> = children(node, "outline-level-style")
        .take(9)
        .enumerate()
        .map(|(k, l)| match attr(l, "num-format").filter(|f| !f.is_empty()) {
            Some(f) => NumLevel { format: own_format(f).into(), text: text_of(l, k), start: attr(l, "start-value").and_then(|v| v.parse().ok()).filter(|n| *n > 1).unwrap_or(0) },
            None => NumLevel::default(),
        })
        .collect();
    while out.last().is_some_and(|l| l.text.is_empty()) {
        out.pop();
    }
    out
}

// ───────────────────────── pages and sections

/// The attributes of `<style:page-layout>` (facing pages).
pub fn layout_attrs(p: &PageSetup) -> &'static str {
    if p.x.facing { r#" style:page-usage="mirrored""# } else { "" }
}

/// The attributes of `<style:page-layout-properties>` beyond the paper and its margins.
pub fn layout_props(p: &PageSetup) -> String {
    let x = &p.x;
    let mut out = String::new();
    if !x.number_format.is_empty() {
        out.push_str(&format!(r#" style:num-format="{}""#, num_format(&x.number_format)));
    }
    if x.gutter > 0.0 {
        out.push_str(&format!(r#" loext:margin-gutter="{}mm""#, round2(x.gutter)));
    }
    if x.has_borders() {
        for (side, b) in ["top", "right", "bottom", "left"].iter().zip(&x.borders) {
            if cellborders::parts(b).is_some() {
                out.push_str(&format!(r#" fo:border-{side}="{}" fo:padding-{side}="12pt""#, esc(b)));
            }
        }
    }
    out + &page_rider(p)
}

/// The page setup's JSON (without the headers and footers: those are the master page's), and its first number.
pub fn page_rider(p: &PageSetup) -> String {
    let x = PageX { own: None, own_html: Default::default(), ..p.x.clone() };
    if x.is_empty() && p.start_number <= 1 {
        return String::new();
    }
    format!(r#"{} omd:start="{}""#, rider(&x), p.start_number)
}

/// Reads what `layout_props` and `page_rider` write into the page (`node` holds them).
pub fn read_page(page: &mut PageSetup, node: Node) {
    if let Some(x) = ridden::<PageX>(node) {
        let parts = page.x.own.take();
        page.x = PageX { own: parts, ..x };
        page.start_number = own(node, "start").and_then(|v| v.parse().ok()).unwrap_or(1);
        return;
    }
    if let Some(f) = attr(node, "num-format").filter(|f| !f.is_empty()) {
        page.x.number_format = Some(own_format(f)).filter(|f| *f != "decimal").unwrap_or("").into();
    }
    page.x.gutter = attr(node, "margin-gutter").and_then(util::parse_length).map(|v| (util::pt_to_mm(v) * 10.0).round() / 10.0).unwrap_or(0.0);
    let all = line_of(attr(node, "border"));
    let sides = ["border-top", "border-right", "border-bottom", "border-left"].map(|n| attr(node, n).map_or(all.clone(), |v| line_of(Some(v)))).to_vec();
    if sides.iter().any(|s| !s.is_empty()) {
        page.x.borders = sides;
    }
}

/// The columns of a section, of different widths where it has them.
pub fn own_columns(p: &PageSetup) -> String {
    if p.columns < 2 || p.x.columns.len() != usize::from(p.columns) {
        return String::new();
    }
    let last = p.x.columns.len() - 1;
    let gap = |k: usize| p.x.columns[k][1].max(0.0);
    p.x.columns
        .iter()
        .enumerate()
        .map(|(k, c)| {
            let (start, end) = (if k > 0 { gap(k - 1) / 2.0 } else { 0.0 }, if k < last { gap(k) / 2.0 } else { 0.0 });
            format!(r#"<style:column style:rel-width="{}*" fo:start-indent="{}mm" fo:end-indent="{}mm"/>"#, ((c[0] + start + end) * 100.0).round(), round2(start), round2(end))
        })
        .collect()
}

/// Columns of different widths: what each takes with its indents (a share), and the indents (mm).
pub fn column_shares(columns: Node) -> Vec<[f32; 3]> {
    let list: Vec<[f32; 3]> = children(columns, "column")
        .map(|c| {
            let mm = |name: &str| attr(c, name).and_then(util::parse_length).map_or(0.0, util::pt_to_mm);
            [attr(c, "rel-width").and_then(|w| w.trim_end_matches('*').parse().ok()).unwrap_or(1.0), mm("start-indent"), mm("end-indent")]
        })
        .collect();
    let widths: Vec<f32> = list.iter().map(|c| c[0]).collect();
    let (least, most) = (widths.iter().copied().fold(f32::MAX, f32::min), widths.iter().copied().fold(0.0, f32::max));
    // (The outer columns lack an indent: what differs by less than that is alike.)
    let total: f32 = widths.iter().sum();
    if list.len() < 2 || total <= 0.0 || (most - least) / total < 0.04 { Vec::new() } else { list }
}

/// The widths and gaps (mm) of such columns on a page.
pub fn columns_on(shares: &[[f32; 3]], page: &PageSetup) -> Vec<[f32; 2]> {
    let total: f32 = shares.iter().map(|c| c[0]).sum();
    let wide = page.width - page.margin_left - page.margin_right;
    (0..shares.len())
        .map(|k| {
            let c = shares[k];
            let gap = shares.get(k + 1).map_or(0.0, |n| c[2] + n[1]);
            [round2(wide * c[0] / total.max(1.0) - c[1] - c[2]), round2(gap)]
        })
        .collect()
}

/// `<style:footnote-sep>`: the line above the notes.
pub fn note_line(look: &LookX) -> String {
    let Some(n) = &look.notes else { return String::new() };
    if n.rule == "none" {
        return r#"<style:footnote-sep style:width="0pt" style:rel-width="0%" style:line-style="none"/>"#.into();
    }
    let (w, style, color) = cellborders::parts(&n.rule).unwrap_or((0.5, "solid", "#000000".into()));
    let style = match style {
        "dashed" => "dash",
        "dotted" => "dotted",
        _ => "solid",
    };
    format!(
        r#"<style:footnote-sep style:width="{}pt" style:distance-before-sep="3pt" style:distance-after-sep="3pt" style:line-style="{style}" style:adjustment="left" style:rel-width="{}%" style:color="{color}"/>"#,
        round2(w),
        round2(if n.rule_length > 0.0 { n.rule_length } else { 33.0 })
    )
}

/// The line numbers of the document (OpenDocument has one setting for all its sections).
pub fn lines_of(doc: &Document) -> Option<LineNumbers> {
    doc.sections().iter().find_map(|s| s.x.lines.clone()).or_else(|| doc.look.line_numbers.then(|| LineNumbers { restart: "page".into(), ..Default::default() }))
}

/// What stands in `<office:styles>` for the whole document: heading numbers, notes, line numbers, the gradient.
pub fn document_styles(doc: &Document) -> String {
    let look = &doc.look.x;
    let mut out = String::new();
    if !look.page_color2.is_empty() {
        out.push_str(&format!(
            r##"<draw:gradient draw:name="PageColours" draw:style="linear" draw:start-color="{}" draw:end-color="{}" draw:start-intensity="100%" draw:end-intensity="100%" draw:angle="0" draw:border="0%"/>"##,
            if doc.look.page_color.is_empty() { "#ffffff" } else { &doc.look.page_color },
            esc(&look.page_color2)
        ));
    }
    out.push_str(&outline_xml(&look.outline));
    if let Some(n) = &look.notes {
        for (class, format, start, usual, text) in [("footnote", &n.foot_format, n.foot_start, "1", &n.foot_text), ("endnote", &n.end_format, n.end_start, "i", &n.end_text)] {
            let (before, after) = text.split_once("%1").unwrap_or_default();
            let around: String = [("prefix", before), ("suffix", after)].iter().filter(|s| !s.1.is_empty()).map(|(k, v)| format!(r#" style:num-{k}="{}""#, esc(v))).collect();
            let format = if format.is_empty() { usual } else { num_format(format) };
            let counted = if class == "footnote" {
                let at = match n.foot_restart.as_str() { "section" => "chapter", "page" => "page", _ => "document" };
                format!(r#" text:footnotes-position="{}" text:start-numbering-at="{at}""#, if n.foot_place == "end" { "document" } else { "page" })
            } else {
                String::new()
            };
            out.push_str(&format!(r#"<text:notes-configuration text:note-class="{class}" style:num-format="{format}"{around} text:start-value="{}"{counted}/>"#, start.max(1) - 1));
        }
    }
    if let Some(l) = lines_of(doc) {
        out.push_str(&format!(
            r#"<text:linenumbering-configuration text:number-lines="true" text:count-empty-lines="true" text:offset="{}pt" style:num-format="1" text:number-position="left" text:increment="{}"{}/>"#,
            round2(if l.distance > 0.0 { l.distance } else { 14.0 }),
            l.step.max(1),
            if l.restart == "page" { r#" text:restart-on-page="true""# } else { "" }
        ));
    }
    out
}

/// The whole look as an attribute of the styles file's root (the picture is a file of its own).
pub fn look_rider(doc: &Document) -> String {
    let look = Look { x: LookX { picture: String::new(), ..doc.look.x.clone() }, font: String::new(), font_size: 0.0, ..doc.look.clone() };
    let usual = Look { font: String::new(), font_size: 0.0, ..Document::new().look };
    if look == usual { String::new() } else { format!(r#" omd:look="{}""#, esc(&serde_json::to_string(&look).unwrap_or_default())) }
}

/// The look of the pages from a styles file: its own JSON, or what OpenDocument says itself.
pub fn read_look(root: Node, look: &mut Look) {
    let first = |name: &str| root.descendants().find(|n| n.tag_name().name() == name);
    if let Some(kept) = own(root, "look").and_then(|j| serde_json::from_str::<Look>(&j).ok()) {
        *look = Look { font: std::mem::take(&mut look.font), font_size: look.font_size, ..kept };
        return;
    }
    if let Some(o) = first("outline-style") {
        look.x.outline = read_outline(o);
    }
    let mut notes = NoteLook::default();
    for n in root.descendants().filter(|n| n.tag_name().name() == "notes-configuration") {
        let format = own_format(attr(n, "num-format").unwrap_or("1")).to_string();
        let start = attr(n, "start-value").and_then(|v| v.parse::<u32>().ok()).filter(|v| *v > 0).map_or(0, |v| v + 1);
        let around = [attr(n, "num-prefix").unwrap_or(""), attr(n, "num-suffix").unwrap_or("")];
        let text = if around == ["", ""] { String::new() } else { format!("{}%1{}", around[0], around[1]) };
        *(if attr(n, "note-class") == Some("endnote") { &mut notes.end_text } else { &mut notes.foot_text }) = text;
        if attr(n, "note-class") == Some("endnote") {
            (notes.end_format, notes.end_start) = (if format == "lower-roman" { String::new() } else { format }, start);
        } else {
            (notes.foot_format, notes.foot_start) = (if format == "decimal" { String::new() } else { format }, start);
            notes.foot_restart = match attr(n, "start-numbering-at") { Some("chapter") => "section", Some("page") => "page", _ => "" }.into();
            if attr(n, "footnotes-position") == Some("document") {
                notes.foot_place = "end".into();
            }
        }
    }
    if notes != NoteLook::default() {
        look.x.notes = Some(notes);
    }
    if first("linenumbering-configuration").is_some_and(|l| attr(l, "number-lines") != Some("false")) {
        look.line_numbers = true;
    }
    if let Some(p) = first("page-layout-properties") {
        look.page_color = util::normalize_color(attr(p, "background-color").unwrap_or(""));
        if attr(p, "fill") == Some("gradient") {
            if let Some(g) = root.descendants().find(|n| n.tag_name().name() == "gradient" && attr(*n, "name") == attr(p, "fill-gradient-name")) {
                look.page_color = util::normalize_color(attr(g, "start-color").unwrap_or(""));
                look.x.page_color2 = util::normalize_color(attr(g, "end-color").unwrap_or(""));
            }
        }
        if let Some(b) = child(p, "background-image").filter(|b| attr(*b, "href").is_some()) {
            look.x.picture_fit = match attr(b, "repeat") {
                Some("stretch") => "",
                Some("no-repeat") => "center",
                _ => "tile",
            }
            .into();
            look.x.picture_strength = attr(b, "opacity").and_then(percent).filter(|v| *v < 99.5).map_or(0, |v| v.round() as u32);
        }
    }
}

/// The colours of the pages as attributes of the page layout.
pub fn page_colours(look: &Look) -> String {
    let mut out = if look.page_color.is_empty() { String::new() } else { format!(r#" fo:background-color="{}""#, look.page_color) };
    if !look.x.page_color2.is_empty() {
        out.push_str(r#" draw:fill="gradient" draw:fill-gradient-name="PageColours""#);
    }
    out
}

/// `<style:background-image>` for a picture behind the pages (`href`: its file).
pub fn background(look: &LookX, href: &str) -> String {
    let repeat = match look.picture_fit.as_str() {
        "tile" => "repeat",
        "center" => "no-repeat",
        _ => "stretch",
    };
    let strength = if look.picture_strength > 0 { look.picture_strength } else { 100 };
    format!(r#"<style:background-image xlink:href="{href}" xlink:type="simple" xlink:actuate="onLoad" style:repeat="{repeat}" style:position="center center" draw:opacity="{strength}%"/>"#)
}

// ───────────────────────── the watermark

/// The name other programs know a watermark by.
pub const WATERMARK: &str = "PowerPlusWaterMarkObject";

/// The watermark's graphic style and the shape that shows it, for a page header.
pub fn watermark(text: &str, look: &Watermark) -> (String, String) {
    let wide: f32 = text.chars().map(|c| if c.is_ascii() { 0.6 } else { 1.0 }).sum::<f32>().max(1.0);
    let (w, h) = if look.size > 0.0 { (look.size * wide, look.size) } else { (468.0, 117.0) };
    let style = format!(
        r##"<style:style style:name="Watermark" style:family="graphic"><style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="{}" draw:opacity="{}%" style:wrap="run-through" style:run-through="background" style:number-wrapped-paragraphs="no-limit" style:horizontal-pos="center" style:horizontal-rel="page-content" style:vertical-pos="middle" style:vertical-rel="page-content" draw:auto-grow-height="false" draw:auto-grow-width="false" fo:min-height="{}pt" fo:min-width="{}pt"/></style:style>"##,
        util::normalize_color(&look.color),
        look.strength.clamp(1, 100),
        round2(h),
        round2(w)
    );
    let shape = format!(
        r#"<draw:custom-shape text:anchor-type="char" draw:z-index="0" draw:name="{WATERMARK}" draw:style-name="Watermark" svg:width="{}pt" svg:height="{}pt" draw:transform="rotate ({})"><text:p>{}</text:p><draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:text-areas="0 0 21600 21600" draw:text-path="true" draw:text-path-mode="shape" draw:text-path-scale="path" draw:text-path-same-letter-heights="false" draw:type="fontwork-plain-text" draw:modifiers="10800" draw:enhanced-path="M 0 0 L 21600 0 N M 0 21600 L 21600 21600 N"/></draw:custom-shape>"#,
        round2(w),
        round2(h),
        -look.angle.to_radians(),
        esc(text)
    );
    (style, shape)
}

/// A watermark read from its shape; `style`: a property of its graphic style.
pub fn read_watermark(node: Node, style: &dyn Fn(&str) -> Option<String>) -> (String, Watermark) {
    let usual = Watermark::default();
    let height = pt(node, "height").unwrap_or(117.0);
    let angle = turn_of(node);
    (
        children(node, "p").flat_map(|p| p.descendants()).filter_map(|n| if n.is_text() { n.text() } else { None }).collect(),
        Watermark {
            color: style("fill-color").map(|c| util::normalize_color(&c)).filter(|c| !c.is_empty()).unwrap_or(usual.color),
            size: if (height - 117.0).abs() < 0.5 { 0.0 } else { height },
            angle: if angle > 180.0 { angle - 360.0 } else { angle },
            strength: style("opacity").and_then(|v| percent(&v)).map_or(100, |v| v.round() as u32),
        },
    )
}

/// How far an object is turned clockwise (degrees) by its `draw:transform`.
pub fn turn_of(node: Node) -> f32 {
    let turn = attr(node, "transform").and_then(|t| t.split("rotate").nth(1)).and_then(|r| r.trim_start().strip_prefix('(')?.split(')').next()?.trim().parse::<f32>().ok()).unwrap_or(0.0);
    let degrees = ((-turn.to_degrees()).rem_euclid(360.0) * 10.0).round() / 10.0;
    if degrees >= 360.0 { 0.0 } else { degrees }
}

// ───────────────────────── pictures, shapes, tables

/// The graphic properties of a picture; `natural`: its own size (pixels).
pub fn image_props(fx: &ImageX, natural: Option<(u32, u32)>) -> String {
    let mut out = String::new();
    if let (Some([t, r, b, l]), Some((w, h))) = (fx.cut(), natural) {
        let (w, h) = (w as f32 * 0.75, h as f32 * 0.75);
        out.push_str(&format!(r#" fo:clip="rect({}pt, {}pt, {}pt, {}pt)""#, round2(t * h), round2(r * w), round2(b * h), round2(l * w)));
    }
    for (name, v) in [("luminance", fx.brightness), ("contrast", fx.contrast)] {
        if v != 0.0 {
            out.push_str(&format!(r#" draw:{name}="{}%""#, v.round()));
        }
    }
    if fx.transparency > 0.0 {
        out.push_str(&format!(r#" draw:image-opacity="{}%""#, (100.0 - fx.transparency).round()));
    }
    match fx.tone.as_str() {
        "gray" | "sepia" => out.push_str(r#" draw:color-mode="greyscale""#),
        "black" => out.push_str(r#" draw:color-mode="mono""#),
        _ => {}
    }
    match (fx.flip_h, fx.flip_v) {
        (true, true) => out.push_str(r#" style:mirror="vertical horizontal""#),
        (true, false) => out.push_str(r#" style:mirror="horizontal""#),
        (false, true) => out.push_str(r#" style:mirror="vertical""#),
        _ => {}
    }
    if cellborders::parts(&fx.border).is_some() {
        out.push_str(&format!(r#" fo:border="{}""#, esc(&fx.border)));
    }
    if !fx.shadow.is_empty() {
        let d = round2(if fx.shadow_dist > 0.0 { fx.shadow_dist } else { 3.0 });
        out.push_str(&format!(r#" style:shadow="{} {d}pt {d}pt""#, util::normalize_color(&fx.shadow)));
    }
    out
}

/// The place of an object behind or in front of the text that goes by the page or its margins: the
/// style's properties, and how far across and down (pt). None: by its paragraph.
pub fn by_page(fx: &ImageX, place: &crate::model::Place) -> Option<(String, f32, f32)> {
    if (fx.rel_h.is_empty() && fx.rel_v.is_empty()) || !matches!(place.wrap.as_str(), "behind" | "front") {
        return None;
    }
    let by = |rel: &str| match rel {
        "page" => "page",
        "margin" => "page-content",
        _ => "paragraph",
    };
    let pos = |align: &str, usual: &str| if align.is_empty() { usual.to_string() } else { align.to_string() };
    Some((
        format!(
            r#"style:horizontal-pos="{}" style:horizontal-rel="{}" style:vertical-pos="{}" style:vertical-rel="{}""#,
            pos(&fx.align_h, "from-left"),
            by(&fx.rel_h),
            pos(&fx.align_v, "from-top"),
            by(&fx.rel_v)
        ),
        if fx.rel_h.is_empty() { place.x } else { fx.rel_x },
        if fx.rel_v.is_empty() { place.y } else { fx.rel_y },
    ))
}

/// Reads it.
fn read_by_page(fx: &mut ImageX, node: Node, style: &dyn Fn(&str) -> Option<String>) {
    let by = |name: &str| match style(name).as_deref() {
        Some("page") => "page".to_string(),
        Some("page-content") => "margin".into(),
        _ => String::new(),
    };
    let align = |name: &str, kinds: [&str; 3]| style(name).filter(|v| kinds.contains(&v.as_str())).unwrap_or_default();
    (fx.rel_h, fx.rel_v) = (by("horizontal-rel"), by("vertical-rel"));
    if !fx.rel_h.is_empty() {
        (fx.align_h, fx.rel_x) = (align("horizontal-pos", ["left", "center", "right"]), pt(node, "x").unwrap_or(0.0));
    }
    if !fx.rel_v.is_empty() {
        (fx.align_v, fx.rel_y) = (align("vertical-pos", ["top", "middle", "bottom"]), pt(node, "y").unwrap_or(0.0));
    }
}

/// The attributes of the frame or shape itself: how it is turned, and its JSON.
pub fn object_attrs(fx: &ImageX) -> String {
    if fx.is_empty() {
        return String::new();
    }
    let turn = if fx.rotate != 0.0 { format!(r#" draw:transform="rotate ({})""#, -fx.rotate.to_radians()) } else { String::new() };
    turn + &rider(fx)
}

/// Reads them back; `style`: a property of its graphic style, `natural`: the picture's own size (pixels).
pub fn read_object(node: Node, style: &dyn Fn(&str) -> Option<String>, natural: Option<(u32, u32)>) -> ImageX {
    if let Some(fx) = ridden(node) {
        return fx;
    }
    let mut fx = ImageX { rotate: turn_of(node), ..Default::default() };
    read_by_page(&mut fx, node, style);
    let Some((w, h)) = natural else { return fx };
    let (w, h) = (w.max(1) as f32 * 0.75, h.max(1) as f32 * 0.75);
    if let Some(clip) = style("clip").filter(|c| c.starts_with("rect")) {
        let v: Vec<f32> = clip.trim_start_matches("rect(").trim_end_matches(')').split([',', ' ']).filter(|s| !s.is_empty()).map(|s| util::parse_length(s).unwrap_or(0.0)).collect();
        if let [t, r, b, l] = v[..] {
            let crop: Vec<f32> = [t / h, r / w, b / h, l / w].iter().map(|v| (v * 1000.0).round() / 10.0).collect();
            if crop.iter().any(|v| *v > 0.05) && crop.iter().all(|v| (0.0..95.0).contains(v)) {
                fx.crop = crop;
            }
        }
    }
    let part = |name: &str| style(name).and_then(|v| percent(&v));
    fx.brightness = part("luminance").unwrap_or(0.0);
    fx.contrast = part("contrast").unwrap_or(0.0);
    fx.transparency = part("image-opacity").map_or(0.0, |v| 100.0 - v);
    fx.tone = match style("color-mode").as_deref() {
        Some("greyscale") => "gray",
        Some("mono") => "black",
        _ => "",
    }
    .into();
    let mirror = style("mirror").unwrap_or_default();
    fx.flip_h = mirror.contains("horizontal");
    fx.flip_v = mirror.contains("vertical");
    fx.border = line_of(style("border").as_deref());
    if let Some(s) = style("shadow").filter(|s| s != "none") {
        fx.shadow = s.split_whitespace().map(util::normalize_color).find(|c| !c.is_empty()).unwrap_or_else(|| "#808080".into());
        fx.shadow_dist = s.split_whitespace().find_map(util::parse_length).map_or(0.0, round2);
    }
    fx
}

/// The attributes of `<style:table-properties>`.
pub fn table_props(x: &TableX) -> String {
    if x.is_empty() {
        return String::new();
    }
    let indent = if x.indent > 0.0 { format!(r#" fo:margin-left="{}pt""#, round2(x.indent)) } else { String::new() };
    indent + &rider(x)
}

/// The room in a cell: its own, the table's or the usual.
fn padding(m: &[f32], table: &[f32]) -> String {
    let m = if m.len() == 4 { m } else { table };
    if m.len() != 4 {
        return r#" fo:padding="2pt""#.into();
    }
    ["top", "right", "bottom", "left"].iter().zip(m).map(|(side, v)| format!(r#" fo:padding-{side}="{}pt""#, round2(v.max(0.0)))).collect()
}

/// The attributes of `<style:table-cell-properties>` beyond borders, colour and alignment.
pub fn cell_props(x: &CellX, table: &TableX) -> String {
    let mut out = padding(&x.margins, &table.margins);
    if x.is_empty() {
        return out;
    }
    for (name, b) in [("tl-br", &x.diagonal_down), ("bl-tr", &x.diagonal_up)] {
        if cellborders::parts(b).is_some() {
            out.push_str(&format!(r#" style:diagonal-{name}="{}""#, esc(b)));
        }
    }
    match x.direction.as_str() {
        "down" => out.push_str(r#" style:writing-mode="tb-rl""#),
        "up" => out.push_str(r#" style:writing-mode="bt-lr""#),
        "vertical" => out.push_str(r#" style:direction="ttb" style:writing-mode="tb-rl""#),
        _ => {}
    }
    if x.no_wrap {
        out.push_str(r#" fo:wrap-option="no-wrap""#);
    }
    out + &rider(x)
}

pub fn read_cell(node: Node) -> CellX {
    if let Some(x) = ridden(node) {
        return x;
    }
    let all = pt(node, "padding");
    let margins: Vec<f32> = ["padding-top", "padding-right", "padding-bottom", "padding-left"].iter().filter_map(|n| pt(node, n).or(all)).collect();
    CellX {
        // (The usual room of a cell, alike on all sides, is none of its own.)
        margins: if margins.len() == 4 && margins.iter().any(|v| *v != margins[0]) { margins } else { Vec::new() },
        diagonal_down: line_of(attr(node, "diagonal-tl-br")),
        diagonal_up: line_of(attr(node, "diagonal-bl-tr")),
        direction: match (attr(node, "writing-mode"), attr(node, "direction")) {
            (Some("tb-rl"), Some("ttb")) => "vertical",
            (Some("tb-rl"), _) => "down",
            (Some("bt-lr"), _) => "up",
            _ => "",
        }
        .into(),
        no_wrap: attr(node, "wrap-option") == Some("no-wrap"),
        ..Default::default()
    }
}

// ───────────────────────── properties

/// What the names of document variables begin with among the user-defined properties.
const VARIABLE: &str = "DocVariable:";

/// The properties OpenDocument has no element for, as its user-defined ones.
pub fn meta_fields(m: &Meta) -> String {
    let own = [("Company", &m.company), ("Manager", &m.manager), ("Category", &m.category)];
    own.into_iter()
        .filter(|(_, v)| !v.is_empty())
        .map(|(n, v)| (n.to_string(), v.clone()))
        .chain(m.custom.iter().map(|[n, v]| (n.clone(), v.clone())))
        .chain(m.variables.iter().map(|[n, v]| (format!("{VARIABLE}{n}"), v.clone())))
        .map(|(n, v)| format!(r#"<meta:user-defined meta:name="{}">{}</meta:user-defined>"#, esc(&n), esc(&v)))
        .collect()
}

pub fn read_meta_field(m: &mut Meta, node: Node, value: String) {
    match attr(node, "name").unwrap_or("") {
        "" => {}
        "Company" => m.company = value,
        "Manager" => m.manager = value,
        "Category" => m.category = value,
        name if name.starts_with(VARIABLE) => m.variables.push([name[VARIABLE.len()..].into(), value]),
        // (What other programs keep there for themselves.)
        name if value.is_empty() || matches!(name, "AppVersion" | "DocSecurity" | "HyperlinksChanged" | "LinksUpToDate" | "ScaleCrop" | "ShareDoc") => {}
        name => m.custom.push([name.into(), value]),
    }
}
