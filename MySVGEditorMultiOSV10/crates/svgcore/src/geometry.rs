//! Path geometry done by the Rust side: SVG path data (parse, normalize, serialize), flattening,
//! boolean operations (union, difference, intersection, exclusion, division, cut), simplify, smooth,
//! flatten and stroke to path.
//!
//! Booleans work the way Inkscape's do: the curves are flattened finely (within `FLAT`), the
//! polygons combined robustly by i_overlay, and smooth curves fitted back onto the result. The
//! fitted curves stay within `FIT` of the exact outline; straight sides stay straight and the
//! original nodes and every sharp corner stay nodes.

use i_overlay::core::fill_rule::FillRule;
use i_overlay::core::overlay_rule::OverlayRule;
use i_overlay::float::clip::FloatClip;
use i_overlay::float::simplify::SimplifyShape;
use i_overlay::float::single::SingleFloatOverlay;
use i_overlay::float::slice::FloatSlice;
use i_overlay::mesh::float::stroke::offset::StrokeOffset;
use i_overlay::mesh::float::style::{LineCap, LineJoin, StrokeStyle};
use i_overlay::string::clip::ClipRule;
use serde::Deserialize;

pub type P = [f64; 2];

// ───────────────────────── path data

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Seg {
    M(P),
    L(P),
    C(P, P, P),
    Z,
}

const ARGS: &[(char, usize)] = &[('M', 2), ('L', 2), ('H', 1), ('V', 1), ('C', 6), ('S', 4), ('Q', 4), ('T', 2), ('A', 7), ('Z', 0)];

/// Commands of a path string with their numbers (implicit repeats split out; broken data stops it).
pub fn parse(d: &str) -> Vec<(char, Vec<f64>)> {
    let b = d.as_bytes();
    let n = b.len();
    let mut i = 0;
    let mut out = Vec::new();
    let is_space = |c: u8| matches!(c, b' ' | b',' | b'\n' | b'\r' | b'\t' | 0x0c);
    let skip = |i: &mut usize| {
        while *i < n && is_space(b[*i]) {
            *i += 1;
        }
    };
    let number = |i: &mut usize| -> Option<f64> {
        skip(i);
        let start = *i;
        if *i < n && (b[*i] == b'+' || b[*i] == b'-') {
            *i += 1;
        }
        let mut digits = false;
        while *i < n && b[*i].is_ascii_digit() {
            *i += 1;
            digits = true;
        }
        if *i < n && b[*i] == b'.' {
            *i += 1;
            while *i < n && b[*i].is_ascii_digit() {
                *i += 1;
                digits = true;
            }
        }
        if !digits {
            *i = start;
            return None;
        }
        if *i < n && (b[*i] == b'e' || b[*i] == b'E') {
            let save = *i;
            *i += 1;
            if *i < n && (b[*i] == b'+' || b[*i] == b'-') {
                *i += 1;
            }
            if *i < n && b[*i].is_ascii_digit() {
                while *i < n && b[*i].is_ascii_digit() {
                    *i += 1;
                }
            } else {
                *i = save;
            }
        }
        d[start..*i].parse().ok()
    };
    let flag = |i: &mut usize| -> Option<f64> {
        skip(i);
        if *i < n && (b[*i] == b'0' || b[*i] == b'1') {
            *i += 1;
            return Some(f64::from(b[*i - 1] - b'0'));
        }
        None
    };
    let mut cmd: Option<char> = None;
    while i < n {
        skip(&mut i);
        if i >= n {
            break;
        }
        let c = b[i] as char;
        if "MmLlHhVvCcSsQqTtAaZz".contains(c) {
            cmd = Some(c);
            i += 1;
            if c == 'Z' || c == 'z' {
                out.push((c, Vec::new()));
            }
            continue;
        }
        let Some(current) = cmd else { break };
        if current == 'Z' || current == 'z' {
            break;
        }
        let upper = current.to_ascii_uppercase();
        let count = ARGS.iter().find(|(k, _)| *k == upper).map_or(0, |(_, c)| *c);
        let mut args = Vec::with_capacity(count);
        for k in 0..count {
            let v = if upper == 'A' && (k == 3 || k == 4) { flag(&mut i) } else { number(&mut i) };
            match v {
                Some(v) => args.push(v),
                None => return out,
            }
        }
        out.push((current, args));
        if current == 'M' {
            cmd = Some('L');
        } else if current == 'm' {
            cmd = Some('l');
        }
    }
    out
}

fn quad_to_cubic(p0: P, q: P, p2: P) -> Seg {
    Seg::C([p0[0] + 2.0 / 3.0 * (q[0] - p0[0]), p0[1] + 2.0 / 3.0 * (q[1] - p0[1])], [p2[0] + 2.0 / 3.0 * (q[0] - p2[0]), p2[1] + 2.0 / 3.0 * (q[1] - p2[1])], p2)
}

/// An elliptical arc as cubic curves (SVG implementation notes F.6).
#[allow(clippy::too_many_arguments)]
pub fn arc_to_cubics(p0: P, rx: f64, ry: f64, angle: f64, large: bool, sweep: bool, p1: P) -> Vec<Seg> {
    let (mut rx, mut ry) = (rx.abs(), ry.abs());
    if rx == 0.0 || ry == 0.0 || p0 == p1 {
        return vec![Seg::L(p1)];
    }
    let phi = angle.to_radians();
    let (sin, cos) = phi.sin_cos();
    let (dx, dy) = ((p0[0] - p1[0]) / 2.0, (p0[1] - p1[1]) / 2.0);
    let x1p = cos * dx + sin * dy;
    let y1p = -sin * dx + cos * dy;
    let lambda = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
    if lambda > 1.0 {
        let s = lambda.sqrt();
        rx *= s;
        ry *= s;
    }
    let sign = if large == sweep { -1.0 } else { 1.0 };
    let num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    let den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let coef = sign * (num / den).max(0.0).sqrt();
    let cxp = coef * rx * y1p / ry;
    let cyp = -coef * ry * x1p / rx;
    let cx = cos * cxp - sin * cyp + (p0[0] + p1[0]) / 2.0;
    let cy = sin * cxp + cos * cyp + (p0[1] + p1[1]) / 2.0;
    let between = |ux: f64, uy: f64, vx: f64, vy: f64| (ux * vy - uy * vx).atan2(ux * vx + uy * vy);
    let theta1 = between(1.0, 0.0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let mut delta = between((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if !sweep && delta > 0.0 {
        delta -= std::f64::consts::TAU;
    } else if sweep && delta < 0.0 {
        delta += std::f64::consts::TAU;
    }
    let parts = ((delta.abs() / std::f64::consts::FRAC_PI_2 - 1e-9).ceil() as usize).max(1);
    let step = delta / parts as f64;
    let k = 4.0 / 3.0 * (step / 4.0).tan();
    let point = |a: f64| [cx + rx * a.cos() * cos - ry * a.sin() * sin, cy + rx * a.cos() * sin + ry * a.sin() * cos];
    let deriv = |a: f64| [-rx * a.sin() * cos - ry * a.cos() * sin, -rx * a.sin() * sin + ry * a.cos() * cos];
    let mut out = Vec::with_capacity(parts);
    let mut t = theta1;
    for i in 0..parts {
        let (a1, a2) = (t, t + step);
        let s = point(a1);
        let e = if i == parts - 1 { p1 } else { point(a2) };
        let (d1, d2) = (deriv(a1), deriv(a2));
        out.push(Seg::C([s[0] + k * d1[0], s[1] + k * d1[1]], [e[0] - k * d2[0], e[1] - k * d2[1]], e));
        t = a2;
    }
    out
}

/// A path string as absolute segments using only M, L, C and Z.
pub fn normalize(d: &str) -> Vec<Seg> {
    let mut out = Vec::new();
    let (mut x, mut y, mut sx, mut sy) = (0.0, 0.0, 0.0, 0.0);
    let mut last_c: Option<P> = None;
    let mut last_q: Option<P> = None;
    for (cmd, a) in parse(d) {
        let rel = cmd.is_ascii_lowercase();
        let (ox, oy) = if rel { (x, y) } else { (0.0, 0.0) };
        let mut next_c = None;
        let mut next_q = None;
        match cmd.to_ascii_uppercase() {
            'M' => {
                x = ox + a[0];
                y = oy + a[1];
                sx = x;
                sy = y;
                out.push(Seg::M([x, y]));
            }
            'L' => {
                x = ox + a[0];
                y = oy + a[1];
                out.push(Seg::L([x, y]));
            }
            'H' => {
                x = if rel { x } else { 0.0 } + a[0];
                out.push(Seg::L([x, y]));
            }
            'V' => {
                y = if rel { y } else { 0.0 } + a[0];
                out.push(Seg::L([x, y]));
            }
            'C' => {
                let (c1, c2, e) = ([ox + a[0], oy + a[1]], [ox + a[2], oy + a[3]], [ox + a[4], oy + a[5]]);
                out.push(Seg::C(c1, c2, e));
                next_c = Some(c2);
                [x, y] = e;
            }
            'S' => {
                let c1 = last_c.map_or([x, y], |c| [2.0 * x - c[0], 2.0 * y - c[1]]);
                let (c2, e) = ([ox + a[0], oy + a[1]], [ox + a[2], oy + a[3]]);
                out.push(Seg::C(c1, c2, e));
                next_c = Some(c2);
                [x, y] = e;
            }
            'Q' => {
                let (q, e) = ([ox + a[0], oy + a[1]], [ox + a[2], oy + a[3]]);
                out.push(quad_to_cubic([x, y], q, e));
                next_q = Some(q);
                [x, y] = e;
            }
            'T' => {
                let q = last_q.map_or([x, y], |c| [2.0 * x - c[0], 2.0 * y - c[1]]);
                let e = [ox + a[0], oy + a[1]];
                out.push(quad_to_cubic([x, y], q, e));
                next_q = Some(q);
                [x, y] = e;
            }
            'A' => {
                let e = [ox + a[5], oy + a[6]];
                out.extend(arc_to_cubics([x, y], a[0], a[1], a[2], a[3] != 0.0, a[4] != 0.0, e));
                [x, y] = e;
            }
            'Z' => {
                out.push(Seg::Z);
                x = sx;
                y = sy;
            }
            _ => {}
        }
        last_c = next_c;
        last_q = next_q;
    }
    out
}

/// Numbers as the page writes them: at most `precision` decimals, no trailing zeros, no "-0".
pub fn fmt(v: f64, precision: usize) -> String {
    crate::trace::fmt(v, precision)
}

pub fn serialize(segs: &[Seg], precision: usize) -> String {
    let n = |v: f64| fmt(v, precision);
    let mut parts = Vec::with_capacity(segs.len());
    for s in segs {
        parts.push(match s {
            Seg::M(p) => format!("M{} {}", n(p[0]), n(p[1])),
            Seg::L(p) => format!("L{} {}", n(p[0]), n(p[1])),
            Seg::C(a, b, p) => format!("C{} {} {} {} {} {}", n(a[0]), n(a[1]), n(b[0]), n(b[1]), n(p[0]), n(p[1])),
            Seg::Z => "Z".to_string(),
        });
    }
    parts.join(" ")
}

// ───────────────────────── flattening

/// A subpath as points; `nodes[i]` tells whether point i is one of the path's own nodes.
#[derive(Clone, Debug, Default)]
pub struct Poly {
    pub points: Vec<P>,
    pub nodes: Vec<bool>,
    pub closed: bool,
}


fn cubic_at(p0: P, p1: P, p2: P, p3: P, t: f64) -> P {
    let u = 1.0 - t;
    [
        u * u * u * p0[0] + 3.0 * u * u * t * p1[0] + 3.0 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3.0 * u * u * t * p1[1] + 3.0 * u * t * t * p2[1] + t * t * t * p3[1],
    ]
}

/// How many pieces a cubic needs so that the chords stay within `tolerance` of the curve.
fn cubic_steps(p0: P, p1: P, p2: P, p3: P, tolerance: f64) -> usize {
    // The second differences bound how far chords stray (Wang's formula).
    let dd = |a: P, b: P, c: P| ((a[0] - 2.0 * b[0] + c[0]).powi(2) + (a[1] - 2.0 * b[1] + c[1]).powi(2)).sqrt();
    let m = dd(p0, p1, p2).max(dd(p1, p2, p3));
    let n = (6.0 * m / (8.0 * tolerance.max(1e-6))).sqrt().ceil();
    (n as usize).clamp(1, 4096)
}

/// The subpaths of normalized segments as points (curves within `tolerance`).
pub fn flatten(segs: &[Seg], tolerance: f64) -> Vec<Poly> {
    let mut out: Vec<Poly> = Vec::new();
    let mut cur = [0.0, 0.0];
    let mut start = cur;
    let mut open: Option<Poly> = None;
    let push = |open: &mut Option<Poly>, p: P, node: bool| {
        let poly = open.get_or_insert_with(Poly::default);
        if poly.points.last().is_some_and(|q| (q[0] - p[0]).abs() < 1e-12 && (q[1] - p[1]).abs() < 1e-12) {
            if node {
                *poly.nodes.last_mut().unwrap() = true;
            }
            return;
        }
        poly.points.push(p);
        poly.nodes.push(node);
    };
    for s in segs {
        match *s {
            Seg::M(p) => {
                if let Some(poly) = open.take() {
                    if poly.points.len() > 1 {
                        out.push(poly);
                    }
                }
                push(&mut open, p, true);
                cur = p;
                start = p;
            }
            Seg::L(p) => {
                if open.is_none() {
                    push(&mut open, cur, true);
                }
                push(&mut open, p, true);
                cur = p;
            }
            Seg::C(a, b, p) => {
                if open.is_none() {
                    push(&mut open, cur, true);
                }
                let n = cubic_steps(cur, a, b, p, tolerance);
                for i in 1..n {
                    push(&mut open, cubic_at(cur, a, b, p, i as f64 / n as f64), false);
                }
                push(&mut open, p, true);
                cur = p;
            }
            Seg::Z => {
                if let Some(mut poly) = open.take() {
                    // The closing point is the start again.
                    if poly.points.len() > 1 && poly.points.last().is_some_and(|q| (q[0] - start[0]).abs() < 1e-9 && (q[1] - start[1]).abs() < 1e-9) {
                        poly.points.pop();
                        poly.nodes.pop();
                    }
                    poly.closed = true;
                    if poly.points.len() > 2 {
                        out.push(poly);
                    }
                }
                cur = start;
            }
        }
    }
    if let Some(poly) = open.take() {
        if poly.points.len() > 1 {
            out.push(poly);
        }
    }
    out
}

// ───────────────────────── curve fitting (Schneider, "An algorithm for automatically fitting digitized curves")

fn sub(a: P, b: P) -> P {
    [a[0] - b[0], a[1] - b[1]]
}
fn add(a: P, b: P) -> P {
    [a[0] + b[0], a[1] + b[1]]
}
fn mul(a: P, k: f64) -> P {
    [a[0] * k, a[1] * k]
}
fn dot(a: P, b: P) -> f64 {
    a[0] * b[0] + a[1] * b[1]
}
fn len(a: P) -> f64 {
    a[0].hypot(a[1])
}
fn unit(a: P) -> P {
    let l = len(a);
    if l < 1e-12 { [0.0, 0.0] } else { [a[0] / l, a[1] / l] }
}

fn chord_params(pts: &[P]) -> Vec<f64> {
    let mut u = vec![0.0; pts.len()];
    for i in 1..pts.len() {
        u[i] = u[i - 1] + len(sub(pts[i], pts[i - 1]));
    }
    let total = *u.last().unwrap();
    if total > 0.0 {
        for v in &mut u {
            *v /= total;
        }
    }
    u
}

fn generate(pts: &[P], u: &[f64], t1: P, t2: P) -> [P; 4] {
    let (first, last) = (pts[0], pts[pts.len() - 1]);
    let mut c = [[0.0; 2]; 2];
    let mut x = [0.0; 2];
    for (i, &t) in u.iter().enumerate() {
        let b0 = (1.0 - t).powi(3);
        let b1 = 3.0 * t * (1.0 - t).powi(2);
        let b2 = 3.0 * t * t * (1.0 - t);
        let b3 = t.powi(3);
        let a1 = mul(t1, b1);
        let a2 = mul(t2, b2);
        c[0][0] += dot(a1, a1);
        c[0][1] += dot(a1, a2);
        c[1][1] += dot(a2, a2);
        let tmp = sub(pts[i], add(mul(first, b0 + b1), mul(last, b2 + b3)));
        x[0] += dot(a1, tmp);
        x[1] += dot(a2, tmp);
    }
    c[1][0] = c[0][1];
    let det = c[0][0] * c[1][1] - c[0][1] * c[1][0];
    let seg = len(sub(last, first));
    let (mut alpha1, mut alpha2) = if det.abs() > 1e-12 { ((x[0] * c[1][1] - x[1] * c[0][1]) / det, (c[0][0] * x[1] - c[1][0] * x[0]) / det) } else { (seg / 3.0, seg / 3.0) };
    let eps = 1e-6 * seg;
    if alpha1 < eps || alpha2 < eps {
        alpha1 = seg / 3.0;
        alpha2 = seg / 3.0;
    }
    [first, add(first, mul(t1, alpha1)), add(last, mul(t2, alpha2)), last]
}

fn max_error(pts: &[P], u: &[f64], bez: &[P; 4]) -> (f64, usize) {
    let mut max = 0.0;
    let mut index = pts.len() / 2;
    for i in 1..pts.len() - 1 {
        let d = len(sub(cubic_at(bez[0], bez[1], bez[2], bez[3], u[i]), pts[i]));
        if d > max {
            max = d;
            index = i;
        }
    }
    (max, index)
}

fn reparameterize(pts: &[P], u: &mut [f64], b: &[P; 4]) {
    for (i, t) in u.iter_mut().enumerate() {
        let p = pts[i];
        let q = cubic_at(b[0], b[1], b[2], b[3], *t);
        // First and second derivatives.
        let d1 = |t: f64| {
            let u = 1.0 - t;
            add(add(mul(sub(b[1], b[0]), 3.0 * u * u), mul(sub(b[2], b[1]), 6.0 * u * t)), mul(sub(b[3], b[2]), 3.0 * t * t))
        };
        let d2 = |t: f64| add(mul(add(sub(b[2], mul(b[1], 2.0)), b[0]), 6.0 * (1.0 - t)), mul(add(sub(b[3], mul(b[2], 2.0)), b[1]), 6.0 * t));
        let (q1, q2) = (d1(*t), d2(*t));
        let diff = sub(q, p);
        let num = dot(diff, q1);
        let den = dot(q1, q1) + dot(diff, q2);
        if den.abs() > 1e-12 {
            *t = (*t - num / den).clamp(0.0, 1.0);
        }
    }
}

/// Cubic curves through `pts` within `tolerance`, with the given end tangents (unit vectors).
fn fit_cubic(pts: &[P], t1: P, t2: P, tolerance: f64, out: &mut Vec<[P; 4]>, depth: usize) {
    let n = pts.len();
    if n == 2 {
        let d = len(sub(pts[1], pts[0])) / 3.0;
        out.push([pts[0], add(pts[0], mul(t1, d)), add(pts[1], mul(t2, d)), pts[1]]);
        return;
    }
    let mut u = chord_params(pts);
    let mut bez = generate(pts, &u, t1, t2);
    let (mut err, mut split) = max_error(pts, &u, &bez);
    if err <= tolerance {
        out.push(bez);
        return;
    }
    if err <= tolerance * 4.0 {
        for _ in 0..4 {
            reparameterize(pts, &mut u, &bez);
            bez = generate(pts, &u, t1, t2);
            (err, split) = max_error(pts, &u, &bez);
            if err <= tolerance {
                out.push(bez);
                return;
            }
        }
    }
    if depth > 40 || n < 3 {
        out.push(bez);
        return;
    }
    let split = split.clamp(1, n - 2);
    let centre = unit(sub(pts[split - 1], pts[split + 1]));
    fit_cubic(&pts[..=split], t1, centre, tolerance, out, depth + 1);
    fit_cubic(&pts[split..], mul(centre, -1.0), t2, tolerance, out, depth + 1);
}

/// Is the run a straight line (every point within `tolerance` of the chord)?
fn straight(pts: &[P], tolerance: f64) -> bool {
    let (a, b) = (pts[0], pts[pts.len() - 1]);
    let ab = sub(b, a);
    let l = len(ab);
    pts.iter().all(|&p| {
        if l < 1e-12 {
            len(sub(p, a)) <= tolerance
        } else {
            ((p[0] - a[0]) * ab[1] - (p[1] - a[1]) * ab[0]).abs() / l <= tolerance
        }
    })
}

/// Segments for a run of points between two anchors: a line, or fitted curves.
fn fit_run(run: &[P], tolerance: f64, out: &mut Vec<Seg>) {
    if run.len() == 2 || straight(run, tolerance * 0.5) {
        out.push(Seg::L(run[run.len() - 1]));
        return;
    }
    let t1 = unit(sub(run[1], run[0]));
    let t2 = unit(sub(run[run.len() - 2], run[run.len() - 1]));
    let mut curves = Vec::new();
    fit_cubic(run, t1, t2, tolerance, &mut curves, 0);
    for c in curves {
        out.push(Seg::C(c[1], c[2], c[3]));
    }
}

/// A turn sharper than this (radians) is a corner node.
const CORNER: f64 = 0.35;

fn turn(a: P, b: P, c: P) -> f64 {
    let (u, v) = (sub(b, a), sub(c, b));
    let (lu, lv) = (len(u), len(v));
    if lu < 1e-12 || lv < 1e-12 {
        return 0.0;
    }
    (u[0] * v[1] - u[1] * v[0]).atan2(dot(u, v)).abs()
}

/// Smooth segments for a polyline: nodes where `anchor` says so (and at sharp corners), fitted curves between.
fn refit(pts: &[P], closed: bool, anchor: &dyn Fn(usize, P) -> bool, tolerance: f64) -> Vec<Seg> {
    let n = pts.len();
    if n < 2 {
        return Vec::new();
    }
    let is_anchor = |i: usize| -> bool {
        if !closed && (i == 0 || i == n - 1) {
            return true;
        }
        let (prev, next) = (pts[(i + n - 1) % n], pts[(i + 1) % n]);
        anchor(i, pts[i]) || turn(prev, pts[i], next) > CORNER
    };
    let anchors: Vec<usize> = (0..n).filter(|&i| is_anchor(i)).collect();
    let mut out = Vec::new();
    if closed {
        // Start at an anchor; a loop without any is cut into four runs.
        let anchors = if anchors.is_empty() { vec![0, n / 4, n / 2, 3 * n / 4] } else { anchors };
        let start = anchors[0];
        out.push(Seg::M(pts[start]));
        for k in 0..anchors.len() {
            let a = anchors[k];
            let b = anchors[(k + 1) % anchors.len()];
            let mut run = Vec::new();
            let mut i = a;
            loop {
                run.push(pts[i]);
                if run.len() > 1 && i == b {
                    break;
                }
                i = (i + 1) % n;
                if run.len() > n + 1 {
                    break;
                }
            }
            if run.len() >= 2 {
                fit_run(&run, tolerance, &mut out);
            }
        }
        // The last run ends back at the start: Z closes it.
        if matches!(out.last(), Some(Seg::L(p)) if *p == pts[start]) {
            out.pop();
        }
        out.push(Seg::Z);
    } else {
        out.push(Seg::M(pts[0]));
        for w in anchors.windows(2) {
            fit_run(&pts[w[0]..=w[1]], tolerance, &mut out);
        }
    }
    out
}

// ───────────────────────── booleans

/// How finely curves are flattened and how close fitted curves stay, in document units.
const FLAT: f64 = 0.02;
const FIT: f64 = 0.08;

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Operand {
    /// Path data in document coordinates.
    pub d: String,
    #[serde(default)]
    pub evenodd: bool,
}

/// The tolerances for the drawing's size: finer for small drawings.
fn tolerances(items: &[Vec<Poly>]) -> (f64, f64) {
    let (mut lo, mut hi) = ([f64::MAX; 2], [f64::MIN; 2]);
    for polys in items {
        for p in polys {
            for q in &p.points {
                lo = [lo[0].min(q[0]), lo[1].min(q[1])];
                hi = [hi[0].max(q[0]), hi[1].max(q[1])];
            }
        }
    }
    let size = (hi[0] - lo[0]).max(hi[1] - lo[1]);
    if !size.is_finite() || size <= 0.0 {
        return (FLAT, FIT);
    }
    // ~1/20000 of the size, never coarser than the fixed values.
    let k = (size / 20000.0).min(1.0);
    (FLAT.min(k * 2.0).max(1e-4), FIT.min(k * 8.0).max(4e-4))
}

fn contours(d: &str, flat: f64) -> Vec<Poly> {
    flatten(&normalize(d), flat).into_iter().filter(|p| p.points.len() > 2).collect()
}

/// One operand as clean shapes (no overlaps), read with its own fill rule.
fn shapes_of(polys: &[Poly], evenodd: bool) -> Vec<Vec<Vec<P>>> {
    let raw: Vec<Vec<P>> = polys.iter().map(|p| p.points.clone()).collect();
    if raw.is_empty() {
        return Vec::new();
    }
    raw.simplify_shape(if evenodd { FillRule::EvenOdd } else { FillRule::NonZero })
}

fn flat_contours(shapes: &[Vec<Vec<P>>]) -> Vec<Vec<P>> {
    shapes.iter().flatten().cloned().collect()
}

/// Every node of the operands (they stay nodes in the result).
fn node_set(items: &[Vec<Poly>]) -> Vec<P> {
    let mut nodes: Vec<P> = items.iter().flatten().flat_map(|p| p.points.iter().zip(&p.nodes).filter(|(_, n)| **n).map(|(q, _)| *q)).collect();
    nodes.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
    nodes
}

fn near_node(nodes: &[P], p: P, eps: f64) -> bool {
    let i = nodes.partition_point(|q| q[0] < p[0] - eps);
    nodes[i..].iter().take_while(|q| q[0] <= p[0] + eps).any(|q| (q[1] - p[1]).abs() <= eps)
}

/// A result shape (outline and holes) as path data.
fn shape_path(shape: &[Vec<P>], nodes: &[P], fit: f64, eps: f64) -> String {
    let mut segs = Vec::new();
    for contour in shape {
        if contour.len() < 3 {
            continue;
        }
        segs.extend(refit(contour, true, &|_, p| near_node(nodes, p, eps), fit));
    }
    serialize(&segs, 4)
}

/// union · difference (everything above cut out of the bottom one) · intersection · exclusion ·
/// division (the bottom shape cut into pieces by the top one) · cut (the bottom outline cut by the
/// top one, open pieces). Operands bottom first. Returns path data in document coordinates; for
/// union, difference, intersection and exclusion one path, for division and cut one per piece.
pub fn boolean(op: &str, operands: &[Operand]) -> Result<Vec<String>, String> {
    if operands.len() < 2 {
        return Err("needTwo".into());
    }
    let first: Vec<Vec<Poly>> = operands.iter().map(|o| contours(&o.d, FLAT)).collect();
    let (flat, fit) = tolerances(&first);
    let items: Vec<Vec<Poly>> = if (flat - FLAT).abs() > 1e-12 { operands.iter().map(|o| contours(&o.d, flat)).collect() } else { first };
    let nodes = node_set(&items);
    let eps = flat * 0.5;
    let shapes: Vec<Vec<Vec<Vec<P>>>> = items.iter().zip(operands).map(|(polys, o)| shapes_of(polys, o.evenodd)).collect();
    let combine = |a: &Vec<Vec<Vec<P>>>, b: &Vec<Vec<Vec<P>>>, rule: OverlayRule| -> Vec<Vec<Vec<P>>> {
        let (sa, sb) = (flat_contours(a), flat_contours(b));
        if sa.is_empty() && sb.is_empty() {
            return Vec::new();
        }
        sa.overlay(&sb, rule, FillRule::NonZero)
    };
    let one = |result: Vec<Vec<Vec<P>>>| -> Vec<String> {
        let d: Vec<String> = result.iter().map(|s| shape_path(s, &nodes, fit, eps)).filter(|d| !d.is_empty()).collect();
        if d.is_empty() { Vec::new() } else { vec![d.join(" ")] }
    };
    let each = |result: Vec<Vec<Vec<P>>>| -> Vec<String> { result.iter().map(|s| shape_path(s, &nodes, fit, eps)).filter(|d| !d.is_empty()).collect() };
    Ok(match op {
        "union" => {
            let all: Vec<Vec<Vec<P>>> = shapes.iter().flatten().cloned().collect();
            one(flat_contours(&all).simplify_shape(FillRule::NonZero))
        }
        "intersection" => one(shapes[1..].iter().fold(shapes[0].clone(), |acc, s| combine(&acc, s, OverlayRule::Intersect))),
        "exclusion" => one(shapes[1..].iter().fold(shapes[0].clone(), |acc, s| combine(&acc, s, OverlayRule::Xor))),
        "difference" => {
            let above: Vec<Vec<Vec<P>>> = shapes[1..].iter().flatten().cloned().collect();
            one(combine(&shapes[0], &above, OverlayRule::Difference))
        }
        "division" => {
            let top = &shapes[shapes.len() - 1];
            let mut out = each(combine(&shapes[0], top, OverlayRule::Difference));
            out.extend(each(combine(&shapes[0], top, OverlayRule::Intersect)));
            out
        }
        "cut" => {
            // The bottom outline as lines, cut where the top shape's edge crosses it.
            let top = flat_contours(&shapes[shapes.len() - 1]);
            let mut out = Vec::new();
            for poly in &items[0] {
                let mut line = poly.points.clone();
                if poly.closed {
                    line.push(line[0]);
                }
                let paths = vec![line];
                for invert in [true, false] {
                    let pieces = join_pieces(paths.clip_by(&top, FillRule::NonZero, ClipRule { invert, boundary_included: false }), flat);
                    for piece in pieces {
                        if piece.len() >= 2 {
                            out.push(serialize(&refit(&piece, false, &|_, p| near_node(&nodes, p, eps), fit), 4));
                        }
                    }
                }
            }
            out
        }
        other => return Err(format!("unknown operation {other}")),
    })
}

/// Pieces of a cut line whose ends touch (the clipper breaks lines at some vertices, and a closed
/// outline's seam is a break too) joined back into one, in either direction.
fn join_pieces(mut pieces: Vec<Vec<P>>, eps: f64) -> Vec<Vec<P>> {
    let same = |a: P, b: P| (a[0] - b[0]).abs() <= eps && (a[1] - b[1]).abs() <= eps;
    let mut out: Vec<Vec<P>> = Vec::new();
    while let Some(mut line) = pieces.pop() {
        let mut grew = true;
        while grew {
            grew = false;
            for i in 0..pieces.len() {
                let (head, tail) = (line[0], line[line.len() - 1]);
                let (s, e) = (pieces[i][0], pieces[i][pieces[i].len() - 1]);
                let mut other = None;
                if same(tail, s) {
                    let p = pieces.swap_remove(i);
                    line.extend_from_slice(&p[1..]);
                    other = Some(());
                } else if same(e, head) {
                    let mut p = pieces.swap_remove(i);
                    p.extend_from_slice(&line[1..]);
                    line = p;
                    other = Some(());
                } else if same(tail, e) {
                    let mut p = pieces.swap_remove(i);
                    p.reverse();
                    line.extend_from_slice(&p[1..]);
                    other = Some(());
                } else if same(s, head) {
                    let mut p = pieces.swap_remove(i);
                    p.reverse();
                    p.extend_from_slice(&line[1..]);
                    line = p;
                    other = Some(());
                }
                if other.is_some() {
                    grew = true;
                    break;
                }
            }
        }
        out.push(line);
    }
    out
}

// ───────────────────────── the knife

/**
 * The knife: each shape cut along the blade (an open line of points, document coordinates). Returns,
 * per shape, its pieces as path data — empty when the blade does not cut it in two (it stays as it
 * is). A piece keeps its holes; the original nodes and the cut corners stay nodes, curves are fitted
 * back onto the cut outline.
 */
pub fn knife(shapes: &[Operand], blade: &[P]) -> Result<Vec<Vec<String>>, String> {
    // A blade of fewer than two distinct points cuts nothing.
    let mut line: Vec<P> = Vec::with_capacity(blade.len());
    for &p in blade {
        if line.last().is_none_or(|q: &P| (q[0] - p[0]).hypot(q[1] - p[1]) > 1e-9) {
            line.push(p);
        }
    }
    if line.len() < 2 {
        return Ok(vec![Vec::new(); shapes.len()]);
    }
    let mut out = Vec::with_capacity(shapes.len());
    for shape in shapes {
        let first = contours(&shape.d, FLAT);
        let (flat, fit) = tolerances(std::slice::from_ref(&first));
        let polys = if (flat - FLAT).abs() > 1e-12 { contours(&shape.d, flat) } else { first };
        let raw: Vec<Vec<P>> = polys.iter().filter(|p| p.closed).map(|p| p.points.clone()).collect();
        if raw.is_empty() {
            out.push(Vec::new());
            continue;
        }
        let rule = if shape.evenodd { FillRule::EvenOdd } else { FillRule::NonZero };
        let whole = raw.simplify_shape(rule);
        let pieces = raw.slice_by(&line, rule);
        if pieces.len() <= whole.len() {
            out.push(Vec::new());
            continue;
        }
        let mut nodes = node_set(std::slice::from_ref(&polys));
        // Where the blade crosses an outline becomes a corner node.
        nodes.extend(line.iter().copied());
        nodes.sort_by(|a, b| a[0].total_cmp(&b[0]).then(a[1].total_cmp(&b[1])));
        let eps = flat * 0.5;
        out.push(pieces.iter().map(|piece| shape_path(piece, &nodes, fit, eps)).filter(|d| !d.is_empty()).collect());
    }
    Ok(out)
}

// ───────────────────────── reshaping

/// simplify (fewer nodes within `tolerance`) · smooth (every corner smooth) · flatten (curves made
/// into straight pieces within `tolerance`). Path data in, path data out.
pub fn reshape(kind: &str, d: &str, tolerance: f64) -> Result<String, String> {
    let segs = normalize(d);
    match kind {
        "flatten" => {
            let mut out = Vec::new();
            for poly in flatten(&segs, tolerance.max(0.01)) {
                out.push(Seg::M(poly.points[0]));
                out.extend(poly.points[1..].iter().map(|&p| Seg::L(p)));
                if poly.closed {
                    out.push(Seg::Z);
                }
            }
            Ok(serialize(&out, 3))
        }
        "simplify" => {
            // Corners stay; everything else is fitted again, within the tolerance.
            let mut out = Vec::new();
            for poly in flatten(&segs, (tolerance / 20.0).max(0.005)) {
                out.extend(refit(&poly.points, poly.closed, &|_, _| false, tolerance.max(0.01)));
            }
            Ok(serialize(&out, 3))
        }
        "smooth" => Ok(serialize(&smooth(&segs), 3)),
        other => Err(format!("unknown reshape {other}")),
    }
}

/// Catmull–Rom handles at every node (curves through the same nodes, no corners).
fn smooth(segs: &[Seg]) -> Vec<Seg> {
    // The nodes of each subpath.
    let mut subs: Vec<(Vec<P>, bool)> = Vec::new();
    for s in segs {
        match *s {
            Seg::M(p) => subs.push((vec![p], false)),
            Seg::L(p) | Seg::C(_, _, p) => {
                if subs.is_empty() {
                    subs.push((vec![[0.0, 0.0]], false));
                }
                subs.last_mut().unwrap().0.push(p);
            }
            Seg::Z => {
                if let Some((nodes, closed)) = subs.last_mut() {
                    if nodes.len() > 1 && len(sub(nodes[0], *nodes.last().unwrap())) < 1e-9 {
                        nodes.pop();
                    }
                    *closed = true;
                }
            }
        }
    }
    let mut out = Vec::new();
    for (nodes, closed) in subs {
        let n = nodes.len();
        if n < 2 {
            continue;
        }
        let at = |i: isize| -> P { if closed { nodes[i.rem_euclid(n as isize) as usize] } else { nodes[i.clamp(0, n as isize - 1) as usize] } };
        out.push(Seg::M(nodes[0]));
        let count = if closed { n } else { n - 1 };
        for i in 0..count as isize {
            let (p0, p1, p2, p3) = (at(i - 1), at(i), at(i + 1), at(i + 2));
            out.push(Seg::C(add(p1, mul(sub(p2, p0), 1.0 / 6.0)), sub(p2, mul(sub(p3, p1), 1.0 / 6.0)), p2));
        }
        if closed {
            out.push(Seg::Z);
        }
    }
    out
}

// ───────────────────────── stroke to path

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct StrokeRequest {
    /// Path data in document coordinates.
    pub d: String,
    /// The stroke width in document units.
    pub width: f64,
    /// miter | round | bevel
    #[serde(default)]
    pub join: String,
    /// butt | round | square
    #[serde(default)]
    pub cap: String,
    #[serde(default = "default_miter_limit")]
    pub miter_limit: f64,
}

fn default_miter_limit() -> f64 {
    4.0
}

/// The area the stroke paints as path data (non-zero fill), in document coordinates.
pub fn stroke_outline(request: &StrokeRequest) -> Result<String, String> {
    let segs = normalize(&request.d);
    let polys = flatten(&segs, FLAT);
    if polys.is_empty() || request.width <= 0.0 {
        return Ok(String::new());
    }
    let (flat, fit) = tolerances(std::slice::from_ref(&polys));
    let polys = if (flat - FLAT).abs() > 1e-12 { flatten(&segs, flat) } else { polys };
    // The round pieces as fine as the flattening.
    let arc = (2.0 * (flat / (request.width / 2.0)).sqrt()).clamp(0.02, 0.5);
    let join = match request.join.as_str() {
        "round" => LineJoin::Round(arc),
        "bevel" => LineJoin::Bevel,
        // SVG: a miter longer than limit × width becomes a bevel; the angle below which that happens.
        _ => LineJoin::Miter(2.0 * (1.0 / request.miter_limit.max(1.0)).asin()),
    };
    let cap = || match request.cap.as_str() {
        "round" => LineCap::Round(arc),
        "square" => LineCap::Square,
        _ => LineCap::Butt,
    };
    let mut shapes: Vec<Vec<Vec<P>>> = Vec::new();
    for poly in &polys {
        let style = StrokeStyle::new(request.width).line_join(join.clone()).start_cap(cap()).end_cap(cap());
        let path = vec![poly.points.clone()];
        shapes.extend(path.stroke(style, poly.closed));
    }
    // The pieces of all subpaths as one area.
    let area = flat_contours(&shapes).simplify_shape(FillRule::NonZero);
    let mut segs_out = Vec::new();
    for shape in &area {
        for contour in shape {
            if contour.len() >= 3 {
                segs_out.extend(refit(contour, true, &|_, _| false, fit));
            }
        }
    }
    Ok(serialize(&segs_out, 4))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Even-odd point-in-polygon on finely flattened path data (the test's own oracle).
    fn inside(d: &str, p: P, evenodd: bool) -> bool {
        let mut winding = 0i32;
        let mut crossings = 0;
        for poly in flatten(&normalize(d), 0.005) {
            let n = poly.points.len();
            for i in 0..n {
                let (a, b) = (poly.points[i], poly.points[(i + 1) % n]);
                if (a[1] <= p[1]) != (b[1] <= p[1]) {
                    let x = a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]);
                    if x > p[0] {
                        crossings += 1;
                        winding += if b[1] > a[1] { 1 } else { -1 };
                    }
                }
            }
        }
        if evenodd { crossings % 2 == 1 } else { winding != 0 }
    }

    fn circle(cx: f64, cy: f64, r: f64) -> String {
        format!("M{} {} A{r} {r} 0 1 1 {} {} A{r} {r} 0 1 1 {} {} Z", cx + r, cy, cx - r, cy, cx + r, cy)
    }

    /// Checks a result against the expected membership on a grid, away from edges (within `margin`).
    fn check(result: &[String], expect: &dyn Fn(P) -> bool, edges: &[&str], margin: f64) {
        let d = result.join(" ");
        let mut tested = 0;
        for i in 0..60 {
            for j in 0..60 {
                let p = [-10.0 + i as f64 * 2.0 + 0.37, -10.0 + j as f64 * 2.0 + 0.61];
                // Skip points too close to any input edge (the outline is within FIT of the exact one).
                let near = edges.iter().any(|e| flatten(&normalize(e), 0.05).iter().any(|poly| {
                    let n = poly.points.len();
                    (0..n).any(|k| {
                        let (a, b) = (poly.points[k], poly.points[(k + 1) % n]);
                        let ab = sub(b, a);
                        let t = (dot(sub(p, a), ab) / dot(ab, ab).max(1e-12)).clamp(0.0, 1.0);
                        len(sub(p, add(a, mul(ab, t)))) < margin
                    })
                }));
                if near {
                    continue;
                }
                tested += 1;
                assert_eq!(inside(&d, p, false), expect(p), "at {p:?}");
            }
        }
        assert!(tested > 1000);
    }

    #[test]
    fn parses_and_normalizes_every_command() {
        let segs = normalize("m10 10 h10 v10 H5 V5 l1 1 c1 1 2 2 3 3 s1 1 2 2 q1 1 2 2 t2 2 a5 5 0 0 1 10 0 z");
        assert!(matches!(segs[0], Seg::M([10.0, 10.0])));
        assert!(matches!(segs.last(), Some(Seg::Z)));
        assert!(segs.iter().all(|s| matches!(s, Seg::M(_) | Seg::L(_) | Seg::C(..) | Seg::Z)));
        assert_eq!(serialize(&normalize("M0 0 L10.123456 -0.0000001"), 3), "M0 0 L10.123 0");
        // A broken tail keeps what was read.
        assert_eq!(normalize("M0 0 L10 10 L5").len(), 2);
    }

    #[test]
    fn union_of_two_squares() {
        let a = Operand { d: "M0 0 H40 V40 H0 Z".into(), evenodd: false };
        let b = Operand { d: "M20 20 H60 V60 H20 Z".into(), evenodd: false };
        let r = boolean("union", &[a, b]).unwrap();
        assert_eq!(r.len(), 1);
        // Straight sides stay straight: 8 corners, no curves.
        assert!(!r[0].contains('C'), "{}", r[0]);
        assert_eq!(r[0].matches(['M', 'L']).count(), 8, "{}", r[0]);
        let in_a = |p: P| p[0] > 0.0 && p[0] < 40.0 && p[1] > 0.0 && p[1] < 40.0;
        let in_b = |p: P| p[0] > 20.0 && p[0] < 60.0 && p[1] > 20.0 && p[1] < 60.0;
        check(&r, &|p| in_a(p) || in_b(p), &["M0 0 H40 V40 H0 Z", "M20 20 H60 V60 H20 Z"], 0.2);
    }

    #[test]
    fn every_operation_on_curves_matches_the_sets() {
        let (ca, cb) = (circle(40.0, 50.0, 30.0), circle(70.0, 50.0, 30.0));
        let ia = |p: P| (p[0] - 40.0).hypot(p[1] - 50.0) < 30.0;
        let ib = |p: P| (p[0] - 70.0).hypot(p[1] - 50.0) < 30.0;
        let ops: [(&str, Box<dyn Fn(P) -> bool>); 4] = [
            ("union", Box::new(move |p| ia(p) || ib(p))),
            ("intersection", Box::new(move |p| ia(p) && ib(p))),
            ("difference", Box::new(move |p| ia(p) && !ib(p))),
            ("exclusion", Box::new(move |p| ia(p) != ib(p))),
        ];
        for (op, expect) in ops {
            let r = boolean(op, &[Operand { d: ca.clone(), evenodd: false }, Operand { d: cb.clone(), evenodd: false }]).unwrap();
            assert!(!r.is_empty(), "{op}");
            check(&r, expect.as_ref(), &[&ca, &cb], 0.3);
            // Curves come back as curves, not hundreds of little lines.
            let nodes = r[0].matches(['L', 'C']).count();
            assert!(r[0].contains('C') && nodes < 40, "{op}: {nodes} pieces: {}", r[0]);
        }
    }

    #[test]
    fn division_and_cut_give_pieces() {
        let (ca, cb) = (circle(40.0, 50.0, 30.0), circle(70.0, 50.0, 30.0));
        let ops = [Operand { d: ca.clone(), evenodd: false }, Operand { d: cb.clone(), evenodd: false }];
        let r = boolean("division", &ops).unwrap();
        assert_eq!(r.len(), 2, "outside piece and inside piece");
        let r = boolean("cut", &ops).unwrap();
        assert_eq!(r.len(), 2, "the outline in two open pieces: {r:#?}");
        assert!(r.iter().all(|d| !d.contains('Z')));
    }

    #[test]
    fn evenodd_operands_keep_their_holes() {
        // A ring (even-odd) united with a square that does not touch its hole.
        let ring = Operand { d: format!("{} {}", circle(50.0, 50.0, 40.0), circle(50.0, 50.0, 15.0)), evenodd: true };
        let square = Operand { d: "M85 45 H100 V55 H85 Z".into(), evenodd: false };
        let r = boolean("union", &[ring, square]).unwrap();
        assert!(!inside(&r[0], [50.0, 50.0], false), "the hole stays a hole");
        assert!(inside(&r[0], [70.0, 50.0], false));
        assert!(inside(&r[0], [95.0, 50.0], false));
    }

    #[test]
    fn stroke_outline_covers_the_stroke() {
        let r = stroke_outline(&StrokeRequest { d: "M10 50 L90 50".into(), width: 10.0, join: "miter".into(), cap: "butt".into(), miter_limit: 4.0 }).unwrap();
        assert!(inside(&r, [50.0, 50.0], false) && inside(&r, [50.0, 54.0], false));
        assert!(!inside(&r, [50.0, 56.0], false) && !inside(&r, [8.0, 50.0], false));
        let r = stroke_outline(&StrokeRequest { d: "M10 50 L90 50".into(), width: 10.0, join: "round".into(), cap: "round".into(), miter_limit: 4.0 }).unwrap();
        assert!(inside(&r, [7.0, 50.0], false), "round cap reaches past the end");
        // A circle's stroke is a ring.
        let r = stroke_outline(&StrokeRequest { d: circle(50.0, 50.0, 30.0), width: 6.0, join: "miter".into(), cap: "butt".into(), miter_limit: 4.0 }).unwrap();
        assert!(inside(&r, [80.0, 50.0], false) && inside(&r, [82.5, 50.0], false));
        assert!(!inside(&r, [50.0, 50.0], false) && !inside(&r, [84.0, 50.0], false));
    }

    #[test]
    fn the_knife_cuts_what_it_crosses() {
        let square = Operand { d: "M0 0 H100 V100 H0 Z".into(), evenodd: false };
        let disc = Operand { d: circle(200.0, 50.0, 40.0), evenodd: false };
        let away = Operand { d: "M0 300 H50 V350 H0 Z".into(), evenodd: false };
        // A straight cut through the square and the disc; the third shape is not touched.
        let r = knife(&[square, disc, away], &[[-10.0, 50.0], [300.0, 50.0]]).unwrap();
        assert_eq!(r[0].len(), 2, "square in two: {:?}", r[0]);
        assert_eq!(r[1].len(), 2, "disc in two");
        assert!(r[2].is_empty(), "not crossed: unchanged");
        // The square's halves: top and bottom, straight sides only.
        let top = r[0].iter().find(|d| inside(d, [50.0, 25.0], false)).expect("a top half");
        assert!(!inside(top, [50.0, 75.0], false) && !top.contains('C'), "{top}");
        // The disc's halves stay curves.
        assert!(r[1].iter().all(|d| d.contains('C')));
        // A bent blade that only enters the square does not cut it.
        let square = Operand { d: "M0 0 H100 V100 H0 Z".into(), evenodd: false };
        assert!(knife(&[square], &[[-10.0, 50.0], [50.0, 50.0]]).unwrap()[0].is_empty());
        // A zig-zag cut makes three pieces.
        let square = Operand { d: "M0 0 H100 V100 H0 Z".into(), evenodd: false };
        let r = knife(&[square], &[[-10.0, 30.0], [110.0, 30.0], [110.0, 70.0], [-10.0, 70.0]]).unwrap();
        assert_eq!(r[0].len(), 3, "{:?}", r[0]);
    }

    #[test]
    fn reshape_simplify_smooth_flatten() {
        // A wobbly line of 50 nodes simplifies to a few curves.
        let mut d = String::from("M0 0");
        for i in 1..50 {
            d.push_str(&format!(" L{} {}", i * 2, ((i as f64) * 0.3).sin() * 10.0));
        }
        let s = reshape("simplify", &d, 2.5).unwrap();
        assert!(s.matches(['L', 'C']).count() < 15, "{s}");
        let s = reshape("smooth", "M0 0 L10 0 L10 10 L0 10 Z", 0.0).unwrap();
        assert_eq!(s.matches('C').count(), 4, "{s}");
        let s = reshape("flatten", &circle(0.0, 0.0, 10.0), 0.5).unwrap();
        assert!(!s.contains('C') && s.matches('L').count() > 8, "{s}");
    }
}
