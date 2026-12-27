//! Changing shapes: trimming, rounding corners, offsetting, stretching, dividing, taking apart.
use crate::construct::*;
use crate::geom::*;
use crate::model::*;

/// The piece of a shape that is nearest to p: its number, the curve, the parameter.
pub fn piece(s: &Shape, p: P) -> Option<(usize, Curve, f64)> {
    let all = s.curves();
    let i = (0..all.len()).min_by(|a, b| all[*a].distance(p).total_cmp(&all[*b].distance(p)))?;
    let c = all[i].clone();
    let t = c.nearest(p);
    Some((i, c, t))
}
/// Puts a changed row of curves back into the kind of shape it came from.
fn rebuild(old: &Shape, c: Vec<Curve>, closed: bool) -> Option<Shape> {
    let s = match (old, &c[..]) {
        (_, []) => return None,
        (Shape::Poly { .. }, _) => chain_to_poly(&c, closed),
        (_, [one]) => from_curve(one),
        _ => chain_to_poly(&c, closed),
    };
    s.sound().then_some(s)
}

/// Shortens or lengthens a shape to where it meets the limits; the picked side stays.
pub fn trim(s: &Shape, p: P, limits: &[Curve]) -> Option<Shape> {
    let all = s.curves();
    let (i, c, t) = piece(s, p)?;
    let hits = |l: &Curve| -> Vec<P> { meet(&c.whole(), l).into_iter().map(|h| h.0).collect() };
    let mut on: Vec<P> = limits.iter().flat_map(hits).collect();
    if on.is_empty() {
        on = limits.iter().flat_map(|l| hits(&l.whole())).collect();
    }
    if c.closed() && all.len() == 1 {
        let mut at: Vec<f64> = on.iter().map(|q| c.param(*q).rem_euclid(1.0)).collect();
        at.sort_by(f64::total_cmp);
        at.dedup_by(|a, b| (*a - *b).abs() < 1e-9);
        if at.len() < 2 { return None }
        let k = at.iter().rposition(|a| *a <= t).unwrap_or(at.len() - 1);
        let (from, mut to) = (at[k], at[(k + 1) % at.len()]);
        if to <= from { to += 1.0 }
        return Some(from_curve(&c.sub(from, to)));
    }
    let q = on.into_iter().min_by(|a, b| a.dist(p).total_cmp(&b.dist(p)))?;
    cut_at(s, i, &c, c.param(q), t)
}
/// Keeps the side of parameter `h` on which `t` lies.
fn cut_at(s: &Shape, i: usize, c: &Curve, h: f64, t: f64) -> Option<Shape> {
    let all = s.curves();
    if matches!(s, Shape::Poly { closed: true, .. }) {
        // Opened at the cut: all of it stays, from the cut round to the cut.
        let row = [vec![c.sub(h, 1.0)], all[i + 1..].to_vec(), all[..i].to_vec(), vec![c.sub(0.0, h)]].concat();
        return rebuild(s, row, false);
    }
    let row = if h > t { [all[..i].to_vec(), vec![c.sub(0.0, h)]].concat() } else { [vec![c.sub(h, 1.0)], all[i + 1..].to_vec()].concat() };
    rebuild(s, row, false)
}
/// Makes the picked end longer by d (shorter when negative), or the whole length d.
pub fn lengthen(s: &Shape, p: P, d: f64, total: bool) -> Option<Shape> {
    let (i, c, t) = piece(s, p)?;
    if c.closed() { return None }
    let l = c.length();
    let d = if total { d - s.curves().iter().map(Curve::length).sum::<f64>() } else { d };
    if l + d < EPS { return None }
    let k = match c { Curve::Line(..) | Curve::Arc(..) => d / l, _ => if d > 0.0 { return None } else { d / l } };
    if t >= 0.5 { cut_at(s, i, &c, 1.0 + k, 0.0) } else { cut_at(s, i, &c, -k, 1.0) }
}
/// Takes out what lies between the nearest crossings on both sides of p.
pub fn break_out(s: &Shape, p: P, others: &[Curve]) -> Option<Vec<Shape>> {
    let (i, c, t) = piece(s, p)?;
    let mut at: Vec<f64> = others.iter().flat_map(|o| meet(&c, o)).map(|h| h.1).collect();
    at.sort_by(f64::total_cmp);
    if c.closed() {
        if at.len() < 2 { return None }
        let k = at.iter().rposition(|a| *a <= t).unwrap_or(at.len() - 1);
        let (from, mut to) = (at[k], at[(k + 1) % at.len()]);
        if to <= from { to += 1.0 }
        return Some(vec![from_curve(&c.sub(to, from + 1.0))]);
    }
    let from = at.iter().rev().copied().find(|a| *a < t);
    let to = at.iter().copied().find(|a| *a > t);
    let all = s.curves();
    let left = [all[..i].to_vec(), from.map(|f| c.sub(0.0, f)).into_iter().collect()].concat();
    let right = [to.map(|f| c.sub(f, 1.0)).into_iter().collect(), all[i + 1..].to_vec()].concat();
    if matches!(s, Shape::Poly { closed: true, .. }) {
        return rebuild(s, [right, left].concat(), false).map(|s| vec![s]);
    }
    Some([left, right].into_iter().filter_map(|r| rebuild(s, r, false)).collect())
}
/// Cuts in two at the point.
pub fn divide(s: &Shape, p: P) -> Option<Vec<Shape>> {
    let (i, c, t) = piece(s, p)?;
    let all = s.curves();
    let inner = |t: f64| t > 1e-9 && t < 1.0 - 1e-9;
    if c.closed() { return Some(vec![from_curve(&c.sub(t, t + 0.5)), from_curve(&c.sub(t + 0.5, t + 1.0))]).filter(|_| !matches!(c, Curve::Nurbs(_))) }
    let (mut a, mut b) = (all[..i].to_vec(), all[i + 1..].to_vec());
    if inner(t) { a.push(c.sub(0.0, t)); b.insert(0, c.sub(t, 1.0)) } else if t < 0.5 { b.insert(0, c) } else { a.push(c) }
    if matches!(s, Shape::Poly { closed: true, .. }) { return rebuild(s, [b, a].concat(), false).map(|s| vec![s]) }
    let v: Vec<Shape> = [a, b].into_iter().filter_map(|r| rebuild(s, r, false)).collect();
    (v.len() == 2).then_some(v)
}
/// n equal pieces.
pub fn split(s: &Shape, n: usize) -> Vec<Shape> {
    let all = s.curves();
    let [c] = &all[..] else { return vec![] };
    even(c, n.clamp(1, 10_000)).windows(2).map(|w| from_curve(&c.sub(w[0], w[1]))).collect()
}
/// Parameters at equal distances along the curve.
pub fn even(c: &Curve, n: usize) -> Vec<f64> {
    if matches!(c, Curve::Line(..) | Curve::Arc(..)) { return (0..=n).map(|i| i as f64 / n as f64).collect() }
    let m = 2000;
    let p: Vec<P> = (0..=m).map(|i| c.at(f64::from(i) / f64::from(m))).collect();
    let mut sum = vec![0.0];
    p.windows(2).for_each(|w| sum.push(sum[sum.len() - 1] + w[0].dist(w[1])));
    let all = sum[sum.len() - 1];
    (0..=n).map(|i| { let want = all * i as f64 / n as f64; let k = sum.partition_point(|s| *s < want).clamp(1, m as usize); (k as f64 - 1.0 + (want - sum[k - 1]) / (sum[k] - sum[k - 1]).max(1e-300)).min(f64::from(m)) / f64::from(m) }).collect()
}

pub struct Corner {
    pub first: Option<Shape>,
    pub second: Option<Shape>,
    pub joint: Option<Shape>,
}
/// Joins two shapes with an arc of radius r (0: just the corner). `same`: both picks are on one polyline.
pub fn fillet(a: &Shape, pa: P, b: &Shape, pb: P, r: f64, cut: bool, same: bool) -> Option<Corner> {
    let ((i, ca, ta), (j, cb, tb)) = (piece(a, pa)?, piece(b, pb)?);
    if same && i == j { return None }
    if r < EPS {
        return joined(a, b, (i, &ca, ta), (j, &cb, tb), pa, pb, same, |x| Some((x, x, None)), true);
    }
    let (xa, xb) = (Touch::of(&ca)?, Touch::of(&cb)?);
    let on = |c: &Curve, p: P| { let t = c.param(p); (-1e-9..=1.0 + 1e-9).contains(&t) };
    // First where it touches both within their ends; else on their continuations.
    let mut all: Vec<(f64, P, P, P)> = touching_two(xa, xb, r).into_iter().map(|c| { let (u, v) = (xa.point(c), xb.point(c)); let miss = f64::from(u8::from(!on(&ca, u)) + u8::from(!on(&cb, v))); (u.dist(pa) + v.dist(pb) + miss * 1e-3, c, u, v) }).collect();
    all.sort_by(|a, b| a.0.total_cmp(&b.0));
    let (_, c, u, v) = *all.first()?;
    let (s, e) = ((u - c).angle(), (v - c).angle());
    let w = { let d = norm(e - s); if d > std::f64::consts::PI { d - std::f64::consts::TAU } else { d } };
    let arc = Curve::Arc(c, r, s, w);
    joined(a, b, (i, &ca, ta), (j, &cb, tb), pa, pb, same, |_| Some((u, v, Some(arc.clone()))), cut)
}
/// Cuts the corner off with a straight line, at the distances d and e from it.
pub fn bevel(a: &Shape, pa: P, b: &Shape, pb: P, d: f64, e: f64, cut: bool, same: bool) -> Option<Corner> {
    let ((i, ca, ta), (j, cb, tb)) = (piece(a, pa)?, piece(b, pb)?);
    if same && i == j { return None }
    let away = |c: &Curve, x: P, p: P, d: f64| -> P {
        match c {
            Curve::Arc(o, r, _, w) => { let t = c.param(x); let k = d / (r * w.abs()); let q = c.param(p); *o + (c.at(if q > t { t + k } else { t - k }) - *o) }
            _ => x + (p - x).unit() * d,
        }
    };
    joined(a, b, (i, &ca, ta), (j, &cb, tb), pa, pb, same, |x| { let (u, v) = (away(&ca, x, pa, d), away(&cb, x, pb, e)); Some((u, v, (u.dist(v) > EPS).then_some(Curve::Line(u, v)))) }, cut)
}
#[allow(clippy::too_many_arguments)]
fn joined(a: &Shape, b: &Shape, (i, ca, ta): (usize, &Curve, f64), (j, cb, tb): (usize, &Curve, f64), pa: P, pb: P, same: bool, make: impl Fn(P) -> Option<(P, P, Option<Curve>)>, cut: bool) -> Option<Corner> {
    let crossing = meet(&ca.whole(), &cb.whole()).into_iter().map(|h| h.0).min_by(|x, y| (x.dist(pa) + x.dist(pb)).total_cmp(&(y.dist(pa) + y.dist(pb))));
    let (u, v, joint) = make(crossing.unwrap_or(pa))?;
    if crossing.is_none() && joint.is_none() { return None }
    if same {
        // Within one polyline: the pieces between both picks give way to the joint.
        let Shape::Poly { closed, .. } = a else { return None };
        let all = a.curves();
        let n = all.len();
        let ((i, ca, u), (j, cb, v), back) = if (i + 1) % n == j && !(n == 2 && i == 1) { ((i, ca, u), (j, cb, v), false) } else if (j + 1) % n == i || j < i { ((j, cb, v), (i, ca, u), true) } else { ((i, ca, u), (j, cb, v), false) };
        let (first, last) = (ca.sub(0.0, ca.param(u)), cb.sub(cb.param(v), 1.0));
        let mid = joint.map(|k| if back { k.reversed() } else { k });
        let row: Vec<Curve> = if i < j { [all[..i].to_vec(), vec![first], mid.into_iter().collect(), vec![last], all[j + 1..].to_vec()].concat() } else { [vec![last], all[j + 1..i].to_vec(), vec![first], mid.into_iter().collect()].concat() };
        return Some(Corner { first: rebuild(a, row, *closed), second: None, joint: None });
    }
    let side = |s: &Shape, i: usize, c: &Curve, x: P, t: f64| if !cut || (c.closed() && s.curves().len() == 1) { Some(s.clone()) } else { cut_at(s, i, c, c.param(x), t) };
    Some(Corner { first: side(a, i, ca, u, ta), second: side(b, j, cb, v, tb), joint: joint.map(|c| from_curve(&c)) })
}

/// The shape at a distance, on the side of p.
pub fn offset(s: &Shape, d: f64, p: P) -> Option<Shape> {
    let all = s.curves();
    if all.is_empty() { return None }
    let (i, c, t) = piece(s, p)?;
    let left = c.tangent(t).cross(p - c.at(t)) > 0.0;
    let _ = i;
    offset_by(s, if left { d } else { -d })
}
/// To the left when positive.
pub fn offset_by(s: &Shape, d: f64) -> Option<Shape> {
    let all = s.curves();
    let closed = matches!(s, Shape::Poly { closed: true, .. });
    if !matches!(s, Shape::Poly { .. }) {
        return Some(from_curve(&all.first()?.offset(d)?)).filter(Shape::sound);
    }
    let mut row: Vec<Curve> = all.iter().filter_map(|c| c.offset(d)).collect();
    let n = row.len();
    if n == 0 { return None }
    // Neighbours meet where their continuations cross; where they do not, a line joins them.
    let mut out = vec![];
    for i in 0..n {
        if i + 1 == n && !closed { break }
        let j = (i + 1) % n;
        let (a, b) = (row[i].clone(), row[j].clone());
        if n == 1 || a.end().dist(b.start()) < 1e-9 { continue }
        let near = a.end().mid(b.start());
        if let Some(x) = meet(&a.whole(), &b.whole()).into_iter().map(|h| h.0).min_by(|x, y| x.dist(near).total_cmp(&y.dist(near))) {
            row[i] = a.sub(0.0, a.param(x));
            row[j] = b.sub(b.param(x), 1.0);
        }
    }
    for i in 0..n {
        // Pieces that ran backwards were swallowed by their neighbours.
        let back = match (&row[i], &all.get(i)) { (Curve::Line(a, b), Some(Curve::Line(c, e))) if all.len() == n => (*b - *a).dot(*e - *c) < 0.0, _ => false };
        if !back { out.push(row[i].clone()) }
    }
    let m = out.len();
    if m < if closed { 2 } else { 1 } { return None }
    for i in 0..m {
        let j = (i + 1) % m;
        if (i + 1 < m || closed) && out[i].end().dist(out[j].start()) > 1e-7 {
            let (a, b) = (out[i].clone(), out[j].clone());
            let near = a.end().mid(b.start());
            if let Some(x) = meet(&a.whole(), &b.whole()).into_iter().map(|h| h.0).min_by(|x, y| x.dist(near).total_cmp(&y.dist(near))) {
                out[i] = a.sub(0.0, a.param(x));
                out[j] = b.sub(b.param(x), 1.0);
            }
        }
    }
    Some(chain_to_poly(&out, closed)).filter(Shape::sound)
}

/// Moves what lies in the window; what reaches out of it is stretched.
pub fn stretch(s: &Shape, doc: &Doc, window: &Bounds, d: P) -> Option<Shape> {
    let whole = Some(s.moved(&Map::shift(d)));
    if s.bounds(doc).within(window) { return whole }
    let corners: usize = match s {
        Shape::Line { .. } | Shape::Poly { .. } | Shape::Spline { .. } | Shape::Fit { .. } | Shape::Leader { .. } | Shape::Solid { .. } | Shape::Dim(_) => s.grips().len(),
        Shape::Arc { .. } => 3,
        Shape::Text(_) | Shape::Insert { .. } => return if window.holds(s.grips()[0]) { whole } else { None },
        _ => return None,
    };
    let g = s.grips();
    let mut out = s.clone();
    let mut hit = false;
    for i in 0..corners {
        let middle = i == 1 && matches!(s, Shape::Line { .. } | Shape::Arc { .. });
        if !middle && window.holds(g[i]) { out = out.with_grip(i, g[i] + d); hit = true }
    }
    hit.then_some(out)
}

/// The parts of what is made of parts.
pub fn explode(e: &Entity, doc: &Doc) -> Vec<Entity> {
    let part = |shape: Shape| Entity { id: 0, layer: e.layer.clone(), pen: e.pen.clone(), shape };
    let v: Vec<Entity> = match &e.shape {
        Shape::Poly { .. } => e.shape.curves().iter().map(|c| part(from_curve(c))).collect(),
        Shape::Leader { points, text } => {
            let mut v: Vec<Entity> = points.windows(2).map(|w| part(line(w[0], w[1]))).collect();
            let (_, fill, t) = leader_parts(points, text, doc);
            v.push(part(Shape::Solid { points: fill }));
            v.extend(t.map(|t| part(Shape::Text(t))));
            v
        }
        Shape::Insert { block, .. } => doc.blocks.get(block).map_or(vec![], |b| places(&e.shape, b.base).iter().flat_map(|m| b.entities.iter().map(|i| {
            let mut n = i.clone();
            n.shape = i.shape.moved(m);
            // What followed the insert keeps following it.
            if n.layer.is_empty() || n.layer == "0" { n.layer.clone_from(&e.layer) }
            n
        }).collect::<Vec<_>>()).collect()),
        Shape::Dim(d) => { let p = d.parts(doc.look(d), doc); p.curves.iter().map(|c| part(from_curve(c))).chain(p.filled.into_iter().map(|f| part(Shape::Solid { points: f }))).chain(p.text.map(|t| part(Shape::Text(t)))).collect() }
        Shape::Hatch { loops, pattern, scale, angle } => {
            let lines = if pattern == "solid" { None } else { crate::hatch::fill(&e.shape.flat_loops(0.01), pattern, *scale / doc.unit_mm(), *angle) };
            lines.map_or_else(|| loops.iter().flatten().map(|s| part(s.clone())).collect(), |l| l.into_iter().map(|(a, b)| part(if a.dist(b) < EPS { Shape::Point { p: a } } else { line(a, b) })).collect())
        }
        Shape::Text(t) if t.multi => { let turn = Map::turn(t.p, t.angle); t.lines().into_iter().enumerate().filter(|l| !l.1.is_empty()).map(|(i, l)| part(Shape::Text(Text { p: turn.at(t.p + P(0.0, t.first() - i as f64 * t.step())), text: l, multi: false, width: 0.0, up: Up::Base, ..t.clone() }))).collect() }
        Shape::Spline { .. } | Shape::Fit { .. } => { let f = e.shape.curves().iter().flat_map(|c| c.flat(0.05)).collect::<Vec<_>>(); vec![part(poly(f, false))] }
        _ => vec![],
    };
    v.into_iter().filter(|e| e.shape.sound()).collect()
}
/// One text for every letter.
pub fn letters(t: &Text) -> Vec<Text> {
    let turn = Map::turn(t.p, t.angle);
    let mut out = vec![];
    for (i, l) in t.lines().iter().enumerate() {
        let k = t.height * t.stretch;
        let mut x = match t.along { Along::Left => 0.0, Along::Center => -text_width(l) * k / 2.0, Along::Right => -text_width(l) * k };
        for c in l.chars() {
            let c = c.to_string();
            let w = text_width(&c) * k;
            if c != " " { out.push(Text { p: turn.at(t.p + P(x, t.first() - i as f64 * t.step())), text: c, multi: false, width: 0.0, along: Along::Left, up: Up::Base, ..t.clone() }) }
            x += w;
        }
    }
    out
}
/// The line, the arrow and the words of a leader.
pub fn leader_parts(points: &[P], text: &str, doc: &Doc) -> (Vec<P>, Vec<P>, Option<Text>) {
    let k = doc.dims.scale / doc.unit_mm();
    let (a, h) = (doc.dims.arrow * k, doc.dims.text * k);
    let (tip, d) = (points[0], (points[1] - points[0]).unit());
    let end = points[points.len() - 1];
    let left = end.0 < points[points.len() - 2].0;
    let t = (!text.is_empty()).then(|| Text { along: if left { Along::Right } else { Along::Left }, up: Up::Middle, multi: true, ..Text::new(end + P(if left { -h * 0.5 } else { h * 0.5 }, 0.0), text, h) });
    (points.to_vec(), vec![tip, tip + d * a + d.left() * (a / 6.0), tip + d * a - d.left() * (a / 6.0)], t)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f64::consts::TAU;
    fn l(a: f64, b: f64, c: f64, d: f64) -> Shape { line(P(a, b), P(c, d)) }
    fn len(s: &Shape) -> f64 { s.curves().iter().map(Curve::length).sum() }

    #[test]
    fn trimming_keeps_the_picked_side() {
        let wall = l(5.0, -5.0, 5.0, 5.0).curves();
        assert_eq!(trim(&l(0.0, 0.0, 10.0, 0.0), P(2.0, 0.0), &wall), Some(l(0.0, 0.0, 5.0, 0.0)));
        assert_eq!(trim(&l(0.0, 0.0, 10.0, 0.0), P(8.0, 0.0), &wall), Some(l(5.0, 0.0, 10.0, 0.0)));
        assert_eq!(trim(&l(0.0, 0.0, 3.0, 0.0), P(2.0, 0.0), &wall), Some(l(0.0, 0.0, 5.0, 0.0)), "it reaches out as well");
        let c = trim(&Shape::Circle { c: P(5.0, 0.0), r: 3.0 }, P(8.0, 0.0), &wall).unwrap();
        assert!((len(&c) - 3.0 * TAU / 2.0).abs() < 1e-9 && c.distance(&Doc::default(), P(8.0, 0.0)) < 1e-9);
        let z = trim(&poly([P(0.0, 0.0), P(0.0, 3.0), P(10.0, 3.0)], false), P(3.0, 3.0), &wall).unwrap();
        assert!((len(&z) - 8.0).abs() < 1e-9);
    }
    #[test]
    fn corners_are_rounded_and_cut() {
        let (a, b) = (l(0.0, 0.0, 10.0, 0.0), l(0.0, 0.0, 0.0, 10.0));
        let c = fillet(&a, P(5.0, 0.0), &b, P(0.0, 5.0), 2.0, true, false).unwrap();
        assert!((len(&c.first.unwrap()) - 8.0).abs() < 1e-9 && (len(&c.joint.unwrap()) - TAU / 2.0).abs() < 1e-9);
        let k = bevel(&a, P(5.0, 0.0), &b, P(0.0, 5.0), 3.0, 4.0, true, false).unwrap();
        assert!((len(&k.joint.unwrap()) - 5.0).abs() < 1e-9 && (len(&k.second.unwrap()) - 6.0).abs() < 1e-9);
        let sq = poly([P(0.0, 0.0), P(10.0, 0.0), P(10.0, 10.0), P(0.0, 10.0)], true);
        for (p, q) in [(P(5.0, 0.0), P(10.0, 5.0)), (P(10.0, 5.0), P(5.0, 0.0)), (P(5.0, 0.0), P(0.0, 5.0)), (P(0.0, 5.0), P(5.0, 0.0))] {
            let r = fillet(&sq, p, &sq, q, 2.0, true, true).unwrap().first.unwrap();
            assert!((len(&r) - (36.0 + TAU / 2.0)).abs() < 1e-9, "{p:?}: {}", len(&r));
        }
        let x = fillet(&l(0.0, 0.0, 4.0, 0.0), P(1.0, 0.0), &l(6.0, 2.0, 6.0, 9.0), P(6.0, 5.0), 0.0, true, false).unwrap();
        assert_eq!(x.first, Some(l(0.0, 0.0, 6.0, 0.0)), "radius 0 makes the corner");
    }
    #[test]
    fn offsets_keep_their_distance() {
        let sq = poly([P(0.0, 0.0), P(10.0, 0.0), P(10.0, 10.0), P(0.0, 10.0)], true);
        assert!((len(&offset(&sq, 2.0, P(5.0, 5.0)).unwrap()) - 24.0).abs() < 1e-9);
        assert!((len(&offset(&sq, 2.0, P(5.0, -5.0)).unwrap()) - 56.0).abs() < 1e-9);
        assert_eq!(offset(&Shape::Circle { c: P(0.0, 0.0), r: 3.0 }, 1.0, P(9.0, 0.0)), Some(Shape::Circle { c: P(0.0, 0.0), r: 4.0 }));
        assert!(offset(&Shape::Circle { c: P(0.0, 0.0), r: 3.0 }, 4.0, P(0.1, 0.0)).is_none());
    }
    #[test]
    fn pieces_come_out_and_apart() {
        let cut = [l(3.0, -1.0, 3.0, 1.0).curves(), l(7.0, -1.0, 7.0, 1.0).curves()].concat();
        assert_eq!(break_out(&l(0.0, 0.0, 10.0, 0.0), P(5.0, 0.0), &cut).unwrap(), vec![l(0.0, 0.0, 3.0, 0.0), l(7.0, 0.0, 10.0, 0.0)]);
        assert_eq!(divide(&l(0.0, 0.0, 10.0, 0.0), P(4.0, 1.0)).unwrap(), vec![l(0.0, 0.0, 4.0, 0.0), l(4.0, 0.0, 10.0, 0.0)]);
        assert_eq!(split(&Shape::Circle { c: P(0.0, 0.0), r: 3.0 }, 5).len(), 5);
        assert_eq!(lengthen(&l(0.0, 0.0, 10.0, 0.0), P(9.0, 0.0), 2.0, false), Some(l(0.0, 0.0, 12.0, 0.0)));
        assert_eq!(lengthen(&l(0.0, 0.0, 10.0, 0.0), P(1.0, 0.0), 4.0, true), Some(l(6.0, 0.0, 10.0, 0.0)));
        let w = Bounds::of([P(8.0, -1.0), P(12.0, 1.0)]);
        assert_eq!(stretch(&l(0.0, 0.0, 10.0, 0.0), &Doc::default(), &w, P(5.0, 0.0)), Some(l(0.0, 0.0, 15.0, 0.0)));
    }
}
