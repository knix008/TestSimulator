//! Sizes the structure: solves it, makes what is too weak or sags too much bigger, in sizes that are
//! built, puts footings where none are, and solves it again until everything holds.
use crate::analysis::{self, Force, Report};
use crate::geom::*;
use crate::model::*;
use crate::structure::Basis;
use serde::Serialize;
use serde_json::json;
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Default, Serialize)]
pub struct Sized {
    pub rounds: usize,
    /// Elements that got another size, and footings that were put
    pub changed: usize,
    pub added: usize,
    /// Members that are still too weak: they are as big as they may get.
    pub left: usize,
    pub report: Report,
}

fn up(v: f64, step: f64) -> f64 {
    (v / step - 1e-6).ceil() * step
}

/// Another thickness for a layer. The number at the end of a type's name is its thickness.
pub fn layer(n: &mut EType, i: usize, t: f64) {
    let old = n.thickness();
    n.layers[i].t = t;
    let head = n.name.trim_end_matches(|c: char| c.is_ascii_digit()).trim_end().to_string();
    n.name = if n.name.ends_with(&format!("{old:.0}")) { format!("{head} {:.0}", n.thickness()) } else { format!("{} {:.0}", n.name, n.thickness()) };
}

/// The type with this thickness of its bearing layer: found, or made from the given one.
pub fn thick(d: &mut Doc, ty: &str, t: f64) -> Option<String> {
    let from = d.ty(ty)?.clone();
    let i = (0..from.layers.len()).filter(|i| from.layers[*i].role == "structure").max_by(|a, b| from.layers[*a].t.total_cmp(&from.layers[*b].t))?;
    if from.layers[i].t == t {
        return Some(ty.into());
    }
    let root = from.id.rsplit_once('@').map_or(from.id.as_str(), |x| x.0).to_string();
    let id = format!("{root}@{t:.0}");
    if d.ty(&id).is_none() {
        let mut n = EType { id: id.clone(), ..from };
        layer(&mut n, i, t);
        d.types.push(n);
    }
    Some(id)
}
pub fn bearing(d: &Doc, ty: &str) -> f64 {
    d.ty(ty).and_then(|t| t.layers.iter().filter(|l| l.role == "structure").map(|l| l.t).max_by(f64::total_cmp)).unwrap_or(0.)
}

pub fn size(d: &mut Doc, live: f64, rounds: usize) -> Result<Sized, String> {
    let mut out = Sized::default();
    out.added += footings(d, &analysis::run(d, live)?);
    let mut changed = BTreeSet::new();
    loop {
        out.rounds += 1;
        let r = analysis::run(d, live)?;
        let more = if out.rounds > rounds { BTreeSet::new() } else { grow(d, &r, live) };
        let mats = if out.rounds > rounds { 0 } else { join(d) };
        out.added += mats;
        if out.rounds > 1 && out.rounds <= rounds {
            out.added += footings(d, &r);
        }
        if more.is_empty() && mats == 0 {
            out.left = r.forces.iter().filter(|f| f.ratio > 1.005).count();
            out.report = r;
            break;
        }
        changed.extend(more);
    }
    out.changed = changed.len();
    Ok(out)
}

/// Footings under walls and columns that stand on nothing.
fn footings(d: &mut Doc, r: &Report) -> usize {
    let soil = Basis::of(d, 0.).soil;
    let ids: Vec<Id> = r.issues.iter().filter(|i| i.rule == "no-footing").flat_map(|i| i.ids.clone()).collect();
    let push: BTreeMap<Id, f64> = r.forces.iter().map(|f| (f.id, f.axial)).collect();
    for id in &ids {
        let e = d.elems[id].clone();
        let offset = d.base(&e) - d.level_z(e.level);
        let load = push.get(id).copied().unwrap_or(0.).abs() * 1.1;
        let mut n = Elem { level: e.level, path: e.path.clone(), ..Default::default() };
        let mut p = json!({ "offset": offset });
        if e.cat == "column" {
            let side = up((load / soil).sqrt() * 1000., 100.).clamp(1000., 6000.);
            (n.cat, n.ty) = ("foundation".into(), "fd-pad".into());
            p["width"] = side.into();
            p["depth"] = side.into();
            p["height"] = up(side / 4., 50.).max(400.).into();
        } else {
            let wide = up((load / soil / (d.track(&e).len() / 1000.).max(1.)) * 1000., 100.).clamp(600., 3000.);
            (n.cat, n.ty) = ("strip".into(), "fd-strip".into());
            p["width"] = wide.into();
            p["height"] = up(wide / 3., 50.).max(300.).into();
            if d.val(&e, "arc").is_some() || d.track(&e).stations().len() > 2 {
                let t = d.track(&e);
                n.path = t.stations().iter().map(|s| t.at(*s).0).collect();
            }
        }
        n.p = p.as_object().cloned().unwrap();
        d.add(n);
    }
    ids.len()
}

/// Bigger sizes for all that need one.
fn grow(d: &mut Doc, r: &Report, _live: f64) -> BTreeSet<Id> {
    let mut done = BTreeSet::new();
    // Drift is the business of walls and columns of the storey.
    let mut soft: BTreeMap<Id, f64> = BTreeMap::new();
    for s in &r.storeys {
        let k = (s.quake / 0.015).max(s.wind * 400.);
        if k > 1.005 {
            // The storey is the one under this deck.
            if let Some(l) = d.levels.iter().filter(|l| l.z < s.z - 1500.).max_by(|a, b| a.z.total_cmp(&b.z)) {
                let v = soft.entry(l.id).or_insert(1.);
                *v = v.max(k);
            }
        }
    }
    // Members of one size in one storey stay alike.
    let mut groups: BTreeMap<String, Vec<(Id, &Force)>> = BTreeMap::new();
    for f in &r.forces {
        let e = &d.elems[&f.id];
        let key = match e.cat.as_str() {
            "foundation" | "strip" | "mat" => format!("{}", f.id),
            // Short beams between stiff walls pull the force to the stiffest of them: all that lie over
            // one another share one size.
            "beam" if e.path.len() == 2 && e.path[0].dist(e.path[1]) < 3200. => format!("beam {} over {:.0} {:.0} {:.0} {:.0}", e.ty, e.path[0].x, e.path[0].y, e.path[1].x, e.path[1].y),
            _ => format!("{} {} {} {} {}", e.cat, e.ty, e.level, d.num(e, "width"), d.num(e, "depth")),
        };
        groups.entry(key).or_default().push((f.id, f));
    }
    for list in groups.into_values() {
        let e = d.elems[&list[0].0].clone();
        let worst = list.iter().map(|x| x.1).max_by(|a, b| a.ratio.total_cmp(&b.ratio)).unwrap();
        let ratio = worst.ratio / 0.97;
        let by = worst.by.as_str();
        let sag = list.iter().filter(|x| x.1.limit > 0.).map(|x| x.1.sag / x.1.limit).fold(0., f64::max);
        let soft = if matches!(e.cat.as_str(), "column" | "wall" | "beam") { soft.get(&e.level).copied().unwrap_or(1.) } else { 1. };
        if ratio <= 1.036 && sag <= 1.005 && soft <= 1. {
            continue;
        }
        let ratio = ratio.max(1.);
        let sag = sag.max(1.);
        let steel = d.text(&e, "material") == "steel";
        let most = |k: &str| list.iter().map(|x| d.num(&d.elems[&x.0], k)).fold(0., f64::max);
        let (w, h) = (most("width"), most("depth"));
        let mut put: Vec<(&str, f64)> = vec![];
        let mut ty = None;
        match e.cat.as_str() {
            "column" => {
                let k = ratio.powf(if steel { 0.42 } else { 0.4 }).clamp(1., 1.4) * soft.powf(0.25).min(1.2);
                let most = if steel { 900. } else { 1600. };
                put = vec![("width", up(w * k, 50.).min(most)), ("depth", up(h * k, 50.).min(most))];
            }
            "beam" | "joists" | "truss" | "brace" => {
                let span = list.iter().filter_map(|x| { let p = &d.elems[&x.0].path; (p.len() == 2).then(|| p[0].dist(p[1])) }).fold(0., f64::max);
                // A short one lies over a corridor, where the ducts run.
                let most = if e.cat != "beam" { f64::MAX } else if span < 3200. { h.max(if w >= 1200. { 650. } else { 400. }) } else { (span / if w >= 1200. { 7. } else { 11. }).max(750.).max(h) };
                let k = (ratio.powf(if by == "shear" { 0.7 } else if steel { 0.4 } else { 0.5 }).max(sag.powf(0.4)) * if span < 3200. { 1. } else { soft.powf(0.2) }).clamp(1., 1.5);
                let deep = up(h * k, 50.).min(up(most, 50.));
                let left = (k * h / deep).max(1.);
                put = vec![("depth", deep), ("width", up((w * left.powf(if steel { 1.2 } else { 2. })).max(deep * if steel { 0.3 } else { 0.4 }), 50.).clamp(w, 1200_f64.max(w)))];
                if e.cat == "truss" && h >= 750. {
                    put = vec![("width", up(w * k, 20.))];
                }
            }
            "wall" => {
                let t = bearing(d, &e.ty);
                let k = ratio.clamp(1., 1.6) * soft.powf(0.6).min(1.4);
                let wood = d.ty(&e.ty).is_some_and(|t| t.layers.iter().any(|l| l.role == "structure" && l.material != "concrete"));
                ty = Some(up(t * k, 50.).min(if wood { 300. } else { 1000. }).max(t));
            }
            "floor" | "roof" => {
                let t = bearing(d, &e.ty);
                ty = Some(up(t * ratio.powf(0.6).max(sag.powf(0.36)).clamp(1., 1.5), 10.).min(500.).max(t));
            }
            "foundation" | "strip" | "mat" => {
                let high = d.num(&e, "height");
                match by {
                    "ground" | "lifts" => {
                        let k = if by == "lifts" { 1.25 } else { ratio };
                        match e.cat.as_str() {
                            "foundation" => { let k = k.sqrt().min(1.6); put = vec![("width", up(w * k, 100.).min(9000.)), ("depth", up(h * k, 100.).min(9000.)), ("height", up(high * k.sqrt(), 50.))]; }
                            // Too wide for a strip, or turned over: a slab under all walls that meet.
                            "strip" if by == "lifts" || w * k > 3000. => {
                                d.elems.get_mut(&e.id).unwrap().p.insert("raft".into(), true.into());
                                done.insert(e.id);
                            }
                            "strip" => put = vec![("width", up(w * k.min(2.), 100.)), ("height", up(high * k.min(2.).sqrt(), 50.))],
                            _ => {
                                let more = up(area(&e.path).sqrt() * (k.min(2.).sqrt() - 1.) / 2., 250.).clamp(250., 3000.);
                                let out = offset(&ccw(&e.path), more);
                                if d.num(&e, "wider") + more <= 8000. {
                                    let n = d.num(&e, "wider") + more;
                                    let m = d.elems.get_mut(&e.id).unwrap();
                                    m.path = out;
                                    m.p.insert("wider".into(), n.into());
                                    done.insert(e.id);
                                }
                            }
                        }
                    }
                    _ => put = vec![("height", up(high * ratio.powf(if by == "bend" { 0.5 } else { 0.7 }).min(1.6), 50.).min(4000.))],
                }
            }
            _ => {}
        }
        if let Some(t) = ty.filter(|t| *t > bearing(d, &e.ty)) {
            if let Some(n) = thick(d, &e.ty, t) {
                for (id, _) in &list {
                    d.elems.get_mut(id).unwrap().ty = n.clone();
                    done.insert(*id);
                }
            }
        }
        for (key, v) in put {
            for (id, _) in &list {
                if v > d.num(&d.elems[id], key) + 0.5 {
                    d.elems.get_mut(id).unwrap().p.insert(key.into(), v.into());
                    done.insert(*id);
                }
            }
        }
    }
    done
}

/// Footings that would overlap become one slab. Returns how many slabs were made.
pub fn join(d: &mut Doc) -> usize {
    let ring = |d: &Doc, e: &Elem| if e.cat == "mat" { e.path.clone() } else if e.cat == "strip" { let u = (e.path[1] - e.path[0]).unit() * (d.num(e, "width") / 2.); let n = u.left(); vec![e.path[0] - u - n, e.path[1] + u - n, e.path[1] + u + n, e.path[0] - u + n] } else { rect(e.path[0], d.num(e, "width"), d.num(e, "depth"), d.num(e, "rot").to_radians()) };
    let list: Vec<(Id, Vec<P2>, f64)> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "foundation" | "mat") && !e.path.is_empty() || e.cat == "strip" && e.path.len() == 2).map(|e| (e.id, ring(d, e), d.base(e))).collect();
    let meet = |a: &[P2], b: &[P2]| centroid(a).dist(centroid(b)) < 1. || (0..a.len()).any(|i| (0..b.len()).any(|j| { let (p, q) = (a[i], b[j]); line_hit(p, a[(i + 1) % a.len()] - p, q, b[(j + 1) % b.len()] - q).is_some_and(|(s, t)| (0.0..=1.).contains(&s) && (0.0..=1.).contains(&t)) })) || contains(a, b[0]) || contains(b, a[0]);
    let mut set: Vec<usize> = (0..list.len()).collect();
    for i in 0..list.len() {
        for j in 0..i {
            // Strips meet at every corner; that alone makes no slab.
            let (a, b) = (&d.elems[&list[i].0], &d.elems[&list[j].0]);
            let strips = [a, b].iter().filter(|e| e.cat == "strip").count();
            if strips > 0 && !(d.flag(a, "raft") || d.flag(b, "raft")) {
                continue;
            }
            if set[i] != set[j] && (list[i].2 - list[j].2).abs() < 300. && meet(&list[i].1, &list[j].1) {
                let (a, b) = (set[i], set[j]);
                set.iter_mut().filter(|s| **s == a).for_each(|s| *s = b);
            }
        }
    }
    let mut made = 0;
    for root in set.iter().copied().collect::<BTreeSet<_>>() {
        let of: Vec<usize> = (0..list.len()).filter(|i| set[*i] == root && d.elems.contains_key(&list[*i].0)).collect();
        if of.is_empty() {
            continue;
        }
        if of.len() < 2 && !d.flag(&d.elems[&list[of[0]].0], "raft") {
            continue;
        }
        // Round them all, square to the first.
        let first = &list[of[0]].1;
        let turn = (first[1] - first[0]).y.atan2((first[1] - first[0]).x);
        let (lo, hi) = bounds(of.iter().flat_map(|i| &list[*i].1).map(|p| p.rotated(-turn))).unwrap();
        let path: Vec<P2> = [lo, p2(hi.x, lo.y), hi, p2(lo.x, hi.y)].map(|p| p.rotated(turn)).to_vec();
        let e = d.elems[&list[of[0]].0].clone();
        let high = of.iter().map(|i| d.num(&d.elems[&list[*i].0], "height")).fold(600., f64::max);
        let ids: Vec<Id> = of.iter().map(|i| list[*i].0).collect();
        d.remove(&ids);
        let base = list[of[0]].2;
        let under: Vec<Id> = d.elems.values().filter(|s| s.cat == "strip" && s.path.len() > 1 && (d.base(s) - base).abs() < 300. && s.path.windows(2).all(|w| contains(&offset(&path, 300.), w[0].lerp(w[1], 0.5)))).map(|s| s.id).collect();
        d.remove(&under);
        d.add(Elem { cat: "mat".into(), ty: "fd-mat".into(), level: e.level, path, p: json!({"offset": base - d.level_z(e.level), "height": high}).as_object().cloned().unwrap(), ..Default::default() });
        made += 1;
    }
    made
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_weak_frame_is_made_to_hold() {
        let mut d = Doc::default();
        let bay = [p2(0., 0.), p2(8000., 0.), p2(8000., 6000.), p2(0., 6000.)];
        let mut el = |cat: &str, ty: &str, level: Id, path: &[P2], p: serde_json::Value| d.add(Elem { cat: cat.into(), ty: ty.into(), level, path: path.to_vec(), p: p.as_object().cloned().unwrap(), ..Default::default() });
        for i in 0..4 {
            el("column", "k-rc", 1, &bay[i..=i], json!({"width": 200, "depth": 200, "height": 3300}));
            el("beam", "b-rc", 2, &[bay[i], bay[(i + 1) % 4]], json!({"width": 200, "depth": 300}));
        }
        let f = el("floor", "f-conc", 2, &bay, json!({"load": 5}));
        let before = analysis::run(&d, 2.5).unwrap();
        assert!(before.forces.iter().any(|f| f.ratio > 1.) && before.issues.iter().any(|i| i.rule == "no-footing"));
        let s = size(&mut d, 2.5, 12).unwrap();
        assert_eq!((s.left, s.added), (0, 4), "{:?}", s.report.forces);
        assert!(!s.report.issues.iter().any(|i| i.level != "hint"), "{:?}", s.report.issues);
        assert!(d.elems[&f].ty.starts_with("f-conc@") && bearing(&d, &d.elems[&f].ty) > 150.);
        // It is done: nothing more to change.
        assert_eq!(size(&mut d, 2.5, 12).unwrap().changed, 0);
    }

    #[test]
    fn footings_that_meet_are_one() {
        let mut d = Doc::default();
        for (x, w) in [(0., 2000.), (1800., 2000.), (9000., 2000.)] {
            d.add(Elem { cat: "foundation".into(), ty: "fd-pad".into(), level: 1, path: vec![p2(x, 0.)], p: json!({"width": w, "depth": w}).as_object().cloned().unwrap(), ..Default::default() });
        }
        assert_eq!(join(&mut d), 1);
        assert_eq!(d.elems.values().filter(|e| e.cat == "foundation").count(), 1);
        let m = d.elems.values().find(|e| e.cat == "mat").unwrap();
        assert!((area(&m.path) - 3800. * 2000.).abs() < 1.);
        assert_eq!(join(&mut d), 0);
    }
}
