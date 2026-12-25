//! Cutting solids: along a plane, and one out of another. Every piece keeps its material.
use crate::geom::*;
use crate::mesh::*;

const TINY: f64 = 0.01;

/// The part of a solid where n·p <= c, closed at the cut with the material `cap` (or its own).
pub fn half(m: &Mesh, n: V3, c: f64, cap: Option<&str>) -> Mesh {
    let n = norm(n);
    let side = |p: V3| dot(n, p) - c;
    let (lo, hi) = m.all().flatten().map(|p| side(*p)).fold((f64::MAX, f64::MIN), |r, v| (r.0.min(v), r.1.max(v)));
    if hi <= TINY {
        return m.clone();
    }
    let mut out = Mesh::default();
    if lo >= -TINY {
        return out;
    }
    let cross_at = |p: V3, q: V3| {
        let (a, b) = (side(p), side(q));
        let k = a / (a - b);
        [0, 1, 2].map(|i| p[i] + (q[i] - p[i]) * k)
    };
    // Axes in the plane, with n towards the viewer.
    let u = norm(cross(if n[2].abs() > 0.9 { [0., 1., 0.] } else { [0., 0., 1.] }, n));
    let v = cross(n, u);
    let flat = |p: V3| p2(dot(p, u), dot(p, v));
    let mut segs = vec![];
    for (mat, tris) in &m.tris {
        for t in tris {
            let mut keep: Vec<V3> = vec![];
            let mut cut: Vec<V3> = vec![];
            for i in 0..3 {
                let (p, q) = (t[i], t[(i + 1) % 3]);
                if side(p) <= 0.0 {
                    keep.push(p);
                }
                if (side(p) > 0.0) != (side(q) > 0.0) {
                    let x = cross_at(p, q);
                    keep.push(x);
                    cut.push(x);
                }
            }
            for i in 2..keep.len() {
                out.tri(mat, keep[0], keep[i - 1], keep[i]);
            }
            if cut.len() == 2 {
                segs.push((flat(cut[0]), flat(cut[1])));
            }
        }
    }
    for e in &m.edges {
        match (side(e[0]) <= 0.0, side(e[1]) <= 0.0) {
            (true, true) => out.edges.push(*e),
            (true, false) => out.edges.push([e[0], cross_at(e[0], e[1])]),
            (false, true) => out.edges.push([cross_at(e[0], e[1]), e[1]]),
            _ => {}
        }
    }
    let own = m.tris.keys().next().cloned().unwrap_or_default();
    let mat = cap.unwrap_or(&own);
    let place = |p: P2| [0, 1, 2].map(|i| u[i] * p.x + v[i] * p.y + n[i] * c);
    for (outer, holes) in nest(crate::views::chain(segs)) {
        for t in triangulate(&ccw(&outer), &holes) {
            out.tri(mat, place(t[0]), place(t[1]), place(t[2]));
        }
        for r in std::iter::once(&outer).chain(&holes) {
            (0..r.len()).for_each(|i| out.edge(place(r[i]), place(r[(i + 1) % r.len()])));
        }
    }
    out
}

/// Outlines with the holes that lie in them.
fn nest(loops: Vec<Vec<P2>>) -> Vec<(Vec<P2>, Vec<Vec<P2>>)> {
    let deep = |i: usize| loops.iter().enumerate().filter(|(k, l)| *k != i && area(l) > area(&loops[i]) && contains(l, loops[i][0].lerp(loops[i][1], 0.5))).map(|x| x.0).collect::<Vec<_>>();
    let around: Vec<Vec<usize>> = (0..loops.len()).map(deep).collect();
    (0..loops.len())
        .filter(|i| around[*i].len() % 2 == 0)
        .map(|i| (loops[i].clone(), (0..loops.len()).filter(|k| around[*k].len() == around[i].len() + 1 && around[*k].contains(&i)).map(|k| loops[k].clone()).collect()))
        .collect()
}

/// What of a solid lies in a box.
pub fn in_box(m: &Mesh, lo: V3, hi: V3, cap: Option<&str>) -> Mesh {
    let Some((a, b)) = m.bounds() else { return Mesh::default() };
    if (0..3).any(|k| a[k] > hi[k] || b[k] < lo[k]) {
        return Mesh::default();
    }
    let mut m = m.clone();
    for k in 0..3 {
        let mut n = [0.0; 3];
        n[k] = 1.0;
        m = half(&m, n, hi[k], cap);
        n[k] = -1.0;
        m = half(&m, n, -lo[k], cap);
    }
    m
}

#[derive(Clone)]
struct Face {
    p: Vec<V3>,
    n: V3,
    w: f64,
    m: u16,
}

#[derive(Default)]
struct Node {
    plane: Option<(V3, f64)>,
    front: Option<Box<Node>>,
    back: Option<Box<Node>>,
    faces: Vec<Face>,
}

/// Sorts a face by a plane: on it (same way, other way), before, behind.
fn part(f: Face, n: V3, w: f64, same: &mut Vec<Face>, other: &mut Vec<Face>, front: &mut Vec<Face>, back: &mut Vec<Face>) {
    let s: Vec<f64> = f.p.iter().map(|p| dot(n, *p) - w).collect();
    let (fore, behind) = (s.iter().any(|v| *v > TINY), s.iter().any(|v| *v < -TINY));
    match (fore, behind) {
        (false, false) => if dot(n, f.n) > 0.0 { same.push(f) } else { other.push(f) },
        (true, false) => front.push(f),
        (false, true) => back.push(f),
        _ => {
            let (mut a, mut b) = (vec![], vec![]);
            for i in 0..f.p.len() {
                let j = (i + 1) % f.p.len();
                if s[i] >= -TINY {
                    a.push(f.p[i]);
                }
                if s[i] <= TINY {
                    b.push(f.p[i]);
                }
                if s[i] > TINY && s[j] < -TINY || s[i] < -TINY && s[j] > TINY {
                    let k = s[i] / (s[i] - s[j]);
                    let x = [0, 1, 2].map(|c| f.p[i][c] + (f.p[j][c] - f.p[i][c]) * k);
                    a.push(x);
                    b.push(x);
                }
            }
            for (p, to) in [(a, front), (b, back)] {
                if p.len() > 2 {
                    to.push(Face { p, ..f.clone() });
                }
            }
        }
    }
}

impl Node {
    fn build(&mut self, faces: Vec<Face>) {
        // The plane in the middle of the list keeps the tree of a round solid from being a long chain.
        let Some(pick) = faces.get(faces.len() / 2) else { return };
        let (n, w) = *self.plane.get_or_insert((pick.n, pick.w));
        let (mut same, mut other, mut front, mut back) = (vec![], vec![], vec![], vec![]);
        faces.into_iter().for_each(|f| part(f, n, w, &mut same, &mut other, &mut front, &mut back));
        self.faces.append(&mut same);
        self.faces.append(&mut other);
        if !front.is_empty() {
            self.front.get_or_insert_default().build(front);
        }
        if !back.is_empty() {
            self.back.get_or_insert_default().build(back);
        }
    }
    /// Takes away what lies inside this solid.
    fn clip(&self, faces: Vec<Face>) -> Vec<Face> {
        let Some((n, w)) = self.plane else { return faces };
        let (mut same, mut other, mut front, mut back) = (vec![], vec![], vec![], vec![]);
        faces.into_iter().for_each(|f| part(f, n, w, &mut same, &mut other, &mut front, &mut back));
        front.append(&mut same);
        back.append(&mut other);
        let mut out = match &self.front { Some(k) => k.clip(front), None => front };
        if let Some(k) = &self.back {
            out.extend(k.clip(back));
        }
        out
    }
    fn clip_to(&mut self, o: &Node) {
        self.faces = o.clip(std::mem::take(&mut self.faces));
        self.front.iter_mut().chain(self.back.iter_mut()).for_each(|k| k.clip_to(o));
    }
    fn turn(&mut self) {
        self.faces.iter_mut().for_each(turned);
        if let Some(p) = &mut self.plane {
            *p = (p.0.map(|v| -v), -p.1);
        }
        std::mem::swap(&mut self.front, &mut self.back);
        self.front.iter_mut().chain(self.back.iter_mut()).for_each(|k| k.turn());
    }
    fn all(self, out: &mut Vec<Face>) {
        out.extend(self.faces);
        for k in [self.front, self.back].into_iter().flatten() {
            k.all(out);
        }
    }
}

fn turned(f: &mut Face) {
    f.p.reverse();
    f.n = f.n.map(|v| -v);
    f.w = -f.w;
}

/// `a` without `b`. The faces of the cut get the material `cap`, or that of `a`.
pub fn subtract(a: &Mesh, b: &Mesh, cap: Option<&str>) -> Mesh {
    let (Some(x), Some(y)) = (a.bounds(), b.bounds()) else { return a.clone() };
    if (0..3).any(|k| x.0[k] >= y.1[k] - TINY || y.0[k] >= x.1[k] - TINY) {
        return a.clone();
    }
    let mut mats: Vec<String> = a.tris.keys().cloned().collect();
    let own = mats.first().cloned().unwrap_or_default();
    let cap = cap.unwrap_or(&own).to_string();
    let k = mats.iter().position(|m| *m == cap).unwrap_or_else(|| {
        mats.push(cap);
        mats.len() - 1
    }) as u16;
    let face = |t: &[V3; 3], m: u16| {
        let n = norm(cross(sub(t[1], t[0]), sub(t[2], t[0])));
        Face { p: t.to_vec(), n, w: dot(n, t[0]), m }
    };
    // Faces far from the other solid stay as they are.
    let near = |t: &[V3; 3]| (0..3).all(|c| t.iter().any(|p| p[c] >= y.0[c] - 1.0) && t.iter().any(|p| p[c] <= y.1[c] + 1.0));
    let mut out = Mesh::default();
    let mut fa = vec![];
    for (i, (m, tris)) in a.tris.iter().enumerate() {
        for t in tris {
            if near(t) { fa.push(face(t, i as u16)) } else { out.tri(m, t[0], t[1], t[2]) }
        }
    }
    let all_a: Vec<Face> = a.all().map(|t| face(t, 0)).collect();
    let mut nb = Node::default();
    nb.build(b.all().map(|t| face(t, k)).collect());
    // Turned round while it is clipped: faces that lie on each other go away then.
    fa.iter_mut().for_each(turned);
    let mut kept = nb.clip(fa);
    kept.iter_mut().for_each(turned);
    let mut na = Node::default();
    na.build(all_a);
    // What of b lies in a, turned round. `clip` drops the inside, so clip against the turned a.
    na.turn();
    let mut inner = Node::default();
    inner.build(b.all().map(|t| face(t, k)).collect());
    inner.clip_to(&na);
    let mut fb = vec![];
    inner.all(&mut fb);
    fb.iter_mut().for_each(turned);
    let fb = na.clip(fb);
    for f in kept.iter().chain(&fb) {
        for i in 2..f.p.len() {
            out.tri(&mats[f.m as usize], f.p[0], f.p[i - 1], f.p[i]);
        }
    }
    out.edges = outlines(&out);
    out
}

/// The lines of a solid whose triangles do not meet corner to corner: edges with no face running on beside them.
pub fn outlines(m: &Mesh) -> Vec<[V3; 2]> {
    let tris: Vec<([V3; 3], V3)> = m.all().map(|t| (*t, norm(cross(sub(t[1], t[0]), sub(t[2], t[0]))))).collect();
    if tris.len() > 4000 {
        let mut m = Mesh { edges: vec![], ..m.clone() };
        m.sharp_edges();
        return m.edges;
    }
    let mut out: Vec<[V3; 2]> = vec![];
    let mut seen = std::collections::HashSet::new();
    let key = |p: V3| p.map(|v| (v * 2.0).round() as i64);
    for (i, (t, n)) in tris.iter().enumerate() {
        for e in 0..3 {
            let (p, q) = (t[e], t[(e + 1) % 3]);
            let d = sub(q, p);
            let l = dot(d, d).sqrt();
            if l < 0.5 {
                continue;
            }
            let away = norm(cross(d, *n));
            // Broken where corners of other faces lie on the edge.
            let mut at: Vec<f64> = vec![0.0, 1.0];
            for (o, _) in &tris {
                for c in o {
                    let k = dot(sub(*c, p), d) / (l * l);
                    if k > 1e-6 && k < 1.0 - 1e-6 {
                        let r = sub(*c, [0, 1, 2].map(|i| p[i] + d[i] * k));
                        if dot(r, r) < 0.01 {
                            at.push(k);
                        }
                    }
                }
            }
            at.sort_by(f64::total_cmp);
            for w in at.windows(2).filter(|w| (w[1] - w[0]) * l > 0.5) {
                let mid = (w[0] + w[1]) / 2.0;
                let x = [0, 1, 2].map(|i| p[i] + d[i] * mid + away[i] * 0.3);
                let goes_on = tris.iter().enumerate().any(|(j, (o, k))| {
                    j != i && dot(*n, *k) > 0.9 && dot(*k, sub(x, o[0])).abs() < 0.35 && (0..3).all(|c| dot(*k, cross(sub(o[(c + 1) % 3], o[c]), sub(x, o[c]))) > -0.2 * dot(sub(o[(c + 1) % 3], o[c]), sub(o[(c + 1) % 3], o[c])).sqrt())
                });
                let (a, b) = ([0, 1, 2].map(|i| p[i] + d[i] * w[0]), [0, 1, 2].map(|i| p[i] + d[i] * w[1]));
                let id = if key(a) < key(b) { (key(a), key(b)) } else { (key(b), key(a)) };
                if !goes_on && seen.insert(id) {
                    out.push([a, b]);
                }
            }
        }
    }
    straight(out)
}

/// Joins pieces of a line that run on into each other.
fn straight(list: Vec<[V3; 2]>) -> Vec<[V3; 2]> {
    let key = |p: V3| p.map(|v| (v * 2.0).round() as i64);
    let mut at: std::collections::HashMap<[i64; 3], Vec<usize>> = Default::default();
    for (i, e) in list.iter().enumerate() {
        e.iter().for_each(|p| at.entry(key(*p)).or_default().push(i));
    }
    let mut used = vec![false; list.len()];
    let mut out = vec![];
    for i in 0..list.len() {
        if std::mem::replace(&mut used[i], true) {
            continue;
        }
        let mut e = list[i];
        for side in [1, 0] {
            loop {
                let way = norm(sub(e[side], e[1 - side]));
                let next = at[&key(e[side])].iter().copied().filter(|k| !used[*k]).find_map(|k| {
                    let far = if key(list[k][0]) == key(e[side]) { list[k][1] } else { list[k][0] };
                    (dot(way, norm(sub(far, e[side]))) > 1.0 - 1e-9).then_some((k, far))
                });
                let Some((k, far)) = next else { break };
                used[k] = true;
                e[side] = far;
            }
        }
        out.push(e);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cube(c: P2, s: f64, z: f64) -> Mesh {
        let mut m = Mesh::default();
        m.block("a", c, [s, s, s], z, 0.0);
        m
    }

    #[test]
    fn solids_are_cut_and_closed() {
        let m = cube(p2(0., 0.), 100., 0.);
        assert!((half(&m, [0., 0., 1.], 30., None).volume() - 300_000.).abs() < 1.);
        assert!((half(&m, [1., 0., 1.], 50. / 2f64.sqrt(), None).volume() - 500_000.).abs() < 1.);
        assert_eq!(half(&m, [0., 0., 1.], -5., None).count(), 0);
        // A tube stays a tube: the cut has a hole.
        let mut tube = Mesh::default();
        tube.slab("a", &rect(p2(0., 0.), 100., 100., 0.), &[rect(p2(0., 0.), 50., 50., 0.)], |_| 0., |_| 100.);
        assert!((half(&tube, [0., 0., 1.], 40., None).volume() - 300_000.).abs() < 1.);
        assert!((in_box(&m, [0., 0., 0.], [200., 200., 50.], None).volume() - 125_000.).abs() < 1.);
    }

    #[test]
    fn one_solid_comes_out_of_another() {
        let a = cube(p2(0., 0.), 100., 0.);
        let corner = subtract(&a, &cube(p2(50., 50.), 100., 50.), None);
        assert!((corner.volume() - 875_000.).abs() < 1., "{}", corner.volume());
        // An L shaped notch at a corner: 12 edges of a box and 9 more, none across a face.
        assert_eq!(corner.edges.len(), 21);
        let mut post = Mesh::default();
        post.prism("b", &circle(p2(0., 0.), 20., 24), -10., 110.);
        let holed = subtract(&a, &post, Some("steel"));
        assert!((holed.volume() - 100. * (10_000. - area(&circle(p2(0., 0.), 20., 24)))).abs() < 5., "{}", holed.volume());
        assert!(holed.tris.contains_key("steel"));
        assert_eq!(subtract(&a, &cube(p2(500., 0.), 100., 0.), None).count(), a.count());
        assert_eq!(subtract(&a, &cube(p2(0., 0.), 200., -50.), None).count(), 0);
    }
}
