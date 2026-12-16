//! The RENDER extension: pictures with transparency, gradients, anti-aliased shapes and glyphs.
//! What a program paints with and through is first sampled into a buffer, then blended onto the picture.
use crate::blend::{self, Cover};
use crate::ext::ERR_RENDER;
use crate::gfx::Target;
use crate::host::CursorDef;
use crate::paint::{Filter, Gradient, Shape, View};
use crate::region::{Rect, Region};
use crate::server::*;
use crate::surface::SurfRef;
use crate::wire::*;
use std::collections::HashMap;
use std::rc::Rc;
use std::sync::Arc;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind {
    Argb,
    Xrgb,
    Abgr,
    Xbgr,
    R565,
    X555,
    A8,
    A4,
    A1,
}

/// Number, depth, layout, and shift and mask of red, green, blue and alpha.
type Format = (u32, u8, Kind, [u16; 8]);
const FORMATS: [Format; 10] = [
    (0x30, 32, Kind::Argb, [16, 255, 8, 255, 0, 255, 24, 255]),
    (0x31, 24, Kind::Xrgb, [16, 255, 8, 255, 0, 255, 0, 0]),
    (0x32, 32, Kind::Xrgb, [16, 255, 8, 255, 0, 255, 0, 0]),
    (0x33, 32, Kind::Abgr, [0, 255, 8, 255, 16, 255, 24, 255]),
    (0x34, 32, Kind::Xbgr, [0, 255, 8, 255, 16, 255, 0, 0]),
    (0x35, 16, Kind::R565, [11, 31, 5, 63, 0, 31, 0, 0]),
    (0x36, 15, Kind::X555, [10, 31, 5, 31, 0, 31, 0, 0]),
    (0x37, 8, Kind::A8, [0, 0, 0, 0, 0, 0, 0, 255]),
    (0x38, 4, Kind::A4, [0, 0, 0, 0, 0, 0, 0, 15]),
    (0x39, 1, Kind::A1, [0, 0, 0, 0, 0, 0, 0, 1]),
];

#[derive(Clone)]
pub enum Paint {
    /// The pixels of a window (its number), or of a pixmap, which stays alive with the picture.
    Window(u32),
    Pixmap(SurfRef),
    Solid(u32),
    Gradient(Rc<Gradient>),
}

#[derive(Clone)]
pub struct Picture {
    pub paint: Paint,
    pub kind: Kind,
    pub repeat: u8,
    pub clip: Option<Rc<Region>>,
    pub cx: i32,
    pub cy: i32,
    pub inferiors: bool,
    pub sharp: bool,
    /// The mask's colours count for each colour of their own.
    pub component: bool,
    pub transform: Option<[f64; 9]>,
    pub filter: Filter,
}

pub struct Glyph {
    w: i32,
    h: i32,
    x: i32,
    y: i32,
    dx: i32,
    dy: i32,
    argb: Vec<u32>,
}

pub struct GlyphSet {
    kind: Kind,
    depth: u8,
    glyphs: HashMap<u32, Rc<Glyph>>,
}

/// What a source is painted through.
enum Through<'a> {
    Nothing,
    Picture(&'a Picture, i32, i32),
    /// A buffer that covers exactly the painted rectangle.
    Buffer(&'a [u32], bool),
}

fn bad(code: u8, id: u32) -> XErr {
    XErr(ERR_RENDER + code, id)
}
fn fixed(r: &mut Rd) -> XResult<f64> {
    Ok(r.u32()? as i32 as f64 / 65536.0)
}
fn color(r: &mut Rd) -> XResult<u32> {
    let (a, b, c, d) = (r.u16()? as u32 >> 8, r.u16()? as u32 >> 8, r.u16()? as u32 >> 8, r.u16()? as u32 >> 8);
    Ok(d << 24 | a << 16 | b << 8 | c)
}

impl Picture {
    fn new(paint: Paint, kind: Kind) -> Self {
        Picture { paint, kind, repeat: 0, clip: None, cx: 0, cy: 0, inferiors: false, sharp: false, component: false, transform: None, filter: Filter::Nearest }
    }
}

impl Server {
    fn picture(&self, id: u32) -> XResult<Rc<Picture>> {
        self.ext.pictures.get(&id).cloned().ok_or(bad(1, id))
    }
    fn pict_format(&self, id: u32) -> XResult<&'static Format> {
        FORMATS.iter().find(|f| f.0 == id).ok_or(bad(0, id))
    }
    fn picture_target(&self, p: &Picture) -> Option<Target> {
        match &p.paint {
            Paint::Window(w) => self.target(*w, p.inferiors).ok().flatten(),
            Paint::Pixmap(s) => {
                let size = s.lock().unwrap().bounds();
                Some(Target { s: s.clone(), x: 0, y: 0, size, clip: Rc::new(Region::rect(size)), top: 0 })
            }
            _ => None,
        }
    }

    /// The colours of a rectangle of a picture, in its own coordinates.
    fn sample(&self, p: &Picture, r: Rect) -> Cover {
        match &p.paint {
            Paint::Solid(c) => Cover::One(*c),
            Paint::Gradient(g) => Cover::Map(g.fill(r, p.transform.as_ref(), p.repeat)),
            _ => {
                let Some(t) = self.picture_target(p) else { return Cover::One(0) };
                let s = t.s.lock().unwrap();
                View { s: &s, x: t.x, y: t.y, w: t.size.w, h: t.size.h, kind: p.kind, repeat: p.repeat }.sample(r, p.transform.as_ref(), &p.filter)
            }
        }
    }

    /// Blends a source onto rectangle `r` of a picture; (sx, sy) is the place in the source of its corner.
    fn composite(&mut self, op: u8, src: &Picture, (sx, sy): (i32, i32), through: Through, dst: &Picture, r: Rect) {
        let Some(t) = self.picture_target(dst) else { return };
        let mut clip = t.clip.and_rect(&r.at(t.x, t.y));
        if let Some(c) = &dst.clip {
            clip = clip.and(&c.at(t.x + dst.cx, t.y + dst.cy));
        }
        // A source's own clip cuts too, as long as it is not transformed.
        if let (Some(c), None) = (&src.clip, &src.transform) {
            clip = clip.and(&c.at(t.x + r.x - sx + src.cx, t.y + r.y - sy + src.cy));
        }
        for c in &clip.rects {
            let local = c.at(-t.x - r.x, -t.y - r.y);
            let colors = self.sample(src, local.at(sx, sy));
            let (mask, component) = match &through {
                Through::Nothing => (None, false),
                Through::Picture(p, mx, my) => (Some(self.sample(p, local.at(*mx, *my))), p.component),
                Through::Buffer(b, component) => {
                    let part = |y: i32| &b[((local.y + y) * r.w + local.x) as usize..][..local.w as usize];
                    (Some(Cover::Map((0..local.h).flat_map(|y| part(y).iter().copied()).collect())), *component)
                }
            };
            blend::blend(&mut t.s.lock().unwrap(), dst.kind, c, op, &colors, mask.as_ref(), component);
        }
        self.painted(&t, clip.bounds());
    }

    /// Paints shapes: all together through one mask, or one after the other.
    fn paint_shapes(&mut self, op: u8, src: &Picture, dst: &Picture, format: u32, at: (i32, i32), first: (f64, f64), shapes: &[Shape]) -> XResult {
        let (ox, oy) = (first.0.floor() as i32, first.1.floor() as i32);
        let sharp = if format == 0 { dst.sharp } else { self.pict_format(format)?.2 == Kind::A1 };
        let Some(t) = self.picture_target(dst) else { return Ok(()) };
        let room = t.clip.bounds().at(-t.x, -t.y);
        let groups: Vec<&[Shape]> = if format == 0 { shapes.chunks(1).collect() } else { vec![shapes] };
        // With these operations (Clear, Src, In, InReverse, Out, AtopReverse) also an empty place in the mask changes the picture.
        let everywhere = matches!(op, 0 | 1 | 5 | 6 | 7 | 10);
        for g in groups {
            let around = if everywhere { room } else { g.iter().fold(Rect::default(), |a, s| a.join(&s.bounds())).and(&room) };
            if around.empty() {
                continue;
            }
            let mut cover = vec![0u8; (around.w * around.h) as usize];
            g.iter().for_each(|s| s.cover(&mut cover, &around, sharp));
            let mask: Vec<u32> = cover.iter().map(|a| (*a as u32) << 24).collect();
            self.composite(op, src, (at.0 + around.x - ox, at.1 + around.y - oy), Through::Buffer(&mask, false), dst, around);
        }
        Ok(())
    }

    fn glyphs(&mut self, minor: u8, r: &mut Rd) -> XResult {
        let op = r.u8()?;
        r.skip(3)?;
        let (src, dst) = (self.picture(r.u32()?)?, self.picture(r.u32()?)?);
        let format = r.u32()?;
        let id = r.u32()?;
        let mut set = self.ext.glyphs.get(&id).cloned().ok_or(bad(3, id))?;
        let (sx, sy) = (r.i16()?, r.i16()?);
        let size = 1usize << (minor - 23);
        let (mut x, mut y, mut first) = (0, 0, None);
        let mut list: Vec<(Rc<Glyph>, i32, i32)> = vec![];
        while r.left() >= 8 {
            let n = r.u8()? as usize;
            r.skip(3)?;
            let (dx, dy) = (r.i16()?, r.i16()?);
            if n == 255 {
                let id = r.u32()?;
                set = self.ext.glyphs.get(&id).cloned().ok_or(bad(3, id))?;
                continue;
            }
            (x, y) = (x + dx, y + dy);
            first.get_or_insert((x, y));
            for _ in 0..n {
                let g = match size {
                    1 => r.u8()? as u32,
                    2 => r.u16()? as u32,
                    _ => r.u32()?,
                };
                if let Some(g) = set.borrow().glyphs.get(&g) {
                    if g.w > 0 && g.h > 0 {
                        list.push((g.clone(), x - g.x, y - g.y));
                    }
                    (x, y) = (x + g.dx, y + g.dy);
                }
            }
            r.skip(pad(n * size).min(r.left()))?;
        }
        let Some((fx, fy)) = first else { return Ok(()) };
        let colored = |k: Kind| !matches!(k, Kind::A8 | Kind::A4 | Kind::A1);
        let place = |x: i32, y: i32| (sx + x - fx, sy + y - fy);
        if format == 0 {
            let component = colored(set.borrow().kind);
            for (g, x, y) in list {
                self.composite(op, &src, place(x, y), Through::Buffer(&g.argb, component), &dst, Rect::new(x, y, g.w, g.h));
            }
            return Ok(());
        }
        let component = colored(self.pict_format(format)?.2);
        let Some(t) = self.picture_target(&dst) else { return Ok(()) };
        let all = list.iter().fold(Rect::default(), |a, (g, x, y)| a.join(&Rect::new(*x, *y, g.w, g.h))).and(&t.clip.bounds().at(-t.x, -t.y));
        if all.empty() {
            return Ok(());
        }
        let mut mask = vec![0u32; (all.w * all.h) as usize];
        for (g, x, y) in &list {
            let c = Rect::new(*x, *y, g.w, g.h).and(&all);
            for yy in c.y..c.b() {
                let from = &g.argb[((yy - y) * g.w + c.x - x) as usize..][..c.w as usize];
                let to = &mut mask[((yy - all.y) * all.w + c.x - all.x) as usize..][..c.w as usize];
                to.iter_mut().zip(from).for_each(|(d, s)| *d = blend::add(*d, *s));
            }
        }
        self.composite(op, &src, place(all.x, all.y), Through::Buffer(&mask, component), &dst, all);
        Ok(())
    }

    fn set_picture(&mut self, p: &mut Picture, mask: u32, r: &mut Rd) -> XResult {
        for bit in (0..13).filter(|b| mask >> b & 1 == 1) {
            let v = r.u32()?;
            match bit {
                0 => p.repeat = v.min(3) as u8,
                4 => p.cx = v as i16 as i32,
                5 => p.cy = v as i16 as i32,
                6 if v == 0 => p.clip = None,
                6 => {
                    let s = self.pixmaps.get(&v).ok_or(XErr(BAD_PIXMAP, v))?.s.lock().unwrap();
                    p.clip = Some(Rc::new(Region::of_bitmap(s.w, s.h, |x, y| s.get(x, y) != 0)));
                }
                8 => p.inferiors = v == 1,
                9 => p.sharp = v == 1,
                12 => p.component = v != 0,
                _ => {}
            }
        }
        Ok(())
    }

    fn change_picture(&mut self, id: u32, f: impl FnOnce(&mut Picture)) -> XResult {
        let mut p = (*self.picture(id)?).clone();
        f(&mut p);
        self.ext.pictures.insert(id, Rc::new(p));
        Ok(())
    }

    fn pict_formats(&mut self, c: u32) {
        self.reply(c, 0, |r| {
            let depths: [(u8, &[(u32, u32)]); 7] = [(24, &[(VIS24, 0x31)]), (32, &[(VIS32, 0x30)]), (1, &[]), (4, &[]), (8, &[]), (15, &[]), (16, &[])];
            r.u32(FORMATS.len() as u32).u32(1).u32(depths.len() as u32).u32(2).u32(1).u32(0);
            for (id, depth, _, masks) in FORMATS {
                r.u32(id).u8(1).u8(depth).u16(0);
                masks.iter().for_each(|m| {
                    r.u16(*m);
                });
                r.u32(0);
            }
            r.u32(depths.len() as u32).u32(0x31);
            for (depth, visuals) in depths {
                r.u8(depth).u8(0).u16(visuals.len() as u16).u32(0);
                visuals.iter().for_each(|v| {
                    r.u32(v.0).u32(v.1);
                });
            }
            r.u32(0);
        });
    }

    pub fn render_request(&mut self, c: u32, minor: u8, r: &mut Rd) -> XResult {
        match minor {
            0 => self.reply(c, 0, |r| {
                r.u32(0).u32(11);
            }),
            1 => self.pict_formats(c),
            2 => self.reply(c, 0, |_| {}),
            4 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let d = r.u32()?;
                let (depth, f) = (self.drawable_depth(d)?, r.u32()?);
                let f = self.pict_format(f)?;
                if f.1 != depth {
                    return Err(XErr(BAD_MATCH, f.0));
                }
                let paint = match self.pixmaps.get(&d) {
                    Some(p) => Paint::Pixmap(p.s.clone()),
                    None => Paint::Window(d),
                };
                let mut p = Picture::new(paint, f.2);
                let mask = r.u32()?;
                self.set_picture(&mut p, mask, r)?;
                self.ext.pictures.insert(id, Rc::new(p));
            }
            5 => {
                let id = r.u32()?;
                let mut p = (*self.picture(id)?).clone();
                let mask = r.u32()?;
                self.set_picture(&mut p, mask, r)?;
                self.ext.pictures.insert(id, Rc::new(p));
            }
            6 => {
                let id = r.u32()?;
                let (x, y) = (r.i16()?, r.i16()?);
                let mut rects = vec![];
                while r.left() >= 8 {
                    rects.push(Rect::new(r.i16()?, r.i16()?, r.d16()?, r.d16()?));
                }
                let clip = Rc::new(Region::of(rects));
                self.change_picture(id, |p| (p.cx, p.cy, p.clip) = (x, y, Some(clip)))?;
            }
            7 => {
                let id = r.u32()?;
                self.ext.pictures.remove(&id).ok_or(bad(1, id))?;
            }
            8 => {
                let op = r.u8()?;
                r.skip(3)?;
                let src = self.picture(r.u32()?)?;
                let mask = match r.u32()? {
                    0 => None,
                    m => Some(self.picture(m)?),
                };
                let dst = self.picture(r.u32()?)?;
                if matches!(dst.paint, Paint::Solid(_) | Paint::Gradient(_)) {
                    return Err(XErr(BAD_DRAWABLE, 0));
                }
                let (sx, sy, mx, my, x, y, w, h) = (r.i16()?, r.i16()?, r.i16()?, r.i16()?, r.i16()?, r.i16()?, r.d16()?, r.d16()?);
                let through = mask.as_ref().map_or(Through::Nothing, |m| Through::Picture(m, mx, my));
                self.composite(op, &src, (sx, sy), through, &dst, Rect::new(x, y, w, h));
            }
            10..=13 => {
                let op = r.u8()?;
                r.skip(3)?;
                let (src, dst) = (self.picture(r.u32()?)?, self.picture(r.u32()?)?);
                let format = r.u32()?;
                let at = (r.i16()?, r.i16()?);
                let mut shapes = vec![];
                let mut first = None;
                if minor == 10 {
                    while r.left() >= 40 {
                        let mut v = [0f64; 10];
                        for n in &mut v {
                            *n = fixed(r)?;
                        }
                        first.get_or_insert((v[2], v[3]));
                        shapes.push(Shape::trapezoid(v[0], v[1], (v[2], v[3]), (v[4], v[5]), (v[6], v[7]), (v[8], v[9])));
                    }
                } else {
                    let mut p = vec![];
                    while r.left() >= 8 {
                        p.push((fixed(r)?, fixed(r)?));
                    }
                    first = p.first().copied();
                    let mut three = |a, b, c| shapes.extend(Shape::triangle(a, b, c));
                    match minor {
                        11 => p.chunks_exact(3).for_each(|t| three(t[0], t[1], t[2])),
                        12 => p.windows(3).for_each(|t| three(t[0], t[1], t[2])),
                        _ => p.get(1..).unwrap_or(&[]).windows(2).for_each(|t| three(p[0], t[0], t[1])),
                    }
                }
                if let Some(first) = first {
                    self.paint_shapes(op, &src, &dst, format, at, first, &shapes)?;
                }
            }
            17 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let f = r.u32()?;
                let f = self.pict_format(f)?;
                self.ext.glyphs.insert(id, Rc::new(GlyphSet { kind: f.2, depth: f.1, glyphs: HashMap::new() }.into()));
            }
            18 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let old = r.u32()?;
                let set = self.ext.glyphs.get(&old).cloned().ok_or(bad(3, old))?;
                self.ext.glyphs.insert(id, set);
            }
            19 => {
                let id = r.u32()?;
                self.ext.glyphs.remove(&id).ok_or(bad(3, id))?;
            }
            20 => {
                let id = r.u32()?;
                let set = self.ext.glyphs.get(&id).cloned().ok_or(bad(3, id))?;
                let mut set = set.borrow_mut();
                let n = r.u32()? as usize;
                if r.left() / 16 < n {
                    return Err(XErr(BAD_LENGTH, 0));
                }
                let mut ids = vec![];
                for _ in 0..n {
                    ids.push(r.u32()?);
                }
                let mut heads = vec![];
                for _ in 0..n {
                    heads.push((r.d16()?, r.d16()?, r.i16()?, r.i16()?, r.i16()?, r.i16()?));
                }
                let bits = crate::gfx::bpp(set.depth);
                for (id, (w, h, x, y, dx, dy)) in ids.into_iter().zip(heads) {
                    let row = (w as usize * bits).div_ceil(32) * 4;
                    let data = r.bytes(row * h as usize)?;
                    let mut argb = Vec::with_capacity((w * h) as usize);
                    for line in data.chunks_exact(row.max(1)) {
                        argb.extend((0..w as usize).map(|i| {
                            let px = match bits {
                                1 => (line[i / 8] >> (i % 8) & 1) as u32,
                                8 => line[i] as u32,
                                16 => u16::from_le_bytes([line[i * 2], line[i * 2 + 1]]) as u32,
                                _ => u32::from_le_bytes(line[i * 4..][..4].try_into().unwrap()),
                            };
                            blend::decode(set.kind, px)
                        }));
                    }
                    set.glyphs.insert(id, Rc::new(Glyph { w, h, x, y, dx, dy, argb }));
                }
            }
            22 => {
                let id = r.u32()?;
                let set = self.ext.glyphs.get(&id).cloned().ok_or(bad(3, id))?;
                while r.left() >= 4 {
                    set.borrow_mut().glyphs.remove(&r.u32()?);
                }
            }
            23..=25 => self.glyphs(minor, r)?,
            26 => {
                let op = r.u8()?;
                r.skip(3)?;
                let dst = self.picture(r.u32()?)?;
                let src = Picture::new(Paint::Solid(color(r)?), Kind::Argb);
                while r.left() >= 8 {
                    let q = Rect::new(r.i16()?, r.i16()?, r.d16()?, r.d16()?);
                    self.composite(op, &src, (0, 0), Through::Nothing, &dst, q);
                }
            }
            27 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let p = self.picture(r.u32()?)?;
                let hot = (r.d16()?, r.d16()?);
                let size = self.picture_target(&p).map_or(Rect::new(0, 0, 1, 1), |t| t.size);
                let argb = match self.sample(&p, size) {
                    Cover::One(v) => vec![v; (size.w * size.h) as usize],
                    Cover::Map(v) => v,
                };
                // Cursors are not premultiplied here, as the computer's own cursors.
                let argb = argb.into_iter().map(blend::unpremultiply).collect();
                let def = CursorDef { standard: None, w: size.w, h: size.h, hot: (hot.0.min(size.w - 1), hot.1.min(size.h - 1)), argb };
                self.cursors.insert(id, Rc::new(Cursor { def: Arc::new(def), plan: vec![] }));
            }
            28 => {
                let id = r.u32()?;
                let mut m = [0f64; 9];
                for v in &mut m {
                    *v = fixed(r)?;
                }
                let plain = m == [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
                self.change_picture(id, |p| p.transform = (!plain).then_some(m))?;
            }
            29 => self.reply(c, 0, |r| {
                let names = ["nearest", "bilinear", "fast", "good", "best", "convolution"];
                r.u32(names.len() as u32).u32(names.len() as u32).zero(16);
                for a in [0xffff, 0xffff, 0, 1, 1, 0xffff] {
                    r.u16(a);
                }
                for n in names {
                    r.u8(n.len() as u8).bytes(n.as_bytes());
                }
            }),
            30 => {
                let id = r.u32()?;
                let n = r.u16()? as usize;
                r.skip(2)?;
                let name = r.bytes(n)?;
                r.skip(pad(n).min(r.left()))?;
                let mut v = vec![];
                while r.left() >= 4 {
                    v.push(fixed(r)?);
                }
                let filter = match name {
                    b"nearest" | b"fast" => Filter::Nearest,
                    b"bilinear" | b"good" | b"best" => Filter::Bilinear,
                    b"convolution" if v.len() > 2 && v[0] >= 1.0 && v[1] >= 1.0 && v.len() - 2 >= v[0] as usize * v[1] as usize => Filter::Convolution(v[0] as i32, v[1] as i32, v[2..].into()),
                    _ => return Err(XErr(BAD_VALUE, 0)),
                };
                self.change_picture(id, |p| p.filter = filter)?;
            }
            31 => {
                // Moving cursors show their first picture.
                let id = r.u32()?;
                self.fresh(c, id)?;
                let first = r.u32()?;
                let cursor = self.cursors.get(&first).cloned().ok_or(XErr(BAD_CURSOR, first))?;
                self.cursors.insert(id, cursor);
            }
            32 => {
                let dst = self.picture(r.u32()?)?;
                let (dx, dy) = (r.i16()? as f64, r.i16()? as f64);
                let mut shapes = vec![];
                while r.left() >= 24 {
                    let mut v = [0f64; 6];
                    for n in &mut v {
                        *n = fixed(r)?;
                    }
                    let (l0, r0, t, l1, r1, b) = (v[0] + dx, v[1] + dx, v[2] + dy, v[3] + dx, v[4] + dx, v[5] + dy);
                    shapes.push(Shape::trapezoid(t, b, (l0, t), (l1, b), (r0, t), (r1, b)));
                }
                let white = Picture::new(Paint::Solid(u32::MAX), Kind::Argb);
                self.paint_shapes(12, &white, &dst, 0x37, (0, 0), (0.0, 0.0), &shapes)?;
            }
            33..=36 => {
                let id = r.u32()?;
                self.fresh(c, id)?;
                let paint = if minor == 33 {
                    Paint::Solid(color(r)?)
                } else {
                    let n = [4, 6, 3][minor as usize - 34];
                    let mut v = vec![];
                    for _ in 0..n {
                        v.push(fixed(r)?);
                    }
                    let n = r.u32()? as usize;
                    if n == 0 || r.left() / 12 < n {
                        return Err(XErr(BAD_VALUE, n as u32));
                    }
                    let mut stops = vec![];
                    for _ in 0..n {
                        stops.push((fixed(r)?, [0f64; 4]));
                    }
                    for s in &mut stops {
                        for v in &mut s.1 {
                            *v = r.u16()? as f64 / 65535.0;
                        }
                    }
                    Paint::Gradient(Rc::new(Gradient::new(&v, stops)))
                };
                self.ext.pictures.insert(id, Rc::new(Picture::new(paint, Kind::Argb)));
            }
            _ => return Err(XErr(BAD_REQUEST, 0)),
        }
        Ok(())
    }
}
