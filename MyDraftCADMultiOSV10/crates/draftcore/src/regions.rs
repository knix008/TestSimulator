//! Areas of a drawing: the curves are cut where they meet, every closed area between them is found,
//! and those that count as material are joined. Arcs stay arcs.
use crate::geom::{inside, meet, norm, Bounds, Curve, P};
use crate::model::{chain_to_poly, flat_chain, Shape};
use std::f64::consts::TAU;

/// Which areas are material.
pub enum Which<'a> {
    /// Everything that is closed round.
    All,
    /// The areas around these points; what stands free within is spared.
    At(&'a [P]),
    /// Where this says yes.
    Where(&'a dyn Fn(P) -> bool),
}

struct Way {
    from: usize,
    to: usize,
    curve: Curve,
}
pub struct Face {
    /// Positive: the inside of an area. Negative: what lies around a group of lines.
    pub area: f64,
    pub flat: Vec<P>,
    ways: Vec<usize>,
    /// Of what lies around a group: the area it stands in.
    parent: Option<usize>,
}
/// Lines cut at their crossings, and the areas between them.
pub struct Net {
    ways: Vec<Way>,
    pub faces: Vec<Face>,
    of: Vec<usize>,
    size: f64,
}

/// The parameters of the ends of `b` on `a` where the two run along each other.
fn along(a: &Curve, b: &Curve, slack: f64) -> Vec<f64> {
    let same = match (a, b) {
        (Curve::Line(p, q), Curve::Line(r, s)) => {
            let u = (*q - *p).unit();
            (*r - *p).cross(u).abs() < slack && (*s - *p).cross(u).abs() < slack
        }
        (Curve::Arc(c, r, ..), Curve::Arc(d, s, ..)) => c.dist(*d) < slack && (r - s).abs() < slack,
        _ => false,
    };
    if !same { return vec![] }
    [b.start(), b.end()].into_iter().filter(|p| a.distance(*p) < slack * 2.0).map(|p| a.nearest(p)).collect()
}

impl Net {
    pub fn new(curves: &[Curve]) -> Net {
        let mut all = Bounds::default();
        curves.iter().for_each(|c| all.join(&c.bounds()));
        let size = if all.empty() { 1.0 } else { all.size().len().max(1e-6) };
        let near = (size * 1e-8).max(1e-7);
        let snap = (size * 1e-7).max(1e-6);
        let boxes: Vec<Bounds> = curves.iter().map(|c| c.bounds().grown(snap)).collect();
        let mut cuts: Vec<Vec<f64>> = curves.iter().map(|c| if c.closed() { vec![0.0, 0.5, 1.0] } else { vec![0.0, 1.0] }).collect();
        for i in 0..curves.len() {
            for j in i + 1..curves.len() {
                if !boxes[i].touches(&boxes[j]) { continue }
                for (_, t, u) in meet(&curves[i], &curves[j]) { cuts[i].push(t); cuts[j].push(u) }
                cuts[i].extend(along(&curves[i], &curves[j], near * 10.0));
                cuts[j].extend(along(&curves[j], &curves[i], near * 10.0));
                // An end that all but touches the other line.
                for (a, b) in [(i, j), (j, i)] {
                    for p in [curves[b].start(), curves[b].end()] { if boxes[a].holds(p) && curves[a].distance(p) < snap { cuts[a].push(curves[a].nearest(p)) } }
                }
            }
        }
        let mut nodes: Vec<P> = vec![];
        let mut node = |q: P| nodes.iter().position(|n| n.dist(q) < snap * 3.0).unwrap_or_else(|| { nodes.push(q); nodes.len() - 1 });
        let mut ways: Vec<Way> = vec![];
        for (c, t) in curves.iter().zip(&mut cuts) {
            t.sort_by(f64::total_cmp);
            let mut from = t[0];
            for &to in &t[1..] {
                let s = c.sub(from, to);
                if to - from < 1e-12 { continue }
                from = to;
                let (a, b) = (node(s.start()), node(s.end()));
                if a == b && s.length() < snap * 12.0 { continue }
                let mid = s.at(0.5);
                // Two lines on top of each other are one.
                if ways.iter().any(|w| (w.from == a && w.to == b || w.from == b && w.to == a) && w.curve.at(0.5).dist(mid) < snap * 4.0) { continue }
                ways.push(Way { from: a, to: b, curve: s.clone() });
                ways.push(Way { from: b, to: a, curve: s.reversed() });
            }
        }
        // Loose ends lead nowhere.
        loop {
            let n = ways.len();
            let mut degree = vec![0; nodes.len()];
            ways.iter().for_each(|w| degree[w.from] += 1);
            ways.retain(|w| degree[w.from] > 1 && degree[w.to] > 1);
            if ways.len() == n { break }
        }
        let mut net = Net { of: vec![0; ways.len()], ways, faces: vec![], size };
        let every = vec![true; net.ways.len()];
        for face in net.walks(&every) {
            let chain: Vec<Curve> = face.iter().map(|w| net.ways[*w].curve.clone()).collect();
            for w in &face { net.of[*w] = net.faces.len() }
            net.faces.push(Face { area: chain.iter().map(Curve::swept).sum(), flat: flat_chain(&chain, size * 1e-5), ways: face, parent: None });
        }
        for i in 0..net.faces.len() {
            if net.faces[i].area < 0.0 {
                let p = net.within(&net.faces[i]);
                net.faces[i].parent = net.face_at(p);
            }
        }
        net
    }
    /// Rounds along the ways that are `on`; at each node the next one clockwise.
    fn walks(&self, on: &[bool]) -> Vec<Vec<usize>> {
        let lean = |c: &Curve, end: bool| {
            let t = (1e-3f64).max(1e-4 * self.size.min(1.0) / c.length().max(1e-9)).min(0.3);
            if end { (c.at(1.0 - t) - c.end()).angle() } else { (c.at(t) - c.start()).angle() }
        };
        let mut leave: std::collections::HashMap<usize, Vec<usize>> = std::collections::HashMap::new();
        for (i, w) in self.ways.iter().enumerate() { if on[i] { leave.entry(w.from).or_default().push(i) } }
        let mut used = vec![false; self.ways.len()];
        let mut out = vec![];
        for i in 0..self.ways.len() {
            if used[i] || !on[i] { continue }
            let (mut at, mut round) = (i, vec![]);
            while !used[at] {
                used[at] = true;
                round.push(at);
                let back = lean(&self.ways[at].curve, true);
                let turn = |k: usize| { let d = norm(back - lean(&self.ways[k].curve, false)); if d < 1e-9 { TAU } else { d } };
                match leave.get(&self.ways[at].to).into_iter().flatten().filter(|k| **k != at ^ 1 && !(used[**k] && **k != i)).min_by(|a, b| turn(**a).total_cmp(&turn(**b))) { Some(n) => at = *n, None => break }
            }
            out.push(round);
        }
        out
    }
    /// A place just left of a way.
    fn beside(&self, w: usize) -> P {
        let c = &self.ways[w].curve;
        let l = c.length();
        let d = (l * 1e-3).max(self.size * 5e-5).min(l * 0.2);
        c.at(0.5) + c.tangent(0.5).unit().left() * d
    }
    /// The smallest area around a point.
    pub fn face_at(&self, p: P) -> Option<usize> {
        (0..self.faces.len()).filter(|i| self.faces[*i].area > 0.0 && inside(std::slice::from_ref(&self.faces[*i].flat), p)).min_by(|a, b| self.faces[*a].area.total_cmp(&self.faces[*b].area))
    }
    /// A place in an area.
    pub fn within(&self, f: &Face) -> P {
        self.beside(f.ways.iter().copied().max_by(|a, b| self.ways[*a].curve.length().total_cmp(&self.ways[*b].curve.length())).unwrap_or(0))
    }
    /// What stands free within an area: the walks around it.
    pub fn inner(&self) -> Vec<usize> {
        (0..self.faces.len()).filter(|i| self.faces[*i].area < 0.0 && self.faces[*i].parent.is_some()).collect()
    }
    pub fn around(&self, walk: usize) -> Option<usize> {
        self.faces[walk].parent
    }
    /// The closed line of one walk.
    pub fn ring(&self, walk: usize) -> Vec<Shape> {
        let chain = straight(self.faces[walk].ways.iter().rev().map(|w| self.ways[w ^ 1].curve.clone()).collect(), self.size * 1e-7);
        vec![match &chain[..] { [Curve::Arc(c, r, ..)] => Shape::Circle { c: *c, r: *r }, _ => chain_to_poly(&chain, true) }]
    }
    pub fn bounds(&self, face: usize) -> Bounds {
        Bounds::of(self.faces[face].flat.iter().copied())
    }
    /// The outlines of all that is material: closed polylines and circles. Areas side by side are one.
    pub fn outlines(&self, which: &Which) -> Vec<Shape> {
        let chosen: Vec<usize> = if let Which::At(points) = which { points.iter().filter_map(|p| self.face_at(*p)).collect() } else { vec![] };
        self.joined(&|f| match which {
            Which::All => true,
            Which::At(_) => chosen.contains(&f),
            Which::Where(yes) => yes(self.within(&self.faces[f])),
        })
    }
    pub fn joined(&self, yes: &dyn Fn(usize) -> bool) -> Vec<Shape> {
        let inner: Vec<bool> = self.faces.iter().enumerate().map(|(i, f)| f.area > 0.0 && yes(i)).collect();
        let full = |f: usize| if self.faces[f].area > 0.0 { inner[f] } else { self.faces[f].parent.is_some_and(|p| inner[p]) };
        let on: Vec<bool> = (0..self.ways.len()).map(|w| full(self.of[w]) && !full(self.of[w ^ 1])).collect();
        // Areas that meet in a corner only stay apart: a walk that comes by a place twice is two.
        let mut rounds = vec![];
        for round in self.walks(&on) {
            let mut open: Vec<usize> = vec![];
            for w in round {
                if let Some(i) = open.iter().position(|o| self.ways[*o].from == self.ways[w].from) { rounds.push(open.split_off(i)) }
                open.push(w);
            }
            rounds.push(open);
        }
        rounds.into_iter().filter_map(|round| {
            let chain = straight(round.into_iter().map(|w| self.ways[w].curve.clone()).collect(), self.size * 1e-7);
            let area: f64 = chain.iter().map(Curve::swept).sum();
            if area.abs() < self.size * self.size * 1e-10 { return None }
            Some(match &chain[..] { [Curve::Arc(c, r, ..)] => Shape::Circle { c: *c, r: *r }, _ => chain_to_poly(&chain, true) })
        }).collect()
    }
}

/// Pieces that go on in the same line or arc become one again.
fn straight(mut l: Vec<Curve>, slack: f64) -> Vec<Curve> {
    let one = |a: &Curve, b: &Curve| -> Option<Curve> {
        match (a, b) {
            (Curve::Line(p, q), Curve::Line(_, s)) => { let u = (*s - *p).unit(); ((*q - *p).cross(u).abs() < slack.max(1e-7) && (*q - *p).dot(u) > 0.0 && (*s - *q).dot(u) > 0.0).then(|| Curve::Line(*p, *s)) }
            (Curve::Arc(c, r, s, w), Curve::Arc(d, t, _, v)) => (c.dist(*d) < slack.max(1e-7) && (r - t).abs() < slack.max(1e-7) && w * v > 0.0 && (w + v).abs() < TAU + 1e-9).then(|| Curve::Arc(*c, *r, *s, w + v)),
            _ => None,
        }
    };
    let mut i = 0;
    while l.len() > 1 && i < l.len() {
        let j = (i + 1) % l.len();
        match one(&l[i], &l[j]) { Some(c) => { l[i] = c; l.remove(j); if j < i { i -= 1 } } None => i += 1 }
    }
    l
}

/// Lines given a width: their edges, and what tells whether a place lies on one of them.
pub fn strips(curves: &[Vec<Curve>], width: f64) -> Vec<Shape> {
    let h = width / 2.0;
    let mut edges: Vec<Curve> = vec![];
    let mut fields: Vec<(Bounds, Vec<P>)> = vec![];
    for chain in curves {
        let mut l: Vec<P> = vec![];
        for p in flat_chain(chain, width * 0.02) { if l.last().is_none_or(|q| q.dist(p) > width * 1e-3) { l.push(p) } }
        let closed = l.len() > 3 && chain[0].start().dist(chain[chain.len() - 1].end()) < width * 1e-3;
        if closed && l[0].dist(l[l.len() - 1]) > width * 1e-3 { l.push(l[0]) }
        // A sharp turn begins a new strip.
        let turn = |a: P, b: P, c: P| (b - a).unit().dot((c - b).unit()) < -0.2;
        let mut parts: Vec<Vec<P>> = vec![vec![]];
        for i in 0..l.len() {
            if let Some(part) = parts.last_mut() { part.push(l[i]) }
            if i > 0 && i + 1 < l.len() && turn(l[i - 1], l[i], l[i + 1]) { parts.push(vec![l[i]]) }
        }
        let ring = closed && parts.len() == 1 && !turn(l[l.len() - 2], l[0], l[1]);
        for mut q in parts {
            let n = q.len();
            if n < 2 { continue }
            if !ring {
                let (a, b) = ((q[0] - q[1]).unit(), (q[n - 1] - q[n - 2]).unit());
                q[0] = q[0] + a * h;
                q[n - 1] = q[n - 1] + b * h;
            }
            let dir = |i: usize| (q[i + 1] - q[i]).unit();
            // Half the width to the left, on the line that halves the corner.
            let side = |i: usize| -> P {
                let (a, b) = if ring && (i == 0 || i == n - 1) { (dir(n - 2), dir(0)) } else if i == 0 { (dir(0), dir(0)) } else if i == n - 1 { (dir(n - 2), dir(n - 2)) } else { (dir(i - 1), dir(i)) };
                let m = (a.left() + b.left()).unit();
                m * (h / m.dot(b.left()).max(0.2))
            };
            let s: Vec<P> = (0..n).map(side).collect();
            for i in 0..n - 1 {
                let f = vec![q[i] + s[i], q[i + 1] + s[i + 1], q[i + 1] - s[i + 1], q[i] - s[i]];
                edges.push(Curve::Line(f[0], f[1]));
                edges.push(Curve::Line(f[3], f[2]));
                fields.push((Bounds::of(f.iter().copied()), f));
            }
            if !ring { for i in [0, n - 1] { edges.push(Curve::Line(q[i] + s[i], q[i] - s[i])) } }
        }
    }
    Net::new(&edges).outlines(&Which::Where(&|p| fields.iter().any(|(b, f)| b.holds(p) && inside(std::slice::from_ref(f), p))))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn rect(a: P, b: P) -> Vec<Curve> {
        let q = [a, P(b.0, a.1), b, P(a.0, b.1)];
        (0..4).map(|i| Curve::Line(q[i], q[(i + 1) % 4])).collect()
    }
    fn area(l: &[Shape]) -> f64 {
        l.iter().map(|s| s.curves().iter().map(Curve::swept).sum::<f64>()).sum()
    }
    #[test]
    fn walls_side_by_side_become_one_and_the_room_stays_free() {
        // Four walls of 200 around a room, touching along parts of their sides.
        let walls = [(P(0.0, 0.0), P(5000.0, 200.0)), (P(0.0, 200.0), P(200.0, 3000.0)), (P(4800.0, 200.0), P(5000.0, 3000.0)), (P(0.0, 3000.0), P(5000.0, 3200.0))];
        let c: Vec<Curve> = walls.iter().flat_map(|w| rect(w.0, w.1)).collect();
        let o = Net::new(&c).outlines(&Which::Where(&|p| walls.iter().any(|w| Bounds { min: w.0, max: w.1 }.holds(p))));
        assert_eq!(o.len(), 2, "{o:?}");
        assert!((area(&o) - (5000.0 * 3200.0 - 4600.0 * 2800.0)).abs() < 1.0, "{}", area(&o));
        assert!(o.iter().all(|s| matches!(s, Shape::Poly { nodes, closed: true } if nodes.len() == 4)), "{o:?}");
        assert!((area(&Net::new(&c).outlines(&Which::All)) - 5000.0 * 3200.0).abs() < 1.0);
    }
    #[test]
    fn a_point_takes_its_area_and_spares_what_stands_in_it() {
        let mut c = rect(P(0.0, 0.0), P(100.0, 60.0));
        c.push(Curve::Arc(P(50.0, 30.0), 10.0, 0.0, TAU));
        let n = Net::new(&c);
        let o = n.outlines(&Which::At(&[P(5.0, 5.0)]));
        assert!(o.len() == 2 && o.iter().any(|s| matches!(s, Shape::Circle { r, .. } if (*r - 10.0).abs() < 1e-9)), "{o:?}");
        assert!((area(&n.outlines(&Which::At(&[P(5.0, 5.0), P(50.0, 30.0)]))) - 6000.0).abs() < 1e-6);
    }
    #[test]
    fn areas_that_meet_in_a_corner_stay_apart() {
        let l = [(0.0, 0.0), (10.0, 10.0), (20.0, 0.0), (0.0, 20.0), (20.0, 20.0)].map(|q| P(q.0, q.1));
        let c: Vec<Curve> = l.iter().flat_map(|q| rect(*q, *q + P(10.0, 10.0))).collect();
        let o = Net::new(&c).outlines(&Which::Where(&|p| l.iter().any(|q| Bounds { min: *q, max: *q + P(10.0, 10.0) }.holds(p))));
        assert!(o.len() == 5 && (area(&o) - 500.0).abs() < 1e-6, "{o:?}");
        // The other way round: two openings that meet in a corner are two holes.
        let mut c = rect(P(-10.0, -10.0), P(40.0, 40.0));
        c.extend(rect(l[0], l[1]));
        c.extend(rect(l[1], l[4]));
        let o = Net::new(&c).outlines(&Which::At(&[P(-5.0, -5.0)]));
        assert!(o.len() == 3 && (area(&o) - 2300.0).abs() < 1e-6, "{o:?}");
    }
    #[test]
    fn lines_get_a_width_where_they_meet_and_cross() {
        let l = |a: P, b: P| vec![Curve::Line(a, b)];
        // A cross and a T: 2 wide.
        let o = strips(&[l(P(0.0, 0.0), P(40.0, 0.0)), l(P(20.0, -10.0), P(20.0, 10.0)), l(P(30.0, 0.0), P(30.0, 10.0))], 2.0);
        assert_eq!(o.len(), 1, "{o:?}");
        assert!((area(&o) - (42.0 * 2.0 + 22.0 * 2.0 - 4.0 + 10.0 * 2.0)).abs() < 1e-6, "{}", area(&o));
        // A ring, and a curve that crosses itself.
        let ring = strips(&[vec![Curve::Arc(P(0.0, 0.0), 20.0, 0.0, TAU)]], 2.0);
        assert!(ring.len() == 2 && (area(&ring) - 80.0 * std::f64::consts::PI).abs() < 0.8, "{} {}", ring.len(), area(&ring));
        let eight: Vec<P> = (0..=200).map(|i| { let t = i as f64 / 200.0 * TAU; P(40.0 * t.sin(), 30.0 * (2.0 * t).sin()) }).collect();
        let eight = strips(&[eight.windows(2).map(|w| Curve::Line(w[0], w[1])).collect()], 2.0);
        assert_eq!(eight.len(), 3, "two eyes in one band");
    }
}
