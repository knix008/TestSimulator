//! Between drawings and models: the outlines of a drawing that can become a solid, and the views of
//! a model set out on a sheet at their real size.
use crate::geom::{Bounds, Map, P};
use crate::model::{Doc, Entity, Layer, Node, Paper, Pen, Shape};
use crate::{dxf, modify, paint};

/// The curves of a drawing in millimetres, with the lower left corner at 0,0. `chosen`: only these
/// entities; otherwise all that is seen, without the frame of a sheet. Words, dimensions, hatches,
/// pictures, construction lines and lines with gaps (centres, hidden edges) are no outlines.
pub fn outline(doc: &Doc, chosen: &[u32]) -> Option<Doc> {
    let mut out = Doc::default();
    let mut left: Vec<(Entity, usize)> = doc.entities.iter().filter(|e| if chosen.is_empty() { doc.visible(e) && e.layer != "frame" } else { chosen.contains(&e.id) }).map(|e| (Entity::clone(e), 0)).collect();
    while let Some((e, depth)) = left.pop() {
        if doc.layer(&e.layer).is_some_and(|l| l.construction) { continue }
        match &e.shape {
            Shape::Insert { .. } => if depth < 16 { left.extend(modify::explode(&e, doc).into_iter().map(|p| (p, depth + 1))) },
            Shape::Text(_) | Shape::Dim(_) | Shape::Leader { .. } | Shape::Hatch { .. } | Shape::Image { .. } | Shape::Point { .. } => {}
            _ if !paint::style(doc, &e, None).line.starts_with("continuous") => {}
            Shape::Solid { points } => { out.add(Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: Shape::Poly { nodes: points.iter().map(|p| Node { p: *p, bulge: 0.0 }).collect(), closed: true } }); }
            s => { out.add(Entity { id: 0, layer: "0".into(), pen: Pen::default(), shape: s.clone() }); }
        }
    }
    let b = out.bounds();
    if b.empty() { return None }
    let k = doc.unit_mm();
    let m = Map::shift(b.min * -1.0).then(&Map::scale(P(0.0, 0.0), k, k));
    let entities = std::mem::take(&mut out.entities);
    for e in entities { out.add(Entity { id: 0, layer: e.layer.clone(), pen: e.pen.clone(), shape: e.shape.moved(&m) }); }
    Some(out)
}

const SCALES: [f64; 20] = [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0, 50.0, 100.0, 200.0, 500.0, 1000.0, 2000.0, 5000.0, 10000.0, 100_000.0];
const SHEET: [f64; 2] = [420.0, 297.0];
/// What the frame, the title block and the outer dimensions leave of it, and the middle of that.
const ROOM: [f64; 2] = [350.0, 205.0];
const MIDDLE: P = P(214.0, 168.0);
const GAP: f64 = 30.0;

/// Sets views of a model out on an A3 sheet: `front`, `top`, `right` and `iso` in their places,
/// lined up with each other, or `one` by itself. `first`: first angle, the top view below. The
/// lengths are real; the scale is that of the paper. Answers with the place of every view, too.
pub fn sheet(views: &[(String, Vec<u8>)], first: bool) -> Result<(Doc, Vec<(String, Bounds)>), String> {
    let mut read = vec![];
    for (name, data) in views {
        let d = dxf::read(data)?.doc;
        let b = d.bounds();
        if !b.empty() { read.push((name.clone(), d, b)) }
    }
    if read.is_empty() { return Err("nothing to show".into()) }
    let size = |n: &str| read.iter().find(|v| v.0 == n).map_or(P(0.0, 0.0), |v| v.2.max - v.2.min);
    let wide = size("front").0.max(size("top").0).max(size("one").0);
    let beside = size("right").0.max(size("iso").0);
    let high = size("front").1.max(size("right").1).max(size("one").1);
    let above = size("top").1.max(size("iso").1);
    let fits = |k: f64| wide + beside + if beside > 0.0 { GAP * k } else { 0.0 } <= ROOM[0] * k && high + above + if above > 0.0 { GAP * k } else { 0.0 } <= ROOM[1] * k;
    let k = SCALES.into_iter().find(|k| fits(*k)).unwrap_or_else(|| ((wide + beside) / (ROOM[0] - GAP)).max((high + above) / (ROOM[1] - GAP)));
    let front = read.iter().find(|v| v.0 == "front").map_or(Bounds { min: P(0.0, 0.0), max: P(0.0, 0.0) }, |v| v.2);
    let gap = GAP * k;
    // Where the column beside and the row above begin, seen from the front view.
    let (col, row) = if first { (front.min.0 - gap, front.min.1 - gap) } else { (front.max.0 + gap, front.max.1 + gap) };
    let middle = |b: &Bounds| (b.min + b.max) * 0.5;
    let away = if first { -0.5 } else { 0.5 };

    let layer = |name: &str, color: &str, width: f64, line: &str| Layer { color: color.into(), width, line: line.into(), ..Layer::new(name) };
    let mut doc = Doc { layers: vec![Layer::new("0"), layer("frame", "#5b6b80", 0.5, "continuous"), layer("visible", "#1f2937", 0.5, "continuous"), layer("hidden", "#2f6fe0", 0.25, "dash"), layer("centre", "#cf4336", 0.18, "center"), layer("dimensions", "#2f8f4a", 0.18, "continuous")], current: "visible".into(), ..Doc::default() };
    let mut places = vec![];
    for (name, d, b) in &read {
        let c = middle(b);
        let by = match name.as_str() {
            "top" => P(0.0, row + away * above - c.1),
            "right" => P(col + away * beside - c.0, 0.0),
            "iso" => P(col + away * beside, row + away * above) - c,
            _ => P(0.0, 0.0),
        };
        let m = Map::shift(by);
        let mut round: Vec<(P, f64)> = vec![];
        for e in &d.entities {
            let hidden = e.layer.eq_ignore_ascii_case("HIDDEN");
            if let (Shape::Circle { c, r }, true) = (&e.shape, name != "iso") {
                match round.iter_mut().find(|o| o.0.dist(*c) < 1e-6 * k.max(1.0)) { Some(o) => o.1 = o.1.max(*r), None => round.push((*c, *r)) }
            }
            doc.add(Entity { id: 0, layer: if hidden { "hidden" } else { "visible" }.into(), pen: Pen::default(), shape: e.shape.moved(&m) });
        }
        for (c, r) in round {
            for d in [P(r + 3.0 * k, 0.0), P(0.0, r + 3.0 * k)] { doc.add(Entity { id: 0, layer: "centre".into(), pen: Pen::default(), shape: Shape::Line { a: m.at(c - d), b: m.at(c + d) } }); }
        }
        places.push((name.clone(), Bounds { min: b.min + by, max: b.max + by }));
    }
    let mut all = Bounds::default();
    places.iter().for_each(|p| all.join(&p.1));
    doc.paper = Paper { name: "A3".into(), width: SHEET[0], height: SHEET[1], scale: k, origin: middle(&all) - MIDDLE * k, ..Paper::default() };
    doc.dims.scale = k;
    (doc.grid.x, doc.grid.y) = (10.0 * k, 10.0 * k);
    doc.tidy();
    Ok((doc, places))
}
