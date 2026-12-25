//! Looks for mistakes in the model and for things that run through each other.
use crate::build;
use crate::geom::*;
use crate::mesh::*;
use crate::model::*;
use serde::Serialize;
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Issue {
    /// error, warning or hint
    pub level: &'static str,
    pub rule: &'static str,
    pub ids: Vec<Id>,
    /// The number the rule is about, where there is one.
    pub value: f64,
}

pub fn model(d: &Doc) -> Vec<Issue> {
    let mut out = vec![];
    let mut say = |level, rule, ids: Vec<Id>, value: f64| out.push(Issue { level, rule, ids, value });
    for e in d.elems.values() {
        if d.level(e.level).is_none() && e.host.is_none() {
            say("error", "no-level", vec![e.id], 0.0);
        }
        match category(&e.cat).map_or("", |c| c.3) {
            "line" if e.path.len() < 2 || e.path.windows(2).any(|s| s[0].dist(s[1]) < 10.0) => say("error", "too-short", vec![e.id], 0.0),
            "area" if d.text(e, "form") == "sweep" && e.path.len() > 1 => {}
            "area" if e.path.len() < 3 || area(&e.path) < 1.0 => say("error", "no-area", vec![e.id], 0.0),
            "area" if self_crossing(&e.path) => say("error", "crossing-outline", vec![e.id], 0.0),
            "roof" => match crate::roofs::cut(d, e) {
                None => say("error", "off-roof", vec![e.id], 0.0),
                // It has to lie on one plane of the roof.
                Some(hole) => {
                    let one = e.host.and_then(|h| d.elems.get(&h)).is_some_and(|r| build::roof_planes(d, r).iter().any(|k| hole.iter().all(|p| contains(&k.0, *p))));
                    if !one {
                        say("warning", "off-roof", vec![e.id], 0.0);
                    }
                }
            },
            "run" if !e.host.and_then(|h| d.elems.get(&h)).is_some_and(|h| crate::runs::is_run(&h.cat) && h.path.len() > 1) => say("error", "no-host", vec![e.id], 0.0),
            "hosted" => match e.host.and_then(|h| d.elems.get(&h)).filter(|h| h.path.len() > 1) {
                None => say("error", "no-host", vec![e.id], 0.0),
                Some(w) => {
                    let h = build::hole(d, e);
                    let over = (-h[0]).max(h[1] - d.track(w).len()).max(h[3] - d.num(w, "height") - d.num(w, "peak"));
                    if over > 1.0 {
                        say("error", "outside-wall", vec![e.id, w.id], over);
                    }
                }
            },
            _ => {}
        }
        match e.cat.as_str() {
            "stair" => {
                let (_, riser, tread) = build::steps(d, e);
                if riser > 180.5 {
                    say("warning", "steep-riser", vec![e.id], riser);
                }
                if tread < 260.0 {
                    say("warning", "narrow-tread", vec![e.id], tread);
                }
                if d.num(e, "width") < 1200.0 {
                    say("hint", "narrow-stair", vec![e.id], d.num(e, "width"));
                }
            }
            "ramp" if e.path.len() > 1 => {
                let s = d.num(e, "height").abs() / e.path[0].dist(e.path[1]).max(1.0);
                if s > 1.0 / 12.0 + 1e-6 {
                    say("warning", "steep-ramp", vec![e.id], s * 100.0);
                }
            }
            "door" if d.num(e, "width") < 800.0 => say("hint", "narrow-door", vec![e.id], d.num(e, "width")),
            "railing" if d.num(e, "height") < 1100.0 => say("warning", "low-railing", vec![e.id], d.num(e, "height")),
            _ => {}
        }
    }
    // Two in one wall that overlap, and things drawn twice in one place.
    let mut walls: BTreeMap<Id, Vec<&Elem>> = BTreeMap::new();
    let mut places: HashMap<String, Id> = HashMap::new();
    for e in d.elems.values() {
        match e.host {
            Some(h) if matches!(e.cat.as_str(), "door" | "window" | "opening") => walls.entry(h).or_default().push(e),
            None if !e.path.is_empty() => {
                let at = format!("{} {} {} {:?} {:?}", e.cat, e.ty, e.level, e.p.get("offset"), e.path);
                if let Some(first) = places.insert(at, e.id) {
                    say("warning", "doubled", vec![first, e.id], 0.0);
                }
            }
            _ => {}
        }
    }
    for list in walls.values() {
        for (i, e) in list.iter().enumerate() {
            for o in &list[i + 1..] {
                let (a, b) = (build::hole(d, e), build::hole(d, o));
                let (x, y) = (a[1].min(b[1]) - a[0].max(b[0]), a[3].min(b[3]) - a[2].max(b[2]));
                if x > 1.0 && y > 1.0 {
                    say("error", "openings-overlap", vec![e.id, o.id], x);
                }
            }
        }
    }
    out
}

/// Do two triangles run through each other? Touching does not count.
fn pierce(a: &[V3; 3], b: &[V3; 3]) -> bool {
    let edge = |t: &[V3; 3], s: &[V3; 3]| {
        let n = cross(sub(t[1], t[0]), sub(t[2], t[0]));
        let l = dot(n, n).sqrt();
        (0..3).any(|i| {
            let (p, q) = (s[i], s[(i + 1) % 3]);
            let (dp, dq) = (dot(n, sub(p, t[0])) / l, dot(n, sub(q, t[0])) / l);
            if !(dp > 2.0 && dq < -2.0 || dp < -2.0 && dq > 2.0) {
                return false;
            }
            let k = dp / (dp - dq);
            let x = [0, 1, 2].map(|c| p[c] + (q[c] - p[c]) * k);
            (0..3).all(|j| dot(n, cross(sub(t[(j + 1) % 3], t[j]), sub(x, t[j]))) > 1e-3 * l)
        })
    };
    edge(a, b) || edge(b, a)
}

/// Pairs (one of `a`, one of `b`) whose solids run through each other.
pub fn clashes(d: &Doc, a: &[&str], b: &[&str]) -> Vec<Issue> {
    let solids: Vec<_> = build::all(d).into_iter().filter_map(|(id, m)| m.bounds().map(|bx| (&d.elems[&id], m, bx))).collect();
    let mut out: Vec<Issue> = vec![];
    for (e, m, x) in solids.iter().filter(|s| a.contains(&s.0.cat.as_str())) {
        for (o, k, y) in solids.iter().filter(|s| b.contains(&s.0.cat.as_str())) {
            // Upright pipes and ducts pass through floors in sleeves; what lies in a floor does not.
            if e.id == o.id || o.cat == "floor" && d.num(e, "rise").abs() > 0.0 || (0..3).any(|c| x.0[c] > y.1[c] - 2.0 || y.0[c] > x.1[c] - 2.0) || out.iter().any(|i| i.ids == [o.id, e.id]) {
                continue;
            }
            let near = |t: &&[V3; 3], b: &(V3, V3)| (0..3).all(|c| t.iter().any(|p| p[c] >= b.0[c]) && t.iter().any(|p| p[c] <= b.1[c]));
            let ks: Vec<_> = k.all().filter(|t| near(t, x)).collect();
            if m.all().filter(|t| near(t, y)).any(|s| ks.iter().any(|t| pierce(s, t))) {
                out.push(Issue { level: "warning", rule: "clash", ids: vec![e.id, o.id], value: 0.0 });
            }
        }
    }
    out
}
