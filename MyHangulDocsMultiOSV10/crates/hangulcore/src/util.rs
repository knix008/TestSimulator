//! Small helpers.
use sha2::{Digest, Sha256};
use std::cell::Cell;

thread_local! {
    static SEED: Cell<[u8; 32]> = const { Cell::new([0; 32]) };
    static WATCH: Cell<Option<fn(Stage, u32, u32)>> = const { Cell::new(None) };
}
/// What long work is doing.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Stage { Read = 1, Layout = 2, Pages = 3, Pictures = 4, Write = 5 }
/// Who hears how far long work is.
pub fn on_progress(f: fn(Stage, u32, u32)) { WATCH.set(Some(f)) }
pub fn progress(stage: Stage, done: usize, total: usize) {
    if let Some(f) = WATCH.get() { f(stage, done as u32, total as u32) }
}
/// Real randomness from the program around the engine; the engine has none of its own.
pub fn seed(bytes: &[u8]) {
    SEED.set(Sha256::new().chain_update(SEED.get()).chain_update(bytes).finalize().into());
}
pub fn random() -> [u8; 16] {
    #[cfg(not(target_arch = "wasm32"))]
    seed(&std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos()).to_le_bytes());
    seed(b"next");
    Sha256::digest(SEED.get())[..16].try_into().unwrap()
}

pub fn esc(s: &str) -> String {
    let mut o = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '&' => o += "&amp;",
            '<' => o += "&lt;",
            '>' => o += "&gt;",
            '"' => o += "&quot;",
            '\n' => o += "&#10;",
            c if (c as u32) < 32 && c != '\t' => {}
            c => o.push(c),
        }
    }
    o
}
/// Days since 1970 of a date.
pub fn days(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    era * 146097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719468
}
/// Year, month, day, hour, minute, second.
pub fn date(t: i64) -> [i64; 6] {
    let z = t.div_euclid(86400) + 719468;
    let s = t.rem_euclid(86400);
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    [yoe + era * 400 + (m <= 2) as i64, m, doy - (153 * mp + 2) / 5 + 1, s / 3600, s / 60 % 60, s % 60]
}
pub fn time_text(t: i64) -> String {
    let [y, m, d, h, n, s] = date(t);
    format!("{y:04}-{m:02}-{d:02}T{h:02}:{n:02}:{s:02}Z")
}
pub fn time_of(s: &str) -> i64 {
    let v: Vec<i64> = s.split(|c: char| !c.is_ascii_digit()).filter_map(|x| x.parse().ok()).collect();
    if v.len() < 3 {
        return 0;
    }
    let g = |i: usize| v.get(i).copied().unwrap_or(0);
    days(v[0], v[1], v[2]) * 86400 + g(3) * 3600 + g(4) * 60 + g(5)
}

/// Width and height of a picture in pixels, from its first bytes.
pub fn image_size(d: &[u8]) -> Option<(u32, u32)> {
    let be = |i: usize| Some(u32::from_be_bytes(d.get(i..i + 4)?.try_into().ok()?));
    let le = |i: usize| Some(u32::from_le_bytes(d.get(i..i + 4)?.try_into().ok()?));
    let le2 = |i: usize| Some(u16::from_le_bytes(d.get(i..i + 2)?.try_into().ok()?) as u32);
    let be2 = |i: usize| Some(u16::from_be_bytes(d.get(i..i + 2)?.try_into().ok()?) as u32);
    if d.starts_with(b"\x89PNG") {
        return Some((be(16)?, be(20)?));
    }
    if d.starts_with(b"GIF8") {
        return Some((le2(6)?, le2(8)?));
    }
    if d.starts_with(b"BM") {
        return Some((le(18)?, (le(22)? as i32).unsigned_abs()));
    }
    if d.starts_with(&[0xFF, 0xD8]) {
        let mut i = 2;
        while i + 9 < d.len() {
            if d[i] != 0xFF {
                i += 1;
                continue;
            }
            let k = d[i + 1];
            if matches!(k, 0xC0..=0xC3 | 0xC5..=0xC7 | 0xC9..=0xCB | 0xCD..=0xCF) {
                return Some((be2(i + 7)?, be2(i + 5)?));
            }
            i += if k == 0xFF { 1 } else if (0xD0..=0xD9).contains(&k) || k == 1 { 2 } else { 2 + be2(i + 2)? as usize };
        }
        return None;
    }
    if d.starts_with(b"RIFF") && d.get(8..12) == Some(b"WEBP") {
        return match d.get(12..16)? {
            b"VP8X" => Some(((le(24)? & 0xFF_FFFF) + 1, (le(27).or(le(26).map(|v| v >> 8))? & 0xFF_FFFF) + 1)),
            b"VP8L" => { let v = le(21)?; Some(((v & 0x3FFF) + 1, (v >> 14 & 0x3FFF) + 1)) }
            _ => Some((le2(26)? & 0x3FFF, le2(28)? & 0x3FFF)),
        };
    }
    None
}
