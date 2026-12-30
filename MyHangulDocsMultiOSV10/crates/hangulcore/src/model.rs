//! The document. Every value means what it means in an HWP 5 file (units are 1/7200 inch, attribute words keep
//! their bits), so a file can be read, changed and written without losing anything the program does not show.

use serde::{Deserialize, Serialize};
use std::sync::Arc;

/// One text position that stands for a control (a table, a picture, a field mark …).
pub const OBJ: char = '\u{FFFC}';
pub const TAB: char = '\t';
pub const LINE: char = '\n';
/// Hyphen, no-break space and fixed-width space have codes of their own in the file.
pub const HYPHEN: char = '\u{AD}';
pub const NBSP: char = '\u{A0}';
pub const FWSP: char = '\u{2007}';

pub const MM: f64 = 7200.0 / 25.4;
pub const NO_COLOR: u32 = 0xFFFF_FFFF;
pub const fn mm(v: i32) -> i32 {
    (v as i64 * 72000 / 254) as i32
}
pub const fn pt(v: i32) -> i32 {
    v * 100
}
/// Colours are 0x00BBGGRR, as in the file.
pub const fn rgb(r: u32, g: u32, b: u32) -> u32 {
    b << 16 | g << 8 | r
}
/// A colour from "#rrggbb".
pub fn color_from(s: &str) -> Option<u32> {
    let h = s.trim().strip_prefix('#')?;
    let v = u32::from_str_radix(h.get(0..6)?, 16).ok()?;
    Some(rgb(v >> 16 & 255, v >> 8 & 255, v & 255))
}
pub fn color_hex(c: u32) -> String {
    format!("#{:02x}{:02x}{:02x}", c & 255, c >> 8 & 255, c >> 16 & 255)
}

#[derive(Clone, Debug, Default)]
pub struct Document {
    pub info: Arc<DocInfo>,
    pub sections: Vec<Section>,
    pub bins: Arc<Vec<Bin>>,
    pub meta: Meta,
    /// Streams of the file that are kept as they were (scripts, document options, XML templates).
    pub extra: Arc<Vec<(String, Vec<u8>)>>,
    /// The lines the file came with, by the number of their paragraph: they hold until the paragraph changes.
    pub lines: Arc<crate::hwp::Segs>,
    /// The version the file was written with (5.1.1.0 = 0x05010100).
    pub version: u32,
}

/// A picture or another file inside the document. A reference to it is its place in the list + 1.
#[derive(Clone, Debug, Default)]
pub struct Bin {
    pub ext: String,
    pub data: Arc<Vec<u8>>,
    /// A file outside the document.
    pub link: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Meta {
    pub title: String,
    pub subject: String,
    pub author: String,
    pub keywords: String,
    pub comments: String,
    pub last_author: String,
    pub date: String,
    /// Seconds since 1970.
    pub created: i64,
    pub modified: i64,
}

#[derive(Clone, Debug, Default)]
pub struct DocInfo {
    /// First numbers: page, footnote, endnote, picture, table, equation.
    pub starts: [u16; 6],
    /// Seven lists of fonts: Hangul, Latin, Hanja, Japanese, other, symbols, user.
    pub fonts: [Vec<Font>; 7],
    pub borders: Vec<BorderFill>,
    pub chars: Vec<CharShape>,
    pub tabs: Vec<TabDef>,
    pub numberings: Vec<Numbering>,
    pub bullets: Vec<Bullet>,
    pub paras: Vec<ParaShape>,
    pub styles: Vec<Style>,
    pub memo_shapes: Vec<Vec<u8>>,
    pub track: Vec<TrackRec>,
    /// Recorded changes; a mark's data is a place in this list + 1.
    pub changes: Vec<Change>,
    /// 0 = this format, 1 = the older version, 2 = Word documents.
    pub compat: u32,
    pub layout_compat: [u32; 5],
    /// Records without a meaning here: (tag, level, data).
    pub other: Vec<Raw>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Raw {
    pub tag: u16,
    pub level: u16,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Change {
    /// 16 inserted, 17 deleted.
    pub kind: u8,
    pub author: String,
    /// Seconds since 1970.
    pub date: i64,
    /// The record of the binary format it was read from.
    pub raw: Vec<u8>,
}
/// An author of a document whose changes are recorded, as the binary format had it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TrackRec {
    pub tag: u16,
    pub data: Vec<u8>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Font {
    pub name: String,
    /// The font to use when this one is missing.
    pub alt: String,
    pub base: String,
    pub panose: Option<[u8; 10]>,
    /// 1 = TrueType, 2 = the format's own old fonts.
    pub kind: u8,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Line {
    /// 0 none, 1 solid, 2 long dash, 3 dots, 4 dash-dot, 5 dash-dot-dot, 6 long dashes, 7 circles, 8 double,
    /// 9 thin-thick, 10 thick-thin, 11 thin-thick-thin, 12 wave, 13 double wave.
    pub kind: u8,
    /// Index into `LINE_WIDTHS`.
    pub width: u8,
    pub color: u32,
}
/// Widths of border lines in millimetres.
pub const LINE_WIDTHS: [f64; 16] = [0.1, 0.12, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5, 0.6, 0.7, 1.0, 1.5, 2.0, 3.0, 4.0, 5.0];
impl Line {
    pub const fn solid(width: u8, color: u32) -> Line {
        Line { kind: 1, width, color }
    }
    /// The width in units.
    pub fn units(&self) -> f64 {
        LINE_WIDTHS[(self.width as usize).min(15)] * MM
    }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct BorderFill {
    /// Bit 0 three-dimensional, 1 shadow, 2-4 the "\" lines, 5-7 the "/" lines, 13 the centre line.
    pub attr: u16,
    /// Left, right, top, bottom.
    pub sides: [Line; 4],
    pub diag: Line,
    pub fill: Fill,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Fill {
    pub solid: Option<Solid>,
    pub grad: Option<Grad>,
    pub image: Option<ImageFill>,
    /// Transparency of the colour, the gradient and the picture (0 = none, 255 = invisible).
    pub alpha: u8,
}
impl Fill {
    pub fn color(c: u32) -> Fill {
        Fill { solid: Some(Solid { back: c, pattern_color: 0, pattern: -1 }), ..Default::default() }
    }
    pub fn is_none(&self) -> bool {
        self.solid.is_none() && self.grad.is_none() && self.image.is_none()
    }
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Solid {
    pub back: u32,
    pub pattern_color: u32,
    /// -1 none, 0 horizontal, 1 vertical, 2 "\", 3 "/", 4 cross, 5 diagonal cross.
    pub pattern: i32,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Grad {
    /// 1 straight, 2 circle, 3 cone, 4 square.
    pub kind: u8,
    pub angle: i32,
    pub cx: i32,
    pub cy: i32,
    pub blur: i32,
    pub center: u8,
    pub colors: Vec<u32>,
    pub stops: Vec<i32>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ImageFill {
    /// 0 tiled … 5 stretched, 6 centre …
    pub mode: u8,
    pub bright: i8,
    pub contrast: i8,
    pub effect: u8,
    pub bin: u16,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct CharShape {
    pub fonts: [u16; 7],
    pub ratio: [u8; 7],
    pub spacing: [i8; 7],
    pub rel: [u8; 7],
    pub offset: [i8; 7],
    pub size: i32,
    pub attr: u32,
    pub shadow_x: i8,
    pub shadow_y: i8,
    pub color: u32,
    pub under_color: u32,
    pub shade: u32,
    pub shadow_color: u32,
    pub border: u16,
    pub strike_color: u32,
}
impl Default for CharShape {
    fn default() -> Self {
        CharShape {
            fonts: [0; 7], ratio: [100; 7], spacing: [0; 7], rel: [100; 7], offset: [0; 7], size: 1000, attr: 0,
            shadow_x: 10, shadow_y: 10, color: 0, under_color: 0, shade: NO_COLOR, shadow_color: 0xC0C0C0, border: 2, strike_color: 0,
        }
    }
}
/// Reads and sets a run of bits in an attribute word.
pub const fn bits(v: u32, at: u32, n: u32) -> u32 {
    v >> at & ((1 << n) - 1)
}
pub fn set_bits(v: &mut u32, at: u32, n: u32, x: u32) {
    let m = ((1u32 << n) - 1) << at;
    *v = *v & !m | (x << at) & m;
}
macro_rules! word_bits { ($field:ident; $($get:ident $set:ident $at:literal $n:literal),* $(,)?) => { $(
    pub fn $get(&self) -> u32 { bits(self.$field, $at, $n) }
    pub fn $set(&mut self, x: u32) { set_bits(&mut self.$field, $at, $n, x) }
)* } }
impl CharShape {
    word_bits! { attr;
        italic set_italic 0 1, bold set_bold 1 1,
        // 0 none, 1 below, 3 above; the line's look (0 solid …).
        under set_under 2 2, under_kind set_under_kind 4 4,
        // 0 none, 1 solid, 2 dots, 3 thick, 4 dashes, 5 dash-dot, 6 dash-dot-dot.
        outline set_outline 8 3, shadow set_shadow 11 2, emboss set_emboss 13 1, engrave set_engrave 14 1,
        sup set_sup 15 1, sub set_sub 16 1, strike set_strike 18 3, emph set_emph 21 4, font_space set_font_space 25 1,
        strike_kind set_strike_kind 26 4, kern set_kern 30 1,
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ParaShape {
    pub attr1: u32,
    /// Margins and spaces are stored doubled.
    pub left: i32,
    pub right: i32,
    pub indent: i32,
    pub before: i32,
    pub after: i32,
    pub tab: u16,
    pub numbering: u16,
    pub border: u16,
    /// Space between the border and the text: left, right, top, bottom.
    pub pad: [i16; 4],
    pub attr2: u32,
    /// Bits 0-4: 0 per cent, 1 fixed, 2 space between lines, 3 at least.
    pub attr3: u32,
    pub spacing: i32,
}
impl Default for ParaShape {
    fn default() -> Self {
        // Justified, breaks Latin at words and Hangul at letters, snaps to the grid, widow control off.
        ParaShape { attr1: 0x180, left: 0, right: 0, indent: 0, before: 0, after: 0, tab: 0, numbering: 0, border: 2, pad: [0; 4], attr2: 0, attr3: 0, spacing: 160 }
    }
}
impl ParaShape {
    word_bits! { attr1;
        // 0 justify, 1 left, 2 right, 3 centre, 4 distribute, 5 divide.
        align set_align 2 3,
        // Latin: 0 word, 1 hyphen, 2 letter. Hangul: 0 word (eojeol), 1 letter.
        latin_break set_latin_break 5 2, hangul_break set_hangul_break 7 1, grid set_grid 8 1, squeeze set_squeeze 9 7,
        widow set_widow 16 1, keep_next set_keep_next 17 1, keep_lines set_keep_lines 18 1, page_before set_page_before 19 1,
        valign set_valign 20 2, font_height set_font_height 22 1,
        // 0 none, 1 outline, 2 number, 3 bullet; the level counts from 0.
        head set_head 23 2, level set_level 25 3, join_border set_join_border 28 1, border_margin set_border_margin 29 1,
        tail set_tail 30 1,
    }
    word_bits! { attr2; one_line set_one_line 0 2, auto_latin set_auto_latin 4 1, auto_digit set_auto_digit 5 1 }
    word_bits! { attr3; spacing_kind set_spacing_kind 0 5 }
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TabDef {
    /// Bit 0: an automatic tab at the left end of the paragraph; bit 1: at the right end.
    pub attr: u32,
    pub tabs: Vec<TabStop>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TabStop {
    pub at: i32,
    /// 0 left, 1 right, 2 centre, 3 decimal.
    pub kind: u8,
    /// Line kind of the leader.
    pub leader: u8,
}

/// The look of a paragraph's number or bullet.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct HeadLook {
    /// Bits 0-1 alignment, 2 as wide as the number, 3 outdent, 4 the distance is relative.
    pub attr: u32,
    pub width_adjust: i16,
    pub distance: i16,
    pub cs: u32,
}
impl Default for HeadLook {
    fn default() -> Self {
        HeadLook { attr: 0x0C, width_adjust: 0, distance: 50, cs: NO_COLOR }
    }
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Level {
    pub look: HeadLook,
    /// "^1." — ^n is the number of level n. The number format is in `look.attr` bits 5-8.
    pub format: String,
    pub start: u32,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Numbering {
    pub start: u16,
    pub levels: Vec<Level>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Bullet {
    pub look: HeadLook,
    pub ch: u32,
    pub image: Option<ImageFill>,
    pub check: u32,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Style {
    pub name: String,
    pub name_en: String,
    /// 0 paragraph, 1 character.
    pub kind: u8,
    pub next: u8,
    pub lang: u16,
    pub ps: u16,
    pub cs: u16,
}

// ---------------------------------------------------------------------------------------------------------------

#[derive(Clone, Debug, Default)]
pub struct Section {
    pub def: SectionDef,
    /// The columns the section starts with.
    pub cols: ColumnDef,
    pub paras: Vec<Arc<Para>>,
    pub memos: Vec<Memo>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Memo {
    pub id: u32,
    pub author: String,
    pub date: String,
    pub paras: Vec<Arc<Para>>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct SectionDef {
    /// Bits 0 no header, 1 no footer, 2 no master page, 3 no border, 4 no background, 5 no page number,
    /// 8 the border on the first page only, 9 the background too, 16-17 text direction, 20-21 page number starts at.
    pub attr: u32,
    pub col_gap: i16,
    pub grid_v: u16,
    pub grid_h: u16,
    pub tab: i32,
    pub numbering: u16,
    /// First numbers of the section, 0 = goes on: page, picture, table, equation.
    pub starts: [u16; 4],
    pub lang: u16,
    pub page: PageDef,
    pub footnote: NoteShape,
    pub endnote: NoteShape,
    /// Both pages, even pages, odd pages.
    pub borders: [PageBorder; 3],
    #[serde(skip)]
    pub masters: Vec<Master>,
}
impl Default for SectionDef {
    fn default() -> Self {
        SectionDef {
            attr: 0, col_gap: 1134, grid_v: 0, grid_h: 0, tab: 8000, numbering: 1, starts: [0; 4], lang: 0,
            page: PageDef::default(), footnote: NoteShape::default(), endnote: NoteShape::endnote(), borders: Default::default(), masters: vec![],
        }
    }
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Master {
    /// 0 both, 1 even, 2 odd, 3 last page, 4 a given page.
    pub apply: u8,
    pub page: u16,
    /// Shown together with the others of the page instead of in their place.
    pub over: bool,
    pub w: i32,
    pub h: i32,
    pub paras: Vec<Arc<Para>>,
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PageDef {
    pub w: i32,
    pub h: i32,
    pub left: i32,
    pub right: i32,
    pub top: i32,
    pub bottom: i32,
    pub header: i32,
    pub footer: i32,
    pub gutter: i32,
    /// Bit 0 landscape, 1-2 binding: 0 one side, 1 facing pages, 2 at the top.
    pub attr: u32,
}
impl Default for PageDef {
    fn default() -> Self {
        PageDef { w: 59528, h: 84188, left: 8504, right: 8504, top: 5668, bottom: 4252, header: 4252, footer: 4252, gutter: 0, attr: 0 }
    }
}
impl PageDef {
    /// Width and height as printed.
    pub fn size(&self) -> (i32, i32) {
        if self.attr & 1 == 1 { (self.h, self.w) } else { (self.w, self.h) }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct NoteShape {
    /// Bits 0-7 number format, 8-9 place, 10-11 numbering (0 goes on, 1 each section, 2 each page), 12 superscript, 13 right after the text.
    pub attr: u32,
    pub user: u16,
    pub before: u16,
    pub after: u16,
    pub start: u16,
    /// -1 = a third of the column.
    pub line_len: i32,
    pub gap_above: u16,
    pub gap_below: u16,
    pub gap_between: u16,
    pub line: Line,
}
impl Default for NoteShape {
    fn default() -> Self {
        NoteShape { attr: 0, user: 0, before: 0, after: b')' as u16, start: 1, line_len: -1, gap_above: 850, gap_below: 567, gap_between: 283, line: Line::solid(1, 0) }
    }
}
impl NoteShape {
    pub fn endnote() -> Self {
        NoteShape { line_len: 14692344, gap_between: 0, ..Default::default() }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PageBorder {
    /// Bit 0: 0 = measured from the paper, 1 = from the text area; 1 header inside, 2 footer inside; 3-4 what is filled: paper, page, border.
    pub attr: u32,
    pub gap: [i16; 4],
    pub border: u16,
}
impl Default for PageBorder {
    fn default() -> Self {
        PageBorder { attr: 1, gap: [1417; 4], border: 1 }
    }
}
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ColumnDef {
    /// Bits 0-1 kind (0 normal, 1 balanced, 2 parallel), 2-9 count, 10-11 direction (0 left, 1 right, 2 facing), 12 same width.
    pub attr: u32,
    pub gap: i16,
    /// (width, gap) of each column, in 1/32768 of the whole width.
    pub widths: Vec<(u16, u16)>,
    pub line: Line,
}
impl Default for ColumnDef {
    fn default() -> Self {
        ColumnDef { attr: 1 << 2 | 1 << 12, gap: 0, widths: vec![], line: Line::default() }
    }
}
impl ColumnDef {
    word_bits! { attr; kind set_kind 0 2, count set_count 2 8, dir set_dir 10 2, same set_same 12 1 }
}

// ---------------------------------------------------------------------------------------------------------------

/// One position of a paragraph: the character and its look.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Unit {
    pub c: char,
    pub cs: u32,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Para {
    pub text: Vec<Unit>,
    /// The controls, in the order of the `OBJ` characters of the text.
    pub ctrls: Vec<Ctrl>,
    pub ps: u16,
    pub style: u8,
    /// Bits: 1 new section, 2 new columns, 4 new page, 8 new column.
    pub brk: u8,
    /// The look of the end mark: what is typed into an empty paragraph.
    pub end_cs: u32,
    /// Marked stretches (highlighter, recorded changes).
    pub marks: Vec<Mark>,
    /// Lines as the file had them; only written, never trusted.
    pub rev: u64,
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Mark {
    pub from: usize,
    pub to: usize,
    /// 2 highlighter (data = colour), 16 inserted, 17 deleted, others as in the file.
    pub kind: u8,
    pub data: u32,
}
/// A new number for a paragraph that has changed; layouts are kept by it.
pub fn next_rev() -> u64 {
    use std::sync::atomic::{AtomicU64, Ordering};
    static REV: AtomicU64 = AtomicU64::new(1);
    REV.fetch_add(1, Ordering::Relaxed)
}
impl DocInfo {
    /// Who recorded the changes, each once.
    pub fn change_authors(&self) -> Vec<&str> {
        let mut v: Vec<&str> = vec![];
        for c in &self.changes {
            if !v.contains(&c.author.as_str()) {
                v.push(&c.author);
            }
        }
        v
    }
}
impl Para {
    pub fn new(ps: u16, cs: u32) -> Para {
        Para { ps, end_cs: cs, rev: next_rev(), ..Default::default() }
    }
    pub fn with(text: &str, ps: u16, cs: u32) -> Para {
        let mut p = Para::new(ps, cs);
        p.push_str(text, cs);
        p
    }
    pub fn push_str(&mut self, s: &str, cs: u32) {
        self.text.extend(s.chars().filter(|c| *c != OBJ && *c != '\r').map(|c| Unit { c, cs }));
    }
    pub fn push_ctrl(&mut self, c: Ctrl, cs: u32) {
        self.text.push(Unit { c: OBJ, cs });
        self.ctrls.push(c);
    }
    pub fn len(&self) -> usize {
        self.text.len()
    }
    pub fn is_empty(&self) -> bool {
        self.text.is_empty()
    }
    /// The number of controls before `at`: the index of the control at `at` when there is one.
    pub fn ctrl_index(&self, at: usize) -> usize {
        self.text[..at.min(self.text.len())].iter().filter(|u| u.c == OBJ).count()
    }
    pub fn ctrl_at(&self, at: usize) -> Option<&Ctrl> {
        (self.text.get(at)?.c == OBJ).then(|| self.ctrls.get(self.ctrl_index(at))).flatten()
    }
    /// Where control `n` stands in the text.
    pub fn ctrl_pos(&self, n: usize) -> usize {
        self.text.iter().enumerate().filter(|(_, u)| u.c == OBJ).nth(n).map_or(self.text.len(), |(i, _)| i)
    }
    pub fn cs_at(&self, at: usize) -> u32 {
        self.text.get(at).map_or(self.end_cs, |u| u.cs)
    }
    /// The words only: tabs and line breaks stay, controls go.
    pub fn plain(&self) -> String {
        self.text.iter().filter(|u| u.c != OBJ).map(|u| match u.c { HYPHEN => '-', NBSP | FWSP => ' ', c => c }).collect()
    }
}

#[derive(Clone, Debug, PartialEq)]
pub enum Ctrl {
    Table(Box<Table>),
    Shape(Box<Shape>),
    Equation(Box<Equation>),
    Columns(ColumnDef),
    /// A header (or footer) for 0 both, 1 even, 2 odd pages.
    Header { foot: bool, apply: u8, paras: Vec<Arc<Para>> },
    Note { end: bool, num: u16, paras: Vec<Arc<Para>> },
    /// A number that counts by itself. kind: 0 page, 1 footnote, 2 endnote, 3 picture, 4 table, 5 equation, 6 all pages.
    AutoNum { kind: u8, fmt: u8, sup: bool, num: u16, before: u16, after: u16 },
    NewNum { kind: u8, num: u16 },
    /// Bits: 0 header, 1 footer, 2 master page, 3 border, 4 background, 5 page number.
    PageHide(u32),
    /// Where the page number stands: format, place (0 none, 1-3 top, 4-6 bottom, 7-10 outside/inside), the marks around it.
    PageNum { fmt: u8, pos: u8, user: u16, before: u16, after: u16, dash: u16 },
    /// Numbers start on 0 both, 1 even, 2 odd pages.
    PageOdd(u32),
    Bookmark(String),
    IndexMark(String, String),
    /// Letters on top of each other: the letters, the frame (0 none, 1 circle, 2 black circle, 3 square, 4 black square …), size, spread.
    Overlap { text: String, frame: u8, size: i8, spread: u8, css: Vec<u32> },
    /// A note above (0) or below (1) a word.
    Ruby { base: String, note: String, pos: u8, ratio: u8, style: u16, align: u8 },
    Hidden(Vec<Arc<Para>>),
    Field(Field),
    FieldEnd(u32),
    Form(Box<Form>),
    /// Kept as read: the id, the control's data, and the records below it.
    Unknown { id: u32, data: Vec<u8>, recs: Vec<Raw> },
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Field {
    /// "%hlk" hyperlink, "%clk" press-here, "%dte" date, "%smr" summary, "%%me" memo, "%fmu" formula, "%mmg" mail merge, "%xrf" cross reference …
    pub kind: String,
    pub attr: u32,
    pub extra: u8,
    pub command: String,
    pub id: u32,
    /// The name (press-here fields) and the memo's number.
    pub name: String,
    pub memo: u32,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct ObjCommon {
    pub attr: u32,
    pub y: i32,
    pub x: i32,
    pub w: i32,
    pub h: i32,
    pub z: i32,
    /// Left, right, top, bottom.
    pub margin: [i16; 4],
    pub id: u32,
    pub no_split: i32,
    pub desc: String,
}
impl ObjCommon {
    word_bits! { attr;
        inline set_inline 0 1, affects_line set_affects_line 2 1,
        // 0 paper, 1 page, 2 paragraph.
        vrel set_vrel 3 2, valign set_valign 5 3,
        // 0 paper, 1 page, 2 column, 3 paragraph.
        hrel set_hrel 8 2, halign set_halign 10 3, inside set_inside 13 1, overlap set_overlap 14 1,
        wcrit set_wcrit 15 3, hcrit set_hcrit 18 2, protect set_protect 20 1,
        // 0 square, 1 above and below, 2 behind the text, 3 in front of the text, 4 tight, 5 through.
        wrap set_wrap 21 3, side set_side 24 2, number set_number 26 3,
    }
    /// A size in units, in line with the text.
    pub fn inline_of(w: i32, h: i32) -> ObjCommon {
        let mut c = ObjCommon { w, h, id: next_rev() as u32 ^ 0x4000_0000, ..Default::default() };
        c.set_inline(1);
        c.set_vrel(2);
        c.set_hrel(3);
        c.set_wcrit(4);
        c.set_hcrit(2);
        c.set_wrap(1);
        c
    }
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Caption {
    /// 0 left, 1 right, 2 top, 3 bottom.
    pub side: u8,
    pub full: bool,
    pub width: i32,
    pub gap: i16,
    pub max: i32,
    pub paras: Vec<Arc<Para>>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Table {
    pub common: ObjCommon,
    /// Bits 0-1: at the end of the page 0 stays whole, 1 splits between rows, 2 splits inside cells too; 2: repeat the title row.
    pub attr: u32,
    pub rows: u16,
    pub cols: u16,
    pub gap: i16,
    pub pad: [i16; 4],
    pub border: u16,
    pub zones: Vec<Zone>,
    /// By row, then column.
    pub cells: Vec<Cell>,
    pub caption: Option<Caption>,
}
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Zone {
    pub c0: u16,
    pub r0: u16,
    pub c1: u16,
    pub r1: u16,
    pub border: u16,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Cell {
    /// Bits 0-2 text direction (1 = vertical), 3-4 line break, 5-6 vertical place (0 top, 1 centre, 2 bottom), 16 own margins, 17 protected, 18 title cell, 19 editable in form mode.
    pub attr: u32,
    pub col: u16,
    pub row: u16,
    pub cs: u16,
    pub rs: u16,
    pub w: i32,
    pub h: i32,
    pub pad: [i16; 4],
    pub border: u16,
    pub name: String,
    pub paras: Vec<Arc<Para>>,
}
impl Cell {
    // `wrap`: 1 = every line stays one row, its letters move closer.
    word_bits! { attr; vertical set_vertical 0 3, wrap set_wrap 3 2, valign set_valign 5 2, own_pad set_own_pad 16 1, protect set_protect 17 1, title set_title 18 1, editable set_editable 19 1 }
}
impl Table {
    /// The cell that covers a grid place.
    pub fn at(&self, row: u16, col: u16) -> Option<usize> {
        self.cells.iter().position(|c| c.row <= row && row < c.row + c.rs && c.col <= col && col < c.col + c.cs)
    }
    pub fn split(&self) -> u32 {
        bits(self.attr, 0, 2)
    }
    pub fn repeat(&self) -> bool {
        self.attr & 4 != 0
    }
    /// Widths of the columns, worked out from the cells.
    pub fn col_widths(&self) -> Vec<i32> {
        spans(self.cols as usize, self.cells.iter().map(|c| (c.col as usize, c.cs as usize, c.w)), self.common.w)
    }
    /// Least heights of the rows.
    pub fn row_heights(&self) -> Vec<i32> {
        spans(self.rows as usize, self.cells.iter().map(|c| (c.row as usize, c.rs as usize, c.h)), 0)
    }
    /// The space inside a cell: left, right, top, bottom.
    pub fn pad_of(&self, c: &Cell) -> [i32; 4] {
        let p = if c.own_pad() == 1 { c.pad } else { self.pad };
        p.map(|v| v as i32)
    }
    pub fn sort_cells(&mut self) {
        self.cells.sort_by_key(|c| (c.row, c.col));
    }
}
/// Sizes along one direction from cells that may span several: single cells first, then the spans by length.
fn spans(n: usize, cells: impl Iterator<Item = (usize, usize, i32)>, total: i32) -> Vec<i32> {
    let mut size = vec![-1i32; n];
    let mut list: Vec<_> = cells.collect();
    list.sort_by_key(|c| c.1);
    for (at, span, w) in &list {
        let range = *at..(*at + *span).min(n);
        if *span == 1 {
            if let Some(s) = size.get_mut(*at) {
                *s = (*s).max(*w);
            }
            continue;
        }
        let known: i32 = range.clone().filter(|i| size[*i] >= 0).map(|i| size[i]).sum();
        let open: Vec<usize> = range.clone().filter(|i| size[*i] < 0).collect();
        if !open.is_empty() {
            let each = (w - known).max(0) / open.len() as i32;
            for (k, i) in open.iter().enumerate() {
                size[*i] = if k + 1 == open.len() { (w - known - each * k as i32).max(0) } else { each };
            }
        }
    }
    let missing = size.iter().filter(|s| **s < 0).count() as i32;
    if missing > 0 {
        let known: i32 = size.iter().filter(|s| **s >= 0).sum();
        let each = ((total - known) / missing).max(0);
        size.iter_mut().filter(|s| **s < 0).for_each(|s| *s = each);
    }
    size
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Shape {
    pub common: ObjCommon,
    pub comp: Comp,
    pub caption: Option<Caption>,
}
/// A drawn object, or a part of a group.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Comp {
    pub x: i32,
    pub y: i32,
    pub level: u16,
    pub ver: u16,
    /// The size it was drawn at, and the size now.
    pub ow: i32,
    pub oh: i32,
    pub w: i32,
    pub h: i32,
    /// Bit 0 turned left to right, 1 upside down.
    pub flip: u32,
    pub angle: i16,
    pub cx: i32,
    pub cy: i32,
    pub trans: [f64; 6],
    /// Pairs of a scaling and a rotation.
    pub mats: Vec<([f64; 6], [f64; 6])>,
    pub line: DrawLine,
    pub fill: Fill,
    pub shadow: Shadow,
    pub geom: Geom,
    pub text: Option<Box<TextBox>>,
    pub link: Option<String>,
}
pub const IDENTITY: [f64; 6] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct DrawLine {
    pub color: u32,
    pub width: i32,
    /// Bits 0-5 kind (0 none, 1 solid, 2 dashes …), 6-9 end shape, 10-15 start arrow, 16-21 end arrow, 22-25 start size, 26-29 end size, 30 start filled, 31 end filled.
    pub attr: u32,
    pub outline: u8,
}
impl DrawLine {
    word_bits! { attr; kind set_kind 0 6, start set_start 10 6, end set_end 16 6, start_size set_start_size 22 4, end_size set_end_size 26 4 }
}
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Shadow {
    pub kind: u32,
    pub color: u32,
    pub x: i32,
    pub y: i32,
    pub alpha: u8,
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct TextBox {
    /// Bits as in a cell: 0-2 direction, 5-6 vertical place.
    pub attr: u32,
    pub pad: [i16; 4],
    pub max: i32,
    pub name: String,
    pub paras: Vec<Arc<Para>>,
}
#[derive(Clone, Debug, PartialEq)]
pub enum Geom {
    Line { a: (i32, i32), b: (i32, i32), attr: u16 },
    /// Corners in per cent (50 = a half circle).
    Rect { round: u8, pts: [(i32, i32); 4] },
    /// attr bit 0 changed interval, 1 is an arc, 2-9 kind of arc.
    Ellipse { attr: u32, c: (i32, i32), a: (i32, i32), b: (i32, i32), s: (i32, i32), e: (i32, i32), s2: (i32, i32), e2: (i32, i32) },
    /// 0 open, 1 pie, 2 chord.
    Arc { kind: u8, c: (i32, i32), a: (i32, i32), b: (i32, i32) },
    Polygon(Vec<(i32, i32)>),
    /// Points and, for each stretch, 0 = straight, 1 = curve.
    Curve(Vec<(i32, i32)>, Vec<u8>),
    Picture(Box<Picture>),
    Ole { bin: u16, w: i32, h: i32, attr: u32, line: DrawLine, chart: Option<Box<Chart>> },
    Group(Vec<Comp>),
    TextArt(Box<TextArt>),
    Unknown { id: u32, recs: Vec<Raw> },
}
impl Default for Geom {
    fn default() -> Self {
        Geom::Rect { round: 0, pts: [(0, 0); 4] }
    }
}
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Picture {
    pub line_color: u32,
    pub line_width: i32,
    pub line_attr: u32,
    pub pts: [(i32, i32); 4],
    /// Left, top, right, bottom.
    pub crop: [i32; 4],
    pub pad: [i16; 4],
    pub bright: i8,
    pub contrast: i8,
    /// 0 as it is, 1 grey, 2 black and white.
    pub effect: u8,
    pub bin: u16,
    pub alpha: u8,
    pub id: u32,
    /// The picture's own size.
    pub size: (i32, i32),
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct TextArt {
    pub text: String,
    pub font: String,
    pub style: String,
    /// Shape of the outline (0 plain …).
    pub shape: u32,
    pub line_space: i32,
    pub char_space: i32,
    pub align: u32,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Chart {
    /// bar, hbar, stacked, line, area, pie, donut, scatter, radar.
    pub kind: String,
    pub title: String,
    pub cats: Vec<String>,
    pub series: Vec<(String, Vec<f64>)>,
    /// right, bottom, top, none.
    pub legend: String,
    pub labels: bool,
    pub colors: Vec<String>,
}
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Equation {
    pub common: ObjCommon,
    pub attr: u32,
    pub script: String,
    pub size: i32,
    pub color: u32,
    pub baseline: i16,
    pub version: String,
    pub font: String,
    #[serde(skip)]
    pub caption: Option<Caption>,
}
/// A form object: "pbt" button, "cbt" check box, "rbt" radio button, "cbx" combo box, "edt" text field.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Form {
    pub common: ObjCommon,
    pub kind: String,
    /// The properties as the file writes them.
    pub props: Vec<(String, String, String)>,
}
impl Form {
    pub fn get(&self, name: &str) -> &str {
        self.props.iter().find(|p| p.0 == name).map_or("", |p| &p.2)
    }
    pub fn set(&mut self, name: &str, ty: &str, value: &str) {
        match self.props.iter_mut().find(|p| p.0 == name) {
            Some(p) => p.2 = value.into(),
            None => self.props.push((name.into(), ty.into(), value.into())),
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------

impl Ctrl {
    pub fn common(&self) -> Option<&ObjCommon> {
        match self {
            Ctrl::Table(t) => Some(&t.common),
            Ctrl::Shape(s) => Some(&s.common),
            Ctrl::Equation(e) => Some(&e.common),
            Ctrl::Form(f) => Some(&f.common),
            _ => None,
        }
    }
    pub fn common_mut(&mut self) -> Option<&mut ObjCommon> {
        match self {
            Ctrl::Table(t) => Some(&mut t.common),
            Ctrl::Shape(s) => Some(&mut s.common),
            Ctrl::Equation(e) => Some(&mut e.common),
            Ctrl::Form(f) => Some(&mut f.common),
            _ => None,
        }
    }
    pub fn caption(&self) -> Option<&Caption> {
        match self {
            Ctrl::Table(t) => t.caption.as_ref(),
            Ctrl::Shape(s) => s.caption.as_ref(),
            Ctrl::Equation(e) => e.caption.as_ref(),
            _ => None,
        }
    }
    pub fn caption_mut(&mut self) -> Option<&mut Option<Caption>> {
        match self {
            Ctrl::Table(t) => Some(&mut t.caption),
            Ctrl::Shape(s) => Some(&mut s.caption),
            Ctrl::Equation(e) => Some(&mut e.caption),
            _ => None,
        }
    }
    /// The lists of paragraphs inside. Tables: the cells; objects: 0 the text; `CAPTION` is the caption.
    pub fn list(&self, n: usize) -> Option<&Vec<Arc<Para>>> {
        if n == CAPTION {
            return self.caption().map(|c| &c.paras);
        }
        match self {
            Ctrl::Table(t) => t.cells.get(n).map(|c| &c.paras),
            Ctrl::Shape(s) => comp_list(&s.comp, n, &mut 0),
            Ctrl::Header { paras, .. } | Ctrl::Note { paras, .. } | Ctrl::Hidden(paras) => (n == 0).then_some(paras),
            _ => None,
        }
    }
    pub fn list_mut(&mut self, n: usize) -> Option<&mut Vec<Arc<Para>>> {
        if n == CAPTION {
            return self.caption_mut()?.as_mut().map(|c| &mut c.paras);
        }
        match self {
            Ctrl::Table(t) => t.cells.get_mut(n).map(|c| &mut c.paras),
            Ctrl::Shape(s) => comp_list_mut(&mut s.comp, n, &mut 0),
            Ctrl::Header { paras, .. } | Ctrl::Note { paras, .. } | Ctrl::Hidden(paras) => (n == 0).then_some(paras),
            _ => None,
        }
    }
    /// The numbers of the lists there are.
    pub fn lists(&self) -> Vec<usize> {
        let mut v: Vec<usize> = match self {
            Ctrl::Table(t) => (0..t.cells.len()).collect(),
            Ctrl::Shape(s) => (0..count_lists(&s.comp)).collect(),
            Ctrl::Header { .. } | Ctrl::Note { .. } | Ctrl::Hidden(_) => vec![0],
            _ => vec![],
        };
        if self.caption().is_some() {
            v.push(CAPTION);
        }
        v
    }
}
/// The list number of a caption.
pub const CAPTION: usize = 65535;

fn count_lists(c: &Comp) -> usize {
    c.text.is_some() as usize + if let Geom::Group(g) = &c.geom { g.iter().map(count_lists).sum() } else { 0 }
}
fn comp_list<'a>(c: &'a Comp, n: usize, at: &mut usize) -> Option<&'a Vec<Arc<Para>>> {
    if let Some(t) = &c.text {
        if *at == n {
            return Some(&t.paras);
        }
        *at += 1;
    }
    if let Geom::Group(g) = &c.geom {
        for part in g {
            if let Some(v) = comp_list(part, n, at) {
                return Some(v);
            }
        }
    }
    None
}
fn comp_list_mut<'a>(c: &'a mut Comp, n: usize, at: &mut usize) -> Option<&'a mut Vec<Arc<Para>>> {
    if let Some(t) = &mut c.text {
        if *at == n {
            return Some(&mut t.paras);
        }
        *at += 1;
    }
    if let Geom::Group(g) = &mut c.geom {
        for part in g {
            if let Some(v) = comp_list_mut(part, n, at) {
                return Some(v);
            }
        }
    }
    None
}

/// Finds a value in a list, adding it when it is new: its index.
pub fn intern<T: PartialEq>(list: &mut Vec<T>, v: T) -> usize {
    list.iter().position(|x| *x == v).unwrap_or_else(|| {
        list.push(v);
        list.len() - 1
    })
}

impl DocInfo {
    pub fn cs(&self, id: u32) -> &CharShape {
        self.chars.get(id as usize).or(self.chars.first()).unwrap_or(&FALLBACK_CS)
    }
    pub fn ps(&self, id: u16) -> &ParaShape {
        self.paras.get(id as usize).or(self.paras.first()).unwrap_or(&FALLBACK_PS)
    }
    /// The border and fill with number `id` (they count from 1).
    pub fn border(&self, id: u16) -> Option<&BorderFill> {
        self.borders.get((id as usize).checked_sub(1)?)
    }
    pub fn font_id(&mut self, lang: usize, name: &str) -> u16 {
        let list = &mut self.fonts[lang];
        list.iter().position(|f| f.name == name).unwrap_or_else(|| {
            list.push(Font { name: name.into(), kind: 1, ..Default::default() });
            list.len() - 1
        }) as u16
    }
    pub fn font_name(&self, lang: usize, id: u16) -> &str {
        self.fonts[lang].get(id as usize).map_or("", |f| &f.name)
    }
}
static FALLBACK_CS: CharShape = CharShape {
    fonts: [0; 7], ratio: [100; 7], spacing: [0; 7], rel: [100; 7], offset: [0; 7], size: 1000, attr: 0,
    shadow_x: 10, shadow_y: 10, color: 0, under_color: 0, shade: NO_COLOR, shadow_color: 0xC0C0C0, border: 0, strike_color: 0,
};
static FALLBACK_PS: ParaShape =
    ParaShape { attr1: 0x180, left: 0, right: 0, indent: 0, before: 0, after: 0, tab: 0, numbering: 0, border: 0, pad: [0; 4], attr2: 0, attr3: 0, spacing: 160 };

/// Which of the seven font lists a character uses.
pub fn lang_of(c: char) -> usize {
    match c as u32 {
        0x1100..=0x11FF | 0x3130..=0x318F | 0xA960..=0xA97F | 0xAC00..=0xD7FF => 0,
        0x20..=0x7E | 0xA0..=0x24F | 0x2C60..=0x2C7F => 1,
        0x2E80..=0x2FDF | 0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0xF900..=0xFAFF | 0x20000..=0x3FFFF => 2,
        0x3040..=0x30FF | 0x31F0..=0x31FF | 0xFF66..=0xFF9F => 3,
        0x250..=0x1FFF => 4,
        0xE000..=0xF8FF => 6,
        _ => 5,
    }
}

/// Walks every paragraph, also inside controls.
pub fn walk<'a>(paras: &'a [Arc<Para>], f: &mut dyn FnMut(&'a Para)) {
    for p in paras {
        f(p);
        for c in &p.ctrls {
            for n in c.lists() {
                if let Some(list) = c.list(n) {
                    walk(list, f);
                }
            }
        }
    }
}
/// Walks every paragraph and lets it be changed.
pub fn walk_mut(paras: &mut [Arc<Para>], f: &mut dyn FnMut(&mut Para)) {
    for p in paras {
        let p = Arc::make_mut(p);
        f(p);
        for c in &mut p.ctrls {
            for n in c.lists() {
                if let Some(list) = c.list_mut(n) {
                    walk_mut(list, f);
                }
            }
        }
    }
}
impl Document {
    pub fn info_mut(&mut self) -> &mut DocInfo {
        Arc::make_mut(&mut self.info)
    }
    pub fn walk<'a>(&'a self, f: &mut dyn FnMut(&'a Para)) {
        for s in &self.sections {
            walk(&s.paras, f);
            for m in &s.def.masters {
                walk(&m.paras, f);
            }
            for m in &s.memos {
                walk(&m.paras, f);
            }
        }
    }
    pub fn add_bin(&mut self, ext: &str, data: Vec<u8>) -> u16 {
        let bins = Arc::make_mut(&mut self.bins);
        if let Some(i) = bins.iter().position(|b| *b.data == data) {
            return i as u16 + 1;
        }
        bins.push(Bin { ext: ext.to_lowercase(), data: Arc::new(data), link: None });
        bins.len() as u16
    }
    pub fn bin(&self, id: u16) -> Option<&Bin> {
        self.bins.get((id as usize).checked_sub(1)?)
    }
    pub fn cs_id(&mut self, cs: CharShape) -> u32 {
        intern(&mut self.info_mut().chars, cs) as u32
    }
    pub fn ps_id(&mut self, ps: ParaShape) -> u16 {
        intern(&mut self.info_mut().paras, ps) as u16
    }
    pub fn border_id(&mut self, b: BorderFill) -> u16 {
        intern(&mut self.info_mut().borders, b) as u16 + 1
    }
    /// An empty document with the usual fonts, looks and styles.
    pub fn blank() -> Document {
        let mut info = DocInfo { starts: [1; 6], ..Default::default() };
        for lang in 0..7 {
            info.font_id(lang, "함초롬돋움");
            info.font_id(lang, "함초롬바탕");
        }
        info.borders = vec![BorderFill::default(), BorderFill { fill: Fill { solid: Some(Solid { back: NO_COLOR, pattern_color: 0x99_9999, pattern: -1 }), ..Default::default() }, ..Default::default() }];
        info.borders.push(BorderFill { sides: [Line::solid(1, 0); 4], ..Default::default() });
        info.tabs = vec![TabDef::default(), TabDef { attr: 1, tabs: vec![] }, TabDef { attr: 2, tabs: vec![] }];
        let body = CharShape { fonts: [1; 7], ..Default::default() };
        let sans = CharShape::default();
        info.chars = vec![body.clone(), sans.clone(), CharShape { size: 900, ..sans.clone() }, CharShape { size: 900, ..body.clone() }, CharShape { size: 900, spacing: [-5; 7], ..sans.clone() }];
        let ps = ParaShape::default();
        info.paras.push(ps.clone());
        info.paras.push(ParaShape { left: 3000, ..ps.clone() });
        for level in 0..7u32 {
            let mut p = ParaShape { left: 2000 * (level as i32 + 1), tab: 1, ..ps.clone() };
            p.set_head(1);
            p.set_level(level);
            info.paras.push(p);
        }
        info.paras.push(ParaShape { spacing: 150, ..ps.clone() });
        info.paras.push(ParaShape { spacing: 130, left: 2620, indent: -2620, ..ps.clone() });
        let mut memo = ParaShape { spacing: 130, ..ps.clone() };
        memo.set_align(1);
        info.paras.push(memo);
        let mut st = |name: &str, en: &str, ps: u16, cs: u16| {
            let next = info.styles.len() as u8;
            info.styles.push(Style { name: name.into(), name_en: en.into(), kind: 0, next, lang: 1042, ps, cs })
        };
        st("바탕글", "Normal", 0, 0);
        st("본문", "Body", 1, 0);
        for n in 1..=7u16 {
            st(&format!("개요 {n}"), &format!("Outline {n}"), n + 1, 0);
        }
        st("쪽 번호", "Page Number", 0, 1);
        st("머리말", "Header", 9, 2);
        st("각주", "Footnote", 10, 3);
        st("미주", "Endnote", 10, 3);
        st("메모", "Memo", 11, 4);
        info.numberings.push(Numbering::outline());
        for c in ['●', '■', '◆', '▶', '○', '□', '◇', '✓', '-'] {
            info.bullets.push(Bullet { ch: c as u32, ..Default::default() });
        }
        info.layout_compat = [0; 5];
        Document {
            info: Arc::new(info),
            sections: vec![Section { paras: vec![Arc::new(Para::new(0, 0))], ..Default::default() }],
            version: 0x0501_0100,
            ..Default::default()
        }
    }
}
impl Numbering {
    /// 1. 가. 1) 가) (1) (가) ①
    pub fn outline() -> Numbering {
        let form = [("^1.", 0), ("^2.", 8), ("^3)", 0), ("^4)", 8), ("(^5)", 0), ("(^6)", 8), ("^7", 1)];
        Numbering {
            start: 0,
            levels: form.iter().map(|(f, n)| Level { look: HeadLook { attr: 0x0C | n << 5, ..Default::default() }, format: f.to_string(), start: 1 }).collect(),
        }
    }
}

/// A number in one of the file's formats: 0 1,2 · 1 circled · 2 I · 3 i · 4 A · 5 a · 6 circled A · 7 circled a · 8 가 · 9 circled 가
/// · 10 ㄱ · 11 circled ㄱ · 12 일이삼 · 13 一二三 · 14 circled 一.
pub fn number(n: u32, fmt: u32) -> String {
    let pick = |s: &str| {
        let v: Vec<char> = s.chars().collect();
        let i = (n.max(1) - 1) as usize;
        std::iter::repeat(v[i % v.len()]).take(i / v.len() + 1).collect::<String>()
    };
    let ring = |base: u32, count: u32| if (1..=count).contains(&n) { char::from_u32(base + n - 1).unwrap().to_string() } else { n.to_string() };
    let digits = |d: [char; 10], u: [&str; 5]| {
        if n == 0 || n > 99999 {
            return n.to_string();
        }
        let s = n.to_string();
        let len = s.len();
        s.bytes().enumerate().filter(|(_, b)| *b != b'0').map(|(i, b)| {
            let p = len - 1 - i;
            if b == b'1' && p > 0 { u[p].to_string() } else { format!("{}{}", d[(b - b'0') as usize], u[p]) }
        }).collect()
    };
    let roman = || {
        let mut n = n;
        let mut s = String::new();
        for (v, r) in [(1000, "M"), (900, "CM"), (500, "D"), (400, "CD"), (100, "C"), (90, "XC"), (50, "L"), (40, "XL"), (10, "X"), (9, "IX"), (5, "V"), (4, "IV"), (1, "I")] {
            while n >= v {
                s += r;
                n -= v;
            }
        }
        s
    };
    match fmt {
        1 => match n {
            1..=20 => ring(0x2460, 20),
            21..=35 => char::from_u32(0x3251 + n - 21).unwrap().to_string(),
            36..=50 => char::from_u32(0x32B1 + n - 36).unwrap().to_string(),
            _ => n.to_string(),
        },
        2 => roman(),
        3 => roman().to_lowercase(),
        4 => pick("ABCDEFGHIJKLMNOPQRSTUVWXYZ"),
        5 => pick("abcdefghijklmnopqrstuvwxyz"),
        6 => ring(0x24B6, 26),
        7 => ring(0x24D0, 26),
        8 => pick("가나다라마바사아자차카타파하"),
        9 => ring(0x326E, 14),
        10 => pick("ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ"),
        11 => ring(0x3260, 14),
        12 => digits(['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'], ["", "십", "백", "천", "만"]),
        13 => digits(['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'], ["", "十", "百", "千", "萬"]),
        14 => ring(0x3280, 10),
        _ => n.to_string(),
    }
}
