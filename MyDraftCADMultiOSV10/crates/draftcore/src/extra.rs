//! More tools: parabolas, pens taken from a drawing, places, curves point by point, areas.
use crate::geom::*;
use crate::model::*;
use crate::modify;
use crate::more::conic;
use crate::tools::{Change, Fail, Work, EMPTY, FLAT, NONE};

type R<T> = Result<T, Fail>;

/// The parabola through four points, drawn from the outermost to the outermost. There can be two:
/// the one that passes them in the order they were given goes first.
pub fn parabola4(p: &[P]) -> Option<Shape> {
    let c = (p[0] + p[1] + p[2] + p[3]) * 0.25;
    let size = p.iter().map(|q| q.dist(c)).fold(0.0, f64::max);
    if size < EPS { return None }
    let q: Vec<P> = p.iter().map(|x| (*x - c) * (1.0 / size)).collect();
    // The conics through the points are mixtures of two pairs of lines; only the quadratic part counts.
    let pair = |a: P, b: P, c: P, d: P| { let (m, n) = ((b - a).left(), (d - c).left()); (m.0 * n.0, m.0 * n.1 + m.1 * n.0, m.1 * n.1) };
    let (s, t) = (pair(q[0], q[1], q[2], q[3]), pair(q[1], q[2], q[3], q[0]));
    // B² − 4AC = 0 makes a parabola of the mixture s + λt.
    let (k2, k1, k0) = (t.1 * t.1 - 4.0 * t.0 * t.2, 2.0 * s.1 * t.1 - 4.0 * (s.0 * t.2 + t.0 * s.2), s.1 * s.1 - 4.0 * s.0 * s.2);
    let mut mixtures: Vec<(f64, f64, f64)> = vec![];
    if k2.abs() < 1e-12 {
        mixtures.push(t);
        if k1.abs() > 1e-12 { let l = -k0 / k1; mixtures.push((s.0 + l * t.0, s.1 + l * t.1, s.2 + l * t.2)) }
    } else {
        let d = k1 * k1 - 4.0 * k2 * k0;
        if d < 0.0 { return None }
        for l in [(-k1 + d.sqrt()) / (2.0 * k2), (-k1 - d.sqrt()) / (2.0 * k2)] { mixtures.push((s.0 + l * t.0, s.1 + l * t.1, s.2 + l * t.2)) }
    }
    let mut found: Vec<(bool, Shape)> = mixtures.into_iter().filter_map(|(a, b, c2)| {
        let n = if a.abs() >= c2.abs() { P(a, b / 2.0) } else { P(b / 2.0, c2) };
        if n.len() < 1e-12 { return None }
        let (u, w) = (n.unit(), n.unit().left());
        let at: Vec<P> = q.iter().map(|x| P(x.dot(u), x.dot(w))).collect();
        // y = a·x² + b·x + c along the axis, from the three points that lie farthest apart.
        let mut row = at.clone();
        row.sort_by(|a, b| a.0.total_cmp(&b.0));
        let (x, y, z) = (row[0], if row[1].0 - row[0].0 > row[3].0 - row[2].0 { row[1] } else { row[2] }, row[3]);
        if (y.0 - x.0).min(z.0 - y.0) < 1e-7 { return None }
        let (m, k) = ((y.1 - x.1) / (y.0 - x.0), (z.1 - y.1) / (z.0 - y.0));
        let a = (k - m) / (z.0 - x.0);
        if a.abs() < 1e-9 || at.iter().any(|p| (x.1 + m * (p.0 - x.0) + a * (p.0 - x.0) * (p.0 - y.0) - p.1).abs() > 1e-6) { return None }
        // Where the tangents at both ends meet: half way across.
        let slope = m + a * (x.0 - y.0);
        let mid = P((x.0 + z.0) / 2.0, x.1 + slope * (z.0 - x.0) / 2.0);
        let back = |p: P| c + (u * p.0 + w * p.1) * size;
        let row = at.windows(2).all(|w| w[1].0 > w[0].0) || at.windows(2).all(|w| w[1].0 < w[0].0);
        Some((row, conic(back(x), back(mid), back(z), 1.0)))
    }).collect();
    found.sort_by_key(|f| !f.0);
    found.into_iter().next().map(|f| f.1)
}

impl Work<'_> {
    /// None: the tool is none of these.
    pub(crate) fn extra(&self, q: &[P]) -> Option<R<Change>> {
        Some(match self.tool.id {
            "parabola_4p" => parabola4(q).ok_or(("이 네 점을 지나는 포물선은 없습니다", "No parabola passes these four points")).and_then(|s| self.draw(vec![s])),
            "parabola_fd" => self.parabola_fd(q),
            "line_steps" => {
                let turn = self.doc.turn();
                let mut level = self.word("first") == "h";
                let mut v = vec![q[0]];
                for p in &q[1..] { let from = v[v.len() - 1]; let u = if level { P::polar(1.0, turn) } else { P::polar(1.0, turn).left() }; let to = from + u * (*p - from).dot(u); if to.dist(from) > EPS { v.push(to); level = !level } }
                if v.len() < 2 { return Some(Err(NONE)) }
                self.draw(if self.yes("poly") { vec![poly(v, false)] } else { v.windows(2).map(|w| line(w[0], w[1])).collect() })
            }
            "circle_arc" => self.round(0).and_then(|(c, r, ..)| self.draw(vec![Shape::Circle { c, r: r + self.n("more") }])),
            "bounds_box" => {
                let mut b = Bounds::default();
                self.chosen().iter().for_each(|e| b.join(&e.shape.bounds(self.doc)));
                if b.empty() { return Some(Err(EMPTY)) }
                let b = b.grown(self.n("over"));
                self.draw(vec![poly([b.min, P(b.max.0, b.min.1), b.max, P(b.min.0, b.max.1)], true)])
            }
            "spline_add" | "spline_delete" | "spline_append" => self.spline_points(q),
            "segment_arc" | "segment_line" => self.segment(q),
            "poly_straight" => {
                let reach = self.n("reach");
                if reach <= 0.0 { return Some(Err(("0보다 큰 값이어야 합니다", "The value has to be greater than 0"))) }
                self.each(|e| {
                    let Shape::Poly { nodes, closed } = &e.shape else { return None };
                    if nodes.iter().all(|n| n.bulge == 0.0) { return None }
                    let n = nodes.len();
                    let mut v: Vec<P> = vec![];
                    for i in 0..n {
                        v.push(nodes[i].p);
                        if i + 1 == n && !closed { break }
                        if let c @ Curve::Arc(_, r, _, w) = bulged(nodes[i].p, nodes[(i + 1) % n].p, nodes[i].bulge) {
                            let step = 2.0 * (1.0 - (reach / r).min(1.0)).acos();
                            let k = ((w.abs() / step).ceil() as usize).clamp(1, 5000);
                            v.extend((1..k).map(|j| c.at(j as f64 / k as f64)));
                        }
                    }
                    Some(Self::with(e, poly(v, *closed)))
                })
            }
            "gap" => self.gap(q[0]),
            "duplicate" => {
                let from = self.chosen();
                if from.is_empty() { return Some(Err(EMPTY)) }
                let d = Map::turn(P(0.0, 0.0), self.doc.turn()).dir(P(self.n("dx"), self.n("dy")));
                let (pen, layer) = (self.yes("pen"), self.yes("layer"));
                Ok(Change { add: (1..=self.count("copies")).flat_map(|i| { let m = Map::shift(d * i as f64); from.iter().map(move |e| { let mut n = Self::like(e, e.shape.moved(&m)); if pen { n.pen = self.doc.pen.clone() } if layer { n.layer.clone_from(&self.doc.current) } n }).collect::<Vec<_>>() }).collect(), ..Change::default() })
            }
            "delete_area" => self.delete_area(q),
            "paste_points" => {
                if self.clip.is_empty() { return Some(Err(("붙여넣을 것이 없습니다. 먼저 복사하세요", "There is nothing to paste: copy something first"))) }
                let at: Vec<P> = self.chosen().iter().filter_map(|e| if let Shape::Point { p } = e.shape { Some(p) } else { None }).collect();
                if at.is_empty() { return Some(Err(("고른 것 가운데 점이 없습니다", "There is no point among what is selected"))) }
                if at.len() * self.clip.len() > 200_000 { return Some(Err(("너무 많습니다", "That is too many"))) }
                let k = self.n("scale");
                let m = Map::scale(P(0.0, 0.0), k, k).then(&Map::turn(P(0.0, 0.0), self.n("angle")));
                Ok(Change { add: at.iter().flat_map(|p| { let m = m.then(&Map::shift(*p)); self.clip.iter().map(move |e| Self::like(e, e.shape.moved(&m))) }).filter(|e| e.shape.sound()).collect(), ..Change::default() })
            }
            "pen_from" => self.e(0).map(|e| {
                let mut pen = e.pen.clone();
                if self.yes("real") {
                    if let Some(l) = self.doc.layer(&e.layer) { pen = Pen { color: pen.color.or(Some(l.color.clone())), width: pen.width.or(Some(l.width)), line: pen.line.or(Some(l.line.clone())) } }
                }
                Change { pen: Some((pen, self.yes("layer").then(|| e.layer.clone()))), ..Change::default() }
            }),
            "frame" => {
                if q[0].dist(q[1]) < EPS { return Some(Err(NONE)) }
                let mut name = self.word("name").trim().to_string();
                if name.is_empty() { name = (1..).map(|i| format!("UCS {i}")).find(|n| !self.doc.frames.contains_key(n)).unwrap_or_default() }
                Ok(Change { frame: Some((name, [q[0].0, q[0].1, norm((q[1] - q[0]).angle())])), ..Change::default() })
            }
            "info_inside" => self.boundary().map(|loops| {
                let curves: Vec<Curve> = loops.iter().flatten().flat_map(Shape::curves).collect();
                let flat: Vec<Vec<P>> = loops.iter().map(|l| flat_chain(&l.iter().flat_map(Shape::curves).collect::<Vec<_>>(), 1e-3)).collect();
                let far = curves.iter().map(|c| c.distance(q[0])).fold(f64::INFINITY, f64::min);
                let word = if far < 1e-6 { "선 위 / on the line" } else if inside(&flat, q[0]) { "안쪽 / inside" } else { "바깥쪽 / outside" };
                Change { told: vec![("점의 자리", "The point is", word.into()), ("테두리까지", "To the boundary", self.say(far))], ..Change::default() }
            }),
            _ => return None,
        })
    }

    fn parabola_fd(&self, q: &[P]) -> R<Change> {
        let (a, b) = self.straight(1)?;
        let d = (b - a).unit();
        let foot = a + d * (q[0] - a).dot(d);
        let f = foot.dist(q[0]) / 2.0;
        if f < EPS { return Err(("초점이 준선 위에 있습니다", "The focus lies on the directrix")) }
        let (u, top) = ((q[0] - foot).unit(), foot.mid(q[0]));
        // x² = 4·f·y seen from the vertex; both ends are taken straight across from the directrix.
        let (x, z) = ((q[2] - top).dot(d), (q[3] - top).dot(d));
        if (x - z).abs() < EPS { return Err(NONE) }
        let at = |x: f64| top + d * x + u * (x * x / (4.0 * f));
        self.draw(vec![conic(at(x), top + d * ((x + z) / 2.0) + u * (x * z / (4.0 * f)), at(z), 1.0)])
    }

    /// The points of a spline: those it passes, or those that pull at it.
    fn spline_points(&self, q: &[P]) -> R<Change> {
        let e = self.e(0)?;
        let mut s = e.shape.clone();
        let near = |v: &[P], p: P| (0..v.len()).min_by(|a, b| v[*a].dist(p).total_cmp(&v[*b].dist(p))).unwrap_or(0);
        // Between which points a place lies: along the curve, or along the lines between the points.
        let between = |legs: Vec<Curve>, p: P| (0..legs.len()).min_by(|a, b| legs[*a].distance(p).total_cmp(&legs[*b].distance(p))).unwrap_or(0) + 1;
        let (points, closed, least, passes) = match &mut s {
            Shape::Fit { points, closed } => (points, *closed, 2, true),
            Shape::Spline { points, closed, degree, .. } => (points, *closed, *degree + 1, false),
            _ => return Err(("스플라인을 고르세요", "Pick a spline")),
        };
        let mut weight = None;
        match self.tool.id {
            "spline_add" => {
                let legs: Vec<Curve> = if passes { through(points, closed).into_iter().filter_map(|b| Nurbs::clamped(3, b.to_vec()).map(Curve::Nurbs)).collect() } else { points.windows(2).map(|w| Curve::Line(w[0], w[1])).chain(closed.then(|| Curve::Line(points[points.len() - 1], points[0]))).collect() };
                let i = between(legs, q[1]);
                points.insert(i, q[1]);
                weight = Some((i, true));
            }
            "spline_delete" => {
                if points.len() <= least.max(2) { return Err(("더 지울 수 없습니다", "It needs all the points it has")) }
                let i = near(points, q[0]);
                points.remove(i);
                weight = Some((i, false));
            }
            _ => {
                if closed { return Err(("닫힌 스플라인에는 끝이 없습니다", "A closed spline has no end")) }
                if points[0].dist(q[0]) < points[points.len() - 1].dist(q[0]) { for p in &q[1..] { points.insert(0, *p) } } else { points.extend(&q[1..]) }
            }
        }
        // Other points than the knots and weights were made for.
        if let Shape::Spline { points, weights, knots, .. } = &mut s {
            knots.clear();
            match weight { Some((i, true)) if !weights.is_empty() => weights.insert(i, 1.0), Some((i, false)) if !weights.is_empty() => { weights.remove(i); } _ => if weights.len() != points.len() { weights.clear() } }
        }
        if !s.sound() || s.curves().is_empty() { return Err(NONE) }
        Ok(Change { set: vec![Self::with(e, s)], ..Change::default() })
    }

    /// One segment of a polyline becomes an arc through a place, or straight.
    fn segment(&self, q: &[P]) -> R<Change> {
        let e = self.e(0)?;
        let Shape::Poly { nodes, closed } = &e.shape else { return Err(NONE) };
        let i = modify::piece(&e.shape, q[0]).ok_or(NONE)?.0;
        let mut nodes = nodes.clone();
        let (a, b) = (nodes[i].p, nodes[(i + 1) % nodes.len()].p);
        nodes[i].bulge = if self.tool.id == "segment_line" { 0.0 } else { match arc3(a, q[1], b) { Some(Curve::Arc(_, _, _, w)) => bulge(w), _ => 0.0 } };
        let s = Shape::Poly { nodes, closed: *closed };
        if s == e.shape { return Err(("바꿀 것이 없습니다", "There is nothing to change")) }
        if !s.sound() { return Err(NONE) }
        Ok(Change { set: vec![Self::with(e, s)], ..Change::default() })
    }

    /// An opening of the set width around the place.
    fn gap(&self, p: P) -> R<Change> {
        let c = self.c(0)?;
        if !matches!(c, Curve::Line(..) | Curve::Arc(..)) { return Err(FLAT) }
        let (size, l, t) = (self.n("size"), c.length(), c.nearest(p));
        let half = size / 2.0 / l;
        if half <= 0.0 || size >= l - EPS { return Err(("틈이 선보다 짧아야 합니다", "The gap has to be shorter than the line")) }
        if !c.closed() && (t - half < 1e-9 || t + half > 1.0 - 1e-9) {
            // At an end the line only becomes shorter, by what lies on it.
            if self.e(0)?.shape.curves().len() > 1 { return Err(("모서리에서 더 떨어진 곳을 고르세요", "Pick a place farther from the corner")) }
        }
        let on = |t: f64| c.at(if c.closed() { t.rem_euclid(1.0) } else { t.clamp(0.0, 1.0) });
        let (a, b) = (on(t - half), on(t + half));
        // A circle turned clockwise would lose the other part.
        if matches!(c, Curve::Arc(_, _, _, w) if w < 0.0) && c.closed() { self.break_between(b, a) } else { self.break_between(a, b) }
    }

    /// Takes away what lies inside a drawn area, and what it cuts if that is wanted.
    fn delete_area(&self, q: &[P]) -> R<Change> {
        let area = [q.to_vec()];
        let wide = Bounds::of(q.iter().copied());
        let sides: Vec<Curve> = (0..q.len()).map(|i| Curve::Line(q[i], q[(i + 1) % q.len()])).collect();
        let touch = self.yes("touch");
        let remove: Vec<u32> = self.doc.entities.iter().filter(|e| self.doc.free(e)).filter(|e| {
            if let Shape::Point { p } = e.shape { return inside(&area, p) }
            let b = e.shape.bounds(self.doc);
            if b.empty() || !b.touches(&wide) || !touch && !b.within(&wide) { return false }
            let c = e.shape.strokes(self.doc);
            if c.is_empty() { return inside(&area, b.middle()) }
            let cut = c.iter().any(|c| sides.iter().any(|s| !meet(s, c).is_empty()));
            let held = c.iter().any(|c| inside(&area, c.at(0.5)));
            if touch { cut || held } else { !cut && c.iter().all(|c| inside(&area, c.at(0.5))) }
        }).map(|e| e.id).collect();
        if remove.is_empty() { Err(("이 안에는 지울 것이 없습니다", "There is nothing to delete in it")) } else { Ok(Change { remove, ..Change::default() }) }
    }
}
