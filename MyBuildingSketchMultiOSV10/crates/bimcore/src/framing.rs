//! Beam systems and trusses: one element that lays out its own members.
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Part {
    /// Carries the floor above it.
    Top,
    Web,
}

pub struct Bar {
    pub a: V3,
    pub b: V3,
    pub part: Part,
}

/// The pieces of the line p + t·u that lie inside an outline and outside its holes.
fn inside(outer: &[P2], holes: &[Vec<P2>], p: P2, u: P2) -> Vec<(P2, P2)> {
    let mut t: Vec<f64> = vec![];
    for r in std::iter::once(outer).chain(holes.iter().map(Vec::as_slice)) {
        for i in 0..r.len() {
            let (a, b) = (r[i], r[(i + 1) % r.len()]);
            let (sa, sb) = (u.cross(a - p), u.cross(b - p));
            if (sa > 0.0) != (sb > 0.0) {
                t.push((a.lerp(b, sa / (sa - sb)) - p).dot(u));
            }
        }
    }
    t.sort_by(f64::total_cmp);
    t.chunks(2).filter(|c| c.len() == 2 && c[1] - c[0] > 100.0).map(|c| (p + u * c[0], p + u * c[1])).collect()
}

/// The axis lines of the members, at the height of the middle of the top ones' upper face.
pub fn bars(d: &Doc, e: &Elem) -> Vec<Bar> {
    let base = d.base(e);
    let mut out = vec![];
    match e.cat.as_str() {
        // Joists run across the first edge of the outline, turned by `dir`, `gap` apart.
        "joists" if e.path.len() > 2 => {
            let u = (e.path[1] - e.path[0]).unit().left().rotated(d.num(e, "dir").to_radians());
            let n = u.left();
            let all: Vec<f64> = e.path.iter().map(|p| p.dot(n)).collect();
            let (lo, hi) = (all.iter().copied().fold(f64::MAX, f64::min), all.iter().copied().fold(f64::MIN, f64::max));
            // `count` says how many; otherwise as many as keep the gap.
            let gap = d.num(e, "gap").max(150.0);
            let k = match d.num(e, "count").round() as usize { 0 => ((hi - lo) / gap).ceil().max(1.0) as usize - 1, c => c }.min(500);
            for i in 1..=k {
                let c = lo + (hi - lo) * i as f64 / (k + 1) as f64;
                for (a, b) in inside(&e.path, &e.holes, n * c, u) {
                    out.push(Bar { a: at(a, base), b: at(b, base), part: Part::Top });
                }
            }
        }
        // shape: pratt, howe, warren or vierendeel; `peak` raises the middle of the top chord.
        "truss" if e.path.len() > 1 => {
            let (a, b) = (e.path[0], e.path[1]);
            let l = a.dist(b);
            let mut n = (l / d.num(e, "panel").max(300.0)).round().clamp(2.0, 60.0) as usize;
            n += n % 2;
            let (dp, peak) = (d.num(e, "depth").max(200.0), d.num(e, "peak").max(0.0));
            let top = |i: usize| at(a.lerp(b, i as f64 / n as f64), base + peak * (1.0 - (2.0 * i as f64 / n as f64 - 1.0).abs()));
            let low = |i: usize| at(a.lerp(b, i as f64 / n as f64), base - dp);
            let mut put = |a, b, part| out.push(Bar { a, b, part });
            for i in 0..n {
                put(top(i), top(i + 1), Part::Top);
                put(low(i), low(i + 1), Part::Web);
            }
            let shape = d.text(e, "shape");
            for i in 0..=n {
                if shape != "warren" || i == 0 || i == n {
                    put(low(i), top(i), Part::Web);
                }
            }
            for i in 0..n {
                let left = i < n / 2;
                match shape {
                    "vierendeel" => {}
                    // Diagonals fall towards the middle, or rise towards it.
                    "howe" => if left { put(low(i), top(i + 1), Part::Web) } else { put(top(i), low(i + 1), Part::Web) },
                    "warren" => if i % 2 == 0 { put(low(i), top(i + 1), Part::Web) } else { put(top(i), low(i + 1), Part::Web) },
                    _ => if left { put(top(i), low(i + 1), Part::Web) } else { put(low(i), top(i + 1), Part::Web) },
                }
            }
        }
        _ => {}
    }
    out
}

pub fn solid(d: &Doc, e: &Elem) -> Mesh {
    let mut m = Mesh::default();
    let mat = Some(d.text(e, "material")).filter(|m| !m.is_empty()).unwrap_or("steel").to_string();
    let w = d.num(e, "width").max(10.0);
    let truss = e.cat == "truss";
    let dp = if truss { w } else { d.num(e, "depth").max(10.0) };
    for b in bars(d, e) {
        // Webs are lighter than chords; joists hang below their line.
        let k = if truss && b.part == Part::Web && (b.a[2] - b.b[2]).abs() > 1.0 { 0.7 } else { 1.0 };
        let shape = if truss { d.text(e, "section") } else { d.text(e, "shape") };
        let drop = |p: V3| if truss { p } else { [p[0], p[1], p[2] - dp / 2.0] };
        m.sweep(&mat, &crate::build::profile(shape, w * k, dp * k), drop(b.a), drop(b.b));
    }
    m
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn systems_lay_out_their_members() {
        let mut d = Doc::default();
        let l = [(0., 0.), (12000., 0.), (12000., 6000.), (6000., 6000.), (6000., 9000.), (0., 9000.)].map(|p| p2(p.0, p.1)).to_vec();
        let i = d.add(Elem { cat: "joists".into(), ty: "js-steel".into(), level: 1, path: l, p: json!({"gap": 2400}).as_object().unwrap().clone(), ..Default::default() });
        let b = bars(&d, &d.elems[&i]);
        assert_eq!(b.len(), 4);
        // Across an L shape they are longer where it is deeper.
        let len = |b: &Bar| (b.a[1] - b.b[1]).abs().round();
        assert_eq!(b.iter().filter(|b| len(b) == 9000.).count(), 2, "{:?}", b.iter().map(len).collect::<Vec<_>>());
        let t = d.add(Elem { cat: "truss".into(), ty: "ts-pratt".into(), level: 1, path: vec![p2(0., 0.), p2(18000., 0.)], p: json!({"panel": 3000}).as_object().unwrap().clone(), ..Default::default() });
        // Six bays: 12 pieces of chord, 7 posts, 6 diagonals.
        assert_eq!(bars(&d, &d.elems[&t]).len(), 25);
        assert!(solid(&d, &d.elems[&t]).volume() > 0.);
    }
}
