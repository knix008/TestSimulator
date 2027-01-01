//! Slide transitions ↔ p:transition: the first set, the newer ones (with their exact time) and the
//! preset ones in wrappers that older programs pass over for a plain fade.

use super::{NS_P14, NS_R};
use crate::effects;
use crate::model::*;
use crate::util::{self, attr, attr_f, descendant, elements, esc, Node};
use std::fmt::Write;

const NS_P15: &str = "http://schemas.microsoft.com/office/powerpoint/2012/main";
const NS_P159: &str = "http://schemas.microsoft.com/office/powerpoint/2015/09/main";

/// The names of preset transitions (p15:prstTrans).
const PRESETS: [&str; 10] = ["fallOver", "drape", "curtains", "wind", "prestige", "fracture", "crush", "peelOff", "airplane", "origami"];

/// OOXML names the side the motion goes toward for some transitions; `dir` is the side the slide comes from.
fn toward(d: &str) -> &'static str {
    match d {
        "l" => "r",
        "r" => "l",
        "u" => "d",
        "d" => "u",
        "ul" => "rd",
        "ur" => "ld",
        "dl" => "ru",
        "dr" => "lu",
        _ => "",
    }
}

fn from_toward(d: &str) -> &'static str {
    match d {
        "l" => "r",
        "r" => "l",
        "u" => "d",
        "d" => "u",
        "rd" => "ul",
        "ld" => "ur",
        "ru" => "dl",
        "lu" => "dr",
        _ => "",
    }
}

/// The element of a transition and the namespace it needs ("" for the first set).
fn element(t: &Transition) -> (String, &'static str) {
    let spec = effects::catalogue().transitions.iter().find(|x| x.id == t.kind);
    let dir = if t.dir.is_empty() { spec.and_then(|s| s.dirs.first()).map_or("l", String::as_str) } else { &t.dir };
    let opt = if t.option.is_empty() { spec.and_then(|s| s.opts.first()).map_or("", String::as_str) } else { &t.option };
    let orient = |v: &str| if v.starts_with("horizontal") { "horz" } else { "vert" };
    let black = if opt == "black" { r#" thruBlk="1""# } else { "" };
    let side = if dir == "r" { "r" } else { "l" };
    let p = |s: String| (s, "");
    let p14 = |s: String| (s, "p14");
    match t.kind.as_str() {
        "fade" => p(format!("<p:fade{black}/>")),
        "push" => p(format!(r#"<p:push dir="{}"/>"#, toward(dir))),
        "wipe" if dir.len() == 1 => p(format!(r#"<p:wipe dir="{}"/>"#, toward(dir))),
        "wipe" | "strips" => p(format!(r#"<p:strips dir="{}"/>"#, if dir.len() == 2 { toward(dir) } else { "rd" })),
        "split" => {
            // Older data: the direction said which way the halves go.
            let horizontal = opt.starts_with("horizontal") || t.option.is_empty() && matches!(t.dir.as_str(), "u" | "d");
            p(format!(r#"<p:split orient="{}" dir="{}"/>"#, if horizontal { "horz" } else { "vert" }, if opt.ends_with("In") { "in" } else { "out" }))
        }
        "cover" => p(format!(r#"<p:cover dir="{}"/>"#, toward(dir))),
        "uncover" => p(format!(r#"<p:pull dir="{}"/>"#, match dir { "ul" => "lu", "ur" => "ru", "dl" => "ld", "dr" => "rd", d => d })),
        "cut" => p(format!("<p:cut{black}/>")),
        "randomBars" => p(format!(r#"<p:randomBar dir="{}"/>"#, orient(opt))),
        "shape" => p(match opt {
            "diamond" => "<p:diamond/>".into(),
            "plus" => "<p:plus/>".into(),
            "in" => r#"<p:zoom dir="in"/>"#.into(),
            "out" => r#"<p:zoom dir="out"/>"#.into(),
            _ => "<p:circle/>".into(),
        }),
        "news" => p("<p:newsflash/>".into()),
        "wedge" => p("<p:wedge/>".into()),
        "dissolve" => p("<p:dissolve/>".into()),
        "checker" => p(format!(r#"<p:checker dir="{}"/>"#, if opt == "down" { "vert" } else { "horz" })),
        "blinds" => p(format!(r#"<p:blinds dir="{}"/>"#, orient(opt))),
        "comb" => p(format!(r#"<p:comb dir="{}"/>"#, orient(opt))),
        "random" => p("<p:random/>".into()),
        "clock" if opt == "counter" => p14(r#"<p14:wheelReverse spokes="1"/>"#.into()),
        "clock" => p(format!(r#"<p:wheel spokes="{}"/>"#, if opt == "clockwise" { "1" } else { opt })),
        "reveal" => p14(format!(r#"<p14:reveal{black} dir="{side}"/>"#)),
        "flash" => p14("<p14:flash/>".into()),
        "ripple" => p14(if t.dir.is_empty() { "<p14:ripple/>".into() } else { format!(r#"<p14:ripple dir="{}"/>"#, toward(dir)) }),
        "honeycomb" => p14("<p14:honeycomb/>".into()),
        "glitter" => p14(format!(r#"<p14:glitter dir="{}" pattern="{opt}"/>"#, toward(dir))),
        "vortex" => p14(format!(r#"<p14:vortex dir="{dir}"/>"#)),
        "shred" => p14(format!(r#"<p14:shred pattern="{}" dir="{}"/>"#, if opt.starts_with("parts") { "rectangle" } else { "strip" }, if opt.ends_with("Out") { "out" } else { "in" })),
        "switch" | "flip" | "gallery" | "ferris" | "conveyor" => p14(format!(r#"<p14:{} dir="{side}"/>"#, t.kind)),
        "cube" => p14(format!(r#"<p14:prism dir="{dir}"/>"#)),
        "box" => p14(format!(r#"<p14:prism dir="{dir}" isInverted="1"/>"#)),
        "rotate" => p14(format!(r#"<p14:prism dir="{dir}" isContent="1"/>"#)),
        "orbit" => p14(format!(r#"<p14:prism dir="{dir}" isContent="1" isInverted="1"/>"#)),
        "doors" | "window" => p14(format!(r#"<p14:{} dir="{}"/>"#, t.kind, orient(opt))),
        "zoom" => p14(format!(r#"<p14:warp dir="{opt}"/>"#)),
        "pan" => p14(format!(r#"<p14:pan dir="{}"/>"#, toward(dir))),
        "flyThrough" => p14(format!(r#"<p14:flythrough dir="{}"{}/>"#, if opt.starts_with("out") { "out" } else { "in" }, if opt.ends_with("Bounce") { r#" hasBounce="1""# } else { "" })),
        "pageCurl" => (format!(r#"<p15:prstTrans prst="{}"{}/>"#, if opt == "single" { "pageCurlSingle" } else { "pageCurlDouble" }, if side == "r" { r#" invX="1""# } else { "" }), "p15"),
        "morph" => (format!(r#"<p159:morph option="{}"/>"#, if opt.is_empty() { "byObject" } else { opt }), "p159"),
        k if PRESETS.contains(&k) => (format!(r#"<p15:prstTrans prst="{k}"{}/>"#, if side == "r" { r#" invX="1""# } else { "" }), "p15"),
        _ => p("<p:fade/>".into()),
    }
}

/// `sound`: the relationship of the transition's sound.
pub fn write(t: &Transition, sound: Option<String>) -> String {
    let none = t.kind.is_empty() || t.kind == "none";
    if none && t.advance_after.is_none() && t.advance_on_click && t.sound.is_none() {
        return String::new();
    }
    let spd = if t.duration <= 0.5 {
        "fast"
    } else if t.duration <= 0.9 {
        "med"
    } else {
        "slow"
    };
    let (xml, need) = if none { (String::new(), "") } else { element(t) };
    let snd = match (&t.sound, sound) {
        (Some(s), _) if s.stop => "<p:sndAc><p:endSnd/></p:sndAc>".to_string(),
        (Some(s), Some(rid)) => format!(r#"<p:sndAc><p:stSnd{}><p:snd xmlns:r="{NS_R}" r:embed="{rid}" name="{}"/></p:stSnd></p:sndAc>"#, if s.looping { r#" loop="1""# } else { "" }, esc(&s.name)),
        _ => String::new(),
    };
    let one = |effect: &str, exact: bool| {
        let mut s = format!(r#"<p:transition spd="{spd}""#);
        if exact {
            let _ = write!(s, r#" p14:dur="{}""#, (t.duration.max(0.0) * 1000.0).round() as i64);
        }
        if !t.advance_on_click {
            s.push_str(r#" advClick="0""#);
        }
        if let Some(after) = t.advance_after {
            let _ = write!(s, r#" advTm="{}""#, (after.max(0.0) * 1000.0).round() as i64);
        }
        let _ = write!(s, ">{effect}{snd}</p:transition>");
        s
    };
    if none {
        return one("", false);
    }
    let fallback = one(if need.is_empty() { &xml } else { "<p:fade/>" }, false);
    let more = match need {
        "p15" => format!(r#" xmlns:p15="{NS_P15}""#),
        "p159" => format!(r#" xmlns:p159="{NS_P159}""#),
        _ => String::new(),
    };
    format!(
        r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p14="{NS_P14}"{more} Requires="{}">{}</mc:Choice><mc:Fallback>{fallback}</mc:Fallback></mc:AlternateContent>"#,
        if need.is_empty() { "p14" } else { need },
        one(&xml, true)
    )
}

/// Reads a transition (inside a wrapper the first branch is the richer one). `sound`: the clip of a relationship.
pub fn read(node: Node, sound: &mut dyn FnMut(&str) -> Option<String>) -> Option<Transition> {
    let tr = if node.tag_name().name() == "transition" { node } else { descendant(node, "transition")? };
    let mut t = Transition { kind: "none".into(), duration: 0.7, advance_on_click: !matches!(attr(tr, "advClick"), Some("0" | "false")), ..Default::default() };
    t.advance_after = attr_f(tr, "advTm").map(|v| v / 1000.0);
    let exact = attr_f(tr, "dur").map(|d| util::round2(d / 1000.0));
    t.duration = exact.unwrap_or(match attr(tr, "spd") {
        Some("fast") => 0.5,
        Some("slow") => 1.0,
        _ => 0.75,
    });
    let on = |n: Node, k: &str| matches!(attr(n, k), Some("1" | "true"));
    for e in elements(tr) {
        let name = e.tag_name().name();
        if name == "sndAc" {
            if descendant(e, "endSnd").is_some() {
                t.sound = Some(Sound { stop: true, ..Default::default() });
            } else if let Some(s) = descendant(e, "snd") {
                let src = util::attr_ns(s, "relationships", "embed").and_then(&mut *sound).unwrap_or_default();
                t.sound = Some(Sound { name: attr(s, "name").unwrap_or("").into(), src, looping: descendant(e, "stSnd").is_some_and(|x| on(x, "loop")), stop: false });
            }
            continue;
        }
        if name == "extLst" {
            continue;
        }
        let dir = attr(e, "dir").unwrap_or("");
        let vertical = dir == "vert";
        let way = |first: &str| if vertical { "vertical".to_string() } else if dir == "horz" { "horizontal".into() } else { first.into() };
        let black = if on(e, "thruBlk") { "black" } else { "" };
        let (kind, from, opt): (&str, &str, String) = match name {
            "fade" => ("fade", "", black.into()),
            "cut" => ("cut", "", black.into()),
            "push" => ("push", from_toward(if dir.is_empty() { "l" } else { dir }), String::new()),
            "wipe" => ("wipe", from_toward(if dir.is_empty() { "l" } else { dir }), String::new()),
            "strips" => ("strips", from_toward(if dir.is_empty() { "lu" } else { dir }), String::new()),
            "cover" => ("cover", from_toward(if dir.is_empty() { "l" } else { dir }), String::new()),
            "pull" => (
                "uncover",
                match dir {
                    "lu" => "ul",
                    "ru" => "ur",
                    "ld" => "dl",
                    "rd" => "dr",
                    "r" => "r",
                    "u" => "u",
                    "d" => "d",
                    _ => "l",
                },
                String::new(),
            ),
            "split" => {
                let horizontal = attr(e, "orient") != Some("vert");
                let opt = match (horizontal, dir == "in") {
                    (true, true) => "horizontalIn",
                    (true, false) => "horizontalOut",
                    (false, true) => "verticalIn",
                    (false, false) => "",
                };
                ("split", "", opt.into())
            }
            "randomBar" => ("randomBars", "", way("horizontal")),
            "circle" => ("shape", "", String::new()),
            "diamond" => ("shape", "", "diamond".into()),
            "plus" => ("shape", "", "plus".into()),
            "zoom" => ("shape", "", if dir == "in" { "in" } else { "out" }.into()),
            "newsflash" => ("news", "", String::new()),
            "wedge" => ("wedge", "", String::new()),
            "dissolve" => ("dissolve", "", String::new()),
            "checker" => ("checker", "", if vertical { "down" } else { "" }.into()),
            "blinds" => ("blinds", "", way("horizontal")),
            "comb" => ("comb", "", way("horizontal")),
            "random" => ("random", "", String::new()),
            "wheel" => ("clock", "", attr(e, "spokes").filter(|s| *s != "1").unwrap_or("").into()),
            "wheelReverse" => ("clock", "", "counter".into()),
            "reveal" => ("reveal", if dir == "r" { "r" } else { "" }, black.into()),
            "flash" | "honeycomb" => (if name == "flash" { "flash" } else { "honeycomb" }, "", String::new()),
            "ripple" => ("ripple", if dir == "center" { "" } else { from_toward(dir) }, String::new()),
            "glitter" => ("glitter", from_toward(dir), if attr(e, "pattern") == Some("hexagon") { "hexagon" } else { "" }.into()),
            "vortex" => ("vortex", dir4(dir), String::new()),
            "shred" => {
                let opt = match (attr(e, "pattern") == Some("rectangle"), dir == "out") {
                    (true, true) => "partsOut",
                    (true, false) => "partsIn",
                    (false, true) => "stripsOut",
                    _ => "",
                };
                ("shred", "", opt.into())
            }
            "switch" => ("switch", dir4(dir), String::new()),
            "flip" => ("flip", dir4(dir), String::new()),
            "gallery" => ("gallery", dir4(dir), String::new()),
            "ferris" => ("ferris", dir4(dir), String::new()),
            "conveyor" => ("conveyor", dir4(dir), String::new()),
            "prism" => (
                match (on(e, "isContent"), on(e, "isInverted")) {
                    (true, true) => "orbit",
                    (true, false) => "rotate",
                    (false, true) => "box",
                    _ => "cube",
                },
                dir4(dir),
                String::new(),
            ),
            "doors" => ("doors", "", if dir == "horz" { "horizontal" } else { "" }.into()),
            "window" => ("window", "", if dir == "horz" { "horizontal" } else { "" }.into()),
            "warp" => ("zoom", "", if dir == "in" { "" } else { "out" }.into()),
            "pan" => ("pan", from_toward(dir), String::new()),
            "flythrough" => {
                let opt = match (dir == "out", on(e, "hasBounce")) {
                    (true, true) => "outBounce",
                    (true, false) => "out",
                    (false, true) => "inBounce",
                    _ => "",
                };
                ("flyThrough", "", opt.into())
            }
            "morph" => ("morph", "", attr(e, "option").filter(|o| *o != "byObject").unwrap_or("").into()),
            "prstTrans" => {
                let prst = attr(e, "prst").unwrap_or("");
                let side = if on(e, "invX") { "r" } else { "l" };
                match prst {
                    "pageCurlDouble" => ("pageCurl", side, String::new()),
                    "pageCurlSingle" => ("pageCurl", side, "single".into()),
                    p => (PRESETS.iter().find(|k| **k == p).copied().unwrap_or("fade"), side, String::new()),
                }
            }
            _ => ("fade", "", String::new()),
        };
        t.kind = kind.into();
        t.dir = from.into();
        t.option = opt;
        if kind == "cut" && exact.is_none() {
            t.duration = 0.0;
        }
    }
    // A direction or an option that is the usual one says nothing.
    if let Some(spec) = effects::catalogue().transitions.iter().find(|x| x.id == t.kind) {
        if spec.opts.first() == Some(&t.option) {
            t.option.clear();
        }
        if spec.dirs.is_empty() {
            t.dir.clear();
        }
    }
    Some(t)
}

fn dir4(d: &str) -> &'static str {
    match d {
        "r" => "r",
        "u" => "u",
        "d" => "d",
        _ => "l",
    }
}
