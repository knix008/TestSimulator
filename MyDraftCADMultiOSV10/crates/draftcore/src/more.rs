//! Tools beyond the basic ones: construction lines, shapes of several parts, symbols of technical
//! drawings, cleaning up. They are carried out like those in tools.rs.
use crate::construct::*;
use crate::geom::*;
use crate::hatch;
use crate::model::*;
use crate::modify;
use crate::tools::{Change, Fail, Work, EMPTY, FLAT, NONE};
use std::f64::consts::{PI, TAU};

type R<T> = Result<T, Fail>;
const O: P = P(0.0, 0.0);

/// Numbers in texts: at most four places, without zeros at the end.
fn short(v: f64) -> String {
    let t = format!("{v:.4}");
    t.trim_end_matches('0').trim_end_matches('.').to_string()
}
/// A box whose first corner is `a`, turned with `u` along its width.
fn frame(a: P, u: P, w: f64, h: f64) -> Shape {
    poly([a, a + u * w, a + u * w + u.left() * h, a + u.left() * h], true)
}
/// A conic from a to c that leaves and arrives towards b; w: 1 parabola, more hyperbola.
pub(crate) fn conic(a: P, b: P, c: P, w: f64) -> Shape {
    Shape::Spline { degree: 2, points: vec![a, b, c], weights: if (w - 1.0).abs() < 1e-12 { vec![] } else { vec![1.0, w, 1.0] }, knots: vec![0.0, 0.0, 0.0, 1.0, 1.0, 1.0], closed: false }
}
/// The same way in the same place, whichever way round it was drawn.
pub(crate) fn same(a: &Shape, b: &Shape) -> bool {
    if a == b { return true }
    let (x, y) = (a.curves(), b.curves());
    let near = |p: P, q: P| p.dist(q) < 1e-6;
    let alike = |c: &Curve, d: &Curve| [0.0, 0.25, 0.5, 1.0].iter().all(|t| near(c.at(*t), d.at(*t))) || [0.0, 0.25, 0.5, 1.0].iter().all(|t| near(c.at(*t), d.at(1.0 - *t)));
    if x.is_empty() || x.len() != y.len() || a.name() != b.name() && x.len() == 1 { return false }
    if let ([Curve::Arc(c, r, _, w)], [Curve::Arc(d, s, _, v)]) = (&x[..], &y[..]) { if (w.abs() - TAU).abs() < 1e-9 && (v.abs() - TAU).abs() < 1e-9 { return near(*c, *d) && (r - s).abs() < 1e-6 } }
    let n = x.len();
    (0..n).all(|i| alike(&x[i], &y[i])) || (0..n).all(|i| alike(&x[i], &y[n - 1 - i]))
}
/// Two pieces of one line or of one circle that touch or lie over each other, as one.
fn merged(a: &Shape, b: &Shape, gap: f64) -> Option<Shape> {
    match (a, b) {
        (Shape::Line { a: p, b: q }, Shape::Line { a: r, b: s }) => {
            let u = (*q - *p).unit();
            if u == O || [r, s].iter().any(|x| (**x - *p).cross(u).abs() > 1e-6) { return None }
            let on = |x: P| (x - *p).dot(u);
            let (l, m) = (on(*q), (on(*r).min(on(*s)), on(*r).max(on(*s))));
            (m.0 <= l + gap && m.1 >= -gap).then(|| line(*p + u * m.0.min(0.0), *p + u * m.1.max(l)))
        }
        (Shape::Arc { c, r, from, sweep }, Shape::Arc { c: d, r: s, from: g, sweep: v }) if c.dist(*d) < 1e-6 && (r - s).abs() < 1e-6 => {
            // Both counter-clockwise, the second counted from the start of the first.
            let ccw = |f: f64, w: f64| if w < 0.0 { (norm(f + w), -w) } else { (norm(f), w) };
            let ((f, w), (g, v)) = (ccw(*from, *sweep), ccw(*g, *v));
            let k = gap / r;
            let on = |x: f64| { let t = norm(x); if t > TAU - k - 1e-9 { t - TAU } else { t } };
            let (start, sweep) = if on(g - f) <= w + k { (f, w.max(on(g - f) + v)) } else if on(f - g) <= v + k { (g, v.max(on(f - g) + w)) } else { return None };
            Some(if sweep >= TAU - 1e-6 { Shape::Circle { c: *c, r: *r } } else { Shape::Arc { c: *c, r: *r, from: start, sweep } })
        }
        _ => None,
    }
}
/// The nodes that matter: what is left out lies closer than `tol` to the way.
fn thinned(n: &[Node], tol: f64) -> Vec<Node> {
    if n.len() < 3 { return n.to_vec() }
    let (a, b) = (n[0].p, n[n.len() - 1].p);
    let far = |p: P| Curve::Line(a, b).distance(p);
    // An arc stays an arc: its ends are never left out.
    let bent = (0..n.len() - 1).find(|i| n[*i].bulge != 0.0).map(|i| if i == 0 { 1 } else { i });
    let (i, d) = match bent { Some(i) => (i, f64::INFINITY), None => (1..n.len() - 1).map(|i| (i, if a.dist(b) < EPS { a.dist(n[i].p) } else { far(n[i].p) })).fold((0, 0.0), |x, y| if y.1 > x.1 { y } else { x }) };
    if d <= tol { return vec![n[0], n[n.len() - 1]] }
    let mut l = thinned(&n[..=i], tol);
    l.pop();
    l.extend(thinned(&n[i..], tol));
    l
}
/// Every corner between two straight pieces, made by `cut`: how far it begins from the corner on each side, and its bulge.
fn corners(n: &[Node], closed: bool, cut: impl Fn(P, P) -> Option<(f64, f64, f64)>) -> Option<Vec<Node>> {
    let m = n.len();
    let straight = |i: usize| n[i].bulge == 0.0;
    let mut out = vec![];
    let mut any = false;
    // How much of each side is used up at its beginning and its end.
    let of = |i: usize| -> Option<(f64, f64, f64)> {
        if !closed && (i == 0 || i == m - 1) || !straight(i) || !straight((i + m - 1) % m) { return None }
        cut((n[(i + m - 1) % m].p - n[i].p).unit(), (n[(i + 1) % m].p - n[i].p).unit())
    };
    let all: Vec<_> = (0..m).map(of).collect();
    for i in 0..m {
        let (back, on) = ((i + m - 1) % m, (i + 1) % m);
        let room = |j: usize, own: f64, other: f64| own + other <= n[i].p.dist(n[j].p) + 1e-9;
        match all[i] {
            Some((a, b, k)) if room(back, a, all[back].map_or(0.0, |x| x.1)) && room(on, b, all[on].map_or(0.0, |x| x.0)) => {
                any = true;
                out.push(Node { p: n[i].p + (n[back].p - n[i].p).unit() * a, bulge: k });
                out.push(Node { p: n[i].p + (n[on].p - n[i].p).unit() * b, bulge: 0.0 });
            }
            _ => out.push(n[i]),
        }
    }
    any.then_some(out)
}
/// Centre of area, second moments about it and their product, of closed loops (loops inside loops are holes).
pub fn section(loops: &[Vec<P>]) -> (f64, P, f64, f64, f64) {
    let (mut a, mut sx, mut sy, mut xx, mut yy, mut xy) = (0.0, 0.0, 0.0, 0.0, 0.0, 0.0);
    for (i, l) in loops.iter().enumerate() {
        let depth = loops.iter().enumerate().filter(|(j, o)| *j != i && inside(std::slice::from_ref(*o), l[0])).count();
        let turn = l.iter().zip(l.iter().cycle().skip(1)).map(|(p, q)| p.cross(*q)).sum::<f64>();
        let sign = turn.signum() * if depth % 2 == 0 { 1.0 } else { -1.0 };
        for (p, q) in l.iter().zip(l.iter().cycle().skip(1)) {
            let k = p.cross(*q) * sign;
            a += k / 2.0;
            sx += k * (p.0 + q.0) / 6.0;
            sy += k * (p.1 + q.1) / 6.0;
            xx += k * (p.1 * p.1 + p.1 * q.1 + q.1 * q.1) / 12.0;
            yy += k * (p.0 * p.0 + p.0 * q.0 + q.0 * q.0) / 12.0;
            xy += k * (p.0 * q.1 + 2.0 * p.0 * p.1 + 2.0 * q.0 * q.1 + q.0 * p.1) / 24.0;
        }
    }
    let c = if a.abs() < 1e-300 { O } else { P(sx / a, sy / a) };
    (a, c, xx - a * c.1 * c.1, yy - a * c.0 * c.0, xy - a * c.0 * c.1)
}

impl Work<'_> {
    /// Drawing units for a millimetre on paper, as dimensions have it.
    fn mm(&self) -> f64 {
        self.doc.dims.scale / self.doc.unit_mm()
    }
    fn letters(&self, p: P, text: &str, along: Along, angle: f64) -> Shape {
        Shape::Text(Text { along, up: Up::Middle, angle, ..Text::new(p, text, self.doc.dims.text * self.mm()) })
    }
    /// A filled arrow head with its tip at p, pointing along d.
    fn head(&self, p: P, d: P) -> Shape {
        let l = self.doc.dims.arrow * self.mm();
        Shape::Solid { points: vec![p, p - d * l + d.left() * (l / 6.0), p - d * l - d.left() * (l / 6.0)] }
    }
    /// Past everything that is drawn, from p.
    fn beyond(&self, p: P) -> f64 {
        let mut b = self.doc.bounds();
        b.join(&Bounds::of([self.doc.paper.origin, self.doc.paper.origin + P(self.doc.paper.width, self.doc.paper.height) * (self.doc.paper.scale / self.doc.unit_mm())]));
        b.add(p);
        b.size().len() * 1.1
    }
    /// What is selected, or everything that may be changed.
    fn chosen_or_all(&self) -> Vec<&Entity> {
        let v = self.chosen();
        if v.is_empty() { self.doc.entities.iter().filter(|e| self.doc.visible(e) && self.doc.free(e)).map(|e| &**e).collect() } else { v }
    }
    /// A changed polyline in place of each selected one.
    fn polys(&self, f: impl Fn(&[Node], bool) -> Option<Shape>) -> R<Change> {
        self.each(|e| match &e.shape { Shape::Poly { nodes, closed } => f(nodes, *closed).filter(Shape::sound).map(|s| Self::with(e, s)), _ => None })
    }

    /// Takes out what lies between two places of what was picked.
    pub(crate) fn break_between(&self, p: P, to: P) -> R<Change> {
        let e = self.e(0)?;
        let s = &e.shape;
        let c = s.curves();
        let all = |t: f64| t.clamp(0.0, 1.0);
        let [c] = &c[..] else {
            // Of a polyline: cut twice, then leave out the middle part.
            let near = |v: &[Shape], at: P| (0..v.len()).min_by(|a, b| v[*a].distance(self.doc, at).total_cmp(&v[*b].distance(self.doc, at))).unwrap_or(0);
            let mut v = modify::divide(s, p).ok_or(NONE)?;
            let i = near(&v, to);
            let rest = v.remove(i);
            let w = modify::divide(&rest, to).ok_or(NONE)?;
            let gone = near(&w, p.mid(to)).min(w.len() - 1);
            let keep: Vec<Shape> = w.into_iter().enumerate().filter(|x| x.0 != gone).map(|x| x.1).collect();
            v.splice(i..i, keep);
            return Ok(Self::replace(e, v));
        };
        let (a, b) = (all(c.nearest(p)), all(c.nearest(to)));
        if (a - b).abs() < 1e-9 { return Err(NONE) }
        if let (Curve::Arc(o, r, f, w), true) = (c, c.closed()) {
            // A circle loses what lies counter-clockwise from the first place to the second.
            let (x, y) = (f + w * a, f + w * b);
            return Ok(Self::replace(e, vec![Shape::Arc { c: *o, r: *r, from: norm(y), sweep: norm(x - y) }]));
        }
        let (a, b) = (a.min(b), a.max(b));
        let v = [(0.0, a), (b, 1.0)].into_iter().filter(|w| w.1 - w.0 > 1e-9).map(|w| from_curve(&c.sub(w.0, w.1))).collect();
        Ok(Self::replace(e, v))
    }

    pub(crate) fn more(&self, q: &[P]) -> R<Change> {
        let mm = self.mm();
        match self.tool.id {
            // ───────────── lines
            "line_middle" => self.draw(vec![line(q[0] * 2.0 - q[1], q[1])]),
            "xline" | "ray" => {
                let u = (q[1] - q[0]).unit();
                if u == O { return Err(NONE) }
                let far = u * self.beyond(q[0]);
                self.draw(vec![line(if self.tool.id == "ray" { q[0] } else { q[0] - far }, q[0] + far)])
            }
            "center_line" => {
                let (a, b) = (self.straight(0)?, self.straight(1)?);
                let b = if (a.1 - a.0).dot(b.1 - b.0) < 0.0 { (b.1, b.0) } else { b };
                let (s, e) = (a.0.mid(b.0), a.1.mid(b.1));
                let o = (e - s).unit() * self.n("over");
                let mut n = self.new(line(s - o, e + o));
                n.pen.line = Some("center".into());
                Ok(Change { add: vec![n], ..Change::default() })
            }
            "wall" => {
                let closed = self.yes("closed") && q.len() > 2;
                let s = poly(q.iter().copied(), closed);
                let w = self.n("width");
                let (l, r) = match self.word("from").as_str() { "left" => (0.0, -w), "right" => (w, 0.0), _ => (w / 2.0, -w / 2.0) };
                let side = |d: f64| if d == 0.0 { Some(s.clone()) } else { modify::offset_by(&s, d) };
                let (l, r) = (side(l).ok_or(NONE)?, side(r).ok_or(NONE)?);
                if closed || !self.yes("ends") { return self.draw(vec![l, r]) }
                // One closed outline: there along one side, back along the other.
                let (Shape::Poly { nodes: mut n, .. }, Shape::Poly { nodes: m, .. }) = (l, r) else { return Err(NONE) };
                n.extend(m.into_iter().rev());
                self.draw(vec![Shape::Poly { nodes: n, closed: true }])
            }
            "break_symbol" => {
                let (d, h) = ((q[1] - q[0]).unit(), self.n("size"));
                if q[0].dist(q[1]) < h || h <= 0.0 { return Err(("두 점이 너무 가깝습니다", "The points are too close")) }
                let m = q[0].mid(q[1]);
                self.draw(vec![poly([q[0], m - d * (h / 2.0), m - d * (h / 6.0) + d.left() * h, m + d * (h / 6.0) - d.left() * h, m + d * (h / 2.0), q[1]], false)])
            }
            // ───────────── rectangles and closed shapes
            "rect_center" => { let d = Map::turn(O, -self.turned()).dir(q[1] - q[0]); if d.0.abs() < EPS || d.1.abs() < EPS { return Err(NONE) } self.draw(vec![rectangle(q[0] * 2.0 - q[1], q[1], self.turned(), &self.word("corner"), self.n("size"))]) }
            "rect_3p" => { let u = (q[1] - q[0]).unit(); let h = (q[2] - q[0]).dot(u.left()); if u == O || h.abs() < EPS { return Err(NONE) } self.draw(vec![poly([q[0], q[1], q[1] + u.left() * h, q[0] + u.left() * h], true)]) }
            "slot" => {
                let (u, r) = ((q[1] - q[0]).unit(), self.n("width") / 2.0);
                if u == O || r <= 0.0 { return Err(NONE) }
                let n = u.left() * r;
                let node = |p: P, bulge: f64| Node { p, bulge };
                self.draw(vec![Shape::Poly { nodes: vec![node(q[0] - n, 0.0), node(q[1] - n, 1.0), node(q[1] + n, 0.0), node(q[0] + n, 1.0)], closed: true }])
            }
            "slot_arc" => {
                let (c, r, w) = (q[0], q[0].dist(q[1]), self.n("width") / 2.0);
                let (a, sweep) = ((q[1] - c).angle(), norm((q[2] - c).angle() - (q[1] - c).angle()));
                if w <= 0.0 || w >= r || sweep < 1e-9 { return Err(NONE) }
                let at = |r: f64, a: f64, bulge: f64| Node { p: c + P::polar(r, a), bulge };
                self.draw(vec![Shape::Poly { nodes: vec![at(r + w, a, bulge(sweep)), at(r + w, a + sweep, 1.0), at(r - w, a + sweep, bulge(-sweep)), at(r - w, a, 1.0)], closed: true }])
            }
            "sector" => {
                let (s, e, r) = ((q[1] - q[0]).angle(), (q[2] - q[0]).angle(), q[0].dist(q[1]));
                let w = if self.yes("reverse") { -norm(s - e) } else { norm(e - s) };
                if w.abs() < 1e-9 { return Err(NONE) }
                let mut nodes = vec![Node { p: q[1], bulge: bulge(w) }, Node { p: q[0] + P::polar(r, s + w), bulge: 0.0 }];
                if self.word("shape") == "pie" { nodes.push(Node { p: q[0], bulge: 0.0 }) }
                self.draw(vec![Shape::Poly { nodes, closed: true }])
            }
            "cloud" => {
                let b = Bounds::of([q[0], q[1]]);
                let (d, size) = (self.n("size"), b.size());
                if d <= 0.0 || size.0 < EPS || size.1 < EPS || (size.0 + size.1) * 2.0 / d > 20_000.0 { return Err(NONE) }
                let c = [b.min, P(b.max.0, b.min.1), b.max, P(b.min.0, b.max.1)];
                let nodes = (0..4).flat_map(|i| { let (a, e) = (c[i], c[(i + 1) % 4]); let n = (a.dist(e) / d).round().max(1.0) as usize; (0..n).map(move |j| Node { p: a.lerp(e, j as f64 / n as f64), bulge: 0.5 }) }).collect();
                self.draw(vec![Shape::Poly { nodes, closed: true }])
            }
            // ───────────── circles and curves
            "donut" => {
                let (a, b) = (self.n("inner") / 2.0, self.n("outer") / 2.0);
                if b <= a.max(0.0) { return Err(("바깥 지름이 더 커야 합니다", "The outer diameter has to be the larger one")) }
                let ring = |r: f64| vec![Shape::Circle { c: q[0], r }];
                self.draw(vec![Shape::Hatch { loops: if a > 0.0 { vec![ring(b), ring(a)] } else { vec![ring(b)] }, pattern: "solid".into(), scale: 1.0, angle: 0.0 }])
            }
            "circle_iso" => {
                // A circle on a face of an isometric cube: its long axis stands across the third edge.
                let r = self.n("radius");
                let a = match self.word("face").as_str() { "left" => PI / 3.0 * 2.0, "right" => PI / 3.0, _ => 0.0 };
                self.draw(vec![Shape::Ellipse { c: q[0], major: P::polar(r * 1.5f64.sqrt(), a), ratio: 1.0 / 3f64.sqrt(), from: 0.0, sweep: TAU }])
            }
            "parabola" => {
                // Vertex, focus, and how far it reaches: x² = 4·f·y along the axis.
                let (u, f) = ((q[1] - q[0]).unit(), q[0].dist(q[1]));
                let y = (q[2] - q[0]).dot(u);
                if f < EPS || y < EPS { return Err(("끝점은 초점 쪽에 있어야 합니다", "The end has to lie on the side of the focus")) }
                let x = u.left() * (4.0 * f * y).sqrt();
                self.draw(vec![conic(q[0] + u * y + x, q[0] - u * y, q[0] + u * y - x, 1.0)])
            }
            "hyperbola" => {
                let (m, c) = (q[0].mid(q[1]), q[0].dist(q[1]) / 2.0);
                let a = (q[2].dist(q[0]) - q[2].dist(q[1])).abs() / 2.0;
                if c < EPS || a < EPS || a > c - EPS { return Err(NONE) }
                // The branch of the focus that is nearer to the point.
                let u = if q[2].dist(q[0]) < q[2].dist(q[1]) { (q[0] - q[1]).unit() } else { (q[1] - q[0]).unit() };
                let (x, y) = ((q[2] - m).dot(u), (q[2] - m).cross(u).abs());
                if y < EPS { return Err(NONE) }
                let (p, r) = (m + u * x + u.left() * y, m + u * x - u.left() * y);
                // The tangents at the ends meet at a²/x; the shoulder of the conic is its vertex.
                self.draw(vec![conic(p, m + u * (a * a / x), r, (x - a) / (a - a * a / x))])
            }
            "spiral" => {
                let (a, b, turns) = (self.n("inner").max(0.0), q[0].dist(q[1]), self.n("turns").abs().clamp(0.05, 500.0));
                let n = (turns * 24.0).ceil() as usize;
                let (end, way) = ((q[1] - q[0]).angle(), if self.yes("reverse") { 1.0 } else { -1.0 });
                self.draw(vec![Shape::Fit { points: (0..=n).map(|i| { let t = i as f64 / n as f64; q[0] + P::polar(a + (b - a) * t, end + way * TAU * turns * (1.0 - t)) }).collect(), closed: false }])
            }
            // ───────────── polylines
            "poly_around" => {
                let near: Vec<Curve> = self.doc.entities.iter().filter(|e| self.doc.visible(e) && !matches!(e.shape, Shape::Hatch { .. } | Shape::Text(_) | Shape::Dim(_) | Shape::Leader { .. } | Shape::Image { .. })).flat_map(|e| e.shape.strokes(self.doc)).collect();
                let l = hatch::around(&near, q[0]).ok_or(("둘러싼 테두리가 없습니다", "Nothing encloses this point"))?;
                let l = if self.yes("holes") { &l[..] } else { &l[..1] };
                self.draw(l.iter().map(|w| match &w[..] { [s @ Shape::Circle { .. }] => s.clone(), w => chain_to_poly(&w.iter().flat_map(Shape::curves).collect::<Vec<_>>(), true) }).collect())
            }
            "poly_fillet" => { let r = self.n("radius"); self.polys(|n, closed| corners(n, closed, |a, b| { let w = a.dot(b).clamp(-1.0, 1.0).acos(); (r > 0.0 && w > 1e-6 && PI - w > 1e-6).then(|| { let d = r / (w / 2.0).tan(); (d, d, bulge((PI - w) * if a.cross(b) < 0.0 { 1.0 } else { -1.0 })) }) }).map(|nodes| Shape::Poly { nodes, closed })) }
            "poly_bevel" => { let (d, e) = (self.n("a"), self.n("b")); self.polys(|n, closed| corners(n, closed, |a, b| (d > 0.0 && e > 0.0 && a.cross(b).abs() > 1e-9).then_some((d, e, 0.0))).map(|nodes| Shape::Poly { nodes, closed })) }
            "poly_close" => self.polys(|n, closed| (n.len() > 2).then(|| {
                let mut nodes = n.to_vec();
                // Open, it still shows the piece that closed it; closed, it has no node twice.
                if closed { nodes.push(Node { p: n[0].p, bulge: 0.0 }) } else if n[0].p.dist(n[n.len() - 1].p) < 1e-6 && n.len() > 3 { nodes.pop(); }
                Shape::Poly { nodes, closed: !closed }
            })),
            "poly_simple" => { let t = self.n("reach").max(0.0); self.polys(|n, closed| {
                let mut l = n.to_vec();
                if closed { l.push(n[0]) }
                let mut nodes = thinned(&l, t);
                if closed { nodes.pop(); }
                (nodes.len() < n.len() && nodes.len() > if closed { 2 } else { 1 }).then_some(Shape::Poly { nodes, closed })
            }) }
            "poly_smooth" => self.polys(|n, closed| (n.len() > 2).then(|| Shape::Fit { points: n.iter().map(|x| x.p).collect(), closed })),
            // ───────────── writing, tables, symbols
            "points_grid" => {
                let (c, r) = (self.count("cols"), self.count("rows"));
                if c * r > 100_000 { return Err(("너무 많습니다", "That is too many")) }
                let part = |i: usize, n: usize| if n < 2 { 0.0 } else { i as f64 / (n - 1) as f64 };
                self.draw((0..r).flat_map(|j| (0..c).map(move |i| (i, j))).map(|(i, j)| Shape::Point { p: P(q[0].0 + (q[1].0 - q[0].0) * part(i, c), q[0].1 + (q[1].1 - q[0].1) * part(j, r)) }).collect())
            }
            "table" => {
                let words = self.word("cells").replace("\\n", "\n").replace(" / ", "\n");
                let cells: Vec<Vec<&str>> = if words.trim().is_empty() { vec![] } else { words.split('\n').map(|r| r.split('|').map(str::trim).collect()).collect() };
                let (cols, rows) = (self.count("cols").max(cells.iter().map(Vec::len).max().unwrap_or(0)).min(200), self.count("rows").max(cells.len()).min(1000));
                let (w, h, t) = (self.n("width"), self.n("height"), self.n("text"));
                if w <= 0.0 || h <= 0.0 { return Err(NONE) }
                let (r, d) = (w * cols as f64, h * rows as f64);
                let mut v = vec![frame(q[0] - P(0.0, d), P(1.0, 0.0), r, d)];
                v.extend((1..rows).map(|i| { let y = P(0.0, h * i as f64); line(q[0] - y, q[0] - y + P(r, 0.0)) }));
                v.extend((1..cols).map(|i| { let x = P(w * i as f64, 0.0); line(q[0] + x, q[0] + x - P(0.0, d)) }));
                let left = self.word("along") == "left";
                for (j, row) in cells.iter().enumerate() { for (i, c) in row.iter().enumerate().filter(|c| !c.1.is_empty()) {
                    let p = q[0] + P(w * i as f64 + if left { t * 0.5 } else { w / 2.0 }, -h * (j as f64 + 0.5));
                    v.push(Shape::Text(Text { along: if left { Along::Left } else { Along::Center }, up: Up::Middle, ..Text::new(p, c, t) }));
                } }
                self.draw(v)
            }
            "text_arc" => {
                let (c, r, ..) = self.round(0)?;
                let (h, words, below) = (self.n("height"), self.word("text"), self.yes("inside"));
                if words.trim().is_empty() || h <= 0.0 { return Err(("글을 적으세요", "Write a text first")) }
                let r = if below { r - h * 0.3 - h } else { r + h * 0.3 };
                if r <= h * 0.1 { return Err(("원이 너무 작습니다", "The circle is too small")) }
                // Every letter stands upright on its place; the middle of the text is where the circle was picked.
                let wide: Vec<f64> = words.chars().map(|l| text_width(&l.to_string()) * h * 1.08).collect();
                let turned = self.yes("turned");
                let way = if turned { 1.0 } else { -1.0 };
                let r = if turned { r + h } else { r };
                let mut a = (q[0] - c).angle() - way * wide.iter().sum::<f64>() / r / 2.0;
                self.draw(words.chars().zip(wide).filter_map(|(l, w)| {
                    let m = a + way * w / r / 2.0;
                    a += way * w / r;
                    (!l.is_whitespace()).then(|| Shape::Text(Text { along: Along::Center, angle: norm(m - PI / 2.0 + if turned { PI } else { 0.0 }), ..Text::new(c + P::polar(r, m), &l.to_string(), h) }))
                }).collect())
            }
            "text_replace" => {
                let (find, with) = (self.word("find"), self.word("with"));
                if find.is_empty() { return Err(("찾을 글을 적으세요", "Write what to find")) }
                let set: Vec<Entity> = self.chosen_or_all().into_iter().filter_map(|e| {
                    let mut e = e.clone();
                    let t = match &mut e.shape { Shape::Text(t) => &mut t.text, Shape::Dim(d) => &mut d.text, Shape::Leader { text, .. } => text, _ => return None };
                    if !t.contains(&find) { return None }
                    *t = t.replace(&find, &with);
                    Some(e)
                }).collect();
                if set.is_empty() { Err(("그런 글이 없습니다", "There is no such text")) } else { Ok(Change { told: vec![("바꾼 글", "Texts changed", set.len().to_string())], set, ..Change::default() }) }
            }
            "balloon" => {
                let (d, r) = ((q[0] - q[1]).unit(), self.n("radius"));
                if d == O || r <= 0.0 { return Err(NONE) }
                let t = self.word("text");
                let mut v = vec![Shape::Circle { c: q[1], r }, Shape::Text(Text { along: Along::Center, up: Up::Middle, ..Text::new(q[1], &t, r * 0.9) })];
                if q[0].dist(q[1]) > r { v.extend([line(q[1] + d * r, q[0]), self.head(q[0], d)]) }
                self.draw(v)
            }
            "datum" => {
                let d = (q[1] - q[0]).unit();
                let h = self.doc.dims.text * mm;
                if d == O || q[0].dist(q[1]) < h { return Err(NONE) }
                let b = h * 2.0;
                self.draw(vec![Shape::Solid { points: vec![q[0] + d.left() * (h * 0.7), q[0] - d.left() * (h * 0.7), q[0] + d * h] }, line(q[0] + d * h, q[1]), frame(q[1] + d * h - P(h, h), P(1.0, 0.0), b, b), self.letters(q[1] + d * h, &self.word("text"), Along::Center, 0.0)])
            }
            "tolerance" => {
                let h = self.doc.dims.text * mm;
                let b = h * 2.0;
                let mut cells = vec![(if self.yes("round") { "⌀" } else { "" }).to_string() + &self.word("value")];
                cells.extend(self.word("datums").split([',', '|', ' ']).filter(|x| !x.is_empty()).map(String::from));
                let y = P(0.0, b / 2.0);
                let mut v = self.sign(&self.word("kind"), q[0] + P(b / 2.0, 0.0), h);
                let mut x = b;
                for c in &cells {
                    let w = (text_width(c) * h + h).max(b);
                    v.push(line(q[0] + P(x, 0.0) - y, q[0] + P(x, 0.0) + y));
                    v.push(self.letters(q[0] + P(x + w / 2.0, 0.0), c, Along::Center, 0.0));
                    x += w;
                }
                v.push(frame(q[0] - y, P(1.0, 0.0), x, b));
                self.draw(v)
            }
            "roughness" => {
                let h = self.doc.dims.text * mm * 1.4;
                let u = P::polar(1.0, self.n("angle"));
                let at = |x: f64, y: f64| q[0] + u * (x * h) + u.left() * (y * h);
                let k = 1.0 / 3f64.sqrt();
                let kind = self.word("kind");
                let mut v = vec![poly([at(-k, 1.0), at(0.0, 0.0), at(2.1 * k, 2.1)], false)];
                if kind == "cut" { v.push(line(at(-k, 1.0), at(k, 1.0))) }
                if kind == "raw" { v.push(Shape::Circle { c: at(0.0, 2.0 / 3.0), r: h / 3.0 }) }
                let t = self.word("text");
                if !t.is_empty() { let w = text_width(&t) * self.doc.dims.text * mm; v.push(line(at(2.1 * k, 2.1), at(2.1 * k, 2.1) + u * (w * 1.15 + h * 0.4))); v.push(self.letters(at(2.1 * k + 0.2, 1.55), &t, Along::Left, self.n("angle"))) }
                self.draw(v)
            }
            "weld" => {
                let h = self.doc.dims.text * mm;
                let left = q[1].0 < q[0].0;
                let u = P(if left { -1.0 } else { 1.0 }, 0.0);
                if q[0].dist(q[1]) < h { return Err(NONE) }
                let end = q[1] + u * (h * 9.0);
                let m = q[1] + u * (h * 4.5);
                let at = |x: f64, y: f64| m + P(x * h, y * h);
                let one = |s: f64| match self.word("kind").as_str() {
                    "vee" => vec![poly([at(-0.8, 1.6 * s), at(0.0, 0.0), at(0.8, 1.6 * s)], false)],
                    "square" => vec![line(at(-0.35, 0.0), at(-0.35, 1.5 * s)), line(at(0.35, 0.0), at(0.35, 1.5 * s))],
                    "bevel" => vec![line(at(-0.5, 0.0), at(-0.5, 1.6 * s)), line(at(-0.5, 0.0), at(0.8, 1.6 * s))],
                    "spot" => vec![Shape::Circle { c: at(0.0, 0.0), r: h * 0.8 }],
                    _ => vec![poly([at(-0.7, 0.0), at(-0.7, 1.5 * s), at(0.8, 0.0)], false)],
                };
                let mut v = vec![poly([q[0], q[1], end], false), self.head(q[0], (q[0] - q[1]).unit())];
                let side = self.word("side");
                if side != "other" { v.extend(one(-1.0)) }
                if side != "arrow" && self.word("kind") != "spot" { v.extend(one(1.0)) }
                let y = if side == "other" { 0.8 } else { -0.8 };
                for (k, along, x) in [("size", Along::Right, -1.2), ("length", Along::Left, 1.2)] { let t = self.word(k); if !t.is_empty() { v.push(self.letters(at(x, y), &t, along, 0.0)) } }
                if self.yes("round") { v.push(Shape::Circle { c: q[1], r: h * 0.6 }) }
                self.draw(v)
            }
            "section_mark" => {
                let (d, h) = ((q[1] - q[0]).unit(), self.doc.dims.text * mm);
                if q[0].dist(q[1]) < h * 4.0 { return Err(("두 점이 너무 가깝습니다", "The points are too close")) }
                let look = if (q[2] - q[0]).dot(d.left()) < 0.0 { -d.left() } else { d.left() };
                let t = self.word("text");
                let mut add: Vec<Entity> = vec![];
                let mut thin = self.new(line(q[0], q[1]));
                thin.pen.line = Some("center".into());
                add.push(thin);
                for (p, s) in [(q[0], 1.0), (q[1], -1.0)] {
                    let mut thick = self.new(line(p, p + d * (s * h * 2.0)));
                    thick.pen.width = Some(0.7);
                    add.push(thick);
                    let tip = p + look * (h * 4.0);
                    add.extend([line(p, tip), self.head(tip, look), self.letters(p - d * (s * h) + look * (h * 3.0), &t, Along::Center, 0.0)].map(|s| self.new(s)));
                }
                Ok(Change { add, ..Change::default() })
            }
            // ───────────── dimensions
            "dim_quick" => {
                let from = self.chosen();
                if from.is_empty() { return Err(EMPTY) }
                let mut b = Bounds::default();
                let mut at: Vec<P> = vec![];
                for e in &from {
                    b.join(&e.shape.bounds(self.doc));
                    match &e.shape { Shape::Circle { c, .. } | Shape::Ellipse { c, .. } => at.push(*c), Shape::Text(_) | Shape::Dim(_) | Shape::Hatch { .. } | Shape::Leader { .. } | Shape::Image { .. } | Shape::Solid { .. } => {}, Shape::Point { p } | Shape::Insert { p, .. } => at.push(*p), s => at.extend(s.curves().iter().flat_map(|c| [c.start(), c.end()])) }
                }
                // Above or below: across; beside: upright.
                let out = P((b.min.0 - q[0].0).max(q[0].0 - b.max.0), (b.min.1 - q[0].1).max(q[0].1 - b.max.1));
                let across = out.1 >= out.0;
                let on = |p: &P| if across { p.0 } else { p.1 };
                // Of the points in one line the nearest to the dimension.
                let far = |p: &P| if across { (p.1 - q[0].1).abs() } else { (p.0 - q[0].0).abs() };
                at.sort_by(|x, y| on(x).total_cmp(&on(y)).then(far(x).total_cmp(&far(y))));
                at.dedup_by(|x, y| (on(x) - on(y)).abs() < 1e-6);
                if at.len() < 2 { return Err(NONE) }
                if at.len() > 500 { return Err(("너무 많습니다", "That is too many")) }
                let dim = |a: P, b: P, at: P| Shape::Dim(Dim { measure: Measure::Linear { a, b, angle: if across { 0.0 } else { PI / 2.0 } }, at, text: String::new(), style: self.doc.style.clone() });
                let away = if across { P(0.0, if q[0].1 < b.middle().1 { -1.0 } else { 1.0 }) } else { P(if q[0].0 < b.middle().0 { -1.0 } else { 1.0 }, 0.0) };
                let row = away * (8.0 * mm);
                self.draw(match self.word("as").as_str() {
                    "stacked" => at[1..].iter().enumerate().map(|(i, p)| dim(at[0], *p, q[0] + row * i as f64)).collect(),
                    "ordinate" => at.iter().map(|p| Shape::Dim(Dim { measure: Measure::Ordinate { o: at[0], a: *p, x: across }, at: if across { P(p.0, q[0].1) } else { P(q[0].0, p.1) }, text: String::new(), style: self.doc.style.clone() })).collect(),
                    _ => { let mut v: Vec<Shape> = at.windows(2).map(|w| dim(w[0], w[1], q[0])).collect(); if self.yes("whole") && at.len() > 2 { v.push(dim(at[0], at[at.len() - 1], q[0] + row)) } v }
                })
            }
            "dim_jogged" => {
                let (c, r, ..) = self.round(0)?;
                let on = c + (q[0] - c).unit() * r;
                let (d, k) = ((q[1] - on).unit(), on.dist(q[1]));
                if k < EPS { return Err(NONE) }
                let m = on.mid(q[1]);
                let z = d.left() * (self.doc.dims.text * mm * 1.5);
                let text = self.word("label");
                let value = format!("R{}", short(r * self.doc.dims.factor));
                let v = vec![poly([on, m - z * 0.5, m + z * 0.5, q[1]], false), self.head(on, (on - (m - z * 0.5)).unit()), self.letters(q[1] + d * (self.doc.dims.text * mm * 0.6), &if text.is_empty() { value } else { text.replace("<>", &value) }, if d.0 < 0.0 { Along::Right } else { Along::Left }, 0.0)];
                self.draw(v)
            }
            "dim_chamfer" => {
                let (a, b) = self.straight(0)?;
                let d = b - a;
                let (x, y) = (d.0.abs(), d.1.abs());
                if x < EPS || y < EPS { return Err(("비스듬한 선을 고르세요", "Pick a slanted line")) }
                let f = self.doc.dims.factor;
                let words = if (x - y).abs() < 1e-6 { format!("C{}", short(x * f)) } else { format!("{} × {}°", short(x.min(y) * f), short(((x.min(y) / x.max(y)).atan().to_degrees() * 10.0).round() / 10.0)) };
                let m = a.mid(b);
                let side = if q[1].0 < m.0 { -1.0 } else { 1.0 };
                self.draw(vec![Shape::Leader { points: vec![m, q[1], q[1] + P(side * self.doc.dims.text * mm, 0.0)], text: words }])
            }
            // ───────────── changing
            "join" => {
                let from: Vec<&Entity> = self.chosen().into_iter().filter(|e| matches!(e.shape, Shape::Line { .. } | Shape::Arc { .. })).collect();
                if from.len() < 2 { return Err(("한 줄에 놓인 선이나 한 원의 호를 둘 이상 고르세요", "Select two or more lines in one row, or arcs of one circle")) }
                self.unite(&from, self.n("reach").max(0.0) + 1e-6, false)
            }
            "clean_double" => {
                let from = self.chosen_or_all();
                if from.len() > 20_000 { return Err(("너무 많습니다", "That is too many")) }
                self.unite(&from, 1e-6, true)
            }
            "break_points" => self.break_between(q[1], q[2]),
            "measure_out" => {
                let c = self.c(0)?;
                let (step, long) = (self.n("distance"), c.length());
                if step <= 0.0 || long / step > 100_000.0 { return Err(NONE) }
                // It begins at the end that is nearer to where the curve was picked.
                let c = if c.nearest(q[0]) > 0.5 && !c.closed() { c.reversed() } else { c };
                let at = self.along(&c, (1..).map(|i| step * i as f64).take_while(|d| *d < long - 1e-9).collect());
                if at.is_empty() { return Err(("선이 이 간격보다 짧습니다", "The line is shorter than this distance")) }
                if self.word("as") == "pieces" {
                    let e = self.e(0)?;
                    if e.shape.curves().len() != 1 { return Err(("선이나 곡선 하나를 고르세요", "Pick a single line or curve")) }
                    let t: Vec<f64> = std::iter::once(0.0).chain(at.iter().map(|x| x.0)).chain([1.0]).collect();
                    return Ok(Self::replace(e, t.windows(2).map(|w| from_curve(&c.sub(w[0], w[1]))).collect()));
                }
                let k = self.n("size") / 2.0;
                self.draw(at.iter().map(|(_, p, d)| if self.word("as") == "ticks" { line(*p - d.left() * k, *p + d.left() * k) } else { Shape::Point { p: *p } }).collect())
            }
            "array_path" => {
                let from = self.chosen();
                if from.is_empty() { return Err(EMPTY) }
                let way = self.e(1)?.shape.curves();
                let n = self.count("copies").max(2);
                if way.is_empty() { return Err(FLAT) }
                if n * from.len() > 200_000 { return Err(("너무 많습니다", "That is too many")) }
                let long: f64 = way.iter().map(Curve::length).sum();
                let round = way[0].start().dist(way[way.len() - 1].end()) < 1e-6;
                let step = long / if round { n } else { n - 1 } as f64;
                let mut places = vec![];
                let mut before = 0.0;
                for (i, c) in way.iter().enumerate() {
                    let l = c.length();
                    let last = i + 1 == way.len();
                    let here: Vec<f64> = (places.len()..n).map(|k| step * k as f64 - before).take_while(|d| *d < l - 1e-9 || last && *d < l + 1e-6).collect();
                    places.extend(self.along(c, here));
                    before += l;
                }
                let first = places.first().ok_or(NONE)?.2.angle();
                // Where the path begins at the reference point, the original is the first of them.
                let there = usize::from(places[0].1.dist(q[0]) < 1e-9);
                let add = places[there..].iter().flat_map(|(_, p, d)| { let m = if self.yes("turn") { Map::turn(q[0], d.angle() - first) } else { Map::ONE }.then(&Map::shift(*p - q[0])); from.iter().map(move |e| Self::like(e, e.shape.moved(&m))).collect::<Vec<_>>() }).collect();
                Ok(Change { add, ..Change::default() })
            }
            "scale_to" => { let (a, b) = (q[0].dist(q[1]), q[0].dist(q[2])); if a < EPS || b < EPS { return Err(NONE) } self.copies(1, |_| Map::scale(q[0], b / a, b / a)) }
            "trim_many" => {
                let limit = self.e(0)?.shape.curves();
                let mut set: Vec<Entity> = vec![];
                for (i, p) in q.iter().enumerate().skip(1) {
                    let e = self.e(i)?;
                    let old = set.iter().position(|x| x.id == e.id);
                    let s = modify::trim(&old.map_or(e, |j| &set[j]).shape, *p, &limit).ok_or(("두 선이 만나지 않습니다", "These do not meet"))?;
                    match old { Some(j) => set[j].shape = s, None => set.push(Self::with(e, s)) }
                }
                Ok(Change { set, ..Change::default() })
            }
            "info_section" => {
                let loops: Vec<Vec<P>> = self.boundary()?.iter().map(|l| flat_chain(&l.iter().flat_map(Shape::curves).collect::<Vec<_>>(), 1e-3)).filter(|l| l.len() > 2).collect();
                let (a, c, ix, iy, ixy) = section(&loops);
                if a.abs() < 1e-12 { return Err(NONE) }
                let (m, d) = ((ix + iy) / 2.0, ((ix - iy) / 2.0).hypot(ixy));
                Ok(Change { told: vec![("넓이", "Area", self.say(a)), ("무게중심 X", "Centroid X", self.say(c.0)), ("무게중심 Y", "Centroid Y", self.say(c.1)), ("단면 2차 모멘트 Ix", "Second moment Ix", self.say(ix)), ("단면 2차 모멘트 Iy", "Second moment Iy", self.say(iy)), ("Ixy", "Ixy", self.say(ixy)), ("가장 큰 I", "Largest I", self.say(m + d)), ("가장 작은 I", "Smallest I", self.say(m - d)), ("회전 반지름 X", "Radius of gyration X", self.say((ix / a).max(0.0).sqrt())), ("회전 반지름 Y", "Radius of gyration Y", self.say((iy / a).max(0.0).sqrt()))], ..Change::default() })
            }
            _ => Err(("아직 없는 도구입니다", "This tool does not exist")),
        }
    }
    /// Parameter, place and direction at these distances along a curve.
    fn along(&self, c: &Curve, at: Vec<f64>) -> Vec<(f64, P, P)> {
        let long = c.length();
        at.into_iter().map(|d| {
            let t = match c {
                Curve::Line(..) | Curve::Arc(..) => d / long,
                _ => { let (mut a, mut b) = (0.0, 1.0); for _ in 0..40 { let m = (a + b) / 2.0; if c.sub(0.0, m).length() < d { a = m } else { b = m } } (a + b) / 2.0 }
            }.clamp(0.0, 1.0);
            (t, c.at(t), c.tangent(t).unit())
        }).collect()
    }
    /// Pieces that belong together become one, and with `double` whatever is there twice goes.
    fn unite(&self, from: &[&Entity], gap: f64, double: bool) -> R<Change> {
        let mut left: Vec<Entity> = vec![];
        let mut remove = vec![];
        let mut boxes: Vec<Bounds> = vec![];
        let look = |e: &Entity| (e.layer.clone(), e.pen.clone());
        for e in from {
            let mut e = (*e).clone();
            let mut b = e.shape.bounds(self.doc).grown(gap + 1e-6);
            // What it swallows can bring it in touch with others.
            while let Some(i) = (0..left.len()).find(|i| boxes[*i].touches(&b) && (!double || look(&left[*i]) == look(&e)) && (double && same(&left[*i].shape, &e.shape) || merged(&left[*i].shape, &e.shape, gap).is_some())) {
                let o = left.remove(i);
                boxes.remove(i);
                if !(double && same(&o.shape, &e.shape)) { e.shape = merged(&o.shape, &e.shape, gap).ok_or(NONE)? }
                remove.push(e.id);
                e = Entity { shape: e.shape, ..o };
                b = e.shape.bounds(self.doc).grown(gap + 1e-6);
            }
            left.push(e);
            boxes.push(b);
        }
        if remove.is_empty() { return Err(if double { ("겹친 것이 없습니다", "Nothing is there twice") } else { ("이을 수 있는 것이 없습니다", "None of them can be joined") }) }
        let set: Vec<Entity> = left.into_iter().filter(|e| from.iter().any(|o| o.id == e.id && o.shape != e.shape)).collect();
        Ok(Change { told: vec![("없앤 객체", "Entities taken away", remove.len().to_string())], set, remove, ..Change::default() })
    }
    /// The signs of geometric tolerances, about 1.4 letters high around c.
    fn sign(&self, kind: &str, c: P, h: f64) -> Vec<Shape> {
        let at = |x: f64, y: f64| c + P(x * h, y * h);
        let l = |a: f64, b: f64, x: f64, y: f64| line(at(a, b), at(x, y));
        let o = |r: f64| Shape::Circle { c, r: r * h };
        match kind {
            "straight" => vec![l(-0.7, 0.0, 0.7, 0.0)],
            "round" => vec![o(0.6)],
            "cylinder" => vec![o(0.4), l(-0.75, -0.6, -0.25, 0.6), l(0.25, -0.6, 0.75, 0.6)],
            "parallel" => vec![l(-0.55, -0.6, -0.05, 0.6), l(0.05, -0.6, 0.55, 0.6)],
            "square" => vec![l(-0.7, -0.5, 0.7, -0.5), l(0.0, -0.5, 0.0, 0.7)],
            "angle" => vec![l(0.7, -0.5, -0.7, -0.5), l(-0.7, -0.5, 0.6, 0.4)],
            "place" => vec![o(0.45), l(-0.75, 0.0, 0.75, 0.0), l(0.0, -0.75, 0.0, 0.75)],
            "concentric" => vec![o(0.6), o(0.32)],
            "symmetry" => vec![l(-0.4, 0.4, 0.4, 0.4), l(-0.75, 0.0, 0.75, 0.0), l(-0.4, -0.4, 0.4, -0.4)],
            "line" => vec![Shape::Arc { c: at(0.0, -0.3), r: h * 0.65, from: 0.0, sweep: PI }],
            "surface" => vec![Shape::Poly { nodes: vec![Node { p: at(0.65, -0.3), bulge: 1.0 }, Node { p: at(-0.65, -0.3), bulge: 0.0 }], closed: true }],
            "runout" => vec![l(-0.5, -0.6, 0.4, 0.5), self.head(at(0.5, 0.62), P(1.0, 1.2).unit())],
            "runout_all" => vec![l(-0.75, -0.6, 0.0, 0.4), l(0.0, -0.6, 0.6, 0.4), l(-0.75, -0.6, 0.0, -0.6), self.head(at(0.1, 0.62), P(1.0, 1.3).unit()), self.head(at(0.75, 0.62), P(0.8, 1.3).unit())],
            _ => vec![poly([at(-0.75, -0.4), at(0.35, -0.4), at(0.75, 0.4), at(-0.35, 0.4)], true)],
        }
    }
}
