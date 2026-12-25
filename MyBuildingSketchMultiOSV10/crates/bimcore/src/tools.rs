//! Drawing tools: align, offset, trim to a corner, extend, split, round a corner; matching types
//! and finding elements that are alike.
use crate::edit;
use crate::geom::*;
use crate::model::*;
use serde_json::{json, Value};

fn liner(e: &Elem) -> bool {
    e.path.len() > 1 && category(&e.cat).is_some_and(|c| c.3 == "line")
}

/// The lines an element can be aligned by: middle and faces of a wall, edges of an outline,
/// both axes of something that stands.
pub fn lines(d: &Doc, e: &Elem) -> Vec<(P2, P2)> {
    let n = e.path.len();
    match category(&e.cat).map_or("", |c| c.3) {
        "line" if n > 1 => {
            let half = if matches!(e.cat.as_str(), "wall" | "curtain") { d.thickness(e) / 2.0 } else { d.num(e, "width") / 2.0 };
            e.path.windows(2).flat_map(|s| { let o = (s[1] - s[0]).unit().left() * half; [(s[0], s[1]), (s[0] + o, s[1] + o), (s[0] - o, s[1] - o)] }).collect()
        }
        "area" if n > 2 => (0..n).map(|i| (e.path[i], e.path[(i + 1) % n])).collect(),
        _ if n > 0 => {
            let r = d.num(e, "rot").to_radians();
            let (c, u, v) = (e.path[0], p2(1., 0.).rotated(r), p2(0., 1.).rotated(r));
            let (w, h) = (d.num(e, "width") / 2.0, d.num(e, "depth") / 2.0);
            [(v, 0.0, u), (v, h, u), (v, -h, u), (u, 0.0, v), (u, w, v), (u, -w, v)].iter().map(|(n, k, t)| (c + *n * *k, c + *n * *k + *t * 1000.0)).collect()
        }
        _ => vec![],
    }
}

fn beside(a: P2, b: P2, p: P2) -> f64 {
    (p - a).dot((b - a).unit().left())
}

/// Moves elements so that their line nearest to the reference lies on it. With `keep` they stay there.
pub fn align(d: &mut Doc, to: Id, near: P2, ids: &[Id], keep: bool) -> Result<usize, String> {
    let r = d.elems.get(&to).ok_or("no such element")?;
    let (a, b) = lines(d, r).into_iter().min_by(|x, y| project(x.0, x.1, near).0.dist(near).total_cmp(&project(y.0, y.1, near).0.dist(near))).ok_or("this has no line to align to")?;
    let u = (b - a).unit();
    let mut n = 0;
    for id in ids.iter().filter(|i| **i != to) {
        let Some(e) = d.elems.get(id) else { continue };
        if let Some(h) = e.host.filter(|_| e.cat != "note").and_then(|h| d.elems.get(&h)).filter(|h| h.path.len() > 1) {
            // Doors and windows slide along their wall to where the line crosses it.
            let t = d.track(h);
            if let Some((s, _)) = line_hit(t.a, t.b - t.a, a, u) {
                let half = d.num(e, "width") / 2.0;
                let s = (s * t.a.dist(t.b)).clamp(half, (t.len() - half).max(half));
                d.elems.get_mut(id).unwrap().p.insert("at".into(), s.round().into());
                n += 1;
            }
            continue;
        }
        let Some((p, _)) = lines(d, e).into_iter().filter(|l| (l.1 - l.0).unit().cross(u).abs() < 0.01).min_by(|x, y| beside(a, b, x.0).abs().total_cmp(&beside(a, b, y.0).abs())) else { continue };
        let by = u.left() * -beside(a, b, p);
        edit::shift(d, &[*id], by);
        if keep && !d.elems[id].path.is_empty() && !d.elems[&to].path.is_empty() {
            let gap = (d.elems[id].path[0] - d.elems[&to].path[0]).dot(u.left());
            let level = d.elems[&to].level;
            d.add(Elem { cat: "note".into(), level, path: vec![d.elems[&to].path[0], d.elems[id].path[0]], p: json!({"kind": "lock", "lock": gap.abs(), "anchors": [[to, 0], [id, 0]], "dir": [u.left().x, u.left().y]}).as_object().unwrap().clone(), ..Default::default() });
        }
        n += 1;
    }
    if n == 0 { Err("nothing runs along that line".into()) } else { Ok(n) }
}

/// Copies (or moves) lines sideways and outlines in- or outwards.
pub fn offset_by(d: &mut Doc, ids: &[Id], by: f64, copy: bool) -> Result<Vec<Id>, String> {
    let mut out = vec![];
    for id in ids {
        let Some(e) = d.elems.get(id).filter(|e| e.host.is_none()) else { continue };
        let path = match category(&e.cat).map_or("", |c| c.3) {
            "area" => {
                let p = offset(&e.path, by);
                // An outline drawn in past its middle comes out turned round: its edges point the other way.
                let turned = p.len() == e.path.len() && (0..p.len()).any(|i| { let j = (i + 1) % p.len(); (p[j] - p[i]).dot(e.path[j] - e.path[i]) <= 0.0 });
                if p.len() < 3 || self_crossing(&p) || by < 0.0 && (turned || signed_area(&p) * signed_area(&e.path) <= 0.0) {
                    return Err("the outline is too small for that".into());
                }
                p
            }
            "line" if e.path.len() > 1 => {
                let n = e.path.len();
                (0..n)
                    .map(|i| {
                        let a = (e.path[i] - e.path[i.saturating_sub(1)]).unit().left();
                        let b = (e.path[(i + 1).min(n - 1)] - e.path[i]).unit().left();
                        let (a, b) = (if i == 0 { b } else { a }, if i + 1 == n { a } else { b });
                        let m = (a + b).unit();
                        e.path[i] + m * (by / m.dot(a).max(0.2))
                    })
                    .collect()
            }
            _ => continue,
        };
        if copy {
            let made = edit::copy(d, &[*id], None, 0.0, |p| p);
            d.elems.get_mut(&made[0]).unwrap().path = path;
            out.extend(made);
        } else {
            d.elems.get_mut(id).unwrap().path = path;
            out.push(*id);
        }
    }
    if out.is_empty() { Err("choose lines or outlines".into()) } else { Ok(out) }
}

/// Moves an end of a wall; what hangs in it stays where it is in the building.
fn move_end(d: &mut Doc, id: Id, start: bool, to: P2) -> Result<(), String> {
    let e = &d.elems[&id];
    let n = e.path.len();
    let other = if start { e.path[1] } else { e.path[n - 2] };
    if other.dist(to) < 50.0 {
        return Err("nothing would be left of it".into());
    }
    if start {
        let by = (e.path[0] - to).dot((other - to).unit());
        let kids: Vec<(Id, f64)> = d.hosted(id).filter(|k| k.p.contains_key("at")).map(|k| (k.id, d.num(k, "at"))).collect();
        for (k, at) in kids {
            d.elems.get_mut(&k).unwrap().p.insert("at".into(), (at + by).into());
        }
    }
    d.elems.get_mut(&id).unwrap().path[if start { 0 } else { n - 1 }] = to;
    // What now hangs outside goes with the piece that was cut off.
    let len = d.track(&d.elems[&id]).len();
    let gone: Vec<Id> = d.hosted(id).filter(|k| k.p.contains_key("at") && (d.num(k, "at") < 0.0 || d.num(k, "at") > len)).map(|k| k.id).collect();
    d.remove(&gone);
    Ok(())
}

fn meet(d: &Doc, a: Id, b: Id) -> Result<P2, String> {
    let get = |i: Id| d.elems.get(&i).filter(|e| liner(e)).ok_or("choose two lines");
    let (x, y) = (get(a)?, get(b)?);
    if d.num(x, "bulge") != 0.0 || d.num(y, "bulge") != 0.0 {
        return Err("curved lines cannot be trimmed".into());
    }
    let (u, v) = (x.path[1] - x.path[0], y.path[1] - y.path[0]);
    let (t, _) = line_hit(x.path[0], u, y.path[0], v).ok_or("the lines are parallel")?;
    Ok(x.path[0] + u * t)
}

/// Brings two lines to one corner; the side on which each was picked stays.
pub fn corner(d: &mut Doc, a: Id, pa: P2, b: Id, pb: P2) -> Result<(), String> {
    let x = meet(d, a, b)?;
    for (id, p) in [(a, pa), (b, pb)] {
        let e = &d.elems[&id];
        let u = (e.path[1] - e.path[0]).unit();
        // The end on the other side of the corner than the picked point moves.
        move_end(d, id, (p - x).dot(u) > 0.0, x)?;
    }
    Ok(())
}

/// Extends a line to another, or cuts it there and keeps the side that was picked.
pub fn extend(d: &mut Doc, to: Id, id: Id, near: P2) -> Result<(), String> {
    let x = meet(d, to, id)?;
    let e = &d.elems[&id];
    let u = (e.path[1] - e.path[0]).unit();
    let t = (x - e.path[0]).dot(u) / e.path[0].dist(e.path[1]);
    let start = if t <= 0.0 { true } else if t >= 1.0 { false } else { (near - x).dot(u) > 0.0 };
    move_end(d, id, start, x)
}

/// Cuts a line in two, `gap` apart; hosted things stay with their piece.
pub fn split(d: &mut Doc, id: Id, near: P2, gap: f64) -> Result<Id, String> {
    let e = d.elems.get(&id).filter(|e| liner(e)).cloned().ok_or("choose a line")?;
    if e.path.len() > 2 {
        // A longer run: at the nearest place on it.
        let (i, q) = e.path.windows(2).enumerate().map(|(i, s)| (i, project(s[0], s[1], near).0)).min_by(|a, b| a.1.dist(near).total_cmp(&b.1.dist(near))).unwrap();
        let rest: Vec<P2> = std::iter::once(q).chain(e.path[i + 1..].iter().copied()).collect();
        d.elems.get_mut(&id).unwrap().path.truncate(i + 1);
        d.elems.get_mut(&id).unwrap().path.push(q);
        return Ok(d.add(Elem { path: rest, ..e }));
    }
    let t = d.track(&e);
    let (len, s) = (t.len(), t.nearest(near).1);
    if s - gap / 2.0 < 50.0 || len - s - gap / 2.0 < 50.0 {
        return Err("too near to the end".into());
    }
    let (s0, s1) = (s - gap / 2.0, s + gap / 2.0);
    let (p, q) = (t.at(s0).0, t.at(s1).0);
    let bow = |a: P2, b: P2, m: P2| { let k = beside(a, b, m); if k.abs() < 1.0 { None } else { Some(k) } };
    let mut two = e.clone();
    two.path = vec![q, t.b];
    d.elems.get_mut(&id).unwrap().path = vec![t.a, p];
    for (e, k) in [(d.elems.get_mut(&id).unwrap(), bow(t.a, p, t.at(s0 / 2.0).0)), (&mut two, bow(q, t.b, t.at((s1 + len) / 2.0).0))] {
        match k { Some(k) => { e.p.insert("bulge".into(), k.into()); } None => { e.p.remove("bulge"); } }
    }
    let new = d.add(two);
    let kids: Vec<(Id, f64)> = d.hosted(id).filter(|k| k.p.contains_key("at")).map(|k| (k.id, d.num(k, "at"))).collect();
    for (k, at) in kids.into_iter().filter(|k| k.1 > s) {
        let k = d.elems.get_mut(&k).unwrap();
        k.host = Some(new);
        k.p.insert("at".into(), (at - s1).max(0.0).into());
    }
    Ok(new)
}

/// Rounds the corner of two walls with a curved one of the same type.
pub fn round(d: &mut Doc, a: Id, pa: P2, b: Id, pb: P2, r: f64) -> Result<Id, String> {
    corner(d, a, pa, b, pb)?;
    let x = meet(d, a, b)?;
    let away = |d: &Doc, i: Id| { let e = &d.elems[&i]; let start = e.path[0].dist(x) < 1.0; (start, (if start { e.path[1] - e.path[0] } else { e.path[0] - e.path[1] }).unit()) };
    let ((sa, u), (sb, v)) = (away(d, a), away(d, b));
    let half = (u.dot(v).clamp(-1., 1.)).acos() / 2.0;
    let cut = r / half.tan();
    let (p, q) = (x + u * cut, x + v * cut);
    move_end(d, a, sa, p)?;
    move_end(d, b, sb, q)?;
    // How far the arc bows out of its chord, on the side of the old corner.
    let bow = r * (1.0 - half.sin()) * beside(p, q, x).signum();
    let mut e = d.elems[&a].clone();
    e.path = vec![p, q];
    e.p.insert("bulge".into(), bow.into());
    e.p.remove("group");
    Ok(d.add(e))
}

/// Gives elements the type of another, with `all` its own values too (not its place).
pub fn match_type(d: &mut Doc, from: Id, ids: &[Id], all: bool) -> Result<usize, String> {
    let e = d.elems.get(&from).cloned().ok_or("no such element")?;
    let mut n = 0;
    for id in ids.iter().filter(|i| **i != from) {
        let Some(o) = d.elems.get_mut(id).filter(|o| o.cat == e.cat) else { continue };
        o.ty = e.ty.clone();
        if all {
            const PLACE: &[&str] = &["at", "group", "anchors", "mark", "number", "name", "rot", "bulge", "host", "circuit"];
            o.p.retain(|k, _| PLACE.contains(&k.as_str()));
            o.p.extend(e.p.iter().filter(|x| !PLACE.contains(&x.0.as_str())).map(|(k, v)| (k.clone(), v.clone())));
        }
        n += 1;
    }
    if n == 0 { Err("nothing of the same category".into()) } else { Ok(n) }
}

/// Elements like the first one: same category and type, on its level or everywhere.
pub fn similar(d: &Doc, id: Id, level: bool) -> Vec<Id> {
    let Some(e) = d.elems.get(&id) else { return vec![] };
    let at = |e: &Elem| e.host.and_then(|h| d.elems.get(&h)).map_or(e.level, |h| h.level);
    d.elems.values().filter(|o| o.cat == e.cat && o.ty == e.ty && (!level || at(o) == at(e))).map(|o| o.id).collect()
}

/// Joins walls that lie on one line and meet, into the first of them.
pub fn join(d: &mut Doc, ids: &[Id]) -> Result<Id, String> {
    let [a, b] = ids[..] else { return Err("choose two walls on one line".into()) };
    let (x, y) = (d.elems.get(&a).filter(|e| liner(e)).cloned().ok_or("choose two lines")?, d.elems.get(&b).filter(|e| liner(e)).cloned().ok_or("choose two lines")?);
    let u = (x.path[1] - x.path[0]).unit();
    if x.cat != y.cat || y.path.iter().any(|p| beside(x.path[0], x.path[1], *p).abs() > 5.0) {
        return Err("choose two walls on one line".into());
    }
    let mut ends = [x.path[0], x.path[1], y.path[0], y.path[1]];
    ends.sort_by(|p, q| p.dot(u).total_cmp(&q.dot(u)));
    let place = |e: &Elem, at: f64| (d.track(e).at(at).0 - ends[0]).dot(u);
    let kids: Vec<(Id, Value)> = [&x, &y].iter().flat_map(|e| d.hosted(e.id).filter(|k| k.p.contains_key("at")).map(|k| (k.id, json!(place(e, d.num(k, "at"))))).collect::<Vec<_>>()).collect();
    for (k, v) in kids {
        let k = d.elems.get_mut(&k).unwrap();
        k.host = Some(a);
        k.p.insert("at".into(), v);
    }
    d.elems.get_mut(&a).unwrap().path = vec![ends[0], ends[3]];
    d.remove(&[b]);
    Ok(a)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wall(d: &mut Doc, a: (f64, f64), b: (f64, f64)) -> Id {
        d.add(Elem { cat: "wall".into(), ty: "w-core".into(), level: 1, path: vec![p2(a.0, a.1), p2(b.0, b.1)], ..Default::default() })
    }
    fn door(d: &mut Doc, w: Id, at: f64) -> Id {
        d.add(Elem { cat: "door".into(), ty: "d-single".into(), level: 1, host: Some(w), p: json!({ "at": at }).as_object().unwrap().clone(), ..Default::default() })
    }

    #[test]
    fn lines_are_trimmed_extended_and_split() {
        let mut d = Doc::default();
        let (a, b) = (wall(&mut d, (0., 0.), (5000., 0.)), wall(&mut d, (4000., -1000.), (4000., 3000.)));
        let k = door(&mut d, b, 3000.);
        // The parts picked stay: left of the corner, above it.
        corner(&mut d, a, p2(1000., 0.), b, p2(4000., 2000.)).unwrap();
        assert_eq!((d.elems[&a].path[1], d.elems[&b].path[0]), (p2(4000., 0.), p2(4000., 0.)));
        // The door stands where it stood.
        assert_eq!(d.num(&d.elems[&k], "at"), 2000.);
        let c = wall(&mut d, (1000., 1500.), (2000., 1500.));
        extend(&mut d, b, c, p2(1500., 1500.)).unwrap();
        assert_eq!(d.elems[&c].path[1], p2(4000., 1500.));
        let two = split(&mut d, b, p2(4100., 1000.), 0.).unwrap();
        assert_eq!((d.elems[&b].path[1], d.elems[&k].host, d.num(&d.elems[&k], "at")), (p2(4000., 1000.), Some(two), 1000.));
        assert_eq!(join(&mut d, &[b, two]), Ok(b));
        assert_eq!((d.track(&d.elems[&b]).len(), d.elems[&k].host, d.num(&d.elems[&k], "at")), (3000., Some(b), 2000.));
        // A round corner touches both walls.
        let r = round(&mut d, a, p2(1000., 0.), b, p2(4000., 2500.), 800.).unwrap();
        let t = d.track(&d.elems[&r]);
        assert!((t.len() - 800. * std::f64::consts::FRAC_PI_2).abs() < 1., "{}", t.len());
        assert!((d.elems[&a].path[1].x - 3200.).abs() < 1e-6);
    }

    #[test]
    fn things_are_aligned_offset_and_matched() {
        let mut d = Doc::default();
        let (a, b) = (wall(&mut d, (0., 0.), (5000., 0.)), wall(&mut d, (6000., 300.), (9000., 300.)));
        let c = d.add(Elem { cat: "column".into(), ty: "k-rc".into(), level: 1, path: vec![p2(7000., 1000.)], ..Default::default() });
        // To the upper face of the first wall.
        align(&mut d, a, p2(2000., 100.), &[b, c], true).unwrap();
        assert!((d.elems[&b].path[0].y - 0.).abs() < 1e-6 || (d.elems[&b].path[0].y - 200.).abs() < 1e-6, "{:?}", d.elems[&b].path);
        assert!((d.elems[&c].path[0].y - 350.).abs() < 1e-6, "{:?}", d.elems[&c].path);
        assert_eq!(d.elems.values().filter(|e| e.cat == "note").count(), 2);
        let made = offset_by(&mut d, &[a], 2000., true).unwrap();
        assert_eq!(d.elems[&made[0]].path[0], p2(0., 2000.));
        let f = d.add(Elem { cat: "floor".into(), ty: "f-conc".into(), level: 1, path: rect(p2(0., 0.), 1000., 1000., 0.), ..Default::default() });
        offset_by(&mut d, &[f], 100., false).unwrap();
        assert!((area(&d.elems[&f].path) - 1.44e6).abs() < 1.);
        assert!(offset_by(&mut d, &[f], -700., false).is_err());
        edit::set(&mut d, &[a], "ty", &json!("w-part")).unwrap();
        edit::set(&mut d, &[a], "height", &json!(2500)).unwrap();
        assert_eq!(match_type(&mut d, a, &[b, c], true), Ok(1));
        assert_eq!((d.elems[&b].ty.as_str(), d.num(&d.elems[&b], "height")), ("w-part", 2500.));
        assert_eq!(similar(&d, a, true), [a, b]);
    }
}
