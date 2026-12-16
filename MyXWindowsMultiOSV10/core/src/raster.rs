//! Shapes to pixels: lines, polygons and arcs are rasterised into a mask, which is then painted.
use crate::region::Rect;

/// One byte per pixel, limited to the area that can be seen.
pub struct Mask {
    pub r: Rect,
    pub bits: Vec<u8>,
}

impl Mask {
    pub fn new(r: Rect) -> Self {
        let r = if r.empty() { Rect::default() } else { r };
        Mask { bits: vec![0; (r.w * r.h) as usize], r }
    }
    #[inline]
    pub fn set(&mut self, x: i32, y: i32) {
        if self.r.has(x, y) {
            let i = (y - self.r.y) * self.r.w + x - self.r.x;
            self.bits[i as usize] = 1;
        }
    }
    pub fn row(&mut self, y: i32, x0: i32, x1: i32) {
        if y < self.r.y || y >= self.r.b() {
            return;
        }
        let (a, b) = (x0.max(self.r.x), x1.min(self.r.r()));
        if a < b {
            let o = (y - self.r.y) * self.r.w - self.r.x;
            self.bits[(o + a) as usize..(o + b) as usize].fill(1);
        }
    }
    pub fn rect(&mut self, r: &Rect) {
        for y in r.y.max(self.r.y)..r.b().min(self.r.b()) {
            self.row(y, r.x, r.r());
        }
    }
}

pub type Pt = (f64, f64);

/// Fills a polygon. A pixel belongs to it when its centre (whole coordinates) is inside;
/// centres on a left or top edge are in, on a right or bottom edge out.
pub fn polygon(m: &mut Mask, pts: &[Pt], winding: bool) {
    if pts.len() < 3 {
        return;
    }
    let mut edges: Vec<(f64, f64, f64, f64, i32)> = Vec::with_capacity(pts.len());
    for i in 0..pts.len() {
        let (a, b) = (pts[i], pts[(i + 1) % pts.len()]);
        if a.1 == b.1 {
            continue;
        }
        let (t, u, d) = if a.1 < b.1 { (a, b, 1) } else { (b, a, -1) };
        edges.push((t.1, u.1, t.0, (u.0 - t.0) / (u.1 - t.1), d));
    }
    edges.sort_by(|a, b| a.0.total_cmp(&b.0));
    let Some(first) = edges.first() else { return };
    let bottom = edges.iter().fold(f64::MIN, |a, e| a.max(e.1));
    let y0 = (first.0.ceil() as i32).max(m.r.y);
    let y1 = (bottom.ceil() as i32).min(m.r.b());
    let mut xs: Vec<(f64, i32)> = Vec::new();
    let mut active: Vec<usize> = Vec::new();
    let mut next = 0;
    for y in y0..y1 {
        let fy = y as f64;
        while next < edges.len() && edges[next].0 <= fy {
            active.push(next);
            next += 1;
        }
        active.retain(|i| edges[*i].1 > fy);
        xs.clear();
        xs.extend(active.iter().map(|i| {
            let e = &edges[*i];
            (e.2 + (fy - e.0) * e.3, e.4)
        }));
        xs.sort_by(|a, b| a.0.total_cmp(&b.0));
        let mut n = 0;
        for i in 0..xs.len() {
            let was = if winding { n != 0 } else { i % 2 == 1 };
            if was {
                m.row(y, snap(xs[i - 1].0), snap(xs[i].0));
            }
            n += xs[i].1;
        }
    }
}

/// `ceil` that forgives the rounding noise of calculated edges.
fn snap(v: f64) -> i32 {
    (v - 1e-6).ceil() as i32
}

/// The state of a dash pattern along a path.
#[derive(Clone)]
pub struct Dash {
    pub list: Vec<u8>,
    i: usize,
    left: f64,
}

impl Dash {
    pub fn new(list: &[u8], offset: u32) -> Self {
        let mut d = Dash { list: list.to_vec(), i: 0, left: list[0] as f64 };
        let total: u32 = list.iter().map(|v| *v as u32).sum::<u32>() * if list.len() % 2 == 1 { 2 } else { 1 };
        d.step(f64::from(offset % total.max(1)));
        d
    }
    fn step(&mut self, mut n: f64) {
        while n >= self.left {
            n -= self.left;
            self.i += 1;
            self.left = self.list[self.i % self.list.len()].max(1) as f64;
        }
        self.left -= n;
    }
    fn on(&self) -> bool {
        self.i % 2 == 0
    }
}

pub struct Stroke {
    pub width: i32,
    /// 0 not last, 1 butt, 2 round, 3 projecting
    pub cap: u8,
    /// 0 miter, 1 round, 2 bevel
    pub join: u8,
    pub dash: Option<(Vec<u8>, u32)>,
}

/// A thin line (Bresenham). `last` draws its end point.
fn thin(m: &mut Mask, off: &mut Option<&mut Mask>, a: (i32, i32), b: (i32, i32), last: bool, dash: &mut Option<Dash>) {
    let (dx, dy) = ((b.0 - a.0).abs(), (b.1 - a.1).abs());
    let (sx, sy) = ((b.0 - a.0).signum(), (b.1 - a.1).signum());
    if dash.is_none() && (dx == 0 || dy == 0) {
        let (mut x0, mut x1, mut y0, mut y1) = (a.0.min(b.0), a.0.max(b.0), a.1.min(b.1), a.1.max(b.1));
        if !last {
            match (sx, sy) {
                (1, _) => x1 -= 1,
                (-1, _) => x0 += 1,
                (_, 1) => y1 -= 1,
                (_, -1) => y0 += 1,
                _ => return,
            }
        }
        return m.rect(&Rect::new(x0, y0, x1 - x0 + 1, y1 - y0 + 1));
    }
    let n = dx.max(dy);
    let (mut x, mut y, mut e) = (a.0, a.1, if dx >= dy { 2 * dy - dx } else { 2 * dx - dy });
    for i in 0..=n {
        if i < n || last {
            match dash {
                Some(d) => {
                    if d.on() {
                        m.set(x, y)
                    } else if let Some(o) = off {
                        o.set(x, y)
                    }
                    if i < n {
                        d.step(1.0);
                    }
                }
                None => m.set(x, y),
            }
        }
        if dx >= dy {
            x += sx;
            if e > 0 {
                y += sy;
                e -= 2 * dx;
            }
            e += 2 * dy;
        } else {
            y += sy;
            if e > 0 {
                x += sx;
                e -= 2 * dy;
            }
            e += 2 * dx;
        }
    }
}

fn disc(m: &mut Mask, c: Pt, r: f64) {
    let n = ((r * 4.0) as usize).clamp(12, 360);
    let pts: Vec<Pt> = (0..n).map(|i| i as f64 * std::f64::consts::TAU / n as f64).map(|a| (c.0 + r * a.cos(), c.1 + r * a.sin())).collect();
    polygon(m, &pts, true);
}

fn wide(m: &mut Mask, pts: &[Pt], closed: bool, width: f64, cap: u8, join: u8) {
    let h = width / 2.0;
    let mut p: Vec<Pt> = Vec::with_capacity(pts.len());
    for q in pts {
        if p.last() != Some(q) {
            p.push(*q);
        }
    }
    if closed && p.len() > 1 && p.first() == p.last() {
        p.pop();
    }
    if p.len() == 1 {
        let (x, y) = p[0];
        match cap {
            2 => disc(m, (x, y), h),
            3 => polygon(m, &[(x - h, y - h), (x + h, y - h), (x + h, y + h), (x - h, y + h)], true),
            _ => {}
        }
        return;
    }
    let n = p.len();
    let segs = if closed && n > 2 { n } else { n - 1 };
    let dir = |i: usize| {
        let (a, b) = (p[i % n], p[(i + 1) % n]);
        let l = (b.0 - a.0).hypot(b.1 - a.1);
        ((b.0 - a.0) / l, (b.1 - a.1) / l)
    };
    for i in 0..segs {
        let (mut a, mut b) = (p[i], p[(i + 1) % n]);
        let d = dir(i);
        if cap == 3 && segs < n {
            if i == 0 {
                a = (a.0 - d.0 * h, a.1 - d.1 * h);
            }
            if i == segs - 1 {
                b = (b.0 + d.0 * h, b.1 + d.1 * h);
            }
        }
        let (nx, ny) = (-d.1 * h, d.0 * h);
        polygon(m, &[(a.0 + nx, a.1 + ny), (b.0 + nx, b.1 + ny), (b.0 - nx, b.1 - ny), (a.0 - nx, a.1 - ny)], true);
    }
    if cap == 2 && segs < n {
        disc(m, p[0], h);
        disc(m, p[n - 1], h);
    }
    let joins: Vec<usize> = if segs == n { (0..n).collect() } else { (1..n - 1).collect() };
    for i in joins {
        let (d0, d1, c) = (dir(i + n - 1), dir(i), p[i]);
        if join == 1 {
            disc(m, c, h);
            continue;
        }
        let cross = d0.0 * d1.1 - d0.1 * d1.0;
        if cross.abs() < 1e-9 {
            continue;
        }
        let s = -cross.signum() * h;
        let a = (c.0 - d0.1 * s, c.1 + d0.0 * s);
        let b = (c.0 - d1.1 * s, c.1 + d1.0 * s);
        let cos = d0.0 * d1.0 + d0.1 * d1.1;
        // The protocol's miter limit: joins sharper than 11 degrees are cut off.
        if join == 0 && cos > -0.9816 {
            let k = s / (1.0 + cos);
            let tip = (c.0 + (-d0.1 - d1.1) * k, c.1 + (d0.0 + d1.0) * k);
            polygon(m, &[c, a, tip, b], true);
        } else {
            polygon(m, &[c, a, b], true);
        }
    }
}

/// Strokes a connected path into `m`; the gaps of a dashed line go into `off` when it is given.
pub fn stroke(m: &mut Mask, mut off: Option<&mut Mask>, pts: &[Pt], s: &Stroke) {
    if pts.is_empty() {
        return;
    }
    let closed = pts.len() > 2 && pts.first() == pts.last();
    if s.width <= 1 {
        let mut dash = s.dash.as_ref().map(|(l, o)| Dash::new(l, *o));
        let ip: Vec<(i32, i32)> = pts.iter().map(|p| ((p.0 + 0.5).floor() as i32, (p.1 + 0.5).floor() as i32)).collect();
        if ip.len() == 1 || (ip.len() == 2 && ip[0] == ip[1]) {
            if s.cap != 0 {
                m.set(ip[0].0, ip[0].1);
            }
            return;
        }
        let n = ip.len() - 1;
        for i in 0..n {
            thin(m, &mut off, ip[i], ip[i + 1], i + 1 == n && s.cap != 0 && !closed, &mut dash);
        }
        return;
    }
    let w = s.width as f64;
    let Some((list, offset)) = &s.dash else {
        return wide(m, pts, closed, w, s.cap, s.join);
    };
    // Cut the path into its dashes.
    let mut d = Dash::new(list, *offset);
    let mut piece = vec![pts[0]];
    for i in 1..pts.len() {
        let (mut a, b) = (pts[i - 1], pts[i]);
        loop {
            let l = (b.0 - a.0).hypot(b.1 - a.1);
            if l < d.left {
                d.step(l);
                piece.push(b);
                break;
            }
            let t = d.left / l;
            a = (a.0 + (b.0 - a.0) * t, a.1 + (b.1 - a.1) * t);
            piece.push(a);
            if d.on() {
                wide(m, &piece, false, w, s.cap, s.join);
            } else if let Some(o) = off.as_deref_mut() {
                wide(o, &piece, false, w, 1, s.join);
            }
            let left = d.left;
            d.step(left);
            piece = vec![a];
        }
    }
    if piece.len() > 1 {
        if d.on() {
            wide(m, &piece, false, w, s.cap, s.join);
        } else if let Some(o) = off {
            wide(o, &piece, false, w, 1, s.join);
        }
    }
}

/// An arc: its box and its angles in 1/64 degrees.
#[derive(Clone, Copy)]
pub struct Arc {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
    pub a1: i32,
    pub a2: i32,
}

impl Arc {
    pub fn points(&self) -> Vec<Pt> {
        let (rx, ry) = (self.w as f64 / 2.0, self.h as f64 / 2.0);
        let (cx, cy) = (self.x as f64 + rx, self.y as f64 + ry);
        let sweep = self.a2.clamp(-360 * 64, 360 * 64) as f64 / 64.0;
        let n = ((rx.max(ry) * 4.0 * sweep.abs() / 360.0) as usize).clamp(8, 4000);
        let mut v: Vec<Pt> = (0..=n)
            .map(|i| (self.a1 as f64 / 64.0 + sweep * i as f64 / n as f64).to_radians())
            .map(|a| (cx + rx * a.cos(), cy - ry * a.sin()))
            .collect();
        if sweep.abs() >= 360.0 {
            let f = v[0];
            *v.last_mut().unwrap() = f;
        }
        v
    }
    pub fn fill(&self, m: &mut Mask, pie: bool) {
        let mut p = self.points();
        if pie && self.a2.abs() < 360 * 64 {
            p.push((self.x as f64 + self.w as f64 / 2.0, self.y as f64 + self.h as f64 / 2.0));
        }
        polygon(m, &p, true);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn show(m: &Mask) -> Vec<String> {
        m.bits.chunks(m.r.w as usize).map(|r| r.iter().map(|b| if *b == 1 { '#' } else { '.' }).collect()).collect()
    }
    fn mask(w: i32, h: i32) -> Mask {
        Mask::new(Rect::new(0, 0, w, h))
    }
    fn pen(width: i32, cap: u8, dash: Option<(Vec<u8>, u32)>) -> Stroke {
        Stroke { width, cap, join: 0, dash }
    }
    #[test]
    fn polygon_covers_its_rectangle_exactly() {
        let mut m = mask(6, 5);
        polygon(&mut m, &[(1.0, 1.0), (5.0, 1.0), (5.0, 4.0), (1.0, 4.0)], false);
        assert_eq!(show(&m), ["......", ".####.", ".####.", ".####.", "......"]);
    }
    #[test]
    fn thin_lines_and_their_last_pixel() {
        let mut m = mask(5, 3);
        stroke(&mut m, None, &[(0.0, 0.0), (4.0, 2.0)], &pen(0, 1, None));
        assert_eq!(m.bits.iter().filter(|b| **b == 1).count(), 5);
        assert_eq!((m.bits[0], m.bits[14]), (1, 1));
        let mut m = mask(5, 1);
        stroke(&mut m, None, &[(0.0, 0.0), (4.0, 0.0)], &pen(0, 0, None));
        assert_eq!(show(&m), ["####."]);
    }
    #[test]
    fn dashes_start_at_their_offset() {
        let mut m = mask(10, 1);
        stroke(&mut m, None, &[(0.0, 0.0), (9.0, 0.0)], &pen(0, 1, Some((vec![3, 2], 1))));
        assert_eq!(show(&m), ["##..###..#"]);
    }
    #[test]
    fn wide_line_has_its_width() {
        let mut m = mask(10, 8);
        stroke(&mut m, None, &[(1.0, 4.0), (9.0, 4.0)], &pen(4, 1, None));
        assert_eq!(m.bits.iter().filter(|b| **b == 1).count(), 32);
    }
    #[test]
    fn full_circle_is_symmetric() {
        let mut m = mask(20, 20);
        Arc { x: 0, y: 0, w: 20, h: 20, a1: 0, a2: 360 * 64 }.fill(&mut m, true);
        let n = m.bits.iter().filter(|b| **b == 1).count() as f64;
        assert!((n - 314.0).abs() < 20.0, "{n}");
    }
}
