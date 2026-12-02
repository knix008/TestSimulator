//! Fidelity layer and extension-field mappings (Architecture.md § Extension subsections).
//!
//! * **Stash**: every element, slide and the document carry their MySpeechMaster JSON in an
//!   `extLst` entry (`<p:ext uri="{MYSPEECH_EXT}"><msx:data xmlns:msx="urn:myspeechmaster:ext:1">`).
//!   Other programs ignore unknown extensions (and drop them when they save), so a file written here
//!   and opened here again round-trips every field of every package exactly, while a file edited
//!   in another program falls back to the native OOXML that is always written as well.
//! * **Native mappings** of the extension fields the format defines: element effects (outer /
//!   inner / perspective shadow, glow, soft edges, reflection size, 3-D format and rotation), Alt
//!   Text, run language / proofing / underline / strike / caps / glow, paragraph indents / exact
//!   spacing / tabs, art text warps, vertical text, column spacing, picture corrections / recolor /
//!   transparency / artistic effects, media trim / fade / bookmarks, equations (`a14:m`).

use super::*;
use crate::json::*;
use crate::xml::{esc, Node};
use serde_json::{json, Map, Value};
use std::fmt::Write as _;

pub const EXT_URI: &str = "{6F7A1B52-3D9C-4E21-9A55-4D5953504545}";
pub const EXT_NS: &str = "urn:myspeechmaster:ext:1";

/// `<p:ext>` carrying JSON (escaped text).
pub fn stash_xml(v: &Value) -> String {
    let j = serde_json::to_string(v).unwrap_or_default();
    format!("<p:ext uri=\"{EXT_URI}\"><msx:data xmlns:msx=\"{EXT_NS}\">{}</msx:data></p:ext>", esc(&j))
}

/// The element as stashed: everything but the children (they carry their own).
pub fn element_stash(el: &Value) -> Value {
    let mut o = el.clone();
    if let Some(m) = o.as_object_mut() {
        m.remove("children");
        m.remove("_iconSvg");
        m.remove("_iconPng");
        m.remove("_inkPng"); // package draw: the Fallback picture, made again on export
        m.remove("_tblBake"); // package tables: baked showcase looks, the worksheet picture and cached values
        m.remove("_sheetPng");
        m.remove("_sheet");
    }
    o
}

/// Only the direct extLst of `nvPr`-like nodes (not nested shapes of a group).
pub fn read_own_stash(nv_pr: Option<&Node>) -> Option<Value> {
    let lst = nv_pr?.child("p:extLst")?;
    let e = lst.children_named("p:ext").find(|e| e.attr("uri") == Some(EXT_URI))?;
    serde_json::from_str(&e.elements().next()?.text()).ok()
}

/// The stash replaces the natively read object (it is the complete original); `children` and
/// `elements` stay as read (they carry their own stashes).
pub fn apply_stash(el: &mut Value, stash: Value) {
    apply_stash_keep(el, stash, &["children", "elements"]);
}

pub fn apply_stash_keep(el: &mut Value, stash: Value, keep: &[&str]) {
    let (Some(o), Value::Object(mut s)) = (el.as_object_mut(), stash) else { return };
    for k in keep {
        if let Some(v) = o.remove(*k) {
            s.insert((*k).to_string(), v);
        }
    }
    *o = s;
}

// ------------------------------------------------------------------------------------- effects

fn pct(v: f64) -> i64 {
    (v * 100000.0).round() as i64
}
fn ang(deg: f64) -> i64 {
    ((deg.rem_euclid(360.0)) * 60000.0).round() as i64 % 21600000
}

/// Element `a:effectLst` with every effect field (shadow kinds, glow, soft edge, reflection).
pub fn effect_lst(el: &Value, clr: &dyn Fn(&str) -> String) -> String {
    let mut s = String::new();
    if let Some(g) = obj(el, "glow") {
        let _ = write!(s, "<a:glow rad=\"{}\">{}</a:glow>", emu(fd(g, "size", 8.0).max(0.0)), clr(sd(g, "color", "#ffc00099")));
    }
    if let Some(sh) = obj(el, "shadow") {
        let dx = fd(sh, "dx", 3.0);
        let dy = fd(sh, "dy", 3.0);
        let dist = (dx * dx + dy * dy).sqrt();
        let dir = ang(dy.atan2(dx).to_degrees());
        let c = clr(sd(sh, "color", "#00000066"));
        let blur = emu(fd(sh, "blur", 6.0).max(0.0));
        match sd(sh, "kind", "outer") {
            "inner" => {
                let _ = write!(s, "<a:innerShdw blurRad=\"{blur}\" dist=\"{}\" dir=\"{dir}\">{c}</a:innerShdw>", emu(dist));
            }
            "perspective" => {
                let _ = write!(s, "<a:outerShdw blurRad=\"{blur}\" dist=\"{}\" dir=\"{dir}\" sx=\"100000\" sy=\"-23000\" kx=\"-800400\" algn=\"bl\" rotWithShape=\"0\">{c}</a:outerShdw>", emu(dist));
            }
            _ => {
                let _ = write!(s, "<a:outerShdw blurRad=\"{blur}\" dist=\"{}\" dir=\"{dir}\" algn=\"ctr\" rotWithShape=\"0\">{c}</a:outerShdw>", emu(dist));
            }
        }
    }
    if let Some(r) = obj(el, "reflection") {
        let op = fd(r, "opacity", 0.5).clamp(0.0, 1.0);
        let size = fd(r, "size", 55.0).clamp(1.0, 100.0);
        let _ = write!(
            s,
            "<a:reflection blurRad=\"6350\" stA=\"{}\" endA=\"300\" endPos=\"{}\" dist=\"{}\" dir=\"5400000\" sy=\"-100000\" algn=\"bl\" rotWithShape=\"0\"/>",
            pct(op),
            (size * 1000.0).round() as i64,
            emu(fd(r, "gap", 0.0).max(0.0))
        );
    }
    let soft = match el.get("softEdge") {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(v) if v.is_object() => fd(v, "size", 0.0),
        _ => 0.0,
    };
    if soft > 0.0 {
        let _ = write!(s, "<a:softEdge rad=\"{}\"/>", emu(soft));
    }
    if s.is_empty() {
        s
    } else {
        format!("<a:effectLst>{s}</a:effectLst>")
    }
}

/// `a:scene3d` + `a:sp3d` from `rot3d` / `format3d` ("" when neither is set).
pub fn three_d(r: Option<&Value>, f3: Option<&Value>, clr: &dyn Fn(&str) -> String) -> String {
    let mut s = String::new();
    if r.is_some() || f3.is_some() {
        let r = r.cloned().unwrap_or(Value::Null);
        let preset = s_(&r, "preset").filter(|p| p.chars().all(|c| c.is_ascii_alphanumeric()) && !p.is_empty()).unwrap_or("orthographicFront").to_string();
        let (x, y, z) = (fd(&r, "x", 0.0), fd(&r, "y", 0.0), fd(&r, "z", 0.0));
        let rot = if x != 0.0 || y != 0.0 || z != 0.0 { format!("<a:rot lat=\"{}\" lon=\"{}\" rev=\"{}\"/>", ang(y), ang(x), ang(z)) } else { String::new() };
        let fov = f(&r, "persp").filter(|v| *v > 0.0).map(|v| format!(" fov=\"{}\"", ang(v.min(179.0)))).unwrap_or_default();
        let f3v = f3.cloned().unwrap_or(Value::Null);
        let rig = s_(&f3v, "lighting").filter(|p| p.chars().all(|c| c.is_ascii_alphanumeric()) && !p.is_empty()).unwrap_or("threePt").to_string();
        let la = fd(&f3v, "lightAngle", 0.0);
        let rig_rot = if la != 0.0 { format!("<a:rot lat=\"0\" lon=\"0\" rev=\"{}\"/>", ang(la)) } else { String::new() };
        let _ = write!(s, "<a:scene3d><a:camera prst=\"{preset}\"{fov}>{rot}</a:camera><a:lightRig rig=\"{rig}\" dir=\"t\">{rig_rot}</a:lightRig></a:scene3d>");
    }
    if let Some(f3) = f3 {
        let mut attrs = String::new();
        let mut kids = String::new();
        if let Some(d) = obj(f3, "depth") {
            let _ = write!(attrs, " extrusionH=\"{}\"", emu(fd(d, "size", 0.0).max(0.0)));
        }
        if let Some(c) = obj(f3, "contour") {
            let _ = write!(attrs, " contourW=\"{}\"", emu(fd(c, "size", 0.0).max(0.0)));
        }
        if let Some(m) = s_(f3, "material").filter(|m| m.chars().all(|c| c.is_ascii_alphanumeric()) && !m.is_empty()) {
            let _ = write!(attrs, " prstMaterial=\"{m}\"");
        }
        for (k, tag) in [("bevel", "a:bevelT"), ("bevelB", "a:bevelB")] {
            if let Some(bv) = obj(f3, k) {
                let kind = s_(bv, "kind").filter(|m| m.chars().all(|c| c.is_ascii_alphanumeric()) && !m.is_empty()).unwrap_or("circle");
                let _ = write!(kids, "<{tag} w=\"{}\" h=\"{}\" prst=\"{kind}\"/>", emu(fd(bv, "w", 6.0).max(0.0)), emu(fd(bv, "h", 6.0).max(0.0)));
            }
        }
        if let Some(d) = obj(f3, "depth").and_then(|d| s_(d, "color")) {
            let _ = write!(kids, "<a:extrusionClr>{}</a:extrusionClr>", clr(d));
        }
        if let Some(c) = obj(f3, "contour").and_then(|d| s_(d, "color")) {
            let _ = write!(kids, "<a:contourClr>{}</a:contourClr>", clr(c));
        }
        let _ = write!(s, "<a:sp3d{attrs}>{kids}</a:sp3d>");
    }
    s
}

fn s_<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    v.get(k).and_then(|x| x.as_str())
}

/// Reads effectLst / scene3d / sp3d of an spPr (or rPr) into the element fields.
pub fn read_effects(sp_pr: &Node, el: &mut Value, color: &dyn Fn(&Node) -> Option<String>) {
    if let Some(e) = sp_pr.child("a:effectLst") {
        if let Some(g) = e.child("a:glow") {
            el["glow"] = json!({ "color": color(g).unwrap_or_else(|| "#ffc000".into()), "size": px(g.attr_f("rad").unwrap_or(0.0)) });
        }
        if let Some(sh) = e.child("a:innerShdw") {
            let dist = sh.attr_f("dist").unwrap_or(0.0) / EMU;
            let dir = (sh.attr_f("dir").unwrap_or(0.0) / 60000.0).to_radians();
            el["shadow"] = json!({ "kind": "inner", "color": color(sh).unwrap_or_else(|| "#00000066".into()), "blur": px(sh.attr_f("blurRad").unwrap_or(0.0)), "dx": (dist * dir.cos() * 100.0).round() / 100.0, "dy": (dist * dir.sin() * 100.0).round() / 100.0 });
        }
        if let Some(sh) = e.child("a:outerShdw") {
            if sh.attr_f("sy").map(|v| v < 0.0).unwrap_or(false) || sh.attr("kx").is_some() {
                if let Some(o) = el.get_mut("shadow").and_then(|s| s.as_object_mut()) {
                    o.insert("kind".into(), json!("perspective"));
                }
            }
        }
        if let Some(r) = e.child("a:reflection") {
            if let Some(o) = el.get_mut("reflection").and_then(|s| s.as_object_mut()) {
                o.insert("size".into(), json!((r.attr_f("endPos").unwrap_or(55000.0) / 1000.0).round()));
            }
        }
        if let Some(s) = e.child("a:softEdge") {
            el["softEdge"] = json!(px(s.attr_f("rad").unwrap_or(0.0)));
        }
    }
    let deg = |v: Option<f64>| ((v.unwrap_or(0.0) / 60000.0) * 100.0).round() / 100.0;
    if let Some(sc) = sp_pr.child("a:scene3d") {
        let cam = sc.child("a:camera");
        let rot = cam.and_then(|c| c.child("a:rot"));
        let preset = cam.and_then(|c| c.attr("prst")).unwrap_or("orthographicFront");
        let (x, y, z) = (deg(rot.and_then(|r| r.attr_f("lon"))), deg(rot.and_then(|r| r.attr_f("lat"))), deg(rot.and_then(|r| r.attr_f("rev"))));
        if preset != "orthographicFront" || x != 0.0 || y != 0.0 || z != 0.0 {
            el["rot3d"] = json!({ "preset": preset, "x": x, "y": y, "z": z, "persp": deg(cam.and_then(|c| c.attr_f("fov"))) });
        }
        if let Some(lr) = sc.child("a:lightRig") {
            let f3 = el.as_object_mut().unwrap().entry("format3d").or_insert(json!({ "bevel": null, "bevelB": null, "depth": null, "contour": null, "material": "warmMatte" }));
            f3["lighting"] = json!(lr.attr("rig").unwrap_or("threePt"));
            f3["lightAngle"] = json!(deg(lr.child("a:rot").and_then(|r| r.attr_f("rev"))));
        }
    }
    if let Some(s3) = sp_pr.child("a:sp3d") {
        let bev = |n: Option<&Node>| n.map(|b| json!({ "kind": b.attr("prst").unwrap_or("circle"), "w": px(b.attr_f("w").unwrap_or(76200.0)), "h": px(b.attr_f("h").unwrap_or(76200.0)) })).unwrap_or(Value::Null);
        let depth = s3.attr_f("extrusionH").filter(|v| *v > 0.0).map(|v| json!({ "size": px(v), "color": s3.child("a:extrusionClr").and_then(|c| color(c)).unwrap_or_else(|| "#808080".into()) })).unwrap_or(Value::Null);
        let contour = s3.attr_f("contourW").filter(|v| *v > 0.0).map(|v| json!({ "size": px(v), "color": s3.child("a:contourClr").and_then(|c| color(c)).unwrap_or_else(|| "#808080".into()) })).unwrap_or(Value::Null);
        let f3 = el.as_object_mut().unwrap().entry("format3d").or_insert(json!({ "lighting": "threePt", "lightAngle": 0 }));
        f3["bevel"] = bev(s3.child("a:bevelT"));
        f3["bevelB"] = bev(s3.child("a:bevelB"));
        f3["depth"] = depth;
        f3["contour"] = contour;
        f3["material"] = json!(s3.attr("prstMaterial").unwrap_or("warmMatte"));
    }
}

// ------------------------------------------------------------------------------------- pictures

/// Extra `a:blip` children for the `pic` settings of *Extension: pictures* (and the `a14` effects).
pub fn pic_blip(el: &Value, clr: &dyn Fn(&str) -> String) -> String {
    let Some(p) = obj(el, "pic") else { return String::new() };
    let mut s = String::new();
    if let Some(t) = f(p, "transparency").filter(|v| *v > 0.0) {
        let _ = write!(s, "<a:alphaModFix amt=\"{}\"/>", ((100.0 - t.clamp(0.0, 100.0)) * 1000.0).round() as i64);
    }
    if let Some(tc) = obj(p, "transparentColor") {
        let _ = write!(s, "<a:clrChange><a:clrFrom>{}</a:clrFrom><a:clrTo>{}</a:clrTo></a:clrChange>", clr(sd(tc, "color", "#ffffff")), clr(&format!("{}00", sd(tc, "color", "#ffffff").chars().take(7).collect::<String>())));
    }
    match obj(p, "recolor").map(|r| sd(r, "kind", "")) {
        Some("grayscale") => s.push_str("<a:grayscl/>"),
        Some("washout") => s.push_str("<a:lum bright=\"70000\" contrast=\"-70000\"/>"),
        Some("bw") => {
            let lv = obj(p, "recolor").map(|r| fd(r, "level", 50.0)).unwrap_or(50.0);
            let _ = write!(s, "<a:biLevel thresh=\"{}\"/>", (lv * 1000.0).round() as i64);
        }
        Some("sepia") => s.push_str("<a:duotone><a:prstClr val=\"black\"/><a:srgbClr val=\"D9C3A5\"/></a:duotone>"),
        Some("duotone") => {
            let r = obj(p, "recolor").cloned().unwrap_or(Value::Null);
            let dark = s_(&r, "dark").map(|c| clr(c)).unwrap_or_else(|| clr(sd(&r, "color", "theme:accent1")));
            let light = s_(&r, "light").map(|c| clr(c)).unwrap_or_else(|| "<a:srgbClr val=\"FFFFFF\"/>".into());
            let _ = write!(s, "<a:duotone>{dark}{light}</a:duotone>");
        }
        _ => {}
    }
    let mut fx = String::new();
    if let Some(a) = obj(p, "artistic") {
        let eff = sd(a, "effect", "");
        if !eff.is_empty() && eff.chars().all(|c| c.is_ascii_alphanumeric()) {
            let name = format!("artistic{}{}", eff[..1].to_ascii_uppercase(), &eff[1..]);
            let amt = fd(a, "amount", 50.0).clamp(0.0, 100.0);
            let param = match eff {
                "blur" | "glowDiffused" | "paintStrokes" | "paintBrush" | "glass" | "cement" | "texturizer" | "crisscrossEtching" | "pastelsSmooth" | "plasticWrap" | "photocopy" | "glowEdges" | "watercolorSponge" | "filmGrain" | "mosaicBubbles" | "lightScreen" | "chalkSketch" | "pencilSketch" | "pencilGrayscale" | "lineDrawing" | "marker" | "cutout" => {
                    let k = match eff {
                        "blur" => "radius",
                        "filmGrain" => "grainSize",
                        "lineDrawing" | "pencilGrayscale" | "pencilSketch" | "marker" => "pencilSize",
                        "cutout" => "numberOfShades",
                        "mosaicBubbles" | "lightScreen" => "gridSize",
                        "glass" | "texturizer" => "scaling",
                        "paintStrokes" | "paintBrush" => "brushSize",
                        "watercolorSponge" => "brushSize",
                        "cement" | "crisscrossEtching" => "pressure",
                        "pastelsSmooth" => "scaling",
                        "plasticWrap" | "glowEdges" => "smoothness",
                        "photocopy" => "detail",
                        "chalkSketch" => "pressure",
                        _ => "intensity",
                    };
                    format!(" {k}=\"{}\"", (amt / 10.0).round().max(0.0) as i64)
                }
                _ => String::new(),
            };
            let _ = write!(fx, "<a14:imgEffect><a14:{name}{param}/></a14:imgEffect>");
        }
    }
    if let Some(v) = f(p, "sharpen").filter(|v| *v != 0.0) {
        let _ = write!(fx, "<a14:imgEffect><a14:sharpenSoften amount=\"{}\"/></a14:imgEffect>", (v * 1000.0).round() as i64);
    }
    if let Some(v) = f(p, "temperature").filter(|v| (*v - 6500.0).abs() > 1.0) {
        let _ = write!(fx, "<a14:imgEffect><a14:colorTemperature colorTemp=\"{}\"/></a14:imgEffect>", v.round() as i64);
    }
    if let Some(v) = f(p, "saturation").filter(|v| (*v - 100.0).abs() > 0.5) {
        let _ = write!(fx, "<a14:imgEffect><a14:saturation sat=\"{}\"/></a14:imgEffect>", (v * 1000.0).round() as i64);
    }
    let (b, c) = (fd(p, "brightness", 0.0), fd(p, "contrast", 0.0));
    if b != 0.0 || c != 0.0 {
        let _ = write!(fx, "<a14:imgEffect><a14:brightnessContrast bright=\"{}\" contrast=\"{}\"/></a14:imgEffect>", (b * 1000.0).round() as i64, (c * 1000.0).round() as i64);
    }
    if !fx.is_empty() {
        let _ = write!(s, "<a:extLst><a:ext uri=\"{{BEBA8EAE-BF5A-486C-A8C5-ECC9F3942E4B}}\"><a14:imgProps xmlns:a14=\"http://schemas.microsoft.com/office/drawing/2010/main\"><a14:imgLayer>{fx}</a14:imgLayer></a14:imgProps></a:ext></a:extLst>");
    }
    s
}

/// `pic` settings from a blip (import).
pub fn read_pic(blip: &Node, el: &mut Value) {
    let mut p = Map::new();
    if let Some(a) = blip.child("a:alphaModFix").and_then(|a| a.attr_f("amt")) {
        p.insert("transparency".into(), json!((100.0 - a / 1000.0).round()));
    }
    if blip.child("a:grayscl").is_some() {
        p.insert("recolor".into(), json!({ "kind": "grayscale" }));
    }
    if let Some(bl) = blip.child("a:biLevel") {
        p.insert("recolor".into(), json!({ "kind": "bw", "level": (bl.attr_f("thresh").unwrap_or(50000.0) / 1000.0).round() }));
    }
    if blip.child("a:duotone").is_some() {
        p.insert("recolor".into(), json!({ "kind": "duotone", "color": "theme:accent1", "tone": "dark" }));
    }
    if let Some(l) = blip.child("a:lum") {
        if l.attr_f("bright") == Some(70000.0) && l.attr_f("contrast") == Some(-70000.0) {
            p.insert("recolor".into(), json!({ "kind": "washout" }));
        }
    }
    let mut effs = Vec::new();
    blip.find_all("a14:imgEffect", &mut effs);
    for e in effs {
        let Some(x) = e.elements().next() else { continue };
        let local = x.name.trim_start_matches("a14:");
        match local {
            "sharpenSoften" => {
                p.insert("sharpen".into(), json!(x.attr_f("amount").unwrap_or(0.0) / 1000.0));
            }
            "colorTemperature" => {
                p.insert("temperature".into(), json!(x.attr_f("colorTemp").unwrap_or(6500.0)));
            }
            "saturation" => {
                p.insert("saturation".into(), json!(x.attr_f("sat").unwrap_or(100000.0) / 1000.0));
            }
            "brightnessContrast" => {
                p.insert("brightness".into(), json!(x.attr_f("bright").unwrap_or(0.0) / 1000.0));
                p.insert("contrast".into(), json!(x.attr_f("contrast").unwrap_or(0.0) / 1000.0));
            }
            n if n.starts_with("artistic") => {
                let eff = &n["artistic".len()..];
                let eff = format!("{}{}", eff[..1.min(eff.len())].to_ascii_lowercase(), &eff[1.min(eff.len())..]);
                let amt = x.attrs.first().and_then(|(_, v)| v.parse::<f64>().ok()).map(|v| (v * 10.0).clamp(0.0, 100.0)).unwrap_or(50.0);
                p.insert("artistic".into(), json!({ "effect": eff, "amount": amt }));
            }
            _ => {}
        }
    }
    if !p.is_empty() {
        el["pic"] = Value::Object(p);
    }
}

// ------------------------------------------------------------------------------------- text

/// Extra run attributes (lang / noProof / underline styles / strike / caps).
pub fn run_attrs(r: &Value) -> (String, Option<String>) {
    let mut a = String::new();
    let lang = s_(r, "lang").filter(|l| !l.is_empty() && l.len() < 20 && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')).map(|l| l.to_string());
    if b(r, "noProof") {
        a.push_str(" noProof=\"1\"");
    }
    if b(r, "smallCaps") && !b(r, "caps") {
        a.push_str(" cap=\"small\"");
    }
    (a, lang)
}

pub fn underline(r: &Value) -> Option<&'static str> {
    match r.get("u") {
        Some(Value::String(s_)) => Some(match s_.as_str() {
            "dbl" => "dbl",
            "heavy" => "heavy",
            "dotted" => "dotted",
            "dash" => "dash",
            "wavy" => "wavy",
            _ => "sng",
        }),
        Some(Value::Bool(true)) => Some("sng"),
        _ => None,
    }
}

pub fn strike(r: &Value) -> Option<&'static str> {
    match r.get("s") {
        Some(Value::String(x)) if x == "dbl" => Some("dblStrike"),
        Some(Value::String(_)) | Some(Value::Bool(true)) => Some("sngStrike"),
        _ => None,
    }
}

/// `a:bodyPr` extras: vert, warp (as child), scene3d (as child).
pub fn body_vert(tb: &Value) -> Option<&'static str> {
    Some(match s_(tb, "dir")? {
        "vert" => "vert",
        "vert270" => "vert270",
        "wordArtVert" => "wordArtVert",
        "eaVert" => "eaVert",
        _ => return None,
    })
}

pub fn warp_xml(tb: &Value) -> String {
    let Some(w) = obj(tb, "warp") else { return String::new() };
    let kind = sd(w, "kind", "textPlain");
    if kind.is_empty() || !kind.chars().all(|c| c.is_ascii_alphanumeric()) {
        return String::new();
    }
    let amt = fd(w, "amount", 0.5);
    let av = if (amt - 0.5).abs() > 1e-6 { format!("<a:gd name=\"adj\" fmla=\"val {}\"/>", (amt * 100000.0).round() as i64) } else { String::new() };
    format!("<a:prstTxWarp prst=\"{kind}\"><a:avLst>{av}</a:avLst></a:prstTxWarp>")
}

/// Tab stops (`a:tabLst`).
pub fn tabs_xml(para: &Value) -> String {
    let tabs = arr(para, "tabs");
    if tabs.is_empty() {
        return String::new();
    }
    let mut s = String::from("<a:tabLst>");
    for t in tabs {
        let al = match sd(t, "align", "l") {
            "ctr" | "center" => "ctr",
            "r" | "right" => "r",
            "dec" => "dec",
            _ => "l",
        };
        let _ = write!(s, "<a:tab pos=\"{}\" algn=\"{al}\"/>", emu(fd(t, "pos", 0.0).max(0.0)));
    }
    s.push_str("</a:tabLst>");
    s
}

// ------------------------------------------------------------------------------------- equations

/// OMML → LaTeX for the common constructs (fractions, scripts, radicals, n-ary, delimiters,
/// functions, accents, bars, matrices, plain runs).
pub fn omml_to_latex(n: &Node) -> String {
    let kids = |n: &Node| n.elements().map(omml_to_latex).collect::<String>();
    let part = |n: &Node, tag: &str| n.child(tag).map(kids).unwrap_or_default();
    let name = n.name.as_str();
    match name {
        "m:r" => n.children_named("m:t").map(|t| t.text()).collect::<String>().chars().map(|c| match c {
            'α' => "\\alpha ".to_string(),
            'β' => "\\beta ".to_string(),
            'γ' => "\\gamma ".to_string(),
            'δ' => "\\delta ".to_string(),
            'θ' => "\\theta ".to_string(),
            'λ' => "\\lambda ".to_string(),
            'μ' => "\\mu ".to_string(),
            'π' => "\\pi ".to_string(),
            'σ' => "\\sigma ".to_string(),
            'Σ' => "\\Sigma ".to_string(),
            'Δ' => "\\Delta ".to_string(),
            'Ω' => "\\Omega ".to_string(),
            '∞' => "\\infty ".to_string(),
            '×' => "\\times ".to_string(),
            '·' => "\\cdot ".to_string(),
            '≤' => "\\le ".to_string(),
            '≥' => "\\ge ".to_string(),
            '≠' => "\\ne ".to_string(),
            '±' => "\\pm ".to_string(),
            '→' => "\\to ".to_string(),
            c => c.to_string(),
        }).collect(),
        "m:f" => format!("\\frac{{{}}}{{{}}}", part(n, "m:num"), part(n, "m:den")),
        "m:sSup" => format!("{{{}}}^{{{}}}", part(n, "m:e"), part(n, "m:sup")),
        "m:sSub" => format!("{{{}}}_{{{}}}", part(n, "m:e"), part(n, "m:sub")),
        "m:sSubSup" => format!("{{{}}}_{{{}}}^{{{}}}", part(n, "m:e"), part(n, "m:sub"), part(n, "m:sup")),
        "m:rad" => {
            let deg = part(n, "m:deg");
            if deg.trim().is_empty() {
                format!("\\sqrt{{{}}}", part(n, "m:e"))
            } else {
                format!("\\sqrt[{deg}]{{{}}}", part(n, "m:e"))
            }
        }
        "m:nary" => {
            let chr = n.path("m:naryPr/m:chr").and_then(|c| c.attr("m:val")).unwrap_or("∫");
            let op = match chr {
                "∑" => "\\sum",
                "∏" => "\\prod",
                "∮" => "\\oint",
                "⋃" => "\\bigcup",
                "⋂" => "\\bigcap",
                _ => "\\int",
            };
            let sub = part(n, "m:sub");
            let sup = part(n, "m:sup");
            let mut s = op.to_string();
            if !sub.is_empty() {
                let _ = write!(s, "_{{{sub}}}");
            }
            if !sup.is_empty() {
                let _ = write!(s, "^{{{sup}}}");
            }
            let _ = write!(s, " {}", part(n, "m:e"));
            s
        }
        "m:d" => {
            let beg = n.path("m:dPr/m:begChr").and_then(|c| c.attr("m:val")).unwrap_or("(");
            let end = n.path("m:dPr/m:endChr").and_then(|c| c.attr("m:val")).unwrap_or(")");
            let es: Vec<String> = n.children_named("m:e").map(kids).collect();
            let fix = |c: &str| match c {
                "{" => "\\{".to_string(),
                "}" => "\\}".to_string(),
                "" => ".".to_string(),
                o => o.to_string(),
            };
            format!("\\left{}{}\\right{}", fix(beg), es.join(","), fix(end))
        }
        "m:func" => format!("\\{} {}", part(n, "m:fName").trim(), part(n, "m:e")),
        "m:acc" => {
            let chr = n.path("m:accPr/m:chr").and_then(|c| c.attr("m:val")).unwrap_or("̂");
            let cmd = match chr {
                "̇" => "dot",
                "̈" => "ddot",
                "̃" => "tilde",
                "⃗" => "vec",
                "̅" => "bar",
                _ => "hat",
            };
            format!("\\{cmd}{{{}}}", part(n, "m:e"))
        }
        "m:bar" => format!("\\overline{{{}}}", part(n, "m:e")),
        "m:m" => {
            let rows: Vec<String> = n.children_named("m:mr").map(|r| r.children_named("m:e").map(kids).collect::<Vec<_>>().join(" & ")).collect();
            format!("\\begin{{matrix}}{}\\end{{matrix}}", rows.join(" \\\\ "))
        }
        "m:limLow" => format!("{}_{{{}}}", part(n, "m:e"), part(n, "m:lim")),
        "m:limUpp" => format!("{}^{{{}}}", part(n, "m:e"), part(n, "m:lim")),
        n_ if n_.ends_with("Pr") => String::new(),
        _ => kids(n),
    }
}

/// Serialises a node back to XML (for `omml` on import).
pub fn node_xml(n: &Node) -> String {
    let mut s = format!("<{}", n.name);
    for (k, v) in &n.attrs {
        let _ = write!(s, " {k}=\"{}\"", esc(v));
    }
    if n.name == "m:oMathPara" || n.name == "m:oMath" {
        let _ = write!(s, " xmlns:m=\"http://schemas.openxmlformats.org/officeDocument/2006/math\"");
    }
    s.push('>');
    for c in &n.children {
        match c {
            crate::xml::Child::El(e) => s.push_str(&node_xml(e)),
            crate::xml::Child::Text(t) => s.push_str(&esc(t)),
        }
    }
    let _ = write!(s, "</{}>", n.name);
    s
}
