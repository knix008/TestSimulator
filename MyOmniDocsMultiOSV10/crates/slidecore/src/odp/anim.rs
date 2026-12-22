//! Effects of OpenDocument pages: anim:par, anim:seq and the smil attributes.

use super::smil::smil_filter;
use crate::builds;
use crate::effects::{self, Place};
use crate::model::*;
use crate::pptx::anim::{path_from_ooxml, path_to_ooxml};
use crate::util::{self, attr, descendant, elements, esc, fmt, Node};
use std::collections::HashMap;
use std::fmt::Write;

fn secs(v: f64) -> String {
    format!("{}s", fmt(v.max(0.0)))
}

/// Our directions and options and the sub-types of OpenDocument presets.
const SUBTYPES: [(&str, &str); 17] = [
    ("l", "from-left"),
    ("r", "from-right"),
    ("u", "from-top"),
    ("d", "from-bottom"),
    ("ul", "from-top-left"),
    ("ur", "from-top-right"),
    ("dl", "from-bottom-left"),
    ("dr", "from-bottom-right"),
    ("inVertical", "vertical-in"),
    ("outVertical", "vertical-out"),
    ("inHorizontal", "horizontal-in"),
    ("outHorizontal", "horizontal-out"),
    ("downLeft", "left-to-bottom"),
    ("downRight", "right-to-bottom"),
    ("upLeft", "left-to-top"),
    ("upRight", "right-to-top"),
    ("inCenter", "in-from-screen-center"),
];

fn to_sub(v: &str) -> &str {
    SUBTYPES.iter().find(|s| s.0 == v).map_or(v, |s| s.1)
}

fn from_sub(v: &str) -> &str {
    SUBTYPES.iter().find(|s| s.1 == v).map_or(v, |s| s.0)
}

struct Step<'a> {
    a: &'a Anim,
    target: String,
}

/// A slide's effects as its `anim:par` (empty when nothing moves). Shapes are named by their ids,
/// paragraphs by the shape's id, "p" and their number.
pub fn write(slide: &Slide, size: (f64, f64)) -> String {
    let mut all: Vec<(&El, &Anim)> = Vec::new();
    for e in &slide.elements {
        e.walk(&mut |e| all.extend(e.anim.iter().map(|a| (e, a))));
    }
    if all.is_empty() {
        return String::new();
    }
    all.sort_by_key(|v| v.1.order);
    let (clicks, main): (Vec<_>, Vec<_>) = all.into_iter().partition(|v| !v.1.on_click.is_empty());
    let mut s = String::from(r#"<anim:par presentation:node-type="timing-root">"#);
    if !main.is_empty() {
        let _ = write!(s, r#"<anim:seq presentation:node-type="main-sequence">{}</anim:seq>"#, sequence(&main, size, "next"));
    }
    let mut done: Vec<&str> = Vec::new();
    for (_, a) in &clicks {
        if done.contains(&a.on_click.as_str()) {
            continue;
        }
        done.push(&a.on_click);
        let list: Vec<(&El, &Anim)> = clicks.iter().filter(|c| c.1.on_click == a.on_click).copied().collect();
        let _ = write!(s, r#"<anim:seq presentation:node-type="interactive-sequence">{}</anim:seq>"#, sequence(&list, size, &format!("{}.click", esc(&a.on_click))));
    }
    s.push_str("</anim:par>");
    s
}

fn sequence(list: &[(&El, &Anim)], size: (f64, f64), begin: &str) -> String {
    let mut groups: Vec<Vec<Vec<Step>>> = Vec::new();
    let mut kinds: Vec<&str> = Vec::new();
    for (el, a) in list {
        // An effect by paragraphs is one step for each; the ones that come together start with the first.
        let lines = el.text.as_ref().map(builds::lines).unwrap_or_default();
        let targets: Vec<(String, &str)> = match builds::steps(a, &lines) {
            Some(steps) => steps
                .into_iter()
                .flat_map(|([from, to], trigger)| lines.iter().map(|l| l.0).filter(move |n| (from..=to).contains(n)).enumerate().map(move |(i, n)| (n, if i == 0 { trigger } else { "with" })))
                .map(|(n, trigger)| (format!("{}p{n}", el.id), trigger))
                .collect(),
            None => vec![(el.id.clone(), a.trigger.as_str())],
        };
        for (target, trigger) in targets {
            let step = Step { a, target: esc(&target) };
            match (trigger, groups.last_mut()) {
                ("with", Some(g)) => g.last_mut().unwrap().push(step),
                ("after", Some(g)) => g.push(vec![step]),
                (kind, _) => {
                    kinds.push(kind);
                    groups.push(vec![vec![step]]);
                }
            }
        }
    }
    let mut s = String::new();
    for (gi, g) in groups.iter().enumerate() {
        let first = if gi == 0 && kinds[0] != "click" && begin == "next" { "0s" } else { begin };
        let _ = write!(s, r#"<anim:par smil:begin="{first}" smil:fill="hold">"#);
        let mut offset = 0.0;
        for (si, step) in g.iter().enumerate() {
            let _ = write!(s, r#"<anim:par smil:begin="{}" smil:fill="hold">"#, secs(offset));
            let mut longest: f64 = 0.0;
            for (ei, e) in step.iter().enumerate() {
                let node = match (si, ei) {
                    (0, 0) if kinds[gi] == "with" => "with-previous",
                    (0, 0) if kinds[gi] == "after" => "after-previous",
                    (0, 0) => "on-click",
                    (_, 0) => "after-previous",
                    _ => "with-previous",
                };
                longest = longest.max(e.a.delay.max(0.0) + e.a.duration.max(0.0) * e.a.repeat.max(1.0));
                effect(&mut s, e, node, size);
            }
            offset += longest;
            s.push_str("</anim:par>");
        }
        s.push_str("</anim:par>");
    }
    s
}

fn effect(s: &mut String, e: &Step, node: &str, size: (f64, f64)) {
    let a = e.a;
    let class = match a.kind.as_str() {
        "emphasis" => "emphasis",
        "exit" => "exit",
        "path" => "motion-path",
        "media" => "media-call",
        _ => "entrance",
    };
    let fx = if matches!(class, "motion-path" | "media-call") { None } else { effects::effect(&a.kind, &a.effect) };
    let name = match class {
        "motion-path" => format!("ooo-motionpath-{}", if a.option.is_empty() { "freeform" } else { &a.option }),
        "media-call" => format!("ooo-media-{}", if a.effect.is_empty() { "play" } else { &a.effect }),
        _ => {
            let n = fx.map_or("fade-in", |f| f.ooo.as_str());
            format!("ooo-{class}-{}", if class == "exit" && n.ends_with("-in") { n.replace("-in", "-out") } else { n.to_string() })
        }
    };
    let by = matches!(a.by.as_str(), "word" | "letter");
    let tag = if by { "anim:iterate" } else { "anim:par" };
    let _ = write!(
        s,
        r#"<{tag} smil:begin="{}" smil:fill="{}" presentation:node-type="{node}" presentation:preset-class="{class}" presentation:preset-id="{}""#,
        secs(a.delay),
        if a.rewind { "remove" } else { "hold" },
        esc(&name)
    );
    let usual = |f: &effects::Effect| f.dirs.first().or(f.opts.first()).cloned().unwrap_or_default();
    let sub = fx.filter(|f| f.id != "changeFont").map_or(String::new(), |f| [&a.option, &a.dir].into_iter().find(|v| !v.is_empty()).cloned().unwrap_or_else(|| usual(f)));
    if !sub.is_empty() {
        let _ = write!(s, r#" presentation:preset-sub-type="{}""#, esc(to_sub(&sub)));
    }
    if by {
        let step = if a.part_delay > 0.0 { a.part_delay } else { 10.0 };
        let _ = write!(s, r#" smil:targetElement="{}" anim:iterate-type="by-{}" anim:iterate-interval="{}""#, e.target, a.by, secs(a.duration * step / 100.0));
    }
    if !a.until.is_empty() {
        s.push_str(r#" smil:repeatCount="indefinite""#);
    } else if a.repeat > 1.0 {
        let _ = write!(s, r#" smil:repeatCount="{}""#, fmt(a.repeat));
    }
    if a.until == "click" {
        s.push_str(r#" smil:end="next""#);
    }
    for (k, v) in [("accelerate", a.accel), ("decelerate", a.decel)] {
        if v > 0.0 {
            let _ = write!(s, r#" smil:{k}="{}""#, fmt(v));
        }
    }
    if a.reverse {
        s.push_str(r#" smil:autoReverse="true""#);
    }
    s.push('>');
    behaviours(s, e, fx, size);
    let t = &e.target;
    match a.after.as_str() {
        "dim" => {
            let c = if a.after_color.is_empty() { "#808080" } else { &a.after_color };
            let _ = write!(s, r#"<anim:animateColor smil:begin="next" smil:dur="0.001s" smil:fill="hold" smil:targetElement="{t}" smil:attributeName="dim" smil:to="{}" anim:color-interpolation="rgb"/>"#, util::norm_color(c));
        }
        "hide" | "hideClick" => {
            let when = if a.after == "hide" { secs(a.duration) } else { "next".into() };
            let _ = write!(s, r#"<anim:set smil:begin="{when}" smil:dur="0.001s" smil:fill="hold" smil:targetElement="{t}" smil:attributeName="visibility" smil:to="hidden"/>"#);
        }
        _ => {}
    }
    let _ = write!(s, "</{tag}>");
}

fn track(s: &mut String, head: &str, name: &str, t: &[(f64, f64)], exit: bool, show: &dyn Fn(f64) -> String) {
    let mut t = t.to_vec();
    if exit {
        t.reverse();
        t.iter_mut().for_each(|v| v.0 = 1.0 - v.0);
    }
    let values: Vec<String> = t.iter().map(|v| show(v.1)).collect();
    let times: Vec<String> = t.iter().map(|v| fmt(v.0)).collect();
    let _ = write!(s, r#"<anim:animate{head} smil:attributeName="{name}" smil:values="{}" smil:keyTimes="{}" smil:calcMode="linear"/>"#, values.join(";"), times.join(";"));
}

fn emphasis(s: &mut String, a: &Anim, fx: &effects::Effect, head: &str) {
    let amount = |d: f64| if a.amount != 0.0 { a.amount } else { d };
    if let Some(turn) = fx.turn {
        let _ = write!(s, r#"<anim:animateTransform{head} svg:type="rotate" smil:by="{}"/>"#, fmt(amount(turn)));
    }
    if let Some(by) = fx.scale {
        let v = fmt(amount(by) / 100.0);
        let to = match a.option.as_str() {
            "horizontal" => format!("{v},1"),
            "vertical" => format!("1,{v}"),
            _ => format!("{v},{v}"),
        };
        let _ = write!(s, r#"<anim:animateTransform{head} svg:type="scale" smil:to="{to}"/>"#);
    }
    if let Some(o) = fx.opacity {
        let _ = write!(s, r#"<anim:set{head} smil:attributeName="opacity" smil:to="{}"/>"#, fmt(1.0 - amount(o) / 100.0));
    }
    if let Some(f) = fx.font {
        let _ = write!(s, r#"<anim:animate{head} smil:attributeName="font-size" smil:to="{}"/>"#, fmt(amount(f) / 100.0));
    }
    if let Some(what) = &fx.color {
        let name = match what.as_str() {
            "fillcolor" => "fill-color",
            "stroke.color" => "stroke-color",
            _ => "color",
        };
        let c = if a.color.is_empty() { "#c00000" } else { &a.color };
        let _ = write!(s, r#"<anim:animateColor{head} smil:attributeName="{name}" smil:to="{}" anim:color-interpolation="rgb"/>"#, util::norm_color(c));
    }
    if fx.id == "changeFont" {
        let _ = write!(s, r#"<anim:set{head} smil:attributeName="font-family" smil:to="{}"/>"#, esc(if a.option.is_empty() { "Arial" } else { &a.option }));
    }
    let style = fx.id == "fontStyle";
    let looks = [
        (fx.bold || style && matches!(a.option.as_str(), "" | "bold"), "font-weight", "bold"),
        (fx.under || style && a.option == "underline", "text-underline", "solid"),
        (style && a.option == "italic", "font-style", "italic"),
    ];
    for (on, name, to) in looks {
        if on {
            let _ = write!(s, r#"<anim:set{head} smil:attributeName="{name}" smil:to="{to}"/>"#);
        }
    }
}

fn behaviours(s: &mut String, e: &Step, fx: Option<&effects::Effect>, size: (f64, f64)) {
    let (a, t) = (e.a, e.target.as_str());
    let dur = a.duration.max(0.001);
    let head = format!(r#" smil:dur="{}" smil:fill="hold" smil:targetElement="{t}""#, secs(dur));
    if a.kind == "path" {
        let _ = write!(s, r#"<anim:animateMotion{head} svg:path="{}"/>"#, esc(&path_to_ooxml(&a.path, size)));
        return;
    }
    if a.kind == "media" {
        let _ = write!(s, r#"<anim:command smil:targetElement="{t}" anim:command="{}"/>"#, esc(if a.effect.is_empty() { "play" } else { &a.effect }));
        return;
    }
    let exit = a.kind == "exit";
    let vis = |s: &mut String, at: f64, to: &str| {
        let _ = write!(s, r#"<anim:set smil:begin="{}" smil:dur="0.001s" smil:fill="hold" smil:targetElement="{t}" smil:attributeName="visibility" smil:to="{to}"/>"#, secs(at));
    };
    if !exit && a.kind != "emphasis" {
        vis(s, 0.0, "visible");
    }
    if let Some(fx) = fx {
        if a.kind == "emphasis" {
            emphasis(s, a, fx, &head);
        }
        for (place, name) in [(&fx.x, "x"), (&fx.y, "y")] {
            match place {
                Some(Place::Track(v)) => track(s, &head, name, v, exit, &|v| if v == 0.0 { name.into() } else { format!("{name}{}{}", if v < 0.0 { "" } else { "+" }, fmt(v)) }),
                Some(Place::Off(_)) => {
                    let dir = if a.dir.is_empty() { fx.dirs.first().map_or("d", String::as_str) } else { &a.dir };
                    let out = match name {
                        "x" if dir.ends_with('l') => "0-width/2",
                        "x" if dir.ends_with('r') => "1+width/2",
                        "y" if dir.starts_with('u') => "0-height/2",
                        "y" if dir.starts_with('d') => "1+height/2",
                        _ => name,
                    };
                    let values = if exit { format!("{name};{out}") } else { format!("{out};{name}") };
                    let _ = write!(s, r#"<anim:animate{head} smil:attributeName="{name}" smil:values="{values}" smil:keyTimes="0;1" smil:calcMode="linear"/>"#);
                }
                None => {}
            }
        }
        for (v, name) in [(&fx.w, "width"), (&fx.h, "height")] {
            if let Some(v) = v.as_ref().or(fx.s.as_ref()) {
                track(s, &head, name, v, exit, &|v| if v == 1.0 { name.into() } else { format!("{name}*{}", fmt(v)) });
            }
        }
        for (v, name) in [(&fx.r, "rotate"), (&fx.o, "opacity")] {
            if let Some(v) = v {
                track(s, &head, name, v, exit, &fmt);
            }
        }
        if let Some(f) = effects::filter(fx, &a.dir, &a.option) {
            let (ty, sub, back) = smil_filter(&f);
            let _ = write!(s, r#"<anim:transitionFilter smil:dur="{}" smil:targetElement="{t}" smil:type="{ty}""#, secs(dur));
            if !sub.is_empty() {
                let _ = write!(s, r#" smil:subtype="{sub}""#);
            }
            if back {
                s.push_str(r#" smil:direction="reverse""#);
            }
            if exit {
                s.push_str(r#" smil:mode="out""#);
            }
            s.push_str("/>");
        }
    }
    if exit {
        vis(s, dur, "hidden");
    }
}

// ───────────────────────── reading

fn time(v: Option<&str>) -> Option<f64> {
    let v = v?.trim();
    if let Some(ms) = v.strip_suffix("ms") {
        return ms.parse::<f64>().ok().map(|v| v / 1000.0);
    }
    v.trim_end_matches('s').parse().ok()
}

/// The page's effects by the ids their shapes have in the file; `owner`: paragraph id → its shape's and
/// its number; `lines`: the paragraphs with text of a shape (see `builds`).
pub fn read(page: Node, size: (f64, f64), owner: &HashMap<String, (String, u32)>, lines: &dyn Fn(&str) -> Vec<(u32, u32)>) -> Vec<(String, Anim)> {
    let mut out: Vec<(String, Anim)> = Vec::new();
    for seq in page.descendants().filter(|n| n.tag_name().name() == "seq") {
        let click = if attr(seq, "node-type") == Some("interactive-sequence") {
            let id = seq.descendants().filter_map(|n| attr(n, "begin")).find_map(|b| b.strip_suffix(".click")).unwrap_or("");
            owner.get(id).map_or(id, |o| o.0.as_str()).to_string()
        } else {
            String::new()
        };
        for n in seq.descendants().filter(|n| attr(*n, "preset-class").is_some()) {
            let Some((target, mut a)) = read_effect(n, size) else { continue };
            a.on_click.clone_from(&click);
            a.order = out.len() as u32;
            match owner.get(target) {
                Some((shape, n)) => {
                    a.paras = Some([*n, *n]);
                    out.push((shape.clone(), a));
                }
                None => out.push((target.to_string(), a)),
            }
        }
    }
    builds::gather(out, lines)
}

fn read_effect<'a>(n: Node<'a, '_>, size: (f64, f64)) -> Option<(&'a str, Anim)> {
    let kind = match attr(n, "preset-class")? {
        "entrance" => "entrance",
        "exit" => "exit",
        "emphasis" => "emphasis",
        "motion-path" => "path",
        "media-call" => "media",
        _ => return None,
    };
    let target = attr(n, "targetElement").or_else(|| n.descendants().find_map(|c| attr(c, "targetElement")))?;
    let trigger = match attr(n, "node-type") {
        Some("with-previous") => "with",
        Some("after-previous") => "after",
        _ => "click",
    };
    let mut a = Anim { kind: kind.into(), trigger: trigger.into(), ..Default::default() };
    let id = attr(n, "preset-id").unwrap_or("");
    let sub = from_sub(attr(n, "preset-sub-type").unwrap_or(""));
    match kind {
        "path" => {
            a.effect = "path".into();
            a.option = id.strip_prefix("ooo-motionpath-").filter(|v| effects::catalogue().paths.iter().any(|p| p.id == *v)).unwrap_or("").into();
            let d = descendant(n, "animateMotion").and_then(|m| attr(m, "path")).unwrap_or("");
            a.path = path_from_ooxml(&exact_path(d.trim_end().trim_end_matches(['E', 'e', 'N'])), size);
        }
        "media" => a.effect = descendant(n, "command").and_then(|c| attr(c, "command")).unwrap_or("play").into(),
        _ => {
            let fx = effects::by_odf(kind, id);
            a.effect = fx.map_or(if kind == "emphasis" { "pulse" } else { "fade" }, |f| f.id.as_str()).into();
            if let Some(fx) = fx {
                if fx.dirs.iter().any(|d| d == sub) {
                    a.dir = sub.into();
                } else if fx.opts.iter().any(|d| d == sub) {
                    a.option = sub.into();
                }
            }
        }
    }
    a.delay = time(attr(n, "begin")).unwrap_or(0.0);
    a.duration = elements(n).filter(|c| attr(*c, "begin") != Some("next")).filter_map(|c| time(attr(c, "dur"))).fold(0.0, f64::max);
    a.duration = if a.duration > 0.0 { util::round2(a.duration) } else { 0.5 };
    if attr(n, "repeatCount") == Some("indefinite") {
        a.until = if attr(n, "end") == Some("next") { "click" } else { "slide" }.into();
    } else {
        a.repeat = attr(n, "repeatCount").and_then(|v| v.parse().ok()).unwrap_or(0.0);
    }
    a.reverse = attr(n, "autoReverse") == Some("true");
    a.rewind = attr(n, "fill") == Some("remove");
    let part = |k: &str| attr(n, k).and_then(|v| v.parse::<f64>().ok()).unwrap_or(0.0);
    (a.accel, a.decel) = (part("accelerate"), part("decelerate"));
    if n.tag_name().name() == "iterate" {
        a.by = attr(n, "iterate-type").and_then(|v| v.strip_prefix("by-")).filter(|v| matches!(*v, "word" | "letter")).unwrap_or("").into();
        a.part_delay = time(attr(n, "iterate-interval")).map_or(0.0, |v| util::round2(v / a.duration.max(0.001) * 100.0));
    }
    for c in elements(n) {
        let later = attr(c, "begin") == Some("next");
        let to = attr(c, "to").unwrap_or("");
        let num = to.parse::<f64>().ok();
        match (c.tag_name().name(), attr(c, "attributeName").unwrap_or("")) {
            ("animateColor", "dim") => {
                a.after = "dim".into();
                a.after_color = util::norm_color(to);
            }
            ("animateColor", _) if !later => a.color = util::norm_color(to),
            ("set", "visibility") if to == "hidden" && kind != "exit" => a.after = if later { "hideClick" } else { "hide" }.into(),
            ("animateTransform", _) => {
                if let Some(by) = attr(c, "by").and_then(|v| v.parse().ok()) {
                    a.amount = by;
                } else if let Some((x, y)) = to.split_once(',').and_then(|(x, y)| Some((x.trim().parse::<f64>().ok()?, y.trim().parse::<f64>().ok()?))) {
                    a.amount = util::round2(if x == 1.0 { y } else { x } * 100.0);
                }
            }
            ("set", "opacity") => a.amount = num.map_or(0.0, |v| util::round2((1.0 - v) * 100.0)),
            ("set", "font-family") if a.effect == "changeFont" => a.option = to.to_string(),
            ("animate", "font-size") => a.amount = num.map_or(0.0, |v| util::round2(v * 100.0)),
            _ => {}
        }
    }
    // The effect's own amount need not be said.
    if let Some(fx) = effects::effect(kind, &a.effect).filter(|_| kind == "emphasis") {
        if [fx.scale, fx.turn, fx.opacity, fx.font].contains(&Some(a.amount)) {
            a.amount = 0.0;
        }
    }
    Some((target, a))
}

/// A path with relative commands made absolute, without rounding: its numbers are parts of the slide.
fn exact_path(d: &str) -> String {
    let (mut x, mut y, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
    let mut out = String::new();
    for (c, v) in crate::geom::parse_svg_path(d) {
        let up = c.to_ascii_uppercase();
        if up == 'Z' {
            out.push_str("Z ");
            (x, y) = (sx, sy);
            continue;
        }
        let n = match up {
            'C' => 6,
            'Q' => 4,
            'M' | 'L' => 2,
            _ => continue,
        };
        for (k, p) in v.chunks(n).filter(|p| p.len() == n).enumerate() {
            let (bx, by) = if c.is_ascii_lowercase() { (x, y) } else { (0.0, 0.0) };
            let _ = write!(out, "{} ", if up == 'M' && k > 0 { 'L' } else { up });
            for q in p.chunks(2) {
                (x, y) = (bx + q[0], by + q[1]);
                let _ = write!(out, "{x} {y} ");
            }
            if up == 'M' && k == 0 {
                (sx, sy) = (x, y);
            }
        }
    }
    out
}
