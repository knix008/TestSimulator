//! Shapes, text boxes, lines, groups, decorative text and pictures as Office Drawing shapes.
//!
//! A preset the drawing records know keeps its type and adjust values; any other outline (presets newer than the
//! format, freeforms, ink strokes, presets adjusted in ways the records cannot say) is written as its path. Diagrams
//! are the group of their shapes, equations their source text. Decorative text is the format's own kind of it.

use super::feat::{self, Fx};
use super::{w16, w32, Externs, Font, Palette, StyleTables};
use crate::io::xls_adjust;
use crate::io::xls_draw::{hold_of, picture_data, txo, Area, Object, Place, Plan, Props, OBJ_END, OBJ_USUAL};
use crate::shapes::{self, PT};
use crate::Workbook;
use serde_json::Value as Json;
use slidecore::geom;
use slidecore::model::{Crop, El, Fill, Line, Para, Run, TextBody};

/// Units of a group's own coordinates in a point.
const UNIT: f64 = 100.0;
const EMU: f64 = 12700.0;
/// The size of the box outlines are written in.
const BOX: f64 = 21600.0;

/// The text warps of the records and of our decorative text.
pub(crate) const WARPS: [(u16, &str); 24] = [
    (136, "none"),
    (137, "stop"),
    (138, "triangle"),
    (139, "triangleInverted"),
    (140, "chevron"),
    (141, "chevronInverted"),
    (144, "archUp"),
    (145, "archDown"),
    (146, "circle"),
    (152, "curveUp"),
    (153, "curveDown"),
    (156, "wave1"),
    (157, "wave2"),
    (158, "doubleWave"),
    (160, "inflate"),
    (161, "deflate"),
    (162, "inflateBottom"),
    (163, "deflateBottom"),
    (164, "inflateTop"),
    (165, "deflateTop"),
    (168, "fadeRight"),
    (169, "fadeLeft"),
    (172, "slantUp"),
    (173, "slantDown"),
];

/// What the objects of a workbook are made with.
pub(super) struct Cx<'a> {
    pub wb: &'a Workbook,
    pub fx: &'a Fx<'a>,
    pub tables: &'a mut StyleTables,
    pub ext: &'a mut Externs,
    pub pal: &'a mut Palette,
    pub plan: Plan,
    /// The last object id given out on the sheet.
    pub last: u16,
}

fn fixed(v: f64) -> u32 {
    (v * 65536.0).round().clamp(-2.0e9, 2.0e9) as i32 as u32
}

fn emu(pt: f64) -> u32 {
    (pt * EMU).round().clamp(-2.0e9, 2.0e9) as i32 as u32
}

/// A colour as the drawing records keep it (red in the low byte).
fn color(c: &str) -> Option<u32> {
    slidecore::util::rgb(c).map(|(r, g, b)| u32::from(r) | u32::from(g) << 8 | u32::from(b) << 16)
}

impl Cx<'_> {
    pub fn id(&mut self) -> u16 {
        self.last = self.last.wrapping_add(1);
        self.last
    }

    /// The index of a font, added when it is new.
    fn font(&mut self, r: &Run) -> u16 {
        let font = Font {
            name: if r.font.is_empty() { super::DEFAULT_FONT.into() } else { r.font.chars().take(31).collect() },
            twips: (r.size.clamp(1.0, 409.0) * 20.0).round() as u16,
            bold: r.bold,
            italic: r.italic,
            underline: r.underline as u8,
            vert: 0,
            strike: r.strike,
            color: self.pal.index(&r.color).unwrap_or(0x7FFF),
        };
        let fonts = &mut self.tables.fonts;
        let at = fonts.iter().position(|f| *f == font).unwrap_or_else(|| {
            fonts.push(font);
            fonts.len() - 1
        });
        // Font index 4 does not exist in the format.
        if at == 0 {
            0
        } else {
            at as u16 + 4
        }
    }

    /// The tokens of a reference to cells ("Sheet1!$A$1") or of a name; None when the format cannot say it.
    pub fn reference(&mut self, text: &str) -> Option<Vec<u8>> {
        let tokens = feat::tokens(self.fx, self.ext, &format!("={}", text.trim().trim_start_matches('=')), true)?;
        // One token only: a name, or cells with or without a sheet.
        let one = match tokens.first()? & 0x1F {
            0x03 | 0x04 => 5,
            0x1A => 7,
            0x05 => 9,
            0x1B => 11,
            _ => return None,
        };
        (tokens.len() == one).then_some(tokens)
    }

    /// Shapes and pictures of a sheet, in their order.
    pub fn shapes(&mut self, si: usize) -> Vec<Object> {
        let wb = self.wb;
        let mut out = Vec::new();
        for s in shapes::stack(&wb.doc.sheets[si]) {
            let el = shapes::with_link_text(wb, si, &s);
            let Some(mut o) = self.element(&el, None) else { continue };
            let (x, y, w, h) = shapes::cell_box(&el);
            o.place = Place::Cells(Area { x, y, w, h }, hold_of(&s.anchor));
            o.grbit = OBJ_USUAL & !(s.unlocked as u16) & !((s.no_print as u16) << 4);
            if let (false, Some(text)) = (s.text_link.is_empty(), &el.text) {
                if let Some(t) = self.reference(&s.text_link) {
                    o.text = Some(self.text(text, Some(&t)));
                }
            }
            out.push(o);
        }
        out
    }

    /// A linked picture: the picture the page drew, with the range it shows.
    pub fn camera(&mut self, cam: &crate::misc::Camera, src: &str) -> Option<Object> {
        let pib = self.plan.picture(src)?;
        let id = self.id();
        let mut o = Object::picture(pib, id, Place::Cells(Area { x: cam.x, y: cam.y, w: cam.w, h: cam.h }, 2));
        let source = self.reference(&cam.source);
        // Bit 7: a picture of a range, which the program draws again when the cells change.
        o.data = picture_data(if source.is_some() { 0x0081 } else { 0x0001 }, source.as_deref());
        o.props.text(0x0380, &format!("{}{}", crate::misc::api::LINKED_PICTURE, cam.source));
        o.props.text(0x0381, cam.alt.as_deref().unwrap_or(""));
        Some(o)
    }

    /// An element; `group` is the corner of the group it is in. None when there is nothing to draw.
    fn element(&mut self, el: &El, group: Option<(f64, f64)>) -> Option<Object> {
        let place = match group {
            None => Place::Cells(Area::default(), 0),
            Some((x0, y0)) => {
                let (x, y, w, h) = shapes::cell_box(el);
                let u = |v: f64, o: f64| ((v * PT - o) * UNIT).round().clamp(-2.0e9, 2.0e9) as i32;
                Place::Group([u(x, x0), u(y, y0), u(x + w, x0), u(y + h, y0)])
            }
        };
        let mut o = match el.kind.as_str() {
            "group" => self.group(el, &el.children, place)?,
            "diagram" if !el.children.is_empty() => self.group(el, &el.children, place)?,
            "ink" => self.group(el, &slidecore::ink::shapes(el), place)?,
            "image" => match el.src.as_deref().and_then(|s| self.plan.picture(s)) {
                Some(pib) => self.picture(el, pib, place),
                None => {
                    // A picture this format does not hold: an empty frame keeps its place.
                    let line = el.line.clone().unwrap_or_else(|| Line::new("#a6a6a6", 0.75));
                    self.shape(&El { kind: "shape".into(), shape: Some("rect".into()), fill: Some(Fill::None), line: Some(line), src: None, ..el.clone() }, place)
                }
            },
            "object" => self.file(el, place)?,
            "wordart" => self.art(el, place),
            "math" => {
                let m = el.math.clone().unwrap_or_default();
                let run = Run { text: m.latex, size: if m.size > 0.0 { m.size } else { 11.0 }, color: if m.color.is_empty() { "#000000".into() } else { m.color }, ..Default::default() };
                let text = TextBody { paragraphs: vec![Para { align: "center".into(), runs: vec![run], ..Default::default() }], v_align: "middle".into(), ..Default::default() };
                self.shape(&El { kind: "text".into(), text: Some(text), math: None, ..el.clone() }, place)
            }
            "diagram" => {
                let line = |n: &slidecore::model::DiagramNode| Run { text: format!("{}• {}", "  ".repeat(n.level as usize), n.text), size: 11.0, ..Default::default() };
                let paragraphs = el.diagram.iter().flat_map(|d| &d.nodes).map(|n| Para { runs: vec![line(n)], ..Default::default() }).collect();
                self.shape(&El { kind: "text".into(), text: Some(TextBody { paragraphs, ..Default::default() }), diagram: None, ..el.clone() }, place)
            }
            _ => self.shape(el, place),
        };
        o.key = el.id.clone();
        o.sites = slidecore::pptx::side_sites(el.shape.as_deref().unwrap_or(""));
        if el.flip_h {
            o.flags |= 0x40;
        }
        if el.flip_v {
            o.flags |= 0x80;
        }
        if el.rot != 0.0 {
            // With exactly one flip the format turns the other way.
            o.props.set(0x0004, fixed(if el.flip_h != el.flip_v { -el.rot } else { el.rot }));
        }
        o.props.text(0x0380, &el.name);
        o.props.text(0x0381, &el.alt);
        if let Some(m) = el.link.as_deref().and_then(|l| l.strip_prefix(shapes::MACRO)) {
            o.action = self.ext.action(m);
        } else if let Some(l) = el.link.as_deref().filter(|l| !l.is_empty()) {
            o.props.data(0x0382, feat::hyperlink(l));
            o.props.set(0x03BF, 0x0008_0008); // a press follows the link
        }
        if let Some(c) = &el.conn {
            o.conn = [&c.start, &c.end].map(|e| e.as_ref().map(|g| (g.id.clone(), g.site.min(3))));
        }
        Some(o)
    }

    fn group(&mut self, el: &El, children: &[El], place: Place) -> Option<Object> {
        let id = self.id();
        let inside: Vec<Object> = children.iter().filter_map(|c| self.element(c, Some((el.x, el.y)))).collect();
        if inside.is_empty() {
            return None;
        }
        let mut o = Object::new(0, 0, id, place);
        o.data = [&[6, 0, 2, 0, 0, 0][..], &OBJ_END].concat();
        let size = |v: f64| ((v * UNIT).round() as i32).max(1);
        o.group = Some(([0, 0, size(el.w), size(el.h)], inside));
        Some(o)
    }

    fn picture(&mut self, el: &El, pib: u32, place: Place) -> Object {
        let id = self.id();
        let mut o = Object::picture(pib, id, place);
        let p = &mut o.props;
        let Crop { l, t, r, b } = el.crop.clone().unwrap_or_default();
        for (id, v) in [(0x0100, t), (0x0101, b), (0x0102, l), (0x0103, r)] {
            if v != 0.0 {
                p.set(id, fixed(v));
            }
        }
        if el.contrast != 0.0 {
            let c = el.contrast.clamp(-1.0, 0.99);
            p.set(0x0108, fixed(if c > 0.0 { 1.0 / (1.0 - c) } else { 1.0 + c }));
        }
        if el.bright != 0.0 {
            p.set(0x0109, (el.bright.clamp(-1.0, 1.0) * 32768.0).round() as i32 as u32);
        }
        if el.line.is_some() {
            line_props(p, el.line.as_ref());
        }
        shadow_props(p, el);
        o
    }

    /// A file: its picture, and the number of the storage it goes into.
    fn file(&mut self, el: &El, place: Place) -> Option<Object> {
        let (data, picture) = slidecore::embed::file_and_picture(el)?;
        let (prog, storage) = slidecore::embed::stored(&el.file, &data)?;
        let label = || slidecore::chartpic::file_label(&el.file, el.w, el.h);
        let url = |b: &[u8]| slidecore::util::data_url(b, "picture");
        let pib = self.plan.picture(&url(&picture)).or_else(|| self.plan.picture(&url(&label())))?;
        let mut o = self.picture(el, pib, place);
        self.plan.files.push(storage);
        o.data = crate::io::xls_draw::file_data(&prog, self.plan.files.len() as u32);
        Some(o)
    }

    fn shape(&mut self, el: &El, place: Place) -> Object {
        let name = el.shape.as_deref().unwrap_or(if el.kind == "line" { "line" } else { "rect" });
        let connector = match name {
            "line" => Some(20),
            "straightConnector1" => Some(32),
            _ => [("bentConnector", 31), ("curvedConnector", 35)].iter().find_map(|(n, first)| name.strip_prefix(n)?.parse::<u16>().ok().filter(|k| (2..=5).contains(k)).map(|k| first + k)),
        };
        let is_line = el.kind == "line" || connector.is_some();
        let spt = if is_line {
            connector.unwrap_or(20)
        } else if el.custom.is_some() {
            0
        } else if el.kind == "text" && name == "rect" {
            202
        } else {
            // The records' trapezoid stands on its head: ours goes by its path.
            slidecore::ppt::SHAPE_TYPES.iter().find(|s| s.1 == name && s.0 != 8).map_or(0, |s| s.0)
        };
        let adjust = if matches!(spt, 0 | 20 | 32 | 202) { Some(Vec::new()) } else { xls_adjust::binary(spt, name, el.adj.as_ref(), el.w.max(0.01), el.h.max(0.01)) };
        let spt = if adjust.is_none() && !is_line { 0 } else { spt };
        let id = self.id();
        let ot = match spt {
            20 => 1,
            1 => 2,
            3 => 3,
            202 => 6,
            _ => 0x1E,
        };
        let mut o = Object::new(spt, ot, id, place);
        if is_line {
            o.flags |= 0x100;
        }
        let p = &mut o.props;
        for (i, v) in adjust.into_iter().flatten().enumerate() {
            p.set(0x0147 + i as u16, v as u32);
        }
        if spt == 0 {
            path_props(p, el, name);
        }
        if is_line {
            p.set(0x01BF, 0x0010_0000);
            line_props(p, Some(&el.line.clone().unwrap_or_else(|| Line::new("#000000", 0.75))));
            if let Some(a) = &el.arrow {
                let head = |k: &str| ["none", "triangle", "stealth", "diamond", "oval", "arrow"].iter().position(|x| *x == k).unwrap_or(0) as u32;
                p.set(0x01D0, head(&a.tail));
                p.set(0x01D1, head(&a.head));
                p.set(0x01FF, 0x0018_0018);
            }
        } else {
            fill_props(p, el.fill.as_ref(), &mut self.plan);
            line_props(p, el.line.as_ref());
        }
        shadow_props(p, el);
        if let Some(t) = &el.text {
            for (id, v) in [0x0081, 0x0082, 0x0083, 0x0084].into_iter().zip(t.insets) {
                p.set(id, emu(v));
            }
            p.set(0x0085, if t.wrap { 0 } else { 2 });
            p.set(
                0x0087,
                match t.v_align.as_str() {
                    "middle" | "center" => 1,
                    "bottom" => 2,
                    _ => 0,
                },
            );
            if t.vertical {
                p.set(0x0088, 1);
            }
            p.set(0x00BF, if t.autofit == "resize" { 0x000A_0002 } else { 0x000A_0000 });
            o.text = Some(self.text(t, None));
        }
        o
    }

    /// The text of a shape: its characters with their fonts. The alignment is one for all of it: the first
    /// paragraph's. `link` are the tokens of the cell it comes from.
    fn text(&mut self, t: &TextBody, link: Option<&[u8]>) -> Vec<u8> {
        let (mut text, mut at, mut empty) = (String::new(), 0, 0);
        let mut runs: Vec<(usize, u16)> = Vec::new();
        for (i, p) in t.paragraphs.iter().enumerate() {
            let mut head = String::from(if i > 0 { "\n" } else { "" });
            if let Some(b) = &p.bullet {
                head.push_str(&"  ".repeat(p.level as usize));
                if b.kind == "number" {
                    let before = t.paragraphs[..i].iter().rev().take_while(|q| q.level >= p.level && q.bullet.is_some()).filter(|q| q.level == p.level).count();
                    head.push_str(&format!("{}. ", b.start_at as usize + before));
                } else {
                    head.push_str(&format!("{} ", if b.char.is_empty() { "•" } else { &b.char }));
                }
            }
            let mut add = |piece: &str, font: Option<u16>| {
                if let Some(f) = font.filter(|f| !piece.is_empty() && runs.last().is_none_or(|l| l.1 != *f)) {
                    runs.push((at, f));
                }
                at += piece.encode_utf16().count();
                text.push_str(piece);
            };
            for r in &p.runs {
                empty = self.font(r);
                add(&std::mem::take(&mut head), Some(empty));
                add(&if r.caps { r.text.to_uppercase() } else { r.text.clone() }, Some(empty));
            }
            add(&head, None);
        }
        match runs.first_mut() {
            Some(r) => r.0 = 0,
            None => runs.push((0, empty)),
        }
        let h = match t.paragraphs.first().map(|p| p.align.as_str()) {
            Some("center") => 2,
            Some("right") => 3,
            Some("justify") => 4,
            _ => 1,
        };
        let v = match t.v_align.as_str() {
            "middle" | "center" => 2,
            "bottom" => 3,
            _ => 1,
        };
        txo(&text, &runs, h << 1 | v << 4 | 0x0200, if t.vertical { 3 } else { 0 }, empty, link)
    }

    /// Decorative text.
    fn art(&mut self, el: &El, place: Place) -> Object {
        let a = el.art.clone().unwrap_or_default();
        let s = |v: &Json, k: &str| v.get(k).and_then(Json::as_str).unwrap_or("").to_string();
        let n = |v: &Json, k: &str, d: f64| v.get(k).and_then(Json::as_f64).unwrap_or(d);
        let on = |k: &str, d: bool| a.get(k).and_then(Json::as_bool).unwrap_or(d);
        let warp = s(&a, "warp");
        let id = self.id();
        let mut o = Object::new(WARPS.iter().find(|w| w.1 == warp).map_or(136, |w| w.0), 0x1E, id, place);
        let p = &mut o.props;
        p.text(0x00C0, &s(&a, "text").replace('\n', "\r\n"));
        p.set(
            0x00C2,
            match s(&a, "align").as_str() {
                "left" => 2,
                "right" => 3,
                _ => 1,
            },
        );
        p.set(0x00C3, fixed(n(&a, "size", 40.0)));
        let font = s(&a, "font");
        p.text(0x00C5, if font.is_empty() { super::DEFAULT_FONT } else { &font });
        // Bold (bit 5), italic (bit 4), drawn as decorative text (bit 14).
        p.set(0x00FF, 0x4030 << 16 | 0x4000 | (on("bold", true) as u32) << 5 | (on("italic", false) as u32) << 4);
        let f = a.get("fill").cloned().unwrap_or_default();
        let main = Some(s(&f, "color")).filter(|c| color(c).is_some()).unwrap_or_else(|| "#2f5496".into());
        let stop = |pos: f64, c: &str| slidecore::model::Stop::new(pos, c);
        let fill = match s(&f, "kind").as_str() {
            "none" => Fill::None,
            "gradient" => Fill::Gradient { stops: vec![stop(0.0, &main), stop(1.0, &s(&f, "color2"))], angle: n(&f, "angle", 90.0), radial: false },
            _ => Fill::solid(&main),
        };
        fill_props(p, Some(&fill), &mut self.plan);
        let line = a.get("outline").filter(|o| o.is_object()).map(|o| Line::new(&s(o, "color"), n(o, "width", 1.0)));
        line_props(p, line.as_ref());
        if let Some(x) = a.get("shadow").filter(|o| o.is_object()) {
            let shadow = slidecore::model::Shadow { color: s(x, "color"), alpha: n(x, "opacity", 0.5), dx: n(x, "dx", 2.0), dy: n(x, "dy", 2.0), blur: n(x, "blur", 3.0) };
            shadow_props(p, &El { shadow: Some(shadow), ..Default::default() });
        }
        o
    }
}

fn fill_props(p: &mut Props, fill: Option<&Fill>, plan: &mut Plan) {
    match fill {
        Some(Fill::Solid { color: c, alpha, .. }) => {
            p.set(0x0181, color(c).unwrap_or(0xFF_FFFF));
            if *alpha < 1.0 {
                p.set(0x0182, fixed(alpha.clamp(0.0, 1.0)));
            }
            p.set(0x01BF, 0x0010_0010);
        }
        Some(Fill::Gradient { stops, angle, radial }) if !stops.is_empty() => {
            let (a, b) = (&stops[0], &stops[stops.len() - 1]);
            p.set(0x0180, if *radial { 5 } else { 7 });
            p.set(0x0181, color(&a.color).unwrap_or(0));
            p.set(0x0182, fixed(a.alpha.clamp(0.0, 1.0)));
            p.set(0x0183, color(&b.color).unwrap_or(0));
            p.set(0x0184, fixed(b.alpha.clamp(0.0, 1.0)));
            if *radial {
                for id in 0x018D..=0x0190 {
                    p.set(id, 0x8000); // from the middle
                }
            } else {
                // The records count from "top to bottom", the other way round.
                let turn = (angle - 90.0).rem_euclid(360.0);
                p.set(0x018B, fixed(if turn > 180.0 { turn - 360.0 } else { turn }));
            }
            p.set(0x018C, 100);
            if stops.len() > 2 {
                let mut d = array(stops.len(), 8);
                for s in stops {
                    w32(&mut d, color(&s.color).unwrap_or(0));
                    w32(&mut d, fixed(s.pos.clamp(0.0, 1.0)));
                }
                p.data(0x0197, d);
            }
            p.set(0x01BF, 0x0010_0010);
        }
        Some(Fill::Image { src, fit }) => match plan.picture(src) {
            Some(pib) => {
                p.set(0x0180, if fit.as_deref() == Some("tile") { 2 } else { 3 });
                p.set(0x4186, pib);
                p.set(0x01BF, 0x0010_0010);
            }
            None => p.set(0x01BF, 0x0010_0000),
        },
        _ => p.set(0x01BF, 0x0010_0000),
    }
}

fn line_props(p: &mut Props, line: Option<&Line>) {
    let Some((l, c)) = line.filter(|l| l.width > 0.0).and_then(|l| Some((l, color(&l.color)?))) else {
        p.set(0x01FF, 0x0008_0000);
        return;
    };
    p.set(0x01C0, c);
    if l.alpha < 1.0 {
        p.set(0x01C1, fixed(l.alpha.clamp(0.0, 1.0)));
    }
    p.set(0x01CB, emu(l.width));
    let d = l.dash.to_ascii_lowercase();
    let long = (d.contains("lg") || d.contains("long")) as u32;
    let dash = match () {
        _ if d.contains("dotdot") => 10,
        _ if d.contains("dashdot") => 8 + long,
        _ if d.contains("dash") => 6 + long,
        _ if d.contains("dot") => 5,
        _ => 0,
    };
    if dash != 0 {
        p.set(0x01CE, dash);
    }
    p.set(0x01FF, 0x0008_0008);
}

fn shadow_props(p: &mut Props, el: &El) {
    let Some(s) = &el.shadow else { return };
    p.set(0x0201, color(&s.color).unwrap_or(0));
    p.set(0x0204, fixed(s.alpha.clamp(0.0, 1.0)));
    p.set(0x0205, emu(s.dx));
    p.set(0x0206, emu(s.dy));
    p.set(0x021C, emu(s.blur));
    p.set(0x023F, 0x0002_0002);
}

/// The head of an array property: how many, and how large each is.
fn array(n: usize, size: u16) -> Vec<u8> {
    let mut d = Vec::new();
    for v in [n as u16, n as u16, size] {
        w16(&mut d, v);
    }
    d
}

/// An outline as its path: the points, and how they are joined.
fn path_props(p: &mut Props, el: &El, name: &str) {
    let (w, h, paths) = match &el.custom {
        Some(c) => (c.w, c.h, vec![geom::SubPath { d: c.path.clone(), fill: "norm".into(), stroke: true }]),
        None => {
            let (w, h) = (el.w.max(0.01), el.h.max(0.01));
            (w, h, geom::preset_or_rect(name, w, h, &el.adj.clone().unwrap_or_default()).paths)
        }
    };
    let (kx, ky) = (BOX / w.max(0.0001), BOX / h.max(0.0001));
    let mut points: Vec<[i16; 2]> = Vec::new();
    let mut parts: Vec<u16> = Vec::new();
    for path in &paths {
        let mut last = (0.0, 0.0);
        for (c, v) in geom::parse_svg_path(&path.d) {
            let pts: Vec<(f64, f64)> = v.chunks_exact(2).map(|q| (q[0], q[1])).collect();
            let mut add = |part: u16, list: &[(f64, f64)]| {
                // A record's array has at most 65,535 bytes of places for them.
                if points.len() + list.len() <= 16_000 {
                    parts.push(part);
                    points.extend(list.iter().map(|q| [(q.0 * kx).round() as i16, (q.1 * ky).round() as i16]));
                }
            };
            match c.to_ascii_uppercase() {
                'M' => pts.iter().enumerate().for_each(|(i, q)| add(if i == 0 { 0x4000 } else { 0x0001 }, &[*q])),
                'L' => pts.iter().for_each(|q| add(0x0001, &[*q])),
                'C' => pts.chunks_exact(3).for_each(|q| add(0x2001, q)),
                'Q' => {
                    for q in pts.chunks_exact(2) {
                        let mid = |a: (f64, f64), b: (f64, f64)| (a.0 + (b.0 - a.0) * 2.0 / 3.0, a.1 + (b.1 - a.1) * 2.0 / 3.0);
                        add(0x2001, &[mid(last, q[0]), mid(q[1], q[0]), q[1]]);
                        last = q[1];
                    }
                }
                'Z' => add(0x6001, &[]),
                _ => {}
            }
            last = pts.last().copied().unwrap_or(last);
        }
        if path.fill == "none" {
            parts.push(0xAA00);
        }
        if !path.stroke {
            parts.push(0xAB00);
        }
        parts.push(0x8000);
    }
    p.set(0x0142, BOX as u32);
    p.set(0x0143, BOX as u32);
    p.set(0x0144, 4); // any mix of lines and curves
    let mut d = array(points.len(), 0xFFF0); // each two 16-bit numbers
    points.iter().flatten().for_each(|v| w16(&mut d, *v as u16));
    p.data(0x0145, d);
    let mut d = array(parts.len(), 2);
    parts.iter().for_each(|v| w16(&mut d, *v));
    p.data(0x0146, d);
}
