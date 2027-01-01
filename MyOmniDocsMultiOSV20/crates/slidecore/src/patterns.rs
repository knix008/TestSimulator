//! Pattern fills: two colours in an eight by eight tile. The page draws them from `all()`; formats without
//! patterns get the tile as a picture.

use crate::model::Fill;
use crate::util;

pub const NAMES: [&str; 54] = [
    "pct5", "pct10", "pct20", "pct25", "pct30", "pct40", "pct50", "pct60", "pct70", "pct75", "pct80", "pct90", "ltHorz", "ltVert", "ltDnDiag", "ltUpDiag", "dkHorz", "dkVert", "dkDnDiag", "dkUpDiag", "wdDnDiag", "wdUpDiag", "narHorz",
    "narVert", "horz", "vert", "dnDiag", "upDiag", "dashDnDiag", "dashUpDiag", "dashHorz", "dashVert", "cross", "diagCross", "smGrid", "lgGrid", "dotGrid", "smCheck", "lgCheck", "smConfetti", "lgConfetti", "horzBrick", "diagBrick",
    "openDmnd", "solidDmnd", "dotDmnd", "weave", "plaid", "divot", "shingle", "sphere", "wave", "trellis", "zigZag",
];

const BAYER: [[u8; 8]; 8] = [
    [0, 32, 8, 40, 2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44, 4, 36, 14, 46, 6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [3, 35, 11, 43, 1, 33, 9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47, 7, 39, 13, 45, 5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21],
];

/// The eight rows of a pattern, the leftmost point in the highest bit.
pub fn rows(name: &str) -> [u8; 8] {
    if let Some(p) = name.strip_prefix("pct").and_then(|n| n.parse::<u32>().ok()) {
        return make(|x, y| u32::from(BAYER[y][x]) * 100 < p * 64);
    }
    match name {
        "ltHorz" => make(|_, y| y % 4 == 0),
        "ltVert" => make(|x, _| x % 4 == 0),
        "ltDnDiag" => make(|x, y| (x + 8 - y) % 4 == 0),
        "ltUpDiag" => make(|x, y| (x + y) % 4 == 3),
        "dkHorz" => make(|_, y| y % 4 < 2),
        "dkVert" => make(|x, _| x % 4 < 2),
        "dkDnDiag" => make(|x, y| (x + 8 - y) % 4 < 2),
        "dkUpDiag" => make(|x, y| (x + y) % 4 > 1),
        "wdDnDiag" => make(|x, y| (x + 8 - y) % 8 < 3),
        "wdUpDiag" => make(|x, y| (x + y) % 8 > 4),
        "narHorz" => make(|_, y| y % 2 == 0),
        "narVert" => make(|x, _| x % 2 == 0),
        "horz" => make(|_, y| y == 0),
        "vert" => make(|x, _| x == 0),
        "dnDiag" => make(|x, y| x == y),
        "upDiag" => make(|x, y| x + y == 7),
        "dashDnDiag" => [0, 0, 0x88, 0x44, 0x22, 0x11, 0, 0],
        "dashUpDiag" => [0, 0, 0x11, 0x22, 0x44, 0x88, 0, 0],
        "dashHorz" => [0xF0, 0, 0, 0, 0x0F, 0, 0, 0],
        "dashVert" => [0x80, 0x80, 0x80, 0x80, 0x08, 0x08, 0x08, 0x08],
        "cross" => make(|x, y| x == 0 || y == 0),
        "diagCross" => make(|x, y| x == y || x + y == 7),
        "smGrid" => make(|x, y| x % 4 == 0 || y % 4 == 0),
        "lgGrid" => make(|x, y| x == 0 || y == 0),
        "dotGrid" => make(|x, y| x == 0 && y % 2 == 0 || y == 0 && x % 2 == 0),
        "smCheck" => make(|x, y| (x / 2 + y / 2) % 2 == 0),
        "lgCheck" => make(|x, y| (x / 4 + y / 4) % 2 == 0),
        "smConfetti" => [0x80, 0x08, 0x40, 0x02, 0x10, 0x01, 0x20, 0x04],
        "lgConfetti" => [0xB1, 0x30, 0x03, 0x1B, 0xD8, 0xC0, 0x0C, 0x8D],
        "horzBrick" => [0xFF, 0x80, 0x80, 0x80, 0xFF, 0x08, 0x08, 0x08],
        "diagBrick" => [0x01, 0x02, 0x04, 0x08, 0x18, 0x24, 0x42, 0x81],
        "openDmnd" => [0x10, 0x28, 0x44, 0x82, 0x44, 0x28, 0x10, 0],
        "solidDmnd" => [0x10, 0x38, 0x7C, 0xFE, 0x7C, 0x38, 0x10, 0],
        "dotDmnd" => [0x80, 0, 0x22, 0, 0x08, 0, 0x22, 0],
        "weave" => [0x88, 0x54, 0x22, 0x45, 0x88, 0x14, 0x22, 0x51],
        "plaid" => [0xAA, 0x55, 0xAA, 0x55, 0xF0, 0xF0, 0xF0, 0xF0],
        "divot" => [0, 0x10, 0x08, 0x10, 0, 0x01, 0x80, 0x01],
        "shingle" => [0x03, 0x84, 0x48, 0x30, 0x0C, 0x02, 0x01, 0x01],
        "sphere" => [0x77, 0x89, 0x8F, 0x8F, 0x77, 0x98, 0xF8, 0xF8],
        "wave" => [0, 0x18, 0x25, 0xC0, 0, 0x18, 0x25, 0xC0],
        "trellis" => [0xFF, 0x66, 0xFF, 0x99, 0xFF, 0x66, 0xFF, 0x99],
        "zigZag" => [0x81, 0x42, 0x24, 0x18, 0x81, 0x42, 0x24, 0x18],
        _ => rows("pct50"),
    }
}

fn make(on: impl Fn(usize, usize) -> bool) -> [u8; 8] {
    let mut out = [0u8; 8];
    for (y, row) in out.iter_mut().enumerate() {
        for x in 0..8 {
            if on(x, y) {
                *row |= 0x80 >> x;
            }
        }
    }
    out
}

/// Every pattern with its rows, for the page.
pub fn all() -> serde_json::Value {
    serde_json::Value::Array(NAMES.iter().map(|n| serde_json::json!({ "id": n, "rows": rows(n) })).collect())
}

/// A pattern as a picture (PNG, a data URL).
pub fn picture(pattern: &str, color: &str, back: &str) -> String {
    let rgb = |c: &str, d: (u8, u8, u8)| util::rgb(c).unwrap_or(d);
    let (f, b) = (rgb(color, (0, 0, 0)), rgb(back, (255, 255, 255)));
    let mut raw = Vec::new();
    for row in rows(pattern) {
        raw.push(0);
        for x in 0..8 {
            let c = if row & (0x80 >> x) != 0 { f } else { b };
            raw.extend([c.0, c.1, c.2]);
        }
    }
    // One stored block: so little does not need packing.
    let mut z = vec![0x78, 0x01, 1];
    z.extend((raw.len() as u16).to_le_bytes());
    z.extend((!(raw.len() as u16)).to_le_bytes());
    z.extend(&raw);
    let (mut a, mut s) = (1u32, 0u32);
    for v in &raw {
        a = (a + u32::from(*v)) % 65521;
        s = (s + a) % 65521;
    }
    z.extend((s << 16 | a).to_be_bytes());
    let mut png = vec![0x89, b'P', b'N', b'G', 13, 10, 26, 10];
    let mut chunk = |kind: &[u8], data: &[u8]| {
        png.extend((data.len() as u32).to_be_bytes());
        let at = png.len();
        png.extend(kind);
        png.extend(data);
        let mut crc = u32::MAX;
        for v in &png[at..] {
            crc ^= u32::from(*v);
            for _ in 0..8 {
                crc = if crc & 1 != 0 { crc >> 1 ^ 0xEDB8_8320 } else { crc >> 1 };
            }
        }
        png.extend((!crc).to_be_bytes());
    };
    chunk(b"IHDR", &[0, 0, 0, 8, 0, 0, 0, 8, 8, 2, 0, 0, 0]);
    chunk(b"IDAT", &z);
    chunk(b"IEND", &[]);
    util::data_url(&png, "pattern.png")
}

/// The fill for formats that have no patterns: its tile.
pub fn as_picture(f: &Fill) -> Option<Fill> {
    match f {
        Fill::Pattern { pattern, color, back } => Some(Fill::Image { src: picture(pattern, color, back), fit: Some("tile".into()) }),
        _ => None,
    }
}
