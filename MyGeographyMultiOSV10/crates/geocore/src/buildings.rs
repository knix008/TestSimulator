//! Houses: outlines raised to their height on the land, with their roofs, and the same houses
//! printed onto the grid that throws the shadows. And the names of places and peaks. Where the
//! houses come from: `town.rs` (maps), `build.rs` (put there by hand), `cityscape.rs` (made up).
use crate::geo::from_map;
use crate::mvt::{self, Feature};
use crate::raster::Grid;
use crate::roofs::{self, Form, Frame, Roof};
use crate::R;
use serde_json::{json, Value};

pub struct House {
    /// The outer ring first, then yards; metres from the middle.
    pub rings: Vec<Vec<[f64; 2]>>,
    pub height: f64,
    pub from: f64,
    pub colour: Option<[f32; 3]>,
    /// The roof against the foot: 1 straight, near 0 a point.
    pub taper: f64,
    /// For buildings that were put there: their middle, where the ground is taken and to which they narrow.
    pub middle: Option<[f64; 2]>,
    /// Of one colour and without windows: roofs of tiles, trees, bridges.
    pub plain: bool,
    /// None: flat.
    pub roof: Option<Roof>,
    /// For a house around a corner: its rectangles in its frame, each with a roof.
    pub wings: Option<Vec<[f64; 4]>>,
    /// The colour of the roof.
    pub paint: Option<[f32; 3]>,
    /// What its walls look like, where that is known; see `kind`.
    pub look: Option<f64>,
    /// Its share of chance, 0…1; none: from its first corner.
    pub own: Option<f64>,
    /// Parts of one building have the same number here; 0: it stands alone.
    pub group: u64,
    /// The height of the ground it stands on, where its parts must agree about it.
    pub stand: Option<f64>,
    /// How far the walls rise over a flat roof.
    pub rim: f64,
    /// Stairs and machines on the roof.
    pub boxes: bool,
}
impl Default for House {
    fn default() -> House {
        House { rings: vec![], height: 0.0, from: 0.0, colour: None, taper: 1.0, middle: None, plain: false, roof: None, wings: None, paint: None, look: None, own: None, group: 0, stand: None, rim: 0.0, boxes: false }
    }
}

/// Eleven numbers for a corner: east, north, the ground below, height above it, where the wall
/// looks (east, north; 0, 0 on a roof), the colour packed into one, and for the picture of the
/// wall: metres along it, its length, the height of the roof, and the kind of house with a
/// share of its own (0…1) behind the point; 10 more where the map knows the colour, 20 for a building that was put there.
/// On a roof the length is a code below zero instead: −1 flat, −2 pitched, −3 and −4 the same with
/// a colour of their own, −5 seen from below; and the metres run down the slope.
pub const WIDE: usize = 11;

/// What the walls look like. The map has outlines and heights only: this is a guess from them.
/// 0 small house, 1 town house or shop, 2 flats, 3 offices, 4 glass tower, 5 hall (6: plain).
fn kind(area: f64, height: f64, own: f64) -> f64 {
    match height {
        h if h < 18.0 && area > 2500.0 => 5.0,
        h if h < 9.0 && area < 400.0 => 0.0,
        h if h < 24.0 => 1.0,
        h if h < 70.0 => if own < 0.6 { 2.0 } else if own < 0.88 { 3.0 } else { 4.0 },
        h if h < 160.0 => if own < 0.45 { 2.0 } else if own < 0.65 { 3.0 } else { 4.0 },
        _ => 4.0,
    }
}
/// A number of its own for each house, the same every time the land is made.
fn own(p: [f64; 2]) -> f64 {
    let k = (p[0] * 10.0).round() as i64 as u64 ^ ((p[1] * 10.0).round() as i64 as u64).rotate_left(32);
    let k = (k ^ k >> 31).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    ((k ^ k >> 29) >> 40) as f64 / (1u64 << 24) as f64
}

impl House {
    /// Where a corner of the foot comes to at the roof.
    fn up(&self, p: [f64; 2]) -> [f64; 2] {
        let Some(m) = self.middle.filter(|_| self.taper != 1.0) else { return p };
        [m[0] + (p[0] - m[0]) * self.taper, m[1] + (p[1] - m[1]) * self.taper]
    }
    /// How far below the roof the sloping walls are at a place: 0 under the roof, 1 at the foot.
    fn low(&self, p: [f64; 2]) -> f64 {
        let Some(m) = self.middle else { return 0.0 };
        let way = roofs::share(&self.rings[0], m, p);
        ((way - self.taper) / (1.0 - self.taper)).clamp(0.0, 1.0)
    }
}
/// The height of the ground a house stands on.
fn stands(g: &Grid, h: &House) -> f64 {
    if let Some(z) = h.stand {
        return z;
    }
    match h.middle {
        Some(m) => g.at(m[0], m[1]),
        None => h.rings[0].iter().map(|p| g.at(p[0], p[1])).sum::<f64>() / h.rings[0].len() as f64,
    }
}

pub fn cut(ring: &[[f64; 2]]) -> Vec<[f64; 2]> {
    // Each tile holds a little of its neighbours: keep what is inside.
    let mut p = ring.to_vec();
    for side in 0..4 {
        let axis = side / 2;
        let (limit, sign) = if side % 2 == 0 { (0.0, 1.0) } else { (1.0, -1.0) };
        let d = |q: &[f64; 2]| (q[axis] - limit) * sign;
        let mut out = vec![];
        for i in 0..p.len() {
            let (a, b) = (p[i], p[(i + 1) % p.len()]);
            let (da, db) = (d(&a), d(&b));
            if da >= 0.0 {
                out.push(a);
            }
            if (da > 0.0 && db < 0.0) || (da < 0.0 && db > 0.0) {
                let t = da / (da - db);
                out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
            }
        }
        p = out;
    }
    p
}
fn twice_area(r: &[[f64; 2]]) -> f64 {
    (0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); a[0] * b[1] - b[0] * a[1] }).sum()
}
pub fn colour(t: &str) -> Option<[f32; 3]> {
    let h = t.strip_prefix('#')?;
    let long = if h.len() == 3 { h.chars().flat_map(|c| [c, c]).collect() } else { h.to_string() };
    let v = u32::from_str_radix(&long, 16).ok().filter(|_| long.len() == 6)?;
    Some([(v >> 16 & 255) as f32 / 255.0, (v >> 8 & 255) as f32 / 255.0, (v & 255) as f32 / 255.0])
}

/// The roof as it is built, and where it begins.
fn roof_of(h: &House) -> (Form, f64) {
    let Some(r) = &h.roof else { return (Form::Flat, h.height) };
    let form = match &h.wings { Some(w) => roofs::over_wings(&Frame::of(&h.rings[0]), w, r.shape), None => roofs::form(&h.rings[0], r) };
    let high = if matches!(form, Form::Flat) { 0.0 } else { r.high };
    (form, h.height - high)
}
fn pack(c: [f32; 3]) -> f32 {
    (c[0] * 255.0).round() * 65536.0 + (c[1] * 255.0).round() * 256.0 + (c[2] * 255.0).round()
}
/// East, north and height above the ground below.
type Q = [f64; 3];
/// Corners and triangles as they are gathered, with what all corners of a house share.
struct Maker { v: Vec<f32>, t: Vec<u32>, base: f64, colour: f32, paint: f32, painted: bool, skin: f32 }
impl Maker {
    fn put(&mut self, p: Q, n: [f64; 2], c: f32, u: f64, l: f64, top: f64, skin: f32) {
        self.v.extend([p[0] as f32, p[1] as f32, self.base as f32, p[2] as f32, n[0] as f32, n[1] as f32, c, u as f32, l as f32, top as f32, skin]);
    }
    fn next(&self) -> u32 {
        (self.v.len() / WIDE) as u32
    }
    /// A piece of wall: its corners around, with how far along the wall each is.
    fn wall(&mut self, list: &[(Q, f64)], n: [f64; 2], l: f64, top: f64) {
        let k = self.next();
        let (c, s) = (self.colour, self.skin);
        for (p, u) in list {
            self.put(*p, n, c, *u, l, top, s);
        }
        self.t.extend((1..list.len() as u32 - 1).flat_map(|i| [k, k + i, k + i + 1]));
    }
    /// A level or sloping piece with yards in it. `z`: the height at a place.
    fn face(&mut self, rings: &[Vec<[f64; 2]>], n: [f64; 2], code: f64, top: f64, z: &dyn Fn([f64; 2]) -> f64) {
        let o = rings[0][0];
        let flat: Vec<f64> = rings.iter().flatten().flat_map(|p| [p[0] - o[0], p[1] - o[1]]).collect();
        let holes: Vec<usize> = rings.iter().scan(0, |s, r| { *s += r.len(); Some(*s) }).take(rings.len() - 1).collect();
        let Ok(tri) = earcutr::earcut(&flat, &holes, 2) else { return };
        let k = self.next();
        let l = n[0].hypot(n[1]);
        for p in rings.iter().flatten() {
            let u = if l > 1e-6 { ((p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1]) / l } else { 0.0 };
            self.roof([p[0], p[1], z(*p)], n, u, code, top);
        }
        self.t.extend(tri.iter().map(|i| k + *i as u32));
    }
    fn roof(&mut self, p: Q, n: [f64; 2], u: f64, code: f64, top: f64) {
        let code = if self.painted && code > -3.0 { code - 2.0 } else { code };
        let (c, s) = (if self.painted { self.paint } else { self.colour }, self.skin);
        self.put(p, n, c, u, code, top, s);
    }
}
/// The level part of a direction that looks up from a slope, (rise to the east, to the north).
fn upward(a: f64, b: f64) -> [f64; 2] {
    let l = (a * a + b * b + 1.0).sqrt();
    [-a / l, -b / l]
}

/// Corners and triangles of all houses.
pub fn mesh(g: &Grid, list: &[House]) -> (Vec<f32>, Vec<u32>) {
    let mut m = Maker { v: vec![], t: vec![], base: 0.0, colour: 0.0, paint: 0.0, painted: false, skin: 0.0 };
    for h in list {
        let low = h.rings[0].iter().map(|p| g.at(p[0], p[1])).fold(f64::MAX, f64::min);
        let mean = stands(g, h);
        // The roof is level; the walls reach into the slope.
        let (base, top) = (low, mean - low + h.height);
        let foot = if h.from > 0.0 { mean - low + h.from } else { -0.5 };
        let share = h.own.unwrap_or_else(|| own(h.rings[0][0]));
        let skin = if h.plain { 6.0 } else { h.look.unwrap_or_else(|| kind(twice_area(&h.rings[0]).abs() / 2.0, h.height, share)) } + share * 0.99 + if h.middle.is_some() { 20.0 } else if h.colour.is_some() { 10.0 } else { 0.0 };
        (m.base, m.colour, m.skin) = (base, pack(h.colour.unwrap_or([0.86, 0.85, 0.83])), skin as f32);
        (m.painted, m.paint) = (h.paint.is_some(), pack(h.paint.unwrap_or_default()));
        let (form, eaves) = roof_of(h);
        let eaves = mean - low + eaves;
        for r in &h.rings {
            for i in 0..r.len() {
                let (a, b) = (r[i], r[(i + 1) % r.len()]);
                let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
                let l = dx.hypot(dy);
                if l < 1e-3 {
                    continue;
                }
                // Rings come clockwise as seen with north up: the outside is on the left.
                let out = [-dy / l, dx / l];
                let mut n = out;
                // A roof looks upward too: what its side is short of 1 points to the sky.
                if h.plain && h.taper < 1.0 {
                    let (p, q) = (h.up(a), top - foot);
                    let run = ((a[0] - p[0]) * n[0] + (a[1] - p[1]) * n[1]).max(0.0);
                    n = n.map(|v| v * q / q.hypot(run).max(1e-9));
                }
                let (c, d) = (h.up(b), h.up(a));
                if eaves - foot > 0.02 {
                    m.wall(&[([a[0], a[1], foot], 0.0), ([b[0], b[1], foot], l), ([c[0], c[1], eaves], l), ([d[0], d[1], eaves], 0.0)], n, l, eaves);
                }
                // The wall goes on up to a roof that bends over it.
                if let Form::Planes(planes) = &form {
                    gable(&mut m, planes, a, b, out, (eaves, top - eaves), if eaves - foot > 0.02 { eaves } else { top });
                }
            }
        }
        match &form {
            Form::Flat => {
                let rings: Vec<Vec<[f64; 2]>> = h.rings.iter().map(|r| r.iter().map(|p| h.up(*p)).collect()).collect();
                m.face(&rings, [0.0; 2], -1.0, top, &|_| top - h.rim);
            }
            Form::Planes(planes) => slopes(&mut m, &h.rings, planes, h.roof.as_ref().map_or(0.0, |r| r.over), (eaves, top)),
            Form::Wings(list) => for (ring, planes, high) in list {
                let t = eaves + (top - eaves) * high;
                for i in 0..ring.len() {
                    let (a, b) = (ring[i], ring[(i + 1) % ring.len()]);
                    let l = (b[0] - a[0]).hypot(b[1] - a[1]);
                    gable(&mut m, planes, a, b, [(a[1] - b[1]) / l, (b[0] - a[0]) / l], (eaves, t - eaves), eaves);
                }
                slopes(&mut m, std::slice::from_ref(ring), planes, 0.5, (eaves, t));
            },
            Form::Rings(c, levels) => {
                let r = &h.rings[0];
                let at = |p: [f64; 2], l: [f64; 2]| [c[0] + (p[0] - c[0]) * l[0], c[1] + (p[1] - c[1]) * l[0], eaves + (top - eaves) * l[1]];
                for w in levels.windows(2) {
                    for i in 0..r.len() {
                        let (a, b) = (r[i], r[(i + 1) % r.len()]);
                        let l = (b[0] - a[0]).hypot(b[1] - a[1]);
                        if l < 1e-3 {
                            continue;
                        }
                        let out = [(a[1] - b[1]) / l, (b[0] - a[0]) / l];
                        // Between the rings: how far inward, and how far up.
                        let (run, up) = (((a[0] - c[0]) * out[0] + (a[1] - c[1]) * out[1]) * (w[0][0] - w[1][0]), (top - eaves) * (w[1][1] - w[0][1]));
                        let k = up / run.hypot(up).max(1e-9);
                        slope(&mut m, &[at(a, w[0]), at(b, w[0]), at(b, w[1]), at(a, w[1])], [out[0] * k, out[1] * k], top, h.look == Some(4.0) || top > 150.0);
                    }
                }
            }
        }
        // What hangs in the air is seen from below.
        if h.from > 2.5 && h.middle.is_none() {
            m.face(&h.rings, [0.0; 2], -5.0, top, &|_| foot);
        }
        if h.boxes {
            boxes(&mut m, h, top, share);
        }
    }
    (m.v, m.t)
}
/// The wall between the eaves and the roof. `z`: the eaves and how much higher the roof is.
fn gable(m: &mut Maker, planes: &[roofs::Plane], a: [f64; 2], b: [f64; 2], n: [f64; 2], z: (f64, f64), top: f64) {
    let l = (b[0] - a[0]).hypot(b[1] - a[1]);
    let p = |t: f64, k: f64| ([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, z.0 + z.1 * k], l * t);
    let high = |t: f64| { let (q, _) = p(t, 0.0); roofs::lowest(planes, [q[0], q[1]]).clamp(0.0, 1.0) };
    for w in roofs::bends(planes, a, b).windows(2) {
        let (r, s) = (high(w[0]), high(w[1]));
        if (r.max(s)) * z.1 < 0.03 {
            continue;
        }
        m.wall(&[p(w[0], 0.0), p(w[1], 0.0), p(w[1], s), p(w[0], r)], n, l, top);
    }
}
/// The roof itself: under each plane what of the outline belongs to it. `z`: the eaves and the ridge.
fn slopes(m: &mut Maker, rings: &[Vec<[f64; 2]>], planes: &[roofs::Plane], over: f64, z: (f64, f64)) {
    let wide: Vec<[f64; 2]>;
    let outer = if over > 0.0 {
        let f = Frame::of(&rings[0]);
        let k = [1.0 + over / f.l.max(0.5), 1.0 + over / f.w.max(0.5)];
        wide = rings[0].iter().map(|p| { let q = f.to(*p); f.from([q[0] * k[0], q[1] * k[1]]) }).collect();
        &wide
    } else { &rings[0] };
    let high = z.1 - z.0;
    for (k, q) in planes.iter().enumerate() {
        let part = roofs::under(outer, planes, k);
        if part.len() < 3 || roofs::area(&part) < 0.02 {
            continue;
        }
        let mut all = vec![part];
        all.extend(rings[1..].iter().map(|r| roofs::under(r, planes, k)).filter(|r| r.len() > 2 && roofs::area(r) > 0.05));
        let (a, b) = (q[0] * high, q[1] * high);
        let n = upward(a, b);
        if a.hypot(b) > 2.2 && high > 25.0 {
            // Steeper than a roof: a wall of a tower that leans. Its storeys go on.
            let l = a.hypot(b);
            let side = [b / l, -a / l];
            let along: Vec<f64> = all[0].iter().map(|p| p[0] * side[0] + p[1] * side[1]).collect();
            let (lo, hi) = along.iter().fold((f64::MAX, f64::MIN), |(x, y), v| (x.min(*v), y.max(*v)));
            let Ok(tri) = earcutr::earcut(&all[0].iter().flat_map(|p| [p[0] - all[0][0][0], p[1] - all[0][0][1]]).collect::<Vec<_>>(), &[], 2) else { continue };
            let next = m.next();
            let (c, s) = (m.colour, m.skin);
            for (p, u) in all[0].iter().zip(&along) {
                m.put([p[0], p[1], z.0 + high * roofs::at(q, *p)], n, c, u - lo, hi - lo, z.1, s);
            }
            m.t.extend(tri.iter().map(|i| next + *i as u32));
        } else {
            m.face(&all, n, if a.hypot(b) > 0.04 { -2.0 } else { -1.0 }, z.1, &|p| z.0 + high * roofs::at(q, p));
        }
    }
}
/// A piece between two rings of a dome or a spire.
fn slope(m: &mut Maker, p: &[Q; 4], n: [f64; 2], top: f64, glass: bool) {
    let l = (p[1][0] - p[0][0]).hypot(p[1][1] - p[0][1]);
    let s = (p[2][0] - p[3][0]).hypot(p[2][1] - p[3][1]);
    if glass && n[0].hypot(n[1]) > 0.5 {
        m.wall(&[(p[0], 0.0), (p[1], l), (p[2], (l + s) / 2.0), (p[3], (l - s) / 2.0)], n, l, top);
        return;
    }
    let k = m.next();
    for (i, q) in p.iter().enumerate() {
        m.roof(*q, n, if i < 2 { 1.0 } else { 0.0 }, -2.0, top);
    }
    m.t.extend([0, 1, 2, 0, 2, 3].map(|i| k + i));
}
/// The heads of stairs and lifts on a flat roof: one, or one for each stair of a long block.
fn boxes(m: &mut Maker, h: &House, top: f64, share: f64) {
    let f = Frame::of(&h.rings[0]);
    if f.w < 3.2 || f.fit < 0.45 {
        return;
    }
    let n = (f.l / 13.0).round().clamp(1.0, 8.0);
    let (x, y) = ((f.l / n * 0.34).clamp(1.5, if h.height > 60.0 { 9.0 } else { 3.6 }), (f.w * 0.36).clamp(1.3, if h.height > 60.0 { 7.0 } else { 3.2 }));
    let high = if h.height > 60.0 { 4.6 } else { 2.7 };
    let (roof, over) = (top - h.rim, top - h.rim + high);
    let (colour, skin) = (m.colour, m.skin);
    let t = 0.52 + 0.16 * (share * 31.0).fract() as f32;
    (m.colour, m.skin) = (pack([t, t, t * 0.97]), (16.0 + share * 0.99) as f32);
    let painted = std::mem::replace(&mut m.painted, false);
    for i in 0..n as i32 {
        let c = [-f.l + (f64::from(i) + 0.5) * 2.0 * f.l / n + if n < 2.0 { ((share * 17.0).fract() - 0.5) * (f.l - x) } else { 0.0 }, ((share * 47.0).fract() - 0.5) * (f.w - y)];
        let r = f.rect(c[0] - x, c[0] + x, c[1] - y, c[1] + y);
        if !r.iter().all(|p| crate::build::within(&h.rings[0], *p)) {
            continue;
        }
        for k in 0..4 {
            let (a, b) = (r[k], r[(k + 1) % 4]);
            let l = (b[0] - a[0]).hypot(b[1] - a[1]);
            m.wall(&[([a[0], a[1], roof], 0.0), ([b[0], b[1], roof], l), ([b[0], b[1], over], l), ([a[0], a[1], over], 0.0)], [(a[1] - b[1]) / l, (b[0] - a[0]) / l], l, over);
        }
        m.face(&[r], [0.0; 2], -3.0, over, &|_| over);
    }
    (m.colour, m.skin, m.painted) = (colour, skin, painted);
}

/// The land with the houses on it, and where the land has to be drawn lower: heights measured from
/// space often have a hill where a large building stands, and it would come through the roof.
pub fn tops(g: &Grid, list: &[House]) -> (Vec<f32>, Vec<(u32, f32)>) {
    let mut out = g.z.clone();
    let mut lower = vec![];
    for h in list {
        let pts: Vec<Vec<[f64; 2]>> = h.rings.iter().map(|r| r.iter().map(|p| g.place(p[0], p[1])).collect()).collect();
        let (mut y0, mut y1) = (f64::MAX, f64::MIN);
        for p in &pts[0] {
            y0 = y0.min(p[1]);
            y1 = y1.max(p[1]);
        }
        let mean = stands(g, h);
        let top = (mean + h.height) as f32;
        let (form, eaves) = roof_of(h);
        let high = h.height - eaves;
        for j in y0.ceil().max(0.0) as usize..=(y1.floor().max(0.0) as usize).min(g.ny - 1) {
            let y = j as f64;
            let mut xs: Vec<f64> = vec![];
            for r in &pts {
                for i in 0..r.len() {
                    let (a, b) = (r[i], r[(i + 1) % r.len()]);
                    if (a[1] <= y) != (b[1] <= y) {
                        xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]));
                    }
                }
            }
            xs.sort_by(f64::total_cmp);
            for s in xs.chunks_exact(2) {
                for i in s[0].ceil().max(0.0) as usize..=(s[1].floor().max(-1.0) as isize).min(g.nx as isize - 1).max(-1) as usize {
                    if i >= g.nx {
                        break;
                    }
                    let k = j * g.nx + i;
                    let top = if h.taper < 1.0 { let [x, y] = g.xy(i, j); top - (h.low([x, y]) * (h.height - h.from)) as f32 } else if high > 0.0 { let [x, y] = g.xy(i, j); top - ((1.0 - roofs::rise(&form, &h.rings[0], [x, y])) * high) as f32 } else { top };
                    if h.from < 1.0 && h.middle.is_none() && g.z[k] > top - 0.6 { lower.push((k as u32, top - 0.6)) }
                    out[k] = out[k].max(top);
                }
            }
        }
    }
    (out, lower)
}

/// Names on the grid: what, name (local, Latin), place, height where it is known, and a rank (small first).
pub fn names(g: &Grid, z: u32, x: i64, y: i64, bytes: &[u8]) -> R<Vec<Value>> {
    let n = f64::from(1u32 << z);
    let mut out = vec![];
    for (layer, f) in mvt::read(bytes, &["place", "mountain_peak", "water_name", "aerodrome_label"])? {
        let Some(p) = f.parts.first().and_then(|p| p.get(p.len() / 2)) else { continue };
        if !(0.0..1.0).contains(&p[0]) || !(0.0..1.0).contains(&p[1]) {
            continue;
        }
        let [lon, lat] = from_map((x as f64 + p[0]) / n, (y as f64 + p[1]) / n);
        let [a, b] = g.region.to_xy(lon, lat);
        let Some(name) = f.text("name") else { continue };
        if !g.inside(a, b) {
            continue;
        }
        let what = match layer.as_str() { "place" => f.text("class").unwrap_or("place"), "mountain_peak" => "peak", "water_name" => "water", _ => "airport" };
        out.push(json!({ "what": what, "name": name, "ko": f.text("name:ko"), "en": f.text("name:en").or(f.text("name_en")).or(f.text("name:latin")), "lon": lon, "lat": lat, "x": a, "y": b, "z": g.at(a, b), "ele": f.number("ele"), "rank": rank(what, &f) }));
    }
    Ok(out)
}
fn rank(what: &str, f: &Feature) -> f64 {
    let class = match what {
        "continent" | "country" => 0.0,
        "state" | "province" => 1.0,
        "city" => 2.0,
        "peak" => 3.0,
        "town" | "airport" | "island" => 4.0,
        "water" | "village" => 6.0,
        "suburb" | "quarter" | "borough" => 8.0,
        _ => 10.0,
    };
    class + f.number("rank").unwrap_or(10.0).min(30.0) / 10.0
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::{to_map, Region};
    use crate::mvt::V;

    /// A square house of about 40 m in the middle of Seoul, and one cut by the edge of the tile.
    #[test]
    fn a_house_stands_on_its_ground() {
        let (lon, lat) = (126.978, 37.566);
        let n = f64::from(1 << 14);
        let [mx, my] = to_map(lon, lat).map(|v| v * n);
        let (x, y) = (mx.floor(), my.floor());
        let (u, v) = (mx - x, my - y);
        let d = 20.0 / (40_075_016.0 * f64::to_radians(lat).cos() / n);
        let ring = vec![[u - d, v - d], [u + d, v - d], [u + d, v + d], [u - d, v + d]];
        let b = mvt::write(&[("building", 3, vec![("render_height", V::Number(50.0)), ("colour", V::Text("#ff0000".into()))], vec![ring]), ("mountain_peak", 1, vec![("name", V::Text("남산".into())), ("ele", V::Number(262.0))], vec![vec![[u, v]]])]);
        let g = Grid { region: Region { lon, lat, w: 1000.0, h: 1000.0 }, nx: 201, ny: 201, z: (0..201 * 201).map(|k| (k % 201) as f32 * 0.5).collect() };
        let (mut h, _) = crate::town::build(&g, crate::town::plain(&g, 14, x as i64, y as i64, &b).unwrap());
        assert_eq!(h.len(), 1);
        assert_eq!(h[0].colour, Some([1.0, 0.0, 0.0]));
        let with = mesh(&g, &h).1.len();
        h[0].boxes = false;
        let (v, t) = mesh(&g, &h);
        assert!(t.len() == 4 * 6 + 6 && with > t.len());
        assert!(t.iter().all(|i| (*i as usize) < v.len() / WIDE));
        let roof = v.chunks(WIDE).map(|c| c[2] + c[3]).fold(f32::MIN, f32::max);
        assert!((roof - (50.0 + 50.0)).abs() < 1.0, "{roof}");
        // Every wall knows its length and how high its roof is: 40 m each, a block of flats or offices.
        for c in v.chunks(WIDE).filter(|c| c[4] != 0.0 || c[5] != 0.0) {
            assert!((c[8] - 40.0).abs() < 1.0 && (c[7] == 0.0 || c[7] == c[8]) && c[9] > 50.0 && (12.0..15.0).contains(&c[10]), "{c:?}");
        }
        // Walls look away from the middle of the house.
        for c in v.chunks(WIDE).filter(|c| c[4] != 0.0 || c[5] != 0.0) {
            assert!(c[0] * c[4] + c[1] * c[5] > 0.0);
        }
        let (t, _) = tops(&g, &h);
        let raised = (0..t.len()).filter(|k| t[*k] > g.z[*k] + 20.0).count();
        assert!((raised as i32 - 64).abs() <= 17, "{raised} cells of 25 m² for 1600 m²");
        let l = names(&g, 14, x as i64, y as i64, &b).unwrap();
        assert!(l.len() == 1 && l[0]["ele"] == 262.0 && l[0]["what"] == "peak");
    }
    /// Whatever the roof: nothing above the height, a closed cover over the whole outline, faces
    /// that look up, and the same heights on the grid for the shadows.
    #[test]
    fn roofs_cover_their_houses() {
        use roofs::Shape::*;
        let g = Grid { region: Region { lon: 127.0, lat: 37.5, w: 200.0, h: 200.0 }, nx: 201, ny: 201, z: vec![10.0; 201 * 201] };
        let square = vec![[-20.0, -10.0], [-20.0, 10.0], [20.0, 10.0], [20.0, -10.0]];
        let corner = vec![[-20.0, -20.0], [-20.0, 20.0], [-6.0, 20.0], [-6.0, -6.0], [20.0, -6.0], [20.0, -20.0]];
        for (ring, bent) in [(&square, false), (&corner, false), (&corner, true)] {
            for shape in [Gabled, Hipped, HalfHipped, Pyramid, Skillion, Dome, Onion, Round, Mansard, Gambrel, Saltbox] {
                if bent && !matches!(shape, Gabled | Hipped) || ring.len() > 4 && matches!(shape, Pyramid | Dome | Onion) {
                    continue;
                }
                let wings = bent.then(|| roofs::wings(ring, &Frame::of(ring)).unwrap());
                let h = [House { rings: vec![ring.clone()], height: 18.0, wings, roof: Some(Roof { shape, high: 6.0, way: None, across: false, colour: None, over: 0.0 }), ..House::default() }];
                let (v, t) = mesh(&g, &h);
                let c: Vec<&[f32]> = v.chunks(WIDE).collect();
                let high = c.iter().map(|c| c[2] + c[3]).fold(f32::MIN, f32::max);
                assert!((high - 28.0).abs() < 0.01, "{shape:?}: {high}");
                let over: f64 = t.chunks(3).filter(|t| c[t[0] as usize][8] < 0.0).map(|t| roofs::area(&[0, 1, 2].map(|k| [f64::from(c[t[k] as usize][0]), f64::from(c[t[k] as usize][1])]))).sum();
                let all = roofs::area(ring);
                if shape != Onion { assert!(if bent { over >= all } else { (over - all).abs() < 0.5 }, "{shape:?}: {over} of {all} m²"); }
                assert!(c.iter().all(|c| c.iter().all(|n| n.is_finite()) && c[4].hypot(c[5]) < 1.0001), "{shape:?}");
                let (s, _) = tops(&g, &h);
                let most = s.iter().copied().fold(0.0, f32::max);
                assert!(most <= 28.001 && most > 26.0, "{shape:?}: shadow from {most}");
            }
        }
    }
    #[test]
    fn no_hill_comes_through_a_roof() {
        let mut g = Grid { region: Region { lon: 127.0, lat: 37.5, w: 200.0, h: 200.0 }, nx: 101, ny: 101, z: vec![5.0; 101 * 101] };
        g.z[50 * 101 + 50] = 60.0;
        let h = House { rings: vec![vec![[-20.0, -20.0], [-20.0, 20.0], [20.0, 20.0], [20.0, -20.0]]], height: 20.0, ..House::default() };
        assert_eq!(tops(&g, &[h]).1, [(50 * 101 + 50, 24.4)]);
    }
    #[test]
    fn a_tower_leans_as_its_parts_say() {
        let g = Grid { region: Region { lon: 127.0, lat: 37.5, w: 400.0, h: 400.0 }, nx: 101, ny: 101, z: vec![0.0; 101 * 101] };
        let part = House { rings: vec![vec![[0.0, 0.0], [0.0, 20.0], [15.0, 20.0], [15.0, 0.0]]], height: 554.0, look: Some(4.0), roof: Some(Roof { shape: roofs::Shape::Skillion, high: 354.0, way: Some(90.0), across: false, colour: None, over: 0.0 }), ..House::default() };
        let (v, _) = mesh(&g, &[part]);
        let at = |x: f32| v.chunks(WIDE).filter(|c| (c[0] - x).abs() < 0.01).map(|c| c[3]).fold(0.0, f32::max);
        assert!((at(0.0) - 554.0).abs() < 0.01 && (at(15.0) - 200.0).abs() < 0.01);
        // The leaning side is a wall with storeys, not a roof.
        assert!(v.chunks(WIDE).any(|c| c[8] > 0.0 && c[4] > 0.9 && c[4] < 0.9999));
    }
    #[test]
    fn houses_differ_and_stay_as_they_are() {
        let l: Vec<f64> = (0..200).map(|i| own([f64::from(i) * 13.7 - 900.0, f64::from(i % 17) * 21.3])).collect();
        assert!(l.iter().all(|v| (0.0..1.0).contains(v)) && own([13.7, 21.3]) == own([13.7, 21.3]));
        for part in 0..4 {
            let n = l.iter().filter(|v| (**v * 4.0) as i32 == part).count();
            assert!((25..=80).contains(&n), "{n} of 200 in quarter {part}");
        }
        assert_eq!([kind(100.0, 5.0, 0.5), kind(300.0, 15.0, 0.5), kind(900.0, 50.0, 0.1), kind(900.0, 50.0, 0.7), kind(900.0, 300.0, 0.1), kind(9000.0, 12.0, 0.5)], [0.0, 1.0, 2.0, 3.0, 4.0, 5.0]);
    }
    #[test]
    fn neighbours_are_cut_off() {
        let p = cut(&[[-0.1, 0.4], [0.1, 0.4], [0.1, 0.6], [-0.1, 0.6]]);
        assert!(p.len() == 4 && p.iter().all(|q| q[0] >= 0.0));
        assert!(cut(&[[1.1, 0.4], [1.2, 0.4], [1.2, 0.6]]).is_empty());
    }
}
