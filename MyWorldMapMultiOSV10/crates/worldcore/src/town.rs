//! What the maps know about a town → houses that can be built. Two kinds of tiles are read: those
//! that describe each building (storeys, use, roof, its parts), and plain ones with heights only.
//! Many buildings have no height anywhere. Theirs is estimated from their size, their use and what
//! is known about the houses around them, and the page is told how many these are.
use crate::buildings::{cut, colour, House};
use crate::geo::from_map;
use crate::mvt::{self, Feature};
use crate::raster::Grid;
use crate::roofs::{self, area, Frame, Roof, Shape, P};
use crate::R;
use std::collections::HashMap;

/// Metres of a storey where nothing else is known.
const STOREY: f64 = 3.3;
/// How far tiles reach into their neighbours; what ends there is cut off.
const REACH: f64 = 0.0155;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Use { Unknown, House, Flats, Office, Shop, Hall, School, Church, Hut, Canopy }
fn used(class: &str, sub: &str) -> Use {
    match class {
        "roof" | "carport" | "bridge_structure" | "canopy" => Use::Canopy,
        "house" | "detached" | "semidetached_house" | "semi" | "bungalow" | "cabin" | "farm" | "terrace" | "static_caravan" | "dwelling_house" | "houseboat" => Use::House,
        "apartments" | "dormitory" => Use::Flats,
        "office" | "government" | "hospital" | "hotel" | "public" | "civic" => Use::Office,
        "retail" | "commercial" | "supermarket" | "kiosk" | "shop" => Use::Shop,
        "industrial" | "warehouse" | "factory" | "manufacture" | "hangar" | "stadium" | "grandstand" | "sports_hall" | "sports_centre" | "train_station" | "transportation" | "barn" | "cowshed" | "storage_tank" | "silo" | "parking" => Use::Hall,
        "school" | "university" | "college" | "kindergarten" | "library" => Use::School,
        "church" | "cathedral" | "chapel" | "basilica" | "monastery" | "temple" | "shrine" | "mosque" | "synagogue" => Use::Church,
        "garage" | "garages" | "shed" | "hut" | "service" | "toilets" | "outbuilding" | "greenhouse" | "guardhouse" | "shelter" | "allotment_house" | "boathouse" | "stable" | "sty" | "transformer_tower" | "bunker" => Use::Hut,
        _ => match sub {
            "commercial" => Use::Shop,
            "industrial" | "transportation" => Use::Hall,
            "education" => Use::School,
            "religious" => Use::Church,
            "civic" | "medical" => Use::Office,
            "outbuilding" => Use::Hut,
            _ => Use::Unknown,
        },
    }
}

/// A building or a part of one as its tile has it.
pub struct Raw {
    /// 0: the tile gives no names to its houses.
    id: u64,
    /// For a part: the building it belongs to.
    of: u64,
    parts: bool,
    rings: Vec<Vec<P>>,
    /// Nothing of it is missing in this tile.
    whole: bool,
    tile: (i64, i64),
    height: Option<f64>,
    floors: Option<f64>,
    from: f64,
    used: Use,
    roof: Option<Shape>,
    high: Option<f64>,
    way: Option<f64>,
    across: bool,
    wall: Option<[f32; 3]>,
    top: Option<[f32; 3]>,
    glass: bool,
}
/// How the heights were found.
#[derive(Default, Debug, PartialEq)]
pub struct Told { pub measured: usize, pub storeys: usize, pub guessed: usize }

pub fn number(t: &str) -> u64 {
    // FNV: the same in every run.
    t.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3)).max(1)
}
/// A share of its own for every number.
fn lot(k: u64) -> f64 {
    let k = (k ^ k >> 31).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    ((k ^ k >> 29) >> 40) as f64 / (1u64 << 24) as f64
}
fn twice(r: &[P]) -> f64 {
    (0..r.len()).map(|i| { let (a, b) = (r[i], r[(i + 1) % r.len()]); a[0] * b[1] - b[0] * a[1] }).sum()
}
/// Corners that are none, and points twice, only cost time and disturb the frame.
fn tidy(r: Vec<P>) -> Vec<P> {
    let mut out: Vec<P> = Vec::with_capacity(r.len());
    for p in r {
        if out.last().is_none_or(|q| (p[0] - q[0]).hypot(p[1] - q[1]) > 0.05) {
            out.push(p);
        }
    }
    while out.len() > 3 && (out[0][0] - out[out.len() - 1][0]).hypot(out[0][1] - out[out.len() - 1][1]) <= 0.05 {
        out.pop();
    }
    out
}

/// The rings of a feature as houses on the grid; what hangs over the tile is cut off unless the
/// whole house is there. `part`: what crosses the edge of the area is cut there, not left out.
pub fn outlines(g: &Grid, z: u32, x: i64, y: i64, f: &Feature, named: bool, part: bool) -> (bool, Vec<Vec<Vec<P>>>) {
    let n = f64::from(1u32 << z);
    let whole = named && f.parts.iter().flatten().flatten().all(|v| (-REACH..=1.0 + REACH).contains(v));
    let (mut out, mut now): (Vec<Vec<Vec<P>>>, Option<Vec<Vec<P>>>) = (vec![], None);
    let (w, h) = (g.region.w / 2.0 - 0.01, g.region.h / 2.0 - 0.01);
    for p in &f.parts {
        let sign = twice(p);
        let p = if whole { p.clone() } else { cut(p) };
        let mut ring = tidy(p.iter().map(|q| { let [lon, lat] = from_map((x as f64 + q[0]) / n, (y as f64 + q[1]) / n); g.region.to_xy(lon, lat) }).collect());
        if part {
            for side in [[1.0, 0.0, w], [-1.0, 0.0, w], [0.0, 1.0, h], [0.0, -1.0, h]] { ring = roofs::side(&ring, side) }
        }
        // Outer rings turn one way, yards the other.
        if sign > 0.0 {
            out.extend(now.take());
            now = (ring.len() > 2 && ring.iter().all(|q| g.inside(q[0], q[1]))).then(|| vec![ring]);
        } else if let Some(h) = now.as_mut().filter(|_| ring.len() > 2) {
            h.push(ring);
        }
    }
    out.extend(now);
    (whole, out)
}

/// Tiles that describe every building: layers `building` and `building_part`.
pub fn described(g: &Grid, z: u32, x: i64, y: i64, bytes: &[u8]) -> R<Vec<Raw>> {
    let mut out = vec![];
    for (layer, f) in mvt::read(&crate::archive::unzip(bytes)?, &["building", "building_part"])? {
        if f.kind != 3 || f.yes("is_underground") {
            continue;
        }
        let id = f.text("id").map_or(0, number);
        let (whole, list) = outlines(g, z, x, y, &f, id != 0, false);
        let positive = |k: &str| f.number(k).filter(|v| *v > 0.0 && *v < 1500.0);
        let material = f.text("facade_material").unwrap_or("");
        // "Black" on a map is a dark grey in the light of day.
        let paint = |k: &str| f.text(k).and_then(colour).map(|c| c.map(|v| 0.13 + 0.87 * v));
        let raw = |rings| Raw {
            id,
            of: f.text("building_id").filter(|_| layer == "building_part").map_or(0, number),
            parts: f.yes("has_parts"),
            rings,
            whole,
            tile: (x, y),
            height: positive("height"),
            floors: positive("num_floors").filter(|n| *n < 250.0),
            from: positive("min_height").or_else(|| positive("min_floor").map(|n| n * STOREY)).unwrap_or(0.0),
            used: used(f.text("class").unwrap_or(""), f.text("subtype").unwrap_or("")),
            roof: f.text("roof_shape").and_then(Shape::named),
            high: positive("roof_height"),
            way: f.number("roof_direction"),
            across: f.text("roof_orientation") == Some("across"),
            wall: paint("facade_color").or(match material { "brick" => Some([0.60, 0.36, 0.28]), "wood" => Some([0.58, 0.44, 0.30]), "sandstone" | "limestone" => Some([0.84, 0.76, 0.62]), _ => None }),
            top: paint("roof_color").or(match f.text("roof_material").unwrap_or("") { "copper" => Some([0.42, 0.62, 0.54]), "slate" => Some([0.34, 0.36, 0.40]), _ => None }),
            glass: material == "glass",
        };
        out.extend(list.into_iter().map(raw));
    }
    Ok(out)
}
/// Plain tiles: layer `building` with `render_height`, which is 5 where nobody knows it.
pub fn plain(g: &Grid, z: u32, x: i64, y: i64, bytes: &[u8]) -> R<Vec<Raw>> {
    let mut out = vec![];
    for (_, f) in mvt::read(bytes, &["building"])? {
        if f.kind != 3 || f.yes("hide_3d") {
            continue;
        }
        let (whole, list) = outlines(g, z, x, y, &f, false, false);
        out.extend(list.into_iter().map(|rings| Raw {
            id: 0, of: 0, parts: false, rings, whole, tile: (x, y),
            height: f.number("render_height").filter(|h| *h > 0.0 && (*h - 5.0).abs() > 1e-6),
            floors: None,
            from: f.number("render_min_height").unwrap_or(0.0).max(0.0),
            used: Use::Unknown, roof: None, high: None, way: None, across: false,
            wall: f.text("colour").and_then(colour), top: None, glass: false,
        }));
    }
    Ok(out)
}

const CELL: f64 = 300.0;
fn cell(p: P) -> (i32, i32) {
    ((p[0] / CELL).floor() as i32, (p[1] / CELL).floor() as i32)
}
/// What is known around a place.
#[derive(Default)]
struct Around { all: usize, sizes: Vec<f32>, known: Vec<(f32, f32)>, spots: Vec<P> }

/// Storeys of a house nobody measured.
fn storeys(size: f64, used: Use, near: &[&Around], own: f64) -> f64 {
    let (lo, hi) = (size as f32 / 1.8, size as f32 * 1.8);
    let like = |s: f32| s > lo && s < hi;
    let mut h: Vec<f32> = near.iter().flat_map(|a| &a.known).filter(|k| like(k.0)).map(|k| k.1).collect();
    let others = near.iter().flat_map(|a| &a.sizes).filter(|s| like(**s)).count();
    h.sort_by(f32::total_cmp);
    let usual = match used {
        Use::House => return if own < 0.3 { 1.0 } else { 2.0 },
        Use::Hut | Use::Canopy => return 1.0,
        Use::School => return if size < 250.0 { 2.0 } else { 4.0 },
        Use::Church => return if size < 250.0 { 2.0 } else { 3.5 },
        Use::Hall => return if size < 400.0 { 2.0 } else { 3.0 },
        Use::Flats if size > 350.0 => 9.0,
        Use::Flats => 5.0,
        _ => match size {
            s if s < 25.0 => 1.0,
            s if s < 60.0 => 1.6,
            s if s < 100.0 => 2.4,
            s if s < 160.0 => 3.2,
            s if s < 300.0 => 4.2,
            s if s < 1600.0 => 5.0,
            _ => 3.6,
        },
    };
    let vary = |n: f64| (n + (own - 0.5) * (0.5 * n).min(2.2)).round().max(1.0);
    // Where a good part of such houses is known, the others are like them.
    if h.len() >= 6 && h.len() * 4 > others {
        return vary(f64::from(h[h.len() / 2]) / STOREY);
    }
    // Otherwise the known ones are the tall ones: only the lowest of them say something, and how
    // closely the houses stand.
    let mut small: Vec<f32> = near.iter().flat_map(|a| &a.known).filter(|k| k.0 < 400.0).map(|k| k.1).collect();
    small.sort_by(f32::total_cmp);
    let low = if small.len() >= 4 { (f64::from(small[small.len() / 4]) / STOREY / 3.2).powf(0.7).clamp(0.5, 1.2) } else { 1.0 };
    let all: usize = near.iter().map(|a| a.all).sum();
    let per = all as f64 / (near.len().max(1) as f64 * CELL * CELL) * 1e6;
    vary(usual * low * (0.55 + 0.45 * ((per - 100.0) / 500.0).clamp(0.0, 1.0)))
}

/// Does a house of this size usually have a pitched roof here? And which.
fn usual_roof(g: &Grid, used: Use, size: f64, floors: f64, a: f64, b: f64) -> Option<Shape> {
    let (lon, lat) = (g.region.lon, g.region.lat);
    let within = |w: f64, e: f64, s: f64, n: f64| lon > w && lon < e && lat > s && lat < n;
    let low = floors < 2.5;
    let often = match used {
        Use::Church => 0.9,
        Use::Hall if size < 4000.0 => 0.45,
        Use::Office | Use::School | Use::Hall | Use::Canopy => 0.0,
        _ if within(124.5, 131.0, 33.0, 39.0) => if floors < 1.5 && size < 260.0 { 0.95 } else if low && size < 160.0 { 0.4 } else { 0.0 },
        _ if within(129.5, 146.0, 30.0, 46.0) => if floors < 3.5 && size < 220.0 { 0.75 } else { 0.0 },
        _ if within(-11.0, 40.0, 43.0, 71.0) => if floors < 7.0 && size < 900.0 { 0.85 } else { 0.0 },
        _ if within(-10.0, 30.0, 35.0, 43.01) => if floors < 6.0 && size < 700.0 { 0.6 } else { 0.0 },
        _ if within(-170.0, -50.0, 24.0, 72.0) => if floors < 3.5 && size < 320.0 { 0.85 } else { 0.0 },
        _ if within(110.0, 180.0, -48.0, -20.0) => if floors < 3.5 && size < 420.0 { 0.85 } else { 0.0 },
        _ => if low && size < 200.0 { 0.25 } else { 0.0 },
    };
    (a < often).then(|| if floors > 3.5 && b < 0.35 { Shape::Mansard } else if used != Use::Church && used != Use::Hall && b < 0.6 { Shape::Hipped } else { Shape::Gabled })
}

/// What the walls look like (see `buildings::kind`), where the map says what a house is for.
fn look(used: Use, glass: bool, size: f64, f: &Frame, height: f64, own: f64) -> Option<f64> {
    if glass {
        return Some(4.0);
    }
    Some(match used {
        Use::House | Use::Hut => 0.0,
        Use::Flats => if height < 22.0 { 1.0 } else { 2.0 },
        Use::Office => if height < 15.0 { 1.0 } else if height > 70.0 && own > 0.35 { 4.0 } else { 3.0 },
        Use::Shop => if height < 22.0 { 1.0 } else if height > 90.0 && own > 0.5 { 4.0 } else { 3.0 },
        Use::Hall => 5.0,
        Use::School => 3.0,
        Use::Church => 1.0,
        Use::Canopy => 6.0,
        // Long, narrow and high: a block of flats.
        Use::Unknown if height > 24.0 && height < 130.0 && f.l > 2.2 * f.w && f.w < 11.0 && size > 250.0 => 2.0,
        Use::Unknown => return None,
    })
}

/// All tiles are there: the houses.
pub fn build(g: &Grid, mut list: Vec<Raw>) -> (Vec<House>, Told) {
    // A house at the edge of a tile comes with each tile it touches. Where one has it whole, that
    // one is taken; else every tile brings its piece.
    let mut whole: HashMap<u64, (i64, i64)> = HashMap::new();
    for r in list.iter().filter(|r| r.whole && r.id != 0) {
        whole.entry(r.id).or_insert(r.tile);
    }
    list.retain(|r| r.id == 0 || whole.get(&r.id).is_none_or(|t| *t == r.tile));
    let mut size: HashMap<u64, f64> = HashMap::new();
    for r in list.iter().filter(|r| r.id != 0) {
        *size.entry(r.id).or_default() += area(&r.rings[0]);
    }
    let sized = |r: &Raw| size.get(&r.id).copied().unwrap_or_else(|| area(&r.rings[0]));

    // Parts of a building, as far as they are here: what they cover from the ground, and how high.
    #[derive(Default)]
    struct Of { ground: f64, tall: f64, stands: f64, points: f64, all: f64 }
    let mut parts: HashMap<u64, Of> = HashMap::new();
    let said = |r: &Raw| r.height.or(r.floors.map(|n| r.from + n * STOREY));
    for r in list.iter().filter(|r| r.of != 0) {
        let p = parts.entry(r.of).or_default();
        let a = area(&r.rings[0]);
        p.all += a;
        if let Some(h) = said(r) {
            p.tall = p.tall.max(h);
            if r.from < 1.0 { p.ground += a }
        }
    }
    // All parts stand on the same ground, that under the building.
    for r in &list {
        let k = if r.of != 0 { r.of } else { r.id };
        if let Some(p) = parts.get_mut(&k) {
            for q in &r.rings[0] {
                p.stands += g.at(q[0], q[1]);
                p.points += 1.0;
            }
        }
    }
    let mut height: HashMap<u64, f64> = HashMap::new();
    for r in list.iter().filter(|r| r.of == 0 && r.parts) {
        if let Some(h) = said(r) { height.insert(r.id, h); }
    }
    list.retain(|r| {
        if r.of != 0 {
            // A part without a height among others that fill the place says nothing.
            return said(r).is_some() || parts.get(&r.of).is_none_or(|p| p.ground < 0.7 * area(&r.rings[0]));
        }
        let Some(p) = parts.get(&r.id).filter(|_| r.parts) else { return true };
        // The parts stand for the building, unless they are only something on top of it or beside it.
        match height.get(&r.id) { Some(h) => p.tall < 0.7 * h && p.ground < 0.5 * sized(r), None => p.all < 0.3 * sized(r) }
    });

    let mut map: HashMap<(i32, i32), Around> = HashMap::new();
    for r in list.iter().filter(|r| r.of == 0) {
        let a = map.entry(cell(r.rings[0][0])).or_default();
        let s = sized(r) as f32;
        a.all += 1;
        a.sizes.push(s);
        a.spots.push(roofs::middle(&r.rings[0]));
        if let Some(h) = said(r).filter(|_| r.used != Use::Canopy && r.from < 1.0) { a.known.push((s, h as f32)) }
    }
    // A frame of steel that leans and begins in the air is no house: nothing of it has windows.
    let bare: std::collections::HashSet<u64> = list.iter().filter(|r| r.of != 0 && r.from > 2.0 && r.floors.is_none() && r.roof == Some(Shape::Skillion) && r.high.is_some_and(|h| h > 25.0)).map(|r| r.of).collect();
    let (lon, lat) = (g.region.lon, g.region.lat);
    let korea = lon > 124.5 && lon < 131.0 && lat > 33.0 && lat < 39.0;
    // Europe has its stairs under the roof.
    let inner = lon > -11.0 && lon < 32.0 && lat > 35.0;
    let many = list.len() > 90_000;
    let mut told = Told::default();
    let houses = list.into_iter().map(|r| {
        let size = size.get(&r.id).copied().unwrap_or_else(|| area(&r.rings[0]));
        let key = if r.id != 0 { r.id } else { let p = r.rings[0][0]; ((p[0] * 10.0).round() as i64 as u64) ^ ((p[1] * 10.0).round() as i64 as u64).rotate_left(32) };
        let (own, a, b) = (lot(key), lot(key ^ 0x5bd1), lot(key ^ 0x1f35_77));
        let f = Frame::of(&r.rings[0]);
        let floors = match (r.height, r.floors) {
            (Some(h), None) => (h - r.from) / STOREY,
            (_, Some(n)) => n,
            _ => {
                let (i, j) = cell(r.rings[0][0]);
                let near: Vec<&Around> = (-1..=1).flat_map(|y| (-1..=1).map(move |x| (i + x, j + y))).filter_map(|k| map.get(&k)).collect();
                let n = storeys(size, r.used, &near, own);
                // What stands by itself in a park or a field is a pavilion, not a block of flats.
                let (c, room) = (roofs::middle(&r.rings[0]), 22.0 + size.sqrt());
                let alone = r.used == Use::Unknown && size < 1600.0 && near.iter().flat_map(|a| &a.spots).filter(|p| (p[0] - c[0]).hypot(p[1] - c[1]) < room).count() < 2;
                if r.of != 0 { n.min(5.0) } else if alone { n.min(2.0) } else { n }
            }
        };
        if r.of == 0 || r.parts {
            match (r.height, r.floors) { (Some(_), _) => told.measured += 1, (None, Some(_)) => told.storeys += 1, _ => told.guessed += 1 }
        }
        // The roof: the one that is known, or the usual one on a house of a simple shape.
        let simple = r.rings.len() == 1 && (r.whole || r.id == 0);
        let mut corners = None;
        // One ridge over a building that runs around a yard or a corner would be a tent: it gets wings,
        // or stays flat.
        let bent = matches!(r.roof, Some(Shape::Gabled | Shape::Hipped | Shape::HalfHipped | Shape::Mansard | Shape::Gambrel | Shape::Saltbox | Shape::Round)) && f.fit - r.rings[1..].iter().map(|h| area(h)).sum::<f64>() / (4.0 * f.l * f.w).max(1.0) < 0.7;
        let given = if bent {
            corners = if r.rings.len() == 1 { roofs::wings(&r.rings[0], &f) } else { None };
            Some(if corners.is_none() { Shape::Flat } else if r.roof == Some(Shape::Hipped) { Shape::Hipped } else { Shape::Gabled })
        } else { r.roof };
        let shape = given.or_else(|| {
            if !simple || r.of != 0 || r.from > 0.0 || f.w < 1.5 {
                return None;
            }
            let s = usual_roof(g, r.used, size, floors, a, b)?;
            if f.fit > 0.8 && r.rings[0].len() <= 14 {
                return Some(s);
            }
            corners = roofs::wings(&r.rings[0], &f);
            // A low house that is a little crooked has its roof all the same.
            (corners.is_some() || f.fit > 0.7 && r.rings[0].len() <= 12).then_some(if s == Shape::Mansard { Shape::Hipped } else { s })
        }).filter(|s| *s != Shape::Flat);
        let canopy = r.used == Use::Canopy;
        // Plastered walls under the tiled roofs of old Korean quarters.
        let village = korea && floors < 1.5 && shape.is_some() && r.used != Use::Hall;
        let steel = bare.contains(&r.of);
        let body = r.height.map_or(floors * STOREY, |h| h - r.from).max(0.3);
        let half = corners.as_ref().map_or(f.w, |c| c.iter().map(|q| (q[1] - q[0]).min(q[3] - q[2]) / 2.0).fold(0.0, f64::max));
        let high = shape.map_or(0.0, |s| {
            let steep = match s { Shape::Dome | Shape::Round => half, Shape::Onion => half * 2.4, Shape::Pyramid => half * 1.1, Shape::Mansard | Shape::Gambrel => (half * 0.7).min(4.5), Shape::Skillion => half * 0.35, _ => half * if r.used == Use::Hall { 0.28 } else { 0.55 } };
            // A height that was measured holds the roof; storeys do not count it.
            r.high.unwrap_or_else(|| if r.height.is_some() { steep.min(body * if s == Shape::Dome || s == Shape::Onion { 1.0 } else { 0.5 }) } else { steep.min(9.0) })
        });
        let top = r.height.unwrap_or_else(|| r.from + body + if r.high.is_some() && r.floors.is_none() { 0.0 } else { high }).max(r.from + 0.3);
        let high = high.min(top - r.from);
        // A roof on posts hangs in the air.
        let from = if canopy && r.from == 0.0 { (top - high - 0.4).max(0.0) } else { r.from };
        let stand = parts.get(&if r.of != 0 { r.of } else { r.id }).filter(|p| p.points > 0.0).map(|p| p.stands / p.points);
        let flat = shape.is_none() && simple && !canopy && from == 0.0 && r.of == 0;
        House {
            height: top,
            from,
            colour: r.wall.or(village.then(|| { let t = 0.80 + 0.12 * a as f32; [t, t * 0.96, t * 0.88] })).or((canopy || steel).then_some([0.66, 0.66, 0.64])),
            plain: canopy || steel,
            roof: shape.map(|shape| Roof { shape, high, way: r.way, across: r.across, colour: r.top, over: if r.of == 0 && !canopy && top < 25.0 && f.fit > 0.7 && r.rings.len() == 1 { 0.6 } else { 0.0 } }),
            wings: corners,
            paint: r.top,
            look: look(r.used, r.glass, size, &f, top, own),
            own: Some(own),
            group: if r.of != 0 { r.of } else { r.id },
            stand,
            rim: if flat && top > 8.5 && size > 60.0 { 0.9 } else { 0.0 },
            boxes: flat && !many && top > if inner { 32.0 } else { 8.5 } && size > 75.0 && size < 6000.0,
            rings: r.rings,
            ..House::default()
        }
    }).collect();
    (houses, told)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::geo::{to_map, Region};
    use crate::mvt::V;

    const AT: P = [127.03, 37.5];
    fn flat() -> Grid {
        Grid { region: Region { lon: AT[0], lat: AT[1], w: 1500.0, h: 1500.0 }, nx: 151, ny: 151, z: vec![20.0; 151 * 151] }
    }
    fn tile() -> (i64, i64) {
        let [x, y] = to_map(AT[0], AT[1]).map(|v| (v * 16384.0).floor() as i64);
        (x, y)
    }
    /// A rectangle in metres from the middle, in shares of a tile.
    fn ring(t: (i64, i64), x: f64, y: f64, w: f64, d: f64) -> Vec<P> {
        let [u, v] = to_map(AT[0], AT[1]).map(|v| v * 16384.0);
        let m = 40_075_016.7 * AT[1].to_radians().cos() / 16384.0;
        let (u, v) = (u - t.0 as f64 + x / m, v - t.1 as f64 - y / m);
        vec![[u, v], [u + w / m, v], [u + w / m, v + d / m], [u, v + d / m]]
    }
    type Words = Vec<(&'static str, V)>;
    fn t(s: &str) -> V { V::Text(s.into()) }
    fn made(list: Vec<(&str, Words, Vec<P>)>) -> (Vec<House>, Told) {
        let (g, (x, y)) = (flat(), tile());
        let b = mvt::write(&list.into_iter().map(|(l, w, r)| (l, 3, w, vec![r])).collect::<Vec<_>>());
        build(&g, described(&g, 14, x, y, &b).unwrap())
    }

    #[test]
    fn what_is_known_is_kept() {
        let r = |x: f64| ring(tile(), x, 0.0, 20.0, 10.0);
        let (h, told) = made(vec![
            ("building", vec![("id", t("a")), ("height", V::Number(30.0)), ("num_floors", V::Number(7.0))], r(0.0)),
            ("building", vec![("id", t("b")), ("num_floors", V::Number(5.0)), ("facade_material", t("glass"))], r(40.0)),
            ("building", vec![("id", t("c"))], r(80.0)),
            ("building", vec![("id", t("d")), ("height", V::Number(12.0)), ("roof_shape", t("gabled")), ("roof_height", V::Number(4.0)), ("roof_color", t("#aa3322"))], r(120.0)),
            ("building", vec![("id", t("e")), ("is_underground", V::Bool(true))], r(160.0)),
            ("building", vec![("id", t("f")), ("class", t("roof"))], r(200.0)),
        ]);
        assert_eq!((h.len(), told), (5, Told { measured: 2, storeys: 1, guessed: 2 }));
        assert!(h[0].height == 30.0 && (h[1].height - 5.0 * STOREY).abs() < 1e-9 && h[1].look == Some(4.0));
        assert!((3.0..25.0).contains(&h[2].height), "{}", h[2].height);
        let roof = h[3].roof.as_ref().unwrap();
        assert!(h[3].height == 12.0 && roof.high == 4.0 && roof.shape == Shape::Gabled && h[3].paint.is_some());
        assert!(h[4].from > 2.0 && h[4].plain, "a roof on posts reaches the ground");
    }
    #[test]
    fn parts_stand_for_their_building() {
        let r = ring(tile(), 0.0, 0.0, 60.0, 60.0);
        let small = ring(tile(), 20.0, -20.0, 20.0, 20.0);
        let whole = |h: f64| ("building", vec![("id", t("a")), ("has_parts", V::Bool(true)), ("height", V::Number(h))], r.clone());
        let part = |id: &str, lo: f64, hi: f64, r: &Vec<P>| ("building_part", vec![("id", t(id)), ("building_id", t("a")), ("min_height", V::Number(lo)), ("height", V::Number(hi))], r.clone());
        let (h, told) = made(vec![whole(200.0), part("p", 0.0, 40.0, &r), part("q", 40.0, 200.0, &small)]);
        assert_eq!((h.len(), told.measured), (2, 0));
        assert!(h.iter().all(|h| h.group == number("a") && h.stand == Some(20.0)));
        // Only something beside it: the building stays.
        assert_eq!(made(vec![whole(200.0), part("p", 0.0, 4.0, &small)]).0.len(), 2);
        // A part that says nothing is left out where others fill its place.
        let (h, _) = made(vec![whole(40.0), part("p", 0.0, 40.0, &r), ("building_part", vec![("id", t("x")), ("building_id", t("a"))], r.clone())]);
        assert_eq!(h.len(), 1);
    }
    #[test]
    fn a_house_between_two_tiles_comes_once() {
        let (g, (x, y)) = (flat(), tile());
        let m = 40_075_016.7 * AT[1].to_radians().cos() / 16384.0;
        let edge = ((to_map(AT[0], AT[1])[0] * 16384.0).floor() + 1.0 - to_map(AT[0], AT[1])[0] * 16384.0) * m;
        let n = |x: i64, wide: f64| {
            let b = mvt::write(&[("building", 3, vec![("id", t("a"))], vec![{
                // A tile does not reach farther than its border.
                let mut r = ring((x, y), edge - wide / 2.0, 0.0, wide, 20.0);
                for p in &mut r { p[0] = p[0].clamp(-0.015_625, 1.015_625) }
                r
            }])]);
            described(&g, 14, x, y, &b).unwrap()
        };
        if edge > 700.0 { return }
        for (wide, count) in [(40.0, 1), (160.0, 2)] {
            let (h, _) = build(&g, n(x, wide).into_iter().chain(n(x + 1, wide)).collect());
            let sum: f64 = h.iter().map(|h| area(&h.rings[0])).sum();
            assert!(h.len() == count && (sum - wide * 20.0).abs() < 0.02 * wide * 20.0, "{wide}: {} of {sum} m²", h.len());
            assert!(h.iter().all(|k| k.height == h[0].height), "the pieces differ");
        }
    }
    #[test]
    fn estimates_follow_the_neighbours() {
        let near = |known: Vec<(f32, f32)>, all: usize| Around { all, sizes: vec![100.0; all], known, spots: vec![] };
        let mean = |size: f64, a: &Around| (0..50).map(|i| storeys(size, Use::Unknown, &[a], f64::from(i) / 50.0)).sum::<f64>() / 50.0;
        // A close quarter in which only towers are known: villas of three or four storeys.
        let city = near((0..5).map(|i| (200.0, 30.0 + i as f32)).collect(), 140);
        // The same where the few known ones are low, and lonely houses.
        let old = near((0..5).map(|i| (80.0, 3.0 + i as f32 * 0.1)).collect(), 140);
        let far = near(vec![], 5);
        assert!((3.0..5.5).contains(&mean(200.0, &city)) && mean(90.0, &old) < 1.7 && mean(90.0, &far) < 1.7, "{} {} {}", mean(200.0, &city), mean(90.0, &old), mean(90.0, &far));
        // Most are known: the rest is like them.
        let paris = near((0..90).map(|_| (110.0, 20.0)).collect(), 100);
        assert!((mean(110.0, &paris) - 6.0).abs() < 0.5);
        assert!(storeys(5000.0, Use::House, &[&paris], 0.9) == 2.0);
    }
}
