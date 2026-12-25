//! The large part of the interior library: pieces packed by `tools/library.mjs` into `library.bin`.
//! First the length of the names, the names themselves (materials, then a line for each piece:
//! id, group, Korean, English, width, depth, height, lift, place, tags), then the solids of each
//! piece, in shares of its size: 16000 is the whole width, depth or height.
use crate::assets::Asset;
use crate::mesh::*;
use std::sync::OnceLock;

static DATA: &[u8] = include_bytes!("../library.bin");

struct Pack {
    materials: Vec<&'static str>,
    solids: &'static [u8],
    pieces: Vec<Asset>,
}

fn pack() -> &'static Pack {
    static PACK: OnceLock<Pack> = OnceLock::new();
    PACK.get_or_init(|| {
        let n = u32::from_le_bytes([DATA[0], DATA[1], DATA[2], DATA[3]]) as usize;
        let mut lines = std::str::from_utf8(&DATA[4..4 + n]).unwrap_or_default().lines();
        let materials = lines.next().unwrap_or_default().split(' ').collect();
        let pieces = lines
            .filter_map(|l| {
                let f: Vec<&'static str> = l.split('\t').collect();
                let v = |i: usize| f.get(i)?.parse::<f64>().ok();
                Some(Asset { id: f[0], group: f[1], ko: f[2], en: f[3], size: [v(4)?, v(5)?, v(6)?], lift: v(7)?, tags: f.get(9)?, recipe: "", at: v(8)? as usize, rich: false })
            })
            .collect();
        Pack { materials, solids: &DATA[4 + n..], pieces }
    })
}

pub fn pieces() -> &'static [Asset] {
    &pack().pieces
}

/// Reads the solids of a piece one after the other.
struct Read(&'static [u8], usize);
impl Read {
    fn byte(&mut self) -> usize {
        self.1 += 1;
        self.0.get(self.1 - 1).copied().unwrap_or(0) as usize
    }
    fn word(&mut self) -> usize {
        self.byte() | self.byte() << 8
    }
    fn share(&mut self) -> f64 {
        self.word() as u16 as i16 as f64 / 16000.0
    }
    fn vec(&mut self) -> V3 {
        [self.share(), self.share(), self.share()]
    }
}

/// The piece standing on z = 0 around the origin, stretched to `size`.
pub fn mesh(a: &Asset, size: [f64; 3]) -> Mesh {
    let p = pack();
    let mut out = Mesh::default();
    let mut r = Read(p.solids, a.at);
    let full = |v: V3| [v[0] * size[0], v[1] * size[1], v[2] * size[2]];
    for _ in 0..r.word() {
        let (kind, mat) = (r.byte(), r.byte());
        let mat = p.materials.get(mat).copied().unwrap_or("white");
        if kind == 4 {
            let (n, t) = (r.word(), r.word());
            let pts: Vec<V3> = (0..n).map(|_| full(r.vec())).collect();
            for _ in 0..t {
                let mut one = || pts.get(if n > 255 { r.word() } else { r.byte() }).copied().unwrap_or_default();
                let (a, b, c) = (one(), one(), one());
                out.tri(mat, a, b, c);
            }
            continue;
        }
        let (c, x, y, z) = (full(r.vec()), full(r.vec()), full(r.vec()), full(r.vec()));
        let point = |u: f64, v: f64, w: f64| [0, 1, 2].map(|i| c[i] + x[i] * u + y[i] * v + z[i] * w);
        // The axes of a solid follow each other to the right in the pack: x, up, front.
        match kind {
            0 => {
                let k = |i: usize| point(if i & 1 > 0 { 1. } else { -1. }, if i & 2 > 0 { 1. } else { -1. }, if i & 4 > 0 { 1. } else { -1. });
                for f in [[1, 5, 7, 3], [4, 0, 2, 6], [6, 2, 3, 7], [0, 4, 5, 1], [5, 4, 6, 7], [0, 1, 3, 2]] {
                    out.quad(mat, k(f[0]), k(f[3]), k(f[2]), k(f[1]));
                }
            }
            1 => soft(&mut out, mat, r.byte() as f64 * 2.0, [x, y, z], &point),
            2 => {
                let (top, low, n) = (r.byte() as f64 / 255.0, r.byte() as f64 / 255.0, r.byte());
                let at = |i: usize, v: f64, k: f64| { let a = std::f64::consts::TAU * (i % n) as f64 / n as f64; point(a.sin() * k, v, a.cos() * k) };
                for i in 0..n {
                    if low > 0.01 { out.tri(mat, at(i, -1., low), at(i + 1, -1., low), at(i + 1, 1., top)); }
                    if top > 0.01 { out.tri(mat, at(i, -1., low), at(i + 1, 1., top), at(i, 1., top)); }
                }
                for i in 1..n - 1 {
                    if top > 0.01 { out.tri(mat, at(0, 1., top), at(i, 1., top), at(i + 1, 1., top)); }
                    if low > 0.01 { out.tri(mat, at(0, -1., low), at(i + 1, -1., low), at(i, -1., low)); }
                }
            }
            _ => {
                let (n, m) = (10, 6);
                let at = |i: usize, j: usize| {
                    let (a, b) = (std::f64::consts::TAU * (i % n) as f64 / n as f64, std::f64::consts::PI * j as f64 / m as f64);
                    point(a.sin() * b.sin(), -b.cos(), a.cos() * b.sin())
                };
                for j in 0..m {
                    for i in 0..n {
                        if j > 0 { out.tri(mat, at(i, j), at(i + 1, j), at(i + 1, j + 1)); }
                        if j + 1 < m { out.tri(mat, at(i, j), at(i + 1, j + 1), at(i, j + 1)); }
                    }
                }
            }
        }
    }
    out
}

/// A box whose edges and corners are cut off by `r` mm, as cushions are.
fn soft(out: &mut Mesh, mat: &str, r: f64, axes: [V3; 3], point: &dyn Fn(f64, f64, f64) -> V3) {
    let k = axes.map(|a| 1.0 - (r * 0.6 / dot(a, a).sqrt().max(1.0)).min(0.8));
    // A corner lies on three faces: `f` says on which this point is.
    let at = |s: [f64; 3], f: usize| {
        let v: [f64; 3] = std::array::from_fn(|i| if i == f { s[i] } else { s[i] * k[i] });
        point(v[0], v[1], v[2])
    };
    let mut quad = |a: V3, b: V3, c: V3, d: V3, away: V3| {
        let n = cross(sub(b, a), sub(c, a));
        if dot(n, away) >= 0.0 { out.quad(mat, a, b, c, d) } else { out.quad(mat, a, d, c, b) }
    };
    let o = point(0., 0., 0.);
    let mean = |l: &[V3]| sub([0, 1, 2].map(|i| l.iter().map(|p| p[i]).sum::<f64>() / l.len() as f64), o);
    let mut corners = vec![];
    for f in 0..3 {
        let (g, h) = ((f + 1) % 3, (f + 2) % 3);
        let pick = |a: f64, b: f64, c: f64| { let mut s = [0.0; 3]; s[f] = a; s[g] = b; s[h] = c; s };
        for a in [-1., 1.] {
            let q = [at(pick(a, -1., -1.), f), at(pick(a, 1., -1.), f), at(pick(a, 1., 1.), f), at(pick(a, -1., 1.), f)];
            quad(q[0], q[1], q[2], q[3], mean(&q));
            // The edge between this face and the next one.
            for b in [-1., 1.] {
                let q = [at(pick(a, b, -1.), f), at(pick(a, b, 1.), f), at(pick(a, b, 1.), g), at(pick(a, b, -1.), g)];
                quad(q[0], q[1], q[2], q[3], mean(&q));
            }
        }
    }
    for i in 0..8 {
        let s = [0, 1, 2].map(|b| if i >> b & 1 > 0 { 1. } else { -1. });
        corners.push([at(s, 0), at(s, 1), at(s, 2)]);
    }
    for c in corners {
        let n = cross(sub(c[1], c[0]), sub(c[2], c[0]));
        if dot(n, mean(&c)) >= 0.0 { out.tri(mat, c[0], c[1], c[2]) } else { out.tri(mat, c[0], c[2], c[1]) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn solids_close_and_turn_outwards() {
        // A box, a soft box and a cylinder with nothing else around them: their volumes say it all.
        let point = |u: f64, v: f64, w: f64| [u * 500., -w * 500., v * 500.];
        let mut m = Mesh::default();
        soft(&mut m, "white", 50.0, [[500., 0., 0.], [0., 0., 500.], [0., -500., 0.]], &point);
        assert!(m.volume() > 0.97e9 && m.volume() < 1e9, "{}", m.volume());
        let count = pieces().len();
        let out = pieces().iter().filter(|a| mesh(a, a.size).volume() > 0.0).count();
        assert!(count > 2000 && out as f64 > count as f64 * 0.97, "{out} of {count}");
    }
}
