//! What tables and cells of the HWP family have beyond objx.rs's first set: where a table stands on the
//! page, the room around it, its caption's place, areas of cells with a look of their own; line kinds
//! the four CSS ones do not cover, fills that go over from colour to colour, pictures behind a cell.

use crate::cellborders;
use crate::fmtx::{no, zero};
use crate::util::{self, round2};
use serde::{Deserialize, Serialize};

/// Where a table stands (docs made here leave it out: alone on its lines, by `Table::align`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct TablePlace {
    /// It is a letter of its paragraph's line.
    #[serde(skip_serializing_if = "no")]
    pub as_char: bool,
    /// On one line with the table (or the text) before it: the same paragraph holds both.
    #[serde(skip_serializing_if = "no")]
    pub beside: bool,
    /// The text after it is of the same paragraph, on its line.
    #[serde(skip_serializing_if = "no")]
    pub followed: bool,
    /// It belongs to the paragraph that follows it.
    #[serde(skip_serializing_if = "no")]
    pub anchored: bool,
    /// From what `x` and `y` are measured: paper, page (inside the margins), column, para.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub rel_h: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub rel_v: String,
    /// To which side: "" (left, top), center, right / bottom, inside, outside.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub align_h: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub align_v: String,
    /// pt.
    #[serde(skip_serializing_if = "zero")]
    pub x: f32,
    #[serde(skip_serializing_if = "zero")]
    pub y: f32,
    /// Where the text of a square one goes: "" (both sides), left, right, largest.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub side: String,
    /// It may reach out of the text area (the usual: kept in it).
    #[serde(skip_serializing_if = "no")]
    pub free: bool,
    #[serde(skip_serializing_if = "no")]
    pub overlap: bool,
    /// The empty paragraph that holds it has its line under the table (the usual: none of its own).
    #[serde(skip_serializing_if = "no")]
    pub line_below: bool,
    /// It and its paragraph stay on one page; the line spacing around it goes by it.
    #[serde(skip_serializing_if = "no")]
    pub hold: bool,
    #[serde(skip_serializing_if = "no")]
    pub leads: bool,
    /// Which lies over which where two meet.
    #[serde(skip_serializing_if = "none_i32")]
    pub z: i32,
    /// The paragraph a table in a line stands in: the space above and under it, and between its lines (pt).
    #[serde(skip_serializing_if = "zero")]
    pub above: f32,
    #[serde(skip_serializing_if = "zero")]
    pub below: f32,
    #[serde(skip_serializing_if = "zero")]
    pub gap: f32,
    /// Spaces before a table that begins its line: how wide they are (pt).
    #[serde(skip_serializing_if = "zero")]
    pub lead: f32,
    /// Where its line stood when its file was last laid out (import/hwp_lines.rs; in HTML an attribute of its own).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub lines: String,
}

fn none_i32(v: &i32) -> bool {
    *v == 0
}

impl TablePlace {
    pub fn is_empty(&self) -> bool {
        *self == TablePlace::default()
    }
    /// Placed by `x` and `y` from the paper, the page or its paragraph, not on lines of its own.
    pub fn floats(&self) -> bool {
        !self.as_char && !self.rel_v.is_empty()
    }
}

/// An area of cells (from row, column to row, column) with lines and a fill of its own under the cells'.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Zone {
    pub at: [u16; 4],
    /// Lines round it: top, right, bottom, left.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub borders: Vec<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
    /// Its fill, its line kinds and its corner lines are a cell's.
    #[serde(skip_serializing_if = "crate::objx::CellX::is_empty")]
    pub x: crate::objx::CellX,
}

/// The patterns in the numbers of a .doc's shading, and their words in .rtf (after `cl`); the thin lines too.
const SHADES: [(&str, u16, &str); 6] = [
    ("horizontal", 14, "bgdkhor"),
    ("vertical", 15, "bgdkvert"),
    ("down", 16, "bgdkfdiag"),
    ("up", 17, "bgdkbdiag"),
    ("cross", 18, "bgdkcross"),
    ("diagonal", 19, "bgdkdcross"),
];
const DOTS: [(&str, u16, u32); 3] = [("p10", 3, 1000), ("p25", 5, 2500), ("p50", 8, 5000)];

/// A pattern's number in a .doc's shading (0: none).
pub fn shade_number(pattern: &str) -> u16 {
    SHADES.iter().map(|s| (s.0, s.1)).chain(DOTS.iter().map(|d| (d.0, d.1))).find(|(n, _)| *n == pattern).map_or(0, |(_, v)| v)
}

/// The nearest of our patterns to a number of a .doc's shading ("" one colour alone).
pub fn shade_name(n: u16) -> &'static str {
    match n {
        2 | 3 | 35..=39 => "p10",
        4..=6 | 40..=43 => "p25",
        7..=13 | 44..=62 => "p50",
        14..=19 => SHADES[usize::from(n - 14)].0,
        20..=25 => SHADES[usize::from(n - 20)].0,
        _ => "",
    }
}

/// A pattern's control word for a cell of a .rtf file.
pub fn shade_word(pattern: &str) -> String {
    if let Some((_, _, word)) = SHADES.iter().find(|s| s.0 == pattern) {
        return format!("\\cl{word}");
    }
    DOTS.iter().find(|d| d.0 == pattern).map(|d| format!("\\clshdng{}", d.2)).unwrap_or_default()
}

/// The pattern a control word of a .rtf cell says.
pub fn shade_of_word(word: &str, n: i32) -> Option<&'static str> {
    if word == "clshdng" {
        return Some(match n {
            1..=1700 => "p10",
            1701..=3900 => "p25",
            3901..=9900 => "p50",
            _ => "",
        });
    }
    let word = word.strip_prefix("clbg")?;
    let dark = word.strip_prefix("dk").unwrap_or(word);
    let dark = if dark == "horiz" { "hor" } else { dark };
    SHADES.iter().find(|s| s.2[4..] == *dark).map(|s| s.0)
}

/// The dot pattern one of our tiles shows, with its colours (the dots', the paper's); None: another picture.
pub fn dots_of_tile(png: &[u8]) -> Option<(&'static str, String, String)> {
    use std::io::Read;
    // (As picconv::png writes one: 8 x 8, three bytes a place, one packed part.)
    if png.get(16..26)? != [0, 0, 0, 8, 0, 0, 0, 8, 8, 2] || png.get(37..41)? != b"IDAT" {
        return None;
    }
    let mut data = Vec::new();
    flate2::read::ZlibDecoder::new(&png[41..]).take(1024).read_to_end(&mut data).ok()?;
    let hex = |x: usize, y: usize| data.get(y * 25 + 1 + x * 3..y * 25 + 4 + x * 3).map(|c| format!("#{:02x}{:02x}{:02x}", c[0], c[1], c[2]));
    let paper = hex(7, 0)?;
    [("p10", (1, 1)), ("p25", (0, 1)), ("p50", (0, 0))].into_iter().find_map(|(name, (x, y))| {
        let ink = hex(x, y)?;
        (shade_tile(name, &ink, &paper)? == png).then_some((name, ink, paper.clone()))
    })
}

/// Room that all cells say alike is the table's.
pub fn share_margins(t: &mut crate::model::Table) {
    let all = || t.rows.iter().flat_map(|r| &r.cells);
    let Some(first) = all().next().map(|c| c.x.margins.clone()).filter(|m| m.len() == 4) else { return };
    if all().all(|c| c.x.margins == first) {
        t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| c.x.margins.clear());
        t.x.margins = first;
    }
}

/// One 8 × 8 tile of a pattern as a PNG picture, for formats whose cells have a picture behind them only.
pub fn shade_tile(pattern: &str, ink: &str, paper: &str) -> Option<Vec<u8>> {
    let (ink, paper) = (util::rgb(&util::normalize_color(ink))?, util::rgb(&util::normalize_color(paper)).unwrap_or((255, 255, 255)));
    let mut data = Vec::with_capacity(8 * 8 * 3);
    for y in 0..8usize {
        for x in 0..8usize {
            let (down, up) = (x == y, x + y == 7);
            let on = match pattern {
                "horizontal" => y == 4,
                "vertical" => x == 4,
                "down" => down,
                "up" => up,
                "cross" => x == 4 || y == 4,
                "diagonal" => down || up,
                "p10" => (x, y) == (1, 1) || (x, y) == (5, 5),
                "p25" => x / 2 % 2 == if matches!(y, 1 | 2) { 0 } else { 1 } && matches!(y, 1 | 2 | 5 | 6),
                "p50" => (x / 2 + y / 2) % 2 == 0,
                _ => return None,
            };
            let c = if on { ink } else { paper };
            data.extend([c.0, c.1, c.2]);
        }
    }
    crate::picconv::png(8, 8, 2, &data)
}

/// A fill that goes over from colour to colour.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Gradient {
    /// "" (straight), radial, cone, square.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub kind: String,
    /// Degrees.
    #[serde(skip_serializing_if = "zero")]
    pub angle: f32,
    /// The centre, %.
    #[serde(skip_serializing_if = "zero")]
    pub cx: f32,
    #[serde(skip_serializing_if = "zero")]
    pub cy: f32,
    /// In how many steps (0: smoothly), and where their middle is (%, 0: the middle).
    #[serde(skip_serializing_if = "zero")]
    pub steps: f32,
    #[serde(skip_serializing_if = "zero")]
    pub middle: f32,
    pub colors: Vec<String>,
    /// Where each colour stands (%; empty: evenly).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub stops: Vec<f32>,
}

impl Gradient {
    /// The colour from afar, for what cannot show the rest.
    pub fn mean(&self) -> String {
        let all: Vec<(u8, u8, u8)> = self.colors.iter().filter_map(|c| util::rgb(c)).collect();
        if all.is_empty() {
            return String::new();
        }
        let part = |f: fn(&(u8, u8, u8)) -> u8| (all.iter().map(|c| u32::from(f(c))).sum::<u32>() / all.len() as u32) as u8;
        format!("#{:02x}{:02x}{:02x}", part(|c| c.0), part(|c| c.1), part(|c| c.2))
    }

    /// As a CSS image (tablelook.js writes the same).
    pub fn css(&self) -> String {
        let n = self.colors.len();
        if n == 0 {
            return String::new();
        }
        let colors: Vec<String> = if n == 1 { vec![self.colors[0].clone(); 2] } else { self.colors.clone() };
        let last = (colors.len() - 1) as f32;
        let list = colors.iter().enumerate().map(|(i, c)| format!("{c} {}%", round2(self.stops.get(i).copied().unwrap_or(i as f32 / last * 100.0)))).collect::<Vec<_>>().join(",");
        let at = format!("{}% {}%", round2(self.cx), round2(self.cy));
        match self.kind.as_str() {
            // (The last colour stands in the middle.)
            "radial" | "square" => {
                let turned = colors.iter().enumerate().rev().map(|(i, c)| format!("{c} {}%", round2(100.0 - self.stops.get(i).copied().unwrap_or(i as f32 / last * 100.0)))).collect::<Vec<_>>().join(",");
                format!("radial-gradient({} farthest-side at {at},{turned})", if self.kind == "square" { "ellipse" } else { "circle" })
            }
            "cone" => format!("conic-gradient(from {}deg at {at},{list})", round2(self.angle)),
            _ => format!("linear-gradient({}deg,{list})", round2(180.0 - self.angle)),
        }
    }
}

/// A picture behind a cell's text.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct CellPicture {
    pub src: String,
    /// How it lies there (PICTURE_MODES; "" stretched over the cell).
    #[serde(skip_serializing_if = "String::is_empty")]
    pub mode: String,
    #[serde(skip_serializing_if = "zero")]
    pub brightness: f32,
    #[serde(skip_serializing_if = "zero")]
    pub contrast: f32,
    /// 0 as it is, 1 grey, 2 black and white.
    #[serde(skip_serializing_if = "none_u8")]
    pub effect: u8,
}

fn none_u8(v: &u8) -> bool {
    *v == 0
}

/// Our name, the package format's, the binary format's number; CSS repeat, position and size.
pub const PICTURE_MODES: [(&str, &str, u8, &str, &str, &str); 16] = [
    ("", "TOTAL", 5, "no-repeat", "0 0", "100% 100%"),
    ("tile", "TILE", 0, "repeat", "0 0", "auto"),
    ("tile-top", "TILE_HORZ_TOP", 1, "repeat-x", "0 0", "auto"),
    ("tile-bottom", "TILE_HORZ_BOTTOM", 2, "repeat-x", "0 100%", "auto"),
    ("tile-left", "TILE_VERT_LEFT", 3, "repeat-y", "0 0", "auto"),
    ("tile-right", "TILE_VERT_RIGHT", 4, "repeat-y", "100% 0", "auto"),
    ("center", "CENTER", 6, "no-repeat", "50% 50%", "auto"),
    ("center-top", "CENTER_TOP", 7, "no-repeat", "50% 0", "auto"),
    ("center-bottom", "CENTER_BOTTOM", 8, "no-repeat", "50% 100%", "auto"),
    ("left", "LEFT_CENTER", 9, "no-repeat", "0 50%", "auto"),
    ("left-top", "LEFT_TOP", 10, "no-repeat", "0 0", "auto"),
    ("left-bottom", "LEFT_BOTTOM", 11, "no-repeat", "0 100%", "auto"),
    ("right", "RIGHT_CENTER", 12, "no-repeat", "100% 50%", "auto"),
    ("right-top", "RIGHT_TOP", 13, "no-repeat", "100% 0", "auto"),
    ("right-bottom", "RIGHT_BOTTOM", 14, "no-repeat", "100% 100%", "auto"),
    ("zoom", "ZOOM", 15, "no-repeat", "50% 50%", "contain"),
];

impl CellPicture {
    /// CSS repeat, position, size.
    pub fn lies(&self) -> (&'static str, &'static str, &'static str) {
        let m = PICTURE_MODES.iter().find(|m| m.0 == self.mode).unwrap_or(&PICTURE_MODES[0]);
        (m.3, m.4, m.5)
    }
}

/// The kinds of line beyond solid, dashed, dotted and double: our name, the binary format's number, the
/// package format's name, and the nearest of the four.
pub const KINDS: [(&str, u8, &str, &str); 14] = [
    ("dash-dot", 4, "DASH_DOT", "dashed"),
    ("dash-dot-dot", 5, "DASH_DOT_DOT", "dashed"),
    ("long-dash", 6, "LONG_DASH", "dashed"),
    ("circle", 7, "CIRCLE", "dotted"),
    ("thin-thick", 9, "SLIM_THICK", "double"),
    ("thick-thin", 10, "THICK_SLIM", "double"),
    ("thin-thick-thin", 11, "SLIM_THICK_SLIM", "double"),
    ("wave", 12, "WAVE", "solid"),
    ("double-wave", 13, "DOUBLE_WAVE", "double"),
    ("raised", 14, "THICK3D", "solid"),
    ("sunken", 15, "THICKREV3D", "solid"),
    ("raised-thin", 16, "3D", "solid"),
    ("sunken-thin", 17, "REV3D", "solid"),
    ("", 1, "SOLID", "solid"),
];

/// The finer kind of a line by the binary format's number ("": one of the four).
pub fn kind_of_number(n: u8) -> &'static str {
    KINDS[..13].iter().find(|k| k.1 == n).map_or("", |k| k.0)
}
pub fn kind_of_name(name: &str) -> &'static str {
    KINDS[..13].iter().find(|k| k.2 == name).map_or("", |k| k.0)
}
/// The nearest of the four to a line by the binary format's number or the package format's name.
pub fn style_of_number(n: u8) -> &'static str {
    KINDS[..13].iter().find(|k| k.1 == n).map_or_else(|| crate::hwpfields::line_of_number(n), |k| k.3)
}
pub fn style_of_name(name: &str) -> &'static str {
    KINDS[..13].iter().find(|k| k.2 == name).map_or_else(|| crate::hwpfields::line_of_name(name), |k| k.3)
}

/// Where a gradient's colours stand as %: files write them of 100 or of 255.
pub fn stops(list: Vec<f32>) -> Vec<f32> {
    let of = if list.iter().any(|v| *v > 100.0) { 2.55 } else { 1.0 };
    let list: Vec<f32> = list.into_iter().map(|v| round2((v / of).clamp(0.0, 100.0))).collect();
    if list.windows(2).all(|w| w[0] <= w[1]) && list.last().is_some_and(|v| *v > 0.0) { list } else { Vec::new() }
}

/// The kind counts only while its side's line is still the nearest of the four.
fn holds<'k>(kind: &str, style: &str) -> Option<&'k (&'static str, u8, &'static str, &'static str)> {
    KINDS[..13].iter().find(|k| k.0 == kind && k.3 == style)
}
pub fn number_of(kind: &str, style: &str) -> u8 {
    holds(kind, style).map_or_else(|| crate::hwpfields::line_number(style), |k| k.1)
}
pub fn name_of(kind: &str, style: &str) -> &'static str {
    holds(kind, style).map_or_else(|| crate::hwpfields::line_name(style), |k| k.2)
}

/// The width of a caption beside its table that says none (pt).
pub const CAPTION_WIDTH: f32 = 85.0;

/// What the outer lines of a table add over and under its rows on the page (pt): half of each lies outside
/// them there, while the file counts its rows alone. Only for those whose rows are kept to the letter
/// (TableX::tight). (tablelook.js linesOutside.)
fn lines_outside(t: &crate::model::Table) -> [f32; 2] {
    if !t.x.tight || t.x.spacing > 0.0 {
        return [0.0; 2];
    }
    let half = |cell: &crate::model::Cell, side: usize| {
        let own = cell.borders.get(side).map_or("", String::as_str);
        let wide = if own.is_empty() { if t.borders == "grid" { 0.75 } else { 0.0 } } else { cellborders::parts(own).map_or(0.0, |b| b.0) };
        // (The page draws whole dots, one at least.)
        if wide > 0.0 { (wide * 4.0 / 3.0 + 0.01).floor().max(1.0) * 0.375 } else { 0.0 }
    };
    let most = |cells: &mut dyn Iterator<Item = &crate::model::Cell>, side| cells.map(|c| half(c, side)).fold(0.0, f32::max);
    let last = t.rows.len();
    let top = most(&mut t.rows.iter().take(1).flat_map(|r| &r.cells), cellborders::TOP);
    let bottom = most(&mut t.rows.iter().enumerate().flat_map(|(i, r)| r.cells.iter().filter(move |c| i + c.rowspan.max(1) as usize >= last)), cellborders::BOTTOM);
    [top, bottom]
}

/// How a table stands among the text: its margins (the room round it, its place, its paragraph's spaces), a
/// float or a place of its own over the text. `page_left`: the left margin of the page (pt). None: one that
/// only has its side (Table::align), as those made here. (tablelook.js frameOf draws the same.)
pub fn frame(t: &crate::model::Table, page_left: f32) -> Option<String> {
    let (x, p) = (&t.x, &t.x.place);
    let beside = matches!(x.caption_side.as_str(), "left" | "right") && !(t.caption.is_empty() && t.caption_blocks.is_empty());
    if p.is_empty() && x.outer.is_empty() && !beside {
        return None;
    }
    let mut m = if x.outer.len() == 4 { x.outer.clone() } else if p.is_empty() { vec![6.0, 0.0, 10.0, 0.0] } else { vec![0.0; 4] };
    // A caption beside the table stands in its margin.
    let room = if beside { x.caption_gap + if x.caption_width > 0.0 { x.caption_width } else { CAPTION_WIDTH } } else { 0.0 };
    let left = x.caption_side == "left";
    m[if left { 3 } else { 1 }] += room;
    let shift = if p.as_char { (p.lead + x.indent) / 2.0 } else { p.x } + if left { room } else { -room } / 2.0;
    // (From the top edge of the paper or the page: the page layout puts it there.)
    let down = if p.floats() && p.rel_v == "para" && p.align_v.is_empty() { p.y } else { 0.0 };
    let lines = lines_outside(t);
    let top = round2(m[0] + p.above + down - lines[0]);
    let bottom = round2(m[2] + p.below + p.gap - lines[1]);
    let aside = p.x - if p.rel_h == "paper" { page_left } else { 0.0 };
    let pt = |v: f32| format!("{}pt", round2(v));
    Some(match t.wrap.as_str() {
        "square" if t.align == "right" => format!("float:right;margin:{} {} {} {};", pt(top), pt(aside.max(0.0)), pt(bottom), pt(m[3])),
        "square" => format!("float:left;margin:{} {} {} {};", pt(top), pt(m[1]), pt(bottom), pt(aside + m[3])),
        over @ ("behind" | "front") => format!("position:absolute;z-index:{};margin:{} 0 0 {};", if over == "behind" { -1 } else { 1 }, pt(top), pt(aside + m[3])),
        _ => {
            let side = match t.align.as_str() {
                // (An offset moves it from the middle.)
                "center" if shift == 0.0 => "margin-left:auto;margin-right:auto;".to_string(),
                "center" => format!("margin-left:calc((100% - {}) / 2 + {});", pt(t.widths.iter().sum()), pt(shift)),
                "right" => format!("margin-left:auto;margin-right:{};", pt(m[1] + if p.as_char { 0.0 } else { p.x })),
                _ => format!("margin-left:{};", pt(m[3] + if p.as_char { x.indent + p.lead } else { aside })),
            };
            format!("margin-top:{};margin-bottom:{};{side}", pt(top), pt(bottom))
        }
    })
}

/// The lines through a cell's middle and corners, as SVG parts over a 100 × 100 box (tablelook.js draws the same).
pub fn cross_lines(x: &crate::objx::CellX) -> Vec<String> {
    let mut out = Vec::new();
    let mut draw = |border: &str, path: &str| {
        if let Some((w, style, color)) = cellborders::parts(border) {
            let dash = match style {
                "dashed" => " stroke-dasharray='4 3'",
                "dotted" => " stroke-dasharray='1 2'",
                _ => "",
            };
            out.push(format!("<path d='{path}' fill='none' stroke='{}' stroke-width='{}pt'{dash} vector-effect='non-scaling-stroke'/>", color.replace('#', "%23"), round2(w)));
        }
    };
    draw(&x.diagonal_down, if x.bent { "M0 0L40 50H60L100 100" } else { "M0 0L100 100" });
    draw(&x.diagonal_up, if x.bent { "M0 100L40 50H60L100 0" } else { "M0 100L100 0" });
    draw(&x.middle_h, "M0 50H100");
    draw(&x.middle_v, "M50 0V100");
    out
}

/// An SVG as a CSS image (it stands in a style attribute).
pub fn encoded(svg: &str) -> String {
    format!("url(&quot;data:image/svg+xml,{}&quot;)", svg.replace('<', "%3C").replace('>', "%3E"))
}

/// A colour nearer to white (`by` > 0) or to black.
fn shade(color: &str, by: f32) -> String {
    let (r, g, b) = util::rgb(color).unwrap_or((0, 0, 0));
    let f = |v: u8| if by > 0.0 { f32::from(v) + (255.0 - f32::from(v)) * by } else { f32::from(v) * (1.0 + by) }.round() as u8;
    format!("#{:02x}{:02x}{:02x}", f(r), f(g), f(b))
}

/// One side's line of a finer kind as SVG parts: along the top (or, `down`, the left) edge of its box, or the
/// opposite one (`far`). `w`: how wide it is (px).
fn kind_line(kind: &str, w: f32, color: &str, down: bool, far: bool, id: &str) -> String {
    let ink = |c: &str| c.replace('#', "%23");
    // `from` … `from + thick`, as parts of the width from the top (left) of the line.
    let along = |from: f32, thick: f32, paint: &str, more: &str| {
        let at = round2((from + thick / 2.0 - if far { 1.0 } else { 0.0 }) * w);
        let places = if down { format!("x1='{at}' y1='0' x2='{at}' y2='100%25'") } else { format!("x1='0' y1='{at}' x2='100%25' y2='{at}'") };
        format!("<line {places} stroke='{}' stroke-width='{}'{more}/>", ink(paint), round2(thick * w))
    };
    let dashes: &[f32] = match kind {
        "dash-dot" => &[15.0, 4.5, 1.5, 4.5],
        "dash-dot-dot" => &[15.0, 4.5, 1.5, 4.5, 1.5, 4.5],
        "long-dash" => &[15.0, 4.5],
        "circle" => &[0.0, 2.25],
        _ => &[],
    };
    let parts = match kind {
        _ if !dashes.is_empty() => {
            let list = dashes.iter().map(|v| round2(v * w).to_string()).collect::<Vec<_>>().join(" ");
            along(0.0, 1.0, color, &format!(" stroke-dasharray='{list}'{}", if kind == "circle" { " stroke-linecap='round'" } else { "" }))
        }
        "thin-thick" => along(0.0, 0.2, color, "") + &along(0.6, 0.4, color, ""),
        "thick-thin" => along(0.0, 0.4, color, "") + &along(0.8, 0.2, color, ""),
        "thin-thick-thin" => along(0.0, 0.2, color, "") + &along(0.35, 0.3, color, "") + &along(0.8, 0.2, color, ""),
        "wave" | "double-wave" => {
            let h = round2(if kind == "wave" { w } else { w / 2.0 });
            let step = round2((h * 1.5).max(2.0));
            let (a, b, half) = (round2(h * 0.2), round2(h * 0.8), round2(step / 2.0));
            let zig = if down { format!("M{a} 0L{b} {half}L{a} {step}") } else { format!("M0 {b}L{half} {a}L{step} {b}") };
            let (pw, ph) = if down { (h, step) } else { (step, h) };
            let w = round2(w);
            let place = if far { -w } else { 0.0 };
            let (x, y, rw, rh) = if down { (place, 0.0, w.to_string(), "100%25".to_string()) } else { (0.0, place, "100%25".to_string(), w.to_string()) };
            format!("<pattern id='{id}' width='{pw}' height='{ph}' patternUnits='userSpaceOnUse'><path d='{zig}' fill='none' stroke='{}' stroke-width='{}'/></pattern><rect x='{x}' y='{y}' width='{rw}' height='{rh}' fill='url(%23{id})'/>", ink(color), round2((h / 4.0).max(0.6)))
        }
        _ => {
            // 3D ones: the light side and the dark one.
            let (light, dark) = (shade(color, 0.65), shade(color, -0.35));
            let (a, b) = if kind.starts_with("raised") { (light, dark) } else { (dark, light) };
            along(0.0, 0.5, &a, "") + &along(0.5, 0.5, &b, "")
        }
    };
    if far { format!("<svg {}='100%25' width='100%25' height='100%25' overflow='visible'>{parts}</svg>", if down { "x" } else { "y" }) } else { parts }
}

/// The finer lines of a cell, drawn over it, its own lines not shown there: the style and the attribute
/// (tablefx.js kindsLook draws the same).
pub fn kinds_look(x: &crate::objx::CellX, borders: &[String]) -> Option<(String, String)> {
    let (mut sides, mut inset, mut svg) = (Vec::new(), Vec::new(), String::new());
    for (i, side) in ["top", "right", "bottom", "left"].into_iter().enumerate() {
        let line = borders.get(i).and_then(|b| cellborders::parts(b));
        inset.push(line.as_ref().map_or_else(|| "0".to_string(), |l| format!("{}pt", -round2(l.0))));
        let Some((w, style, color)) = line else { continue };
        let kind = x.kinds.get(i).map_or("", |k| k.as_str());
        if holds(kind, style).is_some() {
            sides.push(side);
            svg.push_str(&kind_line(kind, round2(w * 4.0 / 3.0), &color, i % 2 == 1, i == 1 || i == 2, &side[..1]));
        }
    }
    if sides.is_empty() {
        return None;
    }
    Some((format!("--ki:{};--ko:{};", encoded(&format!("<svg xmlns='http://www.w3.org/2000/svg'>{svg}</svg>")), inset.join(" ")), format!(" data-kinds=\"{}\"", sides.join(" "))))
}

/// The areas of a table as images behind its cells (tablefx.js zoneLayers draws the same).
pub fn zones_look(t: &crate::model::Table) -> String {
    if t.x.zones.is_empty() {
        return String::new();
    }
    let share = |list: Vec<f32>| {
        let all = list.iter().sum::<f32>().max(0.01);
        let mut at = 0.0;
        let mut out = vec![0.0];
        out.extend(list.iter().map(|v| {
            at += v;
            at / all
        }));
        out
    };
    let n = t.rows.iter().map(|r| r.cells.iter().map(|c| c.colspan.max(1) as usize).sum::<usize>()).max().unwrap_or(1).max(1);
    let xs = share(if t.widths.is_empty() { vec![1.0; n] } else { t.widths.clone() });
    let ys = share(t.rows.iter().map(|r| r.height.max(1.0)).collect());
    let mut layers: Vec<(String, String, String)> = Vec::new();
    for z in &t.x.zones {
        let at = |list: &[f32], i: usize| list[i.min(list.len() - 1)];
        let (x0, x1, y0, y1) = (at(&xs, z.at[1] as usize), at(&xs, z.at[3] as usize + 1), at(&ys, z.at[0] as usize), at(&ys, z.at[2] as usize + 1));
        if x1 <= x0 || y1 <= y0 {
            continue;
        }
        let part = |from: f32, size: f32| if size >= 0.9999 { 0.0 } else { round2(from / (1.0 - size) * 100.0) };
        let place = format!("{}% {}%", part(x0, x1 - x0), part(y0, y1 - y0));
        let size = format!("{}% {}%", round2((x1 - x0) * 100.0), round2((y1 - y0) * 100.0));
        let svg = |inner: &str| encoded(&format!("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100' preserveAspectRatio='none'>{inner}</svg>"));
        let mut edges = String::new();
        for (b, path) in z.borders.iter().zip(["M0 0H100", "M100 0V100", "M0 100H100", "M0 0V100"]) {
            if let Some((w, style, color)) = cellborders::parts(b) {
                let dash = match style {
                    "dashed" => " stroke-dasharray='6 4'",
                    "dotted" => " stroke-dasharray='2 3'",
                    _ => "",
                };
                edges.push_str(&format!("<path d='{path}' fill='none' stroke='{}' stroke-width='{}pt'{dash} vector-effect='non-scaling-stroke'/>", color.replace('#', "%23"), round2(w * 2.0)));
            }
        }
        edges.push_str(&cross_lines(&z.x).concat());
        if !edges.is_empty() {
            layers.push((svg(&edges), size.clone(), place.clone()));
        }
        if let Some((image, ..)) = z.x.fill_images().into_iter().next() {
            layers.push((image, size.clone(), place.clone()));
        }
        if !z.color.is_empty() {
            layers.push((svg(&format!("<rect width='100' height='100' fill='{}'/>", z.color.replace('#', "%23"))), size, place));
        }
    }
    if layers.is_empty() {
        return String::new();
    }
    let all = |f: for<'a> fn(&'a (String, String, String)) -> &'a str| layers.iter().map(f).collect::<Vec<_>>().join(",");
    format!("background-image:{};background-size:{};background-repeat:{};background-position:{};", all(|l| l.0.as_str()), all(|l| l.1.as_str()), vec!["no-repeat"; layers.len()].join(","), all(|l| l.2.as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_kinds_hold_only_on_their_own_line() {
        assert_eq!((number_of("wave", "solid"), name_of("wave", "solid")), (12, "WAVE"));
        assert_eq!((number_of("wave", "dashed"), name_of("", "double")), (2, "DOUBLE_SLIM"));
        for k in &KINDS[..13] {
            assert_eq!((kind_of_number(k.1), kind_of_name(k.2)), (k.0, k.0));
        }
    }

    #[test]
    fn a_gradient_is_a_css_image() {
        let g = Gradient { angle: 90.0, colors: vec!["#ffffff".into(), "#000000".into()], ..Default::default() };
        assert_eq!(g.css(), "linear-gradient(90deg,#ffffff 0%,#000000 100%)");
        assert_eq!(g.mean(), "#7f7f7f");
    }
}
