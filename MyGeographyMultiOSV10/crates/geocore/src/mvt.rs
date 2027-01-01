//! Vector tiles: layers of features with words and outlines in tile coordinates.
use crate::R;
use std::collections::HashMap;

#[derive(Clone, Debug, PartialEq)]
pub enum V {
    Text(String),
    Number(f64),
    Bool(bool),
}
#[derive(Debug)]
pub struct Feature {
    /// 1 points, 2 lines, 3 areas.
    pub kind: u64,
    pub words: HashMap<String, V>,
    /// Parts in 0…1 of the tile.
    pub parts: Vec<Vec<[f64; 2]>>,
}
impl Feature {
    pub fn number(&self, k: &str) -> Option<f64> {
        match self.words.get(k)? {
            V::Number(n) => Some(*n),
            V::Text(t) => t.parse().ok(),
            V::Bool(_) => None,
        }
    }
    pub fn text(&self, k: &str) -> Option<&str> {
        match self.words.get(k)? { V::Text(t) if !t.is_empty() => Some(t), _ => None }
    }
    pub fn yes(&self, k: &str) -> bool {
        matches!(self.words.get(k), Some(V::Bool(true))) || self.number(k).is_some_and(|n| n > 0.0)
    }
}

struct Read<'a>(&'a [u8]);
enum Field<'a> {
    Int(u64),
    Bytes(&'a [u8]),
    F64(f64),
    F32(f32),
}
impl<'a> Read<'a> {
    fn int(&mut self) -> R<u64> {
        let mut v = 0;
        for i in 0..10 {
            let (b, rest) = self.0.split_first().ok_or("the vector tile is cut off")?;
            self.0 = rest;
            v |= u64::from(b & 127) << (7 * i).min(63);
            if b & 128 == 0 {
                return Ok(v);
            }
        }
        Err("the vector tile is broken".into())
    }
    fn take(&mut self, n: usize) -> R<&'a [u8]> {
        if n > self.0.len() {
            return Err("the vector tile is cut off".into());
        }
        let (a, b) = self.0.split_at(n);
        self.0 = b;
        Ok(a)
    }
    fn field(&mut self) -> R<Option<(u64, Field<'a>)>> {
        if self.0.is_empty() {
            return Ok(None);
        }
        let k = self.int()?;
        Ok(Some((k >> 3, match k & 7 {
            0 => Field::Int(self.int()?),
            1 => Field::F64(f64::from_le_bytes(self.take(8)?.try_into().unwrap())),
            2 => {
                let n = self.int()? as usize;
                Field::Bytes(self.take(n)?)
            }
            5 => Field::F32(f32::from_le_bytes(self.take(4)?.try_into().unwrap())),
            _ => return Err("the vector tile is broken".into()),
        })))
    }
    fn ints(mut self) -> R<Vec<u64>> {
        let mut out = vec![];
        while !self.0.is_empty() {
            out.push(self.int()?);
        }
        Ok(out)
    }
}
fn zigzag(v: u64) -> i64 {
    (v >> 1) as i64 ^ -((v & 1) as i64)
}
fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

/// Long words nobody asks for; a city has ten thousands of them.
const LONG: [&str; 4] = ["sources", "names", "@geometry_source", "@height_source"];

/// The features of the wanted layers.
pub fn read(bytes: &[u8], wanted: &[&str]) -> R<Vec<(String, Feature)>> {
    let mut out = vec![];
    let mut tile = Read(bytes);
    while let Some((n, f)) = tile.field()? {
        let (3, Field::Bytes(layer)) = (n, f) else { continue };
        let (mut name, mut extent, mut keys, mut values, mut features) = (String::new(), 4096.0, vec![], vec![], vec![]);
        let mut l = Read(layer);
        while let Some((n, f)) = l.field()? {
            match (n, f) {
                (1, Field::Bytes(b)) => name = text(b),
                (2, Field::Bytes(b)) => features.push(b),
                (3, Field::Bytes(b)) => keys.push(text(b)),
                (4, Field::Bytes(b)) => {
                    let mut v = V::Bool(false);
                    let mut r = Read(b);
                    while let Some((n, f)) = r.field()? {
                        v = match (n, f) {
                            (1, Field::Bytes(b)) => V::Text(text(b)),
                            (2, Field::F32(x)) => V::Number(x.into()),
                            (3, Field::F64(x)) => V::Number(x),
                            (4, Field::Int(x)) => V::Number(x as i64 as f64),
                            (5, Field::Int(x)) => V::Number(x as f64),
                            (6, Field::Int(x)) => V::Number(zigzag(x) as f64),
                            (7, Field::Int(x)) => V::Bool(x != 0),
                            _ => continue,
                        };
                    }
                    values.push(v);
                }
                (5, Field::Int(x)) => extent = x.max(1) as f64,
                _ => {}
            }
        }
        if !wanted.contains(&name.as_str()) {
            continue;
        }
        for f in features {
            let (mut kind, mut tags, mut geo) = (0, vec![], vec![]);
            let mut r = Read(f);
            while let Some((n, f)) = r.field()? {
                match (n, f) {
                    (2, Field::Bytes(b)) => tags = Read(b).ints()?,
                    (3, Field::Int(k)) => kind = k,
                    (4, Field::Bytes(b)) => geo = Read(b).ints()?,
                    _ => {}
                }
            }
            let words = tags.chunks_exact(2).filter(|t| !keys.get(t[0] as usize).is_some_and(|k| LONG.contains(&k.as_str()))).filter_map(|t| Some((keys.get(t[0] as usize)?.clone(), values.get(t[1] as usize)?.clone()))).collect();
            let (mut parts, mut at, mut i): (Vec<Vec<[f64; 2]>>, _, _) = (vec![], [0i64, 0], 0);
            while i < geo.len() {
                let (what, n) = (geo[i] & 7, geo[i] >> 3);
                i += 1;
                if what == 7 {
                    continue;
                }
                for _ in 0..n {
                    let (Some(x), Some(y)) = (geo.get(i), geo.get(i + 1)) else { break };
                    i += 2;
                    at = [at[0].wrapping_add(zigzag(*x)), at[1].wrapping_add(zigzag(*y))];
                    let p = [at[0] as f64 / extent, at[1] as f64 / extent];
                    match parts.last_mut() {
                        Some(l) if what == 2 => l.push(p),
                        _ => parts.push(vec![p]),
                    }
                }
            }
            out.push((name.clone(), Feature { kind, words, parts }));
        }
    }
    Ok(out)
}

/// Writes a small tile, for the tests' own server: (layer, kind, words, parts in 0…1).
pub fn write(list: &[(&str, u64, Vec<(&str, V)>, Vec<Vec<[f64; 2]>>)]) -> Vec<u8> {
    fn int(out: &mut Vec<u8>, mut v: u64) {
        while v > 127 {
            out.push(v as u8 | 128);
            v >>= 7;
        }
        out.push(v as u8);
    }
    fn bytes(out: &mut Vec<u8>, n: u64, b: &[u8]) {
        int(out, n << 3 | 2);
        int(out, b.len() as u64);
        out.extend(b);
    }
    let mut out = vec![];
    for (layer, kind, words, parts) in list {
        // One layer for each feature is allowed enough for a test.
        let mut l = vec![];
        int(&mut l, 15 << 3);
        int(&mut l, 2);
        bytes(&mut l, 1, layer.as_bytes());
        let (mut f, mut tags, mut geo) = (vec![], vec![], vec![]);
        for i in 0..words.len() as u64 {
            int(&mut tags, i);
            int(&mut tags, i);
        }
        let mut at = [0i64, 0];
        for p in parts {
            for (i, q) in p.iter().enumerate() {
                if i == 0 { int(&mut geo, 1 | 1 << 3) } else if i == 1 { int(&mut geo, 2 | (p.len() as u64 - 1) << 3) }
                let q = [(q[0] * 4096.0).round() as i64, (q[1] * 4096.0).round() as i64];
                for k in 0..2 {
                    let d = q[k] - at[k];
                    int(&mut geo, ((d << 1) ^ (d >> 63)) as u64);
                }
                at = q;
            }
            if *kind == 3 {
                int(&mut geo, 7 | 1 << 3);
            }
        }
        bytes(&mut f, 2, &tags);
        int(&mut f, 3 << 3);
        int(&mut f, *kind);
        bytes(&mut f, 4, &geo);
        bytes(&mut l, 2, &f);
        for (k, _) in words {
            bytes(&mut l, 3, k.as_bytes());
        }
        for (_, v) in words {
            let mut b = vec![];
            match v {
                V::Text(t) => bytes(&mut b, 1, t.as_bytes()),
                V::Number(n) => {
                    int(&mut b, 3 << 3 | 1);
                    b.extend(n.to_le_bytes());
                }
                V::Bool(x) => {
                    int(&mut b, 7 << 3);
                    int(&mut b, u64::from(*x));
                }
            }
            bytes(&mut l, 4, &b);
        }
        bytes(&mut out, 3, &l);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_is_written_is_read() {
        let ring = vec![[0.25, 0.25], [0.5, 0.25], [0.5, 0.5]];
        let b = write(&[("building", 3, vec![("render_height", V::Number(21.5)), ("hide_3d", V::Bool(true))], vec![ring.clone()]), ("place", 1, vec![("name", V::Text("설악".into()))], vec![vec![[0.125, 0.75]]])]);
        let f = read(&b, &["building", "place"]).unwrap();
        assert_eq!(f.len(), 2);
        assert_eq!(f[0].1.parts, vec![ring]);
        assert_eq!(f[0].1.number("render_height"), Some(21.5));
        assert!(f[0].1.yes("hide_3d"));
        assert_eq!(f[1].1.text("name"), Some("설악"));
        assert_eq!(f[1].1.parts, vec![vec![[0.125, 0.75]]]);
        assert!(read(&b, &["water"]).unwrap().is_empty());
        for n in 1..b.len() {
            let _ = read(&b[..n], &["building", "place"]);
        }
    }
}
