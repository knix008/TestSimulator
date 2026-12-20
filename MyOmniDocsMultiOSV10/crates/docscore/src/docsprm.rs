//! The finer formatting (fmtx.rs, pagex.rs) as the property modifiers ("sprm") of the binary .doc
//! format, written and read.

use crate::cellborders;
use crate::fmtx::{CharX, ParaX};
use crate::model::{PageSetup, Paragraph};
use crate::pagex::{LineNumbers, NoteLook};
use crate::util::{self, pt_to_twips, round2, twips_to_pt};

const SCALE: u16 = 0x4852;
const RISE: u16 = 0x4845;
const MARK: u16 = 0x2A34;
const STRIKE2: u16 = 0x2A53;
const HIDDEN: u16 = 0x083C;
const LINE_COLOR: u16 = 0x6877;
const FRAME: u16 = 0xCA72;
const FRAME80: u16 = 0x6865;
const NO_PROOF: u16 = 0x0875;
/// The language of the letters, and of the East Asian ones (the older modifiers and the newer).
const LANG: [u16; 2] = [0x486D, 0x4873];
const LANG_ASIAN: [u16; 2] = [0x486E, 0x4874];

const BORDERS: u16 = 0xC64E; // top, left, bottom, right
const NO_LINES: u16 = 0x240C;
const NO_HYPHENS: u16 = 0x242A;
const WIDOWS: u16 = 0x2431;
const CONTEXTUAL: u16 = 0x246D;
const ALIGN: u16 = 0x4439;
const OUTLINE: u16 = 0x2640;

const GUTTER: u16 = 0xB025;
const EVEN_COLUMNS: u16 = 0x3005;
const COLUMN_WIDTH: u16 = 0xF203;
const COLUMN_GAP: u16 = 0xF204;
const NUMBER_FORMAT: u16 = 0x300E;
const LINE_STEP: u16 = 0x5015;
const LINE_DISTANCE: u16 = 0x9016;
const LINE_START: u16 = 0x501B;
const LINE_RESTART: u16 = 0x3013;
const VALIGN: u16 = 0x301A;
const PAGE_BORDERS: u16 = 0x522F;
const PAGE_BORDER: u16 = 0xD234; // top, left, bottom, right

/// Our sides are top, right, bottom, left; the format's are top, left, bottom, right.
const ORDER: [usize; 4] = [0, 3, 2, 1];

fn put(out: &mut Vec<u8>, code: u16, v: &[u8]) {
    out.extend(code.to_le_bytes());
    out.extend(v);
}

fn color(css: &str) -> u32 {
    util::rgb(css).map_or(0xFF00_0000, |(r, g, b)| u32::from(r) | (u32::from(g) << 8) | (u32::from(b) << 16))
}

/// A border with its length in front: colour, width (eighths of a point), kind, room (pt).
pub fn line(css: &str, space: f32) -> Option<Vec<u8>> {
    let (w, style, c) = cellborders::parts(css)?;
    let (kind, w) = match style {
        "double" => (3, w / 3.0),
        "dotted" => (6, w),
        "dashed" => (7, w),
        _ => (1, w),
    };
    let mut out = vec![8];
    out.extend(color(&c).to_le_bytes());
    out.extend([(w * 8.0).round().clamp(2.0, 96.0) as u8, kind, space.round().clamp(0.0, 31.0) as u8, 0]);
    Some(out)
}

pub fn css(v: &[u8]) -> (String, f32) {
    if v.len() < 8 || v[5] == 0 || v[5] == 0xFF {
        return (String::new(), 0.0);
    }
    let style = match v[5] {
        3 => "double",
        6 => "dotted",
        7 | 8 | 9 | 22 => "dashed",
        _ => "solid",
    };
    let w = f32::from(v[4]) / 8.0;
    let c = if v[3] != 0 { "#000000".to_string() } else { format!("#{:02x}{:02x}{:02x}", v[0], v[1], v[2]) };
    (cellborders::line(if style == "double" { w * 3.0 } else { w }, style, &c), f32::from(v[6] & 31))
}

pub fn letters(x: &CharX) -> Vec<u8> {
    let mut g = Vec::new();
    if x.scale > 0.0 {
        put(&mut g, SCALE, &(x.scale.round() as u16).to_le_bytes());
    }
    if x.rise != 0.0 {
        put(&mut g, RISE, &((x.rise * 2.0).round() as i16).to_le_bytes());
    }
    let mark = match x.emphasis.as_str() {
        "" => 0,
        "sesame" => 2,
        "circle" | "open-circle" => 3,
        "under-dot" => 4,
        _ => 1,
    };
    for (on, code, v) in [(mark > 0, MARK, mark), (x.double_strike, STRIKE2, 1), (x.hidden, HIDDEN, 1), (x.lang == "zxx", NO_PROOF, 1)] {
        if on {
            put(&mut g, code, &[v]);
        }
    }
    if let Some(n) = crate::rtfx::language_number(&x.lang).filter(|_| !x.lang.is_empty()) {
        for code in if crate::rtfx::east_asian(&x.lang) { LANG_ASIAN } else { LANG } {
            put(&mut g, code, &n.to_le_bytes());
        }
    }
    if !x.line_color.is_empty() {
        put(&mut g, LINE_COLOR, &color(&x.line_color).to_le_bytes());
    }
    if let Some(v) = line(&x.border, 0.0) {
        put(&mut g, FRAME, &v);
    }
    g
}

/// One property of letters; false: it is another.
pub fn read_letters(x: &mut CharX, code: u16, v: &[u8]) -> bool {
    let n = i32::from(v.first().copied().unwrap_or(0));
    let w = i16::from_le_bytes([v.first().copied().unwrap_or(0), v.get(1).copied().unwrap_or(0)]);
    match code {
        SCALE => x.scale = if w > 0 && w != 100 { f32::from(w) } else { 0.0 },
        RISE => x.rise = f32::from(w) / 2.0,
        MARK => x.emphasis = ["", "dot", "sesame", "circle", "under-dot"].get(n as usize).copied().unwrap_or("dot").into(),
        HIDDEN => x.hidden = n == 1,
        NO_PROOF => x.lang = if n == 1 { "zxx".into() } else { String::new() },
        // (The usual two are on every letter of other programs' files.)
        _ if LANG.contains(&code) || LANG_ASIAN.contains(&code) => {
            let name = crate::rtfx::language_name(w as u16);
            if x.lang != "zxx" && !matches!(name, "" | "en-US" | "ko-KR") {
                x.lang = name.into();
            }
        }
        LINE_COLOR => x.line_color = if v.get(3) == Some(&0) { format!("#{:02x}{:02x}{:02x}", v[0], v[1], v[2]) } else { String::new() },
        FRAME => x.border = css(v).0,
        FRAME80 => x.border = if w != 0 { "0.5pt solid #000000".into() } else { String::new() },
        _ => return false,
    }
    true
}

pub fn paragraph(p: &Paragraph) -> Vec<u8> {
    let x = &p.x;
    let mut g = Vec::new();
    let sides: Vec<String> = if x.has_borders() { x.borders.clone() } else if p.border.is_empty() { Vec::new() } else { vec![p.border.clone(); 4] };
    if sides.len() == 4 {
        for (k, side) in ORDER.iter().enumerate() {
            if let Some(v) = line(&sides[*side], if x.padding > 0.0 { x.padding } else { 4.0 }) {
                put(&mut g, BORDERS + k as u16, &v);
            }
        }
    }
    if x.outline > 0 && p.heading_level().is_none() {
        put(&mut g, OUTLINE, &[x.outline - 1]);
    }
    for (on, code, v) in [(x.no_line_numbers, NO_LINES, 1), (x.no_hyphens, NO_HYPHENS, 1), (x.widows, WIDOWS, 0), (x.contextual, CONTEXTUAL, 1)] {
        if on {
            put(&mut g, code, &[v]);
        }
    }
    let align = match x.valign.as_str() {
        "top" => 0u16,
        "center" => 1,
        "bottom" => 3,
        _ => return g,
    };
    put(&mut g, ALIGN, &align.to_le_bytes());
    g
}

/// One property of a paragraph; false: it is another.
pub fn read_paragraph(x: &mut ParaX, space: &mut f32, code: u16, v: &[u8]) -> bool {
    let b = v.first().copied().unwrap_or(0);
    match code {
        _ if (BORDERS..BORDERS + 4).contains(&code) => {
            let (line, room) = css(v);
            x.borders.resize(4, String::new());
            if !line.is_empty() {
                *space = room;
            }
            x.borders[ORDER[usize::from(code - BORDERS)]] = line;
        }
        OUTLINE => x.outline = if b < 9 { b + 1 } else { 0 },
        NO_LINES => x.no_line_numbers = b != 0,
        NO_HYPHENS => x.no_hyphens = b != 0,
        WIDOWS => x.widows = b == 0,
        CONTEXTUAL => x.contextual = b != 0,
        ALIGN => x.valign = ["top", "center", "", "bottom"].get(usize::from(b)).copied().unwrap_or("").into(),
        _ => return false,
    }
    true
}

const FORMATS: [(&str, u8); 11] = [
    ("", 0),
    ("upper-roman", 1),
    ("lower-roman", 2),
    ("upper-alpha", 3),
    ("lower-alpha", 4),
    ("circled", 18),
    ("hangul", 24),
    ("hangul-jamo", 25),
    ("hanja", 11),
    ("heavenly-stem-hanja", 30),
    ("korean-digital", 41),
];

/// The number formats of notes, as this format counts them.
const NOTE_FORMATS: [(&str, u16); 9] = [("decimal", 0), ("upper-roman", 1), ("lower-roman", 2), ("upper-alpha", 3), ("lower-alpha", 4), ("symbol", 9), ("circled", 18), ("hangul", 24), ("hangul-jamo", 25)];
const NOTE_PLACE: u16 = 0x303B;
const NOTE_RESTART: u16 = 0x303C;
const NOTE_START: u16 = 0x503F;
const NOTE_FORMAT: u16 = 0x5040;
const END_START: u16 = 0x5041;
const END_FORMAT: u16 = 0x5042;

/// How a section's notes are numbered and where they stand.
pub fn notes(look: &NoteLook) -> Vec<u8> {
    let mut g = Vec::new();
    let number = |f: &str| NOTE_FORMATS.iter().find(|(n, _)| *n == f).map(|(_, n)| n.to_le_bytes());
    if look.foot_place == "end" {
        put(&mut g, NOTE_PLACE, &[2]);
    }
    match look.foot_restart.as_str() {
        "section" => put(&mut g, NOTE_RESTART, &[1]),
        "page" => put(&mut g, NOTE_RESTART, &[2]),
        _ => {}
    }
    for (start, at, format, code) in [(look.foot_start, NOTE_START, &look.foot_format, NOTE_FORMAT), (look.end_start, END_START, &look.end_format, END_FORMAT)] {
        if start > 1 {
            put(&mut g, at, &(start.min(16383) as u16).to_le_bytes());
        }
        if let Some(n) = number(format) {
            put(&mut g, code, &n);
        }
    }
    g
}

/// One property of a section about its notes.
pub fn read_notes(look: &mut Option<NoteLook>, code: u16, v: &[u8]) {
    let n = u16::from(v.first().copied().unwrap_or(0)) | u16::from(v.get(1).copied().unwrap_or(0)) << 8;
    let usual = match code {
        NOTE_PLACE | NOTE_START | END_START => 1,
        NOTE_RESTART | NOTE_FORMAT => 0,
        END_FORMAT => 2,
        _ => return,
    };
    // (The usual ones are not said.)
    if n == usual && look.is_none() {
        return;
    }
    let look = look.get_or_insert_with(Default::default);
    let name = || NOTE_FORMATS.iter().find(|(_, f)| *f == n).map_or("", |(f, _)| f).to_string();
    match code {
        NOTE_PLACE => look.foot_place = if n == 1 { "" } else { "end" }.into(),
        NOTE_RESTART => look.foot_restart = ["", "section", "page"].get(usize::from(n)).copied().unwrap_or("").into(),
        NOTE_START => look.foot_start = u32::from(n),
        END_START => look.end_start = u32::from(n),
        NOTE_FORMAT => look.foot_format = name(),
        _ => look.end_format = name(),
    }
}

/// What a section has beyond its paper, margins and equal columns.
pub fn section(page: &PageSetup, border: &str, line_numbers: bool) -> Vec<u8> {
    let x = &page.x;
    let twips = |mm: f32| (util::mm_to_twips(mm) as u16).to_le_bytes();
    let mut g = Vec::new();
    if x.gutter > 0.0 {
        put(&mut g, GUTTER, &twips(x.gutter));
    }
    if page.columns > 1 && x.columns.len() == usize::from(page.columns) {
        put(&mut g, EVEN_COLUMNS, &[0]);
        for (k, [w, gap]) in x.columns.iter().enumerate() {
            let [a, b] = twips(*w);
            put(&mut g, COLUMN_WIDTH, &[k as u8, a, b]);
            let [a, b] = twips(*gap);
            put(&mut g, COLUMN_GAP, &[k as u8, a, b]);
        }
    }
    if let Some((_, n)) = FORMATS.iter().find(|(f, n)| *f == x.number_format && *n > 0) {
        put(&mut g, NUMBER_FORMAT, &[*n]);
    }
    let lines = x.lines.clone().or_else(|| line_numbers.then(|| LineNumbers { restart: "page".into(), ..Default::default() }));
    if let Some(l) = lines {
        put(&mut g, LINE_STEP, &(l.step.clamp(1, 100) as u16).to_le_bytes());
        if l.distance > 0.0 {
            put(&mut g, LINE_DISTANCE, &(pt_to_twips(l.distance) as u16).to_le_bytes());
        }
        // (The number before the first one.)
        if l.start > 1 {
            put(&mut g, LINE_START, &(l.start.min(32767) as u16 - 1).to_le_bytes());
        }
        put(&mut g, LINE_RESTART, &[match l.restart.as_str() { "page" => 0, "section" => 1, _ => 2 }]);
    }
    match x.valign.as_str() {
        "center" => put(&mut g, VALIGN, &[1]),
        "bottom" => put(&mut g, VALIGN, &[3]),
        _ => {}
    }
    let sides: Vec<String> = if x.has_borders() { x.borders.clone() } else if border.is_empty() { Vec::new() } else { vec![border.to_string(); 4] };
    if sides.len() == 4 {
        let pages: u16 = match x.border_pages.as_str() {
            "first" => 1,
            "notFirst" => 2,
            _ => 0,
        };
        put(&mut g, PAGE_BORDERS, &(pages | if x.border_text { 0 } else { 1 << 5 }).to_le_bytes());
        for (k, side) in ORDER.iter().enumerate() {
            if let Some(v) = line(&sides[*side], if x.border_space > 0.0 { x.border_space } else { 24.0 }) {
                put(&mut g, PAGE_BORDER + k as u16, &v);
            }
        }
    }
    g
}

/// One property of a section.
pub fn read_section(page: &mut PageSetup, code: u16, v: &[u8]) {
    let at = |i: usize| u16::from_le_bytes([v.get(i).copied().unwrap_or(0), v.get(i + 1).copied().unwrap_or(0)]);
    let b = v.first().copied().unwrap_or(0);
    let mm = |n: u16| crate::rtfx::mm_of(i32::from(n));
    let x = &mut page.x;
    match code {
        GUTTER => x.gutter = mm(at(0)),
        COLUMN_WIDTH | COLUMN_GAP if b < 16 => {
            let k = usize::from(b);
            if x.columns.len() <= k {
                x.columns.resize(k + 1, [0.0; 2]);
            }
            x.columns[k][usize::from(code == COLUMN_GAP)] = mm(at(1));
        }
        EVEN_COLUMNS if b != 0 => x.columns.clear(),
        NUMBER_FORMAT => x.number_format = FORMATS.iter().find(|(_, n)| *n == b).map_or("", |(f, _)| f).into(),
        LINE_STEP if at(0) > 0 => x.lines.get_or_insert_with(|| LineNumbers { restart: "page".into(), ..Default::default() }).step = if at(0) > 1 { u32::from(at(0)) } else { 0 },
        LINE_DISTANCE | LINE_START | LINE_RESTART => {
            if let Some(l) = &mut x.lines {
                match code {
                    LINE_DISTANCE => l.distance = round2(twips_to_pt(f32::from(at(0)))),
                    LINE_START => l.start = if at(0) > 0 { u32::from(at(0)) + 1 } else { 0 },
                    _ => l.restart = ["page", "section", ""].get(usize::from(b)).copied().unwrap_or("").into(),
                }
            }
        }
        VALIGN => x.valign = ["", "center", "", "bottom"].get(usize::from(b)).copied().unwrap_or("").into(),
        PAGE_BORDERS => {
            x.border_pages = ["", "first", "notFirst"].get(usize::from(b & 7)).copied().unwrap_or("").into();
            x.border_text = b >> 5 == 0;
        }
        _ if (PAGE_BORDER..PAGE_BORDER + 4).contains(&code) => {
            let (line, space) = css(v);
            x.borders.resize(4, String::new());
            if !line.is_empty() && (space - 24.0).abs() > 0.5 {
                x.border_space = space;
            }
            x.borders[ORDER[usize::from(code - PAGE_BORDER)]] = line;
        }
        _ => {}
    }
}
