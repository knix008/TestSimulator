//! What RENDER paints with: pictures seen through transforms and filters, gradients, and the coverage of
//! anti-aliased shapes.
use crate::blend::{self, Cover};
use crate::region::Rect;
use crate::render::Kind;
use crate::surface::Surface;

#[derive(Clone)]
pub enum Filter {
    Nearest,
    Bilinear,
    Convolution(i32, i32, Vec<f64>),
}

/// The pixels of a drawable inside its surface.
pub struct View<'a> {
    pub s: &'a Surface,
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub kind: Kind,
    pub repeat: u8,
}

fn wrap(v: i32, n: i32, repeat: u8) -> Option<i32> {
    match repeat {
        _ if v >= 0 && v < n => Some(v),
        0 => None,
        1 => Some(v.rem_euclid(n)),
        2 => Some(v.clamp(0, n - 1)),
        _ => {
            let m = v.rem_euclid(2 * n);
            Some(if m < n { m } else { 2 * n - 1 - m })
        }
    }
}

/// A point of the destination (the middle of a pixel) in the picture.
fn look(m: &[f64; 9], x: i32, y: i32) -> (f64, f64) {
    let (x, y) = (x as f64 + 0.5, y as f64 + 0.5);
    let w = m[6] * x + m[7] * y + m[8];
    let w = if w == 0.0 { 1.0 } else { w };
    ((m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w)
}

impl View<'_> {
    #[inline]
    fn get(&self, x: i32, y: i32) -> u32 {
        let (Some(x), Some(y)) = (wrap(x, self.w, self.repeat), wrap(y, self.h, self.repeat)) else { return 0 };
        let (x, y) = (x + self.x, y + self.y);
        if x < 0 || y < 0 || x >= self.s.w || y >= self.s.h {
            return 0;
        }
        blend::decode(self.kind, self.s.get(x, y))
    }

    pub fn sample(&self, r: Rect, m: Option<&[f64; 9]>, filter: &Filter) -> Cover {
        if (self.w, self.h) == (1, 1) && self.repeat != 0 {
            return Cover::One(self.get(0, 0));
        }
        let mut r = r;
        let mut m = m;
        // Moved by whole pixels only: no transform at all.
        if let Some(t) = m {
            if t[..2] == [1.0, 0.0] && t[3..5] == [0.0, 1.0] && t[6..] == [0.0, 0.0, 1.0] && t[2].fract() == 0.0 && t[5].fract() == 0.0 && !matches!(filter, Filter::Convolution(..)) {
                r = r.at(t[2] as i32, t[5] as i32);
                m = None;
            }
        }
        let mut out = vec![0u32; (r.w * r.h) as usize];
        if let (None, Filter::Nearest | Filter::Bilinear) = (m, filter) {
            let all = Rect::new(0, 0, self.w, self.h).and(&self.s.bounds().at(-self.x, -self.y));
            let c = r.and(&all);
            if self.repeat == 0 || c == r {
                for y in c.y..c.b() {
                    let from = &self.s.px[((y + self.y) * self.s.w + c.x + self.x) as usize..][..c.w as usize];
                    let to = &mut out[((y - r.y) * r.w + c.x - r.x) as usize..][..c.w as usize];
                    blend::decode_row(self.kind, from, to);
                }
            } else {
                for (i, o) in out.iter_mut().enumerate() {
                    *o = self.get(r.x + i as i32 % r.w, r.y + i as i32 / r.w);
                }
            }
            return Cover::Map(out);
        }
        let same = [1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0];
        let m = m.unwrap_or(&same);
        // Coordinates are 16.16 numbers in the protocol: half a unit keeps edges where they belong.
        const E: f64 = 1.0 / 131072.0;
        for (i, o) in out.iter_mut().enumerate() {
            let (x, y) = look(m, r.x + i as i32 % r.w, r.y + i as i32 / r.w);
            *o = match filter {
                Filter::Nearest => self.get((x - E).floor() as i32, (y - E).floor() as i32),
                Filter::Bilinear => {
                    let (x, y) = (x - 0.5, y - 0.5);
                    let (fx, fy) = (x.floor(), y.floor());
                    let (wx, wy) = (((x - fx) * 256.0) as u32, ((y - fy) * 256.0) as u32);
                    let (x, y) = (fx as i32, fy as i32);
                    let p = [self.get(x, y), self.get(x + 1, y), self.get(x, y + 1), self.get(x + 1, y + 1)];
                    let w = [(256 - wx) * (256 - wy), wx * (256 - wy), (256 - wx) * wy, wx * wy];
                    if p[0] == p[1] && p[0] == p[2] && p[0] == p[3] {
                        p[0]
                    } else {
                        [24, 16, 8, 0].iter().fold(0, |a, s| a | (p.iter().zip(w).map(|(p, w)| (p >> s & 255) * w).sum::<u32>() + 0x8000 >> 16) << s)
                    }
                }
                Filter::Convolution(w, h, k) => {
                    let (x0, y0) = ((x - E - (*w - 1) as f64 / 2.0).floor() as i32, (y - E - (*h - 1) as f64 / 2.0).floor() as i32);
                    let mut sum = [0f64; 4];
                    for (j, k) in k.iter().take((w * h) as usize).enumerate().filter(|k| *k.1 != 0.0) {
                        let p = self.get(x0 + j as i32 % w, y0 + j as i32 / w);
                        sum.iter_mut().zip([24, 16, 8, 0]).for_each(|(v, s)| *v += (p >> s & 255) as f64 * k);
                    }
                    sum.iter().fold(0, |a, v| a << 8 | (v + 0.5).clamp(0.0, 255.0) as u32)
                }
            };
        }
        Cover::Map(out)
    }
}

// ---------------------------------------------------------------- gradients

enum Form {
    Linear([f64; 4]),
    /// Centre and radius of the inner and the outer circle.
    Radial([f64; 6]),
    Conical([f64; 3]),
}

pub struct Gradient {
    form: Form,
    stops: Vec<(f64, [f64; 4])>,
}

impl Gradient {
    pub fn new(v: &[f64], stops: Vec<(f64, [f64; 4])>) -> Self {
        let form = match v {
            [a, b, c, d] => Form::Linear([*a, *b, *c, *d]),
            // In the protocol the two radii come last.
            [ax, ay, bx, by, ar, br] => Form::Radial([*ax, *ay, *ar, *bx, *by, *br]),
            _ => Form::Conical([v[0], v[1], v[2].to_radians()]),
        };
        Gradient { form, stops }
    }

    fn color(&self, t: f64, repeat: u8) -> u32 {
        let t = match repeat {
            0 if !(0.0..=1.0).contains(&t) => return 0,
            1 => t - t.floor(),
            3 => {
                let u = t.rem_euclid(2.0);
                if u > 1.0 { 2.0 - u } else { u }
            }
            _ => t.clamp(0.0, 1.0),
        };
        let (first, last) = (&self.stops[0], self.stops.last().unwrap());
        let c = if t < first.0 {
            // Before the first stop: a repeating pattern comes from the last one.
            if repeat == 0 { return 0 } else { first.1 }
        } else if t >= last.0 {
            if repeat == 0 && t > last.0 { return 0 } else { last.1 }
        } else {
            let i = self.stops.iter().rposition(|s| s.0 <= t).unwrap_or(0);
            let (a, b) = (&self.stops[i], &self.stops[i + 1]);
            let f = if b.0 > a.0 { (t - a.0) / (b.0 - a.0) } else { 0.0 };
            std::array::from_fn(|k| a.1[k] + (b.1[k] - a.1[k]) * f)
        };
        let part = |v: f64| (v * 255.0 + 0.5) as u32;
        part(c[3]) << 24 | part(c[0] * c[3]) << 16 | part(c[1] * c[3]) << 8 | part(c[2] * c[3])
    }

    fn place(&self, x: f64, y: f64, repeat: u8) -> Option<f64> {
        match self.form {
            Form::Linear([ax, ay, bx, by]) => {
                let (dx, dy) = (bx - ax, by - ay);
                let l = dx * dx + dy * dy;
                (l > 0.0).then(|| ((x - ax) * dx + (y - ay) * dy) / l)
            }
            Form::Radial([ax, ay, ar, bx, by, br]) => {
                let (dx, dy, dr, px, py) = (bx - ax, by - ay, br - ar, x - ax, y - ay);
                let (a, b, c) = (dx * dx + dy * dy - dr * dr, px * dx + py * dy + ar * dr, px * px + py * py - ar * ar);
                let good = |t: f64| ar + t * dr >= 0.0 && (repeat != 0 || (0.0..=1.0).contains(&t));
                if a.abs() < 1e-9 {
                    return (b != 0.0).then(|| c / (2.0 * b)).filter(|t| good(*t));
                }
                let d = b * b - a * c;
                if d < 0.0 {
                    return None;
                }
                let (t0, t1) = ((b + d.sqrt()) / a, (b - d.sqrt()) / a);
                [t0.max(t1), t0.min(t1)].into_iter().find(|t| good(*t))
            }
            Form::Conical([cx, cy, angle]) => Some(1.0 - ((y - cy).atan2(x - cx) + angle).rem_euclid(std::f64::consts::TAU) / std::f64::consts::TAU),
        }
    }

    pub fn fill(&self, r: Rect, m: Option<&[f64; 9]>, repeat: u8) -> Vec<u32> {
        let mut out = Vec::with_capacity((r.w * r.h) as usize);
        for y in r.y..r.b() {
            for x in r.x..r.r() {
                let (px, py) = m.map_or((x as f64 + 0.5, y as f64 + 0.5), |m| look(m, x, y));
                out.push(self.place(px, py, repeat).map_or(0, |t| self.color(t, repeat)));
            }
        }
        out
    }
}

// ---------------------------------------------------------------- anti-aliased shapes

type P = (f64, f64);

/// Everything between two lines, from `top` to `bottom`.
#[derive(Clone)]
pub struct Shape {
    top: f64,
    bottom: f64,
    left: (P, P),
    right: (P, P),
}

/// The samples of a pixel: 15 rows of 17, so that all together are 255.
const ROWS: i32 = 15;
const COLS: f64 = 17.0;

impl Shape {
    pub fn trapezoid(top: f64, bottom: f64, l1: P, l2: P, r1: P, r2: P) -> Self {
        Shape { top, bottom, left: (l1, l2), right: (r1, r2) }
    }
    pub fn triangle(a: P, b: P, c: P) -> Vec<Shape> {
        let mut v = [a, b, c];
        v.sort_by(|p, q| (p.1, p.0).partial_cmp(&(q.1, q.0)).unwrap_or(std::cmp::Ordering::Equal));
        let [a, b, c] = v;
        // Which side of the long edge the middle corner is on.
        let on_right = (b.0 - a.0) * (c.1 - a.1) - (b.1 - a.1) * (c.0 - a.0) > 0.0;
        let part = |p: P, q: P| if on_right { Self::trapezoid(p.1, q.1, a, c, p, q) } else { Self::trapezoid(p.1, q.1, p, q, a, c) };
        [part(a, b), part(b, c)].into_iter().filter(|s| s.bottom > s.top).collect()
    }
    fn x(line: &(P, P), y: f64) -> f64 {
        let ((ax, ay), (bx, by)) = *line;
        if by == ay { ax } else { ax + (y - ay) * (bx - ax) / (by - ay) }
    }
    pub fn bounds(&self) -> Rect {
        if self.bottom <= self.top {
            return Rect::default();
        }
        let xs = [Self::x(&self.left, self.top), Self::x(&self.left, self.bottom), Self::x(&self.right, self.top), Self::x(&self.right, self.bottom)];
        let (l, r) = xs.iter().fold((f64::MAX, f64::MIN), |a, x| (a.0.min(*x), a.1.max(*x)));
        let edge = |v: f64| v.clamp(-40000.0, 40000.0);
        let (x, y) = (edge(l.floor()) as i32, edge(self.top.floor()) as i32);
        Rect::new(x, y, edge(r.ceil()) as i32 - x, edge(self.bottom.ceil()) as i32 - y)
    }

    /// Adds its coverage to a buffer. Shapes that share an edge neither overlap nor leave a gap there.
    pub fn cover(&self, out: &mut [u8], r: &Rect, sharp: bool) {
        let rows = if sharp { 1 } else { ROWS };
        let c = self.bounds().and(r);
        for y in c.y..c.b() {
            let line = &mut out[((y - r.y) * r.w) as usize..][..r.w as usize];
            for k in 0..rows {
                let at = y as f64 + (k as f64 + 0.5) / rows as f64;
                if at < self.top || at >= self.bottom {
                    continue;
                }
                let lim = |v: f64| (v - r.x as f64).clamp(0.0, r.w as f64);
                let (l, t) = (lim(Self::x(&self.left, at)), lim(Self::x(&self.right, at)));
                if sharp {
                    let (a, b) = ((l - 0.5).ceil().max(0.0) as usize, (t - 0.5).ceil().max(0.0) as usize);
                    if a < b {
                        line[a..b].fill(255);
                    }
                    continue;
                }
                // Positions in samples: every sample sits in the middle of its part.
                let (a, b) = ((l * COLS - 0.5).ceil().max(0.0) as i32, (t * COLS - 0.5).ceil().max(0.0) as i32);
                if a >= b {
                    continue;
                }
                let n = COLS as i32;
                let (pa, pb) = ((a / n) as usize, (b / n) as usize);
                let mut put = |i: usize, v: i32| {
                    if v > 0 && i < line.len() {
                        line[i] = line[i].saturating_add(v as u8);
                    }
                };
                if pa == pb {
                    put(pa, b - a);
                } else {
                    put(pa, n - a % n);
                    (pa + 1..pb).for_each(|i| put(i, n));
                    put(pb, b % n);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn neighbours_fill_a_square() {
        let r = Rect::new(0, 0, 10, 10);
        let mut m = vec![0; 100];
        // A square, cut along a slanted line.
        Shape::trapezoid(0.0, 10.0, (0.0, 0.0), (0.0, 10.0), (3.3, 0.0), (7.7, 10.0)).cover(&mut m, &r, false);
        assert!(m.iter().any(|v| *v > 0 && *v < 255));
        Shape::trapezoid(0.0, 10.0, (3.3, 0.0), (7.7, 10.0), (10.0, 0.0), (10.0, 10.0)).cover(&mut m, &r, false);
        assert!(m.iter().all(|v| *v == 255));
        let mut t = vec![0; 100];
        for s in Shape::triangle((0.0, 0.0), (10.0, 0.0), (0.0, 10.0)).into_iter().chain(Shape::triangle((10.0, 0.0), (10.0, 10.0), (0.0, 10.0))) {
            s.cover(&mut t, &r, false);
        }
        assert!(t.iter().all(|v| *v == 255));
    }
    #[test]
    fn gradients() {
        let stops = || vec![(0.0, [1.0, 0.0, 0.0, 1.0]), (1.0, [0.0, 0.0, 1.0, 1.0])];
        let g = Gradient::new(&[0.0, 0.0, 10.0, 0.0], stops());
        let v = g.fill(Rect::new(-1, 0, 12, 1), None, 0);
        assert_eq!((v[0], v[11]), (0, 0));
        assert!(v[1] >> 16 & 255 > 240 && v[10] & 255 > 240);
        assert_eq!(g.fill(Rect::new(-5, 0, 1, 1), None, 2), [0xffff0000]);
        let g = Gradient::new(&[5.0, 5.0, 5.0, 5.0, 0.0, 5.0], stops());
        let v = g.fill(Rect::new(0, 0, 10, 10), None, 0);
        assert_eq!(v[0], 0);
        assert!(v[55] >> 16 & 255 > 200);
    }
}
