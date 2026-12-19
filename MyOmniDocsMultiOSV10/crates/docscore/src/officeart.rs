//! Drawn objects as the older office formats say them (.rtf by name, .doc by number): one list of
//! properties for a picture's or a shape's look, outline and place, written and read by both.

use crate::drawx::{self, FillX, GeoX, LineX};
use crate::model::*;
use crate::objx::ImageX;
use crate::util;

/// A property: a number, a list of points, of parts of an outline or of colours with their places, words or a picture.
#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Int(i32),
    Points(Vec<[i32; 2]>),
    Parts(Vec<u16>),
    Colors(Vec<[i32; 2]>),
    Text(String),
    /// A data address.
    Picture(String),
}

/// Name, number in a .doc file (0: said elsewhere there) and, of a yes or no, its bit (from 1) in the number's set.
const NAMES: [(&str, u16, u8); 74] = [
    ("rotation", 4, 0),
    ("lTxid", 128, 0),
    ("dxTextLeft", 129, 0),
    ("dyTextTop", 130, 0),
    ("dxTextRight", 131, 0),
    ("dyTextBottom", 132, 0),
    ("anchorText", 135, 0),
    ("txflTextFlow", 136, 0),
    ("cropFromTop", 256, 0),
    ("cropFromBottom", 257, 0),
    ("cropFromLeft", 258, 0),
    ("cropFromRight", 259, 0),
    ("pib", 260, 0),
    ("pictureTransparent", 263, 0),
    ("pictureContrast", 264, 0),
    ("pictureBrightness", 265, 0),
    ("pictureGray", 319, 3),
    ("pictureBiLevel", 319, 2),
    ("geoLeft", 320, 0),
    ("geoTop", 321, 0),
    ("geoRight", 322, 0),
    ("geoBottom", 323, 0),
    ("shapePath", 324, 0),
    ("pVerticies", 325, 0),
    ("pSegmentInfo", 326, 0),
    ("adjustValue", 327, 0),
    ("fillType", 384, 0),
    ("fillColor", 385, 0),
    ("fillOpacity", 386, 0),
    ("fillBackColor", 387, 0),
    ("fillBackOpacity", 388, 0),
    ("fillBlip", 390, 0),
    ("fillAngle", 395, 0),
    ("fillFocus", 396, 0),
    ("fillToLeft", 397, 0),
    ("fillToTop", 398, 0),
    ("fillToRight", 399, 0),
    ("fillToBottom", 400, 0),
    ("fillShadeColors", 407, 0),
    ("fFilled", 447, 5),
    ("lineColor", 448, 0),
    ("lineOpacity", 449, 0),
    ("lineWidth", 459, 0),
    ("lineStyle", 461, 0),
    ("lineDashing", 462, 0),
    ("lineStartArrowhead", 464, 0),
    ("lineEndArrowhead", 465, 0),
    ("lineStartArrowWidth", 466, 0),
    ("lineStartArrowLength", 467, 0),
    ("lineEndArrowWidth", 468, 0),
    ("lineEndArrowLength", 469, 0),
    ("lineEndCapStyle", 471, 0),
    ("fLine", 511, 4),
    ("shadowType", 512, 0),
    ("shadowColor", 513, 0),
    ("shadowOpacity", 516, 0),
    ("shadowOffsetX", 517, 0),
    ("shadowOffsetY", 518, 0),
    ("fShadow", 575, 2),
    ("wzDescription", 897, 0),
    ("dxWrapDistLeft", 900, 0),
    ("dyWrapDistTop", 901, 0),
    ("dxWrapDistRight", 902, 0),
    ("dyWrapDistBottom", 903, 0),
    ("posh", 911, 0),
    ("posrelh", 912, 0),
    ("posv", 913, 0),
    ("posrelv", 914, 0),
    ("fBehindDocument", 959, 6),
    ("fPseudoInline", 1343, 1),
    ("shapeType", 0, 0),
    ("fFlipH", 0, 0),
    ("fFlipV", 0, 0),
    ("relRotation", 0, 0),
];

/// The shape is a picture frame, or has an outline of its own.
pub const PICTURE: i32 = 75;
const FREE: i32 = 0;

fn emu(pt: f64) -> i32 {
    (pt * 12700.0).round().clamp(-2e9, 2e9) as i32
}
fn pt(emu: i32) -> f64 {
    f64::from(emu) / 12700.0
}
fn fixed(v: f64) -> i32 {
    (v * 65536.0).round().clamp(-2e9, 2e9) as i32
}
fn real(v: i32) -> f64 {
    f64::from(v) / 65536.0
}
fn two(v: f64) -> f32 {
    util::round2(v as f32)
}
/// A colour as a number (red in the lowest byte).
fn color(c: &str) -> i32 {
    let (r, g, b) = util::rgb(&util::normalize_color(c)).unwrap_or((0, 0, 0));
    i32::from(r) | i32::from(g) << 8 | i32::from(b) << 16
}
fn color_name(v: i32) -> String {
    // (A colour of a scheme or of the system: not a number to go by.)
    if v as u32 >> 24 != 0 { String::new() } else { format!("#{:02x}{:02x}{:02x}", v & 255, v >> 8 & 255, v >> 16 & 255) }
}

#[derive(Debug, Clone, Default)]
pub struct Props(pub Vec<(&'static str, Value)>);

impl Props {
    pub fn int(&mut self, name: &'static str, v: i32) {
        self.put(name, Value::Int(v));
    }
    pub fn put(&mut self, name: &'static str, v: Value) {
        self.0.retain(|(n, _)| *n != name);
        self.0.push((name, v));
    }
    /// One read by its name (unknown ones are left out).
    pub fn named(&mut self, name: &str, v: Value) {
        if let Some((known, ..)) = NAMES.iter().find(|(n, ..)| *n == name) {
            self.put(known, v);
        }
    }
    /// One read by its number; a set of yes and no is told apart.
    pub fn numbered(&mut self, id: u16, v: Value) {
        for (name, _, bit) in NAMES.iter().filter(|(_, n, _)| *n == id && id != 0) {
            match (&v, bit) {
                (_, 0) => self.put(name, v.clone()),
                // (The upper half says which of them are said.)
                (Value::Int(set), b) if set >> (15 + b) & 1 == 1 => self.int(name, set >> (b - 1) & 1),
                _ => {}
            }
        }
    }
    /// As a .doc file has them: by number in order, yes and no in their sets.
    pub fn by_number(&self) -> Vec<(u16, Value)> {
        let mut out: Vec<(u16, Value)> = Vec::new();
        for (name, v) in &self.0 {
            let Some((_, id, bit)) = NAMES.iter().find(|(n, id, _)| n == name && *id != 0) else { continue };
            match (bit, v) {
                (0, v) => out.push((*id, v.clone())),
                (b, Value::Int(on)) => {
                    let set = 1 << (15 + b) | on << (b - 1);
                    match out.iter_mut().find(|(n, _)| n == id) {
                        Some((_, Value::Int(all))) => *all |= set,
                        _ => out.push((*id, Value::Int(set))),
                    }
                }
                _ => {}
            }
        }
        out.sort_by_key(|(id, _)| *id);
        out
    }
    pub fn get(&self, name: &str) -> Option<&Value> {
        self.0.iter().find(|(n, _)| *n == name).map(|(_, v)| v)
    }
    pub fn number(&self, name: &str) -> Option<i32> {
        match self.get(name) {
            Some(Value::Int(v)) => Some(*v),
            _ => None,
        }
    }
    pub fn has(&self, name: &str) -> bool {
        self.number(name).is_some_and(|v| v != 0)
    }
    fn color(&self, name: &str, usual: &str) -> String {
        self.number(name).map(color_name).filter(|c| !c.is_empty()).unwrap_or_else(|| usual.into())
    }

    // ───────────────────────── written

    fn shadow(&mut self, fx: &ImageX) {
        let cast = fx.obj.as_ref().and_then(|o| o.cast.as_ref());
        let (ink, dx, dy, alpha) = match cast {
            _ if !fx.shadow.is_empty() => (fx.shadow.as_str(), f64::from(fx.shadow_dist), f64::from(fx.shadow_dist), 0.0),
            Some(c) => (if c.color.is_empty() { "#b2b2b2" } else { c.color.as_str() }, c.dx, c.dy, c.alpha),
            None => return,
        };
        self.int("shadowType", 0);
        self.int("shadowColor", color(ink));
        self.int("shadowOpacity", fixed(1.0 - alpha.clamp(0.0, 100.0) / 100.0));
        self.int("shadowOffsetX", emu(dx));
        self.int("shadowOffsetY", emu(dy));
        self.int("fShadow", 1);
    }

    /// Turned and mirrored (a group too).
    pub fn turned(&mut self, fx: &ImageX) {
        if fx.rotate != 0.0 {
            self.int("rotation", fixed(f64::from(fx.rotate)));
        }
        if fx.flip_h {
            self.int("fFlipH", 1);
        }
        if fx.flip_v {
            self.int("fFlipV", 1);
        }
    }

    fn line(&mut self, l: &LineX, ink: &str, width: f64) {
        if ink.is_empty() || width <= 0.0 || l.kind == "none" {
            return self.int("fLine", 0);
        }
        self.int("lineColor", color(ink));
        self.int("lineWidth", emu(width));
        if l.alpha > 0.0 {
            self.int("lineOpacity", fixed(1.0 - l.alpha / 100.0));
        }
        let style = match l.kind.as_str() {
            "double" => 1,
            "thickThin" => 2,
            "thinThick" => 3,
            "triple" => 4,
            _ => 0,
        };
        if style > 0 {
            self.int("lineStyle", style);
        }
        let dash = match l.kind.as_str() {
            "dash" => 6,
            "dot" | "circle" => 2,
            "dashDot" => 8,
            "dashDotDot" => 10,
            "longDash" => 7,
            _ => 0,
        };
        if dash > 0 {
            self.int("lineDashing", dash);
        }
        for (end, size, [kind, width, length]) in [(&l.head, l.head_size, ["lineStartArrowhead", "lineStartArrowWidth", "lineStartArrowLength"]), (&l.tail, l.tail_size, ["lineEndArrowhead", "lineEndArrowWidth", "lineEndArrowLength"])] {
            let name = match end.trim_start_matches('-') {
                "" => continue,
                "concave" => 2,
                "diamond" | "box" => 3,
                "circle" => 4,
                "spear" => 5,
                _ => 1,
            };
            self.int(kind, name);
            self.int(width, (size % 3) as i32);
            self.int(length, (size / 3).min(2) as i32);
        }
        match l.cap.as_str() {
            "" => self.int("lineEndCapStyle", 0),
            "square" => self.int("lineEndCapStyle", 1),
            _ => {}
        }
        self.int("fLine", 1);
    }

    fn fill(&mut self, f: &FillX, under: &str) {
        let clear = fixed(1.0 - f.alpha.clamp(0.0, 100.0) / 100.0);
        if f.alpha > 0.0 {
            self.int("fillOpacity", clear);
            self.int("fillBackOpacity", clear);
        }
        if f.colors.len() >= 2 {
            let middle = matches!(f.kind.as_str(), "radial" | "square" | "conical");
            let stops = if middle { f.stop_list() } else { f.line_stops() };
            self.int("fillType", if middle { 5 } else { 7 });
            self.int("fillColor", stops.first().map_or(0, |s| color(&s.1)));
            self.int("fillBackColor", stops.last().map_or(0, |s| color(&s.1)));
            if middle {
                for (name, at) in [("fillToLeft", f.cx), ("fillToTop", f.cy), ("fillToRight", f.cx), ("fillToBottom", f.cy)] {
                    self.int(name, fixed(at / 100.0));
                }
            } else {
                // (Ours goes up at 0°, theirs goes down.)
                self.int("fillAngle", fixed(f.angle.rem_euclid(360.0) - 180.0));
            }
            self.int("fillFocus", 100);
            if stops.len() > 2 {
                self.put("fillShadeColors", Value::Colors(stops.iter().map(|(at, c)| [color(c), fixed(*at)]).collect()));
            }
        } else if f.src.starts_with("data:") {
            self.int("fillType", if f.mode.starts_with("tile") { 2 } else { 3 });
            self.put("fillBlip", Value::Picture(f.src.clone()));
        } else if let Some(tile) = pattern(f, under) {
            self.int("fillType", 2);
            self.int("fillColor", color(if under.is_empty() { "#ffffff" } else { under }));
            self.put("fillBlip", Value::Picture(tile));
        } else if under.is_empty() {
            return self.int("fFilled", 0);
        } else {
            self.int("fillColor", color(under));
        }
        self.int("fFilled", 1);
    }

    /// Where it stands, for the programs that know more than its box.
    pub fn place(&mut self, wrap: &str, align: &str, fx: &ImageX) {
        if !matches!(wrap, "square" | "topBottom" | "behind" | "front") {
            // As a letter of the text.
            self.int("posrelh", 3);
            self.int("posrelv", 3);
            self.int("fPseudoInline", 1);
            return;
        }
        let side = |a: &str, names: [&str; 5]| names.iter().position(|n| *n == a).map_or(0, |i| i as i32 + 1);
        let across = ["left", "center", "right", "inside", "outside"];
        let by = |r: &str| match r {
            "page" => 1,
            "margin" => 0,
            _ => 2,
        };
        if placed_by_page(fx) {
            self.int("posh", side(&fx.align_h, across));
            self.int("posrelh", by(&fx.rel_h));
            self.int("posv", side(&fx.align_v, ["top", "middle", "bottom", "inside", "outside"]));
            self.int("posrelv", by(&fx.rel_v));
        } else {
            let offset = fx.obj.as_ref().is_some_and(|o| o.at.len() == 2 && o.at[0] != 0.0);
            self.int("posh", if offset && align != "right" { 0 } else { side(align, across) });
            self.int("posrelh", 2);
            self.int("posv", 0);
            self.int("posrelv", 2);
        }
        if wrap == "behind" {
            self.int("fBehindDocument", 1);
        }
    }

    // ───────────────────────── read

    /// The look of any object from what is said of it.
    pub fn look(&self, fx: &mut ImageX) {
        if let Some(a) = self.number("rotation").or_else(|| self.number("relRotation")) {
            fx.rotate = two(real(a).rem_euclid(360.0));
        }
        (fx.flip_h, fx.flip_v) = (self.has("fFlipH"), self.has("fFlipV"));
        if self.has("fShadow") {
            fx.shadow = self.color("shadowColor", "#808080");
            let far = |name: &str| pt(self.number(name).unwrap_or(25400));
            fx.shadow_dist = two(far("shadowOffsetX").abs().max(far("shadowOffsetY").abs()));
        }
    }

    fn line_kind(&self) -> &'static str {
        match (self.number("lineStyle").unwrap_or(0), self.number("lineDashing").unwrap_or(0)) {
            (1, _) => "double",
            (2, _) => "thickThin",
            (3, _) => "thinThick",
            (4, _) => "triple",
            (_, 1 | 6) => "dash",
            (_, 2 | 5) => "dot",
            (_, 3 | 8 | 9) => "dashDot",
            (_, 4 | 10) => "dashDotDot",
            (_, 7) => "longDash",
            _ => "",
        }
    }

    fn line_width(&self) -> f32 {
        two(pt(self.number("lineWidth").unwrap_or(9525)))
    }

    /// How a picture is shown.
    pub fn read_picture(&self, fx: &mut ImageX) {
        self.look(fx);
        let cut = |name: &str| two((real(self.number(name).unwrap_or(0)) * 100.0).clamp(0.0, 95.0));
        let crop = vec![cut("cropFromTop"), cut("cropFromRight"), cut("cropFromBottom"), cut("cropFromLeft")];
        if crop.iter().any(|v| *v > 0.0) {
            fx.crop = crop;
        }
        fx.brightness = two(f64::from(self.number("pictureBrightness").unwrap_or(0)) / 327.68).clamp(-100.0, 100.0);
        if let Some(c) = self.number("pictureContrast") {
            let c = real(c);
            fx.contrast = two(if c > 1.0 { (1.0 - 1.0 / c) * 100.0 } else { (c - 1.0) * 100.0 }).clamp(-100.0, 100.0);
        }
        fx.tone = if self.has("pictureBiLevel") { "black" } else if self.has("pictureGray") { "gray" } else { "" }.into();
        if self.has("fLine") {
            let kind = match self.line_kind() {
                "" => "solid",
                "dot" => "dotted",
                "double" | "thickThin" | "thinThick" | "triple" => "double",
                _ => "dashed",
            };
            fx.border = format!("{}pt {kind} {}", self.line_width(), self.color("lineColor", "#000000"));
        }
    }

    /// Reads by what an object is placed, when that is the page or its margins.
    pub fn read_place(&self, fx: &mut ImageX) {
        let by = |name: &str| match self.number(name) {
            Some(0) => "margin",
            Some(1) => "page",
            _ => "",
        };
        let at = |name: &str, names: [&'static str; 3]| match self.number(name) {
            Some(1 | 4) => names[0],
            Some(2) => names[1],
            Some(3 | 5) => names[2],
            _ => "",
        };
        (fx.rel_h, fx.align_h) = (by("posrelh").into(), at("posh", ["left", "center", "right"]).into());
        (fx.rel_v, fx.align_v) = (by("posrelv").into(), at("posv", ["top", "middle", "bottom"]).into());
    }

    /// A shape of this size (pt) from what is said of it; `kind`: its number among the ready ones.
    pub fn read_shape(&self, kind: i32, (w, h): (f32, f32)) -> Shape {
        let mut s = Shape { width: w, height: h, ..Default::default() };
        self.look(&mut s.fx);
        s.kind = match kind {
            2 => "roundrect",
            3 => "ellipse",
            4 => "diamond",
            5 => "triangle",
            9 => "hexagon",
            12 => "star",
            13 => "arrow",
            20 | 32 => "line",
            61..=63 => "callout",
            74 => "heart",
            202 => "textbox",
            _ => "rect",
        }
        .into();
        if let Some(geo) = self.outline(w, h) {
            s.fx.more().geo = Some(geo);
        }
        // (What is not said is the usual: white inside, a black line round it.)
        if self.number("fFilled").is_none_or(|v| v != 0) && s.kind != "line" {
            s.fill = self.color("fillColor", "#ffffff");
            if let Some((f, under)) = self.read_fill() {
                s.fill = under;
                s.fx.more().fill = Some(f);
            }
        }
        if self.number("fLine").is_none_or(|v| v != 0) {
            (s.stroke, s.stroke_width) = (self.color("lineColor", "#000000"), self.line_width());
            let end = |name: &str| match self.number(name).unwrap_or(0) {
                0 => "",
                2 => "concave",
                3 => "diamond",
                4 => "circle",
                5 => "spear",
                _ => "arrow",
            };
            let size = |head: &str, w: &str, l: &str| if head.is_empty() { 0 } else { (self.number(l).unwrap_or(1).clamp(0, 2) * 3 + self.number(w).unwrap_or(1).clamp(0, 2)) as u32 };
            let (head, tail) = (end("lineStartArrowhead"), end("lineEndArrowhead"));
            let l = LineX {
                kind: self.line_kind().into(),
                head: head.into(),
                tail: tail.into(),
                head_size: size(head, "lineStartArrowWidth", "lineStartArrowLength"),
                tail_size: size(tail, "lineEndArrowWidth", "lineEndArrowLength"),
                alpha: self.number("lineOpacity").map_or(0.0, |v| drawx::r2(100.0 - real(v) * 100.0)),
                ..Default::default()
            };
            if l != LineX::default() {
                s.fx.more().line = Some(l);
            }
        }
        s
    }

    /// Gives a shape its words, and the room round them.
    pub fn read_text(&self, s: &mut Shape, blocks: Vec<Block>) {
        let empty = |b: &Block| matches!(b, Block::Paragraph(p) if p.inlines.is_empty());
        if blocks.iter().all(empty) {
            return;
        }
        s.text = drawx::plain(&blocks);
        s.blocks = blocks;
        let side = |name: &str, usual: i32| drawx::r2(pt(self.number(name).unwrap_or(usual)));
        let obj = s.fx.more();
        obj.pad = vec![side("dyTextTop", 45720), side("dxTextRight", 91440), side("dyTextBottom", 45720), side("dxTextLeft", 91440)];
        obj.valign = match self.number("anchorText") {
            Some(1 | 4) => "middle",
            Some(2 | 5) => "bottom",
            _ => "",
        }
        .into();
        obj.direction = match self.number("txflTextFlow") {
            Some(1 | 5) => "vertical",
            Some(3) => "down",
            _ => "",
        }
        .into();
    }

    fn read_fill(&self) -> Option<(FillX, String)> {
        let alpha = self.number("fillOpacity").map_or(0.0, |v| drawx::r2((1.0 - real(v)).clamp(0.0, 1.0) * 100.0));
        let first = self.color("fillColor", "#ffffff");
        match self.number("fillType").unwrap_or(0) {
            kind @ 4..=8 => {
                let mut stops: Vec<(f64, String)> = match self.get("fillShadeColors") {
                    Some(Value::Colors(list)) if list.len() > 1 => list.iter().map(|[c, at]| (real(*at) * 100.0, color_name(*c))).collect(),
                    _ => vec![(0.0, first), (100.0, self.color("fillBackColor", "#ffffff"))],
                };
                let mut f = FillX { alpha, ..Default::default() };
                let focus = self.number("fillFocus").unwrap_or(0).clamp(-100, 100);
                if matches!(kind, 5 | 6) {
                    let to = |name: &str| drawx::r2(real(self.number(name).unwrap_or(0)) * 100.0);
                    (f.kind, f.cx, f.cy) = ("square".into(), to("fillToLeft"), to("fillToTop"));
                    if focus == 0 {
                        stops = stops.into_iter().rev().map(|(at, c)| (100.0 - at, c)).collect();
                    }
                } else {
                    let a = (real(self.number("fillAngle").unwrap_or(0)) + if focus == 0 { 0.0 } else { 180.0 }).rem_euclid(360.0);
                    let (dx, dy) = (a.to_radians().sin(), -a.to_radians().cos());
                    let edge = |v: f64| if v > 0.01 { 0.0 } else if v < -0.01 { 100.0 } else { 50.0 };
                    (f.kind, f.angle, f.cx, f.cy) = ("linear".into(), drawx::r2(a), edge(dx), edge(dy));
                    if focus.abs() == 50 {
                        // (There and back again.)
                        let there: Vec<_> = stops.iter().map(|(at, c)| (at / 2.0, c.clone())).collect();
                        let back: Vec<_> = stops.iter().rev().skip(1).map(|(at, c)| (100.0 - at / 2.0, c.clone())).collect();
                        stops = there.into_iter().chain(back).collect();
                    }
                }
                f.stops = if stops.len() > 2 { stops.iter().map(|s| drawx::r2(s.0)).collect() } else { Vec::new() };
                f.colors = stops.into_iter().map(|s| s.1).collect();
                f.colors.iter().all(|c| !c.is_empty()).then_some((f, String::new()))
            }
            kind @ 1..=3 => {
                let Some(Value::Picture(src)) = self.get("fillBlip") else { return None };
                Some((FillX { kind: "picture".into(), src: src.clone(), mode: if kind == 3 { "fit" } else { "tile" }.into(), alpha, ..Default::default() }, String::new()))
            }
            _ if alpha > 0.0 => Some((FillX { alpha, ..Default::default() }, first)),
            _ => None,
        }
    }

    /// An outline of its own, in points.
    fn outline(&self, w: f32, h: f32) -> Option<GeoX> {
        let Some(Value::Points(all)) = self.get("pVerticies") else { return None };
        let edge = |name: &str, usual: i32| f64::from(self.number(name).unwrap_or(usual));
        let (l, t, r, b) = (edge("geoLeft", 0), edge("geoTop", 0), edge("geoRight", 21600), edge("geoBottom", 21600));
        let (sx, sy) = (f64::from(w) / (r - l).max(1.0), f64::from(h) / (b - t).max(1.0));
        let say = |p: &[i32; 2]| format!("{} {}", drawx::r2((f64::from(p[0]) - l) * sx), drawx::r2((f64::from(p[1]) - t) * sy));
        let parts = match self.get("pSegmentInfo") {
            Some(Value::Parts(p)) if !p.is_empty() => p.clone(),
            _ => {
                let round = matches!(self.number("shapePath"), Some(2 | 3));
                let n = (all.len().saturating_sub(1) / if round { 3 } else { 1 }) as u16;
                vec![0x4000, if round { 0x2000 } else { 0 } | n, if matches!(self.number("shapePath"), Some(1 | 3)) { 0x6001 } else { 0x8000 }]
            }
        };
        let (mut d, mut next, mut round) = (String::new(), all.iter(), false);
        for part in parts {
            let (sign, each, times) = match part >> 13 {
                0 => ("L", 1, usize::from(part & 0x1fff)),
                1 => ("C", 3, usize::from(part & 0x1fff)),
                2 => ("M", 1, 1),
                3 => {
                    d.push_str("Z ");
                    continue;
                }
                _ => continue,
            };
            for _ in 0..times {
                let points: Vec<String> = next.by_ref().take(each).map(say).collect();
                if points.len() < each {
                    break;
                }
                round |= sign == "C";
                d.push_str(&format!("{sign} {} ", points.join(" ")));
            }
        }
        (d.len() > 8).then(|| GeoX { kind: if round { "curve" } else { "poly" }.into(), size: vec![drawx::r2(w.into()), drawx::r2(h.into())], d: d.trim().into(), ..Default::default() })
    }
}

/// Is it placed by the page or its margins?
pub fn placed_by_page(fx: &ImageX) -> bool {
    !(fx.rel_h.is_empty() && fx.rel_v.is_empty())
}

/// A pattern as a small picture.
fn pattern(f: &FillX, under: &str) -> Option<String> {
    let on = |x: usize, y: usize| match f.pattern.as_str() {
        "horizontal" => y == 4,
        "vertical" => x == 4,
        "down" => x == y,
        "up" => x + y == 7,
        "cross" => x == 4 || y == 4,
        "diagonal" => x == y || x + y == 7,
        "p10" => (x, y) == (1, 1) || (x, y) == (5, 5),
        "p25" => y % 4 < 2 && (x + y / 4 * 2) % 4 < 2,
        _ => (x / 2 + y / 2) % 2 == 0,
    };
    crate::objx::PATTERNS.iter().find(|(n, ..)| *n == f.pattern)?;
    let rgb = |c: &str, usual: (u8, u8, u8)| util::rgb(&util::normalize_color(c)).unwrap_or(usual);
    let (ink, paper) = (rgb(&f.ink, (128, 128, 128)), rgb(under, (255, 255, 255)));
    let mut data = Vec::new();
    for at in 0..64 {
        let c = if on(at % 8, at / 8) { ink } else { paper };
        data.extend([c.0, c.1, c.2]);
    }
    Some(util::data_url(&crate::picconv::png(8, 8, 2, &data)?, "pattern.png"))
}

/// What is said of a picture's look.
pub fn picture(i: &Image) -> Props {
    let (mut p, fx) = (Props::default(), &i.fx);
    p.turned(fx);
    if let Some(cut) = fx.cut() {
        for (name, v) in ["cropFromTop", "cropFromRight", "cropFromBottom", "cropFromLeft"].into_iter().zip(cut) {
            if v > 0.0 {
                p.int(name, fixed(v.into()));
            }
        }
    }
    if fx.contrast != 0.0 {
        let c = f64::from(fx.contrast.clamp(-100.0, 99.0)) / 100.0;
        p.int("pictureContrast", fixed(if c > 0.0 { 1.0 / (1.0 - c) } else { 1.0 + c }));
    }
    if fx.brightness != 0.0 {
        p.int("pictureBrightness", (f64::from(fx.brightness.clamp(-100.0, 100.0)) * 327.68).round() as i32);
    }
    match fx.tone.as_str() {
        "gray" | "sepia" => p.int("pictureGray", 1),
        "black" => p.int("pictureBiLevel", 1),
        _ => {}
    }
    if !fx.border.is_empty() {
        let mut words = fx.border.split_whitespace();
        let width = words.next().and_then(util::parse_length).unwrap_or(0.75);
        let kind = match words.next() {
            Some("dashed") => "dash",
            Some("dotted") => "dot",
            Some("double") => "double",
            Some("none") => "none",
            _ => "",
        };
        p.line(&LineX { kind: kind.into(), cap: "flat".into(), ..Default::default() }, words.next().unwrap_or("#000000"), width.into());
    }
    p.shadow(fx);
    if !i.alt.is_empty() {
        p.put("wzDescription", Value::Text(i.alt.clone()));
    }
    p
}

/// What is said of a shape: its number among the ready ones, and the rest.
pub fn shape(s: &Shape) -> (i32, Props) {
    let (mut p, fx) = (Props::default(), &s.fx);
    let obj = fx.obj.as_deref().cloned().unwrap_or_default();
    let (w, h) = (f64::from(s.width.max(0.0)), f64::from(s.height.max(0.0)));
    p.turned(fx);
    let plain = obj.geo.as_ref().is_none_or(|g| g.d.is_empty());
    let name = obj.geo.as_ref().map_or(s.kind.as_str(), |g| g.kind.as_str());
    let round = obj.geo.as_ref().map_or(0, |g| g.round);
    let kind = match name {
        "rect" | "textbox" if plain && round > 0 => {
            p.int("adjustValue", (round.min(50) * 216) as i32);
            2
        }
        "textbox" if plain => 202,
        "rect" if plain && s.kind == "textbox" => 202,
        "rect" if plain => 1,
        "ellipse" if plain => 3,
        _ => FREE,
    };
    let d = drawx::outline(&s.kind, obj.geo.as_ref(), w, h);
    if kind == FREE {
        let (points, parts) = steps(&d);
        p.int("geoLeft", 0);
        p.int("geoTop", 0);
        p.int("geoRight", ((w * 20.0).round() as i32).max(1));
        p.int("geoBottom", ((h * 20.0).round() as i32).max(1));
        p.int("shapePath", 4);
        p.put("pVerticies", Value::Points(points));
        p.put("pSegmentInfo", Value::Parts(parts));
    }
    if kind == FREE && !d.ends_with('Z') {
        p.int("fFilled", 0);
    } else {
        p.fill(&obj.fill.clone().unwrap_or_default(), &s.fill);
    }
    p.line(&obj.line.clone().unwrap_or_default(), &s.stroke, s.stroke_width.into());
    p.shadow(fx);
    if !s.blocks.is_empty() || !s.text.is_empty() {
        for (i, name) in ["dyTextTop", "dxTextRight", "dyTextBottom", "dxTextLeft"].into_iter().enumerate() {
            p.int(name, emu(obj.pad.get(i).copied().unwrap_or(0.0)));
        }
        let middle = obj.valign == "middle" || (obj.valign.is_empty() && s.blocks.is_empty());
        p.int("anchorText", if middle { 1 } else { i32::from(obj.valign == "bottom") * 2 });
        match obj.direction.as_str() {
            "vertical" => p.int("txflTextFlow", 1),
            "down" => p.int("txflTextFlow", 3),
            _ => {}
        }
    }
    (kind, p)
}

/// An outline (M, L, C, Z with points) as its points (twentieths of a point) and its parts.
fn steps(d: &str) -> (Vec<[i32; 2]>, Vec<u16>) {
    let (mut points, mut parts, mut n) = (Vec::new(), Vec::new(), Vec::new());
    let mut sign = "";
    for token in d.split_whitespace() {
        let Ok(v) = token.parse::<f64>() else {
            if token == "Z" {
                parts.push(0x6001);
            }
            sign = token;
            n.clear();
            continue;
        };
        n.push((v * 20.0).round() as i32);
        let part = match (sign, n.len()) {
            ("M", 2) => 0x4000,
            ("L", 2) => 1,
            ("C", 6) => 0x2001,
            _ => continue,
        };
        points.extend(n.chunks(2).map(|p| [p[0], p[1]]));
        parts.push(part);
        if sign == "M" {
            sign = "L";
        }
        n.clear();
    }
    parts.push(0x8000);
    (points, parts)
}

// ───────────────────────── what our own programs read back

/// The members whose words are a file's data.
fn holds_data(name: &str) -> bool {
    matches!(name, "src" | "original" | "file" | "ole")
}

/// Goes through the data of everything in an object.
fn each_data(v: &mut serde_json::Value, act: &mut dyn FnMut(&mut String) -> Option<()>) -> Option<()> {
    match v {
        serde_json::Value::Array(list) => list.iter_mut().try_for_each(|v| each_data(v, act)),
        serde_json::Value::Object(map) => map.iter_mut().try_for_each(|(name, v)| match v {
            serde_json::Value::String(s) if holds_data(name) => act(s),
            _ => each_data(v, act),
        }),
        _ => Some(()),
    }
}

/// An object as our own data beside the one other programs read: everything of it, where the pictures
/// that stand in the file already (`there`) are named by their number.
pub fn kept(inline: &Inline, there: &[String]) -> String {
    let mut v = serde_json::to_value(inline).unwrap_or_default();
    each_data(&mut v, &mut |s| {
        if let Some(n) = there.iter().position(|t| t == s) {
            *s = format!("@{n}");
        }
        Some(())
    });
    v.to_string()
}

/// … and back, with the pictures read beside it.
pub fn restored(text: &str, there: &[String]) -> Option<Inline> {
    let mut v: serde_json::Value = serde_json::from_str(text).ok()?;
    each_data(&mut v, &mut |s| {
        if let Some(n) = s.strip_prefix('@').and_then(|n| n.parse::<usize>().ok()) {
            *s = there.get(n)?.clone();
        }
        Some(())
    })?;
    serde_json::from_value(v).ok()
}

/// Has a picture more to keep than its bytes and size?
pub fn more_than_plain(i: &Image) -> bool {
    !i.fx.is_empty() || i.graphic.is_some() || i.placement().0 != "inline" || !i.caption.is_empty() || !i.alt.is_empty()
}

/// Notes cannot stand in an object's words: they go.
pub fn without_notes(inline: &Inline) -> Inline {
    fn clean(blocks: &mut [Block]) {
        for b in blocks {
            match b {
                Block::Paragraph(p) => {
                    p.inlines.retain(|i| !matches!(i, Inline::Note { .. }));
                    for i in &mut p.inlines {
                        *i = without_notes(i);
                    }
                }
                Block::Table(t) => t.rows.iter_mut().flat_map(|r| &mut r.cells).for_each(|c| clean(&mut c.blocks)),
                _ => {}
            }
        }
    }
    let mut out = inline.clone();
    if let Inline::Shape(s) = &mut out {
        clean(&mut s.blocks);
        s.parts = s.parts.iter().map(without_notes).collect();
    }
    out
}

/// The picture as the older formats can hold it (PNG or JPEG), when it is or can be made one.
pub fn plain_picture(src: &str) -> Option<(String, Vec<u8>, &'static str)> {
    let (mime, bytes) = util::parse_data_url(src)?;
    match mime.as_str() {
        "image/png" => Some((src.to_string(), bytes, "png")),
        "image/jpeg" => Some((src.to_string(), bytes, "jpeg")),
        "image/bmp" => {
            let png = crate::picconv::bmp(&bytes)?;
            Some((util::data_url(&png, "picture.png"), png, "png"))
        }
        _ => None,
    }
}

// ───────────────────────── where an object stands

/// The box of an object (pt) and how the text goes by it, in the numbers both formats use.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct Spot {
    pub left: f32,
    pub top: f32,
    pub width: f32,
    pub height: f32,
    /// 0 and 2: around, 1: above and below, 3: not at all, 4: tight, 5: through.
    pub wrap: u8,
    /// The text's side: 0 both, 1 left, 2 right, 3 the wider one.
    pub side: u8,
    /// Across and down by: 0 the margins, 1 the page, 2 the column and its paragraph.
    pub by: [u8; 2],
    pub below: bool,
}

/// The place and look of a picture or shape: (size, wrap, align, x and y, distance, look).
type Placed<'a> = ((f32, f32), &'a str, &'a str, (f32, f32), f32, &'a ImageX);
pub fn placed(one: &Inline) -> Option<Placed<'_>> {
    Some(match one {
        Inline::Image(i) => {
            let (wrap, align) = i.placement();
            ((i.width, i.height), wrap, align, (i.x, i.y), i.dist, &i.fx)
        }
        Inline::Shape(s) => ((s.width, s.height), s.place.wrap.as_str(), s.place.align.as_str(), (s.place.x, s.place.y), s.place.dist, &s.fx),
        _ => return None,
    })
}

/// Does it stand in the text, as a letter?
pub fn in_line(one: &Inline) -> bool {
    placed(one).is_none_or(|(_, wrap, ..)| !matches!(wrap, "square" | "topBottom" | "behind" | "front"))
}

/// Where an object stands, with what its properties say of it.
pub fn spot(one: &Inline, p: &mut Props) -> Spot {
    let Some((size, wrap, align, place, dist, fx)) = placed(one) else { return Spot::default() };
    let mut s = Spot { width: size.0, height: size.1, wrap: 3, by: [2, 2], below: wrap == "behind", ..Default::default() };
    p.place(wrap, align, fx);
    let obj = fx.obj.as_deref();
    match wrap {
        "square" => {
            s.wrap = match obj.map_or("", |o| o.contour.as_str()) {
                "tight" => 4,
                "through" => 5,
                _ => 2,
            };
            s.side = match obj.map_or("", |o| o.side.as_str()) {
                "left" => 1,
                "right" => 2,
                "largest" => 3,
                _ => 0,
            };
        }
        "topBottom" => s.wrap = 1,
        _ => {}
    }
    if placed_by_page(fx) {
        let by = |r: &str| match r {
            "page" => 1,
            "margin" => 0,
            _ => 2,
        };
        (s.left, s.top, s.by) = (fx.rel_x, fx.rel_y, [by(&fx.rel_h), by(&fx.rel_v)]);
    } else if matches!(wrap, "behind" | "front") {
        (s.left, s.top) = place;
    } else if let Some([x, y]) = obj.and_then(|o| o.at.get(..2)) {
        (s.left, s.top) = (*x as f32, *y as f32);
    }
    if matches!(wrap, "square" | "topBottom") {
        for (i, name) in ["dyWrapDistTop", "dxWrapDistRight", "dyWrapDistBottom", "dxWrapDistLeft"].into_iter().enumerate() {
            p.int(name, emu(obj.and_then(|o| o.margins.get(i)).copied().unwrap_or(dist.into()).max(0.0)));
        }
    }
    s
}

/// Puts an object where it was found.
pub fn put(one: &mut Inline, s: &Spot, p: &Props, order: i32) {
    let in_text = p.has("fPseudoInline") || p.number("posrelh") == Some(3);
    let wrap = match s.wrap {
        _ if in_text => return,
        1 => "topBottom",
        3 if s.below || p.has("fBehindDocument") => "behind",
        3 => "front",
        _ => "square",
    };
    let fx = match one {
        Inline::Image(i) => &mut i.fx,
        Inline::Shape(s) => &mut s.fx,
        _ => return,
    };
    p.read_place(fx);
    let by = |now: &mut String, name: &str, code: u8| {
        if p.number(name).is_none() && code < 2 {
            *now = ["margin", "page"][usize::from(code)].into();
        }
    };
    by(&mut fx.rel_h, "posrelh", s.by[0]);
    by(&mut fx.rel_v, "posrelv", s.by[1]);
    let side = fx.align_h.clone();
    if placed_by_page(fx) {
        (fx.rel_x, fx.rel_y) = (if side.is_empty() { s.left } else { 0.0 }, if fx.align_v.is_empty() { s.top } else { 0.0 });
    } else {
        (fx.align_h, fx.align_v) = Default::default();
    }
    fx.order = order;
    let mut dist = 0.0;
    if matches!(wrap, "square" | "topBottom") {
        let far = |name: &str, usual: f64| p.number(name).map_or(usual, |v| drawx::r2(pt(v)));
        let m = vec![far("dyWrapDistTop", 0.0), far("dxWrapDistRight", 9.0), far("dyWrapDistBottom", 0.0), far("dxWrapDistLeft", 9.0)];
        dist = m[3] as f32;
        if m.iter().any(|v| *v != m[3]) {
            fx.more().margins = m;
        }
        if !placed_by_page(fx) && (s.left != 0.0 || s.top != 0.0) && side.is_empty() {
            fx.more().at = vec![drawx::r2(s.left.into()), drawx::r2(s.top.into())];
        }
        if matches!(s.wrap, 4 | 5) {
            fx.more().contour = if s.wrap == 4 { "tight" } else { "through" }.into();
        }
        if (1..=3).contains(&s.side) {
            fx.more().side = ["left", "right", "largest"][usize::from(s.side) - 1].into();
        }
    }
    let (x, y) = if matches!(wrap, "behind" | "front") { (util::round2(s.left), util::round2(s.top)) } else { (0.0, 0.0) };
    match one {
        Inline::Image(i) => {
            i.set_placement(wrap, &side);
            (i.x, i.y, i.dist) = (x, y, dist);
        }
        Inline::Shape(s) => s.place = Place::new(wrap, &side, x, y, dist),
        _ => {}
    }
}

/// A file of calls (WMF, EMF) a picture was made from: its kind and what the older formats hold of it.
pub fn calls(i: &Image) -> Option<(&'static str, Vec<u8>)> {
    let (_, bytes) = util::parse_data_url(&i.fx.obj.as_ref()?.file)?;
    match bytes.as_slice() {
        [0xd7, 0xcd, 0xc6, 0x9a, rest @ ..] if rest.len() > 18 => Some(("wmf", rest[18..].to_vec())),
        [1 | 2, 0, 9, 0, ..] => Some(("wmf", bytes)),
        b if b.get(40..44) == Some(b" EMF") => Some(("emf", bytes)),
        _ => None,
    }
}

/// A picture file found in a document, as it can be shown, with the file itself kept.
pub fn found(bytes: &[u8], name: &str) -> Image {
    let mut i = Image::default();
    match crate::picconv::shown(bytes, name) {
        Some((shown, as_name)) => {
            i.src = util::data_url(&shown, &as_name);
            i.fx.more().file = util::data_url(bytes, name);
        }
        None => i.src = util::data_url(bytes, name),
    }
    i
}
