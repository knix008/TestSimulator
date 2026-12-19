//! The drawing objects of the binary format: the records under a "gso ", "eqed" or "form" control.

use super::super::hwp_form;
use super::super::hwp_object::{self, head, File, Kind, Part, RawLine, RawObject, RawText, GRADIENTS, LINES, MODES};
use super::super::hwp_table::{RawCaption, RawPlace};
use super::super::hwpdoc::{self, Mapper, ParaOut};
use super::{bin_data, lists, read_paragraphs, Bytes, Ctx, Tree};
use crate::drawx::{r2, ArtX, CastX, FillX, LineX};

const SHAPE_COMPONENT: u16 = 76;
const LINE: u16 = 78;
const RECT: u16 = 79;
const ELLIPSE: u16 = 80;
const ARC: u16 = 81;
const POLYGON: u16 = 82;
const CURVE: u16 = 83;
const OLE: u16 = 84;
const PICTURE: u16 = 85;
const CONTAINER: u16 = 86;
const CTRL_DATA: u16 = 87;
const EQEDIT: u16 = 88;
const TEXTART: u16 = 90;
const FORM_OBJECT: u16 = 91;
const VIDEO: u16 = 98;

fn f64_at(b: &Bytes, at: usize) -> f64 {
    let v = f64::from_bits(u64::from(b.u32(at)) | (u64::from(b.u32(at + 4)) << 32));
    if v.is_finite() { v } else { 0.0 }
}
fn f32_at(b: &Bytes, at: usize) -> f64 {
    let v = f64::from(f32::from_bits(b.u32(at)));
    if v.is_finite() { v } else { 0.0 }
}
fn long(b: &Bytes, at: usize) -> f64 {
    f64::from(b.i32(at))
}
/// A size (some files have one under nothing).
fn span(b: &Bytes, at: usize) -> f64 {
    long(b, at).max(0.0)
}
fn point(b: &Bytes, at: usize) -> [f64; 2] {
    [long(b, at), long(b, at + 4)]
}

/// a·b of two matrices [a, b, tx, c, d, ty].
pub fn times(m: [f64; 6], n: [f64; 6]) -> [f64; 6] {
    [
        m[0] * n[0] + m[1] * n[3],
        m[0] * n[1] + m[1] * n[4],
        m[0] * n[2] + m[1] * n[5] + m[2],
        m[3] * n[0] + m[4] * n[3],
        m[3] * n[1] + m[4] * n[4],
        m[3] * n[2] + m[4] * n[5] + m[5],
    ]
}

/// A line's width, look and colour from their three numbers.
fn line(color: u32, width: i32, attr: u32, edge: u8, alpha: u8) -> RawLine {
    let kind = LINES.get((attr & 0x3F) as usize).copied().unwrap_or("");
    let ends = |at: u32| (attr >> at) & 0x3F;
    let heads = (ends(10), ends(16));
    RawLine {
        color: hwpdoc::colorref(color),
        width: f64::from(width.max(0)),
        look: LineX {
            kind: kind.into(),
            cap: ["", "flat", "square"].get(((attr >> 6) & 0xF) as usize).copied().unwrap_or("").into(),
            head: head(heads.0, attr & (1 << 30) != 0),
            tail: head(heads.1, attr & (1 << 31) != 0),
            head_size: if heads.0 > 0 { ((attr >> 22) & 0xF).min(8) } else { 0 },
            tail_size: if heads.1 > 0 { ((attr >> 26) & 0xF).min(8) } else { 0 },
            edge: ["", "outer", "inner"].get(usize::from(edge)).copied().unwrap_or("").into(),
            alpha: (f64::from(alpha) / 2.55).round(),
        },
    }
}

/// A fill: (its colour, the rest, the number of its picture); `at` moves past it.
pub fn fill(b: &Bytes, at: &mut usize) -> (String, FillX, String) {
    let kind = b.u32(*at);
    let mut p = *at + 4;
    let (mut color, mut f, mut picture) = (String::new(), FillX::default(), String::new());
    if kind & 1 != 0 {
        if b.u32(p) >> 24 == 0 {
            color = hwpdoc::colorref(b.u32(p));
        }
        if let Some(name) = usize::try_from(b.i32(p + 8)).ok().and_then(|k| crate::export::hwpplan::HATCHES.get(k)) {
            (f.kind, f.pattern, f.ink) = ("pattern".into(), name.to_string(), hwpdoc::colorref(b.u32(p + 4)));
        }
        p += 12;
    }
    if kind & 4 != 0 {
        let count = b.u32(p + 17).min(256) as usize;
        f.kind = GRADIENTS.get(usize::from(b.u8(p))).copied().unwrap_or("linear").into();
        (f.angle, f.cx, f.cy, f.steps) = (long(b, p + 1), long(b, p + 5), long(b, p + 9), b.u32(p + 13).min(255));
        p += 21;
        if count > 2 {
            f.stops = (0..count).map(|k| r2((long(b, p + k * 4)) / 2.55)).collect();
            p += count * 4;
        }
        f.colors = (0..count).map(|k| hwpdoc::colorref(b.u32(p + k * 4))).collect();
        p += count * 4;
    }
    if kind & 2 != 0 {
        f.kind = "picture".into();
        f.mode = MODES.get(usize::from(b.u8(p))).copied().unwrap_or("tile").into();
        (f.contrast, f.brightness) = (f64::from(b.u8(p + 1) as i8), f64::from(b.u8(p + 2) as i8));
        f.tone = ["", "gray", "black"].get(usize::from(b.u8(p + 3))).copied().unwrap_or("").into();
        picture = b.u16(p + 4).to_string();
        p += 6;
    }
    let extra = b.u32(p) as usize;
    p += 4;
    if kind & 4 != 0 && extra > 0 {
        f.middle = u32::from(b.u8(p));
        if f.middle == 50 {
            f.middle = 0;
        }
    }
    p += extra.min(64);
    for bit in [1, 4, 2] {
        if kind & bit != 0 {
            f.alpha = f.alpha.max((f64::from(b.u8(p)) / 2.55).round());
            p += 1;
        }
    }
    *at = p;
    (color, f, picture)
}

fn component(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize, top: bool) -> Part {
    let d = tree.data(node);
    let mut at = if top { 8 } else { 4 };
    let id = d.u32(0);
    let mut part = Part { own: (span(&d, at + 12), span(&d, at + 16)), cur: (span(&d, at + 20), span(&d, at + 24)), ..Default::default() };
    let flip = d.u32(at + 28);
    part.flip = (flip & 1 != 0, flip & 2 != 0);
    part.angle = f64::from(d.u16(at + 32) as i16);
    at += 42;
    let pairs = usize::from(d.u16(at)).min(64);
    at += 2;
    let matrix = |at: usize| [0, 1, 2, 3, 4, 5].map(|k| f64_at(&d, at + k * 8));
    let mut m = matrix(at);
    at += 48;
    for _ in 0..pairs {
        if !d.has(at + 95) {
            break;
        }
        m = times(times(m, matrix(at + 48)), matrix(at));
        at += 96;
    }
    part.matrix = m;
    let kids = tree.kids(node).to_vec();
    let find = |tag: u16| kids.iter().copied().find(|&k| tree.tag(k) == tag);
    if let Some(data) = find(CTRL_DATA) {
        part.href = link_of(&tree.data(data));
    }
    if let Some(pic) = find(PICTURE) {
        picture(&tree.data(pic), &mut part);
        return part;
    }
    if let Some(film) = find(VIDEO) {
        let (code, file, picture) = super::super::hwp_video::record(tree.data(film).0);
        (part.kind, part.film, part.file) = (Kind::Picture, Some((code, file)), picture);
        return part;
    }
    if let Some(o) = find(OLE) {
        let o = tree.data(o);
        (part.kind, part.file) = (Kind::Ole, o.u16(12).to_string());
        if o.i32(18) > 0 {
            part.line = Some(line(o.u32(14), o.i32(18), o.u32(22), 0, 0));
        }
        return part;
    }
    if find(CONTAINER).is_some() || id == u32::from_be_bytes(*b"$con") {
        part.kind = Kind::Group;
        part.parts = kids.iter().filter(|&&k| tree.tag(k) == SHAPE_COMPONENT).map(|&k| component(ctx, mapper, tree, k, false)).collect();
        return part;
    }
    // Line, fill, shadow.
    if d.has(at + 12) {
        let (color, width, attr, edge) = (d.u32(at), d.i32(at + 4), d.u32(at + 8), d.u8(at + 12));
        at += 13;
        (part.color, part.fill, part.fill_picture) = fill(&d, &mut at);
        let cast = (d.u32(at), d.u32(at + 4), long(&d, at + 8), long(&d, at + 12));
        part.id = d.u32(at + 16);
        // (A byte before both kinds of seeing through.)
        let (line_alpha, cast_alpha) = (d.u8(at + 20), d.u8(at + 21));
        part.line = Some(line(color, width, attr, edge, line_alpha));
        if cast.0 != 0 {
            part.cast = Some(CastX { kind: cast.0.min(14), color: hwpdoc::colorref(cast.1), dx: r2(cast.2 / 100.0), dy: r2(cast.3 / 100.0), alpha: (f64::from(cast_alpha) / 2.55).round() });
        }
    }
    // What is written in it.
    if let Some((list, paras)) = lists(tree, &kids).into_iter().next() {
        let l = tree.data(list);
        let attr = l.u32(4);
        part.text = Some(RawText { pad: [0, 2, 4, 6].map(|k| i64::from(l.u16(8 + k) as i16)), valign: ((attr >> 5) & 3) as u8, direction: ["", "down", "vertical"].get((attr & 7) as usize).copied().unwrap_or(""), blocks: read_paragraphs(ctx, mapper, tree, &paras), flow: (0, 0) });
    }
    for &k in &kids {
        let g = tree.data(k);
        let geo = &mut part.geo;
        part.kind = match tree.tag(k) {
            LINE => {
                geo.pts = vec![point(&g, 0), point(&g, 8)];
                if id == u32::from_be_bytes(*b"$col") {
                    geo.attr = g.u32(16);
                    geo.ends = Some(vec![g.u32(20), g.u32(24), g.u32(28), g.u32(32)]).filter(|e| e.iter().any(|v| *v != 0)).unwrap_or_default();
                    let count = g.u32(36).min(200) as usize;
                    // (Its turns stand between its two ends.)
                    let inner: Vec<([f64; 2], u32)> = (0..count).filter(|i| g.has(40 + i * 10 + 9)).map(|i| (point(&g, 40 + i * 10), u32::from(g.u16(48 + i * 10)))).collect();
                    let turns: Vec<[f64; 2]> = inner.iter().filter(|(_, t)| *t != 3 && *t != 26).map(|(q, _)| *q).collect();
                    let end = geo.pts.pop().unwrap_or_default();
                    geo.pts.extend(turns);
                    geo.pts.push(end);
                    Kind::Link
                } else {
                    geo.attr = g.u32(16);
                    Kind::Line
                }
            }
            RECT => {
                geo.round = u32::from(g.u8(0)).min(50);
                Kind::Rect
            }
            ELLIPSE => {
                let attr = g.u32(0);
                geo.attr = attr;
                geo.pts = [0, 1, 2, 3, 4].map(|k| point(&g, 4 + k * 8)).to_vec();
                geo.arc = ["", "pie", "chord"].get(((attr >> 2) & 0xFF) as usize).copied().unwrap_or("").into();
                if attr & 2 == 0 {
                    geo.arc.clear();
                }
                Kind::Ellipse
            }
            ARC => {
                geo.arc = ["", "pie", "chord"].get(usize::from(g.u8(0))).copied().unwrap_or("").into();
                geo.pts = [0, 1, 2].map(|k| point(&g, 1 + k * 8)).to_vec();
                Kind::Arc
            }
            tag @ (POLYGON | CURVE) => {
                let count = (g.i32(0).max(0) as usize).min(g.0.len() / 8);
                geo.pts = (0..count).map(|k| point(&g, 4 + k * 8)).collect();
                if tag == CURVE {
                    geo.seg = (0..count.saturating_sub(1)).map(|k| u32::from(g.u8(4 + count * 8 + k))).collect();
                    Kind::Curve
                } else {
                    Kind::Poly
                }
            }
            TEXTART => {
                part.art = text_art(&g);
                Kind::Art
            }
            _ => continue,
        };
    }
    part
}

/// Decorative text: four corners, the text, the font, its look.
fn text_art(g: &Bytes) -> ArtX {
    let (text, at) = g.string(32);
    let (font, at) = g.string(at);
    let (style, at) = g.string(at);
    // Font kind, shape, line and letter spacing, side.
    ArtX { text: text.replace('\r', "\n").replace("\n\n", "\n"), font, bold: style.contains("Bold") || style.contains('굵'), italic: style.contains("Italic") || style.contains('기'), shape: g.u32(at + 4).to_string(), line: long(g, at + 8), spacing: long(g, at + 12), align: g.u32(at + 16).to_string() }
}

fn picture(d: &Bytes, part: &mut Part) {
    part.kind = Kind::Picture;
    part.line = Some(line(d.u32(0), d.i32(4), d.u32(8), 0, 0)).filter(|l| l.width > 0.0 && d.u32(8) & 0x3F != 0);
    part.part = [44, 48, 52, 56].map(|at| i64::from(d.i32(at)));
    part.pad = [60, 62, 64, 66].map(|at| i64::from(d.u16(at) as i16));
    part.file = d.u16(71).to_string();
    let look = &mut part.look;
    look.contrast = f32::from(d.u8(68) as i8).clamp(-100.0, 100.0);
    look.brightness = f32::from(d.u8(69) as i8).clamp(-100.0, 100.0);
    look.tone = ["", "gray", "black"].get(usize::from(d.u8(70))).copied().unwrap_or("").into();
    if !d.has(82) {
        return;
    }
    if let Some(l) = part.line.as_mut() {
        l.look.alpha = (f64::from(d.u8(73)) / 2.55).round();
    }
    part.id = d.u32(74);
    let flags = d.u32(78);
    let mut at = 82;
    // (A colour: its kind, value, and changes of it.)
    let color = |at: usize| (hwpdoc::colorref(d.u32(at + 4)), at + 12 + d.u32(at + 8).min(64) as usize * 8);
    if flags & 1 != 0 {
        // Kind, seeing through, blur, direction, distance, side, skews, scales, turning with it.
        let (c, next) = color(at + 44);
        (look.shadow, look.shadow_dist) = (c, r2(f32_at(d, at + 16) / 100.0) as f32);
        at = next;
    }
    if flags & 2 != 0 {
        let (c, next) = color(at + 8);
        (look.glow, look.glow_size) = (c, r2(f32_at(d, at + 4) / 100.0) as f32);
        at = next;
    }
    if flags & 4 != 0 {
        part.soft = f32_at(d, at);
        at += 4;
    }
    if flags & 8 != 0 {
        let end = f32_at(d, at + 24);
        look.reflection = if end > 0.0 && end <= 1.0 { (end * 100.0) as f32 } else { 50.0 };
        at += 56;
    }
    if d.has(at + 7) {
        part.whole = (i64::from(d.i32(at)), i64::from(d.i32(at + 4)));
        look.transparency = (f32::from(d.u8(at + 8)) / 2.55).round();
    }
}

/// The address in a control's own data.
fn link_of(d: &Bytes) -> String {
    let units: Vec<u16> = (0..d.0.len() / 2).map(|k| d.u16(k * 2)).collect();
    let text = String::from_utf16_lossy(&units);
    ["http", "mailto:", "file:", "?"].iter().find_map(|s| text.find(s).map(|i| hwp_object::address(&text[i..].chars().take_while(|c| *c >= ' ').collect::<String>()))).unwrap_or_default()
}

/// An object's control with all under it.
pub fn object(ctx: &mut Ctx, mapper: &Mapper, tree: &Tree, node: usize, out: &mut ParaOut) {
    let d = tree.data(node);
    let prop = d.u32(4);
    let whole = |at: usize| i64::from(d.i32(at));
    let place = RawPlace { y: whole(8), x: whole(12), width: i64::from(d.i32(16).max(0)), height: i64::from(d.i32(20).max(0)), z: d.i32(24), outer: [28, 30, 32, 34].map(|k| i64::from(d.u16(k) as i16)), alt: d.string(44).0, ..RawPlace::of(prop) };
    let by = ["paper", "page", "column", "para", ""];
    let mut raw = RawObject {
        place,
        line_spacing: prop & 4 != 0,
        keep_size: prop & (1 << 20) != 0,
        locked: prop & (1 << 30) != 0,
        width_by: by.get(((prop >> 15) & 7) as usize).copied().unwrap_or(""),
        height_by: ["paper", "page", ""].get(((prop >> 18) & 3) as usize).copied().unwrap_or(""),
        number: ((prop >> 26) & 3) as u8,
        ..Default::default()
    };
    let kids = tree.kids(node).to_vec();
    for (list, paras) in lists(tree, &kids) {
        let l = tree.data(list);
        let blocks = read_paragraphs(ctx, mapper, tree, &paras);
        raw.caption.get_or_insert(RawCaption { side: (l.u32(8) & 3) as u8, full: l.u32(8) & 4 != 0, width: i64::from(l.i32(12)), gap: i64::from(l.u16(16) as i16), valign: ((l.u32(4) >> 5) & 3) as u8, blocks: Vec::new() }).blocks.extend(blocks);
    }
    let first = |tag: u16| kids.iter().copied().find(|&k| tree.tag(k) == tag);
    if let Some(e) = first(EQEDIT) {
        let e = tree.data(e);
        let (script, at) = e.string(4);
        let eq = &mut raw.part.eq;
        eq.script = script.replace('\r', "");
        (eq.line, eq.size, eq.color, eq.base) = (e.u32(0) & 1 != 0, r2(f64::from(e.u32(at)) / 100.0), hwpdoc::colorref(e.u32(at + 4)), f64::from(e.u16(at + 8) as i16));
        let (version, at) = e.string(at + 12);
        (eq.version, eq.font) = (version, e.string(at).0);
        raw.part.kind = Kind::Equation;
    } else if let Some(f) = first(FORM_OBJECT) {
        let f = tree.data(f);
        let id: String = (0..4).map(|k| char::from(f.u8(3 - k))).collect();
        let id = if id.starts_with('t') || id.starts_with('b') { id } else { id.chars().rev().collect() };
        raw.part.form = hwp_form::field(&id, hwp_form::properties(&f.string(12).0));
        raw.part.form.letters = hwp_form::letters_of(&mut raw.part.form).map(|id| mapper.full_marks(id, 0));
        raw.part.kind = Kind::Form;
    } else if let Some(s) = first(SHAPE_COMPONENT) {
        raw.part = component(ctx, mapper, tree, s, true);
        // (Some writers put the picture's record beside the one of the shape, not under it.)
        if let Some(pic) = first(PICTURE).filter(|_| raw.part.kind == Kind::Rect && raw.part.file.is_empty()) {
            picture(&tree.data(pic), &mut raw.part);
        }
        if raw.part.kind != Kind::Group && raw.part.cur == (0.0, 0.0) && raw.part.kind != Kind::Line && raw.part.kind != Kind::Link {
            raw.part.cur = (raw.place.width as f64, raw.place.height as f64);
        }
    } else {
        return;
    }
    // (What this format has no place for: hwp_object::Own.)
    if let Some(own) = ctx.owned.get(&d.u32(36).to_string()) {
        if raw.place.wrap == 0 && own.wrap > 3 {
            raw.place.wrap = own.wrap;
        }
        if let Some(text) = &mut raw.part.text {
            text.flow = own.flow;
        }
    }
    let column = ctx.page.column_width();
    hwp_object::object(
        raw,
        column,
        &mut |id| {
            let index: usize = id.parse().ok()?;
            if let Some(item) = index.checked_sub(1).and_then(|i| ctx.bins.get(i)).filter(|b| b.link) {
                return Some(File::Link(item.path.clone()));
            }
            bin_data(ctx, index).map(|(bytes, name)| File::Data(bytes, name))
        },
        out,
    );
}
