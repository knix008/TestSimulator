//! What each tool does with what was picked. The same function draws the preview and makes the change.
use crate::calc::{self, Vars};
use crate::construct::*;
use crate::geom::*;
use crate::model::*;
use crate::modify;
use crate::table::{Kind, Tool, Want};
use serde_json::{Map as Json, Value};
use std::f64::consts::{PI, TAU};
use std::rc::Rc;

#[derive(Clone, Debug)]
pub struct Pick {
    pub p: P,
    pub id: Option<u32>,
    /// The options as they were when this was picked.
    pub o: Rc<Json<String, Value>>,
}
/// Words in both languages.
pub type Fail = (&'static str, &'static str);
type R<T> = Result<T, Fail>;

#[derive(Clone, Debug, Default)]
pub struct Change {
    pub add: Vec<Entity>,
    pub set: Vec<Entity>,
    pub remove: Vec<u32>,
    pub blocks: Vec<(String, Block)>,
    pub clip: Option<Vec<Entity>>,
    /// These entities before (true) or after the place of the other; None: at the very end.
    pub order: Option<(Vec<u32>, bool, Option<u32>)>,
    /// What was measured: name in both languages, value.
    pub told: Vec<(&'static str, &'static str, String)>,
    /// The pen, and the layer, for what is drawn from now on.
    pub pen: Option<(Pen, Option<String>)>,
    /// A system of coordinates to make and to use.
    pub frame: Option<(String, [f64; 3])>,
}

pub struct Work<'a> {
    pub doc: &'a Doc,
    pub tool: &'static Tool,
    pub picks: &'a [Pick],
    pub opts: &'a Json<String, Value>,
    pub selection: &'a [u32],
    pub clip: &'a [Entity],
    pub vars: &'a Vars,
}

pub fn fits(want: Want, e: &Entity, p: P) -> bool {
    match want {
        Want::Point => false,
        Want::Any => true,
        Want::Curve => !e.shape.curves().is_empty() && !matches!(e.shape, Shape::Leader { .. } | Shape::Solid { .. }),
        Want::Line => matches!(modify::piece(&e.shape, p), Some((_, Curve::Line(..), _))) && matches!(e.shape, Shape::Line { .. } | Shape::Poly { .. }),
        Want::Round => matches!(e.shape, Shape::Circle { .. } | Shape::Arc { .. }) || matches!(e.shape, Shape::Poly { .. }) && matches!(modify::piece(&e.shape, p), Some((_, Curve::Arc(..), _))),
        Want::Text => matches!(e.shape, Shape::Text(_)),
        Want::Poly => matches!(e.shape, Shape::Poly { .. }),
        Want::Dim => matches!(&e.shape, Shape::Dim(d) if matches!(d.measure, Measure::Aligned { .. } | Measure::Linear { .. })),
        Want::Insert => matches!(e.shape, Shape::Insert { .. }),
        Want::Hatch => matches!(e.shape, Shape::Hatch { .. }),
    }
}

pub(crate) const NONE: Fail = ("그런 도형은 없습니다", "There is no such shape");
pub(crate) const FLAT: Fail = ("직선·원·호에만 쓸 수 있습니다", "This works with lines, circles and arcs only");
pub(crate) const EMPTY: Fail = ("먼저 고르세요", "Select something first");

impl Work<'_> {
    fn raw<'b>(&'b self, o: &'b Json<String, Value>, k: &str) -> Option<&'b Value> {
        o.get(k)
    }
    fn number_in(&self, o: &Json<String, Value>, k: &str) -> f64 {
        let kind = self.tool.opts.iter().find(|o| o.k == k).map(|o| o.kind);
        let usual = match kind { Some(Kind::Length(v) | Kind::Angle(v) | Kind::Factor(v) | Kind::Count(v)) => v, _ => 0.0 };
        let v = match self.raw(o, k) { Some(Value::Number(n)) => n.as_f64().unwrap_or(usual), Some(Value::String(s)) => calc::value(s, self.vars).unwrap_or(usual), _ => usual };
        if matches!(kind, Some(Kind::Angle(_))) { v.to_radians() } else { v }
    }
    pub(crate) fn n(&self, k: &str) -> f64 {
        self.number_in(self.opts, k)
    }
    /// The angle that was set, seen from the x of the coordinates in use.
    pub(crate) fn turned(&self) -> f64 {
        self.n("angle") + self.doc.turn()
    }
    pub(crate) fn count(&self, k: &str) -> usize {
        self.n(k).round().clamp(1.0, 10_000.0) as usize
    }
    fn yes_in(&self, o: &Json<String, Value>, k: &str) -> bool {
        let usual = self.tool.opts.iter().any(|o| o.k == k && matches!(o.kind, Kind::Check(true)));
        self.raw(o, k).and_then(Value::as_bool).unwrap_or(usual)
    }
    pub(crate) fn yes(&self, k: &str) -> bool {
        self.yes_in(self.opts, k)
    }
    fn word_in(&self, o: &Json<String, Value>, k: &str) -> String {
        let usual = self.tool.opts.iter().find(|o| o.k == k).map_or("", |o| match o.kind { Kind::Words(w) => w, Kind::Choice(c) => c[0].0, Kind::Pattern => "lines", _ => "" });
        self.raw(o, k).and_then(Value::as_str).unwrap_or(usual).to_string()
    }
    pub(crate) fn word(&self, k: &str) -> String {
        self.word_in(self.opts, k)
    }
    fn p(&self, i: usize) -> P {
        self.picks[i].p
    }
    fn points(&self) -> Vec<P> {
        self.picks.iter().map(|p| p.p).collect()
    }
    pub(crate) fn e(&self, i: usize) -> R<&Entity> {
        self.picks[i].id.and_then(|id| self.doc.get(id)).ok_or(("객체를 고르세요", "Pick an entity"))
    }
    /// The curve that was picked, of a polyline only the segment.
    pub(crate) fn c(&self, i: usize) -> R<Curve> {
        Ok(modify::piece(&self.e(i)?.shape, self.p(i)).ok_or(FLAT)?.1)
    }
    fn touch(&self, i: usize) -> R<Touch> {
        Touch::of(&self.c(i)?).ok_or(FLAT)
    }
    pub(crate) fn straight(&self, i: usize) -> R<(P, P)> {
        match self.c(i)? { Curve::Line(a, b) => Ok((a, b)), _ => Err(("직선을 고르세요", "Pick a straight line")) }
    }
    pub(crate) fn round(&self, i: usize) -> R<(P, f64, f64, f64)> {
        match self.c(i)? { Curve::Arc(c, r, s, w) => Ok((c, r, s, w)), _ => Err(("원이나 호를 고르세요", "Pick a circle or an arc")) }
    }
    fn nodes(&self, i: usize) -> R<(Vec<Node>, bool)> {
        match &self.e(i)?.shape { Shape::Poly { nodes, closed } => Ok((nodes.clone(), *closed)), _ => Err(("폴리라인을 고르세요", "Pick a polyline")) }
    }
    pub(crate) fn chosen(&self) -> Vec<&Entity> {
        self.selection.iter().filter_map(|id| self.doc.get(*id)).filter(|e| self.doc.free(e)).collect()
    }
    pub(crate) fn new(&self, shape: Shape) -> Entity {
        Entity { id: 0, layer: self.doc.current.clone(), pen: self.doc.pen.clone(), shape }
    }
    pub(crate) fn draw(&self, shapes: Vec<Shape>) -> R<Change> {
        let add: Vec<Entity> = shapes.into_iter().filter(Shape::sound).map(|s| self.new(s)).collect();
        if add.is_empty() { Err(NONE) } else { Ok(Change { add, ..Change::default() }) }
    }
    fn one(&self, s: Option<Shape>) -> R<Change> {
        self.draw(s.into_iter().collect())
    }
    pub(crate) fn like(e: &Entity, shape: Shape) -> Entity {
        Entity { id: 0, shape, ..e.clone() }
    }
    pub(crate) fn with(e: &Entity, shape: Shape) -> Entity {
        Entity { shape, ..e.clone() }
    }
    /// A line of the set length at an angle, begun, halved or ended at p.
    fn stroke(&self, p: P, a: f64) -> Shape {
        let d = P::polar(self.n("length"), a);
        match self.word("from").as_str() { "middle" => line(p - d * 0.5, p + d * 0.5), "end" => line(p - d, p), _ => line(p, p + d) }
    }
    /// What the selection becomes: `at(i)` is the map of copy i.
    pub(crate) fn copies(&self, n: usize, at: impl Fn(usize) -> Map) -> R<Change> {
        let from = self.chosen();
        if from.is_empty() { return Err(EMPTY) }
        let dress = |mut e: Entity| { if self.yes("pen") { e.pen = self.doc.pen.clone() } if self.yes("layer") { e.layer.clone_from(&self.doc.current) } e };
        let mut c = Change::default();
        let keep = self.yes("keep");
        for i in 1..=n {
            let m = at(i);
            for e in &from {
                let s = e.shape.moved(&m);
                if !s.sound() { continue }
                if i == 1 && !keep { c.set.push(dress(Self::with(e, s))) } else { c.add.push(dress(Self::like(e, s))) }
            }
        }
        Ok(c)
    }
    fn corner(&self, make: impl Fn(&Shape, P, &Shape, P, bool) -> Option<modify::Corner>) -> R<Change> {
        let (a, b) = (self.e(0)?, self.e(1)?);
        let same = a.id == b.id;
        let c = make(&a.shape, self.p(0), &b.shape, self.p(1), same).ok_or(("이 둘 사이에는 만들 수 없습니다", "This cannot be made between these two"))?;
        let mut out = Change::default();
        if let Some(s) = c.first { if s != a.shape { out.set.push(Self::with(a, s)) } }
        if let Some(s) = c.second { if s != b.shape { out.set.push(Self::with(b, s)) } }
        if let Some(s) = c.joint { out.add.push(Self::like(a, s)) }
        Ok(out)
    }
    pub(crate) fn boundary(&self) -> R<Vec<Vec<Shape>>> {
        let mut loops: Vec<Vec<Shape>> = vec![];
        let mut loose = vec![];
        for e in self.chosen() {
            match &e.shape {
                s @ (Shape::Poly { closed: true, .. } | Shape::Circle { .. }) => loops.push(vec![s.clone()]),
                Shape::Hatch { .. } | Shape::Text(_) | Shape::Dim(_) => {}
                s => loose.extend(s.strokes(self.doc)),
            }
        }
        for (c, closed) in chains(loose, 1e-4) { if closed { loops.push(c.iter().map(from_curve).collect()) } }
        if loops.is_empty() { Err(("닫힌 테두리가 없습니다", "The boundary is not closed")) } else { Ok(loops) }
    }
    pub(crate) fn say(&self, l: f64) -> String {
        let s = DimStyle { trim_zeros: true, decimals: self.doc.dims.decimals.max(4), ..self.doc.dims.clone() };
        write_length(l, &s)
    }
    fn degrees(&self, a: f64) -> String {
        write_angle(a, &DimStyle { angle_decimals: 4, ..self.doc.dims.clone() })
    }

    pub fn run(&self) -> R<Change> {
        let q = self.points();
        let told = |v: Vec<(&'static str, &'static str, String)>| Ok(Change { told: v, ..Change::default() });
        match self.tool.id {
            // ───────────── lines
            "line" => {
                let mut v: Vec<Shape> = q.windows(2).map(|w| line(w[0], w[1])).collect();
                if self.yes("closed") && q.len() > 2 { v.push(line(q[q.len() - 1], q[0])) }
                self.draw(v)
            }
            "line_angle" => self.draw(vec![self.stroke(q[0], self.turned())]),
            "line_h" => self.draw(vec![self.stroke(q[0], self.doc.turn())]),
            "line_v" => self.draw(vec![self.stroke(q[0], self.doc.turn() + PI / 2.0)]),
            "rect" => { let b = Map::turn(q[0], -self.turned()).at(q[1]) - q[0]; if b.0.abs() < EPS || b.1.abs() < EPS { return Err(NONE) } self.draw(vec![rectangle(q[0], q[1], self.turned(), &self.word("corner"), self.n("size"))]) }
            "rect_size" => { let d = P(self.n("width"), self.n("height")); let a = if self.yes("middle") { q[0] - Map::turn(P(0.0, 0.0), self.turned()).dir(d) * 0.5 } else { q[0] }; self.draw(vec![rectangle(a, Map::turn(a, self.turned()).at(a + d), self.turned(), "sharp", 0.0)]) }
            "parallel_point" | "parallel" => {
                let e = self.e(0)?;
                let s = if self.tool.id == "parallel" && matches!(e.shape, Shape::Poly { .. }) { from_curve(&self.c(0)?) } else { e.shape.clone() };
                let (d, side) = if self.tool.id == "parallel" { (self.n("distance"), self.p(0)) } else { let c = &s.curves(); let w = c.iter().map(|c| match c { Curve::Line(..) => c.whole().distance(q[1]), Curve::Arc(o, r, ..) => (o.dist(q[1]) - r).abs(), _ => c.distance(q[1]) }).fold(f64::INFINITY, f64::min); (w, q[1]) };
                self.draw((1..=self.count("count")).map_while(|i| modify::offset(&s, d * i as f64, side)).collect())
            }
            "bisector" => { let (a, b) = (self.straight(0)?, self.straight(1)?); let x = cross(a.0, a.1, b.0, b.1).ok_or(("평행한 선입니다", "The lines are parallel"))?; let side = |l: (P, P), p: P| l.0 + (l.1 - l.0).unit() * (p - l.0).dot((l.1 - l.0).unit()); let (u, v) = ((side(a, q[0]) - x).unit(), (side(b, q[1]) - x).unit()); self.draw(bisectors(a, b, x + u + v, self.n("length"), self.count("count"))) }
            "tangent_pc" => { let f = feet(&self.c(1)?.whole(), q[0]); self.one(f.into_iter().min_by(|a, b| a.dist(q[1]).total_cmp(&b.dist(q[1]))).map(|f| line(q[0], f))) }
            "tangent_cc" => { let l = common_tangents(&self.c(0)?.whole(), &self.c(1)?.whole()); self.one(l.into_iter().min_by(|a, b| (a.0.dist(q[0]) + a.1.dist(q[1])).total_cmp(&(b.0.dist(q[0]) + b.1.dist(q[1])))).map(|l| line(l.0, l.1))) }
            "tangent_orth" => { let (a, b) = self.straight(0)?; let (c, r, ..) = self.round(1)?; let u = (b - a).unit(); let f = if (q[1] - c).dot(u) >= 0.0 { c + u * r } else { c - u * r }; let end = a + u * (f - a).dot(u); let d = if end.dist(f) > EPS { (end - f).unit() } else { u.left() }; self.draw(vec![line(f, f + d * self.n("length"))]) }
            "perpendicular" | "relative_angle" => { let c = self.c(0)?; let t = c.tangent(c.nearest(q[1])); let a = if self.tool.id == "perpendicular" { PI / 2.0 } else { self.n("angle") }; let d = P::polar(self.n("length") / 2.0, t.angle() + a); self.draw(vec![line(q[1] - d, q[1] + d)]) }
            "drop" => { let f = plumbs(&self.c(1)?.whole(), q[0]); self.one(f.into_iter().min_by(|a, b| a.dist(q[1]).total_cmp(&b.dist(q[1]))).map(|f| line(q[0], f))) }
            "polygon" => self.draw(vec![polygon(q[0], q[1], self.count("sides"))]),
            "polygon_side" => { let n = self.count("sides").max(3); let d = q[1] - q[0]; self.draw(vec![polygon(q[0], q[0] + Map::turn(P(0.0, 0.0), PI / n as f64).dir(d) * (1.0 / (PI / n as f64).cos()), n)]) }
            "polygon_two" => self.draw(vec![polygon_side(q[0], q[1], self.count("sides"))]),
            "star" => { let n = self.count("sides").clamp(2, 5000); let k = self.n("ratio").clamp(0.01, 100.0); self.draw(vec![poly((0..2 * n).map(|i| q[0] + Map::turn(P(0.0, 0.0), PI * i as f64 / n as f64).dir(q[1] - q[0]) * if i % 2 == 0 { 1.0 } else { k }), true)]) }
            "freehand" => self.draw(vec![poly(q, false)]),
            "cross_line" => { let (c, r, ..) = self.round(0)?; let l = r + self.n("over"); self.draw(vec![line(c - P(l, 0.0), c + P(l, 0.0)), line(c - P(0.0, l), c + P(0.0, l))]) }
            // ───────────── circles
            "circle" => self.draw(vec![Shape::Circle { c: q[0], r: q[0].dist(q[1]) }]),
            "circle_r" => self.draw(vec![Shape::Circle { c: q[0], r: self.n("radius") }]),
            "circle_2p" => self.draw(vec![Shape::Circle { c: q[0].mid(q[1]), r: q[0].dist(q[1]) / 2.0 }]),
            "circle_2pr" => { let r = self.n("radius"); self.one(circles(q[0], r, q[1], r).into_iter().min_by(|a, b| a.dist(q[2]).total_cmp(&b.dist(q[2]))).map(|c| Shape::Circle { c, r })) }
            "circle_3p" => self.one(centre3(q[0], q[1], q[2]).map(|c| Shape::Circle { c, r: c.dist(q[0]) })),
            "circle_same" => { let (c, ..) = self.round(0)?; self.draw(vec![Shape::Circle { c, r: c.dist(q[1]) }]) }
            "circle_t1" | "circle_t2" | "circle_t3" => {
                let free = match self.tool.id { "circle_t1" => 1, "circle_t2" => 2, _ => 3 };
                let t: Vec<(Touch, P)> = (0..3).map(|i| Ok((if i < free { self.touch(i)? } else { Touch::Round(q[i], 0.0) }, q[i]))).collect::<R<_>>()?;
                self.one(nearest_touch(touching([t[0].0, t[1].0, t[2].0]), &t).map(|(c, r)| Shape::Circle { c, r }))
            }
            "circle_ttr" => { let (a, b, r) = (self.touch(0)?, self.touch(1)?, self.n("radius")); self.one(nearest_touch(touching_two(a, b, r).into_iter().map(|c| (c, r)).collect(), &[(a, q[0]), (b, q[1])]).map(|(c, r)| Shape::Circle { c, r })) }
            "circle_in" => {
                // The largest circle inside: it touches three of the sides and crosses none.
                let c = self.e(0)?.shape.curves();
                let flat = [flat_chain(&c, 0.01)];
                let t: Vec<Touch> = c.iter().take(24).filter_map(Touch::of).collect();
                let mut best: Option<(P, f64)> = None;
                for i in 0..t.len() { for j in i + 1..t.len() { for k in j + 1..t.len() { for (o, r) in touching([t[i], t[j], t[k]]) {
                    if best.is_none_or(|b| r > b.1 + 1e-9) && inside(&flat, o) && c.iter().all(|c| c.distance(o) > r - 1e-6) { best = Some((o, r)) }
                } } } }
                self.one(best.map(|(c, r)| Shape::Circle { c, r }))
            }
            // ───────────── curves
            "arc" => { let (s, e) = ((q[1] - q[0]).angle(), (q[2] - q[0]).angle()); let w = if self.yes("reverse") { -norm(s - e) } else { norm(e - s) }; self.draw(vec![Shape::Arc { c: q[0], r: q[0].dist(q[1]), from: norm(s), sweep: w }]) }
            "arc_3p" => self.one(arc3(q[0], q[1], q[2]).map(|a| from_curve(&a))),
            "arc_2pr" | "arc_2pa" | "arc_2pl" | "arc_2ph" => {
                let d = q[0].dist(q[1]);
                let sweep = match self.tool.id {
                    "arc_2pr" => { let r = self.n("radius"); if d > 2.0 * r + EPS { return Err(("반지름이 너무 작습니다", "The radius is too small")) } 2.0 * (d / (2.0 * r)).min(1.0).asin() }
                    "arc_2pa" => self.n("angle").abs().min(TAU - 1e-6),
                    "arc_2ph" => 4.0 * (2.0 * self.n("height").abs() / d).atan(),
                    _ => { let k = d / self.n("length"); if !(k < 1.0) { return Err(("호가 두 점보다 짧습니다", "The arc is shorter than the way between the points")) } let (mut a, mut b) = (1e-9, TAU); for _ in 0..80 { let m = (a + b) / 2.0; if 2.0 * (m / 2.0).sin() / m > k { a = m } else { b = m } } a }
                };
                self.one((sweep > 1e-9).then(|| from_curve(&bulged(q[0], q[1], bulge(if self.yes("reverse") { -sweep } else { sweep })))))
            }
            "arc_same" => { let c = from_curve(&self.c(0)?); self.one(modify::offset(&c, self.n("distance"), q[0])) }
            "arc_tangent" => {
                let c = self.c(0)?;
                let (a, d) = if c.nearest(q[0]) < 0.5 { (c.start(), -c.tangent(0.0)) } else { (c.end(), c.tangent(1.0)) };
                let side = d.cross(q[1] - a);
                let to = q[1] - a;
                let sweep = 2.0 * d.cross(to).atan2(d.dot(to));
                let s = match self.word("by").as_str() {
                    "point" => from_curve(&bulged(a, q[1], bulge(sweep))),
                    by => { let turn = |r: f64, w: f64| { let c = a + d.unit().left() * r * side.signum(); Shape::Arc { c, r, from: norm((a - c).angle()), sweep: w * side.signum() } }; if by == "radius" { let r = self.n("radius"); let c = a + d.unit().left() * r * side.signum(); let w = norm(((q[1] - c).angle() - (a - c).angle()) * side.signum()); turn(r, w) } else { let w = self.n("angle").abs(); let r = (to.len() / (2.0 * (w / 2.0).sin())).abs(); turn(r, w) } }
                };
                self.draw(vec![s])
            }
            "spline" => { let n = self.count("degree").clamp(1, 5).min(q.len() - 1); self.draw(vec![Shape::Spline { degree: n, points: q, weights: vec![], knots: vec![], closed: self.yes("closed") }]) }
            "spline_fit" => { let closed = self.yes("closed") && q.len() > 2; self.draw(vec![Shape::Fit { points: q, closed }]) }
            "ellipse" => self.one(ellipse_axes(q[0], q[1], q[2])),
            "ellipse_arc" => {
                let Some(Shape::Ellipse { c, major, ratio, .. }) = ellipse_axes(q[0], q[1], q[2]) else { return Err(NONE) };
                let on = |p: P| { let d = p - c; (d.dot(major.left()) / ratio).atan2(d.dot(major)) };
                let (s, e) = (on(q[3]), on(q[4]));
                self.draw(vec![Shape::Ellipse { c, major, ratio, from: norm(s), sweep: if self.yes("reverse") { -norm(s - e) } else { norm(e - s) } }])
            }
            "plot" => {
                let (x, y) = (self.word("x"), self.word("y"));
                let (a, b, n) = (self.n("first"), self.n("last"), self.count("steps").max(2));
                let mut v = self.vars.clone();
                let pts: Vec<P> = (0..=n).filter_map(|i| { let t = a + (b - a) * i as f64 / n as f64; v.insert("t".into(), t); v.insert("x".into(), t); Some(q[0] + P(calc::value(&x, &v)?, calc::value(&y, &v)?)) }).collect();
                if pts.len() < 2 { return Err(("식을 읽을 수 없습니다", "The formula cannot be read")) }
                self.draw(match self.word("as").as_str() { "lines" => pts.windows(2).map(|w| line(w[0], w[1])).collect(), "poly" => vec![poly(pts, false)], _ => vec![Shape::Fit { points: pts, closed: false }] })
            }
            "gear" => { let mut g = gear(q[0], self.n("module"), self.count("teeth"), self.n("pressure").clamp(0.1, 0.7), self.n("angle")); if !self.yes("pitch") { g.truncate(1) } self.draw(g) }
            "ellipse_foci" => self.one(ellipse_foci(q[0], q[1], q[2])),
            "ellipse_4p" => self.one(ellipse4(&q)),
            "ellipse_c3p" => self.one(ellipse_centre3(q[0], &q[1..4])),
            "ellipse_in" => { let l: Vec<(P, P)> = (0..4).map(|i| self.straight(i)).collect::<R<_>>()?; self.one(ellipse_in(&l)) }
            // ───────────── polylines
            "polyline" => { let nodes = self.path(&q, None); let closed = self.yes("closed") && q.len() > 2; self.draw(vec![Shape::Poly { nodes, closed }]) }
            "node_append" => {
                let e = self.e(0)?;
                let (mut n, closed) = self.nodes(0)?;
                if closed { return Err(("닫힌 폴리라인입니다", "The polyline is closed")) }
                let front = n[0].p.dist(q[0]) < n[n.len() - 1].p.dist(q[0]);
                if front { if let Shape::Poly { nodes, .. } = e.shape.reverted() { n = nodes } }
                n.extend(q[1..].iter().map(|p| Node { p: *p, bulge: 0.0 }));
                let s = Shape::Poly { nodes: n, closed };
                Ok(Change { set: vec![Self::with(e, if front { s.reverted() } else { s })], ..Change::default() })
            }
            "node_add" | "node_delete" | "node_between" | "segments_trim" => self.edit_nodes(&q),
            "poly_parallel" => { let e = self.e(0)?; let add: Vec<Entity> = (1..=self.count("count")).map_while(|i| modify::offset(&e.shape, self.n("distance") * i as f64, q[0])).map(|s| Self::like(e, s)).collect(); if add.is_empty() { Err(NONE) } else { Ok(Change { add, ..Change::default() }) } }
            "poly_join" => {
                let from: Vec<&Entity> = self.chosen().into_iter().filter(|e| matches!(e.shape, Shape::Line { .. } | Shape::Arc { .. } | Shape::Poly { .. } | Shape::Ellipse { .. } | Shape::Spline { .. } | Shape::Fit { .. })).collect();
                if from.is_empty() { return Err(EMPTY) }
                let c = chains(from.iter().flat_map(|e| e.shape.curves()).collect(), self.n("reach").max(1e-9));
                Ok(Change { add: c.iter().map(|(c, closed)| Self::like(from[0], chain_to_poly(c, *closed))).collect(), remove: from.iter().map(|e| e.id).collect(), ..Change::default() })
            }
            // ───────────── writing and filling
            "point" => self.draw(vec![Shape::Point { p: q[0] }]),
            "text" | "mtext" => {
                let multi = self.tool.id == "mtext";
                let text = self.word("text").replace("\\n", "\n");
                if text.trim().is_empty() { return Err(("글을 적으세요", "Write a text first")) }
                let mut t = Text::new(q[0], &text, self.n("height"));
                t.angle = norm(self.turned());
                t.along = match self.word("along").as_str() { "center" => Along::Center, "right" => Along::Right, _ => Along::Left };
                t.up = match self.word("up").as_str() { "bottom" => Up::Bottom, "middle" => Up::Middle, "top" => Up::Top, _ => Up::Base };
                t.font = self.word("font");
                if multi { t.multi = true; t.width = self.n("width").max(0.0); t.spacing = self.n("spacing").max(0.1) } else { t.stretch = self.n("stretch").max(0.05) }
                self.draw(vec![Shape::Text(t)])
            }
            "hatch" | "hatch_sel" => {
                let loops = if self.tool.id == "hatch" {
                    let near: Vec<Curve> = self.doc.entities.iter().filter(|e| self.doc.visible(e) && !matches!(e.shape, Shape::Hatch { .. } | Shape::Text(_) | Shape::Dim(_) | Shape::Leader { .. } | Shape::Image { .. })).flat_map(|e| e.shape.strokes(self.doc)).collect();
                    crate::hatch::around(&near, q[0]).ok_or(("둘러싼 테두리가 없습니다", "Nothing encloses this point"))?
                } else { self.boundary()? };
                self.draw(vec![Shape::Hatch { loops, pattern: self.word("pattern"), scale: self.n("scale").max(1e-6), angle: self.n("angle") }])
            }
            "image" => { let data = self.word("data"); if data.is_empty() { return Err(("그림을 먼저 고르세요", "Choose a picture first")) } let w = self.n("width"); let u = P::polar(w, self.turned()); let k = self.opts.get("ratio").and_then(Value::as_f64).filter(|k| *k > 0.0).unwrap_or(1.0); self.draw(vec![Shape::Image { p: q[0], u, v: u.left() * k, data, name: self.word("name") }]) }
            "solid" => { if q.len() < 3 { return self.draw(vec![line(q[0], q[1])]) } self.draw(vec![Shape::Solid { points: q }]) }
            // ───────────── dimensions
            id @ ("dim_aligned" | "dim_linear" | "dim_h" | "dim_v") => { let (a, b) = (q[0], q[1]); if a.dist(b) < EPS { return Err(NONE) } self.measure(match id { "dim_aligned" => Measure::Aligned { a, b }, "dim_linear" => Measure::Linear { a, b, angle: self.turned() }, "dim_h" => Measure::Linear { a, b, angle: self.doc.turn() }, _ => Measure::Linear { a, b, angle: self.doc.turn() + PI / 2.0 } }, q[2]) }
            "dim_radius" => { let (c, r, ..) = self.round(0)?; self.measure(Measure::Radial { c, on: c + (q[1] - c).unit() * r }, q[1]) }
            "dim_diameter" => { let (c, r, ..) = self.round(0)?; let d = (q[1] - c).unit() * r; self.measure(Measure::Diametric { a: c - d, b: c + d }, q[1]) }
            "dim_arc" => { let (c, r, from, sweep) = self.round(0)?; self.measure(Measure::ArcLength { c, r, from, sweep }, q[1]) }
            "dim_angle" => {
                let (a, b) = (self.straight(0)?, self.straight(1)?);
                let c = cross(a.0, a.1, b.0, b.1).ok_or(("평행한 선입니다", "The lines are parallel"))?;
                // Of the four angles the one in which the dimension is put.
                let (u, v, w) = ((a.1 - a.0).unit(), (b.1 - b.0).unit(), q[2] - c);
                let far = |l: (P, P), d: P| [l.0, l.1].into_iter().max_by(|x, y| (*x - c).dot(d).total_cmp(&(*y - c).dot(d))).filter(|p| (*p - c).dot(d) > EPS).unwrap_or(c + d);
                let mut arms = [u, -u, v, -v].map(|d| (norm(d.angle()), d));
                arms.sort_by(|x, y| x.0.total_cmp(&y.0));
                let at = norm(w.angle());
                let i = arms.iter().rposition(|x| x.0 <= at).unwrap_or(3);
                let pick = |d: P| if d.cross(u).abs() < 1e-9 { far(a, d) } else { far(b, d) };
                self.measure(Measure::Angular { c, a: pick(arms[i].1), b: pick(arms[(i + 1) % 4].1) }, q[2])
            }
            "dim_ordinate" => { let d = q[1] - q[0]; self.measure(Measure::Ordinate { o: { if self.doc.turn().sin().abs() > 1e-9 || self.doc.turn().cos() < 0.0 { return Err(("돌아간 좌표계에서는 좌표 치수를 넣을 수 없습니다", "An ordinate dimension needs coordinates that are not turned")) } let o = P(self.n("ox"), self.n("oy")); self.doc.frame_map().map_or(o, |m| m.at(o)) }, a: q[0], x: d.1.abs() > d.0.abs() }, q[1]) }
            id @ ("dim_baseline" | "dim_continue") => {
                let e = self.e(0)?;
                let Shape::Dim(d) = &e.shape else { return Err(NONE) };
                let (a, b, angle) = match d.measure { Measure::Aligned { a, b } => (a, b, (b - a).angle()), Measure::Linear { a, b, angle } => (a, b, angle), _ => return Err(NONE) };
                let up = { let n = P::polar(1.0, angle).left(); if (d.at - a).dot(n) < 0.0 { -n } else { n } };
                let (mut from, mut last) = (a, b);
                // Begin at the end that is nearer to the pick.
                if id == "dim_continue" && a.dist(q[0]) < b.dist(q[0]) || id == "dim_baseline" && b.dist(q[0]) < a.dist(q[0]) { (from, last) = (b, a) }
                let mut add = vec![];
                for (i, p) in q[1..].iter().enumerate() {
                    let (s, at) = if id == "dim_baseline" { (from, d.at + up * (self.n("distance") * (i + 1) as f64)) } else { (last, d.at) };
                    last = *p;
                    add.push(Self::like(e, Shape::Dim(Dim { measure: Measure::Linear { a: s, b: *p, angle }, at, text: String::new(), style: d.style.clone() })));
                }
                Ok(Change { add, ..Change::default() })
            }
            "leader" => self.draw(vec![Shape::Leader { points: q, text: self.word("text").replace("\\n", "\n") }]),
            // ───────────── changing
            "move" => { let d = q[1] - q[0]; self.copies(self.count("copies"), |i| Map::shift(d * i as f64)) }
            "rotate" => { let a = self.n("angle"); self.copies(self.count("copies"), |i| Map::turn(q[0], a * i as f64)) }
            "rotate_to" => { let a = (q[2] - q[0]).angle() - (q[1] - q[0]).angle(); self.copies(1, |_| Map::turn(q[0], a)) }
            "scale" => { let (x, y) = (self.n("x"), self.n("y")); if x == 0.0 || y == 0.0 { return Err(("배율은 0일 수 없습니다", "The factor cannot be 0")) } self.copies(self.count("copies"), |i| Map::scale(q[0], x.powi(i as i32), y.powi(i as i32))) }
            "mirror" => { if q[0].dist(q[1]) < EPS { return Err(NONE) } self.copies(1, |_| Map::mirror(q[0], q[1])) }
            "move_rotate" => { let (d, a) = (q[1] - q[0], self.n("angle")); self.copies(self.count("copies"), |i| Map::turn(q[0], a * i as f64).then(&Map::shift(d * i as f64))) }
            "rotate_two" => { let (a, b) = (self.n("angle"), self.n("spin")); self.copies(self.count("copies"), |i| Map::turn(q[1], b * i as f64).then(&Map::turn(q[0], a * i as f64))) }
            "array" => {
                let from = self.chosen();
                if from.is_empty() { return Err(EMPTY) }
                let (c, r, turn) = (self.count("cols"), self.count("rows"), Map::turn(P(0.0, 0.0), self.turned()));
                if c * r * from.len() > 200_000 { return Err(("너무 많습니다", "That is too many")) }
                let add = (0..r).flat_map(|j| (0..c).map(move |i| (i, j))).skip(1).flat_map(|(i, j)| { let m = Map::shift(turn.dir(P(self.n("dx") * i as f64, self.n("dy") * j as f64))); from.iter().map(move |e| Self::like(e, e.shape.moved(&m))) }).collect();
                Ok(Change { add, ..Change::default() })
            }
            "array_polar" => {
                let from = self.chosen();
                if from.is_empty() { return Err(EMPTY) }
                let (n, all) = (self.count("copies"), self.n("angle"));
                let step = if (all.abs() - TAU).abs() < 1e-9 { all / n as f64 } else { all / (n.max(2) - 1) as f64 };
                let middle = { let mut b = Bounds::default(); from.iter().for_each(|e| b.join(&e.shape.bounds(self.doc))); b.middle() };
                let add = (1..n).flat_map(|i| { let t = Map::turn(q[0], step * i as f64); let m = if self.yes("turn") { t } else { Map::shift(t.at(middle) - middle) }; from.iter().map(move |e| Self::like(e, e.shape.moved(&m))).collect::<Vec<_>>() }).collect();
                Ok(Change { add, ..Change::default() })
            }
            "align" => { let (u, v) = (q[2] - q[0], q[3] - q[1]); if u.len() < EPS || v.len() < EPS { return Err(NONE) } let k = if self.yes("scale") { v.len() / u.len() } else { 1.0 }; self.copies(1, |_| Map::scale(q[0], k, k).then(&Map::turn(q[0], v.angle() - u.angle())).then(&Map::shift(q[1] - q[0]))) }
            "revert" => self.each(|e| Some(Self::with(e, e.shape.reverted()))),
            "trim" => { let (l, e) = (self.e(0)?, self.e(1)?); let s = modify::trim(&e.shape, q[1], &l.shape.curves()).ok_or(("두 선이 만나지 않습니다", "These do not meet"))?; Ok(Change { set: vec![Self::with(e, s)], ..Change::default() }) }
            "trim_two" => self.corner(|a, p, b, r, same| { if same { return modify::fillet(a, p, b, r, 0.0, true, true) } Some(modify::Corner { first: Some(modify::trim(a, p, &[modify::piece(b, r)?.1])?), second: Some(modify::trim(b, r, &[modify::piece(a, p)?.1])?), joint: None }) }),
            "lengthen" => { let e = self.e(0)?; let s = modify::lengthen(&e.shape, q[0], self.n("amount"), self.yes("total")).ok_or(("이 길이로는 바꿀 수 없습니다", "It cannot get this length"))?; Ok(Change { set: vec![Self::with(e, s)], ..Change::default() }) }
            "offset" => { let mut add = vec![]; for e in self.chosen() { add.extend((1..=self.count("count")).map_while(|i| modify::offset(&e.shape, self.n("distance") * i as f64, q[0])).map(|s| Self::like(e, s))) } if add.is_empty() { Err(NONE) } else { Ok(Change { add, ..Change::default() }) } }
            "bevel" => self.corner(|a, p, b, r, same| modify::bevel(a, p, b, r, self.n("a"), self.n("b"), self.yes("cut"), same)),
            "fillet" => self.corner(|a, p, b, r, same| modify::fillet(a, p, b, r, self.n("radius"), self.yes("cut"), same)),
            "divide" => { let e = self.e(0)?; let v = modify::divide(&e.shape, q[1]).ok_or(("여기서는 나눌 수 없습니다", "It cannot be cut here"))?; Ok(Self::replace(e, v)) }
            "split" => {
                let e = self.e(0)?;
                let n = self.count("count");
                let c = e.shape.curves();
                let [c] = &c[..] else { return Err(("선이나 곡선 하나를 고르세요", "Pick a single line or curve")) };
                match self.word("as").as_str() {
                    "pieces" => Ok(Self::replace(e, modify::split(&e.shape, n))),
                    what => { let ticks = what == "ticks"; let v = modify::even(c, n); let last = if c.closed() { v.len() - 1 } else { v.len() }; self.draw(v[..last].iter().map(|t| { let p = c.at(*t); let d = c.tangent(*t).unit().left() * (self.n("size") / 2.0); if ticks { line(p - d, p + d) } else { Shape::Point { p } } }).collect()) }
                }
            }
            "break_out" => { let e = self.e(0)?; let b = e.shape.bounds(self.doc).grown(1e-6); let others: Vec<Curve> = self.doc.entities.iter().filter(|o| o.id != e.id && self.doc.visible(o) && o.shape.bounds(self.doc).touches(&b)).flat_map(|o| o.shape.curves()).collect(); let v = modify::break_out(&e.shape, q[0], &others).ok_or(("만나는 선이 없습니다", "Nothing crosses it"))?; Ok(Self::replace(e, v)) }
            "stretch" => { let w = Bounds::of([q[0], q[1]]); let d = q[3] - q[2]; self.each(|e| modify::stretch(&e.shape, self.doc, &w, d).map(|s| Self::with(e, s))) }
            "same_pen" => { let m = self.e(0)?; self.each(|e| Some(Entity { pen: m.pen.clone(), layer: m.layer.clone(), ..e.clone() })) }
            "to_pen" => self.each(|e| Some(Entity { pen: self.doc.pen.clone(), layer: if self.yes("layer") { self.doc.current.clone() } else { e.layer.clone() }, ..e.clone() })),
            "explode" | "explode_text" => {
                let mut c = Change::default();
                for e in self.chosen() {
                    let v = match &e.shape { Shape::Text(t) if self.tool.id == "explode_text" => modify::letters(t).into_iter().map(|t| Self::like(e, Shape::Text(t))).collect(), _ if self.tool.id == "explode_text" => vec![], _ => modify::explode(e, self.doc) };
                    if !v.is_empty() { c.remove.push(e.id); c.add.extend(v) }
                }
                if c.remove.is_empty() { Err(("풀 것이 없습니다", "There is nothing to take apart")) } else { Ok(c) }
            }
            "delete" => { let v: Vec<u32> = self.chosen().iter().map(|e| e.id).collect(); if v.is_empty() { Err(EMPTY) } else { Ok(Change { remove: v, ..Change::default() }) } }
            id @ ("order_top" | "order_bottom" | "order_over" | "order_under") => { let v: Vec<u32> = self.chosen().iter().map(|e| e.id).collect(); if v.is_empty() { return Err(EMPTY) } let by = if self.tool.steps.is_empty() { None } else { Some(self.e(0)?.id) }; Ok(Change { order: Some((v, id == "order_bottom" || id == "order_under", by)), ..Change::default() }) }
            // ───────────── blocks and the clipboard
            "block_make" => {
                let from = self.chosen();
                if from.is_empty() { return Err(EMPTY) }
                let mut name = self.word("name").trim().to_string();
                if name.is_empty() { name = (1..).map(|i| format!("block-{i}")).find(|n| !self.doc.blocks.contains_key(n)).unwrap_or_default() }
                if self.doc.blocks.contains_key(&name) { return Err(("같은 이름의 블록이 있습니다", "There is a block of this name")) }
                let b = Block { base: q[0], entities: from.iter().map(|e| Entity { id: 0, ..(*e).clone() }).collect(), hidden: false };
                let mut c = Change { blocks: vec![(name.clone(), b)], ..Change::default() };
                if self.yes("keep") { c.remove = from.iter().map(|e| e.id).collect(); c.add.push(self.new(Shape::Insert { block: name, p: q[0], sx: 1.0, sy: 1.0, angle: 0.0, cols: 1, rows: 1, dx: 0.0, dy: 0.0 })) }
                Ok(c)
            }
            "insert" => { let block = self.word("block"); if !self.doc.blocks.contains_key(&block) { return Err(("블록을 먼저 고르세요", "Choose a block first")) } self.draw(vec![Shape::Insert { block, p: q[0], sx: self.n("x"), sy: self.n("y"), angle: self.turned(), cols: self.count("cols").min(1000) as u32, rows: self.count("rows").min(1000) as u32, dx: self.n("dx"), dy: self.n("dy") }]) }
            id @ ("clip_copy" | "clip_cut") => {
                let from = self.chosen();
                if from.is_empty() { return Err(EMPTY) }
                let m = Map::shift(-q[0]);
                Ok(Change { clip: Some(from.iter().map(|e| Self::like(e, e.shape.moved(&m))).collect()), remove: if id == "clip_cut" { from.iter().map(|e| e.id).collect() } else { vec![] }, ..Change::default() })
            }
            "paste" => { if self.clip.is_empty() { return Err(("붙여넣을 것이 없습니다", "There is nothing to paste")) } let k = self.n("scale"); let m = Map::scale(P(0.0, 0.0), k, k).then(&Map::turn(P(0.0, 0.0), self.n("angle"))).then(&Map::shift(q[0])); Ok(Change { add: self.clip.iter().map(|e| Self::like(e, e.shape.moved(&m))).filter(|e| e.shape.sound()).collect(), ..Change::default() }) }
            // ───────────── measuring
            "info_point" => { let p = self.doc.local(q[0]); told(vec![("X", "X", self.say(p.0)), ("Y", "Y", self.say(p.1)), ("원점 거리", "From the origin", self.say(p.len())), ("각도", "Angle", self.degrees(norm(p.angle())))]) }
            "info_distance" => { let d = Map::turn(P(0.0, 0.0), -self.doc.turn()).dir(q[1] - q[0]); told(vec![("거리", "Distance", self.say(d.len())), ("가로", "In X", self.say(d.0)), ("세로", "In Y", self.say(d.1)), ("각도", "Angle", self.degrees(norm(d.angle())))]) }
            "info_to" => { let c = self.e(0)?.shape.curves(); told(vec![("거리", "Distance", self.say(c.iter().map(|c| c.distance(q[1])).fold(f64::INFINITY, f64::min)))]) }
            "info_angle" => { let (a, b) = (self.straight(0)?, self.straight(1)?); let w = (a.1 - a.0).cross(b.1 - b.0).atan2((a.1 - a.0).dot(b.1 - b.0)).abs(); told(vec![("각도", "Angle", self.degrees(w.min(PI - w))), ("나머지 각도", "Other angle", self.degrees(w.max(PI - w)))]) }
            "info_angle3" => { let w = norm((q[2] - q[0]).angle() - (q[1] - q[0]).angle()); told(vec![("각도", "Angle", self.degrees(w)), ("반대쪽", "The other way", self.degrees(TAU - w))]) }
            "info_length" => { let v = self.chosen(); if v.is_empty() { return Err(EMPTY) } let l: f64 = v.iter().flat_map(|e| e.shape.curves()).map(|c| c.length()).sum(); told(vec![("객체", "Entities", v.len().to_string()), ("전체 길이", "Total length", self.say(l))]) }
            "info_area" => { let c: Vec<Curve> = (0..q.len()).map(|i| Curve::Line(q[i], q[(i + 1) % q.len()])).collect(); told(self.area(&c)) }
            "info_area_sel" => { let c: Vec<Curve> = self.boundary()?.into_iter().flatten().flat_map(|s| s.curves()).collect(); let mut sum = (0.0, 0.0); for l in self.boundary()? { let k: Vec<Curve> = l.iter().flat_map(Shape::curves).collect(); sum.0 += k.iter().map(Curve::swept).sum::<f64>().abs(); } sum.1 = c.iter().map(Curve::length).sum(); told(vec![("넓이", "Area", self.say(sum.0)), ("둘레", "Circumference", self.say(sum.1))]) }
            "info_list" => { let v = self.chosen(); if v.is_empty() { return Err(EMPTY) } let mut out = vec![]; for e in v.iter().take(50) { let b = e.shape.bounds(self.doc); out.push(("객체", "Entity", format!("#{} {} · {}", e.id, e.shape.name(), e.layer))); let l: f64 = e.shape.curves().iter().map(Curve::length).sum(); if l > 0.0 { out.push(("길이", "Length", self.say(l))) } for (i, g) in e.shape.grips().iter().take(12).enumerate() { let _ = i; out.push(("점", "Point", format!("{}, {}", self.say(g.0), self.say(g.1)))) } out.push(("범위", "Extent", format!("{} × {}", self.say(b.size().0), self.say(b.size().1)))) } told(out) }
            _ => self.extra(&q).unwrap_or_else(|| self.more(&q)),
        }
    }
    fn area(&self, c: &[Curve]) -> Vec<(&'static str, &'static str, String)> {
        vec![("넓이", "Area", self.say(c.iter().map(Curve::swept).sum::<f64>().abs())), ("둘레", "Circumference", self.say(c.iter().map(Curve::length).sum()))]
    }
    fn measure(&self, measure: Measure, at: P) -> R<Change> {
        self.draw(vec![Shape::Dim(Dim { measure, at, text: self.word("label"), style: self.doc.style.clone() })])
    }
    pub(crate) fn each(&self, f: impl Fn(&Entity) -> Option<Entity>) -> R<Change> {
        let from = self.chosen();
        if from.is_empty() { return Err(EMPTY) }
        let set: Vec<Entity> = from.into_iter().filter_map(f).collect();
        if set.is_empty() { Err(("바꿀 것이 없습니다", "There is nothing to change")) } else { Ok(Change { set, ..Change::default() }) }
    }
    /// The first part keeps the number of the entity, so that it stays selected and in its place.
    pub(crate) fn replace(e: &Entity, v: Vec<Shape>) -> Change {
        let mut it = v.into_iter();
        match it.next() { Some(f) => Change { set: vec![Self::with(e, f)], add: it.map(|s| Self::like(e, s)).collect(), ..Change::default() }, None => Change { remove: vec![e.id], ..Change::default() } }
    }
    /// The nodes of a polyline drawn point by point, each segment as its options said.
    fn path(&self, q: &[P], start: Option<P>) -> Vec<Node> {
        let mut nodes = vec![Node { p: q[0], bulge: 0.0 }];
        let mut way = start;
        for i in 1..q.len() {
            let o = &self.picks[i].o;
            let (a, b) = (q[i - 1], q[i]);
            let side = if self.yes_in(o, "reverse") { -1.0 } else { 1.0 };
            let k = match self.word_in(o, "seg").as_str() {
                "tangent" => way.map_or(0.0, |d: P| (d.cross(b - a).atan2(d.dot(b - a)) / 2.0).clamp(-1.55, 1.55).tan()),
                "radius" => { let r = self.number_in(o, "radius").max(a.dist(b) / 2.0); side * bulge(2.0 * (a.dist(b) / (2.0 * r)).min(1.0).asin()) }
                "angle" => side * bulge(self.number_in(o, "angle").clamp(-TAU + 0.01, TAU - 0.01)),
                _ => 0.0,
            };
            if let Some(n) = nodes.last_mut() { n.bulge = k }
            way = Some(bulged(a, b, k).tangent(1.0));
            nodes.push(Node { p: b, bulge: 0.0 });
        }
        nodes
    }
    fn edit_nodes(&self, q: &[P]) -> R<Change> {
        let e = self.e(0)?;
        let (mut n, mut closed) = self.nodes(0)?;
        let near = |n: &[Node], p: P| (0..n.len()).min_by(|a, b| n[*a].p.dist(p).total_cmp(&n[*b].p.dist(p))).unwrap_or(0);
        match self.tool.id {
            "node_add" => {
                let (i, c, _) = modify::piece(&e.shape, q[0]).ok_or(NONE)?;
                let t = c.nearest(q[1]);
                let on = c.at(t).dist(q[1]) < 1e-6 && t > 0.0 && t < 1.0;
                let sweep = if let (Curve::Arc(_, _, _, w), true) = (&c, on) { *w } else { 0.0 };
                n[i].bulge = bulge(sweep * t);
                n.insert(i + 1, Node { p: q[1], bulge: bulge(sweep * (1.0 - t)) });
            }
            "node_delete" => { if n.len() < 3 { return Err(("꼭짓점이 둘뿐입니다", "It has only two nodes")) } let i = near(&n, q[0]); n.remove(i); if i > 0 { n[i - 1].bulge = 0.0 } if closed && n.len() < 3 { closed = false } }
            "node_between" => { let (a, b) = (near(&n, q[0]), near(&n, q[1])); let (a, b) = (a.min(b), a.max(b)); if b - a < 2 { return Err(("사이에 꼭짓점이 없습니다", "There is no node between them")) } n.drain(a + 1..b); n[a].bulge = 0.0 }
            _ => {
                if self.picks[0].id != self.picks[1].id { return Err(("같은 폴리라인에서 고르세요", "Pick both on one polyline")) }
                let (i, j) = (modify::piece(&e.shape, q[0]).ok_or(NONE)?.0, modify::piece(&e.shape, q[1]).ok_or(NONE)?.0);
                let (i, j) = (i.min(j), i.max(j));
                let (a, b) = (n[i], n[j]);
                let end = |k: usize| n[(k + 1) % n.len()].p;
                let x = cross(a.p, end(i), b.p, end(j)).ok_or(("평행한 구간입니다", "The segments are parallel"))?;
                if i == j { return Err(NONE) }
                n[i].bulge = 0.0;
                n.splice(i + 1..=j, [Node { p: x, bulge: 0.0 }]);
            }
        }
        let s = Shape::Poly { nodes: n, closed };
        if !s.sound() { return Err(NONE) }
        Ok(Change { set: vec![Self::with(e, s)], ..Change::default() })
    }
}
