//! Decorative text (data of src/ui/wordart.js) as DrawingML text: gradient fill, outline, effects
//! and the warp (a:prstTxWarp) — and back, also from files of other programs.

use super::dml;
use crate::model::*;
use crate::util::{self, attr, attr_f, child, descendant, esc, pt_to_emu, Node};
use serde_json::{json, Value};
use std::fmt::Write;

/// Our warps and the preset text warps of DrawingML.
const WARPS: [(&str, &str); 28] = [
    ("none", "textNoShape"),
    ("archUp", "textArchUp"),
    ("archDown", "textArchDown"),
    ("circle", "textCircle"),
    ("curveUp", "textCurveUp"),
    ("curveDown", "textCurveDown"),
    ("wave1", "textWave1"),
    ("wave2", "textWave2"),
    ("doubleWave", "textDoubleWave1"),
    ("inflate", "textInflate"),
    ("deflate", "textDeflate"),
    ("inflateTop", "textInflateTop"),
    ("inflateBottom", "textInflateBottom"),
    ("deflateTop", "textDeflateTop"),
    ("deflateBottom", "textDeflateBottom"),
    ("triangle", "textTriangle"),
    ("triangleInverted", "textTriangleInverted"),
    ("chevron", "textChevron"),
    ("chevronInverted", "textChevronInverted"),
    ("slantUp", "textSlantUp"),
    ("slantDown", "textSlantDown"),
    ("fadeRight", "textFadeRight"),
    ("fadeLeft", "textFadeLeft"),
    ("fadeUp", "textFadeUp"),
    ("fadeDown", "textFadeDown"),
    ("stop", "textStop"),
    ("canUp", "textCanUp"),
    ("canDown", "textCanDown"),
];

fn s<'a>(v: &'a Value, k: &str) -> &'a str {
    v.get(k).and_then(Value::as_str).unwrap_or("")
}
fn n(v: &Value, k: &str, d: f64) -> f64 {
    v.get(k).and_then(Value::as_f64).unwrap_or(d)
}
fn part<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    v.get(k).filter(|p| p.is_object())
}

/// The text body of the art.
pub fn body(tag: &str, art: &Value) -> String {
    let warp = WARPS.iter().find(|w| w.0 == s(art, "warp")).map_or("textNoShape", |w| w.1);
    let algn = match s(art, "align") {
        "left" => "l",
        "right" => "r",
        _ => "ctr",
    };
    let bold = art.get("bold").and_then(Value::as_bool).unwrap_or(true);
    let mut rpr = format!(r#"lang="{}" altLang="en-US" sz="{}" b="{}" i="{}""#, if util::has_hangul(s(art, "text")) { "ko-KR" } else { "en-US" }, (n(art, "size", 40.0) * 100.0).round() as i64, bold as u8, art.get("italic").and_then(Value::as_bool).unwrap_or(false) as u8);
    if n(art, "spacing", 0.0) != 0.0 {
        let _ = write!(rpr, r#" spc="{}""#, (n(art, "spacing", 0.0) * 100.0).round() as i64);
    }
    let mut look = String::new();
    if let Some(o) = part(art, "outline") {
        let _ = write!(look, r#"<a:ln w="{}">{}</a:ln>"#, pt_to_emu(n(o, "width", 1.0)), dml::solid(s(o, "color"), None, 1.0));
    }
    let fill = art.get("fill").cloned().unwrap_or(Value::Null);
    match s(&fill, "kind") {
        "none" => look.push_str("<a:noFill/>"),
        "gradient" => look.push_str(&dml::gradient(&[Stop::new(0.0, s(&fill, "color")), Stop::new(1.0, s(&fill, "color2"))], n(&fill, "angle", 90.0), false)),
        _ => look.push_str(&dml::solid(if s(&fill, "color").is_empty() { "#2f5496" } else { s(&fill, "color") }, None, 1.0)),
    }
    let mut fx = String::new();
    if let Some(g) = part(art, "glow") {
        let _ = write!(fx, r#"<a:glow rad="{}">{}</a:glow>"#, pt_to_emu(n(g, "radius", 6.0)), dml::color(s(g, "color"), None, n(g, "opacity", 0.7)));
    }
    if let Some(d) = part(art, "shadow") {
        let full = dml::shadow(&Shadow { color: s(d, "color").into(), blur: n(d, "blur", 3.0), dx: n(d, "dx", 2.0), dy: n(d, "dy", 2.0), alpha: n(d, "opacity", 0.4) });
        fx.push_str(full.trim_start_matches("<a:effectLst>").trim_end_matches("</a:effectLst>"));
    }
    if let Some(r) = part(art, "reflection") {
        let _ = write!(fx, r#"<a:reflection stA="{}" endPos="{}" dist="{}" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>"#, (n(r, "opacity", 0.4) * 100_000.0).round() as i64, (n(r, "size", 0.5) * 100_000.0).round() as i64, pt_to_emu(n(r, "gap", 1.0)));
    }
    if !fx.is_empty() {
        let _ = write!(look, "<a:effectLst>{fx}</a:effectLst>");
    }
    let font = s(art, "font");
    if !font.is_empty() {
        let _ = write!(look, r#"<a:latin typeface="{0}"/><a:ea typeface="{0}"/><a:cs typeface="{0}"/>"#, esc(font));
    }
    let paras: String = s(art, "text").split('\n').map(|l| format!(r#"<a:p><a:pPr algn="{algn}"/><a:r><a:rPr {rpr}>{look}</a:rPr><a:t>{}</a:t></a:r></a:p>"#, esc(l))).collect();
    format!(r#"<{tag}><a:bodyPr wrap="none" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="ctr"><a:prstTxWarp prst="{warp}"><a:avLst/></a:prstTxWarp></a:bodyPr><a:lstStyle/>{paras}</{tag}>"#)
}

/// Decorative text of another program: a text body with a warp, on a shape of its own with no fill.
/// `color`: a colour element resolved against the theme (colour, opacity).
pub fn read(body: Node, text: &TextBody, color: &dyn Fn(Node) -> Option<(String, f64)>) -> Option<Value> {
    let prst = child(child(body, "bodyPr")?, "prstTxWarp").and_then(|w| attr(w, "prst"))?;
    let warp = WARPS.iter().find(|w| w.1 == prst).map(|w| w.0).filter(|w| *w != "none")?;
    let rpr = descendant(body, "rPr");
    let run = text.paragraphs.iter().flat_map(|p| &p.runs).find(|r| !r.text.trim().is_empty())?;
    let main = |n: Option<Node>, d: &str| n.and_then(color).map_or((d.to_string(), 1.0), |c| c);
    let fill = match rpr.and_then(|r| child(r, "gradFill")) {
        Some(g) => {
            let stops: Vec<Node> = descendant(g, "gsLst").map(|l| util::children(l, "gs").collect()).unwrap_or_default();
            json!({ "kind": "gradient", "color": main(stops.first().copied(), &run.color).0, "color2": main(stops.last().copied(), &run.color).0, "angle": child(g, "lin").and_then(|l| attr_f(l, "ang")).unwrap_or(5_400_000.0) / 60000.0 })
        }
        None if rpr.is_some_and(|r| child(r, "noFill").is_some()) => json!({ "kind": "none" }),
        None => json!({ "kind": "solid", "color": run.color }),
    };
    let mut art = json!({
        "text": text.paragraphs.iter().map(Para::plain).collect::<Vec<_>>().join("\n"),
        "font": if util::has_hangul(&run.text) && !run.font_ea.is_empty() { &run.font_ea } else { &run.font },
        "size": run.size, "bold": run.bold, "italic": run.italic, "spacing": run.spacing,
        "align": match text.paragraphs[0].align.as_str() { "center" => "center", "right" => "right", _ => "left" },
        "fill": fill, "warp": warp, "bend": 1.0,
    });
    if let Some(l) = rpr.and_then(|r| child(r, "ln")).filter(|l| child(*l, "noFill").is_none()) {
        if let Some(f) = child(l, "solidFill") {
            art["outline"] = json!({ "color": main(Some(f), "#000000").0, "width": util::round2(attr_f(l, "w").unwrap_or(9525.0) / 12700.0) });
        }
    }
    if let Some(fx) = rpr.and_then(|r| child(r, "effectLst")) {
        if let Some(e) = child(fx, "outerShdw") {
            let (c, a) = main(Some(e), "#000000");
            let dist = attr_f(e, "dist").unwrap_or(0.0) / 12700.0;
            let dir = (attr_f(e, "dir").unwrap_or(0.0) / 60000.0).to_radians();
            art["shadow"] = json!({ "color": c, "opacity": a, "dx": util::round2(dist * dir.cos()), "dy": util::round2(dist * dir.sin()), "blur": util::round2(attr_f(e, "blurRad").unwrap_or(0.0) / 12700.0) });
        }
        if let Some(e) = child(fx, "glow") {
            let (c, a) = main(Some(e), "#ffc000");
            art["glow"] = json!({ "color": c, "opacity": a, "radius": util::round2(attr_f(e, "rad").unwrap_or(0.0) / 12700.0) });
        }
        if let Some(e) = child(fx, "reflection") {
            art["reflection"] = json!({ "opacity": attr_f(e, "stA").unwrap_or(50_000.0) / 100_000.0, "size": attr_f(e, "endPos").unwrap_or(50_000.0) / 100_000.0, "gap": util::round2(attr_f(e, "dist").unwrap_or(0.0) / 12700.0) });
        }
    }
    Some(art)
}
