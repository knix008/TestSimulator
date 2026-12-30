//! Text bent into a shape: the letters' outlines between an upper and a lower curve.
use crate::font::{self, Seg};
use crate::model::TextArt;

pub const NAMES: [&str; 55] = [
    "PARALLELOGRAM", "INVERTED_PARALLELOGRAM", "INVERTED_UPWARD_CASCADE", "INVERTED_DOWNWARD_CASCADE", "UPWARD_CASCADE", "DOWNWARD_CASCADE", "REDUCE_RIGHT", "REDUCE_LEFT",
    "ISOSCELES_TRAPEZOID", "INVERTED_ISOSCELES_TRAPEZOID", "TOP_RIBBON_RECTANGLE", "BOTTOM_RIBBON_RECTANGLE", "CHEVRON_DOWN", "CHEVRON", "BOW_TIE", "HEXAGON", "WAVE1", "WAVE2", "WAVE3", "WAVE4",
    "LEFT_TILT_CYLINDER", "RIGHT_TILT_CYLINDER", "BOTTOM_WIDE_CYLINDER", "TOP_WIDE_CYLINDER", "THIN_CURVE_UP1", "THIN_CURVE_UP2", "THIN_CURVE_DOWN1", "THIN_CURVE_DOWN2", "INVERSED_FINGERNAIL",
    "FINGERNAIL", "GINKO_LEAF1", "GINKO_LEAF2", "INFLATE_RIGHT", "INFLATE_LEFT", "INFLATE_UP_CONVEX", "INFLATE_BOTTOM_CONVEX", "DEFLATE_TOP", "DEFLATE_BOTTOM", "DEFLATE", "INFLATE", "INFLATE_TOP",
    "INFLATE_BOTTOM", "RECTANGLE", "LEFT_CYLINDER", "CYLINDER", "RIGHT_CYLINDER", "CIRCLE", "CURVE_DOWN", "ARCH_UP", "ARCH_DOWN", "SINGLE_LINE_CIRCLE1", "SINGLE_LINE_CIRCLE2", "TRIPLE_LINE_CIRCLE1",
    "TRIPLE_LINE_CIRCLE2", "DOUBLE_LINE_CIRCLE",
];
pub fn name_of(i: u32) -> &'static str {
    NAMES.get(i as usize).copied().unwrap_or(NAMES[0])
}
pub fn shape_of(s: &str) -> u32 {
    NAMES.iter().position(|n| *n == s).unwrap_or(0) as u32
}

/// The upper and the lower edge at x (0..1); 0 is the top of the box, 1 the bottom.
fn edges(shape: u32, x: f32) -> (f32, f32) {
    let bow = 4.0 * x * (1.0 - x); // 0 at the ends, 1 in the middle
    let v = 1.0 - (2.0 * x - 1.0).abs();
    let w = (x * std::f32::consts::TAU).sin();
    match name_of(shape) {
        "INVERTED_PARALLELOGRAM" => (0.4 * x, 0.6 + 0.4 * x),
        "INVERTED_UPWARD_CASCADE" => (0.5 - 0.5 * x, 1.0 - 0.5 * x),
        "INVERTED_DOWNWARD_CASCADE" => (0.5 * x, 0.5 + 0.5 * x),
        "UPWARD_CASCADE" => (0.4 * (1.0 - x), 1.0),
        "DOWNWARD_CASCADE" => (0.4 * x, 1.0),
        "REDUCE_RIGHT" => (0.3 * x, 1.0 - 0.3 * x),
        "REDUCE_LEFT" => (0.3 * (1.0 - x), 0.7 + 0.3 * x),
        "ISOSCELES_TRAPEZOID" => (0.4 * (1.0 - v), 1.0),
        "INVERTED_ISOSCELES_TRAPEZOID" => (0.0, 1.0 - 0.4 * (1.0 - v)),
        "TOP_RIBBON_RECTANGLE" => if (0.25..0.75).contains(&x) { (0.0, 0.7) } else { (0.3, 1.0) },
        "BOTTOM_RIBBON_RECTANGLE" => if (0.25..0.75).contains(&x) { (0.3, 1.0) } else { (0.0, 0.7) },
        "CHEVRON_DOWN" => (0.35 * v, 0.65 + 0.35 * v),
        "CHEVRON" => (0.35 * (1.0 - v), 1.0 - 0.35 * v),
        "BOW_TIE" => (0.3 * v, 1.0 - 0.3 * v),
        "HEXAGON" => (0.3 * (1.0 - v), 0.7 + 0.3 * v),
        "WAVE1" => (0.15 - 0.15 * w, 0.85 - 0.15 * w),
        "WAVE2" => (0.15 + 0.15 * w, 0.85 + 0.15 * w),
        "WAVE3" => (0.12 - 0.12 * (2.0 * x * std::f32::consts::TAU).sin(), 0.88 - 0.12 * (2.0 * x * std::f32::consts::TAU).sin()),
        "WAVE4" => (0.15 - 0.15 * w, 0.85 + 0.15 * w),
        "LEFT_TILT_CYLINDER" | "THIN_CURVE_UP1" | "ARCH_UP" => (0.35 * (1.0 - bow), 1.0 - 0.35 * bow),
        "RIGHT_TILT_CYLINDER" | "THIN_CURVE_DOWN1" | "ARCH_DOWN" | "CURVE_DOWN" => (0.35 * bow, 0.65 + 0.35 * bow),
        "THIN_CURVE_UP2" => (0.5 * (1.0 - bow), 1.0 - 0.5 * bow),
        "THIN_CURVE_DOWN2" => (0.5 * bow, 0.5 + 0.5 * bow),
        "BOTTOM_WIDE_CYLINDER" | "INFLATE_TOP" | "INFLATE_UP_CONVEX" | "FINGERNAIL" => (0.4 * (1.0 - bow), 1.0),
        "TOP_WIDE_CYLINDER" | "INFLATE_BOTTOM" | "INFLATE_BOTTOM_CONVEX" | "INVERSED_FINGERNAIL" => (0.0, 0.6 + 0.4 * bow),
        "GINKO_LEAF1" => (0.45 * (1.0 - bow), 0.75 + 0.25 * (1.0 - bow)),
        "GINKO_LEAF2" => (0.25 * bow, 0.55 + 0.45 * bow),
        "INFLATE_RIGHT" => (0.4 * (1.0 - x) * (1.0 - x), 1.0 - 0.4 * (1.0 - x) * (1.0 - x)),
        "INFLATE_LEFT" => (0.4 * x * x, 1.0 - 0.4 * x * x),
        "DEFLATE_TOP" => (0.4 * bow, 1.0),
        "DEFLATE_BOTTOM" => (0.0, 1.0 - 0.4 * bow),
        "DEFLATE" => (0.3 * bow, 1.0 - 0.3 * bow),
        "INFLATE" | "CIRCLE" | "CYLINDER" | "LEFT_CYLINDER" | "RIGHT_CYLINDER" => (0.35 * (1.0 - bow), 0.65 + 0.35 * bow),
        _ => (0.0, 1.0),
    }
}

/// The outline of the whole text for a box of w × h.
pub fn outline(t: &TextArt, w: f64, h: f64) -> Vec<Seg> {
    let lines: Vec<&str> = t.text.split('\n').filter(|l| !l.is_empty()).collect();
    if lines.is_empty() {
        return vec![];
    }
    let bold = t.style.contains("진하게") || t.style.to_lowercase().contains("bold");
    let pitch = t.line_space.max(100) as f32 / 100.0;
    let total = 1.0 + (lines.len() - 1) as f32 * pitch;
    let ring = name_of(t.shape).contains("CIRCLE") && name_of(t.shape) != "CIRCLE";
    let laid: Vec<(Vec<(usize, char, f32)>, f32)> = lines.iter().map(|l| {
        let mut x = 0.0;
        let g = l.chars().map(|c| {
            let (f, a) = font::with(|b| b.pick(&t.font, bold, false, c)).unwrap_or((0, 0.5));
            let at = x;
            x += a * t.char_space.max(50) as f32 / 100.0;
            (f, c, at)
        }).collect();
        (g, x)
    }).collect();
    let widest = laid.iter().fold(0.01f32, |m, l| m.max(l.1));
    let mut out = vec![];
    for (n, (glyphs, len)) in laid.iter().enumerate() {
        let shift = match t.align { 1 => widest - len, 2 => (widest - len) / 2.0, _ => 0.0 };
        let stretch = if t.align == 3 { widest / len.max(0.01) } else { 1.0 };
        for (f, c, at) in glyphs {
            let Some(font) = font::get(*f) else { continue };
            // Position in the unstretched text: x 0..1, y 0..1.
            let map = |x: f32, y: f32| {
                let u = ((at + x) * stretch + shift) / widest;
                let v = (n as f32 * pitch + 0.86 + y) / total;
                if ring {
                    let a = std::f32::consts::PI * (1.0 + 2.0 * u);
                    let r = 1.0 - 0.45 * v;
                    return (((0.5 + 0.5 * r * a.cos()) as f64 * w) as f32, ((0.5 + 0.5 * r * a.sin()) as f64 * h) as f32);
                }
                let (top, bottom) = edges(t.shape, u.clamp(0.0, 1.0));
                let lean = if t.shape == 0 { 0.0 } else { 0.0 };
                (((u + lean) as f64 * w) as f32, ((top + (bottom - top) * v) as f64 * h) as f32)
            };
            let mut last = (0.0, 0.0);
            for s in font::outline(&font, *c) {
                match s {
                    Seg::M(x, y) => {
                        let p = map(x, y);
                        out.push(Seg::M(p.0, p.1));
                        last = (x, y);
                    }
                    Seg::L(x, y) => {
                        // Straight lines bend with the shape.
                        for k in 1..=6 {
                            let f = k as f32 / 6.0;
                            let p = map(last.0 + (x - last.0) * f, last.1 + (y - last.1) * f);
                            out.push(Seg::L(p.0, p.1));
                        }
                        last = (x, y);
                    }
                    Seg::C(a, b, c, d, x, y) => {
                        let (p, q, r) = (map(a, b), map(c, d), map(x, y));
                        out.push(Seg::C(p.0, p.1, q.0, q.1, r.0, r.1));
                        last = (x, y);
                    }
                    Seg::Z => out.push(Seg::Z),
                }
            }
        }
    }
    out
}
