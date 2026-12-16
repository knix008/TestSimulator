//! Drawing requests: graphics contexts, shapes, copies, images and text.
use crate::event::Ev;
use crate::font::Font;
use crate::raster::{self, Arc as Bow, Mask, Pt, Stroke};
use crate::region::{Rect, Region};
use crate::server::*;
use crate::surface::{self, depth_mask, Op, Src, SurfRef, Surface};
use crate::wire::*;
use std::rc::Rc;
use std::sync::Arc;

/// Depth and bits per pixel of images. Every row is padded to 32 bits.
pub const FORMATS: [(u8, u8); 7] = [(1, 1), (4, 8), (8, 8), (15, 16), (16, 16), (24, 32), (32, 32)];

pub fn bpp(depth: u8) -> usize {
    FORMATS.iter().find(|f| f.0 == depth).map_or(32, |f| f.1 as usize)
}
fn stride(bits: usize) -> usize {
    bits.div_ceil(32) * 4
}

/// Where a drawable's pixels are, and the part of it that can be drawn on.
pub struct Target {
    pub s: SurfRef,
    pub x: i32,
    pub y: i32,
    pub size: Rect,
    pub clip: Rc<Region>,
    pub top: u32,
}

impl Gc {
    fn new(depth: u8) -> Self {
        Gc {
            depth,
            func: 3,
            planes: u32::MAX,
            fg: 0,
            bg: 1,
            width: 0,
            line: 0,
            cap: 1,
            join: 0,
            fill: 0,
            winding: false,
            tile: None,
            stipple: None,
            tx: 0,
            ty: 0,
            font: None,
            inferiors: false,
            exposures: true,
            cx: 0,
            cy: 0,
            clip: None,
            dash_at: 0,
            dashes: vec![4, 4],
            pie: true,
        }
    }
    fn op(&self) -> Op {
        Op { alu: self.func, planes: self.planes }
    }
    fn stroke(&self) -> Stroke {
        let mut dashes = self.dashes.clone();
        if dashes.len() == 1 {
            dashes.push(dashes[0]);
        }
        Stroke { width: self.width, cap: self.cap, join: self.join, dash: (self.line != 0).then_some((dashes, self.dash_at)) }
    }
}

impl Server {
    pub fn target(&self, id: u32, inferiors: bool) -> XResult<Option<Target>> {
        if let Some(p) = self.pixmaps.get(&id) {
            let s = p.s.lock().unwrap();
            let size = s.bounds();
            return Ok(Some(Target { s: p.s.clone(), x: 0, y: 0, size, clip: Rc::new(Region::rect(size)), top: 0 }));
        }
        let w = self.wins.get(&id).ok_or(XErr(BAD_DRAWABLE, id))?;
        if w.input_only {
            return Err(XErr(BAD_MATCH, id));
        }
        let Some(top) = self.top_of(id) else { return Ok(None) };
        let Some(s) = self.wins[&top].surface.clone() else { return Ok(None) };
        let clip = if inferiors { w.full.clone() } else { w.clip.clone() };
        Ok(Some(Target { s, x: w.ax, y: w.ay, size: Rect::new(0, 0, w.w, w.h), clip, top }))
    }
    pub fn drawable_depth(&self, id: u32) -> XResult<u8> {
        if let Some(p) = self.pixmaps.get(&id) {
            return Ok(p.s.lock().unwrap().depth);
        }
        self.wins.get(&id).map(|w| w.depth).ok_or(XErr(BAD_DRAWABLE, id))
    }
    fn gc(&self, id: u32) -> XResult<Rc<Gc>> {
        self.gcs.get(&id).cloned().ok_or(XErr(BAD_GC, id))
    }
    /// The drawable and the graphics context at the start of most drawing requests.
    fn pen(&self, r: &mut Rd) -> XResult<(u32, Option<Target>, Rc<Gc>)> {
        let d = r.u32()?;
        let depth = self.drawable_depth(d)?;
        let gc = self.gc(r.u32()?)?;
        let t = self.target(d, gc.inferiors)?;
        if depth != gc.depth {
            return Err(XErr(BAD_MATCH, d));
        }
        Ok((d, t, gc))
    }

    /// Paints with the context's clip, fill and function. `f` gets everything in surface coordinates.
    fn paint(&mut self, t: &Target, gc: &Gc, area: Rect, f: impl FnOnce(&mut Surface, &Region, &Src, Op)) {
        let clip = match &gc.clip {
            Some(c) => Rc::new(t.clip.and(&c.at(t.x + gc.cx, t.y + gc.cy))),
            None => t.clip.clone(),
        };
        let area = area.and(&clip.bounds());
        if area.empty() {
            return;
        }
        let pattern = match gc.fill {
            1 => gc.tile.as_ref(),
            2 | 3 => gc.stipple.as_ref(),
            _ => None,
        };
        let (ox, oy) = (t.x + gc.tx, t.y + gc.ty);
        let copy;
        let held;
        let pattern: Option<&Surface> = match pattern {
            // Painting a pixmap with itself: from a copy.
            Some(p) if Arc::ptr_eq(p, &t.s) => {
                let g = p.lock().unwrap();
                copy = Surface { px: g.px.clone(), ..*g };
                Some(&copy)
            }
            Some(p) => {
                held = p.lock().unwrap();
                Some(&held)
            }
            None => None,
        };
        let src = match (pattern, gc.fill) {
            (Some(s), 1) => Src::Tile { s, ox, oy },
            (Some(s), k) => Src::Stipple { s, ox, oy, fg: gc.fg, bg: (k == 3).then_some(gc.bg) },
            _ => Src::Solid(gc.fg),
        };
        f(&mut t.s.lock().unwrap(), &clip, &src, gc.op());
        self.painted(t, area);
    }

    /// The part of a shape's surroundings worth rasterising.
    fn mask(t: &Target, gc: &Gc, around: Rect) -> Mask {
        let mut r = around.and(&t.clip.bounds());
        if let Some(c) = &gc.clip {
            r = r.and(&c.bounds().at(t.x + gc.cx, t.y + gc.cy));
        }
        Mask::new(r)
    }
    fn paint_mask(&mut self, t: &Target, gc: &Gc, m: &Mask) {
        self.paint(t, gc, m.r, |s, clip, src, op| surface::fill_mask(s, clip, m, src, op));
    }
    fn paint_rect(&mut self, t: &Target, gc: &Gc, r: Rect) {
        self.paint(t, gc, r, |s, clip, src, op| surface::fill_rect(s, clip, &r, src, op));
    }

    fn strokes(&mut self, t: &Target, gc: &Gc, paths: &[Vec<Pt>]) {
        // Pixels of one path are painted once; separate paths may be joined when that looks the same.
        let simple = gc.line == 0 && gc.func == 3;
        let pen = gc.stroke();
        let reach = gc.width * 6 + 2;
        let boxed = |p: &[Vec<Pt>]| {
            let mut b = (f64::MAX, f64::MAX, f64::MIN, f64::MIN);
            for q in p.iter().flatten() {
                b = (b.0.min(q.0), b.1.min(q.1), b.2.max(q.0), b.3.max(q.1));
            }
            let (x, y) = (b.0.floor() as i32 - reach, b.1.floor() as i32 - reach);
            Rect::new(x, y, b.2.ceil() as i32 + reach + 1 - x, b.3.ceil() as i32 + reach + 1 - y)
        };
        for group in paths.chunks(if simple { paths.len().max(1) } else { 1 }) {
            if let ([p], true) = (group, simple && gc.width <= 1) {
                // One straight line along an axis: a rectangle.
                if let [a, b] = p[..] {
                    if (a.0 == b.0 || a.1 == b.1) && a != b && gc.cap != 0 {
                        let r = Rect::new(a.0.min(b.0) as i32, a.1.min(b.1) as i32, (a.0 - b.0).abs() as i32 + 1, (a.1 - b.1).abs() as i32 + 1);
                        self.paint_rect(t, gc, r);
                        continue;
                    }
                }
            }
            let around = boxed(group);
            let mut on = Self::mask(t, gc, around);
            let mut off = (gc.line == 2).then(|| Self::mask(t, gc, around));
            for p in group {
                raster::stroke(&mut on, off.as_mut(), p, &pen);
            }
            if let Some(off) = off {
                let back = Gc { fg: gc.bg, ..gc.clone() };
                self.paint_mask(t, &back, &off);
            }
            self.paint_mask(t, gc, &on);
        }
    }

    // ------------------------------------------------------------ graphics contexts

    fn set_gc(&mut self, gc: &mut Gc, mask: u32, r: &mut Rd) -> XResult {
        if mask >> 23 != 0 {
            return Err(XErr(BAD_VALUE, mask));
        }
        for bit in (0..23).filter(|b| mask >> b & 1 == 1) {
            let v = r.u32()?;
            let small = |max: u32| if v > max { Err(XErr(BAD_VALUE, v)) } else { Ok(v as u8) };
            let pix = |s: &Self, depth: u8| -> XResult<SurfRef> {
                let p = s.pixmaps.get(&v).ok_or(XErr(BAD_PIXMAP, v))?;
                let d = p.s.lock().unwrap().depth;
                if d == depth { Ok(p.s.clone()) } else { Err(XErr(BAD_MATCH, v)) }
            };
            let short = v as i16 as i32;
            match bit {
                0 => gc.func = small(15)?,
                1 => gc.planes = v,
                2 => gc.fg = v,
                3 => gc.bg = v,
                4 => gc.width = (v & 0xffff) as i32,
                5 => gc.line = small(2)?,
                6 => gc.cap = small(3)?,
                7 => gc.join = small(2)?,
                8 => gc.fill = small(3)?,
                9 => gc.winding = small(1)? == 1,
                10 => gc.tile = Some(pix(self, gc.depth)?),
                11 => gc.stipple = Some(pix(self, 1)?),
                12 => gc.tx = short,
                13 => gc.ty = short,
                14 => gc.font = Some((v, self.open_fonts.get(&v).ok_or(XErr(BAD_FONT, v))?.clone())),
                15 => gc.inferiors = small(1)? == 1,
                16 => gc.exposures = small(1)? == 1,
                17 => gc.cx = short,
                18 => gc.cy = short,
                19 if v == 0 => gc.clip = None,
                19 => {
                    let p = pix(self, 1)?;
                    let p = p.lock().unwrap();
                    gc.clip = Some(Rc::new(Region::of_bitmap(p.w, p.h, |x, y| p.get(x, y) != 0)));
                }
                20 => gc.dash_at = v & 0xffff,
                21 => {
                    if v as u8 == 0 {
                        return Err(XErr(BAD_VALUE, v));
                    }
                    gc.dashes = vec![v as u8, v as u8];
                }
                _ => gc.pie = small(1)? == 1,
            }
        }
        Ok(())
    }

    pub fn gc_request(&mut self, c: u32, op: u8, arg: u8, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        match op {
            55 => {
                self.fresh(c, id)?;
                let mut gc = Gc::new(self.drawable_depth(r.u32()?)?);
                let mask = r.u32()?;
                self.set_gc(&mut gc, mask, r)?;
                self.gcs.insert(id, Rc::new(gc));
            }
            56 => {
                let mut gc = (*self.gc(id)?).clone();
                let mask = r.u32()?;
                self.set_gc(&mut gc, mask, r)?;
                self.gcs.insert(id, Rc::new(gc));
            }
            57 => {
                let src = self.gc(id)?;
                let to = r.u32()?;
                let mut d = (*self.gc(to)?).clone();
                let mask = r.u32()?;
                if src.depth != d.depth {
                    return Err(XErr(BAD_MATCH, 0));
                }
                for bit in (0..23).filter(|b| mask >> b & 1 == 1) {
                    match bit {
                        0 => d.func = src.func,
                        1 => d.planes = src.planes,
                        2 => d.fg = src.fg,
                        3 => d.bg = src.bg,
                        4 => d.width = src.width,
                        5 => d.line = src.line,
                        6 => d.cap = src.cap,
                        7 => d.join = src.join,
                        8 => d.fill = src.fill,
                        9 => d.winding = src.winding,
                        10 => d.tile = src.tile.clone(),
                        11 => d.stipple = src.stipple.clone(),
                        12 => d.tx = src.tx,
                        13 => d.ty = src.ty,
                        14 => d.font = src.font.clone(),
                        15 => d.inferiors = src.inferiors,
                        16 => d.exposures = src.exposures,
                        17 => d.cx = src.cx,
                        18 => d.cy = src.cy,
                        19 => d.clip = src.clip.clone(),
                        20 => d.dash_at = src.dash_at,
                        21 => d.dashes = src.dashes.clone(),
                        _ => d.pie = src.pie,
                    }
                }
                self.gcs.insert(to, Rc::new(d));
            }
            58 => {
                let mut gc = (*self.gc(id)?).clone();
                let (at, n) = (r.u16()?, r.u16()? as usize);
                let list = r.bytes(n)?.to_vec();
                if list.is_empty() || list.contains(&0) {
                    return Err(XErr(BAD_VALUE, 0));
                }
                (gc.dash_at, gc.dashes) = (at as u32, list);
                self.gcs.insert(id, Rc::new(gc));
            }
            59 => {
                let mut gc = (*self.gc(id)?).clone();
                if arg > 3 {
                    return Err(XErr(BAD_VALUE, arg as u32));
                }
                (gc.cx, gc.cy) = (r.i16()?, r.i16()?);
                let mut rects = vec![];
                while r.left() >= 8 {
                    rects.push(Rect::new(r.i16()?, r.i16()?, r.d16()?, r.d16()?));
                }
                gc.clip = Some(Rc::new(Region::of(rects)));
                self.gcs.insert(id, Rc::new(gc));
            }
            _ => {
                self.gcs.remove(&id).ok_or(XErr(BAD_GC, id))?;
            }
        }
        Ok(())
    }

    pub fn create_pixmap(&mut self, c: u32, depth: u8, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        self.fresh(c, id)?;
        self.drawable_depth(r.u32()?)?;
        let (w, h) = (r.d16()?, r.d16()?);
        if w == 0 || h == 0 || !FORMATS.iter().any(|f| f.0 == depth) {
            return Err(XErr(BAD_VALUE, depth as u32));
        }
        if w as i64 * h as i64 > 1 << 28 {
            return Err(XErr(BAD_ALLOC, id));
        }
        self.pixmaps.insert(id, Pixmap { s: Surface::shared(w, h, depth) });
        Ok(())
    }

    // ------------------------------------------------------------ shapes

    pub fn draw_request(&mut self, op: u8, arg: u8, r: &mut Rd) -> XResult {
        let (_, t, gc) = self.pen(r)?;
        let shape = if op == 69 { (r.u8()?, r.u8()?, r.u16()?) } else { (0, arg, 0) };
        // Nothing to see: the data is not looked at.
        let Some(t) = t.filter(|t| !t.clip.empty()) else { return Ok(()) };
        let mut points = |relative: bool| -> XResult<Vec<(i32, i32)>> {
            let mut v: Vec<(i32, i32)> = Vec::with_capacity(r.left() / 4);
            while r.left() >= 4 {
                let (x, y) = (r.i16()?, r.i16()?);
                v.push(match v.last() {
                    Some(l) if relative => (l.0 + x, l.1 + y),
                    _ => (x + t.x, y + t.y),
                });
            }
            Ok(v)
        };
        let real = |v: &[(i32, i32)]| v.iter().map(|p| (p.0 as f64, p.1 as f64)).collect::<Vec<Pt>>();
        match op {
            64 => {
                let pts = points(arg == 1)?;
                let b = pts.iter().fold(Rect::default(), |b, p| b.join(&Rect::new(p.0, p.1, 1, 1)));
                let mut m = Self::mask(&t, &gc, b);
                pts.iter().for_each(|p| m.set(p.0, p.1));
                self.paint_mask(&t, &gc, &m);
            }
            65 => {
                let pts = points(arg == 1)?;
                if !pts.is_empty() {
                    self.strokes(&t, &gc, &[real(&pts)]);
                }
            }
            66 => {
                let pts = points(false)?;
                let lines: Vec<Vec<Pt>> = pts.chunks_exact(2).map(real).collect();
                // A large area per group keeps the mask useful: far-apart lines go one by one.
                self.strokes(&t, &gc, &lines);
            }
            67 => {
                let v = points(false)?;
                let paths: Vec<Vec<Pt>> = v
                    .chunks_exact(2)
                    .map(|c| {
                        let (x, y, w, h) = (c[0].0, c[0].1, (c[1].0 - t.x) & 0xffff, (c[1].1 - t.y) & 0xffff);
                        real(&[(x, y), (x + w, y), (x + w, y + h), (x, y + h), (x, y)])
                    })
                    .collect();
                for p in paths {
                    self.strokes(&t, &gc, &[p]);
                }
            }
            69 => {
                let pts = real(&points(shape.1 == 1)?);
                if pts.len() >= 3 {
                    let b = pts.iter().fold(Rect::default(), |b, p| b.join(&Rect::new(p.0 as i32, p.1 as i32, 1, 1)));
                    let mut m = Self::mask(&t, &gc, b);
                    raster::polygon(&mut m, &pts, gc.winding);
                    self.paint_mask(&t, &gc, &m);
                }
            }
            70 => {
                while r.left() >= 8 {
                    let q = Rect::new(r.i16()? + t.x, r.i16()? + t.y, r.d16()?, r.d16()?);
                    self.paint_rect(&t, &gc, q);
                }
            }
            _ => {
                while r.left() >= 12 {
                    let a = Bow { x: r.i16()? + t.x, y: r.i16()? + t.y, w: r.d16()?, h: r.d16()?, a1: r.i16()?, a2: r.i16()? };
                    if op == 68 {
                        self.strokes(&t, &gc, &[a.points()]);
                    } else {
                        let mut m = Self::mask(&t, &gc, Rect::new(a.x, a.y, a.w + 1, a.h + 1));
                        a.fill(&mut m, gc.pie);
                        self.paint_mask(&t, &gc, &m);
                    }
                }
            }
        }
        Ok(())
    }

    // ------------------------------------------------------------ copies

    pub fn clear_area(&mut self, exposures: u8, r: &mut Rd) -> XResult {
        let id = self.win_arg(r)?;
        let (x, y, w, h) = (r.i16()?, r.i16()?, r.d16()?, r.d16()?);
        let win = &self.wins[&id];
        if win.input_only {
            return Err(XErr(BAD_MATCH, id));
        }
        let area = Rect::new(x, y, if w == 0 { win.w - x } else { w }, if h == 0 { win.h - y } else { h });
        let part = win.clip.and_rect(&area.at(win.ax, win.ay));
        self.paint_back(id, &part, false);
        if exposures != 0 {
            self.expose(id, &part);
        }
        Ok(())
    }

    /// Copies between drawables; `map` turns the source's pixels into those of the destination.
    fn copy(&mut self, c: u32, ids: (u32, u32), gc: &Gc, from: Rect, to: (i32, i32), major: u8, map: impl Fn(&mut [u32])) -> XResult {
        let src = self.target(ids.0, gc.inferiors)?;
        let dst = self.target(ids.1, gc.inferiors)?;
        let mut missing = Region::default();
        if let Some(d) = &dst {
            let at = Rect::new(to.0 + d.x, to.1 + d.y, from.w, from.h);
            let (dx, dy) = src.as_ref().map_or((0, 0), |s| (at.x - from.x - s.x, at.y - from.y - s.y));
            let have = src.as_ref().map_or(Region::default(), |s| s.clip.at(dx, dy).and_rect(&at));
            missing = Region::rect(at).minus(&have);
            let mut clip = d.clip.and(&have);
            if let Some(g) = &gc.clip {
                let g = g.at(d.x + gc.cx, d.y + gc.cy);
                clip = clip.and(&g);
                missing = missing.and(&g);
            }
            missing = missing.and(&d.clip);
            if let (Some(s), false) = (&src, clip.empty()) {
                let b = clip.bounds();
                let mut px = s.s.lock().unwrap().read(&b.at(-dx, -dy));
                map(&mut px);
                surface::put(&mut d.s.lock().unwrap(), &clip, &b, &px, gc.op());
                self.painted(d, b);
            }
            if d.top != 0 {
                self.paint_back(ids.1, &missing, false);
            }
            missing = missing.at(-d.x, -d.y);
        }
        if gc.exposures {
            let n = missing.rects.len();
            for (i, m) in missing.rects.iter().enumerate() {
                self.send(c, &Ev::new(13, 0).u32(ids.1).d16(m.x).d16(m.y).d16(m.w).d16(m.h).d16(0).d16((n - 1 - i) as i32).u8(major));
            }
            if n == 0 {
                self.send(c, &Ev::new(14, 0).u32(ids.1).d16(0).u8(major));
            }
        }
        Ok(())
    }

    fn copy_args(&self, r: &mut Rd) -> XResult<((u32, u32), Rc<Gc>, Rect, (i32, i32))> {
        let (s, d) = (r.u32()?, r.u32()?);
        let gc = self.gc(r.u32()?)?;
        let (sx, sy, dx, dy, w, h) = (r.i16()?, r.i16()?, r.i16()?, r.i16()?, r.d16()?, r.d16()?);
        if self.drawable_depth(d)? != gc.depth {
            return Err(XErr(BAD_MATCH, d));
        }
        Ok(((s, d), gc, Rect::new(sx, sy, w, h), (dx, dy)))
    }

    pub fn copy_area(&mut self, c: u32, r: &mut Rd) -> XResult {
        let (ids, gc, from, to) = self.copy_args(r)?;
        if self.drawable_depth(ids.0)? != gc.depth {
            return Err(XErr(BAD_MATCH, ids.0));
        }
        self.copy(c, ids, &gc, from, to, 62, |_| {})
    }

    pub fn copy_plane(&mut self, c: u32, r: &mut Rd) -> XResult {
        let (ids, gc, from, to) = self.copy_args(r)?;
        let plane = r.u32()?;
        if plane.count_ones() != 1 || plane & !depth_mask(self.drawable_depth(ids.0)?) != 0 {
            return Err(XErr(BAD_VALUE, plane));
        }
        let (fg, bg) = (gc.fg, gc.bg);
        self.copy(c, ids, &gc, from, to, 63, |px| px.iter_mut().for_each(|p| *p = if *p & plane != 0 { fg } else { bg }))
    }

    // ------------------------------------------------------------ images

    pub fn put_image(&mut self, format: u8, r: &mut Rd) -> XResult {
        let (_, t, gc) = self.pen(r)?;
        let (w, h, x, y) = (r.d16()?, r.d16()?, r.i16()?, r.i16()?);
        let (left, depth) = (r.u8()? as usize, r.u8()?);
        r.skip(2)?;
        let fits = match format {
            0 => depth == 1 && left < 32,
            1 => depth == gc.depth && left < 32,
            2 => depth == gc.depth && left == 0,
            v => return Err(XErr(BAD_VALUE, v as u32)),
        };
        if !fits {
            return Err(XErr(BAD_MATCH, 0));
        }
        let (wu, hu) = (w as usize, h as usize);
        let row = if format == 2 { stride(wu * bpp(depth)) } else { stride(wu + left) };
        let planes = if format == 1 { depth as usize } else { 1 };
        let data = r.bytes(row * hu * planes)?;
        let Some(t) = t else { return Ok(()) };
        let at = Rect::new(x + t.x, y + t.y, w, h);
        let mut px = vec![0u32; wu * hu];
        for (yy, out) in px.chunks_exact_mut(wu.max(1)).enumerate() {
            if format == 2 {
                let line = &data[yy * row..][..row];
                match bpp(depth) {
                    32 => out.iter_mut().zip(line.chunks_exact(4)).for_each(|(o, b)| *o = u32::from_le_bytes([b[0], b[1], b[2], b[3]])),
                    16 => out.iter_mut().zip(line.chunks_exact(2)).for_each(|(o, b)| *o = u16::from_le_bytes([b[0], b[1]]) as u32),
                    8 => out.iter_mut().zip(line).for_each(|(o, b)| *o = *b as u32),
                    _ => out.iter_mut().enumerate().for_each(|(i, o)| *o = (line[i / 8] >> (i % 8) & 1) as u32),
                }
                continue;
            }
            for p in 0..planes {
                let line = &data[(p * hu + yy) * row..][..row];
                for (i, o) in out.iter_mut().enumerate() {
                    let bit = (line[(i + left) / 8] >> ((i + left) % 8) & 1) as u32;
                    *o = if format == 0 { if bit != 0 { gc.fg } else { gc.bg } } else { *o << 1 | bit };
                }
            }
        }
        let plain = Gc { fill: 0, ..(*gc).clone() };
        self.paint(&t, &plain, at, |s, clip, _, op| surface::put(s, clip, &at, &px, op));
        Ok(())
    }

    pub fn get_image(&mut self, c: u32, format: u8, r: &mut Rd) -> XResult {
        let id = r.u32()?;
        let depth = self.drawable_depth(id)?;
        let (x, y, w, h) = (r.i16()?, r.i16()?, r.d16()?, r.d16()?);
        let planes = r.u32()?;
        let area = Rect::new(x, y, w, h);
        let visual = self.wins.get(&id).map_or(0, |w| w.visual);
        let px = if id == ROOT {
            if area.and(&Rect::new(0, 0, self.screen.w, self.screen.h)) != area {
                return Err(XErr(BAD_MATCH, id));
            }
            self.read_screen(&area)
        } else {
            let t = self.target(id, true)?.ok_or(XErr(BAD_MATCH, id))?;
            let bw = self.wins.get(&id).map_or(0, |w| w.bw);
            let all = Rect::new(-bw, -bw, t.size.w + 2 * bw, t.size.h + 2 * bw);
            if area.and(&all) != area {
                return Err(XErr(BAD_MATCH, id));
            }
            let px = t.s.lock().unwrap().read(&area.at(t.x, t.y));
            px
        };
        let (wu, hu) = (w as usize, h as usize);
        let mut out;
        match format {
            2 => {
                let row = stride(wu * bpp(depth));
                out = vec![0u8; row * hu];
                for (y, line) in px.chunks_exact(wu.max(1)).enumerate() {
                    let o = &mut out[y * row..][..row];
                    for (i, p) in line.iter().map(|p| p & planes).enumerate() {
                        match bpp(depth) {
                            32 => o[i * 4..][..4].copy_from_slice(&p.to_le_bytes()),
                            16 => o[i * 2..][..2].copy_from_slice(&(p as u16).to_le_bytes()),
                            8 => o[i] = p as u8,
                            _ => o[i / 8] |= ((p & 1) as u8) << (i % 8),
                        }
                    }
                }
            }
            1 => {
                let row = stride(wu);
                out = vec![];
                for plane in (0..depth).rev().filter(|p| planes >> p & 1 == 1) {
                    for line in px.chunks_exact(wu.max(1)) {
                        let mut o = vec![0u8; row];
                        line.iter().enumerate().for_each(|(i, p)| o[i / 8] |= ((p >> plane & 1) as u8) << (i % 8));
                        out.extend(o);
                    }
                }
            }
            v => return Err(XErr(BAD_VALUE, v as u32)),
        }
        self.reply(c, depth, |r| {
            r.u32(visual).zero(20).bytes(&out);
        });
        Ok(())
    }

    /// Shows ready pixels on a window, or puts them into a pixmap.
    pub fn show_pixels(&mut self, id: u32, at: Rect, px: &[u32]) {
        let Ok(Some(t)) = self.target(id, false) else { return };
        let at = at.at(t.x, t.y);
        surface::put(&mut t.s.lock().unwrap(), &t.clip, &at, px, Op::COPY);
        self.painted(&t, at.and(&t.clip.bounds()));
    }
    /// All pixels of a window, with those of the windows inside.
    pub fn read_window(&self, id: u32) -> Option<Vec<u32>> {
        let t = self.target(id, true).ok()??;
        let px = t.s.lock().unwrap().read(&t.size.at(t.x, t.y));
        Some(px)
    }

    /// What our windows show on a part of the screen.
    fn read_screen(&self, area: &Rect) -> Vec<u32> {
        if let Some(s) = &self.wins[&ROOT].surface {
            return s.lock().unwrap().read(area);
        }
        let mut all = Surface::new(area.w, area.h, 24);
        let room = Region::rect(all.bounds());
        for k in &self.wins[&ROOT].children {
            let w = &self.wins[k];
            let Some(s) = &w.surface else { continue };
            let s = s.lock().unwrap();
            let at = s.bounds().at(w.x - area.x, w.y - area.y);
            let clip = match &w.bounding {
                Some(b) => room.and(&b.at(at.x + w.bw, at.y + w.bw)),
                None => room.clone(),
            };
            surface::put(&mut all, &clip, &at, &s.px, Op::COPY);
        }
        all.px
    }

    // ------------------------------------------------------------ text

    fn draw_text(&mut self, t: &Target, gc: &Gc, font: &Font, x: i32, y: i32, text: &[u16]) -> i32 {
        let (a, d, w, l, r) = font.extents(text);
        let mut m = Self::mask(t, gc, Rect::new(x + l, y - a, r - l, a + d));
        let mut at = x;
        for ch in text {
            let Some(g) = font.glyph(*ch) else { continue };
            let gw = (g.m.rsb - g.m.lsb) as usize;
            for (i, _) in g.bits.iter().enumerate().filter(|b| *b.1 != 0) {
                m.set(at + g.m.lsb + (i % gw) as i32, y - g.m.ascent + (i / gw) as i32);
            }
            at += g.m.width;
        }
        self.paint_mask(t, gc, &m);
        w
    }

    pub fn text_request(&mut self, op: u8, arg: u8, r: &mut Rd) -> XResult {
        let (_, t, gc) = self.pen(r)?;
        let gc_id = Rd::new(&r.b[4..8], r.msb).u32()?;
        let (mut x, y) = (r.i16()?, r.i16()?);
        let wide = op % 2 == 1;
        let chars = |b: &[u8]| -> Vec<u16> {
            if wide { b.chunks_exact(2).map(|c| u16::from_be_bytes([c[0], c[1]])).collect() } else { b.iter().map(|c| *c as u16).collect() }
        };
        let unit = if wide { 2 } else { 1 };
        let mut font = match &gc.font {
            Some(f) => f.1.clone(),
            None => self.fonts.open("fixed").ok_or(XErr(BAD_FONT, 0))?,
        };
        if op >= 76 {
            let text = chars(r.bytes(arg as usize * unit)?);
            let Some(t) = t else { return Ok(()) };
            let w = font.extents(&text).2;
            let plain = Gc { fill: 0, func: 3, ..(*gc).clone() };
            let back = Gc { fg: gc.bg, ..plain.clone() };
            self.paint_rect(&t, &back, Rect::new(x + t.x, y + t.y - font.ascent, w, font.ascent + font.descent));
            self.draw_text(&t, &plain, &font, x + t.x, y + t.y, &text);
            return Ok(());
        }
        while r.left() >= 2 {
            let n = r.u8()?;
            if n == 255 {
                // A change of the font, its number with the high byte first.
                let id = u32::from_be_bytes(r.bytes(4)?.try_into().unwrap());
                font = self.open_fonts.get(&id).ok_or(XErr(BAD_FONT, id))?.clone();
                let mut new = (*gc).clone();
                new.font = Some((id, font.clone()));
                self.gcs.insert(gc_id, Rc::new(new));
                continue;
            }
            x += r.u8()? as i8 as i32;
            if r.left() < n as usize * unit {
                break;
            }
            let text = chars(r.bytes(n as usize * unit)?);
            x += match &t {
                Some(t) => self.draw_text(t, &gc, &font, x + t.x, y + t.y, &text),
                None => font.extents(&text).2,
            };
        }
        Ok(())
    }
}
