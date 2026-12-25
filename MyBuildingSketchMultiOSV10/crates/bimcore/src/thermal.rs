//! The building hour by hour through a year: every room a zone with its own walls, glass, floor and
//! roof, in the manner of ISO 52016-1. Heat goes through each construction by layers (implicit
//! differences, half an hour a step), surfaces trade radiation with each other and heat with the air,
//! and the plant gives what it takes to hold the room between its two temperatures.
use crate::build;
use crate::geom::*;
use crate::mesh::at;
use crate::model::*;
use crate::shade::Shade;
use crate::weather::{self, Hour};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

/// Films, W/m²K: air at the outside, radiation at the outside, radiation inside.
const AIR_OUT: f64 = 20.0;
const RAY_OUT: f64 = 4.14;
const RAY_IN: f64 = 5.13;
/// W/K for each m³/s of air, and heat of the water in it, J/kg.
const AIR: f64 = 1206.0;
const VAPOUR: f64 = 2.501e6;
const STEP: f64 = 1800.0;

/// J/kgK.
fn heat_of(m: &str) -> f64 {
    match m {
        "wood" => 1600.0, "insulation" => 1030.0, "steel" | "galvanized" | "rebar" => 450.0, "aluminium" => 880.0, "zinc" => 390.0, "brick" | "stone" | "tile" | "rooftile" => 850.0,
        "board" | "plaster" | "white" => 1000.0, "carpet" | "acoustic" => 1300.0, "glass" => 750.0, "membrane" => 1500.0, "grass" => 1500.0, "water" => 4190.0, _ => 1000.0,
    }
}

// ───────────── who is there when

/// How a room is used, by its name.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Use {
    Office, Class, Hall, Shop, Home, Ward, Common, Store,
}
use Use::*;
const USES: [Use; 8] = [Office, Class, Hall, Shop, Home, Ward, Common, Store];

/// (use, people for each m², machines W/m² besides the lights, fresh air for each person l/s)
pub fn usage(name: &str) -> (Use, f64, f64, f64) {
    let name = crate::gen::both(name);
    let has = |l: &[&str]| l.iter().any(|w| name.contains(w));
    let word = |l: &[&str]| name.split(|c: char| !c.is_alphanumeric()).any(|w| l.contains(&w));
    if has(&["주차", "park", "창고", "stor", "기계", "plant", "전기실", "shaft", "샤프트", "승강", "elevator", "계단", "stair", "wardrobe", "closet", "드레스룸"]) || word(&["eps", "ps", "ds", "lift"]) {
        (Store, 0.0, 1.0, 0.0)
    } else if has(&["복도", "corridor", "화장", "욕실", "bath", "wc", "toilet", "홀웨이", "로비", "lobby", "탈의"]) {
        (Common, 0.0, 1.0, 0.0)
    } else if has(&["강당", "audi", "객석", "공연", "영화", "예배", "cinema"]) {
        (Hall, 0.5, 4.0, 8.0)
    } else if has(&["경기장", "sport", "체육", "gym", "운동"]) {
        (Hall, 0.1, 2.0, 10.0)
    } else if has(&["회의", "meeting"]) {
        (Office, 0.5, 8.0, 8.0)
    } else if has(&["강의", "교실", "class", "세미나"]) {
        (Class, 0.5, 8.0, 8.0)
    } else if has(&["사무", "office", "연구", "lab", "실험", "교무", "staff", "작업", "workshop", "안내", "reception", "진찰", "진료", "consult", "clinic", "영상", "imaging"]) {
        (Office, 0.1, 15.0, 10.0)
    } else if has(&["상점", "매장", "shop", "카페", "cafe", "식당", "dining", "restaurant", "전시", "galler", "exhib", "열람", "reading", "library", "라운지", "lounge"]) {
        (Shop, 0.25, 12.0, 9.0)
    } else if has(&["병실", "ward", "요양", "수술", "operat", "응급", "emergency", "간호", "nurs"]) {
        (Ward, 0.1, 10.0, 12.0)
    } else {
        (Home, 0.05, 4.0, 8.0)
    }
}

/// Share of (people, lights, machines) in an hour. 1 January is a Thursday.
fn share(u: Use, day: usize, hour: usize) -> (f64, f64, f64) {
    let rest = matches!((day + 3) % 7, 5 | 6);
    let on = |a: usize, b: usize| (a..b).contains(&hour);
    match u {
        Office if rest => (0.0, 0.05, 0.1),
        Office => { let p = if on(9, 12) || on(13, 18) { 0.9 } else if hour == 12 { 0.5 } else if hour == 8 || hour == 18 { 0.4 } else if on(19, 21) { 0.1 } else { 0.0 }; (p, if on(8, 19) { 0.9 } else if on(19, 21) { 0.3 } else { 0.05 }, if p > 0.3 { 0.9 } else { 0.15 }) }
        Class if rest => (0.0, 0.02, 0.05),
        Class => { let p = if on(9, 12) || on(13, 17) { 0.8 } else if hour == 12 || hour == 8 { 0.3 } else { 0.0 }; (p, if on(8, 17) { 0.85 } else { 0.02 }, if p > 0.0 { 0.7 } else { 0.05 }) }
        Hall => { let p = if on(14, 16) || on(19, 21) { 0.7 } else { 0.0 }; (p, if on(13, 22) { 0.6 } else { 0.02 }, if p > 0.0 { 0.8 } else { 0.05 }) }
        Shop => { let p = if on(11, 14) || on(17, 20) { 0.6 } else if on(10, 21) { 0.35 } else { 0.0 }; (p, if on(9, 22) { 0.9 } else { 0.05 }, if on(9, 22) { 0.8 } else { 0.25 }) }
        Home => { let p = if on(0, 7) || on(21, 24) { 0.9 } else if on(8, 18) { if rest { 0.6 } else { 0.35 } } else { 0.7 }; (p, if on(18, 23) { 0.8 } else if on(6, 9) { 0.4 } else if on(9, 18) { 0.15 } else { 0.03 }, if on(18, 23) { 0.9 } else if on(7, 18) { 0.4 } else { 0.25 }) }
        Ward => (0.9, if on(7, 22) { 0.75 } else { 0.15 }, if on(7, 22) { 0.8 } else { 0.4 }),
        Common => (0.0, if on(7, 21) { 0.6 } else { 0.1 }, 0.3),
        Store => (0.0, if on(8, 19) { 0.2 } else { 0.05 }, 0.5),
    }
}
/// Is the plant running? It starts two hours before people come.
fn runs(u: Use, day: usize, hour: usize) -> bool {
    matches!(u, Home | Ward | Common) || share(u, day, hour).0.max(share(u, day, (hour + 1).min(23)).0).max(share(u, day, (hour + 2).min(23)).0) > 0.05
}

// ───────────── what a room is made of

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum Behind {
    /// Outside, looking to 0…15 (sixteenths of the circle from north, clockwise), 16: up, 17: down
    Out(u8),
    Ground,
    Zone(u32),
    /// More of the same behind it.
    Same,
}

/// Where the heat goes: walls, windows, roof, ground, other rooms.
const KINDS: usize = 5;

/// A construction as a row of capacities between resistances; the last one is the surface inside.
#[derive(Clone, Debug)]
struct Chain {
    /// W/m²K from the outer side to the first capacity, and on; the last leads to the surface.
    g: Vec<f64>,
    /// J/m²K
    c: Vec<f64>,
}

/// Layers from the outer side to the inner. `half`: the outer half belongs to the other side.
fn chain(layers: &[(f64, f64, f64)], outer: f64, extra: f64, half: bool) -> Chain {
    let whole: f64 = layers.iter().map(|l| l.0).sum();
    let mut r = outer + extra;
    let (mut g, mut c, mut x) = (vec![], vec![], 0.0);
    for (t, conduct, density_heat) in layers {
        let n = if t * density_heat < 3000.0 { 0 } else { (t / 0.06).ceil().clamp(1.0, 4.0) as usize };
        if n == 0 {
            r += t / conduct;
            x += t;
            continue;
        }
        let part = t / n as f64;
        for _ in 0..n {
            r += part / conduct / 2.0;
            if !half || x + part / 2.0 > whole / 2.0 - 1e-9 {
                g.push(1.0 / r.max(1e-4));
                c.push(part * density_heat);
                r = 0.0;
            }
            r += part / conduct / 2.0;
            x += part;
        }
    }
    g.push(1.0 / r.max(1e-4));
    Chain { g, c }
}

struct Surf {
    area: f64,
    behind: Behind,
    kind: usize,
    film: f64,
    /// Share of the sun the outer face keeps
    dark: f64,
    from: usize,
    n: usize,
    g: Vec<f64>,
    m: Vec<f64>,
    k: Vec<f64>,
    c: Vec<f64>,
    /// Share of the surroundings that is free sky
    sky: f64,
    /// Sunlit share by month and hour
    lit: Option<usize>,
    /// Steady heat, W/m²K
    #[cfg(test)]
    u: f64,
    glass: bool,
}

/// Glass of a room that looks one way.
struct Pane {
    way: u8,
    area: f64,
    sky: f64,
    lit: [[f32; 24]; 12],
}

#[derive(Default)]
struct Zone {
    room: Option<Id>,
    name: String,
    level: Id,
    area: f64,
    volume: f64,
    usage: Option<Use>,
    /// For each use: people, machines W, lights W, fresh air m³/s
    load: [[f64; 4]; 8],
    surfs: Vec<Surf>,
    panes: Vec<Pane>,
}

pub struct House {
    zones: Vec<Zone>,
    masks: Vec<[[f32; 24]; 12]>,
    nodes: usize,
    pub area: f64,
    set: Set,
    /// Steady heat, W/K: walls, windows, roof, ground
    pub steady: [f64; 4],
    /// Rooms with nothing above them.
    pub bare: Vec<Id>,
}

#[derive(Clone, Copy)]
struct Set {
    heat: f64,
    cool: f64,
    leak: f64,
    recover: f64,
    glass: f64,
    blind: f64,
}

struct Room {
    id: Option<Id>,
    name: String,
    level: Id,
    z: f64,
    top: f64,
    path: Vec<P2>,
    people: Option<f64>,
}

fn rooms(d: &Doc) -> Vec<Room> {
    let mut out: Vec<Room> = vec![];
    for l in &d.levels {
        let next = d.levels.iter().map(|o| o.z).filter(|z| *z > l.z + 1500.0).fold(l.z + 7000.0, f64::min);
        let n = out.len();
        for e in d.elems.values().filter(|e| e.cat == "room" && e.level == l.id && e.path.len() > 2) {
            out.push(Room { id: Some(e.id), name: d.text(e, "name").into(), level: l.id, z: d.base(e), top: d.base(e) + d.num(e, "height").max(2000.0), path: ccw(&e.path), people: e.p.get("people").and_then(Value::as_f64) });
        }
        if out.len() == n {
            // No rooms were made: the closed spaces, or else the floors, stand for them.
            let mut found = crate::rooms::find(d, l.id);
            if found.is_empty() {
                found = d.elems.values().filter(|e| e.cat == "floor" && e.level == l.id && e.path.len() > 2).map(|e| ccw(&e.path)).collect();
            }
            let covered = d.elems.values().any(|e| matches!(e.cat.as_str(), "floor" | "roof") && d.base(e) > l.z + 1500.0);
            if covered {
                out.extend(found.into_iter().map(|path| Room { id: None, name: l.name.clone(), level: l.id, z: l.z, top: next, path, people: None }));
            }
        }
    }
    out
}

/// Points spread over a room, about sixty.
fn spread(path: &[P2]) -> Vec<P2> {
    let Some((lo, hi)) = bounds(path.iter().copied()) else { return vec![] };
    let s = (area(path) / 60.0).sqrt().max(200.0);
    let (nx, ny) = ((((hi.x - lo.x) / s).ceil() as usize).clamp(1, 60), (((hi.y - lo.y) / s).ceil() as usize).clamp(1, 60));
    let v: Vec<P2> = (0..nx * ny).map(|k| lo + p2((hi.x - lo.x) * ((k % nx) as f64 + 0.5) / nx as f64, (hi.y - lo.y) * ((k / nx) as f64 + 0.5) / ny as f64)).filter(|p| contains(path, *p)).collect();
    if v.is_empty() { vec![centroid(path)] } else { v }
}

struct Slab<'a> {
    e: &'a Elem,
    z: f64,
    t: f64,
    lo: P2,
    hi: P2,
    holes: Vec<Vec<P2>>,
}
impl Slab<'_> {
    fn covers(&self, p: P2) -> bool {
        p.x >= self.lo.x && p.x <= self.hi.x && p.y >= self.lo.y && p.y <= self.hi.y && contains(&self.e.path, p) && !self.holes.iter().any(|h| contains(h, p))
    }
}

/// Puts the rooms together. `rough`: one zone for each storey and use, and no shadows, for comparing many.
pub fn house(d: &Doc, rough: bool) -> Result<House, String> {
    let num = |k: &str, v: f64| d.info.get(k).and_then(Value::as_f64).unwrap_or(v);
    let set = Set { heat: num("heatTo", 20.0), cool: num("coolTo", 26.0).max(num("heatTo", 20.0) + 0.5), leak: num("airChange", 0.3).clamp(0.0, 20.0), recover: (num("recover", 75.0) / 100.0).clamp(0.0, 0.95), glass: num("windowG", 0.45).clamp(0.0, 1.0), blind: num("blind", 0.6).clamp(0.05, 1.0) };
    let (uw, lights, north) = (num("windowU", 1.4).clamp(0.1, 8.0), num("lightPower", 6.0), num("north", 0.0).to_radians());
    let slabs: Vec<Slab> = d
        .elems
        .values()
        .filter(|e| matches!(e.cat.as_str(), "floor" | "roof") && e.path.len() > 2)
        .filter_map(|e| bounds(e.path.iter().copied()).map(|(lo, hi)| Slab { e, z: d.base(e), t: d.thickness(e), lo, hi, holes: build::holes(d, e) }))
        .collect();
    let floor_area: f64 = slabs.iter().filter(|s| s.e.cat == "floor").map(|s| (area(&s.e.path) - s.holes.iter().map(|h| area(h)).sum::<f64>()) / 1e6).sum();
    if floor_area < 1.0 {
        return Err("there are no floors".into());
    }
    let list = rooms(d);
    if list.is_empty() {
        return Err("there are no closed rooms".into());
    }
    // Which zone each room belongs to.
    let mut zones: Vec<Zone> = vec![];
    let mut group: Vec<u32> = vec![];
    let mut known: HashMap<(Id, bool), u32> = HashMap::new();
    for r in &list {
        let u = usage(&r.name).0;
        let new = zones.len() as u32;
        let g = if rough { *known.entry((r.level, u == Store)).or_insert(new) } else { new };
        if g == new {
            zones.push(Zone { room: r.id, name: r.name.clone(), level: r.level, usage: Some(u), ..Default::default() });
        }
        group.push(g);
    }
    // Rooms by level for finding who is on the other side.
    let boxes: Vec<(P2, P2)> = list.iter().map(|r| bounds(r.path.iter().copied()).unwrap()).collect();
    let inside = |i: usize, p: P2| p.x >= boxes[i].0.x && p.x <= boxes[i].1.x && p.y >= boxes[i].0.y && p.y <= boxes[i].1.y && contains(&list[i].path, p);
    struct Wall<'a> { e: &'a Elem, t: Track, thick: f64, z: f64, h: f64, lo: P2, hi: P2, open: Vec<&'a Elem> }
    let mut open: HashMap<Id, Vec<&Elem>> = HashMap::new();
    for e in d.elems.values().filter(|e| matches!(e.cat.as_str(), "door" | "window")) {
        if let Some(h) = e.host { open.entry(h).or_default().push(e) }
    }
    let walls: Vec<Wall> = d
        .elems
        .values()
        .filter(|e| matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1)
        .filter_map(|e| {
            let t = d.track(e);
            let (lo, hi) = bounds(t.points())?;
            Some(Wall { e, thick: d.thickness(e), z: d.base(e), h: d.num(e, "height"), lo: lo - p2(200., 200.), hi: hi + p2(200., 200.), t, open: open.remove(&e.id).unwrap_or_default() })
        })
        .collect();
    let mut made: HashMap<String, Vec<(f64, f64, f64)>> = HashMap::new();
    let mut layers = |ty: &str| -> Vec<(f64, f64, f64)> {
        made.entry(ty.into())
            .or_insert_with(|| {
                let own = |m: &str, k: &str, v: f64| crate::rules::of_material(d, m, k).unwrap_or(v);
                let l: Vec<_> = d.ty(ty).map(|t| t.layers.iter().filter(|l| l.t > 0.0).map(|l| (l.t / 1000.0, own(&l.material, "conduct", crate::energy::conduct(&l.material)).max(0.001), own(&l.material, "density", crate::rules::density(&l.material)) * own(&l.material, "heat", heat_of(&l.material)))).collect()).unwrap_or_default();
                if l.is_empty() { vec![(0.2, 1.8, 2.4e6)] } else { l }
            })
            .clone()
    };
    let shade = (!rough).then(|| Shade::new(d));
    let site = weather::site(d);
    // The sun in the middle of each month, at each hour.
    let suns: Vec<Vec<Option<crate::mesh::V3>>> = (0..12)
        .map(|m| {
            let day = weather::DAYS[..m].iter().sum::<usize>() as f64 + 15.0;
            (0..24)
                .map(|h| {
                    let (up, az) = crate::energy::sun(site.lat, site.lon, site.zone, day, h as f64 + 0.5);
                    let (up, az) = (up.to_radians(), az.to_radians() + north);
                    (up > 0.01).then(|| [az.sin() * up.cos(), az.cos() * up.cos(), up.sin()])
                })
                .collect()
        })
        .collect();
    // Free sky and sunlit hours from some points on a face that looks along `n`.
    let look = |pts: &[crate::mesh::V3], n: crate::mesh::V3, but: Id| -> (f64, [[f32; 24]; 12]) {
        let mut lit = [[1.0_f32; 24]; 12];
        let Some(s) = &shade else { return (if n[2] > 0.5 { 1.0 } else { 0.5 }, lit) };
        let k = 1.0 / pts.len() as f32;
        for m in 0..12 {
            for h in 0..24 {
                lit[m][h] = match suns[m][h] {
                    Some(v) if crate::mesh::dot(v, n) > 0.01 => pts.iter().filter(|p| !s.blocked(**p, v, but)).count() as f32 * k,
                    _ => 0.0,
                };
            }
        }
        // Rays as the cosine law spreads them over the half sphere.
        let (mut free, mut all) = (0.0, 0.0);
        for i in 0..40 {
            let (a, b) = (((i as f64 + 0.5) / 40.0).sqrt(), i as f64 * 2.399_963);
            let up = (1.0 - a * a).max(0.0).sqrt();
            let side = if n[2] > 0.5 { [1.0, 0.0, 0.0] } else { [-n[1], n[0], 0.0] };
            let over = crate::mesh::cross(n, side);
            let v: crate::mesh::V3 = std::array::from_fn(|c| n[c] * up + side[c] * a * b.cos() + over[c] * a * b.sin());
            all += 1.0;
            if v[2] > 0.0 && !s.blocked(pts[i % pts.len()], v, but) {
                free += 1.0;
            }
        }
        (free / all, lit)
    };
    let mut masks: Vec<[[f32; 24]; 12]> = vec![];
    let mut nodes = 0;
    let mut steady = [0.0; 4];
    let mut bare = vec![];
    // What a surface is made of, summed over all its places before it is built.
    struct Part { area: f64, sky: f64, lit: [[f32; 24]; 12] }
    let lowest = slabs.iter().filter(|s| s.e.cat == "floor").map(|s| s.z).fold(f64::MAX, f64::min);
    for (i, r) in list.iter().enumerate() {
        let z = &mut zones[group[i] as usize];
        let mut parts: std::collections::BTreeMap<(String, u8, u32, usize), (Behind, Part)> = Default::default();
        let mut put = |ty: &str, b: Behind, kind: usize, a: f64, sky: f64, lit: Option<&[[f32; 24]; 12]>| {
            let code = match b { Behind::Out(w) => (0, w as u32), Behind::Ground => (1, 0), Behind::Zone(j) => (2, j), Behind::Same => (3, 0) };
            let p = &mut parts.entry((ty.to_string(), code.0, code.1, kind)).or_insert_with(|| (b, Part { area: 0.0, sky: 0.0, lit: [[0.0; 24]; 12] })).1;
            p.area += a;
            p.sky += sky * a;
            for m in 0..12 { for h in 0..24 { p.lit[m][h] += lit.map_or(1.0, |l| l[m][h]) * a as f32; } }
        };
        // ── floor and what is above
        let pts = spread(&r.path);
        let whole = area(&r.path) / 1e6;
        let each = whole / pts.len() as f64;
        let (mut high, mut open_top) = (0.0, 0);
        for p in &pts {
            if let Some(s) = slabs.iter().filter(|s| s.e.cat == "floor" && (s.z - r.z).abs() < 600.0).find(|s| s.covers(*p)) {
                let below = (0..list.len()).filter(|j| list[*j].z < r.z - 1500.0 && inside(*j, *p)).max_by(|a, b| list[*a].z.total_cmp(&list[*b].z));
                let more = slabs.iter().any(|o| o.e.cat == "floor" && o.z < s.z - 1500.0 && o.covers(*p));
                let b = match below {
                    Some(j) => Behind::Zone(group[j]),
                    None if !more && s.z < lowest.max(0.0) + 1000.0 => Behind::Ground,
                    None if more => Behind::Same,
                    None => Behind::Out(17),
                };
                put(&s.e.ty, b, if b == Behind::Ground { 3 } else if b == Behind::Out(17) { 0 } else { 4 }, each, 0.0, None);
            }
            let above = slabs.iter().filter(|s| s.z > r.z + 1500.0 && s.covers(*p)).min_by(|a, b| a.z.total_cmp(&b.z));
            high += above.map_or(r.top - r.z, |s| (s.z - r.z - if s.e.cat == "floor" { s.t } else { 0.0 }).clamp(2000.0, 30_000.0));
            match above {
                None => open_top += 1,
                Some(s) => {
                    let up = (s.e.cat == "floor").then(|| (0..list.len()).find(|j| (list[*j].z - s.z).abs() < 600.0 && inside(*j, *p))).flatten();
                    let b = match up { Some(j) => Behind::Zone(group[j]), None if s.e.cat == "floor" && slabs.iter().any(|o| o.z > s.z + 1500.0 && o.covers(*p)) => Behind::Same, None => Behind::Out(16) };
                    let key = format!("^{}", s.e.ty);
                    put(&key, b, if b == Behind::Out(16) { 2 } else { 4 }, each, 1.0, None);
                }
            }
        }
        // Windows in the roof over this room: they take the place of as much roof.
        for s in d.elems.values().filter(|e| matches!(e.cat.as_str(), "skylight" | "dormer")) {
            let Some((p, up, slope, top)) = crate::roofs::seat(d, s).filter(|k| k.3 > r.z + 1500.0) else { continue };
            // A dormer lights the room behind its front.
            let place = if s.cat == "dormer" { p + up * 400.0 } else { p };
            let roof = slabs.iter().filter(|s| s.z > r.z + 1500.0 && s.covers(place)).min_by(|a, b| a.z.total_cmp(&b.z));
            let Some(roof) = roof.filter(|o| Some(o.e.id) == s.host && contains(&r.path, place)) else { continue };
            let (w, h) = if s.cat == "dormer" { crate::roofs::pane(d, s) } else { (d.num(s, "width"), d.num(s, "height")) };
            let a = w * h / 1e6;
            let (way, n3, from) = if s.cat == "dormer" {
                let az = ((-up.x).atan2(-up.y) - north).rem_euclid(std::f64::consts::TAU);
                (((az / std::f64::consts::TAU * 16.0).round() as u8) % 16, [-up.x, -up.y, 0.0], at(p - up * 60.0, top + d.num(s, "height") / 2.0))
            } else {
                let l = (1.0 + slope * slope).sqrt();
                (16, [-up.x * slope / l, -up.y * slope / l, 1.0 / l], at(p, top + d.num(s, "curb") + 120.0))
            };
            let (sky, lit) = look(&[from], n3, s.id);
            put(&format!("^{}", roof.e.ty), Behind::Out(16), 2, -a, 1.0, None);
            put("|glass", Behind::Out(way), 1, a, sky, Some(&lit));
            z.panes.push(Pane { way, area: a, sky, lit });
        }
        if open_top * 2 > pts.len() {
            bare.extend(r.id);
        }
        let high = high / pts.len() as f64;
        // ── walls around
        let v = &r.path;
        let mut net = whole;
        for k in 0..v.len() {
            let (p, q) = (v[k], v[(k + 1) % v.len()]);
            let l = p.dist(q);
            if l < 50.0 {
                continue;
            }
            let out = (q - p).unit().left() * -1.0;
            let n = (l / 1800.0).ceil().clamp(1.0, 40.0) as usize;
            let part = l / n as f64;
            for s in 0..n {
                let m = p.lerp(q, (s as f64 + 0.5) / n as f64);
                let mid = r.z + high / 2.0;
                let Some((w, foot)) = walls.iter().filter(|w| m.x >= w.lo.x && m.x <= w.hi.x && m.y >= w.lo.y && m.y <= w.hi.y && w.z < mid && w.z + w.h > mid - high * 0.4).map(|w| (w, w.t.nearest(m))).filter(|(_, f)| f.0.dist(m) < 150.0).min_by(|a, b| (a.1 .0.dist(m) + (a.0.z - r.z).abs() / 1e3).total_cmp(&(b.1 .0.dist(m) + (b.0.z - r.z).abs() / 1e3))) else { continue };
                net -= part * w.thick / 2e6;
                let gross = part * high / 1e6;
                let far = m + out * (w.thick / 2.0 + 250.0);
                let other = (0..list.len()).find(|j| *j != i && list[*j].z < mid && list[*j].top > r.z + 500.0 && (list[*j].z - r.z).abs() < 1500.0 && inside(*j, far));
                let roofed = || slabs.iter().any(|s| s.e.cat == "floor" && (s.z - r.z).abs() < 600.0 && s.covers(far));
                let (b, kind) = match other {
                    Some(j) => (Behind::Zone(group[j]), 4),
                    None if !d.flag(w.e, "exterior") && w.e.cat == "wall" && roofed() => (Behind::Same, 4),
                    None if mid < 0.0 => (Behind::Ground, 3),
                    None => {
                        let az = (out.x.atan2(out.y) - north).rem_euclid(std::f64::consts::TAU);
                        (Behind::Out(((az / std::f64::consts::TAU * 16.0).round() as u8) % 16), 0)
                    }
                };
                let face = |along: f64, up: f64| at(m + (q - p).unit() * along + out * (w.thick / 2.0 + 30.0), up);
                let n3 = [out.x, out.y, 0.0];
                let outside = matches!(b, Behind::Out(_));
                let glass = |z: &mut Zone, a: f64, pts: &[crate::mesh::V3], but: Id| {
                    let (sky, lit) = look(pts, n3, but);
                    let Behind::Out(way) = b else { return (sky, lit) };
                    match z.panes.iter_mut().find(|p| p.way == way) {
                        Some(p) => {
                            let k = a / (p.area + a);
                            p.sky += (sky - p.sky) * k;
                            for m in 0..12 { for h in 0..24 { p.lit[m][h] += (lit[m][h] - p.lit[m][h]) * k as f32; } }
                            p.area += a;
                        }
                        None => z.panes.push(Pane { way, area: a, sky, lit }),
                    }
                    (sky, lit)
                };
                if w.e.cat == "curtain" {
                    if outside {
                        let pts: Vec<_> = (0..6).map(|k| face(part * ((k as f64 + 0.5) / 6.0 - 0.5) * 0.93, r.z + high * [0.3, 0.7, 0.5][k % 3])).collect();
                        let (sky, lit) = glass(z, gross, &pts, 0);
                        // Mullions and edges let more through.
                        put("|curtain", b, 1, gross, sky, Some(&lit));
                    } else {
                        put("|pane", b, kind, gross, 0.0, None);
                    }
                    continue;
                }
                let along = (foot.1 - part / 2.0, foot.1 + part / 2.0);
                let mut holes = 0.0;
                for o in w.open.iter().filter(|o| { let a = d.num(o, "at") + 0.137; a >= along.0 && a < along.1 }) {
                    let (ow, oh) = (d.num(o, "width"), d.num(o, "height"));
                    // It may be wider than this stretch: the wall beside it gives the rest.
                    let a = ow * oh / 1e6;
                    holes += a;
                    if !outside {
                        continue;
                    }
                    if o.cat == "window" {
                        let (c, u) = w.t.at(d.num(o, "at"));
                        let side = if u.left().dot(out) > 0.0 { u.left() } else { u.left() * -1.0 };
                        let base = w.z + d.num(o, "sill");
                        let pts: Vec<_> = [(-0.35, 0.25), (0.35, 0.25), (0.0, 0.55), (-0.35, 0.85), (0.35, 0.85)].iter().map(|k| at(c + u * (ow * k.0) + side * (w.thick / 2.0 + 30.0), base + oh * k.1)).collect();
                        let (sky, lit) = glass(z, a, &pts, w.e.id);
                        put("|glass", b, 1, a, sky, Some(&lit));
                    } else {
                        put("|door", b, 1, a, 0.5, None);
                    }
                }
                let rest = gross - holes;
                if rest.abs() > 1e-9 {
                    let ty = if d.ty(&w.e.ty).is_some_and(|t| !t.layers.is_empty()) { w.e.ty.clone() } else { d.ty(&w.e.ty).and_then(|t| t.p.get("stack")?.as_array()?.last()?.get("ty")?.as_str().map(str::to_string)).unwrap_or_else(|| w.e.ty.clone()) };
                    if outside {
                        let (sky, lit) = look(&[face(0.0, mid)], n3, w.e.id);
                        put(&ty, b, kind, rest, sky, Some(&lit));
                    } else {
                        put(&ty, b, kind, rest, 0.0, None);
                    }
                }
            }
        }
        let net = net.max(whole * 0.5);
        z.area += net;
        z.volume += net * high / 1000.0;
        let (u, dense, gear, fresh) = usage(&r.name);
        let people = r.people.unwrap_or(net * dense);
        let l = &mut z.load[USES.iter().position(|x| *x == u).unwrap()];
        l[0] += people;
        l[1] += net * gear;
        l[2] += net * lights;
        l[3] += people * fresh / 1000.0;
        // ── the parts become surfaces
        // Outline that touches the outside or the ground, for the slab on the ground (ISO 13370).
        let rim: f64 = v.iter().zip(v.iter().cycle().skip(1)).map(|(p, q)| p.dist(*q) / 1000.0).sum::<f64>().max(1.0);
        for ((ty, ..), (b, p)) in parts {
            if p.area < 0.001 {
                continue;
            }
            let inner_film = match (&ty[..1], b) { ("^", _) => 5.0, _ if d.ty(&ty).is_some_and(|t| t.cat == "floor") => 0.7, _ => 2.5 };
            let kind;
            let name = ty.trim_start_matches('^');
            let mut extra = 0.0;
            let out_film = match b { Behind::Out(_) => 1.0 / (AIR_OUT + RAY_OUT), Behind::Ground => 0.0, _ => 0.13 };
            let half = matches!(b, Behind::Zone(_) | Behind::Same);
            let ch = match name {
                "|glass" | "|curtain" | "|door" | "|pane" => {
                    kind = if name == "|pane" { 4 } else { 1 };
                    let u = match name { "|glass" => uw, "|curtain" => uw * 1.15, "|door" => 1.8, _ => 3.0 };
                    let r = (1.0 / u - 0.13 - 0.04).max(0.01);
                    Chain { g: vec![1.0 / (r + out_film)], c: vec![] }
                }
                _ => {
                    // Walls run from the outside in; floors from the top down; roofs from the top down.
                    let mut l = layers(name);
                    let from_top = d.ty(name).is_some_and(|t| t.cat != "wall") && !ty.starts_with('^');
                    if from_top {
                        l.reverse();
                    }
                    kind = match b { Behind::Out(16) => 2, Behind::Out(_) => 0, Behind::Ground => 3, _ => 4 };
                    if b == Behind::Ground {
                        let own: f64 = l.iter().map(|l| l.0 / l.1).sum();
                        let b1 = (p.area / (0.5 * rim)).max(1.0);
                        let dt = 0.3 + 2.0 * (0.17 + own + 0.04);
                        let u = if dt < b1 { 2.0 * 2.0 / (std::f64::consts::PI * b1 + dt) * (std::f64::consts::PI * b1 / dt + 1.0).ln() } else { 2.0 / (0.457 * b1 + dt) };
                        // Half a metre of soil, and what the ground resists beyond it.
                        extra = (1.0 / u - 0.17 - own - 0.25).max(0.01);
                        l.insert(0, (0.5, 2.0, 2.0e6));
                    }
                    chain(&l, out_film, extra, half)
                }
            };
            let r_all: f64 = ch.g.iter().map(|g| 1.0 / g).sum::<f64>() + 1.0 / (inner_film + RAY_IN);
            if kind < 4 {
                steady[kind] += p.area / r_all;
            }
            let lit = matches!(b, Behind::Out(w) if w < 16).then(|| {
                let mut l = p.lit;
                l.iter_mut().flatten().for_each(|v| *v /= p.area as f32);
                masks.push(l);
                masks.len() - 1
            });
            // The constant part of the elimination, from the outside in.
            let n = ch.c.len();
            let (mut m, mut kk) = (vec![], vec![]);
            for j in 0..=n {
                let left = ch.g[j];
                let right = if j < n { ch.g[j + 1] } else { 0.0 };
                let own = if j < n { ch.c[j] / STEP } else { inner_film + RAY_IN };
                let back = if j > 0 { left * kk[j - 1] } else { 0.0 };
                let v = 1.0 / (own + left + right - back);
                m.push(v);
                kk.push(right * v);
            }
            z.surfs.push(Surf { area: p.area, behind: b, kind, film: inner_film, dark: if name.starts_with('|') { 0.0 } else { 0.6 }, from: nodes, n, g: ch.g, m, k: kk, c: ch.c.iter().map(|c| c / STEP).collect(), sky: p.sky / p.area, lit, #[cfg(test)] u: 1.0 / r_all, glass: matches!(name, "|glass" | "|curtain") });
            nodes += n;
        }
    }
    Ok(House { zones, masks, nodes, area: floor_area, set, steady, bare })
}

// ───────────── the hours

#[derive(Clone, Debug, Default, Serialize)]
pub struct ZoneYear {
    pub id: Option<Id>,
    pub name: String,
    pub level: Id,
    /// m²
    pub area: f64,
    /// kWh a year
    pub heat: f64,
    pub cool: f64,
    /// W
    pub heat_peak: f64,
    pub cool_peak: f64,
    /// °C while people are there
    pub low: f64,
    pub high: f64,
    /// Hours with people that are too warm or too cold, and hours the glass is wet inside
    pub hot: f64,
    pub cold: f64,
    pub wet: f64,
}

#[derive(Clone, Debug, Default, Serialize)]
pub struct Flow {
    /// kWh a year into the rooms: sun, people, lights, machines, walls, windows, roof, ground, air, plant (heating, cooling)
    pub sun: f64,
    pub people: f64,
    pub lights: f64,
    pub gear: f64,
    pub walls: f64,
    pub windows: f64,
    pub roof: f64,
    pub ground: f64,
    pub air: f64,
    pub heating: f64,
    pub cooling: f64,
}

pub struct Run {
    pub zones: Vec<ZoneYear>,
    pub heating: [f64; 12],
    pub cooling: [f64; 12],
    /// Water taken out of the air, kWh, a part of `cooling`
    pub drying: f64,
    pub lights: f64,
    pub flow: Flow,
}

struct State {
    t: Vec<f64>,
    air: Vec<f64>,
    water: Vec<f64>,
}

/// Sun on the outside, by the way a face looks: straight and from the sky and the ground.
struct Sky {
    straight: [f64; 16],
    /// The last one looks up.
    through: [f64; 17],
    level: f64,
    diffuse: f64,
    ground: f64,
}
fn sky(o: &Hour) -> Sky {
    let mut s = Sky { straight: [0.0; 16], through: [0.0; 17], level: o.direct * o.up.sin().max(0.0) + o.diffuse, diffuse: o.diffuse, ground: 0.0 };
    s.ground = 0.2 * s.level * 0.5;
    if o.direct > 0.0 && o.up > 0.0 {
        let c = o.up.sin();
        s.through[16] = o.direct * c * (1.0 - (c.clamp(0.0, 1.0).acos() / 2.0).tan().powi(4)).max(0.0);
        for w in 0..16 {
            let c = o.up.cos() * (o.az - w as f64 / 16.0 * std::f64::consts::TAU).cos();
            if c > 0.0 {
                s.straight[w] = o.direct * c;
                // Glass lets less through the flatter the sun meets it.
                s.through[w] = o.direct * c * (1.0 - (c.clamp(0.0, 1.0).acos() / 2.0).tan().powi(4)).max(0.0);
            }
        }
    }
    s
}

/// What happens in one hour of one zone.
#[derive(Default, Clone, Copy)]
struct Hourly {
    /// W, + heating, − cooling
    plant: f64,
    drying: f64,
    air: f64,
    sun: f64,
    vent: f64,
    kinds: [f64; KINDS],
    glass: f64,
}

impl House {
    fn start(&self) -> State {
        State { t: vec![18.0; self.nodes], air: vec![20.0; self.zones.len()], water: vec![0.007; self.zones.len()] }
    }

    /// `load`: people, machines W, lights W, fresh m³/s. `hold`: the two temperatures. `cap`: most W of heat and cold.
    /// Two steps of half an hour, which follow the day closer than one.
    #[allow(clippy::too_many_arguments)]
    fn hour(&self, i: usize, st: &mut State, before: &[f64], o: &Hour, s: &Sky, m: usize, h: usize, ground: f64, load: [f64; 4], hold: (f64, f64), cap: (f64, f64), d: &mut Vec<f64>, window: bool) -> Hourly {
        let a = self.step(i, st, before, o, s, m, h, ground, load, hold, cap, d, window);
        let b = self.step(i, st, before, o, s, m, h, ground, load, hold, cap, d, window);
        let half = |x: f64, y: f64| (x + y) / 2.0;
        Hourly { plant: half(a.plant, b.plant), drying: half(a.drying, b.drying), air: half(a.air, b.air), sun: half(a.sun, b.sun), vent: half(a.vent, b.vent), kinds: std::array::from_fn(|k| half(a.kinds[k], b.kinds[k])), glass: half(a.glass, b.glass) }
    }

    #[allow(clippy::too_many_arguments)]
    fn step(&self, i: usize, st: &mut State, before: &[f64], o: &Hour, s: &Sky, m: usize, h: usize, ground: f64, load: [f64; 4], hold: (f64, f64), cap: (f64, f64), d: &mut Vec<f64>, window: bool) -> Hourly {
        let z = &self.zones[i];
        let mut out = Hourly::default();
        // Sun through the glass; blinds come down when it is strong and warm.
        for p in &z.panes {
            let way = p.way as usize;
            let straight = s.through[way] * p.lit[m][h] as f64;
            let soft = s.diffuse * p.sky + if way == 16 { 0.0 } else { s.ground };
            let mut on = straight + soft * 0.87;
            if on > 250.0 && before[i] > 23.0 {
                on *= self.set.blind;
            }
            out.sun += on * p.area * 0.8 * self.set.glass;
        }
        let whole: f64 = z.surfs.iter().map(|s| s.area).sum::<f64>().max(1.0);
        let people = load[0] * 75.0;
        // Half of what comes from people, lights and machines warms the air, the rest the surfaces.
        let gain = people + load[1] + load[2];
        let onto = (out.sun + gain * 0.5) / whole;
        // Every surface as a + b·(air) + c·(radiation of the room).
        let (mut a11, mut a12, mut b1, mut a22, mut b2) = (0.0, 0.0, 0.0, 0.0, 0.0);
        d.clear();
        for f in &z.surfs {
            let film = 1.0 / (AIR_OUT + RAY_OUT);
            let to = match f.behind {
                Behind::Out(16) => o.t + film * (f.dark * s.level - RAY_OUT * 11.0),
                Behind::Out(17) => o.t + film * f.dark * s.ground,
                Behind::Out(w) => {
                    let lit = f.lit.map_or(1.0, |k| self.masks[k][m][h] as f64);
                    o.t + film * (f.dark * (s.straight[w as usize] * lit + s.diffuse * f.sky + s.ground) - RAY_OUT * 11.0 * f.sky)
                }
                Behind::Ground => ground,
                Behind::Zone(j) => before[j as usize],
                Behind::Same => before[i],
            };
            let mut last = to;
            for j in 0..f.n {
                last = (f.c[j] * st.t[f.from + j] + f.g[j] * last) * f.m[j];
                d.push(last);
            }
            let own = (onto + f.g[f.n] * last) * f.m[f.n];
            d.push(own);
            let (hc, k) = (f.film, f.m[f.n]);
            a11 += f.area * hc * (1.0 - k * hc);
            a12 += f.area * hc * k * RAY_IN;
            b1 += f.area * hc * own;
            a22 += f.area * RAY_IN * (1.0 - k * RAY_IN);
            b2 += f.area * RAY_IN * own;
        }
        // Air and the things in the room: 10 kJ/m²K besides the air.
        let keep = (z.volume * AIR + z.area * 10_000.0) / STEP;
        let leak = z.volume * self.set.leak / 3600.0 * AIR;
        let fresh = load[3] * AIR;
        let solve = |wide: f64, plant: f64| {
            // Heat comes back from the outgoing air while it is of use.
            let hv = leak + wide + fresh * (1.0 - self.set.recover);
            let (a, b) = (a11 + keep + hv, b1 + keep * st.air[i] + hv * o.t + gain * 0.5 + plant);
            let det = a * a22 - a12 * a12;
            // Air, radiation, air change, and how much a watt lifts what is felt: half air, half radiation.
            ((b * a22 + a12 * b2) / det, (a * b2 + a12 * b) / det, hv, (a22 + a12) / det / 2.0)
        };
        let felt = |r: &(f64, f64, f64, f64)| (r.0 + r.1) / 2.0;
        let mut r = solve(0.0, 0.0);
        // Windows are opened when it is cooler outside than in.
        let mut wide = 0.0;
        if window && felt(&r) > hold.1 - 1.0 && o.t < r.0 - 2.0 && o.t > 12.0 {
            let most = z.volume * 3.0 / 3600.0 * AIR;
            let full = solve(most, 0.0);
            let aim = hold.1 - 1.0;
            wide = if felt(&full) >= aim { most } else { most * ((felt(&r) - aim) / (felt(&r) - felt(&full)).max(1e-6)).clamp(0.0, 1.0) };
            r = solve(wide, 0.0);
        }
        let now = felt(&r);
        let aim = if now < hold.0 { Some(hold.0) } else if now > hold.1 { Some(hold.1) } else { None };
        if let Some(t) = aim {
            out.plant = ((t - now) / r.3).clamp(-cap.1, cap.0);
            r = solve(wide, out.plant);
        }
        let (air, ray) = (r.0, r.1);
        out.air = felt(&r);
        out.vent = r.2 * (o.t - air);
        // Temperatures of the surfaces and of the layers behind them.
        let mut at = 0;
        let mut coldest = f64::MAX;
        for f in &z.surfs {
            let own = d[at + f.n];
            let ts = own + f.m[f.n] * (f.film * air + RAY_IN * ray);
            let mut next = ts;
            for j in (0..f.n).rev() {
                next = d[at + j] + f.k[j] * next;
                st.t[f.from + j] = next;
            }
            let into = f.area * (f.film * (ts - air) + RAY_IN * (ts - ray) - onto);
            out.kinds[f.kind] += into;
            if f.glass {
                coldest = coldest.min(ts);
            }
            at += f.n + 1;
        }
        st.air[i] = air;
        out.glass = coldest;
        // Water in the air: people 60 g/h each, a little from everything else.
        let mass = z.volume * 1.2 * 3.0;
        let flow = (r.2 / AIR) * 1.2;
        let come = load[0] * 60.0 / 3.6e6 + z.area * 1.0e-7;
        let mut w = (mass / STEP * st.water[i] + come + flow * o.w) / (mass / STEP + flow);
        if out.plant < 0.0 {
            // Cooling keeps it under 60 % at the room's temperature.
            let most = weather::wet(air) * 0.6;
            if w > most {
                out.drying = (w - most) * (mass / STEP + flow) * VAPOUR;
                w = most;
            }
        }
        st.water[i] = w;
        out
    }

    fn ground(&self, year: &[Hour]) -> [f64; 12] {
        // The ground under a building follows the seasons late and weakly.
        let mut mean = [0.0; 12];
        let mut from = 0;
        for m in 0..12 {
            mean[m] = year[from * 24..(from + weather::DAYS[m]) * 24].iter().map(|h| h.t).sum::<f64>() / (weather::DAYS[m] * 24) as f64;
            from += weather::DAYS[m];
        }
        let all = mean.iter().sum::<f64>() / 12.0;
        std::array::from_fn(|m| all + (mean[(m + 11) % 12] - all) * 0.45)
    }

    /// Design days: what each zone needs with nobody there on the coldest day, and with everything on
    /// under a clear sky. Answers W of (heat, sensible cold, drying).
    pub fn peaks(&self, d: &Doc) -> Vec<(f64, f64, f64)> {
        let n = self.zones.len();
        let mut out = vec![(0.0_f64, 0.0_f64, 0.0_f64); n];
        let year = weather::year(d);
        let ground = self.ground(&year);
        let mut buf = vec![];
        let cond = |z: &Zone| z.usage != Some(Store);
        let full = |z: &Zone, hour: usize| {
            let mut l = [0.0; 4];
            for (k, u) in USES.iter().enumerate() {
                // A Friday, everyone there.
                let s = share(*u, 1, hour);
                l[0] += z.load[k][0] * if s.0 > 0.0 { 1.0 } else { 0.0 };
                l[1] += z.load[k][1] * s.2;
                l[2] += z.load[k][2] * s.1;
                l[3] += z.load[k][3] * if s.0 > 0.0 { 1.0 } else { 0.0 };
            }
            l
        };
        let (t, w) = weather::coldest(d);
        let cold = Hour { t, w, ..Default::default() };
        let dark = sky(&cold);
        let m = ground.iter().enumerate().min_by(|a, b| a.1.total_cmp(b.1)).map_or(0, |x| x.0);
        let mut st = self.start();
        for day in 0..12 {
            for h in 0..24 {
                let before = st.air.clone();
                for (i, z) in self.zones.iter().enumerate() {
                    let air: f64 = z.load.iter().map(|l| l[3]).sum();
                    let hold = if cond(z) { (self.set.heat, 99.0) } else { (5.0, 99.0) };
                    let r = self.hour(i, &mut st, &before, &cold, &dark, m, h, ground[m], [0.0, 0.0, 0.0, air], hold, (f64::MAX, f64::MAX), &mut buf, false);
                    if day == 11 {
                        out[i].0 = out[i].0.max(r.plant);
                    }
                }
            }
        }
        for (m, hours) in weather::hottest(d) {
            let mut st = self.start();
            st.air.iter_mut().for_each(|t| *t = self.set.cool);
            st.t.iter_mut().for_each(|t| *t = self.set.cool);
            let skies: Vec<Sky> = hours.iter().map(sky).collect();
            for day in 0..8 {
                for (h, o) in hours.iter().enumerate() {
                    let before = st.air.clone();
                    for (i, z) in self.zones.iter().enumerate() {
                        let hold = if cond(z) { (0.0, self.set.cool) } else { (0.0, 99.0) };
                        let r = self.hour(i, &mut st, &before, o, &skies[h], m, h, ground[m], full(z, h), hold, (f64::MAX, f64::MAX), &mut buf, false);
                        if day == 7 && -r.plant + r.drying > out[i].1 + out[i].2 {
                            (out[i].1, out[i].2) = (-r.plant, r.drying);
                        }
                    }
                }
            }
        }
        out
    }

    /// All hours of the year, after a month that only warms the building up.
    pub fn run(&self, d: &Doc, sized: bool) -> Run {
        let year = weather::year(d);
        let ground = self.ground(&year);
        let caps: Vec<(f64, f64)> = if sized { self.peaks(d).iter().map(|p| (p.0 * 1.3 + 50.0, p.1 * 1.3 + 50.0)).collect() } else { vec![(f64::MAX, f64::MAX); self.zones.len()] };
        let mut st = self.start();
        let mut run = Run { zones: self.zones.iter().map(|z| ZoneYear { id: z.room, name: z.name.clone(), level: z.level, area: z.area, low: f64::MAX, high: f64::MIN, ..Default::default() }).collect(), heating: [0.0; 12], cooling: [0.0; 12], drying: 0.0, lights: 0.0, flow: Flow::default() };
        let mut buf = vec![];
        let mut before = st.air.clone();
        for step in 0..weather::HOURS + 720 {
            let real = step >= 720;
            let k = (step + weather::HOURS - 720) % weather::HOURS;
            let (o, (m, h), day) = (&year[k], weather::when(k), k / 24);
            let s = sky(o);
            let parts: [((f64, f64, f64), bool); 8] = std::array::from_fn(|u| (share(USES[u], day, h), runs(USES[u], day, h)));
            before.copy_from_slice(&st.air);
            for (i, z) in self.zones.iter().enumerate() {
                let mut l = [0.0; 4];
                let (mut on, mut there) = (false, 0.0);
                for (u, (p, go)) in parts.iter().enumerate() {
                    let w = &z.load[u];
                    if w[1] == 0.0 && w[2] == 0.0 {
                        continue;
                    }
                    l[0] += w[0] * p.0;
                    l[1] += w[1] * p.2;
                    l[2] += w[2] * p.1;
                    // The air follows the people, not less than a third while they are there.
                    l[3] += w[3] * if p.0 > 0.0 { p.0.max(0.33) } else { 0.0 };
                    on |= *go && USES[u] != Store;
                    there += w[0] * p.0;
                }
                let hold = if z.usage == Some(Store) { (-99.0, 99.0) } else if on { (self.set.heat, self.set.cool) } else { (self.set.heat - 5.0, 99.0) };
                let r = self.hour(i, &mut st, &before, o, &s, m, h, ground[m], l, hold, caps[i], &mut buf, true);
                if !real {
                    continue;
                }
                let kwh = 1e-3;
                let y = &mut run.zones[i];
                if r.plant > 0.0 {
                    run.heating[m] += r.plant * kwh;
                    y.heat += r.plant * kwh;
                    y.heat_peak = y.heat_peak.max(r.plant);
                    run.flow.heating += r.plant * kwh;
                } else if r.plant < 0.0 {
                    let all = r.drying - r.plant;
                    run.cooling[m] += all * kwh;
                    run.drying += r.drying * kwh;
                    y.cool += all * kwh;
                    y.cool_peak = y.cool_peak.max(all);
                    run.flow.cooling += r.plant * kwh;
                }
                run.lights += l[2] * kwh;
                if there > 0.0 && z.usage != Some(Store) {
                    (y.low, y.high) = (y.low.min(r.air), y.high.max(r.air));
                    y.hot += (r.air > self.set.cool + 2.0) as u8 as f64;
                    y.cold += (r.air < self.set.heat - 2.0) as u8 as f64;
                }
                if r.glass < f64::MAX && r.glass < weather::dew(st.water[i]) {
                    y.wet += 1.0;
                }
                let f = &mut run.flow;
                f.sun += r.sun * kwh;
                f.people += l[0] * 0.075;
                f.lights += l[2] * kwh;
                f.gear += l[1] * kwh;
                f.walls += r.kinds[0] * kwh;
                f.windows += r.kinds[1] * kwh;
                f.roof += r.kinds[2] * kwh;
                f.ground += r.kinds[3] * kwh;
                f.air += r.vent * kwh;
            }
        }
        for z in &mut run.zones {
            if z.low > z.high {
                (z.low, z.high) = (0.0, 0.0);
            }
        }
        run
    }

    /// Fresh air of a zone, l/s, and its people.
    pub fn air(&self) -> impl Iterator<Item = (Option<Id>, f64, f64, f64)> + '_ {
        self.zones.iter().map(|z| (z.room, z.area, z.load.iter().map(|l| l[0]).sum(), z.load.iter().map(|l| l[3]).sum::<f64>() * 1000.0))
    }
    /// W/K that leave with the air: leaks and what is not won back.
    pub fn breathes(&self) -> f64 {
        self.zones.iter().map(|z| z.volume * self.set.leak / 3600.0 * AIR + z.load.iter().map(|l| l[3]).sum::<f64>() * AIR * (1.0 - self.set.recover)).sum()
    }
    pub fn volume(&self) -> f64 {
        self.zones.iter().map(|z| z.volume).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A box of 10 × 8 × 3 m.
    fn block() -> Doc {
        let mut d = Doc::default();
        let c = [(0., 0.), (10000., 0.), (10000., 8000.), (0., 8000.)].map(|p| p2(p.0, p.1));
        let mut put = |cat: &str, ty: &str, path: Vec<P2>, p: Value| d.add(Elem { cat: cat.into(), ty: ty.into(), level: 1, path, p: p.as_object().cloned().unwrap(), ..Default::default() });
        put("floor", "f-conc", c.to_vec(), json!({}));
        put("roof", "r-flat", c.to_vec(), json!({"offset": 3000}));
        for i in 0..4 {
            put("wall", "w-ext", vec![c[i], c[(i + 1) % 4]], json!({"flip": true, "height": 3000}));
        }
        d
    }

    /// A room keeps its use, and so its loads, when the building is opened in the other language.
    #[test]
    fn a_name_means_the_same_in_both_languages() {
        for (ko, en) in crate::gen::ENGLISH {
            assert_eq!(usage(ko), usage(en), "{ko} / {en}");
            assert_eq!(usage(&format!("{ko} 2")), usage(&format!("{en} 12")), "{ko} / {en}");
            assert_eq!(crate::structure::live_of(ko), crate::structure::live_of(en), "{ko} / {en}");
        }
        for (name, u) in [("승강로", Store), ("Lift shaft", Store), ("Workshop", Office), ("Shops", Shop), ("매장 3", Shop), ("임원실", Office), ("Wardrobe", Store), ("Ward 4", Ward), ("Sports hall", Hall), ("안방", Home), ("PS", Store)] {
            assert_eq!(usage(name).0, u, "{name}");
        }
    }

    #[test]
    fn in_a_steady_state_the_plant_makes_up_what_the_skin_loses() {
        let d = block();
        let h = house(&d, false).unwrap();
        assert_eq!(h.zones.len(), 1);
        assert!((h.steady[2] - 80. * h.zones[0].surfs.iter().find(|s| s.kind == 2).unwrap().u).abs() < 1e-6);
        let mut st = h.start();
        // No sky, so that the outside is one temperature.
        let o = Hour { t: -10.0, w: 0.001, ..Default::default() };
        let mut buf = vec![];
        let mut q = 0.0;
        for k in 0..6000 {
            let b = st.air.clone();
            q = h.hour(0, &mut st, &b, &o, &sky(&o), 0, k % 24, -10.0, [0.0, 0.0, 0.0, h.zones[0].load.iter().map(|l| l[3]).sum()], (20.0, 99.0), (f64::MAX, f64::MAX), &mut buf, false).plant;
        }
        // The same balance another way: surfaces, radiation and air by turns until nothing moves.
        let z = &h.zones[0];
        let film = 1.0 / (AIR_OUT + RAY_OUT);
        let list: Vec<(f64, f64, f64, f64)> = z.surfs.iter().map(|s| {
            let behind = 1.0 / s.u - 1.0 / (s.film + RAY_IN);
            let to = match s.behind { Behind::Out(16) => -10.0 - film * RAY_OUT * 11.0, Behind::Out(_) => -10.0 - film * RAY_OUT * 11.0 * s.sky, _ => -10.0 };
            (s.area, s.film, behind, to)
        }).collect();
        let (mut air, mut ray) = (20.0, 20.0);
        let mut want = 0.0;
        for _ in 0..5000 {
            let ts: Vec<f64> = list.iter().map(|(_, hc, r, to)| (hc * air + RAY_IN * ray + to / r) / (hc + RAY_IN + 1.0 / r)).collect();
            let all: f64 = list.iter().map(|l| l.0).sum();
            ray = list.iter().zip(&ts).map(|(l, t)| l.0 * t).sum::<f64>() / all;
            air = 40.0 - ray;
            want = list.iter().zip(&ts).map(|(l, t)| l.0 * l.1 * (air - t)).sum::<f64>() + h.breathes() * (air + 10.0);
        }
        assert!((q / want - 1.0).abs() < 0.001, "{q} {want}");
    }

    #[test]
    fn a_wall_damps_and_delays_the_day_as_the_theory_says() {
        // 200 mm of concrete between air that swings by 10 K outside and still air inside.
        let ch = chain(&[(0.2, 1.8, 2.4e6)], 0.04, 0.0, false);
        let inner = 7.7;
        let mut t = vec![0.0; ch.c.len()];
        let mut flows = vec![];
        for k in 0..48 * 60 {
            let to = 10.0 * (std::f64::consts::TAU * k as f64 / 48.0).sin();
            // One implicit step, by the same elimination.
            let n = ch.c.len();
            let (mut dd, mut kk) = (vec![], vec![]);
            for j in 0..=n {
                let right = if j < n { ch.g[j + 1] } else { 0.0 };
                let own = if j < n { ch.c[j] / STEP } else { inner };
                let (bd, bk) = if j > 0 { (dd[j - 1], kk[j - 1]) } else { (to, 0.0) };
                let m = 1.0 / (own + ch.g[j] + right - ch.g[j] * bk);
                dd.push(((if j < n { own * t[j] } else { 0.0 }) + ch.g[j] * bd) * m);
                kk.push(right * m);
            }
            let ts = dd[n];
            let mut next = ts;
            for j in (0..n).rev() {
                next = dd[j] + kk[j] * next;
                t[j] = next;
            }
            if k >= 48 * 50 {
                flows.push(ts * inner);
            }
        }
        let got = flows.iter().copied().fold(f64::MIN, f64::max) / 10.0;
        // The exact answer: 1/B of the product of the film, wall and film matrices.
        type C = (f64, f64);
        let mul = |a: C, b: C| (a.0 * b.0 - a.1 * b.1, a.0 * b.1 + a.1 * b.0);
        let add = |a: C, b: C| (a.0 + b.0, a.1 + b.1);
        let x = 0.2 * (std::f64::consts::PI * 2.4e6 / 1.8 / 86400.0_f64).sqrt();
        // cosh and sinh of (1+i)x
        let (ch1, sh1) = ((x.cosh() * x.cos(), x.sinh() * x.sin()), (x.sinh() * x.cos(), x.cosh() * x.sin()));
        let q = (x, x);
        let div = |a: C, b: C| { let n = b.0 * b.0 + b.1 * b.1; ((a.0 * b.0 + a.1 * b.1) / n, (a.1 * b.0 - a.0 * b.1) / n) };
        let r = 0.2 / 1.8;
        let b = mul(div(sh1, q), (r, 0.0));
        let c = mul(mul(sh1, q), (1.0 / r, 0.0));
        let (ro, ri) = (0.04, 1.0 / inner);
        // B of film·wall·film = ch·(ro+ri) + b + ro·ri·c
        let whole = add(add(mul(ch1, (ro + ri, 0.0)), b), mul(c, (ro * ri, 0.0)));
        let exact = 1.0 / (whole.0 * whole.0 + whole.1 * whole.1).sqrt();
        assert!((got / exact - 1.0).abs() < 0.12, "{got} {exact}");
    }

    #[test]
    fn a_year_adds_up() {
        let mut d = block();
        let south = d.elems.values().find(|e| e.cat == "wall").unwrap().id;
        d.add(Elem { cat: "window".into(), ty: "n-tall".into(), level: 1, host: Some(south), p: json!({"at": 5000, "width": 4000}).as_object().unwrap().clone(), ..Default::default() });
        let h = house(&d, false).unwrap();
        let r = h.run(&d, true);
        let f = &r.flow;
        // What comes in goes out again; the building keeps nothing over a year.
        let all = f.sun + f.people + f.lights + f.gear + f.heating;
        let left = all + f.walls + f.windows + f.roof + f.ground + f.air + f.cooling;
        assert!(left.abs() < all * 0.01, "{left} of {all}: {f:?}");
        assert!(r.heating[0] > r.heating[4] && r.cooling[7] > r.cooling[0]);
        // The window looks south: sun in winter helps.
        assert!(f.sun > 1500.0, "{f:?}");
    }
}
