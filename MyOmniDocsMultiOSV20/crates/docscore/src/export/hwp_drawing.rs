//! The records of pictures, shapes, groups, embedded objects, equations and form fields in the binary
//! format (import/hwp_drawing.rs reads them).

use super::super::{hwp_object, hwp_table};
use super::{colorref, ctrl_id, Buf, Recs, Writer, CTRL_HEADER, SHAPE_COMPONENT, SHAPE_COMPONENT_PICTURE};
use crate::drawx::{FillX, FormX};
use crate::import::hwp_form;
use crate::import::hwp_object::{self as raws, Kind, Part, RawLine, RawObject, GRADIENTS, HEADS, LINES, MODES};
use crate::model::*;
use crate::util;
use serde_json::{json, Value};

const LINE: u16 = 78;
const RECT: u16 = 79;
const ELLIPSE: u16 = 80;
const ARC: u16 = 81;
const POLYGON: u16 = 82;
const CURVE: u16 = 83;
const OLE: u16 = 84;
const CONTAINER: u16 = 86;
const CTRL_DATA: u16 = 87;
const EQEDIT: u16 = 88;
const TEXTART: u16 = 90;
const FORM_OBJECT: u16 = 91;
const VIDEO: u16 = 98;

const SAME: [f64; 6] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];

fn ink(color: &str) -> u32 {
    util::rgb(color).map_or(0, colorref)
}
fn byte(percent: f64) -> u8 {
    (percent * 2.55).round().clamp(0.0, 255.0) as u8
}
fn long(v: f64) -> i32 {
    v.round().clamp(-2e9, 2e9) as i32
}

/// The number of a line's head, and whether it is filled.
pub fn head_number(name: &str) -> (u32, bool) {
    let bare = name.trim_start_matches('-');
    (HEADS.iter().position(|h| *h == bare).unwrap_or(0) as u32, !name.starts_with('-'))
}

/// Colour, width and attributes of a line.
fn line(b: &mut Buf, l: Option<&RawLine>) {
    let Some(l) = l else {
        b.u32(0).i32(0).u32(0);
        return;
    };
    let look = &l.look;
    let kind = LINES.iter().position(|k| *k == look.kind).unwrap_or(1) as u32;
    let cap = match look.cap.as_str() {
        "flat" => 1,
        "square" => 2,
        _ => 0,
    };
    let ((first, first_full), (last, last_full)) = (head_number(&look.head), head_number(&look.tail));
    let attr = kind | cap << 6 | first << 10 | last << 16 | look.head_size.min(8) << 22 | look.tail_size.min(8) << 26 | u32::from(first_full) << 30 | u32::from(last_full) << 31;
    b.u32(ink(&l.color)).i32(long(l.width)).u32(attr);
}

fn fill(b: &mut Buf, color: &str, f: &FillX, picture: &str) {
    let gradient = f.colors.len() >= 2 && GRADIENTS.contains(&f.kind.as_str()) && !f.kind.is_empty();
    let hatch = if f.kind == "pattern" { super::super::hwpplan::HATCHES.iter().position(|h| *h == f.pattern) } else { None };
    let solid = !color.is_empty() || hatch.is_some();
    let picture: u16 = picture.parse().unwrap_or(0);
    b.u32(u32::from(solid) | u32::from(picture > 0) << 1 | u32::from(gradient) << 2);
    if solid {
        b.u32(if color.is_empty() { 0xFFFF_FFFF } else { ink(color) });
        match hatch {
            Some(k) => b.u32(ink(&f.ink)).i32(k as i32),
            None => b.u32(0).i32(-1),
        };
    }
    if gradient {
        let (colors, stops) = hwp_object::colors_of(f);
        b.u8(GRADIENTS.iter().position(|g| *g == f.kind).unwrap_or(1) as u8).i32(long(f.angle)).i32(long(f.cx)).i32(long(f.cy)).i32(if f.steps == 0 { 255 } else { f.steps as i32 }).u32(colors.len() as u32);
        if colors.len() > 2 {
            for s in &stops {
                b.i32(long(s * 2.55));
            }
        }
        for c in &colors {
            b.u32(ink(c));
        }
    }
    if picture > 0 {
        let mode = MODES.iter().position(|m| *m == f.mode).unwrap_or(if f.mode == "zoom" || f.mode.is_empty() { 5 } else { 0 });
        let tone = match f.tone.as_str() {
            "gray" => 1,
            "black" => 2,
            _ => 0,
        };
        b.u8(mode as u8).u8(long(f.contrast) as i8 as u8).u8(long(f.brightness) as i8 as u8).u8(tone).u16(picture);
    }
    if gradient {
        b.u32(1).u8(if f.middle == 0 { 50 } else { f.middle.min(100) as u8 });
    } else {
        b.u32(0);
    }
    for on in [solid, gradient, picture > 0] {
        if on {
            b.u8(byte(f.alpha));
        }
    }
}

fn kind_id(p: &Part) -> &'static [u8; 4] {
    match p.kind {
        Kind::Picture if p.video.is_some() => b"$vid",
        Kind::Picture => b"$pic",
        Kind::Ole => b"$ole",
        Kind::Line => b"$lin",
        Kind::Link => b"$col",
        Kind::Ellipse => b"$ell",
        Kind::Arc => b"$arc",
        Kind::Poly => b"$pol",
        Kind::Curve => b"$cur",
        Kind::Group => b"$con",
        Kind::Art => b"$tat",
        _ => b"$rec",
    }
}

fn points(b: &mut Buf, pts: &[[f64; 2]]) {
    for p in pts {
        b.i32(long(p[0])).i32(long(p[1]));
    }
}

/// The properties of a field as the binary format says them.
pub fn form_properties(f: &FormX, order: u32, letters: usize) -> Value {
    let mut out = f.more.as_object().cloned().unwrap_or_default();
    let mut put = |set: &str, name: &str, v: Value, over: bool| {
        if let Some(set) = out.entry(set).or_insert_with(|| json!({})).as_object_mut() {
            if over || !set.contains_key(name) {
                set.insert(name.into(), v);
            }
        }
    };
    for one in hwp_form::COMMON.iter().chain(hwp_form::same_of(&f.kind)).chain(hwp_form::LETTERS) {
        put(one.1, one.2, hwp_form::value_of(one, None), false);
    }
    put("CommonSet", "TabOrder", json!(order + 1), f.more.get("CommonSet").is_none());
    put("CommonSet", "BorderType", json!(match f.kind.as_str() { "button" => 4, "check" | "radio" => 0, _ => 5 }), f.more.get("CommonSet").and_then(|c| c.get("BorderType")).is_none());
    put("CommonSet", "Name", json!(f.name), true);
    put("CommonSet", "ForeColor", json!(ink(&f.ink)), true);
    put("CommonSet", "BackColor", json!(if f.paper.is_empty() { 0xF0F0F0 } else { ink(&f.paper) }), true);
    put("CommonSet", "Enabled", json!(!f.off), true);
    put("CharShapeSet", "CharShapeID", json!(letters), true);
    match f.kind.as_str() {
        "button" => put("ButtonSet", "Caption", json!(f.label), true),
        "check" | "radio" => {
            put("ButtonSet", "Caption", json!(f.label), true);
            // (2: neither on nor off.)
            let now = f.more.get("ButtonSet").and_then(|b| b.get("Value")).and_then(Value::as_i64).unwrap_or(0);
            put("ButtonSet", "Value", json!(if f.on { 1 } else if now == 1 { 0 } else { now }), true);
        }
        "combo" => put("ComboBoxSet", "Text", json!(f.text), true),
        _ => put("EditSet", "Text", json!(f.text), true),
    }
    // (A button has no more than its words; what only radio buttons have is theirs.)
    if let Some(set) = out.get_mut("ButtonSet").and_then(Value::as_object_mut) {
        let keep: &[&str] = match f.kind.as_str() { "button" => &["Caption"], "check" => &["Caption", "Value", "TriState", "BackStyle"], _ => &["Caption", "Value", "TriState", "BackStyle", "RadioGroupName"] };
        set.retain(|k, v| keep.contains(&k.as_str()) || (f.kind == "button" && v.as_str().is_some_and(|s| !s.is_empty())));
    }
    Value::Object(out)
}

/// An address and how it opens, as the family writes it.
pub fn said(href: &str) -> String {
    if href.is_empty() {
        return String::new();
    }
    if let Some(mark) = href.strip_prefix('#') {
        return format!("?{mark};0;0;0;");
    }
    format!("{};1;0;0;", href.replace('\\', "\\\\").replace(':', "\\:").replace(';', "\\;"))
}

/// The address a click goes to, in the control's own data: one set with one text.
fn href_data(href: &str) -> Vec<u8> {
    let mut b = Buf::default();
    b.u16(0x021B).u16(1).u16(0).u16(0x026F).u16(1).string(&said(href));
    b.take()
}

impl Writer<'_> {
    /// An object of a paragraph: its control's id and records.
    pub(super) fn drawn(&mut self, inline: &Inline) -> Option<(u32, Recs)> {
        let mut count = self.instance;
        let raw = self.plan.object(inline, &mut || {
            count += 1;
            0x1000_0000 + count
        });
        self.instance = count;
        let raw = raw?;
        let id = match raw.part.kind {
            Kind::Equation => b"eqed",
            Kind::Form => b"form",
            _ => b"gso ",
        };
        let mut out: Recs = vec![(CTRL_HEADER, 0, self.head(id, &raw))];
        if let Some(c) = &raw.caption {
            let recs = self.list_recs(&c.blocks, hwp_table::caption(c, raw.place.width));
            out.extend(recs);
        }
        match raw.part.kind {
            Kind::Equation => {
                let eq = &raw.part.eq;
                let mut b = Buf::default();
                b.u32(u32::from(eq.line)).string(&eq.script).u32(long(eq.size * 100.0) as u32).u32(ink(&eq.color)).u16(long(eq.base) as i16 as u16).u16(0);
                b.string(if eq.version.is_empty() { "Equation Version 60" } else { &eq.version }).string(if eq.font.is_empty() { "HYhwpEQ" } else { &eq.font });
                out.push((EQEDIT, 1, b.take()));
            }
            Kind::Form => {
                // (The binary format has no list box of its own: one is written as a combo box.)
                let list = (raw.part.form.kind == "list").then(|| FormX { kind: "combo".into(), text: raw.part.form.text.lines().next().unwrap_or("").into(), ..raw.part.form.clone() });
                let f = list.as_ref().unwrap_or(&raw.part.form);
                let kind = match f.kind.as_str() {
                    "button" => b"tbp+",
                    "check" => b"tbc+",
                    "radio" => b"tbr+",
                    "combo" => b"boc+",
                    _ => b"tde+",
                };
                let letters = self.plan.chars(&f.letters.clone().unwrap_or_default(), "p");
                let text = hwp_form::property_line(&form_properties(f, self.instance & 0xFF, letters));
                let mut b = Buf::default();
                kind.iter().chain(kind).for_each(|c| {
                    b.u8(*c);
                });
                b.u32(text.encode_utf16().count() as u32).string(&text);
                out.push((FORM_OBJECT, 1, b.take()));
            }
            _ => self.component(&raw.part, 1, 0, (0.0, 0.0), &mut out),
        }
        Some((ctrl_id(id), out))
    }

    fn head(&mut self, id: &[u8; 4], raw: &RawObject) -> Vec<u8> {
        let p = &raw.place;
        let bit = |on: bool, at: u32| u32::from(on) << at;
        // (Along the outline and through it: the numbers after the four usual ones are not written here.)
        let wrap = match p.wrap {
            4 | 5 => 0,
            w => w,
        };
        let prop = bit(p.as_char, 0) | bit(raw.line_spacing, 2) | u32::from(p.rel_v) << 3 | u32::from(p.align_v) << 5 | u32::from(p.rel_h) << 8 | u32::from(p.align_h) << 10 | bit(p.in_text, 13) | bit(p.overlap, 14)
            | 4 << 15 | 2 << 18 | bit(raw.keep_size, 20) | u32::from(wrap) << 21 | u32::from(p.side) << 24 | u32::from(raw.number) << 26 | bit(raw.caption.is_some(), 29) | bit(raw.locked, 30);
        let instance = self.next_instance();
        let own = raws::Own { wrap: if p.wrap > 3 { p.wrap } else { 0 }, flow: raw.part.text.as_ref().map_or((0, 0), |t| t.flow) };
        if own.wrap > 0 || own.flow != (0, 0) {
            self.owned.insert(instance.to_string(), own);
        }
        let mut b = Buf::default();
        b.u32(ctrl_id(id)).u32(prop).i32(p.y as i32).i32(p.x as i32).u32(p.width.max(0) as u32).u32(p.height.max(0) as u32).i32(p.z);
        for m in p.outer {
            b.u16(m as i16 as u16);
        }
        b.u32(instance).i32(0).string(&p.alt);
        b.take()
    }

    /// A shape with all under it; `deep`: how many groups it is in, `origin`: the corner of what holds it.
    fn component(&mut self, p: &Part, level: u16, deep: u16, origin: (f64, f64), out: &mut Recs) {
        let id = ctrl_id(kind_id(p));
        let mut b = Buf::default();
        b.u32(id);
        if deep == 0 {
            b.u32(id);
        }
        // (Its place among the others of its group; a turned one's is that of the room around it.)
        let corner = outer_corner(p);
        let flags = u32::from(p.flip.0)
            | u32::from(p.flip.1) << 1
            | match p.kind {
                Kind::Picture => 0x2008_0000,
                Kind::Group => 0x0009_0000,
                _ if p.text.is_some() => 0x0108_0000,
                _ => 0x0008_0000,
            }
            | if deep > 0 && (p.kind == Kind::Picture || p.text.is_some()) { 0x0003_0000 } else { 0 };
        let at = if deep == 0 { (0.0, 0.0) } else { (corner.0 - origin.0, corner.1 - origin.1) };
        b.i32(long(at.0)).i32(long(at.1)).u16(deep).u16(1);
        for v in [p.own.0, p.own.1, p.cur.0, p.cur.1] {
            b.u32(long(v).max(0) as u32);
        }
        b.u32(flags).u16(long(p.angle.rem_euclid(360.0)) as i16 as u16).i32(long(p.cur.0 / 2.0)).i32(long(p.cur.1 / 2.0)).u16(1);
        // Moved, then sized, then turned: all of it stands in the last two.
        for m in split(p.matrix) {
            for v in m {
                b.f64(v);
            }
        }
        let next = level + 1;
        let mut under: Recs = Vec::new();
        if !p.href.is_empty() {
            under.push((CTRL_DATA, next, href_data(&p.href)));
        }
        let mut r = Buf::default();
        match p.kind {
            Kind::Picture => {
                out.push((SHAPE_COMPONENT, level, b.take()));
                out.append(&mut under);
                if let Some((film, file)) = &p.video {
                    out.push((VIDEO, next, crate::import::hwp_video::recorded(film, *file as u16, p.file.parse().unwrap_or(0))));
                    return;
                }
                out.push((SHAPE_COMPONENT_PICTURE, next, picture(p)));
                return;
            }
            Kind::Ole => {
                r.u32(1).i32(long(p.own.0)).i32(long(p.own.1)).u16(p.file.parse().unwrap_or(0));
                line(&mut r, p.line.as_ref());
                out.push((SHAPE_COMPONENT, level, b.take()));
                out.append(&mut under);
                out.push((OLE, next, r.take()));
                return;
            }
            Kind::Group => {
                b.u16(p.parts.len() as u16);
                for one in &p.parts {
                    b.u32(ctrl_id(kind_id(one)));
                }
                b.u32(p.id);
                out.push((SHAPE_COMPONENT, level, b.take()));
                out.append(&mut under);
                let whole = if deep == 0 { (0.0, 0.0) } else { corner };
                for one in &p.parts {
                    self.component(one, next, deep + 1, whole, out);
                }
                let _ = CONTAINER;
                return;
            }
            _ => {}
        }
        line(&mut b, p.line.as_ref());
        let look = p.line.as_ref().map(|l| l.look.clone()).unwrap_or_default();
        b.u8(match look.edge.as_str() {
            "outer" => 1,
            "inner" => 2,
            _ => 0,
        });
        fill(&mut b, &p.color, &p.fill, &p.fill_picture);
        match &p.cast {
            Some(c) => b.u32(c.kind).u32(ink(&c.color)).i32(long(c.dx * 100.0)).i32(long(c.dy * 100.0)),
            None => b.u32(0).u32(0x00B2_B2B2).i32(0).i32(0),
        };
        b.u32(p.id).u8(byte(look.alpha)).u8(p.cast.as_ref().map_or(0, |c| byte(c.alpha)));
        out.push((SHAPE_COMPONENT, level, b.take()));
        out.append(&mut under);
        if let Some(text) = &p.text {
            let mut l = Buf::default();
            let direction = match text.direction {
                "down" => 1,
                "vertical" => 2,
                _ => 0,
            };
            l.u32(1).u32(direction | u32::from(text.valign) << 5);
            for m in text.pad {
                l.u16(m as i16 as u16);
            }
            l.u32((p.own.0 as i64 - text.pad[0] - text.pad[1]).max(0) as u32).zeros(13);
            // (The lists of a control stand one level under it: here under the shape.)
            let recs = self.list_recs(&text.blocks, l.take());
            out.extend(recs.into_iter().map(|(tag, rel, data)| (tag, rel + level, data)));
        }
        let pts = &p.geo.pts;
        let corner = |i: usize| pts.get(i).copied().unwrap_or_default();
        let tag = match p.kind {
            Kind::Line => {
                points(&mut r, &[corner(0), corner(1)]);
                r.u32(p.geo.attr);
                LINE
            }
            Kind::Link => {
                let last = corner(pts.len() - 1);
                points(&mut r, &[corner(0), last]);
                r.u32(p.geo.attr);
                for k in 0..4 {
                    r.u32(p.geo.ends.get(k).copied().unwrap_or(0));
                }
                // (Its turns between its two ends.)
                let turns = if pts.len() > 2 { &pts[1..pts.len() - 1] } else { &[] };
                if turns.is_empty() {
                    r.u32(0);
                } else {
                    r.u32(pts.len() as u32);
                    for (i, q) in pts.iter().enumerate() {
                        r.i32(long(q[0])).i32(long(q[1])).u16(if i == 0 { 3 } else if i + 1 == pts.len() { 26 } else { 2 });
                    }
                }
                r.u32(0);
                LINE
            }
            Kind::Ellipse => {
                let arc = match p.geo.arc.as_str() {
                    "pie" => 1,
                    "chord" => 2,
                    _ => 0u32,
                };
                r.u32((p.geo.attr & 3) | arc << 2);
                points(&mut r, &[0, 1, 2, 3, 4, if pts.len() > 6 { 5 } else { 3 }, if pts.len() > 6 { 6 } else { 4 }].map(corner));
                ELLIPSE
            }
            Kind::Arc => {
                r.u8(match p.geo.arc.as_str() {
                    "pie" => 1,
                    "chord" => 2,
                    _ => 0,
                });
                points(&mut r, &[0, 1, 2].map(corner));
                ARC
            }
            Kind::Poly => {
                r.i32(pts.len() as i32);
                points(&mut r, pts);
                r.u32(0);
                POLYGON
            }
            Kind::Curve => {
                r.i32(pts.len() as i32);
                points(&mut r, pts);
                for k in 0..pts.len().saturating_sub(1) {
                    r.u8(p.geo.seg.get(k).copied().unwrap_or(0) as u8);
                }
                r.u32(0);
                CURVE
            }
            Kind::Art => {
                let (w, h) = p.own;
                points(&mut r, &[[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]]);
                let a = &p.art;
                let style = match (a.bold, a.italic) {
                    (true, true) => "Bold Italic",
                    (true, false) => "Bold",
                    (false, true) => "Italic",
                    _ => "Regular",
                };
                r.string(&a.text.replace('\n', "\r\n")).string(&a.font).string(style).u32(1).u32(a.shape.parse().unwrap_or(0)).i32(if a.line > 0.0 { long(a.line) } else { 120 }).i32(if a.spacing > 0.0 { long(a.spacing) } else { 100 });
                r.u32(a.align.parse().unwrap_or(0)).u32(0).u32(0).i32(0).i32(0).u32(0);
                TEXTART
            }
            _ => {
                r.u8(p.geo.round.min(50) as u8);
                points(&mut r, &[0, 1, 2, 3].map(corner));
                RECT
            }
        };
        out.push((tag, next, r.take()));
    }
}

/// A matrix as the three the format holds: the move, the sizing and the turning (turned after it is sized).
pub fn split([a, b, tx, c, d, ty]: [f64; 6]) -> [[f64; 6]; 3] {
    let (w, h) = (a.hypot(c), b.hypot(d));
    if w < 1e-9 || h < 1e-9 {
        return [[1.0, 0.0, tx, 0.0, 1.0, ty], [a, 0.0, 0.0, 0.0, d, 0.0], SAME];
    }
    // The turning without stretching, when the two axes still stand at right angles.
    let square = (a * b + c * d).abs() < 1e-6 * w * h;
    if !square {
        return [[1.0, 0.0, tx, 0.0, 1.0, ty], SAME, [a, b, 0.0, c, d, 0.0]];
    }
    // (Only mirrored or sized, and not turned: all in the sizing.)
    if b.abs() < 1e-9 && c.abs() < 1e-9 {
        return [SAME, [a, 0.0, tx, 0.0, d, ty], SAME];
    }
    let (sin, cos) = (c / w, a / w);
    let s = if a * d - b * c < 0.0 { -h } else { h };
    [SAME, [w, 0.0, 0.0, 0.0, s, 0.0], [cos, -sin, tx, sin, cos, ty]]
}

/// The corner of the room a part takes.
pub fn outer_corner(p: &Part) -> (f64, f64) {
    if p.kind == Kind::Group {
        let all: Vec<(f64, f64)> = p.parts.iter().map(outer_corner).collect();
        return (all.iter().map(|c| c.0).fold(f64::MAX, f64::min), all.iter().map(|c| c.1).fold(f64::MAX, f64::min));
    }
    let [a, b, tx, c, d, ty] = p.matrix;
    let (w, h) = p.own;
    (tx + (a * w).min(0.0) + (b * h).min(0.0), ty + (c * w).min(0.0) + (d * h).min(0.0))
}

fn picture(p: &Part) -> Vec<u8> {
    let mut b = Buf::default();
    line(&mut b, p.line.as_ref());
    let (w, h) = p.own;
    points(&mut b, &[[0.0, 0.0], [w, 0.0], [w, h], [0.0, h]]);
    for v in p.part {
        b.i32(v as i32);
    }
    for v in p.pad {
        b.u16(v as i16 as u16);
    }
    let look = &p.look;
    let tone = match look.tone.as_str() {
        "gray" | "sepia" => 1,
        "black" => 2,
        _ => 0,
    };
    b.u8(long(f64::from(look.contrast)) as i8 as u8).u8(long(f64::from(look.brightness)) as i8 as u8).u8(tone).u16(p.file.parse().unwrap_or(0));
    b.u8(p.line.as_ref().map_or(0, |l| byte(l.look.alpha))).u32(p.id);
    let flags = u32::from(!look.shadow.is_empty()) | u32::from(!look.glow.is_empty()) << 1 | u32::from(p.soft > 0.0) << 2 | u32::from(look.reflection > 0.0) << 3;
    b.u32(flags);
    let real = |b: &mut Buf, v: f64| {
        b.u32((v as f32).to_bits());
    };
    let color = |b: &mut Buf, c: &str| {
        b.u32(0).u32(ink(c)).u32(0);
    };
    if !look.shadow.is_empty() {
        // Outside, half seen through, blurred, to the lower right.
        b.u32(0);
        for v in [0.5, 400.0, 45.0, f64::from(look.shadow_dist) * 100.0] {
            real(&mut b, v);
        }
        b.u32(0);
        for v in [0.0, 0.0, 1.0, 1.0] {
            real(&mut b, v);
        }
        b.u32(0);
        color(&mut b, &look.shadow);
    }
    if !look.glow.is_empty() {
        real(&mut b, 0.5);
        real(&mut b, f64::from(look.glow_size) * 100.0);
        color(&mut b, &look.glow);
    }
    if p.soft > 0.0 {
        real(&mut b, p.soft);
    }
    if look.reflection > 0.0 {
        // Side, blur, direction, distance; seen through from … to, from where to where; skews, scales, its turning.
        b.u32(0);
        for v in [50.0, 90.0, 0.0, 0.5, 1.0, f64::from(look.reflection) / 100.0, 0.0, 0.0, 0.0, 1.0, -1.0, 90.0] {
            real(&mut b, v);
        }
        b.u32(0);
    }
    b.i32(p.whole.0 as i32).i32(p.whole.1 as i32).u8(byte(f64::from(look.transparency)));
    b.take()
}
