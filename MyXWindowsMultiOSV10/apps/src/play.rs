//! To look at and to play: the X, toothed wheels and a solid turning in space, a sliding puzzle, mines.
use crate::draw::{Face, Pix};
use crate::theme::mix;
use crate::ui::{App, In, Look, Out};
use crate::when::{random, seed};
use std::f32::consts::TAU;
use std::time::{Duration, Instant};

fn all() -> Out {
    Out { all: true, ..Default::default() }
}

// ---------------------------------------------------------------- the X

pub struct Logo;

impl Logo {
    fn x(p: &mut Pix, c: u32, back: u32) {
        let (w, h) = p.size();
        let s = w.min(h) * 0.84;
        let at = |x: f32, y: f32| (w / 2.0 + (x - 0.5) * s, h / 2.0 + (y - 0.5) * s);
        // The broad stroke, a gap, and the thin one over it.
        p.poly(&[at(0.0, 0.0), at(0.27, 0.0), at(1.0, 1.0), at(0.73, 1.0)], c);
        p.poly(&[at(0.88, 0.0), at(1.07, 0.0), at(0.15, 1.0), at(-0.04, 1.0)], back);
        p.poly(&[at(0.91, 0.0), at(1.0, 0.0), at(0.09, 1.0), at(0.0, 1.0)], c);
    }
}

impl App for Logo {
    fn look(&self) -> Look {
        Look { title: "X logo".into(), class: "Logo", size: (220, 220), min: (60, 60), step: None, tick: None }
    }
    fn on(&mut self, e: In, pix: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        if !matches!(e, In::Resize) {
            return Out::default();
        }
        let t = pix.t;
        pix.clear(t.surface);
        Self::x(pix, t.accent, t.surface);
        all()
    }
    fn icon(&self, p: &mut Pix) {
        p.clear(0xffffff);
        Self::x(p, 0x1d2433, 0xffffff);
    }
}

// ---------------------------------------------------------------- things in space

type V3 = [f32; 3];

fn turned(v: V3, (ax, ay): (f32, f32)) -> V3 {
    let (x, z) = (v[0] * ay.cos() + v[2] * ay.sin(), v[2] * ay.cos() - v[0] * ay.sin());
    [x, v[1] * ax.cos() - z * ax.sin(), v[1] * ax.sin() + z * ax.cos()]
}
fn cross(a: V3, b: V3) -> V3 {
    [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
}

/// Turns with the mouse, and by itself while it is not held; counts pictures a second.
struct Turn {
    angle: (f32, f32),
    from: Option<(i16, i16)>,
    start: Instant,
    frames: (u32, Instant, f32),
}

impl Turn {
    fn new() -> Self {
        let now = Instant::now();
        Turn { angle: (0.45, -0.5), from: None, start: now, frames: (0, now, 0.0) }
    }
    /// True when the picture must be drawn again.
    fn on(&mut self, e: &In) -> bool {
        match e {
            In::Resize | In::Tick => return true,
            In::Button { n: 1, x, y, down, .. } => self.from = down.then_some((*x, *y)),
            In::Move { x, y, held: true } => {
                if let Some(f) = self.from.replace((*x, *y)) {
                    self.angle.1 += (x - f.0) as f32 * 0.01;
                    self.angle.0 -= (y - f.1) as f32 * 0.01;
                }
            }
            _ => {}
        }
        false
    }
    fn count(&mut self, p: &mut Pix, korean: bool) {
        self.frames.0 += 1;
        let s = self.frames.1.elapsed().as_secs_f32();
        if s >= 1.0 {
            self.frames = (0, Instant::now(), self.frames.0 as f32 / s);
        }
        if self.frames.2 > 0.0 {
            let (h, c) = (p.size().1, p.t.muted);
            p.text(&format!("{:.0} {}", self.frames.2, if korean { "장/초" } else { "pictures/s" }), Face::Text, 13.0, 10.0, h - 10.0, c);
        }
    }
}

/// Faces from far to near, each lit by how far it faces the viewer.
fn solid(p: &mut Pix, mut faces: Vec<(Vec<V3>, u32)>, scale: f32, at: (f32, f32)) {
    faces.sort_by(|a, b| {
        let z = |f: &Vec<V3>| f.iter().map(|v| v[2]).sum::<f32>() / f.len() as f32;
        z(&b.0).total_cmp(&z(&a.0))
    });
    for (f, c) in faces {
        let (a, b) = ([f[1][0] - f[0][0], f[1][1] - f[0][1], f[1][2] - f[0][2]], [f[2][0] - f[0][0], f[2][1] - f[0][1], f[2][2] - f[0][2]]);
        let n = cross(a, b);
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-6);
        let light = ((n[0] * 0.35 + n[1] * 0.5 + n[2] * 0.8) / len).abs().min(1.0);
        let c = if light < 0.6 { mix(0x000000, c, 0.35 + light) } else { mix(c, 0xffffff, (light - 0.6) * 0.7) };
        let flat: Vec<(f32, f32)> = f.iter().map(|v| (at.0 + v[0] * scale * 12.0 / (12.0 + v[2]), at.1 + v[1] * scale * 12.0 / (12.0 + v[2]))).collect();
        p.poly(&flat, c);
    }
}

pub struct Gears(bool, Turn);

impl Gears {
    pub fn new(korean: bool) -> Self {
        Gears(korean, Turn::new())
    }
    /// A wheel with `teeth` teeth of radius `r` around (x, y).
    fn wheel(out: &mut Vec<(Vec<V3>, u32)>, view: (f32, f32), (x, y): (f32, f32), teeth: usize, r: f32, angle: f32, c: u32) {
        let step = TAU / teeth as f32;
        let p = |a: f32, d: f32, z: f32| turned([x + a.cos() * d, y + a.sin() * d, z], view);
        let (inner, root, tip, z) = (r * 0.35, r - 0.17, r + 0.17, 0.3);
        for i in 0..teeth {
            let a = angle + i as f32 * step;
            let edge = [(a - step * 0.5, root), (a - step * 0.28, root), (a - step * 0.13, tip), (a + step * 0.13, tip), (a + step * 0.28, root), (a + step * 0.5, root)];
            for side in [z, -z] {
                out.push((vec![p(a - step * 0.5, inner, side), p(edge[0].0, root, side), p(edge[1].0, root, side), p(edge[4].0, root, side), p(edge[5].0, root, side), p(a + step * 0.5, inner, side)], c));
                out.push((edge[1..5].iter().map(|(a, d)| p(*a, *d, side)).collect(), c));
            }
            for q in edge.windows(2) {
                out.push((vec![p(q[0].0, q[0].1, z), p(q[1].0, q[1].1, z), p(q[1].0, q[1].1, -z), p(q[0].0, q[0].1, -z)], c));
            }
            out.push((vec![p(a - step * 0.5, inner, z), p(a + step * 0.5, inner, z), p(a + step * 0.5, inner, -z), p(a - step * 0.5, inner, -z)], c));
        }
    }
}

impl App for Gears {
    fn look(&self) -> Look {
        Look { title: if self.0 { "3D 톱니바퀴" } else { "3D gears" }.into(), class: "Gears", size: (380, 360), min: (140, 140), step: None, tick: Some(Duration::from_millis(25)) }
    }
    fn on(&mut self, e: In, p: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        if !self.1.on(&e) {
            return Out::default();
        }
        let ((w, h), t) = (p.size(), p.t);
        p.clear(t.bg);
        let (a, view) = (self.1.start.elapsed().as_secs_f32() * 0.9, self.1.angle);
        let mut f = vec![];
        // 20 and 10 teeth on radii 2 and 1, centres 3 apart: the wheels mesh.
        Self::wheel(&mut f, view, (-1.2, 1.0), 20, 2.0, a, 0xd23f31);
        Self::wheel(&mut f, view, (1.8, 1.0), 10, 1.0, -2.0 * a + TAU / 20.0, 0x1e9e58);
        Self::wheel(&mut f, view, (-1.2, -2.0), 10, 1.0, -2.0 * a, 0x3b6cf0);
        solid(p, f, w.min(h) / 8.0, (w / 2.0, h / 2.0));
        self.1.count(p, self.0);
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        let mut f = vec![];
        Self::wheel(&mut f, (0.0, 0.0), (0.0, 0.0), 9, 2.0, 0.2, 0xd23f31);
        solid(p, f, n / 4.6, (n / 2.0, n / 2.0));
    }
}

pub struct Solid(bool, Turn, usize);

impl Solid {
    pub fn new(korean: bool) -> Self {
        Solid(korean, Turn::new(), 2)
    }
    /// The corners of each solid; its faces are found as the planes that have all corners on one side.
    fn faces(kind: usize) -> Vec<Vec<V3>> {
        let g = 1.618_034;
        let mut v: Vec<V3> = vec![];
        let signs = |n: usize| (0..1 << n).map(move |b: i32| move |i: usize| if b >> i & 1 == 1 { -1.0f32 } else { 1.0 });
        match kind {
            0 => v.extend([[1.0, 1.0, 1.0], [1.0, -1.0, -1.0], [-1.0, 1.0, -1.0], [-1.0, -1.0, 1.0]]),
            1 => signs(3).for_each(|s| v.push([s(0), s(1), s(2)])),
            2 => signs(2).for_each(|s| v.extend([[0.0, s(0), s(1) * g], [s(0), s(1) * g, 0.0], [s(1) * g, 0.0, s(0)]])),
            _ => {
                signs(3).for_each(|s| v.push([s(0), s(1), s(2)]));
                signs(2).for_each(|s| v.extend([[0.0, s(0) / g, s(1) * g], [s(0) / g, s(1) * g, 0.0], [s(1) * g, 0.0, s(0) / g]]));
            }
        }
        let size = (v[0].iter().map(|x| x * x).sum::<f32>()).sqrt();
        v.iter_mut().flatten().for_each(|x| *x /= size);
        let dot = |a: V3, b: V3| a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
        let mut planes: Vec<V3> = vec![];
        let mut out = vec![];
        for i in 0..v.len() {
            for j in i + 1..v.len() {
                for k in j + 1..v.len() {
                    let sub = |a: V3, b: V3| [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
                    let mut n = cross(sub(v[j], v[i]), sub(v[k], v[i]));
                    let len = dot(n, n).sqrt();
                    n = n.map(|x| x / len);
                    if dot(n, v[i]) < 0.0 {
                        n = n.map(|x| -x);
                    }
                    let d = dot(n, v[i]);
                    if v.iter().any(|q| dot(n, *q) > d + 1e-3) || planes.iter().any(|q| dot(*q, n) > 0.999) {
                        continue;
                    }
                    planes.push(n);
                    let mut f: Vec<V3> = v.iter().copied().filter(|q| dot(n, *q) > d - 1e-3).collect();
                    // In order around the middle.
                    let u = sub(f[0], n.map(|x| x * d));
                    let w = cross(n, u);
                    f.sort_by(|a, b| dot(*a, w).atan2(dot(*a, u)).total_cmp(&dot(*b, w).atan2(dot(*b, u))));
                    out.push(f);
                }
            }
        }
        out
    }
}

impl App for Solid {
    fn look(&self) -> Look {
        Look { title: if self.0 { "다면체" } else { "Solids" }.into(), class: "Solids", size: (320, 320), min: (120, 120), step: None, tick: Some(Duration::from_millis(25)) }
    }
    fn on(&mut self, e: In, p: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        if matches!(e, In::Key { sym: 0x20, .. } | In::Button { n: 3, down: true, .. }) {
            self.2 = (self.2 + 1) % 4;
        }
        if !self.1.on(&e) {
            return Out::default();
        }
        let ((w, h), t) = (p.size(), p.t);
        p.clear(t.bg);
        let s = self.1.start.elapsed().as_secs_f32();
        let view = (self.1.angle.0 + s * 0.5, self.1.angle.1 + s * 0.7);
        let inks = [t.accent, 0xf07a2a, 0x1e9e58, 0x8a3fe0, 0xf2c11d, 0x18a7b5];
        let faces = Self::faces(self.2).into_iter().enumerate().map(|(i, f)| (f.into_iter().map(|v| turned(v, view)).collect(), inks[i % inks.len()])).collect();
        solid(p, faces, w.min(h) * 0.4, (w / 2.0, h / 2.0));
        self.1.count(p, self.0);
        let hint = if self.0 { "스페이스: 다른 모양" } else { "Space: another one" };
        let wide = p.width(hint, Face::Text, 13.0);
        if w > wide + 100.0 {
            p.text(hint, Face::Text, 13.0, w - 10.0 - wide, h - 10.0, t.muted);
        }
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        let f = Self::faces(1).into_iter().zip([0x3b6cf0, 0xf07a2a, 0x1e9e58].into_iter().cycle()).map(|(f, c)| (f.into_iter().map(|v| turned(v, (0.6, 0.7))).collect(), c)).collect();
        solid(p, f, n * 0.5, (n / 2.0, n / 2.0));
    }
}

// ---------------------------------------------------------------- sliding puzzle

pub struct Puzzle {
    korean: bool,
    /// 0 is the empty place.
    at: [u8; 16],
    moves: u32,
    seed: u32,
}

impl Puzzle {
    pub fn new(korean: bool) -> Self {
        let mut p = Puzzle { korean, at: [0; 16], moves: 0, seed: seed() };
        p.mix_up();
        p
    }
    fn done(&self) -> bool {
        (0..15).all(|i| self.at[i] == i as u8 + 1)
    }
    /// Only by moves that are allowed, so that it can always be solved.
    fn mix_up(&mut self) {
        (0..15).for_each(|i| self.at[i] = i as u8 + 1);
        self.at[15] = 0;
        while self.done() {
            for _ in 0..400 {
                let k = random(&mut self.seed) % 4;
                self.slide(k as usize);
            }
        }
        self.moves = 0;
    }
    /// The piece left (0), above (1), right (2) or below (3) of the empty place moves into it.
    fn slide(&mut self, k: usize) {
        let e = self.at.iter().position(|v| *v == 0).unwrap_or(15);
        let (c, r) = (e % 4, e / 4);
        let from = match k {
            0 if c > 0 => e - 1,
            1 if r > 0 => e - 4,
            2 if c < 3 => e + 1,
            3 if r < 3 => e + 4,
            _ => return,
        };
        self.at.swap(e, from);
        self.moves += 1;
    }
    fn cell(p: &Pix) -> (f32, f32, f32) {
        let (w, h) = p.size();
        let s = ((w - 16.0).min(h - 52.0) / 4.0).floor();
        (((w - s * 4.0) / 2.0).round(), 44.0, s)
    }
}

impl App for Puzzle {
    fn look(&self) -> Look {
        Look { title: if self.korean { "숫자 퍼즐" } else { "Number puzzle" }.into(), class: "Puzzle", size: (320, 356), min: (200, 236), step: None, tick: None }
    }
    fn on(&mut self, e: In, p: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        let ((w, _), t) = (p.size(), p.t);
        let (x0, y0, s) = Self::cell(p);
        let again = (w - 108.0, 8.0, 100.0, 28.0);
        match e {
            In::Resize => {}
            In::Button { n: 1, down: true, x, y, .. } if crate::desk::inside(again, x, y) => self.mix_up(),
            In::Button { n: 1, down: true, x, y, .. } => {
                let (c, r) = (((x as f32 - x0) / s).floor(), ((y as f32 - y0) / s).floor());
                let e = self.at.iter().position(|v| *v == 0).unwrap_or(15);
                let (dc, dr) = (c as i32 - (e % 4) as i32, r as i32 - (e / 4) as i32);
                if !(0.0..4.0).contains(&c) || !(0.0..4.0).contains(&r) || (dc != 0) == (dr != 0) {
                    return Out::default();
                }
                // A whole row or column moves at once.
                for _ in 0..dc.abs().max(dr.abs()) {
                    self.slide(match (dc.signum(), dr.signum()) {
                        (-1, _) => 0,
                        (1, _) => 2,
                        (_, -1) => 1,
                        _ => 3,
                    });
                }
            }
            // An arrow key moves a piece that way.
            In::Key { sym: k @ 0xff51..=0xff54, .. } => self.slide([2, 3, 0, 1][k as usize - 0xff51]),
            _ => return Out::default(),
        }
        p.clear(t.bg);
        let state = match (self.korean, self.done()) {
            (true, true) => format!("{}번 만에 완성!", self.moves),
            (true, false) => format!("{}번 움직임", self.moves),
            (false, true) => format!("Solved in {}!", self.moves),
            (false, false) => format!("{} moves", self.moves),
        };
        p.text(&state, Face::Bold, 16.0, 12.0, 28.0, if self.done() { t.accent } else { t.text });
        p.button(again, if self.korean { "새로 섞기" } else { "Mix again" }, false, true);
        p.round(x0 - 4.0, y0 - 4.0, s * 4.0 + 8.0, s * 4.0 + 8.0, 8.0, t.border);
        for (i, v) in self.at.iter().enumerate().filter(|v| *v.1 != 0) {
            let (x, y) = (x0 + (i % 4) as f32 * s, y0 + (i / 4) as f32 * s);
            let right = *v as usize == i + 1;
            p.round(x + 2.0, y + 2.0, s - 4.0, s - 4.0, 7.0, if right { t.accent } else { t.surface });
            p.centred(&v.to_string(), Face::Bold, s * 0.4, x + s / 2.0, y + s * 0.64, if right { t.accent_text } else { t.text });
        }
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        for i in 0..8 {
            p.round((i % 3) as f32 * n / 3.0 + 0.5, (i / 3) as f32 * n / 3.0 + 0.5, n / 3.0 - 1.0, n / 3.0 - 1.0, n * 0.05, [0x3b6cf0, 0xf07a2a, 0x1e9e58][i % 3]);
        }
    }
}

// ---------------------------------------------------------------- mines

const FIELD: (usize, usize) = (12, 10);
const MINES: usize = 18;

pub struct Mines {
    korean: bool,
    mine: Vec<bool>,
    open: Vec<bool>,
    flag: Vec<bool>,
    lost: bool,
    /// Mines are laid after the first click, away from it.
    laid: bool,
    seed: u32,
}

impl Mines {
    pub fn new(korean: bool) -> Self {
        let none = || vec![false; FIELD.0 * FIELD.1];
        Mines { korean, mine: none(), open: none(), flag: none(), lost: false, laid: false, seed: seed() }
    }
    fn around(i: usize) -> impl Iterator<Item = usize> {
        let (c, r) = ((i % FIELD.0) as i32, (i / FIELD.0) as i32);
        (0..9).filter(|k| *k != 4).map(move |k| (c + k % 3 - 1, r + k / 3 - 1)).filter(|(c, r)| (0..FIELD.0 as i32).contains(c) && (0..FIELD.1 as i32).contains(r)).map(|(c, r)| r as usize * FIELD.0 + c as usize)
    }
    fn count(&self, i: usize) -> usize {
        Self::around(i).filter(|k| self.mine[*k]).count()
    }
    fn won(&self) -> bool {
        self.laid && !self.lost && (0..self.mine.len()).all(|i| self.mine[i] || self.open[i])
    }
    fn dig(&mut self, i: usize) {
        if !self.laid {
            self.laid = true;
            let mut left = MINES;
            while left > 0 {
                let k = random(&mut self.seed) as usize % self.mine.len();
                if k != i && !self.mine[k] && !Self::around(i).any(|a| a == k) {
                    self.mine[k] = true;
                    left -= 1;
                }
            }
        }
        // An open number with all its flags set opens what is left around it.
        let mut todo = if self.open[i] && Self::around(i).filter(|k| self.flag[*k]).count() == self.count(i) { Self::around(i).collect() } else { vec![i] };
        while let Some(i) = todo.pop() {
            if self.open[i] || self.flag[i] {
                continue;
            }
            self.open[i] = true;
            if self.mine[i] {
                self.lost = true;
                return;
            }
            if self.count(i) == 0 {
                todo.extend(Self::around(i));
            }
        }
    }
    fn cell(p: &Pix) -> (f32, f32, f32) {
        let (w, h) = p.size();
        let s = ((w - 12.0) / FIELD.0 as f32).min((h - 50.0) / FIELD.1 as f32).floor().max(4.0);
        (((w - s * FIELD.0 as f32) / 2.0).round(), 44.0, s)
    }
    fn bomb(p: &mut Pix, x: f32, y: f32, r: f32, c: u32) {
        for k in 0..4 {
            let a = k as f32 * TAU / 8.0;
            p.line(&[(x - a.cos() * r * 1.4, y - a.sin() * r * 1.4), (x + a.cos() * r * 1.4, y + a.sin() * r * 1.4)], r * 0.3, c);
        }
        p.oval(x, y, r, r, c);
        p.oval(x - r * 0.3, y - r * 0.3, r * 0.25, r * 0.25, 0xffffff);
    }
    fn mark(p: &mut Pix, x: f32, y: f32, s: f32, pole: u32) {
        p.line(&[(x, y - s * 0.3), (x, y + s * 0.28)], s * 0.08, pole);
        p.poly(&[(x, y - s * 0.32), (x + s * 0.3, y - s * 0.16), (x, y)], 0xe0342c);
    }
}

impl App for Mines {
    fn look(&self) -> Look {
        Look { title: if self.korean { "지뢰 찾기" } else { "Mines" }.into(), class: "Mines", size: (396, 372), min: (220, 220), step: None, tick: None }
    }
    fn on(&mut self, e: In, p: &mut Pix, _: &dyn Fn() -> (i16, i16)) -> Out {
        let ((w, _), t) = (p.size(), p.t);
        let (x0, y0, s) = Self::cell(p);
        let again = (w - 98.0, 8.0, 90.0, 28.0);
        match e {
            In::Resize => {}
            In::Button { n: 1, down: true, x, y, .. } if crate::desk::inside(again, x, y) => *self = Mines::new(self.korean),
            In::Button { n: n @ (1 | 3), down: true, x, y, .. } => {
                let (c, r) = ((x as f32 - x0) / s, (y as f32 - y0) / s);
                if c < 0.0 || r < 0.0 || c >= FIELD.0 as f32 || r >= FIELD.1 as f32 || self.lost || self.won() {
                    return Out::default();
                }
                let i = r as usize * FIELD.0 + c as usize;
                if n == 1 {
                    if !self.flag[i] {
                        self.dig(i);
                    }
                } else if !self.open[i] {
                    self.flag[i] = !self.flag[i];
                }
            }
            _ => return Out::default(),
        }
        p.clear(t.bg);
        let left = MINES as i32 - self.flag.iter().filter(|f| **f).count() as i32;
        let state = match (self.korean, self.lost, self.won()) {
            (true, true, _) => "지뢰를 밟았습니다".into(),
            (true, _, true) => "모두 찾았습니다!".into(),
            (true, ..) => format!("남은 지뢰 {left}"),
            (false, true, _) => "That was a mine".into(),
            (false, _, true) => "All found!".into(),
            (false, ..) => format!("{left} mines left"),
        };
        p.text(&state, Face::Bold, 15.0, 12.0, 28.0, if self.won() { t.accent } else { t.text });
        p.button(again, if self.korean { "새 게임" } else { "New game" }, false, true);
        let inks = if t.dark { [0x82a9ff, 0x7ae08f, 0xff7a70, 0xd992f7, 0xffcf66, 0x6ddbe8, 0xffffff, 0xb0b8c8] } else { [0x2456c8, 0x1e8449, 0xc0392b, 0x7a2fb5, 0x9a6700, 0x0e7c8c, 0x1d2433, 0x667085] };
        for i in 0..self.mine.len() {
            let (x, y) = (x0 + (i % FIELD.0) as f32 * s, y0 + (i / FIELD.0) as f32 * s);
            let seen = self.open[i] || (self.lost && self.mine[i] && !self.flag[i]);
            let back = if self.open[i] && self.mine[i] { 0xe0342c } else if seen { t.surface } else { mix(t.surface, t.accent, 0.3) };
            p.round(x + 1.0, y + 1.0, s - 2.0, s - 2.0, 4.0, back);
            let (cx, cy) = (x + s / 2.0, y + s / 2.0);
            if self.flag[i] && !self.open[i] {
                Self::mark(p, cx - s * 0.08, cy, s, t.text);
            } else if seen && self.mine[i] {
                Self::bomb(p, cx, cy, s * 0.2, if self.open[i] { 0xffffff } else { t.text });
            } else if seen && self.count(i) > 0 {
                p.centred(&self.count(i).to_string(), Face::Bold, s * 0.55, cx, cy + s * 0.2, inks[self.count(i) - 1]);
            }
        }
        all()
    }
    fn icon(&self, p: &mut Pix) {
        let n = p.size().0;
        p.round(0.0, 0.0, n, n, n * 0.14, 0xb9c8f2);
        Self::bomb(p, n / 2.0, n / 2.0, n * 0.26, 0x1d2433);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn solids_have_their_faces() {
        let n = |k| Solid::faces(k).iter().map(|f| f.len()).fold((0, 0), |a, l| (a.0 + 1, a.1.max(l)));
        assert_eq!([n(0), n(1), n(2), n(3)], [(4, 3), (6, 4), (20, 3), (12, 5)]);
    }
    #[test]
    fn the_puzzle_starts_mixed_and_can_be_moved() {
        let mut p = Puzzle::new(false);
        assert!(!p.done() && p.moves == 0);
        let mut v = p.at.to_vec();
        v.sort();
        assert_eq!(v, (0..16).collect::<Vec<u8>>());
        (0..15).for_each(|i| p.at[i] = i as u8 + 1);
        p.at[15] = 0;
        p.slide(0);
        assert_eq!((p.at[14], p.at[15], p.done()), (0, 15, false));
        p.slide(2);
        assert!(p.done());
    }
    #[test]
    fn the_first_dig_is_safe_and_the_game_can_be_won() {
        for start in [0, 59, 119] {
            let mut m = Mines::new(true);
            m.dig(start);
            assert!(!m.lost && m.open[start] && m.mine.iter().filter(|x| **x).count() == MINES);
            for i in 0..m.mine.len() {
                if !m.mine[i] && !m.open[i] {
                    m.dig(i);
                }
            }
            assert!(m.won());
        }
        let mut m = Mines::new(true);
        m.dig(0);
        m.dig(m.mine.iter().position(|x| *x).unwrap());
        assert!(m.lost && !m.won());
    }
}
