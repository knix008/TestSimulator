//! Animations (builds) ⇄ `<p:timing>` (Architecture.md *Extension: show*).
//!
//! Export: the main click sequence the way PowerPoint writes it (one `par` per click, one `par`
//! per "after previous" step, one effect `par` per animation or per text / chart unit),
//! interactive sequences for trigger animations (`nodeType="interactiveSeq"`, `evt="onClick"` on
//! the trigger shape), media play / pause / stop calls (`presetClass="mediacall"`, `p:cmd`),
//! `p:video` / `p:audio` media nodes (volume, mute, hidden when stopped), text builds by
//! paragraph (`p:txEl/p:pRg`, `bldP build="p"`) and by word / letter (`p:iterate`), chart builds
//! (`bldGraphic` / `a:bldChart`), repeat (count / `indefinite`), rewind (`fill="remove"`),
//! smooth start / end (`accel` / `decel`), auto-reverse, after-effects (dim colour / hide) and
//! motion paths (`p:animMotion`, `pathEditMode` fixed / relative).
//! `direction` is the side an effect comes from (exit: goes to).

use super::geom::{parse_svg_path, Seg};
use crate::json::*;
use crate::xml::{esc, Node};
use serde_json::{json, Value};

struct Ctr(u32);
impl Ctr {
    fn next(&mut self) -> u32 {
        self.0 += 1;
        self.0
    }
}

/// What the exporter knows about an animation target.
#[derive(Clone, Debug)]
pub struct TInfo {
    pub spid: u32,
    pub is_sp: bool,
    pub ty: String,
    pub paras: Vec<usize>, // level of every paragraph (text targets)
    pub bookmarks: Vec<(String, String)>, // media: (bookmark id, name)
}

/// A media element on the slide: spid, audio?, volume 0..1, muted, hidden when not playing.
pub struct MediaNode {
    pub spid: u32,
    pub audio: bool,
    pub volume: f64,
    pub muted: bool,
    pub hide: bool,
    pub loop_: bool,
}

#[derive(Clone)]
enum Tg {
    Shape(u32),
    Para(u32, usize),
}

fn tgt(t: &Tg) -> String {
    match t {
        Tg::Shape(s) => format!("<p:tgtEl><p:spTgt spid=\"{s}\"/></p:tgtEl>"),
        Tg::Para(s, i) => format!("<p:tgtEl><p:spTgt spid=\"{s}\"><p:txEl><p:pRg st=\"{i}\" end=\"{i}\"/></p:txEl></p:spTgt></p:tgtEl>"),
    }
}

fn attrs(names: &[&str]) -> String {
    if names.is_empty() {
        return String::new();
    }
    let mut s = String::from("<p:attrNameLst>");
    for n in names {
        s.push_str(&format!("<p:attrName>{n}</p:attrName>"));
    }
    s.push_str("</p:attrNameLst>");
    s
}

fn set_vis(c: &mut Ctr, t: &Tg, delay: i64, visible: bool) -> String {
    format!(
        "<p:set><p:cBhvr><p:cTn id=\"{}\" dur=\"1\" fill=\"hold\"><p:stCondLst><p:cond delay=\"{delay}\"/></p:stCondLst></p:cTn>{}{}</p:cBhvr><p:to><p:strVal val=\"{}\"/></p:to></p:set>",
        c.next(),
        tgt(t),
        attrs(&["style.visibility"]),
        if visible { "visible" } else { "hidden" }
    )
}

fn effect(c: &mut Ctr, t: &Tg, dur: i64, inout: &str, filter: &str) -> String {
    format!("<p:animEffect transition=\"{inout}\" filter=\"{filter}\"><p:cBhvr><p:cTn id=\"{}\" dur=\"{dur}\"/>{}</p:cBhvr></p:animEffect>", c.next(), tgt(t))
}

fn anim(c: &mut Ctr, t: &Tg, dur: i64, attr: &str, from: &str, to: &str) -> String {
    format!(
        "<p:anim calcmode=\"lin\" valueType=\"num\"><p:cBhvr additive=\"base\"><p:cTn id=\"{}\" dur=\"{dur}\" fill=\"hold\"/>{}{}</p:cBhvr><p:tavLst><p:tav tm=\"0\"><p:val><p:strVal val=\"{from}\"/></p:val></p:tav><p:tav tm=\"100000\"><p:val><p:strVal val=\"{to}\"/></p:val></p:tav></p:tavLst></p:anim>",
        c.next(),
        tgt(t),
        attrs(&[attr])
    )
}

fn scale(c: &mut Ctr, t: &Tg, dur: i64, pct: i64, auto_rev: bool) -> String {
    format!("<p:animScale><p:cBhvr><p:cTn id=\"{}\" dur=\"{dur}\" fill=\"hold\"{}/>{}</p:cBhvr><p:by x=\"{pct}\" y=\"{pct}\"/></p:animScale>", c.next(), if auto_rev { " autoRev=\"1\"" } else { "" }, tgt(t))
}

fn rot(c: &mut Ctr, t: &Tg, dur: i64, by: i64, auto_rev: bool) -> String {
    format!("<p:animRot by=\"{by}\"><p:cBhvr><p:cTn id=\"{}\" dur=\"{dur}\" fill=\"hold\"{}/>{}{}</p:cBhvr></p:animRot>", c.next(), if auto_rev { " autoRev=\"1\"" } else { "" }, tgt(t), attrs(&["r"]))
}

fn clr_anim(c: &mut Ctr, t: &Tg, dur: i64, attr: &str, color: &str, auto_rev: bool) -> String {
    let hex = crate::pptx::parse_hex_color(color).map(|(h, _)| h).unwrap_or_else(|| "FF0000".into());
    format!(
        "<p:animClr clrSpc=\"rgb\" dir=\"cw\"><p:cBhvr><p:cTn id=\"{}\" dur=\"{dur}\" fill=\"hold\"{}/>{}{}</p:cBhvr><p:to><a:srgbClr val=\"{hex}\"/></p:to></p:animClr>",
        c.next(),
        if auto_rev { " autoRev=\"1\"" } else { "" },
        tgt(t),
        attrs(&[attr])
    )
}

fn set_attr(c: &mut Ctr, t: &Tg, dur: i64, attr: &str, val: &str) -> String {
    format!("<p:set><p:cBhvr><p:cTn id=\"{}\" dur=\"{dur}\" fill=\"hold\"/>{}{}</p:cBhvr><p:to><p:strVal val=\"{val}\"/></p:to></p:set>", c.next(), tgt(t), attrs(&[attr]))
}

/// presetSubtype of a side (PowerPoint: 1 top, 2 right, 4 bottom, 8 left, 3/6/9/12 corners).
fn subtype(dir: &str) -> i64 {
    match dir {
        "right" => 2,
        "top" | "up" => 1,
        "bottom" | "down" => 4,
        "upRight" => 3,
        "downRight" => 6,
        "upLeft" => 9,
        "downLeft" => 12,
        "horizontal" | "horizontalIn" | "horizontalOut" => 10,
        "vertical" | "verticalIn" | "verticalOut" => 5,
        "in" => 16,
        "out" => 32,
        "1" => 1,
        "2" => 2,
        "3" => 3,
        "4" => 4,
        "8" => 8,
        _ => 8,
    }
}

fn dir_of(sub: i64) -> &'static str {
    match sub {
        1 => "up",
        2 => "right",
        4 => "down",
        3 => "upRight",
        6 => "downRight",
        9 => "upLeft",
        12 => "downLeft",
        10 => "horizontal",
        5 => "vertical",
        16 => "in",
        32 => "out",
        _ => "left",
    }
}

fn fly_from(dir: &str) -> (&'static str, &'static str) {
    match dir {
        "right" => ("1+#ppt_w/2", "#ppt_y"),
        "up" | "top" => ("#ppt_x", "0-#ppt_h/2"),
        "down" | "bottom" => ("#ppt_x", "1+#ppt_h/2"),
        "upLeft" => ("0-#ppt_w/2", "0-#ppt_h/2"),
        "upRight" => ("1+#ppt_w/2", "0-#ppt_h/2"),
        "downLeft" => ("0-#ppt_w/2", "1+#ppt_h/2"),
        "downRight" => ("1+#ppt_w/2", "1+#ppt_h/2"),
        _ => ("0-#ppt_w/2", "#ppt_y"),
    }
}

fn wipe_filter(dir: &str, exit: bool) -> &'static str {
    match (dir, exit) {
        ("right", false) | ("left", true) => "wipe(left)",
        ("up" | "top", false) | ("down" | "bottom", true) => "wipe(down)",
        ("down" | "bottom", false) | ("up" | "top", true) => "wipe(up)",
        _ => "wipe(right)",
    }
}

/// Entrance / exit effects: (catalog id, PowerPoint presetID, transition filter or "").
const BUILD_PRESETS: &[(&str, i64, &str)] = &[
    ("appear", 1, ""),
    ("disappear", 1, ""),
    ("fly", 2, ""),
    ("blinds", 3, "blinds(horizontal)"),
    ("box", 4, "box(in)"),
    ("checkerboard", 5, "checkerboard(across)"),
    ("circle", 6, "circle(in)"),
    ("diamond", 8, "diamond(in)"),
    ("dissolve", 9, "dissolve"),
    ("fade", 10, "fade"),
    ("peek", 12, ""),
    ("plus", 13, "plus(in)"),
    ("randomBars", 14, "randombar(horizontal)"),
    ("spiral", 15, ""),
    ("split", 16, "barn(inVertical)"),
    ("stretch", 17, ""),
    ("strips", 18, "strips(downRight)"),
    ("basicSwivel", 19, ""),
    ("wedge", 20, "wedge"),
    ("wheel", 21, "wheel(1)"),
    ("wipe", 22, ""),
    ("basicZoom", 23, ""),
    ("grow", 23, ""),
    ("shrink", 23, ""),
    ("boomerang", 25, ""),
    ("bounce", 26, ""),
    ("typewriter", 27, ""),
    ("credits", 28, ""),
    ("float", 30, "fade"),
    ("growTurn", 31, ""),
    ("pinwheel", 35, ""),
    ("rise", 37, "fade"),
    ("swish", 38, ""),
    ("thread", 39, ""),
    ("whip", 41, ""),
    ("centerRevolve", 43, ""),
    ("swivel", 45, ""),
    ("drop", 47, "fade"),
    ("spinner", 49, ""),
    ("spin", 49, ""),
    ("compress", 50, ""),
    ("curveUp", 52, ""),
    ("zoom", 53, "fade"),
    ("pop", 53, "fade"),
    ("expand", 55, ""),
    ("flip", 56, ""),
    // package draw: Ink Replay / Rewind go to PowerPoint as a wipe (the stash keeps the effect)
    ("replay", 22, "wipe(right)"),
    ("rewind", 22, "wipe(left)"),
];

/// Emphasis effects: (catalog id, presetID).
const EMPH_PRESETS: &[(&str, i64)] = &[
    ("fillColor", 1),
    ("fontColor", 3),
    ("grow", 6),
    ("lineColor", 7),
    ("spin", 8),
    ("transparency", 9),
    ("bold", 10),
    ("flash", 11),
    ("blink", 14),
    ("boldReveal", 15),
    ("brushColor", 16),
    ("underline", 18),
    ("objectColor", 19),
    ("complementaryColor", 21),
    ("contrastingColor", 24),
    ("darken", 25),
    ("desaturate", 26),
    ("pulse", 27),
    ("growWithColor", 28),
    ("lighten", 30),
    ("teeter", 32),
    ("shimmer", 33),
    ("wave", 34),
    ("colorPulse", 35),
    ("jiggle", 36),
    ("color", 37),
];

fn motion_path(path: &str, sw: f64, sh: f64) -> String {
    let segs = parse_svg_path(path);
    let mut s = String::new();
    let f = |v: f64| format!("{}", (v * 100000.0).round() / 100000.0);
    for g in &segs {
        match *g {
            Seg::M(x, y) => s.push_str(&format!("M {} {} ", f(x / sw), f(y / sh))),
            Seg::L(x, y) => s.push_str(&format!("L {} {} ", f(x / sw), f(y / sh))),
            Seg::C(a, b, c, d, e, g2) => s.push_str(&format!("C {} {} {} {} {} {} ", f(a / sw), f(b / sh), f(c / sw), f(d / sh), f(e / sw), f(g2 / sh))),
            Seg::Q(a, b, c, d) => s.push_str(&format!("C {} {} {} {} {} {} ", f(a / sw), f(b / sh), f(a / sw), f(b / sh), f(c / sw), f(d / sh))),
            Seg::Z => s.push_str("Z "),
        }
    }
    if s.is_empty() {
        s = format!("M 0 0 L {} 0 ", f(200.0 / sw));
    }
    s.push('E');
    s
}

/// (presetID, presetClass, subtype, behaviours XML) for one target unit.
fn behaviours(c: &mut Ctr, a: &Value, t: &Tg, dur: i64, sw: f64, sh: f64) -> (i64, &'static str, i64, String) {
    let kind = sd(a, "kind", "entrance");
    let eff = sd(a, "effect", "fade");
    let dir = sd(a, "direction", "left");
    match kind {
        "media" => {
            let (id, cmd) = match eff {
                "pause" => (2, "togglePause"),
                "stop" => (3, "stop"),
                _ => (1, "playFrom(0.0)"),
            };
            let b = format!("<p:cmd type=\"call\" cmd=\"{cmd}\"><p:cBhvr><p:cTn id=\"{}\" dur=\"1\" fill=\"hold\"/>{}</p:cBhvr></p:cmd>", c.next(), tgt(t));
            (id, "mediacall", 0, b)
        }
        "emphasis" => {
            let id = EMPH_PRESETS.iter().find(|x| x.0 == eff).map(|x| x.1).unwrap_or(27);
            let col = sd(a, "color", "#FF0000");
            let b = match eff {
                "spin" | "twirl" => {
                    let deg = fd(a, "amount", 360.0) * if dir == "ccw" { -1.0 } else { 1.0 };
                    rot(c, t, dur, (deg * 60000.0).round() as i64, false)
                }
                "grow" | "pop" => scale(c, t, dur, (fd(a, "amount", 150.0) * 1000.0).round() as i64, false),
                "teeter" | "jiggle" | "wave" | "bounce" | "flip" => rot(c, t, (dur / 4).max(1), 300000, true),
                "transparency" => {
                    let amt = fd(a, "amount", 50.0);
                    let amt = if amt > 1.0 { amt / 100.0 } else { amt };
                    set_attr(c, t, dur, "style.opacity", &format!("{}", (1.0 - amt.clamp(0.0, 1.0) * 1.0 * 1.0)))
                }
                "fillColor" | "objectColor" | "colorPulse" | "growWithColor" | "brushColor" | "complementaryColor" | "contrastingColor" | "darken" | "lighten" | "desaturate" => {
                    clr_anim(c, t, dur, "fillcolor", col, eff == "colorPulse")
                }
                "fontColor" => clr_anim(c, t, dur, "style.color", col, false),
                "lineColor" => clr_anim(c, t, dur, "stroke.color", col, false),
                "bold" | "boldReveal" => set_attr(c, t, dur, "style.fontWeight", "bold"),
                "underline" => set_attr(c, t, dur, "style.textDecorationUnderline", "true"),
                "blink" | "flash" => set_attr(c, t, dur, "style.visibility", "hidden"),
                _ => scale(c, t, (dur / 2).max(1), 110000, true),
            };
            (id, "emph", 0, b)
        }
        "path" => {
            let p = s(a, "path").unwrap_or("M0 0 L200 0");
            let mode = if b(a, "pathLocked") { "fixed" } else { "relative" };
            let rot_auto = if b(a, "alignToPath") { " rAng=\"0\" ptsTypes=\"\"" } else { "" };
            let bx = format!(
                "<p:animMotion origin=\"layout\" path=\"{}\" pathEditMode=\"{mode}\"{rot_auto}><p:cBhvr><p:cTn id=\"{}\" dur=\"{dur}\" fill=\"hold\"/>{}{}</p:cBhvr></p:animMotion>",
                esc(&motion_path(p, sw, sh)),
                c.next(),
                tgt(t),
                attrs(&["ppt_x", "ppt_y"])
            );
            (if eff == "custom" { 0 } else { 64 }, "path", 0, bx)
        }
        _ => {
            let exit = kind == "exit";
            let (id, filter) = BUILD_PRESETS.iter().find(|x| x.0 == eff).map(|x| (x.1, x.2)).unwrap_or((10, "fade"));
            let inout = if exit { "out" } else { "in" };
            let vis = |c: &mut Ctr| if exit { set_vis(c, t, (dur - 1).max(0), false) } else { set_vis(c, t, 0, true) };
            let class = if exit { "exit" } else { "entr" };
            if eff == "appear" || eff == "disappear" {
                return (1, class, 0, if exit { set_vis(c, t, 0, false) } else { set_vis(c, t, 0, true) });
            }
            let sub = subtype(dir);
            let body = match eff {
                "fly" | "peek" | "credits" | "boomerang" | "whip" | "swish" | "curveUp" | "spiral" => {
                    let (x, y) = fly_from(dir);
                    if exit {
                        format!("{}{}", anim(c, t, dur, "ppt_x", "#ppt_x", x), anim(c, t, dur, "ppt_y", "#ppt_y", y))
                    } else {
                        format!("{}{}", anim(c, t, dur, "ppt_x", x, "#ppt_x"), anim(c, t, dur, "ppt_y", y, "#ppt_y"))
                    }
                }
                "wipe" => effect(c, t, dur, inout, wipe_filter(dir, exit)),
                "split" => {
                    let f = match dir {
                        "horizontalIn" => "barn(inHorizontal)",
                        "horizontalOut" => "barn(outHorizontal)",
                        "verticalIn" => "barn(inVertical)",
                        _ => "barn(outVertical)",
                    };
                    effect(c, t, dur, inout, f)
                }
                "blinds" | "checkerboard" | "randomBars" => {
                    let base = filter.split('(').next().unwrap_or("blinds");
                    let o = if dir == "vertical" { if base == "checkerboard" { "down" } else { "vertical" } } else if base == "checkerboard" { "across" } else { "horizontal" };
                    effect(c, t, dur, inout, &format!("{base}({o})"))
                }
                "box" | "circle" | "diamond" | "plus" => {
                    let base = filter.split('(').next().unwrap_or("box");
                    effect(c, t, dur, inout, &format!("{base}({})", if dir == "out" { "out" } else { "in" }))
                }
                "wheel" => effect(c, t, dur, inout, &format!("wheel({})", if dir.parse::<u32>().is_ok() { dir } else { "1" })),
                "strips" => effect(c, t, dur, inout, &format!("strips({})", match dir {
                    "upLeft" => "upLeft",
                    "upRight" => "upRight",
                    "downLeft" => "downLeft",
                    _ => "downRight",
                })),
                "wedge" | "dissolve" => effect(c, t, dur, inout, filter),
                "zoom" | "pop" | "grow" | "basicZoom" | "shrink" | "expand" | "compress" | "growTurn" | "stretch" | "fadeScale" | "scale" => {
                    let (a0, a1) = if exit { ("#ppt_w", "0") } else { ("0", "#ppt_w") };
                    let (h0, h1) = if exit { ("#ppt_h", "0") } else { ("0", "#ppt_h") };
                    let mut x = format!("{}{}", anim(c, t, dur, "ppt_w", a0, a1), anim(c, t, dur, "ppt_h", h0, h1));
                    if eff == "growTurn" {
                        x.push_str(&rot(c, t, dur, if exit { -5400000 } else { 5400000 }, false));
                    }
                    x.push_str(&effect(c, t, dur, inout, "fade"));
                    x
                }
                "float" | "rise" | "drop" | "bounce" | "thread" | "drift" | "skid" | "moveIn" => {
                    let off = if matches!(eff, "drop" | "bounce") || dir == "down" { "#ppt_y-0.1" } else { "#ppt_y+0.1" };
                    let y = if exit { anim(c, t, dur, "ppt_y", "#ppt_y", off) } else { anim(c, t, dur, "ppt_y", off, "#ppt_y") };
                    format!("{y}{}", effect(c, t, dur, inout, "fade"))
                }
                "spin" | "spinner" | "pinwheel" | "centerRevolve" | "twirl" => format!("{}{}", rot(c, t, dur, 21600000, false), effect(c, t, dur, inout, "fade")),
                "swivel" | "basicSwivel" | "flip" | "cube" => {
                    let w = if exit { anim(c, t, dur, "ppt_w", "#ppt_w", "0") } else { anim(c, t, dur, "ppt_w", "0", "#ppt_w") };
                    format!("{w}{}", effect(c, t, dur, inout, "fade"))
                }
                _ => effect(c, t, dur, inout, if filter.is_empty() { "fade" } else { filter }),
            };
            let vis_xml = vis(c);
            let b = if exit { format!("{body}{vis_xml}") } else { format!("{vis_xml}{body}") };
            (id, class, sub, b)
        }
    }
}

/// Units of one animation: whole shape, or one per paragraph group (text level builds).
fn units(a: &Value, info: &TInfo) -> Vec<Tg> {
    let lvl = match a.get("textLevel").and_then(|v| v.as_f64()) {
        Some(v) => v as i64,
        None => i64::from(b(a, "byParagraph")),
    };
    if lvl == 0 || info.paras.is_empty() || info.ty == "chart" || sd(a, "kind", "") == "media" || sd(a, "kind", "") == "path" {
        return vec![Tg::Shape(info.spid)];
    }
    let lim = if lvl < 0 { 0 } else { lvl as usize - 1 };
    let mut out = Vec::new();
    for (i, l) in info.paras.iter().enumerate() {
        if *l <= lim || out.is_empty() {
            out.push(Tg::Para(info.spid, i));
        }
    }
    if lvl < 0 {
        return vec![Tg::Shape(info.spid)];
    }
    out
}

/// One effect `par` (per unit) — returns (xml, end time in ms).
#[allow(clippy::too_many_arguments)]
fn effect_par(c: &mut Ctr, a: &Value, t: &Tg, node: &str, delay: i64, sw: f64, sh: f64, grp: u32) -> (String, i64) {
    let dur = (fd(a, "duration", 0.5) * 1000.0).round().max(1.0) as i64;
    let eid = c.next();
    let (preset, class, sub, mut beh) = behaviours(c, a, t, dur, sw, sh);
    let mut at = String::new();
    match a.get("repeat") {
        Some(Value::String(r)) if r == "click" || r == "slide" => at.push_str(" repeatCount=\"indefinite\""),
        Some(v) => {
            let r = v.as_f64().unwrap_or(1.0);
            if r > 1.0 {
                at.push_str(&format!(" repeatCount=\"{}\"", (r * 1000.0).round() as i64));
            }
        }
        None => {}
    }
    let fill = if b(a, "rewind") { "remove" } else { "hold" };
    let total = dur.max(1) as f64;
    let acc = (fd(a, "smoothStart", 0.0) * 1000.0 / total).clamp(0.0, 1.0);
    let dec = (fd(a, "smoothEnd", 0.0) * 1000.0 / total).clamp(0.0, 1.0 - acc);
    if acc > 0.0 {
        at.push_str(&format!(" accel=\"{}\"", (acc * 100000.0).round() as i64));
    }
    if dec > 0.0 {
        at.push_str(&format!(" decel=\"{}\"", (dec * 100000.0).round() as i64));
    }
    // after the animation: dim to a colour / hide
    if let Some(af) = obj(a, "after") {
        match sd(af, "kind", "") {
            "dim" => {
                let hex = crate::pptx::parse_hex_color(sd(af, "color", "#808080")).map(|(h, _)| h).unwrap_or_else(|| "808080".into());
                beh.push_str(&format!(
                    "<p:animClr clrSpc=\"rgb\" dir=\"cw\"><p:cBhvr override=\"childStyle\"><p:cTn id=\"{}\" dur=\"1\" fill=\"hold\"><p:stCondLst><p:cond delay=\"{dur}\"/></p:stCondLst></p:cTn>{}{}</p:cBhvr><p:to><a:srgbClr val=\"{hex}\"/></p:to></p:animClr>",
                    c.next(),
                    tgt(t),
                    attrs(&["style.color"])
                ));
            }
            "hide" | "hideOnClick" if sd(a, "kind", "") != "exit" => beh.push_str(&set_vis(c, t, dur, false)),
            _ => {}
        }
    }
    let iterate = match sd(a, "textBy", "all") {
        "word" | "letter" => format!("<p:iterate type=\"{}\"><p:tmPct val=\"{}\"/></p:iterate>", if sd(a, "textBy", "") == "word" { "wd" } else { "lt" }, (fd(a, "textDelay", 10.0) * 1000.0).round() as i64),
        _ => String::new(),
    };
    let end_cond = match a.get("repeat") {
        Some(Value::String(r)) if r == "click" => "<p:endCondLst><p:cond evt=\"onNext\" delay=\"0\"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>".to_string(),
        Some(Value::String(r)) if r == "slide" => "<p:endCondLst><p:cond evt=\"onStopAudio\" delay=\"0\"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>".to_string(),
        _ => String::new(),
    };
    let x = format!(
        "<p:par><p:cTn id=\"{eid}\" presetID=\"{preset}\" presetClass=\"{class}\" presetSubtype=\"{sub}\"{at} fill=\"{fill}\" grpId=\"{grp}\" nodeType=\"{node}\"><p:stCondLst><p:cond delay=\"{delay}\"/></p:stCondLst>{end_cond}{iterate}<p:childTnLst>{beh}</p:childTnLst></p:cTn></p:par>"
    );
    (x, delay + dur)
}

/// `<p:timing>` ("" when nothing applies). `info(target)` describes an element; `media` are the
/// slide's media elements (they get `p:video` / `p:audio` nodes).
pub fn timing_full(anims: &[Value], info: &dyn Fn(&str) -> Option<TInfo>, media: &[MediaNode], sw: f64, sh: f64) -> String {
    let mut c = Ctr(2);
    let mut bld = String::new();
    let mut bld_done: Vec<u32> = Vec::new();
    // main sequence groups: (by click?, steps of (anim, info))
    let mut groups: Vec<(bool, Vec<Vec<(&Value, TInfo)>>)> = Vec::new();
    // trigger sequences: (trigger shape spid, media bookmark name or "", animations)
    let mut triggers: Vec<(u32, String, Vec<(&Value, TInfo)>)> = Vec::new();
    for a in anims {
        let Some(inf) = s(a, "target").and_then(info) else { continue };
        if !bld_done.contains(&inf.spid) && sd(a, "kind", "") != "media" {
            bld_done.push(inf.spid);
            let lvl = a.get("textLevel").and_then(|v| v.as_f64()).map(|v| v as i64).unwrap_or(i64::from(b(a, "byParagraph")));
            if inf.ty == "chart" {
                let by = match sd(a, "chartBy", "one") {
                    "series" => "series",
                    "category" => "category",
                    "seriesElement" => "seriesEl",
                    "categoryElement" => "categoryEl",
                    _ => "allAtOnce",
                };
                bld.push_str(&format!("<p:bldGraphic spid=\"{}\" grpId=\"0\"><p:bldSub><a:bldChart bld=\"{by}\"{}/></p:bldSub></p:bldGraphic>", inf.spid, if a.get("chartBackground").and_then(|v| v.as_bool()) == Some(false) { " animBg=\"0\"" } else { "" }));
            } else if inf.is_sp {
                let build = if lvl > 0 && !inf.paras.is_empty() { format!(" build=\"p\"{}", if lvl > 1 { format!(" bldLvl=\"{lvl}\"") } else { String::new() }) } else { String::new() };
                let rev = if b(a, "reverseOrder") { " rev=\"1\"" } else { "" };
                bld.push_str(&format!("<p:bldP spid=\"{}\" grpId=\"0\"{build}{rev} animBg=\"1\"/>", inf.spid));
            }
        }
        if let Some(tr) = obj(a, "trigger").filter(|t| matches!(sd(t, "kind", ""), "click" | "bookmark")) {
            if let Some(ti) = s(tr, "element").and_then(info) {
                let bm = if sd(tr, "kind", "") == "bookmark" {
                    let bid = sd(tr, "bookmark", "");
                    ti.bookmarks.iter().find(|b| b.0 == bid).map(|b| b.1.clone()).unwrap_or_else(|| bid.to_string())
                } else {
                    String::new()
                };
                match triggers.iter_mut().find(|x| x.0 == ti.spid && x.1 == bm) {
                    Some(x) => x.2.push((a, inf)),
                    None => triggers.push((ti.spid, bm, vec![(a, inf)])),
                }
                continue;
            }
        }
        let start = sd(a, "start", "click");
        if start == "click" || groups.is_empty() {
            groups.push((start == "click", vec![vec![(a, inf)]]));
        } else if start == "after" {
            groups.last_mut().unwrap().1.push(vec![(a, inf)]);
        } else {
            groups.last_mut().unwrap().1.last_mut().unwrap().push((a, inf));
        }
    }
    if groups.is_empty() && triggers.is_empty() && media.is_empty() {
        return String::new();
    }
    // a step list → pars (steps after each other, effects of a step together)
    let steps_xml = |c: &mut Ctr, steps: &Vec<Vec<(&Value, TInfo)>>, by_click: bool| -> String {
        let mut gbody = String::new();
        let mut t0: i64 = 0;
        for (si, step) in steps.iter().enumerate() {
            let sid = c.next();
            let mut sbody = String::new();
            let mut end: i64 = 0;
            for (ei, (a, inf)) in step.iter().enumerate() {
                let delay = (fd(a, "delay", 0.0) * 1000.0).round().max(0.0) as i64;
                let node0 = if ei > 0 {
                    "withEffect"
                } else if si > 0 {
                    "afterEffect"
                } else if by_click {
                    "clickEffect"
                } else {
                    match sd(a, "start", "click") {
                        "after" => "afterEffect",
                        _ => "withEffect",
                    }
                };
                let us = units(a, inf);
                let dur = (fd(a, "duration", 0.5) * 1000.0).round().max(1.0) as i64;
                for (ui, u) in us.iter().enumerate() {
                    let d = delay + if ui > 0 { (ui as i64) * if a.get("textAutoAfter").and_then(|v| v.as_f64()).is_some() { dur } else { 0 } } else { 0 };
                    let node = if ui > 0 { "withEffect" } else { node0 };
                    let (x, e) = effect_par(c, a, u, node, d, sw, sh, 0);
                    sbody.push_str(&x);
                    end = end.max(e);
                }
            }
            gbody.push_str(&format!("<p:par><p:cTn id=\"{sid}\" fill=\"hold\"><p:stCondLst><p:cond delay=\"{t0}\"/></p:stCondLst><p:childTnLst>{sbody}</p:childTnLst></p:cTn></p:par>"));
            t0 += end;
        }
        gbody
    };
    let mut body = String::new();
    for (gi, (by_click, steps)) in groups.iter().enumerate() {
        let gid = c.next();
        let cond = if *by_click || gi > 0 {
            "<p:cond delay=\"indefinite\"/>".to_string()
        } else {
            "<p:cond delay=\"indefinite\"/><p:cond evt=\"onBegin\" delay=\"0\"><p:tn val=\"2\"/></p:cond>".to_string()
        };
        let g = steps_xml(&mut c, steps, *by_click);
        body.push_str(&format!("<p:par><p:cTn id=\"{gid}\" fill=\"hold\"><p:stCondLst>{cond}</p:stCondLst><p:childTnLst>{g}</p:childTnLst></p:cTn></p:par>"));
    }
    let mut root_kids = String::new();
    let main_id = c.next();
    root_kids.push_str(&format!("<p:seq concurrent=\"1\" nextAc=\"seek\"><p:cTn id=\"{main_id}\" dur=\"indefinite\" nodeType=\"mainSeq\"><p:childTnLst>{body}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt=\"onPrev\" delay=\"0\"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt=\"onNext\" delay=\"0\"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>"));
    let mut bm_kids = String::new();
    for (spid, bm, list) in &triggers {
        // each click on the trigger shape runs the next animation (step) of its sequence
        let mut tbody = String::new();
        for (a, inf) in list {
            let gid = c.next();
            let steps = vec![vec![(*a, inf.clone())]];
            let g = steps_xml(&mut c, &steps, true);
            tbody.push_str(&format!("<p:par><p:cTn id=\"{gid}\" fill=\"hold\"><p:stCondLst><p:cond delay=\"0\"/></p:stCondLst><p:childTnLst>{g}</p:childTnLst></p:cTn></p:par>"));
        }
        let sid = c.next();
        // a media bookmark (as PowerPoint writes it): p14:bmkTgt in the target; these sequences
        // go in the p14 branch of an mc:AlternateContent around the whole timing
        let cond = if bm.is_empty() {
            format!("<p:cond evt=\"onClick\" delay=\"0\"><p:tgtEl><p:spTgt spid=\"{spid}\"/></p:tgtEl></p:cond>")
        } else {
            format!("<p:cond evt=\"onMediaBookmark\" delay=\"0\"><p:tgtEl><p14:bmkTgt spid=\"{spid}\" bmkName=\"{}\"/></p:tgtEl></p:cond>", esc(bm))
        };
        (if bm.is_empty() { &mut root_kids } else { &mut bm_kids }).push_str(&format!(
            "<p:seq concurrent=\"1\" nextAc=\"seek\"><p:cTn id=\"{sid}\" restart=\"whenNotActive\" fill=\"hold\" evtFilter=\"cancelBubble\" nodeType=\"interactiveSeq\"><p:stCondLst>{cond}</p:stCondLst><p:endSync evt=\"end\" delay=\"0\"><p:rtn val=\"all\"/></p:endSync><p:childTnLst>{tbody}</p:childTnLst></p:cTn><p:nextCondLst>{cond}</p:nextCondLst></p:seq>"
        ));
    }
    let mut media_kids = String::new();
    for m in media {
        let id = c.next();
        let vol = if (m.volume - 1.0).abs() > 1e-6 { format!(" vol=\"{}\"", (m.volume.clamp(0.0, 1.0) * 100000.0).round() as i64) } else { String::new() };
        let mute = if m.muted { " mute=\"1\"" } else { "" };
        let hide = if m.hide { " showWhenStopped=\"0\"" } else { "" };
        let rep = if m.loop_ { " repeatCount=\"indefinite\"" } else { "" };
        let tag = if m.audio { "audio" } else { "video" };
        media_kids.push_str(&format!("<p:{tag}><p:cMediaNode{vol}{mute}{hide}><p:cTn id=\"{id}\"{rep} fill=\"hold\" display=\"0\"><p:stCondLst><p:cond delay=\"indefinite\"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid=\"{}\"/></p:tgtEl></p:cMediaNode></p:{tag}>", m.spid));
    }
    let bld_lst = if bld.is_empty() { String::new() } else { format!("<p:bldLst>{bld}</p:bldLst>") };
    let timing = |kids: &str| format!("<p:timing><p:tnLst><p:par><p:cTn id=\"1\" dur=\"indefinite\" restart=\"never\" nodeType=\"tmRoot\"><p:childTnLst>{kids}</p:childTnLst></p:cTn></p:par></p:tnLst>{bld_lst}</p:timing>");
    if bm_kids.is_empty() {
        timing(&format!("{root_kids}{media_kids}"))
    } else {
        format!(
            "<mc:AlternateContent xmlns:mc=\"http://schemas.openxmlformats.org/markup-compatibility/2006\"><mc:Choice xmlns:p14=\"http://schemas.microsoft.com/office/powerpoint/2010/main\" Requires=\"p14\">{}</mc:Choice><mc:Fallback>{}</mc:Fallback></mc:AlternateContent>",
            timing(&format!("{root_kids}{bm_kids}{media_kids}")),
            timing(&format!("{root_kids}{media_kids}"))
        )
    }
}

// ===================================================================================== import

fn path_to_px(p: &str, sw: f64, sh: f64) -> String {
    let mut out = Vec::new();
    let mut xs = true;
    for tok in p.split_whitespace() {
        if let Ok(v) = tok.parse::<f64>() {
            let px = if xs { v * sw } else { v * sh };
            xs = !xs;
            out.push(format!("{}", (px * 100.0).round() / 100.0));
        } else if tok == "E" || tok == "e" {
            continue;
        } else {
            xs = true;
            out.push(tok.to_ascii_uppercase());
        }
    }
    out.join(" ")
}

fn color_of(n: &Node) -> Option<String> {
    n.find("a:srgbClr").and_then(|c| c.attr("val")).map(|v| format!("#{}", v.to_ascii_lowercase()))
}

/// Reads the main sequence, interactive (trigger) sequences and media calls.
/// `target(spid)` maps a shape id to the element id.
pub fn animations_from(timing: &Node, target: &dyn Fn(&str) -> Option<String>, new_id: &mut dyn FnMut() -> String, sw: f64, sh: f64) -> Vec<Value> {
    // trigger shape of every interactive sequence
    let mut seqs = Vec::new();
    timing.find_all("p:seq", &mut seqs);
    let mut out = Vec::new();
    let mut builds: std::collections::HashMap<String, (i64, bool)> = std::collections::HashMap::new();
    if let Some(bl) = timing.child("p:bldLst") {
        for bp in bl.children_named("p:bldP") {
            let lvl = if bp.attr("build") == Some("p") { bp.attr_f("bldLvl").unwrap_or(1.0) as i64 } else { 0 };
            builds.insert(bp.attr("spid").unwrap_or("").to_string(), (lvl, bp.attr_bool("rev").unwrap_or(false)));
        }
    }
    let mut chart_by: std::collections::HashMap<String, (String, bool)> = std::collections::HashMap::new();
    if let Some(bl) = timing.child("p:bldLst") {
        for bg in bl.children_named("p:bldGraphic") {
            if let Some(ch) = bg.find("a:bldChart") {
                let by = match ch.attr("bld").unwrap_or("allAtOnce") {
                    "series" => "series",
                    "category" => "category",
                    "seriesEl" => "seriesElement",
                    "categoryEl" => "categoryElement",
                    _ => "one",
                };
                chart_by.insert(bg.attr("spid").unwrap_or("").to_string(), (by.into(), ch.attr("animBg") != Some("0")));
            }
        }
    }
    for seq in seqs {
        let Some(sct) = seq.child("p:cTn") else { continue };
        let (trigger, bookmark) = if sct.attr("nodeType") == Some("interactiveSeq") {
            let st = sct.child("p:stCondLst");
            let bmk = st.and_then(|s_| s_.find("p14:bmkTgt"));
            let _ = &bmk;
            let spid = bmk.and_then(|b| b.attr("spid")).or_else(|| st.and_then(|s_| s_.find("p:spTgt")).and_then(|t| t.attr("spid")));
            let is_bm = bmk.is_some() || st.and_then(|s_| s_.find("p:cond")).and_then(|c| c.attr("evt")) == Some("onMediaBookmark");
            (spid.and_then(target), if is_bm { Some(bmk.and_then(|b| b.attr("bmkName")).unwrap_or("").to_string()) } else { None })
        } else {
            (None, None)
        };
        let mut ctns = Vec::new();
        sct.find_all("p:cTn", &mut ctns);
        let mut seen_units: Vec<(String, i64)> = Vec::new();
        for ctn in ctns {
            let Some(class) = ctn.attr("presetClass") else { continue };
            let Some(spid) = ctn.find("p:spTgt").and_then(|t| t.attr("spid")) else { continue };
            let Some(tid) = target(spid) else { continue };
            // text units of one build: only the first paragraph becomes the animation
            let grp = ctn.attr_f("grpId").unwrap_or(0.0) as i64;
            let is_unit = ctn.find("p:txEl").is_some();
            if is_unit && ctn.attr("nodeType") == Some("withEffect") && ctn.find("p:pRg").and_then(|p| p.attr_f("st")).unwrap_or(0.0) > 0.0 && seen_units.iter().any(|x| x.0 == tid && x.1 == grp) {
                continue;
            }
            if is_unit {
                seen_units.push((tid.clone(), grp));
            }
            let preset = ctn.attr_f("presetID").unwrap_or(0.0) as i64;
            let sub = ctn.attr_f("presetSubtype").unwrap_or(0.0) as i64;
            let start = match ctn.attr("nodeType") {
                Some("clickEffect") => "click",
                Some("afterEffect") => "after",
                _ => "with",
            };
            let delay = ctn.child("p:stCondLst").and_then(|l| l.child("p:cond")).and_then(|c| c.attr_f("delay")).unwrap_or(0.0).max(0.0);
            let mut inner = Vec::new();
            ctn.find_all("p:cTn", &mut inner);
            let dur = inner.iter().filter(|n| n.attr("dur") != Some("indefinite")).filter_map(|n| n.attr_f("dur")).fold(0.0f64, f64::max);
            let build = |list: &[(&'static str, i64, &'static str)]| -> &'static str { list.iter().find(|x| x.1 == preset).map(|x| x.0).unwrap_or("fade") };
            let (kind, effect): (&str, String) = match class {
                "exit" => ("exit", if preset == 1 { "disappear".into() } else { build(BUILD_PRESETS).replace("appear", "fade").replace("grow", "shrink") }),
                "entr" => ("entrance", build(BUILD_PRESETS).to_string()),
                "emph" => ("emphasis", EMPH_PRESETS.iter().find(|x| x.1 == preset).map(|x| x.0).unwrap_or("pulse").to_string()),
                "path" => ("path", "custom".into()),
                "mediacall" => ("media", match preset {
                    2 => "pause",
                    3 => "stop",
                    _ => "play",
                }
                .into()),
                _ => continue,
            };
            let duration = if matches!(effect.as_str(), "appear" | "disappear") || kind == "media" { if kind == "media" { 0.0 } else { 0.5 } } else { (dur.max(1.0) / 1000.0 * 1000.0).round() / 1000.0 };
            let duration = if matches!(effect.as_str(), "teeter" | "pulse" | "jiggle" | "wave") { duration * 2.0 } else { duration };
            let repeat = match ctn.attr("repeatCount") {
                Some("indefinite") => {
                    if ctn.path("p:endCondLst/p:cond").and_then(|c| c.attr("evt")) == Some("onNext") {
                        json!("click")
                    } else {
                        json!("slide")
                    }
                }
                Some(r) => json!((r.parse::<f64>().unwrap_or(1000.0) / 1000.0).max(1.0)),
                None => json!(1),
            };
            let mut a = json!({
                "id": new_id(), "target": tid, "kind": kind, "effect": effect, "start": if trigger.is_some() { "click" } else { start },
                "duration": duration, "delay": delay / 1000.0, "repeat": repeat, "byParagraph": false,
                "rewind": ctn.attr("fill") == Some("remove")
            });
            let tot = dur.max(1.0);
            if let Some(v) = ctn.attr_f("accel") {
                a["smoothStart"] = json!(((v / 100000.0) * tot / 1000.0 * 1000.0).round() / 1000.0);
            }
            if let Some(v) = ctn.attr_f("decel") {
                a["smoothEnd"] = json!(((v / 100000.0) * tot / 1000.0 * 1000.0).round() / 1000.0);
            }
            if kind != "media" && kind != "path" && sub != 0 && kind != "emphasis" {
                a["direction"] = json!(dir_of(sub));
            }
            if kind == "path" {
                let m = ctn.find("p:animMotion");
                let p = m.and_then(|m| m.attr("path")).unwrap_or("M 0 0 L 0.1 0 E");
                a["path"] = json!(path_to_px(p, sw, sh));
                a["pathLocked"] = json!(m.and_then(|m| m.attr("pathEditMode")) == Some("fixed"));
            }
            if effect == "transparency" {
                if let Some(v) = ctn.find("p:strVal").and_then(|v| v.attr_f("val")) {
                    a["amount"] = json!(((1.0 - v) * 100.0).round());
                }
            }
            if effect == "spin" && kind == "emphasis" {
                if let Some(by) = ctn.find("p:animRot").and_then(|r| r.attr_f("by")) {
                    a["amount"] = json!((by / 60000.0).abs());
                    if by < 0.0 {
                        a["direction"] = json!("ccw");
                    }
                }
            }
            if effect == "grow" && kind == "emphasis" {
                if let Some(x) = ctn.find("p:by").and_then(|b| b.attr_f("x")) {
                    a["amount"] = json!(x / 1000.0);
                }
            }
            if kind == "emphasis" {
                if let Some(cl) = ctn.find("p:animClr").and_then(color_of) {
                    a["color"] = json!(cl);
                }
            }
            if let Some(it) = ctn.child("p:iterate") {
                a["textBy"] = json!(if it.attr("type") == Some("lt") { "letter" } else { "word" });
                a["textDelay"] = json!(it.child("p:tmPct").and_then(|t| t.attr_f("val")).unwrap_or(10000.0) / 1000.0);
            }
            if let Some((lvl, rev)) = builds.get(spid) {
                if *lvl > 0 {
                    a["textLevel"] = json!(lvl);
                    a["byParagraph"] = json!(true);
                }
                if *rev {
                    a["reverseOrder"] = json!(true);
                }
            }
            if let Some((by, bg)) = chart_by.get(spid) {
                a["chartBy"] = json!(by);
                a["chartBackground"] = json!(bg);
            }
            // after-effects: a dim colour (delayed animClr) or a delayed hide in an entrance
            let mut kids = Vec::new();
            ctn.find_all("p:animClr", &mut kids);
            if kind != "emphasis" {
                if let Some(cl) = kids.iter().find(|k| k.find("p:cond").and_then(|c| c.attr_f("delay")).unwrap_or(0.0) > 0.0).and_then(|k| color_of(k)) {
                    a["after"] = json!({ "kind": "dim", "color": cl });
                }
            }
            if kind == "entrance" {
                let mut sets = Vec::new();
                ctn.find_all("p:set", &mut sets);
                if sets.iter().any(|s_| s_.find("p:strVal").and_then(|v| v.attr("val")) == Some("hidden") && s_.find("p:cond").and_then(|c| c.attr_f("delay")).unwrap_or(0.0) > 0.0) {
                    a["after"] = json!({ "kind": "hide" });
                }
            }
            if let Some(t) = &trigger {
                a["trigger"] = match &bookmark {
                    // the bookmark name; import.rs turns it into the media element's bookmark id
                    Some(name) => json!({ "kind": "bookmark", "element": t, "bookmark": name, "bookmarkName": name }),
                    None => json!({ "kind": "click", "element": t }),
                };
            }
            out.push(a);
        }
    }
    out
}
