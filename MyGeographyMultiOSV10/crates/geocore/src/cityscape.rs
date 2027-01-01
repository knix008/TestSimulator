//! Cities that are nowhere, for the start page: streets, blocks, houses, bridges and trees, and
//! the picture of the ground they stand on. Everything follows from the kind and the seed.
use crate::buildings::House;
use crate::geo::Region;
use crate::raster::Grid;
use crate::synth::{hash, hills, smooth};
use std::f64::consts::TAU;

pub const KINDS: [&str; 10] = ["downtown", "harbour", "riverside", "oldtown", "avenues", "suburb", "flats", "island", "hillside", "canals"];
/// Dots of the picture of the ground along a side.
pub const DOTS: usize = 1536;

type P = [f64; 2];
pub struct City {
    pub grid: Grid,
    pub houses: Vec<House>,
    /// Red, green, blue, opaque; the first row is the north edge.
    pub ground: Vec<u8>,
}

/// How a kind lays its streets: blocks along and across, which streets are wide, how the whole is
/// turned and how far it bends. Around a middle the first two are rings and sectors.
struct Plan { du: f64, dv: f64, wide: (i64, i64), turn: f64, bend: f64, round: bool, street: f64, avenue: f64 }
fn plan(kind: &str) -> Plan {
    let p = |du, dv, wide, turn: f64, bend, street, avenue| Plan { du, dv, wide, turn: turn.to_radians(), bend, round: false, street, avenue };
    match kind {
        "harbour" => p(118.0, 92.0, (4, 4), 8.0, 0.0, 6.0, 13.0),
        "riverside" => p(112.0, 98.0, (5, 3), 0.0, 0.0, 6.0, 14.0),
        "oldtown" => Plan { round: true, ..p(74.0, 8.0, (3, 8), 0.0, 20.0, 3.6, 8.0) },
        "avenues" => Plan { round: true, ..p(112.0, 12.0, (3, 12), 0.0, 0.0, 6.5, 17.0) },
        "suburb" => p(150.0, 74.0, (5, 6), 18.0, 95.0, 4.5, 9.0),
        "flats" => p(215.0, 190.0, (2, 2), -6.0, 0.0, 8.0, 17.0),
        "island" => p(176.0, 82.0, (2, 6), 14.0, 0.0, 6.0, 13.0),
        "hillside" => p(96.0, 62.0, (6, 7), 0.0, 120.0, 3.6, 7.5),
        "canals" => p(84.0, 76.0, (3, 3), 12.0, 0.0, 3.5, 19.0),
        _ => p(108.0, 96.0, (4, 4), 4.0, 0.0, 7.0, 15.0),
    }
}

/// Metres to the nearest water, less than nothing in it.
fn shore(kind: &str, x: f64, y: f64, s: u64) -> f64 {
    let n = hills(x / 900.0 + 3.1, y / 900.0, 4, s);
    match kind {
        // A bay from the south with piers in it.
        "harbour" => {
            let quay = y + 560.0 + n * 40.0;
            let pier = if y > -1010.0 { 30.0 - ((x + 60.0).rem_euclid(230.0) - 115.0).abs() } else { -50.0 };
            if x.abs() < 1000.0 { quay.max(pier) } else { quay + 110.0 * smooth(1000.0, 1500.0, x.abs()) }
        }
        "riverside" => (y - 190.0 * (x / 620.0).sin() + n * 20.0).abs() - 120.0,
        "oldtown" => ((x + 560.0) - 130.0 * (y / 420.0).sin() + n * 24.0).abs() - 42.0,
        "avenues" => ((y + 520.0) - 210.0 * (x / 700.0).cos() + n * 20.0).abs() - 52.0,
        "suburb" => ((x - 420.0) / 1.5).hypot(y + 300.0) - 130.0 + n * 90.0,
        "flats" => ((y + 900.0) * 0.8 + x * 0.2 + n * 60.0).abs() - 75.0,
        "island" => {
            let (c, k) = (14f64.to_radians().cos(), 14f64.to_radians().sin());
            let (u, v) = (x * c - y * k, x * k + y * c);
            let isle = 430.0 - u.abs() - 260.0 * smooth(700.0, 1500.0, v.abs()) + n * 40.0;
            isle.max(u.abs() - 830.0 + n * 50.0)
        }
        "canals" => {
            let t = 12f64.to_radians();
            let (u, v) = (x * t.cos() - y * t.sin(), x * t.sin() + y * t.cos());
            // Every third street is water.
            let small = |w: f64, every: f64| ((w + every / 2.0).rem_euclid(every) - every / 2.0).abs() - 12.0;
            let big = (u - 260.0 * (v / 480.0).sin()).abs() - 34.0;
            small(u, 252.0).min(small(v, 228.0)).min(big).min(1480.0 - u.hypot(v) + n * 90.0)
        }
        "downtown" => 900.0,
        _ => (y + 1150.0) * 0.6 + n * 260.0,
    }
}
fn height(kind: &str, x: f64, y: f64, s: u64) -> f64 {
    let d = shore(kind, x, y, s);
    let far = x.hypot(y);
    let n = hills(x / 760.0 + 11.0, y / 760.0 - 4.0, 5, s + 20);
    let high = match kind {
        "hillside" => (n * 1.1 + 0.42).max(0.0) * 260.0 * smooth(0.0, 500.0, d),
        "riverside" | "flats" | "downtown" => smooth(1150.0, 1750.0, far) * (0.55 + n).max(0.0) * 260.0 * smooth(40.0, 300.0, d),
        "suburb" => (n + 0.4).max(0.0) * 46.0 * smooth(20.0, 400.0, d),
        "oldtown" => (-(far / 420.0).powi(2)).exp() * 24.0 + smooth(1000.0, 1700.0, far) * (0.5 + n).max(0.0) * 130.0,
        _ => 0.0,
    };
    // A quay: the land ends at once.
    if d < 0.0 { (d * 0.8).max(-14.0) - 1.5 } else { 4.0 + high }
}

fn area(r: &[P]) -> f64 {
    (0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); a[0] * b[1] - b[0] * a[1] }).sum::<f64>() / 2.0
}
/// A ring clockwise as seen with north up moved inward, each side by its own width; none if nothing is left.
fn inset(r: &[P], by: &[f64]) -> Option<Vec<P>> {
    let n = r.len();
    let side = |i: usize| {
        let (a, b) = (r[i], r[(i + 1) % n]);
        let l = (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-6);
        let d = [(b[0] - a[0]) / l, (b[1] - a[1]) / l];
        let w = by[i % by.len()];
        ([a[0] + d[1] * w, a[1] - d[0] * w], d)
    };
    let out: Vec<P> = (0..n).map(|i| {
        let ((p, d), (q, e)) = (side((i + n - 1) % n), side(i));
        let k = d[0] * e[1] - d[1] * e[0];
        if k.abs() < 0.02 { return q }
        let t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / k;
        [p[0] + d[0] * t, p[1] + d[1] * t]
    }).collect();
    let right = (0..n).all(|i| { let (a, b, c, d) = (r[i], r[(i + 1) % n], out[i], out[(i + 1) % n]); (b[0] - a[0]) * (d[0] - c[0]) + (b[1] - a[1]) * (d[1] - c[1]) > 0.0 });
    (right && -area(&out) > 12.0).then_some(out)
}
fn mix(a: P, b: P, t: f64) -> P { [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] }
fn middle(r: &[P]) -> P {
    let n = r.len() as f64;
    r.iter().fold([0.0, 0.0], |a, p| [a[0] + p[0] / n, a[1] + p[1] / n])
}
fn long(a: P, b: P) -> f64 { (a[0] - b[0]).hypot(a[1] - b[1]) }
fn round(m: P, r: f64, n: usize, from: f64) -> Vec<P> {
    (0..n).map(|k| { let a = from - k as f64 / n as f64 * TAU; [m[0] + r * a.cos(), m[1] + r * a.sin()] }).collect()
}

type Ink = [u8; 3];
/// Opaque as well, but the floor of the water: nobody paints there.
const WET: u8 = 254;
const ROAD: Ink = [92, 94, 98];
const PAVED: Ink = [172, 168, 160];
const GREEN: Ink = [112, 142, 84];
const PARK: Ink = [96, 132, 74];
const STONE: Ink = [196, 186, 168];

struct Work<'a> { kind: &'a str, s: u64, g: Grid, h: Vec<House>, ink: Vec<u8> }
impl Work<'_> {
    fn land(&self, r: &[P], room: f64) -> bool {
        let m = middle(r);
        let dry = |p: &P| self.g.inside(p[0], p[1]) && shore(self.kind, p[0], p[1], self.s) > room;
        dry(&m) && r.iter().all(dry)
    }
    fn paint(&mut self, r: &[P], c: Ink) {
        let k = DOTS as f64 / self.g.region.w;
        let p: Vec<P> = r.iter().map(|q| [(q[0] + self.g.region.w / 2.0) * k, (self.g.region.h / 2.0 - q[1]) * k]).collect();
        let (a, b) = p.iter().fold((f64::MAX, f64::MIN), |(a, b), q| (a.min(q[1]), b.max(q[1])));
        for j in a.max(0.0) as usize..=(b.max(0.0) as usize).min(DOTS - 1) {
            let y = j as f64 + 0.5;
            let mut xs: Vec<f64> = (0..p.len()).filter_map(|i| { let (a, b) = (p[i], p[(i + 1) % p.len()]); ((a[1] <= y) != (b[1] <= y)).then(|| a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) }).collect();
            xs.sort_by(f64::total_cmp);
            for w in xs.chunks_exact(2) {
                for i in (w[0] + 0.5).max(0.0) as usize..((w[1] + 0.5).max(0.0) as usize).min(DOTS) {
                    let dot = &mut self.ink[(j * DOTS + i) * 4..][..4];
                    if dot[3] != WET { dot[..3].copy_from_slice(&c); }
                }
            }
        }
    }
    fn put(&mut self, ring: Vec<P>, from: f64, height: f64) { self.h.push(House { rings: vec![ring], height, from, colour: None, taper: 1.0, middle: None, plain: false, ..House::default() }); }
    /// A piece of one colour that narrows to the top: a roof, a spire, the crown of a tree.
    fn cap(&mut self, ring: Vec<P>, from: f64, height: f64, taper: f64, c: [f32; 3]) {
        let m = middle(&ring);
        self.h.push(House { rings: vec![ring], height, from, colour: Some(c), taper, middle: Some(m), plain: true, ..House::default() });
    }
    fn tree(&mut self, p: P, r: f64) {
        if !self.g.inside(p[0], p[1]) || shore(self.kind, p[0], p[1], self.s) < 4.0 { return }
        let k = hash(p[0] as i64, p[1] as i64, 5);
        let c = [0.22 + 0.12 * k as f32, 0.40 + 0.12 * k as f32, 0.17];
        self.cap(round(p, r * (0.8 + 0.5 * k), 6, k), 1.5, r * (2.4 + k), 0.35, c);
    }
    fn park(&mut self, r: &[P], much: f64) {
        self.paint(r, PARK);
        let (u, v) = (long(r[0], r[3]), long(r[0], r[1]));
        // Two ways cross it.
        for t in [0.5, 0.2, 0.8] { let w = 2.2 / u.max(1.0); self.paint(&[mix(r[0], r[3], t - w), mix(r[1], r[2], t - w), mix(r[1], r[2], t + w), mix(r[0], r[3], t + w)], STONE); }
        for k in 0..(u * v / 260.0 * much).min(160.0) as i64 {
            let h = |n: i64| hash(k + (r[0][0] * 3.0) as i64, n + (r[0][1] * 3.0) as i64, 9);
            let p = mix(mix(r[0], r[3], h(1)), mix(r[1], r[2], h(1)), 0.04 + 0.92 * h(2));
            self.tree(p, 4.2);
        }
    }
    /// The lots of a block: its four corners divided, `a` along the first pair of sides and `b` along the other.
    fn lots(r: &[P], a: f64, b: f64) -> Vec<[P; 4]> {
        let (n, m) = ((long(r[0], r[3]) / a).round().max(1.0), (long(r[0], r[1]) / b).round().max(1.0));
        let at = |s: f64, t: f64| mix(mix(r[0], r[3], s), mix(r[1], r[2], s), t);
        (0..n as i64).flat_map(|i| (0..m as i64).map(move |j| (i as f64, j as f64))).map(|(i, j)| [at(i / n, j / m), at(i / n, (j + 1.0) / m), at((i + 1.0) / n, (j + 1.0) / m), at((i + 1.0) / n, j / m)]).collect()
    }
    fn tower(&mut self, lot: &[P], high: f64, k: f64) {
        let size = -area(lot);
        if high < 34.0 || size < 420.0 {
            if let Some(r) = inset(lot, &[1.2 + k * 1.5]) { self.put(r, 0.0, high.max(7.0)); }
            return;
        }
        // A wide foot, the shaft, and for the tall ones steps to the top.
        if let Some(r) = inset(lot, &[1.0]) { self.put(r, 0.0, 9.0 + k * 10.0); }
        let slim = 0.14 + 0.10 * (k * 7.0).fract();
        let w = size.sqrt() * slim;
        let Some(mut shaft) = inset(lot, &[w]) else { return };
        if (k * 13.0).fract() < 0.14 { shaft = round(middle(lot), size.sqrt() * 0.36, 16, 0.0); } else if (k * 13.0).fract() < 0.34 {
            // Corners cut off.
            shaft = (0..shaft.len()).flat_map(|i| { let (a, b) = (shaft[i], shaft[(i + 1) % shaft.len()]); [mix(a, b, 0.2), mix(a, b, 0.8)] }).collect();
        }
        self.put(shaft.clone(), 0.0, high);
        if high > 110.0 {
            let (mut r, mut z) = (shaft, high);
            for j in 0..if k > 0.5 { 2 } else { 1 } {
                let Some(q) = inset(&r, &[w * 0.55]) else { break };
                let up = z + high * (0.10 - 0.03 * f64::from(j));
                self.put(q.clone(), z, up);
                (r, z) = (q, up);
            }
            if high > 190.0 && k > 0.35 { self.cap(round(middle(&r), 4.0, 8, 0.0), z, z + high * 0.22, 0.12, [0.72, 0.75, 0.79]); }
        } else if (k * 29.0).fract() < 0.6 { if let Some(q) = inset(&shaft, &[w.max(4.0)]) { self.put(q, high, high + 4.5); } }
    }
    /// A house with a roof of tiles.
    fn home(&mut self, lot: &[P], room: f64, wall: f64, k: f64, tiles: [f32; 3]) {
        let Some(r) = inset(lot, &[room, room * 0.6]) else { return };
        let m = middle(&r);
        let out: Vec<P> = r.iter().map(|p| mix(m, *p, 1.08)).collect();
        self.put(r.clone(), 0.0, wall);
        if let Some(h) = self.h.last_mut() { let c = [[0.93, 0.89, 0.80], [0.96, 0.94, 0.90], [0.90, 0.80, 0.66], [0.86, 0.84, 0.80], [0.94, 0.86, 0.74]][(k * 4.99) as usize]; h.colour = Some(c); }
        let short = long(r[0], r[1]).min(long(r[1], r[2]));
        let f = 0.88 + 0.24 * (k * 17.0).fract() as f32;
        self.cap(out, wall, wall + short * 0.36, 0.22, tiles.map(|v| (v * f).min(1.0)));
    }
    /// One house all around a yard.
    fn around(&mut self, r: &[P], deep: f64, high: f64) {
        let Some(out) = inset(r, &[1.5]) else { return };
        let mut rings = vec![out.clone()];
        if let Some(mut yard) = inset(&out, &[deep]).filter(|y| -area(y) > 220.0) {
            self.paint(&yard, GREEN);
            for (i, t) in [0.25, 0.5, 0.75].into_iter().enumerate() { self.tree(mix(mix(yard[0], yard[3], t), mix(yard[1], yard[2], t), 0.3 + 0.2 * i as f64), 4.4); }
            yard.reverse();
            rings.push(yard);
        }
        let t = hash(r[0][0] as i64, r[0][1] as i64, 3) as f32 * 0.07;
        self.h.push(House { rings, height: high, from: 0.0, colour: Some([0.93 - t, 0.87 - t, 0.75 - t]), taper: 1.0, middle: None, plain: false, ..House::default() });
    }
    /// Roads over the water, where a wide street meets it.
    fn bridges(&mut self, line: impl Fn(f64) -> P, half: f64, most: f64) {
        let reach = self.g.region.w * 0.5;
        let wet = |t: f64| { let p = line(t); shore(self.kind, p[0], p[1], self.s) < 0.0 };
        let (mut t, mut from, mut decks) = (-reach, None, vec![]);
        while t < reach {
            match (wet(t), from) {
                (true, None) => from = Some(t),
                (false, Some(a)) => { if t - a < most && a > -reach + 9.0 { decks.push((a - 16.0, t + 12.0)) } from = None; }
                _ => {}
            }
            t += 4.0;
        }
        for (a, b) in decks {
            let (p, q) = (line(a), line(b));
            let l = long(p, q).max(1.0);
            let n = [-(q[1] - p[1]) / l * half, (q[0] - p[0]) / l * half];
            let side = |p: P, k: f64| [p[0] + n[0] * k, p[1] + n[1] * k];
            let ring = vec![side(p, 1.0), side(q, 1.0), side(q, -1.0), side(p, -1.0)];
            if !ring.iter().all(|p| self.g.inside(p[0], p[1])) { continue }
            self.h.push(House { rings: vec![ring], height: 3.4, from: 0.6, colour: Some([0.62, 0.62, 0.62]), taper: 1.0, middle: Some(p), plain: true, ..House::default() });
            if l > 200.0 {
                // Long ones hang from pylons.
                for (c, k) in [(mix(p, q, 0.3), 1.0), (mix(p, q, 0.3), -1.0), (mix(p, q, 0.7), 1.0), (mix(p, q, 0.7), -1.0)] {
                    let c = side(c, k * 1.1);
                    let z = self.g.at(p[0], p[1]) - self.g.at(c[0], c[1]);
                    self.cap(round(c, 3.6, 6, 0.0), 0.0, 52.0 + z, 0.55, [0.86, 0.87, 0.88]);
                }
            }
        }
    }

    /// What stands on a block: `d` is how far from the middle, `k` a number of its own.
    fn block(&mut self, r: &[P], d: f64, k: f64, at: (i64, i64)) {
        let s = self.s;
        let own = |i: usize, n: i64| hash(at.0 * 131 + i as i64, at.1 * 57 + n, s + 40);
        let red = [0.62, 0.37, 0.28];
        let small = -area(r) < 260.0;
        match self.kind {
            _ if small => self.paint(r, GREEN),
            "oldtown" => {
                if d < 62.0 {
                    self.paint(r, STONE);
                } else if k < 0.07 { self.park(r, 1.2) } else {
                    self.paint(r, STONE);
                    for (i, l) in Self::lots(r, 21.0, 21.0).iter().enumerate() {
                        let q = own(i, 1);
                        if q < 0.08 { self.paint(l, GREEN); self.tree(middle(l), 4.0); continue }
                        self.home(l, 0.3, 7.0 + 7.0 * own(i, 2) * (1.2 - d / 2200.0), q, red);
                    }
                }
            }
            "suburb" | "hillside" => {
                let hill = self.kind == "hillside";
                if !hill && d < 230.0 { self.paint(r, PAVED); for (i, l) in Self::lots(r, 44.0, 34.0).iter().enumerate() { self.tower(l, 9.0 + 16.0 * own(i, 2), own(i, 3)); } return }
                if k < 0.07 { self.park(r, 1.0); return }
                self.paint(r, if hill { [150, 156, 120] } else { GREEN });
                for (i, l) in Self::lots(r, if hill { 22.0 } else { 23.0 }, if hill { 22.0 } else { 29.0 }).iter().enumerate() {
                    let q = own(i, 1);
                    if q < 0.10 { self.tree(middle(l), 4.6); continue }
                    let tiles = if hill { [[0.72, 0.42, 0.28], [0.78, 0.50, 0.34], [0.64, 0.36, 0.26]] } else { [[0.45, 0.38, 0.36], [0.58, 0.36, 0.28], [0.36, 0.40, 0.45]] }[(own(i, 4) * 2.99) as usize];
                    self.home(l, if hill { 2.2 } else { 5.6 }, 4.6 + 4.0 * own(i, 2), q, tiles);
                    if !hill { self.tree(mix(l[0], middle(l), 0.22), 3.1); }
                }
            }
            "flats" => {
                if k < 0.16 { self.park(r, 1.0); return }
                if k < 0.34 || d < 260.0 { self.paint(r, PAVED); for (i, l) in Self::lots(r, 52.0, 48.0).iter().enumerate() { let q = own(i, 2); self.tower(l, 14.0 + 110.0 * q * q * (-(d / 800.0).powi(2)).exp() + 22.0 * q, own(i, 3)); } return }
                // Rows of long houses with gardens between, all looking south.
                self.paint(r, [126, 148, 98]);
                let high = 42.0 + 50.0 * own(0, 7);
                for (i, l) in Self::lots(r, 66.0, 46.0).iter().enumerate() {
                    let (a, b) = (mix(l[0], l[1], 0.62), mix(l[3], l[2], 0.62));
                    let (c, e) = (mix(l[0], l[1], 0.92), mix(l[3], l[2], 0.92));
                    let slab = vec![mix(a, b, 0.08), mix(c, e, 0.08), mix(c, e, 0.92), mix(a, b, 0.92)];
                    self.put(slab.clone(), 0.0, high + 9.0 * (own(i, 2) * 3.0).floor());
                    if let Some(h) = self.h.last_mut() { h.colour = Some([0.93, 0.92, 0.89]); }
                    for t in [0.15, 0.4, 0.65, 0.9] { self.tree(mix(mix(l[0], l[3], t), mix(l[1], l[2], t), 0.25), 3.6); }
                }
            }
            "avenues" => {
                if d < 100.0 { self.paint(r, STONE); return }
                if k < 0.08 { self.park(r, 1.3); return }
                self.paint(r, PAVED);
                let rows = if long(r[0], r[3]) > 120.0 { 2.0 } else { 1.0 };
                for l in Self::lots(r, long(r[0], r[3]) / rows, 999.0) { self.around(&l, 15.0, 21.0 + 5.0 * k); }
            }
            "canals" => {
                self.paint(r, STONE);
                for (i, l) in Self::lots(r, 13.0, 22.0).iter().enumerate() {
                    let q = own(i, 1);
                    if q < 0.07 { self.tree(middle(l), 3.6); continue }
                    self.home(l, 0.25, 9.0 + 8.0 * own(i, 2), q, [[0.66, 0.36, 0.25], [0.72, 0.44, 0.30], [0.42, 0.34, 0.32]][(own(i, 4) * 2.99) as usize]);
                }
            }
            "harbour" if r.iter().any(|p| p[1] < -380.0) => {
                self.paint(r, PAVED);
                for l in Self::lots(r, 58.0, 84.0) { if let Some(q) = inset(&l, &[5.0]) { self.put(q, 0.0, 9.0 + 6.0 * k); } }
            }
            _ => {
                if k < 0.07 { self.park(r, 1.2); return }
                self.paint(r, PAVED);
                // Tallest in the middle, and around a second one aside.
                let m = middle(r);
                let (near, aside, tall) = match self.kind {
                    "island" => ((-((m[1] + 420.0) / 420.0).powi(2)).exp(), (-((m[1] - 420.0) / 380.0).powi(2)).exp(), 290.0),
                    "harbour" => ((-(m[0] / 620.0).powi(2) - ((m[1] + 120.0) / 380.0).powi(2)).exp(), 0.0, 250.0),
                    "riverside" => ((-((m[0] + 420.0) / 420.0).powi(2) - ((m[1] + 480.0) / 330.0).powi(2)).exp(), (-((m[0] - 560.0) / 360.0).powi(2) - ((m[1] - 420.0) / 300.0).powi(2)).exp(), 230.0),
                    _ => ((-(d / 480.0).powi(2)).exp(), (-((m[0] - 760.0).hypot(m[1] - 420.0) / 300.0).powi(2)).exp(), 300.0),
                };
                let (a, b) = if near.max(aside) > 0.35 { (52.0, 50.0) } else { (36.0, 34.0) };
                let edge = if self.kind == "island" && m[0].abs() > 700.0 { 0.4 } else { 1.0 };
                for (i, l) in Self::lots(r, a, b).iter().enumerate() {
                    let q = own(i, 2);
                    let high = (12.0 + 26.0 * q) * edge + tall * (near.max(aside * 0.7)) * (0.18 + 0.95 * q.powf(1.7));
                    self.tower(l, high, own(i, 3));
                }
            }
        }
    }
    fn streets(&mut self) {
        let p = plan(self.kind);
        let s = self.s;
        let reach = self.g.region.w / 2.0;
        let bent = |q: P| if p.bend > 0.0 { [q[0] + p.bend * hills(q[0] / 620.0, q[1] / 620.0 + 9.0, 2, s + 30), q[1] + p.bend * hills(q[0] / 620.0 - 5.0, q[1] / 620.0, 2, s + 31)] } else { q };
        let (sn, cs) = p.turn.sin_cos();
        if p.round {
            let (rings, base) = ((reach * 1.45 / p.du) as i64, p.dv as i64);
            for j in 1..rings {
                let (r0, r1) = (j as f64 * p.du, (j + 1) as f64 * p.du);
                // Twice as many sectors whenever the blocks would grow too long.
                let mut n = base;
                while TAU * r0 / n as f64 > p.du * 1.9 { n *= 2 }
                for i in 0..n {
                    let (a, b) = (i as f64 / n as f64 * TAU, (i + 1) as f64 / n as f64 * TAU);
                    let at = |r: f64, a: f64| bent([r * a.sin(), r * a.cos()]);
                    let ring = [at(r0, a), at(r1, a), at(r1, b), at(r0, b)];
                    let w = |k: i64| if k % (n / base) == 0 { p.avenue } else { p.street };
                    let c = |k: i64| if k % p.wide.0 == 0 { p.avenue } else { p.street };
                    self.lay(&ring, [w(i), c(j + 1), w(i + 1), c(j)], (j, i));
                }
            }
        } else {
            let (nu, nv) = ((reach * 1.45 / p.du) as i64, (reach * 1.45 / p.dv) as i64);
            let at = |i: i64, j: i64| { let (u, v) = (i as f64 * p.du, j as f64 * p.dv); bent([u * cs + v * sn, v * cs - u * sn]) };
            for i in -nu..nu {
                for j in -nv..nv {
                    let w = |k: i64, every: i64| if k.rem_euclid(every) == 0 { p.avenue } else { p.street };
                    self.lay(&[at(i, j), at(i, j + 1), at(i + 1, j + 1), at(i + 1, j)], [w(i, p.wide.0), w(j + 1, p.wide.1), w(i + 1, p.wide.0), w(j, p.wide.1)], (i, j));
                }
            }
            let most = match self.kind { "island" => 620.0, "canals" => 110.0, "harbour" => 0.0, _ => 420.0 };
            for k in -nu.max(nv)..nu.max(nv) {
                if k.rem_euclid(p.wide.0) == 0 || self.kind == "canals" { let u = k as f64 * p.du; self.bridges(|t| bent([u * cs + t * sn, t * cs - u * sn]), p.avenue * 0.62, most); }
                if k.rem_euclid(p.wide.1) == 0 && matches!(self.kind, "island" | "canals") { let v = k as f64 * p.dv; self.bridges(|t| bent([t * cs + v * sn, v * cs - t * sn]), p.avenue * 0.62, most); }
            }
        }
        match self.kind {
            "oldtown" => {
                // A church on the hill, with its tower.
                let hall = |x0: f64, y0: f64, x1: f64, y1: f64| [[x0, y0], [x0, y1], [x1, y1], [x1, y0]].map(|p| p.map(|v| v * 1.35)).to_vec();
                for (r, h) in [(hall(-34.0, -9.0, 30.0, 9.0), 20.0), (hall(4.0, -24.0, 18.0, 24.0), 19.0)] { self.home(&r, 0.1, h, 0.3, [0.36, 0.44, 0.44]); }
                let t = hall(-46.0, -7.0, -32.0, 7.0);
                self.put(t.clone(), 0.0, 52.0);
                if let Some(h) = self.h.last_mut() { h.colour = Some([0.88, 0.82, 0.70]); }
                self.cap(t, 52.0, 112.0, 0.03, [0.36, 0.48, 0.46]);
            }
            "avenues" => {
                // An arch of a monument in the middle of the star.
                self.paint(&round([0.0, 0.0], 60.0, 40, 0.0), STONE);
                for x in [-15.0, 15.0] { self.put(vec![[x - 8.0, -11.0], [x - 8.0, 11.0], [x + 8.0, 11.0], [x + 8.0, -11.0]], 0.0, 30.0); }
                self.cap(vec![[-23.0, -11.0], [-23.0, 11.0], [23.0, 11.0], [23.0, -11.0]], 30.0, 50.0, 0.98, [0.90, 0.84, 0.72]);
            }
            "harbour" => self.piers(),
            _ => {}
        }
    }
    /// Sheds and boxes on the piers, ships beside them.
    fn piers(&mut self) {
        for k in -4..4i64 {
            let x = -60.0 + 230.0 * k as f64 + 115.0;
            let s = self.s;
            let own = |n: i64| hash(k, n, s + 90);
            let bar = |x0: f64, y0: f64, x1: f64, y1: f64| vec![[x0, y0], [x0, y1], [x1, y1], [x1, y0]];
            if x.abs() > 900.0 { continue }
            self.paint(&bar(x - 28.0, -1000.0, x + 28.0, -560.0), PAVED);
            if own(1) < 0.45 {
                for j in 0..3 { let y = -740.0 - 90.0 * f64::from(j); self.put(bar(x - 16.0, y - 38.0, x + 16.0, y + 38.0), 0.0, 11.0); }
            } else {
                for j in 0..13 { for i in 0..3 {
                    let (q, y) = (own(10 + j * 3 + i), -690.0 - 22.0 * j as f64);
                    if q < 0.2 { continue }
                    let c = [[0.72, 0.27, 0.20], [0.20, 0.42, 0.62], [0.25, 0.52, 0.38], [0.86, 0.62, 0.22], [0.80, 0.80, 0.78]][(own(60 + j * 3 + i) * 4.99) as usize];
                    let x = x - 18.0 + 14.0 * i as f64;
                    self.cap(bar(x, y, x + 9.0, y + 18.0), 0.0, 3.0 + 9.0 * q, 1.0, c);
                } }
            }
            if own(2) < 0.75 {
                // The hull reaches to the ground below; its height is measured from the pier.
                let (c, y, l) = (x + 30.0 + 20.0, -800.0 - 40.0 * own(3), 85.0 + 40.0 * own(4));
                let hull = vec![[c - 13.0, y - l], [c - 13.0, y + l * 0.7], [c, y + l], [c + 13.0, y + l * 0.7], [c + 13.0, y - l]];
                let dark = [[0.16, 0.24, 0.38], [0.50, 0.16, 0.14], [0.20, 0.22, 0.24]][(own(5) * 2.99) as usize];
                let mut ship = |ring: Vec<P>, from: f64, height: f64, c: [f32; 3]| self.h.push(House { rings: vec![ring], height, from, colour: Some(c), taper: 1.0, middle: Some([x, y]), plain: true, ..House::default() });
                ship(hull, 0.0, 6.0, dark);
                ship(bar(c - 11.0, y - l + 6.0, c + 11.0, y - l + 26.0), 6.0, 24.0, [0.94, 0.94, 0.92]);
                for j in 0..5 { let z = y - l + 36.0 + f64::from(j) * l * 0.24; ship(bar(c - 10.0, z, c + 10.0, z + l * 0.2), 6.0, 10.0 + 6.0 * own(70 + i64::from(j)), [[0.72, 0.30, 0.22], [0.24, 0.44, 0.60], [0.84, 0.60, 0.26]][(own(80 + i64::from(j)) * 2.99) as usize]); }
            }
        }
    }
    /// One block between four streets; `by` is how wide half of each is.
    fn lay(&mut self, ring: &[P; 4], by: [f64; 4], at: (i64, i64)) {
        let m = middle(ring);
        // Too steep or too high for streets: the wood stays.
        let z = self.g.at(m[0], m[1]);
        let steep = if self.kind == "hillside" { 190.0 } else { 62.0 };
        let Some(r) = inset(ring, &by) else { return };
        let k = hash(at.0, at.1, self.s + 60);
        if z > steep {
            let n = if self.land(ring, 5.0) { 12 } else { 0 };
            for i in 0..n { let h = |n: i64| hash(at.0 * 31 + i, at.1 * 17 + n, self.s + 70); let p = mix(mix(ring[0], ring[3], h(1)), mix(ring[1], ring[2], h(1)), h(2)); self.tree(p, 5.5); }
            return;
        }
        if self.land(&r, 3.0) { self.block(&r, m[0].hypot(m[1]), k, at); return }
        // At the water and at the edge: grass and trees.
        if self.kind == "harbour" && m[1] < -380.0 { self.paint(&r, PAVED); return }
        self.paint(&r, GREEN);
        for i in 0..14 { let h = |n: i64| hash(at.0 * 31 + i, at.1 * 17 + n, self.s + 70); let p = mix(mix(r[0], r[3], h(1)), mix(r[1], r[2], h(1)), h(2)); if shore(self.kind, p[0], p[1], self.s) > 8.0 { self.tree(p, 4.4); } }
    }
}

pub fn city(kind: &str, n: usize, region: Region, s: u64) -> City {
    let (nx, ny) = crate::dem::sides(&region, n);
    let mut grid = Grid { region, nx, ny, z: vec![] };
    grid.z = (0..nx * ny).map(|k| { let [x, y] = grid.xy(k % nx, k / nx); height(kind, x, y, s) as f32 }).collect();
    // Under everything: streets, woods where it is high, sand below the water.
    let mut ink = Vec::with_capacity(DOTS * DOTS * 4);
    let limit = if kind == "hillside" { 190.0 } else { 62.0 };
    for j in 0..DOTS {
        for i in 0..DOTS {
            let (x, y) = (((i as f64 + 0.5) / DOTS as f64 - 0.5) * region.w, (0.5 - (j as f64 + 0.5) / DOTS as f64) * region.h);
            let z = grid.at(x, y);
            let t = hash(i as i64, j as i64, 8);
            let c = if z < 0.0 { [70.0, 92.0, 92.0] } else if z > limit - 8.0 { [74.0, 100.0, 56.0] } else { ROAD.map(f64::from) };
            ink.extend(c.map(|v| (v * (0.94 + 0.12 * t)) as u8));
            ink.push(if z < 0.0 { WET } else { 255 });
        }
    }
    let mut w = Work { kind, s, g: grid, h: vec![], ink };
    w.streets();
    City { grid: w.g, houses: w.h, ground: w.ink }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::buildings::{mesh, tops};

    #[test]
    fn every_city_stands_on_its_land() {
        let r = Region { lon: 0.0, lat: 0.0, w: 3200.0, h: 3200.0 };
        let mut seen = vec![];
        for k in KINDS {
            let c = city(k, 257, r, 7);
            assert!(c.houses.len() > 900 && c.houses.len() < 32_000, "{k}: {} houses", c.houses.len());
            assert!(c.ground.len() == DOTS * DOTS * 4);
            assert!(c.grid.z.iter().all(|z| z.is_finite()));
            for h in &c.houses {
                assert!(h.height > h.from && h.height < 480.0 && h.from >= 0.0, "{k}: {} {}", h.from, h.height);
                assert!(area(&h.rings[0]) < 0.0, "{k}: a wall that looks inward");
                assert!(h.rings[0].iter().all(|p| p[0].is_finite() && p[1].is_finite() && p[0].abs() < 1660.0 && p[1].abs() < 1660.0), "{k}: outside");
                // Only bridges stand in the water.
                if !h.plain { let m = middle(&h.rings[0]); assert!(shore(k, m[0], m[1], 7) > 0.0, "{k}: a house in the water at {m:?}"); }
            }
            let (v, t) = mesh(&c.grid, &c.houses);
            assert!(v.iter().all(|v| v.is_finite()) && v.len() < 12_000_000 && t.len() > 9000, "{k}: {} numbers", v.len());
            assert_eq!(tops(&c.grid, &c.houses).0.len(), c.grid.z.len());
            let tall = c.houses.iter().map(|h| h.height).fold(0.0, f64::max);
            assert!(!seen.contains(&(c.houses.len(), tall.to_bits())), "{k} looks like another");
            seen.push((c.houses.len(), tall.to_bits()));
            println!("{k}: {} houses, {tall:.0} m, {} corners", c.houses.len(), v.len() / 11);
        }
    }
}
