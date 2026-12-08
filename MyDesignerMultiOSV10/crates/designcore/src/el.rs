//! Element builders for the templates and the importers: each returns the element's JSON with
//! every common property set, and [`with`] adds or replaces properties.

use serde_json::{json, Value};

/// `base` with the properties of `extra` added (or replaced).
pub fn with(mut base: Value, extra: Value) -> Value {
    if let (Some(b), Value::Object(e)) = (base.as_object_mut(), extra) {
        for (k, v) in e {
            b.insert(k, v);
        }
    }
    base
}

fn common(kind: &str, x: f64, y: f64, w: f64, h: f64) -> Value {
    json!({
        "id": "", "type": kind, "x": r(x), "y": r(y), "w": r(w), "h": r(h), "rot": 0, "opacity": 1,
        "locked": false, "hidden": false, "name": "", "flipX": false, "flipY": false,
    })
}

/// Rounded to a hundredth (stable output).
pub fn r(v: f64) -> f64 {
    (v * 100.0).round() / 100.0
}

/// A text box. `size` in pixels.
pub fn text(x: f64, y: f64, w: f64, h: f64, text: &str, size: f64, color: &str) -> Value {
    with(common("text", x, y, w, h), json!({
        "text": text, "font": "", "size": r(size), "color": color, "bold": false, "italic": false,
        "underline": false, "strike": false, "align": "left", "lineHeight": 1.3, "letterSpacing": 0,
        "case": "none", "list": "none", "effect": { "kind": "none" }, "curve": 0,
    }))
}

/// A heading: bold text, centred.
pub fn heading(x: f64, y: f64, w: f64, h: f64, t: &str, size: f64, color: &str) -> Value {
    with(text(x, y, w, h, t, size, color), json!({ "bold": true, "align": "center", "lineHeight": 1.15 }))
}

/// A shape of kind `shape` (src/design/shapes.js has them all) filled with `fill`.
pub fn shape(kind: &str, x: f64, y: f64, w: f64, h: f64, fill: &str) -> Value {
    with(common("shape", x, y, w, h), json!({
        "shape": kind, "fill": fill, "stroke": "", "strokeWidth": 0, "dash": "solid", "radius": 0,
        "text": "", "font": "", "size": 32, "color": "#222222", "bold": false, "italic": false, "align": "center", "valign": "middle",
    }))
}

pub fn rect(x: f64, y: f64, w: f64, h: f64, fill: &str) -> Value {
    shape("rect", x, y, w, h, fill)
}

pub fn ellipse(x: f64, y: f64, w: f64, h: f64, fill: &str) -> Value {
    shape("ellipse", x, y, w, h, fill)
}

/// A linear gradient fill: `angle` in degrees (0: left to right, 90: top to bottom).
pub fn gradient(angle: f64, from: &str, to: &str) -> Value {
    json!({ "type": "linear", "angle": angle, "stops": [[0, from], [1, to]] })
}

pub fn radial(from: &str, to: &str) -> Value {
    json!({ "type": "radial", "angle": 0, "stops": [[0, from], [1, to]] })
}

/// A line from (x1, y1) to (x2, y2).
pub fn line(x1: f64, y1: f64, x2: f64, y2: f64, color: &str, width: f64) -> Value {
    let mut v = common("line", x1.min(x2), y1.min(y2), (x2 - x1).abs(), (y2 - y1).abs());
    v = with(v, json!({ "x1": r(x1), "y1": r(y1), "x2": r(x2), "y2": r(y2), "stroke": color, "strokeWidth": width, "dash": "solid", "startCap": "none", "endCap": "none", "curve": "straight" }));
    v
}

/// A picture (a data: URL) of natural size `nat_w` × `nat_h`, shown whole in the box.
pub fn image(x: f64, y: f64, w: f64, h: f64, src: &str, nat_w: f64, nat_h: f64) -> Value {
    with(common("image", x, y, w, h), json!({
        "src": src, "natW": nat_w, "natH": nat_h, "crop": { "x": 0, "y": 0, "w": 1, "h": 1 },
        "radius": 0, "mask": "none", "filter": "none", "adjust": {}, "stroke": "", "strokeWidth": 0,
    }))
}

/// A frame: a picture placeholder in the shape `mask` (rect, ellipse, star, heart, …).
pub fn frame(x: f64, y: f64, w: f64, h: f64, mask: &str) -> Value {
    with(common("frame", x, y, w, h), json!({
        "src": "", "natW": 0, "natH": 0, "crop": { "x": 0, "y": 0, "w": 1, "h": 1 },
        "radius": 0, "mask": mask, "filter": "none", "adjust": {}, "stroke": "", "strokeWidth": 0,
    }))
}

/// An emoji sticker.
pub fn emoji(x: f64, y: f64, size: f64, ch: &str) -> Value {
    with(common("emoji", x, y, size, size), json!({ "char": ch }))
}

/// An icon of the built-in library (src/design/library.js) by name.
pub fn icon(x: f64, y: f64, size: f64, name: &str, color: &str) -> Value {
    with(common("icon", x, y, size, size), json!({ "icon": name, "color": color, "strokeWidth": 2 }))
}

/// A table: `rows` of cell texts, the first row a header.
pub fn table(x: f64, y: f64, w: f64, rows: &[&[&str]], size: f64, header_fill: &str) -> Value {
    let row_h = size * 2.2;
    let data: Vec<Vec<&str>> = rows.iter().map(|row| row.to_vec()).collect();
    let cols = rows.first().map_or(1, |row| row.len().max(1));
    with(common("table", x, y, w, row_h * rows.len() as f64), json!({
        "rows": data, "colW": vec![1.0 / cols as f64; cols], "font": "", "size": size, "color": "#222222",
        "header": true, "headerFill": header_fill, "headerColor": "#ffffff", "fill": "#ffffff", "altFill": "#f3f5f9",
        "stroke": "#c9ced8", "strokeWidth": 1, "align": "left", "pad": r(size * 0.5),
    }))
}

/// A chart of `kind` (bar, column, line, area, pie, donut) with one or more series.
pub fn chart(x: f64, y: f64, w: f64, h: f64, kind: &str, labels: &[&str], series: Value, colors: &[&str]) -> Value {
    with(common("chart", x, y, w, h), json!({
        "chart": kind, "labels": labels, "series": series, "colors": colors, "title": "",
        "legend": true, "values": false, "grid": true, "font": "", "size": 16, "color": "#333333", "bg": "",
    }))
}

/// A QR code for `text` (its modules are worked out by the core: qr.rs, api `qr`).
pub fn qr(x: f64, y: f64, size: f64, text: &str) -> Value {
    let modules = crate::qr::encode_text(text, &crate::qr::Options::default()).ok();
    let (n, bits) = modules.map_or((0, String::new()), |q| (q.size, q.modules.iter().map(|&d| if d { '1' } else { '0' }).collect()));
    with(common("qr", x, y, size, size), json!({ "text": text, "fg": "#000000", "bg": "#ffffff", "ecc": 1, "qr": { "size": n, "modules": bits } }))
}

/// A page background: a colour, or a gradient over it.
pub fn background(color: &str, gradient: Option<Value>) -> Value {
    match gradient {
        Some(g) => json!({ "color": color, "gradient": g }),
        None => json!({ "color": color }),
    }
}
