//! Ready-made shapes for the shape tool: each draws itself as path data inside a box (x, y, w, h),
//! so a drag of any size and proportion gives the shape; the same data draws its preview. Also the
//! arc (pie / arc / chord), the table grid and connector paths.
use crate::geom::{fmt, Pt, Rect};
use serde::Serialize;

fn f(v: f64) -> String {
    fmt(v, 2)
}

/// The shapes in menu order.
pub const SHAPE_IDS: [&str; 18] = ["triangle", "rightTriangle", "diamond", "parallelogram", "trapezoid", "hexagon", "octagon", "cross", "arrowRight", "arrowDouble", "chevron", "heart", "cloud", "callout", "ring", "crescent", "lightning", "cylinder"];

/// Path data of shape `id` in the box (an unknown id draws the triangle).
pub fn shape_path(id: &str, x: f64, y: f64, w: f64, h: f64) -> String {
    let p = |u: f64, v: f64| format!("{} {}", f(x + u * w), f(y + v * h));
    // Straight shapes: a closed polygon through these box fractions.
    let poly = |pts: &[(f64, f64)]| {
        let mut d = String::new();
        for (i, (u, v)) in pts.iter().enumerate() {
            d.push(if i == 0 { 'M' } else { 'L' });
            d.push_str(&p(*u, *v));
        }
        d.push('Z');
        d
    };
    // Curved shapes: "M" a then (cmd, points…) runs, closed.
    let curves = |start: (f64, f64), runs: &[(char, &[(f64, f64)])]| {
        let mut d = format!("M{}", p(start.0, start.1));
        for (cmd, pts) in runs {
            d.push(*cmd);
            d.push_str(&pts.iter().map(|(u, v)| p(*u, *v)).collect::<Vec<_>>().join(" "));
        }
        d.push('Z');
        d
    };
    match id {
        "rightTriangle" => poly(&[(0.0, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        "diamond" => poly(&[(0.5, 0.0), (1.0, 0.5), (0.5, 1.0), (0.0, 0.5)]),
        "parallelogram" => poly(&[(0.25, 0.0), (1.0, 0.0), (0.75, 1.0), (0.0, 1.0)]),
        "trapezoid" => poly(&[(0.22, 0.0), (0.78, 0.0), (1.0, 1.0), (0.0, 1.0)]),
        "hexagon" => poly(&[(0.25, 0.0), (0.75, 0.0), (1.0, 0.5), (0.75, 1.0), (0.25, 1.0), (0.0, 0.5)]),
        "octagon" => {
            let a = 0.2929;
            poly(&[(a, 0.0), (1.0 - a, 0.0), (1.0, a), (1.0, 1.0 - a), (1.0 - a, 1.0), (a, 1.0), (0.0, 1.0 - a), (0.0, a)])
        }
        "cross" => {
            let (a, b) = (0.33, 0.67);
            poly(&[(a, 0.0), (b, 0.0), (b, a), (1.0, a), (1.0, b), (b, b), (b, 1.0), (a, 1.0), (a, b), (0.0, b), (0.0, a), (a, a)])
        }
        "arrowRight" => poly(&[(0.0, 0.3), (0.6, 0.3), (0.6, 0.0), (1.0, 0.5), (0.6, 1.0), (0.6, 0.7), (0.0, 0.7)]),
        "arrowDouble" => poly(&[(0.0, 0.5), (0.28, 0.0), (0.28, 0.3), (0.72, 0.3), (0.72, 0.0), (1.0, 0.5), (0.72, 1.0), (0.72, 0.7), (0.28, 0.7), (0.28, 1.0)]),
        "chevron" => poly(&[(0.0, 0.0), (0.7, 0.0), (1.0, 0.5), (0.7, 1.0), (0.0, 1.0), (0.3, 0.5)]),
        "heart" => curves(
            (0.5, 1.0),
            &[
                ('C', &[(0.1, 0.72), (0.0, 0.5), (0.0, 0.3)]),
                ('C', &[(0.0, 0.08), (0.2, 0.0), (0.3, 0.0)]),
                ('C', &[(0.42, 0.0), (0.5, 0.1), (0.5, 0.2)]),
                ('C', &[(0.5, 0.1), (0.58, 0.0), (0.7, 0.0)]),
                ('C', &[(0.8, 0.0), (1.0, 0.08), (1.0, 0.3)]),
                ('C', &[(1.0, 0.5), (0.9, 0.72), (0.5, 1.0)]),
            ],
        ),
        "cloud" => curves(
            (0.25, 0.95),
            &[
                ('C', &[(0.08, 0.95), (0.0, 0.8), (0.03, 0.66)]),
                ('C', &[(0.06, 0.52), (0.16, 0.46), (0.24, 0.48)]),
                ('C', &[(0.22, 0.28), (0.36, 0.12), (0.52, 0.14)]),
                ('C', &[(0.64, 0.15), (0.72, 0.24), (0.74, 0.34)]),
                ('C', &[(0.86, 0.3), (0.98, 0.4), (0.98, 0.56)]),
                ('C', &[(1.0, 0.66), (0.98, 0.95), (0.76, 0.95)]),
            ],
        ),
        "callout" => curves(
            (0.08, 0.0),
            &[
                ('L', &[(0.92, 0.0)]),
                ('Q', &[(1.0, 0.0), (1.0, 0.1)]),
                ('L', &[(1.0, 0.66)]),
                ('Q', &[(1.0, 0.76), (0.92, 0.76)]),
                ('L', &[(0.42, 0.76)]),
                ('L', &[(0.2, 1.0)]),
                ('L', &[(0.24, 0.76)]),
                ('L', &[(0.08, 0.76)]),
                ('Q', &[(0.0, 0.76), (0.0, 0.66)]),
                ('L', &[(0.0, 0.1)]),
                ('Q', &[(0.0, 0.0), (0.08, 0.0)]),
            ],
        ),
        "ring" => {
            let (cx, cy, rx, ry) = (x + w / 2.0, y + h / 2.0, w / 2.0, h / 2.0);
            let (ix, iy) = (rx * 0.55, ry * 0.55);
            format!(
                "M{} {}A{} {} 0 1 0 {} {}A{} {} 0 1 0 {} {}ZM{} {}A{} {} 0 1 1 {} {}A{} {} 0 1 1 {} {}Z",
                f(cx - rx), f(cy), f(rx), f(ry), f(cx + rx), f(cy), f(rx), f(ry), f(cx - rx), f(cy),
                f(cx - ix), f(cy), f(ix), f(iy), f(cx + ix), f(cy), f(ix), f(iy), f(cx - ix), f(cy)
            )
        }
        "crescent" => curves(
            (0.85, 0.04),
            &[
                ('C', &[(0.25, 0.0), (0.0, 0.55), (0.3, 0.86)]),
                ('C', &[(0.5, 1.0), (0.85, 1.0), (1.0, 0.84)]),
                ('C', &[(0.6, 0.9), (0.3, 0.68), (0.32, 0.4)]),
                ('C', &[(0.34, 0.16), (0.6, 0.04), (0.85, 0.04)]),
            ],
        ),
        "lightning" => poly(&[(0.55, 0.0), (0.12, 0.56), (0.45, 0.56), (0.32, 1.0), (0.88, 0.38), (0.54, 0.38), (0.72, 0.0)]),
        "cylinder" => {
            let ry = (h * 0.12).min(w * 0.3);
            let rx = w / 2.0;
            format!(
                "M{} {}A{} {} 0 0 1 {} {}L{} {}A{} {} 0 0 1 {} {}ZM{} {}A{} {} 0 0 0 {} {}",
                f(x), f(y + ry), f(rx), f(ry), f(x + w), f(y + ry), f(x + w), f(y + h - ry), f(rx), f(ry), f(x), f(y + h - ry),
                f(x), f(y + ry), f(rx), f(ry), f(x + w), f(y + ry)
            )
        }
        _ => poly(&[(0.5, 0.0), (1.0, 1.0), (0.0, 1.0)]),
    }
}

/// A small picture of a shape (menus, the tool bar).
pub fn shape_preview(id: &str) -> String {
    format!(r#"<svg class="icon shape-preview" viewBox="0 0 24 24" aria-hidden="true"><path d="{}" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>"#, shape_path(id, 3.0, 4.0, 18.0, 16.0))
}

/// An ellipse's arc in a box: kind "pie" (a slice), "chord" (cut by a straight line) or "arc" (the
/// curve only). Angles in degrees, clockwise from 3 o'clock.
pub fn arc_path(x: f64, y: f64, w: f64, h: f64, start: f64, end: f64, kind: &str) -> String {
    let (cx, cy, rx, ry) = (x + w / 2.0, y + h / 2.0, w / 2.0, h / 2.0);
    let mut sweep = ((end - start) % 360.0 + 360.0) % 360.0;
    if sweep == 0.0 {
        sweep = 360.0;
    }
    let at = |deg: f64| {
        let r = deg.to_radians();
        (cx + rx * r.cos(), cy + ry * r.sin())
    };
    if sweep >= 359.999 {
        // A whole turn: two half arcs (one arc command cannot draw a full ellipse).
        let a = at(start);
        let b = at(start + 180.0);
        let ring = format!("M{} {}A{} {} 0 1 1 {} {}A{} {} 0 1 1 {} {}", f(a.0), f(a.1), f(rx), f(ry), f(b.0), f(b.1), f(rx), f(ry), f(a.0), f(a.1));
        return if kind == "arc" { ring } else { format!("{ring}Z") };
    }
    let a = at(start);
    let b = at(start + sweep);
    let curve = format!("A{} {} 0 {} 1 {} {}", f(rx), f(ry), if sweep > 180.0 { 1 } else { 0 }, f(b.0), f(b.1));
    match kind {
        "arc" => format!("M{} {}{curve}", f(a.0), f(a.1)),
        "chord" => format!("M{} {}{curve}Z", f(a.0), f(a.1)),
        _ => format!("M{} {}L{} {}{curve}Z", f(cx), f(cy), f(a.0), f(a.1)),
    }
}

#[derive(Serialize, Debug, PartialEq)]
pub struct TableFrame {
    pub x: String,
    pub y: String,
    pub width: String,
    pub height: String,
}

#[derive(Serialize, Debug, PartialEq)]
pub struct TableParts {
    pub frame: TableFrame,
    pub lines: String,
}

/// A table: the outer frame and the inner lines of rows × columns in a box.
pub fn table_parts(x: f64, y: f64, w: f64, h: f64, rows: u32, cols: u32) -> TableParts {
    let mut lines = String::new();
    for i in 1..rows {
        lines.push_str(&format!("M{} {}H{}", f(x), f(y + h * i as f64 / rows as f64), f(x + w)));
    }
    for j in 1..cols {
        lines.push_str(&format!("M{} {}V{}", f(x + w * j as f64 / cols as f64), f(y), f(y + h)));
    }
    TableParts { frame: TableFrame { x: f(x), y: f(y), width: f(w), height: f(h) }, lines }
}

/// Where a connector meets a box: the point on the box's edge on the way from its centre towards
/// `toward` (so arrows touch the shapes, not their centres).
pub fn edge_point(b: &Rect, toward: Pt) -> Pt {
    let (cx, cy) = (b.x + b.width / 2.0, b.y + b.height / 2.0);
    let (dx, dy) = (toward.x - cx, toward.y - cy);
    if dx == 0.0 && dy == 0.0 {
        return Pt { x: cx, y: cy };
    }
    let sx = if dx != 0.0 { (b.width / 2.0) / dx.abs() } else { f64::INFINITY };
    let sy = if dy != 0.0 { (b.height / 2.0) / dy.abs() } else { f64::INFINITY };
    let s = sx.min(sy);
    Pt { x: cx + dx * s, y: cy + dy * s }
}

/// A connector's path between two points: "straight", "elbow" (right angles) or "curve".
pub fn connector_path(a: Pt, b: Pt, style: &str) -> String {
    let mx = (a.x + b.x) / 2.0;
    match style {
        "elbow" => format!("M{} {}H{}V{}H{}", f(a.x), f(a.y), f(mx), f(b.y), f(b.x)),
        "curve" => format!("M{} {}C{} {} {} {} {} {}", f(a.x), f(a.y), f(mx), f(a.y), f(mx), f(b.y), f(b.x), f(b.y)),
        _ => format!("M{} {}L{} {}", f(a.x), f(a.y), f(b.x), f(b.y)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pathdata::{normalize, segments_bounds};

    #[test]
    fn every_shape_fills_its_box_and_closes() {
        for id in SHAPE_IDS {
            let d = shape_path(id, 10.0, 20.0, 200.0, 100.0);
            let b = segments_bounds(&normalize(&d)).expect("bounds");
            assert!(b.x >= 9.9 && b.y >= 19.9 && b.x + b.width <= 210.1 && b.y + b.height <= 120.1, "{id} leaves its box: {b:?}");
            assert!(b.width > 150.0 && b.height > 70.0, "{id} does not fill its box: {b:?}");
            assert!(d.contains('Z') || id == "cylinder", "{id} is not closed");
            assert!(shape_preview(id).starts_with("<svg"));
        }
        assert_eq!(shape_path("nope", 0.0, 0.0, 10.0, 10.0), shape_path("triangle", 0.0, 0.0, 10.0, 10.0));
        assert_eq!(shape_path("triangle", 0.0, 0.0, 10.0, 10.0), "M5 0L10 10L0 10Z");
    }

    #[test]
    fn arcs_tables_and_connectors() {
        assert_eq!(arc_path(0.0, 0.0, 100.0, 100.0, 0.0, 90.0, "pie"), "M50 50L100 50A50 50 0 0 1 50 100Z");
        assert!(arc_path(0.0, 0.0, 100.0, 100.0, 0.0, 360.0, "arc").matches('A').count() == 2);
        let t = table_parts(0.0, 0.0, 90.0, 60.0, 3, 3);
        assert_eq!(t.lines, "M0 20H90M0 40H90M30 0V60M60 0V60");
        let e = edge_point(&Rect { x: 0.0, y: 0.0, width: 100.0, height: 50.0 }, Pt { x: 200.0, y: 25.0 });
        assert_eq!((e.x, e.y), (100.0, 25.0));
        assert_eq!(connector_path(Pt { x: 0.0, y: 0.0 }, Pt { x: 10.0, y: 20.0 }, "elbow"), "M0 0H5V20H10");
    }
}
