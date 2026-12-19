//! What an element has beyond fill, line and shadow: glow, soft edge, reflection, inner shadow, bevel and a turn in
//! space (effectLst, scene3d, sp3d), and how a picture's colours are changed (grayscale, two colours, black and white).

use super::dml;
use crate::model::*;
use crate::util::{self, attr, attr_f, child, pt_to_emu, Node};
use std::fmt::Write;

fn thousandths(v: f64) -> i64 {
    (v.clamp(0.0, 1.0) * 100_000.0).round() as i64
}

fn cast(sh: &Shadow, inner: bool) -> String {
    let dist = (sh.dx * sh.dx + sh.dy * sh.dy).sqrt();
    let dir = (sh.dy.atan2(sh.dx).to_degrees().rem_euclid(360.0) * 60000.0).round() as i64;
    let (tag, more) = if inner { ("innerShdw", "") } else { ("outerShdw", r#" algn="tl" rotWithShape="0""#) };
    format!(r#"<a:{tag} blurRad="{}" dist="{}" dir="{dir}"{more}>{}</a:{tag}>"#, pt_to_emu(sh.blur.max(0.0)), pt_to_emu(dist), dml::color(&sh.color, None, sh.alpha))
}

/// The effect list and the 3-D properties of an element (after its line).
pub fn write(el: &El) -> String {
    let none = Effects::default();
    let fx = el.effects.as_ref().unwrap_or(&none);
    let mut list = String::new();
    if let Some(g) = &fx.glow {
        let _ = write!(list, r#"<a:glow rad="{}">{}</a:glow>"#, pt_to_emu(g.radius.max(0.0)), dml::color(&g.color, None, g.alpha));
    }
    if let Some(sh) = &fx.inner {
        list.push_str(&cast(sh, true));
    }
    if let Some(sh) = &el.shadow {
        list.push_str(&cast(sh, false));
    }
    if let Some(r) = &fx.reflection {
        let _ = write!(list, r#"<a:reflection blurRad="{}" stA="{}" endPos="{}" dist="{}" dir="5400000" sy="-100000" algn="bl" rotWithShape="0"/>"#, pt_to_emu(r.blur.max(0.0)), thousandths(r.alpha), thousandths(r.size), pt_to_emu(r.gap.max(0.0)));
    }
    if fx.soft > 0.0 {
        let _ = write!(list, r#"<a:softEdge rad="{}"/>"#, pt_to_emu(fx.soft));
    }
    let mut s = if list.is_empty() { String::new() } else { format!("<a:effectLst>{list}</a:effectLst>") };
    if fx.turn.is_some() || fx.bevel.is_some() {
        let t = fx.turn.clone().unwrap_or_default();
        let a = |v: f64| (v.rem_euclid(360.0) * 60000.0).round() as i64;
        let (prst, fov) = if t.perspective > 0.0 { ("perspectiveFront", format!(r#" fov="{}""#, a(t.perspective))) } else { ("orthographicFront", String::new()) };
        let rot = if fx.turn.is_some() { format!(r#"<a:rot lat="{}" lon="{}" rev="{}"/>"#, a(t.x), a(t.y), a(t.z)) } else { String::new() };
        let _ = write!(s, r#"<a:scene3d><a:camera prst="{prst}"{fov}>{rot}</a:camera><a:lightRig rig="threePt" dir="t"/></a:scene3d>"#);
    }
    if let Some(b) = &fx.bevel {
        let _ = write!(s, r#"<a:sp3d><a:bevelT w="{}" h="{}" prst="{}"/></a:sp3d>"#, pt_to_emu(b.w), pt_to_emu(b.h), util::esc(&b.kind));
    }
    s
}

/// Reads them back (`color`: the colour and opacity of a node holding one). The outer shadow is read elsewhere.
pub fn read(sp: Node, color: &dyn Fn(Node) -> (String, f64)) -> Option<Effects> {
    let pt = |n: Node, k: &str| util::round2(attr_f(n, k).unwrap_or(0.0) / 12700.0);
    let part = |n: Node, k: &str, d: f64| attr_f(n, k).map_or(d, |v| util::round2(v / 100_000.0));
    let mut fx = Effects::default();
    if let Some(l) = child(sp, "effectLst") {
        if let Some(g) = child(l, "glow") {
            let (color, alpha) = color(g);
            fx.glow = Some(Glow { color, radius: pt(g, "rad"), alpha });
        }
        if let Some(i) = child(l, "innerShdw") {
            let (color, alpha) = color(i);
            let dir = (attr_f(i, "dir").unwrap_or(0.0) / 60000.0).to_radians();
            let dist = attr_f(i, "dist").unwrap_or(0.0) / 12700.0;
            fx.inner = Some(Shadow { color, alpha, blur: pt(i, "blurRad"), dx: util::round2(dist * dir.cos()), dy: util::round2(dist * dir.sin()) });
        }
        if let Some(r) = child(l, "reflection") {
            fx.reflection = Some(Reflection { alpha: part(r, "stA", 1.0), size: part(r, "endPos", 1.0), gap: pt(r, "dist"), blur: pt(r, "blurRad") });
        }
        if let Some(e) = child(l, "softEdge") {
            fx.soft = pt(e, "rad");
        }
    }
    if let Some(cam) = child(sp, "scene3d").and_then(|s| child(s, "camera")) {
        if let Some(r) = child(cam, "rot") {
            let a = |k: &str| {
                let v = util::round2(attr_f(r, k).unwrap_or(0.0) / 60000.0);
                if v > 180.0 { util::round2(v - 360.0) } else { v }
            };
            let flat = attr(cam, "prst").is_some_and(|p| p.starts_with("orthographic") || p.starts_with("isometric"));
            let t = Turn { x: a("lat"), y: a("lon"), z: a("rev"), perspective: if flat { 0.0 } else { util::round2(attr_f(cam, "fov").map_or(45.0, |v| v / 60000.0)) } };
            if (t.x, t.y, t.z) != (0.0, 0.0, 0.0) {
                fx.turn = Some(t);
            }
        }
    }
    if let Some(b) = child(sp, "sp3d").and_then(|s| child(s, "bevelT")) {
        fx.bevel = Some(Bevel { kind: attr(b, "prst").unwrap_or("circle").into(), w: attr_f(b, "w").map_or(6.0, |v| util::round2(v / 12700.0)), h: attr_f(b, "h").map_or(6.0, |v| util::round2(v / 12700.0)) });
    }
    (fx != Effects::default()).then_some(fx)
}

/// The picture's colours as changed: "gray", "bw" (and how much is white: "bw:0.6"), "duo:#dark:#light".
pub fn recolor(kind: &str) -> String {
    let mut p = kind.split(':');
    match p.next() {
        Some("gray") => "<a:grayscl/>".into(),
        Some("bw") => format!(r#"<a:biLevel thresh="{}"/>"#, thousandths(p.next().and_then(|v| v.parse().ok()).unwrap_or(0.5))),
        Some("duo") => format!("<a:duotone>{}{}</a:duotone>", dml::color(p.next().unwrap_or("#000000"), None, 1.0), dml::color(p.next().unwrap_or("#ffffff"), None, 1.0)),
        _ => String::new(),
    }
}

pub fn read_recolor(blip: Node, color: &dyn Fn(Node) -> Option<String>) -> String {
    if child(blip, "grayscl").is_some() {
        return "gray".into();
    }
    if let Some(b) = child(blip, "biLevel") {
        return format!("bw:{}", util::round2(attr_f(b, "thresh").unwrap_or(50_000.0) / 100_000.0));
    }
    let two: Vec<String> = child(blip, "duotone").map(|d| d.children().filter(|n| n.is_element()).filter_map(color).collect()).unwrap_or_default();
    match two.as_slice() {
        [a, b] => format!("duo:{a}:{b}"),
        _ => String::new(),
    }
}
