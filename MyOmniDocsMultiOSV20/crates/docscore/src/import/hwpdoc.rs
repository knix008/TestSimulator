//! What the HWP and HWPX readers share: the document header (fonts, character and paragraph
//! shapes, styles, border fills) and how it maps onto the model.
//!
//! Lengths are HWPUNIT (1/7200 inch, 100 per point). Paragraph margins, indents and spacing are
//! stored at twice that resolution (200 per point) in both formats.

use crate::model::*;
use std::collections::HashMap;

/// The language slots of a character shape: Hangul, Latin, Hanja, Japanese, other, symbol, user.
pub const LANGS: usize = 7;

/// HWPUNIT per point.
pub const UNIT_PT: f32 = 100.0;
/// Paragraph margin units per point.
pub const PARA_PT: f32 = 200.0;

#[derive(Debug, Clone)]
pub struct CharShape {
    /// Font index per language slot.
    pub faces: [usize; LANGS],
    /// Relative size (%) per slot.
    pub rel_size: [u8; LANGS],
    /// Letter spacing (% of the size) per slot.
    pub spacing: [i8; LANGS],
    /// Size in HWPUNIT (1000 = 10 pt).
    pub height: i32,
    pub bold: bool,
    pub italic: bool,
    /// single, double, dotted, dashed, wavy ("" none).
    pub underline: String,
    pub strike: bool,
    /// What the binary format says of it.
    pub strike_code: u8,
    pub overline: bool,
    pub sup: bool,
    pub sub: bool,
    /// #rrggbb ("" black).
    pub color: String,
    /// #rrggbb ("" none).
    pub shade: String,
    /// Hollow letters and a shadow: colour, offsets (% of the size).
    pub outline: bool,
    pub shadow: Option<(String, i32, i32)>,
    /// Raised (양각) and cut-in (음각) letters.
    pub emboss: bool,
    pub engrave: bool,
    /// The width of the letters (%) and how far they stand below the line (% of the size), per slot.
    pub scale: [u8; LANGS],
    pub offset: [i8; LANGS],
    /// The mark over each letter (CharX::emphasis), struck through twice, the underline's colour.
    pub emphasis: &'static str,
    pub double_strike: bool,
    pub line_color: String,
    pub border_fill: usize,
    /// Its spaces are as wide as the font has them (else half a letter).
    pub font_space: bool,
}

/// Whether spaces are half a letter wide in most of the document's letters.
pub fn half_spaces(chars: &[CharShape]) -> bool {
    chars.iter().filter(|c| !c.font_space).count() * 2 > chars.len()
}

impl Default for CharShape {
    fn default() -> Self {
        CharShape {
            faces: [0; LANGS],
            rel_size: [100; LANGS],
            spacing: [0; LANGS],
            height: 1000,
            bold: false,
            italic: false,
            underline: String::new(),
            strike: false,
            strike_code: 0,
            overline: false,
            sup: false,
            sub: false,
            color: String::new(),
            shade: String::new(),
            outline: false,
            shadow: None,
            emboss: false,
            engrave: false,
            scale: [100; LANGS],
            offset: [0; LANGS],
            emphasis: "",
            double_strike: false,
            line_color: String::new(),
            font_space: false,
            border_fill: 0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum LineKind {
    #[default]
    Percent,
    Fixed,
    BetweenLines,
    AtLeast,
}

#[derive(Debug, Clone)]
pub struct ParaShape {
    /// justify, left, right, center.
    pub align: &'static str,
    /// Margins, indent and spacing in paragraph units (200 per point).
    pub left: i32,
    pub right: i32,
    pub indent: i32,
    pub prev: i32,
    pub next: i32,
    pub line_kind: LineKind,
    pub line: i32,
    pub keep_with_next: bool,
    pub keep_lines: bool,
    pub page_break_before: bool,
    /// 0 none, 1 outline, 2 numbering, 3 bullet.
    pub head: u8,
    /// 0-based level of the outline / numbering.
    pub level: u8,
    /// The numbering or bullet (1-based id).
    pub head_id: usize,
    pub border_fill: usize,
    /// The room inside the border's lines (HWPUNIT).
    pub pad: i32,
    /// No single lines at the page's end; Korean breaks between any letters; letters on the line: 0 base
    /// line, 1 top, 2 middle, 3 bottom.
    pub widows: bool,
    pub letters: bool,
    /// Latin words may be broken too.
    pub latin_letters: bool,
    pub valign: u8,
    pub no_line_numbers: bool,
    /// Its borders make one box with those of the paragraphs beside it that have the same.
    pub joined: bool,
    /// Percent of a space that may go; all on one line.
    pub tight: u8,
    pub one_line: bool,
    /// Its tab definition (from 0).
    pub tab: usize,
}

impl Default for ParaShape {
    fn default() -> Self {
        ParaShape {
            align: "justify",
            left: 0,
            right: 0,
            indent: 0,
            prev: 0,
            next: 0,
            line_kind: LineKind::Percent,
            line: 160,
            keep_with_next: false,
            keep_lines: false,
            page_break_before: false,
            head: 0,
            level: 0,
            head_id: 0,
            border_fill: 0,
            pad: 0,
            widows: false,
            letters: true,
            latin_letters: false,
            tight: 0,
            one_line: false,
            valign: 0,
            no_line_numbers: false,
            joined: false,
            tab: 0,
        }
    }
}

#[derive(Debug, Clone, Default)]
pub struct StyleDef {
    pub name: String,
    pub eng_name: String,
    pub para: usize,
    pub chars: usize,
    /// A character style (not a paragraph style).
    pub is_char: bool,
    /// The style of the paragraph after it.
    pub next: usize,
}

#[derive(Debug, Clone, Default)]
pub struct Fill {
    /// Solid fill colour (#rrggbb, "" none).
    pub color: String,
    /// Any side has a visible border line.
    pub borders: bool,
    /// Each side's line: top, right, bottom, left (cellborders.rs).
    pub sides: Vec<String>,
    /// The rest as a cell has it: finer line kinds, lines through it, pattern, gradient, picture (its source: the item's id in the file).
    pub x: crate::objx::CellX,
}

#[derive(Debug, Clone, Default)]
pub struct Header {
    /// Font names per language slot.
    pub fonts: [Vec<String>; LANGS],
    pub chars: Vec<CharShape>,
    pub paras: Vec<ParaShape>,
    pub styles: Vec<StyleDef>,
    /// By 1-based id.
    pub fills: HashMap<usize, Fill>,
    /// Numberings (level by level) and bullets, by 1-based id.
    pub numberings: HashMap<usize, Vec<crate::pagex::NumLevel>>,
    /// The letters of their numbers (character shapes), where they have some of their own.
    pub number_chars: HashMap<(usize, usize), usize>,
    pub bullets: HashMap<usize, String>,
    pub tabs: Vec<crate::hwplook::Tabs>,
}

/// A section read from a file: its setup with the headers and footers it has, and its text.
pub struct SectionRead {
    pub page: PageSetup,
    pub blocks: Vec<Block>,
}

/// Puts the sections together: each break holds the setup of the section it ends.
pub fn join_sections(doc: &mut Document, sections: Vec<SectionRead>) {
    let count = sections.len();
    for (i, s) in sections.into_iter().enumerate() {
        // (A section starts on a page of its own: a page break of its first paragraph says no more.)
        let first = usize::from(matches!(s.blocks.first(), Some(Block::PageBreak)));
        doc.blocks.extend(s.blocks.into_iter().skip(first));
        if i + 1 == count {
            doc.page = s.page;
        } else {
            doc.blocks.push(Block::SectionBreak { page: s.page });
        }
    }
    crate::pagex::settle(doc);
    // A section just like the one after it, which starts on a new page, is only a page.
    let mut next = doc.page.clone();
    for block in doc.blocks.iter_mut().rev() {
        let Block::SectionBreak { page } = block else { continue };
        if *page == next && !next.continuous && !next.x.restart {
            *block = Block::PageBreak;
        } else {
            next = page.clone();
        }
    }
}

/// New columns from a paragraph on: a section that goes on on the page, or one on a new page when the
/// paragraph starts one.
pub fn column_change(page: &mut PageSetup, read: &mut Vec<Block>) {
    match read.first() {
        Some(Block::PageBreak) => page.continuous = false,
        Some(Block::ColumnBreak) => {}
        _ => return,
    }
    read.remove(0);
}

/// What the first page of a section does not show (the bits of hwpplan::PageMark::Hide): a mark in its
/// first paragraph.
pub fn hide_first(blocks: &mut [Block], bits: u32) {
    if let Some(p) = blocks.iter_mut().find_map(|b| if let Block::Paragraph(p) = b { Some(p) } else { None }).filter(|_| bits != 0) {
        p.inlines.insert(0, Inline::Field { field: crate::export::hwpplan::hidden_names(bits) });
    }
}

/// The border and colour of the pages, from the border fill a section names.
/// `picture`: the one it is filled with (a data address).
pub fn page_fill(mapper: &Mapper, doc: &mut Document, page: &mut PageSetup, (id, space, text): (usize, i64, bool), picture: Option<String>) {
    let color = mapper.fill_color(id);
    if !color.is_empty() {
        doc.look.page_color = color;
    }
    let x = mapper.h.fills.get(&id).map(|f| &f.x);
    if let Some(g) = x.and_then(|x| x.gradient.as_ref()).filter(|g| g.colors.len() > 1) {
        (doc.look.page_color, doc.look.x.page_color2) = (g.colors[0].clone(), g.colors[g.colors.len() - 1].clone());
    }
    if let (Some(src), Some(p)) = (picture, x.and_then(|x| x.picture.as_ref())) {
        doc.look.x.picture = src;
        doc.look.x.picture_fit = match p.mode.as_str() {
            "" | "fit" | "none" => "",
            m if m.starts_with("tile") => "tile",
            "zoom" => "fit",
            _ => "center",
        }
        .into();
        // (A watermark's look: brighter.)
        doc.look.x.picture_strength = if p.brightness > 0.0 { (100.0 - p.brightness).clamp(1.0, 100.0) as u32 } else { 0 };
    }
    let sides: Vec<String> = mapper.sides(id).into_iter().map(|s| if s == "none" { String::new() } else { s }).collect();
    if sides.iter().any(|s| !s.is_empty()) {
        page.x.borders = sides;
        let space = crate::util::round2(space as f32 / UNIT_PT);
        // (24 points are the usual; the format's own usual 5 mm are too.)
        page.x.border_space = if (space - 24.0).abs() < 0.3 { 0.0 } else { space };
        page.x.border_text = text;
    }
}

/// A picture's part that is shown, from the whole size and the shown part's left, top, right and bottom.
pub fn crop(bytes: &[u8], dims: (i64, i64), [l, t, r, b]: [i64; 4]) -> Vec<f32> {
    let (w, h) = if dims.0 > 0 && dims.1 > 0 { dims } else { crate::util::image_size(bytes).map_or((0, 0), |(w, h)| (i64::from(w) * 75, i64::from(h) * 75)) };
    if w <= 0 || h <= 0 || r <= l || b <= t {
        return Vec::new();
    }
    let part = |v: i64, of: i64| ((v as f32 / of as f32).clamp(0.0, 0.95) * 1000.0).round() / 10.0;
    let crop = vec![part(t, h), part(w - r, w), part(h - b, h), part(l, w)];
    if crop.iter().any(|v| *v >= 0.5) && crop[0] + crop[2] < 99.0 && crop[1] + crop[3] < 99.0 { crop } else { Vec::new() }
}

/// The heading numbers of a numbering ("^1." is text there): without the levels that show nothing at the end.
pub fn outline_of(levels: &[crate::pagex::NumLevel]) -> Vec<crate::pagex::NumLevel> {
    let mut out: Vec<crate::pagex::NumLevel> = levels.iter().map(|l| crate::pagex::NumLevel { format: crate::pagex::list_parts(&l.format).0.to_string(), ..l.clone() }).collect();
    while out.last().is_some_and(|l| l.text.trim().is_empty()) {
        out.pop();
    }
    out
}

/// A bullet's format from its sign.
pub fn bullet_format(sign: &str) -> String {
    match &*crate::hwpsigns::plain(sign) {
        "" | "●" | "•" | "·" => "disc".into(),
        "○" | "◦" => "circle".into(),
        "■" | "▪" => "square".into(),
        "-" | "–" => "dash".into(),
        "✓" | "✔" => "check".into(),
        "➢" | "►" | "→" => "arrow".into(),
        s if s.chars().any(|c| (0xE000..0xF900).contains(&(c as u32)) || c < ' ') => "disc".into(),
        s => format!("bullet:{s}"),
    }
}

/// A page number format as the page setup keeps it ("": 1, 2, 3).
pub fn page_format(format: &str) -> String {
    if format == "decimal" { String::new() } else { format.into() }
}

/// A page number that stands of its own ("- 1 -" at the bottom) as a line of the header or footer.
/// `text`: the section's, whose marked headers and footers (hwpbands.rs) show it too.
pub fn page_number<'a>(own: &mut crate::pagex::SectionParts, text: impl Iterator<Item = &'a mut [Block]>, place: &str, side: &str) {
    if place.is_empty() || place == "NONE" {
        return;
    }
    let align = if place.contains("LEFT") { "left" } else if place.contains("RIGHT") || place.contains("OUTSIDE") { "right" } else { "center" };
    let (before, after) = if side.trim().is_empty() { (String::new(), String::new()) } else { (format!("{side} "), format!(" {side}")) };
    let mut inlines = vec![Inline::Field { field: "page".into() }];
    if !before.is_empty() {
        inlines.insert(0, Inline::text(&before));
        inlines.push(Inline::text(&after));
    }
    let line = Block::Paragraph(Paragraph { align: align.into(), ..Paragraph::styled("p", inlines) });
    let top = place.starts_with("TOP");
    text.for_each(|blocks| crate::hwpbands::add_line(blocks, !top, &line));
    let (slot, even) = if top { (&mut own.header, &mut own.even_header) } else { (&mut own.footer, &mut own.even_footer) };
    if let Some(even) = even {
        even.push(line.clone());
    }
    slot.get_or_insert_with(Vec::new).push(line);
}

/// 0x00BBGGRR → #rrggbb.
pub fn colorref(value: u32) -> String {
    format!("#{:02x}{:02x}{:02x}", value & 0xFF, (value >> 8) & 0xFF, (value >> 16) & 0xFF)
}

/// A text colour: "" for black.
pub fn text_color(color: String) -> String {
    if color == "#000000" {
        String::new()
    } else {
        color
    }
}

/// HWP line shape number (as in the binary format) → model underline kind.
pub fn underline_kind(shape: u32) -> &'static str {
    match shape {
        1 | 5 => "dashed",
        2 | 3 | 4 | 6 => "dotted",
        7..=10 => "double",
        11 | 12 => "wavy",
        _ => "single",
    }
}

/// OWPML line shape name → model underline kind.
pub fn underline_kind_name(shape: &str) -> &'static str {
    match shape {
        "DASH" | "LONG_DASH" => "dashed",
        "DOT" | "DASH_DOT" | "DASH_DOT_DOT" | "CIRCLE" => "dotted",
        "DOUBLE_SLIM" | "SLIM_THICK" | "THICK_SLIM" | "SLIM_THICK_SLIM" => "double",
        "WAVE" | "DOUBLE_WAVE" => "wavy",
        _ => "single",
    }
}

/// The language slot text is set in: Hangul (and other East Asian text) or Latin.
pub fn slot_of(text: &str) -> usize {
    if text.chars().any(|c| (c as u32) >= 0x1100) {
        0
    } else {
        1
    }
}

/// A model style id from an HWP style name ("개요 1", "Outline 1", "제목", "Caption"…).
pub fn style_from_names(name: &str, eng: &str) -> Option<&'static str> {
    for n in [name, eng] {
        let compact: String = n.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase();
        for (prefix, max) in [("개요 ", 6u8), ("outline ", 6u8), ("개요", 6u8), ("outline", 6u8)] {
            if let Some(level) = compact.strip_prefix(prefix).and_then(|rest| rest.trim().parse::<u8>().ok()) {
                if (1..=max).contains(&level) {
                    return Some(["h1", "h2", "h3", "h4", "h5", "h6"][usize::from(level - 1)]);
                }
                return None;
            }
        }
        if let Some(style) = super::style_from_name(n) {
            return Some(style);
        }
    }
    None
}

/// The model look of the header: run marks and paragraph properties relative to the style
/// each paragraph has, so the style keeps its look and only the differences stay on runs.
pub struct Mapper<'h> {
    pub h: &'h Header,
    /// Model style id of each HWP style.
    model: Vec<String>,
    /// The HWP style that defines each model style's look.
    bases: Vec<(String, usize)>,
    /// Styles with the name of an outline level, for paragraphs that are not part of the outline: by HWP style.
    plain: HashMap<usize, String>,
    /// Which slots look like an earlier one, by character shape; the styles paragraphs have.
    alike: std::cell::RefCell<HashMap<usize, [usize; LANGS]>>,
    used: std::cell::RefCell<std::collections::HashSet<String>>,
    /// The width of the text (pt): where a right tab at the line's end stands.
    pub width: std::cell::Cell<f32>,
    /// The outline levels that have a number (bits), and the numbers of the lists read so far.
    numbered: std::cell::Cell<u32>,
    counts: std::cell::RefCell<crate::hwplook::Counts>,
}

impl<'h> Mapper<'h> {
    pub fn new(h: &'h Header) -> Self {
        let mut model: Vec<String> = Vec::new();
        for (i, s) in h.styles.iter().enumerate() {
            let known = if i == 0 || s.is_char || s.name.trim().is_empty() { Some("p") } else { style_from_names(&s.name, &s.eng_name) };
            model.push(known.map_or_else(
                || {
                    let id = StyleSpec::own_id(&s.name);
                    (1..).map(|n| if n == 1 { id.clone() } else { format!("{id}-{n}") }).find(|id| !model.contains(id)).unwrap_or_default()
                },
                String::from,
            ));
        }
        let mut bases: Vec<(String, usize)> = Vec::new();
        for (i, id) in model.iter().enumerate() {
            if !h.styles[i].is_char && !bases.iter().any(|(b, _)| b == id) {
                bases.push((id.clone(), i));
            }
        }
        let mut plain: HashMap<usize, String> = HashMap::new();
        for (i, s) in h.styles.iter().enumerate().filter(|(i, s)| !s.is_char && model[*i].len() == 2 && model[*i].starts_with('h') && !s.name.trim().is_empty()) {
            // (Of styles of one name the last has it: this program writes its own before those of the document.)
            let later = h.styles[i + 1..].iter().any(|o| o.name == s.name);
            let id = StyleSpec::own_id(&s.name);
            let id = (if later { 2 } else { 1 }..).map(|n| if n == 1 { id.clone() } else { format!("{id}-{n}") }).find(|id| !bases.iter().any(|(b, _)| b == id)).unwrap_or_default();
            bases.push((id.clone(), i));
            plain.insert(i, id);
        }
        Mapper { h, model, plain, bases, alike: Default::default(), used: Default::default(), width: std::cell::Cell::new(425.0), numbered: std::cell::Cell::new(u32::MAX), counts: Default::default() }
    }

    /// The numbering the section's outline has.
    pub fn outline(&self, id: usize) {
        self.numbered.set(self.h.numberings.get(&id).map_or(u32::MAX, |levels| levels.iter().enumerate().map(|(k, l)| u32::from(!l.text.trim().is_empty()) << k).sum()));
    }

    fn base(&self, style: &str) -> Option<&StyleDef> {
        self.bases.iter().find(|(id, _)| *id == style).and_then(|(_, i)| self.h.styles.get(*i))
    }

    fn char_shape(&self, id: usize) -> CharShape {
        self.h.chars.get(id).cloned().unwrap_or_default()
    }

    fn para_shape(&self, id: usize) -> ParaShape {
        self.h.paras.get(id).cloned().unwrap_or_default()
    }

    pub fn font(&self, shape: &CharShape, slot: usize) -> String {
        self.h.fonts[slot].get(shape.faces[slot]).or_else(|| self.h.fonts[0].get(shape.faces[0])).cloned().unwrap_or_default()
    }

    /// Every mark a character shape sets.
    pub fn full_marks(&self, id: usize, slot: usize) -> Marks {
        let c = self.char_shape(id);
        let size = c.height as f32 / UNIT_PT * f32::from(c.rel_size[slot].max(1)) / 100.0;
        let size = crate::util::round2(size);
        let border = self.h.fills.get(&c.border_fill).filter(|f| f.borders).and_then(|f| f.sides.iter().find(|s| !s.is_empty() && *s != "none")).cloned().unwrap_or_default();
        let x = crate::fmtx::CharX {
            scale: if c.scale[slot] == 100 || c.scale[slot] == 0 { 0.0 } else { f32::from(c.scale[slot]) },
            rise: (-size * f32::from(c.offset[slot]) / 10.0).round() / 10.0,
            emphasis: c.emphasis.into(),
            double_strike: c.double_strike,
            overline: c.overline,
            line_color: if c.underline.is_empty() || c.line_color == c.color { String::new() } else { c.line_color.clone() },
            border,
            ..Default::default()
        };
        Marks {
            x,
            bold: c.bold,
            italic: c.italic,
            underline: c.underline.clone(),
            strike: c.strike,
            sup: c.sup,
            sub: c.sub,
            color: c.color.clone(),
            highlight: c.shade.clone(),
            font: self.font(&c, slot),
            size,
            spacing: crate::util::round2(size * f32::from(c.spacing[slot]) / 100.0),
            effect: crate::effects::Effect {
                outline: c.outline.then(|| ("#000000".to_string(), 0.5)),
                shadow: c.shadow.as_ref().map(|(color, x, y)| (color.clone(), size * *x as f32 / 100.0, size * *y as f32 / 100.0, 0.0)),
                glow: None,
                relief: if c.emboss { "emboss".into() } else if c.engrave { "engrave".into() } else { String::new() },
            }
            .text(),
            ..Default::default()
        }
    }

    /// The model style of a paragraph: its style's, or a heading from an outline paragraph shape.
    pub fn style_of(&self, style: usize, para_shape: usize) -> String {
        let id = self.model.get(style).map_or("p", String::as_str);
        if id == "p" || id.starts_with("u-") {
            let ps = self.para_shape(para_shape);
            // (Without a number it keeps its style: the level is the paragraph's own.)
            if ps.head == 1 && ps.level < 6 && self.numbered.get() >> ps.level & 1 == 1 {
                return ["h1", "h2", "h3", "h4", "h5", "h6"][usize::from(ps.level)].into();
            }
        }
        let id = match self.plain.get(&style) {
            Some(plain) if match self.para_shape(para_shape) {
                // (Without the number the others of its level have.)
                ps if ps.head == 0 => self.numbered.get() != u32::MAX && id.as_bytes().get(1).is_some_and(|l| self.numbered.get() >> (l - b'1') & 1 == 1),
                ps => ps.head > 1,
            } => plain,
            _ => id,
        };
        self.used.borrow_mut().insert(id.to_string());
        id.to_string()
    }

    /// Text in a character shape, in pieces: the languages of its letters may each have their own font,
    /// size, width and spacing. `before`: the slot of the letter before, for spaces and signs.
    pub fn pieces(&self, char_shape: usize, style: &str, text: &str, before: &mut usize) -> Vec<(String, Marks)> {
        let alike = *self.alike.borrow_mut().entry(char_shape).or_insert_with(|| {
            let c = self.char_shape(char_shape);
            let key = |k: usize| (self.font(&c, k), c.rel_size[k], c.spacing[k], c.scale[k], c.offset[k]);
            std::array::from_fn(|k| (0..k).find(|j| key(*j) == key(k)).unwrap_or(k))
        });
        // The slot, the text, and whether the two fonts of a run can say it (one of Latin letters, one of the rest).
        let mut parts: Vec<(usize, String, bool)> = Vec::new();
        for c in text.chars() {
            *before = crate::hwplook::slot(c, *before);
            let (slot, plain) = (alike[*before], alike[*before] == 0 || *before == 1);
            match parts.last_mut().filter(|o| o.0 == slot) {
                Some(last) => {
                    last.1.push(c);
                    last.2 &= plain;
                }
                None => parts.push((slot, c.to_string(), plain)),
            }
        }
        // Letters that differ in nothing but these fonts stay together.
        let mut out: Vec<(String, Marks, [Option<String>; 2], bool)> = Vec::new();
        for (slot, text, plain) in parts {
            let mut m = self.slot_marks(char_shape, style, slot);
            let font = std::mem::take(&mut m.font);
            let k = slot.min(1);
            match out.last_mut().filter(|o| o.3 && plain && o.1 == m) {
                Some(last) => {
                    last.0.push_str(&text);
                    last.2[k] = Some(font);
                }
                None => {
                    let mut fonts = [None, None];
                    fonts[k] = Some(font);
                    out.push((text, m, fonts, plain));
                }
            }
        }
        out.into_iter()
            .map(|(text, mut m, fonts, _)| {
                match fonts {
                    [Some(east), Some(latin)] if east != latin => {
                        m.x.asian_font = if east.is_empty() { self.style_font(style) } else { east };
                        m.font = latin;
                    }
                    [a, b] => m.font = b.or(a).unwrap_or_default(),
                }
                // (Spaces in the style's letters beside text of another size keep theirs.)
                if m.size == 0.0 && text.chars().count() > 1 && text.trim().is_empty() {
                    m.size = self.base_size(style);
                }
                (text, m)
            })
            .collect()
    }

    /// The marks of text in a character shape, without what its paragraph style already says.
    pub fn marks(&self, char_shape: usize, style: &str, text: &str) -> Marks {
        self.slot_marks(char_shape, style, slot_of(text))
    }

    /// (What a style cannot say stays on the text; bold and the like too: hwplook::settle_styles.)
    fn slot_marks(&self, char_shape: usize, style: &str, slot: usize) -> Marks {
        let mut m = self.full_marks(char_shape, slot);
        let Some(base) = self.base(style) else { return m };
        // The style's look is the one of its Hangul letters.
        let b = self.full_marks(base.chars, 0);
        if m.color == b.color {
            m.color.clear();
        } else if m.color.is_empty() {
            m.color = "#000000".into();
        }
        if m.font == b.font {
            m.font.clear();
        }
        if m.size == b.size {
            m.size = 0.0;
        }
        m
    }

    /// The font a style's lines are measured in (its Hangul font).
    fn style_font(&self, style: &str) -> String {
        self.base(style).map(|s| self.font(&self.char_shape(s.chars), 0)).unwrap_or_default()
    }

    /// Line spacing in % of the letter size (the rule "em": linefit.rs); 0 % (the next line in the
    /// same place) is kept as the least there is.
    fn line_height(&self, ps: &ParaShape) -> Option<f32> {
        (ps.line_kind == LineKind::Percent && ps.line >= 0).then(|| crate::util::round2(ps.line as f32 / 100.0).max(crate::linefit::NONE))
    }

    /// The size of a style's letters (pt).
    pub fn base_size(&self, style: &str) -> f32 {
        self.base(style).map_or(10.0, |b| self.full_marks(b.chars, 0).size)
    }

    /// A paragraph without text: the size and font of its line, where they are not its style's.
    pub fn mark(&self, p: &mut Paragraph, char_shape: usize) {
        let m = self.slot_marks(char_shape, &p.style, 0);
        (p.x.mark_size, p.x.mark_font) = (m.size, m.font);
    }

    /// A paragraph with the style and the properties of a paragraph shape that differ from it.
    pub fn paragraph(&self, para_shape: usize, style: usize) -> Paragraph {
        let ps = self.para_shape(para_shape);
        let own = self.style_of(style, para_shape);
        let id = own.as_str();
        let mut p = Paragraph { style: own.clone(), ..Default::default() };
        let base = self.base(id).map(|s| self.para_shape(s.para));
        if base.as_ref().is_none_or(|b| b.align != ps.align) {
            p.align = ps.align.to_string();
        }
        let pt = |v: i32| crate::util::round2(v as f32 / PARA_PT);
        // A negative indent hangs the lines after the first (the first stays at the margin).
        if ps.indent < 0 {
            p.indent_left = pt(ps.left - ps.indent);
            p.indent_first = pt(ps.indent);
        } else {
            p.indent_left = pt(ps.left);
            p.indent_first = pt(ps.indent);
        }
        p.indent_right = pt(ps.right);
        // (A style of the file's own has its indents too: none where it has some must be said.)
        if let Some(b) = base.as_ref().filter(|_| id.starts_with("u-")) {
            if p.indent_left == 0.0 && b.left - b.indent.min(0) != 0 {
                p.indent_left = 0.01;
            }
            if p.indent_first == 0.0 && b.indent != 0 {
                p.indent_first = 0.01;
            }
        }
        if let Some(tabs) = self.h.tabs.get(ps.tab) {
            p.tabs.clone_from(&tabs.stops);
            let end = crate::util::round2(self.width.get());
            if tabs.right && !p.tabs.iter().any(|t| t.pos >= end) {
                p.tabs.push(TabStop { pos: end, kind: "right".into(), leader: String::new() });
            }
        }
        if ps.head == 1 && p.heading_level().is_none() {
            p.x.outline = ps.level.min(8) + 1;
        }
        let differs = |f: fn(&ParaShape) -> i32| base.as_ref().is_none_or(|b| f(b) != f(&ps));
        if differs(|s| s.prev) {
            p.space_before = Some(pt(ps.prev));
        }
        if differs(|s| s.next) {
            p.space_after = Some(pt(ps.next));
        }
        let line = self.line_height(&ps);
        let rule = match ps.line_kind {
            LineKind::Fixed => "exact",
            LineKind::AtLeast => "emLeast",
            LineKind::BetweenLines => "gap",
            _ => "",
        };
        if !rule.is_empty() && (ps.line > 0 || rule == "gap") {
            (p.x.line_rule, p.x.line_pt) = (rule.into(), pt(ps.line));
        } else if line.is_some() && base.as_ref().is_none_or(|b| self.line_height(b) != line) {
            (p.x.line_rule, p.line_height) = ("em".into(), line);
        }
        // (A heading is kept with its text without saying so.)
        let heading = p.heading_level().is_some();
        (p.keep_with_next, p.x.loose) = (ps.keep_with_next && !heading, heading && !ps.keep_with_next);
        p.keep_lines = ps.keep_lines;
        if ps.head == 2 || ps.head == 3 {
            let level = ps.level.min(8);
            let own = if ps.head == 2 { self.h.numberings.get(&ps.head_id).and_then(|n| n.get(usize::from(level))).map(|l| (l.format.clone(), l.start.max(1))) } else { self.h.bullets.get(&ps.head_id).map(|b| (b.clone(), 1)) };
            let (format, start) = own.unwrap_or_else(|| (if ps.head == 2 { "decimal".into() } else { "disc".into() }, 1));
            let checked = crate::export::hwpplan::CHECKS.iter().position(|c| format.strip_prefix("bullet:") == Some(c)).map(|k| k == 1);
            let (format, start) = if checked.is_some() { (String::new(), 0) } else { (format, start) };
            p.list = Some(ListInfo { ordered: ps.head == 2, level, format, start, checked });
            if let Some(chars) = self.h.number_chars.get(&(ps.head_id, usize::from(level))).filter(|_| ps.head == 2) {
                let m = self.full_marks(*chars, 0);
                let color = if m.color.is_empty() { "#000000" } else { m.color.as_str() };
                p.x.number = format!("{} {} {color}", crate::util::round2(m.size), if m.bold { 700 } else { 400 });
            }
            if ps.head == 2 {
                let mut counts = self.counts.borrow_mut();
                let now = counts.next(ps.head_id, usize::from(level), start);
                counts.set(ps.head_id, now);
                // (Its number: settle_lists leaves it only where a list starts.)
                p.list.as_mut().unwrap().start = now[usize::from(level)];
            }
        }
        p.x.no_line_numbers = ps.no_line_numbers;
        (p.x.tight, p.x.one_line) = (ps.tight.min(75), ps.one_line);
        // (The usual: between any two Korean letters, between Latin words.)
        p.x.breaks = if !ps.letters { "word" } else if ps.latin_letters { "letter" } else { "" }.into();
        p.x.latin_anywhere = ps.latin_letters && !ps.letters;
        // (Single lines at the end or the start of a page are usual there, unless the paragraph asks for none.)
        p.x.widows = !ps.widows;
        if let Some(b) = &base {
            if b.valign != ps.valign {
                p.x.valign = ["", "top", "center", "bottom"][usize::from(ps.valign.min(3))].into();
            }
        }
        if let Some(fill) = self.h.fills.get(&ps.border_fill) {
            if fill.borders {
                let sides = fill.sides.iter().map(|s| if s == "none" { String::new() } else { s.clone() }).collect();
                crate::fmtx::set_borders(&mut p, sides, ps.pad as f32 / UNIT_PT);
                p.x.apart = !ps.joined;
            }
            if !fill.color.is_empty() && fill.color != "#ffffff" {
                p.shading = fill.color.clone();
            }
        }
        p
    }

    /// The paragraph shape asks for a new page before the paragraph.
    pub fn page_break_before(&self, para_shape: usize) -> bool {
        self.para_shape(para_shape).page_break_before
    }

    /// The fill colour of a border fill ("" none or white).
    pub fn fill_color(&self, id: usize) -> String {
        self.h.fills.get(&id).map(|f| f.color.clone()).filter(|c| !c.is_empty() && c != "#ffffff").unwrap_or_default()
    }

    /// A border fill's line on each side: top, right, bottom, left.
    pub fn sides(&self, id: usize) -> Vec<String> {
        self.h.fills.get(&id).map(|f| f.sides.clone()).unwrap_or_default()
    }

    /// The colour of a cell: white is one too (it covers what lies under the table).
    pub fn cell_color(&self, id: usize) -> String {
        self.h.fills.get(&id).map(|f| f.color.clone()).unwrap_or_default()
    }

    /// The space under a table's line where the file does not say it (letters of 10 pt).
    pub fn usual_gap(&self, para_shape: usize) -> f32 {
        self.line_height(&self.para_shape(para_shape)).map_or(0.0, |l| (l - 1.0) * 10.0)
    }

    /// What the paragraph of a table gives to it.
    pub fn host(&self, para_shape: usize, gap: f32) -> super::hwp_table::Host {
        let ps = self.para_shape(para_shape);
        super::hwp_table::Host { align: ps.align.to_string(), above: ps.prev as f32 / PARA_PT, below: ps.next as f32 / PARA_PT, gap, left: (ps.left + ps.indent.max(0)) as f32 / PARA_PT }
    }

    /// Whether a border fill draws lines.
    pub fn has_borders(&self, id: usize) -> bool {
        self.h.fills.get(&id).is_some_and(|f| f.borders)
    }

    /// The body font and the style looks (from the styles the document's paragraphs map to).
    pub fn finish(&self, doc: &mut Document) {
        for (id, index) in &self.bases {
            let style = &self.h.styles[*index];
            let own = id.starts_with("u-");
            if own && crate::hwplook::usual_style(&style.name) && !self.used.borrow().contains(id) {
                continue;
            }
            let marks = self.full_marks(style.chars, 0);
            let ps = self.para_shape(style.para);
            let mut spec = StyleSpec { id: id.clone(), ..Default::default() };
            if own {
                spec.name.clone_from(&style.name);
                spec.base = "p".into();
                spec.next = self.model.get(style.next).filter(|n| *n != id).cloned().unwrap_or_default();
                let pt = |v: i32| crate::util::round2(v as f32 / PARA_PT);
                spec.indent_left = Some(pt(ps.left - ps.indent.min(0))).filter(|v| *v != 0.0);
                spec.indent_first = Some(pt(ps.indent)).filter(|v| *v != 0.0);
            }
            if id == "p" {
                doc.look.font = marks.font.clone();
                if marks.size > 0.0 {
                    doc.look.font_size = marks.size;
                }
            } else {
                spec.font = marks.font.clone();
                spec.size = marks.size;
            }
            spec.color = if marks.color.is_empty() && id != "p" { "#000000".into() } else { marks.color.clone() };
            spec.bold = Some(marks.bold);
            spec.italic = Some(marks.italic);
            spec.underline = Some(!marks.underline.is_empty());
            spec.align = ps.align.to_string();
            spec.space_before = Some(crate::util::round2(ps.prev as f32 / PARA_PT));
            spec.space_after = Some(crate::util::round2(ps.next as f32 / PARA_PT));
            spec.line_height = self.line_height(&ps);
            if spec.line_height.is_some() {
                spec.line_rule = "em".into();
            }
            doc.styles.push(spec);
        }
        crate::hwplook::settle_styles(doc);
        crate::hwplook::settle_lists(doc);
    }
}

/// HWPUNIT → millimetres.
pub fn unit_mm(value: i64) -> f32 {
    crate::util::round2(value as f32 / 7200.0 * 25.4)
}

/// Page setup from paper size and margins (HWPUNIT). HWP keeps the header and footer areas
/// inside the top and bottom margins' far side: the text starts at top + header.
#[allow(clippy::too_many_arguments)]
pub fn page_setup(width: i64, height: i64, left: i64, right: i64, top: i64, bottom: i64, header: i64, footer: i64, gutter: i64, landscape: bool) -> PageSetup {
    let mut page = PageSetup::a4();
    if width > 0 && height > 0 {
        let (w, h) = (unit_mm(width), unit_mm(height));
        let (w, h) = if landscape == (w < h) { (h, w) } else { (w, h) };
        page.width = w;
        page.height = h;
    }
    page.margin_left = unit_mm(left);
    page.x.gutter = unit_mm(gutter);
    page.margin_right = unit_mm(right);
    page.margin_top = unit_mm(top + header);
    page.margin_bottom = unit_mm(bottom + footer);
    page.header_distance = unit_mm(top);
    page.footer_distance = unit_mm(bottom);
    page
}

/// An image inline from picture bytes and a shown size (HWPUNIT), placed as the object says:
/// `inline` (treated as a character) or by its text wrap (0 square, 1 top and bottom, 2 behind
/// the text, 3 in front of the text).
pub fn picture(bytes: &[u8], name: &str, width: i64, height: i64, inline: bool, wrap: u8, alt: &str) -> Inline {
    let mut image = Image { src: crate::util::data_url(bytes, name), width: crate::util::round2(width as f32 / UNIT_PT), height: crate::util::round2(height as f32 / UNIT_PT), alt: alt.to_string(), ..Default::default() };
    if !inline {
        match wrap {
            0 => image.set_placement("square", "left"),
            1 => image.set_placement("topBottom", "left"),
            2 => image.set_placement("behind", ""),
            3 => image.set_placement("front", ""),
            _ => {}
        }
    }
    Inline::Image(image)
}

/// Collects a paragraph's inlines with their marks; a table (a block in the model) splits the
/// paragraph around it.
pub struct ParaOut {
    pub template: Paragraph,
    pub inlines: Vec<Inline>,
    pub blocks: Vec<Block>,
    /// Blocks that come after the paragraph (the text of drawing boxes).
    pub after: Vec<Block>,
    /// The field to fill in that is open: its control and where its text starts.
    pub field: Option<(Control, usize)>,
    /// Where the text of the open formula field starts (the formula stands before it).
    pub calc: Option<usize>,
    /// The comment and the tracked change the text stands in (hwpmarks.rs).
    pub over: crate::hwpmarks::Over,
    /// The paragraph holds a table that stands beside its text: it stays, even empty.
    pub holds: bool,
    /// The language slot of the last letter.
    pub slot: usize,
    /// The size of letters that say none (its style's, pt).
    pub base_size: f32,
    /// Marks that show nothing (what the page hides, a new page number) beside a table in the line.
    marks: Vec<Inline>,
}

/// A mark that shows nothing.
fn silent(i: &Inline) -> bool {
    matches!(i, Inline::Field { field } if field.starts_with("hide:") || field.starts_with("newnum:"))
}

impl ParaOut {
    pub fn new(template: Paragraph) -> Self {
        ParaOut { template, inlines: Vec::new(), blocks: Vec::new(), after: Vec::new(), field: None, calc: None, over: Default::default(), holds: false, slot: 0, base_size: 10.0, marks: Vec::new() }
    }

    /// The end of a field to fill in: its text is the content control.
    pub fn end_field(&mut self, seen: &mut Vec<String>, marks: &Marks) {
        if let Some((control, from)) = self.field.take() {
            crate::wordml::apply_control(control, &mut self.inlines, from, seen, marks);
        }
    }

    pub fn begin_calc(&mut self, command: &str, format: Option<&str>) {
        self.inlines.push(Inline::Field { field: crate::tablecalc::from_command(command, format) });
        self.calc = Some(self.inlines.len());
    }

    /// The end of a formula field: its text is what the formula shows.
    pub fn end_calc(&mut self) {
        let Some(from) = self.calc.take().filter(|f| *f <= self.inlines.len() && *f > 0) else { return };
        let shown: String = self.inlines.drain(from..).filter_map(|i| if let Inline::Text(r) = i { Some(r.text) } else { None }).collect();
        if let Some(Inline::Field { field }) = self.inlines.last_mut() {
            if let Some((_, format, formula)) = crate::export::calc_parts(field) {
                *field = format!("calc:{}|{format}|{formula}", shown.trim().replace('|', ""));
            }
        }
    }

    pub fn text(&mut self, text: &str, marks: &Marks) {
        // Signs only the fonts of their program have (hwpsigns.rs).
        if let Some(runs) = crate::hwpsigns::runs(text, marks) {
            for (text, marks) in runs {
                self.push(&text, &marks);
            }
        } else {
            self.push(text, marks);
        }
    }

    fn push(&mut self, text: &str, marks: &Marks) {
        if self.over.is_empty() {
            super::push_text(&mut self.inlines, text, marks);
        } else {
            super::push_text(&mut self.inlines, text, &self.over.on(marks));
        }
    }

    fn flush(&mut self) {
        if !self.inlines.is_empty() {
            let mut p = self.template.clone();
            p.inlines = std::mem::take(&mut self.inlines);
            self.blocks.push(Block::Paragraph(p));
        }
    }

    pub fn block(&mut self, block: Block) {
        self.flush();
        self.blocks.push(block);
    }

    /// How wide the spaces since the last block are (pt), half a letter each.
    fn spaces(&self) -> f32 {
        let size = |t: &crate::model::TextRun| if t.marks.size > 0.0 { t.marks.size } else { self.base_size };
        let wide = |t: &crate::model::TextRun| t.text.chars().map(|c| if c == '\u{3000}' { 1.0 } else { 0.5 }).sum::<f32>();
        crate::util::round2(self.inlines.iter().map(|i| if let Inline::Text(t) = i { wide(t) * size(t) } else { 0.0 }).sum::<f32>() + 0.0)
    }

    /// Only spaces since the last block.
    fn blank(&self) -> bool {
        self.inlines.iter().all(|i| matches!(i, Inline::Text(t) if t.text.trim().is_empty() && t.marks.underline.is_empty()))
    }

    /// A table: in its place in the line, or before the paragraph it belongs to.
    pub fn table(&mut self, mut t: Table) {
        if !t.x.place.as_char {
            self.holds = true;
            let at = self.blocks.len();
            self.blocks.insert(at, Block::Table(t));
            return;
        }
        self.keep_marks();
        if self.blank() {
            // (Before the first table of a line they push it in.)
            if self.blocks.is_empty() {
                t.x.place.lead = self.spaces();
            }
            self.inlines.clear();
        }
        if let Some(Block::Table(last)) = self.blocks.last_mut() {
            if last.x.place.as_char && !self.inlines.is_empty() && !matches!(self.inlines.first(), Some(Inline::Break)) {
                last.x.place.followed = true;
            }
        }
        let before = !self.inlines.is_empty() || matches!(self.blocks.last(), Some(Block::Table(t)) if t.x.place.as_char);
        t.x.place.beside = before && !matches!(self.inlines.last(), Some(Inline::Break));
        self.flush();
        self.blocks.push(Block::Table(t));
    }

    /// Puts silent marks that stand alone aside: they make no line of their own.
    fn keep_marks(&mut self) {
        if self.inlines.iter().any(silent) && self.inlines.iter().all(|i| silent(i) || matches!(i, Inline::Text(t) if t.text.trim().is_empty() && t.marks.underline.is_empty())) {
            self.marks.extend(self.inlines.extract_if(.., |i| silent(i)));
        }
    }

    /// Whether the paragraph has text of its own.
    pub fn has_text(&self) -> bool {
        self.inlines.iter().any(|i| matches!(i, Inline::Text(t) if !t.text.trim().is_empty()))
    }

    /// The paragraph's blocks (an empty paragraph stays when nothing else came out of it).
    pub fn finish(mut self) -> Vec<Block> {
        if let Some(Block::Table(t)) = self.blocks.last() {
            let in_line = t.x.place.as_char;
            if in_line {
                self.keep_marks();
            }
            if in_line && self.blank() {
                self.inlines.clear();
            }
            if let (Some(Block::Table(t)), true) = (self.blocks.last_mut(), in_line) {
                t.x.place.followed = !self.inlines.is_empty() && !matches!(self.inlines.first(), Some(Inline::Break));
            }
            // (A table in the line of the same paragraph is content enough.)
            self.holds &= !self.blocks.iter().any(|b| matches!(b, Block::Table(t) if t.x.place.as_char));
        }
        let alone = self.inlines.is_empty() && !self.marks.is_empty();
        self.inlines.splice(0..0, std::mem::take(&mut self.marks));
        if alone && !self.holds {
            // (Their paragraph takes no room under the table.)
            self.template = Paragraph { style: self.template.style.clone(), space_before: Some(0.0), space_after: Some(0.0), line_height: Some(crate::linefit::NONE), ..Default::default() };
            self.template.x.line_rule = "em".into();
        }
        if self.blocks.is_empty() || !self.inlines.is_empty() || self.holds {
            let mut p = self.template.clone();
            p.inlines = super::merge_runs(std::mem::take(&mut self.inlines));
            self.blocks.push(Block::Paragraph(p));
        }
        self.blocks.extend(self.after);
        self.blocks
    }
}

/// Where the empty line of a paragraph that holds a table stands: the file keeps the places of the lines, and
/// where the next paragraph begins one line below, the line lies under the table, else the table is all there is.
#[derive(Default)]
pub struct LineBelow {
    /// The table's block, and the place and the height of the line.
    last: Option<(usize, i64, i64)>,
}

impl LineBelow {
    /// A paragraph was read into blocks that go behind `before` (`at`: where its first line stands and how high it is).
    pub fn paragraph(&mut self, before: &mut [Block], read: &[Block], at: Option<(i64, i64)>) {
        if let (Some((index, top, line)), Some((next, _))) = (self.last.take(), at) {
            if let Some(Block::Table(t)) = before.get_mut(index) {
                t.x.place.line_below = (next - top - line).abs() < 120;
            }
        }
        self.last = match (read, at) {
            ([Block::Table(t), Block::Paragraph(p)], Some((top, line))) => {
                let high: f32 = t.rows.iter().map(|r| r.height).sum();
                let alone = p.inlines.iter().all(|i| matches!(i, Inline::Field { .. }) || matches!(i, Inline::Text(run) if run.text.is_empty()));
                (t.x.place.anchored && t.x.place.rel_v == "para" && t.wrap.is_empty() && alone && high * UNIT_PT > line as f32 * 1.5).then_some((before.len(), top, line))
            }
            _ => None,
        };
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{Cell, Paragraph, Row, Table};

    #[test]
    fn the_line_of_a_paragraph_that_holds_a_table_is_found() {
        let held = || {
            let mut t = Table { rows: vec![Row { cells: vec![Cell::default()], height: 40.0 }], ..Default::default() };
            (t.x.place.anchored, t.x.place.rel_v) = (true, "para".into());
            vec![Block::Table(t), Block::Paragraph(Paragraph::default())]
        };
        let below = |next: i64| {
            let (mut blocks, mut line) = (Vec::new(), LineBelow::default());
            line.paragraph(&mut blocks, &held(), Some((9000, 1600)));
            blocks.extend(held());
            line.paragraph(&mut blocks, &[Block::Paragraph(Paragraph::default())], Some((next, 1600)));
            matches!(&blocks[0], Block::Table(t) if t.x.place.line_below)
        };
        assert!(below(10600), "the next paragraph begins one line on: the line lies under the table");
        assert!(!below(13000), "it begins where the table ends: there is no line");
    }
}
