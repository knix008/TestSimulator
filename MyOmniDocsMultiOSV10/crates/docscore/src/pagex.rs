//! Pages and sections beyond `PageSetup` and `Look`: the gutter and facing pages, how page numbers read
//! and where they start again, borders side by side, line numbers, columns of different widths, headers
//! and footers of a section's own, the master page; and multi-level numbers (headings and lists).

use crate::cellborders;
use crate::fmtx::{border_of, border_xml, no, none_u32, zero};
use crate::model::{Block, Document, PageSetup};
use crate::util::{self, attr, child, child_val, children, Node};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

// ───────────────────────── multi-level numbers

/// A level of a numbering: how its number looks and what stands round it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct NumLevel {
    /// decimal, lower-alpha … (ListInfo::format).
    pub format: String,
    /// The text with the numbers of this level and those above it: "%1.%2." (empty: no number).
    pub text: String,
    /// The first number (0: 1).
    #[serde(skip_serializing_if = "none_u32")]
    pub start: u32,
}

/// A list format and the text round its number: "decimal:(%1)" → ("decimal", "(%1)"); a bullet of the
/// user's own: "bullet:★". Formats without one have none.
pub fn list_parts(format: &str) -> (&str, Option<&str>) {
    match format.split_once(':') {
        Some((base, text)) if !text.is_empty() => (base, Some(text)),
        _ => (format, None),
    }
}

/// The picture a list has for its bullets ("bullet:data:image/png;base64,…").
pub fn bullet_picture(format: &str) -> Option<&str> {
    format.strip_prefix("bullet:").filter(|p| p.starts_with("data:image/"))
}

/// A bullet's picture as high as its letters (`px`), as the `list-style-image` of a list.
pub fn bullet_image(url: &str, px: f32) -> String {
    let side = util::round2(px);
    let svg = format!(r#"<svg xmlns="http://www.w3.org/2000/svg" width="{side}" height="{side}"><image width="{side}" height="{side}" href="{}"/></svg>"#, util::html_escape(url));
    format!("url('{}')", util::data_url(svg.as_bytes(), "bullet.svg"))
}

/// A number as `format` writes it, with nothing round it.
pub fn number(format: &str, n: u32) -> String {
    let cycle = |list: &str| -> String {
        let letters: Vec<char> = list.chars().collect();
        letters[((n.max(1) - 1) as usize) % letters.len()].to_string()
    };
    match format {
        "hangul-jamo" => cycle("ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ"),
        "heavenly-stem" => cycle("갑을병정무기경신임계"),
        "heavenly-stem-hanja" => cycle("甲乙丙丁戊己庚辛壬癸"),
        "korean-digital" => counted(n, "일이삼사오육칠팔구", "십백천"),
        "hanja" => counted(n, "一二三四五六七八九", "十百千"),
        "circled-hangul" => char::from_u32(0x326E + (n.clamp(1, 14) - 1)).map(String::from).unwrap_or_default(),
        "circled-alpha" => char::from_u32(0x24D0 + (n.clamp(1, 26) - 1)).map(String::from).unwrap_or_default(),
        "ordinal" => format!(
            "{n}{}",
            match (n % 10, n % 100) {
                (1, r) if r != 11 => "st",
                (2, r) if r != 12 => "nd",
                (3, r) if r != 13 => "rd",
                _ => "th",
            }
        ),
        "symbol" => "*".repeat(n.clamp(1, 10) as usize),
        "none" => String::new(),
        _ => util::list_marker(format, true, n.max(1)).trim_end_matches('.').to_string(),
    }
}

/// 12 → 십이, 二十 … (up to 9999).
fn counted(n: u32, digits: &str, units: &str) -> String {
    let d: Vec<char> = digits.chars().collect();
    let u: Vec<char> = units.chars().collect();
    let mut out = String::new();
    for place in (0..4usize).rev() {
        let v = (n / 10u32.pow(place as u32)) % 10;
        if v == 0 {
            continue;
        }
        if v > 1 || place == 0 {
            out.push(d[v as usize - 1]);
        }
        if place > 0 {
            out.push(u[place - 1]);
        }
    }
    if out.is_empty() { n.to_string() } else { out }
}

/// The DOCX layout's names of the number formats (the first with a name is the one read back).
const WORD_FORMATS: [(&str, &str); 17] = [
    ("decimal", "decimal"),
    ("lower-alpha", "lowerLetter"),
    ("upper-alpha", "upperLetter"),
    ("lower-roman", "lowerRoman"),
    ("upper-roman", "upperRoman"),
    ("decimal-leading-zero", "decimalZero"),
    ("hangul", "ganada"),
    ("hangul-jamo", "chosung"),
    ("circled", "decimalEnclosedCircle"),
    ("korean-digital", "koreanCounting"),
    ("hanja", "chineseCounting"),
    ("heavenly-stem-hanja", "ideographTraditional"),
    ("heavenly-stem", "ideographTraditional"),
    ("ordinal", "ordinal"),
    ("symbol", "chicago"),
    ("none", "none"),
    ("circled-hangul", "ganada"),
];

pub fn word_format(format: &str) -> &'static str {
    WORD_FORMATS.iter().find(|(own, _)| *own == format).map_or(if format == "circled-alpha" { "lowerLetter" } else { "decimal" }, |(_, w)| *w)
}

pub fn own_format(word: &str) -> &'static str {
    match word {
        "koreanDigital" | "koreanLegal" | "koreanDigital2" => "korean-digital",
        "chineseCountingThousand" | "ideographDigital" | "japaneseCounting" | "taiwaneseCounting" | "taiwaneseCountingThousand" => "hanja",
        "decimalEnclosedCircleChinese" => "circled",
        _ => WORD_FORMATS.iter().find(|(_, w)| *w == word).map_or("decimal", |(own, _)| *own),
    }
}

/// The numbers of a multi-level numbering, counted level by level.
#[derive(Default)]
pub struct Outline {
    counts: Vec<u32>,
}

impl Outline {
    /// The next paragraph of `level` (0-based): its number's text ("" when the level has none).
    pub fn next(&mut self, levels: &[NumLevel], level: usize) -> String {
        let Some(l) = levels.get(level) else { return String::new() };
        let first = |k: usize| levels.get(k).map_or(1, |l| l.start.max(1));
        while self.counts.len() <= level {
            // (A level that was jumped over counts as its first.)
            let k = self.counts.len();
            self.counts.push(if k == level { first(k) - 1 } else { first(k) });
        }
        self.counts.truncate(level + 1);
        self.counts[level] += 1;
        marker(&l.text, level, &self.counts, |k| levels.get(k).map_or("decimal", |l| l.format.as_str()))
    }
}

/// The document with the numbers of its headings as text, for formats that cannot number headings.
pub fn numbers_as_text(doc: &Document) -> Option<Document> {
    fn walk(blocks: &mut [Block], levels: &[NumLevel], outline: &mut Outline) {
        for block in blocks {
            match block {
                Block::Paragraph(p) => {
                    if let Some(level) = p.heading_level().filter(|_| !p.plain().trim().is_empty()) {
                        let number = outline.next(levels, usize::from(level) - 1);
                        if !number.is_empty() {
                            p.inlines.insert(0, crate::model::Inline::text(&format!("{number} ")));
                        }
                    }
                }
                Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| walk(&mut c.blocks, levels, outline)),
                _ => {}
            }
        }
    }
    if doc.look.x.outline.is_empty() {
        return None;
    }
    let mut out = doc.clone();
    let levels = std::mem::take(&mut out.look.x.outline);
    walk(&mut out.blocks, &levels, &mut Outline::default());
    Some(out)
}

/// "%1.%2)" with the numbers of `counts`.
pub fn marker<'a>(text: &str, level: usize, counts: &[u32], format: impl Fn(usize) -> &'a str) -> String {
    let mut out = String::new();
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        match (c, chars.peek().and_then(|d| d.to_digit(10))) {
            ('%', Some(d)) if d > 0 => {
                chars.next();
                let k = d as usize - 1;
                if k <= level {
                    out.push_str(&number(format(k), counts.get(k).copied().unwrap_or(1)));
                }
            }
            _ => out.push(c),
        }
    }
    out
}

/// The numbers of the document's headings, by paragraph (as `Document::paragraphs` lists them).
pub fn heading_numbers(doc: &Document) -> Vec<String> {
    let levels = &doc.look.x.outline;
    if levels.is_empty() {
        return Vec::new();
    }
    let mut outline = Outline::default();
    doc.paragraphs()
        .into_iter()
        .map(|p| match p.heading_level() {
            Some(level) if !p.plain().trim().is_empty() => outline.next(levels, usize::from(level) - 1),
            _ => String::new(),
        })
        .collect()
}

/// The levels of the headings' numbers in numbering.xml: each linked to its heading style.
pub fn outline_xml(levels: &[NumLevel], id: usize) -> String {
    let mut out = format!(r#"<w:abstractNum w:abstractNumId="{id}"><w:multiLevelType w:val="multilevel"/>"#);
    for (k, l) in levels.iter().enumerate().take(9) {
        let style = if k < 6 { format!(r#"<w:pStyle w:val="Heading{}"/>"#, k + 1) } else { String::new() };
        out.push_str(&format!(
            r#"<w:lvl w:ilvl="{k}"><w:start w:val="{}"/><w:numFmt w:val="{}"/>{style}<w:suff w:val="space"/><w:lvlText w:val="{}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="0" w:firstLine="0"/></w:pPr></w:lvl>"#,
            l.start.max(1),
            word_format(&l.format),
            util::xml_escape(&l.text)
        ));
    }
    out.push_str("</w:abstractNum>");
    out
}

// ───────────────────────── pages and sections

/// What a section's page setup has beyond `PageSetup`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct PageX {
    /// Room for the binding (mm), at the left or (gutter_top) the top; with facing pages on the inside.
    #[serde(skip_serializing_if = "zero")]
    pub gutter: f32,
    #[serde(skip_serializing_if = "no")]
    pub gutter_top: bool,
    /// Facing pages: the left margin is the inside one, mirrored on even pages (the whole document).
    #[serde(skip_serializing_if = "no")]
    pub facing: bool,
    /// How page numbers read: "" (1, 2), lower-roman, upper-roman, lower-alpha, upper-alpha, hangul, hanja …
    #[serde(skip_serializing_if = "String::is_empty")]
    pub number_format: String,
    /// The pages of this section are counted from `start_number` again.
    #[serde(skip_serializing_if = "no")]
    pub restart: bool,
    /// The section starts on an even or odd page: "", even, odd.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub starts_on: String,
    /// Where the text stands on a page it does not fill: "" (top), center, bottom.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub valign: String,
    /// Columns of different widths: [width, gap after it] each, mm (empty: all alike).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub columns: Vec<[f32; 2]>,
    /// How the text goes through the columns: "" (from one column on into the next), balanced (the
    /// columns end even, also on the last page), parallel (a column break in the last column goes on
    /// under the deepest column, in the first: columns side by side, row after row).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub column_kind: String,
    /// The line between columns (with `PageSetup::column_line`): its kind ("": solid; dotted, dashed,
    /// dash-dot, long-dash, double), width (pt; 0: the usual thin line) and colour ("": black).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub column_rule_style: String,
    #[serde(skip_serializing_if = "zero")]
    pub column_rule_width: f32,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub column_rule_color: String,
    /// The page's borders: top, right, bottom, left ("" none).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub borders: Vec<String>,
    /// How far the borders are from the paper's edge (with border_text: from the text), pt (0: 24).
    #[serde(skip_serializing_if = "zero")]
    pub border_space: f32,
    #[serde(skip_serializing_if = "no")]
    pub border_text: bool,
    /// The pages with borders: "" (all), first, notFirst.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub border_pages: String,
    /// Line numbers (None: none, or the older Look::line_numbers).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<LineNumbers>,
    /// The first page of the section has a header and footer of its own (sections after the first).
    #[serde(skip_serializing_if = "no")]
    pub title_page: bool,
    /// The section's own headers and footers (a part it does not have is the one of the section before).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub own: Option<Box<SectionParts>>,
    /// The section's own master pages (LookX::master; None: those of the section before it).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub master: Option<BTreeMap<String, String>>,
    /// The same as the editor's HTML (only between the editor and `from_editor`).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub own_html: BTreeMap<String, String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LineNumbers {
    /// Every how many lines a number is shown (0: 1), and the first number (0: 1).
    pub step: u32,
    pub start: u32,
    /// When the count starts again: page, section, "" (never).
    pub restart: String,
    /// From the text (pt; 0: the usual).
    pub distance: f32,
}

/// A section's headers and footers; None: those of the section before it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SectionParts {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub header: Option<Vec<Block>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub footer: Option<Vec<Block>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_header: Option<Vec<Block>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub first_footer: Option<Vec<Block>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub even_header: Option<Vec<Block>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub even_footer: Option<Vec<Block>>,
}

/// The parts by name, with the kind and type of a DOCX reference.
pub const PARTS: [(&str, &str, &str); 6] =
    [("header", "header", "default"), ("footer", "footer", "default"), ("firstHeader", "header", "first"), ("firstFooter", "footer", "first"), ("evenHeader", "header", "even"), ("evenFooter", "footer", "even")];

impl SectionParts {
    pub fn slot(&mut self, name: &str) -> Option<&mut Option<Vec<Block>>> {
        Some(match name {
            "header" => &mut self.header,
            "footer" => &mut self.footer,
            "firstHeader" => &mut self.first_header,
            "firstFooter" => &mut self.first_footer,
            "evenHeader" => &mut self.even_header,
            "evenFooter" => &mut self.even_footer,
            _ => return None,
        })
    }
    pub fn get(&self, name: &str) -> Option<&Vec<Block>> {
        match name {
            "header" => self.header.as_ref(),
            "footer" => self.footer.as_ref(),
            "firstHeader" => self.first_header.as_ref(),
            "firstFooter" => self.first_footer.as_ref(),
            "evenHeader" => self.even_header.as_ref(),
            "evenFooter" => self.even_footer.as_ref(),
            _ => None,
        }
    }
    pub fn is_empty(&self) -> bool {
        PARTS.iter().all(|(n, ..)| self.get(n).is_none())
    }
}

/// The document's look beyond `Look`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct LookX {
    /// The numbers of the headings, level by level (empty: none).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub outline: Vec<NumLevel>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub watermark: Option<Watermark>,
    /// A picture behind the text of every page (data URL) and how it is laid: "" (fills), tile, center, fit.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub picture: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub picture_fit: String,
    /// How strong the background picture is (%; 0: 100).
    #[serde(skip_serializing_if = "none_u32")]
    pub picture_strength: u32,
    /// The pages the colours and the picture are on: "" (all) or "first" (the first one of a section).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub background_pages: String,
    /// A second page colour: from `page_color` at the top to this one at the bottom.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub page_color2: String,
    /// The master page (바탕쪽): what stands under the text of every page ("all"), of odd and of even
    /// pages ("odd", "even") and of a section's last one ("last"), as the editor's HTML.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub master: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub notes: Option<NoteLook>,
    /// Spaces are half a letter wide, whatever the font says (the usual thing in .hwp documents).
    #[serde(skip_serializing_if = "no")]
    pub half_spaces: bool,
    /// Numbers and signs of lists stand in the text of their paragraphs, which have no room for them but
    /// their own indents (as .hwp documents have them).
    #[serde(skip_serializing_if = "no")]
    pub lists_in_text: bool,
    /// The document's theme: its colours, heading and body fonts and effects (theme.rs). None: the standard one.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theme: Option<crate::theme::DocTheme>,
}

impl LookX {
    pub fn is_empty(&self) -> bool {
        *self == LookX::default()
    }

    /// What files of other programs have no place for (the master page, how strong the picture is, the
    /// line above the notes), as JSON to go along in such a file ("": nothing).
    pub fn kept(&self) -> String {
        let only = LookX {
            picture_fit: self.picture_fit.clone(),
            picture_strength: self.picture_strength,
            page_color2: self.page_color2.clone(),
            master: self.master.clone(),
            notes: self.notes.clone(),
            background_pages: self.background_pages.clone(),
            half_spaces: self.half_spaces,
            lists_in_text: self.lists_in_text,
            ..Default::default()
        };
        if only.is_empty() { String::new() } else { serde_json::to_string(&only).unwrap_or_default() }
    }

    /// Takes back what `kept` gave.
    pub fn take_kept(&mut self, json: &str) {
        if let Ok(k) = serde_json::from_str::<LookX>(json) {
            *self = LookX { outline: std::mem::take(&mut self.outline), watermark: self.watermark.take(), picture: std::mem::take(&mut self.picture), theme: self.theme.take(), ..k };
        }
    }
}

/// The watermark's colour, size (pt, 0: the usual), turn (degrees) and strength (%).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Watermark {
    pub color: String,
    pub size: f32,
    pub angle: f32,
    pub strength: u32,
}

impl Default for Watermark {
    fn default() -> Self {
        Watermark { color: "#808080".into(), size: 0.0, angle: -40.0, strength: 30 }
    }
}

/// How footnotes and endnotes are numbered, and the line above them.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct NoteLook {
    /// A number format ("": footnotes 1, endnotes i).
    pub foot_format: String,
    pub end_format: String,
    /// What stands round the number ("%1)", "문%1)"; "": nothing).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub foot_text: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub end_text: String,
    /// The first number (0: 1).
    pub foot_start: u32,
    pub end_start: u32,
    /// Footnotes are counted again: section, page ("": never).
    pub foot_restart: String,
    /// Where footnotes stand: "" (the foot of the page their mark is on) or "end" (after the text).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub foot_place: String,
    /// The line above the notes: its length (% of the text's width, 0: a third) and border ("none": no line).
    pub rule_length: f32,
    pub rule: String,
    /// The room above and below that line and between two notes (pt; 0: the usual).
    #[serde(skip_serializing_if = "zero")]
    pub above: f32,
    #[serde(skip_serializing_if = "zero")]
    pub below: f32,
    #[serde(skip_serializing_if = "zero")]
    pub between: f32,
}

/// After reading a file whose sections each have all their headers and footers (PageX::own): the first
/// section's become the document's, the others keep only what differs from the section before them; a
/// border or line numbers alike on all pages are the document's look.
pub fn settle(doc: &mut Document) {
    let Document { blocks, page, header, footer, first_header, first_footer, even_header, even_footer, different_first, look, .. } = doc;
    let mut pages: Vec<&mut PageSetup> = blocks.iter_mut().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(page)).collect();
    let mut before = SectionParts::default();
    let mut masters = std::mem::take(&mut look.x.master);
    for (k, page) in pages.iter_mut().enumerate() {
        if let Some(own) = page.x.master.take().filter(|own| *own != masters) {
            masters.clone_from(&own);
            page.x.master = Some(own);
        }
        if k == 0 {
            page.x.master = None;
            look.x.master.clone_from(&masters);
        }
        let mut own = page.x.own.take().unwrap_or_default();
        for (name, ..) in PARTS {
            let (Some(slot), Some(past)) = (own.slot(name), before.slot(name)) else { continue };
            if slot.is_some() && (*slot == *past || (past.is_none() && slot.as_ref().is_some_and(|b| blank(b)))) {
                *slot = None;
            }
            if slot.is_some() {
                *past = slot.clone();
            }
        }
        if k == 0 {
            *header = own.header.take().unwrap_or_default();
            *footer = own.footer.take().unwrap_or_default();
            *first_header = own.first_header.take().unwrap_or_default();
            *first_footer = own.first_footer.take().unwrap_or_default();
            *even_header = own.even_header.take().unwrap_or_default();
            *even_footer = own.even_footer.take().unwrap_or_default();
            *different_first = std::mem::take(&mut page.x.title_page);
            page.x.restart = false;
        } else if !own.is_empty() {
            page.x.own = Some(own);
        }
    }
    let plain = |x: &PageX| x.borders.len() == 4 && x.borders.iter().all(|b| *b == x.borders[0]) && x.border_space == 0.0 && !x.border_text && x.border_pages.is_empty();
    if plain(&pages[0].x) && pages.iter().all(|p| plain(&p.x) && p.x.borders == pages[0].x.borders) {
        look.page_border = pages[0].x.borders[0].clone();
        pages.iter_mut().for_each(|p| p.x.borders.clear());
    }
    let usual = LineNumbers { restart: "page".into(), ..Default::default() };
    if pages.iter().all(|p| p.x.lines.as_ref() == Some(&usual)) {
        look.line_numbers = true;
        pages.iter_mut().for_each(|p| p.x.lines = None);
    }
}

/// Nothing but empty lines.
pub fn blank(blocks: &[Block]) -> bool {
    blocks.iter().all(|b| matches!(b, Block::Paragraph(p) if p.inlines.is_empty()))
}

// ───────────────────────── WordprocessingML

impl PageX {
    pub fn is_empty(&self) -> bool {
        *self == PageX::default()
    }

    pub fn has_borders(&self) -> bool {
        self.borders.iter().any(|b| cellborders::parts(b).is_some())
    }

    /// The line between the columns as CSS ("0.5pt dashed #ff0000").
    pub fn column_rule_css(&self) -> String {
        let style = match self.column_rule_style.as_str() {
            "" | "solid" => "solid",
            "dotted" => "dotted",
            "double" => "double",
            _ => "dashed",
        };
        let width = if self.column_rule_width > 0.0 { self.column_rule_width } else { 0.5 };
        // (A double line needs room for two lines and the space between them.)
        let width = if style == "double" { width.max(2.0) } else { width };
        let color = if self.column_rule_color.is_empty() { "#000000" } else { self.column_rule_color.as_str() };
        format!("{}pt {style} {color}", util::round2(width))
    }
}

/// Takes the columns of `from` (their number, gap, line, widths, kind and the line's look) into `to`.
pub fn copy_columns(to: &mut PageSetup, from: &PageSetup) {
    (to.columns, to.column_gap, to.column_line) = (from.columns, from.column_gap, from.column_line);
    to.x.columns.clone_from(&from.x.columns);
    to.x.column_kind.clone_from(&from.x.column_kind);
    to.x.column_rule_style.clone_from(&from.x.column_rule_style);
    to.x.column_rule_width = from.x.column_rule_width;
    to.x.column_rule_color.clone_from(&from.x.column_rule_color);
}

/// The kinds of the line between columns: ours, the HWP binary format's number and the package format's name.
pub const COLUMN_RULES: [(&str, u8, &str); 6] = [("", 1, "SOLID"), ("dotted", 2, "DOT"), ("dashed", 3, "DASH"), ("dash-dot", 4, "DASH_DOT"), ("long-dash", 6, "LONG_DASH"), ("double", 8, "DOUBLE_SLIM")];
/// The widths of lines in the HWP formats (mm); the second is the usual thin line.
pub const HWP_LINE_WIDTHS: [f32; 16] = [0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0];

/// The HWP number of a line width in pt (0: the usual).
pub fn hwp_width_index(pt: f32) -> u8 {
    if pt <= 0.0 {
        return 1;
    }
    let mm = util::pt_to_mm(pt);
    HWP_LINE_WIDTHS.iter().enumerate().min_by(|a, b| (a.1 - mm).abs().total_cmp(&(b.1 - mm).abs())).map_or(1, |(i, _)| i as u8)
}

/// A line width in pt of an HWP number (0: the usual).
pub fn hwp_width_pt(index: usize) -> f32 {
    if index == 1 {
        return 0.0;
    }
    HWP_LINE_WIDTHS.get(index).map_or(0.0, |mm| util::round2(util::mm_to_pt(*mm)))
}

/// The column kind's number in the HWP binary format (bits 0–1 of the column definition).
pub fn hwp_column_kind(kind: &str) -> u16 {
    match kind {
        "balanced" => 1,
        "parallel" => 2,
        _ => 0,
    }
}
pub fn column_kind_of_hwp(n: u16) -> &'static str {
    match n & 3 {
        1 => "balanced",
        2 => "parallel",
        _ => "",
    }
}
/// The package format's word for a column kind, and back.
pub fn hwpx_column_kind(kind: &str) -> &'static str {
    match kind {
        "balanced" => "BALANCED_NEWSPAPER",
        "parallel" => "PARALLEL",
        _ => "NEWSPAPER",
    }
}
pub fn column_kind_of_hwpx(word: &str) -> &'static str {
    match word {
        "BALANCED_NEWSPAPER" | "BalancedNewspaper" => "balanced",
        "PARALLEL" | "Parallel" => "parallel",
        _ => "",
    }
}

/// `<w:pgBorders>`, `<w:lnNumType>` and `<w:pgNumType>` of a section (in this order). `border`: the look's
/// older border round every page.
pub fn borders_lines_numbers(page: &PageSetup, border: &str, line_numbers: bool, first: bool) -> String {
    let x = &page.x;
    let mut out = String::new();
    let sides: Vec<String> = if x.has_borders() { x.borders.clone() } else if border.is_empty() { Vec::new() } else { vec![border.to_string(); 4] };
    if !sides.is_empty() {
        let space = if x.border_space > 0.0 { x.border_space } else { 24.0 }.round().clamp(0.0, 31.0) as u32;
        let from = if x.border_text { "text" } else { "page" };
        let on = match x.border_pages.as_str() {
            "first" => r#" w:display="firstPage""#,
            "notFirst" => r#" w:display="notFirstPage""#,
            _ => "",
        };
        let side = |i: usize, name: &str| sides.get(i).filter(|b| cellborders::parts(b).is_some()).map(|b| border_xml(name, b, space)).unwrap_or_default();
        out.push_str(&format!(r#"<w:pgBorders w:offsetFrom="{from}"{on}>{}{}{}{}</w:pgBorders>"#, side(0, "top"), side(3, "left"), side(2, "bottom"), side(1, "right")));
    }
    let lines = x.lines.clone().or_else(|| line_numbers.then(|| LineNumbers { restart: "page".into(), ..Default::default() }));
    if let Some(l) = lines {
        let restart = match l.restart.as_str() {
            "page" => "newPage",
            "section" => "newSection",
            _ => "continuous",
        };
        // (Word counts from the number after w:start.)
        let start = if l.start > 1 { format!(r#" w:start="{}""#, l.start - 1) } else { String::new() };
        let distance = if l.distance > 0.0 { format!(r#" w:distance="{}""#, util::pt_to_twips(l.distance)) } else { String::new() };
        out.push_str(&format!(r#"<w:lnNumType w:countBy="{}"{start}{distance} w:restart="{restart}"/>"#, l.step.max(1)));
    }
    let start = (if first { page.start_number > 1 || x.restart } else { x.restart }).then(|| format!(r#" w:start="{}""#, page.start_number.max(1))).unwrap_or_default();
    let format = if x.number_format.is_empty() { String::new() } else { format!(r#" w:fmt="{}""#, word_format(&x.number_format)) };
    if !start.is_empty() || !format.is_empty() {
        out.push_str(&format!("<w:pgNumType{format}{start}/>"));
    }
    out
}

/// `<w:cols>`: equal or each with its own width.
pub fn cols_xml(page: &PageSetup) -> String {
    let twips = util::mm_to_twips;
    let sep = if page.column_line { r#" w:sep="1""# } else { "" };
    let n = usize::from(page.columns.max(1));
    if n > 1 && page.x.columns.len() == n {
        let each: String = page.x.columns.iter().enumerate().map(|(i, [w, gap])| format!(r#"<w:col w:w="{}"{}/>"#, twips(*w), if i + 1 < n { format!(r#" w:space="{}""#, twips(*gap)) } else { String::new() })).collect();
        return format!(r#"<w:cols w:num="{n}"{sep} w:equalWidth="0">{each}</w:cols>"#);
    }
    format!(r#"<w:cols{sep} w:num="{n}" w:space="{}"/>"#, twips(page.column_gap))
}

/// Reads what the DOCX layout keeps of a section beyond the usual.
pub fn read_section(page: &mut PageSetup, sect: Node) {
    let mm = |v: f32| util::round2(util::pt_to_mm(util::twips_to_pt(v)));
    let num = |n: Option<Node>, name: &str| n.and_then(|n| attr(n, name)).and_then(|v| v.parse::<f32>().ok());
    let x = &mut page.x;
    x.gutter = num(child(sect, "pgMar"), "gutter").map(mm).unwrap_or(0.0);
    if let Some(cols) = child(sect, "cols") {
        let list: Vec<[f32; 2]> = children(cols, "col").map(|c| [num(Some(c), "w").map(mm).unwrap_or(0.0), num(Some(c), "space").map(mm).unwrap_or(0.0)]).collect();
        let alike = list.windows(2).all(|w| (w[0][0] - w[1][0]).abs() < 0.3);
        if attr(cols, "equalWidth").is_some_and(|v| v == "0" || v == "false") && list.len() > 1 {
            page.columns = list.len().min(6) as u8;
            if alike {
                page.column_gap = list[0][1];
            } else {
                x.columns = list.into_iter().take(6).collect();
            }
        }
    }
    if let Some(n) = child(sect, "pgNumType") {
        x.restart = attr(n, "start").is_some();
        x.number_format = attr(n, "fmt").map(own_format).filter(|f| *f != "decimal").unwrap_or("").into();
    }
    x.starts_on = match child_val(sect, "type") {
        Some("evenPage") => "even",
        Some("oddPage") => "odd",
        _ => "",
    }
    .into();
    x.valign = match child_val(sect, "vAlign") {
        Some("center") => "center",
        Some("bottom") => "bottom",
        _ => "",
    }
    .into();
    if let Some(b) = child(sect, "pgBorders") {
        x.borders = ["top", "right", "bottom", "left"].iter().map(|n| child(b, n).map(border_of).unwrap_or_default()).collect();
        if !x.has_borders() {
            x.borders.clear();
        } else {
            x.border_text = attr(b, "offsetFrom") != Some("page");
            let space = ["top", "left", "bottom", "right"].iter().find_map(|n| num(child(b, n), "space")).unwrap_or(24.0);
            x.border_space = if space == 24.0 { 0.0 } else { space };
            x.border_pages = match attr(b, "display") {
                Some("firstPage") => "first",
                Some("notFirstPage") => "notFirst",
                _ => "",
            }
            .into();
        }
    }
    if let Some(l) = child(sect, "lnNumType") {
        let n = |name: &str| attr(l, name).and_then(|v| v.parse::<u32>().ok());
        x.lines = Some(LineNumbers {
            step: n("countBy").filter(|s| *s > 1).unwrap_or(0),
            start: n("start").filter(|s| *s > 0).map_or(0, |s| s + 1),
            restart: match attr(l, "restart").unwrap_or("newPage") {
                "newPage" => "page",
                "newSection" => "section",
                _ => "",
            }
            .into(),
            distance: n("distance").map_or(0.0, |d| util::round2(util::twips_to_pt(d as f32))),
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_of_many_kinds() {
        assert_eq!(number("hangul", 3), "다");
        assert_eq!(number("hangul-jamo", 2), "ㄴ");
        assert_eq!(number("korean-digital", 12), "십이");
        assert_eq!(number("korean-digital", 20), "이십");
        assert_eq!(number("hanja", 30), "三十");
        assert_eq!(number("ordinal", 22), "22nd");
        assert_eq!(number("upper-roman", 9), "IX");
        assert_eq!(number("circled-hangul", 1), "㉮");
        for (own, word) in WORD_FORMATS.iter().filter(|(o, _)| !matches!(*o, "heavenly-stem" | "circled-hangul")) {
            assert_eq!(own_format(word), *own);
        }
    }

    #[test]
    fn an_outline_counts_by_level() {
        let levels: Vec<NumLevel> = [("upper-roman", "제%1장"), ("decimal", "%1.%2"), ("hangul", "%3)")].iter().map(|(f, t)| NumLevel { format: f.to_string(), text: t.to_string(), start: 0 }).collect();
        let mut o = Outline::default();
        let got: Vec<String> = [0, 1, 1, 2, 2, 0, 1].iter().map(|l| o.next(&levels, *l)).collect();
        assert_eq!(got, ["제I장", "I.1", "I.2", "가)", "나)", "제II장", "II.1"]);
    }
}
