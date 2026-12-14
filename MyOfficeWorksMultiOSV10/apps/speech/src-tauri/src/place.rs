//! window.json in the app data folder: the main window's place (size, position, maximised) and the
//! page's background colour / theme kind, so the next start builds the window where it was and in
//! the theme's colour (no white flash, no jump when the page starts).
use serde_json::{json, Map, Value};
use std::path::{Path, PathBuf};

pub const MIN_W: f64 = 1280.0;
pub const MIN_H: f64 = 720.0;

fn file(dir: &Path) -> PathBuf {
    dir.join("window.json")
}

pub fn read(dir: &Path) -> Map<String, Value> {
    std::fs::read_to_string(file(dir))
        .ok()
        .and_then(|s| serde_json::from_str::<Value>(&s).ok())
        .and_then(|v| v.as_object().cloned())
        .unwrap_or_default()
}

/// Read / modify / write, so one setting never drops another.
pub fn update(dir: &Path, change: impl FnOnce(&mut Map<String, Value>)) -> Result<(), String> {
    let mut cfg = read(dir);
    change(&mut cfg);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    std::fs::write(file(dir), Value::Object(cfg).to_string()).map_err(|e| e.to_string())
}

/// The minimum client width the page measured from its tool bars last time (logical px): the window is built
/// with it, so it never grows a little just after the start (user report 2026-12-05).
pub fn saved_min_width(cfg: &Map<String, Value>) -> f64 {
    cfg.get("minWidth").and_then(Value::as_f64).filter(|v| v.is_finite() && *v > 0.0 && *v < 8000.0).unwrap_or(MIN_W).max(MIN_W)
}

pub fn parse_hex(hex: &str) -> Option<(u8, u8, u8)> {
    let h = hex.trim().strip_prefix('#')?;
    if h.len() != 6 || !h.is_ascii() {
        return None;
    }
    let byte = |i: usize| u8::from_str_radix(&h[i..i + 2], 16).ok();
    Some((byte(0)?, byte(2)?, byte(4)?))
}

/// The colour to build the window in: the saved background, else the saved theme kind's.
pub fn background(cfg: &Map<String, Value>) -> Option<(u8, u8, u8)> {
    if let Some(rgb) = cfg.get("background").and_then(Value::as_str).and_then(parse_hex) {
        return Some(rgb);
    }
    match cfg.get("theme").and_then(Value::as_str) {
        Some("dark") => Some((0x1e, 0x1f, 0x22)),
        Some("light") => Some((0xf3, 0xf4, 0xf6)),
        _ => None,
    }
}

/// Where the window was last time. A position off every monitor work area (`areas`, logical px)
/// is dropped, so the window never comes back somewhere the user cannot reach it.
pub fn recall(cfg: &Map<String, Value>, areas: &[(f64, f64, f64, f64)]) -> Value {
    let Some(w) = cfg.get("window") else {
        return Value::Null;
    };
    let num = |k: &str| w.get(k).and_then(Value::as_f64).filter(|v| v.is_finite());
    let (Some(sw), Some(sh)) = (num("width"), num("height")) else {
        return Value::Null;
    };
    let width = sw.round().max(MIN_W);
    let height = sh.round().max(MIN_H);
    let maximized = w.get("maximized").and_then(Value::as_bool).unwrap_or(false);
    let plain = json!({ "width": width, "height": height, "maximized": maximized });
    let (Some(x), Some(y)) = (num("x"), num("y")) else {
        return plain;
    };
    let visible = areas.is_empty()
        || areas.iter().any(|&(ax, ay, aw, ah)| x < ax + aw - 48.0 && x + width > ax + 48.0 && y < ay + ah - 48.0 && y + height > ay);
    if !visible {
        return plain;
    }
    json!({ "x": x.round(), "y": y.round(), "width": width, "height": height, "maximized": maximized })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remembers_place_and_colour() {
        let dir = tempfile::tempdir().unwrap();
        assert!(recall(&read(dir.path()), &[]).is_null());
        update(dir.path(), |c| {
            c.insert("window".into(), json!({ "x": 100, "y": 50, "width": 900, "height": 800, "maximized": true }));
            c.insert("theme".into(), json!("dark"));
        })
        .unwrap();
        let cfg = read(dir.path());
        let place = recall(&cfg, &[(0.0, 0.0, 1920.0, 1040.0)]);
        // Never smaller than the minimum size
        assert_eq!(place, json!({ "x": 100.0, "y": 50.0, "width": 1280.0, "height": 800.0, "maximized": true }));
        // A monitor that is gone: size kept, position dropped
        assert!(recall(&cfg, &[(3000.0, 0.0, 1920.0, 1040.0)]).get("x").is_none());
        assert_eq!(background(&cfg), Some((0x1e, 0x1f, 0x22)));
        update(dir.path(), |c| {
            c.insert("background".into(), json!("#102030"));
        })
        .unwrap();
        let cfg = read(dir.path());
        assert_eq!(background(&cfg), Some((0x10, 0x20, 0x30)));
        assert!(cfg.contains_key("window"), "one setting never drops another");
        assert_eq!(parse_hex("#12345"), None);
    }
}
