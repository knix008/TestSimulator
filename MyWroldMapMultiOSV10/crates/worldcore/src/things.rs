//! What else stands on the ground: trees and woods, bridges with their piers, pylons and cables,
//! walls, pylons and wires, masts, wind turbines, lamps, landing stages. The map gives places and
//! sometimes sizes; what it does not say is filled in with what is usual.
use crate::inside::within;
use crate::buildings::House;
use crate::geo::from_map;
use crate::mvt;
use crate::raster::Grid;
use crate::roofs::{area, middle, Frame, P};
use crate::R;
use serde_json::{json, Value};
use std::collections::{BinaryHeap, HashMap};

pub struct Raw {
    id: u64,
    tile: (i64, i64),
    whole: bool,
    /// 1 a point, 2 a line, 3 an area.
    kind: u64,
    class: String,
    tags: Value,
    level: f64,
    height: Option<f64>,
    parts: Vec<Vec<P>>,
}
impl Raw {
    fn tag(&self, k: &str) -> &str {
        self.tags[k].as_str().unwrap_or("")
    }
    /// "12", "12 m", "12.5m"; feet where the map says so.
    fn size(&self, k: &str) -> Option<f64> {
        let t = self.tag(k).trim();
        let end = t.find(|c: char| !c.is_ascii_digit() && c != '.').unwrap_or(t.len());
        let v: f64 = t[..end].parse().ok()?;
        let feet = t[end..].trim_start().starts_with(['\'', 'f']);
        Some(if feet { v * 0.3048 } else { v }).filter(|v| *v > 0.0 && *v < 1000.0)
    }
    fn high(&self, usual: f64) -> f64 {
        self.height.or_else(|| self.size("height")).unwrap_or(usual)
    }
}

const WANTED: &[&str] = &[
    "tree", "tree_row", "wood", "forest", "shrub", "bridge", "viaduct", "trestle", "aqueduct", "boardwalk", "cantilever", "movable", "covered", "bridge_support", "pier", "breakwater", "wall", "city_wall",
    "retaining_wall", "fence", "hedge", "guard_rail", "jersey_barrier", "power_tower", "power_pole", "power_line", "minor_line", "communication_tower", "communication_pole", "mobile_phone_tower", "radio_mast", "generator", "street_lamp",
    "lighting", "chimney", "water_tower", "lighthouse", "observation", "watchtower", "flagpole", "obelisk", "monitoring",
];

/// One tile: layers `infrastructure` and `land`.
pub fn read(g: &Grid, z: u32, x: i64, y: i64, bytes: &[u8]) -> R<Vec<Raw>> {
    let n = f64::from(1u32 << z);
    let mut out = vec![];
    for (_, f) in mvt::read(&crate::archive::unzip(bytes)?, &["infrastructure", "land"])? {
        let Some(class) = f.text("class").filter(|c| WANTED.contains(c)) else { continue };
        let here = |q: &P| { let [lon, lat] = from_map((x as f64 + q[0]) / n, (y as f64 + q[1]) / n); g.region.to_xy(lon, lat) };
        let inside = |p: &P| g.inside(p[0], p[1]);
        let (mut whole, mut parts) = (true, vec![]);
        match f.kind {
            1 => parts.extend(f.parts.iter().flatten().filter(|p| (0.0..1.0).contains(&p[0]) && (0.0..1.0).contains(&p[1])).map(here).filter(inside).map(|p| vec![p])),
            2 => {
                let (w, h) = (g.region.w / 2.0 - 0.01, g.region.h / 2.0 - 0.01);
                for l in f.parts.iter().flat_map(|l| clip(l, [0.0, 0.0], [1.0, 1.0])) {
                    parts.extend(clip(&l.iter().map(here).collect::<Vec<_>>(), [-w, -h], [w, h]));
                }
            }
            _ => {
                let wood = matches!(class, "wood" | "forest");
                let (all, list) = crate::town::outlines(g, z, x, y, &f, !wood && f.text("id").is_some(), wood);
                whole = all;
                // Every outline is a thing of its own; its clearings follow it.
                for rings in list {
                    out.push(raw(&f, class, (x, y), whole, rings));
                }
                continue;
            }
        }
        if !parts.is_empty() {
            out.push(raw(&f, class, (x, y), whole, parts));
        }
    }
    Ok(out)
}
fn raw(f: &mvt::Feature, class: &str, tile: (i64, i64), whole: bool, parts: Vec<Vec<P>>) -> Raw {
    Raw {
        id: f.text("id").map_or(0, crate::town::number),
        tile,
        whole,
        kind: f.kind,
        class: class.into(),
        tags: f.text("source_tags").and_then(|t| serde_json::from_str(t).ok()).unwrap_or(Value::Null),
        level: f.number("level").unwrap_or(0.0).clamp(-5.0, 6.0),
        height: f.number("height").filter(|h| *h > 0.0 && *h < 1000.0),
        parts,
    }
}
/// The pieces of a line within a rectangle.
fn clip(l: &[P], lo: P, hi: P) -> Vec<Vec<P>> {
    let mut out: Vec<Vec<P>> = vec![];
    let mut open = false;
    for w in l.windows(2) {
        let (a, b) = (w[0], w[1]);
        let (mut t0, mut t1) = (0.0f64, 1.0f64);
        for k in 0..2 {
            let d = b[k] - a[k];
            if d.abs() < 1e-15 {
                if a[k] < lo[k] || a[k] > hi[k] { t1 = -1.0 }
                continue;
            }
            let (p, q) = ((lo[k] - a[k]) / d, (hi[k] - a[k]) / d);
            t0 = t0.max(p.min(q));
            t1 = t1.min(p.max(q));
        }
        if t0 >= t1 {
            open = false;
            continue;
        }
        let at = |t: f64| [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        if !open || t0 > 0.0 {
            out.push(vec![at(t0)]);
        }
        out.last_mut().unwrap().push(at(t1));
        open = t1 >= 1.0;
    }
    out
}

/// East, north, height of its foot, its own height, half its width, kind (0 leaves, 1 needles,
/// 2 a bush), a share of chance.
pub const TREE: usize = 7;
#[derive(Default)]
pub struct Things {
    pub trees: Vec<f32>,
    /// As in `buildings::mesh`; the length is −6 for plain things, −7 for decks, which wear the photo, −8 for lamps, −9 for fences.
    pub v: Vec<f32>,
    pub t: Vec<u32>,
    /// What else throws shadows: cells and the height of their top.
    pub tops: Vec<(usize, f32)>,
    pub bridges: usize,
    pub walls: usize,
    pub masts: usize,
    pub lamps: usize,
}
type Q = [f64; 3];
type Ink = [f64; 3];
const STEEL: Ink = [0.62, 0.64, 0.66];
const CONCRETE: Ink = [0.70, 0.69, 0.66];
const DARK: Ink = [0.34, 0.35, 0.37];
const WHITE: Ink = [0.93, 0.93, 0.92];

/// Pylons that the map knows the height of: outline, height, colour.
struct Pylon { p: P, r: Vec<P>, high: f64, ink: Ink, pylon: bool }
fn pylons(list: &[Raw]) -> Vec<Pylon> {
    list.iter().filter(|r| r.class == "bridge_support" && r.kind == 3).filter_map(|r| {
        let high = r.height.or_else(|| r.size("height"))?;
        let ink = [r.tag("colour"), r.tag("building:colour")].iter().find_map(|t| crate::inside::colour(t)).map_or(CONCRETE, |c| c.map(f64::from));
        Some(Pylon { p: middle(&r.parts[0]), r: r.parts[0].clone(), high, ink, pylon: r.tag("bridge:support") == "pylon" })
    }).collect()
}
/// Before the houses are built: pylons are no houses, and the hills that the heights have in their
/// place (measured from the air, they are the pylons themselves) go. Answers the better land and
/// the cells that changed.
pub fn clear(g: &Grid, list: &[Raw], houses: &mut Vec<House>) -> Option<(Grid, Vec<(u32, f32)>)> {
    let all: Vec<Pylon> = pylons(list).into_iter().filter(|p| p.high > 25.0).collect();
    houses.retain(|h| !all.iter().any(|p| h.height > p.high * 0.5 && (h.rings[0][0][0] - p.p[0]).abs() < 150.0 && area(&h.rings[0]) < 6.0 * area(&p.r) + 50.0 && (within(&h.rings[0], p.p) || within(&p.r, middle(&h.rings[0])))));
    let mut z: HashMap<usize, f32> = HashMap::new();
    let c = g.cell();
    for p in &all {
        let round = |r: f64| (0..24).map(move |i| { let (s, k) = (f64::from(i) * std::f64::consts::TAU / 24.0).sin_cos(); g.at(p.p[0] + k * r, p.p[1] + s * r) });
        let mut ring: Vec<f64> = round(85.0).collect();
        ring.sort_by(f64::total_cmp);
        let (base, top) = (ring[6], round(12.0).chain([g.at(p.p[0], p.p[1])]).fold(f64::MIN, f64::max));
        let q = g.place(p.p[0], p.p[1]);
        alone(g, q, base, &mut z);
        if top - base < 10.0 {
            continue;
        }
        let (a, b) = ((75.0 / c[0]).ceil() as i64, (75.0 / c[1]).ceil() as i64);
        for j in (q[1] as i64 - b).max(0)..=(q[1] as i64 + b).min(g.ny as i64 - 1) {
            for i in (q[0] as i64 - a).max(0)..=(q[0] as i64 + a).min(g.nx as i64 - 1) {
                let d = ((i as f64 - q[0]) * c[0]).hypot((j as f64 - q[1]) * c[1]);
                let k = j as usize * g.nx + i as usize;
                let most = (base + 1.5 + (d - 55.0).max(0.0) * 0.8) as f32;
                if d < 75.0 && g.z[k] > most { let v = z.entry(k).or_insert(most); *v = v.min(most); }
            }
        }
    }
    (!z.is_empty()).then(|| {
        let mut n = Grid { region: g.region, nx: g.nx, ny: g.ny, z: g.z.clone() };
        for (k, v) in &z { n.z[*k] = *v }
        (n, z.into_iter().map(|(k, v)| (k as u32, v)).collect())
    })
}

/// Steep lumps near a pylon that end on all sides within 220 m are none of nature's: the heights have
/// seen the bridge. A real hill goes on.
fn alone(g: &Grid, q: [f64; 2], base: f64, z: &mut HashMap<usize, f32>) {
    let c = g.cell();
    let (a, b) = ((220.0 / c[0]).ceil() as i64, (220.0 / c[1]).ceil() as i64);
    if a < 4 || b < 4 {
        return;
    }
    let (ci, cj) = (q[0].round() as i64, q[1].round() as i64);
    let inside = |i: i64, j: i64| i >= 0 && j >= 0 && i < g.nx as i64 && j < g.ny as i64;
    let at = |i: i64, j: i64| f64::from(g.z[j as usize * g.nx + i as usize]);
    let mut seen = std::collections::HashSet::new();
    for (i, j) in (-b..=b).flat_map(|j| (-a..=a).map(move |i| (ci + i, cj + j))) {
        if !inside(i, j) || at(i, j) < base + 14.0 || !seen.insert((i, j)) {
            continue;
        }
        let (mut lump, mut k, mut ends, mut near) = (vec![(i, j)], 0, true, f64::MAX);
        while k < lump.len() {
            let (i, j) = lump[k];
            k += 1;
            near = near.min(((i - ci) as f64 * c[0]).hypot((j - cj) as f64 * c[1]));
            for (u, v) in [(i + 1, j), (i - 1, j), (i, j + 1), (i, j - 1)] {
                if (u - ci).abs() > a || (v - cj).abs() > b {
                    ends = false;
                } else if inside(u, v) && at(u, v) >= base + 14.0 && seen.insert((u, v)) {
                    lump.push((u, v));
                }
            }
        }
        if !ends || near > 150.0 {
            continue;
        }
        // Its foot goes with it.
        let (r, s) = ((28.0 / c[0]).ceil() as i64, (28.0 / c[1]).ceil() as i64);
        for (i, j) in lump {
            for (u, v) in (-s..=s).flat_map(|y| (-r..=r).map(move |x| (i + x, j + y))) {
                if inside(u, v) && at(u, v) > base + 3.0 {
                    let w = z.entry(v as usize * g.nx + u as usize).or_insert(f32::MAX);
                    *w = w.min((base + 3.0) as f32);
                }
            }
        }
    }
}

struct Maker<'a> { g: &'a Grid, o: Things }
impl Maker<'_> {
    /// A face with true heights; it looks along `n`.
    fn face(&mut self, p: &[Q], n: Q, ink: Ink, code: f32) {
        let k = (self.o.v.len() / crate::buildings::WIDE) as u32;
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt().max(1e-9);
        // There are no directions downward: what looks to the ground is given the side it leans to.
        let (a, b) = if n[2] < 0.0 { let h = n[0].hypot(n[1]).max(1e-9); (n[0] / h * 0.999, n[1] / h * 0.999) } else { (n[0] / l, n[1] / l) };
        let c = ink.iter().fold(0.0, |s, v| s * 256.0 + (v.clamp(0.0, 1.0) * 255.0).round());
        for q in p {
            let z = self.g.at(q[0], q[1]);
            self.o.v.extend([q[0] as f32, q[1] as f32, z as f32, (q[2] - z) as f32, a as f32, b as f32, c as f32, 0.0, code, (q[2] - z) as f32, 16.5]);
        }
        self.o.t.extend((1..p.len() as u32 - 1).flat_map(|i| [k, k + i, k + i + 1]));
    }
    /// A bar between two points, `a` and `b` wide at its ends, with four sides.
    fn bar(&mut self, p: Q, q: Q, a: f64, b: f64, ink: Ink) {
        let d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
        let h = d[0].hypot(d[1]);
        // Two directions across it: a level one and the one square to both.
        let s = if h > 1e-6 { [-d[1] / h, d[0] / h, 0.0] } else { [1.0, 0.0, 0.0] };
        let l = (h * h + d[2] * d[2]).sqrt().max(1e-9);
        let u = [(s[1] * d[2] - s[2] * d[1]) / l, (s[2] * d[0] - s[0] * d[2]) / l, (s[0] * d[1] - s[1] * d[0]) / l];
        let at = |c: Q, w: f64, i: usize| { let (x, y) = [(1.0, 1.0), (-1.0, 1.0), (-1.0, -1.0), (1.0, -1.0)][i % 4]; [0, 1, 2].map(|k| c[k] + (s[k] * x + u[k] * y) * w / 2.0) };
        for i in 0..4 {
            let n = [[u[0], u[1], u[2]], [-s[0], -s[1], -s[2]], [-u[0], -u[1], -u[2]], s][i];
            self.face(&[at(p, a, i), at(p, a, i + 1), at(q, b, i + 1), at(q, b, i)], n, ink, -6.0);
        }
    }
    /// A round post.
    fn post(&mut self, c: P, z: (f64, f64), r: (f64, f64), ink: Ink) {
        let n = 8;
        let at = |i: usize, r: f64, z: f64| { let (s, k) = (i as f64 * std::f64::consts::TAU / n as f64).sin_cos(); [c[0] + k * r, c[1] + s * r, z] };
        for i in 0..n {
            let (s, k) = ((i as f64 + 0.5) * std::f64::consts::TAU / n as f64).sin_cos();
            self.face(&[at(i, r.0, z.0), at(i + 1, r.0, z.0), at(i + 1, r.1, z.1), at(i, r.1, z.1)], [k, s, 0.0], ink, -6.0);
        }
        self.face(&(0..n).map(|i| at(i, r.1, z.1)).collect::<Vec<_>>(), [0.0, 0.0, 1.0], ink, -6.0);
    }
    /// An outline raised from one height to another.
    fn block(&mut self, r: &[P], z: (f64, f64), ink: Ink) {
        for i in 0..r.len() {
            let (a, b) = (r[i], r[(i + 1) % r.len()]);
            self.face(&[[a[0], a[1], z.0], [b[0], b[1], z.0], [b[0], b[1], z.1], [a[0], a[1], z.1]], [a[1] - b[1], b[0] - a[0], 0.0], ink, -6.0);
        }
        self.lid(r, z.1, ink, -6.0);
    }
    fn lid(&mut self, r: &[P], z: f64, ink: Ink, code: f32) {
        let o = r[0];
        let Ok(t) = earcutr::earcut(&r.iter().flat_map(|p| [p[0] - o[0], p[1] - o[1]]).collect::<Vec<_>>(), &[], 2) else { return };
        for t in t.chunks(3) {
            self.face(&[0, 1, 2].map(|k| [r[t[k]][0], r[t[k]][1], z]), [0.0, 0.0, 1.0], ink, code);
        }
    }
    /// A wall that follows the ground.
    fn wall(&mut self, l: &[P], wide: f64, high: f64, ink: Ink) {
        let l = even(l, 12.0);
        let e = edges(&l, wide / 2.0);
        let mut way = 0.0;
        for i in 0..l.len() - 1 {
            let (first, long) = (self.o.v.len(), (l[i + 1][0] - l[i][0]).hypot(l[i + 1][1] - l[i][1]));
            let z = |p: P| self.g.at(p[0], p[1]);
            let (z0, z1) = (z(l[i]), z(l[i + 1]));
            let (a, b, c, d) = (e[i].0, e[i + 1].0, e[i + 1].1, e[i].1);
            let n = [a[0] - d[0], a[1] - d[1], 0.0];
            self.face(&[[a[0], a[1], z0 - 0.5], [b[0], b[1], z1 - 0.5], [b[0], b[1], z1 + high], [a[0], a[1], z0 + high]], n, ink, -6.0);
            for (k, c) in self.o.v[first..].chunks_exact_mut(crate::buildings::WIDE).enumerate() { c[7] = (way + if k == 1 || k == 2 { long } else { 0.0 }) as f32 }
            way += long;
            if wide > 0.2 {
                self.face(&[[d[0], d[1], z0 - 0.5], [c[0], c[1], z1 - 0.5], [c[0], c[1], z1 + high], [d[0], d[1], z0 + high]], n.map(|v| -v), ink, -6.0);
                self.face(&[[a[0], a[1], z0 + high], [b[0], b[1], z1 + high], [c[0], c[1], z1 + high], [d[0], d[1], z0 + high]], [0.0, 0.0, 1.0], ink.map(|v| v * 1.08), -6.0);
            }
        }
        if high > 3.0 {
            for p in &l { self.shade(*p, high) }
        }
    }
    fn shade(&mut self, p: P, high: f64) {
        let q = self.g.place(p[0], p[1]);
        let (i, j) = (q[0].round(), q[1].round());
        if i >= 0.0 && j >= 0.0 && (i as usize) < self.g.nx && (j as usize) < self.g.ny {
            let k = j as usize * self.g.nx + i as usize;
            self.o.tops.push((k, self.g.z[k] + high as f32));
        }
    }
    fn tree(&mut self, p: P, high: f64, wide: f64, kind: u8, own: f64) {
        self.o.trees.extend([p[0], p[1], self.g.at(p[0], p[1]), high, wide, f64::from(kind), own].map(|v| v as f32));
    }
}

/// The same line with points no farther apart than `step`.
fn even(l: &[P], step: f64) -> Vec<P> {
    let mut out = vec![l[0]];
    for w in l.windows(2) {
        let n = ((w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]) / step).ceil().max(1.0);
        out.extend((1..=n as usize).map(|i| { let t = i as f64 / n; [w[0][0] + (w[1][0] - w[0][0]) * t, w[0][1] + (w[1][1] - w[0][1]) * t] }));
    }
    out
}
/// Both edges of a band along a line: left and right of each point.
fn edges(l: &[P], half: f64) -> Vec<(P, P)> {
    (0..l.len()).map(|i| {
        let d = |a: P, b: P| { let l = (b[0] - a[0]).hypot(b[1] - a[1]).max(1e-9); [(b[0] - a[0]) / l, (b[1] - a[1]) / l] };
        let (p, q) = (d(l[i.max(1) - 1], l[i.max(1)]), d(l[i.min(l.len() - 2)], l[i.min(l.len() - 2) + 1]));
        let m = [p[0] + q[0], p[1] + q[1]];
        let s = m[0].hypot(m[1]).max(0.5);
        // At a bend the band stays as wide.
        let k = half * (2.0 / s).min(1.6) / s;
        ([l[i][0] - m[1] * k, l[i][1] + m[0] * k], [l[i][0] + m[1] * k, l[i][1] - m[0] * k])
    }).collect()
}
fn lot(i: f64, j: f64, k: u64) -> f64 {
    let h = ((i * 7.0).round() as i64 as u64) ^ ((j * 7.0).round() as i64 as u64).rotate_left(32) ^ k;
    let h = (h ^ h >> 31).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    ((h ^ h >> 29) >> 40) as f64 / (1u64 << 24) as f64
}

/// Everything, once all tiles are there. `tops`: the land with its houses, where no tree grows.
pub fn build(g: &Grid, mut list: Vec<Raw>, houses: &[House], tops: &[f32]) -> Things {
    let mut whole: HashMap<u64, (i64, i64)> = HashMap::new();
    for r in list.iter().filter(|r| r.kind == 3 && r.whole && r.id != 0) {
        whole.entry(r.id).or_insert(r.tile);
    }
    list.retain(|r| r.kind != 3 || whole.get(&r.id).is_none_or(|t| *t == r.tile));
    let mut m = Maker { g, o: Things::default() };
    bridges(&mut m, &list);
    for r in &list {
        match r.kind { 1 => point(&mut m, r, houses), 2 => line(&mut m, r), _ => barrier(&mut m, r, &r.parts[0]) }
    }
    trees(&mut m, &list, tops);
    m.o
}

fn barrier(m: &mut Maker, r: &Raw, l: &[P]) {
    let (wide, high, ink) = match r.class.as_str() {
        "city_wall" => (3.2, 5.5, [0.66, 0.62, 0.54]),
        "wall" => (0.35, 2.0, [0.70, 0.67, 0.62]),
        "retaining_wall" => (0.6, 1.4, CONCRETE),
        // Seen through: see the graphics.
        "fence" => (0.08, 1.5, [0.48, 0.51, 0.48]),
        "hedge" => (1.0, 1.4, [0.20, 0.33, 0.15]),
        "guard_rail" | "jersey_barrier" => (0.3, 0.8, STEEL),
        "breakwater" => (9.0, 2.5, [0.55, 0.54, 0.51]),
        _ => return,
    };
    if r.kind == 3 && r.class == "breakwater" {
        let z = l.iter().map(|p| m.g.at(p[0], p[1])).fold(f64::MIN, f64::max).max(0.0) + 2.0;
        m.block(l, (z - 6.0, z), ink);
    } else {
        let mut l = l.to_vec();
        if r.kind == 3 { l.push(l[0]) }
        let first = m.o.v.len();
        m.wall(&l, r.size("width").unwrap_or(wide).min(30.0), r.high(high).min(40.0), ink);
        if r.class == "fence" { for c in m.o.v[first..].chunks_exact_mut(crate::buildings::WIDE) { c[8] = -9.0 } }
    }
    m.o.walls += 1;
}
fn line(m: &mut Maker, r: &Raw) {
    for l in r.parts.iter().filter(|l| l.len() > 1) {
        match r.class.as_str() {
            "power_line" | "minor_line" => wires(m, l, r.class == "power_line" && !matches!(r.tag("line"), "bay" | "busbar")),
            _ => barrier(m, r, l),
        }
    }
}
/// Wires from mast to mast; they hang through.
fn wires(m: &mut Maker, l: &[P], big: bool) {
    let (top, arms, thick): (f64, &[(f64, f64)], f64) = if big { (32.0, &[(-5.0, -3.0), (5.0, -3.0), (-6.5, -9.0), (6.5, -9.0), (-5.0, -15.0), (5.0, -15.0)], 0.16) } else { (9.5, &[(-0.8, -0.3), (0.8, -0.3)], 0.06) };
    let e = edges(l, 1.0);
    for i in 0..l.len() - 1 {
        let (a, b) = (l[i], l[i + 1]);
        let long = (b[0] - a[0]).hypot(b[1] - a[1]);
        if long < 3.0 {
            continue;
        }
        let n = (long / 30.0).ceil().clamp(2.0, 12.0) as usize;
        for (side, low) in arms {
            let end = |k: usize| { let (p, q) = (l[k], e[k].0); [p[0] + (q[0] - p[0]) * side, p[1] + (q[1] - p[1]) * side, m.g.at(p[0], p[1]) + top + low] };
            let (p, q) = (end(i), end(i + 1));
            let at = |t: f64| [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, p[2] + (q[2] - p[2]) * t - long * 0.1 * t * (1.0 - t)];
            for k in 0..n {
                m.bar(at(k as f64 / n as f64), at((k + 1) as f64 / n as f64), thick, thick, DARK);
            }
        }
    }
}
const MOST_LAMPS: usize = 8000;
fn point(m: &mut Maker, r: &Raw, houses: &[House]) {
    let p = r.parts[0][0];
    let z = m.g.at(p[0], p[1]);
    let kind = r.class.as_str();
    match kind {
        "street_lamp" | "lighting" => {
            if r.tag("support").contains("wall") || r.tag("lamp_mount").contains("wall") || m.o.lamps >= MOST_LAMPS {
                return;
            }
            m.o.lamps += 1;
            let h = r.high(7.0).min(30.0);
            m.bar([p[0], p[1], z], [p[0], p[1], z + h], 0.18, 0.12, DARK);
            let lamp = m.o.v.len();
            m.bar([p[0] - 0.5, p[1], z + h], [p[0] + 0.5, p[1], z + h], 0.22, 0.22, WHITE);
            for c in m.o.v[lamp..].chunks_exact_mut(crate::buildings::WIDE) { c[8] = -8.0 }
            return;
        }
        "power_tower" => {
            let h = r.high(36.0);
            let w = h * 0.11;
            for (x, y) in [(-1.0, -1.0), (-1.0, 1.0), (1.0, 1.0), (1.0, -1.0)] {
                m.bar([p[0] + x * w, p[1] + y * w, z], [p[0] + x * 0.5, p[1] + y * 0.5, z + h], 0.45, 0.25, STEEL);
                // The struts between the legs.
                for k in 0..4 {
                    let (a, b) = (f64::from(k) / 4.0, f64::from(k + 1) / 4.0);
                    let s = |t: f64| w + (0.5 - w) * t;
                    let (u, v) = if x == y { (-x, y) } else { (x, -y) };
                    m.bar([p[0] + x * s(a), p[1] + y * s(a), z + h * a], [p[0] + u * s(b), p[1] + v * s(b), z + h * b], 0.22, 0.2, STEEL);
                }
            }
            for (k, l) in [(0.90, 5.5), (0.74, 7.0), (0.58, 5.5)] {
                // The arms stand square to nothing we know: a cross serves every line.
                m.bar([p[0] - l, p[1], z + h * k], [p[0] + l, p[1], z + h * k], 0.3, 0.3, STEEL);
                m.bar([p[0], p[1] - l, z + h * k], [p[0], p[1] + l, z + h * k], 0.3, 0.3, STEEL);
            }
        }
        "power_pole" | "communication_pole" => m.bar([p[0], p[1], z], [p[0], p[1], z + r.high(10.0)], 0.35, 0.22, [0.55, 0.50, 0.44]),
        "flagpole" => m.bar([p[0], p[1], z], [p[0], p[1], z + r.high(12.0)], 0.25, 0.12, WHITE),
        "generator" => {
            if r.tag("generator:source") != "wind" {
                return;
            }
            let d = r.size("rotor:diameter").unwrap_or(80.0);
            let h = r.size("height:hub").unwrap_or_else(|| r.size("height").map_or(d, |h| if h > d * 1.3 { h - d / 2.0 } else { h }));
            m.post(p, (z - 1.0, z + h), (h * 0.026, h * 0.016), WHITE);
            m.bar([p[0], p[1] + h * 0.06, z + h], [p[0], p[1] - h * 0.05, z + h], h * 0.045, h * 0.04, WHITE);
            let own = lot(p[0], p[1], 3) * 2.1;
            for k in 0..3 {
                let (s, c) = (own + f64::from(k) * std::f64::consts::TAU / 3.0).sin_cos();
                let hub = [p[0], p[1] - h * 0.055, z + h];
                m.bar(hub, [hub[0] + s * d / 2.0, hub[1], hub[2] + c * d / 2.0], d * 0.035, d * 0.008, WHITE);
            }
        }
        "communication_tower" | "radio_mast" | "mobile_phone_tower" | "monitoring" | "observation" | "watchtower" | "chimney" | "water_tower" | "lighthouse" | "obelisk" => {
            // An aerial on a house is too small to be seen, and a tower may be there as a building.
            let inside = houses.iter().any(|h| (h.rings[0][0][0] - p[0]).abs() < 200.0 && (h.rings[0][0][1] - p[1]).abs() < 200.0 && within(&h.rings[0], p));
            if inside || r.tag("location").contains("roof") {
                return;
            }
            let h = r.high(match kind { "communication_tower" | "radio_mast" => 45.0, "chimney" => 40.0, "mobile_phone_tower" | "water_tower" => 25.0, "lighthouse" => 14.0, _ => 12.0 });
            match kind {
                "chimney" => m.post(p, (z - 1.0, z + h), (h * 0.05, h * 0.03), [0.74, 0.66, 0.60]),
                "lighthouse" => {
                    m.post(p, (z - 1.0, z + h * 0.85), (h * 0.14, h * 0.09), WHITE);
                    m.post(p, (z + h * 0.85, z + h), (h * 0.07, h * 0.05), [0.75, 0.16, 0.12]);
                }
                "water_tower" => {
                    m.post(p, (z - 1.0, z + h * 0.7), (h * 0.07, h * 0.07), CONCRETE);
                    m.post(p, (z + h * 0.7, z + h), (h * 0.2, h * 0.24), CONCRETE);
                }
                "obelisk" => m.bar([p[0], p[1], z], [p[0], p[1], z + h], h * 0.12, h * 0.06, [0.78, 0.74, 0.66]),
                _ => {
                    let w = (h * 0.05).max(0.8);
                    for k in 0..6 {
                        let (a, b) = (f64::from(k) / 6.0, f64::from(k + 1) / 6.0);
                        m.bar([p[0], p[1], z + h * a], [p[0], p[1], z + h * b], w * (1.0 - 0.75 * a), w * (1.0 - 0.75 * b), if k % 2 == 0 { [0.80, 0.24, 0.17] } else { WHITE });
                    }
                }
            }
            m.shade(p, h);
        }
        _ => return,
    }
    m.o.masts += 1;
}

// ───────────── bridges

/// A point of the web of bridges.
struct Node { p: P, ground: f64, near: Vec<(usize, f64)>, level: f64, z: f64, open: bool, tall: f64 }
/// Spreads values along the web: each point gets the best of `from − slope · way` over all others.
fn spread(nodes: &[Node], v: &mut [f64], slope: f64) {
    #[derive(PartialEq)]
    struct Item(f64, usize);
    impl Eq for Item {}
    impl PartialOrd for Item { fn partial_cmp(&self, o: &Item) -> Option<std::cmp::Ordering> { Some(self.cmp(o)) } }
    impl Ord for Item { fn cmp(&self, o: &Item) -> std::cmp::Ordering { self.0.total_cmp(&o.0).then(self.1.cmp(&o.1)) } }
    let mut heap: BinaryHeap<Item> = v.iter().enumerate().filter(|(_, z)| z.is_finite()).map(|(i, z)| Item(*z, i)).collect();
    while let Some(Item(z, i)) = heap.pop() {
        if z < v[i] {
            continue;
        }
        for (j, l) in &nodes[i].near {
            let n = z - slope * l;
            if n > v[*j] + 1e-9 {
                v[*j] = n;
                heap.push(Item(n, *j));
            }
        }
    }
}
fn wide(r: &Raw) -> (f64, Ink) {
    let way = r.tag("highway");
    let lanes = r.size("lanes");
    if !r.tag("railway").is_empty() {
        return (5.0, [0.45, 0.42, 0.39]);
    }
    let usual = match way {
        "motorway" | "trunk" => 3.0,
        "primary" | "secondary" | "tertiary" | "residential" | "unclassified" | "living_street" => 2.0,
        "motorway_link" | "trunk_link" | "primary_link" | "secondary_link" | "tertiary_link" | "service" => 1.0,
        _ => return (r.size("width").unwrap_or(3.0).clamp(1.5, 40.0), [0.62, 0.57, 0.50]),
    };
    (r.size("width").filter(|w| *w > 3.0 && *w < 60.0).unwrap_or(lanes.unwrap_or(usual).min(12.0) * 3.4 + 1.8), DARK)
}
fn is_bridge(r: &Raw) -> bool {
    matches!(r.class.as_str(), "bridge" | "viaduct" | "trestle" | "aqueduct" | "boardwalk" | "cantilever" | "movable" | "covered")
}
fn bridges(m: &mut Maker, list: &[Raw]) {
    let g = m.g;
    let pylons = pylons(list);
    let mut nodes: Vec<Node> = vec![];
    let mut cells: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    let (w2, h2) = (g.region.w / 2.0, g.region.h / 2.0);
    let mut decks: Vec<(Vec<usize>, &Raw)> = vec![];
    for r in list.iter().filter(|r| r.kind == 2 && is_bridge(r)) {
        for l in r.parts.iter().filter(|l| l.len() > 1) {
            let mut ids: Vec<usize> = vec![];
            let pts = even(l, 14.0);
            for (k, p) in pts.iter().enumerate() {
                let c = ((p[0] / 3.0).floor() as i64, (p[1] / 3.0).floor() as i64);
                // Ends meet other bridges where they lie on one another; on the way they pass over them.
                let end = k == 0 || k == pts.len() - 1 || l.contains(p);
                let old = if end { (-1..=1).flat_map(|i| (-1..=1).map(move |j| (c.0 + i, c.1 + j))).filter_map(|k| cells.get(&k)).flatten().copied().find(|i| (nodes[*i].p[0] - p[0]).hypot(nodes[*i].p[1] - p[1]) < 1.6) } else { None };
                let id = old.unwrap_or_else(|| {
                    let open = w2 - p[0].abs() < 3.0 || h2 - p[1].abs() < 3.0;
                    nodes.push(Node { p: *p, ground: g.at(p[0], p[1]), near: vec![], level: 0.0, z: 0.0, open, tall: f64::NEG_INFINITY });
                    if end { cells.entry(c).or_default().push(nodes.len() - 1) }
                    nodes.len() - 1
                });
                nodes[id].level = nodes[id].level.max(if r.class == "boardwalk" { 0.0 } else { r.level.max(1.0) });
                if let Some(last) = ids.last().copied().filter(|l| *l != id) {
                    let d = (nodes[last].p[0] - p[0]).hypot(nodes[last].p[1] - p[1]);
                    nodes[last].near.push((id, d));
                    nodes[id].near.push((last, d));
                }
                if ids.last() != Some(&id) { ids.push(id) }
            }
            if ids.len() > 1 { decks.push((ids, r)) }
        }
    }
    if !nodes.is_empty() {
        // Where a bridge ends it lies on the ground. From there it may fall a little, never into the valley.
        let none = f64::NEG_INFINITY;
        let anchor: Vec<bool> = nodes.iter().map(|n| n.near.len() < 2 && !n.open).collect();
        let mut way: Vec<f64> = anchor.iter().map(|a| if *a { 0.0 } else { none }).collect();
        spread(&nodes, &mut way, 1.0);
        let mut low: Vec<f64> = nodes.iter().zip(&anchor).map(|(n, a)| if *a { n.ground + 0.3 } else { none }).collect();
        spread(&nodes, &mut low, 0.012);
        // Under the cables between high pylons ships pass.
        let mut tall = vec![none; nodes.len()];
        for p in pylons.iter().filter(|p| p.high > 40.0) {
            for (i, n) in nodes.iter().enumerate() {
                if (n.p[0] - p.p[0]).hypot(n.p[1] - p.p[1]) < 30.0 { tall[i] = tall[i].max(p.high * 0.3) }
            }
        }
        spread(&nodes, &mut tall, 0.02);
        let mut z: Vec<f64> = (0..nodes.len()).map(|i| {
            let n = &nodes[i];
            let want = (n.level * 5.5).max(tall[i]).max(0.6);
            let far = if way[i].is_finite() { -way[i] } else { 1e9 };
            low[i].max(n.ground + want.min(0.3 + 0.055 * far))
        }).collect();
        spread(&nodes, &mut z, 0.055);
        for _ in 0..6 {
            let old = z.clone();
            for (i, n) in nodes.iter().enumerate().filter(|(i, _)| !anchor[*i]) {
                let (s, k) = n.near.iter().fold((old[i], 1.0), |(s, k), (j, _)| (s + old[*j], k + 1.0));
                z[i] = (s / k).max(n.ground + 0.3);
            }
        }
        for (n, (z, t)) in nodes.iter_mut().zip(z.into_iter().zip(tall)) {
            n.z = z;
            n.tall = t;
        }
    }
    for (ids, r) in &decks {
        deck(m, &nodes, ids, r);
        m.o.bridges += 1;
    }
    // Areas that no road runs over: squares and green on bridges, landing stages.
    for r in list.iter().filter(|r| r.class == "pier" || r.kind == 3 && is_bridge(r)) {
        if r.kind == 3 {
            let ring = &r.parts[0];
            let over = r.class != "pier" && nodes.iter().any(|n| within(ring, n.p));
            if over || r.class != "pier" && r.tag("highway").is_empty() {
                continue;
            }
            let hs: Vec<f64> = ring.iter().map(|p| g.at(p[0], p[1])).collect();
            let z = hs.iter().copied().fold(f64::MIN, f64::max) + if r.class == "pier" { 1.2 } else { 0.5 };
            let low = hs.iter().copied().fold(f64::MAX, f64::min);
            m.block(ring, (if r.class == "pier" { low - 1.0 } else { z - 1.2 }, z - 0.02), CONCRETE);
            m.lid(ring, z, [0.62, 0.60, 0.55], -7.0);
        } else if r.class == "pier" {
            for l in r.parts.iter().filter(|l| l.len() > 1) { m.wall(l, r.size("width").unwrap_or(3.0).clamp(1.0, 40.0), 1.2, [0.58, 0.52, 0.44]) }
        } else { continue }
        m.o.bridges += usize::from(r.class != "pier");
    }
    for p in &pylons {
        let z = g.at(p.p[0], p.p[1]);
        let f = Frame::of(&p.r);
        if p.high < 45.0 || f.l < 1.7 * f.w || f.l < 7.0 {
            // What carries a road ends below it.
            let under = nodes.iter().filter(|n| within(&p.r, n.p)).map(|n| n.z - 1.3).fold(f64::MAX, f64::min);
            let top = if p.pylon { z + p.high } else { (z + p.high).min(under) };
            if top > z + 0.5 { m.block(&p.r, (z - 2.0, top), p.ink) }
            continue;
        }
        // A gate: two legs, the road between them, beams above and below it.
        let leg = (f.l * 0.42).min((f.w * 1.3).max(2.5));
        for s in [-1.0, 1.0] {
            let (a, b) = (s * f.l, s * (f.l - leg));
            m.block(&f.rect(a.min(b), a.max(b), -f.w, f.w), (z - 2.0, z + p.high), p.ink);
        }
        let road = nodes.iter().filter(|n| (n.p[0] - p.p[0]).hypot(n.p[1] - p.p[1]) < f.l + 6.0).map(|n| n.z).fold(f64::MIN, f64::max);
        let thick = (p.high * 0.05).clamp(2.5, 6.0);
        let (top, mut beams) = (z + p.high, vec![z + p.high - thick]);
        if road > z + 8.0 { beams.push(road - 1.4 - thick) }
        if top - road > 45.0 { beams.push((top + road.max(z)) / 2.0) }
        for b in beams { m.block(&f.rect(leg - f.l, f.l - leg, -f.w * 0.7, f.w * 0.7), (b, b + thick), p.ink) }
    }
    let high: Vec<(P, f64)> = pylons.iter().filter(|p| p.high > 40.0).map(|p| (p.p, p.high)).collect();
    cables(m, &nodes, list, &high);
}
fn deck(m: &mut Maker, nodes: &[Node], ids: &[usize], r: &Raw) {
    let (w, ink) = wide(r);
    let l: Vec<P> = ids.iter().map(|i| nodes[*i].p).collect();
    let z: Vec<f64> = ids.iter().map(|i| nodes[*i].z).collect();
    let e = edges(&l, w / 2.0);
    let thick = if w < 4.0 { 0.5 } else { 1.3 };
    let rail = if r.class == "boardwalk" { 0.0 } else { 0.95 };
    for i in 0..l.len() - 1 {
        let (a, b, c, d) = (e[i].0, e[i + 1].0, e[i + 1].1, e[i].1);
        let (p, q) = (z[i], z[i + 1]);
        let n = [a[0] - d[0], a[1] - d[1], 0.0];
        m.face(&[[a[0], a[1], p], [b[0], b[1], q], [c[0], c[1], q], [d[0], d[1], p]], [0.0, 0.0, 1.0], ink, -7.0);
        m.face(&[[a[0], a[1], p - thick], [b[0], b[1], q - thick], [c[0], c[1], q - thick], [d[0], d[1], p - thick]], [0.0, 0.0, 1.0], ink.map(|v| v * 0.45), -6.0);
        m.face(&[[a[0], a[1], p - thick], [b[0], b[1], q - thick], [b[0], b[1], q + rail], [a[0], a[1], p + rail]], n, CONCRETE, -6.0);
        m.face(&[[d[0], d[1], p - thick], [c[0], c[1], q - thick], [c[0], c[1], q + rail], [d[0], d[1], p + rail]], n.map(|v| -v), CONCRETE, -6.0);
    }
    // Piers, except where cables carry it.
    let mut since = 18.0;
    for i in 0..l.len() {
        if i > 0 { since += (l[i][0] - l[i - 1][0]).hypot(l[i][1] - l[i - 1][1]) }
        let n = &nodes[ids[i]];
        let free = n.z - thick - n.ground;
        if free < 12.0 && free > 1.5 { m.shade(n.p, n.z - n.ground) }
        if since < 36.0 || free < 2.2 || n.tall > 12.0 {
            continue;
        }
        since = 0.0;
        let d = [e[i].0[0] - e[i].1[0], e[i].0[1] - e[i].1[1]];
        let k = d[0].hypot(d[1]).max(1e-9);
        let (u, half) = ([d[0] / k, d[1] / k], (w * 0.3).max(0.5));
        let t = if w < 4.0 { 0.35 } else { 0.9 };
        let f = Frame { c: n.p, u, l: half, w: t, fit: 1.0 };
        m.block(&f.rect(-half, half, -t, t), (n.ground - 2.0, n.z - thick + 0.05), CONCRETE);
    }
}
/// Cables from pylon to pylon, or from the pylon down to the deck.
fn cables(m: &mut Maker, nodes: &[Node], list: &[Raw], pylons: &[(P, f64)]) {
    // Legs that stand side by side are one tower.
    let mut towers: Vec<(Vec<P>, f64)> = vec![];
    for (p, h) in pylons {
        match towers.iter_mut().find(|t| t.0.iter().any(|q| (q[0] - p[0]).hypot(q[1] - p[1]) < 55.0)) {
            Some(t) => { t.0.push(*p); t.1 = t.1.max(*h) }
            None => towers.push((vec![*p], *h)),
        }
    }
    let mid = |t: &[P]| [t.iter().map(|p| p[0]).sum::<f64>() / t.len() as f64, t.iter().map(|p| p[1]).sum::<f64>() / t.len() as f64];
    let way = |a: P, b: P| (a[0] - b[0]).hypot(a[1] - b[1]);
    let deck = |p: P| nodes.iter().filter(|n| way(n.p, p) < 30.0).min_by(|a, b| way(a.p, p).total_cmp(&way(b.p, p))).map(|n| n.z);
    for i in 0..towers.len() {
        let a = mid(&towers[i].0);
        let sort = list.iter().filter(|r| r.kind > 1 && is_bridge(r)).filter(|r| !r.tag("bridge:structure").is_empty()).filter(|r| r.parts[0].iter().any(|p| way(*p, a) < 700.0) && (matches!(r.tag("bridge:structure"), "suspension" | "cable-stayed"))).map(|r| r.tag("bridge:structure")).next();
        let Some(j) = (0..towers.len()).filter(|j| *j != i && (towers[*j].1 / towers[i].1 - 1.0).abs() < 0.25).filter(|j| {
            // One bridge runs from the one to the other.
            let b = mid(&towers[*j].0);
            [0.2, 0.4, 0.6, 0.8].iter().all(|t| deck([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]).is_some())
        }).min_by(|x, y| way(mid(&towers[*x].0), a).total_cmp(&way(mid(&towers[*y].0), a))) else { continue };
        let b = mid(&towers[j].0);
        let long = way(a, b);
        if !(120.0..2200.0).contains(&long) {
            continue;
        }
        // The longest spans hang, also where nobody wrote it down.
        let Some(sort) = sort.or((long > 350.0).then_some("suspension")) else { continue };
        let u = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
        let half = towers[i].0.iter().map(|p| ((p[0] - a[0]) * u[1] - (p[1] - a[1]) * u[0]).abs()).fold(0.0, f64::max).max(7.0);
        let (top, other) = (m.g.at(a[0], a[1]) + towers[i].1 - 1.0, m.g.at(b[0], b[1]) + towers[j].1 - 1.0);
        for side in [-half, half] {
            let at = |d: f64| [a[0] + u[0] * d + u[1] * side, a[1] + u[1] * d - u[0] * side];
            let flat = |d: f64| deck([a[0] + u[0] * d, a[1] + u[1] * d]);
            let head = { let p = at(0.0); [p[0], p[1], top] };
            if sort == "cable-stayed" {
                let reach = (long / 2.0).min(towers[i].1 * 2.4);
                for k in 1..=(reach / 14.0) as i32 {
                    for s in [-1.0, 1.0] {
                        let d = s * f64::from(k) * 14.0;
                        let p = at(d);
                        if let Some(z) = flat(d).filter(|_| m.g.inside(p[0], p[1])) {
                            m.bar([head[0], head[1], top - f64::from(k) * 0.4], [p[0], p[1], z], 0.3, 0.3, WHITE);
                        }
                    }
                }
                continue;
            }
            // Each pair once for the middle, each tower for its own way down to the shore.
            let Some(low) = flat(long / 2.0) else { continue };
            let low = low + 3.0;
            let mut spans: Vec<(f64, Box<dyn Fn(f64) -> f64>)> = vec![];
            if i < j { spans.push((long, Box::new(move |t: f64| { let (e, s) = (top + (other - top) * t, 4.0 * t * (1.0 - t)); e + (low - (top + other) / 2.0) * s }))) }
            let back = (long * 0.4).min(towers[i].1 * 4.0);
            if let Some(foot) = flat(-back) { spans.push((-back, Box::new(move |t: f64| top + (foot + 1.0 - top) * (1.0 - (1.0 - t).powf(1.5))))) }
            for (reach, z) in &spans {
                let n = (reach.abs() / 16.0).ceil().max(4.0) as i32;
                let p = |k: i32| { let t = f64::from(k) / f64::from(n); let q = at(reach * t); [q[0], q[1], z(t)] };
                for k in 0..n {
                    let (c, d) = (p(k), p(k + 1));
                    if !m.g.inside(c[0], c[1]) || !m.g.inside(d[0], d[1]) {
                        break;
                    }
                    m.bar(c, d, 0.9, 0.9, STEEL);
                    if let Some(f) = flat(reach * f64::from(k + 1) / f64::from(n)).filter(|f| d[2] - f > 2.0) {
                        m.bar(d, [d[0], d[1], f], 0.25, 0.25, STEEL);
                    }
                }
            }
        }
    }
}

// ───────────── trees

/// More would only slow the picture down.
const MOST_TREES: usize = 90_000;
fn needles(r: &Raw) -> Option<bool> {
    let genus = r.tag("genus").to_string() + r.tag("species") + r.tag("taxon");
    match r.tag("leaf_type") {
        "needleleaved" => Some(true),
        "broadleaved" => Some(false),
        _ if ["Pinus", "Picea", "Abies", "Cedrus", "Juniperus", "Larix", "Metasequoia", "Cupressus"].iter().any(|g| genus.contains(g)) => Some(true),
        _ => None,
    }
}
fn trees(m: &mut Maker, list: &[Raw], tops: &[f32]) {
    let g = m.g;
    let mut single: Vec<(P, f64, f64, u8, f64)> = vec![];
    for r in list.iter().filter(|r| r.kind < 3) {
        let high = r.high(0.0).min(90.0);
        let crown = r.size("diameter_crown").map(|d| (d / 2.0).min(18.0));
        let mut add = |p: P| {
            let own = lot(p[0], p[1], 11);
            let pine = needles(r).unwrap_or(false);
            let bush = r.class == "shrub";
            let h = if high > 0.5 { high } else if bush { 1.2 + own } else { 7.0 + 4.5 * own };
            single.push((p, h, crown.unwrap_or(if bush { 1.1 } else if pine { h * 0.24 } else { h * 0.33 }), if bush { 2 } else { u8::from(pine) }, own));
        };
        match r.class.as_str() {
            "tree" | "shrub" => for p in r.parts.iter().flatten() { add(*p) },
            "tree_row" => for l in r.parts.iter().filter(|l| l.len() > 1) { for p in even(l, 8.0) { add(p) } },
            _ => {}
        }
    }
    // Thinned evenly where there are too many.
    let keep = MOST_TREES as f64 / single.len().max(1) as f64;
    for (p, h, w, k, own) in &single {
        if *own <= keep {
            m.tree(*p, *h, *w, *k, *own);
        }
    }
    let woods: Vec<&Raw> = list.iter().filter(|r| r.kind == 3 && matches!(r.class.as_str(), "wood" | "forest")).collect();
    let all: f64 = woods.iter().map(|r| area(&r.parts[0]) - r.parts[1..].iter().map(|h| area(h)).sum::<f64>()).sum();
    let room = MOST_TREES.saturating_sub(m.o.trees.len() / TREE) as f64;
    let step = (all.max(1.0) / room.max(1.0)).sqrt().max(6.5);
    // Seen from so far the photo of a wood is better than a few trees.
    if step > 16.0 {
        return;
    }
    for r in woods {
        let ring = &r.parts[0];
        let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
        for p in ring { for k in 0..2 { lo[k] = lo[k].min(p[k]); hi[k] = hi[k].max(p[k]) } }
        let pine = needles(r);
        // Row by row: between the crossings of an even line with the edges lies the wood.
        for j in (lo[1] / step).floor() as i64..=(hi[1] / step).ceil() as i64 {
            let y = (j as f64 + 0.5) * step;
            let mut xs: Vec<f64> = r.parts.iter().flat_map(|r| (0..r.len()).filter_map(move |i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); ((a[1] <= y) != (b[1] <= y)).then(|| a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])) })).collect();
            xs.sort_by(f64::total_cmp);
            for s in xs.chunks_exact(2) {
                for i in (s[0] / step).ceil() as i64..=(s[1] / step).floor() as i64 {
                    let (a, b) = (lot(i as f64, j as f64, 5), lot(i as f64, j as f64, 6));
                    let p = [(i as f64 + (a - 0.5) * 0.8) * step, y + (b - 0.5) * 0.8 * step];
                    let q = g.place(p[0], p[1]);
                    let k = q[1].round().clamp(0.0, g.ny as f64 - 1.0) as usize * g.nx + q[0].round().clamp(0.0, g.nx as f64 - 1.0) as usize;
                    if !g.inside(p[0], p[1]) || tops[k] > g.z[k] + 1.0 {
                        continue;
                    }
                    let own = lot(p[0], p[1], 7);
                    let needle = pine.unwrap_or(own < 0.4);
                    let h = (9.0 + 6.0 * own) * (step / 6.5).powf(0.35);
                    m.tree(p, h, step * if needle { 0.46 } else { 0.62 }, u8::from(needle), own);
                }
            }
        }
    }
    // Shade of trees, where the land is fine enough to show it.
    if g.cell()[0] < 7.0 {
        let all: Vec<(P, f64)> = m.o.trees.chunks(TREE).filter(|t| t[3] > 4.0).map(|t| ([f64::from(t[0]), f64::from(t[1])], f64::from(t[3]) * 0.75)).collect();
        for (p, h) in all { m.shade(p, h) }
    }
}
pub fn told(t: &Things) -> Value {
    json!({ "trees": t.trees.len() / TREE, "bridges": t.bridges, "walls": t.walls, "masts": t.masts, "lamps": t.lamps })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::buildings::WIDE;
    use crate::geo::Region;

    /// A valley from north to south, 40 m deep, 300 m wide.
    fn valley() -> Grid {
        let n = 301;
        Grid { region: Region { lon: 127.0, lat: 37.5, w: 1500.0, h: 1500.0 }, nx: n, ny: n, z: (0..n * n).map(|k| if ((k % n) as f64 * 5.0 - 750.0).abs() < 150.0 { 10.0 } else { 50.0 }).collect() }
    }
    fn thing(kind: u64, class: &str, tags: Value, parts: Vec<Vec<P>>) -> Raw {
        Raw { id: 0, tile: (0, 0), whole: true, kind, class: class.into(), tags, level: 1.0, height: None, parts }
    }
    fn made(g: &Grid, l: Vec<Raw>) -> Things {
        let t = build(g, l, &[], &g.z);
        assert!(t.v.iter().all(|v| v.is_finite()) && t.t.iter().all(|i| (*i as usize) < t.v.len() / WIDE));
        t
    }
    #[test]
    fn a_bridge_crosses_the_valley() {
        let g = valley();
        // In two pieces that meet in the middle, as tiles and maps cut them.
        let road = || json!({ "highway": "primary", "lanes": "4" });
        let t = made(&g, vec![thing(2, "bridge", road(), vec![vec![[-200.0, 0.0], [0.0, 0.0]]]), thing(2, "bridge", road(), vec![vec![[0.4, 0.3], [200.0, 0.0]]])]);
        let deck: Vec<(f32, f32)> = t.v.chunks(WIDE).filter(|c| c[8] == -7.0).map(|c| (c[0], c[2] + c[3])).collect();
        assert!(deck.iter().all(|d| d.1 > 48.0 && d.1 < 58.0), "{deck:?}");
        let (lo, hi) = deck.iter().fold((f32::MAX, f32::MIN), |(a, b), d| (a.min(d.0), b.max(d.0)));
        assert!((lo + 200.0).abs() < 1.0 && (hi - 200.0).abs() < 1.0 && t.bridges == 2);
        // Four lanes, and piers that stand on the floor of the valley.
        let wide = t.v.chunks(WIDE).filter(|c| c[8] == -7.0).map(|c| c[1]).fold(0.0, f32::max);
        assert!((6.5..9.0).contains(&wide), "{wide}");
        assert!(t.v.chunks(WIDE).any(|c| c[2] + c[3] < 10.0));
    }
    #[test]
    fn an_overpass_rises_and_comes_down() {
        let g = Grid { z: vec![20.0; 301 * 301], ..valley() };
        let t = made(&g, vec![thing(2, "bridge", json!({ "highway": "trunk" }), vec![vec![[-250.0, 0.0], [250.0, 0.0]]])]);
        let at = |x: f32| t.v.chunks(WIDE).filter(|c| c[8] == -7.0 && (c[0] - x).abs() < 8.0).map(|c| c[3]).fold(0.0, f32::max);
        assert!(at(-250.0) < 2.0 && at(250.0) < 2.0 && (5.0..6.5).contains(&at(0.0)), "{} {} {}", at(-250.0), at(0.0), at(250.0));
    }
    #[test]
    fn cables_hang_between_pylons() {
        let g = Grid { z: vec![0.0; 301 * 301], ..valley() };
        let leg = |x: f64, y: f64| Raw { height: Some(105.0), ..thing(3, "bridge_support", Value::Null, vec![vec![[x - 2.0, y - 2.0], [x - 2.0, y + 2.0], [x + 2.0, y + 2.0], [x + 2.0, y - 2.0]]]) };
        let road = |kind: &str| thing(2, "bridge", json!({ "highway": "trunk", "bridge:structure": kind }), vec![vec![[-700.0, 0.0], [700.0, 0.0]]]);
        for kind in ["suspension", "cable-stayed"] {
            let t = made(&g, vec![leg(-250.0, 0.0), leg(250.0, 0.0), road(kind)]);
            let bare = made(&g, vec![leg(-150.0, 0.0), leg(150.0, 0.0), road("beam")]);
            assert!(t.t.len() > bare.t.len() + 1000, "{kind}: no cables");
            assert!(t.v.chunks(WIDE).map(|c| c[3]).fold(0.0, f32::max) < 106.0);
        }
    }
    #[test]
    fn a_pylon_is_no_hill_and_no_house() {
        let mut g = Grid { z: vec![2.0; 301 * 301], ..valley() };
        for j in 145..156 { for i in 145..156 { g.z[j * 301 + i] = 80.0 } }
        let ring = vec![[-6.0, -6.0], [-6.0, 6.0], [6.0, 6.0], [6.0, -6.0]];
        let list = vec![Raw { height: Some(83.0), ..thing(3, "bridge_support", Value::Null, vec![ring.clone()]) }];
        let house = |h: f64, x: f64| House { rings: vec![ring.iter().map(|p| [p[0] + x, p[1]]).collect()], height: h, ..House::default() };
        let mut houses = vec![house(83.0, 0.0), house(83.0, 40.0), house(9.0, 20.0)];
        let (n, l) = clear(&g, &list, &mut houses).unwrap();
        assert!(houses.len() == 2 && n.at(0.0, 0.0) < 4.0 && l.len() == 121);
        // A real hill goes on behind it.
        let hill = Grid { z: (0..301 * 301).map(|k| (k % 301) as f32).collect(), ..valley() };
        assert!(clear(&hill, &list, &mut houses).is_none_or(|(n, _)| (n.at(0.0, 0.0) - 150.0).abs() < 15.0));
    }
    #[test]
    fn trees_stand_where_they_are() {
        let g = valley();
        let mut tops = g.z.clone();
        for j in 0..301 { for i in 0..60 { tops[j * 301 + i] += 20.0 } }
        let wood = thing(3, "wood", json!({ "leaf_type": "needleleaved" }), vec![vec![[-700.0, 200.0], [-700.0, 400.0], [-300.0, 400.0], [-300.0, 200.0]], vec![[-400.0, 250.0], [-350.0, 250.0], [-350.0, 300.0], [-400.0, 300.0]]]);
        let t = build(&g, vec![thing(1, "tree", json!({ "height": "18 m", "diameter_crown": "12" }), vec![vec![[300.0, 5.0]]]), thing(2, "tree_row", Value::Null, vec![vec![[300.0, 100.0], [380.0, 100.0]]]), wood], &[], &tops);
        let l: Vec<&[f32]> = t.trees.chunks(TREE).collect();
        assert!(l[0][..6] == [300.0, 5.0, 50.0, 18.0, 6.0, 0.0], "{:?}", l[0]);
        assert_eq!(l.iter().filter(|t| t[1] == 100.0).count(), 11);
        let wood: Vec<_> = l.iter().filter(|t| t[1] > 150.0).collect();
        // 250 m of 400 m are built over, a clearing is left out.
        assert!((550..720).contains(&wood.len()), "{}", wood.len());
        assert!(wood.iter().all(|t| t[5] == 1.0 && t[0] > -457.0 && !(t[0] > -395.0 && t[0] < -355.0 && t[1] > 255.0 && t[1] < 295.0)));
    }
    #[test]
    fn walls_masts_and_wires() {
        let g = valley();
        let l = vec![vec![[-700.0, -500.0], [-300.0, -500.0]]];
        let p = |x: f64| vec![vec![[x, 300.0]]];
        let t = made(&g, vec![thing(2, "city_wall", Value::Null, l.clone()), thing(2, "fence", json!({ "height": "3" }), l.clone()), thing(2, "power_line", Value::Null, l.clone()), thing(1, "power_tower", Value::Null, p(-300.0)), thing(1, "generator", json!({ "generator:source": "wind" }), p(300.0)), thing(1, "generator", json!({ "generator:source": "gas" }), p(350.0)), thing(1, "street_lamp", Value::Null, p(400.0))]);
        assert_eq!((t.walls, t.masts, t.lamps), (2, 2, 1));
        let high = t.v.chunks(WIDE).map(|c| c[3]).fold(0.0, f32::max);
        assert!((90.0..125.0).contains(&high), "a turbine of {high} m");
    }
    #[test]
    fn lines_are_cut_at_the_border() {
        let l = clip(&[[-1.0, 0.5], [0.5, 0.5], [0.5, 2.0], [0.7, 2.0], [0.7, 0.2]], [0.0, 0.0], [1.0, 1.0]);
        assert_eq!(l.len(), 2);
        assert_eq!(l[0], [[0.0, 0.5], [0.5, 0.5], [0.5, 1.0]]);
        assert!(l[1][0] == [0.7, 1.0] && (l[1][1][1] - 0.2).abs() < 1e-9);
    }
}
