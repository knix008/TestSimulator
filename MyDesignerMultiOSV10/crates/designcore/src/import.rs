//! Files that become a design: a picture (one page of its size), SVG (likewise), text and Markdown
//! (a title and text boxes, a page per `---` or heading 1), CSV / TSV (a table and a chart), a
//! design as JSON, PowerPoint (pptx.rs) and MyDesigner's own .mdsn (mdsn.rs).

use crate::el;
use crate::model;
use crate::util;
use serde_json::{json, Value};

const MAX_SIDE: f64 = 4000.0;

/// The size a picture is shown at: its own, at most MAX_SIDE on its longer side.
fn fitted(w: f64, h: f64) -> (f64, f64) {
    let scale = (MAX_SIDE / w.max(h)).min(1.0);
    ((w * scale).round().max(1.0), (h * scale).round().max(1.0))
}

/// A picture as a one-page design of its own size, the picture filling the page.
pub fn image(bytes: &[u8], name: &str, title: &str) -> util::Result<Value> {
    let mime = util::image_mime(bytes, name);
    if !mime.starts_with("image/") {
        return Err("not a picture".into());
    }
    let (nw, nh) = if mime == "image/svg+xml" { svg_size(&util::decode_text(bytes)) } else { util::image_size(bytes).map(|(w, h)| (w as f64, h as f64)).unwrap_or((1080.0, 1080.0)) };
    let (w, h) = fitted(nw, nh);
    let src = format!("data:{mime};base64,{}", base64::Engine::encode(&base64::engine::general_purpose::STANDARD, bytes));
    let mut design = model::new_design(w, h, "px", "custom", title);
    design["pages"][0]["elements"] = json!([el::with(el::image(0.0, 0.0, w, h, &src, nw, nh), json!({ "name": title }))]);
    Ok(model::normalize(design))
}

/// The size of an SVG: width and height (in px, pt, mm, cm, in), else its viewBox, else 1080².
pub fn svg_size(text: &str) -> (f64, f64) {
    let Ok(doc) = roxmltree::Document::parse(text) else { return (1080.0, 1080.0) };
    let svg = doc.root_element();
    let length = |name: &str| svg.attribute(name).and_then(svg_length);
    let view: Option<Vec<f64>> = svg.attribute("viewBox").map(|v| v.split(|c: char| c == ',' || c.is_whitespace()).filter_map(|n| n.parse().ok()).collect());
    let (vw, vh) = view.filter(|v| v.len() == 4 && v[2] > 0.0 && v[3] > 0.0).map_or((None, None), |v| (Some(v[2]), Some(v[3])));
    match (length("width"), length("height")) {
        (Some(w), Some(h)) => (w, h),
        (Some(w), None) => (w, vw.zip(vh).map_or(w, |(a, b)| w * b / a)),
        (None, Some(h)) => (vw.zip(vh).map_or(h, |(a, b)| h * a / b), h),
        (None, None) => (vw.unwrap_or(1080.0), vh.unwrap_or(1080.0)),
    }
}

fn svg_length(value: &str) -> Option<f64> {
    let v = value.trim();
    if v.ends_with('%') {
        return None;
    }
    let (number, factor) = [("px", 1.0), ("pt", 96.0 / 72.0), ("mm", model::PX_PER_MM), ("cm", model::PX_PER_MM * 10.0), ("in", model::PX_PER_IN), ("pc", 16.0)]
        .iter()
        .find(|(unit, _)| v.ends_with(unit))
        .map_or((v, 1.0), |(unit, f)| (&v[..v.len() - unit.len()], *f));
    number.trim().parse::<f64>().ok().filter(|n| *n > 0.0).map(|n| n * factor)
}

/// Text or Markdown: a presentation-sized design, a page for each part. A part starts at a
/// heading 1 (`# …`) or after a `---` line; its first line is the title and the rest the text.
pub fn text(source: &str, markdown: bool, title: &str) -> Value {
    let (w, h) = (1920.0, 1080.0);
    let mut design = model::new_design(w, h, "px", "presentation", title);
    let mut parts: Vec<Vec<String>> = vec![Vec::new()];
    for line in source.replace("\r\n", "\n").lines() {
        let trimmed = line.trim();
        if markdown && (trimmed == "---" || trimmed == "***") {
            parts.push(Vec::new());
            continue;
        }
        if markdown && trimmed.starts_with("# ") && parts.last().is_some_and(|p| p.iter().any(|l| !l.trim().is_empty())) {
            parts.push(Vec::new());
        }
        parts.last_mut().expect("a part").push(line.to_string());
    }
    parts.retain(|p| p.iter().any(|l| !l.trim().is_empty()));
    if parts.is_empty() {
        parts.push(vec![String::new()]);
    }
    let clean = |l: &str| -> String {
        let mut s = l.trim().to_string();
        if markdown {
            s = s.trim_start_matches('#').trim().to_string();
            for mark in ["**", "__", "`"] {
                s = s.replace(mark, "");
            }
            if let Some(rest) = s.strip_prefix("- ").or_else(|| s.strip_prefix("* ")) {
                s = format!("• {rest}");
            }
        }
        s
    };
    let pages: Vec<Value> = parts
        .iter()
        .enumerate()
        .map(|(i, part)| {
            let mut lines = part.iter().skip_while(|l| l.trim().is_empty());
            let head = lines.next().map(|l| clean(l)).unwrap_or_default();
            let body: Vec<String> = lines.map(|l| clean(l)).collect();
            let body = body.join("\n").trim().to_string();
            let mut p = model::page(model::new_id("p", i + 1), "#ffffff");
            let mut els = vec![el::rect(0.0, 0.0, w, 14.0, "#4f46e5"), el::with(el::text(120.0, 110.0, w - 240.0, 120.0, &head, 72.0, "#1f2430"), json!({ "bold": true }))];
            if !body.is_empty() {
                els.push(el::with(el::text(120.0, 280.0, w - 240.0, h - 380.0, &body, 40.0, "#3a4150"), json!({ "lineHeight": 1.45 })));
            }
            p["elements"] = Value::Array(els);
            p
        })
        .collect();
    design["pages"] = Value::Array(pages);
    model::normalize(design)
}

/// The rows of a CSV / TSV text (quotes as in RFC 4180).
pub fn csv_rows(text: &str, sep: char) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut chars = text.trim_start_matches('\u{feff}').chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            if c == '"' {
                if chars.peek() == Some(&'"') {
                    cell.push('"');
                    chars.next();
                } else {
                    quoted = false;
                }
            } else {
                cell.push(c);
            }
        } else if c == '"' && cell.is_empty() {
            quoted = true;
        } else if c == sep {
            row.push(std::mem::take(&mut cell));
        } else if c == '\n' || c == '\r' {
            if c == '\r' && chars.peek() == Some(&'\n') {
                chars.next();
            }
            row.push(std::mem::take(&mut cell));
            rows.push(std::mem::take(&mut row));
        } else {
            cell.push(c);
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows.retain(|r| r.iter().any(|c| !c.trim().is_empty()));
    rows
}

/// CSV / TSV: a page with the data as a table and, when a column holds numbers, as a chart.
pub fn csv(text: &str, sep: char, title: &str) -> Value {
    let rows = csv_rows(text, sep);
    let (w, h) = (1920.0, 1080.0);
    let mut design = model::new_design(w, h, "px", "presentation", title);
    let cols = rows.iter().map(Vec::len).max().unwrap_or(1).clamp(1, 12);
    let shown: Vec<Vec<String>> = rows.iter().take(16).map(|r| (0..cols).map(|i| r.get(i).cloned().unwrap_or_default()).collect()).collect();
    let refs: Vec<Vec<&str>> = shown.iter().map(|r| r.iter().map(String::as_str).collect()).collect();
    let slices: Vec<&[&str]> = refs.iter().map(Vec::as_slice).collect();
    let mut els = vec![el::with(el::text(80.0, 50.0, w - 160.0, 80.0, title, 56.0, "#1f2430"), json!({ "bold": true }))];
    let numeric: Vec<usize> = (1..cols).filter(|&c| rows.iter().skip(1).filter_map(|r| r.get(c)).filter(|v| !v.trim().is_empty()).all(|v| number(v).is_some()) && rows.len() > 1).collect();
    let table_w = if numeric.is_empty() { w - 160.0 } else { (w - 200.0) / 2.0 };
    els.push(el::table(80.0, 170.0, table_w, &slices, 22.0, "#4f46e5"));
    if !numeric.is_empty() {
        let labels: Vec<&str> = rows.iter().skip(1).take(24).map(|r| r.first().map_or("", String::as_str)).collect();
        let palette = ["#4f46e5", "#0ea5e9", "#22c55e", "#f59e0b", "#ef4444", "#a855f7"];
        let series: Vec<Value> = numeric
            .iter()
            .take(6)
            .map(|&c| json!({ "name": rows[0].get(c).cloned().unwrap_or_default(), "values": rows.iter().skip(1).take(24).map(|r| r.get(c).and_then(|v| number(v)).unwrap_or(0.0)).collect::<Vec<_>>() }))
            .collect();
        els.push(el::chart(w / 2.0 + 20.0, 170.0, (w - 200.0) / 2.0, h - 260.0, "column", &labels, Value::Array(series), &palette));
    }
    design["pages"][0]["elements"] = Value::Array(els);
    model::normalize(design)
}

/// A number in a cell: "1,234.5", "12%", "$40" and "₩1,000" count.
pub fn number(text: &str) -> Option<f64> {
    let cleaned: String = text.trim().chars().filter(|c| !matches!(c, ',' | '%' | '$' | '€' | '£' | '₩' | '¥' | ' ')).collect();
    cleaned.parse::<f64>().ok().filter(|n| n.is_finite())
}

/// A design saved as JSON (File → Export → JSON, or by another tool).
pub fn json_design(text: &str) -> util::Result<Value> {
    let value: Value = serde_json::from_str(text).map_err(|e| format!("not a design (JSON): {e}"))?;
    if !value.get("pages").is_some_and(Value::is_array) {
        return Err("not a design (JSON): it has no pages".into());
    }
    Ok(model::normalize(value))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn svg_sizes_from_attributes_and_view_box() {
        assert_eq!(svg_size(r#"<svg xmlns="http://www.w3.org/2000/svg" width="200" height="100"/>"#), (200.0, 100.0));
        assert_eq!(svg_size(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 30"/>"#), (40.0, 30.0));
        let (w, _) = svg_size(r#"<svg xmlns="http://www.w3.org/2000/svg" width="1in" height="1in"/>"#);
        assert_eq!(w, 96.0);
        assert_eq!(svg_size(r#"<svg xmlns="http://www.w3.org/2000/svg" width="100" viewBox="0 0 50 25"/>"#), (100.0, 50.0));
    }

    #[test]
    fn picture_becomes_a_page_of_its_size() {
        let png = base64::Engine::decode(&base64::engine::general_purpose::STANDARD, "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==").unwrap();
        let d = image(&png, "dot.png", "dot").unwrap();
        assert_eq!(d["width"], 1.0);
        assert_eq!(d["pages"][0]["elements"][0]["type"], "image");
        assert!(d["pages"][0]["elements"][0]["src"].as_str().unwrap().starts_with("data:image/png;base64,"));
        assert!(image(b"hello", "a.txt", "x").is_err());
    }

    #[test]
    fn markdown_makes_a_page_per_heading() {
        let d = text("# One\nfirst\n- item\n\n# Two\nsecond\n---\nThree\n", true, "deck");
        let pages = d["pages"].as_array().unwrap();
        assert_eq!(pages.len(), 3);
        assert_eq!(pages[0]["elements"][1]["text"], "One");
        assert_eq!(pages[0]["elements"][2]["text"], "first\n• item");
        assert_eq!(pages[2]["elements"][1]["text"], "Three");
    }

    #[test]
    fn csv_with_numbers_gets_a_chart() {
        let d = csv("name,sales\n\"A, Inc\",10\nB,\"1,200\"\n", ',', "Sales");
        let els = d["pages"][0]["elements"].as_array().unwrap();
        assert_eq!(els[1]["type"], "table");
        assert_eq!(els[1]["rows"][1][0], "A, Inc");
        assert_eq!(els[2]["type"], "chart");
        assert_eq!(els[2]["series"][0]["values"][1], 1200.0);
        let plain = csv("a\tb\nc\td\n", '\t', "x");
        assert_eq!(plain["pages"][0]["elements"].as_array().unwrap().len(), 2);
    }

    #[test]
    fn json_designs_need_pages() {
        assert!(json_design("{}").is_err());
        assert!(json_design("nope").is_err());
        let d = json_design(r#"{"pages":[{"elements":[{"type":"text","text":"hi"}]}]}"#).unwrap();
        assert_eq!(d["pages"][0]["elements"][0]["text"], "hi");
    }
}
