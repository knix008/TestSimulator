//! The design model. A design is JSON (camelCase), the same object the page edits:
//!
//! ```text
//! Design  { format, app, meta {title, author, created, modified, description},
//!           width, height (CSS pixels, 96 per inch), unit (px | mm | cm | in), preset,
//!           palette [colour], pages [Page] }
//! Page    { id, name, background {color, gradient?, image?, imageFit, imageOpacity},
//!           elements [Element], notes, transition, duration }
//! Element { id, type, x, y, w, h, rot, opacity, locked, hidden, name, flipX, flipY, anim, link,
//!           shadow, … and the properties of its type }
//! ```
//!
//! Element types: `shape` (with optional text), `text`, `line`, `image`, `frame`, `draw`, `icon`,
//! `emoji`, `table`, `chart`, `qr` and `group` (children in the group's own coordinates). The page
//! (src/design/model.js) knows every property; the core keeps elements as JSON so nothing it does
//! not know is ever dropped, and [`normalize`] only fills what is missing.

use serde::Serialize;
use serde_json::{json, Map, Value};

pub const FORMAT: u64 = 1;
/// CSS pixels per inch: every length in a design is in these.
pub const PX_PER_IN: f64 = 96.0;
pub const PX_PER_MM: f64 = 96.0 / 25.4;

/// A design size the start page and File → New offer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preset {
    pub id: &'static str,
    pub group: &'static str,
    pub width: f64,
    pub height: f64,
    /// The unit the size is shown in.
    pub unit: &'static str,
}

const fn px(id: &'static str, group: &'static str, width: f64, height: f64) -> Preset {
    Preset { id, group, width, height, unit: "px" }
}

fn mm(id: &'static str, group: &'static str, width: f64, height: f64) -> Preset {
    Preset { id, group, width: (width * PX_PER_MM * 100.0).round() / 100.0, height: (height * PX_PER_MM * 100.0).round() / 100.0, unit: "mm" }
}

fn inch(id: &'static str, group: &'static str, width: f64, height: f64) -> Preset {
    Preset { id, group, width: width * PX_PER_IN, height: height * PX_PER_IN, unit: "in" }
}

/// Every preset size, by group: social media, presentations, print, video and screens, other.
pub fn presets() -> Vec<Preset> {
    vec![
        px("instagramPost", "social", 1080.0, 1080.0),
        px("instagramPortrait", "social", 1080.0, 1350.0),
        px("story", "social", 1080.0, 1920.0),
        px("facebookPost", "social", 1200.0, 630.0),
        px("facebookCover", "social", 1640.0, 624.0),
        px("xPost", "social", 1600.0, 900.0),
        px("linkedinPost", "social", 1200.0, 1200.0),
        px("linkedinBanner", "social", 1584.0, 396.0),
        px("xHeader", "social", 1500.0, 500.0),
        px("pinterestPin", "social", 1000.0, 1500.0),
        px("presentation", "presentation", 1920.0, 1080.0),
        px("presentation43", "presentation", 1024.0, 768.0),
        px("youtubeThumbnail", "video", 1280.0, 720.0),
        px("youtubeBanner", "video", 2560.0, 1440.0),
        px("desktopWallpaper", "video", 1920.0, 1080.0),
        px("phoneWallpaper", "video", 1080.0, 1920.0),
        mm("a4", "print", 210.0, 297.0),
        mm("a4Landscape", "print", 297.0, 210.0),
        mm("a3", "print", 297.0, 420.0),
        mm("a5", "print", 148.0, 210.0),
        mm("a6", "print", 105.0, 148.0),
        inch("letter", "print", 8.5, 11.0),
        inch("poster", "print", 18.0, 24.0),
        inch("flyer", "print", 8.5, 11.0),
        inch("businessCard", "print", 3.5, 2.0),
        inch("postcard", "print", 6.0, 4.0),
        inch("invitation", "print", 5.0, 7.0),
        inch("certificate", "print", 11.0, 8.5),
        mm("resume", "print", 210.0, 297.0),
        px("logo", "other", 500.0, 500.0),
        px("infographic", "other", 800.0, 2000.0),
        px("whiteboard", "other", 3000.0, 2000.0),
        px("emailHeader", "other", 600.0, 200.0),
        px("webBanner", "other", 728.0, 90.0),
        px("mediumRectangle", "other", 300.0, 250.0),
        px("skyscraper", "other", 160.0, 600.0),
        px("naverBlogHeader", "naver", 966.0, 300.0),
        px("naverBlogThumbnail", "naver", 1080.0, 1080.0),
        px("naverCafeHeader", "naver", 1080.0, 300.0),
        px("naverStoreDetail", "naver", 860.0, 2000.0),
        px("naverStoreThumbnail", "naver", 1000.0, 1000.0),
        px("naverPlace", "naver", 1280.0, 960.0),
        px("daumCafeHeader", "daum", 1100.0, 300.0),
        px("daumCafePost", "daum", 860.0, 1200.0),
        px("tistoryThumbnail", "daum", 1200.0, 630.0),
        px("tistoryHeader", "daum", 1600.0, 500.0),
        px("brunchCover", "daum", 1500.0, 1000.0),
        px("daumBanner", "daum", 640.0, 200.0),
    ]
}

pub fn preset(id: &str) -> Option<Preset> {
    presets().into_iter().find(|p| p.id == id)
}

/// A short random-looking id, unique enough inside one design ("e" + counter based).
pub fn new_id(prefix: &str, n: usize) -> String {
    // A fixed mix of the counter: stable output for tests, still unlikely to collide with the page's ids.
    let mut x = (n as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0x5bd1_e995;
    x ^= x >> 29;
    format!("{prefix}{:x}", x & 0xffff_ffff)
}

/// An empty page.
pub fn page(id: String, color: &str) -> Value {
    json!({
        "id": id,
        "name": "",
        "background": { "color": color },
        "elements": [],
        "notes": "",
        "transition": "none",
        "duration": 5,
    })
}

/// A new design of `width` × `height` pixels with one empty white page.
pub fn new_design(width: f64, height: f64, unit: &str, preset: &str, title: &str) -> Value {
    json!({
        "format": FORMAT,
        "app": "MyDesigner",
        "meta": { "title": title, "author": "", "created": "", "modified": "", "description": "" },
        "width": width,
        "height": height,
        "unit": unit,
        "preset": preset,
        "palette": [],
        "pages": [page(new_id("p", 1), "#ffffff")],
    })
}

fn set_default(map: &mut Map<String, Value>, key: &str, value: Value) {
    if !map.contains_key(key) || map[key].is_null() {
        map.insert(key.to_string(), value);
    }
}

fn number(value: &Value, default: f64) -> f64 {
    value.as_f64().filter(|n| n.is_finite()).unwrap_or(default)
}

/// Fills what a design read from a file (or made by an older version) lacks, and gives every
/// page and element an id. Unknown properties are kept.
pub fn normalize(mut design: Value) -> Value {
    if !design.is_object() {
        design = new_design(1080.0, 1080.0, "px", "instagramPost", "");
    }
    let mut counter = 0usize;
    let mut used = std::collections::HashSet::new();
    let map = design.as_object_mut().expect("an object");
    set_default(map, "format", json!(FORMAT));
    set_default(map, "app", json!("MyDesigner"));
    set_default(map, "meta", json!({}));
    if let Some(meta) = map.get_mut("meta").and_then(Value::as_object_mut) {
        for key in ["title", "author", "created", "modified", "description"] {
            set_default(meta, key, json!(""));
        }
    }
    let width = number(map.get("width").unwrap_or(&Value::Null), 1080.0).clamp(1.0, 20000.0);
    let height = number(map.get("height").unwrap_or(&Value::Null), 1080.0).clamp(1.0, 20000.0);
    map.insert("width".into(), json!(width));
    map.insert("height".into(), json!(height));
    set_default(map, "unit", json!("px"));
    set_default(map, "preset", json!("custom"));
    set_default(map, "palette", json!([]));
    set_default(map, "pages", json!([]));
    let pages = map.get_mut("pages").and_then(Value::as_array_mut).expect("pages");
    if pages.is_empty() {
        pages.push(page(String::new(), "#ffffff"));
    }
    let mut fresh = |prefix: &str, used: &mut std::collections::HashSet<String>| loop {
        counter += 1;
        let id = new_id(prefix, counter);
        if used.insert(id.clone()) {
            return id;
        }
    };
    for page in pages.iter_mut() {
        let Some(p) = page.as_object_mut() else { continue };
        let id = p.get("id").and_then(Value::as_str).unwrap_or("").to_string();
        if id.is_empty() || !used.insert(id) {
            p.insert("id".into(), json!(fresh("p", &mut used)));
        }
        set_default(p, "name", json!(""));
        set_default(p, "background", json!({ "color": "#ffffff" }));
        set_default(p, "elements", json!([]));
        set_default(p, "notes", json!(""));
        set_default(p, "transition", json!("none"));
        set_default(p, "duration", json!(5));
        if let Some(elements) = p.get_mut("elements").and_then(Value::as_array_mut) {
            elements.retain(Value::is_object);
            for el in elements.iter_mut() {
                normalize_element(el, &mut used, &mut fresh);
            }
        }
    }
    design
}

fn normalize_element(el: &mut Value, used: &mut std::collections::HashSet<String>, fresh: &mut dyn FnMut(&str, &mut std::collections::HashSet<String>) -> String) {
    let Some(e) = el.as_object_mut() else { return };
    let id = e.get("id").and_then(Value::as_str).unwrap_or("").to_string();
    if id.is_empty() || !used.insert(id) {
        e.insert("id".into(), json!(fresh("e", used)));
    }
    set_default(e, "type", json!("shape"));
    for key in ["x", "y", "rot"] {
        let n = number(e.get(key).unwrap_or(&Value::Null), 0.0);
        e.insert(key.into(), json!(n));
    }
    for key in ["w", "h"] {
        let n = number(e.get(key).unwrap_or(&Value::Null), 100.0).max(0.0);
        e.insert(key.into(), json!(n));
    }
    let opacity = number(e.get("opacity").unwrap_or(&Value::Null), 1.0).clamp(0.0, 1.0);
    e.insert("opacity".into(), json!(opacity));
    if let Some(children) = e.get_mut("children").and_then(Value::as_array_mut) {
        children.retain(Value::is_object);
        for child in children.iter_mut() {
            normalize_element(child, used, fresh);
        }
    }
}

/// Counts for the Design panel and the guide: pages, elements by type, words of text.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stats {
    pub pages: usize,
    pub elements: usize,
    pub words: usize,
    pub characters: usize,
    pub pictures: usize,
    pub by_type: std::collections::BTreeMap<String, usize>,
}

pub fn stats(design: &Value) -> Stats {
    let mut s = Stats::default();
    fn walk(el: &Value, s: &mut Stats) {
        let kind = el.get("type").and_then(Value::as_str).unwrap_or("shape").to_string();
        if kind == "image" || (kind == "frame" && el.get("src").and_then(Value::as_str).is_some_and(|v| !v.is_empty())) {
            s.pictures += 1;
        }
        s.elements += 1;
        *s.by_type.entry(kind).or_default() += 1;
        let mut text = String::new();
        if let Some(t) = el.get("text").and_then(Value::as_str) {
            text.push_str(t);
        }
        if let Some(rows) = el.get("rows").and_then(Value::as_array) {
            for cell in rows.iter().filter_map(Value::as_array).flatten() {
                text.push(' ');
                text.push_str(cell.as_str().unwrap_or(""));
            }
        }
        s.words += text.split_whitespace().count();
        s.characters += text.chars().filter(|c| !c.is_whitespace()).count();
        for child in el.get("children").and_then(Value::as_array).into_iter().flatten() {
            walk(child, s);
        }
    }
    for page in design.get("pages").and_then(Value::as_array).into_iter().flatten() {
        s.pages += 1;
        for el in page.get("elements").and_then(Value::as_array).into_iter().flatten() {
            walk(el, &mut s);
        }
    }
    s
}

/// Every text of the design, page by page (find, the Design panel).
pub fn texts(design: &Value) -> Vec<(usize, String, String)> {
    let mut out = Vec::new();
    fn walk(el: &Value, page: usize, out: &mut Vec<(usize, String, String)>) {
        if let Some(t) = el.get("text").and_then(Value::as_str) {
            out.push((page, el.get("id").and_then(Value::as_str).unwrap_or("").to_string(), t.to_string()));
        }
        for child in el.get("children").and_then(Value::as_array).into_iter().flatten() {
            walk(child, page, out);
        }
    }
    for (i, page) in design.get("pages").and_then(Value::as_array).into_iter().flatten().enumerate() {
        for el in page.get("elements").and_then(Value::as_array).into_iter().flatten() {
            walk(el, i, &mut out);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn presets_have_unique_ids_and_sane_sizes() {
        let list = presets();
        let mut ids: Vec<_> = list.iter().map(|p| p.id).collect();
        ids.sort();
        ids.dedup();
        assert_eq!(ids.len(), list.len());
        assert!(list.iter().all(|p| p.width >= 50.0 && p.height >= 50.0));
        let a4 = preset("a4").unwrap();
        assert!((a4.width - 793.7).abs() < 0.1, "{}", a4.width);
    }

    #[test]
    fn normalize_fills_and_dedups_ids() {
        let d = normalize(json!({ "pages": [{ "id": "a", "elements": [{ "id": "x", "type": "text" }, { "id": "x" }, 3] }, { "id": "a" }] }));
        let pages = d["pages"].as_array().unwrap();
        assert_ne!(pages[0]["id"], pages[1]["id"]);
        let els = pages[0]["elements"].as_array().unwrap();
        assert_eq!(els.len(), 2);
        assert_ne!(els[0]["id"], els[1]["id"]);
        assert_eq!(els[1]["type"], "shape");
        assert_eq!(els[0]["opacity"], 1.0);
        assert_eq!(d["width"], 1080.0);
        assert_eq!(pages[1]["background"]["color"], "#ffffff");
    }

    #[test]
    fn stats_count_words_and_types() {
        let d = json!({ "pages": [{ "elements": [
            { "type": "text", "text": "Hello big world" },
            { "type": "table", "rows": [["a b", "c"]] },
            { "type": "group", "children": [{ "type": "image", "src": "x" }] },
        ] }] });
        let s = stats(&d);
        assert_eq!(s.pages, 1);
        assert_eq!(s.elements, 4);
        assert_eq!(s.words, 6);
        assert_eq!(s.pictures, 1);
        assert_eq!(s.by_type["text"], 1);
    }
}
