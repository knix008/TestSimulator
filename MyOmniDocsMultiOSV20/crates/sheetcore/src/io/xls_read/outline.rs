//! Free outlines of the drawing records as path data.

use super::objects::Props;
use crate::io::xls_lite::{u16_at, u32_at};
use slidecore::model::CustomGeom;
use std::f64::consts::{FRAC_PI_2, TAU};

type Pt = (f64, f64);

/// A free outline; None when the shape is a preset.
pub(super) fn outline(p: &Props) -> Option<CustomGeom> {
    let d = p.data(0x0145);
    let size = match u16_at(d, 4) {
        0xFFF0 => 4, // two 16-bit numbers
        8 => 8,
        _ => return None,
    };
    let edge = |id: u16, usual: i32| p.get(id).map_or(usual, |v| v as i32) as f64;
    let (l, t) = (edge(0x0140, 0), edge(0x0141, 0));
    let (w, h) = (edge(0x0142, 21600) - l, edge(0x0143, 21600) - t);
    if w <= 0.0 || h <= 0.0 {
        return None;
    }
    let point = |c: &[u8]| if size == 4 { (u16_at(c, 0) as i16 as f64, u16_at(c, 2) as i16 as f64) } else { (u32_at(c, 0) as i32 as f64, u32_at(c, 4) as i32 as f64) };
    let points: Vec<Pt> = d.get(6..)?.chunks_exact(size).map(point).collect();
    // How the points are joined: said one by one, or all in the same way.
    let mut parts: Vec<u16> = p.data(0x0146).get(6..).unwrap_or(&[]).chunks_exact(2).map(|c| u16_at(c, 0)).collect();
    if parts.is_empty() {
        let (curves, closed) = match p.get(0x0144).unwrap_or(1) {
            0 => (false, false),
            2 => (true, false),
            3 => (true, true),
            _ => (false, true),
        };
        let n = points.len().saturating_sub(1).min(0x1FFF) as u16;
        parts = vec![0x4000, if curves { 0x2000 + n / 3 } else { n }];
        if closed {
            parts.push(0x6001);
        }
    }
    let mut path = Path { corner: (l, t), ..Default::default() };
    let mut left = points.into_iter();
    for part in parts {
        let n = (part & 0x1FFF).max(1) as usize;
        match part >> 13 {
            0 => left.by_ref().take(n).for_each(|q| path.line(q)),
            1 => {
                for _ in 0..n {
                    let (Some(a), Some(b), Some(c)) = (left.next(), left.next(), left.next()) else { break };
                    path.curve(a, b, c);
                }
            }
            2 => left.by_ref().take(n).for_each(|q| path.start(q)),
            3 => path.close(),
            5 => {
                let own: Vec<Pt> = left.by_ref().take((part & 0xFF) as usize).collect();
                path.escape(part >> 8 & 0x1F, &own);
            }
            _ => {}
        }
    }
    (!path.d.is_empty()).then(|| CustomGeom { w, h, path: path.d })
}

/// Path data that is being put together.
#[derive(Default)]
struct Path {
    d: String,
    /// Where the box of the outline starts.
    corner: Pt,
    last: Pt,
    begin: Pt,
    /// Whether there is an outline to go on with.
    open: bool,
}

impl Path {
    fn add(&mut self, c: char, pts: &[Pt]) {
        if !self.d.is_empty() {
            self.d.push(' ');
        }
        self.d.push(c);
        let r = |v: f64| (v * 100.0).round() / 100.0;
        for q in pts {
            self.d.push_str(&format!(" {} {}", r(q.0 - self.corner.0), r(q.1 - self.corner.1)));
        }
        self.last = pts.last().copied().unwrap_or(self.last);
    }
    fn start(&mut self, q: Pt) {
        self.add('M', &[q]);
        (self.begin, self.open) = (q, true);
    }
    /// A path has to start somewhere: at its first point, or where the last one closed.
    fn ready(&mut self, q: Pt) {
        if !self.open {
            self.start(if self.d.is_empty() { q } else { self.last });
        }
    }
    fn line(&mut self, q: Pt) {
        self.ready(q);
        self.add('L', &[q]);
    }
    fn curve(&mut self, a: Pt, b: Pt, c: Pt) {
        self.ready(a);
        self.add('C', &[a, b, c]);
    }
    fn close(&mut self) {
        if self.open {
            self.add('Z', &[]);
            (self.last, self.open) = (self.begin, false);
        }
    }
    /// Part of an ellipse about `c`, from the angle `a` on for `sweep` (radians, clockwise on the screen).
    fn arc(&mut self, c: Pt, r: Pt, a: f64, sweep: f64, join: bool) {
        let at = |t: f64| (c.0 + r.0 * t.cos(), c.1 + r.1 * t.sin());
        if join && self.open {
            self.line(at(a));
        } else {
            self.start(at(a));
        }
        let n = (sweep.abs() / FRAC_PI_2).ceil().clamp(1.0, 64.0);
        let step = sweep / n;
        let k = 4.0 / 3.0 * (step / 4.0).tan();
        for i in 0..n as usize {
            let (t, u) = (a + step * i as f64, a + step * (i + 1) as f64);
            let (p, q) = (at(t), at(u));
            self.curve((p.0 - k * r.0 * t.sin(), p.1 + k * r.1 * t.cos()), (q.0 + k * r.0 * u.sin(), q.1 - k * r.1 * u.cos()), q);
        }
    }
    /// The arcs, quarter ellipses and other curves of the records.
    fn escape(&mut self, kind: u16, pts: &[Pt]) {
        match kind {
            // Centre, radii, start and sweep (16.16 degrees).
            1 | 2 => {
                for q in pts.chunks_exact(3) {
                    let turn = |v: f64| (v / 65536.0).to_radians();
                    self.arc(q[0], q[1], turn(q[2].0), turn(q[2].1), kind == 1);
                }
            }
            // The box of the ellipse, and the directions of the start and the end.
            3..=6 => {
                for q in pts.chunks_exact(4) {
                    let c = ((q[0].0 + q[1].0) / 2.0, (q[0].1 + q[1].1) / 2.0);
                    let r = (((q[1].0 - q[0].0) / 2.0).abs().max(0.01), ((q[1].1 - q[0].1) / 2.0).abs().max(0.01));
                    let angle = |v: Pt| ((v.1 - c.1) / r.1).atan2((v.0 - c.0) / r.0);
                    let (a, b) = (angle(q[2]), angle(q[3]));
                    let sweep = if kind >= 5 { (b - a).rem_euclid(TAU) } else { -(a - b).rem_euclid(TAU) };
                    self.arc(c, r, a, if sweep == 0.0 { TAU } else { sweep }, kind % 2 == 1);
                }
            }
            // Quarters of ellipses, setting out along x (7) or y (8) in turn.
            7 | 8 => {
                let k = 0.5523;
                for (i, &q) in pts.iter().enumerate() {
                    let p = self.last;
                    let (dx, dy) = (q.0 - p.0, q.1 - p.1);
                    if (kind == 7) == (i % 2 == 0) {
                        self.curve((p.0 + dx * k, p.1), (q.0, q.1 - dy * k), q);
                    } else {
                        self.curve((p.0, p.1 + dy * k), (q.0 - dx * k, q.1), q);
                    }
                }
            }
            9 => {
                for q in pts.chunks_exact(2) {
                    let mid = |a: Pt, b: Pt| (a.0 + (b.0 - a.0) * 2.0 / 3.0, a.1 + (b.1 - a.1) * 2.0 / 3.0);
                    self.curve(mid(self.last, q[0]), mid(q[1], q[0]), q[1]);
                }
            }
            _ => {}
        }
    }
}
