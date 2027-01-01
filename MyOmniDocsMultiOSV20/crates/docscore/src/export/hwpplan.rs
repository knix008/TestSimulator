//! What the HWPX and HWP writers share: the shapes a document needs (fonts, character and
//! paragraph shapes, border fills, styles, numbering, pictures), collected while its body is
//! written, and the unit conversions.
//!
//! Character shapes are the paragraph style's look with the run's marks over it, so a file read
//! back gives the same model (see import/hwpdoc.rs, which takes the style's look off again).

use crate::model::*;
use crate::util;

/// Points → HWPUNIT (1/7200 inch).
pub fn unit(pt: f32) -> i64 {
    (pt * 100.0).round() as i64
}

/// Points → paragraph margin units (twice HWPUNIT).
pub fn para_unit(pt: f32) -> i32 {
    (pt * 200.0).round() as i32
}

/// Millimetres → HWPUNIT.
pub fn mm_unit(mm: f32) -> i64 {
    (mm / 25.4 * 7200.0).round() as i64
}

#[derive(Debug, Clone, PartialEq)]
pub struct CharPr {
    pub font: usize,
    /// HWPUNIT (1000 = 10 pt).
    pub height: i32,
    pub bold: bool,
    pub italic: bool,
    /// single, double, dotted, dashed, wavy ("" none).
    pub underline: String,
    /// The line over the letters instead.
    pub overline: bool,
    pub strike: bool,
    pub sup: bool,
    pub sub: bool,
    pub color: (u8, u8, u8),
    pub shade: Option<(u8, u8, u8)>,
    /// Letter spacing, % of the size.
    pub spacing: i8,
    /// Hollow letters.
    pub outline: bool,
    /// Raised (양각) or cut-in (음각) letters.
    pub emboss: bool,
    pub engrave: bool,
    /// A shadow: colour and offsets (% of the size).
    pub shadow: Option<((u8, u8, u8), i8, i8)>,
    /// The font of Latin letters (`font`: of Hangul and the rest).
    pub latin: usize,
    /// The width of the letters (%), and how far they stand below the line (% of the size).
    pub scale: u8,
    pub offset: i8,
    /// The mark over each letter (hwpfields.rs).
    pub mark: u8,
    pub double_strike: bool,
    /// The colour of the underline when it is not the letters'.
    pub line: Option<(u8, u8, u8)>,
    /// Border fill (1-based; 2 = none).
    pub fill: usize,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Head {
    None,
    /// Numbering definition (1-based) and level (0-based).
    Number(usize, u8),
    /// Bullet definition (1-based) and level.
    Bullet(usize, u8),
    /// A heading's number (Plan::outline): its level.
    Outline(u8),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParaPr {
    /// justify, left, right, center.
    pub align: &'static str,
    /// Paragraph units (200 per point).
    pub left: i32,
    pub right: i32,
    pub indent: i32,
    pub prev: i32,
    pub next: i32,
    /// Line spacing, %; with `fixed` the height of a line (paragraph units).
    pub line: i32,
    pub fixed: bool,
    pub keep_with_next: bool,
    pub keep_lines: bool,
    pub head: Head,
    /// Border fill (1-based; 2 = none), and the room inside its lines (HWPUNIT).
    pub fill: usize,
    pub pad: i32,
    pub at_least: bool,
    /// Only the space between the lines (`line`: paragraph units).
    pub between: bool,
    /// No single lines at the end or the start of a page.
    pub widows: bool,
    /// Breaks at the line end: None between any two Korean letters, Some(false) between words only,
    /// Some(true) between any letters, Latin ones too.
    pub letters: Option<bool>,
    /// Latin words anywhere though Korean ones stay whole.
    pub latin_anywhere: bool,
    /// 0 base line, 1 top, 2 middle, 3 bottom.
    pub valign: u8,
    pub no_line_numbers: bool,
    /// One box with the paragraphs beside it.
    pub joined: bool,
    pub tight: u8,
    pub one_line: bool,
    /// The tab definition (0: none of its own).
    pub tab: usize,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct FillPr {
    /// Lines from corner to corner: from the top left, from the bottom left ("" none).
    pub diagonals: [String; 2],
    /// The cell's own sides (top, right, bottom, left; cellborders.rs), over `borders`.
    pub sides: Vec<String>,
    pub borders: bool,
    pub color: Option<(u8, u8, u8)>,
    /// A hatch over the colour: its kind (0 horizontal, 1 vertical, 2 down, 3 up, 4 cross, 5 diagonal cross) and colour.
    pub hatch: Option<(u8, (u8, u8, u8))>,
    /// Lines through the middle (across, down); the corner lines go round it.
    pub middles: [String; 2],
    pub bent: bool,
    /// Finer line kinds (objx.rs CellX::kinds).
    pub kinds: Vec<String>,
    pub gradient: Option<crate::tablefx::Gradient>,
    /// A picture (its BinData id) and how it lies there.
    pub picture: Option<(usize, crate::tablefx::CellPicture)>,
}

/// The hatch kinds by the names of objx.rs, in the order of the format's numbers.
pub const HATCHES: [&str; 6] = ["horizontal", "vertical", "down", "up", "cross", "diagonal"];
/// Their names in .hwpx ("SLASH" is the one that goes down to the right there).
pub const HATCH_STYLES: [&str; 6] = ["HORIZONTAL", "VERTICAL", "SLASH", "BACK_SLASH", "CROSS", "CROSS_DIAGONAL"];

#[derive(Debug, Clone)]
pub struct StylePr {
    /// The model style id (p, h1…, u-… the document's own).
    pub id: String,
    pub name: String,
    pub eng: String,
    pub para: usize,
    pub chars: usize,
    /// The style of the paragraph after it.
    pub next: usize,
}

#[derive(Debug, Clone)]
pub struct Picture {
    /// 1-based.
    pub id: usize,
    pub ext: String,
    pub mime: String,
    pub bytes: Vec<u8>,
    /// The file it is read from, when it is not in the document.
    pub link: String,
}

/// A numbering: the format and the first number of each level that is used.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct ListDef {
    pub levels: [Option<(String, u32)>; 7],
    /// The letters of their numbers: a character shape of its own for each level.
    pub chars: [Option<usize>; 7],
}

impl ListDef {
    /// A level as the formats have it: the number's format, its text ("^1.") and the first number.
    pub fn level(&self, k: usize) -> (&str, String, u32) {
        let (format, start) = self.levels[k].as_ref().map_or(("decimal", 1), |(f, s)| (f.as_str(), *s));
        let (base, text) = crate::pagex::list_parts(format);
        (base, text.map_or_else(|| format!("^{}.", k + 1), crate::hwpfields::level_text), start.max(1))
    }
}

/// The signs of the items of a check list, open and done.
pub const CHECKS: [&str; 2] = ["☐", "☑"];

/// The styles written, in order: (model id, name, English name).
pub const STYLES: [(&str, &str, &str); 14] = [
    ("p", "바탕글", "Normal"),
    ("h1", "개요 1", "Outline 1"),
    ("h2", "개요 2", "Outline 2"),
    ("h3", "개요 3", "Outline 3"),
    ("h4", "개요 4", "Outline 4"),
    ("h5", "개요 5", "Outline 5"),
    ("h6", "개요 6", "Outline 6"),
    ("title", "제목", "Title"),
    ("subtitle", "부제목", "Subtitle"),
    ("quote", "인용", "Quote"),
    ("intense", "강한 인용", "Intense Quote"),
    ("code", "코드", "Code"),
    ("caption", "캡션", "Caption"),
    ("nospacing", "간격 없음", "No Spacing"),
];

pub const DEFAULT_FONT: &str = "맑은 고딕";
const CODE_FONT: &str = "D2Coding";

/// The look of a style: the built-in one (as the other writers have it) with the document's
/// changes over it.
fn style_look(doc: &Document, id: &str) -> StyleSpec {
    let body = if doc.look.font_size > 0.0 { doc.look.font_size } else { 11.0 };
    let s = |size: f32, color: &str, italic: bool, align: &str, before: f32, after: f32, line: f32| StyleSpec {
        id: id.to_string(),
        size,
        color: color.to_string(),
        bold: id.strip_prefix('h').is_some_and(|l| l.parse::<u8>().is_ok()).then_some(true),
        italic: Some(italic),
        align: align.to_string(),
        space_before: Some(before),
        space_after: Some(after),
        line_height: Some(line),
        ..Default::default()
    };
    let mut look = match id {
        "h1" => s(20.0, "#1f3864", false, "", 18.0, 4.0, 1.15),
        "h2" => s(16.0, "#2f5496", false, "", 18.0, 4.0, 1.15),
        "h3" => s(14.0, "#1f3864", false, "", 8.0, 4.0, 1.15),
        "h4" => s(12.0, "#2f5496", true, "", 8.0, 4.0, 1.15),
        "h5" => s(body, "#2f5496", false, "", 8.0, 4.0, 1.15),
        "h6" => s(body, "#595959", false, "", 8.0, 4.0, 1.15),
        "title" => s(28.0, "", false, "", 0.0, 4.0, 1.0),
        "subtitle" => s(14.0, "#595959", false, "", 0.0, 8.0, 1.15),
        "quote" => s(body, "#404040", true, "center", 10.0, 8.0, 1.15),
        "intense" => s(body, "#2f5496", true, "center", 18.0, 18.0, 1.15),
        "code" => StyleSpec { font: CODE_FONT.into(), ..s(10.0, "", false, "", 0.0, 0.0, 1.0) },
        "caption" => s(9.0, "#44546a", true, "", 0.0, 10.0, 1.0),
        "nospacing" => s(body, "", false, "", 0.0, 0.0, 1.0),
        _ => s(body, "", false, "", 0.0, 8.0, 1.15),
    };
    if look.font.is_empty() {
        look.font = if doc.look.font.is_empty() { DEFAULT_FONT.to_string() } else { doc.look.font.clone() };
    }
    if let Some(spec) = doc.styles.iter().find(|s| s.id == id) {
        if !spec.font.is_empty() {
            look.font = spec.font.clone();
        }
        if spec.size > 0.0 {
            look.size = spec.size;
        }
        if !spec.color.is_empty() {
            look.color = spec.color.clone();
        }
        look.bold = spec.bold.or(look.bold);
        look.italic = spec.italic.or(look.italic);
        look.underline = spec.underline.or(look.underline);
        if !spec.align.is_empty() {
            look.align = spec.align.clone();
        }
        look.space_before = spec.space_before.or(look.space_before);
        look.space_after = spec.space_after.or(look.space_after);
        if spec.line_height.is_some() {
            (look.line_height, look.line_rule) = (spec.line_height, spec.line_rule.clone());
        }
    }
    look
}

/// The look of a style of the document's own, with all of the styles it builds on.
fn own_look(doc: &Document, spec: &StyleSpec) -> StyleSpec {
    let mut root = spec.base.as_str();
    for _ in 0..8 {
        match doc.styles.iter().find(|s| s.id == root && s.is_own()) {
            Some(s) => root = &s.base,
            None => break,
        }
    }
    let under = style_look(doc, if root.is_empty() || root.starts_with("u-") { "p" } else { root });
    let s = spec.with_base(&doc.styles);
    let or = |a: String, b: &str| if a.is_empty() { b.to_string() } else { a };
    StyleSpec {
        font: or(s.font.clone(), &under.font),
        size: if s.size > 0.0 { s.size } else { under.size },
        color: or(s.color.clone(), &under.color),
        bold: s.bold.or(under.bold),
        italic: s.italic.or(under.italic),
        underline: s.underline.or(under.underline),
        align: or(s.align.clone(), &under.align),
        space_before: s.space_before.or(under.space_before),
        space_after: s.space_after.or(under.space_after),
        line_height: s.line_height.or(under.line_height),
        line_rule: if s.line_height.is_some() { s.line_rule.clone() } else { under.line_rule.clone() },
        ..s
    }
}

/// How far each level of a list stands in (editor.css), and the room for its numbers (pt).
const LIST_STEP: f32 = 24.0;
const LIST_HANG: f32 = 15.0;

/// Whether a style indents both sides (quotes).
fn style_indent(id: &str) -> f32 {
    if id == "quote" || id == "intense" {
        43.2
    } else {
        0.0
    }
}

fn rgb(color: &str) -> Option<(u8, u8, u8)> {
    util::rgb(&util::normalize_color(color))
}

fn align_name(align: &str) -> &'static str {
    match align {
        "center" => "center",
        "right" => "right",
        "justify" => "justify",
        "distribute" => "distribute",
        "divide" => "divide",
        _ => "left",
    }
}

pub struct Plan {
    pub fonts: Vec<String>,
    pub chars: Vec<CharPr>,
    pub paras: Vec<ParaPr>,
    /// Border fills; id = index + 1. 1: none (pages), 2: none (characters, paragraphs),
    /// 3: grid lines (tables).
    pub fills: Vec<FillPr>,
    pub styles: Vec<StylePr>,
    /// Tab definitions; the first has none.
    pub tabs: Vec<Vec<TabStop>>,
    /// Numberings (their ids go on after the headings') and the formats of bullets.
    pub numberings: Vec<ListDef>,
    pub bullets: Vec<String>,
    /// The pictures of the bullets that have one (a BinData id; 0: none).
    pub bullet_pictures: Vec<usize>,
    counts: crate::hwplook::Counts,
    /// The numbers of the headings (empty: none).
    pub outline: Vec<crate::pagex::NumLevel>,
    pub pictures: Vec<Picture>,
    /// The width of the text column (HWPUNIT).
    pub text_width: i64,
    style_fonts: Vec<String>,
    /// Spaces as wide as the fonts have them (LookX::half_spaces: not).
    pub font_space: bool,
    /// Numbers of lists stand before the text of their paragraphs (LookX::lists_in_text: in it).
    hang_lists: bool,
    /// The exact line height of manuscript paper.
    exact_line: Option<f32>,
}

impl Plan {
    pub fn new(doc: &Document) -> Self {
        let page = &doc.page;
        let text_width = (mm_unit(page.width) - mm_unit(page.margin_left) - mm_unit(page.margin_right)).max(7200);
        let mut plan = Plan {
            fonts: Vec::new(),
            chars: Vec::new(),
            paras: Vec::new(),
            fills: vec![FillPr::default(), FillPr::default(), FillPr { borders: true, ..Default::default() }],
            styles: Vec::new(),
            tabs: vec![Vec::new()],
            counts: Default::default(),
            numberings: Vec::new(),
            bullets: Vec::new(),
            bullet_pictures: Vec::new(),
            outline: doc.look.x.outline.iter().take(7).cloned().collect(),
            pictures: Vec::new(),
            text_width,
            font_space: !doc.look.x.half_spaces,
            hang_lists: !doc.look.x.lists_in_text,
            style_fonts: Vec::new(),
            exact_line: crate::pagestyle::exact_line(&doc.page),
        };
        let own = doc.styles.iter().filter(|s| s.is_own() && s.kind != "char").take(200);
        let all: Vec<(&str, &str, &str, StyleSpec)> = STYLES.iter().map(|(id, name, eng)| (*id, *name, *eng, style_look(doc, id))).chain(own.map(|s| (s.id.as_str(), s.name.as_str(), "", own_look(doc, s)))).collect();
        for (id, name, eng, look) in all {
            let font = plan.font(&look.font);
            let size = if look.size > 0.0 { look.size } else { 11.0 };
            let chars = plan.char_index(CharPr {
                font,
                height: unit(size) as i32,
                bold: look.bold.unwrap_or(false),
                italic: look.italic.unwrap_or(false),
                underline: if look.underline.unwrap_or(false) { "single".into() } else { String::new() },
                overline: false,
                strike: false,
                sup: false,
                sub: false,
                color: rgb(&look.color).unwrap_or((0, 0, 0)),
                shade: None,
                spacing: 0,
                outline: false,
                shadow: None,
                emboss: false,
                engrave: false,
                latin: font,
                scale: 100,
                offset: 0,
                mark: 0,
                double_strike: false,
                line: None,
                fill: 2,
            });
            let indent = para_unit(style_indent(id));
            let shade = if id == "code" { Some((0xF4, 0xF4, 0xF4)) } else { rgb(&look.shading) };
            let sides = if crate::cellborders::parts(&look.border).is_some() { vec![look.border.clone(); 4] } else { Vec::new() };
            let fill = if shade.is_some() || !sides.is_empty() { plan.fill_sides(false, shade, &sides) } else { 2 };
            let first = para_unit(look.indent_first.unwrap_or(0.0));
            let para = plan.para_index(ParaPr {
                align: align_name(&look.align),
                left: indent + para_unit(look.indent_left.unwrap_or(0.0)) + first.min(0),
                right: indent,
                indent: first,
                prev: para_unit(look.space_before.unwrap_or(0.0)),
                next: para_unit(look.space_after.unwrap_or(0.0)),
                line: if look.line_rule == "em" { letters_percent(look.line_height.unwrap_or(1.6)) } else { line_percent(look.line_height.unwrap_or(1.15), &look.font) },
                // (The headings of these formats say it themselves.)
                keep_with_next: id.starts_with('h') && id.len() == 2,
                fixed: false,
                keep_lines: false,
                head: id.strip_prefix('h').and_then(|n| n.parse::<u8>().ok()).map_or(Head::None, |n| Head::Outline(n - 1)),
                fill,
                pad: if sides.is_empty() { 0 } else { unit(4.0) as i32 },
                tab: 0,
                at_least: false,
                between: false,
                widows: true,
                letters: None,
                latin_anywhere: false,
                valign: 0,
                no_line_numbers: false,
                joined: false,
                tight: 0,
                one_line: false,
            });
            plan.styles.push(StylePr { id: id.into(), name: name.into(), eng: eng.into(), para, chars, next: plan.styles.len() });
            plan.style_fonts.push(look.font.clone());
        }
        // (After a heading or a title comes the body text, unless the style says what.)
        for k in 0..plan.styles.len() {
            let id = plan.styles[k].id.clone();
            let next = doc.styles.iter().find(|s| s.id == id).map_or("", |s| s.next.as_str());
            if !next.is_empty() {
                plan.styles[k].next = plan.style(next);
            } else if id.len() == 2 && id.starts_with('h') || id == "title" || id == "subtitle" {
                plan.styles[k].next = 0;
            }
        }
        plan
    }

    /// The text column of the section written next.
    pub fn set_width(&mut self, page: &PageSetup) {
        self.text_width = (mm_unit(page.width) - mm_unit(page.margin_left) - mm_unit(page.margin_right)).max(7200);
    }

    /// The style index of a model style id (unknown styles are the body text's).
    pub fn style(&self, id: &str) -> usize {
        self.styles.iter().position(|s| s.id == id).unwrap_or(0)
    }

    pub fn font(&mut self, name: &str) -> usize {
        let name = name.trim().trim_matches(|c| c == '\'' || c == '"');
        let name = if name.is_empty() { DEFAULT_FONT } else { name };
        if let Some(i) = self.fonts.iter().position(|f| f == name) {
            return i;
        }
        self.fonts.push(name.to_string());
        self.fonts.len() - 1
    }

    fn char_index(&mut self, pr: CharPr) -> usize {
        if let Some(i) = self.chars.iter().position(|c| *c == pr) {
            return i;
        }
        self.chars.push(pr);
        self.chars.len() - 1
    }

    fn para_index(&mut self, pr: ParaPr) -> usize {
        if let Some(i) = self.paras.iter().position(|c| *c == pr) {
            return i;
        }
        self.paras.push(pr);
        self.paras.len() - 1
    }

    /// A border fill id (1-based).
    pub fn fill(&mut self, borders: bool, color: Option<(u8, u8, u8)>) -> usize {
        self.fill_sides(borders, color, &[])
    }

    /// The same with borders of the cell's own.
    pub fn fill_sides(&mut self, borders: bool, color: Option<(u8, u8, u8)>, sides: &[String]) -> usize {
        self.fill_all(FillPr { borders, color, sides: sides.to_vec(), ..Default::default() })
    }

    pub fn fill_all(&mut self, mut pr: FillPr) -> usize {
        if pr.sides.iter().all(String::is_empty) {
            pr.sides.clear();
        }
        if let Some(i) = self.fills.iter().skip(2).position(|f| *f == pr) {
            return i + 3;
        }
        self.fills.push(pr);
        self.fills.len()
    }

    /// The fill of the pages: their colours, picture and lines (1: none).
    pub fn page_fill(&mut self, doc: &Document, sides: Vec<String>) -> usize {
        let look = &doc.look;
        let color = rgb(&look.page_color);
        let picture = self.picture(&Image { src: look.x.picture.clone(), ..Default::default() }).map(|(id, ..)| {
            let faded = if look.x.picture_strength > 0 { 100.0 - look.x.picture_strength.min(100) as f32 } else { 0.0 };
            let mode = match look.x.picture_fit.as_str() {
                "fit" => "zoom",
                m @ ("tile" | "center") => m,
                _ => "",
            };
            (id, crate::tablefx::CellPicture { mode: mode.into(), brightness: faded, contrast: -(faded * 5.0 / 7.0).round(), ..Default::default() })
        });
        let gradient = (!look.x.page_color2.is_empty()).then(|| crate::tablefx::Gradient { cx: 50.0, colors: vec![if look.page_color.is_empty() { "#ffffff".into() } else { look.page_color.clone() }, look.x.page_color2.clone()], ..Default::default() });
        if color.is_none() && picture.is_none() && gradient.is_none() && sides.is_empty() {
            return 1;
        }
        self.fill_all(FillPr { color, sides, gradient, picture, ..Default::default() })
    }

    /// The character shape of text with these marks in a paragraph of this style.
    pub fn chars(&mut self, marks: &Marks, style: &str) -> usize {
        let base = self.chars[self.styles[self.style(style)].chars].clone();
        let mut pr = base;
        pr.bold = marks.bold || (pr.bold && !marks.x.no_bold);
        pr.italic = marks.italic || (pr.italic && !marks.x.no_italic);
        if !marks.underline.is_empty() {
            pr.underline = marks.underline.clone();
        }
        pr.overline = marks.x.overline && pr.underline.is_empty();
        pr.strike |= marks.strike;
        pr.sup |= marks.sup;
        pr.sub |= marks.sub && !marks.sup;
        if let Some(c) = rgb(&marks.color) {
            pr.color = c;
        }
        if let Some(c) = rgb(&marks.highlight) {
            pr.shade = Some(c);
        }
        if !marks.link.is_empty() {
            if marks.color.is_empty() {
                pr.color = (0x05, 0x63, 0xC1);
            }
            if marks.underline.is_empty() && marks.color.is_empty() {
                pr.underline = "single".into();
            }
        }
        if marks.code {
            pr.font = self.font(CODE_FONT);
            pr.latin = pr.font;
        }
        if !marks.font.is_empty() {
            pr.font = self.font(&marks.font);
            pr.latin = pr.font;
        }
        let x = &marks.x;
        if !x.asian_font.is_empty() {
            pr.font = self.font(&x.asian_font);
        }
        if marks.size > 0.0 {
            pr.height = unit(marks.size) as i32;
        }
        if marks.spacing != 0.0 {
            let size = pr.height as f32 / 100.0;
            pr.spacing = (marks.spacing / size.max(1.0) * 100.0).round().clamp(-50.0, 50.0) as i8;
        }
        if marks.control.as_ref().is_some_and(|c| c.empty) && marks.color.is_empty() {
            pr.color = (0x80, 0x80, 0x80);
        }
        if x.scale > 0.0 {
            pr.scale = x.scale.round().clamp(50.0, 200.0) as u8;
        }
        if x.rise != 0.0 {
            pr.offset = (-x.rise / (pr.height as f32 / 100.0).max(1.0) * 100.0).round().clamp(-100.0, 100.0) as i8;
        }
        pr.mark = crate::hwpfields::mark_number(&x.emphasis);
        pr.double_strike = marks.strike && x.double_strike;
        pr.line = rgb(&x.line_color);
        if crate::cellborders::parts(&x.border).is_some() {
            pr.fill = self.fill_sides(false, None, &vec![x.border.clone(); 4]);
        }
        let effect = crate::effects::Effect::parse(&marks.effect);
        pr.outline = effect.outline.is_some();
        pr.emboss = effect.relief == "emboss";
        pr.engrave = effect.relief == "engrave";
        if let Some((color, x, y, _)) = &effect.shadow {
            let part = |v: f32| (v / (pr.height as f32 / 100.0).max(1.0) * 100.0).round().clamp(-48.0, 50.0) as i8;
            pr.shadow = Some((rgb(color).unwrap_or((0xB2, 0xB2, 0xB2)), part(*x), part(*y)));
        }
        self.char_index(pr)
    }

    /// The number or bullet of a list's paragraph, so that a program that counts them again has the
    /// same numbers (`counter`: those of the list it stands in).
    pub fn head(&mut self, counter: &mut super::ListCounter, list: Option<&ListInfo>) -> Head {
        let number = counter.next(list);
        let Some(list) = list else { return Head::None };
        let level = list.level.min(6);
        if !list.ordered {
            let format = list.checked.map_or_else(|| list.format.clone(), |done| format!("bullet:{}", CHECKS[usize::from(done)]));
            let at = self.bullets.iter().position(|f| *f == format).unwrap_or_else(|| {
                let picture = crate::pagex::bullet_picture(&format).and_then(|src| self.picture(&Image { src: src.into(), ..Default::default() })).map_or(0, |p| p.0);
                // (One byte holds the number of the picture.)
                self.bullet_pictures.push(if picture < 256 { picture } else { 0 });
                self.bullets.push(format);
                self.bullets.len() - 1
            });
            return Head::Bullet(at + 1, level);
        }
        let k = usize::from(level);
        // (Numbers of the levels above, where this one shows them.)
        let above = (0..k).filter(|j| crate::pagex::list_parts(&list.format).1.is_some_and(|t| t.contains(&format!("%{}", j + 1))) && counter.counts.get(*j).is_some_and(|n| *n > 0)).collect::<Vec<_>>();
        let fits = |plan: &Plan, at: usize| {
            let start = match &plan.numberings[at].levels[k] {
                Some((format, start)) if *format == list.format => *start,
                None if plan.counts.id == at + 2 => number,
                _ => return false,
            };
            let n = plan.counts.next(at + 2, k, start);
            n[k] == number && above.iter().all(|j| n[*j] == counter.counts[*j])
        };
        let running = self.counts.id.checked_sub(2).filter(|at| *at < self.numberings.len());
        let at = running.into_iter().chain((0..self.numberings.len()).rev()).find(|at| fits(self, *at)).unwrap_or_else(|| {
            let mut def = ListDef::default();
            for (j, (ordered, format)) in counter.formats.iter().enumerate().take(k) {
                def.levels[j] = ordered.then(|| (format.clone(), counter.counts[j].max(1)));
            }
            self.numberings.push(def);
            self.numberings.len() - 1
        });
        let start = self.numberings[at].levels[k].get_or_insert_with(|| (list.format.clone(), number)).1;
        let now = self.counts.next(at + 2, k, start);
        self.counts.set(at + 2, now);
        Head::Number(at + 2, level)
    }

    /// The character shape of a paragraph without text.
    pub fn mark_chars(&mut self, p: &Paragraph) -> usize {
        self.chars(&Marks { size: p.x.mark_size, font: p.x.mark_font.clone(), ..Default::default() }, &p.style)
    }

    /// The paragraph shape of a paragraph (its style's with the paragraph's own settings over it).
    pub fn para(&mut self, p: &Paragraph, head: Head) -> usize {
        let style = self.style(&p.style);
        let mut pr = self.paras[self.styles[style].para].clone();
        if !p.align.is_empty() {
            pr.align = align_name(&p.align);
        }
        if p.indent_left != 0.0 || p.indent_first != 0.0 {
            // (The style's where the paragraph has none of its own; 0.01 says none over a style's.)
            let own = |v: f32, style: i32| if v == 0.0 { style } else if v.abs() < 0.02 { 0 } else { para_unit(v) };
            let (left, first) = (own(p.indent_left, pr.left - pr.indent.min(0)), own(p.indent_first, pr.indent));
            // A hanging first line (negative) keeps the first line at the margin in HWP.
            pr.left = left + first.min(0);
            pr.indent = first;
        }
        if p.indent_right != 0.0 {
            pr.right = para_unit(p.indent_right);
        }
        if let Some(v) = p.space_before {
            pr.prev = para_unit(v);
        }
        if let Some(v) = p.space_after {
            pr.next = para_unit(v);
        }
        if let Some((exact, v)) = p.x.line() {
            pr.line = para_unit(v);
            (pr.fixed, pr.at_least) = (exact, !exact);
        } else if matches!(p.x.line_rule.as_str(), "gap" | "emLeast") {
            pr.line = para_unit(p.x.line_pt);
            (pr.between, pr.at_least) = (p.x.line_rule == "gap", p.x.line_rule == "emLeast");
        } else if let Some(v) = p.line_height.filter(|_| p.x.line_rule == "em") {
            pr.line = letters_percent(v);
        } else if let Some(v) = p.line_height {
            pr.line = line_percent(v, &self.style_fonts[style]);
        } else if let Some(v) = self.exact_line.filter(|_| p.space_before == Some(0.0)) {
            pr.line = para_unit(v);
            pr.fixed = true;
        }
        pr.keep_with_next = !p.x.loose && (p.keep_with_next || p.heading_level().is_some());
        pr.keep_lines |= p.keep_lines;
        if let Head::Number(_, level) | Head::Bullet(_, level) = head {
            // (The room a list has here for its numbers: their paragraphs hang by as much.)
            if self.hang_lists {
                pr.left = para_unit(p.indent_left + LIST_STEP * f32::from(level + 1) - LIST_HANG);
                pr.indent = para_unit(-LIST_HANG);
            }
            if let (&Head::Number(id, level), Some((size, bold, color))) = (&head, crate::fmtx::number_parts(&p.x.number)) {
                let k = usize::from(level).min(6);
                if id >= 2 && self.numberings.get(id - 2).is_some_and(|d| d.chars[k].is_none()) {
                    let chars = self.chars(&Marks { size, bold, color: color.into(), ..Default::default() }, &p.style);
                    self.numberings[id - 2].chars[k] = Some(chars);
                }
            }
            pr.head = head;
        } else if p.x.outline > 0 {
            pr.head = Head::Outline(p.x.outline.min(7) - 1);
        }
        if !p.tabs.is_empty() {
            pr.tab = self.tabs.iter().position(|t| *t == p.tabs).unwrap_or_else(|| {
                self.tabs.push(p.tabs.clone());
                self.tabs.len() - 1
            });
        }
        let color = rgb(&p.shading);
        let sides = if p.x.has_borders() { p.x.borders.iter().map(|b| if b.is_empty() { "none".to_string() } else { b.clone() }).collect() } else if crate::cellborders::parts(&p.border).is_some() { vec![p.border.clone(); 4] } else { Vec::new() };
        if color.is_some() || !sides.is_empty() {
            pr.fill = self.fill_sides(false, color.or(self.fills[pr.fill - 1].color), &sides);
        }
        if !sides.is_empty() {
            pr.pad = unit(if p.x.padding > 0.0 { p.x.padding } else { 4.0 }) as i32;
        }
        pr.widows = !p.x.widows;
        pr.latin_anywhere = p.x.latin_anywhere;
        pr.letters = match p.x.breaks.as_str() {
            "word" => Some(false),
            "letter" => Some(true),
            _ => None,
        };
        pr.valign = match p.x.valign.as_str() {
            "top" => 1,
            "center" => 2,
            "bottom" => 3,
            _ => 0,
        };
        pr.no_line_numbers = p.x.no_line_numbers;
        pr.joined = !sides.is_empty() && !p.x.apart;
        (pr.tight, pr.one_line) = (p.x.tight.min(75), p.x.one_line);
        self.para_index(pr)
    }

    /// A plain paragraph shape of a style (for paragraphs that hold a table).
    pub fn style_para(&self, style: &str) -> usize {
        self.styles[self.style(style)].para
    }

    pub fn style_chars(&self, style: &str) -> usize {
        self.styles[self.style(style)].chars
    }

    /// A picture's BinData id (1-based) and its shown size (HWPUNIT).
    pub fn picture(&mut self, image: &Image) -> Option<(usize, i64, i64)> {
        let (mime, bytes) = util::parse_data_url(&image.src)?;
        let mime = if mime.starts_with("image/") { mime } else { util::image_mime(&bytes, "").to_string() };
        let (w, h) = match (image.width > 0.0, image.height > 0.0, util::image_size(&bytes)) {
            (true, true, _) => (image.width, image.height),
            (true, false, Some((pw, ph))) if pw > 0 => (image.width, image.width * ph as f32 / pw as f32),
            (false, true, Some((pw, ph))) if ph > 0 => (image.height * pw as f32 / ph as f32, image.height),
            (_, _, Some((pw, ph))) => (pw as f32 * 0.75, ph as f32 * 0.75),
            _ => (100.0, 100.0),
        };
        // No wider than the text column.
        let max = self.text_width as f32 / 100.0;
        let (w, h) = if w > max { (max, h * max / w) } else { (w, h) };
        let ext = match util::extension_of_mime(&mime) {
            "jpeg" => "jpg",
            other => other,
        };
        let id = self.file(bytes, ext, &mime);
        Some((id, unit(w).max(1), unit(h).max(1)))
    }
}

/// Lines by the letter size → percent.
pub fn letters_percent(multiple: f32) -> i32 {
    if multiple <= crate::linefit::NONE { 0 } else { ((multiple * 100.0).round() as i32).clamp(1, 5000) }
}

/// The model's line spacing (a multiple of a single line in the font) → HWP's percent of the size.
pub fn line_percent(multiple: f32, font: &str) -> i32 {
    ((multiple * util::word_line(font) * 100.0).round() as i32).clamp(50, 500)
}

/// The column widths of a table (HWPUNIT), filling the text column when the model has none.
pub fn column_widths(table: &Table, columns: usize, text_width: i64) -> Vec<i64> {
    if columns == 0 {
        return Vec::new();
    }
    if table.widths.len() >= columns && table.widths.iter().take(columns).all(|w| *w > 0.0) {
        return table.widths.iter().take(columns).map(|w| unit(*w)).collect();
    }
    vec![text_width / columns as i64; columns]
}

/// Bullet character of a bullet list format.
pub fn bullet_char(format: &str) -> char {
    if crate::pagex::bullet_picture(format).is_some() {
        return '●';
    }
    if let ("bullet", Some(text)) = crate::pagex::list_parts(format) {
        return text.chars().next().unwrap_or('●');
    }
    match format {
        "circle" => '○',
        "square" => '■',
        "dash" => '-',
        "check" => '✓',
        "arrow" => '➢',
        _ => '●',
    }
}

/// OWPML number format of an ordered list format.
pub fn number_format(format: &str) -> &'static str {
    crate::hwpfields::number_name(crate::pagex::list_parts(format).0)
}

/// A section: its setup and its parts one below another, each with the columns it has.
pub struct Section<'d> {
    pub page: &'d PageSetup,
    pub parts: Vec<(&'d PageSetup, &'d [Block])>,
}

/// The document's sections: a continuous section goes on in the one before it, with columns of its own.
pub fn sections<'d>(doc: &'d Document) -> Vec<Section<'d>> {
    let mut out: Vec<Section> = Vec::new();
    let mut add = |page: &'d PageSetup, blocks: &'d [Block]| match out.last_mut() {
        Some(last) if page.continuous => last.parts.push((page, blocks)),
        _ => out.push(Section { page, parts: vec![(page, blocks)] }),
    };
    let mut from = 0;
    for (i, block) in doc.blocks.iter().enumerate() {
        if let Block::SectionBreak { page } = block {
            add(page, &doc.blocks[from..i]);
            from = i + 1;
        }
    }
    add(&doc.page, &doc.blocks[from..]);
    out
}

/// The header and footer controls of a section: (footer, pages: 0 all, 1 even, 2 odd, blocks). The first
/// section's are the document's; a later one has only its own (the others go on).
pub fn section_bands<'d>(doc: &'d Document, page: &'d PageSetup, first: bool) -> Vec<(bool, u32, &'d [Block])> {
    let odd = if doc.different_odd_even { 2 } else { 0 };
    let own = page.x.own.as_deref();
    // A page number carries its format itself: where the format changes, a header or footer with one that
    // goes on from the section before is written again.
    let pages: Vec<&PageSetup> = doc.blocks.iter().filter_map(|b| if let Block::SectionBreak { page } = b { Some(page) } else { None }).chain(std::iter::once(&doc.page)).collect();
    let at = pages.iter().position(|p| std::ptr::eq(*p, page)).unwrap_or(0);
    let changed = at > 0 && pages[at - 1].x.number_format != page.x.number_format;
    let numbered = |blocks: &[Block]| blocks.iter().any(|b| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| matches!(i, Inline::Field { field } if field == "page"))));
    let before = |name: &str, usual: &'d Vec<Block>| pages[..at].iter().rev().find_map(|p| p.x.own.as_deref().and_then(|o| o.get(name))).unwrap_or(usual);
    [("header", false, odd, &doc.header), ("evenHeader", false, 1, &doc.even_header), ("footer", true, odd, &doc.footer), ("evenFooter", true, 1, &doc.even_footer)]
        .into_iter()
        .filter(|(_, _, apply, _)| *apply != 1 || doc.different_odd_even)
        .filter_map(|(name, footer, apply, blocks)| {
            let blocks = if first { Some(blocks).filter(|b| !b.is_empty()) } else { own.and_then(|o| o.get(name)).or_else(|| Some(before(name, blocks)).filter(|b| changed && numbered(b))) }?;
            Some((footer, apply, blocks.as_slice()))
        })
        .fold(Vec::new(), |mut out, one: (bool, u32, &'d [Block])| {
            // (Alike on odd and even pages: one control for all.)
            match out.last_mut() {
                Some(last) if last.0 == one.0 && last.1 == 2 && one.1 == 1 && last.2 == one.2 => last.1 = 0,
                _ => out.push(one),
            }
            out
        })
}

/// What `newnum:page:7` and `hide:header,footer` ask for: the new number (of what: the binary format's
/// kind and the package format's name), or the bits of what is hidden (1 header, 2 footer, 4 master page,
/// 8 border, 16 background, 32 page number).
pub enum PageMark {
    Number(u32, &'static str, u32),
    Hide(u32),
}

/// What has numbers of its own: the fields' names, the binary format's kinds and the package format's names.
pub const COUNTED: [(&str, u32, &str); 6] = [("page", 0, "PAGE"), ("footnote", 1, "FOOTNOTE"), ("endnote", 2, "ENDNOTE"), ("figure", 3, "PICTURE"), ("table", 4, "TABLE"), ("equation", 5, "EQUATION")];

pub fn page_mark(field: &str) -> Option<PageMark> {
    if let Some((what, n)) = field.strip_prefix("newnum:").and_then(|f| f.split_once(':')) {
        let (_, code, name) = COUNTED.iter().find(|c| c.0 == what)?;
        return n.parse().ok().map(|n| PageMark::Number(*code, name, n));
    }
    let list = field.strip_prefix("hide:")?;
    let bits = [("header", 1), ("footer", 2), ("master", 4), ("border", 8), ("background", 16), ("page", 32)];
    Some(PageMark::Hide(bits.iter().filter(|(n, _)| list.split(',').any(|p| p == *n)).map(|(_, b)| b).sum()))
}
pub fn hidden_names(bits: u32) -> String {
    let names = [("header", 1), ("footer", 2), ("page", 32), ("border", 8), ("master", 4), ("background", 16)];
    format!("hide:{}", names.iter().filter(|(_, b)| bits & b != 0).map(|(n, _)| *n).collect::<Vec<_>>().join(","))
}

/// A picture cut to what is shown of it: the whole picture's size and the shown part's left, top, right and bottom (HWPUNIT).
pub fn clip(fx: &crate::objx::ImageX, w: i64, h: i64) -> ([i64; 2], [i64; 4]) {
    let Some([t, r, b, l]) = fx.cut() else { return ([w, h], [0, 0, w, h]) };
    let (fw, fh) = (w as f32 / (1.0 - l - r), h as f32 / (1.0 - t - b));
    ([fw.round() as i64, fh.round() as i64], [(fw * l).round() as i64, (fh * t).round() as i64, (fw * (1.0 - r)).round() as i64, (fh * (1.0 - b)).round() as i64])
}

/// Text of the fields that are not page numbers.
pub fn field_text(doc: &Document, field: &str) -> String {
    super::field_text(doc, field)
}
