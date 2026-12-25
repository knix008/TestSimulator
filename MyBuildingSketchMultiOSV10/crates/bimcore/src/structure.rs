//! The structure of the building as finite elements: bars for columns, beams, braces, joists and
//! trusses, shell panels for walls that carry, plates for floors and roofs. Floors are stiff in
//! their plane. Its loads follow from the rooms, the layers, the wind and the ground.
//! `analysis.rs` solves it and `design.rs` checks the members.
use crate::check::Issue;
use crate::fem::*;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet, HashMap};

/// Load cases that are solved as they stand: dead, live, snow, wind along x and y, wind and
/// earthquake loads the user drew, and the accidental turning of an earthquake along x and y.
pub const DEAD: usize = 0;
pub const LIVE: usize = 1;
pub const SNOW: usize = 2;
pub const WIND: [usize; 2] = [3, 4];
pub const WIND_OWN: usize = 5;
pub const QUAKE_OWN: usize = 6;
pub const TWIST: [usize; 2] = [7, 8];
pub const CASES: usize = 9;
pub type Case = [f64; CASES];

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Mat {
    Steel,
    Concrete,
    Wood,
}
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Shape {
    Box,
    /// A solid circle, in steel a tube with a wall of 1/20.
    Round,
    H,
}
/// N/mm², mm², mm⁴; `iy` bends in the plane of the depth.
#[derive(Clone, Copy, Debug)]
pub struct Section {
    pub mat: Mat,
    pub shape: Shape,
    pub w: f64,
    pub h: f64,
    pub e: f64,
    pub g: f64,
    pub a: f64,
    pub iy: f64,
    pub iz: f64,
    pub j: f64,
    /// N/mm³
    pub weight: f64,
}

pub fn section(d: &Doc, e: &Elem, b: &Basis) -> Section {
    let (w, h, shape) = if e.cat == "truss" { (d.num(e, "width"), d.num(e, "width"), d.text(e, "section")) } else { (d.num(e, "width"), d.num(e, "depth"), d.text(e, "shape")) };
    section_of(w.max(10.), h.max(10.), d.text(e, "material"), shape, b)
}
pub fn section_of(w: f64, h: f64, material: &str, shape: &str, b: &Basis) -> Section {
    use std::f64::consts::PI;
    let (mat, e, g, weight) = match material {
        "steel" | "galvanized" => (Mat::Steel, 210_000., 81_000., 77e-6),
        "wood" => (Mat::Wood, 11_000., 700., 5.5e-6),
        _ => { let e = concrete_e(b.fc); (Mat::Concrete, e, e / 2.4, 24e-6) }
    };
    let (shape, h) = match shape { "round" => (Shape::Round, w), "h" => (Shape::H, h), _ => (Shape::Box, h) };
    let (a, iy, iz, j) = match shape {
        Shape::Round => {
            let (r, q) = (w / 2., if mat == Mat::Steel { w * 0.45 } else { 0. });
            let i = PI / 4. * (r.powi(4) - q.powi(4));
            (PI * (r * r - q * q), i, i, 2. * i)
        }
        Shape::H => {
            let (f, t) = plates(w, h);
            (2. * w * f + (h - 2. * f) * t, (w * h.powi(3) - (w - t) * (h - 2. * f).powi(3)) / 12., (2. * f * w.powi(3) + (h - 2. * f) * t.powi(3)) / 12., (2. * w * f.powi(3) + h * t.powi(3)) / 3.)
        }
        Shape::Box => {
            let (b, s) = (w.max(h), w.min(h));
            (w * h, w * h.powi(3) / 12., h * w.powi(3) / 12., b * s.powi(3) * (1. / 3. - 0.21 * s / b))
        }
    };
    Section { mat, shape, w, h, e, g, a, iy, iz, j, weight }
}
/// Flange and web of an H shape, as it is drawn.
pub fn plates(w: f64, h: f64) -> (f64, f64) {
    ((h * 0.05).max(9.), (w * 0.05).max(7.))
}
/// The stiffness of concrete from its strength, KDS 14 20 10.
pub fn concrete_e(fc: f64) -> f64 {
    8500. * (fc + 4.).cbrt()
}

/// What the analysis rests on: strengths, ground and climate. `info` of the project may say each.
#[derive(Clone, Debug, serde::Serialize)]
pub struct Basis {
    /// Concrete, its bars, steel: N/mm²
    pub fc: f64,
    pub fy: f64,
    pub fs: f64,
    /// What the ground bears, kN/m²
    pub soil: f64,
    /// Basic wind speed, m/s, and open country instead of town
    pub wind: f64,
    pub open: bool,
    /// Effective ground acceleration (g) and class of the ground (1 rock … 5 soft)
    pub quake: f64,
    pub ground: usize,
    /// Response factor; 0 = from the kind of structure. Importance.
    pub r: f64,
    pub importance: f64,
    /// kN/m² on the ground
    pub snow: f64,
    /// Fixed values instead: wind on the outline (kN/m²), a share of the dead load sideways
    pub flat_wind: f64,
    pub share: f64,
    /// Live load where no room says what it is used for, kN/m²
    pub live: f64,
}

/// Wind speed, ground acceleration and snow of the places of `energy::PLACES`. Usual design values;
/// the project can change each.
const SITES: &[(&str, f64, f64, f64)] = &[("seoul", 28., 0.22, 0.5), ("busan", 38., 0.22, 0.5), ("jeju", 44., 0.14, 0.5), ("tokyo", 34., 0.6, 0.6), ("newyork", 40., 0.12, 1.2), ("london", 24., 0.03, 0.5), ("singapore", 22., 0.03, 0.)];

impl Basis {
    pub fn of(d: &Doc, live: f64) -> Basis {
        let num = |k: &str, v: f64, lo: f64, hi: f64| d.info.get(k).and_then(Value::as_f64).unwrap_or(v).clamp(lo, hi);
        let id = d.info.get("place").and_then(Value::as_str).unwrap_or("seoul");
        let s = SITES.iter().find(|s| s.0 == id).unwrap_or(&SITES[0]);
        Basis {
            fc: num("fc", 27., 12., 90.), fy: num("fy", 500., 240., 600.), fs: num("fs", 355., 200., 700.), soil: num("soil", 300., 20., 20_000.),
            wind: num("windSpeed", s.1, 0., 90.), open: d.info.get("windOpen").and_then(Value::as_bool).unwrap_or(false),
            quake: num("quakeS", s.2, 0., 2.), ground: num("quakeGround", 4., 1., 5.) as usize, r: num("quakeR", 0., 0., 8.), importance: num("importance", 1.2, 0.8, 1.5),
            snow: num("snow", s.3, 0., 20.), flat_wind: num("windLoad", 0., 0., 100.), share: num("seismic", 0., 0., 2.), live: live.clamp(0., 100.),
        }
    }
}

/// Live load by what a room is used for, kN/m² (KDS 41 12 00), movable partitions of offices included.
pub fn live_of(name: &str) -> Option<f64> {
    let name = crate::gen::both(name);
    let has = |l: &[&str]| l.iter().any(|w| name.contains(w));
    Some(if has(&["서가", "stack", "문서", "archive"]) { 7.5 }
        else if has(&["무대", "stage"]) { 7. }
        else if has(&["창고", "stor", "보관", "작업", "workshop"]) { 6. }
        else if has(&["기계", "plant", "전기", "electr", "서버", "server", "설비"]) { 5. }
        else if has(&["계단", "stair", "로비", "lobby", "강당", "audi", "객석", "홀", "hall", "체육", "gym", "경기장", "sport", "공연", "전시", "exhib", "galler", "라운지", "lounge", "안내", "reception"]) { 5. }
        else if has(&["매장", "상점", "shop", "식당", "dining", "카페", "cafe", "restaurant"]) { 4. }
        else if has(&["회의", "meeting", "복도", "corridor", "교실", "class", "강의", "lecture", "실험", "lab", "열람", "reading", "주차", "park", "수술", "operat", "영상", "imaging"]) { 3. }
        else if has(&["사무", "office", "연구", "운영", "교무", "staff"]) { 3.5 }
        else if has(&["침실", "bed", "거실", "living", "주방", "kitchen", "서재", "study", "욕실", "bath", "화장", "wc", "toilet", "병실", "ward", "객실", "guest", "진료", "진찰", "consult", "clinic", "간호", "nurs"]) { 2. }
        else { return None })
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Beam,
    Column,
    Brace,
    /// The upper chord of a truss carries the floor, its other bars do not.
    Top,
    Web,
}

pub struct Bar {
    pub id: Id,
    pub a: usize,
    pub b: usize,
    pub kind: Kind,
    pub s: Section,
    /// Its axes in space and its length
    pub t: [V3; 3],
    pub l: f64,
    /// Own stiffness, with the cracks of concrete
    pub k: M12,
    /// Forces straight down at places along it: dead, live, snow and those of the user
    pub loads: Vec<(f64, Case)>,
    pub own: f64,
    /// A floor lies on it and keeps it from turning over.
    pub braced: bool,
}

pub struct Panel {
    pub id: Id,
    pub n: [usize; 4],
    pub u: P2,
    pub a: f64,
    pub b: f64,
    pub t: f64,
    pub mat: Mat,
    /// Its stiffness among `Frame::panel_k`
    pub k: usize,
}
/// Panels side by side between openings.
pub struct Pier {
    pub id: Id,
    pub panels: Vec<usize>,
    pub len: f64,
    pub height: f64,
}

/// Floors at one height that hold together.
pub struct Deck {
    pub z: f64,
    pub nodes: Vec<usize>,
    pub paths: Vec<Vec<P2>>,
    pub ids: Vec<Id>,
    /// At or below the ground: the earth holds it.
    pub held: bool,
    /// Middle of its weight, N, and N mm²
    pub at: P2,
    pub weight: f64,
    pub turn: f64,
}

#[derive(Clone, Copy, Debug)]
enum On {
    Bar(usize, f64),
    Edge(usize, usize, f64),
    Node(usize),
}

/// A floor or roof solved as a plate.
pub struct Slab {
    pub id: Id,
    pub t: f64,
    pub concrete: bool,
    /// What bears it when it is no concrete: panels or decks that span one way between supports, mm,
    /// with the most that lies on them from dead, live and snow loads, N/mm²
    pub mat: String,
    pub span: f64,
    pub press: [f64; 3],
    /// Averaged over a strip: mx, my, mxy for dead, live and snow, N mm/mm
    pub fields: Vec<[[f64; 3]; 3]>,
    /// Sag for dead, live and snow (whole section), and the distance to the nearest support
    pub sags: Vec<([f64; 3], f64)>,
    /// Columns that carry it without beams: force for dead, live and snow, and their size
    pub punch: Vec<([f64; 3], f64, f64)>,
}

#[derive(Default)]
pub struct Frame {
    pub nodes: Vec<V3>,
    pub bars: Vec<Bar>,
    pub panels: Vec<Panel>,
    pub panel_k: Vec<M24>,
    pub piers: Vec<Pier>,
    pub decks: Vec<Deck>,
    /// Which movements of a node are held
    pub held: BTreeMap<usize, [bool; 6]>,
    /// Feet on the ground
    pub feet: Vec<usize>,
    pub push: Vec<(usize, usize, V3)>,
    pub slabs: Vec<Slab>,
    /// Dead load of each node, N
    pub weight: Vec<f64>,
    /// N that found nothing to rest on, and N that go straight into the ground
    pub lost: f64,
    pub ground: f64,
    pub issues: Vec<Issue>,
}

const GROUND: f64 = 100.;

/// Nodes that are found again by their place.
struct Nodes {
    list: Vec<V3>,
    cells: HashMap<(i64, i64), Vec<usize>>,
}
impl Nodes {
    fn cell(p: V3) -> (i64, i64) {
        ((p[0] / 500.).floor() as i64, (p[1] / 500.).floor() as i64)
    }
    fn near(&self, p: V3, flat: f64, up: f64) -> Option<usize> {
        let c = Self::cell(p);
        let off = |k: usize| (self.list[k][0] - p[0]).hypot(self.list[k][1] - p[1]);
        (-1..=1).flat_map(|i| (-1..=1).map(move |j| (c.0 + i, c.1 + j))).filter_map(|c| self.cells.get(&c)).flatten().copied().filter(|k| off(*k) < flat && (self.list[*k][2] - p[2]).abs() < up).min_by(|a, b| (off(*a) + (self.list[*a][2] - p[2]).abs()).total_cmp(&(off(*b) + (self.list[*b][2] - p[2]).abs())))
    }
    fn get(&mut self, p: V3, up: f64) -> usize {
        self.near(p, 150., up).unwrap_or_else(|| {
            self.list.push(p);
            self.cells.entry(Self::cell(p)).or_default().push(self.list.len() - 1);
            self.list.len() - 1
        })
    }
}

fn flat(p: V3) -> P2 {
    p2(p[0], p[1])
}
fn edge_dist(poly: &[P2], p: P2) -> f64 {
    (0..poly.len()).map(|i| project(poly[i], poly[(i + 1) % poly.len()], p).0.dist(p)).fold(f64::MAX, f64::min)
}
fn on_floor(poly: &[P2], p: P2, by: f64) -> bool {
    contains(poly, p) || edge_dist(poly, p) < by
}

/// The layer of a wall, floor or roof that carries: material and thickness.
fn core(d: &Doc, e: &Elem) -> Option<(String, f64)> {
    let t = match d.val(e, "stack").and_then(Value::as_array).and_then(|s| s.first()).and_then(|s| s["ty"].as_str()) {
        Some(id) => d.ty(id)?,
        None => d.ty(&e.ty)?,
    };
    let l = t.layers.iter().filter(|l| l.role == "structure").max_by(|a, b| a.t.total_cmp(&b.t)).or_else(|| t.layers.iter().filter(|l| matches!(l.material.as_str(), "concrete" | "block" | "brick" | "stone")).max_by(|a, b| a.t.total_cmp(&b.t)))?;
    Some((l.material.clone(), l.t))
}
/// Weight of the layers, N/mm². Metal decks and studs are mostly air.
fn heavy(d: &Doc, e: &Elem) -> f64 {
    let list: Vec<&Layer> = match d.ty(&e.ty) { Some(t) if !t.layers.is_empty() => t.layers.iter().collect(), _ => vec![] };
    if list.is_empty() {
        return match e.cat.as_str() { "curtain" => 0.6e-3, _ => d.thickness(e) * 20e-6 };
    }
    list.iter().map(|l| l.t * crate::rules::of_material(d, &l.material, "density").unwrap_or_else(|| crate::rules::density(&l.material)) * 9.81e-9 * if matches!(l.material.as_str(), "steel" | "aluminium") && l.t > 15. { 0.08 } else { 1. }).sum()
}

/// Everything that carries, with what it carries.
pub fn frame(d: &Doc, basis: &Basis) -> Frame {
    let mut f = Frame::default();
    let mut say = vec![];
    // Heights that lie a slab apart are one storey.
    let mut zs: Vec<f64> = d.levels.iter().map(|l| l.z).collect();
    zs.sort_by(f64::total_cmp);
    let snap = |z: f64| zs.iter().copied().filter(|l| (l - z).abs() < 700.).min_by(|a, b| (a - z).abs().total_cmp(&(b - z).abs())).unwrap_or(z);

    // ── lines of the bars
    let mut lines: Vec<(Id, V3, V3, Kind)> = vec![];
    let columns: Vec<(&Elem, f64, f64)> = d.elems.values().filter(|e| e.cat == "column" && !e.path.is_empty()).map(|e| (e, snap(d.base(e)), snap(d.base(e) + d.num(e, "height")))).filter(|c| c.2 - c.1 > 300.).collect();
    for (e, a, b) in &columns {
        lines.push((e.id, at(e.path[0], *a), at(e.path[0], *b), Kind::Column));
    }
    // An end at the face of a column belongs to its middle.
    let to_column = |p: P2, z: f64| columns.iter().filter(|c| c.1 - 50. < z && z < c.2 + 50.).map(|c| (c.0.path[0], d.num(c.0, "width").max(d.num(c.0, "depth")) / 2. + 80.)).filter(|c| c.0.dist(p) < c.1).min_by(|a, b| a.0.dist(p).total_cmp(&b.0.dist(p))).map_or(p, |c| c.0);
    for e in d.elems.values() {
        let base = d.base(e);
        match (e.cat.as_str(), &e.path[..]) {
            ("beam", [p, q, ..]) => { let z = snap(base); lines.push((e.id, at(to_column(*p, z), z), at(to_column(*q, z), z), Kind::Beam)) }
            ("brace", [p, q, ..]) => { let (a, b) = (snap(base), snap(base + d.val(e, "height").and_then(Value::as_f64).unwrap_or(3300.))); lines.push((e.id, at(to_column(*p, a), a), at(to_column(*q, b), b), Kind::Brace)) }
            ("joists", _) => lines.extend(crate::framing::bars(d, e).into_iter().map(|b| (e.id, at(flat(b.a), snap(b.a[2])), at(flat(b.b), snap(b.b[2])), Kind::Beam))),
            // A shallow truss works as one beam, a deep one as its bars.
            ("truss", [p, q, ..]) if d.num(e, "depth") < 750. => { let z = snap(base); lines.push((e.id, at(*p, z), at(*q, z), Kind::Beam)) }
            ("truss", _) => {
                let up = snap(base) - base;
                lines.extend(crate::framing::bars(d, e).into_iter().map(|b| (e.id, [b.a[0], b.a[1], b.a[2] + up], [b.b[0], b.b[1], b.b[2] + up], if b.part == crate::framing::Part::Top { Kind::Top } else { Kind::Web })));
            }
            _ => {}
        }
    }
    let mut nodes = Nodes { list: vec![], cells: HashMap::new() };
    let mut ends: Vec<(Id, usize, usize, Kind)> = lines.iter().map(|(i, a, b, k)| (*i, nodes.get(*a, 300.), nodes.get(*b, 300.), *k)).collect();

    // ── walls that carry: those that say so, and heavy or outer walls where no column does it for them
    let mut mats: BTreeMap<Id, (Mat, f64, f64)> = BTreeMap::new();
    let mut walls: Vec<(&Elem, f64, f64)> = vec![];
    let mut hung: Vec<&Elem> = vec![];
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1) {
        let (z0, z1) = (snap(d.base(e)), snap(d.base(e) + d.num(e, "height")));
        let core = core(d, e);
        let sort = core.as_ref().and_then(|(m, t)| match m.as_str() {
            "concrete" => Some((Mat::Concrete, concrete_e(basis.fc), *t)),
            "block" | "brick" | "stone" if *t >= 90. => Some((Mat::Concrete, 7000., *t)),
            // Studs 38 mm wide every 400 mm.
            "wood" => Some((Mat::Wood, 1050., *t)),
            "insulation" if *t >= 90. => Some((Mat::Wood, 1050., *t)),
            _ => None,
        });
        let said = d.val(e, "structural").and_then(Value::as_bool);
        let track = d.track(e);
        // Columns along it do the work, unless they leave a long stretch.
        let alone = || {
            let mut on: Vec<f64> = columns.iter().filter(|c| c.1 < z0 + 300. && c.2 > z0 + 300.).filter_map(|c| { let (q, s) = track.nearest(c.0.path[0]); (q.dist(c.0.path[0]) < 1500.).then_some(s) }).collect();
            on.sort_by(f64::total_cmp);
            on.is_empty() || [0.].iter().chain(&on).zip(on.iter().chain([&track.len()])).any(|(a, b)| b - a > 11_000.)
        };
        let carries = e.cat == "wall" && z1 - z0 > 1500. && sort.is_some() && said.unwrap_or_else(|| (d.flag(e, "exterior") || matches!(sort, Some((Mat::Concrete, _, t)) if t >= 140.)) && alone());
        match sort {
            Some(s) if carries => {
                mats.insert(e.id, s);
                walls.push((e, z0, z1));
            }
            _ => hung.push(e),
        }
    }
    // Places in plan that every wall passing them needs a node at.
    let mut marks: Vec<P2> = ends.iter().flat_map(|l| [flat(nodes.list[l.1]), flat(nodes.list[l.2])]).collect();
    let pieces: Vec<(usize, f64, P2, P2)> = walls.iter().enumerate().flat_map(|(i, (e, ..))| { let t = d.track(e); let s = t.stations(); let s = if s.len() > 9 { s.iter().step_by(s.len().div_ceil(9)).chain(s.last()).copied().collect() } else { s }; s.windows(2).filter(|w| w[1] - w[0] > 1.).map(|w| (i, w[0], t.at(w[0]).0, t.at(w[1]).0)).collect::<Vec<_>>() }).collect();
    for (k, (i, s0, p, q)) in pieces.iter().enumerate() {
        marks.extend([*p, *q]);
        let l = p.dist(*q);
        for o in d.hosted(walls[*i].0.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")) {
            let h = crate::build::hole(d, o);
            marks.extend([h[0], h[1]].iter().map(|s| s - s0).filter(|s| *s > 300. && *s < l - 300.).map(|s| p.lerp(*q, s / l)));
        }
        for (_, _, a, b) in &pieces[k + 1..] {
            if let Some((t, s)) = line_hit(*p, *q - *p, *a, *b - *a) {
                // An end at the face of another wall reaches its line.
                if (-0.02..=1.02).contains(&t) && (-0.02..=1.02).contains(&s) {
                    marks.push(p.lerp(*q, t.clamp(0., 1.)));
                }
            }
        }
    }
    let stations = |p: P2, q: P2, marks: &[P2]| -> Vec<f64> {
        let l = p.dist(q);
        let mut on: Vec<f64> = marks.iter().filter_map(|m| { let (x, t) = project(p, q, *m); (x.dist(*m) < 60.).then_some(t * l) }).collect();
        on.sort_by(f64::total_cmp);
        let mut out = vec![0.];
        for s in on {
            if s - out.last().unwrap() > 300. && l - s > 300. {
                out.push(s);
            }
        }
        out.push(l);
        out
    };
    // Long stretches are divided once for all walls above each other.
    let mut more = vec![];
    for (_, _, p, q) in &pieces {
        let l = p.dist(*q);
        for w in stations(*p, *q, &marks).windows(2) {
            let n = ((w[1] - w[0]) / 2200.).ceil().max(1.);
            more.extend((1..n as usize).map(|i| p.lerp(*q, (w[0] + (w[1] - w[0]) * i as f64 / n) / l)));
        }
    }
    marks.extend(more);
    // Heights at which walls of a storey are divided: heads and sills.
    let mut rows: Vec<f64> = vec![];
    for (_, z0, z1) in &walls {
        rows.extend([*z0, *z1]);
        rows.extend(zs.iter().filter(|z| **z > z0 + 300. && **z < z1 - 300.));
    }
    rows.sort_by(f64::total_cmp);
    rows.dedup_by(|a, b| (*a - *b).abs() < 10.);
    let mut heads: Vec<f64> = walls.iter().flat_map(|(e, ..)| { let b = d.base(e); d.hosted(e.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")).flat_map(move |o| { let h = crate::build::hole(d, o); [b + h[3], b + h[2]] }).collect::<Vec<_>>() }).collect();
    heads.sort_by(|a, b| b.total_cmp(a));
    for h in heads {
        if rows.iter().all(|r| (r - h).abs() > 450.) {
            rows.push(h);
        }
    }
    rows.sort_by(f64::total_cmp);
    let mut kinds: HashMap<[i64; 4], usize> = HashMap::new();
    for (i, s0, p, q) in &pieces {
        let (e, z0, z1) = walls[*i];
        let (mat, em, t) = mats[&e.id];
        let l = p.dist(*q);
        let u = (*q - *p).unit();
        let st = stations(*p, *q, &marks);
        let r: Vec<f64> = rows.iter().copied().filter(|z| *z > z0 - 1. && *z < z1 + 1.).collect();
        let holes: Vec<[f64; 4]> = d.hosted(e.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")).map(|o| crate::build::hole(d, o)).collect();
        for z in r.windows(2) {
            let mut run: Vec<usize> = vec![];
            for s in st.windows(2) {
                let (mid, high) = (s0 + (s[0] + s[1]) / 2., (z[0] + z[1]) / 2. - d.base(e));
                let open = holes.iter().any(|h| mid > h[0] && mid < h[1] && high > h[2] && high < h[3]);
                if !open {
                    let (a, b) = (p.lerp(*q, s[0] / l), p.lerp(*q, s[1] / l));
                    let n = [(a, z[0]), (b, z[0]), (b, z[1]), (a, z[1])].map(|(p, z)| nodes.get(at(p, z), if zs.contains(&z) { 300. } else { 60. }));
                    if n[0] != n[1] {
                        let (wide, tall) = (s[1] - s[0], z[1] - z[0]);
                        // Cracked a little; much softer across.
                        let (soft, across) = if mat == Mat::Concrete { (0.7, 0.5) } else { (1., 1.) };
                        let key = [wide, tall, t, em].map(|v| v.round() as i64);
                        let k = *kinds.entry(key).or_insert_with(|| { f.panel_k.push(panel(em * soft, 0.2, t, wide, tall, across)); f.panel_k.len() - 1 });
                        run.push(f.panels.len());
                        f.panels.push(Panel { id: e.id, n, u, a: wide, b: tall, t, mat, k });
                    }
                }
                if (open || s[1] >= l) && !run.is_empty() {
                    let run = std::mem::take(&mut run);
                    f.piers.push(Pier { id: e.id, len: run.iter().map(|p| f.panels[*p].a).sum(), height: z[1] - z[0], panels: run });
                }
            }
        }
    }

    // ── bars are cut where something else meets them
    let mut by_cell: HashMap<(i64, i64), Vec<usize>> = HashMap::new();
    for (k, n) in nodes.list.iter().enumerate() {
        by_cell.entry(((n[0] / 2000.).floor() as i64, (n[1] / 2000.).floor() as i64)).or_default().push(k);
    }
    ends = ends
        .into_iter()
        .filter(|l| l.1 != l.2)
        .flat_map(|(id, a, b, kind)| {
            let (p, q) = (nodes.list[a], nodes.list[b]);
            let v = sub(q, p);
            let l = dot(v, v).sqrt();
            let mut on: Vec<(f64, usize)> = vec![];
            if matches!(kind, Kind::Beam | Kind::Column) {
                let c = |v: f64| (v / 2000.).floor() as i64;
                for i in c(p[0].min(q[0]) - 150.)..=c(p[0].max(q[0]) + 150.) {
                    for j in c(p[1].min(q[1]) - 150.)..=c(p[1].max(q[1]) + 150.) {
                        for k in by_cell.get(&(i, j)).into_iter().flatten().filter(|k| **k != a && **k != b) {
                            let w = sub(nodes.list[*k], p);
                            let t = dot(w, v) / l / l;
                            let off = sub(w, v.map(|x| x * t));
                            if t * l > 60. && (1. - t) * l > 60. && dot(off, off) < 150. * 150. {
                                on.push((t, *k));
                            }
                        }
                    }
                }
            }
            on.sort_by(|x, y| x.0.total_cmp(&y.0));
            let mut from = a;
            let mut out = vec![];
            for k in on.into_iter().map(|o| o.1).chain([b]) {
                if k != from {
                    out.push((id, from, k, kind));
                }
                from = k;
            }
            out
        })
        .collect();
    f.nodes = nodes.list.clone();
    for (id, a, b, kind) in ends {
        let e = &d.elems[&id];
        let s = section(d, e, basis);
        let v = sub(f.nodes[b], f.nodes[a]);
        let l = dot(v, v).sqrt();
        let x = norm(v);
        // The depth of a column lies along its own turn, that of a beam stands upright.
        let t = if x[2].abs() > 0.99 {
            let r = d.num(e, "rot").to_radians();
            let z = [-r.sin(), r.cos(), 0.];
            let y = norm(cross(z, x));
            [x, y, cross(x, y)]
        } else {
            let y = norm(cross([0., 0., 1.], x));
            [x, y, cross(x, y)]
        };
        // Cracked concrete: a beam keeps 35 % of its stiffness, a column 70 %; a beam gives way in twisting.
        let (bend, twist) = match (s.mat, kind) { (Mat::Concrete, Kind::Beam | Kind::Top) => (0.35, 0.1), (Mat::Concrete, _) => (0.7, 0.7), _ => (1., 1.) };
        let k = bar(s.e * s.a, s.g * s.j * twist, s.e * s.iy * bend, s.e * s.iz * bend, l);
        f.bars.push(Bar { id, a, b, kind, s, t, l, k, loads: vec![], own: s.a * s.weight, braced: false });
    }

    // ── what stands on what
    let mut below = vec![false; f.nodes.len()];
    let mut foot = vec![false; f.nodes.len()];
    let mut met = vec![0; f.nodes.len()];
    for b in &f.bars {
        let up = f.nodes[b.b][2] - f.nodes[b.a][2];
        (met[b.a], met[b.b]) = (met[b.a] + 1, met[b.b] + 1);
        match b.kind {
            Kind::Column | Kind::Brace if up > 0. => { foot[b.a] = true; below[b.b] = true; }
            Kind::Column | Kind::Brace => { foot[b.b] = true; below[b.a] = true; }
            _ => {}
        }
    }
    for p in &f.panels {
        p.n[..2].iter().for_each(|k| { foot[*k] = true; met[*k] += 2 });
        p.n[2..].iter().for_each(|k| { below[*k] = true; met[*k] += 2 });
    }
    // A wall over an opening hangs on its neighbours, a beam may carry a column.
    let beams: BTreeSet<usize> = f.bars.iter().filter(|b| matches!(b.kind, Kind::Beam | Kind::Top)).flat_map(|b| [b.a, b.b]).collect();
    let mut in_air: BTreeMap<Id, (usize, usize)> = BTreeMap::new();
    let has_floor_below = |p: V3| d.elems.values().any(|e| e.cat == "floor" && d.base(e) < p[2] - 1500. && e.path.len() > 2 && contains(&e.path, flat(p)));
    let inner: BTreeSet<usize> = rows.iter().enumerate().flat_map(|(_, r)| if zs.iter().any(|z| (z - r).abs() < 10.) { vec![] } else { f.nodes.iter().enumerate().filter(|(_, n)| (n[2] - r).abs() < 61.).map(|(k, _)| k).collect::<Vec<_>>() }).collect();
    let mut air = BTreeSet::new();
    for k in 0..f.nodes.len() {
        if foot[k] && !below[k] && !beams.contains(&k) && !inner.contains(&k) {
            f.held.insert(k, [true; 6]);
            f.feet.push(k);
            if f.nodes[k][2] > GROUND && has_floor_below(f.nodes[k]) {
                air.insert(k);
            }
        }
    }
    f.feet.retain(|k| !air.contains(k));
    for (id, n) in f.bars.iter().filter(|b| b.kind == Kind::Column).map(|b| (b.id, if f.nodes[b.a][2] < f.nodes[b.b][2] { b.a } else { b.b })).chain(f.panels.iter().flat_map(|p| [(p.id, p.n[0]), (p.id, p.n[1])])).filter(|x| foot[x.1] && !inner.contains(&x.1)) {
        let v = in_air.entry(id).or_default();
        v.1 += 1;
        v.0 += air.contains(&n) as usize;
    }
    let up: Vec<Id> = in_air.iter().filter(|(_, v)| v.0 * 2 > v.1).map(|v| *v.0).collect();
    say.extend(up.iter().map(|i| Issue { level: "error", rule: "no-support", ids: vec![*i], value: 0. }));
    // The free end of a beam rests on a light wall if there is one, else it stands out.
    let sure: BTreeSet<usize> = f.held.keys().copied().collect();
    for b in f.bars.iter().filter(|b| b.kind == Kind::Beam) {
        for (k, o) in [(b.a, b.b), (b.b, b.a)] {
            if met[k] != 1 || sure.contains(&k) {
                continue;
            }
            let p = flat(f.nodes[k]);
            let z = f.nodes[k][2];
            let wall = hung.iter().any(|w| w.cat == "wall" && d.base(w) < z - 500. && d.base(w) + d.num(w, "height") > z - 700. && d.track(w).nearest(p).0.dist(p) < 300.);
            if wall || met[o] < 2 && !sure.contains(&o) && !below[o] {
                f.held.insert(k, [true, true, true, true, false, false]);
                if !wall {
                    say.push(Issue { level: "warning", rule: "beam-end", ids: vec![b.id], value: 0. });
                }
            }
        }
    }
    // A truss without a column under its ends rests on walls there.
    for e in d.elems.values().filter(|e| e.cat == "truss" && d.num(e, "depth") >= 750.) {
        for p in e.path.iter().take(2) {
            if let Some(k) = nodes.near(at(*p, snap(d.base(e))), 150., 300.).filter(|k| !below[*k]) {
                f.held.insert(k, [true, true, true, true, false, true]);
            }
        }
    }
    f.weight = vec![0.; f.nodes.len()];
    carry(d, basis, &mut f, &hung, &snap, &mut say);
    decks(d, &mut f, &snap);
    say.sort_by(|a, b| (a.rule, &a.ids).cmp(&(b.rule, &b.ids)));
    say.dedup();
    f.issues = say;
    f
}

// ───────────── loads

struct Plan<'a> {
    e: &'a Elem,
    z: f64,
    holes: Vec<Vec<P2>>,
    points: Vec<(P2, Case)>,
}

/// Loads go to the floor they stand on; floors are solved as plates and hand them to beams, walls and columns.
fn carry(d: &Doc, basis: &Basis, f: &mut Frame, hung: &[&Elem], snap: &impl Fn(f64) -> f64, say: &mut Vec<Issue>) {
    let mut plans: Vec<Plan> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "floor" | "roof") && e.path.len() > 2 && area(&e.path) > 1e5).map(|e| Plan { e, z: snap(d.base(e)), holes: crate::build::holes(d, e), points: vec![] }).collect();
    let mut loose: Vec<(P2, f64, V3, Case, usize)> = vec![];
    let put = |plans: &mut Vec<Plan>, loose: &mut Vec<(P2, f64, V3, Case, usize)>, p: P2, z: f64, down: Case| {
        match plans.iter_mut().filter(|s| (s.z - z).abs() < 400.).find(|s| on_floor(&s.e.path, p, 400.)) {
            Some(s) => s.points.push((p, down)),
            None => loose.push((p, z, [0.; 3], down, DEAD)),
        }
    };
    let only = |c: usize, v: f64| { let mut k = [0.; CASES]; k[c] = v; k };
    for w in hung {
        let t = d.track(w);
        let (l, h) = (t.len(), d.num(w, "height"));
        let open: f64 = d.hosted(w.id).filter(|o| matches!(o.cat.as_str(), "door" | "window" | "opening")).map(|o| d.num(o, "width") * d.num(o, "height")).sum::<f64>() / (l * h).max(1.);
        let n = (l / 700.).ceil().max(1.) as usize;
        let each = heavy(d, w) * h * l / n as f64 * (1. - open.min(0.9)) + 0.4e-3 * open * h * l / n as f64;
        for i in 0..n {
            put(&mut plans, &mut loose, t.at(l * (i as f64 + 0.5) / n as f64).0, snap(d.base(w)), only(DEAD, each));
        }
    }
    for s in d.elems.values().filter(|e| e.cat == "stair" && e.path.len() > 1) {
        // Half a flight rests on each of its floors.
        let n = crate::build::storeys(d, s);
        let all: f64 = crate::build::treads(d, s).iter().map(|t| area(&t.0)).sum::<f64>() / n as f64;
        for z in (0..n).flat_map(|i| [i, i + 1]).map(|i| d.base(s) + d.num(s, "height") * i as f64) {
            let mut c = only(DEAD, all / 2. * 5.5e-3);
            c[LIVE] = all / 2. * 5e-3;
            put(&mut plans, &mut loose, s.path[0], snap(z), c);
        }
    }
    // Loads the user drew.
    for e in d.elems.values().filter(|e| e.cat == "load") {
        let case = match d.text(e, "case") { "dead" => DEAD, "snow" => SNOW, "wind" => WIND_OWN, "seismic" => QUAKE_OWN, _ => LIVE };
        let way = ["fx", "fy", "fz"].map(|k| d.num(e, k) * 1000.);
        let z = snap(d.base(e));
        let spots: Vec<(P2, f64)> = match e.path[..] {
            [p] => vec![(p, 1.)],
            [p, q] => { let n = (p.dist(q) / 500.).ceil().max(1.) as usize; (0..n).map(|i| (p.lerp(q, (i as f64 + 0.5) / n as f64), p.dist(q) / 1000. / n as f64)).collect() }
            _ if e.path.len() > 2 => { let s = scatter(&e.path, &[], 500.); let each = area(&e.path) / 1e6 / s.len().max(1) as f64; s.into_iter().map(|p| (p, each)).collect() }
            _ => vec![],
        };
        for (p, k) in spots {
            if way[2] != 0. {
                if case <= SNOW { put(&mut plans, &mut loose, p, z, only(case, -way[2] * k)) } else { loose.push((p, z, [0.; 3], only(case, -way[2] * k), case)) }
            }
            if way[0] != 0. || way[1] != 0. {
                loose.push((p, z, [way[0] * k, way[1] * k, 0.], [0.; CASES], case));
            }
        }
    }
    let rooms: BTreeMap<Id, Vec<(&Elem, f64)>> = d.elems.values().filter(|e| e.cat == "room" && e.path.len() > 2).fold(BTreeMap::new(), |mut m, r| { if let Some(v) = live_of(d.text(r, "name")) { m.entry(r.level).or_insert_with(Vec::new).push((r, v)) } m });
    let mut known: HashMap<Vec<i64>, std::rc::Rc<Plated>> = HashMap::new();
    let tops: Vec<(usize, &Elem)> = f.bars.iter().filter(|b| b.kind == Kind::Column).flat_map(|b| [(b.a, b.id), (b.b, b.id)]).map(|(n, i)| (n, &d.elems[&i])).collect();
    let beamed: BTreeSet<usize> = f.bars.iter().filter(|b| matches!(b.kind, Kind::Beam | Kind::Top)).flat_map(|b| [b.a, b.b]).collect();
    for s in &plans {
        let roof = s.e.cat == "roof";
        let peak = if roof { 700. + d.num(s.e, "peak") } else { 50. };
        let near = |z: f64| z > s.z - if roof { 700. } else { 50. } && z < s.z + peak;
        let step = (area(&s.e.path) / 2500.).sqrt().clamp(300., 1000.);
        let mut on: Vec<(P2, On)> = vec![];
        for (i, b) in f.bars.iter().enumerate().filter(|(_, b)| matches!(b.kind, Kind::Beam | Kind::Top) && near(f.nodes[b.a][2]) && near(f.nodes[b.b][2])) {
            let (p, q) = (flat(f.nodes[b.a]), flat(f.nodes[b.b]));
            let n = (p.dist(q) / step).ceil().max(1.) as usize;
            on.extend((0..n).map(|k| (k as f64 + 0.5) / n as f64).map(|t| (p.lerp(q, t), On::Bar(i, t * b.l))).filter(|x| on_floor(&s.e.path, x.0, 350.)));
        }
        for p in f.panels.iter().filter(|p| (f.nodes[p.n[2]][2] - s.z).abs() < 50.) {
            let (a, b) = (p.n[3], p.n[2]);
            let (pa, pb) = (flat(f.nodes[a]), flat(f.nodes[b]));
            let n = (p.a / step).ceil().max(1.) as usize;
            on.extend((0..n).map(|k| (k as f64 + 0.5) / n as f64).map(|t| (pa.lerp(pb, t), On::Edge(a, b, t))).filter(|x| on_floor(&s.e.path, x.0, 350.)));
        }
        let mut heads: Vec<(usize, f64, f64)> = vec![];
        for (n, e) in tops.iter().filter(|(n, _)| (f.nodes[*n][2] - s.z).abs() < 50.) {
            // Only a column that comes up from below.
            if !heads.iter().any(|h| h.0 == *n) && snap(d.base(e)) < s.z - 500. && on_floor(&s.e.path, flat(f.nodes[*n]), 350.) {
                heads.push((*n, d.num(e, "width"), d.num(e, "depth")));
                on.push((flat(f.nodes[*n]), On::Node(*n)));
            }
        }
        let all_points = |c: usize| s.points.iter().map(|p| p.1[c]).sum::<f64>();
        let whole = area(&s.e.path) - s.holes.iter().map(|h| area(h)).sum::<f64>();
        let slope = if roof && !matches!(d.text(s.e, "shape"), "" | "flat") { d.num(s.e, "slope").clamp(0., 75.).to_radians() } else { 0. };
        let dead = heavy(d, s.e) / slope.cos() + 0.5e-3;
        if on.is_empty() {
            // On the ground, or in the air.
            if s.z <= GROUND || !d.elems.values().any(|e| e.cat == "floor" && d.base(e) < s.z - 1500. && contains(&e.path, centroid(&s.e.path))) {
                f.ground += whole * dead + all_points(DEAD);
            } else {
                f.lost += whole * dead + all_points(DEAD);
                say.push(Issue { level: "error", rule: "floor-hangs", ids: vec![s.e.id], value: 0. });
            }
            continue;
        }
        let own = s.e.p.get("load").or_else(|| d.ty(&s.e.ty).and_then(|t| t.p.get("load"))).and_then(Value::as_f64);
        let garden = d.ty(&s.e.ty).is_some_and(|t| t.layers.iter().any(|l| l.material == "grass"));
        let snow = if roof { 0.7 * basis.snow * basis.importance * (1. - ((slope.to_degrees() - 30.) / 40.).clamp(0., 1.)) } else { 0. };
        let none = vec![];
        let here = rooms.get(&s.e.level).unwrap_or(&none);
        let live = |p: P2| own.unwrap_or_else(|| if roof { if garden { 3. } else { 1. } } else { here.iter().find(|r| contains(&r.0.path, p)).map_or(basis.live, |r| r.1) });
        let (mat, t) = core(d, s.e).unwrap_or(("concrete".into(), d.thickness(s.e)));
        let concrete = mat == "concrete";
        let supports: Vec<P2> = on.iter().map(|x| x.0).collect();
        // Storeys that repeat are solved once.
        let o = s.e.path[0];
        let mut key: Vec<i64> = vec![t as i64, (dead * 1e6) as i64, (snow * 1e3) as i64];
        let mut add = |p: P2| { let q = p - o; key.extend([q.x.round() as i64, q.y.round() as i64]) };
        s.e.path.iter().chain(s.holes.iter().flatten()).chain(&supports).for_each(|p| add(*p));
        s.points.iter().for_each(|p| add(p.0));
        key.extend(s.points.iter().flat_map(|p| [p.1[DEAD] as i64, p.1[LIVE] as i64]));
        key.push(s.holes.len() as i64);
        let samples = scatter(&s.e.path, &s.holes, 1500.);
        key.extend(samples.iter().map(|p| (live(*p) * 100.) as i64));
        let r = known.entry(key).or_insert_with(|| std::rc::Rc::new(plate(&s.e.path, &s.holes, step, concrete_e(basis.fc) * t.powi(3) / 12. / 0.96, |p| [dead, live(p) * 1e-3, snow * 1e-3], &s.points, &supports, 0.))).clone();
        for ((_, on), force) in on.iter().zip(&r.react) {
            let mut c = [0.; CASES];
            c[..3].copy_from_slice(force);
            place(f, *on, c);
            if let On::Bar(i, _) = on {
                f.bars[*i].braced = true;
            }
        }
        let load: f64 = whole * dead + all_points(DEAD);
        if r.lost.abs() > load * 0.03 {
            say.push(Issue { level: "error", rule: "floor-hangs", ids: vec![s.e.id], value: (r.lost / load * 100.).round() });
        }
        f.lost += r.lost;
        let punch = heads.iter().filter(|h| !beamed.contains(&h.0)).map(|h| (on.iter().zip(&r.react).find(|x| matches!(x.0 .1, On::Node(n) if n == h.0)).map_or([0.; 3], |x| *x.1), h.1, h.2)).collect();
        let far = r.sags.iter().map(|s| s.1).fold(0., f64::max);
        // The two sides of a pitched roof lean against each other at the ridge.
        let span = far * if slope > 0.1 && d.text(s.e, "shape") != "shed" { 1. } else { 2. } / slope.cos();
        let press = [dead, samples.iter().map(|p| live(*p)).fold(0., f64::max) * 1e-3, snow * 1e-3];
        f.slabs.push(Slab { id: s.e.id, t, concrete, mat, span, press, fields: r.fields.clone(), sags: r.sags.clone(), punch });
    }
    // What stands on no floor goes to the nearest beam, wall or column.
    for (p, z, way, down, case) in loose {
        let all: f64 = down.iter().sum();
        let bar = f.bars.iter().enumerate().filter(|(_, b)| matches!(b.kind, Kind::Beam | Kind::Top) && (f.nodes[b.a][2] - z).abs() < 700.).map(|(i, b)| { let (q, t) = project(flat(f.nodes[b.a]), flat(f.nodes[b.b]), p); (q.dist(p), On::Bar(i, t * b.l)) });
        let wall = f.panels.iter().filter(|w| (f.nodes[w.n[2]][2] - z).abs() < 700.).map(|w| { let (q, t) = project(flat(f.nodes[w.n[3]]), flat(f.nodes[w.n[2]]), p); (q.dist(p), On::Edge(w.n[3], w.n[2], t)) });
        let top = f.bars.iter().filter(|b| b.kind == Kind::Column).flat_map(|b| [b.a, b.b]).filter(|n| (f.nodes[*n][2] - z).abs() < 700.).map(|n| (flat(f.nodes[n]).dist(p), On::Node(n)));
        let Some((far, on)) = top.chain(bar).chain(wall).min_by(|a, b| a.0.total_cmp(&b.0)).filter(|b| b.0 < 3000. || way != [0.; 3]) else {
            if z > GROUND { f.lost += all } else { f.ground += all }
            continue;
        };
        if all != 0. {
            if z <= GROUND && far > 400. { f.ground += all } else { place(f, on, down) }
        }
        if way != [0.; 3] {
            let (n, m, t) = match on { On::Node(n) => (n, n, 0.), On::Edge(a, b, t) => (a, b, t), On::Bar(i, x) => (f.bars[i].a, f.bars[i].b, x / f.bars[i].l) };
            f.push.push((n, case, way.map(|v| v * (1. - t))));
            f.push.push((m, case, way.map(|v| v * t)));
        }
    }
    for b in &f.bars {
        let mut ends = [b.own * b.l / 2.; 2];
        for (x, c) in &b.loads {
            ends[0] += c[DEAD] * (1. - x / b.l);
            ends[1] += c[DEAD] * x / b.l;
        }
        f.weight[b.a] += ends[0];
        f.weight[b.b] += ends[1];
    }
    // The walls bring their own weight, finishes and all.
    let mut own: Vec<(usize, f64)> = vec![];
    for p in &f.panels {
        own.extend(p.n.map(|n| (n, heavy(d, &d.elems[&p.id]) * p.a * p.b / 4.)));
    }
    for (n, w) in own {
        f.push.push((n, DEAD, [0., 0., -w]));
        f.weight[n] += w;
    }
}

fn place(f: &mut Frame, on: On, c: Case) {
    let mut node = |n: usize, k: f64| {
        for (case, v) in c.iter().enumerate().filter(|v| *v.1 != 0.) {
            f.push.push((n, case, [0., 0., -v * k]));
        }
        f.weight[n] += c[DEAD] * k;
    };
    match on {
        On::Node(n) => node(n, 1.),
        On::Edge(a, b, t) => {
            node(a, 1. - t);
            node(b, t);
        }
        On::Bar(i, x) => f.bars[i].loads.push((x, c)),
    }
}

/// Points of a net inside an outline.
pub fn scatter(poly: &[P2], holes: &[Vec<P2>], step: f64) -> Vec<P2> {
    let Some((lo, hi)) = bounds(poly.iter().copied()) else { return vec![] };
    let step = step.max((hi.x - lo.x).max(hi.y - lo.y) / 120.);
    let (nx, ny) = (((hi.x - lo.x) / step).ceil().max(1.) as usize, ((hi.y - lo.y) / step).ceil().max(1.) as usize);
    let (sx, sy) = ((hi.x - lo.x) / nx as f64, (hi.y - lo.y) / ny as f64);
    (0..nx * ny).map(|k| lo + p2(((k % nx) as f64 + 0.5) * sx, ((k / nx) as f64 + 0.5) * sy)).filter(|p| contains(poly, *p) && !holes.iter().any(|h| contains(h, *p))).collect()
}

pub struct Plated {
    /// What each support takes
    react: Vec<[f64; 3]>,
    lost: f64,
    pub fields: Vec<[[f64; 3]; 3]>,
    sags: Vec<([f64; 3], f64)>,
    /// How far each point goes down
    pub down: Vec<[f64; 3]>,
}

/// A floor of any outline as thin plate elements on a net, resting on points that hardly give.
/// `stiff`: E t³ / 12(1 - ν²). `bed`: springs under all of it, N/mm³.
#[allow(clippy::too_many_arguments)]
pub fn plate(poly: &[P2], holes: &[Vec<P2>], step: f64, stiff: f64, press: impl Fn(P2) -> [f64; 3], points: &[(P2, Case)], supports: &[P2], bed: f64) -> Plated {
    // The net runs along the longest side.
    let n = poly.len();
    let side = (0..n).map(|i| poly[(i + 1) % n] - poly[i]).max_by(|a, b| a.len().total_cmp(&b.len())).unwrap();
    let turn = side.y.atan2(side.x);
    let there = |p: P2| p.rotated(-turn);
    let outline: Vec<P2> = poly.iter().map(|p| there(*p)).collect();
    let holes: Vec<Vec<P2>> = holes.iter().map(|h| h.iter().map(|p| there(*p)).collect()).collect();
    let (lo, hi) = bounds(outline.iter().copied()).unwrap();
    let (nx, ny) = (((hi.x - lo.x) / step).round().max(2.) as usize, ((hi.y - lo.y) / step).round().max(2.) as usize);
    let (a, b) = ((hi.x - lo.x) / nx as f64, (hi.y - lo.y) / ny as f64);
    let mid = |c: usize| lo + p2(((c % nx) as f64 + 0.5) * a, ((c / nx) as f64 + 0.5) * b);
    let mut live: Vec<bool> = (0..nx * ny).map(|c| contains(&outline, mid(c)) && !holes.iter().any(|h| contains(h, mid(c)))).collect();
    if !live.iter().any(|v| *v) {
        live = vec![true; nx * ny];
    }
    let real = area(&outline) - holes.iter().map(|h| area(h)).sum::<f64>();
    let scale = real / (live.iter().filter(|v| **v).count() as f64 * a * b);
    // Across the short way, to keep the matrix narrow.
    let long = nx >= ny;
    let id = |i: usize, j: usize| if long { i * (ny + 1) + j } else { j * (nx + 1) + i };
    let mut number = vec![usize::MAX; (nx + 1) * (ny + 1)];
    let corners = |c: usize| { let (i, j) = (c % nx, c / nx); [id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)] };
    (0..nx * ny).filter(|c| live[*c]).for_each(|c| corners(c).iter().for_each(|k| number[*k] = 0));
    let mut count = 0;
    for v in number.iter_mut().filter(|v| **v == 0) {
        *v = count;
        count += 1;
    }
    let dofs = |c: usize| -> [Dof; 12] { let k = corners(c); std::array::from_fn(|i| free(number[k[i / 3]] * 3 + i % 3)) };
    // The cell under a point, or the nearest that is there.
    let find = |p: P2| -> (usize, f64, f64) {
        let q = there(p) - lo;
        let (x, y) = (q.x / a, q.y / b);
        let c = ((y.floor().clamp(0., ny as f64 - 1.)) as usize, (x.floor().clamp(0., nx as f64 - 1.)) as usize);
        let c = if live[c.0 * nx + c.1] { c.0 * nx + c.1 } else { (0..nx * ny).filter(|k| live[*k]).min_by(|k, l| (mid(*k) - lo - q).len().total_cmp(&(mid(*l) - lo - q).len())).unwrap() };
        (c, ((x - (c % nx) as f64) * 2. - 1.).clamp(-1., 1.), ((y - (c / nx) as f64) * 2. - 1.).clamp(-1., 1.))
    };
    let cells: Vec<usize> = (0..nx * ny).filter(|c| live[*c]).collect();
    let all: Vec<[Dof; 12]> = cells.iter().map(|c| dofs(*c)).collect();
    let p = Plate::new(a, b, stiff, 0.2);
    let (k, even) = (p.stiffness(), p.pressure());
    let mut m = Matrix::new(count * 3, all.iter().map(|c| &c[..]));
    all.iter().for_each(|c| m.add(c, |i, j| k[i][j]));
    let hard = stiff / (a * b) * 3e3;
    let weak = stiff / (a * b) * 1e-6;
    (0..count).for_each(|i| m.add(&[free(i * 3)], |_, _| weak));
    if bed > 0. {
        all.iter().for_each(|c| (0..4).for_each(|i| m.add(&c[i * 3..i * 3 + 1], |_, _| bed * a * b / 4.)));
    }
    let rests: Vec<([Dof; 12], [f64; 12])> = supports.iter().map(|s| { let (c, x, y) = find(*s); (dofs(c), p.share(x, y)) }).collect();
    rests.iter().for_each(|(d, n)| m.add(d, |i, j| hard * n[i] * n[j]));
    m.factor();
    let mut u = [vec![0.; count * 3], vec![0.; count * 3], vec![0.; count * 3]];
    let back = |q: P2| q.rotated(turn);
    for (c, d) in cells.iter().zip(&all) {
        let q = press(back(mid(*c)));
        for (case, u) in u.iter_mut().enumerate().filter(|c| q[c.0] != 0.) {
            d.iter().zip(even).for_each(|(d, n)| load(u, d, n * q[case] * scale));
        }
    }
    for (at, force) in points {
        let (c, x, y) = find(*at);
        let n = p.share(x, y);
        for (case, u) in u.iter_mut().enumerate() {
            dofs(c).iter().zip(n).for_each(|(d, n)| load(u, d, n * force[case]));
        }
    }
    u.iter_mut().for_each(|u| m.solve(u));
    let react = rests.iter().map(|(d, n)| std::array::from_fn(|c| hard * d.iter().zip(n).map(|(d, n)| moved(&u[c], d) * n).sum::<f64>())).collect();
    let lost = (0..count).map(|i| u[0][i * 3] * weak).sum();
    // Moments, averaged with the cells around: a strip, not a point.
    let mut by = vec![None; nx * ny];
    for (c, d) in cells.iter().zip(&all) {
        by[*c] = Some(std::array::from_fn::<[f64; 3], 3, _>(|k| p.moments(&std::array::from_fn(|i| moved(&u[k], &d[i])))));
    }
    let fields = cells.iter().map(|c| {
        let (i, j) = ((c % nx) as i64, (c / nx) as i64);
        let list: Vec<[[f64; 3]; 3]> = (-1..=1).flat_map(|x| (-1..=1).map(move |y| (i + x, j + y))).filter(|(x, y)| *x >= 0 && *y >= 0 && *x < nx as i64 && *y < ny as i64).filter_map(|(x, y)| by[y as usize * nx + x as usize]).collect();
        std::array::from_fn(|k| std::array::from_fn(|v| list.iter().map(|m| m[k][v]).sum::<f64>() / list.len() as f64))
    }).collect();
    let rests: Vec<P2> = supports.iter().map(|s| there(*s) - lo).collect();
    // Where it hangs lowest between its supports.
    let spots: Vec<(P2, [f64; 3], f64)> = if rests.is_empty() { vec![] } else { cells.iter().step_by((cells.len() / 600).max(1)).map(|c| {
        let k = number[corners(*c)[2]] * 3;
        let q = mid(*c) - lo;
        (q, std::array::from_fn(|v| u[v][k]), rests.iter().map(|r| r.dist(q)).fold(f64::MAX, f64::min))
    }).collect() };
    let low = |s: &[f64; 3]| (s[0] + s[1]).abs();
    let sags = spots.iter().filter(|(q, s, far)| !spots.iter().any(|(p, t, _)| low(t) > low(s) && p.dist(*q) < far.max(1500.))).map(|x| (x.1, x.2)).collect();
    let down = (0..count).map(|i| std::array::from_fn(|c| u[c][i * 3])).collect();
    Plated { react, lost, fields, sags, down }
}

/// Floors and roofs that hold the frame together, joined where they share nodes.
fn decks(d: &Doc, f: &mut Frame, snap: &impl Fn(f64) -> f64) {
    let mut of: Vec<Option<usize>> = vec![None; f.nodes.len()];
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "floor" | "roof") && e.path.len() > 2 && area(&e.path) > 1e5) {
        let z = snap(d.base(e));
        let mine: Vec<usize> = (0..f.nodes.len()).filter(|k| (f.nodes[*k][2] - z).abs() < 50. && !f.held.contains_key(k) && on_floor(&e.path, flat(f.nodes[*k]), 400.)).collect();
        if mine.len() < 2 {
            continue;
        }
        let mut joined: BTreeSet<usize> = mine.iter().filter_map(|k| of[*k]).collect();
        let to = joined.pop_first().unwrap_or_else(|| {
            f.decks.push(Deck { z, nodes: vec![], paths: vec![], ids: vec![], held: z <= GROUND, at: P2::default(), weight: 0., turn: 0. });
            f.decks.len() - 1
        });
        for j in joined {
            let (nodes, paths, ids) = (std::mem::take(&mut f.decks[j].nodes), std::mem::take(&mut f.decks[j].paths), std::mem::take(&mut f.decks[j].ids));
            nodes.iter().for_each(|k| of[*k] = Some(to));
            f.decks[to].nodes.extend(nodes);
            f.decks[to].paths.extend(paths);
            f.decks[to].ids.extend(ids);
        }
        for k in mine {
            if of[k].is_none() {
                of[k] = Some(to);
                f.decks[to].nodes.push(k);
            }
        }
        f.decks[to].paths.push(e.path.clone());
        f.decks[to].ids.push(e.id);
    }
    f.decks.retain(|k| !k.nodes.is_empty());
    // Every node's weight goes to its deck, or to the nearest one of its height.
    let mut of = vec![None; f.nodes.len()];
    for (i, k) in f.decks.iter().enumerate() {
        k.nodes.iter().for_each(|n| of[*n] = Some(i));
    }
    if f.decks.is_empty() {
        return;
    }
    let mut all: Vec<Vec<(P2, f64)>> = vec![vec![]; f.decks.len()];
    for (n, p) in f.nodes.iter().enumerate().filter(|(n, _)| !f.held.contains_key(n)) {
        let k = of[n].or_else(|| (0..f.decks.len()).min_by(|a, b| { let far = |k: &Deck| (k.z - p[2]).abs() * 10. + if k.paths.iter().any(|q| on_floor(q, flat(*p), 500.)) { 0. } else { 50_000. + k.paths.iter().map(|q| edge_dist(q, flat(*p))).fold(f64::MAX, f64::min) }; far(&f.decks[*a]).total_cmp(&far(&f.decks[*b])) })).unwrap();
        all[k].push((flat(*p), f.weight[n]));
    }
    for (k, list) in f.decks.iter_mut().zip(all) {
        k.weight = list.iter().map(|x| x.1).sum::<f64>().max(1.);
        k.at = list.iter().fold(P2::default(), |s, x| s + x.0 * x.1) * (1. / k.weight);
        k.turn = list.iter().map(|x| (x.0 - k.at).dot(x.0 - k.at) * x.1).sum::<f64>().max(k.weight * 1e6);
    }
}
