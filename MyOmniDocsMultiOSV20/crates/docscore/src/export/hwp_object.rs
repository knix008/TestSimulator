//! Pictures, shapes, text boxes, groups, embedded objects, charts, equations and form fields as the
//! HWP family writes them: the model's become the raw form import/hwp_object.rs reads, and the two
//! writers (hwp_drawing.rs, hwpx_drawing.rs) put that into records and elements.

use super::hwpplan::{self, Picture, Plan};
use crate::drawx::{self, CastX, FillX, FormX, GeoX, LineX, ObjX};
use crate::import::hwp::times;
use crate::import::hwp_object::{Kind, Part, RawLine, RawObject, RawText};
use crate::import::hwp_table::{RawCaption, RawPlace};
use crate::model::*;
use crate::objx::ImageX;
use crate::{cellborders, util};

const SAME: [f64; 6] = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0];

fn u(pt: f64) -> f64 {
    (pt * 100.0).round()
}
fn at(list: &[&str], v: &str) -> Option<u8> {
    list.iter().position(|l| *l == v).map(|i| i as u8)
}

fn fx_of(inline: &Inline) -> Option<&ImageX> {
    match inline {
        Inline::Image(i) => Some(&i.fx),
        Inline::Shape(s) => Some(&s.fx),
        Inline::Equation { place, .. } => place.fx.as_deref(),
        _ => None,
    }
}
fn obj_of(inline: &Inline) -> Option<&ObjX> {
    fx_of(inline)?.obj.as_deref()
}

/// Objects that share a group's name and stand in one paragraph, as one group object (what the formats have).
pub fn joined(inlines: &[Inline]) -> Option<Vec<Inline>> {
    let group = |one: &Inline| -> Option<String> {
        let fx = fx_of(one).filter(|f| !f.group.is_empty() && !f.obj.as_ref().is_some_and(|o| o.cap.is_some() || o.frame))?;
        let wrap = match one {
            Inline::Image(i) => i.placement().0.to_string(),
            Inline::Shape(s) => s.place.wrap.clone(),
            _ => return None,
        };
        matches!(wrap.as_str(), "front" | "behind").then(|| fx.group.clone())
    };
    let mut names: Vec<String> = inlines.iter().filter_map(group).collect();
    names.sort();
    names = names.chunk_by(|a, b| a == b).filter(|same| same.len() > 1).map(|same| same[0].clone()).collect();
    if names.is_empty() {
        return None;
    }
    let mut out: Vec<Inline> = Vec::new();
    let mut made: Vec<String> = Vec::new();
    for one in inlines {
        let Some(name) = group(one).filter(|n| names.contains(n)) else {
            out.push(one.clone());
            continue;
        };
        if made.contains(&name) {
            continue;
        }
        let mut parts: Vec<Inline> = inlines.iter().filter(|i| group(i).as_ref() == Some(&name)).cloned().collect();
        parts.sort_by_key(|i| fx_of(i).map_or(0, |f| f.order));
        let mut whole = group_of(one, parts);
        if let Inline::Shape(g) = &mut whole {
            g.fx.group = name.clone();
        }
        out.push(whole);
        made.push(name);
    }
    Some(out)
}

/// One group of `parts`, where they stand; `first`: the one whose place in the paragraph it takes.
fn group_of(first: &Inline, mut parts: Vec<Inline>) -> Inline {
    let spot = |one: &Inline| match one {
        Inline::Image(i) => (i.x, i.y),
        Inline::Shape(s) => (s.place.x, s.place.y),
        _ => (0.0, 0.0),
    };
    let (mut left, mut top, mut right, mut bottom) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
    for one in &parts {
        let ((x, y), (w, h)) = (spot(one), size_of(one));
        let (sin, cos) = fx_of(one).map_or(0.0, |f| f.rotate).to_radians().sin_cos();
        let (wide, high) = (w * cos.abs() + h * sin.abs(), w * sin.abs() + h * cos.abs());
        left = left.min(x + (w - wide) / 2.0);
        top = top.min(y + (h - high) / 2.0);
        right = right.max(x + (w + wide) / 2.0);
        bottom = bottom.max(y + (h + high) / 2.0);
    }
    let (x, y) = spot(first);
    let behind = match first {
        Inline::Image(i) => i.placement().0 == "behind",
        Inline::Shape(s) => s.place.wrap == "behind",
        _ => false,
    };
    let own = fx_of(first).cloned().unwrap_or_default();
    let mut fx = ImageX { order: own.order, ..Default::default() };
    // (One at a side or in the middle of the page has no offset by it: the place in the paragraph says it.)
    if own.align_h.is_empty() && own.align_v.is_empty() {
        (fx.rel_h, fx.rel_v) = (own.rel_h.clone(), own.rel_v.clone());
    }
    if !fx.rel_h.is_empty() {
        fx.rel_x = own.rel_x + left - x;
    }
    if !fx.rel_v.is_empty() {
        fx.rel_y = own.rel_y + top - y;
    }
    for one in &mut parts {
        let fx = match one {
            Inline::Image(i) => {
                i.set_placement("front", "");
                (i.x, i.y, i.dist) = (i.x - left, i.y - top, 0.0);
                &mut i.fx
            }
            Inline::Shape(s) => {
                s.place = Place::new("front", "", s.place.x - left, s.place.y - top, 0.0);
                &mut s.fx
            }
            _ => continue,
        };
        fx.group.clear();
        fx.order = 0;
        (fx.rel_h, fx.rel_v, fx.align_h, fx.align_v) = Default::default();
        (fx.rel_x, fx.rel_y) = (0.0, 0.0);
    }
    Inline::Shape(Shape {
        kind: "group".into(),
        width: right - left,
        height: bottom - top,
        place: Place::new(if behind { "behind" } else { "front" }, "", left, top, 0.0),
        fx,
        parts,
        ..Default::default()
    })
}

/// The objects a group made by `joined` holds, as they stood (a group of its own stays one).
pub fn parted(group: Shape) -> Vec<Inline> {
    if group.kind != "group" || group.fx.group.is_empty() {
        return vec![Inline::Shape(group)];
    }
    let (place, outer) = (group.place, group.fx);
    let many = group.parts.len() as i32;
    let mut parts = group.parts;
    for (n, one) in parts.iter_mut().enumerate() {
        let (x, y, fx) = match one {
            Inline::Image(i) => {
                i.set_placement(&place.wrap, "");
                let at = (i.x, i.y);
                (i.x, i.y) = (at.0 + place.x, at.1 + place.y);
                (at.0, at.1, &mut i.fx)
            }
            Inline::Shape(s) => {
                let at = (s.place.x, s.place.y);
                s.place = Place::new(&place.wrap, "", at.0 + place.x, at.1 + place.y, 0.0);
                (at.0, at.1, &mut s.fx)
            }
            _ => continue,
        };
        fx.group = outer.group.clone();
        fx.order = outer.order + if outer.order == 0 { 0 } else { n as i32 - many + 1 };
        (fx.rel_h, fx.rel_v) = (outer.rel_h.clone(), outer.rel_v.clone());
        fx.rel_x = if fx.rel_h.is_empty() { 0.0 } else { outer.rel_x + x };
        fx.rel_y = if fx.rel_v.is_empty() { 0.0 } else { outer.rel_y + y };
    }
    parts
}

/// The blocks as the formats hold them: grouped objects in group objects, captions with their objects.
pub fn with_captions(blocks: &[Block]) -> Option<Vec<Block>> {
    let mut grouped: Option<Vec<Block>> = None;
    for (i, block) in blocks.iter().enumerate() {
        let Block::Paragraph(p) = block else { continue };
        if let Some(inlines) = joined(&p.inlines) {
            let all = grouped.get_or_insert_with(|| blocks.to_vec());
            all[i] = Block::Paragraph(Paragraph { inlines, ..p.clone() });
        }
    }
    let captioned = framed_captions(grouped.as_deref().unwrap_or(blocks));
    captioned.or(grouped)
}

/// The blocks with every object that has a caption and its caption's paragraphs put together in a frame.
fn framed_captions(blocks: &[Block]) -> Option<Vec<Block>> {
    let capped = |b: &Block| matches!(b, Block::Paragraph(p) if p.inlines.iter().any(|i| obj_of(i).is_some_and(|o| o.cap.is_some() && !o.frame)));
    if !blocks.iter().any(capped) {
        return None;
    }
    let caption = |b: &Block| matches!(b, Block::Paragraph(p) if p.style == "caption" && !capped(b));
    let mut out: Vec<Block> = Vec::new();
    let mut i = 0;
    while i < blocks.len() {
        let Block::Paragraph(p) = &blocks[i] else {
            out.push(blocks[i].clone());
            i += 1;
            continue;
        };
        if !capped(&blocks[i]) {
            out.push(blocks[i].clone());
            i += 1;
            continue;
        }
        let mut p = p.clone();
        let many = p.inlines.iter().filter(|i| obj_of(i).is_some_and(|o| o.cap.is_some() && !o.frame)).count();
        let after = blocks[i + 1..].iter().take_while(|b| caption(b)).count();
        let (mut seen, mut used) = (0, 0);
        for one in &mut p.inlines {
            let Some(cap) = obj_of(one).filter(|o| !o.frame).and_then(|o| o.cap.clone()) else { continue };
            seen += 1;
            let words: Vec<Block> = if cap.side == "top" {
                let mut n = 0;
                while n < out.len() && caption(&out[out.len() - 1 - n]) {
                    n += 1;
                }
                let n = if many > 1 { n.min(1) } else { n };
                out.split_off(out.len() - n)
            } else {
                let n = if seen < many { usize::from(used < after) } else { after - used };
                used += n;
                blocks[i + 1 + used - n..i + 1 + used].to_vec()
            };
            if words.is_empty() {
                continue;
            }
            let mut held = vec![Block::Paragraph(Paragraph::styled("p", vec![one.clone()]))];
            held.extend(words);
            let obj = ObjX { frame: true, ..Default::default() };
            *one = Inline::Shape(Shape { kind: "textbox".into(), blocks: held, fx: ImageX { obj: Some(Box::new(obj)), ..Default::default() }, ..Default::default() });
        }
        out.push(Block::Paragraph(p));
        i += 1 + used;
    }
    Some(out)
}

/// A frame's object and its caption.
pub fn unwrap(shape: &Shape) -> Option<(Inline, Vec<Block>)> {
    let mut found = None;
    let mut caption = Vec::new();
    for b in &shape.blocks {
        match b {
            Block::Paragraph(p) if found.is_none() && p.style != "caption" => {
                found = p.inlines.iter().find(|i| matches!(i, Inline::Image(_) | Inline::Shape(_) | Inline::Equation { .. })).cloned();
            }
            Block::Paragraph(p) if p.plain().trim().is_empty() && p.style != "caption" => {}
            other => caption.push(other.clone()),
        }
    }
    let mut one = found?;
    // The frame's place is the object's, unless it is one made only to hold the caption.
    let framed = shape.fx.obj.as_deref()?;
    if shape.place.is_inline() && shape.width <= 0.0 {
        return Some((one, caption));
    }
    let outer = &shape.fx;
    let above = framed_top(&one);
    let lines = shape.height - size_of(&one).1 - cap_gap(&one);
    let aside = match crate::drawx::beside(framed) {
        Some((true, wide, gap)) => (wide + gap) as f32,
        _ => 0.0,
    };
    let place = |spot: &Place| Place { x: spot.x + aside, y: if above { spot.y + lines.max(0.0) } else { spot.y }, ..spot.clone() };
    let spot = place(&shape.place);
    let fx = match &mut one {
        Inline::Image(i) => {
            i.set_placement(&spot.wrap, &spot.align);
            (i.x, i.y, i.dist) = (spot.x, spot.y, spot.dist);
            &mut i.fx
        }
        Inline::Shape(s) => {
            s.place = spot;
            &mut s.fx
        }
        _ => return Some((one, caption)),
    };
    (fx.rel_h, fx.rel_v, fx.rel_x, fx.rel_y, fx.order) = (outer.rel_h.clone(), outer.rel_v.clone(), outer.rel_x, outer.rel_y, outer.order);
    (fx.align_h, fx.align_v) = (outer.align_h.clone(), outer.align_v.clone());
    let o = fx.more();
    (o.contour, o.side, o.margins, o.at) = (framed.contour.clone(), framed.side.clone(), framed.margins.clone(), framed.at.clone());
    (o.by_para, o.by_column, o.overlap, o.loose) = (framed.by_para, framed.by_column, framed.overlap, framed.loose);
    Some((one, caption))
}
fn framed_top(one: &Inline) -> bool {
    obj_of(one).and_then(|o| o.cap.as_ref()).is_some_and(|c| c.side == "top")
}
fn cap_gap(one: &Inline) -> f32 {
    obj_of(one).and_then(|o| o.cap.as_ref()).map_or(0.0, |c| c.gap as f32)
}
fn size_of(one: &Inline) -> (f32, f32) {
    match one {
        Inline::Image(i) => (i.width, i.height),
        Inline::Shape(s) => (s.width, s.height),
        _ => (0.0, 0.0),
    }
}

/// A line by its width (pt), CSS kind and colour.
fn raw_line(width: f64, style: &str, color: &str, look: Option<&LineX>) -> RawLine {
    let mut look = look.cloned().unwrap_or_default();
    if look.kind.is_empty() {
        look.kind = match style {
            "dashed" => "dash",
            "dotted" => "dot",
            "double" => "double",
            _ => "",
        }
        .into();
    }
    RawLine { color: if color.is_empty() { "#000000".into() } else { color.into() }, width: u(width), look }
}
fn no_line() -> RawLine {
    RawLine { color: "#000000".into(), width: 0.0, look: LineX { kind: "none".into(), ..Default::default() } }
}

/// The points of an outline, its curves in short straight steps; several runs go from one to the next and back.
fn flat(d: &str) -> (Vec<[f64; 2]>, bool) {
    let mut numbers: Vec<f64> = Vec::new();
    let (mut out, mut start, mut closed) = (Vec::<[f64; 2]>::new(), [0.0; 2], false);
    let mut first: Option<[f64; 2]> = None;
    let mut sign = "";
    for token in d.split_whitespace() {
        let Ok(v) = token.parse::<f64>() else {
            if token == "Z" {
                out.push(start);
                closed = true;
                if let Some(f) = first.filter(|f| *f != start) {
                    out.push(f);
                }
            }
            sign = token;
            numbers.clear();
            continue;
        };
        numbers.push(v);
        match (sign, &numbers[..]) {
            ("M", &[x, y]) => {
                start = [x, y];
                first = first.or(Some(start));
                out.push(start);
                sign = "L";
                numbers.clear();
            }
            ("L", &[x, y]) => {
                out.push([x, y]);
                numbers.clear();
            }
            ("C", &[a, b, c, d, x, y]) => {
                let from = *out.last().unwrap_or(&start);
                for i in 1..=10 {
                    let t = f64::from(i) / 10.0;
                    let s = 1.0 - t;
                    let mix = |p: f64, q: f64, r: f64, e: f64| s * s * s * p + 3.0 * s * s * t * q + 3.0 * s * t * t * r + t * t * t * e;
                    out.push([mix(from[0], a, c, x), mix(from[1], b, d, y)]);
                }
                numbers.clear();
            }
            _ => {}
        }
    }
    (out, closed)
}

impl Plan {
    /// A file kept in the document: its number (from 1).
    pub fn file(&mut self, bytes: Vec<u8>, ext: &str, mime: &str) -> usize {
        if let Some(i) = self.pictures.iter().position(|p| p.link.is_empty() && p.bytes == bytes) {
            return i + 1;
        }
        self.pictures.push(Picture { id: self.pictures.len() + 1, ext: ext.into(), mime: mime.into(), bytes, link: String::new() });
        self.pictures.len()
    }
    /// A file that stays where it is.
    fn link(&mut self, path: &str) -> usize {
        if let Some(i) = self.pictures.iter().position(|p| p.link == path) {
            return i + 1;
        }
        let ext = path.rsplit('.').next().filter(|e| e.len() <= 4).unwrap_or("").to_ascii_lowercase();
        let mime = match ext.as_str() {
            "jpg" | "jpeg" => "image/jpeg",
            "gif" => "image/gif",
            "bmp" => "image/bmp",
            _ => "image/png",
        };
        self.pictures.push(Picture { id: self.pictures.len() + 1, ext, mime: mime.into(), bytes: Vec::new(), link: path.into() });
        self.pictures.len()
    }
    fn address(&mut self, url: &str) -> Option<(usize, Option<(u32, u32)>)> {
        let (mime, bytes) = util::parse_data_url(url)?;
        let mime = if mime.starts_with("image/") { mime } else { util::image_mime(&bytes, "").to_string() };
        let ext = match util::extension_of_mime(&mime) {
            "jpeg" => "jpg",
            "tiff" => "tif",
            "bin" if bytes.first() == Some(&10) => "pcx",
            "bin" if bytes.starts_with(b"%!") || bytes.starts_with(&[0xc5, 0xd0]) => "eps",
            other => other,
        };
        let size = util::image_size(&bytes);
        Some((self.file(bytes, ext, &mime), size))
    }

    /// An object of a paragraph as the formats say it; nothing for one that shows nothing.
    pub fn object(&mut self, inline: &Inline, instance: &mut dyn FnMut() -> u32) -> Option<RawObject> {
        let held;
        let (inline, mut caption) = match inline {
            Inline::Shape(s) if s.fx.obj.as_ref().is_some_and(|o| o.frame) => match unwrap(s) {
                Some((one, words)) => {
                    held = one;
                    (&held, words)
                }
                None => (inline, Vec::new()),
            },
            _ => (inline, Vec::new()),
        };
        let empty = ImageX::default();
        let fx = fx_of(inline).unwrap_or(&empty);
        let blank = ObjX::default();
        let obj = fx.obj.as_deref().unwrap_or(&blank);
        let mut part = self.part(inline, SAME, (0.0, 0.0), instance)?;
        // Turned, it takes the room around it.
        let size = part.cur;
        let (sin, cos) = f64::from(fx.rotate).to_radians().sin_cos();
        let around = if part.kind == Kind::Equation || part.kind == Kind::Form { size } else { (size.0 * cos.abs() + size.1 * sin.abs(), size.0 * sin.abs() + size.1 * cos.abs()) };
        let (spot, alt, words) = match inline {
            Inline::Image(i) => {
                let (wrap, align) = i.placement();
                (Place::new(wrap, align, i.x, i.y, i.dist), i.alt.clone(), i.caption.as_str())
            }
            Inline::Shape(s) => (s.place.clone(), String::new(), ""),
            Inline::Equation { place, .. } => (place.clone(), String::new(), ""),
            _ => return None,
        };
        if caption.is_empty() && !words.is_empty() {
            caption = vec![Block::Paragraph(Paragraph::text("caption", words))];
        }
        let sides = |m: &[f64]| [u(m[3]) as i64, u(m[1]) as i64, u(m[0]) as i64, u(m[2]) as i64];
        let mut place = RawPlace {
            as_char: spot.is_inline(),
            rel_v: 2,
            rel_h: if obj.by_para { 3 } else { 2 },
            width: around.0.round() as i64,
            height: around.1.round() as i64,
            in_text: !obj.loose,
            overlap: obj.overlap,
            locked: obj.locked,
            fixed: obj.keep_size,
            leads: obj.line_spacing,
            z: fx.order,
            outer: if obj.margins.len() == 4 { sides(&obj.margins) } else { [hwpplan::unit(spot.dist); 4] },
            alt,
            ..Default::default()
        };
        if place.as_char {
            place.wrap = 1;
        } else {
            place.wrap = match (spot.wrap.as_str(), obj.contour.as_str()) {
                ("square", "tight") => 4,
                ("square", "through") => 5,
                ("square", _) => 0,
                ("behind", _) => 2,
                ("front", _) => 3,
                _ => 1,
            };
            place.side = at(&["", "left", "right", "largest"], &obj.side).unwrap_or(0);
            if let Some(n) = at(&["page", "margin"], &fx.rel_h) {
                place.rel_h = if obj.by_column { 2 } else { n };
            }
            if let Some(n) = at(&["page", "margin"], &fx.rel_v) {
                place.rel_v = n;
                place.in_text = false;
            }
            place.align_h = at(&["left", "center", "right", "inside", "outside"], &fx.align_h).unwrap_or(0);
            place.align_v = at(&["top", "middle", "bottom", "inside", "outside"], &fx.align_v).unwrap_or(0);
            let free = matches!(place.wrap, 2 | 3);
            let own = if free { (f64::from(spot.x), f64::from(spot.y)) } else { (obj.at.first().copied().unwrap_or(0.0), obj.at.get(1).copied().unwrap_or(0.0)) };
            if fx.rel_h.is_empty() && !free {
                place.align_h = at(&["left", "center", "right"], &spot.align).unwrap_or(0);
            }
            let x = if fx.rel_h.is_empty() { own.0 } else { f64::from(fx.rel_x) };
            let y = if fx.rel_v.is_empty() { own.1 } else { f64::from(fx.rel_y) };
            (place.x, place.y) = ((u(x) - (around.0 - size.0) / 2.0).round() as i64, (u(y) - (around.1 - size.1) / 2.0).round() as i64);
        }
        let caption = (!caption.is_empty()).then(|| {
            let cap = obj.cap.clone().unwrap_or(drawx::CapX { gap: 8.5, ..Default::default() });
            RawCaption {
                side: at(&["left", "right", "top"], &cap.side).unwrap_or(3),
                full: cap.wide,
                width: if cap.width > 0.0 { u(cap.width) as i64 } else if matches!(cap.side.as_str(), "left" | "right") { 8504 } else { around.0 as i64 },
                gap: u(cap.gap) as i64,
                valign: at(&["", "middle", "bottom"], &cap.valign).unwrap_or(0),
                blocks: caption,
            }
        });
        let number = match obj.number.as_str() {
            "none" => 0,
            "picture" => 1,
            "table" => 2,
            "equation" => 3,
            _ if part.kind == Kind::Equation => 3,
            _ => 1,
        };
        if part.kind != Kind::Group {
            // (Its room begins at its own corner.)
            part.matrix = times([1.0, 0.0, (around.0 - size.0) / 2.0, 0.0, 1.0, (around.1 - size.1) / 2.0], part.matrix);
        }
        let place_locked = place.locked;
        Some(RawObject { line_spacing: place.leads, keep_size: place.fixed, locked: place_locked, number, caption, part, place, width_by: "", height_by: "" })
    }

    /// One object, its corner at `corner` (HWPUNIT) inside what `outer` lays.
    fn part(&mut self, inline: &Inline, outer: [f64; 6], corner: (f64, f64), instance: &mut dyn FnMut() -> u32) -> Option<Part> {
        let empty = ImageX::default();
        let fx = fx_of(inline).unwrap_or(&empty);
        let blank = ObjX::default();
        let obj = fx.obj.as_deref().unwrap_or(&blank);
        let mut p = Part { flip: (fx.flip_h, fx.flip_v), angle: f64::from(fx.rotate), soft: u(obj.soft), href: obj.href.clone(), id: if obj.id > 0 { obj.id } else { instance() }, ..Default::default() };
        let mut size;
        match inline {
            Inline::Image(image) => {
                size = (u(f64::from(image.width)), u(f64::from(image.height)));
                if let Some(art) = &obj.art {
                    p.kind = Kind::Art;
                    p.art = art.clone();
                    (p.fill, p.line) = (obj.fill.clone().unwrap_or_default(), Some(no_line()));
                    p.color = art_color(&image.src);
                    if let Some(l) = &obj.line {
                        p.line = Some(RawLine { color: "#000000".into(), width: 33.0, look: l.clone() });
                    }
                } else if !obj.ole.is_empty() || image.graphic.as_ref().is_some_and(|g| g.kind == "chart") {
                    p.kind = Kind::Ole;
                    p.chart = image.graphic.as_ref().filter(|g| g.kind == "chart").and_then(|g| (crate::graphics::hooks()?.chart_xml)(&g.data)).unwrap_or_default();
                    let kept = util::parse_data_url(&obj.ole).map(|(_, b)| b);
                    let file = super::hwp_ole::object_file(kept.as_deref(), image.graphic.as_ref(), &p.chart);
                    match file {
                        Some(bytes) => p.file = self.file(bytes, "ole", "application/ole").to_string(),
                        None => p.kind = Kind::Picture,
                    }
                }
                if p.kind == Kind::Rect {
                    p.kind = Kind::Picture;
                }
                if p.kind == Kind::Picture {
                    let (id, px) = if !obj.link.is_empty() { (self.link(&obj.link), None) } else if obj.missing { (0, None) } else { self.address(if obj.file.is_empty() { &image.src } else { &obj.file })? };
                    p.file = id.to_string();
                    p.video = obj.video.as_ref().map(|v| {
                        let file = if v.web {
                            0
                        } else if let Some((_, bytes)) = util::parse_data_url(&v.src) {
                            let (mime, ext) = crate::import::hwp_video::kind(&bytes, &v.name);
                            self.file(bytes, ext, mime)
                        } else if v.src.is_empty() {
                            0
                        } else {
                            self.link(&v.src)
                        };
                        (v.clone(), file)
                    });
                    if let Some((pw, ph)) = px.filter(|(a, b)| *a > 0 && *b > 0) {
                        let (pw, ph) = (f64::from(pw), f64::from(ph));
                        size = match (size.0 > 0.0, size.1 > 0.0) {
                            (true, true) => size,
                            (true, false) => (size.0, size.0 * ph / pw),
                            (false, true) => (size.1 * pw / ph, size.1),
                            _ => (pw * 75.0, ph * 75.0),
                        };
                        // (Of a tiny one the shown part is said by its size on the page, to be exact.)
                        if pw.min(ph) >= 100.0 || fx.crop.is_empty() {
                            p.whole = ((pw * 75.0) as i64, (ph * 75.0) as i64);
                        }
                    } else if size.0 <= 0.0 || size.1 <= 0.0 {
                        size = (10000.0, 10000.0);
                    }
                    // No wider than the text column (one that says nothing about its place).
                    let max = self.text_width as f64;
                    if fx.obj.is_none() && fx.rel_h.is_empty() && size.0 > max && max > 0.0 {
                        size = (max, size.1 * max / size.0);
                    }
                    if p.whole.0 <= 0 {
                        let ([w, h], _) = hwpplan::clip(fx, size.0 as i64, size.1 as i64);
                        p.whole = (w, h);
                    }
                    let [t, r, b, l] = fx.cut().unwrap_or_default().map(f64::from);
                    let (w, h) = (p.whole.0 as f64, p.whole.1 as f64);
                    p.part = [w * l, h * t, w * (1.0 - r), h * (1.0 - b)].map(|v| v.round() as i64);
                    if let Some((w, style, color)) = cellborders::parts(&fx.border) {
                        p.line = Some(raw_line(f64::from(w), style, &color, obj.line.as_ref()));
                    }
                    if obj.pad.len() == 4 {
                        p.pad = [obj.pad[3], obj.pad[1], obj.pad[0], obj.pad[2]].map(|v| u(v) as i64);
                    }
                    p.look = fx.clone();
                }
            }
            Inline::Equation { tex, place } => {
                let _ = place;
                let mut eq = obj.eq.clone().unwrap_or_default();
                let kept = !eq.script.is_empty() && (eq.tex == *tex || eq.tex.is_empty());
                if !kept {
                    eq.script = crate::hwpeq::from_tex(tex);
                    eq.own.clear();
                }
                if eq.size <= 0.0 {
                    eq.size = 10.0;
                }
                if eq.base <= 0.0 {
                    eq.base = 85.0;
                }
                size = if eq.own.len() == 2 { (u(eq.own[0]), u(eq.own[1])) } else { guess(&eq.script, eq.size) };
                (p.kind, p.eq) = (Kind::Equation, eq);
            }
            Inline::Shape(shape) => {
                size = (u(f64::from(shape.width)), u(f64::from(shape.height)));
                if let Some(form) = &obj.form {
                    p.kind = Kind::Form;
                    p.form = said(form, shape);
                } else if shape.kind == "group" {
                    p.kind = Kind::Group;
                } else {
                    self.drawn(shape, obj, size, &mut p);
                }
            }
            _ => return None,
        }
        p.cur = (size.0.max(1.0), size.1.max(1.0));
        if p.own.0 <= 0.0 || p.own.1 <= 0.0 {
            p.own = if obj.own.len() == 2 && obj.own[0] > 0.0 && obj.own[1] > 0.0 && matches!(p.kind, Kind::Picture | Kind::Ole | Kind::Art) { (u(obj.own[0]), u(obj.own[1])) } else { p.cur };
        }
        // Scaled and mirrored about its own middle, turned, and moved to where it is.
        let (w, h) = p.cur;
        let (sx, sy) = (w / p.own.0, h / p.own.1);
        let (sx, sy) = (if p.flip.0 { -sx } else { sx }, if p.flip.1 { -sy } else { sy });
        let (sin, cos) = p.angle.to_radians().sin_cos();
        let (mx, my) = (corner.0 + w / 2.0, corner.1 + h / 2.0);
        let turned = times([cos, -sin, mx, sin, cos, my], [sx, 0.0, -sx * p.own.0 / 2.0, 0.0, sy, -sy * p.own.1 / 2.0]);
        p.matrix = times(outer, turned);
        if let (Kind::Group, Inline::Shape(shape)) = (p.kind, inline) {
            p.parts = shape
                .parts
                .iter()
                .filter_map(|one| {
                    let spot = match one {
                        Inline::Image(i) => (i.x, i.y),
                        Inline::Shape(s) => (s.place.x, s.place.y),
                        Inline::Equation { place, .. } => (place.x, place.y),
                        _ => return None,
                    };
                    self.part(one, p.matrix, (u(f64::from(spot.0)), u(f64::from(spot.1))), instance)
                })
                .collect();
            if p.parts.is_empty() {
                return None;
            }
            (p.angle, p.flip) = (0.0, (false, false));
        }
        Some(p)
    }

    /// A drawn shape's outline, line, fill, shadow and text.
    fn drawn(&mut self, shape: &Shape, obj: &ObjX, size: (f64, f64), p: &mut Part) {
        let fx = &shape.fx;
        let (w, h) = (f64::from(shape.width), f64::from(shape.height));
        let geo = obj.geo.clone().unwrap_or_default();
        let box_of = |g: &GeoX| if g.size.len() == 2 && (g.size[0] > 0.0 || g.size[1] > 0.0) { (u(g.size[0]), u(g.size[1])) } else { size };
        p.kind = match geo.kind.as_str() {
            "line" if geo.pts.len() == 2 => Kind::Line,
            "link" if geo.pts.len() >= 2 => Kind::Link,
            "arc" if geo.pts.len() >= 3 => Kind::Arc,
            "poly" if geo.pts.len() >= 2 => Kind::Poly,
            "curve" if geo.pts.len() >= 2 => Kind::Curve,
            "ellipse" if geo.d.is_empty() || geo.pts.len() >= 5 => Kind::Ellipse,
            "rect" if geo.d.is_empty() => Kind::Rect,
            _ => match shape.kind.as_str() {
                "ellipse" if geo.d.is_empty() => Kind::Ellipse,
                "rect" | "textbox" | "roundrect" | "" if geo.d.is_empty() => Kind::Rect,
                _ => Kind::Poly,
            },
        };
        p.geo = geo.clone();
        p.own = box_of(&geo);
        for q in &mut p.geo.pts {
            *q = q.map(u);
        }
        let (ow, oh) = p.own;
        match p.kind {
            Kind::Rect => {
                p.own = (ow.max(1.0), oh.max(1.0));
                if geo.kind.is_empty() && shape.kind == "roundrect" {
                    p.geo.round = (1000.0 / w.min(h).max(10.0)).round().min(50.0) as u32;
                }
                p.geo.pts = vec![[0.0, 0.0], [ow, 0.0], [ow, oh], [0.0, oh]];
            }
            Kind::Ellipse if p.geo.pts.len() < 5 => {
                p.geo.pts = vec![[ow / 2.0, oh / 2.0], [ow, oh / 2.0], [ow / 2.0, 0.0], [0.0; 2], [0.0; 2], [0.0; 2], [0.0; 2]];
            }
            Kind::Poly if geo.kind != "poly" || geo.pts.is_empty() => {
                // (An outline of another program, or one of the ready shapes.)
                p.own = size;
                let d = drawx::outline(&shape.kind, obj.geo.as_ref(), w, h);
                let (pts, _) = flat(&d);
                p.geo.pts = pts.iter().map(|q| q.map(u)).collect();
                if shape.kind == "line" && p.geo.pts.len() == 2 {
                    p.kind = Kind::Line;
                }
            }
            _ => {}
        }
        let see = f64::from(fx.transparency);
        p.line = Some(if shape.stroke.is_empty() || (shape.stroke_width <= 0.0 && !matches!(p.kind, Kind::Line | Kind::Link)) {
            no_line()
        } else {
            let mut l = raw_line(f64::from(if shape.stroke_width > 0.0 { shape.stroke_width } else { 1.0 }), "", &util::normalize_color(&shape.stroke), obj.line.as_ref());
            l.look.alpha = l.look.alpha.max(see);
            l
        });
        p.color = util::normalize_color(&shape.fill);
        p.fill = obj.fill.clone().unwrap_or_default();
        p.fill.alpha = p.fill.alpha.max(see);
        if p.fill.colors.len() >= 2 {
            // (One of another colour stands under the changing one.)
            if util::normalize_color(&p.fill.colors[0]) == p.color {
                p.color.clear();
            }
        } else if matches!(p.fill.kind.as_str(), "linear" | "radial" | "conical" | "square") {
            p.fill.kind.clear();
        }
        if !p.fill.src.is_empty() {
            match self.address(&p.fill.src) {
                Some((id, _)) => (p.fill.kind, p.fill_picture) = ("picture".into(), id.to_string()),
                None => p.fill.kind.clear(),
            }
        } else if p.fill.kind == "picture" {
            p.fill.kind.clear();
        }
        p.cast = obj.cast.clone().or_else(|| (!fx.shadow.is_empty()).then(|| CastX { kind: 4, color: fx.shadow.clone(), dx: f64::from(fx.shadow_dist), dy: f64::from(fx.shadow_dist), alpha: 0.0 }));
        if matches!(p.kind, Kind::Line | Kind::Link) {
            return;
        }
        let blocks = if !shape.blocks.is_empty() { shape.blocks.clone() } else if shape.text.trim().is_empty() && shape.kind != "textbox" { Vec::new() } else { shape.text.lines().map(|l| Block::para("p", l)).collect() };
        // (A place for words that has none yet is kept too.)
        if !blocks.is_empty() || shape.kind == "textbox" || !obj.valign.is_empty() || !obj.direction.is_empty() || obj.pad.len() == 4 {
            let blocks = if blocks.is_empty() { vec![Block::para("p", "")] } else { blocks };
            let pad = if obj.pad.len() == 4 { [obj.pad[3], obj.pad[1], obj.pad[0], obj.pad[2]].map(|v| u(v) as i64) } else { [283; 4] };
            // (A shape with nothing said is written with its words in the middle, as the page shows it.)
            let usual = if shape.blocks.is_empty() && shape.kind != "textbox" { 1 } else { 0 };
            p.text = Some(RawText { pad, valign: at(&["", "middle", "bottom"], &obj.valign).filter(|_| !obj.valign.is_empty()).unwrap_or(usual), direction: match obj.direction.as_str() { "vertical" => "vertical", "down" => "down", _ => "" }, blocks, flow: (crate::textflow::number(&shape.name), crate::textflow::number(&shape.next)) });
        }
    }
}

/// The colour of the letters of a decorative text's picture.
fn art_color(src: &str) -> String {
    let text = util::parse_data_url(src).map(|(_, b)| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    text.split("fill=\"#").nth(1).and_then(|t| t.get(..6)).map(|c| format!("#{c}")).unwrap_or_else(|| "#000000".into())
}

/// A field with the words its shape shows now.
fn said(form: &FormX, shape: &Shape) -> FormX {
    let mut f = form.clone();
    // (Its letters as the text shows them now.)
    let mut shown = shape.blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(&p.inlines) } else { None }).flatten().filter_map(|i| if let Inline::Text(t) = i { Some(&t.marks) } else { None });
    if let Some(marks) = shown.next() {
        f.letters = Some(marks.clone());
        if !marks.color.is_empty() {
            f.ink.clone_from(&marks.color);
        }
    }
    let text = if shape.blocks.is_empty() { shape.text.clone() } else { drawx::plain(&shape.blocks) };
    if text == crate::import::hwp_form::words(form) || (shape.blocks.is_empty() && shape.text.is_empty()) {
        return f;
    }
    // (A list box shows its items: what is chosen is the field's own.)
    if f.kind == "list" {
        return f;
    }
    let bare = text.trim_start_matches(['☑', '☐', '◉', '○']).trim();
    f.on = text.starts_with(['☑', '◉']);
    match f.kind.as_str() {
        "combo" => f.text = bare.trim_end_matches('▾').trim().into(),
        "edit" => f.text = bare.into(),
        _ => f.label = bare.into(),
    }
    f
}

/// About how large an equation is: the programs measure it again when it is edited.
pub fn guess(script: &str, size: f64) -> (f64, f64) {
    let tex = crate::hwpeq::to_tex(script);
    let mut letters = 0.0;
    let mut word = false;
    for c in tex.chars() {
        match c {
            '\\' => word = true,
            c if word && c.is_ascii_alphabetic() => {}
            '{' | '}' | '^' | '_' | '&' => word = false,
            ' ' => {
                if word {
                    letters += 0.7;
                }
                word = false;
            }
            c => {
                word = false;
                letters += if c.is_ascii_alphanumeric() { 0.55 } else if (c as u32) > 0x2000 { 1.0 } else { 0.6 };
            }
        }
    }
    let rows = tex.matches("\\\\").count() as f64 + 1.0;
    let deep = if tex.contains("\\frac") || tex.contains("\\binom") { 2.3 } else if tex.contains("\\sum") || tex.contains("\\int") || tex.contains("\\prod") { 2.0 } else if tex.contains('^') || tex.contains('_') { 1.3 } else { 1.0 };
    let wide = letters / rows / if deep > 2.0 { 1.4 } else { 1.0 };
    (u(wide.max(0.6) * size), u(rows * deep * size * 1.05))
}

/// Gradient colours as the formats hold them: at least two, and where they stand.
pub fn colors_of(f: &FillX) -> (Vec<String>, Vec<f64>) {
    let n = f.colors.len();
    let stops = (0..n).map(|i| if f.stops.len() == n { f.stops[i] } else { i as f64 * 100.0 / (n.max(2) - 1) as f64 }).collect();
    (f.colors.clone(), stops)
}
