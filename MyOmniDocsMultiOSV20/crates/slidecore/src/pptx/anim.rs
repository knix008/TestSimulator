//! Slide animations: the main sequence and the click sequences of p:timing ↔ each element's `anim` list.

use super::NS_P14;
use crate::builds;
use crate::effects::{self, Effect, Place};
use crate::model::*;
use crate::util::{attr, child, descendant, elements, esc, Node};
use std::collections::HashMap;
use std::fmt::Write;

/// One element's effect to write: the shape id and the paragraphs with text it has (for builds by paragraphs).
#[derive(Clone)]
pub struct Target<'a> {
    pub spid: u32,
    pub anim: &'a Anim,
    pub lines: Vec<(u32, u32)>,
    pub has_text: bool,
    /// The slide's size in points (motion paths are fractions of it).
    pub slide: (f64, f64),
    /// A chart's series and categories (builds by part).
    pub chart: Option<(usize, usize)>,
    /// The sound's relationship and name.
    pub sound: Option<(String, String)>,
    /// The shape whose click starts it.
    pub on_click: Option<u32>,
}

/// A clip's place in the timing: its shape, loudness and how it plays.
pub struct Clip<'a> {
    pub spid: u32,
    pub video: bool,
    pub info: &'a MediaInfo,
}

struct Ids(u32);
impl Ids {
    fn next(&mut self) -> u32 {
        self.0 += 1;
        self.0
    }
}

/// What an effect plays on: the shape, some paragraphs of it, or one part of its chart.
#[derive(Clone, Copy, PartialEq)]
enum Part {
    Whole,
    Paras(u32, u32),
    Chart(i32, i32, &'static str),
}

fn target(spid: u32, part: Part) -> String {
    match part {
        Part::Paras(from, to) => format!(r#"<p:tgtEl><p:spTgt spid="{spid}"><p:txEl><p:pRg st="{from}" end="{to}"/></p:txEl></p:spTgt></p:tgtEl>"#),
        Part::Chart(s, c, step) => format!(r#"<p:tgtEl><p:spTgt spid="{spid}"><p:graphicEl><a:chart seriesIdx="{s}" categoryIdx="{c}" bldStep="{step}"/></p:graphicEl></p:spTgt></p:tgtEl>"#),
        Part::Whole => format!(r#"<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl>"#),
    }
}

fn set_prop(ids: &mut Ids, tgt: &str, delay: i64, name: &str, value: &str) -> String {
    format!(
        r#"<p:set><p:cBhvr><p:cTn id="{}" dur="1" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst></p:cTn>{tgt}<p:attrNameLst><p:attrName>{name}</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="{value}"/></p:to></p:set>"#,
        ids.next()
    )
}

/// An animated property with its values over the time (parts of it, formula or number).
fn anim_prop(ids: &mut Ids, tgt: &str, dur: i64, name: &str, values: &[(f64, String)]) -> String {
    let mut s = format!(
        r#"<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>{name}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst>"#,
        ids.next()
    );
    for (t, v) in values {
        let _ = write!(s, r#"<p:tav tm="{}"><p:val><p:strVal val="{}"/></p:val></p:tav>"#, (t * 100_000.0).round() as i64, esc(v));
    }
    s.push_str("</p:tavLst></p:anim>");
    s
}

fn filter_effect(ids: &mut Ids, tgt: &str, dur: i64, transition: &str, filter: &str) -> String {
    format!(r#"<p:animEffect transition="{transition}" filter="{filter}"><p:cBhvr><p:cTn id="{}" dur="{dur}"/>{tgt}</p:cBhvr></p:animEffect>"#, ids.next())
}

fn color_change(ids: &mut Ids, tgt: &str, dur: i64, name: &str, color: &str, back: bool) -> String {
    format!(
        r#"<p:animClr clrSpc="rgb" dir="cw"><p:cBhvr><p:cTn id="{}" dur="{dur}"{} fill="hold"/>{tgt}<p:attrNameLst><p:attrName>{name}</p:attrName></p:attrNameLst></p:cBhvr><p:to><a:srgbClr val="{}"/></p:to></p:animClr>"#,
        ids.next(),
        if back { r#" autoRev="1""# } else { "" },
        crate::util::ooxml_color(color)
    )
}

/// A motion path in points (relative to the element) as OOXML's path in fractions of the slide.
pub fn path_to_ooxml(path: &str, slide: (f64, f64)) -> String {
    let mut out = Vec::new();
    let mut nums: Vec<f64> = Vec::new();
    let mut cmd = ' ';
    let flush = |cmd: char, nums: &mut Vec<f64>, out: &mut Vec<String>| {
        if cmd == ' ' {
            return;
        }
        let mut s = cmd.to_string();
        for (i, v) in nums.iter().enumerate() {
            let k = if i % 2 == 0 { slide.0 } else { slide.1 };
            let v = format!("{:.7}", v / k.max(1.0));
            let _ = write!(s, " {}", v.trim_end_matches('0').trim_end_matches('.'));
        }
        out.push(s);
        nums.clear();
    };
    let mut token = String::new();
    for ch in path.chars().chain(std::iter::once(' ')) {
        if ch.is_ascii_alphabetic() && ch != 'e' && ch != 'E' || ch.is_whitespace() || ch == ',' || (ch == '-' && !token.is_empty() && !token.ends_with(['e', 'E'])) {
            if let Ok(v) = token.parse::<f64>() {
                nums.push(v);
            }
            token.clear();
            if ch.is_ascii_alphabetic() {
                flush(cmd, &mut nums, &mut out);
                cmd = ch.to_ascii_uppercase();
            }
            if ch == '-' {
                token.push(ch);
            }
        } else {
            token.push(ch);
        }
    }
    flush(cmd, &mut nums, &mut out);
    let mut s = out.join(" ");
    s.push_str(" E");
    s
}

/// OOXML's motion path back to points relative to the element.
pub fn path_from_ooxml(path: &str, slide: (f64, f64)) -> String {
    let mut out = String::new();
    let mut i = 0;
    for tok in path.split(|c: char| c.is_whitespace() || c == ',').filter(|t| !t.is_empty()) {
        if let Some(c) = tok.chars().next().filter(|c| c.is_ascii_alphabetic()) {
            if c == 'E' || c == 'e' {
                break;
            }
            if !out.is_empty() {
                out.push(' ');
            }
            out.push(c.to_ascii_uppercase());
            i = 0;
            let rest = &tok[1..];
            if let Ok(v) = rest.parse::<f64>() {
                let _ = write!(out, "{}", crate::util::fmt(v * slide.0));
                i = 1;
            }
            continue;
        }
        if let Ok(v) = tok.parse::<f64>() {
            let k = if i % 2 == 0 { slide.0 } else { slide.1 };
            let _ = write!(out, " {}", crate::util::fmt(v * k));
            i += 1;
        }
    }
    out
}

/// The values of a track: on the way out it runs back.
fn values(track: &[(f64, f64)], exit: bool, show: &dyn Fn(f64) -> String) -> Vec<(f64, String)> {
    if exit {
        track.iter().rev().map(|(t, v)| (1.0 - t, show(*v))).collect()
    } else {
        track.iter().map(|(t, v)| (*t, show(*v))).collect()
    }
}

/// The behaviours of an emphasis effect.
fn emphasis(ids: &mut Ids, a: &Anim, fx: &Effect, tgt: &str, dur: i64) -> String {
    let num = crate::util::fmt;
    let mut s = String::new();
    let color = if a.color.is_empty() { "#ed7d31" } else { &a.color };
    let amount = |normal: f64| if a.amount > 0.0 { a.amount } else { normal };
    if let Some(scale) = fx.scale {
        let k = amount(scale) * 1000.0;
        let (x, y) = match a.option.as_str() {
            "horizontal" => (k, 100_000.0),
            "vertical" => (100_000.0, k),
            _ => (k, k),
        };
        let _ = write!(s, r#"<p:animScale><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}</p:cBhvr><p:by x="{}" y="{}"/></p:animScale>"#, ids.next(), x.round(), y.round());
    }
    if let Some(turn) = fx.turn {
        let by = (if a.amount != 0.0 { a.amount } else { turn }) * 60_000.0;
        let _ = write!(s, r#"<p:animRot by="{}"><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>"#, by.round(), ids.next());
    }
    if let Some(o) = fx.opacity {
        let left = num(1.0 - amount(o) / 100.0);
        let time = if dur <= 1 { "indefinite".to_string() } else { dur.to_string() };
        let _ = write!(
            s,
            r#"<p:set><p:cBhvr rctx="PPT"><p:cTn id="{}" dur="{time}"/>{tgt}<p:attrNameLst><p:attrName>style.opacity</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="{left}"/></p:to></p:set><p:animEffect filter="image" prLst="opacity: {left}"><p:cBhvr rctx="IE"><p:cTn id="{}" dur="{time}"/>{tgt}</p:cBhvr></p:animEffect>"#,
            ids.next(),
            ids.next()
        );
    }
    if let Some(size) = fx.font {
        let _ = write!(s, r#"<p:anim to="{}" calcmode="lin" valueType="num"><p:cBhvr override="childStyle"><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>style.fontSize</p:attrName></p:attrNameLst></p:cBhvr></p:anim>"#, num(amount(size) / 100.0), ids.next());
    }
    if let Some(name) = &fx.color {
        s.push_str(&color_change(ids, tgt, if fx.back { (dur / 2).max(1) } else { dur }, name, color, fx.back));
    }
    if fx.bold || a.effect == "fontStyle" && matches!(a.option.as_str(), "" | "bold") {
        s.push_str(&set_prop(ids, tgt, 0, "style.fontWeight", "bold"));
    }
    if a.effect == "changeFont" {
        s.push_str(&set_prop(ids, tgt, 0, "style.fontFamily", if a.option.is_empty() { "Arial" } else { &a.option }));
    }
    if a.effect == "fontStyle" && a.option == "italic" {
        s.push_str(&set_prop(ids, tgt, 0, "style.fontStyle", "italic"));
    }
    if fx.under || a.effect == "fontStyle" && a.option == "underline" {
        s.push_str(&set_prop(ids, tgt, 0, "style.textDecorationUnderline", "true"));
    }
    if let Some(f) = fx.css.iter().find(|c| c.as_str() != "none") {
        // Lighter, darker, other hues: a change of the colour in hue, saturation and light.
        let part = |key: &str| f.split(key).nth(1).and_then(|v| v.split([')', 'd']).next()).and_then(|v| v.parse::<f64>().ok());
        let (h, sat, l) = (part("hue-rotate(").unwrap_or(0.0), part("saturate(").unwrap_or(1.0), part("brightness(").unwrap_or(1.0));
        for name in ["style.color", "fillcolor"] {
            let _ = write!(
                s,
                r#"<p:animClr clrSpc="hsl" dir="cw"><p:cBhvr override="childStyle"><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>{name}</p:attrName></p:attrNameLst></p:cBhvr><p:by><p:hsl h="{}" s="{}" l="{}"/></p:by></p:animClr>"#,
                ids.next(),
                (h * 60_000.0).round(),
                ((sat - 1.0) * 50_000.0).round(),
                ((l - 1.0) * 50_000.0).round()
            );
        }
    }
    if let Some(track) = &fx.o {
        s.push_str(&anim_prop(ids, tgt, dur, "style.opacity", &values(track, false, &num)));
    }
    for (name, track) in [("ppt_w", &fx.s), ("ppt_h", &fx.s), ("ppt_h", &fx.h)] {
        if let Some(track) = track {
            s.push_str(&anim_prop(ids, tgt, dur, name, &values(track, false, &|v| format!("#{name}*{}", num(v)))));
        }
    }
    if let Some(track) = &fx.r {
        s.push_str(&anim_prop(ids, tgt, dur, "r", &values(track, false, &num)));
    }
    if let Some(Place::Track(track)) = &fx.y {
        s.push_str(&anim_prop(ids, tgt, dur, "ppt_y", &values(track, false, &|v| format!("#ppt_y+{}", num(v)))));
    }
    s
}

/// The behaviours of one effect.
fn behaviours(ids: &mut Ids, a: &Anim, tgt: &str, dur: i64, slide: (f64, f64)) -> String {
    let num = crate::util::fmt;
    if a.kind == "path" {
        return format!(
            r#"<p:animMotion origin="layout" path="{}" pathEditMode="relative" ptsTypes=""><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>"#,
            path_to_ooxml(if a.path.is_empty() { "M0 0 L100 0" } else { &a.path }, slide),
            ids.next()
        );
    }
    if a.kind == "media" {
        let cmd = match a.effect.as_str() {
            "pause" => "togglePause",
            "stop" => "stop",
            _ => "playFrom(0.0)",
        };
        return format!(r#"<p:cmd type="call" cmd="{cmd}"><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}</p:cBhvr></p:cmd>"#, ids.next());
    }
    let fx: &Effect = effects::effect(&a.kind, &a.effect).unwrap_or(if a.kind == "emphasis" { &effects::catalogue().emphasis[0] } else { &effects::catalogue().entrance[1] });
    if a.kind == "emphasis" {
        return emphasis(ids, a, fx, tgt, dur);
    }
    let mut s = String::new();
    let exit = a.kind == "exit";
    let io = if exit { "out" } else { "in" };
    if !exit {
        s.push_str(&set_prop(ids, tgt, 0, "style.visibility", "visible"));
    }
    if let Some(f) = effects::filter(fx, &a.dir, &a.option) {
        s.push_str(&filter_effect(ids, tgt, dur, io, &f));
    }
    if let (Some(name), false) = (&fx.color, exit) {
        // Letters that come in a colour and turn back to their own (colour typewriter).
        s.push_str(&color_change(ids, tgt, (dur / 2).max(1), name, if a.color.is_empty() { "#c00000" } else { &a.color }, true));
    }
    let dir = if a.dir.is_empty() { fx.dirs.first().map_or("d", String::as_str) } else { &a.dir };
    // On the way out the formulas name the element's place without the sign.
    let sign = if exit { "" } else { "#" };
    for (name, place, size, near, far) in [("ppt_x", &fx.x, "ppt_w", 'l', 'r'), ("ppt_y", &fx.y, "ppt_h", 'u', 'd')] {
        let Some(place) = place else { continue };
        let list = match place {
            Place::Off(_) => {
                let here = format!("{sign}{name}");
                let from = if dir.contains(near) {
                    format!("0-{sign}{size}/2")
                } else if dir.contains(far) {
                    format!("1+{sign}{size}/2")
                } else {
                    here.clone()
                };
                if exit {
                    vec![(0.0, here), (1.0, from)]
                } else {
                    vec![(0.0, from), (1.0, here)]
                }
            }
            Place::Track(track) => values(track, exit, &|v| if v == 0.0 { format!("{sign}{name}") } else { format!("{sign}{name}{}{}", if v < 0.0 { "-" } else { "+" }, num(v.abs())) }),
        };
        s.push_str(&anim_prop(ids, tgt, dur, name, &list));
    }
    for (name, track) in [("ppt_w", &fx.w), ("ppt_h", &fx.h)] {
        if let Some(track) = track {
            let track: Vec<(f64, f64)> = if a.option == "out" && a.effect == "zoomBasic" { vec![(0.0, 4.0), (1.0, 1.0)] } else { track.clone() };
            let show = |v: f64| {
                if v == 0.0 {
                    "0".to_string()
                } else if v == 1.0 {
                    format!("{sign}{name}")
                } else {
                    format!("{sign}{name}*{}", num(v))
                }
            };
            s.push_str(&anim_prop(ids, tgt, dur, name, &values(&track, exit, &show)));
        }
    }
    if let Some(track) = &fx.r {
        s.push_str(&anim_prop(ids, tgt, dur, "style.rotation", &values(track, exit, &num)));
    }
    if exit {
        s.push_str(&set_prop(ids, tgt, (dur - 1).max(0), "style.visibility", "hidden"));
    }
    s
}

struct Step<'a> {
    t: &'a Target<'a>,
    part: Part,
    trigger: &'a str,
}

/// The steps of a chart that comes by parts.
fn chart_parts(build: &str, series: usize, categories: usize) -> Vec<Part> {
    let (s, c) = (series as i32, categories as i32);
    let mut out = vec![Part::Chart(-3, -3, "gridLegend")];
    match build {
        "series" => out.extend((0..s).map(|i| Part::Chart(i, -4, "series"))),
        "category" => out.extend((0..c).map(|i| Part::Chart(-4, i, "category"))),
        "seriesPoint" => out.extend((0..s).flat_map(|i| (0..c).map(move |k| Part::Chart(i, k, "ptInSeries")))),
        _ => out.extend((0..c).flat_map(|k| (0..s).map(move |i| Part::Chart(i, k, "ptInCategory")))),
    }
    out
}

/// The click groups of a sequence: click group → steps one after the other → effects together.
fn sequence(steps: &[Step], ids: &mut Ids, builds: &mut Vec<(u32, String)>, interactive: bool, parent: u32) -> String {
    let mut groups: Vec<Vec<Vec<&Step>>> = Vec::new();
    for e in steps {
        match e.trigger {
            "with" if !groups.is_empty() => groups.last_mut().unwrap().last_mut().unwrap().push(e),
            "after" if !groups.is_empty() => groups.last_mut().unwrap().push(vec![e]),
            _ => groups.push(vec![vec![e]]),
        }
    }
    let mut seq = String::new();
    for (gi, group) in groups.iter().enumerate() {
        let auto = !interactive && gi == 0 && steps[0].trigger != "click";
        let outer = ids.next();
        let cond = if auto {
            format!(r#"<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="{parent}"/></p:cond>"#)
        } else if interactive {
            r#"<p:cond delay="0"/>"#.to_string()
        } else {
            r#"<p:cond delay="indefinite"/>"#.to_string()
        };
        let _ = write!(seq, r#"<p:par><p:cTn id="{outer}" fill="hold"><p:stCondLst>{cond}</p:stCondLst><p:childTnLst>"#);
        let mut offset: i64 = 0;
        for (si, step) in group.iter().enumerate() {
            let inner = ids.next();
            let _ = write!(seq, r#"<p:par><p:cTn id="{inner}" fill="hold"><p:stCondLst><p:cond delay="{offset}"/></p:stCondLst><p:childTnLst>"#);
            let mut longest = 0;
            for (ei, e) in step.iter().enumerate() {
                let a = e.t.anim;
                let node = if si == 0 && ei == 0 {
                    match (auto, e.trigger) {
                        (true, "after") => "afterEffect",
                        (true, _) => "withEffect",
                        _ => "clickEffect",
                    }
                } else if ei == 0 {
                    "afterEffect"
                } else {
                    "withEffect"
                };
                let dur = ((a.duration.max(0.0) * 1000.0).round() as i64).max(1);
                let delay = (a.delay.max(0.0) * 1000.0).round() as i64;
                longest = longest.max(delay + (dur as f64 * a.repeat.max(1.0) * if a.reverse { 2.0 } else { 1.0 }) as i64);
                effect_xml(&mut seq, ids, e, node, dur, delay);
                let by = if !a.build.is_empty() && e.t.chart.is_some() {
                    a.build.clone()
                } else if matches!(e.part, Part::Paras(..)) {
                    "p".to_string()
                } else {
                    String::new()
                };
                if e.t.has_text || e.t.chart.is_some() {
                    // A shape that also comes as a whole says so beside its paragraphs.
                    match builds.iter_mut().find(|b| b.0 == e.t.spid) {
                        Some(b) if b.1.is_empty() && by == "p" || b.1 == "p" && by.is_empty() => b.1 = "p+".into(),
                        Some(_) => {}
                        None => builds.push((e.t.spid, by)),
                    }
                }
            }
            offset += longest;
            seq.push_str("</p:childTnLst></p:cTn></p:par>");
        }
        seq.push_str("</p:childTnLst></p:cTn></p:par>");
    }
    seq
}

/// One effect's time node with everything its options say.
fn effect_xml(seq: &mut String, ids: &mut Ids, e: &Step, node: &str, dur: i64, delay: i64) {
    let a = e.t.anim;
    let class = match a.kind.as_str() {
        "emphasis" => "emph",
        "exit" => "exit",
        "path" => "path",
        "media" => "mediacall",
        _ => "entr",
    };
    let (id, sub) = match class {
        "path" => (effects::catalogue().paths.iter().find(|p| p.id == a.option).map_or(0, |p| p.n), 0),
        "mediacall" => (
            match a.effect.as_str() {
                "pause" => 2,
                "stop" => 3,
                _ => 1,
            },
            0,
        ),
        _ => match effects::effect(&a.kind, &a.effect) {
            Some(fx) => {
                let first = |v: &str, list: &[String]| effects::subtype(if v.is_empty() { list.first().map_or("", String::as_str) } else { v });
                let by_option = fx.dirs.is_empty() || !a.option.is_empty() && fx.opts.contains(&a.option);
                (fx.n, if by_option { first(&a.option, &fx.opts) } else { first(&a.dir, &fx.dirs) })
            }
            None => (10, 0),
        },
    };
    let effect_id = ids.next();
    let _ = write!(seq, r#"<p:par><p:cTn id="{effect_id}" presetID="{id}" presetClass="{class}" presetSubtype="{sub}""#);
    if !a.until.is_empty() {
        seq.push_str(r#" repeatCount="indefinite""#);
    } else if a.repeat > 1.0 {
        let _ = write!(seq, r#" repeatCount="{}""#, (a.repeat * 1000.0).round() as i64);
    }
    for (name, v) in [("accel", a.accel), ("decel", a.decel)] {
        if v > 0.0 {
            let _ = write!(seq, r#" {name}="{}""#, (v.min(1.0) * 100_000.0).round() as i64);
        }
    }
    if a.reverse {
        seq.push_str(r#" autoRev="1""#);
    }
    let grp = if e.t.has_text || e.t.chart.is_some() { r#" grpId="0""# } else { "" };
    let _ = write!(seq, r#" fill="{}"{grp} nodeType="{node}"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst>"#, if a.rewind { "remove" } else { "hold" });
    if a.until == "click" {
        seq.push_str(r#"<p:endCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>"#);
    }
    if matches!(a.by.as_str(), "word" | "letter") {
        let pct = if a.part_delay > 0.0 { a.part_delay } else { 10.0 };
        let _ = write!(seq, r#"<p:iterate type="{}"><p:tmPct val="{}"/></p:iterate>"#, if a.by == "word" { "wd" } else { "lt" }, (pct * 1000.0).round() as i64);
    }
    let tgt = target(e.t.spid, e.part);
    let _ = write!(seq, "<p:childTnLst>{}</p:childTnLst>", behaviours(ids, a, &tgt, dur, e.t.slide));
    let mut sub = String::new();
    let mut after = |rel: &str| format!(r#"<p:cTn id="{}" dur="1" fill="hold" display="0" masterRel="{rel}" afterEffect="1"/>"#, ids.next());
    match a.after.as_str() {
        "dim" => {
            let color = crate::util::ooxml_color(if a.after_color.is_empty() { "#808080" } else { &a.after_color });
            let _ = write!(sub, r#"<p:animClr clrSpc="rgb" dir="cw"><p:cBhvr override="childStyle">{}{tgt}<p:attrNameLst><p:attrName>ppt_c</p:attrName></p:attrNameLst></p:cBhvr><p:to><a:srgbClr val="{color}"/></p:to></p:animClr>"#, after("nextClick"));
        }
        "hide" | "hideClick" => {
            let _ = write!(sub, r#"<p:set><p:cBhvr>{}{tgt}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="hidden"/></p:to></p:set>"#, after(if a.after == "hide" { "sameClick" } else { "nextClick" }));
        }
        _ => {}
    }
    if let Some((rid, name)) = &e.t.sound {
        let _ = write!(
            sub,
            r#"<p:audio><p:cMediaNode><p:cTn id="{}" display="0" masterRel="sameClick"><p:stCondLst><p:cond evt="begin" delay="0"><p:tn val="{effect_id}"/></p:cond></p:stCondLst><p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst></p:cTn><p:tgtEl><p:sndTgt r:embed="{rid}" name="{}"/></p:tgtEl></p:cMediaNode></p:audio>"#,
            ids.next(),
            esc(name)
        );
    }
    if !sub.is_empty() {
        let _ = write!(seq, "<p:subTnLst>{sub}</p:subTnLst>");
    }
    seq.push_str("</p:cTn></p:par>");
}

/// `<p:timing>` for a slide's animations and clips (empty when there are none).
pub fn write(targets: &[Target], clips: &[Clip]) -> String {
    if targets.iter().any(|t| !t.anim.bookmark.is_empty() && t.on_click.is_some()) {
        // Bookmarks are known to newer programs only: the others get the slide without those effects.
        let rest: Vec<Target> = targets.iter().filter(|t| t.anim.bookmark.is_empty()).cloned().collect();
        return format!(
            r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:p14="{NS_P14}" Requires="p14">{}</mc:Choice><mc:Fallback>{}</mc:Fallback></mc:AlternateContent>"#,
            timing(targets, clips),
            timing(&rest, clips)
        );
    }
    timing(targets, clips)
}

fn timing(targets: &[Target], clips: &[Clip]) -> String {
    if targets.is_empty() && clips.is_empty() {
        return String::new();
    }
    let mut list: Vec<&Target> = targets.iter().collect();
    list.sort_by_key(|t| t.anim.order);
    // Clips that start by themselves play with the slide.
    let auto: Vec<Anim> = clips.iter().map(|c| Anim { kind: "media".into(), effect: "play".into(), trigger: "with".into(), duration: if c.info.duration > 0.0 { c.info.duration } else { 1.0 }, ..Default::default() }).collect();
    let starts: Vec<Target> = clips
        .iter()
        .zip(&auto)
        .filter(|(c, _)| c.info.autoplay)
        .map(|(c, a)| Target { spid: c.spid, anim: a, lines: Vec::new(), has_text: false, slide: (1.0, 1.0), chart: None, sound: None, on_click: None })
        .collect();
    let mut main: Vec<Step> = starts.iter().map(|t| Step { t, part: Part::Whole, trigger: "with" }).collect();
    let mut clicked: Vec<((u32, String), Vec<Step>)> = Vec::new();
    for t in list {
        let a = t.anim;
        let parts: Vec<(Part, &str)> = match (a.build.as_str(), t.chart) {
            (b, Some((s, c))) if matches!(b, "series" | "category" | "seriesPoint" | "categoryPoint") => {
                let next = if a.trigger == "click" { "click" } else { "after" };
                chart_parts(b, s, c).into_iter().enumerate().map(|(i, p)| (p, if i == 0 { a.trigger.as_str() } else { next })).collect()
            }
            _ => match builds::steps(a, &t.lines).filter(|_| t.has_text) {
                Some(steps) => steps.into_iter().map(|([from, to], trigger)| (Part::Paras(from, to), trigger)).collect(),
                None => vec![(Part::Whole, a.trigger.as_str())],
            },
        };
        let dst = match t.on_click {
            Some(spid) => {
                let key = (spid, a.bookmark.clone());
                let i = clicked.iter().position(|c| c.0 == key).unwrap_or_else(|| {
                    clicked.push((key, Vec::new()));
                    clicked.len() - 1
                });
                &mut clicked[i].1
            }
            None => &mut main,
        };
        for (part, trigger) in parts {
            dst.push(Step { t, part, trigger });
        }
    }
    let mut ids = Ids(1);
    let mut builds: Vec<(u32, String)> = Vec::new();
    let mut body = String::new();
    if !main.is_empty() {
        let id = ids.next();
        let seq = sequence(&main, &mut ids, &mut builds, false, id);
        let _ = write!(
            body,
            r#"<p:seq concurrent="1" nextAc="seek"><p:cTn id="{id}" dur="indefinite" nodeType="mainSeq"><p:childTnLst>{seq}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq>"#
        );
    }
    for ((spid, mark), steps) in &clicked {
        let id = ids.next();
        let cond = if mark.is_empty() {
            format!(r#"<p:cond evt="onClick" delay="0"><p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl></p:cond>"#)
        } else {
            format!(r#"<p:cond evt="onMediaBookmark" delay="0"><p:tgtEl><p14:bmkTgt spid="{spid}" bmkName="{}"/></p:tgtEl></p:cond>"#, esc(mark))
        };
        let seq = sequence(steps, &mut ids, &mut builds, true, id);
        let _ = write!(
            body,
            r#"<p:seq concurrent="1" nextAc="seek"><p:cTn id="{id}" restart="whenNotActive" fill="hold" evtFilter="cancelBubble" nodeType="interactiveSeq"><p:stCondLst>{cond}</p:stCondLst><p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync><p:childTnLst>{seq}</p:childTnLst></p:cTn><p:nextCondLst>{cond}</p:nextCondLst></p:seq>"#
        );
    }
    for c in clips {
        let m = c.info;
        let tag = if c.video { "video" } else { "audio" };
        let _ = write!(
            body,
            r#"<p:{tag}{}><p:cMediaNode vol="{}"{}{}><p:cTn id="{}"{} fill="{}" display="0"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst>{}</p:cTn><p:tgtEl><p:spTgt spid="{}"/></p:tgtEl></p:cMediaNode></p:{tag}>"#,
            if c.video && m.full_screen {
                r#" fullScrn="1""#
            } else if !c.video && m.narration {
                r#" isNarration="1""#
            } else {
                ""
            },
            (m.volume.clamp(0.0, 1.0) * 80_000.0).round() as i64,
            if m.across > 1 { format!(r#" numSld="{}""#, m.across) } else { String::new() },
            if m.hide { r#" showWhenStopped="0""# } else { "" },
            ids.next(),
            if m.looping { r#" repeatCount="indefinite""# } else { "" },
            if m.rewind { "remove" } else { "hold" },
            if m.across > 1 { r#"<p:endCondLst><p:cond evt="onStopAudio" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:endCondLst>"# } else { "" },
            c.spid
        );
    }
    let mut s = format!(r#"<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst>{body}</p:childTnLst></p:cTn></p:par></p:tnLst>"#);
    if !builds.is_empty() {
        s.push_str("<p:bldLst>");
        for (spid, by) in builds {
            let _ = match by.as_str() {
                "p" | "p+" => {
                    let level = targets.iter().find(|t| t.spid == spid && t.anim.by_paragraph).map_or(0, |t| t.anim.by_level);
                    let level = if level > 1 { format!(r#" bldLvl="{}""#, level.min(5)) } else { String::new() };
                    write!(s, r#"<p:bldP spid="{spid}" grpId="0" build="p"{level}{}/>"#, if by == "p+" { r#" animBg="1""# } else { "" })
                }
                "" if targets.iter().any(|t| t.spid == spid && t.chart.is_some()) => write!(s, r#"<p:bldGraphic spid="{spid}" grpId="0"><p:bldAsOne/></p:bldGraphic>"#),
                "" => write!(s, r#"<p:bldP spid="{spid}" grpId="0" animBg="1"/>"#),
                by => {
                    let by = match by {
                        "seriesPoint" => "seriesEl",
                        "categoryPoint" => "categoryEl",
                        v => v,
                    };
                    write!(s, r#"<p:bldGraphic spid="{spid}" grpId="0"><p:bldSub><a:bldChart bld="{by}"/></p:bldSub></p:bldGraphic>"#)
                }
            };
        }
        s.push_str("</p:bldLst>");
    }
    s.push_str("</p:timing>");
    s
}

// ───────────────────────── reading

/// What a slide's timing says: effects by shape in play order, and how its clips play.
#[derive(Default)]
pub struct Timing {
    pub anims: Vec<(String, Anim)>,
    /// Shape → loudness, loops, how many slides it goes on, hidden while stopped, rewound, full screen.
    pub clips: Vec<(String, MediaInfo)>,
    /// Clips that start with the slide.
    pub auto: Vec<String>,
}

/// An effect this program does not know by number: the nearest by what it does.
fn guess(class: &str, node: Node) -> &'static str {
    if class == "emph" {
        return if descendant(node, "animRot").is_some() {
            "spin"
        } else if descendant(node, "animScale").is_some() {
            "grow"
        } else {
            "pulse"
        };
    }
    let filter = node.descendants().find(|n| n.tag_name().name() == "animEffect").and_then(|n| attr(n, "filter")).unwrap_or("").to_string();
    let known = [("wipe", "wipe"), ("barn", "split"), ("blinds", "blinds"), ("box", "box"), ("circle", "shapeCircle"), ("checkerboard", "checkerboard"), ("wheel", "wheel"), ("randombar", "randomBars"), ("dissolve", "dissolve")];
    known.iter().find(|k| filter.starts_with(k.0)).map_or("fade", |k| k.1)
}

fn part(n: Node, k: &str) -> Option<f64> {
    attr(n, k).and_then(|v| v.trim_end_matches('%').parse::<f64>().ok())
}

fn flag(n: Node, k: &str) -> bool {
    matches!(attr(n, k), Some("1" | "true"))
}

/// How a slide's clips play.
fn read_clips(timing: Node) -> Vec<(String, MediaInfo)> {
    let mut out = Vec::new();
    for m in timing.descendants().filter(|n| n.tag_name().name() == "cMediaNode") {
        let Some(spid) = child(m, "tgtEl").and_then(|t| child(t, "spTgt")).and_then(|t| attr(t, "spid")) else { continue };
        let ctn = child(m, "cTn");
        out.push((
            spid.to_string(),
            MediaInfo {
                volume: part(m, "vol").map_or(1.0, |v| crate::util::round2((v / 80_000.0).min(1.0))),
                across: attr(m, "numSld").and_then(|v| v.parse().ok()).filter(|n| *n > 1).unwrap_or(0),
                hide: matches!(attr(m, "showWhenStopped"), Some("0" | "false")),
                looping: ctn.and_then(|c| attr(c, "repeatCount")) == Some("indefinite"),
                rewind: ctn.and_then(|c| attr(c, "fill")) == Some("remove"),
                full_screen: m.parent().is_some_and(|p| flag(p, "fullScrn")),
                narration: m.parent().is_some_and(|p| flag(p, "isNarration")),
                ..Default::default()
            },
        ));
    }
    out
}

/// What an emphasis effect's behaviours say: how much, which way, which colour.
fn read_emphasis(a: &mut Anim, list: Node) {
    if let Some(by) = descendant(list, "animScale").and_then(|s| child(s, "by")) {
        let (x, y) = (part(by, "x").unwrap_or(0.0) / 1000.0, part(by, "y").unwrap_or(0.0) / 1000.0);
        a.amount = if x == 100.0 { y } else { x };
        a.option = if x == 100.0 && y != 100.0 {
            "vertical".into()
        } else if y == 100.0 && x != 100.0 {
            "horizontal".into()
        } else {
            String::new()
        };
    }
    if let Some(r) = descendant(list, "animRot").and_then(|s| part(s, "by")) {
        a.amount = r / 60_000.0;
    }
    match a.effect.as_str() {
        "transparency" => a.amount = descendant(list, "strVal").and_then(|v| part(v, "val")).map_or(50.0, |o| crate::util::round2((1.0 - o) * 100.0)),
        "fontSize" => a.amount = descendant(list, "anim").and_then(|s| part(s, "to")).map_or(150.0, |v| v * 100.0),
        "changeFont" => {
            if let Some(v) = list.descendants().find(|n| n.tag_name().name() == "attrName" && crate::util::all_text(*n) == "style.fontFamily").and_then(|n| n.ancestors().find(|p| p.tag_name().name() == "set")).and_then(|set| descendant(set, "strVal")).and_then(|v| attr(v, "val")) {
                a.option = v.to_string();
            }
        }
        "fontStyle" => {
            let names: Vec<String> = list.descendants().filter(|n| n.tag_name().name() == "attrName").map(crate::util::all_text).collect();
            if names.iter().any(|n| n.contains("Underline")) {
                a.option = "underline".into();
            } else if names.iter().any(|n| n == "style.fontStyle") {
                a.option = "italic".into();
            }
        }
        _ => {}
    }
    if let Some(c) = descendant(list, "animClr").and_then(|c| child(c, "to")).and_then(|t| descendant(t, "srgbClr")).and_then(|c| attr(c, "val")) {
        a.color = format!("#{}", c.to_lowercase());
    }
}

/// Reads the timing. `slide`: the slide's size (motion paths); `lines`: the paragraphs with text of a shape
/// (see `builds`); `sound`: the clip of a relationship.
pub fn read(timing: Node, slide: (f64, f64), lines: &dyn Fn(&str) -> Vec<(u32, u32)>, sound: &mut dyn FnMut(&str) -> Option<String>) -> Timing {
    let mut out = Timing { clips: read_clips(timing), ..Default::default() };
    let mut order = 0;
    let mut seen: HashMap<String, usize> = HashMap::new();
    let sequences = timing.descendants().filter(|n| n.tag_name().name() == "cTn" && matches!(attr(*n, "nodeType"), Some("mainSeq" | "interactiveSeq")));
    for main in sequences {
        let mut starts = (String::new(), String::new());
        if attr(main, "nodeType") == Some("interactiveSeq") {
            if let Some(c) = child(main, "stCondLst") {
                if let Some(t) = descendant(c, "bmkTgt") {
                    starts = (attr(t, "spid").unwrap_or("").into(), attr(t, "bmkName").unwrap_or("").into());
                } else if let Some(t) = descendant(c, "spTgt") {
                    starts.0 = attr(t, "spid").unwrap_or("").into();
                }
            }
        }
        for ctn in main.descendants().filter(|n| n.tag_name().name() == "cTn" && attr(*n, "presetClass").is_some()) {
            let class = attr(ctn, "presetClass").unwrap_or("entr");
            if !matches!(class, "entr" | "exit" | "emph" | "path" | "mediacall") {
                continue;
            }
            let Some(tgt) = descendant(ctn, "spTgt") else { continue };
            let Some(spid) = attr(tgt, "spid") else { continue };
            let trigger = match attr(ctn, "nodeType") {
                Some("withEffect") => "with",
                Some("afterEffect") => "after",
                _ => "click",
            };
            if class == "mediacall" && trigger != "click" && out.anims.is_empty() && starts.0.is_empty() {
                out.auto.push(spid.to_string());
                continue;
            }
            let chart_step = descendant(tgt, "chart").and_then(|c| attr(c, "bldStep")).unwrap_or("").to_string();
            let number = |r: Node, k: &str| attr(r, k).and_then(|v| v.parse::<u32>().ok());
            let range = descendant(tgt, "pRg").and_then(|r| Some([number(r, "st")?, number(r, "end")?]));
            if !chart_step.is_empty() {
                // A build lists one effect per part of a chart: keep the first.
                let count = seen.entry(format!("{spid} {class} {}", attr(ctn, "presetID").unwrap_or(""))).or_insert(0);
                *count += 1;
                if *count > 1 {
                    if let Some((_, a)) = out.anims.iter_mut().rev().find(|(id, _)| id == spid) {
                        a.build = match chart_step.as_str() {
                            "ptInSeries" => "seriesPoint".into(),
                            "ptInCategory" => "categoryPoint".into(),
                            _ => chart_step,
                        };
                    }
                    continue;
                }
            }
            let n: u32 = attr(ctn, "presetID").and_then(|v| v.parse().ok()).unwrap_or(0);
            let sub: u32 = attr(ctn, "presetSubtype").and_then(|v| v.parse().ok()).unwrap_or(0);
            let kind = match class {
                "exit" => "exit",
                "emph" => "emphasis",
                "path" => "path",
                "mediacall" => "media",
                _ => "entrance",
            };
            let mut a = Anim { kind: kind.into(), trigger: trigger.into(), order, ..Default::default() };
            match class {
                "path" => {
                    a.effect = "path".into();
                    a.path = descendant(ctn, "animMotion").and_then(|m| attr(m, "path")).map(|p| path_from_ooxml(p, slide)).unwrap_or_default();
                    a.option = effects::catalogue().paths.iter().find(|p| p.n == n && n > 0).map(|p| p.id.clone()).unwrap_or_default();
                }
                "mediacall" => {
                    a.effect = match descendant(ctn, "cmd").and_then(|c| attr(c, "cmd")).unwrap_or("") {
                        "stop" => "stop",
                        c if c.contains("ause") => "pause",
                        _ => "play",
                    }
                    .into();
                }
                _ => match effects::by_number(kind, n) {
                    Some(fx) => {
                        a.effect = fx.id.clone();
                        (a.dir, a.option) = effects::from_subtype(fx, sub);
                        if fx.opts.first() == Some(&a.option) {
                            a.option.clear();
                        }
                    }
                    None => a.effect = guess(class, ctn).into(),
                },
            }
            a.delay = child(ctn, "stCondLst").and_then(|c| child(c, "cond")).and_then(|c| part(c, "delay")).unwrap_or(0.0) / 1000.0;
            let list = child(ctn, "childTnLst");
            // The longest behaviour is the effect's duration.
            let longest = list.iter().flat_map(|l| l.descendants()).filter(|n| n.tag_name().name() == "cTn").filter_map(|n| part(n, "dur").map(|d| if flag(n, "autoRev") { d * 2.0 } else { d })).fold(0.0_f64, f64::max) / 1000.0;
            a.duration = if a.effect == "appear" || longest <= 0.001 && kind == "emphasis" {
                0.0
            } else if longest > 0.0 {
                longest
            } else {
                0.5
            };
            match attr(ctn, "repeatCount") {
                Some("indefinite") => {
                    let click = child(ctn, "endCondLst").and_then(|e| child(e, "cond")).is_some_and(|c| attr(c, "evt") == Some("onNext"));
                    a.until = if click { "click" } else { "slide" }.into();
                }
                Some(v) => a.repeat = v.parse::<f64>().unwrap_or(0.0) / 1000.0,
                None => {}
            }
            a.accel = part(ctn, "accel").unwrap_or(0.0) / 100_000.0;
            a.decel = part(ctn, "decel").unwrap_or(0.0) / 100_000.0;
            a.reverse = flag(ctn, "autoRev");
            a.rewind = attr(ctn, "fill") == Some("remove");
            if let Some(it) = child(ctn, "iterate") {
                a.by = match attr(it, "type") {
                    Some("wd") => "word".into(),
                    Some("lt") => "letter".into(),
                    _ => String::new(),
                };
                a.part_delay = child(it, "tmPct").and_then(|p| part(p, "val")).unwrap_or(0.0) / 1000.0;
            }
            if let (Some(l), "emph") = (list, class) {
                read_emphasis(&mut a, l);
            }
            for n in child(ctn, "subTnLst").into_iter().flat_map(elements) {
                match n.tag_name().name() {
                    "animClr" => {
                        a.after = "dim".into();
                        a.after_color = descendant(n, "srgbClr").and_then(|c| attr(c, "val")).map_or("#808080".into(), |c| format!("#{}", c.to_lowercase()));
                    }
                    "set" => a.after = if descendant(n, "cTn").and_then(|c| attr(c, "masterRel")) == Some("sameClick") { "hide" } else { "hideClick" }.into(),
                    "audio" => {
                        if let Some(t) = descendant(n, "sndTgt") {
                            let src = crate::util::attr_ns(t, "relationships", "embed").and_then(&mut *sound).unwrap_or_default();
                            a.sound = Some(Sound { name: attr(t, "name").unwrap_or("").into(), src, ..Default::default() });
                        }
                    }
                    _ => {}
                }
            }
            a.on_click = if starts.0.is_empty() { String::new() } else { format!("sp{}", starts.0) };
            a.bookmark = starts.1.clone();
            a.paras = range;
            out.anims.push((spid.to_string(), a));
            order += 1;
        }
    }
    out.anims = builds::gather(std::mem::take(&mut out.anims), lines);
    out
}
