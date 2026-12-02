//! package fillline: DrawingML ⇄ model mappings for fills, lines and colour transforms
//! (Architecture.md § Extension: fillline). Pure helpers used by export.rs and import.rs.

use crate::xml::Node;
use serde_json::{json, Value};

/// '<base>;lumMod=0.75;alpha=0.5' → ("<base>", [("lumMod", 0.75), ("alpha", 0.5)]).
pub fn split_color(c: &str) -> (&str, Vec<(&str, f64)>) {
    let mut it = c.split(';');
    let base = it.next().unwrap_or("").trim();
    let mods = it
        .filter_map(|p| {
            let (k, v) = p.split_once('=')?;
            let k = k.trim();
            if !matches!(k, "lumMod" | "lumOff" | "satMod" | "satOff" | "alpha" | "tint" | "shade") {
                return None;
            }
            v.trim().parse::<f64>().ok().filter(|v| v.is_finite()).map(|v| (k, v))
        })
        .collect();
    (base, mods)
}

/// DrawingML transform children (`<a:lumMod val=…/>` …, alpha excluded) and the alpha factor.
pub fn mods_xml(mods: &[(&str, f64)]) -> (String, f64) {
    let mut s = String::new();
    let mut alpha = 1.0;
    for (k, v) in mods {
        if *k == "alpha" {
            alpha *= v.clamp(0.0, 1.0);
        } else {
            s.push_str(&format!("<a:{k} val=\"{}\"/>", (v * 100000.0).round() as i64));
        }
    }
    (s, alpha)
}

/// The model transform string of a theme colour element's children, when every child is one we keep.
pub fn theme_mods_of(c: &Node) -> Option<String> {
    let mut parts = Vec::new();
    for m in c.elements() {
        let v = m.attr_f("val").unwrap_or(100000.0) / 100000.0;
        let k = match m.name.as_str() {
            "a:lumMod" => "lumMod",
            "a:lumOff" => "lumOff",
            "a:satMod" => "satMod",
            "a:satOff" => "satOff",
            "a:tint" => "tint",
            "a:shade" => "shade",
            "a:alpha" => "alpha",
            _ => return None,
        };
        parts.push(format!("{k}={}", (v * 100000.0).round() / 100000.0));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join(";"))
    }
}

// ── lines ──

/// Model dash → ST_PresetLineDashVal.
pub fn dash_to_ooxml(d: &str) -> &'static str {
    match d {
        "dash" => "dash",
        "dot" => "sysDot",
        "sparseDot" => "dot",
        "dashDot" => "dashDot",
        "longDash" => "lgDash",
        "longDashDot" => "lgDashDot",
        "longDashDotDot" => "lgDashDotDot",
        "sysDash" => "sysDash",
        "sysDashDot" => "sysDashDot",
        "sysDashDotDot" => "sysDashDotDot",
        _ => "solid",
    }
}
pub fn dash_from_ooxml(d: &str) -> &'static str {
    match d {
        "dash" => "dash",
        "sysDot" => "dot",
        "dot" => "sparseDot",
        "dashDot" => "dashDot",
        "lgDash" => "longDash",
        "lgDashDot" => "longDashDot",
        "lgDashDotDot" => "longDashDotDot",
        "sysDash" => "sysDash",
        "sysDashDot" => "sysDashDot",
        "sysDashDotDot" => "sysDashDotDot",
        _ => "solid",
    }
}
pub fn compound_to_ooxml(c: &str) -> &'static str {
    match c {
        "double" => "dbl",
        "thickThin" => "thickThin",
        "thinThick" => "thinThick",
        "triple" => "tri",
        _ => "sng",
    }
}
pub fn compound_from_ooxml(c: &str) -> &'static str {
    match c {
        "dbl" => "double",
        "thickThin" => "thickThin",
        "thinThick" => "thinThick",
        "tri" => "triple",
        _ => "single",
    }
}
pub fn cap_to_ooxml(c: &str) -> Option<&'static str> {
    match c {
        "round" => Some("rnd"),
        "square" => Some("sq"),
        "flat" => Some("flat"),
        _ => None,
    }
}
pub fn cap_from_ooxml(c: &str) -> &'static str {
    match c {
        "rnd" => "round",
        "sq" => "square",
        _ => "flat",
    }
}
pub fn arrow_size(v: &str) -> &'static str {
    match v {
        "sm" => "sm",
        "lg" => "lg",
        _ => "med",
    }
}

pub const SKETCH_URI: &str = "{C807C97D-BFC1-408E-A445-0C87EB9F89A2}";
pub const NS_ASK: &str = "http://schemas.microsoft.com/office/drawing/2018/sketchyshapes";

/// `a:ln` extension of a sketched line (PowerPoint 365 Sketched style).
pub fn sketch_ext(kind: &str, seed: u32) -> String {
    let t = match kind {
        "curved" => "lineSketchCurved",
        "freehand" => "lineSketchFreehand",
        "scribble" => "lineSketchScribble",
        _ => return String::new(),
    };
    format!(
        "<a:extLst><a:ext uri=\"{SKETCH_URI}\"><ask:lineSketchStyleProps xmlns:ask=\"{NS_ASK}\" sd=\"{seed}\"><a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><ask:type><ask:{t}/></ask:type></ask:lineSketchStyleProps></a:ext></a:extLst>"
    )
}
/// (kind, seed) of a sketched `a:ln`.
pub fn sketch_of(ln: &Node) -> Option<(&'static str, Option<u32>)> {
    let mut props = Vec::new();
    ln.find_all("ask:lineSketchStyleProps", &mut props);
    let p = props.into_iter().next()?;
    let ty = p.child("ask:type")?;
    let kind = ty.elements().find_map(|e| match e.name.as_str() {
        "ask:lineSketchCurved" => Some("curved"),
        "ask:lineSketchFreehand" => Some("freehand"),
        "ask:lineSketchScribble" => Some("scribble"),
        "ask:lineSketchNone" => Some("none"),
        _ => None,
    })?;
    Some((kind, p.attr("sd").and_then(|s| s.parse::<u32>().ok())))
}

/// FNV-1a of an element id (the sketch seed when the model has none; same as render/paint.js hashSeed).
pub fn hash_seed(s: &str) -> u32 {
    let mut h: u32 = 2166136261;
    for ch in s.chars() {
        h ^= ch as u32;
        h = h.wrapping_mul(16777619);
    }
    h
}

// ── fills ──

pub const PATTERNS: [&str; 54] = [
    "pct5", "pct10", "pct20", "pct25", "pct30", "pct40", "pct50", "pct60", "pct70", "pct75", "pct80", "pct90", "horz", "vert", "ltHorz", "ltVert", "dkHorz", "dkVert",
    "narHorz", "narVert", "dashHorz", "dashVert", "cross", "dnDiag", "upDiag", "ltDnDiag", "ltUpDiag", "dkDnDiag", "dkUpDiag", "wdDnDiag", "wdUpDiag", "dashDnDiag",
    "dashUpDiag", "diagCross", "smCheck", "lgCheck", "smGrid", "lgGrid", "dotGrid", "smConfetti", "lgConfetti", "horzBrick", "diagBrick", "solidDmnd", "openDmnd",
    "dotDmnd", "plaid", "sphere", "weave", "divot", "shingle", "wave", "trellis", "zigZag",
];
pub fn pattern_name(p: &str) -> &'static str {
    PATTERNS.iter().find(|x| **x == p).copied().unwrap_or("pct50")
}

/// Gradient shade element: `a:lin` for linear (CSS angle → DrawingML), `a:path` with the focus rectangle.
pub fn grad_shade(kind: &str, css_angle: f64, fx: f64, fy: f64) -> String {
    match kind {
        "radial" | "rect" | "path" => {
            let path = match kind {
                "rect" => "rect",
                "path" => "shape",
                _ => "circle",
            };
            let (l, t) = ((fx.clamp(0.0, 1.0) * 100000.0).round() as i64, (fy.clamp(0.0, 1.0) * 100000.0).round() as i64);
            format!("<a:path path=\"{path}\"><a:fillToRect l=\"{l}\" t=\"{t}\" r=\"{}\" b=\"{}\"/></a:path>", 100000 - l, 100000 - t)
        }
        _ => {
            let a = (css_angle - 90.0).rem_euclid(360.0);
            format!("<a:lin ang=\"{}\" scaled=\"0\"/>", ((a * 60000.0).round() as i64) % 21600000)
        }
    }
}
/// (kind, angle, focus) of a `a:gradFill`.
pub fn grad_kind_of(g: &Node) -> (&'static str, f64, Option<(f64, f64)>) {
    if let Some(p) = g.child("a:path") {
        let kind = match p.attr("path").unwrap_or("circle") {
            "rect" => "rect",
            "shape" => "path",
            _ => "radial",
        };
        let ftr = p.child("a:fillToRect");
        let v = |k: &str| ftr.and_then(|f| f.attr_f(k)).unwrap_or(0.0) / 100000.0;
        let (l, t, r, b) = (v("l"), v("t"), v("r"), v("b"));
        // the focus rectangle's centre in box fractions
        let fx = ((l + (1.0 - r)) / 2.0).clamp(0.0, 1.0);
        let fy = ((t + (1.0 - b)) / 2.0).clamp(0.0, 1.0);
        let r3 = |x: f64| (x * 1000.0).round() / 1000.0;
        return (kind, 0.0, Some((r3(fx), r3(fy))));
    }
    let ang = g.child("a:lin").and_then(|l| l.attr_f("ang")).unwrap_or(0.0) / 60000.0;
    ("linear", ((ang + 90.0).rem_euclid(360.0) * 100.0).round() / 100.0, None)
}

/// `a:tile` of a tiled picture fill (offsets px → EMU, scale fraction → 1/1000 %).
pub fn tile_xml(tile: Option<&Value>) -> String {
    let f = |k: &str, d: f64| tile.and_then(|t| t.get(k)).and_then(|v| v.as_f64()).unwrap_or(d);
    let algn = tile.and_then(|t| t.get("algn")).and_then(|v| v.as_str()).filter(|a| matches!(*a, "tl" | "t" | "tr" | "l" | "ctr" | "r" | "bl" | "b" | "br")).unwrap_or("tl");
    let flip = match tile.and_then(|t| t.get("mirror")).and_then(|v| v.as_str()).unwrap_or("none") {
        "x" => "x",
        "y" => "y",
        "xy" => "xy",
        _ => "none",
    };
    format!(
        "<a:tile tx=\"{}\" ty=\"{}\" sx=\"{}\" sy=\"{}\" flip=\"{flip}\" algn=\"{algn}\"/>",
        super::emu(f("ox", 0.0)),
        super::emu(f("oy", 0.0)),
        (f("sx", 1.0) * 100000.0).round() as i64,
        (f("sy", 1.0) * 100000.0).round() as i64
    )
}
pub fn tile_of(t: &Node) -> Value {
    let a = |k: &str, d: f64| t.attr_f(k).unwrap_or(d);
    let r = |v: f64| (v * 1000.0).round() / 1000.0;
    json!({
        "ox": r(a("tx", 0.0) / super::EMU), "oy": r(a("ty", 0.0) / super::EMU),
        "sx": r(a("sx", 100000.0) / 100000.0), "sy": r(a("sy", 100000.0) / 100000.0),
        "algn": t.attr("algn").unwrap_or("tl"),
        "mirror": match t.attr("flip").unwrap_or("none") { "x" => "x", "y" => "y", "xy" => "xy", _ => "none" },
    })
}
/// `a:stretch` with the fill rectangle offsets (fractions, positive = inset).
pub fn stretch_xml(st: Option<&Value>) -> String {
    let f = |k: &str| st.and_then(|t| t.get(k)).and_then(|v| v.as_f64()).unwrap_or(0.0);
    let mut a = String::new();
    for k in ["l", "t", "r", "b"] {
        let v = (f(k) * 100000.0).round() as i64;
        if v != 0 {
            a.push_str(&format!(" {k}=\"{v}\""));
        }
    }
    format!("<a:stretch><a:fillRect{a}/></a:stretch>")
}
pub fn stretch_of(s: &Node) -> Option<Value> {
    let r = s.child("a:fillRect")?;
    let v = |k: &str| (r.attr_f(k).unwrap_or(0.0) / 100000.0 * 1000.0).round() / 1000.0;
    let (l, t, rr, b) = (v("l"), v("t"), v("r"), v("b"));
    if l == 0.0 && t == 0.0 && rr == 0.0 && b == 0.0 {
        return None;
    }
    Some(json!({ "l": l, "t": t, "r": rr, "b": b }))
}

/// Pixel size of a PNG / JPEG / GIF (for tiled picture fills).
pub fn image_size(b: &[u8]) -> Option<(u32, u32)> {
    if b.len() > 24 && &b[..8] == b"\x89PNG\r\n\x1a\n" {
        return Some((u32::from_be_bytes([b[16], b[17], b[18], b[19]]), u32::from_be_bytes([b[20], b[21], b[22], b[23]])));
    }
    if b.len() > 10 && &b[..6] == b"GIF89a" || b.len() > 10 && &b[..6] == b"GIF87a" {
        return Some((u16::from_le_bytes([b[6], b[7]]) as u32, u16::from_le_bytes([b[8], b[9]]) as u32));
    }
    if b.len() > 4 && b[0] == 0xFF && b[1] == 0xD8 {
        let mut i = 2;
        while i + 9 < b.len() {
            if b[i] != 0xFF {
                i += 1;
                continue;
            }
            let m = b[i + 1];
            let len = u16::from_be_bytes([b[i + 2], b[i + 3]]) as usize;
            if (0xC0..=0xCF).contains(&m) && m != 0xC4 && m != 0xC8 && m != 0xCC {
                return Some((u16::from_be_bytes([b[i + 7], b[i + 8]]) as u32, u16::from_be_bytes([b[i + 5], b[i + 6]]) as u32));
            }
            i += 2 + len;
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_colour_transforms() {
        let (b, m) = split_color("theme:accent1;lumMod=0.75;lumOff=0.25;alpha=0.5;bogus=1");
        assert_eq!(b, "theme:accent1");
        assert_eq!(m, vec![("lumMod", 0.75), ("lumOff", 0.25), ("alpha", 0.5)]);
        let (x, a) = mods_xml(&m);
        assert_eq!(x, "<a:lumMod val=\"75000\"/><a:lumOff val=\"25000\"/>");
        assert!((a - 0.5).abs() < 1e-9);
        assert_eq!(split_color("#ff0000").1.len(), 0);
    }

    #[test]
    fn dash_compound_cap_maps_round_trip() {
        for d in ["solid", "dash", "dot", "sparseDot", "dashDot", "longDash", "longDashDot", "longDashDotDot", "sysDash", "sysDashDot", "sysDashDotDot"] {
            assert_eq!(dash_from_ooxml(dash_to_ooxml(d)), d);
        }
        for c in ["single", "double", "thickThin", "thinThick", "triple"] {
            assert_eq!(compound_from_ooxml(compound_to_ooxml(c)), c);
        }
        for c in ["flat", "round", "square"] {
            assert_eq!(cap_from_ooxml(cap_to_ooxml(c).unwrap()), c);
        }
    }

    #[test]
    fn sketch_extension_round_trips() {
        let x = sketch_ext("scribble", 42);
        let doc = crate::xml::parse(format!("<a:ln xmlns:a=\"a\">{x}</a:ln>").as_bytes()).unwrap();
        assert_eq!(sketch_of(&doc), Some(("scribble", Some(42))));
        assert_eq!(sketch_ext("none", 1), "");
    }

    #[test]
    fn gradient_shade_focus_round_trips() {
        let x = grad_shade("rect", 0.0, 0.0, 1.0);
        let doc = crate::xml::parse(format!("<a:gradFill xmlns:a=\"a\">{x}</a:gradFill>").as_bytes()).unwrap();
        assert_eq!(grad_kind_of(&doc), ("rect", 0.0, Some((0.0, 1.0))));
        let l = grad_shade("linear", 135.0, 0.5, 0.5);
        assert_eq!(l, "<a:lin ang=\"2700000\" scaled=\"0\"/>");
        assert_eq!(pattern_name("dkDnDiag"), "dkDnDiag");
        assert_eq!(pattern_name("nope"), "pct50");
        assert_eq!(PATTERNS.len(), 54);
    }

    #[test]
    fn reads_image_sizes() {
        let png = crate::png::poster(false);
        assert!(image_size(&png).map(|(w, h)| w > 0 && h > 0).unwrap_or(false));
        assert_eq!(hash_seed(""), 2166136261);
    }
}
