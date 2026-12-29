//! What a drawing looks like in space. Three ways that need no guessing by the user: the heights the
//! drawing itself carries for its parts (`Piece`), the views of one part put together, and profiles
//! drawn on both sides of a centre line, turned about it. The answer is a list of commands for the 3D engine.
use crate::geom::{inside, Bounds, Curve, Map, P};
use crate::model::{dashes, flat_chain, Doc, Entity, Shape};
use crate::regions::{strips, Net, Which};
use crate::{dxf, modify, paint};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// How one part of a drawing stands in space. Its outline is taken from the lines as they are at the
/// time of converting; all lengths are in the unit of the drawing.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields)]
pub struct Piece {
    pub name: String,
    /// Which lines: on these layers (none named: every full line), within these boxes [x, y, x, y]
    /// (none: everywhere), of this kind (circle, line, poly …; empty: all).
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub layers: Vec<String>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub within: Vec<[f64; 4]>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub only: String,
    /// Which areas between them: "" all, "each" the inside of every closed shape, "odd" what lies in
    /// an odd number of them; or the areas around `at`; or those not wider than `slim`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub pick: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub at: Vec<P>,
    #[serde(skip_serializing_if = "zero")]
    pub slim: f64,
    /// The lines themselves, this wide.
    #[serde(skip_serializing_if = "zero")]
    pub line: f64,
    /// A rectangle around them, larger by `rim`.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub plate: bool,
    #[serde(skip_serializing_if = "zero")]
    pub rim: f64,
    /// Every round shape becomes a ball, its middle this far above the plane; on the ground it stands on a stem.
    #[serde(skip_serializing_if = "zero")]
    pub ball: f64,
    /// Boxes that stand in no outline: [x, y, z, length, width, height].
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub boxes: Vec<[f64; 6]>,
    /// Moves the outline: x' = a x + c y + e, y' = b x + d y + f.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map: Option<[f64; 6]>,
    /// XY lies on the ground, XZ stands in front, YZ stands at the side.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub plane: String,
    pub low: f64,
    pub high: f64,
    /// The same again, beginning here.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub again: Vec<f64>,
    /// Turned about the line along "x" or "y" at `about` instead of given a height.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub turn: String,
    #[serde(skip_serializing_if = "zero")]
    pub about: f64,
    /// "" a body of its own, or cut from, intersect with, join to the body `of`.
    #[serde(skip_serializing_if = "String::is_empty")]
    pub op: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub of: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub color: String,
    #[serde(skip_serializing_if = "zero")]
    pub clear: f64,
}
fn zero(v: &f64) -> bool {
    *v == 0.0
}
impl Piece {
    /// The same in a unit that is `1/k` as long.
    pub fn scaled(mut self, k: f64) -> Piece {
        let all = [&mut self.slim, &mut self.line, &mut self.rim, &mut self.ball, &mut self.low, &mut self.high, &mut self.about];
        all.into_iter().chain(self.within.iter_mut().flatten()).chain(self.boxes.iter_mut().flatten()).chain(&mut self.again).for_each(|v| *v *= k);
        self.at.iter_mut().for_each(|p| *p = *p * k);
        if let Some(m) = &mut self.map { m[4] *= k; m[5] *= k }
        self
    }
}

/// Commands for the 3D engine; "paint" is for the caller: the bodies made since the last one get this colour.
#[derive(Default)]
pub struct Steps(pub Vec<Value>, Option<Value>);
/// Where an outline stands, and from where to where.
#[derive(Clone, Copy)]
struct Stand<'a> {
    plane: &'a str,
    low: f64,
    high: f64,
}
impl Steps {
    fn add(&mut self, id: &str, params: Value) {
        self.0.push(json!([id, params]));
    }
    fn sketch(&mut self, name: &str, plane: &str, outline: &[Shape]) {
        let mut d = Doc::default();
        for s in outline { d.add(Entity { id: 0, layer: "0".into(), pen: Default::default(), shape: s.clone() }); }
        let text = String::from_utf8_lossy(&dxf::write(&d, &|_, _| String::new())).into_owned();
        self.add("sketch.create", if plane == "XZ" { json!({ "plane": plane, "name": name, "flip": true }) } else { json!({ "plane": plane, "name": name }) });
        self.add("sketch.insert_dxf", json!({ "text": text, "tolerance": 0.001 }));
        self.add("sketch.finish", json!({}));
        self.1 = apart(outline);
    }
    fn raise(&mut self, sketch: &str, s: Stand, op: &str, of: &str, body: &str) {
        // The upright front plane looks forward: what is pulled up goes towards the viewer.
        let start = if s.plane == "XZ" { -(s.low + s.high) } else { s.low };
        let mut v = json!({ "sketch": sketch, "distance": s.high, "start_offset": start, "operation": op });
        if let Some(p) = &self.1 { v["profiles"] = p.clone() }
        if op == "new" { v["body_name"] = json!(body) } else { v["targets"] = json!([of]) }
        self.add("solid.extrude", v);
    }
    fn turn(&mut self, sketch: &str, plane: &str, along: &str, about: f64, op: &str, of: &str, body: &str) {
        let (origin, dir) = match (plane, along) {
            ("XZ", "x") => ([0.0, 0.0, about], [1, 0, 0]),
            ("XZ", _) => ([about, 0.0, 0.0], [0, 0, 1]),
            ("YZ", "x") => ([0.0, 0.0, about], [0, 1, 0]),
            ("YZ", _) => ([0.0, about, 0.0], [0, 0, 1]),
            (_, "x") => ([0.0, about, 0.0], [1, 0, 0]),
            _ => ([about, 0.0, 0.0], [0, 1, 0]),
        };
        let mut v = json!({ "sketch": sketch, "axis": { "origin": origin, "dir": dir }, "angle": 360, "operation": op });
        if let Some(p) = &self.1 { v["profiles"] = p.clone() }
        if op == "new" { v["body_name"] = json!(body) } else { v["targets"] = json!([of]) }
        self.add("solid.revolve", v);
    }
}

/// Where areas meet in a corner, what lies between them would count as an area too: then a point in each of the right ones.
fn apart(outline: &[Shape]) -> Option<Value> {
    let loops: Vec<Vec<Curve>> = outline.iter().map(Shape::curves).collect();
    let mut ends: Vec<P> = loops.iter().flatten().map(Curve::start).collect();
    ends.sort_by(|a, b| a.0.total_cmp(&b.0));
    let size = Bounds::of(ends.iter().copied()).size().len();
    let same = |a: P, b: P| a.dist(b) < size * 1e-6;
    if !(0..ends.len()).any(|i| ends[i + 1..].iter().take_while(|p| p.0 - ends[i].0 < size * 1e-6).any(|p| same(*p, ends[i]))) { return None }
    let flat: Vec<Vec<P>> = loops.iter().map(|l| flat_chain(l, size * 1e-4)).collect();
    let points = loops.iter().filter(|l| l.iter().map(Curve::swept).sum::<f64>() > 0.0).filter_map(|l| {
        let c = l.iter().max_by(|a, b| a.length().total_cmp(&b.length()))?;
        let p = c.at(0.5) + c.tangent(0.5).unit().left() * (c.length() * 1e-3);
        // A circle does not tell whether it is a hole.
        (flat.iter().filter(|f| inside(std::slice::from_ref(f), p)).count() % 2 == 1).then_some(json!({ "point": [p.0, p.1] }))
    });
    Some(points.collect())
}
/// Curves that are neither lines nor arcs become short lines.
fn plain(c: Vec<Curve>, tol: f64) -> Vec<Curve> {
    c.into_iter().flat_map(|c| match c {
        Curve::Line(..) | Curve::Arc(..) => vec![c],
        _ => thinned(&c.flat(tol / 2.0), tol / 2.0).windows(2).map(|w| Curve::Line(w[0], w[1])).collect(),
    }).collect()
}
/// Leaves points out as long as none of them lies further than `tol` from the line.
fn thinned(l: &[P], tol: f64) -> Vec<P> {
    let mut keep = vec![false; l.len()];
    let mut left = vec![(0, l.len().saturating_sub(1))];
    // A closed curve is halved first.
    if l.len() > 3 && l[0].dist(l[l.len() - 1]) < tol { left = vec![(0, l.len() / 2), (l.len() / 2, l.len() - 1)] }
    while let Some((a, b)) = left.pop() {
        keep[a] = true;
        keep[b] = true;
        let line = Curve::Line(l[a], l[b]);
        if let Some((i, d)) = (a + 1..b).map(|i| (i, if l[a].dist(l[b]) < 1e-12 { l[i].dist(l[a]) } else { line.distance(l[i]) })).max_by(|x, y| x.1.total_cmp(&y.1)) {
            if d > tol { left.extend([(a, i), (i, b)]) }
        }
    }
    l.iter().zip(&keep).filter(|(_, k)| **k).map(|(p, _)| *p).collect()
}
/// The shapes of a drawing without its blocks: each with its layer, whether it is closed, and its line type.
struct Drawn {
    layer: String,
    name: &'static str,
    line: String,
    closed: bool,
    chain: Vec<Curve>,
    bounds: Bounds,
}
fn drawn(doc: &Doc, chosen: &[u32], tol: f64) -> Vec<Drawn> {
    let mut left: Vec<(Entity, usize)> = doc.entities.iter().rev().filter(|e| if chosen.is_empty() { doc.visible(e) && e.layer != "frame" } else { chosen.contains(&e.id) }).map(|e| (Entity::clone(e), 0)).collect();
    let mut out = vec![];
    while let Some((e, depth)) = left.pop() {
        if doc.layer(&e.layer).is_some_and(|l| l.construction) { continue }
        let chain = match &e.shape {
            Shape::Insert { .. } => { if depth < 16 { left.extend(modify::explode(&e, doc).into_iter().map(|p| (p, depth + 1))) } continue }
            Shape::Solid { points } => (0..points.len()).map(|i| Curve::Line(points[i], points[(i + 1) % points.len()])).collect(),
            s => s.curves(),
        };
        let chain = plain(chain, tol);
        if chain.is_empty() { continue }
        let mut bounds = Bounds::default();
        chain.iter().for_each(|c| bounds.join(&c.bounds()));
        let closed = chain[0].start().dist(chain[chain.len() - 1].end()) < 1e-6 && (chain.len() > 1 || chain[0].closed());
        out.push(Drawn { layer: e.layer.clone(), name: e.shape.name(), line: paint::style(doc, &e, None).line, closed, chain, bounds });
    }
    out
}

/// The parts of a drawing as its pieces tell. Pieces that find no lines are left out; the names of them are told.
pub fn parts(doc: &Doc) -> (Steps, Vec<String>) {
    let k = doc.unit_mm();
    let b = doc.bounds();
    let all = drawn(doc, &[], if b.empty() { 0.01 } else { b.size().len() * 2e-4 });
    let (mut out, mut lost) = (Steps::default(), vec![]);
    for p in &doc.pieces {
        let n = out.0.len();
        let mut stems = vec![];
        for (i, b) in p.boxes.iter().enumerate() {
            let b = b.map(|v| v * k);
            out.add("solid.box", json!({ "corner": [b[0], b[1], b[2]], "length": b[3], "width": b[4], "height": b[5], "operation": "new", "body_name": if i == 0 { p.name.clone() } else { format!("{} {}", p.name, i + 1) } }));
        }
        let mine: Vec<&Drawn> = if p.boxes.is_empty() { all.iter().filter(|d| {
            (if p.layers.is_empty() { d.line == "continuous" } else { p.layers.contains(&d.layer) }) && (p.only.is_empty() || p.only == d.name)
                && (p.within.is_empty() || p.within.iter().any(|w| d.bounds.within(&Bounds { min: P(w[0], w[1]), max: P(w[2], w[3]) }.grown(1e-6))))
        }).collect() } else { vec![] };
        let map = p.map.map_or(Map::shift(P(0.0, 0.0)), |m| Map { x: P(m[0], m[1]), y: P(m[2], m[3]), o: P(m[4], m[5]) }).then(&Map::scale(P(0.0, 0.0), k, k));
        let plane = if p.plane.is_empty() { "XY" } else { &p.plane };
        let op = if p.op.is_empty() { "new" } else { &p.op };
        if !mine.is_empty() && p.ball > 0.0 {
            for (i, (c, r)) in mine.iter().map(|d| (map.at(d.bounds.middle()), d.bounds.size().0 * k / 2.0)).enumerate() {
                let b = p.ball * k;
                out.add("solid.sphere", json!({ "center": match plane { "XZ" => [c.0, b, c.1], "YZ" => [b, c.0, c.1], _ => [c.0, c.1, b] }, "diameter": 2.0 * r, "operation": "new", "body_name": format!("{} {}", p.name, i + 1) }));
                if plane == "XY" { stems.push((c, r, b)) }
            }
        } else if !mine.is_empty() {
            let outline = outline(p, &mine, &map, k);
            if !outline.is_empty() {
                out.sketch(&p.name, plane, &outline);
                if !p.turn.is_empty() { out.turn(&p.name, plane, &p.turn, p.about * k, op, &p.of, &p.name) } else {
                    for (i, low) in std::iter::once(&p.low).chain(&p.again).enumerate() {
                        out.raise(&p.name, Stand { plane, low: low * k, high: p.high * k }, op, &p.of, &if i == 0 { p.name.clone() } else { format!("{} – {}", p.name, i + 1) });
                    }
                }
            }
        }
        if out.0.len() == n { lost.push(p.name.clone()); continue }
        if op == "new" && !p.color.is_empty() { out.add("paint", json!({ "color": p.color, "opacity": 1.0 - p.clear })) }
        // What a ball above the ground stands on.
        for (i, (c, r, high)) in stems.iter().filter(|s| s.2 > s.1).enumerate() {
            out.add("solid.cylinder", json!({ "base": [c.0, c.1, 0.0], "diameter": r * 0.35, "height": high - r * 0.8, "axis": "Z", "operation": "new", "body_name": format!("{} – {}", p.name, i + 1) }));
        }
        if !stems.is_empty() { out.add("paint", json!({ "color": "#8a6a4a", "opacity": 1 })) }
    }
    (out, lost)
}
fn outline(p: &Piece, mine: &[&Drawn], map: &Map, k: f64) -> Vec<Shape> {
    let chains: Vec<Vec<Curve>> = mine.iter().map(|d| d.chain.iter().map(|c| c.moved(map)).collect()).collect();
    if p.line > 0.0 { return strips(&chains, p.line * k) }
    let mut curves: Vec<Curve> = chains.iter().flatten().cloned().collect();
    let mut b = Bounds::default();
    curves.iter().for_each(|c| b.join(&c.bounds()));
    if p.plate {
        let b = b.grown(p.rim * k);
        return vec![crate::model::chain_to_poly(&frame(&b), true)];
    }
    let about = p.about * k;
    let side = |q: P| match p.turn.as_str() { "" => true, "x" => q.1 > about, _ => q.0 > about };
    if !p.turn.is_empty() {
        let g = b.grown(b.size().len() * 0.01);
        curves.push(if p.turn == "x" { Curve::Line(P(g.min.0, about), P(g.max.0, about)) } else { Curve::Line(P(about, g.min.1), P(about, g.max.1)) });
    }
    let net = Net::new(&curves);
    let rings: Vec<Vec<P>> = chains.iter().zip(mine).filter(|(_, d)| d.closed).map(|(c, _)| flat_chain(c, b.size().len() * 1e-5)).collect();
    let count = |q: P| rings.iter().filter(|r| inside(std::slice::from_ref(r), q)).count();
    if !p.at.is_empty() { return net.outlines(&Which::At(&p.at.iter().map(|q| map.at(*q)).collect::<Vec<_>>())) }
    if p.slim > 0.0 {
        return net.joined(&|f| { let f = &net.faces[f]; let round: f64 = (0..f.flat.len()).map(|i| f.flat[i].dist(f.flat[(i + 1) % f.flat.len()])).sum(); 2.0 * f.area / round < p.slim * k });
    }
    match p.pick.as_str() {
        "each" => net.outlines(&Which::Where(&|q| side(q) && count(q) > 0)),
        "odd" => net.outlines(&Which::Where(&|q| side(q) && count(q) % 2 == 1)),
        _ => net.outlines(&Which::Where(&side)),
    }
}
fn frame(b: &Bounds) -> Vec<Curve> {
    let q = [b.min, P(b.max.0, b.min.1), b.max, P(b.min.0, b.max.1)];
    (0..4).map(|i| Curve::Line(q[i], q[(i + 1) % 4])).collect()
}

// ───────────── the views of one part

/// One view: the lines that belong together, in the place they have on the sheet or in space.
#[derive(Default)]
struct View {
    lines: Vec<Curve>,
    hidden: Vec<Curve>,
    axes: Vec<Curve>,
    /// The insides of hatched areas.
    cut: Vec<Vec<Vec<P>>>,
    /// Closed shapes only: what they enclose together with each other is open.
    shapes: Option<Vec<Vec<P>>>,
    b: Bounds,
    circles: usize,
}
impl View {
    fn moved(&self, m: &Map) -> View {
        let go = |l: &[Curve]| l.iter().map(|c| c.moved(m)).collect::<Vec<_>>();
        let flat = |l: &[Vec<P>]| l.iter().map(|r| r.iter().map(|p| m.at(*p)).collect()).collect::<Vec<Vec<P>>>();
        View { lines: go(&self.lines), hidden: go(&self.hidden), axes: go(&self.axes), cut: self.cut.iter().map(|c| flat(c)).collect(), shapes: self.shapes.as_ref().map(|s| flat(s)), b: Bounds::of([m.at(self.b.min), m.at(self.b.max)]), circles: self.circles }
    }
    fn outlines(&self, net: &Net) -> Vec<Shape> {
        match &self.shapes { Some(s) => net.outlines(&Which::Where(&|p| s.iter().any(|r| inside(std::slice::from_ref(r), p)))), None => net.outlines(&Which::All) }
    }
}
/// The views on a sheet: lines whose boxes touch belong together.
fn views(doc: &Doc, chosen: &[u32]) -> Vec<View> {
    let k = doc.unit_mm();
    let m = Map::scale(P(0.0, 0.0), k, k);
    let b = doc.bounds();
    if b.empty() { return vec![] }
    let all = drawn(doc, chosen, b.size().len() * 1e-5);
    let full = |d: &Drawn| dashes(&d.line).is_empty() && d.name != "hatch" && d.name != "solid";
    let lines: Vec<&Drawn> = all.iter().filter(|d| full(d)).collect();
    // Which of them each belongs to.
    let mut of: Vec<usize> = (0..lines.len()).collect();
    fn top(of: &mut [usize], mut i: usize) -> usize { while of[i] != i { of[i] = of[of[i]]; i = of[i] } i }
    let slack = b.size().len() * 1e-6;
    for i in 0..lines.len() { for j in i + 1..lines.len() { if lines[i].bounds.grown(slack).touches(&lines[j].bounds) { let (a, b) = (top(&mut of, i), top(&mut of, j)); of[a] = b } } }
    // And what stands free within the lines of another one.
    let mut boxes: Vec<(usize, Bounds)> = vec![];
    for (i, d) in lines.iter().enumerate() { let t = top(&mut of, i); match boxes.iter_mut().find(|b| b.0 == t) { Some(b) => b.1.join(&d.bounds), None => boxes.push((t, d.bounds)) } }
    for (i, a) in &boxes { if let Some((j, _)) = boxes.iter().filter(|(j, b)| j != i && a.within(b)).max_by(|x, y| x.1.size().len().total_cmp(&y.1.size().len())) { of[*i] = *j } }
    let mut groups: Vec<(usize, View)> = vec![];
    for (i, d) in lines.iter().enumerate() {
        let t = top(&mut of, i);
        let at = groups.iter().position(|g| g.0 == t).unwrap_or_else(|| { groups.push((t, View { shapes: Some(vec![]), ..View::default() })); groups.len() - 1 });
        let v = &mut groups[at].1;
        v.lines.extend(d.chain.iter().cloned());
        v.b.join(&d.bounds);
        v.circles += usize::from(d.name == "circle");
        if d.closed { if let Some(s) = &mut v.shapes { s.push(flat_chain(&d.chain, slack * 10.0)) } } else { v.shapes = None }
    }
    let mut out: Vec<View> = groups.into_iter().map(|g| g.1).collect();
    let most = out.iter().map(|v| v.b.size().len()).fold(0.0, f64::max);
    out.retain(|v| v.b.size().0 > most * 0.01 && v.b.size().1 > most * 0.01 && v.b.size().len() > most * 0.05);
    for d in all.iter().filter(|d| !full(d)) {
        let mid = d.bounds.middle();
        if ["hatch", "solid"].contains(&d.name) { continue }
        if let Some(v) = out.iter_mut().find(|v| v.b.grown(slack).holds(mid)) {
            if ["center", "dashdot", "divide"].iter().any(|n| d.line.starts_with(n)) { &mut v.axes } else { &mut v.hidden }.extend(d.chain.iter().cloned());
        }
    }
    // Hatched areas with their holes.
    for v in &mut out {
        for e in doc.entities.iter().filter(|e| if chosen.is_empty() { doc.visible(e) } else { chosen.contains(&e.id) }) {
            if let Shape::Hatch { loops, .. } = &e.shape {
                if v.b.grown(slack).holds(e.shape.bounds(doc).middle()) { v.cut.push(loops.iter().map(|l| flat_chain(&l.iter().flat_map(Shape::curves).collect::<Vec<_>>(), slack * 10.0)).collect()) }
            }
        }
    }
    out.into_iter().map(|v| v.moved(&m)).filter(|v| !v.outlines(&Net::new(&v.lines)).is_empty()).collect()
}

/// How far material reaches along the other axis where `s` is on axis `axis`: the least and the most.
fn reach(loops: &[Vec<P>], axis: usize, s: f64) -> Option<(f64, f64)> {
    let of = |p: P| if axis == 0 { (p.0, p.1) } else { (p.1, p.0) };
    let mut out: Option<(f64, f64)> = None;
    for l in loops { for i in 0..l.len() {
        let (a, b) = (of(l[i]), of(l[(i + 1) % l.len()]));
        if (a.0 - s) * (b.0 - s) > 0.0 || a.0 == b.0 { continue }
        let v = a.1 + (b.1 - a.1) * (s - a.0) / (b.0 - a.0);
        out = Some(out.map_or((v, v), |o| (o.0.min(v), o.1.max(v))));
    } }
    out
}
/// Three axes: 0 x, 1 y (away from the viewer of the front), 2 z.
struct Placed {
    v: View,
    net: Net,
    out: Vec<Shape>,
    flat: Vec<Vec<P>>,
    u: usize,
    w: usize,
    /// Its own line of sight, and whether the viewer stands at its far end.
    deep: usize,
    far: bool,
}
impl Placed {
    fn new(v: View, u: usize, w: usize, far: bool, size: f64) -> Placed {
        let net = Net::new(&v.lines);
        let out = v.outlines(&net);
        let flat = out.iter().map(|s| flat_chain(&s.curves(), size * 2e-5)).collect();
        Placed { v, net, out, flat, u, w, deep: 3 - u - w, far }
    }
    fn plane(&self) -> &'static str {
        ["YZ", "XZ", "XY"][self.deep]
    }
    /// 0 when an axis of space runs along the sheet, 1 when up it.
    fn axis(&self, a: usize) -> Option<usize> {
        if self.u == a { Some(0) } else if self.w == a { Some(1) } else { None }
    }
    fn round(&self) -> Option<(P, f64)> {
        match &self.out[..] { [Shape::Circle { c, r }] => Some((*c, *r)), _ => None }
    }
    /// The surface that is seen over a part of this view, as far as another view tells: how deep it lies.
    fn seen(&self, b: &Bounds, other: &Placed, slack: f64) -> Option<f64> {
        let s = (0..3).find(|a| self.axis(*a).is_some() && other.axis(*a).is_some())?;
        let (mine, theirs) = (self.axis(s)?, other.axis(s)?);
        let (from, to) = if mine == 0 { (b.min.0, b.max.0) } else { (b.min.1, b.max.1) };
        let at = |v: f64| reach(&other.flat, theirs, v).map(|r| if self.far { r.1 } else { r.0 });
        let e = (to - from) * 1e-4;
        let mut all: Vec<f64> = (0..=16).filter_map(|i| at(from + e + (to - from - 2.0 * e) * i as f64 / 16.0)).collect();
        let mut jumps = false;
        for p in other.flat.iter().flatten() {
            let v = if theirs == 0 { p.0 } else { p.1 };
            if v < from + 2.0 * e || v > to - 2.0 * e { continue }
            if let (Some(a), Some(b)) = (at(v - e), at(v + e)) { all.extend([a, b]); jumps |= (a - b).abs() > slack * 50.0 }
        }
        // A step within the part belongs to another one that stands in front of or behind it.
        all.into_iter().reduce(if self.far != jumps { f64::max } else { f64::min })
    }
    /// Lines of this view along the axis `deep` at `s` on the axis `on`: from where to where.
    fn span(&self, on: usize, deep: usize, s: f64, slack: f64) -> Option<(f64, f64)> {
        let (a, d) = (self.axis(on)?, self.axis(deep)?);
        let get = |p: P, i: usize| if i == 0 { p.0 } else { p.1 };
        let within = |p: P| inside(&self.flat, p);
        let lines = if self.v.hidden.is_empty() { &self.v.lines } else { &self.v.hidden };
        lines.iter().filter_map(|c| match c {
            Curve::Line(p, q) if (get(*p, a) - s).abs() < slack && (get(*q, a) - s).abs() < slack => {
                let n = (*q - *p).unit().left() * (slack * 3.0);
                let m = p.mid(*q);
                // A line on the edge of the view is no hole.
                (within(m + n) && within(m - n)).then(|| (get(*p, d).min(get(*q, d)), get(*p, d).max(get(*q, d))))
            }
            _ => None,
        }).reduce(|a, b| (a.0.min(b.0), a.1.max(b.1)))
    }
}

/// The names bodies and sketches get.
fn word(ko: bool, k: &str) -> String {
    let (a, b) = match k { "front" => ("정면", "Front"), "top" => ("평면", "Top"), "side" => ("측면", "Side"), "hole" => ("구멍", "Hole"), "part" => ("부품", "Part"), _ => ("축", "Turned part") };
    if ko { a } else { b }.into()
}
/// Which of the views is the front, the top and the side one, and whether the side is seen from the left.
type Found = (usize, Option<usize>, Option<usize>, bool);
fn arrange(v: &[View]) -> Option<Found> {
    if !(2..=4).contains(&v.len()) { return None }
    let most = v.iter().map(|v| v.b.size().len()).fold(0.0, f64::max);
    let near = |a: f64, b: f64| (a - b).abs() < most * 0.004;
    let over = |a: &Bounds, b: &Bounds| near(a.min.0, b.min.0) && near(a.max.0, b.max.0) && (a.min.1 > b.max.1 || b.min.1 > a.max.1);
    let beside = |a: &Bounds, b: &Bounds| near(a.min.1, b.min.1) && near(a.max.1, b.max.1) && (a.min.0 > b.max.0 || b.min.0 > a.max.0);
    let mut best: Option<(usize, Found)> = None;
    for f in 0..v.len() {
        let top = (0..v.len()).find(|i| *i != f && over(&v[*i].b, &v[f].b));
        let side = (0..v.len()).find(|i| *i != f && beside(&v[*i].b, &v[f].b));
        // The depth both tell has to be the same.
        if let (Some(t), Some(s)) = (top, side) { if !near(v[t].b.size().1, v[s].b.size().0) { continue } }
        let n = usize::from(top.is_some()) + usize::from(side.is_some());
        let above = top.is_none_or(|t| v[t].b.min.1 > v[f].b.min.1);
        let right = side.is_some_and(|s| v[s].b.min.0 > v[f].b.min.0);
        // Two views only: the left one is the front, and of two above each other the one with fewer holes.
        let good = 4 * n + usize::from(n == 1 && (right || top.is_some_and(|t| v[t].circles > v[f].circles || v[t].circles == v[f].circles && !above)));
        if n > 0 && best.as_ref().is_none_or(|b| good > b.0) { best = Some((good, (f, top, side, side.is_some() && above != right))) }
    }
    best.map(|b| b.1)
}

/// The part that all views show: what every one of them has room for, with the holes they tell of.
fn joined(v: Vec<View>, (f, top, side, left): Found, ko: bool) -> Option<Steps> {
    let size = v.iter().map(|v| v.b.size().len()).fold(0.0, f64::max);
    let slack = size * 1e-4;
    // Views differ by what was rounded: the largest counts, and they meet in the middle.
    let of = |i: Option<usize>| i.map_or(P(0.0, 0.0), |i| v[i].b.size());
    let all = [of(Some(f)).0.max(of(top).0), of(side).0.max(of(top).1), of(Some(f)).1.max(of(side).1)];
    // `o`: the lower front left corner of the whole.
    let place = |o: [f64; 3]| {
        let mid = |a: usize| o[a] + all[a] / 2.0;
        let shift = |i: usize, x: usize, y: usize| v[i].moved(&Map::shift(P(mid(x), mid(y)) - v[i].b.middle()));
        let mut p = vec![("front", Placed::new(shift(f, 0, 2), 0, 2, false, size))];
        if let Some(t) = top { p.push(("top", Placed::new(shift(t, 0, 1), 0, 1, true, size))) }
        if let Some(s) = side { let v = shift(s, 1, 2); p.push(("side", Placed::new(if left { v.moved(&Map { x: P(-1.0, 0.0), y: P(0.0, 1.0), o: P(2.0 * mid(1), 0.0) }) } else { v }, 1, 2, !left, size))) }
        p
    };
    let mut o = [0.0; 3];
    let mut p = place(o);
    let body = word(ko, "part");
    let mut out = Steps::default();
    // Seen as a circle from one side: turned.
    let round = |p: &[(&'static str, Placed)]| p.iter().enumerate().find_map(|(i, (_, a))| {
        let (c, _) = a.round()?;
        let (j, on) = p.iter().enumerate().find_map(|(j, (_, b))| if i == j || b.round().is_some() { None } else { Some((j, (0..3).find(|x| a.axis(*x).is_some() && b.axis(*x).is_some())?)) })?;
        Some((j, on, if a.axis(on)? == 0 { c.0 } else { c.1 }))
    });
    let mut about = None;
    if let Some((j, ..)) = round(&p) {
        // The profile stands in a plane through the axis.
        o[p[j].1.deep] = -all[p[j].1.deep] / 2.0;
        p = place(o);
        about = round(&p);
    }
    if let Some((j, on, c)) = about {
        let b = &p[j].1;
        // The axis runs along the other axis of the profile.
        let along = if b.axis(on)? == 0 { "y" } else { "x" };
        let half = halved(&b.v, &b.net, along, c);
        if half.is_empty() { return None }
        out.sketch(&word(ko, p[j].0), b.plane(), &half);
        out.turn(&word(ko, p[j].0), b.plane(), along, c, "new", "", &body);
    } else {
        // One view may tell all: what the others show follows from its heights.
        let one = (0..p.len()).filter_map(|i| levels(&p, i, &all, slack).filter(|l| l.exact).map(|l| (l.at.len(), i))).min().map(|o| o.1);
        for i in one.map_or(0..p.len(), |i| i..i + 1) {
            let (name, a) = (word(ko, p[i].0), &p[i].1);
            let deep = all[a.deep];
            let first = i == 0 || one.is_some();
            let levels = levels(&p, i, &all, slack).filter(|l| !l.whole).map(|l| l.at);
            if first && levels.is_none() {
                out.sketch(&name, a.plane(), &a.out);
                out.raise(&name, Stand { plane: a.plane(), low: 0.0, high: deep }, "new", "", &body);
                continue;
            }
            match levels {
                Some(l) => {
                    let tool = if first { body.clone() } else { name.clone() };
                    for (n, (near, faces)) in l.iter().enumerate() {
                        let sketch = if n == 0 { name.clone() } else { format!("{name} {}", n + 1) };
                        out.sketch(&sketch, a.plane(), &a.net.joined(&|f| faces.contains(&f)));
                        let s = if a.far { Stand { plane: a.plane(), low: 0.0, high: *near } } else { Stand { plane: a.plane(), low: *near, high: deep - near } };
                        out.raise(&sketch, s, if n == 0 { "new" } else { "join" }, &tool, &tool);
                    }
                    if !first { out.add("solid.combine", json!({ "target": body, "tools": [tool], "operation": "intersect" })) }
                }
                None if a.out.len() == 1 && (a.out[0].curves().iter().map(Curve::swept).sum::<f64>() - all[a.u] * all[a.w]).abs() < slack * size => {}
                None => { out.sketch(&name, a.plane(), &a.out); out.raise(&name, Stand { plane: a.plane(), low: 0.0, high: deep }, "intersect", &body, "") }
            }
        }
    }
    // Holes: a closed line within a view whose edges another view shows as hidden lines, or cut open.
    let mut n = 0;
    let told = p.iter().any(|q| !q.1.v.hidden.is_empty());
    for (i, (_, a)) in p.iter().enumerate() {
        let l = levels(&p, i, &all, slack).map(|l| l.at);
        let mut holes: Vec<(usize, Bounds, Option<(f64, f64)>)> = a.net.inner().into_iter().map(|g| {
            let b = a.net.bounds(g);
            let span = p.iter().enumerate().filter(|(j, _)| *j != i).find_map(|(_, (_, o))| {
                let on = (0..3).find(|x| a.axis(*x).is_some() && o.axis(*x).is_some())?;
                let (from, to) = if a.axis(on)? == 0 { (b.min.0, b.max.0) } else { (b.min.1, b.max.1) };
                let (s, t) = (o.span(on, a.deep, from, slack * 3.0)?, o.span(on, a.deep, to, slack * 3.0)?);
                let both = (s.0.max(t.0), s.1.min(t.1));
                (both.1 - both.0 > slack * 10.0).then_some(both)
            });
            (g, b, span)
        }).collect();
        let level = |f: usize| l.as_ref().and_then(|l| l.iter().find(|l| l.1.contains(&f)).map(|l| l.0));
        for h in 0..holes.len() {
            if holes[h].2.is_some() { continue }
            let (g, b, _) = holes[h];
            // Holes of the same size are alike.
            let like = holes.iter().find(|o| o.2.is_some() && (o.1.size() - b.size()).len() < slack * 5.0).and_then(|o| o.2);
            // Without any hidden line a circle is a hole, unless it stands higher than what is around it, or another one is in it.
            let turned = about.is_some() && a.round().is_some_and(|c| c.0.dist(b.middle()) < slack * 5.0);
            let bare = !told && !turned && matches!(a.net.ring(g)[..], [Shape::Circle { .. }]) && a.net.face_at(b.middle()).is_some_and(|f| level(f) == a.net.around(g).and_then(level)) && !holes.iter().any(|o| o.0 != g && o.1.within(&b));
            holes[h].2 = like.or(if bare { Some((o[a.deep], o[a.deep] + all[a.deep])) } else { None });
        }
        for (g, _, span) in holes {
            let Some((from, to)) = span else { continue };
            n += 1;
            let name = format!("{} {n}", word(ko, "hole"));
            out.sketch(&name, a.plane(), &a.net.ring(g));
            out.raise(&name, Stand { plane: a.plane(), low: from, high: to - from }, "cut", &body, "");
        }
    }
    out.add("paint", json!({ "color": "#8fa3b8", "opacity": 1 }));
    Some(out)
}
/// The areas of a view at the depth where each is seen.
struct Levels {
    at: Vec<(f64, Vec<usize>)>,
    /// All of them at the edge of the whole.
    whole: bool,
    /// The other views show nothing that does not follow from them.
    exact: bool,
}
/// None: they do not agree with the other views.
fn levels(p: &[(&str, Placed)], i: usize, all: &[f64; 3], slack: f64) -> Option<Levels> {
    let a = &p[i].1;
    if a.v.shapes.is_some() && a.net.inner().is_empty() || p.len() < 2 { return None }
    let mut out: Vec<(f64, Vec<usize>)> = vec![];
    let mut each: Vec<(Bounds, f64)> = vec![];
    let whole = if a.far { all[a.deep] } else { 0.0 };
    for f in (0..a.net.faces.len()).filter(|f| a.net.faces[*f].area > 0.0) {
        let b = a.net.bounds(f);
        let near = p.iter().enumerate().filter(|(j, _)| *j != i).filter_map(|(_, o)| a.seen(&b, &o.1, slack)).reduce(if a.far { f64::min } else { f64::max })?;
        // Arcs were measured along short lines.
        let near = if (near - whole).abs() < slack { whole } else { near };
        each.push((b, near));
        match out.iter_mut().find(|l| (l.0 - near).abs() < slack * 5.0) { Some(l) => l.1.push(f), None => out.push((near, vec![f])) }
    }
    let mut exact = true;
    // Everything the others show has to be there still.
    for (_, o) in p.iter().enumerate().filter(|(j, _)| *j != i).map(|(_, o)| o) {
        let on = (0..3).find(|x| a.axis(*x).is_some() && o.axis(*x).is_some())?;
        let mine = a.axis(on)?;
        for n in 0..200 {
            let s = all[on] * (n as f64 + 0.5) / 200.0;
            let Some(r) = reach(&o.flat, o.axis(on)?, s) else { continue };
            let there = each.iter().filter(|(b, _)| if mine == 0 { b.min.0 <= s && s <= b.max.0 } else { b.min.1 <= s && s <= b.max.1 }).map(|e| e.1);
            let Some(t) = there.reduce(if a.far { f64::max } else { f64::min }) else { return None };
            let (seen, back) = if a.far { (r.1 - t, r.0) } else { (t - r.0, all[a.deep] - r.1) };
            if seen > slack * 10.0 { return None }
            exact &= seen > -slack * 10.0 && back < slack * 10.0;
        }
    }
    // The largest first: the others are joined to it.
    if a.far { out.sort_by(|a, b| a.0.total_cmp(&b.0)) } else { out.sort_by(|a, b| b.0.total_cmp(&a.0)) }
    let whole = out.len() == 1 && (out[0].0 - whole).abs() < slack * 5.0;
    Some(Levels { at: out, whole, exact })
}

// ───────────── profiles about a centre line

/// What lies on the far side of an axis along "x" or "y"; hatched areas alone when they reach as far.
fn halved(v: &View, net: &Net, along: &str, about: f64) -> Vec<Shape> {
    let mut lines = v.lines.clone();
    let g = v.b.grown(v.b.size().len() * 0.01);
    lines.push(if along == "x" { Curve::Line(P(g.min.0, about), P(g.max.0, about)) } else { Curve::Line(P(about, g.min.1), P(about, g.max.1)) });
    let side = |q: P| if along == "x" { q.1 > about } else { q.0 > about };
    let split = Net::new(&lines);
    let whole: Vec<Vec<P>> = v.outlines(net).iter().map(|s| flat_chain(&s.curves(), v.b.size().len() * 1e-5)).collect();
    let extent = |l: &[Shape]| { let mut b = Bounds::default(); l.iter().flat_map(Shape::curves).for_each(|c| b.join(&c.bounds())); b };
    let all = split.outlines(&Which::Where(&|q| side(q) && inside(&whole, q)));
    if !v.cut.is_empty() {
        // Without hatching, but farther out than what has it: a hole beside the axis, not a groove around it.
        let axis = usize::from(along != "x");
        let far = |q: P| if axis == 0 { (q.0, q.1) } else { (q.1, q.0) };
        let behind = |q: P| split.faces.iter().filter(|f| f.area > 0.0).any(|f| {
            let mid = split.within(f);
            side(mid) && v.cut.iter().any(|h| inside(h, mid)) && reach(std::slice::from_ref(&f.flat), axis, far(q).0).is_some_and(|r| r.0 < far(q).1)
        });
        let cut = split.outlines(&Which::Where(&|q| side(q) && inside(&whole, q) && (v.cut.iter().any(|h| inside(h, q)) || behind(q))));
        let (a, b) = (extent(&all), extent(&cut));
        let s = v.b.size().len() * 1e-3;
        if !b.empty() && if along == "x" { (a.min.0 - b.min.0).abs() < s && (a.max.0 - b.max.0).abs() < s && (a.max.1 - b.max.1).abs() < s } else { (a.min.1 - b.min.1).abs() < s && (a.max.1 - b.max.1).abs() < s && (a.max.0 - b.max.0).abs() < s } { return cut }
    }
    all
}
/// The centre line a view is alike on both sides of: "x" or "y", and where.
fn centre(v: &View) -> Option<(&'static str, f64)> {
    if v.circles > 0 { return None }
    let (size, mid) = (v.b.size(), v.b.middle());
    let near = size.len() * 2e-3;
    let long = |along: usize| v.axes.iter().find_map(|c| match c {
        Curve::Line(a, b) if along == 0 && (a.1 - b.1).abs() < near && (a.1 - mid.1).abs() < near && (a.0 - b.0).abs() > size.0 * 0.9 => Some(a.1),
        Curve::Line(a, b) if along == 1 && (a.0 - b.0).abs() < near && (a.0 - mid.0).abs() < near && (a.1 - b.1).abs() > size.1 * 0.9 => Some(a.0),
        _ => None,
    });
    let (along, about) = match (long(0), long(1)) { (Some(y), None) => ("x", y), (None, Some(x)) => ("y", x), _ => return None };
    // Every corner of the outline has its counterpart.
    let flat: Vec<Vec<P>> = v.outlines(&Net::new(&v.lines)).iter().map(|s| flat_chain(&s.curves(), size.len() * 1e-4)).collect();
    let axis = usize::from(along == "y");
    let n = 100;
    let (from, to) = if axis == 0 { (v.b.min.0, v.b.max.0) } else { (v.b.min.1, v.b.max.1) };
    (0..n).all(|i| reach(&flat, axis, from + (to - from) * (i as f64 + 0.5) / n as f64).is_none_or(|r| (r.0 + r.1 - 2.0 * about).abs() < near * 2.0)).then_some((along, about))
}
fn turned(v: &[View], ko: bool) -> Option<Steps> {
    let mut out = Steps::default();
    let mut least = P(f64::INFINITY, f64::INFINITY);
    let found: Vec<(&View, (&str, f64))> = v.iter().filter_map(|v| Some((v, centre(v)?))).collect();
    for (v, _) in &found { least = P(least.0.min(v.b.min.0), least.1.min(v.b.min.1)) }
    for (i, (v, (along, about))) in found.into_iter().enumerate() {
        let v = v.moved(&Map::shift(least * -1.0));
        let about = about - if along == "x" { least.1 } else { least.0 };
        let half = halved(&v, &Net::new(&v.lines), along, about);
        if half.is_empty() { continue }
        let name = if i == 0 { word(ko, "") } else { format!("{} {}", word(ko, ""), i + 1) };
        out.sketch(&name, "XY", &half);
        out.turn(&name, "XY", along, about, "new", "", &name);
        // Bores: hidden lines on both sides.
        let of = |p: P| if along == "x" { (p.0, p.1 - about) } else { (p.1, p.0 - about) };
        let lines: Vec<(f64, f64, f64)> = v.hidden.iter().filter_map(|c| match c { Curve::Line(a, b) if (of(*a).1 - of(*b).1).abs() < 1e-6 => Some((of(*a).0.min(of(*b).0), of(*a).0.max(of(*b).0), of(*a).1)), _ => None }).collect();
        let slack = v.b.size().len() * 1e-3;
        for (n, (a, b, r)) in lines.iter().filter(|l| l.2 > slack && lines.iter().any(|o| (o.2 + l.2).abs() < slack && (o.0 - l.0).abs() < slack && (o.1 - l.1).abs() < slack)).enumerate() {
            let sketch = format!("{name} – {} {}", word(ko, "hole"), n + 1);
            let b = if along == "x" { Bounds { min: P(*a, about), max: P(*b, about + r) } } else { Bounds { min: P(about, *a), max: P(about + r, *b) } };
            out.sketch(&sketch, "XY", &[crate::model::chain_to_poly(&frame(&b), true)]);
            out.turn(&sketch, "XY", along, about, "cut", &name, "");
        }
        out.add("paint", json!({ "color": "#8fa3b8", "opacity": 1 }));
    }
    (!out.0.is_empty()).then_some(out)
}

// ───────────── what the window needs

/// Which ways there are for a drawing, the best one, and a height that suits its size.
pub fn ways(doc: &Doc, chosen: &[u32]) -> Value {
    let v = views(doc, chosen);
    let mut l = vec![];
    if chosen.is_empty() && !doc.pieces.is_empty() { l.push("parts") }
    if arrange(&v).is_some() { l.push("views") }
    if v.iter().any(|v| centre(v).is_some()) { l.push("axis") }
    let mut b = Bounds::default();
    v.iter().for_each(|v| b.join(&v.b));
    if b.empty() { if let Some(o) = crate::convert::outline(doc, chosen) { b = o.bounds() } }
    let least = if b.empty() { 0.0 } else { b.size().0.min(b.size().1).max(b.size().len() * 0.05) * 0.15 };
    let ten = 10f64.powf(least.max(1e-3).log10().floor());
    let high = [1.0, 1.5, 2.0, 3.0, 4.0, 5.0, 6.0, 8.0, 10.0].into_iter().map(|n| n * ten).min_by(|a, b| (a - least).abs().total_cmp(&(b - least).abs())).unwrap_or(10.0);
    let best = l.first().copied().unwrap_or(if v.is_empty() { "walls" } else { "solid" });
    json!({ "ways": l, "best": best, "high": (high * 1e6).round() / 1e6, "wall": ((high / 5.0).max(0.001) * 1e6).round() / 1e6 })
}
/// The commands of one way.
pub fn make(doc: &Doc, chosen: &[u32], how: &str, ko: bool) -> Option<(Steps, Vec<String>)> {
    match how {
        "parts" => { let (s, lost) = parts(doc); (!s.0.is_empty()).then_some((s, lost)) }
        "views" => { let v = views(doc, chosen); let f = arrange(&v)?; joined(v, f, ko).map(|s| (s, vec![])) }
        "axis" => turned(&views(doc, chosen), ko).map(|s| (s, vec![])),
        _ => None,
    }
}
