//! Bent decorative text: a custom shape whose text is stretched between two lines, or runs along one.

use serde_json::Value;
use std::f64::consts::PI;

const STEPS: usize = 24;

/// The top and the bottom edge of a warp at `u` (0 left to 1 right), as parts of the height; as in
/// src/ui/wordart.js.
fn edge(warp: &str, u: f64, b: f64) -> Option<(f64, f64)> {
    let dome = |u: f64| (PI * u).sin().max(0.0).sqrt();
    let tent = (2.0 * u - 1.0).abs();
    let wave = |a: f64, turns: f64| {
        let y = (u * turns * PI).sin() * a;
        (a.abs() + y, 1.0 - a.abs() + y)
    };
    Some(match warp {
        "curveUp" => ((1.0 - u).powf(1.7) * 0.5 * b, 1.0 - u.powf(1.7) * 0.5 * b),
        "curveDown" => (u.powf(1.7) * 0.5 * b, 1.0 - (1.0 - u).powf(1.7) * 0.5 * b),
        "wave1" => wave(-0.18 * b, 2.0),
        "wave2" => wave(0.18 * b, 2.0),
        "doubleWave" => wave(-0.13 * b, 4.0),
        "inflate" => (0.28 * b * (1.0 - dome(u)), 1.0 - 0.28 * b * (1.0 - dome(u))),
        "deflate" => (0.28 * b * (u * PI).sin(), 1.0 - 0.28 * b * (u * PI).sin()),
        "inflateTop" => (0.4 * b * (1.0 - dome(u)), 1.0),
        "inflateBottom" => (0.0, 1.0 - 0.4 * b * (1.0 - dome(u))),
        "deflateTop" => (0.45 * b * (u * PI).sin(), 1.0),
        "deflateBottom" => (0.0, 1.0 - 0.45 * b * (u * PI).sin()),
        "triangle" => (tent * 0.55 * b, 1.0),
        "triangleInverted" => (0.0, 1.0 - tent * 0.55 * b),
        "chevron" => (tent * 0.3 * b, 1.0 - 0.3 * b + tent * 0.3 * b),
        "chevronInverted" => ((1.0 - tent) * 0.3 * b, 1.0 - 0.3 * b + (1.0 - tent) * 0.3 * b),
        "slantUp" => ((1.0 - u) * 0.42 * b, 1.0 - u * 0.42 * b),
        "slantDown" => (u * 0.42 * b, 1.0 - (1.0 - u) * 0.42 * b),
        "fadeRight" => (0.33 * b * u, 1.0 - 0.33 * b * u),
        "fadeLeft" => (0.33 * b * (1.0 - u), 1.0 - 0.33 * b * (1.0 - u)),
        "stop" => {
            let a = 0.22 * b * (1.0 - u.min(1.0 - u) / 0.22).max(0.0);
            (a, 1.0 - a)
        }
        "canUp" => (0.25 * b * (1.0 - dome(u)), 1.0 - 0.25 * b * dome(u)),
        "canDown" => (0.25 * b * dome(u), 1.0 - 0.25 * b * (1.0 - dome(u))),
        "fadeUp" | "fadeDown" => (0.0, 1.0),
        _ => return None,
    })
}

/// Our warps and the types other programs know them by.
const TYPES: [(&str, &str); 24] = [
    ("archUp", "fontwork-arch-up-curve"),
    ("archDown", "fontwork-arch-down-curve"),
    ("circle", "fontwork-circle-curve"),
    ("curveUp", "fontwork-curve-up"),
    ("curveDown", "fontwork-curve-down"),
    ("wave1", "fontwork-wave"),
    ("wave2", "mso-spt157"),
    ("doubleWave", "mso-spt158"),
    ("inflate", "fontwork-inflate"),
    ("triangle", "fontwork-triangle-up"),
    ("triangleInverted", "fontwork-triangle-down"),
    ("chevron", "fontwork-chevron-up"),
    ("chevronInverted", "fontwork-chevron-down"),
    ("slantUp", "fontwork-slant-up"),
    ("slantDown", "fontwork-slant-down"),
    ("fadeRight", "fontwork-fade-right"),
    ("fadeLeft", "fontwork-fade-left"),
    ("fadeUp", "fontwork-fade-up"),
    ("fadeDown", "fontwork-fade-down"),
    ("stop", "fontwork-stop"),
    ("deflate", "mso-spt161"),
    ("canUp", "mso-spt174"),
    ("canDown", "mso-spt175"),
    ("wave1", "mso-spt156"),
];

/// Whether the text of this art is bent.
pub fn is_bent(art: &Value) -> bool {
    matches!(art.get("warp").and_then(Value::as_str), Some(w) if matches!(w, "archUp" | "archDown" | "circle") || edge(w, 0.5, 1.0).is_some())
}

/// The geometry element of bent text in a box (points).
pub fn geometry(art: &Value, w: f64, h: f64) -> Option<String> {
    let warp = art.get("warp").and_then(Value::as_str)?;
    let b = art.get("bend").and_then(Value::as_f64).unwrap_or(1.0).clamp(0.05, 1.0);
    let (w, h) = (w.max(1.0) * 100.0, h.max(1.0) * 100.0);
    let line = |points: &[(f64, f64)]| {
        let mut s = String::new();
        for (i, p) in points.iter().enumerate() {
            s.push_str(&format!("{} {} {} ", if i == 0 { "M" } else { "L" }, p.0.round(), p.1.round()));
        }
        s + "N"
    };
    let at = |i: usize| i as f64 / STEPS as f64;
    let path = match warp {
        "archUp" | "archDown" | "circle" => {
            let half = if warp == "circle" { PI * 0.97 } else { PI * b / 2.0 };
            let turn = |i: usize| (at(i) * 2.0 - 1.0) * half;
            let raw: Vec<(f64, f64)> = (0..=STEPS).map(|i| (turn(i).sin(), 1.0 - turn(i).cos())).collect();
            let wide = raw.iter().map(|p| p.0.abs()).fold(1e-6, f64::max);
            let high = raw.iter().map(|p| p.1).fold(1e-6, f64::max);
            let points: Vec<(f64, f64)> = raw
                .iter()
                .map(|p| {
                    let y = p.1 / high;
                    ((p.0 / wide + 1.0) / 2.0 * w, if warp == "archDown" { 1.0 - y } else { y } * h)
                })
                .collect();
            line(&points)
        }
        _ => {
            edge(warp, 0.0, b)?;
            // Text that narrows to the top or the bottom: the two lines are not as wide.
            let inset = |top: bool| if warp == "fadeUp" && top || warp == "fadeDown" && !top { 0.22 * b } else { 0.0 };
            let side = |top: bool| {
                let points: Vec<(f64, f64)> = (0..=STEPS)
                    .filter_map(|i| {
                        let e = edge(warp, at(i), b)?;
                        let k = inset(top);
                        Some(((k + at(i) * (1.0 - 2.0 * k)) * w, if top { e.0 } else { e.1 } * h))
                    })
                    .collect();
                line(&points)
            };
            format!("{} {}", side(true), side(false))
        }
    };
    let kind = TYPES.iter().find(|t| t.0 == warp).map_or("non-primitive", |t| t.1);
    Some(format!(
        r#"<draw:enhanced-geometry svg:viewBox="0 0 {} {}" draw:type="{kind}" draw:text-path="true" draw:text-path-mode="{}" draw:text-path-scale="{}" draw:text-path-same-letter-heights="false" draw:enhanced-path="{path}"/>"#,
        w.round(),
        h.round(),
        if kind.ends_with("-curve") { "path" } else { "shape" },
        if kind.ends_with("-curve") { "path" } else { "shape" }
    ))
}

/// The warp of another program's bent text ("wave1" when its type is not one of ours).
pub fn warp_of(kind: &str) -> &'static str {
    TYPES.iter().find(|t| t.1 == kind).map_or_else(|| if kind.contains("plain") { "none" } else { "wave1" }, |t| t.0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn every_warp_has_lines_inside_its_box() {
        for (warp, _) in TYPES {
            let g = geometry(&json!({ "warp": warp, "bend": 1.0 }), 100.0, 50.0).unwrap();
            let path = g.split("enhanced-path=\"").nth(1).unwrap().split('"').next().unwrap();
            let n: Vec<f64> = path.split(' ').filter_map(|v| v.parse().ok()).collect();
            assert!(n.len() >= 50, "{warp}");
            for p in n.chunks(2) {
                assert!((-1.0..=10001.0).contains(&p[0]) && (-1.0..=5001.0).contains(&p[1]), "{warp} {p:?}");
            }
        }
        assert!(!is_bent(&json!({ "warp": "none" })));
    }
}
