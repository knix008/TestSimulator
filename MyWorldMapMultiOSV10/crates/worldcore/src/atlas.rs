//! The atlas inside the program: countries, towns, lakes, rivers and seas of Natural Earth (public
//! domain), packed by `cargo xtask atlas`. It paints map tiles, says which country lies under a
//! place, finds places by name and gives the lines of the borders – all without a network.
use crate::R;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::f64::consts::PI;
use std::io::{Read, Write};
use std::sync::OnceLock;

/// A degree is this many steps: one step is about 110 m.
const STEP: f64 = 1000.0;
type Ring = Vec<[f32; 2]>;

pub struct Shape {
    pub rings: Vec<Ring>,
    /// West, south, east, north of each ring.
    boxes: Vec<[f32; 4]>,
}
pub struct Atlas {
    /// What is known about each, in the order of `shapes`.
    pub countries: Vec<Value>,
    pub places: Vec<Value>,
    pub lakes: Vec<Value>,
    pub rivers: Vec<Value>,
    pub seas: Vec<Value>,
    lands: Vec<Shape>,
    waters: Vec<Shape>,
    streams: Vec<Shape>,
}

// ───────────── the file

fn number(out: &mut Vec<u8>, v: i64) {
    let mut v = ((v << 1) ^ (v >> 63)) as u64;
    while v > 127 {
        out.push(v as u8 | 128);
        v >>= 7;
    }
    out.push(v as u8);
}
fn read(b: &[u8], at: &mut usize) -> R<i64> {
    let (mut v, mut s) = (0u64, 0);
    loop {
        let c = *b.get(*at).ok_or("the atlas is cut off")?;
        *at += 1;
        v |= u64::from(c & 127) << s;
        if c < 128 {
            return Ok((v >> 1) as i64 ^ -((v & 1) as i64));
        }
        s += 7;
        if s > 63 {
            return Err("the atlas is damaged".into());
        }
    }
}
/// `head`: countries, places, lakes, rivers, seas. `groups`: the rings of the countries, lakes and rivers.
pub fn pack(head: &Value, groups: &[Vec<Vec<Vec<[f64; 2]>>>]) -> Vec<u8> {
    let text = head.to_string().into_bytes();
    let mut b = (text.len() as u32).to_le_bytes().to_vec();
    b.extend(text);
    for g in groups {
        number(&mut b, g.len() as i64);
        for shape in g {
            number(&mut b, shape.len() as i64);
            for ring in shape {
                let mut l: Vec<[i64; 2]> = ring.iter().map(|p| p.map(|v| (v * STEP).round() as i64)).collect();
                l.dedup();
                number(&mut b, l.len() as i64);
                let mut was = [0, 0];
                for p in l {
                    number(&mut b, p[0] - was[0]);
                    number(&mut b, p[1] - was[1]);
                    was = p;
                }
            }
        }
    }
    let mut z = flate2::write::DeflateEncoder::new(vec![], flate2::Compression::best());
    z.write_all(&b).and_then(|()| z.finish()).unwrap_or_default()
}
fn unpack(file: &[u8]) -> R<Atlas> {
    let mut b = vec![];
    flate2::read::DeflateDecoder::new(file).read_to_end(&mut b).map_err(|e| e.to_string())?;
    let n = u32::from_le_bytes(b.get(..4).ok_or("no atlas")?.try_into().map_err(|_| "no atlas")?) as usize;
    let mut head: Value = serde_json::from_slice(b.get(4..4 + n).ok_or("the atlas is cut off")?).map_err(|e| e.to_string())?;
    let mut at = 4 + n;
    let mut group = || -> R<Vec<Shape>> {
        (0..read(&b, &mut at)?).map(|_| {
            let rings = (0..read(&b, &mut at)?).map(|_| {
                let mut p = [0i64, 0];
                (0..read(&b, &mut at)?).map(|_| {
                    p = [p[0] + read(&b, &mut at)?, p[1] + read(&b, &mut at)?];
                    Ok(p.map(|v| (v as f64 / STEP) as f32))
                }).collect::<R<Ring>>()
            }).collect::<R<Vec<Ring>>>()?;
            let boxes = rings.iter().map(|r| r.iter().fold([f32::MAX, f32::MAX, f32::MIN, f32::MIN], |b, p| [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])])).collect();
            Ok(Shape { rings, boxes })
        }).collect()
    };
    let (lands, waters, streams) = (group()?, group()?, group()?);
    let mut list = |k: &str| match head[k].take() { Value::Array(a) => a, _ => vec![] };
    Ok(Atlas { countries: list("countries"), places: list("places"), lakes: list("lakes"), rivers: list("rivers"), seas: list("seas"), lands, waters, streams })
}
/// The atlas of this program.
pub fn atlas() -> &'static Atlas {
    static ALL: OnceLock<Atlas> = OnceLock::new();
    ALL.get_or_init(|| unpack(include_bytes!("../data/atlas.bin")).expect("the atlas is checked by a test"))
}

// ───────────── questions

impl Shape {
    fn holds(&self, p: [f32; 2]) -> bool {
        let odd = |r: &Ring| (0..r.len()).filter(|i| { let (a, b) = (r[*i], r[(i + 1) % r.len()]); (a[1] > p[1]) != (b[1] > p[1]) && p[0] < a[0] + (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) }).count();
        self.rings.iter().zip(&self.boxes).filter(|(_, b)| p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]).map(|(r, _)| odd(r)).sum::<usize>() % 2 == 1
    }
    /// Degrees to the nearest line, as the eye sees them at that latitude.
    fn away(&self, p: [f32; 2]) -> f32 {
        let k = p[1].to_radians().cos();
        let mut best = f32::MAX;
        for (r, b) in self.rings.iter().zip(&self.boxes) {
            let out = [(b[0] - p[0]).max(p[0] - b[2]).max(0.0) * k, (b[1] - p[1]).max(p[1] - b[3]).max(0.0)];
            if out[0].hypot(out[1]) >= best { continue }
            for s in r.windows(2) { best = best.min(segment([(p[0] - s[0][0]) * k, p[1] - s[0][1]], [(s[1][0] - s[0][0]) * k, s[1][1] - s[0][1]])) }
        }
        best
    }
    /// Square metres on the ellipsoid, by the latitude of equal areas.
    fn area(&self) -> f64 {
        const E2: f64 = 0.006_694_379_990_14;
        let e = E2.sqrt();
        let q = |lat: f32| { let s = f64::from(lat).to_radians().sin(); (1.0 - E2) * (s / (1.0 - E2 * s * s) - 1.0 / (2.0 * e) * ((1.0 - e * s) / (1.0 + e * s)).ln()) };
        let one = |r: &Ring| r.windows(2).map(|s| f64::from(s[1][0] - s[0][0]).to_radians() * (q(s[0][1]) + q(s[1][1])) / 2.0).sum::<f64>();
        (self.rings.iter().map(one).sum::<f64>() * crate::geo::A * crate::geo::A / 2.0).abs()
    }
}
/// From a point to a line that starts at 0 and runs to `d`.
fn segment(p: [f32; 2], d: [f32; 2]) -> f32 {
    let l = d[0] * d[0] + d[1] * d[1];
    let t = if l > 0.0 { ((p[0] * d[0] + p[1] * d[1]) / l).clamp(0.0, 1.0) } else { 0.0 };
    (p[0] - d[0] * t).hypot(p[1] - d[1] * t)
}

/// The country at a place: on the land, or close to its shore.
pub fn country(lon: f64, lat: f64) -> Option<usize> {
    let a = atlas();
    let p = [((lon + 180.0).rem_euclid(360.0) - 180.0) as f32, lat as f32];
    a.lands.iter().position(|s| s.holds(p)).or_else(|| {
        let near = a.lands.iter().enumerate().map(|(i, s)| (i, s.away(p))).min_by(|x, y| x.1.total_cmp(&y.1))?;
        (near.1 < 0.12).then_some(near.0)
    })
}
/// All that is known about a country: what the page shows when one is chosen.
pub fn facts(i: usize) -> R<Value> {
    let a = atlas();
    let mut c = a.countries.get(i).ok_or("there is no such country")?.clone();
    let s = &a.lands[i];
    c["id"] = json!(i);
    c["area"] = json!(s.area());
    c["bounds"] = json!(bounds(s));
    c["cities"] = a.places.iter().filter(|p| p["c"] == json!(i)).take(8).cloned().collect();
    Ok(c)
}
/// West, south, east, north of its greater parts; east may lie beyond 180.
fn bounds(s: &Shape) -> [f64; 4] {
    let size = |b: &[f32; 4]| (b[2] - b[0]) * (b[3] - b[1]) * ((b[1] + b[3]) / 2.0).to_radians().cos().max(0.05);
    let Some(main) = s.boxes.iter().max_by(|a, b| size(a).total_cmp(&size(b))) else { return [0.0; 4] };
    let middle = (main[0] + main[2]) / 2.0;
    let mut out = main.map(f64::from);
    let wide = f64::from(main[2] - main[0]).max(f64::from(main[3] - main[1])) * 1.2 + 15.0;
    for b in s.boxes.iter().filter(|b| size(b) > size(main) * 0.003) {
        // Across the line of the date: there it goes on.
        let by = if (b[0] + b[2]) / 2.0 - middle > 180.0 { -360.0 } else if (b[0] + b[2]) / 2.0 - middle < -180.0 { 360.0 } else { 0.0 };
        // Lands far over the sea belong to it, but not into its picture.
        if (f64::from((b[0] + b[2]) / 2.0 - middle) + by).abs() > wide { continue }
        out = [out[0].min(f64::from(b[0]) + by), out[1].min(f64::from(b[1])), out[2].max(f64::from(b[2]) + by), out[3].max(f64::from(b[3]))];
    }
    out
}

/// Names for the page's own labels: countries, towns, seas, lakes.
pub fn names() -> Value {
    let a = atlas();
    json!({ "countries": a.countries, "places": a.places, "seas": a.seas, "lakes": a.lakes })
}

fn plain(t: &str) -> String {
    t.to_lowercase().chars().filter(|c| c.is_alphanumeric()).collect()
}
/// Countries, towns, seas and lakes whose name begins with or holds the words.
pub fn find(text: &str, most: usize) -> Vec<Value> {
    let a = atlas();
    let want = plain(text);
    if want.is_empty() {
        return vec![];
    }
    let mut out: Vec<(f64, Value)> = vec![];
    let mut look = |kind: &str, base: f64, list: &[Value]| for (i, v) in list.iter().enumerate() {
        let fits = ["ko", "en", "more"].iter().filter_map(|k| v[*k].as_str()).map(|t| { let t = plain(t); if t == want { 0.0 } else if t.starts_with(&want) { 20.0 } else if want.chars().count() > 1 && t.contains(&want) { 40.0 } else { 99.0 } }).fold(99.0, f64::min);
        if fits < 99.0 {
            let mut v = v.clone();
            v["kind"] = json!(kind);
            v["id"] = json!(i);
            out.push((fits + base + v["r"].as_f64().unwrap_or(5.0), v));
        }
    };
    look("country", 0.0, &a.countries);
    look("town", 3.0, &a.places);
    look("sea", 5.0, &a.seas);
    look("lake", 8.0, &a.lakes);
    out.sort_by(|x, y| x.0.total_cmp(&y.0));
    out.into_iter().take(most).map(|x| x.1).collect()
}
/// The nearest towns of a place, nearest first: each with its metres.
pub fn near(lon: f64, lat: f64, most: usize) -> Vec<Value> {
    let k = lat.to_radians().cos();
    let mut l: Vec<(f64, &Value)> = atlas().places.iter().map(|p| {
        let d = (p["lon"].as_f64().unwrap_or(0.0) - lon + 540.0).rem_euclid(360.0) - 180.0;
        ((d * k).hypot(p["lat"].as_f64().unwrap_or(0.0) - lat), p)
    }).collect();
    l.sort_by(|a, b| a.0.total_cmp(&b.0));
    l.into_iter().take(most).map(|(_, p)| {
        let mut p = p.clone();
        p["away"] = json!(crate::geo::distance([lon, lat], [p["lon"].as_f64().unwrap_or(0.0), p["lat"].as_f64().unwrap_or(0.0)]).0);
        p
    }).collect()
}
/// Where a map ends and no border runs: along the line of the date and at the south pole.
fn edge(a: [f32; 2], b: [f32; 2]) -> bool {
    a[0].abs() > 179.98 && b[0].abs() > 179.98 || a[1] < -89.9 && b[1] < -89.9
}
/// The borders (of one country, or of all) as lines: how many points each has, then lon and lat of each.
pub fn lines(only: Option<usize>) -> R<(Vec<u32>, Vec<f32>)> {
    let a = atlas();
    let (mut long, mut out) = (vec![], vec![]);
    let list = match only { Some(i) => std::slice::from_ref(a.lands.get(i).ok_or("there is no such country")?), None => &a.lands[..] };
    for r in list.iter().flat_map(|s| &s.rings) {
        let mut n = 0u32;
        for (i, p) in r.iter().enumerate() {
            if i > 0 && edge(r[i - 1], *p) {
                if n > 1 { long.push(n) } else { out.truncate(out.len() - 2 * n as usize) }
                n = 0;
            }
            out.extend(p);
            n += 1;
        }
        if n > 1 { long.push(n) } else { out.truncate(out.len() - 2 * n as usize) }
    }
    Ok((long, out))
}

// ───────────── pictures

/// How much of each dot a shape covers, from the signed areas its sides cut off.
struct Cover {
    n: usize,
    v: Vec<f32>,
    /// The rows that were touched.
    rows: [usize; 2],
}
impl Cover {
    fn new(n: usize) -> Self {
        Self { n, v: vec![0.0; (n + 2) * n], rows: [n, 0] }
    }
    fn side(&mut self, a: [f32; 2], b: [f32; 2]) {
        let n = self.n as f32;
        if a[1] == b[1] || a[1].max(b[1]) <= 0.0 || a[1].min(b[1]) >= n { return }
        let (sign, a, b) = if a[1] < b[1] { (1.0, a, b) } else { (-1.0, b, a) };
        let slope = (b[0] - a[0]) / (b[1] - a[1]);
        let at = |y: f32| a[0] + (y - a[1]) * slope;
        let (top, low) = (a[1].max(0.0), b[1].min(n));
        // What lies left of the picture counts for its whole rows, what lies right of it not at all.
        let mut cuts = [top, low, low, low];
        if slope != 0.0 {
            let mut l: Vec<f32> = [0.0, n].iter().map(|x| a[1] + (x - a[0]) / slope).filter(|y| *y > top && *y < low).collect();
            l.sort_by(f32::total_cmp);
            for (i, y) in l.iter().enumerate() { cuts[i + 1] = *y }
        }
        for w in cuts.windows(2).filter(|w| w[1] > w[0]) {
            let middle = at((w[0] + w[1]) / 2.0);
            let (x0, x1) = if middle <= 0.0 { (0.0, 0.0) } else if middle >= n { continue } else { (at(w[0]).clamp(0.0, n), at(w[1]).clamp(0.0, n)) };
            self.part([x0, w[0]], [x1, w[1]], sign);
        }
    }
    fn part(&mut self, a: [f32; 2], b: [f32; 2], sign: f32) {
        let wide = self.n + 2;
        let slope = (b[0] - a[0]) / (b[1] - a[1]);
        let (first, last) = (a[1] as usize, (b[1].ceil() as usize).min(self.n));
        self.rows = [self.rows[0].min(first), self.rows[1].max(last)];
        for row in first..last {
            let (y0, y1) = (a[1].max(row as f32), b[1].min(row as f32 + 1.0));
            if y1 <= y0 { continue }
            let (xa, xb) = (a[0] + (y0 - a[1]) * slope, a[0] + (y1 - a[1]) * slope);
            let (l, r) = (xa.min(xb).max(0.0), xa.max(xb).min(self.n as f32));
            let d = sign * (y1 - y0);
            let line = &mut self.v[row * wide..(row + 1) * wide];
            let (i, j) = (l as usize, r.ceil() as usize);
            if j <= i + 1 {
                let m = (l + r) / 2.0 - i as f32;
                line[i] += d * (1.0 - m);
                line[i + 1] += d * m;
            } else {
                // Over several dots: each gets what the side leaves on its right.
                let per = 1.0 / (r - l);
                let mut was = 0.0;
                for k in i..j {
                    let (p, q) = ((k as f32).max(l), (k as f32 + 1.0).min(r));
                    // Mean share of the dot that lies right of the side, up to this dot.
                    let here = (q - l) * per;
                    let full = (p - l) * per + (q - p) * per * (1.0 - ((p + q) / 2.0 - k as f32));
                    line[k] += d * (full - was);
                    was = full;
                    if k + 1 == j { line[k + 1] += d * (here - was); }
                }
            }
        }
    }
    /// Paints with a colour and is empty again.
    fn paint(&mut self, out: &mut [u8], c: [u8; 3]) {
        let wide = self.n + 2;
        for row in self.rows[0]..self.rows[1] {
            let mut sum = 0.0;
            for i in 0..self.n {
                sum += std::mem::take(&mut self.v[row * wide + i]);
                let k = sum.abs().min(1.0);
                if k > 0.002 { mix(&mut out[(row * self.n + i) * 4..], c, k) }
            }
            self.v[row * wide + self.n] = 0.0;
            self.v[row * wide + self.n + 1] = 0.0;
        }
        self.rows = [self.n, 0];
    }
}
fn mix(p: &mut [u8], c: [u8; 3], k: f32) {
    for i in 0..3 { p[i] = (f32::from(p[i]) + (f32::from(c[i]) - f32::from(p[i])) * k).round() as u8 }
}

/// What these countries are called in everyday Korean.
fn short(a3: &str) -> Option<&'static str> {
    Some(match a3 { "CHN" => "중국", "PRK" => "북한", "TWN" => "대만", "TUR" => "튀르키예", "NCL" => "뉴칼레도니아", "ZAF" => "남아프리카공화국", _ => return None })
}

/// The colours of a way to paint the atlas.
struct Paint { sea: [u8; 3], lands: [[u8; 3]; 7], ice: [u8; 3], line: [u8; 3], shore: [u8; 3], river: [u8; 3] }
const fn c(v: u32) -> [u8; 3] { [(v >> 16) as u8, (v >> 8) as u8, v as u8] }
fn paint(name: &str) -> Paint {
    match name {
        "dark" => Paint { sea: c(0x0f1b2b), lands: [c(0x2b3b4e), c(0x324356), c(0x2a4048), c(0x383f55), c(0x2d4352), c(0x3a4550), c(0x31394d)], ice: c(0x4b5a6b), line: c(0x7f93aa), shore: c(0x4f7fa8), river: c(0x2a5a80) },
        "plain" => Paint { sea: c(0xd3e6f0), lands: [c(0xf6f1e4); 7], ice: c(0xffffff), line: c(0xa99f8c), shore: c(0x7fa9c0), river: c(0x9cc6dc) },
        _ => Paint { sea: c(0xb4dcee), lands: [c(0xf8d9a0), c(0xc9e3a6), c(0xf4b9a7), c(0xd9c6ea), c(0xf7ec9f), c(0xa9dcc6), c(0xf6c6d7)], ice: c(0xf7fafc), line: c(0x8d6f63), shore: c(0x4d93b8), river: c(0x6fb2d6) },
    }
}

/// A tile of the world map as RGBA, `n` dots wide.
pub fn tile(look: &str, z: u32, x: i64, y: i64, n: usize) -> R<Vec<u8>> {
    if z > 22 || !(16..=1024).contains(&n) {
        return Err("no such tile".into());
    }
    let (a, p, all) = (atlas(), paint(look), (1i64 << z) as f64);
    if !(0..1i64 << z).contains(&y) {
        return Err("no such tile".into());
    }
    let x = x.rem_euclid(1i64 << z);
    let size = n as f64 * all;
    let (left, top) = (x as f64 * n as f64, y as f64 * n as f64);
    let place = |q: [f32; 2]| {
        let s = f64::from(q[1]).clamp(-89.9, 89.9).to_radians();
        [((f64::from(q[0]) + 180.0) / 360.0 * size - left) as f32, ((0.5 - s.tan().asinh() / (2.0 * PI)) * size - top) as f32]
    };
    let mut out: Vec<u8> = [p.sea[0], p.sea[1], p.sea[2], 255].repeat(n * n);
    let wide = (n as f32 / 512.0).max(0.5);
    let seen = |b: &[f32; 4]| {
        let (lo, hi) = (place([b[0], b[3]]), place([b[2], b[1]]));
        hi[0] > -4.0 && lo[0] < n as f32 + 4.0 && hi[1] > -4.0 && lo[1] < n as f32 + 4.0 && (hi[0] - lo[0]).max(hi[1] - lo[1]) > 0.25
    };
    let mut cover = Cover::new(n);
    let mut fill = |s: &Shape, colour: [u8; 3], out: &mut Vec<u8>| {
        let mut any = false;
        for (r, _) in s.rings.iter().zip(&s.boxes).filter(|(_, b)| seen(b)) {
            any = true;
            let l: Vec<[f32; 2]> = r.iter().map(|q| place(*q)).collect();
            for i in 0..l.len() { cover.side(l[i], l[(i + 1) % l.len()]) }
        }
        if any { cover.paint(out, colour) }
    };
    for (i, s) in a.lands.iter().enumerate() {
        let k = a.countries[i]["k"].as_f64().unwrap_or(1.0) as usize;
        fill(s, if k == 0 { p.ice } else { p.lands[(k - 1) % 7] }, &mut out);
    }
    for s in &a.waters { fill(s, p.sea, &mut out) }
    // Lines: the darkest stroke counts at each dot, so that two countries make one border.
    let mut ink = vec![0.0f32; n * n];
    let mut stroke = |list: &[Shape], half: f32, deep: f32, colour: [u8; 3], rank: &dyn Fn(usize) -> bool, out: &mut Vec<u8>| {
        for (_, s) in list.iter().enumerate().filter(|(i, _)| rank(*i)) {
            for (r, _) in s.rings.iter().zip(&s.boxes).filter(|(_, b)| seen(b)) {
                let mut was = place(r[0]);
                for w in r.windows(2) {
                    let now = place(w[1]);
                    let (a, b) = (std::mem::replace(&mut was, now), now);
                    if edge(w[0], w[1]) { continue }
                    let reach = half + 1.0;
                    let lo = [(a[0].min(b[0]) - reach).max(0.0), (a[1].min(b[1]) - reach).max(0.0)];
                    let hi = [(a[0].max(b[0]) + reach).min(n as f32), (a[1].max(b[1]) + reach).min(n as f32)];
                    if lo[0] >= hi[0] || lo[1] >= hi[1] { continue }
                    let d = [b[0] - a[0], b[1] - a[1]];
                    for j in lo[1] as usize..hi[1].ceil() as usize {
                        // Of a long slanted line only the dots beside it.
                        let (mut from, mut to) = (lo[0], hi[0]);
                        if d[1].abs() > 1e-3 {
                            let (u, v) = (((j as f32 - reach - a[1]) / d[1]).clamp(0.0, 1.0), ((j as f32 + 1.0 + reach - a[1]) / d[1]).clamp(0.0, 1.0));
                            let (u, v) = (a[0] + d[0] * u, a[0] + d[0] * v);
                            (from, to) = (from.max(u.min(v) - reach), to.min(u.max(v) + reach));
                        }
                        for i in from.max(0.0) as usize..(to.max(0.0).ceil() as usize).min(n) {
                            let k = (half + 0.5 - segment([i as f32 + 0.5 - a[0], j as f32 + 0.5 - a[1]], d)).clamp(0.0, 1.0);
                            let e = &mut ink[j * n + i];
                            *e = e.max(k);
                        }
                    }
                }
            }
        }
        for (k, e) in ink.iter_mut().enumerate().filter(|(_, e)| **e > 0.0) { mix(&mut out[k * 4..], colour, std::mem::take(e) * deep) }
    };
    let rank = |i: usize| a.rivers[i]["r"].as_f64().unwrap_or(9.0) <= f64::from(z) + 2.5;
    if z > 0 { stroke(&a.streams, 0.45 * wide + 0.08 * z.min(8) as f32, 0.9, p.river, &rank, &mut out) }
    stroke(&a.waters, 0.3 * wide, 0.7, p.shore, &|_| z > 2, &mut out);
    stroke(&a.lands, 0.5 * wide + 0.04 * z.min(8) as f32, if z < 2 { 0.55 } else { 0.8 }, p.line, &|_| true, &mut out);
    Ok(out)
}

// ───────────── from Natural Earth

/// Makes the file from the GeoJSON of Natural Earth: countries, towns, lakes, rivers, seas.
pub fn make(countries: &Value, towns: &Value, lakes: &Value, rivers: &Value, seas: &Value) -> R<Vec<u8>> {
    let list = |v: &Value| v["features"].as_array().cloned().ok_or("not GeoJSON");
    let text = |p: &Value, k: &[&str]| k.iter().filter_map(|k| p[*k].as_str()).map(str::trim).find(|t| !t.is_empty() && *t != "-99").unwrap_or("").to_string();
    let round = |v: f64| (v * 1000.0).round() / 1000.0;
    let ring = |v: &Value| v.as_array().into_iter().flatten().filter_map(|p| Some([p[0].as_f64()?, p[1].as_f64()?])).collect::<Vec<_>>();
    let rings = |g: &Value| -> Vec<Vec<[f64; 2]>> {
        let c = g["coordinates"].as_array().cloned().unwrap_or_default();
        match g["type"].as_str().unwrap_or("") {
            "LineString" => vec![ring(&g["coordinates"])],
            "Polygon" | "MultiLineString" => c.iter().map(ring).collect(),
            "MultiPolygon" => c.iter().flat_map(|p| p.as_array().cloned().unwrap_or_default()).map(|r| ring(&r)).collect(),
            _ => vec![],
        }
    };
    let (mut head, mut shapes, mut index) = (vec![], vec![], HashMap::new());
    for f in list(countries)? {
        let p = &f["properties"];
        let (a3, n) = (text(p, &["ADM0_A3"]), |k: &str| p[k].as_f64().unwrap_or(0.0));
        index.insert(a3.clone(), head.len());
        let ice = a3 == "ATA" || a3 == "GRL";
        head.push(json!({
            "a3": a3, "iso": text(p, &["ISO_A2_EH", "ISO_A2"]), "ko": short(&a3).map_or_else(|| text(p, &["NAME_KO", "NAME_EN", "NAME"]), String::from), "en": text(p, &["NAME_EN", "NAME"]), "more": if short(&a3).is_some() { text(p, &["NAME_KO"]) } else { text(p, &["NAME_LONG", "FORMAL_EN"]) },
            "continent": text(p, &["CONTINENT"]), "pop": n("POP_EST"), "popYear": n("POP_YEAR"), "gdp": n("GDP_MD"), "gdpYear": n("GDP_YEAR"),
            "lon": round(n("LABEL_X")), "lat": round(n("LABEL_Y")), "r": n("MIN_LABEL"), "k": if ice { 0.0 } else { n("MAPCOLOR7") }
        }));
        shapes.push(rings(&f["geometry"]));
    }
    let mut places: Vec<(f64, f64, Value)> = vec![];
    // Islands that are too small for the map the towns come from.
    let more = [("독도", "Dokdo", 131.8669, 37.2426, 40.0), ("울릉도", "Ulleungdo", 130.8670, 37.5000, 9_000.0)];
    for (ko, en, lon, lat, pop) in more {
        places.push((6.0, pop, json!({ "ko": ko, "en": en, "lon": lon, "lat": lat, "r": 6.0, "pop": pop, "c": index.get("KOR") })));
    }
    for f in list(towns)? {
        let p = &f["properties"];
        let n = |k: &str| p[k].as_f64().unwrap_or(0.0);
        let a3 = text(p, &["ADM0_A3"]);
        let at = index.get(if a3 == "SSD" { "SDS" } else { &a3 });
        let (head_town, region) = (p["ADM0CAP"] == 1 || p["FEATURECLA"] == "Admin-0 capital", p["FEATURECLA"] == "Admin-0 region capital");
        let pop = n("POP_MAX").max(0.0);
        let (ko, en) = (text(p, &["NAME_KO", "NAME_EN", "NAME"]), text(p, &["NAME_EN", "NAME"]));
        let (lon, lat) = (round(f["geometry"]["coordinates"][0].as_f64().unwrap_or(0.0)), round(f["geometry"]["coordinates"][1].as_f64().unwrap_or(0.0)));
        if let Some(c) = at.map(|i| &mut head[*i]) {
            let wrong = a3 == "ZAF" && text(p, &["NAME_EN"]) != "Pretoria";
            if wrong { /* the seat of the government counts, not the largest town */ } else if a3 == "ZAF" || head_town && (c["capital"].is_null() || c["capital"]["pop"].as_f64() < Some(pop)) || region && c["capital"].is_null() {
                c["capital"] = json!({ "ko": ko, "en": en, "lon": lon, "lat": lat, "pop": pop });
            }
        }
        let mut v = json!({ "ko": ko, "en": en, "lon": lon, "lat": lat, "r": n("SCALERANK"), "pop": pop, "c": at });
        if head_town { v["top"] = json!(true) }
        places.push((n("SCALERANK"), pop, v));
    }
    places.sort_by(|a, b| a.0.total_cmp(&b.0).then(b.1.total_cmp(&a.1)));
    let named = |v: &Value| -> R<(Vec<Value>, Vec<_>)> {
        let (mut names, mut out) = (vec![], vec![]);
        for f in list(v)? {
            let (p, r) = (&f["properties"], rings(&f["geometry"]));
            // The middle of the largest ring, for its name.
            let mid = r.iter().max_by_key(|r| r.len()).map_or([0.0; 2], |r| { let b = r.iter().fold([f64::MAX, f64::MAX, f64::MIN, f64::MIN], |b, p| [b[0].min(p[0]), b[1].min(p[1]), b[2].max(p[0]), b[3].max(p[1])]); [(b[0] + b[2]) / 2.0, (b[1] + b[3]) / 2.0] });
            names.push(json!({ "ko": text(p, &["name_ko", "name_en", "name"]), "en": text(p, &["name_en", "name"]), "r": p["scalerank"].as_f64().unwrap_or(5.0), "lon": round(mid[0]), "lat": round(mid[1]) }));
            out.push(r);
        }
        Ok((names, out))
    };
    let (lake_names, lake_rings) = named(lakes)?;
    let (river_names, river_rings) = named(rivers)?;
    // An ocean's middle is not where its name belongs.
    let spots: HashMap<&str, Vec<[f64; 2]>> = HashMap::from([
        ("Pacific Ocean", vec![[-150.0, 15.0], [-125.0, -30.0], [165.0, 20.0]]), ("Atlantic Ocean", vec![[-42.0, 30.0], [-18.0, -25.0]]), ("Indian Ocean", vec![[78.0, -25.0]]),
        ("Southern Ocean", vec![[100.0, -61.0], [-60.0, -61.5]]), ("Arctic Ocean", vec![[-160.0, 80.0], [60.0, 84.0]]), ("Sea of Japan", vec![[135.0, 40.3]]), ("Philippine Sea", vec![[132.0, 18.0]]),
        ("South China Sea", vec![[113.5, 13.0]]), ("Mediterranean Sea", vec![[18.0, 34.8]]), ("Gulf of Mexico", vec![[-90.0, 25.3]]), ("Caribbean Sea", vec![[-75.0, 15.2]]), ("Red Sea", vec![[38.2, 20.5]]), ("Coral Sea", vec![[154.5, -16.5]]),
    ]);
    let mut sea_names = vec![];
    let mut done = std::collections::HashSet::new();
    for s in named(seas)?.0 {
        let en = s["en"].as_str().unwrap_or("").to_string();
        if !done.insert(en.clone()) { continue }
        for at in spots.get(en.as_str()).cloned().unwrap_or_else(|| vec![[s["lon"].as_f64().unwrap_or(0.0), s["lat"].as_f64().unwrap_or(0.0)]]) {
            let mut s = s.clone();
            (s["lon"], s["lat"]) = (json!(at[0]), json!(at[1]));
            if en == "Sea of Japan" { s["en"] = json!("East Sea (Sea of Japan)") }
            sea_names.push(s);
        }
    }
    for (ko, en, lon, lat) in [("황해", "Yellow Sea", 123.2, 36.0), ("동중국해", "East China Sea", 125.2, 29.3), ("북해", "North Sea", 3.5, 56.2), ("발트해", "Baltic Sea", 19.3, 56.6), ("베링해", "Bering Sea", -177.0, 57.5), ("노르웨이해", "Norwegian Sea", 2.5, 67.5)] {
        sea_names.push(json!({ "ko": ko, "en": en, "r": 1.0, "lon": lon, "lat": lat }));
    }
    let places: Vec<Value> = places.into_iter().map(|p| p.2).collect();
    Ok(pack(&json!({ "countries": head, "places": places, "lakes": lake_names, "rivers": river_names, "seas": sea_names }), &[shapes, lake_rings, river_rings]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn named(lon: f64, lat: f64) -> String {
        country(lon, lat).map_or("—".into(), |i| atlas().countries[i]["en"].as_str().unwrap_or("").into())
    }
    #[test]
    fn the_atlas_is_whole() {
        let a = atlas();
        assert!(a.countries.len() > 230 && a.places.len() > 7000 && a.lakes.len() > 300 && a.rivers.len() > 300 && a.seas.len() > 25);
        assert_eq!((a.countries.len(), a.lakes.len(), a.rivers.len()), (a.lands.len(), a.waters.len(), a.streams.len()));
        for v in a.countries.iter().chain(&a.places).chain(&a.seas) {
            assert!(!v["ko"].as_str().unwrap().is_empty() && !v["en"].as_str().unwrap().is_empty(), "{v}");
            assert!(v["lon"].as_f64().unwrap().abs() <= 180.0 && v["lat"].as_f64().unwrap().abs() <= 90.0);
        }
        let heads = a.countries.iter().filter(|c| c["capital"].is_object()).count();
        assert!(heads > 205, "{heads} capitals");
    }
    #[test]
    fn places_lie_in_their_countries() {
        for (lon, lat, name) in [(127.0, 37.5, "South Korea"), (126.53, 33.36, "South Korea"), (2.35, 48.85, "France"), (-43.2, -22.9, "Brazil"), (179.0, 67.0, "Russia"), (-178.0, 67.0, "Russia"), (28.2, -29.5, "Lesotho"), (0.0, -85.0, "Antarctica"), (-150.0, 0.0, "—")] {
            assert_eq!(named(lon, lat), name, "{lon} {lat}");
        }
    }
    #[test]
    fn areas_are_right() {
        // Square kilometres, as the countries give them.
        for (name, km2) in [("South Korea", 100_400.0), ("France", 644_000.0), ("Brazil", 8_510_000.0), ("Australia", 7_690_000.0), ("Iceland", 103_000.0)] {
            let i = atlas().countries.iter().position(|c| c["en"] == name).unwrap();
            let v = facts(i).unwrap();
            let got = v["area"].as_f64().unwrap() / 1e6;
            assert!((got / km2 - 1.0).abs() < 0.04, "{name}: {got}");
            assert!(v["capital"]["en"].is_string() && !v["cities"].as_array().unwrap().is_empty());
        }
        let russia = atlas().countries.iter().position(|c| c["en"] == "Russia").unwrap();
        let b = bounds(&atlas().lands[russia]);
        assert!(b[0] > 15.0 && b[2] > 185.0 && b[2] < 195.0, "{b:?}");
    }
    #[test]
    fn names_are_found() {
        for (t, en) in [("서울", "Seoul"), ("대한민국", "South Korea"), ("paris", "Paris"), ("동해", "East Sea (Sea of Japan)"), ("독도", "Dokdo"), ("São Paulo", "São Paulo"), ("new york", "New York City")] {
            let l = find(t, 8);
            assert!(l.iter().take(3).any(|v| v["en"] == en), "{t}: {l:?}");
        }
        assert!(find("  ", 8).is_empty() && find("qqqzzz", 8).is_empty());
        let n = near(126.98, 37.56, 3);
        assert!(n[0]["en"] == "Seoul" && n[0]["away"].as_f64().unwrap() < 9000.0 && n.len() == 3);
    }
    #[test]
    fn a_shape_covers_what_it_covers() {
        let mut c = Cover::new(16);
        // A slanted four-sided shape that hangs over the left edge, and its area within the picture.
        let p = [[-6.0, 2.3], [9.7, 1.1], [12.4, 13.6], [-3.0, 11.2]];
        for i in 0..4 { c.side(p[i], p[(i + 1) % 4]) }
        let mut out = vec![0u8; 16 * 16 * 4];
        c.paint(&mut out, [255; 3]);
        let got: f64 = out.chunks(4).map(|p| f64::from(p[0]) / 255.0).sum();
        let fine = 40;
        let inside = |q: [f32; 2]| (0..4).filter(|i| { let (a, b) = (p[*i], p[(i + 1) % 4]); (a[1] > q[1]) != (b[1] > q[1]) && q[0] < a[0] + (b[0] - a[0]) * (q[1] - a[1]) / (b[1] - a[1]) }).count() % 2 == 1;
        let want = (0..16 * fine * 16 * fine).filter(|k| inside([(k % (16 * fine)) as f32 / fine as f32 + 0.01, (k / (16 * fine)) as f32 / fine as f32 + 0.01])).count() as f64 / f64::from(fine as u32 * fine as u32);
        assert!((got - want).abs() < 0.6, "{got} {want}");
        assert!(c.v.iter().all(|v| *v == 0.0), "it is empty again");
    }
    #[test]
    fn tiles_join_and_show_land_and_sea() {
        let big = tile("", 2, 3, 1, 256).unwrap();
        let sea = paint("").sea;
        let at = |b: &[u8], n: usize, x: usize, y: usize| [b[(y * n + x) * 4], b[(y * n + x) * 4 + 1], b[(y * n + x) * 4 + 2]];
        // Tile 2/3/1 runs from 90° to 180° east and from 0° to 66.5° north.
        let dot = |lon: f64, lat: f64| (((lon - 90.0) / 90.0 * 256.0) as usize, ((0.5 - lat.to_radians().tan().asinh() / (2.0 * PI)) * 1024.0 - 256.0) as usize);
        let (x, y) = dot(165.0, 25.0);
        assert_eq!(at(&big, 256, x, y), sea);
        let (x, y) = dot(105.0, 35.0);
        assert_ne!(at(&big, 256, x, y), sea);
        // No country spills into the next rows or over the line of the date: the Pacific is empty.
        let far = tile("", 4, 2, 7, 256).unwrap();
        assert!(far.chunks(4).filter(|p| p[..3] == sea).count() > 65_000, "the sea near Hawaii");
        // Neighbours wear different colours, Antarctica the white of ice.
        let dot = |lon: f64, lat: f64| { let t = tile("colours", 0, 0, 0, 512).unwrap(); let (x, y) = ((lon + 180.0) / 360.0 * 512.0, (0.5 - lat.to_radians().tan().asinh() / (2.0 * PI)) * 512.0); let k = (y as usize * 512 + x as usize) * 4; [t[k], t[k + 1], t[k + 2]] };
        assert!(dot(-100.0, 40.0) != dot(-100.0, 55.0) && dot(-52.0, -10.0) != dot(-65.0, -35.0) && dot(40.0, -80.0) == [0xf7, 0xfa, 0xfc], "one colour for all");
        assert!(tile("dark", 3, 9, 3, 512).unwrap() == tile("dark", 3, 1, 3, 512).unwrap(), "round the world");
        assert!(tile("", 2, 0, 4, 256).is_err());
    }
    #[test]
    fn borders_as_lines() {
        let (n, p) = lines(None).unwrap();
        assert_eq!(n.iter().sum::<u32>() as usize * 2, p.len());
        assert!(n.iter().all(|n| *n > 1) && n.len() > 1000);
        let (one, _) = lines(country(127.0, 37.5)).unwrap();
        assert!(!one.is_empty() && one.len() < 200);
        assert!(lines(Some(9999)).is_err());
    }
}
