//! package limits: slide transitions and animations of binary .ppt files (binary presentation format spec).
//!
//! * Transitions: `SlideShowSlideInfoAtom` (effect type + direction + speed, advance on click /
//!   after time) ⇄ the app's `slide.transition`.
//! * Animations (format version 2002+): the slide's `SlideProgTagsContainer` holds a `___PPT10` binary
//!   tag whose blob carries the time-node tree (`ExtTimeNodeContainer` 0xF144, `TimeNodeAtom`
//!   0xF127, `TimePropertyList` 0xF13D / `TimeVariant` 0xF142, `TimeConditionContainer` 0xF125 /
//!   `TimeConditionAtom` 0xF128, behaviours with `ClientVisualElementContainer` 0xF13C /
//!   `VisualShapeAtom` 0x2AFB). It is the binary form of PresentationML's `p:timing`, so it is turned
//!   into that XML and read by the PPTX animation reader (`pptx::timing::animations_from`) — the same
//!   effect presets, triggers, delays and durations as a .pptx.
//! * Older files: the per-shape `AnimationInfoAtom` (0x0FF1) — entrance builds in `orderID` order.
//! * Writing (ppt_write.rs): transitions into `SlideShowSlideInfoAtom`; animations as the `___PPT10`
//!   time-node tree (ppt_pp10.rs).

use serde_json::{json, Value};
use std::collections::HashMap;
use std::fmt::Write as _;

fn u16_at(d: &[u8], p: usize) -> u16 {
    d.get(p..p + 2).map(|b| u16::from_le_bytes([b[0], b[1]])).unwrap_or(0)
}
fn u32_at(d: &[u8], p: usize) -> u32 {
    d.get(p..p + 4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).unwrap_or(0)
}
fn i32_at(d: &[u8], p: usize) -> i32 {
    u32_at(d, p) as i32
}
/// (ver, inst, type, body) of the records in `d`.
fn recs(d: &[u8]) -> Vec<(u16, u16, u16, &[u8])> {
    let mut out = Vec::new();
    let mut p = 0;
    while p + 8 <= d.len() {
        let vi = u16_at(d, p);
        let ty = u16_at(d, p + 2);
        let len = u32_at(d, p + 4) as usize;
        let end = (p + 8).saturating_add(len).min(d.len());
        out.push((vi & 0xF, vi >> 4, ty, &d[p + 8..end]));
        if end <= p {
            break;
        }
        p = end;
    }
    out
}

// ───────────────────────── transitions

/// Legacy transition (effect type, direction) → app (effect, option). `None` = no transition.
pub fn transition_from(ty: u8, dir: u8) -> Option<(&'static str, &'static str)> {
    let d4 = |d: u8| match d {
        1 => "up",
        2 => "right",
        3 => "down",
        _ => "left",
    };
    let d8 = |d: u8| match d {
        4 => "upLeft",
        5 => "upRight",
        6 => "downLeft",
        7 => "downRight",
        x => d4(x),
    };
    let hv = |d: u8| if d == 1 { "vertical" } else { "horizontal" };
    Some(match ty {
        0 => ("cut", if dir == 1 { "throughBlack" } else { "plain" }),
        1 => ("random", "left"),
        2 => ("blinds", if dir == 0 { "vertical" } else { "horizontal" }),
        3 => ("checker", hv(dir)),
        4 => ("cover", d8(dir)),
        5 => ("dissolve", "left"),
        6 => ("fadeBlack", "left"),
        7 => ("uncover", d8(dir)),
        8 => ("randomBars", if dir == 1 { "vertical" } else { "horizontal" }),
        9 => ("wipe", d8(if dir < 4 { dir + 4 } else { dir })),
        10 => ("wipe", d4(dir)),
        11 => ("shape", if dir == 1 { "boxIn" } else { "boxOut" }),
        13 => ("split", match dir { 1 => "horizontalIn", 2 => "verticalOut", 3 => "verticalIn", _ => "horizontalOut" }),
        17 => ("shape", "diamond"),
        18 => ("shape", "plus"),
        19 => ("clock", "wedge"),
        20 => ("push", d4(dir)),
        21 => ("comb", hv(dir)),
        22 => ("zoom", "zoomRotate"),
        23 => ("fade", "smoothly"),
        26 => ("clock", "clockwise"),
        27 => ("shape", "circle"),
        _ => return None,
    })
}

/// App transition → legacy (effect type, direction): the closest the 97-2003 format has.
pub fn transition_to(effect: &str, o: &str) -> Option<(u8, u8)> {
    let d4 = |o: &str| match o {
        "up" | "top" => 1,
        "right" => 2,
        "down" | "bottom" => 3,
        _ => 0,
    };
    let d8 = |o: &str| match o {
        "upLeft" => 4,
        "upRight" => 5,
        "downLeft" => 6,
        "downRight" => 7,
        x => d4(x),
    };
    Some(match effect {
        "none" => return None,
        "cut" => (0, (o == "throughBlack") as u8),
        "random" => (1, 0),
        "blinds" => (2, (o != "vertical") as u8),
        "checker" | "checkerboard" | "grid" => (3, (o == "vertical") as u8),
        "cover" | "moveIn" | "drop" => (4, if effect == "drop" { 3 } else { d8(o) }),
        "dissolve" | "confetti" | "sparkle" | "shimmer" | "mosaic" | "glitter" | "honeycomb" | "shred" => (5, 0),
        "fadeBlack" | "fadeThroughColor" => (6, 0),
        "uncover" | "reveal" | "fadeMove" => (7, if effect == "uncover" { d8(o) } else if o.ends_with("Right") || o == "right" { 2 } else { 0 }),
        "randomBars" => (8, (o == "vertical") as u8),
        "wipe" if o.len() > 5 => (9, d8(o)),
        "wipe" => (10, d4(o)),
        "split" | "doors" | "doorway" | "curtains" | "window" => (13, match o { "horizontalIn" => 1, "verticalOut" | "vertical" => 2, "verticalIn" => 3, _ => if effect == "split" { 0 } else { 2 } }),
        "comb" => (21, (o == "vertical") as u8),
        "zoom" | "scale" | "warp" => if o == "zoomRotate" { (22, 0) } else { (11, (o != "out") as u8) },
        "shape" => match o {
            "diamond" => (17, 0),
            "plus" => (18, 0),
            "boxIn" => (11, 1),
            "boxOut" => (11, 0),
            _ => (27, 0),
        },
        "iris" => (27, 0),
        "clock" | "pivot" => if o == "wedge" || effect == "pivot" { (19, 0) } else { (26, 1) },
        "push" | "pan" | "colorPlanes" | "objectPush" | "conveyor" | "clothesline" => (20, d4(o)),
        "fade" | "transform" | "anagram" => (23, 0),
        // 3-D and other transitions the 97-2003 format never had: a push from that side
        _ => (20, d4(o)),
    })
}

/// SlideShowSlideInfoAtom body → slide.transition.
pub fn transition_json(ssi: &[u8]) -> Value {
    let time = i32_at(ssi, 0);
    let (dir, ty) = (ssi.get(8).copied().unwrap_or(0), ssi.get(9).copied().unwrap_or(0));
    let flags = u16_at(ssi, 10);
    let speed = ssi.get(12).copied().unwrap_or(1);
    let manual = flags & 0x1 != 0;
    let auto = flags & 0x400 != 0;
    // type 0 without a direction is a Cut, which looks like no transition
    let (effect, o) = if ty == 0 && dir == 0 { ("none", "left") } else { transition_from(ty, dir).unwrap_or(("none", "left")) };
    json!({
        "effect": effect, "direction": o,
        "duration": match speed { 0 => 1.0, 2 => 0.5, _ => 0.75 },
        "advance": { "onClick": manual || !auto, "after": if auto { json!((time.max(0) as f64) / 1000.0) } else { Value::Null } }
    })
}

/// slide.transition → SlideShowSlideInfoAtom fields (slideTime, effect dir, effect type, flags, speed).
pub fn transition_fields(t: &Value, hidden: bool) -> (i32, u8, u8, u16, u8) {
    let effect = t.get("effect").and_then(|v| v.as_str()).unwrap_or("none");
    let o = t.get("direction").and_then(|v| v.as_str()).unwrap_or("left");
    let (ty, dir) = transition_to(effect, o).unwrap_or((0, 0));
    let adv = t.get("advance");
    let on_click = adv.and_then(|a| a.get("onClick")).and_then(|v| v.as_bool()).unwrap_or(true);
    let after = adv.and_then(|a| a.get("after")).and_then(|v| v.as_f64()).filter(|v| *v >= 0.0);
    let mut flags: u16 = 0;
    if on_click {
        flags |= 0x1;
    }
    if hidden {
        flags |= 0x4;
    }
    if after.is_some() {
        flags |= 0x400;
    }
    let dur = t.get("duration").and_then(|v| v.as_f64()).unwrap_or(0.7);
    let speed = if dur >= 0.9 { 0 } else if dur >= 0.6 { 1 } else { 2 };
    (after.map(|a| (a * 1000.0).round() as i32).unwrap_or(0), dir, ty, flags, speed)
}

// ───────────────────────── PP10 time-node tree → p:timing XML

const NS: &str = "xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"";

fn node_type_name(v: u32) -> Option<&'static str> {
    Some(match v {
        1 => "clickEffect",
        2 => "withEffect",
        3 => "afterEffect",
        4 => "mainSeq",
        5 => "interactiveSeq",
        6 => "clickPar",
        7 => "withGroup",
        8 => "afterGroup",
        9 => "tmRoot",
        _ => return None,
    })
}
fn class_name(v: u32) -> Option<&'static str> {
    Some(match v {
        1 => "entr",
        2 => "exit",
        3 => "emph",
        4 => "path",
        5 => "verb",
        6 => "mediacall",
        _ => return None,
    })
}
/// Integer properties of a TimePropertyList (instance = property id).
fn props(list: &[u8]) -> HashMap<u16, i64> {
    let mut m = HashMap::new();
    for (_, inst, ty, b) in recs(list) {
        if ty == 0xF142 && b.first() == Some(&1) {
            m.insert(inst, i32_at(b, 1) as i64);
        } else if ty == 0xF142 && b.first() == Some(&0) {
            m.insert(inst, b.get(1).copied().unwrap_or(0) as i64);
        }
    }
    m
}
/// The first VisualShapeAtom (shape id) under a record list.
fn shape_id(d: &[u8], depth: usize) -> Option<u32> {
    for (ver, _, ty, b) in recs(d) {
        if ty == 0x2AFB && b.len() >= 12 && u32_at(b, 4) == 1 {
            return Some(u32_at(b, 8));
        }
        if ver == 0xF && depth < 24 {
            if let Some(x) = shape_id(b, depth + 1) {
                return Some(x);
            }
        }
    }
    None
}

fn node_xml(body: &[u8], out: &mut String, id: &mut u32) {
    let rs = recs(body);
    let atom = rs.iter().find(|r| r.2 == 0xF127).map(|r| r.3).unwrap_or(&[]);
    let kind = u32_at(atom, 8); // 0 par, 1 seq, 2 exclusive, 3 behaviour, 4 media
    let dur = i32_at(atom, 24);
    let p = rs.iter().find(|r| r.2 == 0xF13D).map(|r| props(r.3)).unwrap_or_default();
    *id += 1;
    let mut a = format!(" id=\"{}\"", *id);
    if dur >= 0 && atom.len() >= 28 {
        let _ = write!(a, " dur=\"{dur}\"");
    } else if atom.len() >= 28 {
        a.push_str(" dur=\"indefinite\"");
    }
    if let Some(n) = p.get(&20).and_then(|v| node_type_name(*v as u32)) {
        let _ = write!(a, " nodeType=\"{n}\"");
    }
    if let Some(c) = p.get(&11).and_then(|v| class_name(*v as u32)) {
        let _ = write!(a, " presetClass=\"{c}\"");
    }
    if let Some(v) = p.get(&9) {
        let _ = write!(a, " presetID=\"{v}\"");
    }
    if let Some(v) = p.get(&10) {
        let _ = write!(a, " presetSubtype=\"{v}\"");
    }
    if let Some(v) = p.get(&19) {
        let _ = write!(a, " grpId=\"{v}\"");
    }
    // begin conditions (instance 1): delay, event, trigger shape
    let mut conds = String::new();
    for r in rs.iter().filter(|r| r.2 == 0xF125 && r.1 == 1) {
        let ca = recs(r.3).into_iter().find(|x| x.2 == 0xF128).map(|x| x.3).unwrap_or(&[]);
        let (obj, evt, delay) = (u32_at(ca, 0), u32_at(ca, 4), i32_at(ca, 12));
        let mut c = String::from("<p:cond");
        if delay >= 0 {
            let _ = write!(c, " delay=\"{delay}\"");
        } else {
            c.push_str(" delay=\"indefinite\"");
        }
        let ev = match evt {
            3 => Some("onBegin"),
            5 => Some("onClick"), // shape click (the trigger of an interactive sequence)
            9 => Some("onNext"),
            10 => Some("onPrev"),
            _ => None,
        };
        if let Some(e) = ev {
            let _ = write!(c, " evt=\"{e}\"");
        }
        match (obj, shape_id(r.3, 0)) {
            (1, Some(sp)) => {
                let _ = write!(c, "><p:tgtEl><p:spTgt spid=\"{sp}\"/></p:tgtEl></p:cond>");
            }
            _ => c.push_str("/>"),
        }
        conds.push_str(&c);
    }
    let kids: Vec<&[u8]> = rs.iter().filter(|r| r.2 == 0xF144).map(|r| r.3).collect();
    let behaviour = rs.iter().find(|r| matches!(r.2, 0xF12A..=0xF13B) && r.0 == 0xF);
    if kind == 3 || (kids.is_empty() && behaviour.is_some()) {
        // a behaviour: its target shape is what animations_from needs
        let tgt = behaviour.and_then(|b| shape_id(b.3, 0)).map(|sp| format!("<p:tgtEl><p:spTgt spid=\"{sp}\"/></p:tgtEl>")).unwrap_or_default();
        let _ = write!(out, "<p:set><p:cBhvr><p:cTn{a}>{}</p:cTn>{tgt}</p:cBhvr></p:set>", if conds.is_empty() { String::new() } else { format!("<p:stCondLst>{conds}</p:stCondLst>") });
        return;
    }
    let tag = if kind == 1 { "p:seq" } else { "p:par" };
    let _ = write!(out, "<{tag}><p:cTn{a}>");
    if !conds.is_empty() {
        let _ = write!(out, "<p:stCondLst>{conds}</p:stCondLst>");
    }
    if !kids.is_empty() {
        out.push_str("<p:childTnLst>");
        for k in kids {
            node_xml(k, out, id);
        }
        out.push_str("</p:childTnLst>");
    }
    let _ = write!(out, "</p:cTn></{tag}>");
}

/// The `___PPT10` tag blob of a slide's SlideProgTagsContainer (0x1388) body.
pub fn pp10_blob(prog_tags: &[u8]) -> Option<&[u8]> {
    for (_, _, ty, b) in recs(prog_tags) {
        if ty != 0x138A {
            continue;
        }
        let inner = recs(b);
        let name: String = inner.iter().find(|r| r.2 == 0x0FBA).map(|r| String::from_utf16_lossy(&(0..r.3.len() / 2).map(|i| u16_at(r.3, i * 2)).collect::<Vec<_>>())).unwrap_or_default();
        if name == "___PPT10" {
            return inner.into_iter().find(|r| r.2 == 0x138B).map(|r| r.3);
        }
    }
    None
}

/// The time-node tree of a `___PPT10` blob as a `<p:timing>` document (None: no animations).
pub fn timing_xml(blob: &[u8]) -> Option<String> {
    let root = recs(blob).into_iter().find(|r| r.2 == 0xF144)?;
    let mut s = String::new();
    let mut id = 0;
    node_xml(root.3, &mut s, &mut id);
    if !s.contains("presetClass") {
        return None;
    }
    Some(format!("<p:timing {NS}><p:tnLst>{s}</p:tnLst></p:timing>"))
}

// ───────────────────────── legacy AnimationInfoAtom

/// Legacy build effect → PresentationML entrance preset (id, subtype from the legacy direction).
fn legacy_preset(effect: u8, dir: u8) -> (u32, u32) {
    let fly_sub = |d: u8| match d {
        1 => 1,
        2 => 2,
        3 => 4,
        4 => 9,
        5 => 3,
        6 => 12,
        7 => 6,
        _ => 8,
    };
    match effect {
        0 => (1, 0),
        1 => (24, 0),
        2 => (3, if dir == 1 { 5 } else { 10 }),
        3 => (5, if dir == 1 { 5 } else { 10 }),
        4 => (12, fly_sub(dir)),
        5 => (9, 0),
        6 => (10, 0),
        7 => (12, fly_sub(dir)),
        8 => (14, if dir == 1 { 5 } else { 10 }),
        9 => (18, fly_sub(dir)),
        10 => (22, fly_sub(dir)),
        11 => (4, if dir == 1 { 16 } else { 32 }),
        12 => (2, fly_sub(dir)),
        13 => (16, 21),
        14 => (11, 0),
        17 => (8, 16),
        18 => (13, 16),
        19 => (20, 0),
        26 => (21, 1),
        27 => (6, 16),
        _ => (10, 0),
    }
}

/// Entrance builds of the shapes' AnimationInfoAtoms ([(spid, atom body)]) as `<p:timing>` XML.
pub fn legacy_timing_xml(atoms: &[(u32, Vec<u8>)]) -> Option<String> {
    let mut list: Vec<&(u32, Vec<u8>)> = atoms.iter().filter(|(_, a)| a.len() >= 24).collect();
    if list.is_empty() {
        return None;
    }
    list.sort_by_key(|(_, a)| u16_at(a, 16));
    let mut s = String::new();
    let mut id = 2;
    for (spid, a) in list {
        let flags = u32_at(a, 4);
        let delay = i32_at(a, 12).max(0);
        let (effect, dir) = (a[21], a[22]);
        let (preset, sub) = legacy_preset(effect, dir);
        let auto = flags & 0x4 != 0;
        id += 3;
        let node = if auto { "afterEffect" } else { "clickEffect" };
        let _ = write!(
            s,
            "<p:par><p:cTn id=\"{}\"><p:stCondLst><p:cond delay=\"{}\"/></p:stCondLst><p:childTnLst><p:par><p:cTn id=\"{}\"><p:childTnLst><p:par><p:cTn id=\"{}\" presetID=\"{preset}\" presetClass=\"entr\" presetSubtype=\"{sub}\" nodeType=\"{node}\"><p:stCondLst><p:cond delay=\"{}\"/></p:stCondLst><p:childTnLst><p:set><p:cBhvr><p:cTn id=\"{}\" dur=\"500\"/><p:tgtEl><p:spTgt spid=\"{spid}\"/></p:tgtEl></p:cBhvr></p:set></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par>",
            id, if auto { 0 } else { -1 }, id + 1, id + 2, if auto { delay } else { 0 }, id + 3
        );
    }
    Some(format!("<p:timing {NS}><p:tnLst><p:par><p:cTn id=\"1\" dur=\"indefinite\" nodeType=\"tmRoot\"><p:childTnLst><p:seq><p:cTn id=\"2\" dur=\"indefinite\" nodeType=\"mainSeq\"><p:childTnLst>{s}</p:childTnLst></p:cTn></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>").replace("delay=\"-1\"", "delay=\"indefinite\""))
}

/// Animations of a slide: the PP10 tree when present, else the legacy atoms.
pub fn animations(prog_tags: Option<&[u8]>, legacy: &[(u32, Vec<u8>)], target: &dyn Fn(&str) -> Option<String>, new_id: &mut dyn FnMut() -> String, sw: f64, sh: f64) -> Vec<Value> {
    let xml = prog_tags.and_then(pp10_blob).and_then(timing_xml).or_else(|| legacy_timing_xml(legacy));
    let Some(xml) = xml else { return vec![] };
    let Ok(node) = crate::xml::parse(xml.as_bytes()) else { return vec![] };
    crate::pptx::timing::animations_from(&node, target, new_id, sw, sh)
}

// ───────────────────────── test helper: a legacy AnimationInfoAtom

#[cfg(test)]
/// AnimationInfoAtom body (28 bytes): build `order` (1-based), after previous / on click, delay.
pub fn animation_info(order: u16, effect: u8, dir: u8, automatic: bool, delay_ms: i32) -> Vec<u8> {
    let mut b = Vec::with_capacity(28);
    b.extend_from_slice(&0x0700_0000u32.to_le_bytes()); // dimColor: none
    let flags: u32 = 0x4000 | if automatic { 0x4 | 0x400 } else { 0 };
    b.extend_from_slice(&flags.to_le_bytes());
    b.extend_from_slice(&0u32.to_le_bytes()); // sound
    b.extend_from_slice(&delay_ms.max(0).to_le_bytes());
    b.extend_from_slice(&order.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes()); // slideCount
    b.extend_from_slice(&[1, effect, dir, 0, 0, 0, 0, 0]); // build type 1 (as one object)
    b
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_transitions_round_trip() {
        for (e, o) in [("push", "down"), ("wipe", "up"), ("cover", "upLeft"), ("split", "verticalIn"), ("fade", "smoothly"), ("fadeBlack", "left"), ("randomBars", "vertical"), ("comb", "vertical"), ("shape", "circle"), ("clock", "wedge"), ("cut", "throughBlack"), ("zoom", "zoomRotate")] {
            let (ty, d) = transition_to(e, o).unwrap();
            assert_eq!(transition_from(ty, d), Some((e, o)), "{e} {o}");
        }
        assert_eq!(transition_to("none", "left"), None);
        assert!(transition_to("vortex", "left").is_some(), "3-D transitions still get a legacy one");
    }
    #[test]
    fn slide_show_info_fields() {
        let t = json!({ "effect": "push", "direction": "down", "duration": 1.0, "advance": { "onClick": true, "after": 4 } });
        let (time, dir, ty, flags, speed) = transition_fields(&t, false);
        assert_eq!((time, dir, ty, flags, speed), (4000, 3, 20, 0x401, 0));
        // the format's own atom for that transition (from a reference file)
        let atom = [0xa0, 0x0f, 0, 0, 0, 0, 0, 0, 3, 0x14, 0x01, 0x04, 0, 0, 0, 0];
        let j = transition_json(&atom);
        assert_eq!(j["effect"], "push");
        assert_eq!(j["direction"], "down");
        assert_eq!(j["advance"]["after"], 4.0);
        assert_eq!(j["duration"], 1.0);
    }
    #[test]
    fn legacy_atoms_become_ordered_entrance_builds() {
        let a = animation_info(2, 12, 2, true, 500);
        let b = animation_info(1, 6, 0, false, 0);
        let x = legacy_timing_xml(&[(1027, a), (1026, b)]).unwrap();
        let n = crate::xml::parse(x.as_bytes()).unwrap();
        let mut ids = vec!["a1".to_string(), "a2".into()].into_iter();
        let anims = crate::pptx::timing::animations_from(&n, &|s: &str| Some(format!("e{s}")), &mut || ids.next().unwrap_or_default(), 1280.0, 720.0);
        assert_eq!(anims.len(), 2);
        assert_eq!((anims[0]["target"].as_str(), anims[0]["effect"].as_str(), anims[0]["start"].as_str()), (Some("e1026"), Some("fade"), Some("click")));
        assert_eq!((anims[1]["target"].as_str(), anims[1]["effect"].as_str(), anims[1]["start"].as_str()), (Some("e1027"), Some("fly"), Some("after")));
        assert_eq!(anims[1]["delay"], 0.5);
    }
}
