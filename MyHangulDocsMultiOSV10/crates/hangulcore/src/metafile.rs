//! Windows metafiles (WMF and EMF): the drawing they record, played onto a sheet and handed out as pixels.
use crate::font::{self, Seg};
use crate::model::Bin;
use crate::paint::{Op, Paint};
use crate::pdf::{Part, Sheet};
use std::rc::Rc;
use std::sync::Arc;

type P = (f64, f64);
/// Outlines of straight pieces, each closed or open.
type Shape = Vec<(Vec<P>, bool)>;

#[derive(Clone)]
enum Tool {
    /// Colour, or nothing; width; dashes in widths.
    Pen(Option<u32>, f64, &'static [f32]),
    Brush(Option<u32>),
    /// Height, turn in tenths of a degree, bold, slanted, name.
    Font(f64, f64, bool, bool, String),
    Other,
}
#[derive(Clone)]
struct State {
    pen: (Option<u32>, f64, &'static [f32]),
    brush: Option<u32>,
    font: (f64, f64, bool, bool, String),
    ink: u32,
    back: Option<u32>,
    back_color: u32,
    align: u32,
    at: P,
    window: [f64; 4],
    view: [f64; 4],
    world: [f64; 6],
    /// Whether the units are fixed ones and not the window's.
    fixed: Option<f64>,
}
struct Play {
    s: State,
    stack: Vec<State>,
    tools: Vec<Option<Tool>>,
    ops: Vec<Op>,
    bins: Vec<Bin>,
    path: Option<Shape>,
    /// From the device to the sheet: moved, then made larger.
    from: P,
    k: P,
}

struct R<'a>(&'a [u8]);
impl R<'_> {
    fn u16(&self, i: usize) -> u32 { self.0.get(i..i + 2).map_or(0, |b| u16::from_le_bytes([b[0], b[1]]) as u32) }
    fn i16(&self, i: usize) -> f64 { self.u16(i) as u16 as i16 as f64 }
    fn u32(&self, i: usize) -> u32 { self.0.get(i..i + 4).map_or(0, |b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])) }
    fn i32(&self, i: usize) -> f64 { self.u32(i) as i32 as f64 }
    fn f32(&self, i: usize) -> f64 { f32::from_bits(self.u32(i)) as f64 }
    fn color(&self, i: usize) -> u32 { self.u32(i) & 0xFF_FFFF }
    fn wide(&self, i: usize, n: usize) -> String {
        let v: Vec<u16> = (0..n).map(|k| self.u16(i + k * 2) as u16).take_while(|c| *c != 0).collect();
        String::from_utf16_lossy(&v)
    }
    fn narrow(&self, i: usize, n: usize) -> String {
        let b = self.0.get(i..(i + n).min(self.0.len())).unwrap_or(&[]);
        encoding_rs::EUC_KR.decode(b.split(|c| *c == 0).next().unwrap_or(&[])).0.into_owned()
    }
}

fn dashes(style: u32) -> &'static [f32] {
    match style & 15 { 1 => &[6.0, 3.0], 2 => &[1.5, 1.5], 3 => &[5.0, 2.0, 1.0, 2.0], 4 => &[5.0, 2.0, 1.0, 2.0, 1.0, 2.0], _ => &[] }
}
fn curve(a: P, b: P, c: P, d: P, out: &mut Vec<P>) {
    for i in 1..=40 {
        let t = i as f64 / 40.0;
        let u = 1.0 - t;
        let f = |a: f64, b: f64, c: f64, d: f64| u * u * u * a + 3.0 * u * u * t * b + 3.0 * u * t * t * c + t * t * t * d;
        out.push((f(a.0, b.0, c.0, d.0), f(a.1, b.1, c.1, d.1)));
    }
}
fn bent(v: &[P]) -> Vec<P> {
    let mut out: Vec<P> = v.first().copied().into_iter().collect();
    for c in v.get(1..).unwrap_or(&[]).chunks_exact(3) {
        let a = *out.last().unwrap();
        curve(a, c[0], c[1], c[2], &mut out);
    }
    out
}
/// A part of an ellipse in a box, against the clock, between two rays.
fn arc(b: [f64; 4], from: P, to: P) -> Vec<P> {
    let (cx, cy, rx, ry) = ((b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0, (b[2] - b[0]).abs() / 2.0, (b[3] - b[1]).abs() / 2.0);
    let angle = |p: P| (-(p.1 - cy) / ry.max(1e-9)).atan2((p.0 - cx) / rx.max(1e-9));
    let (a, mut z) = (angle(from), angle(to));
    if z <= a + 1e-9 { z += std::f64::consts::TAU }
    (0..=48).map(|i| { let t = a + (z - a) * i as f64 / 48.0; (cx + rx * t.cos(), cy - ry * t.sin()) }).collect()
}
fn boxed(b: [f64; 4], round: P) -> Vec<P> {
    let (l, t, r, d) = (b[0].min(b[2]), b[1].min(b[3]), b[0].max(b[2]), b[1].max(b[3]));
    let (x, y) = ((round.0.abs() / 2.0).min((r - l) / 2.0), (round.1.abs() / 2.0).min((d - t) / 2.0));
    if x <= 0.0 || y <= 0.0 { return vec![(l, t), (r, t), (r, d), (l, d)] }
    let mut v = vec![];
    for (cx, cy, from) in [(r - x, t + y, -90.0), (r - x, d - y, 0.0), (l + x, d - y, 90.0), (l + x, t + y, 180.0f64)] {
        (0..=8).for_each(|i| { let a = (from + i as f64 * 11.25).to_radians(); v.push((cx + x * a.cos(), cy + y * a.sin())) });
    }
    v
}
/// The bytes of a picture without its file header, with one.
fn bitmap(info: &[u8], bits: &[u8]) -> Vec<u8> {
    let mut f = b"BM".to_vec();
    f.extend(((14 + info.len() + bits.len()) as u32).to_le_bytes());
    f.extend([0; 4]);
    f.extend(((14 + info.len()) as u32).to_le_bytes());
    f.extend(info);
    f.extend(bits);
    f
}
/// Header and colours of a packed picture.
fn head_size(d: &[u8]) -> usize {
    let r = R(d);
    let (n, bits, used) = (r.u32(0) as usize, r.u16(14), r.u32(32) as usize);
    if n == 12 { return 12 + if r.u16(10) <= 8 { 3 << r.u16(10) } else { 0 } }
    let masks = if n == 40 && r.u32(16) == 3 { 12 } else { 0 };
    n.min(1 << 16) + masks + if bits <= 8 { 4 * if used == 0 { 1 << bits } else { used.min(256) } } else { 0 }
}

impl Play {
    fn new(from: P, k: P) -> Play {
        let s = State { pen: (Some(0), 0.0, &[]), brush: Some(0xFF_FFFF), font: (-12.0, 0.0, false, false, String::new()), ink: 0, back: Some(0xFF_FFFF), back_color: 0xFF_FFFF, align: 0, at: (0.0, 0.0), window: [0.0, 0.0, 1.0, 1.0], view: [0.0, 0.0, 1.0, 1.0], world: [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], fixed: None };
        Play { s, stack: vec![], tools: vec![], ops: vec![], bins: vec![], path: None, from, k }
    }
    fn at(&self, p: P) -> P {
        let (w, win, view) = (&self.s.world, &self.s.window, &self.s.view);
        let q = (w[0] * p.0 + w[2] * p.1 + w[4], w[1] * p.0 + w[3] * p.1 + w[5]);
        let r = |x: f64, y: f64| if y == 0.0 { 1.0 } else { x / y };
        let (sx, sy) = match self.s.fixed { Some(f) => (f, if f == 1.0 { 1.0 } else { -f }), None => (r(view[2], win[2]), r(view[3], win[3])) };
        (((q.0 - win[0]) * sx + view[0] - self.from.0) * self.k.0, ((q.1 - win[1]) * sy + view[1] - self.from.1) * self.k.1)
    }
    /// How much larger a length is on the sheet.
    fn large(&self) -> f64 {
        let (o, x, y) = (self.at((0.0, 0.0)), self.at((1.0, 0.0)), self.at((0.0, 1.0)));
        ((x.0 - o.0) * (y.1 - o.1) - (x.1 - o.1) * (y.0 - o.0)).abs().sqrt()
    }
    fn segs(&self, s: &Shape) -> Vec<Seg> {
        let mut v = vec![];
        for (l, closed) in s {
            for (i, p) in l.iter().enumerate() {
                let (x, y) = self.at(*p);
                v.push(if i == 0 { Seg::M(x as f32, y as f32) } else { Seg::L(x as f32, y as f32) });
            }
            if *closed && !l.is_empty() { v.push(Seg::Z) }
        }
        v
    }
    fn draw(&mut self, s: Shape, fill: bool) {
        if s.iter().all(|l| l.0.is_empty()) { return }
        if let Some(p) = &mut self.path { p.extend(s); return }
        self.put(&s, fill, true);
    }
    fn put(&mut self, s: &Shape, fill: bool, line: bool) {
        let path = self.segs(s);
        if let Some(c) = self.s.brush.filter(|_| fill) { self.ops.push(Op::Fill { path: path.clone(), paint: Paint::Solid(c), alpha: 0 }) }
        if let (Some(color), w, dash) = self.s.pen {
            if line {
                let width = (w * self.large()).max(50.0) as f32;
                self.ops.push(Op::Stroke { path, color, width, dash: dash.iter().map(|d| d * width).collect(), alpha: 0 });
            }
        }
    }
    /// A line that goes on from where the last one ended.
    fn on(&mut self, v: Vec<P>) {
        let Some(end) = v.last().copied() else { return };
        let from = std::mem::replace(&mut self.s.at, end);
        if let Some(p) = &mut self.path {
            match p.last_mut() { Some((l, false)) if l.last() == Some(&from) => l.extend(v), _ => p.push((std::iter::once(from).chain(v).collect(), false)) }
        } else {
            self.draw(vec![(std::iter::once(from).chain(v).collect(), false)], false);
        }
    }
    fn select(&mut self, t: Tool) {
        match t { Tool::Pen(c, w, d) => self.s.pen = (c, w, d), Tool::Brush(c) => self.s.brush = c, Tool::Font(h, a, b, i, n) => self.s.font = (h, a, b, i, n), Tool::Other => {} }
    }
    fn stock(&mut self, n: u32) {
        let t = match n { 0 => Tool::Brush(Some(0xFF_FFFF)), 1 => Tool::Brush(Some(0xC0_C0C0)), 2 => Tool::Brush(Some(0x80_8080)), 3 => Tool::Brush(Some(0x40_4040)), 4 => Tool::Brush(Some(0)), 5 => Tool::Brush(None), 6 => Tool::Pen(Some(0xFF_FFFF), 0.0, &[]), 7 => Tool::Pen(Some(0), 0.0, &[]), 8 => Tool::Pen(None, 0.0, &[]), _ => Tool::Other };
        self.select(t);
    }
    fn keep(&mut self, n: usize, t: Tool) {
        if n > 1 << 16 { return }
        if self.tools.len() <= n { self.tools.resize(n + 1, None) }
        self.tools[n] = Some(t);
    }
    fn restore(&mut self, n: f64) {
        let to = if n < 0.0 { self.stack.len() as f64 + n } else { n - 1.0 };
        if to >= 0.0 && (to as usize) < self.stack.len() { self.s = self.stack[to as usize].clone(); self.stack.truncate(to as usize) }
    }
    fn text(&mut self, at: P, s: &str, dx: &[f64]) {
        let (h, turn, bold, slant, name) = self.s.font.clone();
        let size = if h < 0.0 { -h } else if h == 0.0 { 12.0 } else { h * 0.8 };
        let glyphs: Vec<_> = s.chars().filter(|c| *c >= ' ').map(|c| (c, font::choose(&name, bold, slant, c))).collect();
        let wide: Vec<f64> = glyphs.iter().enumerate().map(|(i, g)| dx.get(i).copied().filter(|d| *d != 0.0).unwrap_or(g.1.map_or(0.5, |x| x.2) as f64 * size)).collect();
        let all: f64 = wide.iter().sum();
        let up = self.s.align & 1 != 0;
        let mut p = if up { self.s.at } else { at };
        // Which way letters stand depends on the direction of the units.
        let flip = if self.at((0.0, 1.0)).1 < self.at((0.0, 0.0)).1 { -1.0 } else { 1.0 };
        let (sin, cos) = (-turn / 10.0).to_radians().sin_cos();
        let go = |p: P, x: f64, y: f64| (p.0 + x * cos - y * sin, p.1 + (x * sin + y * cos) * flip);
        p = go(p, match self.s.align & 6 { 2 => -all, 6 => -all / 2.0, _ => 0.0 }, match self.s.align & 24 { 24 => 0.0, 8 => -size * 0.2, _ => size * 0.86 });
        let mut path = vec![];
        let mut x = 0.0;
        for ((c, g), w) in glyphs.iter().zip(&wide) {
            if let Some(f) = g.and_then(|g| font::get(g.0)) {
                let q = |a: f32, b: f32| { let (x, y) = self.at(go(p, x + a as f64 * size, b as f64 * size)); (x as f32, y as f32) };
                path.extend(font::outline(&f, *c).into_iter().map(|s| match s {
                    Seg::M(a, b) => { let p = q(a, b); Seg::M(p.0, p.1) }
                    Seg::L(a, b) => { let p = q(a, b); Seg::L(p.0, p.1) }
                    Seg::C(a, b, c, d, e, f) => { let (p, r, t) = (q(a, b), q(c, d), q(e, f)); Seg::C(p.0, p.1, r.0, r.1, t.0, t.1) }
                    Seg::Z => Seg::Z,
                }));
            }
            x += w;
        }
        if let Some(c) = self.s.back {
            let v = [(0.0, -size * 0.86), (all, -size * 0.86), (all, size * 0.2), (0.0, size * 0.2)].map(|(x, y)| go(p, x, y)).to_vec();
            let path = self.segs(&vec![(v, true)]);
            self.ops.push(Op::Fill { path, paint: Paint::Solid(c), alpha: 0 });
        }
        if up { self.s.at = go(at, all, 0.0) }
        if !path.is_empty() { self.ops.push(Op::Fill { path, paint: Paint::Solid(self.s.ink), alpha: 0 }) }
    }
    fn image(&mut self, to: [f64; 4], part: [f64; 4], info: &[u8], bits: &[u8]) {
        let r = R(info);
        let (w, h) = if r.u32(0) == 12 { (r.i16(4), r.i16(6)) } else { (r.i32(4), r.i32(8).abs()) };
        if w <= 0.0 || h <= 0.0 { return }
        let Some(p) = crate::picture::decode(&bitmap(info, bits)) else { return };
        self.bins.push(Bin { ext: "png".into(), data: Arc::new(crate::picture::png(&p)), link: None });
        let (o, x, y) = (self.at((to[0], to[1])), self.at((to[0] + to[2], to[1])), self.at((to[0], to[1] + to[3])));
        let m = [x.0 - o.0, y.0 - o.0, o.0, x.1 - o.1, y.1 - o.1, o.1].map(|v| v as f32);
        let part = if part[2] <= 0.0 || part[3] <= 0.0 { [0.0, 0.0, w, h] } else { part };
        let crop = [part[0] / w, part[1] / h, (part[0] + part[2]) / w, (part[1] + part[3]) / h].map(|v| v.clamp(0.0, 1.0) as f32);
        self.ops.push(Op::Image { bin: self.bins.len() as u16, m, crop, alpha: 0, bright: 0, contrast: 0, effect: 0 });
    }
    fn done(self, w: f64, h: f64) -> Option<image::RgbaImage> {
        if self.ops.is_empty() || w < 1.0 || h < 1.0 { return None }
        // Sharp enough for paper, whatever size the file gives itself.
        let scale = (2400.0 / (w.max(h) / 100.0)).clamp(0.05, 8.0) as f32;
        let part = Part { m: [1.0, 0.0, 0.0, 0.0, 1.0, 0.0], clip: None, ops: Rc::new(self.ops) };
        crate::picture::decode(&crate::api::raster(Sheet { w, h, parts: vec![part] }, &self.bins, scale)?)
    }
}

pub fn pixels(d: &[u8]) -> Option<image::RgbaImage> {
    match crate::picture::kind(d) { "emf" => emf(d), "wmf" => wmf(d), _ => None }
}

fn emf(d: &[u8]) -> Option<image::RgbaImage> {
    let h = R(d);
    let bounds = [8, 12, 16, 20].map(|i| h.i32(i));
    let frame = [24, 28, 32, 36].map(|i| h.i32(i));
    let (dev, mm) = ((h.i32(72), h.i32(76)), (h.i32(80), h.i32(84)));
    let dots = (if mm.0 > 0.0 { dev.0 / mm.0 } else { 3.78 }, if mm.1 > 0.0 { dev.1 / mm.1 } else { 3.78 });
    // The frame is in hundredths of a millimetre; without one the edges of what was drawn will do.
    let (from, size) = if frame[2] > frame[0] && frame[3] > frame[1] {
        ((frame[0] / 100.0 * dots.0, frame[1] / 100.0 * dots.1), ((frame[2] - frame[0]) / 100.0 * dots.0, (frame[3] - frame[1]) / 100.0 * dots.1))
    } else {
        ((bounds[0], bounds[1]), (bounds[2] - bounds[0] + 1.0, bounds[3] - bounds[1] + 1.0))
    };
    let k = (7200.0 / 25.4 / dots.0, 7200.0 / 25.4 / dots.1);
    let mut g = Play::new(from, k);
    g.s.fixed = Some(1.0);
    let mut i = h.u32(4) as usize;
    while let Some(head) = d.get(i..i + 8) {
        let (kind, n) = (R(head).u32(0), R(head).u32(4) as usize);
        if n < 8 || kind == 14 { break }
        let Some(rec) = d.get(i..(i + n).min(d.len())) else { break };
        emf_one(&mut g, kind, &R(rec));
        i += n;
    }
    g.done(size.0 * k.0, size.1 * k.1)
}
fn emf_one(g: &mut Play, kind: u32, r: &R) {
    let p = |i: usize| (r.i32(i), r.i32(i + 4));
    let b = |i: usize| [r.i32(i), r.i32(i + 4), r.i32(i + 8), r.i32(i + 12)];
    // The points of a line: wide or narrow numbers.
    let list = |n: usize, at: usize, wide: bool| -> Vec<P> { (0..n.min(r.0.len())).map(|k| if wide { (r.i32(at + k * 8), r.i32(at + k * 8 + 4)) } else { (r.i16(at + k * 4), r.i16(at + k * 4 + 2)) }).collect() };
    let wide = kind < 85;
    match kind {
        2..=6 | 85..=89 => {
            let v = list(r.u32(24) as usize, 28, wide);
            match kind {
                2 | 85 => g.draw(vec![(bent(&v), false)], false),
                3 | 86 => g.draw(vec![(v, true)], true),
                4 | 87 => g.draw(vec![(v, false)], false),
                5 | 88 => { let at = g.s.at; let all: Vec<P> = std::iter::once(at).chain(v).collect(); g.on(bent(&all).split_off(1)) }
                _ => g.on(v),
            }
        }
        7 | 8 | 90 | 91 => {
            let (n, total) = (r.u32(24) as usize, r.u32(28) as usize);
            if n > r.0.len() { return }
            let all = list(total, 32 + n * 4, wide);
            let mut at = 0usize;
            let close = matches!(kind, 8 | 91);
            let s = (0..n).map(|k| { let m = r.u32(32 + k * 4) as usize; let v = all.get(at..at.saturating_add(m).min(all.len())).unwrap_or(&[]).to_vec(); at = (at + m).min(all.len()); (v, close) }).collect();
            g.draw(s, close);
        }
        9 => { g.s.window[2] = r.i32(8); g.s.window[3] = r.i32(12) }
        10 => { g.s.window[0] = r.i32(8); g.s.window[1] = r.i32(12) }
        11 => { g.s.view[2] = r.i32(8); g.s.view[3] = r.i32(12) }
        12 => { g.s.view[0] = r.i32(8); g.s.view[1] = r.i32(12) }
        17 => {
            // Units of the device for a tenth and a hundredth of a millimetre, inches, twentieths of a point.
            let mm = 7200.0 / 25.4 / g.k.0;
            g.s.fixed = match r.u32(8) { 2 => Some(mm / 10.0), 3 => Some(mm / 100.0), 4 => Some(mm * 0.254), 5 => Some(mm * 0.0254), 6 => Some(mm * 25.4 / 1440.0), 7 | 8 => None, _ => Some(1.0) };
        }
        18 => g.s.back = (r.u32(8) == 2).then_some(g.s.back_color),
        22 => g.s.align = r.u32(8),
        24 => g.s.ink = r.color(8),
        25 => { g.s.back_color = r.color(8); if g.s.back.is_some() { g.s.back = Some(g.s.back_color) } }
        27 => { g.s.at = p(8); if let Some(x) = &mut g.path { x.push((vec![(r.i32(8), r.i32(12))], false)) } }
        33 => { let s = g.s.clone(); if g.stack.len() < 1000 { g.stack.push(s) } }
        34 => g.restore(r.i32(8)),
        35 => g.s.world = [8, 12, 16, 20, 24, 28].map(|i| r.f32(i)),
        36 => {
            let (n, w) = ([8, 12, 16, 20, 24, 28].map(|i| r.f32(i)), g.s.world);
            let mul = |a: [f64; 6], b: [f64; 6]| [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
            g.s.world = match r.u32(32) { 1 => [1.0, 0.0, 0.0, 1.0, 0.0, 0.0], 2 => mul(n, w), 3 => mul(w, n), _ => n };
        }
        37 => { let n = r.u32(8); if n & 0x8000_0000 != 0 { g.stock(n & 0xFF) } else if let Some(Some(t)) = g.tools.get(n as usize).cloned() { g.select(t) } }
        38 => g.keep(r.u32(8) as usize, Tool::Pen((r.u32(12) & 15 != 5).then(|| r.color(24)), r.i32(16), dashes(r.u32(12)))),
        39 => g.keep(r.u32(8) as usize, Tool::Brush((r.u32(12) != 1).then(|| r.color(16)))),
        40 => if let Some(t) = g.tools.get_mut(r.u32(8) as usize) { *t = None },
        42 => { let e = b(8); g.draw(vec![(arc(e, (e[2], (e[1] + e[3]) / 2.0), (e[2], (e[1] + e[3]) / 2.0)), true)], true) }
        43 => g.draw(vec![(boxed(b(8), (0.0, 0.0)), true)], true),
        44 => g.draw(vec![(boxed(b(8), p(24)), true)], true),
        45 => g.draw(vec![(arc(b(8), p(24), p(32)), false)], false),
        46 => g.draw(vec![(arc(b(8), p(24), p(32)), true)], true),
        47 => { let e = b(8); let mut v = arc(e, p(24), p(32)); v.push(((e[0] + e[2]) / 2.0, (e[1] + e[3]) / 2.0)); g.draw(vec![(v, true)], true) }
        54 => g.on(vec![p(8)]),
        55 => g.on(arc(b(8), p(24), p(32))),
        59 => g.path = Some(vec![]),
        61 => if let Some(l) = g.path.as_mut().and_then(|p| p.last_mut()) { l.1 = true },
        62..=64 => if let Some(mut s) = g.path.take() {
            if kind != 64 { s.iter_mut().for_each(|l| l.1 = true) }
            g.put(&s, kind != 64, kind != 62);
        },
        67 | 68 => g.path = None,
        76 | 81 => {
            let at = if kind == 81 { [48, 52, 56, 60] } else { [84, 88, 92, 96] }.map(|i| r.u32(i) as usize);
            let to = if kind == 81 { [r.i32(24), r.i32(28), r.i32(72), r.i32(76)] } else { [r.i32(24), r.i32(28), r.i32(32), r.i32(36)] };
            let part = if kind == 81 { [r.i32(32), r.i32(36), r.i32(40), r.i32(44)] } else { [r.i32(44), r.i32(48), 0.0, 0.0] };
            if at[1] == 0 {
                // Nothing but a brush: a filled box.
                if kind == 76 && r.u32(40) == 0x00F0_0021 { let pen = std::mem::replace(&mut g.s.pen.0, None); g.draw(vec![(boxed([to[0], to[1], to[0] + to[2], to[1] + to[3]], (0.0, 0.0)), true)], true); g.s.pen.0 = pen }
                return;
            }
            if let (Some(i), Some(x)) = (r.0.get(at[0]..at[0].saturating_add(at[1])), r.0.get(at[2]..at[2].saturating_add(at[3]).min(r.0.len()))) { g.image(to, part, i, x) }
        }
        82 => g.keep(r.u32(8) as usize, Tool::Font(r.i32(12), r.i32(20), r.u32(28) >= 600, r.0.get(32).is_some_and(|b| *b != 0), r.wide(40, 32))),
        83 | 84 => {
            let (n, at, dx) = (r.u32(44) as usize, r.u32(48) as usize, r.u32(72) as usize);
            if n > r.0.len() { return }
            let s = if kind == 84 { r.wide(at, n) } else { r.narrow(at, n) };
            let dx: Vec<f64> = if dx > 0 { (0..n).map(|i| r.i32(dx + i * 4)).collect() } else { vec![] };
            if r.u32(52) & 2 != 0 { let c = Some(g.s.back_color); let was = std::mem::replace(&mut g.s.brush, c); let s = vec![(boxed(b(56), (0.0, 0.0)), true)]; g.put(&s, true, false); g.s.brush = was }
            g.text(p(36), &s, &dx);
        }
        94 | 93 => g.keep(r.u32(8) as usize, Tool::Brush(Some(0x80_8080))),
        95 => g.keep(r.u32(8) as usize, Tool::Pen((r.u32(28) & 15 != 5).then(|| r.color(40)), r.u32(32) as f64, dashes(r.u32(28)))),
        _ => {}
    }
}

fn wmf(d: &[u8]) -> Option<image::RgbaImage> {
    let h = R(d);
    let placed = h.u32(0) == 0x9AC6_CDD7;
    let start = if placed { 22 } else { 0 } + 18;
    let each = |f: &mut dyn FnMut(u32, &R)| {
        let mut i = start;
        while i + 6 <= d.len() {
            let n = (R(d).u32(i) as usize).saturating_mul(2);
            let f_ = R(d).u16(i + 4);
            if n < 6 || f_ == 0 { break }
            f(f_, &R(&d[i + 6..i.saturating_add(n).min(d.len())]));
            i = i.saturating_add(n);
        }
    };
    // The size: as the file says, else the window that is set first.
    let mut win = [0.0, 0.0, 0.0, 0.0];
    each(&mut |k, r| match k { 0x20B if win[2] == 0.0 => { win[0] = r.i16(2); win[1] = r.i16(0) } 0x20C if win[2] == 0.0 => { win[2] = r.i16(2); win[3] = r.i16(0) } _ => {} });
    let (w, t) = if placed {
        let inch = h.u16(14).max(1) as f64;
        (((h.i16(10) - h.i16(6)).abs() / inch * 7200.0, (h.i16(12) - h.i16(8)).abs() / inch * 7200.0), [h.i16(6), h.i16(8), h.i16(10) - h.i16(6), h.i16(12) - h.i16(8)])
    } else {
        ((win[2].abs() * 7200.0 / 1440.0, win[3].abs() * 7200.0 / 1440.0), win)
    };
    if w.0 < 1.0 || w.1 < 1.0 { return None }
    // The window, whatever it is, fills the sheet.
    let mut g = Play::new((0.0, 0.0), (1.0, 1.0));
    g.s.view = [0.0, 0.0, w.0, w.1];
    g.s.window = if win[2] != 0.0 { win } else { t };
    each(&mut |k, r| wmf_one(&mut g, k, r));
    g.done(w.0, w.1)
}
fn wmf_one(g: &mut Play, kind: u32, r: &R) {
    let v = |i: usize| r.i16(i * 2);
    // Numbers come backwards: a box is bottom, right, top, left.
    let b = |i: usize| [v(i + 3), v(i + 2), v(i + 1), v(i)];
    let list = |n: usize, at: usize| -> Vec<P> { (0..n.min(r.0.len())).map(|k| (r.i16(at + k * 4), r.i16(at + k * 4 + 2))).collect() };
    let free = |g: &Play| g.tools.iter().position(|t| t.is_none()).unwrap_or(g.tools.len());
    match kind {
        0x20B => { g.s.window[0] = v(1); g.s.window[1] = v(0) }
        0x20C => { g.s.window[2] = v(1); g.s.window[3] = v(0) }
        0x102 => g.s.back = (r.u16(0) == 2).then_some(g.s.back_color),
        0x201 => { g.s.back_color = r.color(0); if g.s.back.is_some() { g.s.back = Some(g.s.back_color) } }
        0x209 => g.s.ink = r.color(0),
        0x12E => g.s.align = r.u16(0),
        0x01E => { let s = g.s.clone(); if g.stack.len() < 1000 { g.stack.push(s) } }
        0x127 => g.restore(v(0)),
        0x214 => g.s.at = (v(1), v(0)),
        0x213 => g.on(vec![(v(1), v(0))]),
        0x324 => g.draw(vec![(list(r.u16(0) as usize, 2), true)], true),
        0x325 => g.draw(vec![(list(r.u16(0) as usize, 2), false)], false),
        0x538 => {
            let n = r.u16(0) as usize;
            let mut at = 2 + n * 2;
            let s = (0..n).map(|k| { let m = r.u16(2 + k * 2) as usize; let l = list(m, at); at += m * 4; (l, true) }).collect();
            g.draw(s, true);
        }
        0x41B => g.draw(vec![(boxed(b(0), (0.0, 0.0)), true)], true),
        0x61C => g.draw(vec![(boxed(b(2), (v(1), v(0))), true)], true),
        0x418 => { let e = b(0); let p = (e[2].max(e[0]), (e[1] + e[3]) / 2.0); g.draw(vec![(arc(e, p, p), true)], true) }
        0x817 | 0x81A | 0x830 => {
            let e = b(4);
            let mut l = arc(e, (v(3), v(2)), (v(1), v(0)));
            if kind == 0x81A { l.push(((e[0] + e[2]) / 2.0, (e[1] + e[3]) / 2.0)) }
            g.draw(vec![(l, kind != 0x817)], kind != 0x817);
        }
        0x2FA => { let n = free(g); g.keep(n, Tool::Pen((r.u16(0) & 15 != 5).then(|| r.color(6)), v(1), dashes(r.u16(0)))) }
        0x2FC => { let n = free(g); g.keep(n, Tool::Brush((r.u16(0) != 1).then(|| r.color(2)))) }
        0x2FB => { let n = free(g); g.keep(n, Tool::Font(v(0), v(2), r.u16(8) >= 600, r.0.get(10).is_some_and(|x| *x != 0), r.narrow(18, 32))) }
        0x142 | 0x1F9 => { let n = free(g); g.keep(n, Tool::Brush(Some(0x80_8080))) }
        0x0F7 | 0x6FF => { let n = free(g); g.keep(n, Tool::Other) }
        0x12D => if let Some(Some(t)) = g.tools.get(r.u16(0) as usize).cloned() { g.select(t) },
        0x1F0 => if let Some(t) = g.tools.get_mut(r.u16(0) as usize) { *t = None },
        0x521 => { let n = r.u16(0) as usize; let at = 1 + n.div_ceil(2); let s = r.narrow(2, n); g.text((v(at + 1), v(at)), &s, &[]) }
        0xA32 => {
            let (n, o) = (r.u16(4) as usize, r.u16(6));
            let at = if o & 6 != 0 { 16 } else { 8 };
            if o & 2 != 0 { let c = Some(g.s.back_color); let was = std::mem::replace(&mut g.s.brush, c); let s = vec![(boxed([v(4), v(5), v(6), v(7)], (0.0, 0.0)), true)]; g.put(&s, true, false); g.s.brush = was }
            let s = r.narrow(at, n);
            // Widths belong to bytes: a letter of two has two.
            let from = at + n.div_ceil(2) * 2;
            let mut dx = vec![];
            if from + n * 2 <= r.0.len() { let mut i = 0; for c in s.chars() { let m = if (c as u32) < 128 { 1 } else { 2 }; dx.push((0..m).map(|k| r.i16(from + (i + k) * 2)).sum()); i += m } }
            g.text((v(1), v(0)), &s, &dx);
        }
        0xF43 | 0xB41 | 0x940 => {
            let (dib, to, part) = match kind {
                0xF43 => (22, [v(10), v(9), v(8), v(7)], [v(6), v(5), v(4), v(3)]),
                0xB41 => (20, [v(9), v(8), v(7), v(6)], [v(5), v(4), v(3), v(2)]),
                _ => (16, [v(7), v(6), v(5), v(4)], [v(3), v(2), 0.0, 0.0]),
            };
            let Some(x) = r.0.get(dib..).filter(|x| x.len() > 40) else { return };
            let n = head_size(x).min(x.len());
            g.image(to, part, &x[..n], &x[n..]);
        }
        _ => {}
    }
}
