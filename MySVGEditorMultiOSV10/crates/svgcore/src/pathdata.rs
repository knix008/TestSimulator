//! SVG path data in the shapes the page uses: normalized segments ({ type: 'M' | 'L' | 'C' | 'Z' }),
//! serialization, transforms, bounds, flattening, the node model the node tool edits, and the shapes
//! that become paths (rectangles, ellipses, stars, spirals, freehand strokes). A port of
//! src/editor/pathdata.js; the page calls these through WebAssembly, the desktop side directly.

use crate::geom::{apply, bounds_of_points, dist, fmt, lerp, Matrix, Pt, Rect};
use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
#[serde(tag = "type")]
pub enum Seg {
    M { x: f64, y: f64 },
    L { x: f64, y: f64 },
    C { x1: f64, y1: f64, x2: f64, y2: f64, x: f64, y: f64 },
    Z,
}

impl Seg {
    fn end(&self) -> Option<Pt> {
        match *self {
            Seg::M { x, y } | Seg::L { x, y } | Seg::C { x, y, .. } => Some(Pt { x, y }),
            Seg::Z => None,
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Command {
    pub cmd: String,
    pub args: Vec<f64>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Node {
    pub x: f64,
    pub y: f64,
    pub hin: Option<Pt>,
    pub hout: Option<Pt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<String>,
}

impl Node {
    fn at(p: Pt) -> Self {
        Node { x: p.x, y: p.y, hin: None, hout: None, kind: None }
    }
    fn pt(&self) -> Pt {
        Pt { x: self.x, y: self.y }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Sub {
    pub closed: bool,
    pub nodes: Vec<Node>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Poly {
    pub closed: bool,
    pub points: Vec<Pt>,
}

// ───────────────────────── parsing and normalizing

pub fn parse_path(d: &str) -> Vec<Command> {
    crate::geometry::parse(d).into_iter().map(|(cmd, args)| Command { cmd: cmd.to_string(), args }).collect()
}

fn from_geometry(segs: Vec<crate::geometry::Seg>) -> Vec<Seg> {
    use crate::geometry::Seg as G;
    segs.into_iter()
        .map(|s| match s {
            G::M(p) => Seg::M { x: p[0], y: p[1] },
            G::L(p) => Seg::L { x: p[0], y: p[1] },
            G::C(a, b, p) => Seg::C { x1: a[0], y1: a[1], x2: b[0], y2: b[1], x: p[0], y: p[1] },
            G::Z => Seg::Z,
        })
        .collect()
}

/// A path string as absolute segments using only M, L, C and Z.
pub fn normalize(d: &str) -> Vec<Seg> {
    from_geometry(crate::geometry::normalize(d))
}

/// Parsed commands (as parse_path gives them) as absolute segments.
pub fn normalize_commands(commands: &[Command]) -> Vec<Seg> {
    let text: Vec<String> = commands.iter().map(|c| format!("{}{}", c.cmd, c.args.iter().map(|v| format!(" {v}")).collect::<String>())).collect();
    normalize(&text.join(" "))
}

#[allow(clippy::too_many_arguments)]
pub fn arc_to_cubics(p0: Pt, rx: f64, ry: f64, angle: f64, large: bool, sweep: bool, p1: Pt) -> Vec<Seg> {
    from_geometry(crate::geometry::arc_to_cubics([p0.x, p0.y], rx, ry, angle, large, sweep, [p1.x, p1.y]))
}

pub fn serialize(segs: &[Seg], precision: usize) -> String {
    let n = |v: f64| fmt(v, precision);
    let mut parts = Vec::with_capacity(segs.len());
    for s in segs {
        parts.push(match *s {
            Seg::M { x, y } => format!("M{} {}", n(x), n(y)),
            Seg::L { x, y } => format!("L{} {}", n(x), n(y)),
            Seg::C { x1, y1, x2, y2, x, y } => format!("C{} {} {} {} {} {}", n(x1), n(y1), n(x2), n(y2), n(x), n(y)),
            Seg::Z => "Z".to_string(),
        });
    }
    parts.join(" ")
}

pub fn transform_segments(segs: &[Seg], m: &Matrix) -> Vec<Seg> {
    segs.iter()
        .map(|s| match *s {
            Seg::Z => Seg::Z,
            Seg::M { x, y } => {
                let p = apply(m, Pt { x, y });
                Seg::M { x: p.x, y: p.y }
            }
            Seg::L { x, y } => {
                let p = apply(m, Pt { x, y });
                Seg::L { x: p.x, y: p.y }
            }
            Seg::C { x1, y1, x2, y2, x, y } => {
                let (a, b, p) = (apply(m, Pt { x: x1, y: y1 }), apply(m, Pt { x: x2, y: y2 }), apply(m, Pt { x, y }));
                Seg::C { x1: a.x, y1: a.y, x2: b.x, y2: b.y, x: p.x, y: p.y }
            }
        })
        .collect()
}

pub fn transform_path(d: &str, m: &Matrix, precision: usize) -> String {
    serialize(&transform_segments(&normalize(d), m), precision)
}

// ───────────────────────── cubic curves

pub fn cubic_point(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: f64) -> Pt {
    let u = 1.0 - t;
    Pt {
        x: u * u * u * p0.x + 3.0 * u * u * t * p1.x + 3.0 * u * t * t * p2.x + t * t * t * p3.x,
        y: u * u * u * p0.y + 3.0 * u * u * t * p1.y + 3.0 * u * t * t * p2.y + t * t * t * p3.y,
    }
}

/// de Casteljau: the two halves of a cubic at t.
pub fn split_cubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, t: f64) -> [[Pt; 4]; 2] {
    let (a, b, c) = (lerp(p0, p1, t), lerp(p1, p2, t), lerp(p2, p3, t));
    let (d, e) = (lerp(a, b, t), lerp(b, c, t));
    let m = lerp(d, e, t);
    [[p0, a, d, m], [m, e, c, p3]]
}

fn cubic_extrema(a: f64, b: f64, c: f64, d: f64) -> Vec<f64> {
    let qa = -a + 3.0 * b - 3.0 * c + d;
    let qb = 2.0 * (a - 2.0 * b + c);
    let qc = b - a;
    let mut out = Vec::new();
    if qa.abs() < 1e-12 {
        if qb.abs() > 1e-12 {
            out.push(-qc / qb);
        }
    } else {
        let disc = qb * qb - 4.0 * qa * qc;
        if disc >= 0.0 {
            let r = disc.sqrt();
            out.push((-qb + r) / (2.0 * qa));
            out.push((-qb - r) / (2.0 * qa));
        }
    }
    out.into_iter().filter(|t| *t > 0.0 && *t < 1.0).collect()
}

/// The exact bounds of normalized segments (None when empty).
pub fn segments_bounds(segs: &[Seg]) -> Option<Rect> {
    let mut pts = Vec::new();
    let mut cur = Pt::default();
    for s in segs {
        match *s {
            Seg::Z => continue,
            Seg::C { x1, y1, x2, y2, x, y } => {
                let (p0, p1, p2, p3) = (cur, Pt { x: x1, y: y1 }, Pt { x: x2, y: y2 }, Pt { x, y });
                pts.push(p3);
                for t in cubic_extrema(p0.x, p1.x, p2.x, p3.x).into_iter().chain(cubic_extrema(p0.y, p1.y, p2.y, p3.y)) {
                    pts.push(cubic_point(p0, p1, p2, p3, t));
                }
            }
            Seg::M { x, y } | Seg::L { x, y } => pts.push(Pt { x, y }),
        }
        cur = s.end().unwrap_or(cur);
    }
    bounds_of_points(&pts)
}

pub fn path_bounds(d: &str) -> Option<Rect> {
    segments_bounds(&normalize(d))
}

/// Points along the path (lines exact, curves sampled), each subpath its own list.
pub fn flatten(segs: &[Seg], samples: usize) -> Vec<Poly> {
    let mut out: Vec<Poly> = Vec::new();
    let mut current: Option<usize> = None;
    let mut cur = Pt::default();
    let mut start = cur;
    for s in segs {
        match *s {
            Seg::M { x, y } => {
                out.push(Poly { closed: false, points: vec![Pt { x, y }] });
                current = Some(out.len() - 1);
                cur = Pt { x, y };
                start = cur;
                continue;
            }
            _ => {}
        }
        if current.is_none() {
            out.push(Poly { closed: false, points: vec![cur] });
            current = Some(out.len() - 1);
        }
        let k = current.unwrap();
        match *s {
            Seg::Z => {
                out[k].closed = true;
                cur = start;
                current = None;
                continue;
            }
            Seg::L { x, y } => out[k].points.push(Pt { x, y }),
            Seg::C { x1, y1, x2, y2, x, y } => {
                for i in 1..=samples {
                    out[k].points.push(cubic_point(cur, Pt { x: x1, y: y1 }, Pt { x: x2, y: y2 }, Pt { x, y }, i as f64 / samples as f64));
                }
            }
            Seg::M { .. } => {}
        }
        cur = s.end().unwrap_or(cur);
    }
    out
}

pub fn path_length(segs: &[Seg]) -> f64 {
    let mut total = 0.0;
    for sub in flatten(segs, 32) {
        for w in sub.points.windows(2) {
            total += dist(w[0], w[1]);
        }
        if sub.closed && sub.points.len() > 1 {
            total += dist(sub.points[sub.points.len() - 1], sub.points[0]);
        }
    }
    total
}

// ───────────────────────── the node model (node tool)

/// Subpaths of nodes: hin is the control point leading into a node, hout the one leading out.
pub fn to_nodes(segs: &[Seg]) -> Vec<Sub> {
    let mut subs: Vec<(Sub, bool)> = Vec::new(); // (sub, implicit)
    for s in segs {
        match *s {
            Seg::M { x, y } => {
                subs.push((Sub { closed: false, nodes: vec![Node::at(Pt { x, y })] }, false));
                continue;
            }
            _ => {}
        }
        if subs.is_empty() {
            subs.push((Sub { closed: false, nodes: vec![Node::at(Pt::default())] }, false));
        }
        let last = subs.len() - 1;
        match *s {
            Seg::Z => {
                let sub = &mut subs[last].0;
                let first = sub.nodes[0].pt();
                let end = sub.nodes[sub.nodes.len() - 1].clone();
                // A last node on top of the first one is the same node (the closing curve ended there).
                if sub.nodes.len() > 1 && (first.x - end.x).abs() < 1e-6 && (first.y - end.y).abs() < 1e-6 {
                    sub.nodes[0].hin = end.hin;
                    sub.nodes.pop();
                }
                sub.closed = true;
                subs.push((Sub { closed: false, nodes: vec![Node::at(first)] }, true));
                continue;
            }
            Seg::L { x, y } => subs[last].0.nodes.push(Node::at(Pt { x, y })),
            Seg::C { x1, y1, x2, y2, x, y } => {
                let nodes = &mut subs[last].0.nodes;
                nodes.last_mut().unwrap().hout = Some(Pt { x: x1, y: y1 });
                nodes.push(Node { x, y, hin: Some(Pt { x: x2, y: y2 }), hout: None, kind: None });
            }
            Seg::M { .. } => {}
        }
        subs[last].1 = false;
    }
    let mut result: Vec<Sub> = subs.into_iter().filter(|(_, implicit)| !implicit).map(|(s, _)| s).collect();
    for sub in &mut result {
        for node in &mut sub.nodes {
            node.kind = Some(node_kind(node).to_string());
        }
    }
    result
}

/// corner | smooth (handles on one line) | symmetric (and of equal length).
pub fn node_kind(node: &Node) -> &'static str {
    let (Some(hin), Some(hout)) = (node.hin, node.hout) else { return "corner" };
    let a = Pt { x: node.x - hin.x, y: node.y - hin.y };
    let b = Pt { x: hout.x - node.x, y: hout.y - node.y };
    let (la, lb) = (a.x.hypot(a.y), b.x.hypot(b.y));
    if la < 1e-9 || lb < 1e-9 {
        return "corner";
    }
    let cross = (a.x * b.y - a.y * b.x) / (la * lb);
    let dot = (a.x * b.x + a.y * b.y) / (la * lb);
    if cross.abs() > 0.02 || dot < 0.0 {
        return "corner";
    }
    if (la - lb).abs() < 0.01f64.max(0.02 * la.max(lb)) { "symmetric" } else { "smooth" }
}

pub fn from_nodes(subs: &[Sub]) -> Vec<Seg> {
    let mut out = Vec::new();
    let segment = |a: &Node, b: &Node, out: &mut Vec<Seg>| {
        if a.hout.is_none() && b.hin.is_none() {
            out.push(Seg::L { x: b.x, y: b.y });
        } else {
            let c1 = a.hout.unwrap_or(a.pt());
            let c2 = b.hin.unwrap_or(b.pt());
            out.push(Seg::C { x1: c1.x, y1: c1.y, x2: c2.x, y2: c2.y, x: b.x, y: b.y });
        }
    };
    for sub in subs {
        let nodes = &sub.nodes;
        if nodes.is_empty() {
            continue;
        }
        out.push(Seg::M { x: nodes[0].x, y: nodes[0].y });
        for w in nodes.windows(2) {
            segment(&w[0], &w[1], &mut out);
        }
        if sub.closed {
            let last = &nodes[nodes.len() - 1];
            if nodes.len() > 1 && (last.hout.is_some() || nodes[0].hin.is_some()) {
                segment(last, &nodes[0], &mut out);
            }
            out.push(Seg::Z);
        }
    }
    out
}

pub fn nodes_to_path(subs: &[Sub], precision: usize) -> String {
    serialize(&from_nodes(subs), precision)
}

#[derive(Serialize, Debug, PartialEq)]
pub struct NodeSegment {
    pub sub: usize,
    pub index: usize,
    pub line: bool,
    pub pts: [Pt; 4],
}

pub fn node_segments(subs: &[Sub]) -> Vec<NodeSegment> {
    let mut out = Vec::new();
    for (si, sub) in subs.iter().enumerate() {
        let n = sub.nodes.len();
        let count = if sub.closed { n } else { n.saturating_sub(1) };
        for i in 0..count {
            let a = &sub.nodes[i];
            let b = &sub.nodes[(i + 1) % n];
            out.push(NodeSegment { sub: si, index: i, line: a.hout.is_none() && b.hin.is_none(), pts: [a.pt(), a.hout.unwrap_or(a.pt()), b.hin.unwrap_or(b.pt()), b.pt()] });
        }
    }
    out
}

#[derive(Serialize, Debug, PartialEq)]
pub struct Nearest {
    pub sub: usize,
    pub index: usize,
    pub t: f64,
    pub distance: f64,
}

/// The segment nearest to p.
pub fn nearest_segment(subs: &[Sub], p: Pt) -> Option<Nearest> {
    let mut best: Option<Nearest> = None;
    for seg in node_segments(subs) {
        let at = |t: f64| cubic_point(seg.pts[0], seg.pts[1], seg.pts[2], seg.pts[3], t);
        let n = 40;
        let (mut best_t, mut best_d) = (0.0, f64::INFINITY);
        for i in 0..=n {
            let d = dist(p, at(i as f64 / n as f64));
            if d < best_d {
                best_d = d;
                best_t = i as f64 / n as f64;
            }
        }
        // Refine around the best sample.
        let (mut lo, mut hi) = ((best_t - 1.0 / n as f64).max(0.0), (best_t + 1.0 / n as f64).min(1.0));
        for _ in 0..20 {
            let t1 = lo + (hi - lo) / 3.0;
            let t2 = hi - (hi - lo) / 3.0;
            if dist(p, at(t1)) < dist(p, at(t2)) {
                hi = t2;
            } else {
                lo = t1;
            }
        }
        let t = (lo + hi) / 2.0;
        let d = dist(p, at(t));
        if best.as_ref().is_none_or(|b| d < b.distance) {
            best = Some(Nearest { sub: seg.sub, index: seg.index, t, distance: d });
        }
    }
    best
}

/// A new node on segment (si, index) at t: the changed subpath and the new node's index.
pub fn insert_node(sub: &Sub, index: usize, t: f64) -> (Sub, usize) {
    let mut sub = sub.clone();
    let b_index = (index + 1) % sub.nodes.len();
    let (a, b) = (sub.nodes[index].clone(), sub.nodes[b_index].clone());
    if a.hout.is_none() && b.hin.is_none() {
        let p = lerp(a.pt(), b.pt(), t);
        sub.nodes.insert(index + 1, Node { x: p.x, y: p.y, hin: None, hout: None, kind: Some("corner".into()) });
        return (sub, index + 1);
    }
    let [left, right] = split_cubic(a.pt(), a.hout.unwrap_or(a.pt()), b.hin.unwrap_or(b.pt()), b.pt(), t);
    sub.nodes[index].hout = Some(left[1]);
    sub.nodes[b_index].hin = Some(right[2]);
    sub.nodes.insert(index + 1, Node { x: left[3].x, y: left[3].y, hin: Some(left[2]), hout: Some(right[1]), kind: Some("smooth".into()) });
    (sub, index + 1)
}

/// Which nodes stay after removing `picks` (sub, index): per kept subpath, its index and the kept
/// node indices (a subpath with fewer than two nodes goes).
pub fn delete_nodes(subs: &[Sub], picks: &[(usize, usize)]) -> Vec<(usize, Vec<usize>)> {
    let mut out = Vec::new();
    for (si, sub) in subs.iter().enumerate() {
        let gone: Vec<usize> = picks.iter().filter(|(s, _)| *s == si).map(|(_, i)| *i).collect();
        let keep: Vec<usize> = (0..sub.nodes.len()).filter(|i| !gone.contains(i)).collect();
        if gone.is_empty() || keep.len() >= 2 {
            out.push((si, keep));
        }
    }
    out
}

/// A node with its kind set and its handles moved to fit (symmetric: equal and opposite; smooth: in line).
pub fn set_node_kind(node: &Node, kind: &str, prev: Option<Pt>, next: Option<Pt>) -> Node {
    let mut node = node.clone();
    if kind == "corner" {
        node.kind = Some("corner".into());
        return node;
    }
    let to_prev = prev.map(|p| Pt { x: p.x - node.x, y: p.y - node.y });
    let to_next = next.map(|p| Pt { x: p.x - node.x, y: p.y - node.y });
    // Missing handles are made along the line between the neighbours.
    let dir = match (node.hin, node.hout, to_prev, to_next) {
        (Some(hin), Some(hout), _, _) => Pt { x: hout.x - hin.x, y: hout.y - hin.y },
        (_, _, Some(tp), Some(tn)) => Pt { x: tn.x - tp.x, y: tn.y - tp.y },
        (_, _, None, Some(tn)) => tn,
        (_, _, Some(tp), None) => Pt { x: -tp.x, y: -tp.y },
        _ => return node,
    };
    let len = dir.x.hypot(dir.y);
    let len = if len == 0.0 { 1.0 } else { len };
    let u = Pt { x: dir.x / len, y: dir.y / len };
    let in_len = node.hin.map_or_else(|| to_prev.map_or(0.0, |t| t.x.hypot(t.y) / 3.0), |h| dist(node.pt(), h));
    let out_len = node.hout.map_or_else(|| to_next.map_or(0.0, |t| t.x.hypot(t.y) / 3.0), |h| dist(node.pt(), h));
    let l = if kind == "symmetric" { Some((in_len + out_len) / 2.0) } else { None };
    if prev.is_some() || node.hin.is_some() {
        let k = l.unwrap_or(in_len);
        node.hin = Some(Pt { x: node.x - u.x * k, y: node.y - u.y * k });
    }
    if next.is_some() || node.hout.is_some() {
        let k = l.unwrap_or(out_len);
        node.hout = Some(Pt { x: node.x + u.x * k, y: node.y + u.y * k });
    }
    node.kind = Some(kind.to_string());
    node
}

/// Every subpath reversed (direction matters for markers and text on a path).
pub fn reverse_nodes(subs: &[Sub]) -> Vec<Sub> {
    subs.iter()
        .map(|sub| {
            let mut nodes: Vec<Node> = sub.nodes.iter().rev().map(|n| Node { hin: n.hout, hout: n.hin, ..n.clone() }).collect();
            if sub.closed && !nodes.is_empty() {
                let last = nodes.pop().unwrap();
                nodes.insert(0, last);
            }
            Sub { closed: sub.closed, nodes }
        })
        .collect()
}

pub fn reverse_path(d: &str, precision: usize) -> String {
    nodes_to_path(&reverse_nodes(&to_nodes(&normalize(d))), precision)
}

pub fn count_nodes(d: &str) -> usize {
    to_nodes(&normalize(d)).iter().map(|s| s.nodes.len()).sum()
}

// ───────────────────────── shapes as paths

const K: f64 = 0.5522847498;

pub fn rect_path(x: f64, y: f64, w: f64, h: f64, rx: f64, ry: f64) -> Vec<Seg> {
    let pick = |a: f64, b: f64| if a != 0.0 && !a.is_nan() { a } else if b != 0.0 && !b.is_nan() { b } else { 0.0 };
    let mut r1 = pick(rx, ry).abs().min(w / 2.0);
    let mut r2 = pick(ry, rx).abs().min(h / 2.0);
    if r1 == 0.0 || r2 == 0.0 || r1.is_nan() || r2.is_nan() {
        r1 = 0.0;
        r2 = 0.0;
    }
    if r1 == 0.0 {
        return vec![Seg::M { x, y }, Seg::L { x: x + w, y }, Seg::L { x: x + w, y: y + h }, Seg::L { x, y: y + h }, Seg::Z];
    }
    vec![
        Seg::M { x: x + r1, y },
        Seg::L { x: x + w - r1, y },
        Seg::C { x1: x + w - r1 + r1 * K, y1: y, x2: x + w, y2: y + r2 - r2 * K, x: x + w, y: y + r2 },
        Seg::L { x: x + w, y: y + h - r2 },
        Seg::C { x1: x + w, y1: y + h - r2 + r2 * K, x2: x + w - r1 + r1 * K, y2: y + h, x: x + w - r1, y: y + h },
        Seg::L { x: x + r1, y: y + h },
        Seg::C { x1: x + r1 - r1 * K, y1: y + h, x2: x, y2: y + h - r2 + r2 * K, x, y: y + h - r2 },
        Seg::L { x, y: y + r2 },
        Seg::C { x1: x, y1: y + r2 - r2 * K, x2: x + r1 - r1 * K, y2: y, x: x + r1, y },
        Seg::Z,
    ]
}

pub fn ellipse_path(cx: f64, cy: f64, rx: f64, ry: f64) -> Vec<Seg> {
    vec![
        Seg::M { x: cx + rx, y: cy },
        Seg::C { x1: cx + rx, y1: cy + ry * K, x2: cx + rx * K, y2: cy + ry, x: cx, y: cy + ry },
        Seg::C { x1: cx - rx * K, y1: cy + ry, x2: cx - rx, y2: cy + ry * K, x: cx - rx, y: cy },
        Seg::C { x1: cx - rx, y1: cy - ry * K, x2: cx - rx * K, y2: cy - ry, x: cx, y: cy - ry },
        Seg::C { x1: cx + rx * K, y1: cy - ry, x2: cx + rx, y2: cy - ry * K, x: cx + rx, y: cy },
        Seg::Z,
    ]
}

pub fn poly_path(points: &[Pt], closed: bool) -> Vec<Seg> {
    let mut out: Vec<Seg> = points.iter().enumerate().map(|(i, p)| if i == 0 { Seg::M { x: p.x, y: p.y } } else { Seg::L { x: p.x, y: p.y } }).collect();
    if closed && !out.is_empty() {
        out.push(Seg::Z);
    }
    out
}

/// The numbers of a points attribute as points.
pub fn parse_points(text: &str) -> Vec<Pt> {
    let nums = crate::geom::numbers(text);
    nums.chunks_exact(2).map(|c| Pt { x: c[0], y: c[1] }).collect()
}

pub fn points_string(points: &[Pt], precision: usize) -> String {
    points.iter().map(|p| format!("{},{}", fmt(p.x, precision), fmt(p.y, precision))).collect::<Vec<_>>().join(" ")
}

/// The corners of a regular polygon or a star around (cx, cy).
pub fn star_points(cx: f64, cy: f64, corners: f64, r1: f64, r2: f64, rotation: f64, star: bool) -> Vec<Pt> {
    let n = ((corners + 0.5).floor() as i64).max(3) as usize;
    let step = std::f64::consts::PI / n as f64;
    let start = rotation.to_radians();
    (0..if star { n * 2 } else { n })
        .map(|i| {
            let a = start + i as f64 * if star { step } else { step * 2.0 };
            let r = if star && i % 2 == 1 { r2 } else { r1 };
            Pt { x: cx + r * a.cos(), y: cy + r * a.sin() }
        })
        .collect()
}

/// A star or polygon with rounded corners (0 = sharp, 1 = very round) as a closed smooth path.
pub fn rounded_polygon(points: &[Pt], rounding: f64) -> Vec<Seg> {
    if rounding == 0.0 {
        return poly_path(points, true);
    }
    let n = points.len();
    let nodes: Vec<Node> = points
        .iter()
        .enumerate()
        .map(|(i, &p)| {
            let prev = points[(i + n - 1) % n];
            let next = points[(i + 1) % n];
            let (dx, dy) = (next.x - prev.x, next.y - prev.y);
            let len = dx.hypot(dy);
            let len = if len == 0.0 { 1.0 } else { len };
            let l = rounding * dist(p, prev).min(dist(p, next)) / 2.0;
            Node { x: p.x, y: p.y, hin: Some(Pt { x: p.x - dx / len * l, y: p.y - dy / len * l }), hout: Some(Pt { x: p.x + dx / len * l, y: p.y + dy / len * l }), kind: None }
        })
        .collect();
    from_nodes(&[Sub { closed: true, nodes }])
}

/// An Archimedean spiral (turns, from radius r0 to r1) as smooth cubic curves.
pub fn spiral_path(cx: f64, cy: f64, r0: f64, r1: f64, turns: f64, rotation: f64, divergence: f64) -> Vec<Seg> {
    let steps = (((turns * 16.0) + 0.5).floor() as i64).max(8) as usize;
    let total = turns * std::f64::consts::TAU;
    let pts: Vec<Pt> = (0..=steps)
        .map(|i| {
            let t = i as f64 / steps as f64;
            let a = rotation.to_radians() + t * total;
            let r = r0 + (r1 - r0) * t.powf(divergence);
            Pt { x: cx + r * a.cos(), y: cy + r * a.sin() }
        })
        .collect();
    smooth_through(&pts, false)
}

// ───────────────────────── freehand strokes (pencil)

/// Ramer–Douglas–Peucker: the points that matter for a polyline within `epsilon`.
pub fn simplify_points(points: &[Pt], epsilon: f64) -> Vec<Pt> {
    let pairs: Vec<(f64, f64)> = points.iter().map(|p| (p.x, p.y)).collect();
    crate::trace::simplify(&pairs, epsilon).into_iter().map(|(x, y)| Pt { x, y }).collect()
}

/// Smooth cubic curves through the points (Catmull–Rom, tension 1/6).
pub fn smooth_through(points: &[Pt], closed: bool) -> Vec<Seg> {
    if points.len() < 2 {
        return points.first().map(|p| vec![Seg::M { x: p.x, y: p.y }]).unwrap_or_default();
    }
    if points.len() == 2 {
        return poly_path(points, closed);
    }
    let n = points.len() as isize;
    let at = |i: isize| -> Pt { if closed { points[i.rem_euclid(n) as usize] } else { points[i.clamp(0, n - 1) as usize] } };
    let mut out = vec![Seg::M { x: points[0].x, y: points[0].y }];
    let count = if closed { n } else { n - 1 };
    for i in 0..count {
        let (p0, p1, p2, p3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
        out.push(Seg::C { x1: p1.x + (p2.x - p0.x) / 6.0, y1: p1.y + (p2.y - p0.y) / 6.0, x2: p2.x - (p3.x - p1.x) / 6.0, y2: p2.y - (p3.y - p1.y) / 6.0, x: p2.x, y: p2.y });
    }
    if closed {
        out.push(Seg::Z);
    }
    out
}

/// A freehand stroke as a path: simplified (smoothing 0..100) and drawn with smooth curves.
pub fn freehand_path(points: &[Pt], smoothing: f64, closed: bool) -> Vec<Seg> {
    let epsilon = 0.3 + smoothing / 100.0 * 6.0;
    let kept = simplify_points(points, epsilon);
    if smoothing <= 0.0 { poly_path(&kept, closed) } else { smooth_through(&kept, closed) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_model_round_trips() {
        let d = "M0 0 C10 0 20 10 20 20 L0 20 Z";
        let subs = to_nodes(&normalize(d));
        assert_eq!(subs.len(), 1);
        assert!(subs[0].closed);
        assert_eq!(subs[0].nodes.len(), 3);
        assert_eq!(nodes_to_path(&subs, 3), "M0 0 C10 0 20 10 20 20 L0 20 Z");
        assert_eq!(count_nodes(d), 3);
        assert_eq!(reverse_path("M0 0 L10 0 L10 10", 3), "M10 10 L10 0 L0 0");
    }

    #[test]
    fn insert_delete_and_kinds() {
        let subs = to_nodes(&normalize("M0 0 L10 0"));
        let (sub, index) = insert_node(&subs[0], 0, 0.5);
        assert_eq!((index, sub.nodes[1].x, sub.nodes[1].kind.as_deref()), (1, 5.0, Some("corner")));
        let curve = to_nodes(&normalize("M0 0 C0 10 10 10 10 0"));
        let (sub, _) = insert_node(&curve[0], 0, 0.5);
        assert_eq!(sub.nodes.len(), 3);
        assert_eq!(sub.nodes[1].kind.as_deref(), Some("smooth"));
        assert!((sub.nodes[1].y - 7.5).abs() < 1e-9);
        let kept = delete_nodes(&to_nodes(&normalize("M0 0 L1 0 L2 0 M5 5 L6 6")), &[(0, 1), (1, 0)]);
        assert_eq!(kept, vec![(0, vec![0, 2])]);
        let n = set_node_kind(&Node::at(Pt { x: 5.0, y: 0.0 }), "symmetric", Some(Pt { x: 0.0, y: 0.0 }), Some(Pt { x: 10.0, y: 0.0 }));
        assert_eq!(n.kind.as_deref(), Some("symmetric"));
        assert!((n.hin.unwrap().x - (5.0 - 5.0 / 3.0)).abs() < 1e-9 && (n.hout.unwrap().x - (5.0 + 5.0 / 3.0)).abs() < 1e-9);
        assert_eq!(node_kind(&n), "symmetric");
    }

    #[test]
    fn bounds_lengths_and_shapes() {
        let b = path_bounds("M0 0 C0 10 10 10 10 0").unwrap();
        assert!((b.height - 7.5).abs() < 1e-9 && b.width == 10.0);
        assert!((path_length(&normalize("M0 0 L3 4")) - 5.0).abs() < 1e-12);
        assert_eq!(serialize(&rect_path(0.0, 0.0, 10.0, 5.0, 0.0, 0.0), 3), "M0 0 L10 0 L10 5 L0 5 Z");
        assert_eq!(star_points(0.0, 0.0, 5.0, 10.0, 4.0, -90.0, true).len(), 10);
        assert_eq!(points_string(&parse_points("1,2 3.33333 4"), 2), "1,2 3.33,4");
        assert_eq!(freehand_path(&[Pt { x: 0.0, y: 0.0 }, Pt { x: 1.0, y: 0.01 }, Pt { x: 2.0, y: 0.0 }], 0.0, false).len(), 2);
        // A straight side is a cubic with its handles on its ends: the nearest point (4, 0) is at t ≈ 0.433.
        let near = nearest_segment(&to_nodes(&normalize("M0 0 L10 0")), Pt { x: 4.0, y: 3.0 }).unwrap();
        let at = cubic_point(Pt { x: 0.0, y: 0.0 }, Pt { x: 0.0, y: 0.0 }, Pt { x: 10.0, y: 0.0 }, Pt { x: 10.0, y: 0.0 }, near.t);
        assert!((at.x - 4.0).abs() < 1e-3 && (near.distance - 3.0).abs() < 1e-6, "{near:?}");
    }
}

