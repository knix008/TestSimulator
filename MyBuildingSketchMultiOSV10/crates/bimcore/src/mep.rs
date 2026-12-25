//! Services: finding a way for ducts and pipes, sizes from the flow, electric circuits.
use crate::geom::*;
use crate::model::*;
use crate::schedule::Table;
use std::collections::{BTreeMap, BinaryHeap, HashMap};

/// A way from a to b along straight lines: around columns and stairs, through as few walls and
/// with as few turns as is sensible.
pub fn route(d: &Doc, level: Id, a: P2, b: P2, width: f64) -> Result<Vec<P2>, String> {
    let here = |e: &&Elem| e.level == level;
    let (lo, hi) = bounds([a, b]).unwrap();
    let step = ((hi.x - lo.x).max(hi.y - lo.y) / 200.0).max(200.0);
    let edge = 6000.0;
    let (nx, ny) = (((hi.x - lo.x + 2.0 * edge) / step).ceil() as i64, ((hi.y - lo.y + 2.0 * edge) / step).ceil() as i64);
    // The net goes through a, so that the way starts exactly there.
    let start = (((a.x - lo.x + edge) / step).floor() as i64, ((a.y - lo.y + edge) / step).floor() as i64);
    let place = |c: (i64, i64)| a + p2((c.0 - start.0) as f64, (c.1 - start.1) as f64) * step;
    let goal = (start.0 + ((b.x - a.x) / step).round() as i64, start.1 + ((b.y - a.y) / step).round() as i64);
    let grow = width / 2.0 + 50.0;
    let blocks: Vec<Vec<P2>> = d
        .elems
        .values()
        .filter(here)
        .filter_map(|e| match e.cat.as_str() {
            "column" => Some(rect(*e.path.first()?, d.num(e, "width") + 2.0 * grow, d.num(e, "depth") + 2.0 * grow, d.num(e, "rot").to_radians())),
            "stair" => {
                let (lo, hi) = bounds(crate::build::treads(d, e).into_iter().flat_map(|t| t.0))?;
                Some(vec![lo - p2(grow, grow), p2(hi.x + grow, lo.y - grow), hi + p2(grow, grow), p2(lo.x - grow, hi.y + grow)])
            }
            _ => None,
        })
        .collect();
    let mut price: HashMap<(i64, i64), u32> = HashMap::new();
    let mut paint = |poly: &[P2], p: u32| {
        let Some((lo, hi)) = bounds(poly.iter().copied()) else { return };
        let cell = |p: P2| (start.0 + ((p.x - a.x) / step).floor() as i64, start.1 + ((p.y - a.y) / step).floor() as i64);
        let (c0, c1) = (cell(lo), cell(hi));
        for i in c0.0.max(0)..=(c1.0 + 1).min(nx) {
            for j in c0.1.max(0)..=(c1.1 + 1).min(ny) {
                if contains(poly, place((i, j))) {
                    let v = price.entry((i, j)).or_default();
                    *v = (*v).max(p);
                }
            }
        }
    };
    for w in d.elems.values().filter(here).filter(|e| e.cat == "wall") {
        for s in d.track(w).points().windows(2) {
            let u = (s[1] - s[0]).unit();
            let t = d.thickness(w).max(step * 1.01);
            paint(&rect(s[0].lerp(s[1], 0.5), s[0].dist(s[1]), t, u.y.atan2(u.x)), if d.num(w, "fire") >= 120.0 { 25 } else { 8 });
        }
    }
    const NEVER: u32 = u32::MAX;
    blocks.iter().for_each(|b| paint(b, NEVER));
    const WAY: [(i64, i64); 4] = [(1, 0), (0, 1), (-1, 0), (0, -1)];
    let far = |c: (i64, i64)| ((c.0 - goal.0).abs() + (c.1 - goal.1).abs()) as u32;
    let mut best: HashMap<((i64, i64), usize), (u32, usize)> = HashMap::new();
    let mut heap = BinaryHeap::new();
    for k in 0..4 {
        best.insert((start, k), (0, 9));
        heap.push(std::cmp::Reverse((far(start), 0, start, k)));
    }
    let end = loop {
        let Some(std::cmp::Reverse((_, cost, c, dir))) = heap.pop() else { return Err("no way was found".into()) };
        if c == goal {
            break dir;
        }
        if best[&(c, dir)].0 < cost {
            continue;
        }
        for (k, w) in WAY.iter().enumerate() {
            let n = (c.0 + w.0, c.1 + w.1);
            if n.0 < 0 || n.1 < 0 || n.0 > nx || n.1 > ny || (k + 2) % 4 == dir && cost > 0 {
                continue;
            }
            let p = price.get(&n).copied().unwrap_or(0);
            if p == NEVER && n != goal {
                continue;
            }
            let to = cost + 1 + p.min(1000) + if k == dir { 0 } else { 6 };
            if best.get(&(n, k)).is_none_or(|b| to < b.0) {
                best.insert((n, k), (to, dir));
                heap.push(std::cmp::Reverse((to + far(n), to, n, k)));
            }
        }
    };
    // Back from the goal; only the corners stay.
    let (mut c, mut dir) = (goal, end);
    let mut path = vec![place(goal)];
    while c != start {
        let from = best[&(c, dir)].1;
        c = (c.0 - WAY[dir].0, c.1 - WAY[dir].1);
        if from != dir || c == start {
            path.push(place(c));
        }
        dir = if from == 9 { dir } else { from };
    }
    path.reverse();
    // The last line runs through b itself.
    let n = path.len();
    if n > 2 {
        if end % 2 == 0 { path[n - 2].y = b.y } else { path[n - 2].x = b.x }
        path[n - 1] = b;
    } else if n == 2 && (path[1].dist(b) > 1.0) {
        let turn = if end % 2 == 0 { p2(b.x, a.y) } else { p2(a.x, b.y) };
        path = vec![a, turn, b];
    }
    let mut path = path.into_iter().fold(vec![], |mut v: Vec<P2>, p| { if v.last().is_none_or(|q| q.dist(p) > 1.0) { v.push(p) } v });
    if path.len() < 2 {
        path = vec![a, b];
    }
    Ok(path)
}

/// The runs connected to one, from the source (the start of `first`) outwards: (element, the one before it).
pub fn network(d: &Doc, first: Id) -> Vec<(Id, Option<Id>)> {
    let Some(f) = d.elems.get(&first) else { return vec![] };
    let same: Vec<&Elem> = d.elems.values().filter(|e| e.cat == f.cat && e.level == f.level && e.path.len() > 1 && d.text(e, "system") == d.text(f, "system")).collect();
    let on = |a: &Elem, p: P2| a.path.windows(2).any(|s| project(s[0], s[1], p).0.dist(p) < 60.0);
    let touch = |a: &Elem, b: &Elem| [b.path[0], b.path[b.path.len() - 1]].iter().any(|p| on(a, *p)) || [a.path[0], a.path[a.path.len() - 1]].iter().any(|p| on(b, *p));
    let mut out = vec![(first, None)];
    let mut i = 0;
    while i < out.len() {
        let e = &d.elems[&out[i].0];
        for o in &same {
            if !out.iter().any(|x| x.0 == o.id) && touch(e, o) {
                out.push((o.id, Some(e.id)));
            }
        }
        i += 1;
    }
    out
}

const PIPES: &[f64] = &[15., 20., 25., 32., 40., 50., 65., 80., 100., 125., 150., 200., 250., 300.];

/// Sizes a network by what flows through it. A run brings its `flow` (l/s); an end run without one
/// serves the room at its end (1.5 l/s of air for each m²), or a usual tap or outlet.
pub fn size(d: &mut Doc, first: Id) -> Result<Vec<(Id, f64)>, String> {
    let net = network(d, first);
    if net.is_empty() {
        return Err("choose a duct or a pipe".into());
    }
    let duct = d.elems[&first].cat == "duct";
    if !duct && d.elems[&first].cat != "pipe" {
        return Err("choose a duct or a pipe".into());
    }
    let mut flow: HashMap<Id, f64> = HashMap::new();
    // From the ends back to the source.
    for (id, _) in net.iter().rev() {
        let e = &d.elems[id];
        let kids: f64 = net.iter().filter(|n| n.1 == Some(*id)).map(|n| flow[&n.0]).sum();
        let own = e.p.get("flow").and_then(|v| v.as_f64()).unwrap_or_else(|| {
            if kids > 0.0 {
                return 0.0;
            }
            let end = e.path[e.path.len() - 1];
            let room = d.elems.values().find(|r| r.cat == "room" && r.level == e.level && contains(&r.path, end));
            if duct { room.map_or(100.0, |r| crate::rooms::net_area(d, r.level, &r.path) / 1e6 * 1.5) } else { 0.3 }
        });
        flow.insert(*id, own + kids);
    }
    for (id, _) in &net {
        let q = flow[id] / 1000.0;
        let mut dp = d.num(&d.elems[id], "depth");
        let e = d.elems.get_mut(id).unwrap();
        if duct {
            // 5 m/s, in steps of 50 mm, no flatter than 4 to 1.
            let area = q / 5.0 * 1e6;
            while area / dp > dp * 4.0 {
                dp += 50.0;
            }
            e.p.insert("width".into(), ((area / dp / 50.0).ceil() * 50.0).max(100.0).into());
            e.p.insert("depth".into(), dp.into());
        } else {
            let need = (4.0 * q / std::f64::consts::PI / 1.5).sqrt() * 1000.0;
            e.p.insert("width".into(), (*PIPES.iter().find(|p| **p >= need).unwrap_or(&300.0)).into());
        }
    }
    Ok(net.iter().map(|n| (n.0, flow[&n.0])).collect())
}

/// What a piece draws (VA), and whether it is a light.
fn load(e: &Elem) -> Option<(f64, bool)> {
    let v = match e.ty.as_str() {
        "pendant" => (60., true),
        "panel" | "linear" => (40., true),
        "floorlamp" => (15., true),
        "tv" => (150., false),
        "monitor" => (80., false),
        "fridge" => (300., false),
        "oven" => (3000., false),
        "washer" => (1500., false),
        "desk" | "reception" | "checkout" => (300., false),
        "hospitalbed" => (400., false),
        "scanner" => (15000., false),
        "boiler" => (500., false),
        "outdoorunit" => (4000., false),
        "ahu" => (11000., false),
        "chiller" => (60000., false),
        "lift" => (12000., false),
        _ => (0., false),
    };
    let own = e.p.get("load").and_then(|v| v.as_f64());
    (own.unwrap_or(v.0) > 0.0).then(|| (own.unwrap_or(v.0), v.1))
}

/// Puts everything electric of a level on circuits of 220 V, near things together, no circuit
/// over 80 % of a 20 A breaker unless one piece alone needs more.
pub fn circuits(d: &mut Doc, level: Id) -> usize {
    let n = d.levels.iter().position(|l| l.id == level).unwrap_or(0) + 1;
    let board = d.elems.values().find(|e| e.level == level && e.ty == "eps").and_then(|e| e.path.first().copied()).unwrap_or_default();
    let mut made = 0;
    for light in [true, false] {
        let mut left: Vec<(Id, P2, f64)> = d.elems.values().filter(|e| e.cat == "asset" && e.level == level && !e.path.is_empty()).filter_map(|e| load(e).filter(|l| l.1 == light).map(|l| (e.id, e.path[0], l.0))).collect();
        let (mut at, mut sum, mut name) = (board, f64::MAX, String::new());
        let mut k = 0;
        while !left.is_empty() {
            let i = (0..left.len()).min_by(|a, b| left[*a].1.dist(at).total_cmp(&left[*b].1.dist(at))).unwrap();
            let (id, p, va) = left.swap_remove(i);
            if sum + va > 3520.0 {
                k += 1;
                made += 1;
                sum = 0.0;
                name = format!("{n}{}-{k:02}", if light { "L" } else { "P" });
            }
            sum += va;
            at = p;
            d.elems.get_mut(&id).unwrap().p.insert("circuit".into(), name.clone().into());
        }
    }
    made
}

/// Breaker (A) and copper wire (mm²) for a current.
fn breaker(amp: f64) -> (f64, f64) {
    *[(20., 2.5), (30., 4.), (40., 6.), (50., 10.), (75., 16.), (100., 25.), (125., 35.), (150., 50.), (200., 70.), (300., 120.), (400., 185.)].iter().find(|b| amp <= b.0 * 0.8).unwrap_or(&(600., 300.))
}

pub fn board(d: &Doc) -> Table {
    let mut by: BTreeMap<String, (String, f64, f64)> = BTreeMap::new();
    for e in d.elems.values() {
        if let (Some(c), Some((va, _))) = (e.p.get("circuit").and_then(|v| v.as_str()), load(e)) {
            let r = by.entry(c.into()).or_insert_with(|| (d.level(e.level).map_or(String::new(), |l| l.name.clone()), 0.0, 0.0));
            r.1 += 1.0;
            r.2 += va;
        }
    }
    let rows = by
        .into_iter()
        .map(|(c, (l, n, va))| {
            // Big ones on three phases.
            let amp = if va > 8000.0 { va / 1.732 / 380.0 } else { va / 220.0 };
            let (b, w) = breaker(amp);
            vec![c, l, format!("{n:.0}"), format!("{va:.0}"), format!("{amp:.1}"), format!("{b:.0}"), format!("{w}")]
        })
        .collect();
    Table { columns: vec!["circuit", "level", "count", "va", "ampere", "breaker", "wire"], rows }
}
