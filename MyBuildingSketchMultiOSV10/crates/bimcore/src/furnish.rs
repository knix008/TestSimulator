//! The third part of the library: families of pieces written down in `furnish.txt`, each with its
//! sizes. A family says once how the piece is put together; every size below it is a piece.
//!
//! ```text
//! # group
//! @name recipe                         a recipe other families may use
//! = id;Korean;English;lift;recipe      a family ($a $b $c are materials, $n a number)
//! w d h;a,b,c;n;Korean word;English word   one size of it; the words stand before the name
//! ```
//!
//! A recipe is a list of parts, `shape material x y z w d h`, in shares of the size: x to the right,
//! y to the back, both from the middle, z from the floor to the bottom of the part. After them may
//! stand `*n,span` (n times across the width), `^n,span` (across the depth), `%n,span` (upwards),
//! `/angle` (its top leaning back) and `~angle` (its top leaning to the right).
use crate::assets::Asset;
use crate::geom::*;
use crate::mesh::{Mesh, V3};
use std::collections::HashMap;
use std::f64::consts::{PI, TAU};
use std::sync::OnceLock;

const TEXT: &str = include_str!("furnish.txt");

pub fn pieces() -> &'static [Asset] {
    static ALL: OnceLock<Vec<Asset>> = OnceLock::new();
    ALL.get_or_init(read)
}

fn keep(s: String) -> &'static str {
    Box::leak(s.into_boxed_str())
}

fn read() -> Vec<Asset> {
    let mut group = "";
    let mut shapes: HashMap<&str, String> = HashMap::new();
    let mut family: Vec<&'static str> = vec![];
    let mut recipe = String::new();
    let mut n = 0;
    let mut out = vec![];
    for line in TEXT.lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with("//")) {
        if let Some(g) = line.strip_prefix("# ") {
            group = g;
        } else if let Some(s) = line.strip_prefix('@') {
            let (name, r) = s.split_once(' ').unwrap_or((s, ""));
            shapes.insert(name, r.into());
        } else if let Some(f) = line.strip_prefix("= ") {
            family = f.splitn(5, ';').collect();
            n = 0;
            // Named recipes stand in for themselves.
            recipe = family[4].split(';').map(|p| p.trim().strip_prefix('@').and_then(|k| shapes.get(k)).cloned().unwrap_or_else(|| p.trim().into())).collect::<Vec<_>>().join(";");
        } else {
            n += 1;
            let f: Vec<&str> = line.split(';').map(str::trim).collect();
            let get = |i: usize| f.get(i).copied().unwrap_or("");
            let size: Vec<f64> = f[0].split_whitespace().filter_map(|v| v.parse().ok()).collect();
            let mats: Vec<&str> = get(1).split(',').collect();
            let mat = |i: usize| mats.get(i).copied().filter(|m| !m.is_empty()).unwrap_or(mats[0]);
            let hangs = family[3] != "0";
            let flat = size[1] <= 250.;
            let own = recipe.replace("$a", mat(0)).replace("$b", mat(1)).replace("$c", mat(2)).replace("$n", if get(2).is_empty() { "1" } else { get(2) });
            let name = |word: &str, name: &str| {
                // Without words of its own the measures tell a size from the next.
                if word.is_empty() { format!("{name} {}×{}", size[0], if hangs || flat { size[2] } else { size[1] }) } else { format!("{word} {name}") }
            };
            // Lamps on a desk and the like count: the size of a piece is that of all of it.
            let whole = build(&own, [size[0], size[1], size[2]]).bounds().map_or([size[0], size[1], size[2]], |(lo, hi)| [0, 1, 2].map(|i| (hi[i] - lo[i]).round().max(1.)));
            out.push(Asset { id: keep(format!("{}-{n}", family[0])), group, ko: keep(name(get(3), family[1])), en: keep(sentence(&name(get(4), family[2]))), size: whole, lift: family[3].parse().unwrap_or(0.), recipe: keep(own), tags: "", at: 0, rich: true });
        }
    }
    out
}

/// A capital at the beginning only, but for words that keep theirs.
fn sentence(s: &str) -> String {
    let mut c = s.chars();
    c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
}

/// The piece standing on z = 0 around the origin, just as large as `size`.
pub fn mesh(recipe: &str, size: [f64; 3]) -> Mesh {
    let mut m = build(recipe, size);
    if let Some((lo, hi)) = m.bounds() {
        let k: V3 = [0, 1, 2].map(|i| size[i] / (hi[i] - lo[i]).max(1e-6));
        m.map(|p| [(p[0] - (lo[0] + hi[0]) / 2.) * k[0], (p[1] - (lo[1] + hi[1]) / 2.) * k[1], (p[2] - lo[2]) * k[2]]);
    }
    m
}

/// The solids of a recipe one after the other.
fn build(recipe: &str, size: [f64; 3]) -> Mesh {
    let mut out = Mesh::default();
    for part in recipe.split(';') {
        let mut words = part.split_whitespace();
        let (Some(shape), Some(mat)) = (words.next(), words.next()) else { continue };
        let mut v: Vec<f64> = vec![];
        let (mut many, mut lean, mut roll) = ([(1usize, 0.0); 3], 0.0f64, 0.0f64);
        for w in words {
            let pair = |s: &str| { let (a, b) = s.split_once(',').unwrap_or((s, "0")); (a.parse().unwrap_or(1), b.parse().unwrap_or(0.)) };
            match w.as_bytes()[0] {
                b'*' => many[0] = pair(&w[1..]),
                b'^' => many[1] = pair(&w[1..]),
                b'%' => many[2] = pair(&w[1..]),
                b'/' => lean = w[1..].parse().unwrap_or(0.),
                b'~' => roll = w[1..].parse().unwrap_or(0.),
                _ => v.push(w.parse().unwrap_or(0.)),
            }
        }
        if v.len() < 6 { continue; }
        let whole = [v[3] * size[0], v[4] * size[1], v[5] * size[2]];
        let one = solid(shape, mat, whole, size);
        let step = |k: usize, i: usize| {
            let (n, span) = many[k];
            if n < 2 { return 0.; }
            let u = i as f64 / (n - 1) as f64;
            span * size[k] * if k == 2 { u } else { u - 0.5 }
        };
        for i in 0..many[0].0 { for j in 0..many[1].0 { for k in 0..many[2].0 {
            let at = [v[0] * size[0] + step(0, i), v[1] * size[1] + step(1, j), v[2] * size[2] + step(2, k)];
            let mut m = one.clone();
            let (s, c) = lean.to_radians().sin_cos();
            let (rs, rc) = roll.to_radians().sin_cos();
            m.map(|p| {
                let p = [p[0], p[1] * c + p[2] * s, p[2] * c - p[1] * s];
                let p = [p[0] * rc + p[2] * rs, p[1], p[2] * rc - p[0] * rs];
                [p[0] + at[0], p[1] + at[1], p[2] + at[2]]
            });
            out.add(m);
        } } }
    }
    out
}

/// A solid around the origin, standing on z = 0.
///
/// b box, l four legs, c cylinder, x and y cylinders lying along the width and the depth, k cone,
/// t and v narrower above and below, s ball, d half a ball, r and o rings standing and lying,
/// g gable, w wedge rising to the back, h half a cylinder along the width, open below.
fn solid(shape: &str, mat: &str, [w, d, h]: V3, size: V3) -> Mesh {
    let mut m = Mesh::default();
    let sides = |r: f64| if r < 40. { 8 } else if r < 200. { 12 } else { 20 };
    // A body between two outlines with as many corners.
    let mut between = |low: &[V3], top: &[V3]| {
        let n = low.len();
        for i in 0..n { let j = (i + 1) % n; m.quad(mat, low[i], low[j], top[j], top[i]); }
        for i in 1..n - 1 { m.tri(mat, low[0], low[i + 1], low[i]); m.tri(mat, top[0], top[i], top[i + 1]); }
    };
    let oval = |k: f64, z: f64| { let n = sides(w.max(d) / 2.); (0..n).map(|i| { let a = TAU * i as f64 / n as f64; [a.cos() * w / 2. * k, a.sin() * d / 2. * k, z] }).collect::<Vec<V3>>() };
    let square = |k: f64, z: f64| [[-1., -1.], [1., -1.], [1., 1.], [-1., 1.]].map(|[x, y]: [f64; 2]| [x * w / 2. * k, y * d / 2. * k, z]);
    match shape {
        "c" => between(&oval(1., 0.), &oval(1., h)),
        "k" => between(&oval(1., 0.), &oval(0.03, h)),
        "t" => between(&oval(1., 0.), &oval(0.62, h)),
        "v" => between(&oval(0.62, 0.), &oval(1., h)),
        "p" => between(&square(1., 0.), &square(0.6, h)),
        "q" => between(&square(0.7, 0.), &square(1., h)),
        "x" => { let n = sides(d.max(h) / 2.); let ring = |x: f64| (0..n).map(|i| { let a = TAU * i as f64 / n as f64; [x, a.cos() * d / 2., h / 2. + a.sin() * h / 2.] }).collect::<Vec<V3>>(); between(&ring(-w / 2.), &ring(w / 2.)) }
        "y" => { let n = sides(w.max(h) / 2.); let ring = |y: f64| (0..n).map(|i| { let a = -TAU * i as f64 / n as f64; [a.cos() * w / 2., y, h / 2. + a.sin() * h / 2.] }).collect::<Vec<V3>>(); between(&ring(-d / 2.), &ring(d / 2.)) }
        "g" => { let ring = |y: f64| vec![[-w / 2., y, 0.], [0., y, h], [w / 2., y, 0.]]; between(&ring(-d / 2.), &ring(d / 2.)) }
        "w" => { let ring = |x: f64| vec![[x, -d / 2., 0.], [x, d / 2., 0.], [x, d / 2., h]]; between(&ring(-w / 2.), &ring(w / 2.)) }
        "h" => { let ring = |x: f64| (0..=10).map(|i| { let a = PI * i as f64 / 10.; [x, a.cos() * d / 2., a.sin() * h] }).collect::<Vec<V3>>(); between(&ring(-w / 2.), &ring(w / 2.)) }
        "s" | "d" => {
            let n = sides(w.max(d) / 2.).min(14);
            let rings = if shape == "s" { 8 } else { 5 };
            let ring = |i: usize| { let a = if shape == "s" { PI * i as f64 / rings as f64 } else { PI / 2. * (1. + i as f64 / rings as f64) }; let z = if shape == "s" { h / 2. * (1. - a.cos()) } else { -h * a.cos() }; (0..n).map(|k| { let b = TAU * k as f64 / n as f64; [b.cos() * a.sin() * w / 2., b.sin() * a.sin() * d / 2., z] }).collect::<Vec<V3>>() };
            for i in 0..rings {
                let (p, q) = (ring(i), ring(i + 1));
                for k in 0..n {
                    let j = (k + 1) % n;
                    if i > 0 || shape == "d" { m.tri(mat, p[k], p[j], q[j]); }
                    if i + 1 < rings { m.tri(mat, p[k], q[j], q[k]); }
                }
            }
            if shape == "d" { let p = ring(0); for k in 1..n - 1 { m.tri(mat, p[0], p[k + 1], p[k]); } }
        }
        "r" | "o" => {
            // A ring standing upright faces the front; its thickness is its depth.
            let (n, k) = (20, 6);
            let t = if shape == "r" { d } else { h };
            let (a, b) = (w / 2. - t / 2., if shape == "r" { h } else { d } / 2. - t / 2.);
            let at = |i: usize, j: usize| {
                let (u, v) = (TAU * (i % n) as f64 / n as f64, TAU * (j % k) as f64 / k as f64);
                let (e, f) = (v.cos() * t / 2., v.sin() * t / 2.);
                let (x, y) = (u.cos() * (a + e), u.sin() * (b + e));
                if shape == "r" { [x, -f, y + h / 2.] } else { [x, y, f + h / 2.] }
            };
            for i in 0..n { for j in 0..k { m.quad(mat, at(i, j), at(i + 1, j), at(i + 1, j + 1), at(i, j + 1)); } }
        }
        "l" => {
            let t = (size[0].min(size[1]) * 0.08).clamp(16., 60.);
            for (sx, sy) in [(-1., -1.), (1., -1.), (1., 1.), (-1., 1.)] { m.prism(mat, &rect(p2(sx * (w - t) / 2., sy * (d - t) / 2.), t, t, 0.), 0., h); }
        }
        _ => m.prism(mat, &rect(p2(0., 0.), w, d, 0.), 0., h),
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_shape_is_closed_and_turns_outwards() {
        for s in ["b", "c", "k", "t", "v", "p", "q", "x", "y", "g", "w", "h", "s", "d", "r", "o", "l"] {
            let v = solid(s, "steel", [1000., 1000., if s == "o" { 100. } else { 1000. }], [1000.; 3]);
            let v = if s == "r" { solid(s, "steel", [1000., 100., 1000.], [1000.; 3]) } else { v };
            assert!(v.volume() > 1e6, "{s}: {}", v.volume());
            // Moving a closed body does not change what the signed volume says.
            let mut far = v.clone();
            far.map(|p| [p[0] + 9000., p[1] - 7000., p[2] + 5000.]);
            assert!((far.volume() - v.volume()).abs() < v.volume() * 0.01, "{s} is open");
        }
    }

    #[test]
    fn every_group_has_a_hundred_pieces_and_no_name_twice() {
        let mut n: HashMap<&str, usize> = HashMap::new();
        let mut twice = vec![];
        let old: std::collections::HashSet<(&str, &str)> = crate::assets::all().filter(|a| !a.rich).flat_map(|a| [(a.group, a.ko), (a.group, a.en)]).collect();
        let mut new = std::collections::HashSet::new();
        for a in crate::assets::all() { *n.entry(a.group).or_default() += 1; }
        for a in pieces() { for x in [a.ko, a.en] { if old.contains(&(a.group, x)) || !new.insert((a.group, x)) { twice.push(format!("{} {x}", a.group)); } } }
        assert!(twice.is_empty(), "{twice:#?}");
        let few: Vec<_> = crate::assets::GROUPS.iter().map(|g| (g.0, n.get(g.0).copied().unwrap_or(0))).filter(|g| g.1 < 100).collect();
        assert!(few.is_empty(), "{few:?}");
        // Two pieces of one group never look alike: another recipe, or another size.
        let mut looks = std::collections::HashSet::new();
        for a in pieces() { assert!(looks.insert((a.group, a.recipe, a.size.map(|v| v as i64))), "{} is there already", a.id); }
    }
}
