//! 2D affine matrices { a, b, c, d, e, f } (the SVG order: x' = a·x + c·y + e, y' = b·x + d·y + f),
//! points and rectangles, and numbers written the way the page writes them.

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Matrix {
    pub a: f64,
    pub b: f64,
    pub c: f64,
    pub d: f64,
    pub e: f64,
    pub f: f64,
}

pub const IDENTITY: Matrix = Matrix { a: 1.0, b: 0.0, c: 0.0, d: 1.0, e: 0.0, f: 0.0 };

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq, Default)]
pub struct Pt {
    pub x: f64,
    pub y: f64,
}

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

pub fn matrix(a: f64, b: f64, c: f64, d: f64, e: f64, f: f64) -> Matrix {
    Matrix { a, b, c, d, e, f }
}

/// m1 · m2 (m2 is applied first).
pub fn multiply(m1: &Matrix, m2: &Matrix) -> Matrix {
    Matrix {
        a: m1.a * m2.a + m1.c * m2.b,
        b: m1.b * m2.a + m1.d * m2.b,
        c: m1.a * m2.c + m1.c * m2.d,
        d: m1.b * m2.c + m1.d * m2.d,
        e: m1.a * m2.e + m1.c * m2.f + m1.e,
        f: m1.b * m2.e + m1.d * m2.f + m1.f,
    }
}

pub fn invert(m: &Matrix) -> Matrix {
    let det = m.a * m.d - m.b * m.c;
    if det == 0.0 || !det.is_finite() {
        return IDENTITY;
    }
    Matrix { a: m.d / det, b: -m.b / det, c: -m.c / det, d: m.a / det, e: (m.c * m.f - m.d * m.e) / det, f: (m.b * m.e - m.a * m.f) / det }
}

pub fn apply(m: &Matrix, p: Pt) -> Pt {
    Pt { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f }
}

pub fn translate(tx: f64, ty: f64) -> Matrix {
    matrix(1.0, 0.0, 0.0, 1.0, tx, ty)
}

pub fn scale(sx: f64, sy: f64) -> Matrix {
    matrix(sx, 0.0, 0.0, sy, 0.0, 0.0)
}

pub fn rotate(deg: f64, cx: f64, cy: f64) -> Matrix {
    let (sin, cos) = deg.to_radians().sin_cos();
    multiply(&multiply(&translate(cx, cy), &matrix(cos, sin, -sin, cos, 0.0, 0.0)), &translate(-cx, -cy))
}

pub fn skew_x(deg: f64) -> Matrix {
    matrix(1.0, 0.0, deg.to_radians().tan(), 1.0, 0.0, 0.0)
}

pub fn skew_y(deg: f64) -> Matrix {
    matrix(1.0, deg.to_radians().tan(), 0.0, 1.0, 0.0, 0.0)
}

pub fn is_identity(m: &Matrix, eps: f64) -> bool {
    (m.a - 1.0).abs() < eps && m.b.abs() < eps && m.c.abs() < eps && (m.d - 1.0).abs() < eps && m.e.abs() < eps && m.f.abs() < eps
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Decomposed {
    pub translate_x: f64,
    pub translate_y: f64,
    pub rotation: f64,
    pub scale_x: f64,
    pub scale_y: f64,
    pub skew_x: f64,
}

/// Translation, rotation (degrees), scale and skew of a matrix: m = T · R · Skew · S.
pub fn decompose(m: &Matrix) -> Decomposed {
    let scale_x = m.a.hypot(m.b);
    let rotation = m.b.atan2(m.a).to_degrees();
    let det = m.a * m.d - m.b * m.c;
    let scale_y = if scale_x != 0.0 { det / scale_x } else { m.c.hypot(m.d) };
    let skew = if scale_x != 0.0 { (m.a * m.c + m.b * m.d).atan2(scale_x * scale_x).to_degrees() } else { 0.0 };
    Decomposed { translate_x: m.e, translate_y: m.f, rotation, scale_x, scale_y, skew_x: skew }
}

/// The numbers in a text, the way the page's regular expression reads them.
pub fn numbers(text: &str) -> Vec<f64> {
    let b = text.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let start = i;
        let mut j = i;
        if b[j] == b'-' || b[j] == b'+' {
            j += 1;
        }
        let int_start = j;
        while j < b.len() && b[j].is_ascii_digit() {
            j += 1;
        }
        let mut digits = j > int_start;
        if j < b.len() && b[j] == b'.' {
            let k = j + 1;
            let mut m = k;
            while m < b.len() && b[m].is_ascii_digit() {
                m += 1;
            }
            if digits || m > k {
                digits = true;
                j = m;
            }
        }
        if !digits {
            i = start + 1;
            continue;
        }
        if j < b.len() && (b[j] == b'e' || b[j] == b'E') {
            let mut k = j + 1;
            if k < b.len() && (b[k] == b'-' || b[k] == b'+') {
                k += 1;
            }
            if k < b.len() && b[k].is_ascii_digit() {
                while k < b.len() && b[k].is_ascii_digit() {
                    k += 1;
                }
                j = k;
            }
        }
        if let Ok(v) = text[start..j].parse::<f64>() {
            out.push(v);
        }
        i = j;
    }
    out
}

/// The matrix of an SVG transform attribute ("translate(10) rotate(30 5 5) …").
pub fn parse_transform(text: &str) -> Matrix {
    let mut m = IDENTITY;
    let lower = text.to_ascii_lowercase();
    let mut rest = 0;
    let names = ["matrix", "translate", "scale", "rotate", "skewx", "skewy"];
    while rest < lower.len() {
        // The next function name followed by (…).
        let found = names.iter().filter_map(|n| lower[rest..].find(n).map(|at| (rest + at, *n))).min_by_key(|(at, _)| *at);
        let Some((at, name)) = found else { break };
        let after = at + name.len();
        let open = lower[after..].find(|c: char| !c.is_whitespace()).map(|k| after + k);
        let Some(open) = open.filter(|&o| lower.as_bytes()[o] == b'(') else {
            rest = after;
            continue;
        };
        let Some(close) = lower[open..].find(')').map(|k| open + k) else { break };
        let args = numbers(&text[open + 1..close]);
        let arg = |i: usize, default: f64| args.get(i).copied().unwrap_or(default);
        let t = match name {
            "matrix" if args.len() >= 6 => matrix(args[0], args[1], args[2], args[3], args[4], args[5]),
            "translate" => translate(arg(0, 0.0), arg(1, 0.0)),
            "scale" => scale(arg(0, 1.0), args.get(1).copied().unwrap_or(arg(0, 1.0))),
            "rotate" => rotate(arg(0, 0.0), arg(1, 0.0), arg(2, 0.0)),
            "skewx" => skew_x(arg(0, 0.0)),
            "skewy" => skew_y(arg(0, 0.0)),
            _ => IDENTITY,
        };
        m = multiply(&m, &t);
        rest = close + 1;
    }
    m
}

/// A number as JavaScript's String(n) writes it (shortest form; exponent below 1e-6 and from 1e21).
pub fn js_number(v: f64) -> String {
    if v == 0.0 {
        return "0".into();
    }
    if !v.is_finite() {
        return if v.is_nan() { "NaN".into() } else if v > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    let a = v.abs();
    if (1e-6..1e21).contains(&a) {
        return format!("{v}");
    }
    let s = format!("{v:e}");
    // Rust: "1.5e-7" / "1e21"; JavaScript: "1.5e-7" / "1e+21".
    match s.split_once('e') {
        Some((m, e)) if !e.starts_with('-') => format!("{m}e+{e}"),
        _ => s,
    }
}

/// A number for an attribute: rounded to `precision` decimals (halves up, like Math.round), the
/// shortest form, never "-0" — exactly what the page's fmt() writes.
pub fn fmt(n: f64, precision: usize) -> String {
    if !n.is_finite() {
        return "0".into();
    }
    let p = 10f64.powi(precision as i32);
    let mut v = (n * p + 0.5).floor() / p;
    // Math.round(x) is floor(x + 0.5), except it keeps -0.5 < x < 0 at -0.
    if v == 0.0 || v.abs() < 1.0 / p / 2.0 {
        v = 0.0;
    }
    js_number(v)
}

/// The shortest transform attribute for a matrix ('' for the identity).
pub fn transform_string(m: &Matrix, precision: usize) -> String {
    if is_identity(m, 1e-7) {
        return String::new();
    }
    let n = |v: f64| fmt(v, precision);
    if (m.a - 1.0).abs() < 1e-7 && m.b.abs() < 1e-7 && m.c.abs() < 1e-7 && (m.d - 1.0).abs() < 1e-7 {
        return if m.f.abs() > 1e-7 { format!("translate({} {})", n(m.e), n(m.f)) } else { format!("translate({})", n(m.e)) };
    }
    format!("matrix({})", [m.a, m.b, m.c, m.d, m.e, m.f].map(n).join(" "))
}

pub fn dist(p: Pt, q: Pt) -> f64 {
    (q.x - p.x).hypot(q.y - p.y)
}

pub fn lerp(p: Pt, q: Pt, t: f64) -> Pt {
    Pt { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t }
}

pub fn bounds_of_points(points: &[Pt]) -> Option<Rect> {
    if points.is_empty() {
        return None;
    }
    let (mut x0, mut y0, mut x1, mut y1) = (f64::INFINITY, f64::INFINITY, f64::NEG_INFINITY, f64::NEG_INFINITY);
    for p in points {
        x0 = x0.min(p.x);
        y0 = y0.min(p.y);
        x1 = x1.max(p.x);
        y1 = y1.max(p.y);
    }
    Some(Rect { x: x0, y: y0, width: x1 - x0, height: y1 - y0 })
}

pub fn union_rect(a: Option<Rect>, b: Option<Rect>) -> Option<Rect> {
    match (a, b) {
        (None, b) => b,
        (a, None) => a,
        (Some(a), Some(b)) => {
            let x = a.x.min(b.x);
            let y = a.y.min(b.y);
            Some(Rect { x, y, width: (a.x + a.width).max(b.x + b.width) - x, height: (a.y + a.height).max(b.y + b.height) - y })
        }
    }
}

/// The point snapped to the nearest multiple of `step` degrees around `origin`.
pub fn snap_angle(origin: Pt, p: Pt, step: f64) -> Pt {
    let r = dist(origin, p);
    let angle = (p.y - origin.y).atan2(p.x - origin.x).to_degrees();
    // Math.round: halves up.
    let a = ((angle / step + 0.5).floor() * step).to_radians();
    Pt { x: origin.x + r * a.cos(), y: origin.y + r * a.sin() }
}

/// Distance from p to the segment ab.
pub fn dist_to_segment(p: Pt, a: Pt, b: Pt) -> f64 {
    let (dx, dy) = (b.x - a.x, b.y - a.y);
    let len = dx * dx + dy * dy;
    let t = if len != 0.0 { (((p.x - a.x) * dx + (p.y - a.y) * dy) / len).clamp(0.0, 1.0) } else { 0.0 };
    (p.x - (a.x + t * dx)).hypot(p.y - (a.y + t * dy))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_like_javascript() {
        assert_eq!(fmt(1.23456, 3), "1.235");
        assert_eq!(fmt(-0.0004, 3), "0");
        assert_eq!(fmt(2.5, 0), "3");
        assert_eq!(fmt(-2.5, 0), "-2");
        assert_eq!(fmt(100.0, 3), "100");
        assert_eq!(fmt(f64::NAN, 3), "0");
        assert_eq!(js_number(1.5e-7), "1.5e-7");
        assert_eq!(js_number(1e21), "1e+21");
        assert_eq!(js_number(0.1 + 0.2), "0.30000000000000004");
    }

    #[test]
    fn transforms_parse_and_print() {
        let m = parse_transform("translate(10 20) rotate(90) scale(2)");
        assert!((m.a).abs() < 1e-12 && (m.b - 2.0).abs() < 1e-12 && (m.c + 2.0).abs() < 1e-12 && m.e == 10.0 && m.f == 20.0);
        assert_eq!(parse_transform("matrix(1,0,0,1,5,-6)"), matrix(1.0, 0.0, 0.0, 1.0, 5.0, -6.0));
        assert_eq!(parse_transform("skewX(45)").c.to_bits(), 45f64.to_radians().tan().to_bits());
        assert_eq!(transform_string(&translate(5.0, 0.0), 4), "translate(5)");
        assert_eq!(transform_string(&translate(5.0, 2.5), 4), "translate(5 2.5)");
        assert_eq!(transform_string(&IDENTITY, 4), "");
        assert_eq!(transform_string(&scale(2.0, 3.0), 4), "matrix(2 0 0 3 0 0)");
        assert_eq!(numbers("1,-2.5e1 .5-3"), vec![1.0, -25.0, 0.5, -3.0]);
    }

    #[test]
    fn decompose_and_invert() {
        let m = multiply(&rotate(30.0, 0.0, 0.0), &scale(2.0, 3.0));
        let d = decompose(&m);
        assert!((d.rotation - 30.0).abs() < 1e-9 && (d.scale_x - 2.0).abs() < 1e-9 && (d.scale_y - 3.0).abs() < 1e-9 && d.skew_x.abs() < 1e-9);
        let back = multiply(&m, &invert(&m));
        assert!(is_identity(&back, 1e-9));
        assert_eq!(invert(&matrix(0.0, 0.0, 0.0, 0.0, 1.0, 1.0)), IDENTITY);
    }
}
