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

/// A duct or pipe as the flow meets it: clear width and height in metres, and how rough it is.
fn clear(d: &Doc, e: &Elem) -> (f64, f64, f64) {
    let (lining, flex) = (d.num(e, "lining").max(0.0), d.flag(e, "flex"));
    let round = e.cat == "pipe" || d.text(e, "shape") == "round";
    let less = |v: f64| ((v - 2.0 * lining) / 1000.0).max(0.01);
    // Flexible ducts lose about as much as very rough ones, lined ones a little more than sheet metal.
    let rough = match (e.cat == "duct", flex) { (true, true) => 3.0e-3, (true, _) if lining > 0.5 => 0.9e-3, (true, _) => DUCT_ROUGH, (_, true) => 0.3e-3, _ => pipe_rough(d.text(e, "system")) };
    (less(d.num(e, "width")), if round { 0.0 } else { less(d.num(e, "depth")) }, rough)
}

/// Speed (m/s) and friction (Pa for each metre) of a flow (m³/s): Darcy and Weisbach, with the
/// friction factor of Colebrook and White. `wide`, `high` in metres; `high` 0: round.
pub fn friction(q: f64, wide: f64, high: f64, air: bool, rough: f64) -> (f64, f64) {
    use std::f64::consts::PI;
    let (density, stick) = if air { (1.2, 1.51e-5) } else { (999.7, 1.31e-6) };
    let (area, d) = if high > 0.0 { (wide * high, 2.0 * wide * high / (wide + high)) } else { (PI * wide * wide / 4.0, wide) };
    let v = q / area.max(1e-9);
    let re = v * d / stick;
    if re < 1.0 {
        return (v, 0.0);
    }
    let f = if re < 2300.0 {
        64.0 / re
    } else {
        let mut x = -1.8 * ((rough / d / 3.7).powf(1.11) + 6.9 / re).log10();
        for _ in 0..8 {
            x = -2.0 * (rough / d / 3.7 + 2.51 * x / re).log10();
        }
        1.0 / (x * x)
    };
    (v, f / d * density * v * v / 2.0)
}

/// What a drain laid with a fall (mm for each metre) carries when it is half full, m³/s (Manning).
pub fn drains(d: f64, fall: f64) -> f64 {
    std::f64::consts::PI * d * d / 8.0 * (d / 4.0).powf(2.0 / 3.0) * (fall.max(1.0) / 1000.0).sqrt() / 0.012
}

/// All taps are never open at once: the peak of a sum of flows, l/s (DIN 1988-300), by what the building is.
fn together(sum: f64, home: bool) -> f64 {
    let v = if home { 1.48 * sum.powf(0.19) - 0.94 } else { 0.91 * sum.powf(0.31) - 0.38 };
    // Below a fifth of a litre, and where the rule would give more than there is, all of it.
    if sum < 0.2 { sum } else { v.clamp(0.2_f64.min(sum), sum) }
}

const DUCT_ROUGH: f64 = 0.09e-3;
fn pipe_rough(system: &str) -> f64 {
    if system == "fire" { 0.15e-3 } else { 0.007e-3 }
}

#[derive(Clone, Debug, Default, serde::Serialize)]
pub struct Sized {
    /// Each run with the flow it is made for, l/s
    pub runs: Vec<(Id, f64)>,
    /// What the fan or the pump has to push against, Pa, and the way that rules it
    pub drop: f64,
    pub way: Vec<Id>,
    /// Highest speed, m/s
    pub speed: f64,
}

/// Sizes a network by what flows through it. A run brings its `flow` (l/s); an end run without one
/// serves the room at its end (1.5 l/s of air for each m²), or a usual tap or outlet. Ducts lose
/// 1 Pa in each metre and stay under 7.5 m/s, water pipes 400 Pa and 1.5 m/s, drains run half full.
pub fn size(d: &mut Doc, first: Id) -> Result<Sized, String> {
    let net = network(d, first);
    if net.is_empty() {
        return Err("choose a duct or a pipe".into());
    }
    let duct = d.elems[&first].cat == "duct";
    if !duct && d.elems[&first].cat != "pipe" {
        return Err("choose a duct or a pipe".into());
    }
    let system = d.text(&d.elems[&first], "system").to_string();
    let home = d.elems.values().filter(|e| e.cat == "room").filter(|e| crate::thermal::usage(d.text(e, "name")).0 == crate::thermal::Use::Home).count() * 2 >= d.elems.values().filter(|e| e.cat == "room").count();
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
            if duct { room.map_or(100.0, |r| crate::rooms::net_area(d, r.level, &r.path) / 1e6 * 1.5) } else if system == "fire" { 1.33 } else { 0.3 }
        });
        flow.insert(*id, own + kids);
    }
    if !duct {
        for v in flow.values_mut() {
            *v = match system.as_str() {
                // Ten sprinklers open over one fire.
                "fire" => v.min(13.3),
                // Drains: half the root of all that is let go (EN 12056).
                "drain" => (0.5 * v.sqrt()).min(*v).max(v.min(0.3)),
                _ => together(*v, home),
            };
        }
    }
    let mut out = Sized { runs: net.iter().map(|n| (n.0, flow[&n.0])).collect(), ..Default::default() };
    let mut lost: HashMap<Id, f64> = HashMap::new();
    let mut least: HashMap<Id, f64> = HashMap::new();
    for (id, up) in net.iter().rev() {
        let q = flow[id] / 1000.0;
        let mut dp = d.num(&d.elems[id], "depth");
        let fall = d.num(&d.elems[id], "fall");
        // What sits in the run takes its part of the pressure of the flow.
        let extra: f64 = d.hosted(*id).filter(|k| k.cat == "inline").map(|k| d.num(k, "loss")).sum();
        let lining = d.num(&d.elems[id], "lining").max(0.0) / 1000.0;
        let round = d.text(&d.elems[id], "shape") == "round";
        let rough = clear(d, &d.elems[id]).2;
        let long: f64 = crate::runs::length(d, &d.elems[id]) / 1000.0;
        let e = d.elems.get_mut(id).unwrap();
        let (v, r);
        if duct {
            let mut w = 100.0;
            loop {
                let x = friction(q, (w / 1000.0 - 2.0 * lining).max(0.02), if round { 0.0 } else { (dp / 1000.0 - 2.0 * lining).max(0.02) }, true, rough);
                if x.1 <= 1.0 && x.0 <= 7.5 || w > 6000.0 {
                    (v, r) = x;
                    break;
                }
                w += 50.0;
                // No flatter than 4 to 1.
                if !round && w > dp * 4.0 {
                    dp += 50.0;
                    w = 100.0;
                }
            }
            e.p.insert("width".into(), w.into());
            e.p.insert("depth".into(), dp.into());
        } else {
            let from = least.get(id).copied().unwrap_or(0.0);
            let size = PIPES.iter().copied().filter(|p| *p >= from).find(|p| {
                let bore = p / 1000.0;
                if system == "drain" { drains(bore, fall) >= q && *p >= 50.0 } else { let x = friction(q, bore, 0.0, false, rough); x.1 <= if system == "fire" { 5000.0 } else { 400.0 } && x.0 <= if system == "fire" { 5.0 } else { 1.5 } }
            });
            let size = size.unwrap_or(300.0);
            // A drain never gets narrower on its way out.
            if let (Some(up), "drain") = (up, system.as_str()) {
                let l = least.entry(*up).or_insert(0.0);
                *l = l.max(size);
            }
            (v, r) = if system == "drain" { (q / (std::f64::consts::PI * (size / 1000.0_f64).powi(2) / 8.0), 0.0) } else { friction(q, size / 1000.0, 0.0, false, rough) };
            e.p.insert("width".into(), size.into());
        }
        e.p.insert("carries".into(), ((flow[id] * 1000.0).round() / 1000.0).into());
        // Along the run, around its corners and out of the run before it.
        let press = if duct { 1.2 } else { 999.7 } * v * v / 2.0;
        let bends = e.path.len().saturating_sub(2) as f64 * if duct { 0.35 } else { 0.9 } + if up.is_some() { if duct { 0.9 } else { 1.3 } } else { 0.0 };
        lost.insert(*id, if system == "drain" { 0.0 } else { r * long + (bends + extra) * press });
        out.speed = out.speed.max(v);
    }
    // The way to the end that loses most; an outlet takes 30 Pa, a tap 100 kPa, a sprinkler 100 kPa.
    let before: HashMap<Id, Option<Id>> = net.iter().copied().collect();
    for (id, _) in &net {
        let (mut sum, mut way, mut at) = (0.0, vec![], Some(*id));
        while let Some(i) = at {
            sum += lost[&i];
            way.push(i);
            at = before[&i];
        }
        if sum > out.drop {
            way.reverse();
            (out.drop, out.way) = (sum, way);
        }
    }
    if system != "drain" {
        out.drop += if duct { 30.0 } else { 100_000.0 };
    }
    Ok(out)
}

/// Runs that carry more than they can, and fixtures that nothing serves.
pub fn check(d: &Doc) -> Vec<crate::check::Issue> {
    let mut out = vec![];
    let mut say = |level, rule, ids: Vec<Id>, value: f64| out.push(crate::check::Issue { level, rule, ids, value });
    let runs: Vec<&Elem> = d.elems.values().filter(|e| matches!(e.cat.as_str(), "duct" | "pipe") && e.path.len() > 1).collect();
    for e in &runs {
        let Some(q) = e.p.get("carries").and_then(|v| v.as_f64()) else { continue };
        let (w, h, rough) = clear(d, e);
        if e.cat == "duct" {
            let v = friction(q / 1000.0, w, h, true, rough).0;
            if v > 9.0 { say("warning", "fast-air", vec![e.id], v) }
        } else if d.text(e, "system") == "drain" {
            let k = q / 1000.0 / drains(w, d.num(e, "fall"));
            if k > 1.05 { say("warning", "small-drain", vec![e.id], k * 100.0) }
        } else {
            let v = friction(q / 1000.0, w, 0.0, false, rough).0;
            if v > if d.text(e, "system") == "fire" { 6.0 } else { 2.5 } { say("warning", "fast-water", vec![e.id], v) }
        }
    }
    for (duct, _, wall) in crate::runs::undamped(d) {
        say("hint", "no-damper", vec![duct, wall], 0.0);
    }
    for c in feeds(d).into_iter().filter(|c| c.drop > 3.0) {
        say("warning", "voltage-drop", c.ids, c.drop);
    }
    for e in d.elems.values().filter(|e| e.cat == "asset" && !e.path.is_empty()) {
        let served = |cat: &str, ty: &str| runs.iter().any(|r| r.cat == cat && r.ty == ty && r.level == e.level && (r.p.get("from").and_then(|v| v.as_u64()) == Some(e.id as u64) || r.path.windows(2).any(|s| project(s[0], s[1], e.path[0]).0.dist(e.path[0]) < 800.0)));
        if crate::spaces::needs(&e.ty).iter().any(|(c, t, _)| !served(c, t)) {
            say("hint", "not-served", vec![e.id], 0.0);
        }
    }
    out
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

/// A circuit: what hangs on it, the current, its breaker and wire, how far it runs, and what is lost on the way.
pub struct Feed {
    pub name: String,
    pub level: Id,
    pub ids: Vec<Id>,
    pub va: f64,
    pub amp: f64,
    pub breaker: f64,
    pub wire: f64,
    /// Metres from the board to the last piece
    pub length: f64,
    /// Percent of the voltage at the last piece
    pub drop: f64,
}

/// Every circuit. The wire is made so thick that no more than 3 % of the voltage is lost, where one is thick enough.
pub fn feeds(d: &Doc) -> Vec<Feed> {
    let mut by: BTreeMap<String, Vec<(&Elem, f64)>> = BTreeMap::new();
    for e in d.elems.values() {
        if let (Some(c), Some((va, _))) = (e.p.get("circuit").and_then(|v| v.as_str()).filter(|c| !c.is_empty()), load(e)) {
            by.entry(c.into()).or_default().push((e, va));
        }
    }
    let mut boards: HashMap<Id, Option<P2>> = HashMap::new();
    by.into_iter()
        .map(|(name, list)| {
            let level = list[0].0.level;
            let va: f64 = list.iter().map(|l| l.1).sum();
            // Big ones on three phases.
            let three = va > 8000.0;
            let amp = if three { va / 1.732 / 380.0 } else { va / 220.0 };
            let (breaker, mut wire) = breaker(amp);
            // From piece to piece along the walls: right angles, each carrying what lies beyond it.
            let mut at = boards.entry(level).or_insert_with(|| crate::runs::board_at(d, level)).or_else(|| list[0].0.path.first().copied()).unwrap_or_default();
            let mut left: Vec<(P2, f64)> = list.iter().filter_map(|l| Some((*l.0.path.first()?, l.1))).collect();
            let (mut length, mut rest, mut moment) = (0.0, amp, 0.0);
            while !left.is_empty() {
                let i = (0..left.len()).min_by(|a, b| left[*a].0.dist(at).total_cmp(&left[*b].0.dist(at))).unwrap();
                let (p, v) = left.swap_remove(i);
                let step = ((p.x - at.x).abs() + (p.y - at.y).abs()) / 1000.0;
                length += step;
                moment += step * rest;
                rest -= amp * v / va;
                at = p;
            }
            // Copper when warm: 0.0217 Ω mm²/m.
            let lost = |wire: f64| if three { 1.732 * moment * 0.0217 / wire / 380.0 } else { 2.0 * moment * 0.0217 / wire / 220.0 } * 100.0;
            for w in [2.5, 4., 6., 10., 16., 25., 35., 50., 70., 120., 185., 300.] {
                if w >= wire && lost(wire) > 3.0 {
                    wire = w;
                }
            }
            Feed { name, level, ids: list.iter().map(|l| l.0.id).collect(), va, amp, breaker, wire, length, drop: lost(wire) }
        })
        .collect()
}

pub fn board(d: &Doc) -> Table {
    let rows = feeds(d).into_iter().map(|f| vec![f.name, d.level(f.level).map_or(String::new(), |l| l.name.clone()), f.ids.len().to_string(), format!("{:.0}", f.va), format!("{:.1}", f.amp), format!("{:.0}", f.breaker), format!("{}", f.wire), format!("{:.0}", f.length), format!("{:.1}", f.drop)]).collect();
    Table { columns: vec!["circuit", "level", "count", "va", "ampere", "breaker", "wire", "run", "drop"], rows }
}
