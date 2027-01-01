//! The finer formatting an office word processor has beyond bold, size and alignment: the width of
//! letters (장평), raised text, emphasis marks, a frame round letters, two fonts for two scripts; exact
//! line spacing, borders side by side, outline levels. What each is, its CSS in the editor's markup and
//! its WordprocessingML. Pages, sections and multi-level numbers: pagex.rs.

use crate::cellborders;
use crate::model::Paragraph;
use crate::util::{self, attr, child, child_val, html_escape, on_off, round2, xml_escape as esc, Node};
use serde::{Deserialize, Serialize};

pub(crate) fn no(v: &bool) -> bool {
    !*v
}
pub(crate) fn zero(v: &f32) -> bool {
    *v == 0.0
}
pub(crate) fn none_u8(v: &u8) -> bool {
    *v == 0
}
pub(crate) fn none_u32(v: &u32) -> bool {
    *v == 0
}

// ───────────────────────── letters

/// What a run of text has beyond `Marks`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CharX {
    /// The width of the letters in % of their own (0: 100).
    #[serde(skip_serializing_if = "zero")]
    pub scale: f32,
    /// Raised above the line (lowered: negative), pt.
    #[serde(skip_serializing_if = "zero")]
    pub rise: f32,
    /// A mark over every letter: dot, circle, sesame, open-dot, open-circle, under-dot.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub emphasis: String,
    /// The colour of the underline (#rrggbb).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub line_color: String,
    /// Struck through twice.
    #[serde(skip_serializing_if = "no")]
    pub double_strike: bool,
    /// A line above the letters.
    #[serde(skip_serializing_if = "no")]
    pub overline: bool,
    /// Not shown and not printed.
    #[serde(skip_serializing_if = "no")]
    pub hidden: bool,
    /// A frame round the letters ("0.5pt solid #000000").
    #[serde(skip_serializing_if = "String::is_empty")]
    pub border: String,
    /// The font of East Asian letters when it is not the one of the others.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub asian_font: String,
    /// The language of the text (ko-KR, en-US …); zxx: none, its spelling is not checked.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub lang: String,
    /// OpenType features as CSS writes them: `"onum" 1, "liga" 0`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub features: String,
    /// A character style of the document (StyleSpec of kind "char").
    #[serde(skip_serializing_if = "String::is_empty")]
    pub style: String,
    /// Not bold / not italic although the paragraph's style is (a heading's word made thin again).
    #[serde(skip_serializing_if = "no")]
    pub no_bold: bool,
    #[serde(skip_serializing_if = "no")]
    pub no_italic: bool,
    /// A tracked change of the look: who changed it, when, and the look it had before.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub was: Option<Box<FormatWas>>,
}

/// A tracked change of the letters' look (rPrChange): the marks before the change.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct FormatWas {
    pub author: String,
    pub date: String,
    pub marks: crate::model::Marks,
}

/// A tracked change of a paragraph's look (pPrChange): its style, alignment, indents and spacing before.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ParaWas {
    pub author: String,
    pub date: String,
    pub style: String,
    pub align: String,
    pub indent_left: f32,
    pub indent_right: f32,
    pub indent_first: f32,
    pub space_before: Option<f32>,
    pub space_after: Option<f32>,
    pub line_height: Option<f32>,
}

impl ParaWas {
    /// What a paragraph's look is now, to keep as "before".
    pub fn of(p: &Paragraph, author: &str, date: &str) -> ParaWas {
        ParaWas { author: author.into(), date: date.into(), style: p.style.clone(), align: p.align.clone(), indent_left: p.indent_left, indent_right: p.indent_right, indent_first: p.indent_first, space_before: p.space_before, space_after: p.space_after, line_height: p.line_height }
    }
    /// Puts the look back (rejecting the change).
    pub fn restore(&self, p: &mut Paragraph) {
        p.style = self.style.clone();
        p.align = self.align.clone();
        p.indent_left = self.indent_left;
        p.indent_right = self.indent_right;
        p.indent_first = self.indent_first;
        p.space_before = self.space_before;
        p.space_after = self.space_after;
        p.line_height = self.line_height;
        p.x.was = None;
    }
}

/// The CSS of it all for a page (the editor's editor.css has the same).
pub const CSS: &str = r#"
[style*="--cb"] { border: var(--cb); padding: 0 1pt; }
[style*="--cw"] { display: inline-block; white-space: pre; }
[data-hidden] { display: none; }
[data-over] { text-decoration: overline; }
li[data-marker]::marker { content: attr(data-marker) "  "; }
:is(h1, h2, h3, h4, h5, h6)[data-hnum]::before { content: attr(data-hnum) " "; }
[data-ix] { max-width: none; }
table[style*="--cm"] > tbody > tr > :is(td, th) { padding: var(--cm); }
@media print { .field[data-field^="hide:"], .field[data-field^="newnum:"], .field[data-field^="part:"] { display: none; } }
"#;

/// The letters narrowed or widened (장평) in a page without the editor's script: each piece between
/// spaces in a box of its own, scaled.
pub fn scaled(text: &str, scale: f32) -> String {
    format!("<span style=\"display:inline-block;transform:scaleX({});transform-origin:0 50%\">{text}</span>", round2(scale / 100.0))
}

/// The OpenType features that can be set, with what the DOCX layout calls them.
const FEATURES: [(&str, &str, &str); 9] = [
    ("liga", "ligatures", "standard"),
    ("dlig", "ligatures", "discretional"),
    ("onum", "numForm", "oldStyle"),
    ("lnum", "numForm", "lining"),
    ("pnum", "numSpacing", "proportional"),
    ("tnum", "numSpacing", "tabular"),
    ("calt", "cntxtAlts", "1"),
    ("ss01", "stylisticSets", "1"),
    ("ss02", "stylisticSets", "2"),
];

/// Only letters, digits, spaces and a few signs: what may stand in a CSS value or a name.
pub(crate) fn plain(text: &str) -> String {
    text.chars().filter(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_' | '.' | '#' | '%')).collect()
}

/// `"onum" 1, "liga" 0` with known features only.
pub fn features(text: &str) -> String {
    text.split(',')
        .filter_map(|part| {
            let mut words = part.split_whitespace();
            let tag = words.next()?.trim_matches(['"', '\'']);
            let on = !matches!(words.next(), Some("0" | "off"));
            FEATURES.iter().any(|f| f.0 == tag).then(|| format!("\"{tag}\" {}", u8::from(on)))
        })
        .collect::<Vec<_>>()
        .join(", ")
}

impl CharX {
    pub fn is_empty(&self) -> bool {
        *self == CharX::default()
    }

    /// The style and the attributes of the run's span.
    pub fn html(&self, font: &str) -> (String, String) {
        let mut css = String::new();
        let mut attrs = String::new();
        if self.no_bold {
            css.push_str("font-weight:normal;");
        }
        if self.no_italic {
            css.push_str("font-style:normal;");
        }
        if self.scale > 0.0 && self.scale != 100.0 {
            css.push_str(&format!("--cw:{};", round2(self.scale)));
        }
        if self.rise != 0.0 {
            css.push_str(&format!("vertical-align:{}pt;", round2(self.rise)));
        }
        if let Some(mark) = emphasis_css(&self.emphasis) {
            css.push_str(&format!("text-emphasis:{mark};"));
            if self.emphasis == "under-dot" {
                css.push_str("text-emphasis-position:under right;");
            }
        }
        if let Some((w, style, color)) = cellborders::parts(&self.border) {
            css.push_str(&format!("--cb:{}pt {style} {color};", round2(w)));
        }
        if !self.asian_font.is_empty() {
            let asian = plain(&self.asian_font);
            css.push_str(&format!("--ea:'{asian}';"));
            css.push_str(&if font.is_empty() { format!("font-family:'Segoe UI','{asian}';--eo:1;") } else { format!("font-family:'{}','{asian}';", plain(font)) });
        }
        let features = features(&self.features);
        if !features.is_empty() {
            css.push_str(&format!("font-feature-settings:{};", features.replace('"', "'")));
        }
        if self.hidden {
            attrs.push_str(" data-hidden=\"1\"");
        }
        if self.overline {
            attrs.push_str(" data-over=\"1\"");
        }
        if !self.lang.is_empty() {
            attrs.push_str(&format!(" data-lang=\"{0}\" lang=\"{0}\"", html_escape(&self.lang)));
            if self.lang == "zxx" {
                attrs.push_str(" spellcheck=\"false\"");
            }
        }
        if !self.style.is_empty() {
            attrs.push_str(&format!(" data-cs=\"{}\"", html_escape(&self.style)));
        }
        if let Some(was) = &self.was {
            attrs.push_str(&format!(" data-was=\"{}\"", html_escape(&serde_json::to_string(was).unwrap_or_default())));
        }
        (css, attrs)
    }

    /// Reads what `html` writes: a style's pairs.
    pub fn read_css(&mut self, style: &[(String, String)]) {
        for (k, v) in style {
            match k.as_str() {
                "--cw" => self.scale = v.trim().parse::<f32>().ok().filter(|s| (10.0..=600.0).contains(s) && *s != 100.0).unwrap_or(0.0),
                "vertical-align" => {
                    if let Some(pt) = util::parse_length(v).filter(|_| !v.trim_end().ends_with('%')) {
                        self.rise = round2(pt);
                    }
                }
                "text-emphasis" | "-webkit-text-emphasis" | "text-emphasis-style" => self.emphasis = emphasis_of(v, &self.emphasis),
                "text-emphasis-position" if v.contains("under") && !self.emphasis.is_empty() => self.emphasis = "under-dot".into(),
                "--cb" => self.border = cellborders::parts(v).map(|(w, s, c)| cellborders::line(w, s, &c)).unwrap_or_default(),
                "--ea" => self.asian_font = v.trim().trim_matches(['"', '\'']).to_string(),
                "font-feature-settings" => self.features = features(v),
                "text-decoration-color" => self.line_color = util::normalize_color(v),
                _ => {}
            }
        }
    }

    /// The run properties of a DOCX file.
    pub fn rpr(&self) -> String {
        let mut out = String::new();
        if self.lang == "zxx" {
            out.push_str("<w:noProof/>");
        } else if !self.lang.is_empty() {
            let name = if ["ko", "ja", "zh"].iter().any(|l| self.lang.starts_with(l)) { "eastAsia" } else { "val" };
            out.push_str(&format!(r#"<w:lang w:{name}="{}"/>"#, esc(&self.lang)));
        }
        if self.hidden {
            out.push_str("<w:vanish/>");
        }
        if self.scale > 0.0 && self.scale != 100.0 {
            out.push_str(&format!(r#"<w:w w:val="{}"/>"#, self.scale.round()));
        }
        if self.rise != 0.0 {
            out.push_str(&format!(r#"<w:position w:val="{}"/>"#, (self.rise * 2.0).round()));
        }
        if !self.border.is_empty() {
            out.push_str(&border_xml("bdr", &self.border, 0));
        }
        let em = match self.emphasis.as_str() {
            "dot" | "open-dot" => "dot",
            "circle" | "open-circle" => "circle",
            "sesame" => "comma",
            "under-dot" => "underDot",
            _ => "",
        };
        if !em.is_empty() {
            out.push_str(&format!(r#"<w:em w:val="{em}"/>"#));
        }
        out
    }

    /// The properties the DOCX layout added later (after all the others).
    pub fn rpr_w14(&self) -> String {
        let mut out = String::new();
        let list = features(&self.features);
        let state = |tag: &str| list.split(", ").find_map(|p| p.strip_prefix(&format!("\"{tag}\" "))).map(|v| v == "1");
        match (state("liga"), state("dlig")) {
            (Some(false), _) => out.push_str(r#"<w14:ligatures w14:val="none"/>"#),
            (Some(true), Some(true)) => out.push_str(r#"<w14:ligatures w14:val="standardDiscretional"/>"#),
            (_, Some(true)) => out.push_str(r#"<w14:ligatures w14:val="discretional"/>"#),
            (Some(true), _) => out.push_str(r#"<w14:ligatures w14:val="standard"/>"#),
            _ => {}
        }
        for (tag, element, value) in FEATURES.iter().filter(|f| f.1.starts_with("num")) {
            if state(tag) == Some(true) && !out.contains(element) {
                out.push_str(&format!(r#"<w14:{element} w14:val="{value}"/>"#));
            }
        }
        let sets: String = FEATURES.iter().filter(|f| f.1 == "stylisticSets" && state(f.0) == Some(true)).map(|f| format!(r#"<w14:styleSet w14:id="{}"/>"#, f.2)).collect();
        if !sets.is_empty() {
            out.push_str(&format!("<w14:stylisticSets>{sets}</w14:stylisticSets>"));
        }
        match state("calt") {
            Some(true) => out.push_str("<w14:cntxtAlts/>"),
            Some(false) => out.push_str(r#"<w14:cntxtAlts w14:val="0"/>"#),
            None => {}
        }
        out
    }

    pub fn read_rpr(&mut self, rpr: Node) {
        if on_off(rpr, "noProof") == Some(true) {
            self.lang = "zxx".into();
        }
        if let Some(v) = on_off(rpr, "vanish") {
            self.hidden = v;
        }
        if let Some(v) = on_off(rpr, "dstrike") {
            self.double_strike = v;
        }
        if let Some(v) = child_val(rpr, "w").and_then(|v| v.trim_end_matches('%').parse::<f32>().ok()) {
            self.scale = if v == 100.0 { 0.0 } else { v };
        }
        if let Some(v) = child_val(rpr, "position").and_then(|v| v.parse::<f32>().ok()) {
            self.rise = v / 2.0;
        }
        if let Some(b) = child(rpr, "bdr") {
            self.border = border_of(b);
        }
        if let Some(em) = child_val(rpr, "em") {
            self.emphasis = match em {
                "dot" => "dot",
                "circle" => "circle",
                "comma" => "sesame",
                "underDot" => "under-dot",
                _ => "",
            }
            .into();
        }
        if let Some(c) = child(rpr, "u").and_then(|u| attr(u, "color")) {
            self.line_color = util::normalize_color(c);
        }
        if let Some(fonts) = child(rpr, "rFonts") {
            let latin = attr(fonts, "ascii").or_else(|| attr(fonts, "hAnsi"));
            match (latin, attr(fonts, "eastAsia")) {
                (Some(latin), Some(asian)) => self.asian_font = if latin == asian { String::new() } else { asian.to_string() },
                (None, Some(asian)) => self.asian_font = asian.to_string(),
                _ => {}
            }
        }
        let mut list: Vec<String> = Vec::new();
        for node in rpr.children().filter(|n| n.is_element()) {
            let value = attr(node, "val").unwrap_or("1");
            match node.tag_name().name() {
                "ligatures" => {
                    let v = value.to_ascii_lowercase();
                    if v == "none" {
                        list.push("\"liga\" 0".into());
                    }
                    if v.contains("standard") || v == "all" {
                        list.push("\"liga\" 1".into());
                    }
                    if v.contains("discretional") || v == "all" {
                        list.push("\"dlig\" 1".into());
                    }
                }
                name @ ("numForm" | "numSpacing") => {
                    if let Some((tag, ..)) = FEATURES.iter().find(|(_, e, v)| *e == name && *v == value) {
                        list.push(format!("\"{tag}\" 1"));
                    }
                }
                "cntxtAlts" => list.push(format!("\"calt\" {}", u8::from(value != "0" && value != "false"))),
                "stylisticSets" => {
                    for set in node.children().filter(|n| n.is_element()) {
                        if let Some(id @ ("1" | "2")) = attr(set, "id") {
                            list.push(format!("\"ss0{id}\" 1"));
                        }
                    }
                }
                _ => {}
            }
        }
        if !list.is_empty() {
            self.features = list.join(", ");
        }
    }

    /// `top` over this one: what `top` sets wins.
    pub fn overlay(&mut self, top: &CharX) {
        if top.scale > 0.0 {
            self.scale = top.scale;
        }
        if top.rise != 0.0 {
            self.rise = top.rise;
        }
        self.double_strike |= top.double_strike;
        self.hidden |= top.hidden;
        self.overline |= top.overline;
        self.no_bold |= top.no_bold;
        self.no_italic |= top.no_italic;
        for (dst, src) in [
            (&mut self.emphasis, &top.emphasis),
            (&mut self.line_color, &top.line_color),
            (&mut self.border, &top.border),
            (&mut self.asian_font, &top.asian_font),
            (&mut self.lang, &top.lang),
            (&mut self.features, &top.features),
            (&mut self.style, &top.style),
        ] {
            if !src.is_empty() {
                *dst = src.clone();
            }
        }
    }
}

fn emphasis_css(name: &str) -> Option<&'static str> {
    Some(match name {
        "dot" | "under-dot" => "filled dot",
        "circle" => "filled circle",
        "sesame" => "filled sesame",
        "open-dot" => "open dot",
        "open-circle" => "open circle",
        _ => return None,
    })
}

fn emphasis_of(css: &str, before: &str) -> String {
    let shape = ["dot", "circle", "sesame"].into_iter().find(|s| css.split_whitespace().any(|w| w == *s));
    match (shape, css.contains("open")) {
        (Some("sesame"), _) => "sesame".into(),
        (Some(s), true) => format!("open-{s}"),
        (Some("dot"), false) if before == "under-dot" => "under-dot".into(),
        (Some(s), false) => s.into(),
        _ => String::new(),
    }
}

/// A border element: `<w:top w:val="single" …/>` from "1pt solid #ff0000" ("none": no line).
pub fn border_xml(name: &str, css: &str, space: u32) -> String {
    let Some((w, style, color)) = cellborders::parts(css) else { return format!(r#"<w:{name} w:val="nil"/>"#) };
    let val = match style {
        "dashed" => "dashed",
        "dotted" => "dotted",
        "double" => "double",
        _ => "single",
    };
    // (A double line's size is one of its lines': a third of the whole.)
    let width = if style == "double" { w / 3.0 } else { w };
    format!(r#"<w:{name} w:val="{val}" w:sz="{}" w:space="{space}" w:color="{}"/>"#, ((width * 8.0).round() as u32).clamp(2, 96), util::ooxml_color(&color))
}

/// A border element as CSS ("": none).
pub fn border_of(node: Node) -> String {
    let style = match attr(node, "val").unwrap_or("nil") {
        "nil" | "none" => return String::new(),
        "dashed" | "dashSmallGap" | "dotDash" | "dotDotDash" => "dashed",
        "dotted" => "dotted",
        "double" | "triple" => "double",
        _ => "solid",
    };
    let size = attr(node, "sz").and_then(|v| v.parse::<f32>().ok()).unwrap_or(4.0) / 8.0;
    cellborders::line(if style == "double" { size * 3.0 } else { size }, style, attr(node, "color").unwrap_or(""))
}

/// A CSS border as the model keeps it ("": no line).
pub(crate) fn css_line(v: &str) -> String {
    if v.contains("none") || v.contains("hidden") || v.trim().is_empty() {
        return String::new();
    }
    cellborders::parts(&v.replace(", ", ",")).map(|(w, s, c)| cellborders::line(w, s, &c)).unwrap_or_default()
}

// ───────────────────────── paragraphs

/// What a paragraph has beyond `Paragraph`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct ParaX {
    /// Line spacing in points: exact, atLeast ("": a multiple, Paragraph::line_height); or measured by the
    /// letters: em (Paragraph::line_height times their size), gap, emLeast (linefit.rs).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub line_rule: String,
    #[serde(skip_serializing_if = "zero")]
    pub line_pt: f32,
    /// Borders side by side (top, right, bottom, left; "" none): instead of Paragraph::border.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub borders: Vec<String>,
    /// The room between the border and the text (pt; 0: the usual).
    #[serde(skip_serializing_if = "zero")]
    pub padding: f32,
    /// The level in the outline of a paragraph that is no heading (1–9; 0: text).
    #[serde(skip_serializing_if = "none_u8")]
    pub outline: u8,
    /// No line numbers beside it, not counted either.
    #[serde(skip_serializing_if = "no")]
    pub no_line_numbers: bool,
    /// Its words are not broken at the line ends.
    #[serde(skip_serializing_if = "no")]
    pub no_hyphens: bool,
    /// A single line may stand alone at the end or the start of a page.
    #[serde(skip_serializing_if = "no")]
    pub widows: bool,
    /// No space between paragraphs of one style.
    #[serde(skip_serializing_if = "no")]
    pub contextual: bool,
    /// Where Korean breaks at the line end: word (between words), letter (anywhere).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub breaks: String,
    /// How much narrower a space may get for more words on a line (percent of it, up to 75).
    #[serde(skip_serializing_if = "none_u8")]
    pub tight: u8,
    /// All of it on one line, its letters closer together where they need to be.
    #[serde(skip_serializing_if = "no")]
    pub one_line: bool,
    /// A heading that may stand at the end of a page without the text after it.
    #[serde(skip_serializing_if = "no")]
    pub loose: bool,
    /// Borders of its own, though the paragraph before or after it has the same (they make one box otherwise).
    #[serde(skip_serializing_if = "no")]
    pub apart: bool,
    /// Broken between Korean words only, but anywhere in Latin ones (with `breaks` "word").
    #[serde(skip_serializing_if = "no")]
    pub latin_anywhere: bool,
    /// A heading whose text below it is folded away when the document opens ("collapsed by default").
    #[serde(skip_serializing_if = "no")]
    pub collapsed: bool,
    /// Letters of different sizes on a line: top, center, bottom ("": on the base line).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub valign: String,
    /// A paragraph without text: the size (pt) and font of its line where they are not its style's.
    #[serde(skip_serializing_if = "zero")]
    pub mark_size: f32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub mark_font: String,
    /// The number of a list's paragraph where it has letters of its own: size (pt), bold and colour ("14 700 #000000").
    #[serde(skip_serializing_if = "String::is_empty")]
    pub number: String,
    /// Where its lines stood when its file was last laid out (import/hwp_lines.rs).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub lines: String,
    /// A tracked change of its look (pPrChange).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub was: Option<Box<ParaWas>>,
}

/// The parts of ParaX::number.
pub fn number_parts(number: &str) -> Option<(f32, bool, &str)> {
    let mut parts = number.split_whitespace();
    let size = parts.next()?.parse::<f32>().ok().filter(|s| *s > 0.0 && *s < 1000.0)?;
    let bold = parts.next()? == "700";
    Some((size, bold, parts.next().filter(|c| c.len() == 7 && c.starts_with('#') && c[1..].bytes().all(|b| b.is_ascii_hexdigit()))?))
}

const SIDES: [&str; 4] = ["top", "right", "bottom", "left"];

impl ParaX {
    pub fn is_empty(&self) -> bool {
        *self == ParaX::default()
    }

    fn flags(&self) -> String {
        [(self.no_line_numbers, "nolines"), (self.no_hyphens, "nohyphens"), (self.widows, "widows"), (self.contextual, "contextual"), (self.one_line, "oneline"), (self.loose, "loose"), (self.apart, "apart"), (self.latin_anywhere, "latin"), (self.collapsed, "collapsed")].iter().filter(|(on, _)| *on).map(|(_, n)| *n).collect::<Vec<_>>().join(" ")
    }

    pub fn has_borders(&self) -> bool {
        self.borders.iter().any(|b| cellborders::parts(b).is_some())
    }

    /// Whether the line spacing is in points: (exact?, pt).
    pub fn line(&self) -> Option<(bool, f32)> {
        (self.line_pt > 0.0 && matches!(self.line_rule.as_str(), "exact" | "atLeast")).then_some((self.line_rule == "exact", self.line_pt))
    }

    pub fn has_mark(&self) -> bool {
        self.mark_size > 0.0 || !self.mark_font.is_empty()
    }

    /// The paragraph's style and attributes.
    pub fn html(&self) -> (String, String) {
        let mut css = String::new();
        let mut attrs = String::new();
        match self.line() {
            // (--em: for the runs in it, whatever its style says.)
            Some((true, pt)) => css.push_str(&format!("--lx:exact;--em:{0}pt;line-height:{0}pt;", round2(pt))),
            Some((false, pt)) => css.push_str(&format!("--lx:atLeast;--em:initial;line-height:max({}pt, 1em * var(--line, 1.15));", round2(pt))),
            None => {
                if let Some(v) = crate::linefit::css(&self.line_rule, None, self.line_pt) {
                    css.push_str(&format!("--em:{v};"));
                }
            }
        }
        if self.has_mark() {
            attrs.push_str(&format!(" data-mk=\"{}|{}\"", round2(self.mark_size), util::xml_escape(&self.mark_font)));
        }
        if self.has_borders() {
            let pad = if self.padding > 0.0 { self.padding } else { 4.0 };
            for (side, border) in SIDES.iter().zip(&self.borders) {
                if let Some((w, style, color)) = cellborders::parts(border) {
                    css.push_str(&format!("border-{side}:{}pt {style} {color};padding-{side}:{}pt;", round2(w), round2(pad)));
                }
            }
            attrs.push_str(&format!(" data-pb=\"{}\"", round2(self.padding)));
        } else if self.padding > 0.0 {
            css.push_str(&format!("padding:{}pt;", round2(self.padding)));
            attrs.push_str(&format!(" data-pad=\"{}\"", round2(self.padding)));
        }
        match self.breaks.as_str() {
            "word" => css.push_str("word-break:keep-all;"),
            "letter" => css.push_str("word-break:break-all;"),
            _ => {}
        }
        if let Some((size, bold, color)) = number_parts(&self.number) {
            css.push_str(&format!("--nz:{}pt;--nb:{};--nc:{color};", round2(size), if bold { 700 } else { 400 }));
        }
        if matches!(self.valign.as_str(), "top" | "center" | "bottom") {
            css.push_str(&format!("--ta:{};", self.valign));
        }
        if (1..=9).contains(&self.outline) {
            attrs.push_str(&format!(" data-ol=\"{}\"", self.outline));
        }
        if self.tight > 0 {
            attrs.push_str(&format!(" data-tight=\"{}\"", self.tight.min(75)));
        }
        let flags = self.flags();
        if !flags.is_empty() {
            attrs.push_str(&format!(" data-px=\"{flags}\""));
        }
        if !self.lines.is_empty() {
            attrs.push_str(&format!(" data-ln=\"{}\"", util::xml_escape(&self.lines)));
        }
        if let Some(was) = &self.was {
            attrs.push_str(&format!(" data-pwas=\"{}\"", html_escape(&serde_json::to_string(was).unwrap_or_default())));
        }
        (css, attrs)
    }

    /// Reads what `html` writes. Returns whether the borders are side by side (Paragraph::border is then none).
    pub fn read_css(&mut self, style: &[(String, String)], attr: &dyn Fn(&str) -> Option<String>) -> bool {
        let own = attr("data-pb");
        let mut letters = None;
        let of = |name: &str| style.iter().find(|(k, _)| k == name).map(|(_, v)| v.trim());
        self.number = match (of("--nz"), of("--nb"), of("--nc")) {
            (Some(size), Some(bold), Some(color)) => format!("{} {bold} {color}", size.trim_end_matches("pt")),
            _ => String::new(),
        };
        if number_parts(&self.number).is_none() {
            self.number.clear();
        }
        if let Some((size, font)) = attr("data-mk").as_deref().and_then(|m| m.split_once('|')) {
            (self.mark_size, self.mark_font) = (size.parse().unwrap_or(0.0), font.into());
        }
        self.was = attr("data-pwas").and_then(|w| serde_json::from_str::<ParaWas>(&w).ok()).map(Box::new);
        for (k, v) in style {
            match k.as_str() {
                "--em" => letters = crate::linefit::read_css(v),
                "--lx" => self.line_rule = if v.trim() == "exact" { "exact".into() } else { "atLeast".into() },
                "line-height" => {
                    let value = v.trim().strip_prefix("max(").and_then(|r| r.split(',').next()).unwrap_or(v).trim();
                    if value.ends_with("pt") || value.ends_with("px") {
                        self.line_pt = util::parse_length(value).map(round2).unwrap_or(0.0);
                    }
                }
                "word-break" => {
                    self.breaks = match v.as_str() {
                        "keep-all" => "word",
                        "break-all" => "letter",
                        _ => "",
                    }
                    .into()
                }
                "--ta" => self.valign = v.trim().into(),
                "border-top" | "border-right" | "border-bottom" | "border-left" if own.is_some() => {
                    self.borders.resize(4, String::new());
                    let side = SIDES.iter().position(|s| k.ends_with(s)).unwrap_or(0);
                    self.borders[side] = css_line(v);
                }
                // (The browser joins four equal sides.)
                "border" if own.is_some() => self.borders = vec![css_line(v); 4],
                _ => {}
            }
        }
        if self.line().is_none() {
            // (For "em" the multiple: the caller puts it where it belongs.)
            (self.line_rule, self.line_pt) = letters.map_or((String::new(), 0.0), |(rule, v)| (rule.into(), v));
        }
        if !self.has_borders() {
            self.borders.clear();
        }
        self.padding = own.clone().or_else(|| attr("data-pad")).and_then(|p| p.parse().ok()).unwrap_or(0.0);
        self.outline = attr("data-ol").and_then(|v| v.parse().ok()).filter(|n| (1..=9).contains(n)).unwrap_or(0);
        let flags = attr("data-px").unwrap_or_default();
        let has = |n: &str| flags.split_whitespace().any(|f| f == n);
        self.no_line_numbers = has("nolines");
        self.no_hyphens = has("nohyphens");
        self.widows = has("widows");
        self.contextual = has("contextual");
        self.one_line = has("oneline");
        self.loose = has("loose");
        self.apart = has("apart");
        self.latin_anywhere = has("latin");
        self.collapsed = has("collapsed");
        self.tight = attr("data-tight").and_then(|v| v.parse::<u8>().ok()).map_or(0, |v| v.min(75));
        self.lines = attr("data-ln").unwrap_or_default();
        own.is_some()
    }

    /// The paragraph properties of a DOCX file (the line spacing is written with the others).
    pub fn ppr(&self) -> String {
        let mut out = String::new();
        if self.widows {
            out.push_str(r#"<w:widowControl w:val="0"/>"#);
        }
        if self.no_line_numbers {
            out.push_str("<w:suppressLineNumbers/>");
        }
        if self.has_borders() {
            let pad = if self.padding > 0.0 { self.padding } else { 4.0 }.round().clamp(0.0, 31.0) as u32;
            let side = |i: usize, name: &str| self.borders.get(i).filter(|b| cellborders::parts(b).is_some()).map(|b| border_xml(name, b, pad)).unwrap_or_default();
            out.push_str(&format!("<w:pBdr>{}{}{}{}</w:pBdr>", side(0, "top"), side(3, "left"), side(2, "bottom"), side(1, "right")));
        }
        if self.no_hyphens {
            out.push_str("<w:suppressAutoHyphens/>");
        }
        match self.breaks.as_str() {
            "letter" => out.push_str(r#"<w:wordWrap w:val="0"/>"#),
            "word" => out.push_str("<w:wordWrap/>"),
            _ => {}
        }
        if self.contextual {
            out.push_str("<w:contextualSpacing/>");
        }
        if matches!(self.valign.as_str(), "top" | "center" | "bottom") {
            out.push_str(&format!(r#"<w:textAlignment w:val="{}"/>"#, self.valign));
        }
        if (1..=9).contains(&self.outline) {
            out.push_str(&format!(r#"<w:outlineLvl w:val="{}"/>"#, self.outline - 1));
        }
        out
    }

    pub fn read_ppr(&mut self, ppr: Node) {
        self.widows = on_off(ppr, "widowControl") == Some(false);
        self.no_line_numbers = on_off(ppr, "suppressLineNumbers") == Some(true);
        self.no_hyphens = on_off(ppr, "suppressAutoHyphens") == Some(true);
        self.contextual = on_off(ppr, "contextualSpacing") == Some(true);
        // (Another program's "collapsed by default": w15:collapsed.)
        self.collapsed = on_off(ppr, "collapsed") == Some(true);
        self.breaks = match on_off(ppr, "wordWrap") {
            Some(false) => "letter".into(),
            Some(true) => "word".into(),
            None => String::new(),
        };
        self.valign = child_val(ppr, "textAlignment").filter(|v| matches!(*v, "top" | "center" | "bottom")).unwrap_or("").into();
        self.outline = child_val(ppr, "outlineLvl").and_then(|v| v.parse::<u8>().ok()).filter(|n| *n < 9).map_or(0, |n| n + 1);
        if let Some(spacing) = child(ppr, "spacing") {
            if let (Some(rule @ ("exact" | "atLeast")), Some(line)) = (attr(spacing, "lineRule"), attr(spacing, "line").and_then(|v| v.parse::<f32>().ok())) {
                self.line_rule = rule.into();
                self.line_pt = round2(util::twips_to_pt(line));
            }
        }
    }
}

/// A paragraph's borders in a DOCX file: one line all round (Paragraph::border) or side by side.
pub fn read_paragraph_borders(p: &mut Paragraph, bdr: Node) {
    let sides: Vec<String> = SIDES.iter().map(|n| child(bdr, n).map(border_of).unwrap_or_default()).collect();
    set_borders(p, sides, SIDES.iter().find_map(|n| child(bdr, n)).and_then(|n| attr(n, "space")).and_then(|v| v.parse::<f32>().ok()).unwrap_or(4.0));
}

/// Four sides (top, right, bottom, left) as the paragraph keeps them; `space`: the room inside (pt).
pub fn set_borders(p: &mut Paragraph, sides: Vec<String>, space: f32) {
    if sides.len() != 4 || sides.iter().all(String::is_empty) {
        return;
    }
    let usual = (space - 4.0).abs() < 0.5;
    if usual && sides.iter().all(|s| *s == sides[0]) {
        p.border = sides[0].clone();
    } else {
        p.x.borders = sides;
        p.x.padding = if usual { 0.0 } else { round2(space) };
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pairs(css: &str) -> Vec<(String, String)> {
        css.split(';').filter_map(|p| p.split_once(':')).map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn letters_survive_their_css() {
        let x = CharX { scale: 80.0, rise: 3.0, emphasis: "under-dot".into(), border: "0.5pt solid #ff0000".into(), asian_font: "Batang".into(), features: r#""onum" 1"#.into(), ..Default::default() };
        let mut back = CharX::default();
        back.read_css(&pairs(&x.html("Arial").0));
        assert_eq!(back, x);
    }

    #[test]
    fn paragraphs_survive_their_css() {
        let x = ParaX { line_rule: "exact".into(), line_pt: 18.0, borders: vec!["1pt solid #ff0000".into(), String::new(), "3pt double #000000".into(), String::new()], breaks: "letter".into(), valign: "center".into(), outline: 2, widows: true, ..Default::default() };
        let (css, attrs) = x.html();
        let mut back = ParaX::default();
        let own = back.read_css(&pairs(&css), &|name| attrs.split(&format!("{name}=\"")).nth(1).and_then(|r| r.split('"').next()).map(String::from));
        assert!(own);
        assert_eq!(back, x);
    }

    #[test]
    fn a_collapsed_heading_survives_its_attributes_and_is_read_from_docx() {
        let x = ParaX { collapsed: true, ..Default::default() };
        let (css, attrs) = x.html();
        assert!(attrs.contains(r#"data-px="collapsed""#), "{attrs}");
        let mut back = ParaX::default();
        back.read_css(&pairs(&css), &|name| attrs.split(&format!("{name}=\"")).nth(1).and_then(|r| r.split('"').next()).map(String::from));
        assert!(back.collapsed);
        let xml = r#"<w:pPr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml"><w:outlineLvl w:val="0"/><w15:collapsed/></w:pPr>"#;
        let doc = roxmltree::Document::parse(xml).unwrap();
        let mut read = ParaX::default();
        read.read_ppr(doc.root_element());
        assert!(read.collapsed);
    }
}
