//! The animation timeline of legacy binary presentations: a slide's "___PPT10" programmable tag holds a tree
//! of time nodes (parallel and sequential groups, effects and their behaviours: set, animate, filter, motion,
//! scale, rotation, colour and command) that says the same as the newer files' timing tree, node for node.
//! Writing turns the newer timing (made by `pptx::anim`) into records; reading turns the records back into
//! that timing, which `pptx::anim::read` understands. Entrance, emphasis, exit and motion path effects,
//! triggers, timing, repeats, text built by paragraph, word or letter: everything comes through both ways.

use crate::util::{attr, elements};
use roxmltree::Node;
use std::fmt::Write;

const GROUP: u16 = 0xF144;
const SUB_GROUP: u16 = 0xF145;
const NODE: u16 = 0xF127;
const EVENT: u16 = 0xF125;
const TRIGGER: u16 = 0xF128;
const VALUE: u16 = 0xF129;
const TARGET: u16 = 0xF12A;
const ANIMATE: u16 = 0xF12B;
const COLOR: u16 = 0xF12C;
const FILTER: u16 = 0xF12D;
const MOTION: u16 = 0xF12E;
const ROTATION: u16 = 0xF12F;
const SCALE: u16 = 0xF130;
const SET: u16 = 0xF131;
const COMMAND: u16 = 0xF132;
const TARGET_SETTINGS: u16 = 0xF133;
const ANIMATE_DATA: u16 = 0xF134;
const COLOR_DATA: u16 = 0xF135;
const FILTER_DATA: u16 = 0xF136;
const MOTION_DATA: u16 = 0xF137;
const ROTATION_DATA: u16 = 0xF138;
const SCALE_DATA: u16 = 0xF139;
const SET_DATA: u16 = 0xF13A;
const COMMAND_DATA: u16 = 0xF13B;
const TARGET_ELEMENT: u16 = 0xF13C;
const PROPERTIES: u16 = 0xF13D;
const NAMES: u16 = 0xF13E;
const KEY_POINTS: u16 = 0xF13F;
const ITERATE: u16 = 0xF140;
const ACTION: u16 = 0xF141;
const ATTRIBUTE: u16 = 0xF142;
const KEY_TIME: u16 = 0xF143;
const REFERENCE: u16 = 0x2AFB;
const MAGIC: u16 = 0x2EEB;
const HASH: u16 = 0x2B00;
const BUILD_LIST: u16 = 0x2B02;

// Property ids of a node's or a target's property set.
const P_CONTEXT: u16 = 2;
const P_PATH_EDIT: u16 = 3;
const P_COLOR_SPACE: u16 = 4;
const P_DIRECTION: u16 = 5;
const P_OVERRIDE: u16 = 6;
const P_PRESET: u16 = 9;
const P_SUBTYPE: u16 = 10;
const P_CLASS: u16 = 11;
const P_AFTER: u16 = 13;
const P_EVENT_FILTER: u16 = 17;
const P_GROUP: u16 = 19;
const P_NODE_TYPE: u16 = 20;

const NODE_TYPES: [&str; 9] = ["clickEffect", "withEffect", "afterEffect", "mainSeq", "interactiveSeq", "clickPar", "withGroup", "afterGroup", "tmRoot"];
const CLASSES: [&str; 6] = ["entr", "exit", "emph", "path", "verb", "mediacall"];
const EVENTS: [&str; 11] = ["onBegin", "onEnd", "begin", "end", "onClick", "onDblClick", "onMouseOver", "onMouseOut", "onNext", "onPrev", "onStopAudio"];

// ───────────────────────── records

fn rec(ver: u16, inst: u16, kind: u16, data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len() + 8);
    out.extend((ver | inst << 4).to_le_bytes());
    out.extend(kind.to_le_bytes());
    out.extend((data.len() as u32).to_le_bytes());
    out.extend(data);
    out
}

fn boxed(kind: u16, inst: u16, parts: Vec<Vec<u8>>) -> Vec<u8> {
    rec(0xF, inst, kind, &parts.concat())
}

fn ints(v: &[i32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

/// An attribute value: its id in the header, a type byte, then the value.
fn text_value(inst: u16, s: &str) -> Vec<u8> {
    let mut d = vec![3u8];
    d.extend(s.encode_utf16().chain(std::iter::once(0)).flat_map(|u| u.to_le_bytes()));
    rec(0, inst, ATTRIBUTE, &d)
}
fn int_value(inst: u16, v: i32) -> Vec<u8> {
    let mut d = vec![1u8];
    d.extend(v.to_le_bytes());
    rec(0, inst, ATTRIBUTE, &d)
}
fn byte_value(inst: u16, v: u8) -> Vec<u8> {
    rec(0, inst, ATTRIBUTE, &[0, v])
}

#[derive(Clone, Copy)]
struct R<'a> {
    ver: u16,
    inst: u16,
    kind: u16,
    data: &'a [u8],
}

fn records(d: &[u8]) -> Vec<R<'_>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i + 8 <= d.len() {
        let head = u16::from_le_bytes([d[i], d[i + 1]]);
        let kind = u16::from_le_bytes([d[i + 2], d[i + 3]]);
        let len = u32::from_le_bytes([d[i + 4], d[i + 5], d[i + 6], d[i + 7]]) as usize;
        let end = (i + 8).saturating_add(len).min(d.len());
        out.push(R { ver: head & 0xF, inst: head >> 4, kind, data: &d[i + 8..end] });
        i = end;
    }
    out
}

impl<'a> R<'a> {
    fn kids(&self) -> Vec<R<'a>> {
        if self.ver == 0xF {
            records(self.data)
        } else {
            Vec::new()
        }
    }
    fn i32(&self, at: usize) -> i32 {
        self.data.get(at..at + 4).map_or(0, |b| i32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
    fn f32(&self, at: usize) -> f32 {
        self.data.get(at..at + 4).map_or(0.0, |b| f32::from_le_bytes([b[0], b[1], b[2], b[3]]))
    }
}

/// An attribute value as text (numbers as they are written).
fn value_text(r: &R) -> String {
    match r.data.first() {
        Some(0) => r.data.get(1).map_or(String::new(), u8::to_string),
        Some(1) => r.i32(1).to_string(),
        Some(2) => crate::util::fmt(f64::from(r.f32(1))),
        Some(3) => {
            let units: Vec<u16> = r.data[1..].chunks_exact(2).map(|b| u16::from_le_bytes([b[0], b[1]])).take_while(|u| *u != 0).collect();
            String::from_utf16_lossy(&units)
        }
        _ => String::new(),
    }
}

fn find<'a>(list: &[R<'a>], kind: u16) -> Option<R<'a>> {
    list.iter().find(|r| r.kind == kind).copied()
}

fn props_of(r: Option<R>) -> Vec<(u16, String)> {
    r.map(|p| p.kids().iter().filter(|a| a.kind == ATTRIBUTE).map(|a| (a.inst, value_text(a))).collect()).unwrap_or_default()
}

fn prop(list: &[(u16, String)], id: u16) -> Option<&str> {
    list.iter().find(|p| p.0 == id).map(|p| p.1.as_str())
}

// ───────────────────────── writing: newer timing → records

/// Paragraphs of a shape's text as (first character, length) in the format's text (a paragraph mark counts one).
pub type Chars<'a> = &'a dyn Fn(u32) -> Vec<(u32, u32)>;

/// Where each paragraph of a text starts and how long it is, in the binary format's characters.
pub fn spans(text: &crate::model::TextBody) -> Vec<(u32, u32)> {
    let mut at = 0;
    text.paragraphs
        .iter()
        .map(|p| {
            let len: usize = p.runs.iter().map(|r| r.text.replace("\r\n", "\n").encode_utf16().count()).sum();
            let span = (at, len as u32);
            at += len as u32 + 1;
            span
        })
        .collect()
}

fn num(n: Node, k: &str) -> Option<i64> {
    attr(n, k).and_then(|v| v.parse::<f64>().ok()).map(|v| v as i64)
}

fn ms(v: Option<&str>) -> i32 {
    match v {
        Some("indefinite") | None => -1,
        Some(v) => v.parse::<f64>().map_or(0, |x| x as i32),
    }
}

fn named<'a, 'i>(n: Node<'a, 'i>, name: &str) -> Option<Node<'a, 'i>> {
    elements(n).find(|c| c.tag_name().name() == name)
}

/// What a target element points at: the shape, some of its paragraphs (as characters), its background.
fn reference(tgt: Node, chars: Chars) -> Option<Vec<u8>> {
    let sp = named(tgt, "spTgt")?;
    let spid: i32 = attr(sp, "spid")?.parse().ok()?;
    let (mut mode, mut begin, mut end) = (0, -1, -1);
    if named(sp, "bg").is_some() {
        mode = 6;
    } else if let Some(tx) = named(sp, "txEl") {
        let paras = chars(spid as u32);
        if let Some(r) = named(tx, "pRg") {
            let (st, en) = (num(r, "st").unwrap_or(0) as usize, num(r, "end").unwrap_or(0) as usize);
            if let (Some(a), Some(b)) = (paras.get(st), paras.get(en.max(st))) {
                (mode, begin, end) = (2, a.0 as i32, (b.0 + b.1) as i32);
            }
        } else if let Some(r) = named(tx, "charRg") {
            (mode, begin, end) = (2, num(r, "st").unwrap_or(0) as i32, num(r, "end").unwrap_or(0) as i32);
        }
    }
    Some(boxed(TARGET_ELEMENT, 0, vec![rec(0, 0, REFERENCE, &ints(&[mode, 1, spid, begin, end]))]))
}

fn conditions(list: Option<Node>, inst: u16, chars: Chars) -> Vec<Vec<u8>> {
    let Some(list) = list else { return Vec::new() };
    elements(list)
        .filter(|c| c.tag_name().name() == "cond")
        .map(|c| {
            let evt = attr(c, "evt").and_then(|e| EVENTS.iter().position(|x| *x == e)).map_or(0, |i| i as i32 + 1);
            let tn = named(c, "tn").and_then(|t| num(t, "val"));
            let tgt = named(c, "tgtEl");
            let object = if tn.is_some() {
                2
            } else if tgt.is_some_and(|t| named(t, "spTgt").is_some()) {
                3
            } else if tgt.is_some() {
                1
            } else {
                0
            };
            let mut parts = vec![rec(0, 0, TRIGGER, &ints(&[object, evt, tn.unwrap_or(0) as i32, ms(attr(c, "delay"))]))];
            parts.extend(tgt.and_then(|t| reference(t, chars)));
            boxed(EVENT, inst, parts)
        })
        .collect()
}

/// A time node: its own atom, properties, conditions, values and iteration (and the sequence's action).
fn head(ctn: Node, group: i32, node_type: i32, seq: Option<Node>, chars: Chars) -> Vec<Vec<u8>> {
    let restart = match attr(ctn, "restart") {
        Some("always") => 1,
        Some("whenNotActive") => 2,
        Some("never") => 3,
        _ => 0,
    };
    let fill = match attr(ctn, "fill") {
        Some("remove") => 1,
        Some("freeze") => 2,
        Some("hold") => 3,
        Some("transition") => 4,
        _ => 0,
    };
    let mut out = vec![rec(0, 0, NODE, &ints(&[0, restart, group, fill, 0, 0, ms(attr(ctn, "dur")), node_type]))];
    let mut props = Vec::new();
    if let Some(i) = attr(ctn, "nodeType").and_then(|t| NODE_TYPES.iter().position(|x| *x == t)) {
        props.push(int_value(P_NODE_TYPE, i as i32 + 1));
    }
    if let Some(v) = num(ctn, "presetID") {
        props.push(int_value(P_PRESET, v as i32));
    }
    if let Some(v) = num(ctn, "presetSubtype") {
        props.push(int_value(P_SUBTYPE, v as i32));
    }
    if let Some(i) = attr(ctn, "presetClass").and_then(|t| CLASSES.iter().position(|x| *x == t)) {
        props.push(int_value(P_CLASS, i as i32 + 1));
    }
    if matches!(attr(ctn, "afterEffect"), Some("1" | "true")) {
        props.push(byte_value(P_AFTER, 1));
    }
    if let Some(v) = num(ctn, "grpId") {
        props.push(int_value(P_GROUP, v as i32));
    }
    if let Some(v) = attr(ctn, "evtFilter") {
        props.push(text_value(P_EVENT_FILTER, v));
    }
    if !props.is_empty() {
        out.push(boxed(PROPERTIES, 0, props));
    }
    if let Some(seq) = seq {
        let next = i32::from(attr(seq, "nextAc") == Some("seek"));
        let sync = i32::from(named(ctn, "endSync").is_some());
        out.push(rec(0, 0, ACTION, &ints(&[i32::from(attr(seq, "concurrent") == Some("1")), next, sync, 0, 3])));
    }
    out.extend(conditions(named(ctn, "stCondLst"), 1, chars));
    out.extend(conditions(named(ctn, "endCondLst"), 2, chars));
    if let Some(seq) = seq {
        out.extend(conditions(named(seq, "nextCondLst"), 3, chars));
        out.extend(conditions(named(seq, "prevCondLst"), 4, chars));
    }
    let value = |kind: u32, v: &[u8]| {
        let mut d = kind.to_le_bytes().to_vec();
        d.extend(v);
        rec(0, 0, VALUE, &d)
    };
    match attr(ctn, "repeatCount") {
        Some("indefinite") => out.push(value(0, &f32::MAX.to_le_bytes())),
        Some(v) => {
            if let Ok(n) = v.parse::<f32>() {
                out.push(value(0, &(n / 1000.0).to_le_bytes()));
            }
        }
        None => {}
    }
    for (k, name) in [(3u32, "accel"), (4, "decel")] {
        if let Some(v) = num(ctn, name).filter(|v| *v != 0) {
            out.push(value(k, &(v as f32 / 100_000.0).to_le_bytes()));
        }
    }
    if matches!(attr(ctn, "autoRev"), Some("1" | "true")) {
        out.push(value(5, &1u32.to_le_bytes()));
    }
    if let Some(it) = named(ctn, "iterate") {
        let unit = match attr(it, "type") {
            Some("wd") => 1,
            Some("lt") => 2,
            _ => 0,
        };
        let (percent, v) = match (named(it, "tmPct"), named(it, "tmAbs")) {
            (Some(p), _) => (1, num(p, "val").unwrap_or(10_000) as f32 / 1000.0),
            (_, Some(a)) => (0, ms(attr(a, "val")) as f32),
            _ => (1, 10.0),
        };
        let mut d = v.to_le_bytes().to_vec();
        d.extend(ints(&[unit, percent, i32::from(matches!(attr(it, "backwards"), Some("1" | "true"))), 0xe]));
        out.push(rec(0, 0, ITERATE, &d));
    }
    out
}

/// The behaviour's target: how it adds up, the attributes it changes, its context and the element.
fn target(bhvr: Node, chars: Chars, extra: Vec<Vec<u8>>) -> Vec<u8> {
    let names: Vec<String> = named(bhvr, "attrNameLst").map(|l| elements(l).map(crate::util::all_text).collect()).unwrap_or_default();
    let additive = match attr(bhvr, "additive") {
        Some("sum") => 1,
        Some("repl") => 2,
        Some("mult") => 3,
        Some("none") => 4,
        _ => 0,
    };
    let bits = if names.is_empty() { 0 } else { 4 } | i32::from(additive != 0);
    let mut parts = vec![rec(0, 0, TARGET_SETTINGS, &ints(&[bits, additive, i32::from(attr(bhvr, "accumulate") == Some("always")), 0]))];
    if !names.is_empty() {
        parts.push(boxed(NAMES, 1, names.iter().map(|n| text_value(0, n)).collect()));
    }
    let mut props = extra;
    if let Some(v) = attr(bhvr, "rctx") {
        props.push(text_value(P_CONTEXT, v));
    }
    if let Some(v) = attr(bhvr, "override") {
        props.push(int_value(P_OVERRIDE, i32::from(v == "childStyle")));
    }
    if !props.is_empty() {
        parts.push(boxed(PROPERTIES, 0, props));
    }
    if let Some(t) = named(bhvr, "tgtEl").and_then(|t| reference(t, chars)) {
        parts.push(t);
    }
    boxed(TARGET, 0, parts)
}

fn value_of(n: Option<Node>) -> Option<String> {
    let v = n.and_then(|n| elements(n).next())?;
    match v.tag_name().name() {
        "strVal" | "intVal" | "fltVal" | "boolVal" => attr(v, "val").map(String::from),
        _ => None,
    }
}

fn color(n: Option<Node>) -> [i32; 4] {
    let Some(c) = n.and_then(|n| elements(n).next()) else { return [0; 4] };
    match c.tag_name().name() {
        "hsl" => {
            let k = |a: &str| num(c, a).unwrap_or(0) as f64;
            [1, (k("h") / 60_000.0 * 255.0 / 360.0).round() as i32, (k("s") / 100_000.0 * 255.0).round() as i32, (k("l") / 100_000.0 * 255.0).round() as i32]
        }
        _ => {
            let hex = attr(c, "val").filter(|v| v.len() == 6).unwrap_or("000000");
            let p = |i: usize| i32::from_str_radix(&hex[i..i + 2], 16).unwrap_or(0);
            [0, p(0), p(2), p(4)]
        }
    }
}

fn floats(v: &[f32]) -> Vec<u8> {
    v.iter().flat_map(|x| x.to_le_bytes()).collect()
}

/// One behaviour (set, animate, filter, motion, scale, rotation, colour, command) as its node.
fn behaviour(n: Node, outer: u16, chars: Chars) -> Option<Vec<u8>> {
    let bhvr = named(n, "cBhvr")?;
    let ctn = named(bhvr, "cTn")?;
    let name = n.tag_name().name();
    let pt = |a: Option<Node>, k: &str| a.and_then(|a| num(a, k)).map(|v| v as f32 / 1000.0);
    let (kind, body, filter) = match name {
        "set" => (SET, vec![rec(0, 0, SET_DATA, &ints(&[1, 1]))].into_iter().chain(value_of(named(n, "to")).map(|v| text_value(1, &v))).collect::<Vec<_>>(), false),
        "anim" => {
            let calc = match attr(n, "calcmode") {
                Some("discrete") => 0,
                Some("fmla") => 2,
                _ => 1,
            };
            let kind = match attr(n, "valueType") {
                Some("num") => 1,
                Some("clr") => 2,
                _ => 0,
            };
            let (by, from, to) = (attr(n, "by"), attr(n, "from"), attr(n, "to"));
            let bits = 0x38 | i32::from(by.is_some()) | i32::from(from.is_some()) << 1 | i32::from(to.is_some()) << 2;
            let mut b = vec![rec(0, 0, ANIMATE_DATA, &ints(&[calc, bits, kind]))];
            for (i, v) in [(1, by), (2, from), (3, to)] {
                if let Some(v) = v {
                    b.push(text_value(i, v));
                }
            }
            if let Some(list) = named(n, "tavLst") {
                let mut keys = Vec::new();
                for tav in elements(list).filter(|t| t.tag_name().name() == "tav") {
                    keys.push(rec(0, 0, KEY_TIME, &ints(&[attr(tav, "tm").map_or(0, |t| t.parse::<f64>().map_or(0, |v| (v / 100.0) as i32))])));
                    keys.push(text_value(0, &value_of(named(tav, "val")).unwrap_or_default()));
                    if let Some(f) = attr(tav, "fmla") {
                        keys.push(text_value(1, f));
                    }
                }
                b.push(boxed(KEY_POINTS, 0, keys));
            }
            (ANIMATE, b, false)
        }
        "animEffect" => {
            let way = match attr(n, "transition") {
                Some("out") => 1,
                Some("none") => 2,
                _ => 0,
            };
            let mut b = vec![rec(0, 0, FILTER_DATA, &ints(&[3, way]))];
            if let Some(f) = attr(n, "filter") {
                b.push(text_value(1, f));
            }
            if let Some(p) = attr(n, "prLst") {
                b.push(text_value(2, p));
            }
            (FILTER, b, true)
        }
        "animMotion" => {
            let (by, from, to) = (named(n, "by"), named(n, "from"), named(n, "to"));
            let bits = i32::from(by.is_some()) | i32::from(from.is_some()) << 1 | i32::from(to.is_some()) << 2;
            let xy = |a: Option<Node>| [pt(a, "x").unwrap_or(0.0), pt(a, "y").unwrap_or(0.0)];
            let mut d = ints(&[bits]);
            d.extend(floats(&[xy(by), xy(from), xy(to)].concat()));
            d.extend(ints(&[if attr(n, "origin") == Some("parent") { 1 } else { 2 }]));
            let mut b = vec![rec(0, 0, MOTION_DATA, &d)];
            if let Some(p) = attr(n, "path") {
                b.push(text_value(1, p));
            }
            if let Some(m) = attr(n, "pathEditMode") {
                b.push(text_value(P_PATH_EDIT, m));
            }
            (MOTION, b, false)
        }
        "animScale" => {
            let (by, from, to) = (named(n, "by"), named(n, "from"), named(n, "to"));
            let bits = i32::from(by.is_some()) | i32::from(from.is_some()) << 1 | i32::from(to.is_some()) << 2;
            let xy = |a: Option<Node>| [pt(a, "x").unwrap_or(100.0), pt(a, "y").unwrap_or(100.0)];
            let mut d = ints(&[bits]);
            d.extend(floats(&[xy(by), xy(from), xy(to)].concat()));
            d.extend(ints(&[i32::from(matches!(attr(n, "zoomContents"), Some("1" | "true")))]));
            (SCALE, vec![rec(0, 0, SCALE_DATA, &d)], false)
        }
        "animRot" => {
            let deg = |k: &str| num(n, k).map(|v| v as f32 / 60_000.0);
            let bits = i32::from(deg("by").is_some()) | i32::from(deg("from").is_some()) << 1 | i32::from(deg("to").is_some()) << 2;
            let mut d = ints(&[bits]);
            d.extend(floats(&[deg("by").unwrap_or(0.0), deg("from").unwrap_or(0.0), deg("to").unwrap_or(0.0)]));
            d.extend(ints(&[0]));
            (ROTATION, vec![rec(0, 0, ROTATION_DATA, &d)], false)
        }
        "animClr" => {
            let (by, from, to) = (named(n, "by"), named(n, "from"), named(n, "to"));
            let bits = i32::from(by.is_some()) | i32::from(from.is_some()) << 1 | i32::from(to.is_some()) << 2;
            let mut d = ints(&[bits]);
            for c in [by, from, to] {
                d.extend(ints(&color(c)));
            }
            (COLOR, vec![rec(0, 0, COLOR_DATA, &d)], false)
        }
        "cmd" => {
            let t = match attr(n, "type") {
                Some("evt") => 0,
                Some("verb") => 2,
                _ => 1,
            };
            let mut b = vec![rec(0, 0, COMMAND_DATA, &ints(&[3, t]))];
            if let Some(c) = attr(n, "cmd") {
                b.push(text_value(1, c));
            }
            (COMMAND, b, false)
        }
        _ => return None,
    };
    let mut extra = Vec::new();
    if name == "animClr" {
        extra.push(int_value(P_COLOR_SPACE, i32::from(attr(n, "clrSpc") == Some("hsl"))));
        extra.push(int_value(P_DIRECTION, i32::from(attr(n, "dir") == Some("ccw"))));
    }
    let mut body = body;
    body.push(target(bhvr, chars, extra));
    let mut parts = head(ctn, 3, if filter { 24 } else { 25 }, None, chars);
    parts.push(boxed(kind, 0, body));
    Some(boxed(outer, 1, parts))
}

/// A group (par, seq or excl) with what it holds.
fn group(n: Node, kind: u16, chars: Chars) -> Option<Vec<u8>> {
    let ctn = named(n, "cTn")?;
    let seq = (n.tag_name().name() == "seq").then_some(n);
    let node_type = match attr(ctn, "nodeType") {
        Some("tmRoot") => 0x12,
        Some("mainSeq") => 0x18,
        _ => 1,
    };
    let mut parts = head(ctn, i32::from(seq.is_some()), node_type, seq, chars);
    for (list, k) in [("childTnLst", GROUP), ("subTnLst", SUB_GROUP)] {
        for c in named(ctn, list).into_iter().flat_map(elements) {
            parts.extend(node(c, k, chars));
        }
    }
    Some(boxed(kind, 1, parts))
}

fn node(n: Node, kind: u16, chars: Chars) -> Option<Vec<u8>> {
    match n.tag_name().name() {
        "par" | "seq" | "excl" => group(n, kind, chars),
        _ => behaviour(n, kind, chars),
    }
}

/// The records of a "___PPT10" tag's data for a slide's timing (the newer form, as `pptx::anim::write` makes it).
pub fn write(timing_xml: &str, chars: Chars) -> Option<Vec<u8>> {
    if timing_xml.is_empty() {
        return None;
    }
    let wrapped = format!(
        r#"<w xmlns:p="{}" xmlns:a="{}" xmlns:r="{}" xmlns:p14="{}" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">{timing_xml}</w>"#,
        crate::pptx::NS_P,
        crate::pptx::NS_A,
        crate::pptx::NS_R,
        crate::pptx::NS_P14
    );
    let doc = roxmltree::Document::parse(&wrapped).ok()?;
    // (Bookmarks are the newer programs' own: the timing without them.)
    let timing = doc.descendants().find(|n| n.tag_name().name() == "Fallback").and_then(|f| f.descendants().find(|n| n.tag_name().name() == "timing")).or_else(|| doc.descendants().find(|n| n.tag_name().name() == "timing"))?;
    let root = named(timing, "tnLst").and_then(|l| elements(l).next())?;
    let tree = node(root, GROUP, chars)?;
    let mut out = rec(0, 0, MAGIC, &ints(&[0x01c4_5df9, 0xe147_1b30_u32 as i32]));
    out.extend(rec(0, 0, HASH, &ints(&[0])));
    out.extend(tree);
    out.extend(boxed(BUILD_LIST, 0, Vec::new()));
    Some(out)
}

// ───────────────────────── reading: records → newer timing

fn target_xml(r: Option<R>, chars: Chars) -> String {
    let Some(r) = r.and_then(|t| find(&t.kids(), REFERENCE)) else { return String::new() };
    let (mode, kind, id, begin, end) = (r.i32(0), r.i32(4), r.i32(8), r.i32(12), r.i32(16));
    if kind != 1 {
        return String::new();
    }
    let inner = match mode {
        6 => "<p:bg/>".to_string(),
        2 if begin >= 0 => {
            let paras = chars(id as u32);
            let at = |c: i32| paras.iter().position(|p| (c as u32) < p.0 + p.1.max(1)).unwrap_or(paras.len().saturating_sub(1));
            if paras.is_empty() {
                format!(r#"<p:txEl><p:charRg st="{begin}" end="{end}"/></p:txEl>"#)
            } else {
                format!(r#"<p:txEl><p:pRg st="{}" end="{}"/></p:txEl>"#, at(begin), at((end - 1).max(begin)))
            }
        }
        _ => String::new(),
    };
    if inner.is_empty() {
        format!(r#"<p:tgtEl><p:spTgt spid="{id}"/></p:tgtEl>"#)
    } else {
        format!(r#"<p:tgtEl><p:spTgt spid="{id}">{inner}</p:spTgt></p:tgtEl>"#)
    }
}

fn conds_xml(list: &[R], inst: u16, tag: &str, chars: Chars) -> String {
    let mut s = String::new();
    for e in list.iter().filter(|r| r.kind == EVENT && r.inst == inst) {
        let k = e.kids();
        let Some(t) = find(&k, TRIGGER) else { continue };
        let (object, evt, tn, delay) = (t.i32(0), t.i32(4), t.i32(8), t.i32(12));
        let _ = write!(s, "<p:cond");
        if let Some(name) = usize::try_from(evt).ok().and_then(|e| e.checked_sub(1)).and_then(|e| EVENTS.get(e)) {
            let _ = write!(s, r#" evt="{name}""#);
        }
        let _ = write!(s, r#" delay="{}""#, if delay < 0 { "indefinite".to_string() } else { delay.to_string() });
        let inner = match object {
            2 => format!(r#"<p:tn val="{tn}"/>"#),
            3 => target_xml(find(&k, TARGET_ELEMENT), chars),
            1 => "<p:tgtEl><p:sldTgt/></p:tgtEl>".to_string(),
            _ => String::new(),
        };
        if inner.is_empty() {
            s.push_str("/>");
        } else {
            let _ = write!(s, ">{inner}</p:cond>");
        }
    }
    if s.is_empty() {
        s
    } else {
        format!("<p:{tag}>{s}</p:{tag}>")
    }
}

/// A node's cTn: its attributes, conditions, iteration and children.
fn ctn_xml(kids: &[R], ids: &mut u32, inner_children: &str, chars: Chars) -> String {
    let atom = find(kids, NODE);
    let props = props_of(find(kids, PROPERTIES));
    *ids += 1;
    let mut s = format!(r#"<p:cTn id="{ids}""#);
    if let Some(a) = atom {
        let (restart, fill, dur) = (a.i32(4), a.i32(12), a.i32(24));
        if let Some(r) = ["", "always", "whenNotActive", "never"].get(restart.max(0) as usize).filter(|r| !r.is_empty()) {
            let _ = write!(s, r#" restart="{r}""#);
        }
        if let Some(f) = ["", "remove", "freeze", "hold", "transition"].get(fill.max(0) as usize).filter(|f| !f.is_empty()) {
            let _ = write!(s, r#" fill="{f}""#);
        }
        let _ = write!(s, r#" dur="{}""#, if dur < 0 { "indefinite".to_string() } else { dur.to_string() });
    }
    let pick = |id: u16, names: &[&str]| prop(&props, id).and_then(|v| v.parse::<usize>().ok()).and_then(|v| v.checked_sub(1)).and_then(|v| names.get(v).map(|x| x.to_string()));
    if let Some(v) = pick(P_CLASS, &CLASSES) {
        let _ = write!(s, r#" presetClass="{v}""#);
    }
    for (id, name) in [(P_PRESET, "presetID"), (P_SUBTYPE, "presetSubtype"), (P_GROUP, "grpId")] {
        if let Some(v) = prop(&props, id) {
            let _ = write!(s, r#" {name}="{v}""#);
        }
    }
    if let Some(v) = pick(P_NODE_TYPE, &NODE_TYPES) {
        let _ = write!(s, r#" nodeType="{v}""#);
    }
    if prop(&props, P_AFTER).is_some_and(|v| v != "0") {
        s.push_str(r#" afterEffect="1""#);
    }
    if let Some(v) = prop(&props, P_EVENT_FILTER) {
        let _ = write!(s, r#" evtFilter="{}""#, crate::util::esc(v));
    }
    for v in kids.iter().filter(|r| r.kind == VALUE) {
        let f = f64::from(v.f32(4));
        match v.i32(0) {
            0 if f >= f64::from(f32::MAX) * 0.99 => s.push_str(r#" repeatCount="indefinite""#),
            0 => {
                let _ = write!(s, r#" repeatCount="{}""#, (f * 1000.0).round() as i64);
            }
            3 => {
                let _ = write!(s, r#" accel="{}""#, (f * 100_000.0).round() as i64);
            }
            4 => {
                let _ = write!(s, r#" decel="{}""#, (f * 100_000.0).round() as i64);
            }
            5 if v.i32(4) != 0 => s.push_str(r#" autoRev="1""#),
            _ => {}
        }
    }
    s.push('>');
    s.push_str(&conds_xml(kids, 1, "stCondLst", chars));
    s.push_str(&conds_xml(kids, 2, "endCondLst", chars));
    if find(kids, ACTION).is_some_and(|a| a.i32(8) == 1) {
        s.push_str(r#"<p:endSync evt="end" delay="0"><p:rtn val="all"/></p:endSync>"#);
    }
    if let Some(it) = find(kids, ITERATE) {
        let unit = ["el", "wd", "lt"].get(it.i32(4).clamp(0, 2) as usize).copied().unwrap_or("el");
        let v = f64::from(it.f32(0));
        let back = if it.i32(12) == 1 { r#" backwards="1""# } else { "" };
        if it.i32(8) == 0 {
            let _ = write!(s, r#"<p:iterate type="{unit}"{back}><p:tmAbs val="{}"/></p:iterate>"#, v.round() as i64);
        } else {
            let _ = write!(s, r#"<p:iterate type="{unit}"{back}><p:tmPct val="{}"/></p:iterate>"#, (v * 1000.0).round() as i64);
        }
    }
    s.push_str(inner_children);
    s.push_str("</p:cTn>");
    s
}

fn bhvr_xml(kids: &[R], ids: &mut u32, chars: Chars, t: Option<R>) -> String {
    let tk = t.map(|t| t.kids()).unwrap_or_default();
    let props = props_of(find(&tk, PROPERTIES));
    let mut s = String::from("<p:cBhvr");
    if let Some(set) = find(&tk, TARGET_SETTINGS) {
        if let Some(a) = ["", "sum", "repl", "mult", "none"].get(set.i32(4).max(0) as usize).filter(|a| !a.is_empty()) {
            let _ = write!(s, r#" additive="{a}""#);
        }
        if set.i32(8) == 1 {
            s.push_str(r#" accumulate="always""#);
        }
    }
    if let Some(v) = prop(&props, P_CONTEXT) {
        let _ = write!(s, r#" rctx="{}""#, crate::util::esc(v));
    }
    if let Some(v) = prop(&props, P_OVERRIDE) {
        let _ = write!(s, r#" override="{}""#, if v == "1" { "childStyle" } else { "normal" });
    }
    s.push('>');
    s.push_str(&ctn_xml(kids, ids, "", chars));
    s.push_str(&target_xml(find(&tk, TARGET_ELEMENT), chars));
    if let Some(names) = find(&tk, NAMES) {
        s.push_str("<p:attrNameLst>");
        for n in names.kids().iter().filter(|r| r.kind == ATTRIBUTE) {
            let _ = write!(s, "<p:attrName>{}</p:attrName>", crate::util::esc(&value_text(n)));
        }
        s.push_str("</p:attrNameLst>");
    }
    s.push_str("</p:cBhvr>");
    s
}

fn str_val(v: &str) -> String {
    format!(r#"<p:strVal val="{}"/>"#, crate::util::esc(v))
}

fn behaviour_xml(kids: &[R], ids: &mut u32, chars: Chars) -> Option<String> {
    let b = kids.iter().find(|r| (ANIMATE..=COMMAND).contains(&r.kind))?;
    let bk = b.kids();
    let t = find(&bk, TARGET);
    let attrs: Vec<(u16, String)> = bk.iter().filter(|r| r.kind == ATTRIBUTE).map(|r| (r.inst, value_text(r))).collect();
    let a = |i: u16| prop(&attrs, i).map(crate::util::esc);
    let cb = bhvr_xml(kids, ids, chars, t);
    let pt = |v: f32| (f64::from(v) * 1000.0).round() as i64;
    Some(match b.kind {
        SET => format!("<p:set>{cb}{}</p:set>", a(1).map(|v| format!("<p:to>{}</p:to>", str_val(&v))).unwrap_or_default()),
        ANIMATE => {
            let d = find(&bk, ANIMATE_DATA);
            let calc = ["discrete", "lin", "fmla"].get(d.map_or(1, |d| d.i32(0)).clamp(0, 2) as usize).copied().unwrap_or("lin");
            let kind = ["str", "num", "clr"].get(d.map_or(1, |d| d.i32(8)).clamp(0, 2) as usize).copied().unwrap_or("num");
            let mut s = format!(r#"<p:anim calcmode="{calc}" valueType="{kind}""#);
            for (i, n) in [(1, "by"), (2, "from"), (3, "to")] {
                if let Some(v) = a(i) {
                    let _ = write!(s, r#" {n}="{v}""#);
                }
            }
            let _ = write!(s, ">{cb}");
            if let Some(k) = find(&bk, KEY_POINTS) {
                s.push_str("<p:tavLst>");
                let list = k.kids();
                let mut i = 0;
                while i < list.len() {
                    if list[i].kind != KEY_TIME {
                        i += 1;
                        continue;
                    }
                    let tm = list[i].i32(0) * 100;
                    let (mut value, mut formula) = (String::new(), None);
                    i += 1;
                    while i < list.len() && list[i].kind == ATTRIBUTE {
                        if list[i].inst == 1 {
                            formula = Some(value_text(&list[i]));
                        } else {
                            value = value_text(&list[i]);
                        }
                        i += 1;
                    }
                    let f = formula.map(|f| format!(r#" fmla="{}""#, crate::util::esc(&f))).unwrap_or_default();
                    let _ = write!(s, r#"<p:tav tm="{tm}"{f}><p:val>{}</p:val></p:tav>"#, str_val(&value));
                }
                s.push_str("</p:tavLst>");
            }
            s.push_str("</p:anim>");
            s
        }
        FILTER => {
            let way = ["in", "out", "none"].get(find(&bk, FILTER_DATA).map_or(0, |d| d.i32(4)).clamp(0, 2) as usize).copied().unwrap_or("in");
            format!(r#"<p:animEffect transition="{way}"{}{}>{cb}</p:animEffect>"#, a(1).map(|f| format!(r#" filter="{f}""#)).unwrap_or_default(), a(2).map(|f| format!(r#" prLst="{f}""#)).unwrap_or_default())
        }
        MOTION => {
            let d = find(&bk, MOTION_DATA);
            let bits = d.map_or(0, |d| d.i32(0));
            let origin = if d.is_some_and(|d| d.i32(28) == 1) { "parent" } else { "layout" };
            let mut s = format!(r#"<p:animMotion origin="{origin}""#);
            if let Some(p) = a(1) {
                let _ = write!(s, r#" path="{p}""#);
            }
            let _ = write!(s, r#" pathEditMode="{}" ptsTypes="">{cb}"#, a(P_PATH_EDIT).unwrap_or_else(|| "relative".into()));
            for (bit, name, at) in [(1, "by", 4), (2, "from", 12), (4, "to", 20)] {
                if let Some(d) = d.filter(|_| bits & bit != 0) {
                    let _ = write!(s, r#"<p:{name} x="{}" y="{}"/>"#, pt(d.f32(at)), pt(d.f32(at + 4)));
                }
            }
            s.push_str("</p:animMotion>");
            s
        }
        SCALE => {
            let d = find(&bk, SCALE_DATA);
            let bits = d.map_or(0, |d| d.i32(0));
            let mut s = format!(r#"<p:animScale{}>{cb}"#, if d.is_some_and(|d| d.i32(28) != 0) { r#" zoomContents="1""# } else { "" });
            for (bit, name, at) in [(1, "by", 4), (2, "from", 12), (4, "to", 20)] {
                if let Some(d) = d.filter(|_| bits & bit != 0) {
                    let _ = write!(s, r#"<p:{name} x="{}" y="{}"/>"#, pt(d.f32(at)), pt(d.f32(at + 4)));
                }
            }
            s.push_str("</p:animScale>");
            s
        }
        ROTATION => {
            let d = find(&bk, ROTATION_DATA);
            let bits = d.map_or(0, |d| d.i32(0));
            let mut s = String::from("<p:animRot");
            for (bit, name, at) in [(1, "by", 4), (2, "from", 8), (4, "to", 12)] {
                if let Some(d) = d.filter(|_| bits & bit != 0) {
                    let _ = write!(s, r#" {name}="{}""#, (f64::from(d.f32(at)) * 60_000.0).round() as i64);
                }
            }
            let _ = write!(s, ">{cb}</p:animRot>");
            s
        }
        COLOR => {
            let tp = props_of(t.and_then(|t| find(&t.kids(), PROPERTIES)));
            let space = if prop(&tp, P_COLOR_SPACE) == Some("1") { "hsl" } else { "rgb" };
            let dir = if prop(&tp, P_DIRECTION) == Some("1") { "ccw" } else { "cw" };
            let d = find(&bk, COLOR_DATA);
            let bits = d.map_or(0, |d| d.i32(0));
            let mut s = format!(r#"<p:animClr clrSpc="{space}" dir="{dir}">{cb}"#);
            for (bit, name, at) in [(1, "by", 4), (2, "from", 20), (4, "to", 36)] {
                let Some(d) = d.filter(|_| bits & bit != 0) else { continue };
                let (mode, x, y, z) = (d.i32(at), d.i32(at + 4), d.i32(at + 8), d.i32(at + 12));
                let c = if mode == 1 {
                    format!(r#"<p:hsl h="{}" s="{}" l="{}"/>"#, (f64::from(x) * 360.0 / 255.0 * 60_000.0).round() as i64, (f64::from(y) / 255.0 * 100_000.0).round() as i64, (f64::from(z) / 255.0 * 100_000.0).round() as i64)
                } else {
                    format!(r#"<a:srgbClr val="{:02X}{:02X}{:02X}"/>"#, x.clamp(0, 255), y.clamp(0, 255), z.clamp(0, 255))
                };
                let _ = write!(s, "<p:{name}>{c}</p:{name}>");
            }
            s.push_str("</p:animClr>");
            s
        }
        COMMAND => {
            let t = ["evt", "call", "verb"].get(find(&bk, COMMAND_DATA).map_or(1, |d| d.i32(4)).clamp(0, 2) as usize).copied().unwrap_or("call");
            format!(r#"<p:cmd type="{t}" cmd="{}">{cb}</p:cmd>"#, a(1).unwrap_or_default())
        }
        _ => return None,
    })
}

fn node_xml(r: &R, ids: &mut u32, chars: Chars) -> String {
    let kids = r.kids();
    let group = find(&kids, NODE).map_or(0, |n| n.i32(8));
    if group == 3 {
        return behaviour_xml(&kids, ids, chars).unwrap_or_default();
    }
    if group == 4 {
        return String::new();
    }
    let children: String = kids.iter().filter(|k| k.kind == GROUP).map(|k| node_xml(k, ids, chars)).collect();
    let subs: String = kids.iter().filter(|k| k.kind == SUB_GROUP).map(|k| node_xml(k, ids, chars)).collect();
    let mut inner = String::new();
    if !children.is_empty() {
        let _ = write!(inner, "<p:childTnLst>{children}</p:childTnLst>");
    }
    if !subs.is_empty() {
        let _ = write!(inner, "<p:subTnLst>{subs}</p:subTnLst>");
    }
    let ctn = ctn_xml(&kids, ids, &inner, chars);
    if group == 1 {
        let action = find(&kids, ACTION);
        let mut s = format!(r#"<p:seq concurrent="{}" nextAc="{}">{ctn}"#, action.map_or(1, |a| a.i32(0)), if action.map_or(1, |a| a.i32(4)) == 1 { "seek" } else { "none" });
        s.push_str(&conds_xml(&kids, 4, "prevCondLst", chars));
        s.push_str(&conds_xml(&kids, 3, "nextCondLst", chars));
        s.push_str("</p:seq>");
        s
    } else {
        format!("<p:par>{ctn}</p:par>")
    }
}

/// The newer form of the timing in a "___PPT10" tag's data (None when it has none).
pub fn read(blob: &[u8], chars: Chars) -> Option<String> {
    let list = records(blob);
    let root = find(&list, GROUP)?;
    let mut ids = 0;
    let tree = node_xml(&root, &mut ids, chars);
    (!tree.is_empty()).then(|| {
        format!(
            r#"<p:timing xmlns:p="{}" xmlns:a="{}" xmlns:p14="{}"><p:tnLst>{tree}</p:tnLst></p:timing>"#,
            crate::pptx::NS_P,
            crate::pptx::NS_A,
            crate::pptx::NS_P14
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_timing_comes_back_node_for_node() {
        let xml = r##"<p:timing><p:tnLst><p:par><p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot"><p:childTnLst><p:seq concurrent="1" nextAc="seek"><p:cTn id="2" dur="indefinite" nodeType="mainSeq"><p:childTnLst><p:par><p:cTn id="3" fill="hold"><p:stCondLst><p:cond delay="indefinite"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="4" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst><p:childTnLst><p:par><p:cTn id="5" presetID="2" presetClass="entr" presetSubtype="8" fill="hold" grpId="0" nodeType="clickEffect" accel="50000" repeatCount="2000"><p:stCondLst><p:cond delay="250"/></p:stCondLst><p:iterate type="lt"><p:tmPct val="10000"/></p:iterate><p:childTnLst><p:set><p:cBhvr><p:cTn id="6" dur="1" fill="hold"><p:stCondLst><p:cond delay="0"/></p:stCondLst></p:cTn><p:tgtEl><p:spTgt spid="4"><p:txEl><p:pRg st="1" end="1"/></p:txEl></p:spTgt></p:tgtEl><p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst></p:cBhvr><p:to><p:strVal val="visible"/></p:to></p:set><p:anim calcmode="lin" valueType="num"><p:cBhvr additive="base"><p:cTn id="7" dur="500" fill="hold"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl><p:attrNameLst><p:attrName>ppt_x</p:attrName></p:attrNameLst></p:cBhvr><p:tavLst><p:tav tm="0"><p:val><p:strVal val="0-#ppt_w/2"/></p:val></p:tav><p:tav tm="100000"><p:val><p:strVal val="#ppt_x"/></p:val></p:tav></p:tavLst></p:anim><p:animRot by="21600000"><p:cBhvr><p:cTn id="8" dur="500" fill="hold"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl><p:attrNameLst><p:attrName>r</p:attrName></p:attrNameLst></p:cBhvr></p:animRot><p:animMotion origin="layout" path="M 0 0 L 0.25 0 E" pathEditMode="relative" ptsTypes=""><p:cBhvr><p:cTn id="9" dur="2000" fill="hold"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl><p:attrNameLst><p:attrName>ppt_x</p:attrName><p:attrName>ppt_y</p:attrName></p:attrNameLst></p:cBhvr></p:animMotion><p:animClr clrSpc="rgb" dir="cw"><p:cBhvr><p:cTn id="10" dur="500" fill="hold"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl><p:attrNameLst><p:attrName>style.color</p:attrName></p:attrNameLst></p:cBhvr><p:to><a:srgbClr val="FF0000"/></p:to></p:animClr><p:animEffect transition="in" filter="wipe(down)"><p:cBhvr><p:cTn id="11" dur="500"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl></p:cBhvr></p:animEffect><p:animScale><p:cBhvr><p:cTn id="12" dur="500" fill="hold"/><p:tgtEl><p:spTgt spid="4"/></p:tgtEl></p:cBhvr><p:by x="150000" y="150000"/></p:animScale></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn></p:par></p:childTnLst></p:cTn><p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst><p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst></p:seq></p:childTnLst></p:cTn></p:par></p:tnLst></p:timing>"##;
        let chars = |_: u32| vec![(0, 6), (6, 4)];
        let blob = write(xml, &chars).unwrap();
        let back = read(&blob, &chars).unwrap();
        for part in [
            r#"nodeType="tmRoot""#,
            r#"nodeType="mainSeq""#,
            r#"presetClass="entr""#,
            r#"presetID="2""#,
            r#"presetSubtype="8""#,
            r#"accel="50000""#,
            r#"repeatCount="2000""#,
            r#"<p:cond delay="250"/>"#,
            r#"<p:iterate type="lt"><p:tmPct val="10000"/>"#,
            r#"<p:pRg st="1" end="1"/>"#,
            "style.visibility",
            r##"<p:tav tm="100000"><p:val><p:strVal val="#ppt_x"/>"##,
            r#"<p:animRot by="21600000""#,
            r#"path="M 0 0 L 0.25 0 E""#,
            r#"<a:srgbClr val="FF0000"/>"#,
            r#"filter="wipe(down)""#,
            r#"<p:by x="150000" y="150000"/>"#,
            r#"<p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond>"#,
        ] {
            assert!(back.contains(part), "{part} missing in {back}");
        }
        assert!(crate::util::parse_xml(&back).is_ok());
    }
}
