//! A page as a list of simple drawing operations. The window, the PDF writer and the picture export all draw it.
use crate::eqn;
use crate::font::{self, Seg};
use crate::layout::*;
use crate::model::*;
use crate::text::*;
use std::rc::Rc;

pub type M = [f64; 6];

#[derive(Clone, Debug)]
pub enum Paint {
    Solid(u32),
    /// From, to, stops (place, colour).
    Linear([f32; 4], Vec<(f32, u32)>),
    /// Centre, radius.
    Radial([f32; 3], Vec<(f32, u32)>),
}
#[derive(Clone, Debug)]
pub enum Op {
    /// Letters of one font: the linear part of the matrix (size and stretch included), then each letter's place.
    Glyphs { font: u16, m: [f32; 4], color: u32, alpha: u8, bold: f32, list: Vec<(char, f32, f32)> },
    Fill { path: Vec<Seg>, paint: Paint, alpha: u8 },
    Stroke { path: Vec<Seg>, color: u32, width: f32, dash: Vec<f32>, alpha: u8 },
    /// The matrix takes the unit square to the page; `crop` is a part of the picture in fractions.
    Image { bin: u16, m: [f32; 6], crop: [f32; 4], alpha: u8, bright: i8, contrast: i8, effect: u8 },
    Clip(Vec<Seg>),
    Restore,
}

pub fn at(m: &M, x: f64, y: f64) -> (f32, f32) {
    ((m[0] * x + m[1] * y + m[2]) as f32, (m[3] * x + m[4] * y + m[5]) as f32)
}
fn turn(m: &M, v: &[Seg]) -> Vec<Seg> {
    let f = |x: f32, y: f32| at(m, x as f64, y as f64);
    v.iter().map(|s| match *s {
        Seg::M(x, y) => { let p = f(x, y); Seg::M(p.0, p.1) }
        Seg::L(x, y) => { let p = f(x, y); Seg::L(p.0, p.1) }
        Seg::C(a, b, c, d, x, y) => { let (p, q, r) = (f(a, b), f(c, d), f(x, y)); Seg::C(p.0, p.1, q.0, q.1, r.0, r.1) }
        Seg::Z => Seg::Z,
    }).collect()
}
fn rect(x: f64, y: f64, w: f64, h: f64) -> Vec<Seg> {
    let f = |a: f64| a as f32;
    vec![Seg::M(f(x), f(y)), Seg::L(f(x + w), f(y)), Seg::L(f(x + w), f(y + h)), Seg::L(f(x), f(y + h)), Seg::Z]
}
pub fn ellipse(cx: f64, cy: f64, rx: f64, ry: f64) -> Vec<Seg> {
    arc_path((cx, cy), (rx, 0.0), (0.0, ry), 0.0, std::f64::consts::TAU, true)
}
/// Part of an ellipse given by its centre and two half axes.
fn arc_path(c: (f64, f64), a: (f64, f64), b: (f64, f64), from: f64, to: f64, first: bool) -> Vec<Seg> {
    let n = ((to - from).abs() / std::f64::consts::FRAC_PI_2).ceil().max(1.0) as usize;
    let d = (to - from) / n as f64;
    let k = 4.0 / 3.0 * (d / 4.0).tan();
    let p = |t: f64, dt: f64| {
        let (s, o) = t.sin_cos();
        let (u, v) = (o - dt * s, s + dt * o);
        ((c.0 + a.0 * u + b.0 * v) as f32, (c.1 + a.1 * u + b.1 * v) as f32)
    };
    let mut v = vec![];
    let s = p(from, 0.0);
    v.push(if first { Seg::M(s.0, s.1) } else { Seg::L(s.0, s.1) });
    for i in 0..n {
        let (t0, t1) = (from + d * i as f64, from + d * (i + 1) as f64);
        let (q, r, e) = (p(t0, k), p(t1, -k), p(t1, 0.0));
        v.push(Seg::C(q.0, q.1, r.0, r.1, e.0, e.1));
    }
    if (to - from).abs() > 6.28 {
        v.push(Seg::Z);
    }
    v
}
fn scale_of(m: &M) -> f64 {
    (m[0] * m[4] - m[1] * m[3]).abs().sqrt()
}

/// Dashes of a line kind for a width.
fn dashes(kind: u8, w: f32) -> Vec<f32> {
    let w = w.max(28.0);
    match kind {
        2 => vec![w * 6.0, w * 4.0],
        3 => vec![w, w * 2.0],
        4 => vec![w * 8.0, w * 3.0, w, w * 3.0],
        5 => vec![w * 8.0, w * 3.0, w, w * 3.0, w, w * 3.0],
        6 => vec![w * 12.0, w * 5.0],
        7 => vec![1.0, w * 2.0],
        _ => vec![],
    }
}

pub struct Painter<'a> {
    pub doc: &'a Document,
    pub ops: Vec<Op>,
    pub alpha: u8,
}

impl Painter<'_> {
    pub fn page(&mut self, p: &Page) {
        self.items(&p.items, &IDENTITY, false);
    }
    pub fn items(&mut self, list: &[Item], m: &M, upright: bool) {
        for i in list {
            match i {
                Item::Group { items, x, y, .. } => self.items(items, &mul(m, &[1.0, 0.0, *x as f64, 0.0, 1.0, *y as f64]), upright),
                Item::Turn { items, m: t, upright: u, .. } => self.items(items, &mul(m, t), *u || upright),
                Item::Row { lay, row, x, y, .. } => self.row(lay, *row as usize, *x as f64, *y as f64, m, upright),
                Item::Frame { border, x, y, w, h, fill, lines } => self.frame(*border, *x as f64, *y as f64, *w as f64, *h as f64, *fill, *lines, m),
                Item::Rule { x0, y0, x1, y1, line } => self.line(m, (*x0 as f64, *y0 as f64), (*x1 as f64, *y1 as f64), line),
                Item::Text { s, cs, x, y, align } => self.text(s, *cs, *x as f64, *y as f64, *align, m),
                Item::Draw { para, ctrl, path, m: t } => {
                    if let Some(Ctrl::Shape(s)) = para.ctrls.get(*ctrl as usize) {
                        let mut c = &s.comp;
                        for i in path.iter() {
                            if let Geom::Group(g) = &c.geom {
                                c = &g[*i as usize];
                            }
                        }
                        self.comp(c, &mul(m, t));
                    }
                }
                Item::Equation { para, ctrl, x, y } => {
                    if let Some(Ctrl::Equation(e)) = para.ctrls.get(*ctrl as usize) {
                        let b = eqn::set(&e.script, e.size as f32);
                        // It fills the size it came with.
                        let (w, h) = ((b.w as f64).max(1.0), (b.up as f64 + b.down as f64).max(1.0));
                        let (kx, ky) = if e.common.w > 0 && e.common.h > 0 { (e.common.w as f64 / w, e.common.h as f64 / h) } else { (1.0, 1.0) };
                        let ky = ky.clamp(0.8, 1.25);
                        let base = if e.common.h > 0 && e.baseline > 0 { e.common.h as f64 * e.baseline as f64 / 100.0 } else { b.up as f64 };
                        self.equation(&b, e.color, &mul(m, &[kx.clamp(0.8, 1.25), 0.0, *x as f64, 0.0, ky, *y as f64 + base]));
                    }
                }
                Item::Form { para, ctrl, x, y } => {
                    if let Some(Ctrl::Form(f)) = para.ctrls.get(*ctrl as usize) {
                        self.form(f, &mul(m, &[1.0, 0.0, *x as f64, 0.0, 1.0, *y as f64]));
                    }
                }
                Item::Place { .. } => {}
            }
        }
    }

    // --- Lines and borders ------------------------------------------------------------------------------------------

    fn stroke(&mut self, path: Vec<Seg>, color: u32, width: f32, dash: Vec<f32>) {
        if path.len() > 1 {
            self.ops.push(Op::Stroke { path, color, width, dash, alpha: self.alpha });
        }
    }
    fn line(&mut self, m: &M, a: (f64, f64), b: (f64, f64), l: &Line) {
        if l.kind == 0 || a == b {
            return;
        }
        let w = l.units();
        let len = ((b.0 - a.0).powi(2) + (b.1 - a.1).powi(2)).sqrt();
        // One step across the line.
        let n = (-(b.1 - a.1) / len, (b.0 - a.0) / len);
        let one = |s: &mut Self, off: f64, w: f64| {
            let (p, q) = (at(m, a.0 + n.0 * off, a.1 + n.1 * off), at(m, b.0 + n.0 * off, b.1 + n.1 * off));
            s.stroke(vec![Seg::M(p.0, p.1), Seg::L(q.0, q.1)], l.color, (w * scale_of(m)) as f32, dashes(l.kind, w as f32));
        };
        match l.kind {
            8 => { one(self, -w / 3.0, w / 3.0); one(self, w / 3.0, w / 3.0) }
            9 => { one(self, -w * 0.35, w * 0.2); one(self, w * 0.2, w * 0.5) }
            10 => { one(self, -w * 0.2, w * 0.5); one(self, w * 0.35, w * 0.2) }
            11 => { one(self, -w * 0.42, w * 0.15); one(self, 0.0, w * 0.35); one(self, w * 0.42, w * 0.15) }
            12 | 13 => {
                let step = (w * 3.0).max(200.0);
                let count = (len / step).max(1.0) as usize;
                for off in if l.kind == 13 { vec![-w * 0.6, w * 0.6] } else { vec![0.0] } {
                    let p = |t: f64, d: f64| { let k = t * len / count as f64; at(m, a.0 + (b.0 - a.0) / len * k + n.0 * (d + off), a.1 + (b.1 - a.1) / len * k + n.1 * (d + off)) };
                    let s = p(0.0, 0.0);
                    let mut v = vec![Seg::M(s.0, s.1)];
                    for i in 0..count.min(4000) {
                        let up = if i % 2 == 0 { step * 0.35 } else { -step * 0.35 };
                        let (c, d, e) = (p(i as f64 + 0.35, up), p(i as f64 + 0.65, up), p(i as f64 + 1.0, 0.0));
                        v.push(Seg::C(c.0, c.1, d.0, d.1, e.0, e.1));
                    }
                    self.stroke(v, l.color, (w * 0.4).max(28.0) as f32, vec![]);
                }
            }
            _ => one(self, 0.0, w),
        }
    }
    fn frame(&mut self, id: u16, x: f64, y: f64, w: f64, h: f64, fill: bool, lines: bool, m: &M) {
        let doc = self.doc;
        let Some(b) = doc.info.border(id) else { return };
        if fill {
            self.fill(&b.fill, rect(x, y, w, h), (x, y, w, h), m);
        }
        if lines {
            let (x1, y1) = (x + w, y + h);
            // Horizontal lines cover the ends of the vertical ones.
            let half = |i: usize| if b.sides[i].kind > 0 { b.sides[i].units() / 2.0 } else { 0.0 };
            self.line(m, (x, y), (x, y1), &b.sides[0]);
            self.line(m, (x1, y), (x1, y1), &b.sides[1]);
            self.line(m, (x - half(0), y), (x1 + half(1), y), &b.sides[2]);
            self.line(m, (x - half(0), y1), (x1 + half(1), y1), &b.sides[3]);
        }
        if fill {
            let (x1, y1, cx, cy) = (x + w, y + h, x + w / 2.0, y + h / 2.0);
            let d = Line { kind: b.diag.kind.max(1), ..b.diag };
            let (slash, back) = (b.attr >> 2 & 7, b.attr >> 5 & 7);
            if back & 2 != 0 { self.line(m, (x, y), (x1, y1), &d) }
            if back & 1 != 0 { self.line(m, (x, y), (cx, y1), &d) }
            if back & 4 != 0 { self.line(m, (x, y), (x1, cy), &d) }
            if slash & 2 != 0 { self.line(m, (x, y1), (x1, y), &d) }
            if slash & 1 != 0 { self.line(m, (x, y1), (cx, y), &d) }
            if slash & 4 != 0 { self.line(m, (x, y1), (x1, cy), &d) }
            if b.attr >> 13 & 1 != 0 {
                self.line(m, (x, cy), (x1, cy), &d);
                self.line(m, (cx, y), (cx, y1), &d);
            }
        }
    }

    // --- Fills --------------------------------------------------------------------------------------------------------

    fn fill(&mut self, f: &Fill, path: Vec<Seg>, bx: (f64, f64, f64, f64), m: &M) {
        let (x, y, w, h) = bx;
        let alpha = self.alpha.max(f.alpha);
        let p = turn(m, &path);
        if let Some(s) = f.solid.as_ref() {
            if s.back != NO_COLOR {
                self.ops.push(Op::Fill { path: p.clone(), paint: Paint::Solid(s.back), alpha });
            }
            if (0..6).contains(&s.pattern) {
                self.ops.push(Op::Clip(p.clone()));
                let step = 600.0f64;
                let mut v = vec![];
                let mut l = |a: (f64, f64), b: (f64, f64)| { let (a, b) = (at(m, a.0, a.1), at(m, b.0, b.1)); v.push(Seg::M(a.0, a.1)); v.push(Seg::L(b.0, b.1)) };
                let n = |len: f64| (len / step).ceil().min(3000.0) as i32;
                if matches!(s.pattern, 0 | 4) { (0..=n(h)).for_each(|i| l((x, y + i as f64 * step), (x + w, y + i as f64 * step))) }
                if matches!(s.pattern, 1 | 4) { (0..=n(w)).for_each(|i| l((x + i as f64 * step, y), (x + i as f64 * step, y + h))) }
                if matches!(s.pattern, 2 | 5) { (-n(h)..=n(w)).for_each(|i| l((x + i as f64 * step, y), (x + i as f64 * step + h, y + h))) }
                if matches!(s.pattern, 3 | 5) { (0..=n(w + h)).for_each(|i| l((x + i as f64 * step, y), (x + i as f64 * step - h, y + h))) }
                self.stroke(v, s.pattern_color, 60.0, vec![]);
                self.ops.push(Op::Restore);
            }
        }
        if let Some(g) = &f.grad {
            self.gradient(g, p.clone(), bx, m, alpha);
        }
        if let Some(i) = &f.image {
            self.image_fill(i, p, bx, m, alpha);
        }
    }
    fn gradient(&mut self, g: &Grad, p: Vec<Seg>, (x, y, w, h): (f64, f64, f64, f64), m: &M, alpha: u8) {
        let n = g.colors.len();
        if n == 0 {
            return;
        }
        let mut stops: Vec<(f32, u32)> = if n > 2 && g.stops.len() == n { g.colors.iter().zip(&g.stops).map(|(c, s)| (*s as f32 / 255.0, *c)).collect() } else { g.colors.iter().enumerate().map(|(i, c)| (i as f32 / (n.max(2) - 1) as f32, *c)).collect() };
        stops.iter_mut().for_each(|s| s.0 = s.0.clamp(0.0, 1.0));
        // The middle of the two colours need not be the middle of the way.
        if n == 2 && g.center != 50 && g.center > 0 {
            let mix = |a: u32, b: u32| (0..3).fold(0, |v, i| v | ((a >> (i * 8) & 255) + (b >> (i * 8) & 255)) / 2 << (i * 8));
            stops.insert(1, (g.center as f32 / 100.0, mix(g.colors[0], g.colors[1])));
        }
        let (cx, cy) = (x + w * g.cx as f64 / 100.0, y + h * g.cy as f64 / 100.0);
        match g.kind {
            0 | 1 => {
                let a = (g.angle as f64).to_radians();
                let (s, c) = a.sin_cos();
                let half = (w * s.abs() + h * c.abs()) / 2.0;
                let (mx, my) = (x + w / 2.0, y + h / 2.0);
                let (p0, p1) = (at(m, mx - s * half, my - c * half), at(m, mx + s * half, my + c * half));
                self.ops.push(Op::Fill { path: p, paint: Paint::Linear([p0.0, p0.1, p1.0, p1.1], stops), alpha });
            }
            2 => {
                // The colours run from the edge to the middle.
                let r = [(x, y), (x + w, y), (x, y + h), (x + w, y + h)].iter().map(|q| ((q.0 - cx).powi(2) + (q.1 - cy).powi(2)).sqrt()).fold(0.0, f64::max);
                let c = at(m, cx, cy);
                let v = stops.iter().map(|s| (s.0, s.1)).collect();
                self.ops.push(Op::Fill { path: p, paint: Paint::Radial([c.0, c.1, (r * scale_of(m)) as f32], v), alpha });
            }
            k => {
                let pick = |t: f32| {
                    let i = stops.iter().rposition(|s| s.0 <= t).unwrap_or(0).min(stops.len() - 1);
                    let (a, b) = (stops[i], stops[(i + 1).min(stops.len() - 1)]);
                    let q = if b.0 > a.0 { ((t - a.0) / (b.0 - a.0)).clamp(0.0, 1.0) } else { 0.0 };
                    (0..3).fold(0, |v, i| v | (((a.1 >> (i * 8) & 255) as f32 * (1.0 - q) + (b.1 >> (i * 8) & 255) as f32 * q) as u32) << (i * 8))
                };
                self.ops.push(Op::Clip(p));
                let steps = 60;
                let far = w.max(h) * 1.6;
                for i in 0..steps {
                    let t = i as f64 / steps as f64;
                    let v = if k == 3 {
                        let a = |t: f64| (g.angle as f64).to_radians() + t * std::f64::consts::TAU;
                        let (a0, a1) = (a(t), a(t + 1.1 / steps as f64));
                        vec![(cx, cy), (cx + far * a0.cos(), cy + far * a0.sin()), (cx + far * a1.cos(), cy + far * a1.sin())]
                    } else {
                        let r = 1.0 - t;
                        let e = |a: f64, b: f64| b + (a - b) * r;
                        vec![(e(x, cx), e(y, cy)), (e(x + w, cx), e(y, cy)), (e(x + w, cx), e(y + h, cy)), (e(x, cx), e(y + h, cy))]
                    };
                    let v: Vec<Seg> = v.iter().enumerate().map(|(i, q)| { let q = at(m, q.0, q.1); if i == 0 { Seg::M(q.0, q.1) } else { Seg::L(q.0, q.1) } }).chain([Seg::Z]).collect();
                    let t = if k == 3 { 1.0 - (2.0 * t - 1.0).abs() } else { t };
                    self.ops.push(Op::Fill { path: v, paint: Paint::Solid(pick(t as f32)), alpha });
                }
                self.ops.push(Op::Restore);
            }
        }
    }
    fn image_fill(&mut self, i: &ImageFill, p: Vec<Seg>, (x, y, w, h): (f64, f64, f64, f64), m: &M, alpha: u8) {
        let Some(bin) = self.doc.bin(i.bin) else { return };
        let px = crate::util::image_size(&bin.data).unwrap_or((100, 100));
        let (iw, ih) = (px.0 as f64 * 75.0, px.1 as f64 * 75.0);
        self.ops.push(Op::Clip(p));
        let mut put = |x: f64, y: f64, w: f64, h: f64| {
            let q = mul(m, &[w, 0.0, x, 0.0, h, y]);
            self.ops.push(Op::Image { bin: i.bin, m: q.map(|v| v as f32), crop: [0.0, 0.0, 1.0, 1.0], alpha, bright: i.bright, contrast: i.contrast, effect: i.effect });
        };
        let (rx, by) = (x + w - iw, y + h - ih);
        let (cx, cy) = (x + (w - iw) / 2.0, y + (h - ih) / 2.0);
        match i.mode {
            0..=4 => {
                let (nx, ny) = (if matches!(i.mode, 3 | 4) { 1 } else { (w / iw).ceil() as i32 }, if matches!(i.mode, 1 | 2) { 1 } else { (h / ih).ceil() as i32 });
                let (ox, oy) = (if i.mode == 4 { rx } else { x }, if i.mode == 2 { by } else { y });
                if nx as i64 * ny as i64 > 4000 {
                    put(x, y, w, h);
                } else {
                    (0..ny).for_each(|b| (0..nx).for_each(|a| put(ox + a as f64 * iw, oy + b as f64 * ih, iw, ih)));
                }
            }
            6 => put(cx, cy, iw, ih),
            7 => put(cx, y, iw, ih),
            8 => put(cx, by, iw, ih),
            9 => put(x, cy, iw, ih),
            10 => put(x, y, iw, ih),
            11 => put(x, by, iw, ih),
            12 => put(rx, cy, iw, ih),
            13 => put(rx, y, iw, ih),
            14 => put(rx, by, iw, ih),
            15 => { let k = (w / iw).max(h / ih); put(x + (w - iw * k) / 2.0, y + (h - ih * k) / 2.0, iw * k, ih * k) }
            _ => put(x, y, w, h),
        }
        self.ops.push(Op::Restore);
    }

    // --- Drawn objects ------------------------------------------------------------------------------------------------

    pub fn comp(&mut self, c: &Comp, m: &M) {
        let p = |q: (i32, i32)| (q.0 as f32, q.1 as f32);
        let (w, h) = (c.ow as f64, c.oh as f64);
        let mut ends: Option<[(f64, f64); 4]> = None;
        let poly = |v: &[(i32, i32)], close: bool| -> Vec<Seg> {
            let mut o: Vec<Seg> = v.iter().enumerate().map(|(i, q)| if i == 0 { Seg::M(p(*q).0, p(*q).1) } else { Seg::L(p(*q).0, p(*q).1) }).collect();
            if close { o.push(Seg::Z) }
            o
        };
        let f = |q: (i32, i32)| (q.0 as f64, q.1 as f64);
        let (path, filled) = match &c.geom {
            Geom::Line { a, b, .. } => {
                ends = Some([f(*a), f(*b), f(*b), f(*a)]);
                (poly(&[*a, *b], false), false)
            }
            Geom::Rect { round, pts } => {
                let q = if pts.iter().all(|q| *q == (0, 0)) { [(0, 0), (c.ow, 0), (c.ow, c.oh), (0, c.oh)] } else { *pts };
                if *round == 0 { (poly(&q, true), true) } else { (round_rect(&q, *round), true) }
            }
            Geom::Ellipse { attr, c: o, a, b, s, e, .. } => {
                let (o, a, b) = (f(*o), f(*a), f(*b));
                let (u, v) = ((a.0 - o.0, a.1 - o.1), (b.0 - o.0, b.1 - o.1));
                if attr & 2 == 0 {
                    (arc_path(o, u, v, 0.0, std::f64::consts::TAU, true), true)
                } else {
                    let ang = |q: (f64, f64)| {
                        let d = u.0 * v.1 - u.1 * v.0;
                        let (x, y) = (q.0 - o.0, q.1 - o.1);
                        if d.abs() < 1e-9 { 0.0 } else { ((u.0 * y - u.1 * x) / d).atan2((x * v.1 - y * v.0) / d) }
                    };
                    let (t0, mut t1) = (ang(f(*s)), ang(f(*e)));
                    if t1 <= t0 { t1 += std::f64::consts::TAU }
                    let mut g = arc_path(o, u, v, t0, t1, true);
                    let kind = attr >> 2 & 255;
                    if kind == 1 { g.push(Seg::L(o.0 as f32, o.1 as f32)) }
                    if kind > 0 { g.push(Seg::Z) }
                    ends = (kind == 0).then_some([f(*s), f(*s), f(*e), f(*e)]);
                    (g, kind > 0)
                }
            }
            Geom::Arc { kind, c: o, a, b } => {
                let (o, a, b) = (f(*o), f(*a), f(*b));
                let mut g = arc_path(o, (a.0 - o.0, a.1 - o.1), (b.0 - o.0, b.1 - o.1), 0.0, std::f64::consts::FRAC_PI_2, true);
                if *kind == 1 { g.push(Seg::L(o.0 as f32, o.1 as f32)) }
                if *kind > 0 { g.push(Seg::Z) } else { ends = Some([a, (a.0 + b.0 - o.0, a.1 + b.1 - o.1), b, (a.0 + b.0 - o.0, a.1 + b.1 - o.1)]) }
                (g, *kind > 0)
            }
            Geom::Polygon(v) => {
                let closed = v.len() > 2 && v.first() == v.last();
                if !closed && v.len() > 1 { ends = Some([f(v[0]), f(v[1]), f(v[v.len() - 1]), f(v[v.len() - 2])]) }
                (poly(v, closed), v.len() > 2)
            }
            Geom::Curve(v, kinds) => {
                let mut g = vec![];
                if let Some(s) = v.first() {
                    g.push(Seg::M(s.0 as f32, s.1 as f32));
                    let (mut i, mut k) = (1, 0);
                    while i < v.len() {
                        if kinds.get(k) == Some(&1) && i + 2 < v.len() {
                            g.push(Seg::C(p(v[i]).0, p(v[i]).1, p(v[i + 1]).0, p(v[i + 1]).1, p(v[i + 2]).0, p(v[i + 2]).1));
                            i += 3;
                            k += 3;
                        } else {
                            g.push(Seg::L(p(v[i]).0, p(v[i]).1));
                            i += 1;
                            k += 1;
                        }
                    }
                    if v.len() > 1 && v.first() != v.last() { ends = Some([f(v[0]), f(v[1]), f(v[v.len() - 1]), f(v[v.len() - 2])]) } else { g.push(Seg::Z) }
                }
                (g, v.len() > 2)
            }
            Geom::Picture(pic) => return self.picture(c, pic, m),
            Geom::Ole { bin, chart, line, .. } => {
                if let Some(ch) = chart {
                    let g = crate::chart::shapes(ch, c.ow.max(1), c.oh.max(1), self.doc);
                    self.whole(&g, m);
                } else if self.doc.bin(*bin).is_some() {
                    self.ops.push(Op::Image { bin: *bin, m: mul(m, &[w, 0.0, 0.0, 0.0, h, 0.0]).map(|v| v as f32), crop: [0.0, 0.0, 1.0, 1.0], alpha: self.alpha, bright: 0, contrast: 0, effect: 0 });
                }
                if line.kind() > 0 && line.width > 0 {
                    self.outline(turn(m, &rect(0.0, 0.0, w, h)), line, m);
                }
                return;
            }
            Geom::TextArt(t) => (crate::textart::outline(t, w, h), true),
            Geom::Group(_) | Geom::Unknown { .. } => return,
        };
        if path.len() < 2 {
            return;
        }
        if c.shadow.kind > 0 {
            let k = scale_of(m).max(1e-6);
            let off = [1.0, 0.0, c.shadow.x as f64 * k / k, 0.0, 1.0, c.shadow.y as f64];
            let v = turn(&mul(&off, m), &path);
            if filled && !c.fill.is_none() || matches!(c.geom, Geom::TextArt(_)) {
                self.ops.push(Op::Fill { path: v, paint: Paint::Solid(c.shadow.color), alpha: c.shadow.alpha });
            } else if c.line.kind() > 0 {
                let a = std::mem::replace(&mut self.alpha, c.shadow.alpha);
                self.outline(v, &DrawLine { color: c.shadow.color, ..c.line }, m);
                self.alpha = a;
            }
        }
        if filled {
            self.fill(&c.fill, path.clone(), (0.0, 0.0, w, h), m);
        }
        if c.line.kind() > 0 {
            self.outline(turn(m, &path), &c.line, m);
            if let Some([a, a2, b, b2]) = ends {
                let g = |q: (f64, f64)| at(m, q.0, q.1);
                self.arrow(g(a), g(a2), c.line.start(), c.line.start_size(), &c.line);
                self.arrow(g(b), g(b2), c.line.end(), c.line.end_size(), &c.line);
            }
        }
    }
    /// A group that is not part of the document (a chart), with its texts.
    fn whole(&mut self, c: &Comp, m: &M) {
        self.comp(c, m);
        if let Some(t) = &c.text {
            let empty = Counted::default();
            let set = Setter { info: &self.doc.info, counted: &empty, tab: 8000, page: (1, 1), size: &|_, _| (0, 0, 0.85), lines: None, tight: false };
            let mut y = 0.0;
            let lays: Vec<Lay> = t.paras.iter().map(|p| Rc::new(set.set(p, c.ow, 0, None))).collect();
            let all: i32 = lays.iter().map(|l| l.rows.iter().map(|r| r.h).sum::<i32>()).sum();
            y += ((c.oh - all) as f64 / 2.0).max(0.0);
            for l in lays {
                for (i, r) in l.rows.iter().enumerate() {
                    self.row(&l, i, r.x as f64, y, m, false);
                    y += r.h as f64;
                }
            }
        }
        if let Geom::Group(g) = &c.geom {
            for q in g {
                self.whole(q, &mul(m, &matrix_of(q)));
            }
        }
    }
    fn outline(&mut self, path: Vec<Seg>, l: &DrawLine, m: &M) {
        let _ = m;
        let w = (l.width as f32).max(28.0);
        let (color, a) = (l.color, w);
        match l.kind() as u8 {
            0 => {}
            8..=11 => {
                // A double line: the line with a light one inside.
                self.stroke(path.clone(), color, a, vec![]);
                self.stroke(path, 0xFF_FFFF, a * 0.4, vec![]);
            }
            k => self.stroke(path, color, w, dashes(k, w)),
        }
    }
    fn arrow(&mut self, tip: (f32, f32), from: (f32, f32), kind: u32, size: u32, l: &DrawLine) {
        if kind == 0 {
            return;
        }
        let (dx, dy) = (tip.0 - from.0, tip.1 - from.1);
        let len = (dx * dx + dy * dy).sqrt().max(1e-3);
        let (ux, uy) = (dx / len, dy / len);
        let w = (l.width as f32).max(110.0);
        let (sw, sl) = ([2.0, 3.0, 4.5][(size / 3).min(2) as usize] * w, [2.5, 3.5, 5.0][(size % 3) as usize] * w);
        // Along the line and across it, from the tip.
        let q = |a: f32, b: f32| (tip.0 - ux * a - uy * b, tip.1 - uy * a + ux * b);
        let poly = |v: Vec<(f32, f32)>| -> Vec<Seg> { v.iter().enumerate().map(|(i, p)| if i == 0 { Seg::M(p.0, p.1) } else { Seg::L(p.0, p.1) }).chain([Seg::Z]).collect() };
        let h = sw / 2.0;
        let (path, open) = match kind {
            1 => (poly(vec![q(0.0, 0.0), q(sl, h), q(sl, -h)]), false),
            2 => { let (a, t, b) = (q(sl, h), q(0.0, 0.0), q(sl, -h)); self.stroke(vec![Seg::M(a.0, a.1), Seg::L(t.0, t.1), Seg::L(b.0, b.1)], l.color, l.width.max(28) as f32, vec![]); return }
            3 => (poly(vec![q(0.0, 0.0), q(sl, h), q(sl * 0.7, 0.0), q(sl, -h)]), false),
            4 | 7 => (poly(vec![q(-sl / 2.0, 0.0), q(0.0, h), q(sl / 2.0, 0.0), q(0.0, -h)]), kind == 7),
            5 | 8 => (ellipse(tip.0 as f64, tip.1 as f64, h as f64, h as f64), kind == 8),
            _ => (poly(vec![q(-h, -h), q(-h, h), q(h, h), q(h, -h)]), kind == 9),
        };
        self.ops.push(Op::Fill { path: path.clone(), paint: Paint::Solid(if open { 0xFF_FFFF } else { l.color }), alpha: self.alpha });
        if open {
            self.stroke(path, l.color, l.width.max(28) as f32, vec![]);
        }
    }
    fn picture(&mut self, c: &Comp, p: &Picture, m: &M) {
        let (w, h) = (c.ow as f64, c.oh as f64);
        let pad = p.pad.map(|v| v as f64);
        let size = if p.size.0 > 0 && p.size.1 > 0 { (p.size.0 as f32, p.size.1 as f32) } else {
            self.doc.bin(p.bin).and_then(|b| crate::util::image_size(&b.data)).map_or((p.crop[2].max(1) as f32, p.crop[3].max(1) as f32), |s| (s.0 as f32 * 75.0, s.1 as f32 * 75.0))
        };
        let mut crop = [p.crop[0] as f32 / size.0, p.crop[1] as f32 / size.1, p.crop[2] as f32 / size.0, p.crop[3] as f32 / size.1].map(|v| v.clamp(0.0, 1.0));
        if crop[2] <= crop[0] || crop[3] <= crop[1] {
            crop = [0.0, 0.0, 1.0, 1.0];
        }
        let q = mul(m, &[(w - pad[0] - pad[1]).max(1.0), 0.0, pad[0], 0.0, (h - pad[2] - pad[3]).max(1.0), pad[2]]);
        if c.shadow.kind > 0 {
            let v = turn(&mul(&[1.0, 0.0, c.shadow.x as f64, 0.0, 1.0, c.shadow.y as f64], m), &rect(0.0, 0.0, w, h));
            self.ops.push(Op::Fill { path: v, paint: Paint::Solid(c.shadow.color), alpha: c.shadow.alpha });
        }
        if self.doc.bin(p.bin).is_some_and(|b| b.data.len() > 8) {
            self.ops.push(Op::Image { bin: p.bin, m: q.map(|v| v as f32), crop, alpha: p.alpha.max(self.alpha), bright: p.bright, contrast: p.contrast, effect: p.effect });
        } else {
            // A picture that is not there shows its place.
            let v = turn(m, &rect(0.0, 0.0, w, h));
            self.ops.push(Op::Fill { path: v.clone(), paint: Paint::Solid(0xF6_F2EE), alpha: 0 });
            self.stroke(v, 0xB0_A090, 40.0, vec![200.0, 150.0]);
        }
        let l = DrawLine { color: p.line_color, width: p.line_width, attr: p.line_attr, outline: 0 };
        if l.kind() > 0 && l.width > 0 {
            self.outline(turn(m, &rect(0.0, 0.0, w, h)), &l, m);
        }
    }

    // --- Text ---------------------------------------------------------------------------------------------------------

    /// Letters with a common look; y is the base line.
    fn glyphs(&mut self, list: &[Glyph], x: f64, y: f64, m: &M, upright: bool, color: Option<u32>, only: Option<bool>) {
        let doc = self.doc;
        let mut i = 0;
        while i < list.len() {
            let g = &list[i];
            if g.c == OBJ || g.c == '\0' || g.c == ' ' || g.c == TAB || g.c == LINE {
                i += 1;
                continue;
            }
            let cs = doc.info.cs(g.cs);
            let f = font::get(g.font as usize);
            let slant = cs.italic() == 1 && !f.as_ref().is_some_and(|f| f.italic);
            let thick = if cs.bold() == 1 && !f.as_ref().is_some_and(|f| f.bold) { g.size * 0.045 } else { 0.0 };
            let ink = color.unwrap_or(cs.color);
            let stand = upright && matches!(lang_of(g.c), 0 | 2 | 3);
            let mut out = vec![];
            let mut j = i;
            while let Some(k) = list.get(j) {
                if k.c == OBJ || k.c == ' ' || k.c == TAB || k.c == LINE || k.c == '\0' {
                    j += 1;
                    if k.cs != g.cs && k.c != ' ' { break }
                    continue;
                }
                if k.cs != g.cs || k.font != g.font || k.size != g.size || k.ratio != g.ratio || (upright && matches!(lang_of(k.c), 0 | 2 | 3)) != stand {
                    break;
                }
                let (mut gx, mut gy) = (x + k.x as f64, y + k.dy as f64);
                if stand {
                    // Hangul and Hanja stay upright in vertical text.
                    let half = k.w as f64 / 2.0;
                    (gx, gy) = (gx + half - k.size as f64 * 0.35, gy - k.size as f64 * 0.85 + k.size as f64 * 0.5 + half);
                }
                let q = at(m, gx, gy);
                out.push((k.c, q.0, q.1));
                j += 1;
            }
            let s = g.size as f64;
            let shear = if slant { -0.2 } else { 0.0 };
            let l = if stand { [0.0, s, -s * g.ratio as f64, 0.0] } else { [s * g.ratio as f64, shear * s, 0.0, s] };
            // Page matrix times letter matrix.
            let mm = [m[0] * l[0] + m[1] * l[2], m[0] * l[1] + m[1] * l[3], m[3] * l[0] + m[4] * l[2], m[3] * l[1] + m[4] * l[3]].map(|v| v as f32);
            let _ = only;
            let special = color.is_none() && (cs.outline() > 0 || cs.shadow() > 0 || cs.emboss() == 1 || cs.engrave() == 1);
            let op = |c: u32, dx: f32, dy: f32, bold: f32| Op::Glyphs { font: g.font, m: mm, color: c, alpha: 0, bold, list: out.iter().map(|q| (q.0, q.1 + dx, q.2 + dy)).collect() };
            if special {
                let e = g.size * 0.03;
                if cs.shadow() > 0 {
                    self.ops.push(op(cs.shadow_color, g.size * cs.shadow_x as f32 / 100.0, g.size * cs.shadow_y as f32 / 100.0, thick));
                }
                if cs.emboss() == 1 || cs.engrave() == 1 {
                    let k = if cs.emboss() == 1 { 1.0 } else { -1.0 };
                    self.ops.push(op(0xC0C0C0, e * k, e * k, thick));
                    self.ops.push(op(0xFFFFFF, 0.0, 0.0, thick));
                    self.ops.push(op(ink, -e * 0.3 * k, -e * 0.3 * k, thick));
                } else if cs.outline() > 0 {
                    self.ops.push(op(ink, 0.0, 0.0, thick + e * 1.4));
                    self.ops.push(op(0xFFFFFF, 0.0, 0.0, 0.0));
                } else {
                    self.ops.push(op(ink, 0.0, 0.0, thick));
                }
            } else {
                self.ops.push(op(ink, 0.0, 0.0, thick));
            }
            i = j.max(i + 1);
        }
    }
    fn text(&mut self, s: &str, cs: u32, x: f64, y: f64, align: u8, m: &M) {
        let empty = Counted::default();
        let set = Setter { info: &self.doc.info, counted: &empty, tab: 8000, page: (1, 1), size: &|_, _| (0, 0, 0.85), lines: None, tight: false };
        let mut w = 0.0;
        let v: Vec<Glyph> = s.chars().map(|c| { let g = Glyph { x: w, ..set.glyph(c, cs) }; w += g.w; g }).collect();
        let x = x - match align { 1 => w as f64 / 2.0, 2 => w as f64, _ => 0.0 };
        self.glyphs(&v, x, y, m, false, None, None);
    }

    fn row(&mut self, lay: &Lay, n: usize, x: f64, y: f64, m: &M, upright: bool) {
        let doc = self.doc;
        let r = &lay.rows[n];
        let base = y + r.base as f64;
        let p = &lay.para;
        let g = &lay.glyphs;
        // Stretches of one look: what lies under the letters.
        let mut i = r.from;
        while i < r.to {
            let mut j = i;
            while j < r.to && g[j].cs == g[i].cs {
                j += 1;
            }
            let cs = doc.info.cs(g[i].cs);
            let mut e = j;
            while e > i && j == r.to && matches!(g[e - 1].c, ' ' | LINE) {
                e -= 1;
            }
            if e > i {
                let (x0, x1) = (x + g[i].x as f64, x + (g[e - 1].x + g[e - 1].w) as f64);
                let (top, h) = (base - cs.size as f64 * 0.85, cs.size as f64);
                if cs.shade != NO_COLOR {
                    self.ops.push(Op::Fill { path: turn(m, &rect(x0, top, x1 - x0, h)), paint: Paint::Solid(cs.shade), alpha: 0 });
                }
                if cs.border > 0 {
                    self.frame(cs.border, x0, top, x1 - x0, h, true, true, m);
                }
            }
            i = j;
        }
        for k in &p.marks {
            let (a, b) = (k.from.max(r.from), k.to.min(r.to));
            if a < b && k.kind == 2 {
                let (x0, x1) = (g[a].x as f64, (g[b - 1].x + g[b - 1].w) as f64);
                self.ops.push(Op::Fill { path: turn(m, &rect(x + x0, y, x1 - x0, r.h as f64)), paint: Paint::Solid(k.data), alpha: 0 });
            }
        }
        // Words with a comment.
        for (n, c) in p.ctrls.iter().enumerate() {
            let Ctrl::Field(f) = c else { continue };
            if f.kind != "%%me" { continue }
            let end = p.ctrls[n + 1..].iter().position(|c| matches!(c, Ctrl::FieldEnd(i) if *i == f.id)).map_or(p.len(), |k| p.ctrl_pos(n + 1 + k));
            let (a, b) = (p.ctrl_pos(n).max(r.from), end.min(r.to));
            if a < b {
                let (x0, x1) = (g[a].x as f64, (g[b - 1].x + g[b - 1].w) as f64);
                self.ops.push(Op::Fill { path: turn(m, &rect(x + x0, y, x1 - x0, r.h as f64)), paint: Paint::Solid(0x9CE8FF), alpha: 90 });
            }
        }
        if let (0, Some((v, w))) = (n, &lay.head) {
            self.glyphs(v, x - *w as f64, base, m, upright, None, None);
        }
        self.glyphs(&g[r.from..r.to], x, base, m, upright, None, None);
        if r.hyphen && r.to > r.from {
            let l = &g[r.to - 1];
            self.text("-", l.cs, x + (l.x + l.w) as f64, base, 0, m);
        }
        if !lay.inline.is_empty() {
            for i in r.from..r.to {
                let gx = x + g[i].x as f64;
                match lay.inline.get(&i) {
                    Some(Inline::Text(v)) => self.glyphs(v, gx, base, m, upright, None, None),
                    Some(Inline::Ruby(a, b, _)) => {
                        self.glyphs(a, gx, base, m, upright, None, None);
                        self.glyphs(b, gx, base, m, upright, None, None);
                    }
                    Some(Inline::Overlap(v, frame, em)) => {
                        let em = *em as f64;
                        let ink = doc.info.cs(g[i].cs).color;
                        let (cx, cy) = (gx + g[i].w as f64 / 2.0, base - em * 0.35);
                        let k = em * 0.47;
                        let shape = match frame { 1 | 2 => ellipse(cx, cy, k, k), 3 | 4 => rect(cx - k, cy - k, 2.0 * k, 2.0 * k), 5 | 6 => vec![Seg::M(cx as f32, (cy - k) as f32), Seg::L((cx + k) as f32, (cy + k) as f32), Seg::L((cx - k) as f32, (cy + k) as f32), Seg::Z], 7 | 8 => vec![Seg::M(cx as f32, (cy - k) as f32), Seg::L((cx + k) as f32, cy as f32), Seg::L(cx as f32, (cy + k) as f32), Seg::L((cx - k) as f32, cy as f32), Seg::Z], _ => vec![] };
                        let dark = matches!(frame, 2 | 4 | 6 | 8);
                        if dark {
                            self.ops.push(Op::Fill { path: turn(m, &shape), paint: Paint::Solid(ink), alpha: 0 });
                        } else if !shape.is_empty() {
                            self.stroke(turn(m, &shape), ink, (em * 0.04) as f32, vec![]);
                        }
                        if *frame > 0 {
                            // The letters stand together in the middle of the frame.
                            let w: f32 = v.iter().map(|g| g.w).sum();
                            let k = (0.8 * em as f32 / w.max(1.0)).min(1.0);
                            let mut at = 0.0;
                            let v: Vec<Glyph> = v.iter().map(|g| { let q = Glyph { x: at, w: g.w * k, ratio: g.ratio * k, ..*g }; at += g.w * k; q }).collect();
                            self.glyphs(&v, cx - at as f64 / 2.0, base, m, upright, dark.then_some(0xFF_FFFF), None);
                        } else {
                            for g in v {
                                self.glyphs(&[Glyph { x: 0.0, ..*g }], cx - g.w as f64 / 2.0, base, m, upright, None, None);
                            }
                        }
                    }
                    _ => {}
                }
            }
        }
        for (i, kind) in &lay.leaders {
            if (r.from..r.to).contains(i) {
                let (x0, x1) = (x + g[*i].x as f64, x + (g[*i].x + g[*i].w) as f64);
                let cs = doc.info.cs(g[*i].cs);
                let k = cs.size as f64;
                self.line(m, (x0 + k * 0.2, base - k * 0.05), (x1 - k * 0.2, base - k * 0.05), &Line { kind: *kind, width: if *kind == 3 { 3 } else { 1 }, color: cs.color });
            }
        }
        // Recorded changes: new words underlined, deleted ones struck out, a bar at the edge.
        for k in p.marks.iter().filter(|k| k.kind == 16 || k.kind == 17) {
            let (a, b) = (k.from.max(r.from), k.to.min(r.to));
            if a >= b { continue }
            let color = if k.kind == 16 { 0xC8541B } else { 0x2B2BD6 };
            let s = doc.info.cs(g[a].cs).size as f64;
            let h = if k.kind == 16 { s * 0.14 } else { -s * 0.3 };
            self.line(m, (x + g[a].x as f64, base + h), (x + (g[b - 1].x + g[b - 1].w) as f64, base + h), &Line { kind: 1, width: 4, color });
            self.line(m, (x - 700.0, y), (x - 700.0, y + r.h as f64), &Line { kind: 1, width: 4, color: 0x8A8A8A });
        }
        // Lines under, over and through the letters; emphasis marks.
        let wraps = n + 1 < lay.rows.len() && r.to > r.from && g[r.to - 1].c != LINE;
        let mut i = r.from;
        while i < r.to {
            let mut j = i;
            while j < r.to && g[j].cs == g[i].cs {
                j += 1;
            }
            let cs = doc.info.cs(g[i].cs);
            let mut e = j;
            // Blanks to be filled in keep their line where the row does not wrap.
            while e > i && j == r.to && (g[e - 1].c == LINE || wraps && g[e - 1].c == ' ') {
                e -= 1;
            }
            if e > i {
                let (x0, x1) = (x + g[i].x as f64, x + (g[e - 1].x + g[e - 1].w) as f64);
                let k = cs.size as f64;
                let line = |kind: u32, color| Line { kind: match kind { 0 => 1, k => k as u8 + 1 }.min(13), width: if kind > 6 { 7 } else if k > 2000.0 { 6 } else if k > 1300.0 { 4 } else { 2 }, color };
                if cs.under() == 1 {
                    self.line(m, (x0, base + k * 0.12), (x1, base + k * 0.12), &line(cs.under_kind(), cs.under_color));
                }
                if cs.under() == 3 {
                    self.line(m, (x0, base - k * 0.88), (x1, base - k * 0.88), &line(cs.under_kind(), cs.under_color));
                }
                if cs.strike() > 0 {
                    self.line(m, (x0, base - k * 0.3), (x1, base - k * 0.3), &line(cs.strike_kind(), cs.strike_color));
                }
                if cs.emph() > 0 {
                    let c = ['●', '○', 'ˇ', '˜', '･', ':', '´', '`', '•', '◦', '▲', '△'][(cs.emph() as usize - 1).min(11)];
                    for q in g[i..e].iter().filter(|q| q.c != ' ' && q.c != OBJ) {
                        let cx = x + (q.x + q.w / 2.0) as f64;
                        let cy = base - k * 0.93;
                        match c {
                            '●' | '･' | '•' => self.ops.push(Op::Fill { path: turn(m, &ellipse(cx, cy, k * 0.06, k * 0.06)), paint: Paint::Solid(cs.color), alpha: 0 }),
                            '○' | '◦' => self.stroke(turn(m, &ellipse(cx, cy, k * 0.06, k * 0.06)), cs.color, (k * 0.02) as f32, vec![]),
                            _ => {
                                let d = 0.08 * k;
                                let v = match c { 'ˇ' => vec![(-d, -d), (0.0, 0.0), (d, -d)], '´' => vec![(-d, d), (d, -d)], '`' => vec![(-d, -d), (d, d)], '˜' => vec![(-d, 0.0), (-d / 3.0, -d / 2.0), (d / 3.0, d / 2.0), (d, 0.0)], ':' => vec![(0.0, -d), (0.0, -d * 0.4), (0.0, d * 0.4), (0.0, d)], _ => vec![(0.0, -d), (d, d), (-d, d), (0.0, -d)] };
                                let v: Vec<Seg> = v.iter().enumerate().map(|(i, q)| { let q = at(m, cx + q.0, cy + q.1); if i == 0 { Seg::M(q.0, q.1) } else { Seg::L(q.0, q.1) } }).collect();
                                self.stroke(v, cs.color, (k * 0.03) as f32, vec![]);
                            }
                        }
                    }
                }
            }
            i = j;
        }
    }

    // --- Equations and form objects --------------------------------------------------------------------------------------

    pub fn equation(&mut self, b: &eqn::Set, color: u32, m: &M) {
        for p in &b.parts {
            match p {
                eqn::Part::Letter { c, font: f, x, y, size, slant, bold, ink } => {
                    let s = *size as f64;
                    let shear = if *slant { -0.2 * s } else { 0.0 };
                    let q = at(m, *x as f64, *y as f64);
                    let own = font::get(*f).is_some_and(|f| f.bold);
                    let mm = [m[0] * s, m[0] * shear + m[1] * s, m[3] * s, m[3] * shear + m[4] * s].map(|v| v as f32);
                    self.ops.push(Op::Glyphs { font: *f as u16, m: mm, color: ink.unwrap_or(color), alpha: 0, bold: if *bold && !own { size * 0.03 } else { 0.0 }, list: vec![(*c, q.0, q.1)] });
                }
                eqn::Part::Path(v, w, ink) => {
                    let v = turn(m, v);
                    if *w > 0.0 { self.stroke(v, ink.unwrap_or(color), *w, vec![]) } else { self.ops.push(Op::Fill { path: v, paint: Paint::Solid(ink.unwrap_or(color)), alpha: 0 }) }
                }
            }
        }
    }
    fn form(&mut self, f: &Form, m: &M) {
        let (w, h) = (f.common.w as f64, f.common.h as f64);
        let color = |k: &str, d: u32| { let v = f.get(k); if let Some(c) = color_from(v) { c } else { v.parse::<i64>().map(|c| c as u32 & 0xFF_FFFF).unwrap_or(d) } };
        let ink = color("ForeColor", 0);
        let cs = f.get("CharShapeID").parse().unwrap_or(0);
        let size = self.doc.info.cs(cs).size as f64;
        let caption = if f.get("Caption").is_empty() { f.get("Text") } else { f.get("Caption") }.to_string();
        let bx = |s: &mut Self, x: f64, y: f64, w: f64, h: f64, fill: u32| {
            let v = turn(m, &rect(x, y, w, h));
            s.ops.push(Op::Fill { path: v.clone(), paint: Paint::Solid(fill), alpha: 0 });
            s.stroke(v, 0x909090, 50.0, vec![]);
        };
        let mid = h / 2.0 + size * 0.35;
        let on = matches!(f.get("Value"), "1" | "true" | "CHECKED");
        match &f.kind[..] {
            "cbt" | "rbt" => {
                let k = (h * 0.6).min(1000.0);
                let y = (h - k) / 2.0;
                if f.kind == "cbt" {
                    bx(self, 100.0, y, k, k, 0xFF_FFFF);
                    if on {
                        let v: Vec<Seg> = [(0.2, 0.5), (0.42, 0.75), (0.82, 0.22)].iter().enumerate().map(|(i, q)| { let q = at(m, 100.0 + q.0 * k, y + q.1 * k); if i == 0 { Seg::M(q.0, q.1) } else { Seg::L(q.0, q.1) } }).collect();
                        self.stroke(v, ink, 130.0, vec![]);
                    }
                } else {
                    let c = (100.0 + k / 2.0, y + k / 2.0);
                    let v = turn(m, &ellipse(c.0, c.1, k / 2.0, k / 2.0));
                    self.ops.push(Op::Fill { path: v.clone(), paint: Paint::Solid(0xFF_FFFF), alpha: 0 });
                    self.stroke(v, 0x909090, 50.0, vec![]);
                    if on {
                        self.ops.push(Op::Fill { path: turn(m, &ellipse(c.0, c.1, k / 4.0, k / 4.0)), paint: Paint::Solid(ink), alpha: 0 });
                    }
                }
                self.text(&caption, cs, k + 300.0, mid, 0, m);
            }
            "pbt" => {
                bx(self, 0.0, 0.0, w, h, color("BackColor", 0xF0F0F0));
                self.text(&caption, cs, w / 2.0, mid, 1, m);
            }
            "cbx" => {
                bx(self, 0.0, 0.0, w, h, 0xFF_FFFF);
                let k = h.min(1400.0);
                bx(self, w - k, 0.0, k, h, 0xF0F0F0);
                let v: Vec<Seg> = [(0.3, 0.4), (0.5, 0.62), (0.7, 0.4)].iter().enumerate().map(|(i, q)| { let q = at(m, w - k + q.0 * k, q.1 * h); if i == 0 { Seg::M(q.0, q.1) } else { Seg::L(q.0, q.1) } }).collect();
                self.stroke(v, 0x404040, 90.0, vec![]);
                self.text(f.get("Text"), cs, 200.0, mid, 0, m);
            }
            _ => {
                bx(self, 0.0, 0.0, w, h, 0xFF_FFFF);
                self.text(&caption, cs, 200.0, mid.min(size + 200.0), 0, m);
            }
        }
    }
}

fn round_rect(q: &[(i32, i32); 4], round: u8) -> Vec<Seg> {
    let f = |i: usize| (q[i].0 as f64, q[i].1 as f64);
    let len = |a: (f64, f64), b: (f64, f64)| ((a.0 - b.0).powi(2) + (a.1 - b.1).powi(2)).sqrt();
    let r = len(f(0), f(1)).min(len(f(1), f(2))) * round.min(50) as f64 / 100.0;
    let mut v = vec![];
    for i in 0..4 {
        let (a, b, c) = (f((i + 3) % 4), f(i), f((i + 1) % 4));
        let to = |p: (f64, f64), k: f64| { let l = len(b, p).max(1e-6); ((b.0 + (p.0 - b.0) * k / l) as f32, (b.1 + (p.1 - b.1) * k / l) as f32) };
        let (s, e, c1, c2) = (to(a, r), to(c, r), to(a, r * 0.448), to(c, r * 0.448));
        v.push(if i == 0 { Seg::M(s.0, s.1) } else { Seg::L(s.0, s.1) });
        v.push(Seg::C(c1.0, c1.1, c2.0, c2.1, e.0, e.1));
    }
    v.push(Seg::Z);
    v
}

pub fn paint(doc: &Document, page: &Page) -> Vec<Op> {
    let mut p = Painter { doc, ops: vec![], alpha: 0 };
    p.page(page);
    p.ops
}
