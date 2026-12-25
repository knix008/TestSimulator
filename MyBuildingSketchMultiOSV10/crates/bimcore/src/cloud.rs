//! Scanned points: XYZ, PTS, PLY and LAS files, thinned, as a ground to draw on.
use crate::geom::*;
use crate::model::Id;
use serde::{Deserialize, Serialize};
use std::sync::Arc;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Cloud {
    pub id: Id,
    pub name: String,
    pub data: Arc<Points>,
    #[serde(default)]
    pub at: P2,
    #[serde(default)]
    pub z: f64,
    #[serde(default)]
    pub rot: f64,
}

/// x y z in mm and r g b, one after the other. Whole numbers, so that comparing copies is quick.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Points {
    pub pos: Vec<i32>,
    pub rgb: Vec<u8>,
}

const ABC: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
pub fn base64(b: &[u8]) -> String {
    let mut s = String::with_capacity(b.len() * 4 / 3 + 4);
    for c in b.chunks(3) {
        let v = (c[0] as u32) << 16 | (*c.get(1).unwrap_or(&0) as u32) << 8 | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() { ABC[(v >> (18 - 6 * i)) as usize & 63] as char } else { '=' });
        }
    }
    s
}
pub fn unbase64(s: &str) -> Option<Vec<u8>> {
    let (mut out, mut v, mut n) = (Vec::with_capacity(s.len() * 3 / 4), 0u32, 0);
    for c in s.bytes().filter(|c| !c.is_ascii_whitespace() && *c != b'=') {
        let k = match c { b'A'..=b'Z' => c - b'A', b'a'..=b'z' => c - b'a' + 26, b'0'..=b'9' => c - b'0' + 52, b'+' => 62, b'/' => 63, _ => return None };
        v = v << 6 | k as u32;
        n += 6;
        if n >= 8 {
            n -= 8;
            out.push((v >> n) as u8);
        }
    }
    Some(out)
}

impl Serialize for Points {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        let pos: Vec<u8> = self.pos.iter().flat_map(|v| v.to_le_bytes()).collect();
        (base64(&pos), base64(&self.rgb)).serialize(s)
    }
}
impl<'a> Deserialize<'a> for Points {
    fn deserialize<D: serde::Deserializer<'a>>(d: D) -> Result<Points, D::Error> {
        let (a, b) = <(String, String)>::deserialize(d)?;
        let bad = || serde::de::Error::custom("the points cannot be read");
        let (a, rgb) = (unbase64(&a).ok_or_else(bad)?, unbase64(&b).ok_or_else(bad)?);
        let pos: Vec<i32> = a.chunks_exact(4).map(|c| i32::from_le_bytes([c[0], c[1], c[2], c[3]])).collect();
        if pos.len() != rgb.len() || pos.len() % 3 != 0 { Err(bad()) } else { Ok(Points { pos, rgb }) }
    }
}

type Raw = Vec<([f64; 3], [u8; 3])>;

fn text_points(t: &str) -> Raw {
    t.lines()
        .filter_map(|l| {
            let v: Vec<f64> = l.split(|c: char| c.is_whitespace() || c == ',' || c == ';').filter(|s| !s.is_empty()).map(|s| s.parse().ok()).collect::<Option<_>>()?;
            if v.len() < 3 {
                return None;
            }
            // x y z, x y z i, x y z r g b, or x y z i r g b.
            let c = match v.len() { 6 => &v[3..6], n if n > 6 => &v[4..7], _ => &[][..] };
            let k = if c.iter().all(|c| *c <= 1.0) { 255.0 } else { 1.0 };
            Some(([v[0], v[1], v[2]], if c.is_empty() { [150; 3] } else { [0, 1, 2].map(|i| (c[i] * k).clamp(0., 255.) as u8) }))
        })
        .collect()
}

fn ply(b: &[u8]) -> Result<Raw, String> {
    let end = b.windows(10).position(|w| w == b"end_header").ok_or("the head of the PLY file is broken")?;
    let head = String::from_utf8_lossy(&b[..end]).into_owned();
    let start = end + 10 + b[end + 10..].iter().position(|c| *c == b'\n').ok_or("the PLY file is empty")? + 1;
    let (mut n, mut props, mut inside, mut ascii) = (0usize, vec![], false, true);
    for l in head.lines() {
        let w: Vec<&str> = l.split_whitespace().collect();
        match w[..] {
            ["format", f, ..] => {
                ascii = f == "ascii";
                if f == "binary_big_endian" {
                    return Err("this kind of PLY file is not read".into());
                }
            }
            ["element", "vertex", c] => { n = c.parse().unwrap_or(0); inside = true; }
            ["element", ..] => { if n == 0 { return Err("the points have to come first".into()); } inside = false }
            ["property", t, name] if inside => props.push((t.to_string(), name.to_string())),
            _ => {}
        }
    }
    let at = |k: &[&str]| props.iter().position(|p| k.contains(&p.1.as_str()));
    let (Some(x), Some(y), Some(z)) = (at(&["x"]), at(&["y"]), at(&["z"])) else { return Err("the PLY file has no points".into()) };
    let c = [at(&["red", "r", "diffuse_red"]), at(&["green", "g", "diffuse_green"]), at(&["blue", "b", "diffuse_blue"])];
    let make = |v: &[f64]| ([v[x], v[y], v[z]], c.map(|c| c.map_or(150, |c| v[c].clamp(0., 255.) as u8)));
    if ascii {
        return Ok(String::from_utf8_lossy(&b[start..]).lines().take(n).filter_map(|l| { let v: Vec<f64> = l.split_whitespace().filter_map(|s| s.parse().ok()).collect(); (v.len() >= props.len()).then(|| make(&v)) }).collect());
    }
    let size = |t: &str| match t { "char" | "uchar" | "int8" | "uint8" => 1, "short" | "ushort" | "int16" | "uint16" => 2, "double" | "float64" => 8, _ => 4 };
    let row: usize = props.iter().map(|p| size(&p.0)).sum();
    Ok(b[start..]
        .chunks_exact(row)
        .take(n)
        .map(|r| {
            let mut o = 0;
            let v: Vec<f64> = props.iter().map(|(t, _)| {
                let s = &r[o..o + size(t)];
                o += size(t);
                match t.as_str() {
                    "char" | "int8" => s[0] as i8 as f64, "uchar" | "uint8" => s[0] as f64,
                    "short" | "int16" => i16::from_le_bytes([s[0], s[1]]) as f64, "ushort" | "uint16" => u16::from_le_bytes([s[0], s[1]]) as f64,
                    "int" | "int32" => i32::from_le_bytes(s.try_into().unwrap()) as f64, "uint" | "uint32" => u32::from_le_bytes(s.try_into().unwrap()) as f64,
                    "double" | "float64" => f64::from_le_bytes(s.try_into().unwrap()), _ => f32::from_le_bytes(s.try_into().unwrap()) as f64,
                }
            }).collect();
            make(&v)
        })
        .collect())
}

fn las(b: &[u8]) -> Result<Raw, String> {
    let bad = "the LAS file is broken";
    let u16at = |o: usize| b.get(o..o + 2).map(|s| u16::from_le_bytes([s[0], s[1]]));
    let u32at = |o: usize| b.get(o..o + 4).map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]));
    let f64at = |o: usize| b.get(o..o + 8).map(|s| f64::from_le_bytes(s.try_into().unwrap()));
    let (from, kind, row) = (u32at(96).ok_or(bad)? as usize, *b.get(104).ok_or(bad)?, u16at(105).ok_or(bad)? as usize);
    if kind & 0x80 != 0 {
        return Err("packed LAZ files are not read: unpack them to LAS".into());
    }
    let (scale, off) = ([131, 139, 147].map(f64at), [155, 163, 171].map(f64at));
    let mut n = u32at(107).ok_or(bad)? as usize;
    if n == 0 && b.len() > 255 {
        n = u32at(247).unwrap_or(0) as usize;
    }
    let rgb = match kind { 2 => Some(20), 3 | 5 => Some(28), 7 | 8 | 10 => Some(30), _ => None };
    if row < 12 || rgb.is_some_and(|r| r + 6 > row) || scale.iter().chain(&off).any(Option::is_none) {
        return Err(bad.into());
    }
    let list: Vec<&[u8]> = b.get(from..).ok_or(bad)?.chunks_exact(row).take(n).collect();
    let c = |r: &[u8], o: usize| u16::from_le_bytes([r[o], r[o + 1]]);
    let wide = rgb.is_some_and(|o| list.iter().take(5000).any(|r| (0..3).any(|k| c(r, o + 2 * k) > 255)));
    Ok(list
        .into_iter()
        .map(|r| {
            let p = [0, 1, 2].map(|k| i32::from_le_bytes(r[k * 4..k * 4 + 4].try_into().unwrap()) as f64 * scale[k].unwrap() + off[k].unwrap());
            (p, match rgb { Some(o) => [0, 1, 2].map(|k| if wide { (c(r, o + 2 * k) >> 8) as u8 } else { c(r, o + 2 * k) as u8 }), None => { let i = (c(r, 12) as f64).sqrt().min(255.) as u8; [i.max(60); 3] } })
        })
        .collect())
}

/// Reads a scan; `unit` mm for each number (0: found out), at most `most` points. Far away places are brought near the origin.
pub fn read(name: &str, b: &[u8], unit: f64, most: usize) -> Result<Points, String> {
    let low = name.to_lowercase();
    let mut raw = if b.starts_with(b"LASF") { las(b)? } else if b.starts_with(b"ply") { ply(b)? } else if [".xyz", ".pts", ".txt", ".csv", ".asc"].iter().any(|x| low.ends_with(x)) { text_points(&String::from_utf8_lossy(b)) } else { return Err("read are XYZ, PTS, PLY and LAS files".into()) };
    raw.retain(|p| p.0.iter().all(|v| v.is_finite()));
    if raw.is_empty() {
        return Err("there are no points in the file".into());
    }
    let (lo, hi) = raw.iter().fold(([f64::MAX; 3], [f64::MIN; 3]), |(a, b), p| ([0, 1, 2].map(|k| a[k].min(p.0[k])), [0, 1, 2].map(|k| b[k].max(p.0[k]))));
    let big = (0..3).map(|k| hi[k] - lo[k]).fold(0.0, f64::max);
    let unit = if unit > 0.0 { unit } else if big < 2000.0 { 1000.0 } else { 1.0 };
    if big * unit > 5e7 {
        return Err("the points lie too far apart".into());
    }
    let far = lo[0].abs().max(lo[1].abs()) * unit > 1e6;
    let o = if far { [(lo[0] + hi[0]) / 2.0, (lo[1] + hi[1]) / 2.0, lo[2]] } else { [0.0; 3] };
    // One point for each little cube, bigger cubes until there are few enough.
    let mut size = 5.0;
    let list = loop {
        let mut seen = std::collections::HashSet::new();
        let k: Vec<([i32; 3], [u8; 3])> = raw.iter().map(|p| ([0, 1, 2].map(|k| ((p.0[k] - o[k]) * unit).round() as i32), p.1)).filter(|p| seen.insert(p.0.map(|v| (v as f64 / size).floor() as i32))).collect();
        if k.len() <= most.max(1000) {
            break k;
        }
        size *= 1.5;
    };
    Ok(Points { pos: list.iter().flat_map(|p| p.0).collect(), rgb: list.iter().flat_map(|p| p.1).collect() })
}

impl Cloud {
    pub fn place(&self, i: usize) -> [f64; 3] {
        let p = &self.data.pos[i * 3..i * 3 + 3];
        let q = self.at + p2(p[0] as f64, p[1] as f64).rotated(self.rot.to_radians());
        [q.x, q.y, p[2] as f64 + self.z]
    }
    pub fn len(&self) -> usize {
        self.data.pos.len() / 3
    }
    pub fn is_empty(&self) -> bool {
        self.data.pos.is_empty()
    }
    /// The points between two heights, at most `most` of them.
    pub fn slice(&self, z0: f64, z1: f64, most: usize) -> Vec<P2> {
        let all: Vec<P2> = (0..self.len()).map(|i| self.place(i)).filter(|p| p[2] >= z0 && p[2] <= z1).map(|p| p2(p[0], p[1])).collect();
        let k = all.len().div_ceil(most.max(1)).max(1);
        all.into_iter().step_by(k).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scans_are_read() {
        for n in 0..5 {
            let b: Vec<u8> = (0..n).map(|i| i * 77).collect();
            assert_eq!(unbase64(&base64(&b)), Some(b));
        }
        let t = "0 0 0 255 0 0\n1.5 0 0 0 255 0\n1.5 2 2.4 0 0 255\n";
        let p = read("a.xyz", t.as_bytes(), 0., 1000).unwrap();
        assert_eq!((p.pos[3], p.pos[7], p.pos[8], &p.rgb[..3]), (1500, 2000, 2400, &[255u8, 0, 0][..]));
        let again: Points = serde_json::from_str(&serde_json::to_string(&p).unwrap()).unwrap();
        assert_eq!(p, again);
        let head = |f: &str| format!("ply\nformat {f} 1.0\nelement vertex 2\nproperty float x\nproperty float y\nproperty float z\nproperty uchar red\nproperty uchar green\nproperty uchar blue\nend_header\n");
        let a = read("a.ply", (head("ascii") + "1 2 3 9 8 7\n4 5 6 1 2 3\n").as_bytes(), 1000., 1000).unwrap();
        let mut b = head("binary_little_endian").into_bytes();
        for (p, c) in [([1f32, 2., 3.], [9u8, 8, 7]), ([4., 5., 6.], [1, 2, 3])] {
            b.extend(p.iter().flat_map(|v| v.to_le_bytes()));
            b.extend(c);
        }
        assert_eq!(a, read("b.ply", &b, 1000., 1000).unwrap());
        // A LAS file far from the origin, in metres.
        let mut l = vec![0u8; 227];
        l[..4].copy_from_slice(b"LASF");
        l[96..100].copy_from_slice(&227u32.to_le_bytes());
        l[104] = 2;
        l[105..107].copy_from_slice(&26u16.to_le_bytes());
        l[107..111].copy_from_slice(&2u32.to_le_bytes());
        for (o, v) in [(131, 0.001), (139, 0.001), (147, 0.001), (155, 200_000.), (163, 500_000.), (171, 30.)] {
            l[o..o + 8].copy_from_slice(&f64::to_le_bytes(v));
        }
        for x in [0i32, 4000] {
            let mut r = vec![0u8; 26];
            r[..4].copy_from_slice(&x.to_le_bytes());
            r[20..22].copy_from_slice(&(200u16 << 8).to_le_bytes());
            l.extend(r);
        }
        let p = read("c.las", &l, 0., 1000).unwrap();
        assert_eq!((p.pos[0], p.pos[3], p.rgb[0]), (-2000, 2000, 200));
        let many: String = (0..40).flat_map(|i| (0..40).map(move |j| format!("{} {} 0\n", i as f64 * 0.01, j as f64 * 0.01))).collect();
        assert!(read("m.xyz", many.as_bytes(), 0., 1000).unwrap().pos.len() / 3 <= 1000);
        let c = Cloud { id: 1, name: String::new(), data: Arc::new(read("a.xyz", t.as_bytes(), 0., 1000).unwrap()), at: p2(100., 0.), z: 10., rot: 90. };
        assert!(c.slice(2000., 3000., 10)[0].dist(p2(-1900., 1500.)) < 1e-6);
        assert!(read("a.e57", b"x", 0., 10).is_err());
    }
}
