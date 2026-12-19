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
    pub sup: bool,
    pub sub: bool,
    /// #rrggbb ("" black).
    pub color: String,
    /// #rrggbb ("" none).
    pub shade: String,
    /// Hollow letters and a shadow: colour, offsets (% of the size).
    pub outline: bool,
    pub shadow: Option<(String, i32, i32)>,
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
            sup: false,
            sub: false,
            color: String::new(),
            shade: String::new(),
            outline: false,
            shadow: None,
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
    pub border_fill: usize,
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
            border_fill: 0,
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
}

#[derive(Debug, Clone, Default)]
pub struct Fill {
    /// Solid fill colour (#rrggbb, "" none).
    pub color: String,
    /// Any side has a visible border line.
    pub borders: bool,
    /// Each side's line: top, right, bottom, left (cellborders.rs).
    pub sides: Vec<String>,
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
    model: Vec<&'static str>,
    /// The HWP style that defines each model style's look.
    bases: Vec<(&'static str, usize)>,
}

impl<'h> Mapper<'h> {
    pub fn new(h: &'h Header) -> Self {
        let model: Vec<&'static str> = h
            .styles
            .iter()
            .enumerate()
            .map(|(i, s)| if i == 0 || s.is_char { "p" } else { style_from_names(&s.name, &s.eng_name).unwrap_or("p") })
            .collect();
        let mut bases: Vec<(&'static str, usize)> = Vec::new();
        for (i, id) in model.iter().enumerate() {
            if !h.styles[i].is_char && !bases.iter().any(|(b, _)| b == id) {
                bases.push((id, i));
            }
        }
        Mapper { h, model, bases }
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
        Marks {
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
            }
            .text(),
            ..Default::default()
        }
    }

    /// The model style of a paragraph: its style's, or a heading from an outline paragraph shape.
    pub fn style_of(&self, style: usize, para_shape: usize) -> &'static str {
        let id = self.model.get(style).copied().unwrap_or("p");
        if id == "p" {
            let ps = self.para_shape(para_shape);
            if ps.head == 1 && ps.level < 6 {
                return ["h1", "h2", "h3", "h4", "h5", "h6"][usize::from(ps.level)];
            }
        }
        id
    }

    /// The marks of text in a character shape, without what its paragraph style already says.
    pub fn marks(&self, char_shape: usize, style: &str, text: &str) -> Marks {
        let slot = slot_of(text);
        let mut m = self.full_marks(char_shape, slot);
        let Some(base) = self.base(style) else { return m };
        let b = self.full_marks(base.chars, slot);
        if m.bold == b.bold {
            m.bold = false;
        }
        if m.italic == b.italic {
            m.italic = false;
        }
        if m.underline == b.underline {
            m.underline.clear();
        }
        if m.strike == b.strike {
            m.strike = false;
        }
        if m.color == b.color {
            m.color.clear();
        }
        if m.highlight == b.highlight {
            m.highlight.clear();
        }
        // The style's font is its Hangul face (the body font); other faces stay on the run.
        if m.font == self.font(&self.char_shape(base.chars), 0) {
            m.font.clear();
        }
        if m.size == b.size {
            m.size = 0.0;
        }
        if m.spacing == b.spacing {
            m.spacing = 0.0;
        }
        if m.effect == b.effect {
            m.effect.clear();
        }
        m
    }

    /// The font a style's lines are measured in (its Hangul font).
    fn style_font(&self, style: &str) -> String {
        self.base(style).map(|s| self.font(&self.char_shape(s.chars), 0)).unwrap_or_default()
    }

    /// Line spacing (%) → the model's multiple of a single line in the style's font.
    fn line_height(&self, ps: &ParaShape, style: &str) -> Option<f32> {
        (ps.line_kind == LineKind::Percent && ps.line > 0).then(|| crate::util::round2(ps.line as f32 / 100.0 / crate::util::word_line(&self.style_font(style))))
    }

    /// A paragraph with the style and the properties of a paragraph shape that differ from it.
    pub fn paragraph(&self, para_shape: usize, style: usize) -> Paragraph {
        let ps = self.para_shape(para_shape);
        let id = self.style_of(style, para_shape);
        let mut p = Paragraph { style: id.to_string(), ..Default::default() };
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
        let differs = |f: fn(&ParaShape) -> i32| base.as_ref().is_none_or(|b| f(b) != f(&ps));
        if differs(|s| s.prev) {
            p.space_before = Some(pt(ps.prev));
        }
        if differs(|s| s.next) {
            p.space_after = Some(pt(ps.next));
        }
        let line = self.line_height(&ps, id);
        if base.as_ref().is_none_or(|b| self.line_height(b, id) != line) {
            p.line_height = line;
        }
        p.keep_with_next = ps.keep_with_next;
        p.keep_lines = ps.keep_lines;
        if ps.head == 2 || ps.head == 3 {
            p.list = Some(ListInfo { ordered: ps.head == 2, level: ps.level.min(8), format: if ps.head == 2 { "decimal".into() } else { "disc".into() }, start: 1, checked: None });
        }
        if let Some(fill) = self.h.fills.get(&ps.border_fill) {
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

    /// Whether a border fill draws lines.
    pub fn has_borders(&self, id: usize) -> bool {
        self.h.fills.get(&id).is_some_and(|f| f.borders)
    }

    /// The body font and the style looks (from the styles the document's paragraphs map to).
    pub fn finish(&self, doc: &mut Document) {
        for (id, index) in &self.bases {
            let style = &self.h.styles[*index];
            let marks = self.full_marks(style.chars, 0);
            let ps = self.para_shape(style.para);
            let mut spec = StyleSpec { id: id.to_string(), ..Default::default() };
            if *id == "p" {
                doc.look.font = marks.font.clone();
                if marks.size > 0.0 {
                    doc.look.font_size = marks.size;
                }
            } else {
                spec.font = marks.font.clone();
                spec.size = marks.size;
            }
            spec.color = marks.color.clone();
            spec.bold = Some(marks.bold);
            spec.italic = Some(marks.italic);
            spec.underline = Some(!marks.underline.is_empty());
            spec.align = ps.align.to_string();
            spec.space_before = Some(crate::util::round2(ps.prev as f32 / PARA_PT));
            spec.space_after = Some(crate::util::round2(ps.next as f32 / PARA_PT));
            spec.line_height = self.line_height(&ps, id);
            doc.styles.push(spec);
        }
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
    page.margin_left = unit_mm(left + gutter);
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
}

impl ParaOut {
    pub fn new(template: Paragraph) -> Self {
        ParaOut { template, inlines: Vec::new(), blocks: Vec::new(), after: Vec::new(), field: None }
    }

    /// The end of a field to fill in: its text is the content control.
    pub fn end_field(&mut self, seen: &mut Vec<String>, marks: &Marks) {
        if let Some((control, from)) = self.field.take() {
            let from = from.min(self.inlines.len());
            crate::wordml::apply_control(control, &mut self.inlines, from, seen, marks);
        }
    }

    pub fn text(&mut self, text: &str, marks: &Marks) {
        super::push_text(&mut self.inlines, text, marks);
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

    /// The paragraph's blocks (an empty paragraph stays when nothing else came out of it).
    pub fn finish(mut self) -> Vec<Block> {
        if self.blocks.is_empty() || !self.inlines.is_empty() {
            let mut p = self.template.clone();
            p.inlines = super::merge_runs(std::mem::take(&mut self.inlines));
            self.blocks.push(Block::Paragraph(p));
        }
        self.blocks.extend(self.after);
        self.blocks
    }
}

/// A table from cells placed on the grid (row, column, row span, column span, blocks, fill).
pub struct CellAt {
    pub row: usize,
    pub col: usize,
    pub rowspan: u32,
    pub colspan: u32,
    pub blocks: Vec<Block>,
    pub shading: String,
    pub valign: String,
    /// Its lines: top, right, bottom, left.
    pub borders: Vec<String>,
    /// Width (HWPUNIT).
    pub width: i64,
}

pub fn table_from_cells(mut cells: Vec<CellAt>, rows: usize, borders: bool) -> Table {
    cells.sort_by_key(|c| (c.row, c.col));
    let rows = rows.max(cells.iter().map(|c| c.row + 1).max().unwrap_or(0));
    let mut table = Table { borders: if borders { "grid".into() } else { "none".into() }, ..Default::default() };
    // Column widths from the cells that span one column.
    let columns = cells.iter().map(|c| c.col + c.colspan.max(1) as usize).max().unwrap_or(0);
    let mut widths = vec![0f32; columns];
    for c in &cells {
        if c.colspan <= 1 && c.width > 0 && c.col < columns {
            widths[c.col] = crate::util::round2(c.width as f32 / UNIT_PT);
        }
    }
    if widths.iter().all(|w| *w > 0.0) {
        table.widths = widths;
    }
    let mut cells = cells.into_iter().peekable();
    for r in 0..rows {
        let mut row = Row::default();
        while let Some(c) = cells.next_if(|c| c.row == r) {
            let mut blocks = c.blocks;
            if blocks.is_empty() {
                blocks.push(Block::para("p", ""));
            }
            row.cells.push(Cell { blocks, colspan: c.colspan.max(1), rowspan: c.rowspan.max(1), shading: c.shading, valign: c.valign, borders: c.borders });
        }
        table.rows.push(row);
    }
    crate::cellborders::from_cells(&mut table);
    table
}
