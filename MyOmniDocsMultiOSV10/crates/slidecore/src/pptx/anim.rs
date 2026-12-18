//! Slide animations: the main sequence of p:timing ↔ each element's `anim` list.

use crate::model::*;
use crate::util::{attr, child, children, descendant, Node};
use std::collections::HashMap;
use std::fmt::Write;

/// One effect to write: the shape id, how many paragraphs it has (for by-paragraph builds).
pub struct Target<'a> {
    pub spid: u32,
    pub anim: &'a Anim,
    pub paragraphs: usize,
    pub has_text: bool,
    /// The slide's size in points (motion paths are fractions of it).
    pub slide: (f64, f64),
}

fn preset(kind: &str, effect: &str) -> (u32, &'static str) {
    let class = match kind {
        "emphasis" => "emph",
        "exit" => "exit",
        "path" => "path",
        _ => "entr",
    };
    if class == "path" {
        return (0, "path");
    }
    let id = match (class, effect) {
        ("emph", "spin") => 8,
        ("emph", "grow") => 6,
        ("emph", "pulse") => 26,
        ("emph", _) => 26,
        (_, "appear") => 1,
        (_, "fly") => 2,
        (_, "wipe") => 22,
        (_, "split") => 16,
        (_, "zoom") => 53,
        (_, "float") => 42,
        (_, "bounce") => 26,
        (_, "spin") | (_, "grow") => 31,
        _ => 10,
    };
    (id, class)
}

fn subtype(dir: &str) -> u32 {
    match dir {
        "u" => 1,
        "r" => 2,
        "d" => 4,
        "l" => 8,
        _ => 0,
    }
}

fn dir_of(subtype: u32) -> &'static str {
    match subtype {
        1 => "u",
        2 => "r",
        4 => "d",
        8 => "l",
        _ => "",
    }
}

struct Ids(u32);
impl Ids {
    fn next(&mut self) -> u32 {
        self.0 += 1;
        self.0
    }
}

fn target(spid: u32, para: Option<usize>) -> String {
    match para {
        Some(p) => format!(r#"<p:tgtEl><p:spTgt spid="{spid}"><p:txEl><p:pRg st="{p}" end="{p}"/></p:txEl></p:spTgt></p:tgtEl>"#),
        None => format!(r#"<p:tgtEl><p:spTgt spid="{spid}"/></p:tgtEl>"#),
    }
}

fn set_visibility(ids: &mut Ids, tgt: &str, delay: i64, value: &str) -> String {
    format!(
        r#"<p:set><p:cBhvr><p:cTn id="{}" dur="1" fill="hold"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst></p:cTn>{tgt}<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="{value}"/></p:to></p:set>"#,
        ids.next()
    )
}

fn anim_prop(ids: &mut Ids, tgt: &str, dur: i64, attr_name: &str, from: &str, to: &str) -> String {
    format!(
        r#"<p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>{attr_name}</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="{from}"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="{to}"/></p:val></p:tav></p:tavLst></p:anim>"#,
        ids.next()
    )
}

fn filter_effect(ids: &mut Ids, tgt: &str, dur: i64, transition: &str, filter: &str) -> String {
    format!(r#"<p:animEffect transition="{transition}" filter="{filter}"><p:cBhvr><p:cTn id="{}" dur="{dur}"/>{tgt}</p:cBhvr></p:animEffect>"#, ids.next())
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
            let _ = write!(s, " {}", crate::util::fmt(v / k.max(1.0)));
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
    let mut s = out.into_iter().filter(|c| !c.starts_with('Z')).collect::<Vec<_>>().join(" ");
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

/// The behaviours of one effect.
fn behaviours(ids: &mut Ids, a: &Anim, tgt: &str, dur: i64, slide: (f64, f64)) -> String {
    if a.kind == "path" {
        return format!(
            r#"<p:animMotion origin="layout" path="{}" pathEditMode="relative" ptsTypes=""><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion>"#,
            path_to_ooxml(if a.path.is_empty() { "M0 0 L100 0" } else { &a.path }, slide),
            ids.next()
        );
    }
    let exit = a.kind == "exit";
    let io = if exit { "out" } else { "in" };
    let mut s = String::new();
    if a.kind == "emphasis" {
        match a.effect.as_str() {
            "spin" => {
                let _ = write!(s, r#"<p:animRot by="21600000"><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}<p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot>"#, ids.next());
            }
            "grow" => {
                let _ = write!(s, r#"<p:animScale><p:cBhvr><p:cTn id="{}" dur="{dur}" fill="hold"/>{tgt}</p:cBhvr><p:by x="150000" y="150000"/></p:animScale>"#, ids.next());
            }
            _ => {
                let _ = write!(s, r#"<p:animScale><p:cBhvr><p:cTn id="{}" dur="{}" autoRev="1" fill="hold"/>{tgt}</p:cBhvr><p:by x="110000" y="110000"/></p:animScale>"#, ids.next(), dur / 2);
            }
        }
        return s;
    }
    if !exit {
        s.push_str(&set_visibility(ids, tgt, 0, "visible"));
    }
    let off_from = |dir: &str| match dir {
        "l" => ("0-#ppt_w/2", "#ppt_y"),
        "r" => ("1+#ppt_w/2", "#ppt_y"),
        "u" => ("#ppt_x", "0-#ppt_h/2"),
        _ => ("#ppt_x", "1+#ppt_h/2"),
    };
    match a.effect.as_str() {
        "appear" => {}
        "fly" | "bounce" => {
            let dir = if a.effect == "bounce" && a.dir.is_empty() { "u" } else if a.dir.is_empty() { "d" } else { &a.dir };
            let (x, y) = off_from(dir);
            if exit {
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_x", "ppt_x", &x.replace('#', "")));
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_y", "ppt_y", &y.replace('#', "")));
            } else {
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_x", x, "#ppt_x"));
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_y", y, "#ppt_y"));
            }
        }
        "wipe" => {
            let f = match a.dir.as_str() {
                "l" => "wipe(left)",
                "r" => "wipe(right)",
                "u" => "wipe(up)",
                _ => "wipe(down)",
            };
            s.push_str(&filter_effect(ids, tgt, dur, io, f));
        }
        "split" => s.push_str(&filter_effect(ids, tgt, dur, io, "barn(inVertical)")),
        "zoom" | "grow" | "spin" => {
            if exit {
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_w", "ppt_w", "0"));
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_h", "ppt_h", "0"));
            } else {
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_w", "0", "#ppt_w"));
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_h", "0", "#ppt_h"));
            }
            if a.effect == "spin" {
                s.push_str(&anim_prop(ids, tgt, dur, "style.rotation", if exit { "0" } else { "90" }, if exit { "90" } else { "0" }));
            }
            s.push_str(&filter_effect(ids, tgt, dur, io, "fade"));
        }
        "float" => {
            s.push_str(&filter_effect(ids, tgt, dur, io, "fade"));
            if exit {
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_y", "ppt_y", "ppt_y-.1"));
            } else {
                s.push_str(&anim_prop(ids, tgt, dur, "ppt_y", "#ppt_y+.1", "#ppt_y"));
            }
        }
        _ => s.push_str(&filter_effect(ids, tgt, dur, io, "fade")),
    }
    if exit {
        s.push_str(&set_visibility(ids, tgt, (dur - 1).max(0), "hidden"));
    }
    s
}

struct Effect<'a> {
    slide: (f64, f64),
    spid: u32,
    anim: &'a Anim,
    para: Option<usize>,
    trigger: &'a str,
    has_text: bool,
}

/// `<p:timing>` for a slide's animations (empty when there are none).
pub fn write(targets: &[Target]) -> String {
    let mut list: Vec<&Target> = targets.iter().collect();
    if list.is_empty() {
        return String::new();
    }
    list.sort_by_key(|t| t.anim.order);
    // Expand by-paragraph builds.
    let mut effects: Vec<Effect> = Vec::new();
    for t in list {
        if t.anim.by_paragraph && t.paragraphs > 1 && t.has_text {
            for p in 0..t.paragraphs {
                effects.push(Effect { slide: t.slide, spid: t.spid, anim: t.anim, para: Some(p), trigger: if p == 0 { &t.anim.trigger } else { "click" }, has_text: true });
            }
        } else {
            effects.push(Effect { slide: t.slide, spid: t.spid, anim: t.anim, para: None, trigger: &t.anim.trigger, has_text: t.has_text });
        }
    }
    // Click groups → sequential steps → parallel effects.
    let mut groups: Vec<Vec<Vec<&Effect>>> = Vec::new();
    for e in &effects {
        match e.trigger {
            "with" if !groups.is_empty() => groups.last_mut().unwrap().last_mut().unwrap().push(e),
            "after" if !groups.is_empty() => groups.last_mut().unwrap().push(vec![e]),
            _ => groups.push(vec![vec![e]]),
        }
    }
    let mut ids = Ids(2);
    let mut seq = String::new();
    let mut builds: Vec<(u32, bool)> = Vec::new();
    for (gi, group) in groups.iter().enumerate() {
        let auto = gi == 0 && effects[0].trigger != "click";
        let outer = ids.next();
        let cond = if auto { r#"<p:cond delay="indefinite"/><p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>"# } else { r#"<p:cond delay="indefinite"/>"# };
        let _ = write!(seq, r#"<p:par><p:cTn id="{outer}" fill="hold"><p:stCondLst>{cond}</p:stCondLst><p:childTnLst>"#);
        let mut offset: i64 = 0;
        for (si, step) in group.iter().enumerate() {
            let inner = ids.next();
            let _ = write!(seq, r#"<p:par><p:cTn id="{inner}" fill="hold"><p:stCondLst><p:cond delay="{offset}"/></p:stCondLst><p:childTnLst>"#);
            let mut longest = 0;
            for (ei, e) in step.iter().enumerate() {
                let (preset_id, class) = preset(&e.anim.kind, &e.anim.effect);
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
                let dur = (e.anim.duration.max(0.0) * 1000.0).round() as i64;
                let delay = (e.anim.delay.max(0.0) * 1000.0).round() as i64;
                longest = longest.max(delay + dur.max(1));
                let tgt = target(e.spid, e.para);
                let effect_id = ids.next();
                let sub = if matches!(e.anim.effect.as_str(), "fly" | "wipe" | "bounce") { subtype(if e.anim.dir.is_empty() { "d" } else { &e.anim.dir }) } else { 0 };
                let grp = if e.has_text { r#" grpId="0""# } else { "" };
                let _ = write!(
                    seq,
                    r#"<p:par><p:cTn id="{effect_id}" presetID="{preset_id}" presetClass="{class}" presetSubtype="{sub}" fill="hold"{grp} nodeType="{node}"><p:stCondLst><p:cond delay="{delay}"/></p:stCondLst><p:childTnLst>{}</p:childTnLst></p:cTn></p:par>"#,
                    behaviours(&mut ids, e.anim, &tgt, dur.max(1), e.slide)
                );
                if e.has_text && !builds.iter().any(|b| b.0 == e.spid) {
                    builds.push((e.spid, e.para.is_some()));
                }
            }
            offset += longest;
            seq.push_str("</p:childTnLst></p:cTn></p:par>");
        }
        seq.push_str("</p:childTnLst></p:cTn></p:par>");
    }
    let mut s = format!(
        r#"<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst>{seq}</p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst>"#
    );
    if !builds.is_empty() {
        s.push_str("<p:bldLst>");
        for (spid, by_para) in builds {
            let _ = write!(s, r#"<p:bldP spid="{spid}" grpId="0"{}/>"#, if by_para { r#" build="p""# } else { r#" animBg="1""# });
        }
        s.push_str("</p:bldLst>");
    }
    s.push_str("</p:timing>");
    s
}

// ───────────────────────── reading

fn effect_name(class: &str, id: u32, node: Node) -> &'static str {
    match (class, id) {
        ("emph", 8) => "spin",
        ("emph", 6) => "grow",
        ("emph", _) => "pulse",
        (_, 1) => "appear",
        (_, 2) | (_, 3) | (_, 12) => "fly",
        (_, 22) | (_, 18) => "wipe",
        (_, 16) | (_, 13) => "split",
        (_, 53) | (_, 23) | (_, 21) => "zoom",
        (_, 42) | (_, 47) | (_, 30) => "float",
        (_, 26) | (_, 25) => "bounce",
        (_, 31) | (_, 49) => "spin",
        (_, 55) => "grow",
        (_, 10) | (_, 9) => "fade",
        _ => {
            // Guess from the behaviours.
            if node.descendants().any(|n| n.tag_name().name() == "animEffect" && attr(n, "filter").is_some_and(|f| f.starts_with("wipe"))) {
                "wipe"
            } else {
                "fade"
            }
        }
    }
}

/// Reads the main sequence: (shape id, animation) in play order. `slide` is the slide's size (motion paths).
pub fn read(timing: Node, slide: (f64, f64)) -> Vec<(String, Anim)> {
    let mut out = Vec::new();
    let Some(main) = timing.descendants().find(|n| n.tag_name().name() == "cTn" && attr(*n, "nodeType") == Some("mainSeq")) else { return out };
    let mut order = 0;
    let mut seen_para: HashMap<String, usize> = HashMap::new();
    for ctn in main.descendants().filter(|n| n.tag_name().name() == "cTn" && attr(*n, "presetClass").is_some()) {
        let class = attr(ctn, "presetClass").unwrap_or("entr");
        if !matches!(class, "entr" | "exit" | "emph" | "path") {
            continue;
        }
        let Some(spid) = descendant(ctn, "spTgt").and_then(|t| attr(t, "spid")) else { continue };
        let by_para = descendant(ctn, "pRg").is_some();
        if by_para {
            // A by-paragraph build lists one effect per paragraph: keep the first.
            let count = seen_para.entry(spid.to_string()).or_insert(0);
            *count += 1;
            if *count > 1 {
                if let Some((_, a)) = out.iter_mut().rev().find(|(id, _): &&mut (String, Anim)| id == spid) {
                    a.by_paragraph = true;
                }
                continue;
            }
        }
        let id: u32 = attr(ctn, "presetID").and_then(|v| v.parse().ok()).unwrap_or(10);
        let sub: u32 = attr(ctn, "presetSubtype").and_then(|v| v.parse().ok()).unwrap_or(0);
        let effect = effect_name(class, id, ctn);
        let trigger = match attr(ctn, "nodeType") {
            Some("withEffect") => "with",
            Some("afterEffect") => "after",
            _ => "click",
        };
        let delay = child(ctn, "stCondLst").and_then(|c| child(c, "cond")).and_then(|c| attr(c, "delay")).and_then(|d| d.parse::<f64>().ok()).unwrap_or(0.0) / 1000.0;
        // The longest behaviour is the effect's duration.
        let duration = ctn
            .descendants()
            .filter(|n| n.tag_name().name() == "cTn" && *n != ctn)
            .filter_map(|n| attr(n, "dur").and_then(|d| d.parse::<f64>().ok()))
            .fold(0.0_f64, f64::max)
            / 1000.0;
        let dir = if matches!(effect, "fly" | "wipe" | "bounce") { dir_of(sub) } else { "" };
        let kind = match class {
            "exit" => "exit",
            "emph" => "emphasis",
            "path" => "path",
            _ => "entrance",
        };
        let path = if class == "path" { descendant(ctn, "animMotion").and_then(|m| attr(m, "path")).map(|p| path_from_ooxml(p, slide)).unwrap_or_default() } else { String::new() };
        let effect = if class == "path" { "path" } else { effect };
        out.push((
            spid.to_string(),
            Anim { kind: kind.into(), effect: effect.into(), dir: dir.into(), trigger: trigger.into(), delay, duration: if duration > 0.0 { duration } else { 0.5 }, by_paragraph: false, order, path },
        ));
        order += 1;
    }
    // A build list marks by-paragraph builds too.
    if let Some(bld) = child(timing, "bldLst") {
        for b in children(bld, "bldP") {
            if attr(b, "build") == Some("p") {
                if let Some(spid) = attr(b, "spid") {
                    for (id, a) in out.iter_mut() {
                        if id == spid && seen_para.contains_key(spid) {
                            a.by_paragraph = true;
                        }
                    }
                }
            }
        }
    }
    out
}
