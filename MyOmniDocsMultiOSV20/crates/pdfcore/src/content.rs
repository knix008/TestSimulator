//! Helpers for writing content streams: the standard sans font, colors, text encoding.

use crate::obj::{fmt_num, name, Dict};

/// Advance widths (1/1000 em) of the standard sans font for ASCII 32..=126.
pub(crate) const SANS_W: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556,
    556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667,
    556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556,
    556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722,
    500, 500, 500, 334, 260, 334, 584,
];

/// Bold variant widths for the same range.
const SANS_BOLD_W: [u16; 95] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556,
    556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722,
    611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556,
    611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778,
    556, 556, 500, 389, 280, 389, 584,
];

const WIN_HIGH: [(char, u8); 27] = [
    ('€', 0x80), ('‚', 0x82), ('ƒ', 0x83), ('„', 0x84), ('…', 0x85), ('†', 0x86), ('‡', 0x87), ('ˆ', 0x88),
    ('‰', 0x89), ('Š', 0x8a), ('‹', 0x8b), ('Œ', 0x8c), ('Ž', 0x8e), ('‘', 0x91), ('’', 0x92), ('“', 0x93),
    ('”', 0x94), ('•', 0x95), ('–', 0x96), ('—', 0x97), ('˜', 0x98), ('™', 0x99), ('š', 0x9a), ('›', 0x9b),
    ('œ', 0x9c), ('ž', 0x9e), ('Ÿ', 0x9f),
];

/// Encode for the standard font with WinAnsiEncoding; characters it cannot show become '?'.
pub fn winansi(s: &str) -> Vec<u8> {
    s.chars()
        .map(|c| match c as u32 {
            0x20..=0x7e | 0xa0..=0xff => c as u8,
            _ => WIN_HIGH.iter().find(|(k, _)| *k == c).map(|(_, v)| *v).unwrap_or(b'?'),
        })
        .collect()
}

/// Width of an encoded string in 1/1000 em.
pub fn width(enc: &[u8], bold: bool) -> f64 {
    let t = if bold { &SANS_BOLD_W } else { &SANS_W };
    enc.iter().map(|&b| if (32..=126).contains(&b) { t[(b - 32) as usize] as f64 } else { 556.0 }).sum()
}

/// Advance widths of the standard serif font (regular, bold) for ASCII 32..=126.
const SERIF_W: [[u16; 95]; 2] = [
    [
        250, 333, 408, 500, 500, 833, 778, 180, 333, 333, 500, 564, 250, 333, 250, 278, 500, 500, 500, 500, 500, 500, 500, 500,
        500, 500, 278, 278, 564, 564, 564, 444, 921, 722, 667, 667, 722, 611, 556, 722, 722, 333, 389, 722, 611, 889, 722, 722,
        556, 722, 667, 556, 611, 722, 722, 944, 722, 722, 611, 333, 278, 333, 469, 500, 333, 444, 500, 444, 500, 444, 333, 500,
        500, 278, 278, 500, 278, 778, 500, 500, 500, 500, 333, 389, 278, 500, 500, 722, 500, 500, 444, 480, 200, 480, 541,
    ],
    [
        250, 333, 555, 500, 500, 1000, 833, 278, 333, 333, 500, 570, 250, 333, 250, 278, 500, 500, 500, 500, 500, 500, 500, 500,
        500, 500, 333, 333, 570, 570, 570, 500, 930, 722, 667, 722, 722, 667, 611, 778, 778, 389, 500, 778, 667, 944, 722, 778,
        611, 778, 722, 556, 667, 722, 722, 1000, 722, 722, 667, 333, 278, 333, 581, 500, 333, 500, 556, 444, 556, 444, 333, 500,
        556, 278, 333, 556, 278, 833, 556, 500, 556, 556, 444, 389, 333, 556, 500, 722, 500, 500, 444, 394, 220, 394, 520,
    ],
];

/// The advance of `c` in the standard font a file names without giving its widths.
pub fn standard_width(base_font: &[u8], c: u8) -> Option<f64> {
    let nm = String::from_utf8_lossy(base_font).to_lowercase();
    let bold = nm.contains("bold");
    let i = (c as usize).checked_sub(32).filter(|&i| i < 95)?;
    if nm.starts_with("helvetica") || nm.starts_with("arial") {
        Some(width(&[c], bold))
    } else if nm.starts_with("times") {
        Some(SERIF_W[usize::from(bold)][i] as f64)
    } else if nm.starts_with("courier") {
        Some(600.0)
    } else {
        None
    }
}

pub fn font_dict(bold: bool) -> Dict {
    Dict::new()
        .with("Type", name("Font"))
        .with("Subtype", name("Type1"))
        .with("BaseFont", name(if bold { "Helvetica-Bold" } else { "Helvetica" }))
        .with("Encoding", name("WinAnsiEncoding"))
}

/// A string literal for a content stream.
pub fn lit(b: &[u8]) -> String {
    let mut s = String::from("(");
    for &c in b {
        match c {
            b'(' | b')' | b'\\' => {
                s.push('\\');
                s.push(c as char);
            }
            0x20..=0x7e => s.push(c as char),
            _ => s.push_str(&format!("\\{:03o}", c)),
        }
    }
    s.push(')');
    s
}

/// Parse "#rgb", "#rrggbb", "rgb(r,g,b)" or a few names; components 0..1.
pub fn parse_color(s: &str) -> Option<[f64; 3]> {
    let s = s.trim();
    if let Some(h) = s.strip_prefix('#') {
        let v: Vec<u8> = match h.len() {
            3 | 4 => h.chars().take(3).map(|c| c.to_digit(16).map(|d| (d * 17) as u8)).collect::<Option<_>>()?,
            6 | 8 => (0..3).map(|i| u8::from_str_radix(&h[i * 2..i * 2 + 2], 16).ok()).collect::<Option<_>>()?,
            _ => return None,
        };
        return Some([v[0] as f64 / 255.0, v[1] as f64 / 255.0, v[2] as f64 / 255.0]);
    }
    if let Some(inner) = s.strip_prefix("rgb(").or_else(|| s.strip_prefix("rgba(")) {
        let v: Vec<f64> = inner.trim_end_matches(')').split(',').filter_map(|t| t.trim().parse().ok()).collect();
        if v.len() >= 3 {
            return Some([v[0] / 255.0, v[1] / 255.0, v[2] / 255.0]);
        }
    }
    match s {
        "black" => Some([0.0; 3]),
        "white" => Some([1.0; 3]),
        "red" => Some([1.0, 0.0, 0.0]),
        "green" => Some([0.0, 0.5, 0.0]),
        "blue" => Some([0.0, 0.0, 1.0]),
        "yellow" => Some([1.0, 1.0, 0.0]),
        "gray" | "grey" => Some([0.5; 3]),
        _ => None,
    }
}

pub fn color_hex(c: [f64; 3]) -> String {
    let b = |v: f64| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02x}{:02x}{:02x}", b(c[0]), b(c[1]), b(c[2]))
}

pub fn rgb_op(c: [f64; 3], stroke: bool) -> String {
    format!("{} {} {} {}", fmt_num(c[0]), fmt_num(c[1]), fmt_num(c[2]), if stroke { "RG" } else { "rg" })
}

pub fn n(v: f64) -> String {
    fmt_num(v)
}
