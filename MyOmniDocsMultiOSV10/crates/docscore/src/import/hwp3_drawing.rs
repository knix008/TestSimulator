//! Pictures, drawings, text boxes, equations and lines of HWP 3 documents, read into the raw form the
//! newer formats of the family have (hwp_object.rs). Lengths in the file are 1/1800 inch: four HWPUNIT.

use super::super::hwp_object::{self, head, File, Kind, Part, RawLine, RawObject, RawText, GRADIENTS, LINES};
use super::super::hwp_table::{caption_line, RawCaption, RawPlace};
use super::super::hwpdoc::{colorref, ParaOut};
use super::{hchar_text, paragraph_list, Ctx, Cursor};
use crate::drawx::{EqX, FillX, LineX};
use crate::model::Block;
use crate::util;
use std::io::Read;

/// No line, or no fill, in place of a colour.
const NONE: u32 = 0x1000_0000;

/// A name of one-byte letters and two-byte characters.
fn name_of(raw: &[u8]) -> String {
    let mut out = String::new();
    let mut it = raw.iter().copied().take_while(|b| *b != 0);
    while let Some(b) = it.next() {
        if b < 0x80 {
            out.push(b as char);
        } else if let Some(low) = it.next() {
            out.push_str(&hchar_text(u16::from_be_bytes([b, low])));
        }
    }
    out.trim().to_string()
}

/// A picture among the blocks at the end of the document: its name and bytes.
pub fn embedded(data: &[u8]) -> Option<(String, Vec<u8>)> {
    let bytes = data.get(32..).filter(|b| !b.is_empty())?;
    Some((name_of(&data[..16]), bytes.to_vec()))
}

/// The embedded objects in their block: each is a storage of its own there and becomes a file of its own.
pub fn objects(data: &[u8]) -> Vec<(String, Vec<u8>)> {
    let mut out = Vec::new();
    if !matches!(data.get(..4), Some([0x67 | 0x68, 0x55, 0x99, 0xF8])) {
        return out;
    }
    let Ok(mut file) = cfb::CompoundFile::open(std::io::Cursor::new(&data[4..])) else { return out };
    let entries: Vec<_> = file.walk().map(|e| (e.path().to_path_buf(), e.is_stream(), *e.clsid())).collect();
    let root = std::path::Path::new("/");
    for (top, _, class) in entries.iter().filter(|e| !e.1 && e.0.parent() == Some(root)) {
        let Ok(mut made) = cfb::CompoundFile::create(std::io::Cursor::new(Vec::new())) else { continue };
        let _ = made.set_storage_clsid("/", *class);
        for (path, stream, own) in entries.iter().filter(|e| e.0 != *top && e.0.starts_with(top)) {
            let Ok(rest) = path.strip_prefix(top) else { continue };
            let at = root.join(rest);
            if !stream {
                let _ = made.create_storage(&at).and_then(|_| made.set_storage_clsid(&at, *own));
                continue;
            }
            let mut bytes = Vec::new();
            if file.open_stream(path).and_then(|mut s| s.read_to_end(&mut bytes)).is_ok() {
                if let Ok(mut s) = made.create_stream(&at) {
                    let _ = std::io::Write::write_all(&mut s, &bytes);
                }
            }
        }
        let name = top.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
        if made.flush().is_ok() {
            out.push((name, made.into_inner().into_inner()));
        }
    }
    out
}

fn kind_of(bytes: &[u8]) -> &'static str {
    match bytes {
        [0xFF, 0xD8, ..] => "jpg",
        [0x89, b'P', b'N', b'G', ..] => "png",
        [b'G', b'I', b'F', ..] => "gif",
        [b'B', b'M', ..] => "bmp",
        [0xD7, 0xCD, 0xC6, 0x9A, ..] | [1 | 2, 0, 9, 0, ..] => "wmf",
        [1, 0, 0, 0, ..] => "emf",
        [0x0A, 0..=5, 1, ..] => "pcx",
        [b'I', b'I', 42, 0, ..] | [b'M', b'M', 0, 42, ..] => "tif",
        [b'%', b'!', ..] | [0xC5, 0xD0, 0xD3, 0xC6, ..] => "eps",
        [0xD0, 0xCF, 0x11, 0xE0, ..] => "ole",
        _ => "",
    }
}

/// The file an object names: among the ones kept in the document, else a linked one.
fn find(pictures: &[(String, Vec<u8>)], name: &str, linked: bool) -> Option<File> {
    let short = name.rsplit(['\\', '/']).next().unwrap_or(name);
    let same = |n: &str, m: &str| !n.is_empty() && n.eq_ignore_ascii_case(m);
    let hit = pictures.iter().find(|(n, _)| same(n, name) || same(n, short) || name.len() > 15 && n.len() == 15 && name.is_char_boundary(15) && same(n, &name[..15]));
    if let Some((n, bytes)) = hit {
        let own = n.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
        let kind = Some(kind_of(bytes)).filter(|k| !k.is_empty()).unwrap_or(&own);
        return Some(File::Data(bytes.clone(), format!("x.{kind}")));
    }
    (linked && !name.is_empty()).then(|| File::Link(name.to_string()))
}

/// The lengths and numbers of an object's fixed part, the same for tables, pictures and lines.
pub struct Info(pub Vec<u8>);

impl Info {
    fn n(&self, i: usize) -> u16 {
        self.0.get(i..i + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]))
    }
    fn long(&self, i: usize) -> i64 {
        i64::from(self.n(i)) * 4
    }
    fn room(&self, i: usize) -> [i64; 4] {
        [0, 2, 4, 6].map(|k| self.long(i + k))
    }
    /// Distances have -1, -2, -3 for left (top), right (bottom), centre.
    fn spot(&self, i: usize) -> (u8, i64) {
        match self.n(i) as i16 {
            -1 => (0, 0),
            -2 => (2, 0),
            -3 => (1, 0),
            v => (0, i64::from(v) * 4),
        }
    }
    pub fn place(&self) -> RawPlace {
        let by = usize::from(self.0[8] & 3);
        let ((align_h, x), (align_v, y)) = (self.spot(10), self.spot(12));
        RawPlace {
            as_char: self.0[8] == 0,
            rel_h: [3, 3, 1, 0][by],
            rel_v: [2, 2, 1, 0][by],
            // (1: it lets the text through, and stands over it.)
            wrap: [1, 3, 0, 0][usize::from(self.0[9] & 3)],
            in_text: by == 1,
            overlap: by == 1,
            align_h,
            align_v,
            x,
            y,
            outer: self.room(18),
            width: self.long(42),
            height: self.long(44),
            ..Default::default()
        }
    }
    pub fn caption(&self, blocks: Vec<Block>) -> Option<RawCaption> {
        if caption_line(&blocks).is_empty() {
            return None;
        }
        let side = [3, 2, 0, 1][usize::from(self.n(70) & 3)];
        Some(RawCaption { side, width: self.long(46), gap: if side >= 2 { (self.long(48) - self.long(50)).max(0) } else { 0 }, blocks, ..Default::default() })
    }
}

fn put(raw: RawObject, ctx: &mut Ctx, out: &mut ParaOut) {
    let column = ctx.doc.page.column_width();
    let pictures = std::mem::take(&mut ctx.pictures);
    let mut files = |name: &str| match name.split_once(':') {
        Some(("link", name)) => find(&pictures, name, true),
        Some((_, name)) => find(&pictures, name, false),
        None => None,
    };
    hwp_object::object(raw, f64::from(column), &mut files, out);
    ctx.pictures = pictures;
}

/// Code 11: a picture, an embedded object or a drawing.
pub fn picture(c: &mut Cursor, ctx: &mut Ctx, out: &mut ParaOut) -> util::Result<()> {
    c.skip(6)?;
    let info = Info(c.take(348)?.to_vec());
    let follow = u32::from(info.n(0)) | u32::from(info.n(2)) << 16;
    let own = c.take(follow as usize)?.to_vec();
    let caption = paragraph_list(c, ctx)?;
    let mut raw = RawObject { place: info.place(), number: 1, ..Default::default() };
    let kind = info.0[74];
    raw.caption = info.caption(caption);
    if kind == 3 {
        let size = (raw.place.width as f64, raw.place.height as f64);
        let Some((z, part)) = drawing(&own, c.depth, ctx, size)? else { return Ok(()) };
        (raw.place.z, raw.part) = (z, part);
    } else {
        let name = name_of(&info.0[83..339]);
        let part = &mut raw.part;
        part.kind = if kind == 1 { Kind::Ole } else { Kind::Picture };
        part.file = format!("{}:{name}", if kind == 0 { "link" } else { "in" });
        part.pad = info.room(26);
        (part.look.brightness, part.look.contrast) = (f32::from(info.0[339] as i8).clamp(-100.0, 100.0), f32::from(info.0[340] as i8).clamp(-100.0, 100.0));
        part.look.tone = ["", "gray", "black"].get(usize::from(info.0[341])).copied().unwrap_or("").into();
        if info.n(14) & 1 != 0 {
            part.line = Some(RawLine { color: "#000000".into(), width: 12.0, look: LineX::default() });
        }
    }
    put(raw, ctx, out);
    Ok(())
}

/// Code 10 that holds one box and no table: a text box, an equation, a button.
pub fn boxed(info: Vec<u8>, cell: &[u8], mut blocks: Vec<Block>, caption: Vec<Block>, ctx: &mut Ctx, out: &mut ParaOut) {
    let info = Info(info);
    let mut raw = RawObject { place: info.place(), number: 1, ..Default::default() };
    raw.caption = info.caption(caption);
    if info.n(78) == 2 {
        let script = blocks.iter().filter_map(|b| if let Block::Paragraph(p) = b { Some(p.plain()) } else { None }).collect::<Vec<_>>().join("\n").trim().to_string();
        let (height, base) = (raw.place.height, info.long(76));
        raw.number = 3;
        raw.part.kind = Kind::Equation;
        raw.part.eq = EqX { script, size: 12.0, base: if base > 0 && base <= height { ((base * 100 + height / 2) / height) as f64 } else { EqX::default().base }, ..Default::default() };
        return put(raw, ctx, out);
    }
    if blocks.is_empty() {
        blocks.push(Block::para("p", ""));
    }
    let size = (raw.place.width as f64, raw.place.height as f64);
    // Its lines: left, right, top, bottom. A shape has one for all its sides.
    let line = [20, 21, 22, 23].iter().map(|i| cell[*i]).max().unwrap_or(0);
    raw.part = Part { kind: Kind::Rect, own: size, cur: size, color: super::shade(cell), ..Default::default() };
    raw.part.line = match line {
        0 => None,
        n => Some(RawLine { color: "#000000".into(), width: [34.0, 113.0, 34.0, 142.0][usize::from(n.clamp(1, 4) - 1)], look: LineX { kind: ["", "", "dot", "double"][usize::from(n.clamp(1, 4) - 1)].into(), ..Default::default() } }),
    };
    raw.part.text = Some(RawText { pad: info.room(34), valign: cell[19].min(2), direction: "", blocks, flow: (0, 0) });
    put(raw, ctx, out);
}

/// Code 14: a line of its own.
pub fn line(c: &mut Cursor, ctx: &mut Ctx, out: &mut ParaOut) -> util::Result<()> {
    c.skip(6)?;
    let info = Info(c.take(84)?.to_vec());
    let mut raw = RawObject { place: info.place(), ..Default::default() };
    raw.caption = None;
    let at = |i: usize| f64::from(info.n(i) as i16) * 4.0;
    let size = (raw.place.width as f64, raw.place.height as f64);
    let shade = u32::from(info.n(80).min(100));
    let ink = super::COLORS.get(usize::from(info.n(82))).copied().filter(|c| !c.is_empty()).unwrap_or("#000000");
    raw.part = Part { kind: Kind::Line, own: size, cur: size, ..Default::default() };
    raw.part.geo.pts = vec![[at(70), at(72)], [at(74), at(76)]];
    raw.part.line = Some(RawLine { color: if shade == 0 { ink.into() } else { super::tint(ink, shade) }, width: (f64::from(info.n(78)) * 4.0).max(12.0), look: LineX::default() });
    put(raw, ctx, out);
    Ok(())
}

/// The objects of a drawing: how far in front it is, and the object (a group when there are several).
fn drawing(data: &[u8], depth: u32, ctx: &mut Ctx, whole: (f64, f64)) -> util::Result<Option<(i32, Part)>> {
    let mut c = Cursor { data, at: 0, depth };
    if data.len() < 28 {
        return Ok(None);
    }
    let header = c.u32()? as usize;
    let z = c.u32()? as i32;
    let count = c.u32()?;
    c.skip(16)?;
    let mut href = String::new();
    if header > 24 {
        let length = (c.u32()? as usize).clamp(616, 4096);
        let own = c.take(length.min(data.len() - c.at))?;
        href = name_of(&own[..own.len().min(256)]);
    }
    if count == 0 {
        return Ok(None);
    }
    let mut parts = Vec::new();
    // (What a damaged one still has is kept.)
    let _ = siblings(&mut c, ctx, 0, &mut parts);
    let mut part = match parts.len() {
        0 => return Ok(None),
        1 => parts.remove(0),
        _ => Part { kind: Kind::Group, own: whole, cur: whole, matrix: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0], parts, ..Default::default() },
    };
    if href.contains("://") {
        part.href = href;
    }
    if part.kind != Kind::Group {
        // One alone: its turning is about its middle, its place the one of the object.
        let [a, b, _, c, d, _] = part.matrix;
        if a * d - b * c < 0.0 {
            part.flip.1 = true;
        }
        part.angle = (if a == 0.0 && c == 0.0 { (-b).atan2(d) } else { c.atan2(a) }).to_degrees().round();
        if a.hypot(c) > 0.0 && b.hypot(d) > 0.0 {
            part.cur = (part.own.0 * a.hypot(c), part.own.1 * b.hypot(d));
        }
    }
    Ok(Some((z, part)))
}

fn siblings(c: &mut Cursor, ctx: &mut Ctx, level: u32, out: &mut Vec<Part>) -> util::Result<()> {
    if level > 32 {
        return Err("the HWP 3 drawing nests too deeply".into());
    }
    loop {
        let (mut part, links) = one(c, ctx)?;
        if links & 2 != 0 {
            let read = siblings(c, ctx, level + 1, &mut part.parts);
            if read.is_err() {
                out.push(part);
                return read;
            }
        }
        if part.kind != Kind::Group || !part.parts.is_empty() {
            out.push(part);
        }
        if links & 1 == 0 {
            return Ok(());
        }
    }
}

/// One object and whether others follow (1: beside it, 2: in it).
fn one(c: &mut Cursor, ctx: &mut Ctx) -> util::Result<(Part, u16)> {
    let start = c.at;
    let end = start + 4 + c.u32()? as usize;
    let (kind, links) = (c.u16()?, c.u16()?);
    let mut n = [0f64; 10];
    for v in &mut n {
        *v = f64::from(c.u32()? as i32) * 4.0;
    }
    let size = (n[2].max(0.0), n[3].max(0.0));
    let mut p = [0u32; 11];
    for v in &mut p {
        *v = c.u32()?;
    }
    let [style, tail, front, line_color, width, fill, pattern, ink, pad_x, pad_y, options] = p;
    let mut part = Part { own: size, cur: size, matrix: [1.0, 0.0, n[4], 0.0, 1.0, n[5]], ..Default::default() };
    let mut corners = [0f64; 6];
    if options & (1 << 17) != 0 {
        c.skip(8)?;
        for v in &mut corners {
            *v = f64::from(c.u32()? as i32) * 4.0;
        }
        if size.0 > 0.0 && size.1 > 0.0 && kind != 9 {
            let q = corners;
            let mut m = [(q[2] - q[0]) / size.0, (q[4] - q[2]) / size.1, n[4] + q[0], (q[3] - q[1]) / size.0, (q[5] - q[3]) / size.1, n[5] + q[1]];
            if kind == 1 && m[1] == 0.0 && m[3] == 0.0 && m[0] >= 0.0 && m[4] >= 0.0 {
                // (A line that was not turned has its ends in its size.)
                (m[0], m[4]) = (1.0, 1.0);
            }
            part.matrix = m;
        }
    }
    let mut look = FillX::default();
    if options & (1 << 16) != 0 {
        let mut g = [0u32; 7];
        for v in &mut g {
            *v = c.u32()?;
        }
        look.kind = GRADIENTS.get(g[2] as usize).copied().filter(|k| !k.is_empty()).unwrap_or("linear").into();
        look.colors = [g[0], g[1]].map(|v| if v > 0xFF_FFFF { "#ffffff".into() } else { colorref(v) }).to_vec();
        (look.angle, look.cx, look.cy, look.steps) = (f64::from(g[3] % 360), f64::from(g[4].min(100)), f64::from(g[5].min(100)), g[6].min(255));
    }
    if options & (1 << 18) != 0 {
        c.skip(16)?;
        let name = name_of(c.take(261)?);
        let inside = c.u8()? != 0;
        if !name.is_empty() {
            (look.kind, look.mode) = ("picture".into(), "tile".into());
            part.fill_picture = format!("{}:{name}", if inside { "in" } else { "link" });
        }
    }
    if options & (1 << 20) != 0 && end >= c.at + 5 {
        c.skip(2)?;
        (look.brightness, look.contrast) = (f64::from(c.u8()? as i8), f64::from(c.u8()? as i8));
        look.tone = ["", "gray", "black"].get(usize::from(c.u8()?)).copied().unwrap_or("").into();
    }
    if look.kind.is_empty() && pattern & (1 << 24) != 0 {
        if let Some(name) = crate::export::hwpplan::HATCHES.get((pattern & 0xFF) as usize) {
            (look.kind, look.pattern, look.ink) = ("pattern".into(), name.to_string(), colorref(ink & 0xFF_FFFF));
        }
    }
    part.fill = look;
    part.color = match fill >> 24 {
        0 => colorref(fill),
        _ if kind == 2 || fill & 0xFF_FFFF != 0 => String::new(),
        _ if kind == 6 && fill == NONE => String::new(),
        _ => "#ffffff".into(),
    };
    if line_color != NONE && width > 0 {
        let number = match style & 0x3F {
            0 => 1,
            2 => 3,
            v => v,
        };
        // (Its third head is a box.)
        let end = |v: u32| head(if v == 3 { 6 } else { v }, true);
        part.line = Some(RawLine {
            color: colorref(line_color & 0xFF_FFFF),
            width: f64::from(width.min(10_000)) * 4.0,
            look: LineX { kind: LINES.get(number as usize).copied().unwrap_or("").into(), head: end(front), tail: end(tail), ..Default::default() },
        });
    }
    // What is written in it, after the rest of its head.
    let mut blocks = Vec::new();
    if options & (1 << 19) != 0 && end >= c.at + 8 && end <= c.data.len() {
        let (a, b) = (c.u32()? as usize, c.u32()? as usize);
        if b > 0 && c.at + a + b <= end {
            c.skip(a)?;
            blocks = inner(c, b, ctx);
        }
    }
    if end > c.at && end <= c.data.len() && end - c.at <= 1 << 20 {
        c.at = end;
    }
    let arc = if options & 2 != 0 { "pie" } else { "" };
    let (w, h) = size;
    let sizes = |c: &mut Cursor| -> util::Result<(usize, usize)> { Ok((c.u32()? as usize, c.u32()? as usize)) };
    match kind {
        0 => {
            part.kind = Kind::Group;
            let (a, b) = sizes(c)?;
            c.skip(a + b)?;
        }
        1 | 4 => {
            let info = c.u32()? as usize;
            let flip = c.u32()?;
            c.skip(info.saturating_sub(4))?;
            let rest = c.u32()? as usize;
            c.skip(rest)?;
            let (x, y) = (flip & 1 != 0, flip & 2 != 0);
            let side = |on: bool, a: f64, b: f64| if on { b } else { a };
            if kind == 1 {
                part.kind = Kind::Line;
                part.geo.pts = vec![[side(x, 0.0, w), side(y, 0.0, h)], [side(x, w, 0.0), side(y, h, 0.0)]];
            } else {
                part.kind = Kind::Arc;
                part.geo.arc = arc.into();
                let (cx, cy) = (side(x, 0.0, w), side(y, 0.0, h));
                part.geo.pts = vec![[cx, cy], [w - cx, cy], [cx, h - cy]];
            }
        }
        3 => {
            let (a, b) = sizes(c)?;
            c.skip(a + b)?;
            part.kind = Kind::Ellipse;
            part.geo.pts = vec![[w / 2.0, h / 2.0], [w, h / 2.0], [w / 2.0, 0.0]];
        }
        8 => {
            let info = c.u32()? as usize;
            let mut q = [0f64; 4];
            for v in &mut q {
                *v = f64::from(c.u32()? as i32) * 4.0;
            }
            c.skip(info.saturating_sub(16))?;
            let rest = c.u32()? as usize;
            c.skip(rest)?;
            part.kind = Kind::Ellipse;
            part.geo.pts = vec![[w / 2.0, h / 2.0], [w, h / 2.0], [w / 2.0, 0.0]];
            if q[0] != q[2] || q[1] != q[3] {
                part.geo.attr = 2;
                part.geo.arc = arc.into();
                part.geo.pts.extend([[q[0], q[1]], [q[2], q[3]]]);
            }
        }
        9 => {
            part.kind = Kind::Arc;
            part.geo.arc = arc.into();
            let q = corners;
            part.geo.pts = vec![[q[2], q[3]], [q[0], q[1]], [q[4], q[5]]];
        }
        5 | 7 | 10 | 11 => {
            c.skip(4)?;
            let count = c.u32()? as usize;
            c.skip(4)?;
            if count > c.data.len() / 8 {
                return Err("the HWP 3 document has a damaged drawing".into());
            }
            for _ in 0..count {
                part.geo.pts.push([f64::from(c.u32()? as i32) * 4.0, f64::from(c.u32()? as i32) * 4.0]);
            }
            if kind >= 10 {
                part.geo.seg = c.take(count)?.iter().map(|b| u32::from(*b != 0)).collect();
            }
            part.kind = if matches!(kind, 7 | 10) { Kind::Curve } else { Kind::Poly };
            match kind {
                7 => part.geo.seg = vec![1; count.saturating_sub(1)],
                10 => part.geo.seg.truncate(count.saturating_sub(1)),
                _ => part.geo.seg.clear(),
            }
            // (A closed one ends where it begins.)
            if (kind == 11 || kind == 7 && options & (1 << 5) != 0) && count > 2 && part.geo.pts[0] != part.geo.pts[count - 1] {
                let first = part.geo.pts[0];
                part.geo.pts.push(first);
                if kind == 7 {
                    part.geo.seg.push(1);
                }
            }
        }
        6 => {
            let (a, b) = sizes(c)?;
            c.skip(a)?;
            blocks = inner(c, b, ctx);
            if blocks.is_empty() {
                blocks.push(Block::para("p", ""));
            }
        }
        _ => {
            let a = c.u32()? as usize;
            c.skip(a)?;
            let b = c.u32()? as usize;
            c.skip(b)?;
        }
    }
    if part.kind == Kind::Rect {
        part.geo.round = if options & 4 != 0 { 50 } else if options & 1 != 0 { 10 } else { 0 };
    }
    if !blocks.is_empty() {
        let (x, y) = (i64::from(pad_x.min(10_000)) * 4, i64::from(pad_y.min(10_000)) * 4);
        part.text = Some(RawText { pad: [x, x, y, y], valign: u8::from(options & (1 << 4) != 0), direction: "", blocks, flow: (0, 0) });
    }
    Ok((part, links))
}

/// The paragraphs in the next `size` bytes.
fn inner(c: &mut Cursor, size: usize, ctx: &mut Ctx) -> Vec<Block> {
    let depth = c.depth;
    let Ok(own) = c.take(size.min(c.data.len() - c.at)) else { return Vec::new() };
    let own = own.to_vec();
    paragraph_list(&mut Cursor { data: &own, at: 0, depth }, ctx).unwrap_or_default()
}
