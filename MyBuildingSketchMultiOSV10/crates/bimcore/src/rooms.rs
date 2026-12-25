//! Finds the rooms of a level: the closed faces of the net that the wall centre lines make.
use crate::geom::*;
use crate::model::*;

/// The outlines (at the wall centre lines) of every closed space of a level.
pub fn find(d: &Doc, level: Id) -> Vec<Vec<P2>> {
    let mut segs: Vec<(P2, P2)> = d
        .elems
        .values()
        .filter(|e| e.level == level && matches!(e.cat.as_str(), "wall" | "curtain" | "divider") && e.path.len() > 1)
        .flat_map(|e| if e.cat == "divider" { e.path.clone() } else { d.track(e).points() }.windows(2).map(|s| (s[0], s[1])).collect::<Vec<_>>())
        .filter(|s| s.0.dist(s.1) > 1.0)
        .collect();
    // Cut the lines where they meet; an end that stops just short of another line reaches it.
    const REACH: f64 = 60.0;
    let n = segs.len();
    let mut cuts: Vec<Vec<f64>> = vec![vec![0.0, 1.0]; n];
    for i in 0..n {
        for j in 0..n {
            if i == j {
                continue;
            }
            let ((a, b), (c, e)) = (segs[i], segs[j]);
            for p in [c, e] {
                let (q, t) = project(a, b, p);
                if q.dist(p) < REACH {
                    cuts[i].push(t);
                }
            }
            if let Some((t, s)) = line_hit(a, b - a, c, e - c) {
                if (0.0..=1.0).contains(&t) && (0.0..=1.0).contains(&s) {
                    cuts[i].push(t);
                }
            }
        }
    }
    let mut pts: Vec<P2> = vec![];
    let mut node = |p: P2| match pts.iter().position(|q| q.dist(p) < REACH) {
        Some(i) => i,
        None => {
            pts.push(p);
            pts.len() - 1
        }
    };
    let mut links: Vec<(usize, usize)> = vec![];
    for (i, (a, b)) in segs.drain(..).enumerate() {
        cuts[i].sort_by(f64::total_cmp);
        let nodes: Vec<usize> = cuts[i].iter().map(|t| node(a.lerp(b, *t))).collect();
        for w in nodes.windows(2) {
            let l = (w[0].min(w[1]), w[0].max(w[1]));
            if l.0 != l.1 && !links.contains(&l) {
                links.push(l);
            }
        }
    }
    let mut out: Vec<Vec<usize>> = vec![vec![]; pts.len()];
    for (a, b) in &links {
        out[*a].push(*b);
        out[*b].push(*a);
    }
    let ang = |a: usize, b: usize| (pts[b].y - pts[a].y).atan2(pts[b].x - pts[a].x);
    for (i, v) in out.iter_mut().enumerate() {
        v.sort_by(|a, b| ang(i, *a).total_cmp(&ang(i, *b)));
    }
    // Walk every face: at each corner take the next line clockwise.
    let mut seen = std::collections::HashSet::new();
    let mut faces = vec![];
    for (a, b) in links.iter().flat_map(|l| [(l.0, l.1), (l.1, l.0)]) {
        if seen.contains(&(a, b)) {
            continue;
        }
        let (mut p, mut q) = (a, b);
        let mut face = vec![];
        while seen.insert((p, q)) {
            face.push(pts[p]);
            let v = &out[q];
            let k = v.iter().position(|x| *x == p).unwrap_or(0);
            let next = v[(k + v.len() - 1) % v.len()];
            (p, q) = (q, next);
        }
        if face.len() > 2 && signed_area(&face) > 500_000.0 {
            faces.push(clean(&face));
        }
    }
    faces
}

/// The floor area of a room outline drawn at the centre lines: half the walls come off.
pub fn net_area(d: &Doc, level: Id, outline: &[P2]) -> f64 {
    let v = ccw(outline);
    let mut a = area(&v);
    for i in 0..v.len() {
        let (p, q) = (v[i], v[(i + 1) % v.len()]);
        let mid = p.lerp(q, 0.5);
        let t = d
            .elems
            .values()
            .filter(|e| e.level == level && matches!(e.cat.as_str(), "wall" | "curtain") && e.path.len() > 1)
            .find(|e| d.track(e).nearest(mid).0.dist(mid) < 60.0)
            .map_or(0.0, |e| d.thickness(e));
        a -= p.dist(q) * t / 2.0;
    }
    a.max(0.0)
}

/// Adds a room for every closed space that has none yet; answers the new ones.
pub fn fill(d: &mut Doc, level: Id) -> Vec<Id> {
    let old: Vec<P2> = d.elems.values().filter(|e| e.cat == "room" && e.level == level && e.path.len() > 2).map(|e| centroid(&e.path)).collect();
    let mut n = old.len();
    let mut new = vec![];
    for f in find(d, level) {
        if old.iter().any(|p| contains(&f, *p)) {
            continue;
        }
        n += 1;
        let mut e = Elem { cat: "room".into(), level, path: f, ..Default::default() };
        e.p.insert("name".into(), format!("실 {n}").into());
        let floor = d.levels.iter().position(|l| l.id == level).unwrap_or(0) + 1;
        e.p.insert("number".into(), format!("{floor}{n:02}").into());
        new.push(d.add(e));
    }
    new
}
